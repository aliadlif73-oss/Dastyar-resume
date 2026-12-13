/**
 * «آموزش و توسعه» — routes.
 *
 * Reading is open to every member (someone must be able to see their own course
 * list and their own progress); writing the catalogue and enrolling people is
 * `admin` and up, because a catalogue is a decision about other people's time.
 * A member moves only their own status. Nothing here sends a letter or reminds
 * anybody, and nothing gates a candidate.
 */
import express from 'express';
import * as db from '../db';
import { ctxOf, requireRole } from '../auth';
import { LearningError, archiveCourse, assign, courseView, createCourse, deleteCourse, mineOf, overviewOf, removeAssignment, setStatus, updateCourse } from '../learning';
import { h, str } from './util';

function fail(res: express.Response, err: unknown) {
  if (err instanceof LearningError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

export function learningRoutes() {
  const r = express.Router();

  r.get(
    '/training',
    h(async (req, res) => {
      const { org } = ctxOf(req);
      res.json(overviewOf(org.id));
    })
  );

  /** My own courses — the only list a plain member needs. */
  r.get(
    '/training/mine',
    h(async (req, res) => {
      const { org, user } = ctxOf(req);
      res.json({ items: mineOf(org.id, user) });
    })
  );

  r.post(
    '/training/courses',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = createCourse(org.id, { id: user.id, name: user.name }, req.body || {});
        res.status(201).json({ course: courseView(row) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.patch(
    '/training/courses/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = updateCourse(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, req.body || {});
        res.json({ course: courseView(row) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.post(
    '/training/courses/:id/archive',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = archiveCourse(org.id, str(req.params.id, 80), { id: user.id, name: user.name }, Boolean(req.body?.archived));
        res.json({ course: courseView(row) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.delete(
    '/training/courses/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        deleteCourse(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ ok: true });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.post(
    '/training/assign',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const rows = assign(org.id, { id: user.id, name: user.name }, req.body || {});
        res.status(201).json({ assigned: rows.length, overview: overviewOf(org.id) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  /**
   * Move one person's status. HR may move anybody's; a member may move only their
   * own record — the check lives here because it is about *who* is asking.
   */
  r.post(
    '/training/assignments/:id/status',
    requireRole('member'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        const row = db.getTrainingAssignment(org.id, str(req.params.id, 80));
        if (!row) return res.status(404).json({ error: 'این ثبت‌نام پیدا نشد.', code: 'ASSIGNMENT_NOT_FOUND' });
        const isSelf = row.personKind === 'member' && row.personId === user.id;
        const isAdmin = user.role === 'admin' || user.role === 'owner';
        if (!isSelf && !isAdmin) {
          return res.status(403).json({ error: 'وضعیت دورهٔ همکاران را فقط مدیر یا مالک تغییر می‌دهد.', code: 'NOT_ALLOWED' });
        }
        const updated = setStatus(org.id, row.id, { id: user.id, name: user.name }, req.body?.status);
        res.json({ assignment: { id: updated.id, status: updated.status, completedAtISO: updated.completedAtISO }, overview: overviewOf(org.id) });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  r.delete(
    '/training/assignments/:id',
    requireRole('admin'),
    (req, res) => {
      const { org, user } = ctxOf(req);
      try {
        removeAssignment(org.id, str(req.params.id, 80), { id: user.id, name: user.name });
        res.json({ ok: true });
      } catch (err) {
        fail(res, err);
      }
    }
  );

  return r;
}
