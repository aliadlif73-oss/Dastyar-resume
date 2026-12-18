import express from 'express';
import { createHash } from 'node:crypto';
import * as db from '../db';
import { actorOf, ctxOf, hasRole, requireRole } from '../auth';
import { buildTemplateUnderstanding, calibrate, evaluateResume, repairUnderstanding, understandJob } from '../ai/screening';
import type { AiFile } from '../ai/provider';
import { ingestDocument, labelForFileName } from '../ingest';
import { systemSettings } from '../platform';
import { assessText } from '../../src/lib/officeText';
import type { CandidateEvaluation, EmploymentType, EvaluationMeta, JobStatus, Recommendation, ResumeExportBoard, ResumeRecord, RoleDoc, ScreeningAnswers } from '../../src/types/screening';
import type { Department } from '../../src/types/app';
import { matchesSearch } from '../../src/lib/normalizeFa';
import { tehranIsoFromJalali } from '../tehran-time';
import { h, oneOf, str } from './util';
import { bankSummary, buildInterviewKit } from '../interview-kit';
import { accessPayload, blockedByJob, canSeeJob, visibleJobIds, visibleJobs } from '../job-access';
import type { JobAccessMode } from '../../src/types/screening';
import { RequisitionError, attachJob, checkAttachable, detachJob, jobRequisitionPayload } from '../requisitions';
import { QuestionError, bankOf, readQuestionInput, seedFromKit } from '../stage-questions';
import { acknowledgeRoleDoc, readRoleDoc, restoreRoleDoc } from '../role-doc';
import { toPersianDigits } from '../../src/utils/jalali';

const EMPLOYMENT: EmploymentType[] = ['full-time', 'part-time', 'contract', 'remote', 'hybrid', 'internship'];
const STATUS_LABEL: Record<JobStatus, string> = { open: 'باز', paused: 'متوقف', closed: 'بسته‌شده' };

function questionFail(res: express.Response, err: unknown): void {
  if (err instanceof QuestionError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  throw err;
}

function employmentOf(v: unknown): EmploymentType | null {
  return typeof v === 'string' && (EMPLOYMENT as string[]).includes(v) ? (v as EmploymentType) : null;
}

function departmentOf(req: express.Request, id: unknown): Department | null {
  const { org } = ctxOf(req);
  return (typeof id === 'string' && org.departments.find((d) => d.id === id)) || null;
}

function sanitizeAnswers(raw: unknown): ScreeningAnswers {
  const out: ScreeningAnswers = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 60);
    else if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === 'string').slice(0, 12).map((x) => String(x).slice(0, 60));
  }
  return out;
}

function requisitionFail(res: express.Response, err: unknown) {
  if (err instanceof RequisitionError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

function recommendationFor(score: number, t: { interview: number; review: number }): Recommendation {
  if (score >= t.interview) return 'INTERVIEW';
  if (score >= t.review) return 'REVIEW';
  return 'REJECT';
}

export function jobRoutes(): express.Router {
  const r = express.Router();

  r.get('/jobs', (req, res) => {
    const { org } = ctxOf(req);
    const status = oneOf(req.query.status, ['all', 'open', 'paused', 'closed'] as const, 'all');
    const q = str(req.query.q, 100);
    // Only the openings this person may open — the count above the list must
    // never advertise a job the list itself hides.
    const all = visibleJobs(org.id, ctxOf(req).user).filter((j) => !q || matchesSearch([j.roleTitle, j.departmentName, j.location], q));
    res.json({
      items: all.filter((j) => status === 'all' || j.status === status).map(db.toJobSummary),
      counts: {
        all: all.length,
        open: all.filter((j) => j.status === 'open').length,
        paused: all.filter((j) => j.status === 'paused').length,
        closed: all.filter((j) => j.status === 'closed').length,
      },
    });
  });

  r.post(
    '/jobs/understand',
    h(async (req, res) => {
      const { org } = ctxOf(req);
      const department = departmentOf(req, req.body?.departmentId);
      if (!department) return res.status(400).json({ error: 'دپارتمان را انتخاب کنید.' });
      const roleTitle = str(req.body?.roleTitle, 120);
      if (roleTitle.length < 2) return res.status(400).json({ error: 'عنوان فرصت شغلی را وارد کنید.' });
      try {
        const understanding = await understandJob({
          orgName: org.name,
          department,
          roleTitle,
          extraNotes: str(req.body?.extraNotes, 3000),
          location: str(req.body?.location, 80),
          employmentType: employmentOf(req.body?.employmentType),
        });
        res.json({ understanding, source: 'ai' });
      } catch (err: any) {
        res.status(503).json({ error: err?.message || 'تحلیل شغل با هوش مصنوعی ممکن نشد.', code: 'AI_FAILED', templateAvailable: true });
      }
    })
  );

  r.post('/jobs/template', (req, res) => {
    const department = departmentOf(req, req.body?.departmentId);
    if (!department) return res.status(400).json({ error: 'دپارتمان را انتخاب کنید.' });
    res.json({ understanding: buildTemplateUnderstanding(department, str(req.body?.roleTitle, 120)), source: 'template' });
  });

  r.post('/jobs', (req, res) => {
    const { org } = ctxOf(req);
    const department = departmentOf(req, req.body?.departmentId);
    if (!department) return res.status(400).json({ error: 'دپارتمان را انتخاب کنید.' });
    const roleTitle = str(req.body?.roleTitle, 120);
    if (roleTitle.length < 2) return res.status(400).json({ error: 'عنوان فرصت شغلی را وارد کنید.' });
    const understanding = repairUnderstanding(req.body?.understanding, department, roleTitle, { userEdited: true });
    if (!understanding) return res.status(400).json({ error: 'معیارهای ارزیابی ناقص است؛ دوباره تلاش کنید.' });
    // «نیازمندسنجی» is checked *before* anything is written: a refused link must
    // not leave an opening behind that nobody asked for.
    const requisitionId = str(req.body?.requisitionId, 80);
    if (requisitionId) {
      try {
        checkAttachable(org.id, requisitionId, department.id);
      } catch (err) {
        return requisitionFail(res, err);
      }
    }
    // createdBy stays the real account (delete permission); the name shows who acted.
    const job = db.createJob(org.id, { id: ctxOf(req).user.id, name: actorOf(req).name }, {
      departmentId: department.id,
      departmentName: department.name,
      roleTitle,
      extraNotes: str(req.body?.extraNotes, 3000),
      location: str(req.body?.location, 80),
      employmentType: employmentOf(req.body?.employmentType),
      understanding,
      answers: sanitizeAnswers(req.body?.answers),
      criteriaSource: req.body?.criteriaSource === 'template' ? 'template' : 'ai',
    });
    db.logActivity(org.id, actorOf(req), 'job.created', `فرصت شغلی «${job.roleTitle}» را ایجاد کرد`, { jobId: job.id });
    if (requisitionId) {
      // Already validated above; this writes the history entry and the activity line.
      try {
        attachJob(org.id, requisitionId, job.id, actorOf(req));
      } catch {
        /* the preflight passed — a race here must not fail the creation */
      }
    }
    const created = db.getJob(org.id, job.id) || job;
    res.status(201).json({ job: created, requisition: jobRequisitionPayload(org.id, created) });
  });

  r.get('/jobs/:id', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    res.json({ job, access: accessPayload(org.id, job), requisition: jobRequisitionPayload(org.id, job) });
  });

  /**
   * «کیت مصاحبه» — composed on every request from the job's own criteria (and
   * the chosen candidate's résumé), so it is never stale.
   */
  r.get('/jobs/:id/interview-kit', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const resumeId = str(req.query.resumeId, 80);
    const rec = resumeId ? db.getResume(org.id, resumeId) : null;
    if (resumeId && !rec) return res.status(404).json({ error: 'رزومه یافت نشد.' });
    if (rec && rec.jobId !== job.id) return res.status(400).json({ error: 'این کارجو به این فرصت شغلی مربوط نیست.' });
    // The workspace's own questions ride along with the generated kit: the
    // interviewer should never have to open two screens to see what to ask.
    const stages = db.stagesOf(job);
    const own = db
      .listStageQuestions(org.id, job.id)
      .filter((q) => q.enabled)
      .map((q) => ({
        id: q.id,
        stageId: q.stageId,
        stageName: stages.find((s) => s.id === q.stageId)?.name || q.stageId,
        text: q.text,
        listen: q.listen,
        red: q.red,
        minutes: q.minutes,
      }));
    res.json({ kit: { ...buildInterviewKit({ org, job, candidate: rec }), ownQuestions: own } });
  });

  /**
   * «سؤال‌های هر مصاحبه» — the workspace's own questions for this opening.
   *
   * Reading and writing are open to anyone who can see the opening (the person
   * running the interview writes the questions); who can *see* the opening is
   * decided by `blockedByJob`, not by a second rule invented here.
   */
  r.get('/jobs/:id/questions', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const rows = db.listStageQuestions(org.id, job.id);
    res.json({ bank: bankOf(org.id, job, rows) });
  });

  r.post('/jobs/:id/questions', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    try {
      const input = readQuestionInput(job, req.body);
      const row = db.saveStageQuestion({
        id: db.uid('sq'),
        orgId: org.id,
        jobId: job.id,
        ...input,
        createdAtISO: new Date().toISOString(),
        createdByName: actorOf(req).name,
      });
      res.status(201).json({ question: row, bank: bankOf(org.id, job, db.listStageQuestions(org.id, job.id)) });
    } catch (err) {
      questionFail(res, err);
    }
  });

  /**
   * «از کیت پیشنهادی بردار» — copy the composed kit's questions into the
   * workspace's own bank for a chosen stage. Copied, not referenced: if the job's
   * criteria change tomorrow, what the interviewer asked yesterday must not.
   */
  r.post('/jobs/:id/questions/import-kit', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const stageId = str(req.body?.stageId, 40);
    const stages = db.stagesOf(job);
    if (!stages.some((s) => s.id === stageId)) {
      return res.status(400).json({ error: 'مرحلهٔ مصاحبه را از بین ستون‌های همین آگهی انتخاب کنید.', code: 'UNKNOWN_STAGE' });
    }
    const existing = db.listStageQuestions(org.id, job.id).filter((q) => q.stageId === stageId);
    const kit = buildInterviewKit({ org, job, candidate: null });
    const actor = actorOf(req);
    const now = new Date().toISOString();
    const taken = new Set(existing.map((q) => q.text));
    const fresh = seedFromKit(job, stageId, actor.name, now, () => db.uid('sq'), kit).filter((q) => !taken.has(q.text));
    if (!fresh.length) {
      return res.json({ added: 0, bank: bankOf(org.id, job, db.listStageQuestions(org.id, job.id)) });
    }
    for (const q of fresh) db.saveStageQuestion({ ...q, orgId: org.id, jobId: job.id });
    res.status(201).json({ added: fresh.length, bank: bankOf(org.id, job, db.listStageQuestions(org.id, job.id)) });
  });

  r.patch('/jobs/:id/questions/:questionId', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const row = db.getStageQuestion(org.id, req.params.questionId);
    if (!row || row.jobId !== job.id) return res.status(404).json({ error: 'این سؤال در این آگهی نیست.' });
    try {
      // A partial edit keeps the fields it did not mention: the editor sends one
      // field at a time and must not silently wipe «چه چیزی را بشنویم».
      const merged = readQuestionInput(job, { ...row, ...(req.body || {}) });
      const saved = db.saveStageQuestion({ ...row, ...merged });
      res.json({ question: saved, bank: bankOf(org.id, job, db.listStageQuestions(org.id, job.id)) });
    } catch (err) {
      questionFail(res, err);
    }
  });

  r.delete('/jobs/:id/questions/:questionId', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const row = db.getStageQuestion(org.id, req.params.questionId);
    if (!row || row.jobId !== job.id) return res.status(404).json({ error: 'این سؤال در این آگهی نیست.' });
    db.deleteStageQuestion(org.id, row.id);
    res.json({ ok: true, bank: bankOf(org.id, job, db.listStageQuestions(org.id, job.id)) });
  });

  /** What the bank covers — the settings/docs page reads this instead of a static list. */
  r.get('/interview-kit/bank', (_req, res) => {
    res.json(bankSummary());
  });

  r.patch('/jobs/:id', (req, res) => {
    const { org, user } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    // «این متن به چه کسی نسبت داده می‌شود» — the role document is the promise the
    // workspace makes to a candidate, so changing it is a manager's decision.
    // Same rule as the restore route; without it a member could sign v2 and
    // rewrite it into v3, which would make the signature meaningless.
    if (req.body?.roleDoc !== undefined && !hasRole(user.role, 'admin')) {
      return res.status(403).json({ error: 'ویرایش سند شغلی در دسترس مدیر و مالک فضای کاری است.', code: 'NOT_ALLOWED' });
    }
    const prevStatus = job.status;
    if (typeof req.body?.roleTitle === 'string' && str(req.body.roleTitle, 120).length < 2) {
      return res.status(400).json({ error: 'عنوان فرصت شغلی را وارد کنید.', field: 'roleTitle' });
    }
    const status = req.body?.status ? oneOf<JobStatus>(req.body.status, ['open', 'paused', 'closed'], job.status) : undefined;
    // «مهلت درخواست»: the recruiter types a Jalali date; an empty value clears
    // it. The deadline means the end of that Tehran day, not 00:00.
    let deadline: { applyByISO: string | null; applyByJalali: string | null } | null = null;
    if (req.body?.applyBy !== undefined) {
      const raw = str(req.body.applyBy, 20).trim();
      if (!raw) deadline = { applyByISO: null, applyByJalali: null };
      else {
        const iso = tehranIsoFromJalali(raw, '23:59');
        if (!iso) return res.status(400).json({ error: 'مهلت درخواست باید یک تاریخ شمسی معتبر باشد (مثال: ۱۴۰۴/۰۸/۱۲).', field: 'applyBy' });
        deadline = { applyByISO: iso, applyByJalali: raw.replace(/[^0-9/]/g, '') };
      }
    }
    const updated = db.updateJob(org.id, job.id, {
      ...(deadline || {}),
      ...(typeof req.body?.roleTitle === 'string' ? { roleTitle: str(req.body.roleTitle, 120) } : {}),
      ...(typeof req.body?.extraNotes === 'string' ? { extraNotes: str(req.body.extraNotes, 3000) } : {}),
      ...(typeof req.body?.location === 'string' ? { location: str(req.body.location, 80) } : {}),
      ...(req.body?.employmentType !== undefined ? { employmentType: employmentOf(req.body.employmentType) } : {}),
      ...(status ? { status } : {}),
      // «نسخهٔ انگلیسی»: empty clears it, so the portal falls back honestly.
      ...(req.body?.titleEn !== undefined ? { titleEn: str(req.body.titleEn, 160) } : {}),
      ...(req.body?.descriptionEn !== undefined ? { descriptionEn: str(req.body.descriptionEn, 4000) } : {}),
      // Versioned: the previous document is the history the new one appends to.
      ...(req.body?.roleDoc !== undefined ? { roleDoc: readRoleDoc(req.body.roleDoc, actorOf(req), job.roleDoc) } : {}),
    });
    if (updated && status && status !== prevStatus) {
      db.logActivity(org.id, actorOf(req), 'job.status', `وضعیت «${updated.roleTitle}» را به «${STATUS_LABEL[status]}» تغییر داد`, { jobId: job.id });
    }
    res.json({ job: updated });
  });

  /**
   * «بازگرداندن نسخهٔ قبلی سند شغلی» — a copy forward, not a rewind: the restored
   * text becomes a new version, so the history still shows what happened.
   */
  r.post('/jobs/:id/role-doc/restore', requireRole('admin'), (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    const n = Number(req.body?.n);
    if (!Number.isFinite(n) || n < 1) return res.status(400).json({ error: 'شمارهٔ نسخه را مشخص کنید.', code: 'VERSION_REQUIRED' });
    const next = restoreRoleDoc(job.roleDoc, Math.round(n), actorOf(req));
    if (!next) return res.status(404).json({ error: 'این نسخه از سند شغلی پیدا نشد (شاید از تاریخچه حذف شده باشد).', code: 'VERSION_NOT_FOUND' });
    const updated = db.updateJob(org.id, job.id, { roleDoc: next });
    db.logActivity(org.id, actorOf(req), 'settings.changed', `سند شغلی «${job.roleTitle}» را به متن نسخهٔ ${toPersianDigits(Math.round(n))} بازگرداند (نسخهٔ ${toPersianDigits(next.versions![next.versions!.length - 1].n)})`, { jobId: job.id });
    res.json({ job: updated });
  });

  /**
   * «خواندم و تأیید می‌کنم» — any member who can see the opening signs the text
   * that is current right now. Nothing is gated on it: a missing signature is
   * information, not a lock.
   */
  r.post('/jobs/:id/role-doc/ack', requireRole('member'), (req, res) => {
    const { org, user } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (!canSeeJob(user, job)) return res.status(403).json({ error: 'به این آگهی دسترسی ندارید.', code: 'NOT_ALLOWED' });
    if (!job.roleDoc?.versions?.length) {
      return res.status(409).json({ error: 'سند شغلی هنوز نوشته نشده است؛ چیزی برای تأیید نیست.', code: 'ROLE_DOC_EMPTY' });
    }
    const next = acknowledgeRoleDoc(job.roleDoc, actorOf(req));
    const updated = db.updateJob(org.id, job.id, { roleDoc: next || job.roleDoc });
    res.json({ job: updated });
  });

  /**
   * «دسترسی به این آگهی» — narrower than a role: roles are workspace-wide, this
   * is per opening. Only an admin may hand out or take back access; a member who
   * was granted the opening can read it, not re-share it.
   */
  r.put('/jobs/:id/access', requireRole('admin'), (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    const mode: JobAccessMode = req.body?.accessMode === 'restricted' ? 'restricted' : 'everyone';
    const memberIds = new Set(db.listMembers(org.id).map((m) => m.id));
    const raw: unknown[] = Array.isArray(req.body?.allowedUserIds) ? req.body.allowedUserIds : [];
    // Only real members of this workspace, deduplicated, capped like the UI.
    const allowed = Array.from(new Set(raw.filter((id): id is string => typeof id === 'string' && memberIds.has(id)))).slice(0, 200);
    if (mode === 'restricted' && !allowed.length) {
      return res.status(400).json({
        error: 'برای محدودکردن دسترسی، دست‌کم یک نفر را انتخاب کنید؛ در غیر این صورت آگهی را روی «همهٔ اعضا» بگذارید.',
        code: 'ACCESS_MEMBERS_REQUIRED',
      });
    }
    const updated = db.updateJob(org.id, job.id, { accessMode: mode, allowedUserIds: mode === 'restricted' ? allowed : [] });
    if (!updated) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    const names = db.listMembers(org.id).filter((m) => allowed.includes(m.id)).map((m) => m.name);
    db.logActivity(
      org.id,
      actorOf(req),
      'job.access',
      mode === 'restricted'
        ? `دسترسی آگهی «${updated.roleTitle}» را به ${names.length.toLocaleString('fa-IR')} نفر محدود کرد`
        : `آگهی «${updated.roleTitle}» را برای همهٔ اعضای فضای کاری باز کرد`,
      { jobId: job.id }
    );
    res.json({ job: updated, access: accessPayload(org.id, updated) });
  });

  /**
   * «نیازمندسنجی این آگهی» — attach or detach from the job's own page. Attaching
   * spends a seat, so it goes through the same rules as the requisition page:
   * approved, same department, still open, one opening per requisition.
   */
  r.put('/jobs/:id/requisition', requireRole('member'), (req, res) => {
    const { org, user } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const actor = { id: user.id, name: user.name };
    const next = str(req.body?.requisitionId, 80);
    try {
      if (!next) {
        if (!job.requisitionId) return res.json({ job, requisition: jobRequisitionPayload(org.id, job) });
        detachJob(org.id, job.requisitionId, job.id, actor);
      } else {
        if (job.requisitionId === next) return res.json({ job, requisition: jobRequisitionPayload(org.id, job) });
        // Validate the target before letting go of the current one: a refused
        // switch must leave the opening attached where it was.
        checkAttachable(org.id, next, job.departmentId);
        if (job.requisitionId) detachJob(org.id, job.requisitionId, job.id, actor);
        attachJob(org.id, next, job.id, actor);
      }
    } catch (err) {
      return requisitionFail(res, err);
    }
    const fresh = db.getJob(org.id, job.id) || job;
    res.json({ job: fresh, requisition: jobRequisitionPayload(org.id, fresh) });
  });

  r.delete('/jobs/:id', (req, res) => {
    const { org, user } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    if (!hasRole(user.role, 'admin') && job.createdBy !== user.id) {
      return res.status(403).json({ error: 'فقط سازنده این فرصت شغلی یا مدیر فضای کاری می‌تواند آن را حذف کند.' });
    }
    db.deleteJob(org.id, job.id);
    db.logActivity(org.id, actorOf(req), 'job.deleted', `فرصت شغلی «${job.roleTitle}» را همراه رزومه‌هایش حذف کرد`);
    res.json({ ok: true });
  });

  /** Runner lifecycle: marks the job as processing / done so every teammate sees it. */
  r.post('/jobs/:id/analysis', (req, res) => {
    const { org } = ctxOf(req);
    const job = db.getJob(org.id, req.params.id);
    if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
    if (blockedByJob(req, res, job)) return;
    const state = oneOf(req.body?.state, ['start', 'cancel'] as const, 'start');
    db.updateJob(org.id, job.id, { analysisStatus: state === 'start' ? 'processing' : 'cancelled' });
    res.json({ job: db.getJob(org.id, job.id) });
  });

  // Protect identical retries within one server process. The durable marker
  // on the resume handles a later retry after a normal server restart.
  const activeExportRequests = new Map<string, Promise<ResumeRecord>>();
  r.post(
    '/jobs/:id/resume-export',
    requireRole('member'),
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      const job = db.getJob(org.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.', code: 'JOB_NOT_FOUND' });
      if (blockedByJob(req, res, job)) return;
      const { requestId, board } = req.body ?? {};
      if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
        return res.status(400).json({ error: 'شناسهٔ ورود معتبر نیست.' });
      }
      if (!(['jobvision', 'jobinja', 'other'] as unknown[]).includes(board)) {
        return res.status(400).json({ error: 'منبع فایل را مشخص کنید.' });
      }
      const fileName = str(req.body?.fileName, 200);
      const base64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
      const maxMb = systemSettings().maxFileMb;
      if (base64.length * 0.75 > maxMb * 1024 * 1024 + 2) {
        return res.status(413).json({ error: 'حجم فایل بیش از حد مجاز است.' });
      }
      if (!fileName || /[/\\]/.test(fileName) || !base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
        return res.status(400).json({ error: 'نام یا محتوای فایل معتبر نیست.' });
      }
      const original = Buffer.from(base64, 'base64');
      if (!original.length || original.length > maxMb * 1024 * 1024) {
        return res.status(400).json({ error: 'فایل خالی یا بیش از حد مجاز است.' });
      }
      const stableId = requestId.toLowerCase();
      const scope = JSON.stringify([org.id, job.id, stableId]);
      const match = (record: ResumeRecord) =>
        record.exportImport?.board === board && record.fileName === fileName &&
        record.fileHash === createHash('sha256').update(original).digest('hex');
      let replayed = true;
      let operation = activeExportRequests.get(scope);
      if (!operation) {
        const previous = db.findResumeByExportRequest(org.id, job.id, stableId);
        if (previous) {
          operation = Promise.resolve(previous);
        } else {
          if (job.status === 'closed') return res.status(409).json({ error: 'این آگهی بسته شده است.', code: 'JOB_CLOSED' });
          replayed = false;
          operation = db.saveEvaluation({
            job,
            uploadedBy: user.id,
            fileName,
            extractedText: '',
            unjudgeableReason: 'وارد شده؛ هنوز تحلیل نشده است.',
            fileBase64: base64,
            exportImport: { board: board as ResumeExportBoard, requestId: stableId },
          });
          activeExportRequests.set(scope, operation);
        }
      }
      try {
        const record = await operation;
        if (!match(record)) return res.status(409).json({ error: 'این شناسه قبلاً برای فایل دیگری استفاده شده است.', code: 'IMPORT_CONFLICT' });
        if (!(await db.flushSave(30_000))) {
          return res.status(503).json({ error: 'ثبت قطعی هنوز تأیید نشده است؛ همان فایل را دوباره امتحان کنید.', code: 'IMPORT_PENDING' });
        }
        // No candidate data is required in the receipt, especially in blind mode.
        return res.status(replayed ? 200 : 201).json({ id: record.id, replayed });
      } catch (error) {
        if (error instanceof db.JobGoneError) return res.status(404).json({ error: error.message, code: error.code });
        if (error instanceof db.ResumeImportClosedError) return res.status(409).json({ error: error.message, code: 'JOB_CLOSED' });
        if (error instanceof db.ResumeOriginalSaveError) return res.status(503).json({ error: error.message, code: 'IMPORT_RETRY' });
        throw error;
      } finally {
        if (!replayed && activeExportRequests.get(scope) === operation) activeExportRequests.delete(scope);
      }
    })
  );

  r.post(
    '/jobs/:id/evaluate',
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      const job = db.getJob(org.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'این فرصت شغلی حذف شده است.', code: 'JOB_NOT_FOUND' });
      if (blockedByJob(req, res, job)) return;
      if (job.status === 'closed') {
        return res
          .status(409)
          .json({ error: 'این فرصت شغلی بسته شده است؛ برای افزودن رزومه ابتدا آن را دوباره باز کنید.', code: 'JOB_CLOSED' });
      }
      const fileName = str(req.body?.fileName, 200);
      if (!fileName) return res.status(400).json({ error: 'نام فایل الزامی است.' });
      const fileBase64 = typeof req.body?.fileBase64 === 'string' && req.body.fileBase64.length > 50 ? (req.body.fileBase64 as string) : undefined;
      const maxMb = systemSettings().maxFileMb;
      if (fileBase64 && fileBase64.length * 0.75 > maxMb * 1024 * 1024 + 4096) {
        return res.status(413).json({ error: `حجم فایل «${fileName}» بیش از ${maxMb.toLocaleString('fa-IR')} مگابایت است.` });
      }
      const errorMessage = req.body?.errorMessage ? str(req.body.errorMessage, 300) : undefined;
      let text = typeof req.body?.extractedText === 'string' ? (req.body.extractedText as string).slice(0, 60000) : '';

      let evaluation: CandidateEvaluation | undefined;
      let reason: string | null = null;
      let meta: EvaluationMeta | null = null;
      try {
        if ((fileBase64 || text.trim()) && !errorMessage) {
          let sourceLabel = labelForFileName(fileName);
          let attachments: AiFile[] | undefined;
          let intakeWarnings: string[] = [];
          let unreadable: string | null = null;
          const clientText = assessText(text);
          // The browser sends the file only when it could not extract clean
          // text itself (scans, images, PowerPoint, e-mails, unknown formats…):
          // the server's universal intake reads it.
          if (fileBase64 && !clientText.usable) {
            const ing = await ingestDocument(Buffer.from(fileBase64, 'base64'), fileName);
            sourceLabel = ing.label;
            attachments = ing.files;
            intakeWarnings = ing.warnings;
            if (clientText.garbled || assessText(ing.text).letters > clientText.letters) text = ing.text;
            if (ing.unreadable && !ing.files.length && !assessText(text).usable) unreadable = ing.unreadable;
          }
          if (unreadable) {
            reason = unreadable;
            meta = { format: sourceLabel, industry: null, behaviorVersion: null, documentType: null, language: null, warnings: intakeWarnings };
          } else {
            const dept = org.departments.find((d) => d.id === job.departmentId);
            evaluation = await evaluateResume({
              orgName: org.name,
              job: { ...job, departmentHint: dept?.hint },
              resumeText: text,
              fileName,
              attachments,
              fileBase64: attachments ? undefined : fileBase64,
              sourceLabel,
              intakeWarnings,
            });
            reason = db.unjudgeableReasonOf(evaluation);
          }
        } else if (req.body?.unjudgeableReason) {
          reason = str(req.body.unjudgeableReason, 300);
        }
      } catch (err: any) {
        console.error('evaluate failed:', err?.message);
      }

      let record;
      try {
        record = await db.saveEvaluation({
          job,
          uploadedBy: user.id,
          fileName,
          extractedText: text,
          unjudgeableReason: reason,
          fileBase64,
          evaluation,
          meta,
          errorMessage: evaluation || reason ? undefined : errorMessage || 'تحلیل این فایل ممکن نشد؛ دوباره تلاش کنید.',
        });
      } catch (err) {
        // Deleted by a teammate while the AI was reading this file.
        if (err instanceof db.JobGoneError) return res.status(404).json({ error: err.message, code: err.code });
        throw err;
      }
      res.json({ record: db.toListItem(record), stats: db.getJob(org.id, job.id)?.stats });
    })
  );

  /** Pass 2 + finish: relative calibration, then marks the analysis complete. */
  r.post(
    '/jobs/:id/calibrate',
    h(async (req, res) => {
      const { org } = ctxOf(req);
      const job = db.getJob(org.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'فرصت شغلی یافت نشد.' });
      // Calibration rewrites the scores of the candidates in this opening and
      // hands the opening back — the same lock as the board it comes from.
      if (blockedByJob(req, res, job)) return;
      const count = Math.max(0, Math.min(1000, Number(req.body?.count) || 0));
      const pool = db
        .queryResumes(org.id, { jobId: job.id, pageSize: 100, sort: 'match' })
        .items.filter((r) => r.engine === 'ai' && ['INTERVIEW', 'REVIEW', 'REJECT'].includes(r.category));
      let adjusted = 0;
      if (pool.length > 1) {
        const t = job.understanding.thresholds;
        const chosen = new Map<string, (typeof pool)[number]>();
        pool.slice(0, 15).forEach((r) => chosen.set(r.id, r));
        for (const r of pool) {
          if (Math.abs(r.score - t.interview) <= 5 || Math.abs(r.score - t.review) <= 5) chosen.set(r.id, r);
        }
        const adjustments = await calibrate(
          job.understanding,
          Array.from(chosen.values()).map((r) => ({ id: r.id, name: r.candidateName || r.fileName, score: r.score, summary: r.summary }))
        );
        for (const [id, score] of Object.entries(adjustments)) {
          const rec = db.getResume(org.id, id);
          if (!rec || rec.score === score) continue;
          db.applyCalibration(rec, score, recommendationFor(score, t));
          adjusted++;
        }
      }
      db.recomputeJob(job.id);
      db.updateJob(org.id, job.id, { analysisStatus: 'done' });
      if (count > 0) {
        db.logActivity(org.id, actorOf(req), 'analysis.completed', `${count.toLocaleString('fa-IR')} رزومه را برای «${job.roleTitle}» تحلیل کرد`, { jobId: job.id });
      }
      res.json({ job: db.getJob(org.id, job.id), adjusted });
    })
  );

  return r;
}
