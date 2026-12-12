/**
 * «مدیریت عملکرد» — routes.
 *
 * Who may do what, and why:
 *   • **templates and cycles**: admins write them; every member may read them.
 *   • **a review sheet**: only its named reviewer may write or send it; only the
 *     employee may acknowledge or object. An admin who is neither can read it —
 *     audit access — but the API refuses to let them sign, because a signature
 *     that is not the person's own is worse than no signature.
 */
import express from 'express';
import * as db from '../db';
import { ctxOf, requireRole } from '../auth';
import {
  PerformanceError,
  acknowledgeSheet,
  addSubjects,
  createCycle,
  createTemplate,
  cycleView,
  deleteCycle,
  deleteTemplate,
  overviewFor,
  removeSheet,
  saveSheet,
  sheetView,
  submitSheet,
  templateView,
  updateCycle,
  updateTemplate,
} from '../performance';
import { h, str } from './util';

function fail(res: express.Response, err: unknown) {
  if (err instanceof PerformanceError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

export function performanceRoutes() {
  const r = express.Router();

  r.get(
    '/performance',
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      res.json(overviewFor(org.id, user));
    })
  );

  // ---------------------------------------------------------------- templates
  r.post(
    '/performance/templates',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = createTemplate(org.id, { id: user.id, name: user.name }, req.body || {});
        res.status(201).json({ template: templateView(row, 0) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.patch(
    '/performance/templates/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = updateTemplate(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, req.body || {});
        res.json({ template: templateView(row, 0) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.delete(
    '/performance/templates/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        deleteTemplate(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ ok: true });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  // ------------------------------------------------------------------ cycles
  r.post(
    '/performance/cycles',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = createCycle(org.id, { id: user.id, name: user.name }, req.body || {});
        res.status(201).json({ cycle: cycleView(row) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.patch(
    '/performance/cycles/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = updateCycle(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, req.body || {});
        res.json({ cycle: cycleView(row) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.delete(
    '/performance/cycles/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        deleteCycle(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ ok: true });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  /** Who is being reviewed in a cycle — admin only; the sheets carry personal data. */
  r.get(
    '/performance/cycles/:id',
    requireRole('admin'),
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      const cycle = db.getReviewCycle(org.id, str(req.params.id, 80));
      if (!cycle) return res.status(404).json({ error: 'دوره پیدا نشد.', code: 'CYCLE_NOT_FOUND' });
      const sheets = db.listReviewAnswers(org.id, { cycleId: cycle.id }).map((a) => sheetView(a, user));
      res.json({ cycle: cycleView(cycle), sheets });
    })
  );

  r.post(
    '/performance/cycles/:id/people',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const rows = addSubjects(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, req.body || {});
        res.status(201).json({ added: rows.length, cycle: cycleView(db.getReviewCycle(org.id, str(req.params.id, 80))!) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  // ------------------------------------------------------------------ sheets
  r.get(
    '/performance/sheets/:id',
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      const row = db.getReviewAnswer(org.id, str(req.params.id, 80));
      if (!row) return res.status(404).json({ error: 'فرم پیدا نشد.', code: 'SHEET_NOT_FOUND' });
      const isParticipant = row.reviewerId === user.id || row.subjectId === user.id;
      const isAdmin = user.role === 'admin' || user.role === 'owner';
      if (!isParticipant && !isAdmin) return res.status(403).json({ error: 'این ارزیابی به شما مربوط نیست.', code: 'NOT_PARTICIPANT' });
      res.json({ sheet: sheetView(row, user) });
    })
  );

  r.patch(
    '/performance/sheets/:id',
    requireRole('member'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = saveSheet(org.id, str(req.params.id, 80), user, req.body || {});
        res.json({ sheet: sheetView(row, user) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.post(
    '/performance/sheets/:id/submit',
    requireRole('member'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = submitSheet(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ sheet: sheetView(row, user) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.post(
    '/performance/sheets/:id/acknowledge',
    requireRole('member'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = acknowledgeSheet(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, str(req.body?.note, 1500));
        res.json({ sheet: sheetView(row, user) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.delete(
    '/performance/sheets/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        removeSheet(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ ok: true });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  return r;
}
