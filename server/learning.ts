/**
 * «آموزش و توسعه» — the courses, and who actually finished them.
 *
 * Design decisions worth naming:
 *   • **the catalogue is the workspace's.** No bundled library, no scraped course
 *     list. If HR did not type a course, the workspace has no courses.
 *   • **assignment is a record, not a reminder.** Nothing is e-mailed from here;
 *     the person sees it in their own list and HR sees the progress.
 *   • **completion is a fact someone states.** The learner marks «تمام شد» (or HR
 *     does it for them — the name is recorded), never a timer or a percentage.
 *   • **overdue is computed, not stored.** A due date becomes late by the clock,
 *     so the number can never drift from the truth.
 */
import * as db from './db';
import { formatJalaliDate, jalaliToGregorian, parseJalaliDateString, toJalaliDateString } from '../src/utils/jalali';
import { tehranIsoFromJalali, tehranJalaliOf } from './tehran-time';
import { TRAINING_FORMAT_LABEL, TRAINING_STATUS_LABEL } from '../src/types/learning';
import type {
  TrainingAssignment,
  TrainingAssignmentStatus,
  TrainingCourse,
  TrainingCourseInput,
  TrainingCourseRowSeed,
  TrainingFormat,
  TrainingLevel,
  TrainingOverview,
} from '../src/types/learning';

export class LearningError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'LEARNING_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DAY = 86_400_000;
const FORMATS: readonly TrainingFormat[] = ['online', 'in_person', 'self_study', 'workshop'];
const LEVELS: readonly TrainingLevel[] = ['basic', 'intermediate', 'advanced'];
const STATUSES: readonly TrainingAssignmentStatus[] = ['assigned', 'in_progress', 'completed', 'dropped'];

function jalali(iso: string | null): string | null {
  return iso ? formatJalaliDate(tehranJalaliOf(new Date(iso)), true) : null;
}

/** A Jalali day («۱۴۰۵/۰۹/۰۱») → the Tehran end-of-day instant. */
function dueInstant(input: unknown): string | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  const day = parseJalaliDateString(raw);
  if (!day) throw new LearningError('مهلت را به شکل ۱۴۰۵/۰۹/۰۱ بنویسید.', 400, 'BAD_DATE');
  return tehranIsoFromJalali(toJalaliDateString(day.year, day.month, day.day), '23:59');
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  const s = String(v || '');
  return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
}

/** Everyone who can be enrolled: hired people (from the onboarding plan) + members. */
export function peopleOf(orgId: string): TrainingOverview['people'] {
  const out: TrainingOverview['people'] = [];
  // The onboarding plan stores the department *name*, so it is mapped back to
  // the workspace's own id — the enrolment dialog filters by it.
  const departments = db.getOrg(orgId)?.departments || [];
  const departmentIdByName = new Map(departments.map((d) => [d.name, d.id]));
  for (const plan of db.listOnboarding(orgId)) {
    if (plan.status === 'cancelled') continue;
    out.push({
      kind: 'hire',
      id: plan.resumeId,
      name: plan.candidateName,
      subtitle: `${plan.jobTitle || 'استخدام تازه'}${plan.startDateJalali ? ` · شروع ${plan.startDateJalali}` : ''}`,
      departmentId: (plan.departmentName && departmentIdByName.get(plan.departmentName)) || null,
    });
  }
  for (const member of db.listMembers(orgId)) {
    out.push({ kind: 'member', id: member.id, name: member.name, subtitle: member.title || 'عضو تیم', departmentId: null });
  }
  return out;
}

function nameOf(orgId: string, kind: 'hire' | 'member', id: string): string | null {
  if (kind === 'member') return db.getUser(id)?.name || null;
  const plan = db.onboardingFor(orgId, id);
  return plan?.candidateName || db.getResume(orgId, id)?.candidateName || null;
}

export function courseView(row: db.TrainingCourseRow): TrainingCourse {
  const assignments = db.listTrainingAssignments(row.orgId, { courseId: row.id });
  const completed = assignments.filter((a) => a.status === 'completed').length;
  return {
    id: row.id,
    title: row.title,
    provider: row.provider,
    format: row.format,
    level: row.level,
    hours: row.hours,
    outcomes: row.outcomes,
    link: row.link,
    departmentId: row.departmentId,
    required: row.required,
    archived: row.archived,
    createdAtISO: row.createdAtISO,
    createdByName: row.createdByName,
    assignedCount: assignments.length,
    completedCount: completed,
    progress: assignments.length ? Math.round((completed / assignments.length) * 100) : 0,
  };
}


/** Whole Tehran calendar days between two instants (never negative). */
function daysBetweenTehran(fromISO: string, toISO: string): number {
  const from = new Date(fromISO);
  const to = new Date(toISO);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  const dayNumber = (d: Date) => {
    const j = tehranJalaliOf(d);
    const g = jalaliToGregorian(j.year, j.month, j.day);
    return Math.round(Date.UTC(g.year, g.month - 1, g.day) / DAY);
  };
  return dayNumber(to) - dayNumber(from);
}

export function assignmentView(row: db.TrainingAssignmentRow, courseTitle: string): TrainingAssignment {
  const due = row.dueISO ? new Date(row.dueISO).getTime() : null;
  // Calendar days in Tehran, like every other count in the app: a due date is
  // «23:59 that day», so whole 24-hour blocks would call it overdue at 10:00 the
  // next morning by 0 days — showing a badge that says «۰ روز گذشته».
  const overdueDays =
    row.status !== 'completed' && row.status !== 'dropped' && row.dueISO
      ? Math.max(0, daysBetweenTehran(row.dueISO, new Date().toISOString()))
      : 0;
  return {
    id: row.id,
    courseId: row.courseId,
    courseTitle,
    personKind: row.personKind,
    personId: row.personId,
    personName: row.personName,
    status: row.status,
    assignedAtISO: row.assignedAtISO,
    assignedAtJalali: jalali(row.assignedAtISO) || '',
    assignedByName: row.assignedByName,
    startedAtISO: row.startedAtISO,
    completedAtISO: row.completedAtISO,
    completedAtJalali: jalali(row.completedAtISO),
    dueISO: row.dueISO,
    dueJalali: jalali(row.dueISO),
    overdueDays,
    note: row.note,
  };
}

export function overviewOf(orgId: string): TrainingOverview {
  const courses = db.listTrainingCourses(orgId).map(courseView);
  const titles = new Map(courses.map((c) => [c.id, c.title]));
  const assignments = db
    .listTrainingAssignments(orgId)
    .filter((a) => titles.has(a.courseId))
    .map((a) => assignmentView(a, titles.get(a.courseId) || ''));
  const org = db.getOrg(orgId);
  return {
    courses,
    assignments,
    counts: {
      courses: courses.length,
      activeCourses: courses.filter((c) => !c.archived).length,
      assigned: assignments.filter((a) => a.status === 'assigned').length,
      inProgress: assignments.filter((a) => a.status === 'in_progress').length,
      completed: assignments.filter((a) => a.status === 'completed').length,
      overdue: assignments.filter((a) => a.overdueDays > 0).length,
    },
    people: peopleOf(orgId),
    departments: (org?.departments || []).map((d) => ({ id: d.id, name: d.name })),
  };
}

function readCourse(orgId: string, body: TrainingCourseInput, existing?: db.TrainingCourseRow): TrainingCourseRowSeed {
  const title = String(body.title ?? existing?.title ?? '').trim().slice(0, 120);
  if (title.length < 3) throw new LearningError('عنوان دوره را بنویسید (دست‌کم ۳ نویسه).', 400, 'TITLE_REQUIRED');
  const hoursRaw = body.hours === undefined ? (existing?.hours ?? 0) : Number(body.hours);
  if (!Number.isFinite(hoursRaw) || hoursRaw < 0 || hoursRaw > 2000) {
    throw new LearningError('ساعت دوره باید عددی بین ۰ تا ۲۰۰۰ باشد.', 400, 'BAD_HOURS');
  }
  const link = String(body.link ?? existing?.link ?? '').trim().slice(0, 500);
  if (link && !/^https?:\/\//i.test(link)) {
    throw new LearningError('نشانی دوره باید با https:// شروع شود.', 400, 'BAD_LINK');
  }
  const departmentId = body.departmentId === undefined ? (existing?.departmentId ?? null) : body.departmentId ? String(body.departmentId) : null;
  if (departmentId && !(db.getOrg(orgId)?.departments || []).some((d) => d.id === departmentId)) {
    throw new LearningError('دپارتمان انتخاب‌شده معتبر نیست.', 400, 'BAD_DEPARTMENT');
  }
  return {
    title,
    provider: String(body.provider ?? existing?.provider ?? '').trim().slice(0, 120),
    format: oneOf(body.format ?? existing?.format, FORMATS, 'online'),
    level: oneOf(body.level ?? existing?.level, LEVELS, 'basic'),
    hours: Math.round(hoursRaw),
    outcomes: String(body.outcomes ?? existing?.outcomes ?? '').trim().slice(0, 800),
    link,
    departmentId,
    required: body.required === undefined ? Boolean(existing?.required) : Boolean(body.required),
    archived: body.archived === undefined ? Boolean(existing?.archived) : Boolean(body.archived),
  };
}

export function createCourse(orgId: string, actor: { id: string; name: string }, body: TrainingCourseInput): db.TrainingCourseRow {
  const input = readCourse(orgId, { ...body });
  const row: db.TrainingCourseRow = {
    id: db.uid('crs'),
    orgId,
    ...input,
    createdAtISO: new Date().toISOString(),
    createdById: actor.id,
    createdByName: actor.name,
  };
  db.saveTrainingCourse(row);
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ آموزشی «${row.title}» به کاتالوگ اضافه شد`, {});
  return row;
}

export function updateCourse(orgId: string, id: string, actor: { id: string; name: string }, body: TrainingCourseInput): db.TrainingCourseRow {
  const row = db.getTrainingCourse(orgId, id);
  if (!row) throw new LearningError('دوره پیدا نشد.', 404, 'COURSE_NOT_FOUND');
  const input = readCourse(orgId, body, row);
  const next = db.saveTrainingCourse({ ...row, ...input });
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ آموزشی «${next.title}» ویرایش شد`, {});
  return next;
}

export function archiveCourse(orgId: string, id: string, actor: { id: string; name: string }, archived: boolean): db.TrainingCourseRow {
  const row = db.getTrainingCourse(orgId, id);
  if (!row) throw new LearningError('دوره پیدا نشد.', 404, 'COURSE_NOT_FOUND');
  const next = db.saveTrainingCourse({ ...row, archived });
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ «${row.title}» ${archived ? 'بایگانی' : 'از بایگانی درآمد'}`, {});
  return next;
}

/** Deleting a course is refused once anybody has a record on it: history is not a typo. */
export function deleteCourse(orgId: string, id: string, actor: { id: string; name: string }): void {
  const row = db.getTrainingCourse(orgId, id);
  if (!row) throw new LearningError('دوره پیدا نشد.', 404, 'COURSE_NOT_FOUND');
  const used = db.listTrainingAssignments(orgId, { courseId: id });
  const finished = used.filter((a) => a.status === 'completed').length;
  if (finished > 0) {
    throw new LearningError(
      `${finished} نفر این دوره را تمام کرده‌اند؛ حذف، سابقهٔ آموزش آن‌ها را پاک می‌کند. به‌جایش «بایگانی» کنید.`,
      409,
      'COURSE_HAS_COMPLETIONS'
    );
  }
  db.deleteTrainingCourse(orgId, id);
  db.logActivity(orgId, actor, 'settings.changed', `دورهٔ «${row.title}» و ${used.length} ثبت‌نام آن حذف شد`, {});
}

/**
 * Enrol people in a course. `people` is a list of `{kind,id}`; anyone already
 * enrolled is skipped (not duplicated), and an unknown person is refused by name
 * so HR sees which row was wrong instead of a silent partial save.
 */
export function assign(orgId: string, actor: { id: string; name: string }, body: { courseId?: unknown; people?: unknown; dueJalali?: unknown; note?: unknown }): db.TrainingAssignmentRow[] {
  const courseId = String(body.courseId || '');
  const course = db.getTrainingCourse(orgId, courseId);
  if (!course) throw new LearningError('دوره پیدا نشد.', 404, 'COURSE_NOT_FOUND');
  if (course.archived) throw new LearningError('این دوره بایگانی شده است؛ اول از بایگانی درش بیاورید.', 409, 'COURSE_ARCHIVED');
  const people = Array.isArray(body.people) ? body.people : [];
  if (!people.length) throw new LearningError('دست‌کم یک نفر را انتخاب کنید.', 400, 'NO_PEOPLE');

  const dueISO = dueInstant(body.dueJalali);
  const note = String(body.note || '').trim().slice(0, 400);
  const existing = db.listTrainingAssignments(orgId, { courseId });
  const stamp = new Date().toISOString();
  const created: db.TrainingAssignmentRow[] = [];

  // Two passes: check every row, *then* write. Writing inside the validation
  // loop meant a bad id in the middle of a list left the first people enrolled
  // while the request answered 400 — a partial save the caller never agreed to.
  const wanted: { kind: 'hire' | 'member'; personId: string; name: string }[] = [];
  for (const raw of people.slice(0, 200)) {
    const kind = (raw as any)?.kind === 'member' ? 'member' : 'hire';
    const personId = String((raw as any)?.id || '');
    const name = personId ? nameOf(orgId, kind, personId) : null;
    if (!name) throw new LearningError('یکی از افراد انتخاب‌شده در این فضای کاری نیست؛ صفحه را دوباره بارگذاری کنید.', 400, 'UNKNOWN_PERSON');
    if (existing.some((a) => a.personKind === kind && a.personId === personId)) continue;
    if (wanted.some((w) => w.kind === kind && w.personId === personId)) continue;
    wanted.push({ kind, personId, name });
  }

  for (const { kind, personId, name } of wanted) {
    const row: db.TrainingAssignmentRow = {
      id: db.uid('trn'),
      orgId,
      courseId,
      personKind: kind,
      personId,
      personName: name,
      status: 'assigned',
      assignedAtISO: stamp,
      assignedByName: actor.name,
      startedAtISO: null,
      completedAtISO: null,
      dueISO,
      note,
    };
    db.saveTrainingAssignment(row);
    created.push(row);
    existing.push(row);
  }

  if (!created.length) {
    throw new LearningError('همهٔ افراد انتخاب‌شده از قبل در این دوره ثبت‌نام شده‌اند.', 409, 'ALREADY_ASSIGNED');
  }
  db.logActivity(
    orgId,
    actor,
    'settings.changed',
    `«${course.title}» برای ${created.length} نفر ثبت شد${dueISO ? ` با مهلت ${jalali(dueISO)}` : ''}`,
    {}
  );
  return created;
}

/**
 * Move one assignment. Only forward-and-back between `assigned` / `in_progress` /
 * `completed` / `dropped` — and completion records who said so.
 */
export function setStatus(
  orgId: string,
  id: string,
  actor: { id: string; name: string },
  status: unknown
): db.TrainingAssignmentRow {
  const row = db.getTrainingAssignment(orgId, id);
  if (!row) throw new LearningError('این ثبت‌نام پیدا نشد.', 404, 'ASSIGNMENT_NOT_FOUND');
  // An unknown status must be refused, not silently treated as «no change»:
  // the UI would report success for something that never happened.
  const wanted = typeof status === 'string' ? (status as TrainingAssignmentStatus) : null;
  if (!wanted || !STATUSES.includes(wanted)) {
    throw new LearningError('وضعیت نامعتبر است؛ یکی از «ثبت‌نام‌شده»، «در حال یادگیری»، «تمام‌شده» یا «رها شد» را انتخاب کنید.', 400, 'BAD_STATUS');
  }
  const next = wanted;
  if (next === row.status) return row;
  const course = db.getTrainingCourse(orgId, row.courseId);
  const stamp = new Date().toISOString();
  const updated = db.saveTrainingAssignment({
    ...row,
    status: next,
    startedAtISO: next === 'in_progress' && !row.startedAtISO ? stamp : row.startedAtISO,
    completedAtISO: next === 'completed' ? stamp : next === 'assigned' || next === 'in_progress' ? null : row.completedAtISO,
  });
  db.logActivity(
    orgId,
    actor,
    'settings.changed',
    `«${course?.title || 'دوره'}» برای «${row.personName}» → ${TRAINING_STATUS_LABEL[next]}`,
    {}
  );
  return updated;
}

export function removeAssignment(orgId: string, id: string, actor: { id: string; name: string }): void {
  const row = db.getTrainingAssignment(orgId, id);
  if (!row) throw new LearningError('این ثبت‌نام پیدا نشد.', 404, 'ASSIGNMENT_NOT_FOUND');
  if (row.status === 'completed') {
    throw new LearningError('این دوره تمام شده است؛ سابقه‌اش پاک نمی‌شود. در صورت نیاز وضعیت را «رها شد» کنید.', 409, 'ALREADY_COMPLETED');
  }
  db.deleteTrainingAssignment(orgId, id);
  db.logActivity(orgId, actor, 'settings.changed', `ثبت‌نام «${row.personName}» در دوره حذف شد`, {});
}

/**
 * My own training — what a member sees on their page: the courses assigned to
 * them, with the status only they (or HR) can move.
 */
export function mineOf(orgId: string, user: { id: string; role: string }): TrainingAssignment[] {
  const titles = new Map(db.listTrainingCourses(orgId).map((c) => [c.id, c.title]));
  // «my courses» is this member's own record — not a row that happens to carry
  // the same string as a hire's id (the two live in different tables).
  const rows = db.listTrainingAssignments(orgId, { personId: user.id, personKind: 'member' }).filter((a) => titles.has(a.courseId));
  return rows.map((a) => assignmentView(a, titles.get(a.courseId) || ''));
}

export function statusLabel(status: TrainingAssignmentStatus): string {
  return TRAINING_STATUS_LABEL[status];
}

export function formatLabel(format: TrainingFormat): string {
  return TRAINING_FORMAT_LABEL[format];
}

/** Used by the performance module: what has this person finished? */
export function completedOf(orgId: string, personKind: 'hire' | 'member', personId: string) {
  const titles = new Map(db.listTrainingCourses(orgId).map((c) => [c.id, c.title]));
  return db
    .listTrainingAssignments(orgId, { personId, personKind })
    .filter((a) => titles.has(a.courseId))
    .map((a) => ({
      title: titles.get(a.courseId) || '',
      completedAtJalali: jalali(a.completedAtISO),
      status: a.status,
    }));
}

/** Exported for the tests: the same due-date rule the API applies. */
export { dueInstant, toJalaliDateString };
