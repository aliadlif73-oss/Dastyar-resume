/**
 * «مدیریت عملکرد» — review cycles with two signatures and real evidence.
 *
 * The rules, in the order they matter:
 *   1. **The reviewer writes, the employee answers.** A sheet is `draft` until the
 *      reviewer submits it; then it is the employee's turn to acknowledge it or
 *      write an objection. Both texts are kept; nothing is overwritten.
 *   2. **A low score needs a reason, and a high score needs evidence.** Any scale
 *      answer below the top requires a note; the reviewer sees the person's real
 *      training records and onboarding progress next to the form.
 *   3. **The score is a weighted mean of the rubric**, not a feeling: no rubric,
 *      no score — never a free-floating 1–5 star.
 *   4. **The subject may read, not edit.** The employee can acknowledge, object,
 *      and see everything; they cannot change a number their manager wrote.
 *   5. **A closed cycle is frozen.** Reopening is an admin act, recorded.
 */
import * as db from './db';
import { formatJalaliDate, jalaliToGregorian } from '../src/utils/jalali';
import { tehranIsoFromJalali, tehranJalaliOf } from './tehran-time';
import { completedOf } from './learning';
import { CYCLE_STATUS_LABEL, REVIEW_STATUS_LABEL } from '../src/types/performance';
import type {
  ReviewAnswer,
  ReviewAnswerStatus,
  ReviewCriterion,
  ReviewCycle,
  ReviewCycleInput,
  ReviewCycleStatus,
  ReviewOverview,
  ReviewSheet,
  ReviewTemplate,
} from '../src/types/performance';
import { parseJalaliDateString, toJalaliDateString } from '../src/utils/jalali';

export class PerformanceError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'PERFORMANCE_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DAY = 86_400_000;
const MAX_CRITERIA = 12;
const STATUSES: readonly ReviewCycleStatus[] = ['draft', 'open', 'closed'];

function jalali(iso: string | null): string | null {
  return iso ? formatJalaliDate(tehranJalaliOf(new Date(iso)), true) : null;
}

function dueInstant(input: unknown): string | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  const day = parseJalaliDateString(raw);
  if (!day) throw new PerformanceError('مهلت را به شکل ۱۴۰۵/۰۹/۰۱ بنویسید.', 400, 'BAD_DATE');
  return tehranIsoFromJalali(toJalaliDateString(day.year, day.month, day.day), '23:59');
}

function isAdmin(user: { role: string }): boolean {
  return user.role === 'admin' || user.role === 'owner';
}

/** Read the rubric a workspace typed. Empty rubrics are refused: no rubric, no score. */
function readCriteria(raw: unknown): ReviewCriterion[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: ReviewCriterion[] = [];
  for (const entry of list.slice(0, MAX_CRITERIA)) {
    const c = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const title = String(c.title || '').trim().slice(0, 120);
    if (title.length < 2) continue;
    const type = c.type === 'text' ? 'text' : c.type === 'choice' ? 'choice' : 'scale';
    const maxRaw = Number(c.max);
    const max = type === 'scale' ? Math.min(10, Math.max(2, Number.isFinite(maxRaw) ? Math.round(maxRaw) : 5)) : 5;
    const options = Array.isArray(c.options)
      ? Array.from(new Set(c.options.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean))).slice(0, 8)
      : [];
    if (type === 'choice' && options.length < 2) {
      throw new PerformanceError(`«${title}» از نوع انتخابی است و دست‌کم دو گزینه لازم دارد.`, 400, 'CHOICE_NEEDS_OPTIONS');
    }
    const weightRaw = Number(c.weight);
    out.push({
      id: String(c.id || db.uid('crit')).slice(0, 60),
      title,
      hint: String(c.hint || '').trim().slice(0, 400),
      type,
      max,
      options,
      weight: Number.isFinite(weightRaw) && weightRaw > 0 ? Math.min(10, Math.round(weightRaw * 10) / 10) : 1,
    });
  }
  if (!out.length) throw new PerformanceError('دست‌کم یک معیار با عنوان بنویسید؛ فرم بدون معیار، نمره هم ندارد.', 400, 'NO_CRITERIA');
  return out;
}

export function templateView(row: db.ReviewTemplateRow, usedIn: number): ReviewTemplate {
  return {
    id: row.id,
    name: row.name,
    criteria: row.criteria,
    note: row.note,
    createdAtISO: row.createdAtISO,
    createdByName: row.createdByName,
    usedIn,
  };
}

export function cycleView(row: db.ReviewCycleRow): ReviewCycle {
  const sheets = db.listReviewAnswers(row.orgId, { cycleId: row.id });
  const template = db.getReviewTemplate(row.orgId, row.templateId);
  return {
    id: row.id,
    name: row.name,
    templateId: row.templateId,
    templateName: template?.name || '(قالب حذف‌شده)',
    periodLabel: row.periodLabel,
    dueISO: row.dueISO,
    dueJalali: jalali(row.dueISO),
    status: row.status,
    createdAtISO: row.createdAtISO,
    createdByName: row.createdByName,
    counts: {
      people: sheets.length,
      draft: sheets.filter((s) => s.status === 'draft').length,
      submitted: sheets.filter((s) => s.status === 'submitted').length,
      acknowledged: sheets.filter((s) => s.status === 'acknowledged').length,
    },
    complete: sheets.length > 0 && sheets.every((s) => s.status === 'acknowledged'),
  };
}

/** The weighted mean of the scale answers, 0–100. Null when nothing was scored. */
export function scoreOf(criteria: ReviewCriterion[], answers: ReviewAnswer[]): number | null {
  let weight = 0;
  let weighted = 0;
  for (const criterion of criteria) {
    if (criterion.type !== 'scale') continue;
    const answer = answers.find((a) => a.criterionId === criterion.id);
    const value = Number(answer?.value);
    if (!Number.isFinite(value) || value <= 0) continue;
    const normalized = (value / criterion.max) * 100;
    weighted += normalized * criterion.weight;
    weight += criterion.weight;
  }
  if (!weight) return null;
  return Math.round(weighted / weight);
}

function onboardingOf(orgId: string, kind: 'hire' | 'member', id: string) {
  if (kind !== 'hire') return null;
  const plan = db.onboardingFor(orgId, id);
  if (!plan) return null;
  return {
    done: plan.tasks.filter((t) => t.done).length,
    total: plan.tasks.length,
    startDateJalali: plan.startDateJalali,
    startISO: plan.startDateISO,
  };
}

/**
 * «۹۰ روز اول» for the person being reviewed.
 *
 * A new hire's promise is in the role document of the opening they were hired
 * for — the same sentence they read before applying. Reading it back into the
 * review is the whole point of writing it: otherwise «۹۰ روز اول» is a promise
 * made once and never looked at again. It is shown as context, not checked.
 *
 * A member was not hired through this workspace, so they have no role document
 * to point at; their opening is not guessed from a job title.
 */
/** Exported for the tests: the rule «a member has no role document, and we do not guess one». */
export function rolePromiseOf(orgId: string, kind: 'hire' | 'member', id: string) {
  if (kind !== 'hire') return null;
  const plan = db.onboardingFor(orgId, id);
  const jobId = plan?.jobId || db.getResume(orgId, id)?.jobId || null;
  if (!jobId) return null;
  const job = db.getJob(orgId, jobId);
  const doc = job?.roleDoc;
  if (!job || !doc) return null;
  const success90 = String(doc.success90 || '').trim();
  const reportsTo = String(doc.reportsTo || '').trim();
  if (!success90 && !reportsTo) return null;
  const versions = doc.versions || [];
  return {
    jobId: job.id,
    jobTitle: job.roleTitle,
    success90,
    reportsTo,
    versionN: versions.length ? versions[versions.length - 1].n : null,
  };
}

/**
 * Whole days between a start date and «now» (default), never negative: a start
 * date in the future is «not started», not a negative history.
 */
export function daysBetween(fromISO: string | null | undefined, toISO: string = new Date().toISOString()): number | null {
  if (!fromISO) return null;
  const from = new Date(fromISO);
  const to = new Date(toISO);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  // Calendar days in Tehran, not 24-hour blocks: a first day that starts at 09:00
  // is «day 1» the moment the Tehran date turns, exactly like the onboarding page
  // counts (`server/onboarding.ts`). Measuring milliseconds would make the same
  // person one day younger on the review than on their own handover checklist.
  return Math.max(0, tehranDayNumber(to) - tehranDayNumber(from));
}

/** A monotonic day number for a Tehran calendar day, for subtracting two dates. */
function tehranDayNumber(d: Date): number {
  const j = tehranJalaliOf(d);
  // Through Gregorian: Jalali months are 29–31 days, so a Jalali triple is not a
  // calendar a subtraction can walk. The Gregorian date of that same Tehran day is.
  const g = jalaliToGregorian(j.year, j.month, j.day);
  return Math.round(Date.UTC(g.year, g.month - 1, g.day) / DAY);
}

export function sheetView(row: db.ReviewAnswerRow, reader: { id: string; role: string }): ReviewSheet {
  const cycle = db.getReviewCycle(row.orgId, row.cycleId);
  const template = cycle ? db.getReviewTemplate(row.orgId, cycle.templateId) : null;
  const criteria = template?.criteria || [];
  const onboard = onboardingOf(row.orgId, row.subjectKind, row.subjectId);
  const isSubject = row.subjectId === reader.id;
  const isReviewer = row.reviewerId === reader.id;
  const cycleOpen = cycle?.status !== 'closed';
  const tenureDays = onboard?.startISO ? daysBetween(onboard.startISO) : null;
  const tenureMonths = tenureDays === null ? null : Math.floor(tenureDays / 30);
  return {
    id: row.id,
    cycleId: row.cycleId,
    cycleName: cycle?.name || '',
    templateName: template?.name || '',
    subjectKind: row.subjectKind,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    reviewerKind: row.reviewerKind,
    reviewerId: row.reviewerId,
    reviewerName: row.reviewerName,
    status: row.status,
    criteria,
    answers: row.answers,
    strengths: row.strengths,
    improvements: row.improvements,
    score: scoreOf(criteria, row.answers),
    submittedAtISO: row.submittedAtISO,
    submittedAtJalali: jalali(row.submittedAtISO),
    acknowledgedAtISO: row.acknowledgedAtISO,
    acknowledgedAtJalali: jalali(row.acknowledgedAtISO),
    ackNote: row.ackNote,
    updatedAtISO: row.updatedAtISO,
    evidence: {
      training: completedOf(row.orgId, row.subjectKind, row.subjectId),
      onboarding: onboard ? { done: onboard.done, total: onboard.total, startDateJalali: onboard.startDateJalali } : null,
      tenureMonths,
      roleDoc: rolePromiseOf(row.orgId, row.subjectKind, row.subjectId),
      daysSinceStart: daysBetween(onboard?.startISO),
    },
    canEdit: cycleOpen && isReviewer && row.status === 'draft',
    canAcknowledge: cycleOpen && isSubject && row.status === 'submitted',
  };
}

export function overviewFor(orgId: string, user: { id: string; role: string }): ReviewOverview {
  const templates = db.listReviewTemplates(orgId).map((t) => templateView(t, db.listReviewCycles(orgId).filter((c) => c.templateId === t.id).length));
  const cycles = db.listReviewCycles(orgId).map(cycleView);
  const sheets = db
    .listReviewAnswers(orgId)
    .filter((a) => a.reviewerId === user.id || a.subjectId === user.id)
    .map((a) => sheetView(a, user));
  const people: ReviewOverview['people'] = [];
  for (const plan of db.listOnboarding(orgId)) {
    if (plan.status === 'cancelled') continue;
    people.push({ kind: 'hire', id: plan.resumeId, name: plan.candidateName, subtitle: plan.jobTitle || 'استخدام تازه' });
  }
  for (const member of db.listMembers(orgId)) {
    people.push({ kind: 'member', id: member.id, name: member.name, subtitle: member.title || 'عضو تیم' });
  }
  return { templates, cycles, mine: sheets, people };
}

export function createTemplate(orgId: string, actor: { id: string; name: string }, body: Record<string, unknown>): db.ReviewTemplateRow {
  const name = String(body.name || '').trim().slice(0, 120);
  if (name.length < 3) throw new PerformanceError('نام قالب را بنویسید.', 400, 'NAME_REQUIRED');
  const criteria = readCriteria(body.criteria);
  const row: db.ReviewTemplateRow = {
    id: db.uid('tpl'),
    orgId,
    name,
    criteria,
    note: String(body.note || '').trim().slice(0, 600),
    createdAtISO: new Date().toISOString(),
    createdByName: actor.name,
  };
  db.saveReviewTemplate(row);
  db.logActivity(orgId, actor, 'settings.changed', `قالب ارزیابی «${name}» با ${criteria.length} معیار ساخته شد`, {});
  return row;
}

export function updateTemplate(orgId: string, id: string, actor: { id: string; name: string }, body: Record<string, unknown>): db.ReviewTemplateRow {
  const row = db.getReviewTemplate(orgId, id);
  if (!row) throw new PerformanceError('قالب پیدا نشد.', 404, 'TEMPLATE_NOT_FOUND');
  const inUse = db.listReviewAnswers(orgId).some((a) => {
    const cycle = db.getReviewCycle(orgId, a.cycleId);
    return cycle?.templateId === id;
  });
  if (inUse) {
    throw new PerformanceError(
      'این قالب در یک دورهٔ ارزیابی استفاده شده است؛ تغییرش، فرم‌های نوشته‌شده را بی‌معنا می‌کند. قالب تازه بسازید.',
      409,
      'TEMPLATE_IN_USE'
    );
  }
  const name = String(body.name ?? row.name).trim().slice(0, 120);
  if (name.length < 3) throw new PerformanceError('نام قالب را بنویسید.', 400, 'NAME_REQUIRED');
  const next = db.saveReviewTemplate({
    ...row,
    name,
    criteria: body.criteria === undefined ? row.criteria : readCriteria(body.criteria),
    note: body.note === undefined ? row.note : String(body.note).trim().slice(0, 600),
  });
  db.logActivity(orgId, actor, 'settings.changed', `قالب ارزیابی «${name}» ویرایش شد`, {});
  return next;
}

export function deleteTemplate(orgId: string, id: string, actor: { id: string; name: string }): void {
  const row = db.getReviewTemplate(orgId, id);
  if (!row) throw new PerformanceError('قالب پیدا نشد.', 404, 'TEMPLATE_NOT_FOUND');
  if (db.listReviewCycles(orgId).some((c) => c.templateId === id)) {
    throw new PerformanceError('این قالب در یک دوره استفاده شده است و حذف نمی‌شود.', 409, 'TEMPLATE_IN_USE');
  }
  db.deleteReviewTemplate(orgId, id);
  db.logActivity(orgId, actor, 'settings.changed', `قالب ارزیابی «${row.name}» حذف شد`, {});
}

export function createCycle(orgId: string, actor: { id: string; name: string }, body: ReviewCycleInput): db.ReviewCycleRow {
  const name = String(body.name || '').trim().slice(0, 120);
  if (name.length < 3) throw new PerformanceError('نام دوره را بنویسید (مثلاً «ارزیابی پاییز ۱۴۰۵»).', 400, 'NAME_REQUIRED');
  const templateId = String(body.templateId || '');
  if (!db.getReviewTemplate(orgId, templateId)) throw new PerformanceError('قالب ارزیابی انتخاب نشده است.', 400, 'TEMPLATE_REQUIRED');
  const status = (STATUSES as readonly string[]).includes(String(body.status || '')) ? (body.status as ReviewCycleStatus) : 'draft';
  const row: db.ReviewCycleRow = {
    id: db.uid('cyc'),
    orgId,
    name,
    templateId,
    periodLabel: String(body.periodLabel || '').trim().slice(0, 80),
    dueISO: dueInstant(body.dueJalali),
    status,
    createdAtISO: new Date().toISOString(),
    createdByName: actor.name,
  };
  db.saveReviewCycle(row);
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ ارزیابی «${name}» ساخته شد (${CYCLE_STATUS_LABEL[status]})`, {});
  return row;
}

export function updateCycle(orgId: string, id: string, actor: { id: string; name: string }, body: ReviewCycleInput): db.ReviewCycleRow {
  const row = db.getReviewCycle(orgId, id);
  if (!row) throw new PerformanceError('دوره پیدا نشد.', 404, 'CYCLE_NOT_FOUND');
  const status = (STATUSES as readonly string[]).includes(String(body.status || '')) ? (body.status as ReviewCycleStatus) : row.status;
  const next = db.saveReviewCycle({
    ...row,
    name: body.name === undefined ? row.name : String(body.name).trim().slice(0, 120) || row.name,
    periodLabel: body.periodLabel === undefined ? row.periodLabel : String(body.periodLabel).trim().slice(0, 80),
    dueISO: body.dueJalali === undefined ? row.dueISO : dueInstant(body.dueJalali),
    status,
  });
  if (status !== row.status) {
    db.logActivity(orgId, actor, 'settings.changed', `دورهٔ «${row.name}» → ${CYCLE_STATUS_LABEL[status]}`, {});
  }
  return next;
}

export function deleteCycle(orgId: string, id: string, actor: { id: string; name: string }): void {
  const row = db.getReviewCycle(orgId, id);
  if (!row) throw new PerformanceError('دوره پیدا نشد.', 404, 'CYCLE_NOT_FOUND');
  const sheets = db.listReviewAnswers(orgId, { cycleId: id });
  if (sheets.some((s) => s.status !== 'draft')) {
    throw new PerformanceError('در این دوره ارزیابی فرستاده‌شده وجود دارد؛ حذفش سابقه را پاک می‌کند. دوره را ببندید.', 409, 'CYCLE_HAS_SUBMITTED');
  }
  db.deleteReviewCycle(orgId, id);
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ «${row.name}» و ${sheets.length} فرم آن حذف شد`, {});
}

/**
 * Add people to a cycle. The reviewer defaults to the person themselves only when
 * they *are* a member with no manager set — otherwise HR must name the reviewer,
 * because a review written by the subject is not a review.
 */
export function addSubjects(orgId: string, id: string, actor: { id: string; name: string }, body: Record<string, unknown>): db.ReviewAnswerRow[] {
  const cycle = db.getReviewCycle(orgId, id);
  if (!cycle) throw new PerformanceError('دوره پیدا نشد.', 404, 'CYCLE_NOT_FOUND');
  if (cycle.status === 'closed') throw new PerformanceError('این دوره بسته شده است؛ برای ارزیابی تازه، دورهٔ جدید بسازید.', 409, 'CYCLE_CLOSED');
  const template = db.getReviewTemplate(orgId, cycle.templateId);
  if (!template) throw new PerformanceError('قالب این دوره پیدا نشد.', 409, 'TEMPLATE_NOT_FOUND');
  const list = Array.isArray(body.people) ? body.people : [];
  if (!list.length) throw new PerformanceError('دست‌کم یک نفر را انتخاب کنید.', 400, 'NO_PEOPLE');

  const existing = db.listReviewAnswers(orgId, { cycleId: id });
  const stamp = new Date().toISOString();

  // Resolve and validate every person first, then write. Saving inside the
  // validation loop meant one bad row in the middle of a list left the people
  // before it in the cycle while the request answered 400.
  const wanted: { subjectKind: 'hire' | 'member'; subjectId: string; subjectName: string; reviewerKind: 'hire' | 'member'; reviewerId: string; reviewerName: string }[] = [];
  for (const raw of list.slice(0, 200)) {
    const subjectKind = (raw as any)?.kind === 'member' ? 'member' : 'hire';
    const subjectId = String((raw as any)?.id || '');
    if (!subjectId) continue;
    const subjectName =
      subjectKind === 'member'
        ? db.getUser(subjectId)?.name || ''
        : db.onboardingFor(orgId, subjectId)?.candidateName || db.getResume(orgId, subjectId)?.candidateName || '';
    if (!subjectName) throw new PerformanceError('یکی از افراد انتخاب‌شده در این فضای کاری نیست.', 400, 'UNKNOWN_PERSON');
    // The reviewer defaults to the person doing the adding — the manager. It
    // used to default to the subject for members, which made every small
    // workspace fail with «نمی‌تواند ارزیاب خودش باشد».
    const reviewerKind = (raw as any)?.reviewerKind === 'hire' ? 'hire' : 'member';
    const reviewerId = String((raw as any)?.reviewerId || actor.id);
    const reviewerName = reviewerKind === 'member' ? db.getUser(reviewerId)?.name || '' : db.onboardingFor(orgId, reviewerId)?.candidateName || '';
    if (!reviewerName) throw new PerformanceError('ارزیاب انتخاب‌شده در این فضای کاری نیست.', 400, 'UNKNOWN_REVIEWER');
    if (reviewerKind === subjectKind && reviewerId === subjectId) {
      throw new PerformanceError(
        reviewerId === actor.id
          ? 'شما نمی‌توانید ارزیاب خودتان باشید؛ یکی از همکاران را به‌عنوان ارزیاب انتخاب کنید.'
          : `«${subjectName}» نمی‌تواند ارزیاب خودش باشد؛ ارزیاب را انتخاب کنید.`,
        400,
        'SELF_REVIEW'
      );
    }
    if (existing.some((a) => a.subjectKind === subjectKind && a.subjectId === subjectId)) continue;
    if (wanted.some((w) => w.subjectKind === subjectKind && w.subjectId === subjectId)) continue;
    wanted.push({ subjectKind, subjectId, subjectName, reviewerKind, reviewerId, reviewerName });
  }

  const created: db.ReviewAnswerRow[] = [];
  for (const w of wanted) {
    const row: db.ReviewAnswerRow = {
      id: db.uid('rev'),
      orgId,
      cycleId: id,
      subjectKind: w.subjectKind,
      subjectId: w.subjectId,
      subjectName: w.subjectName,
      reviewerKind: w.reviewerKind,
      reviewerId: w.reviewerId,
      reviewerName: w.reviewerName,
      status: 'draft',
      answers: template.criteria.map((c) => ({ criterionId: c.id, value: null, note: '' })),
      strengths: '',
      improvements: '',
      overall: null,
      submittedAtISO: null,
      acknowledgedAtISO: null,
      ackNote: '',
      updatedAtISO: stamp,
    };
    db.saveReviewAnswer(row);
    created.push(row);
  }
  if (!created.length) throw new PerformanceError('همهٔ افراد انتخاب‌شده از قبل در این دوره هستند.', 409, 'ALREADY_ADDED');
  db.logActivity(orgId, actor, 'settings.changed', `${created.length} نفر به دورهٔ ارزیابی «${cycle.name}» اضافه شدند`, {});
  return created;
}

export function removeSheet(orgId: string, id: string, actor: { id: string; name: string }): void {
  const row = db.getReviewAnswer(orgId, id);
  if (!row) throw new PerformanceError('فرم پیدا نشد.', 404, 'SHEET_NOT_FOUND');
  if (row.status !== 'draft') {
    throw new PerformanceError('این ارزیابی فرستاده شده است؛ حذفش، سابقهٔ گفت‌وگو را پاک می‌کند.', 409, 'ALREADY_SUBMITTED');
  }
  const cycle = db.getReviewCycle(orgId, row.cycleId);
  if (cycle?.status === 'closed') throw new PerformanceError('دوره بسته شده است.', 409, 'CYCLE_CLOSED');
  // Only a draft can be taken out: once it is sent, the sheet is the record of a
  // conversation the employee has already read.
  db.deleteReviewAnswer(orgId, id);
  db.logActivity(orgId, actor, 'settings.changed', `«${row.subjectName}» از دورهٔ ارزیابی برداشته شد`, {});
}

/** Save the draft. Only the named reviewer, only while the cycle is open. */
export function saveSheet(orgId: string, id: string, actor: { id: string; name: string; role: string }, body: Record<string, unknown>): db.ReviewAnswerRow {
  const row = db.getReviewAnswer(orgId, id);
  if (!row) throw new PerformanceError('فرم پیدا نشد.', 404, 'SHEET_NOT_FOUND');
  const cycle = db.getReviewCycle(orgId, row.cycleId);
  if (cycle?.status === 'closed') throw new PerformanceError('این دوره بسته شده است.', 409, 'CYCLE_CLOSED');
  if (row.reviewerId !== actor.id) {
    throw new PerformanceError(`این فرم را «${row.reviewerName}» می‌نویسد؛ شما فقط می‌توانید آن را بخوانید.`, 403, 'NOT_REVIEWER');
  }
  if (row.status !== 'draft') throw new PerformanceError('این ارزیابی فرستاده شده است و دیگر ویرایش نمی‌شود.', 409, 'NOT_DRAFT');
  const template = cycle ? db.getReviewTemplate(orgId, cycle.templateId) : null;
  const criteria = template?.criteria || [];

  const incoming = Array.isArray(body.answers) ? body.answers : [];
  const answers: ReviewAnswer[] = criteria.map((criterion) => {
    const given = incoming.find((a) => String((a as any)?.criterionId || '') === criterion.id) as Record<string, unknown> | undefined;
    let value: number | string | null = null;
    if (criterion.type === 'scale') {
      const n = Number(given?.value);
      value = Number.isFinite(n) && n >= 1 ? Math.min(criterion.max, Math.round(n)) : null;
    } else if (criterion.type === 'choice') {
      const picked = String(given?.value || '');
      value = criterion.options.includes(picked) ? picked : null;
    } else {
      value = String(given?.value || '').trim().slice(0, 2000) || null;
    }
    return { criterionId: criterion.id, value, note: String(given?.note || '').trim().slice(0, 800) };
  });

  const next = db.saveReviewAnswer({
    ...row,
    answers,
    strengths: body.strengths === undefined ? row.strengths : String(body.strengths).trim().slice(0, 2000),
    improvements: body.improvements === undefined ? row.improvements : String(body.improvements).trim().slice(0, 2000),
    updatedAtISO: new Date().toISOString(),
  });
  return next;
}

/**
 * Send it to the employee. Refused unless every scale answer is filled, a score
 * below the top carries a reason, and the reviewer wrote at least one strength
 * and one improvement — a review with nothing to say is not sent.
 */
export function submitSheet(orgId: string, id: string, actor: { id: string; name: string }): db.ReviewAnswerRow {
  const row = db.getReviewAnswer(orgId, id);
  if (!row) throw new PerformanceError('فرم پیدا نشد.', 404, 'SHEET_NOT_FOUND');
  const cycle = db.getReviewCycle(orgId, row.cycleId);
  if (cycle?.status !== 'open') throw new PerformanceError('دوره در وضعیت «در جریان» نیست.', 409, 'CYCLE_NOT_OPEN');
  if (row.reviewerId !== actor.id) throw new PerformanceError('فقط نویسندهٔ فرم می‌تواند آن را بفرستد.', 403, 'NOT_REVIEWER');
  if (row.status !== 'draft') throw new PerformanceError('این ارزیابی پیش‌تر فرستاده شده است.', 409, 'NOT_DRAFT');
  const template = db.getReviewTemplate(orgId, cycle.templateId);
  const criteria = template?.criteria || [];
  const missing = criteria.filter((c) => c.type === 'scale' && !row.answers.find((a) => a.criterionId === c.id)?.value);
  if (missing.length) {
    throw new PerformanceError(`این معیارها بی‌پاسخ مانده‌اند: ${missing.map((m) => m.title).join('، ')}`, 400, 'UNANSWERED');
  }
  const unexplained = criteria
    .filter((c) => c.type === 'scale')
    .filter((c) => {
      const a = row.answers.find((x) => x.criterionId === c.id);
      return a && Number(a.value) < c.max && !a.note.trim();
    });
  if (unexplained.length) {
    throw new PerformanceError(`برای نمرهٔ کمتر از سقف، دلیل بنویسید: ${unexplained.map((m) => m.title).join('، ')}`, 400, 'NOTE_REQUIRED');
  }
  if (!row.strengths.trim() || !row.improvements.trim()) {
    throw new PerformanceError('هم «نقاط قوت» و هم «زمینهٔ بهبود» را بنویسید؛ ارزیابی بی‌هر دو، پیام اداری است.', 400, 'NARRATIVE_REQUIRED');
  }
  const stamp = new Date().toISOString();
  const next = db.saveReviewAnswer({ ...row, status: 'submitted', submittedAtISO: stamp, updatedAtISO: stamp });
  db.logActivity(
    orgId,
    actor,
    'settings.changed',
    `ارزیابی «${row.subjectName}» در دورهٔ «${cycle.name}» فرستاده شد${scoreOf(criteria, row.answers) !== null ? ` (نمرهٔ وزنی ${scoreOf(criteria, row.answers)})` : ''}`,
    {}
  );
  return next;
}

/** The employee's own signature — or their objection, kept word for word. */
export function acknowledgeSheet(orgId: string, id: string, actor: { id: string; name: string }, note: string): db.ReviewAnswerRow {
  const row = db.getReviewAnswer(orgId, id);
  if (!row) throw new PerformanceError('فرم پیدا نشد.', 404, 'SHEET_NOT_FOUND');
  // A closed period is frozen end to end — the same rule saveSheet and submitSheet
  // already enforce. Signing is the step that *ends* a review, so a signature that
  // arrives after HR closed the period would be dated inside a period that is
  // already reported on. The employee keeps the sheet, the text and their right
  // to read it; they just cannot add a signature to a closed record.
  const cycle = db.getReviewCycle(orgId, row.cycleId);
  if (cycle?.status === 'closed') {
    throw new PerformanceError('این دوره بسته شده است؛ امضا پس از بستن دوره ثبت نمی‌شود. برای پیگیری، با مدیر منابع انسانی صحبت کنید.', 409, 'CYCLE_CLOSED');
  }
  if (row.subjectId !== actor.id) throw new PerformanceError('فقط خودِ فرد می‌تواند این ارزیابی را امضا یا رد کند.', 403, 'NOT_SUBJECT');
  if (row.status !== 'submitted') throw new PerformanceError('این ارزیابی در وضعیت «فرستاده‌شده» نیست.', 409, 'NOT_SUBMITTED');
  const stamp = new Date().toISOString();
  const next = db.saveReviewAnswer({
    ...row,
    status: 'acknowledged',
    acknowledgedAtISO: stamp,
    ackNote: note.trim().slice(0, 1500),
    updatedAtISO: stamp,
  });
  db.logActivity(
    orgId,
    actor,
    'settings.changed',
    note.trim()
      ? `«${row.subjectName}» ارزیابی را دید و نظر خودش را نوشت`
      : `«${row.subjectName}» ارزیابی را دید و امضا کرد`,
    {}
  );
  return next;
}
