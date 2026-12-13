/**
 * «سؤال‌های هر مصاحبه» — the workspace's own question bank, per stage.
 *
 * Why this exists separately from «کیت مصاحبه»: the kit is *composed* from the
 * job's criteria and a curated bank, which is a good first draft and a bad
 * permanent answer — real interviewers ask their own questions and they ask
 * different ones in the second interview than in the first. So the generated kit
 * stays a suggestion, and this is where a human writes what will actually be
 * asked, stage by stage, with a note on what a strong answer contains.
 *
 * Nothing here decides anything: a question is a prompt for a person, never a
 * score, and the answer is written by the interviewer in the feedback form.
 */
import type { Job, StageQuestion, StageQuestionBank } from '../src/types/screening';
import { stagesOf } from './db';

export class QuestionError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code: string | null = null
  ) {
    super(message);
  }
}

/** What the client may send when writing a question. */
export interface StageQuestionInput {
  stageId: string;
  text: string;
  listen: string;
  red: string;
  minutes: number;
  criterionId: string | null;
  enabled: boolean;
}

const clean = (value: unknown, max: number): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * Validate one question against *this* job: the stage must be one of the job's
 * own columns (a question filed under a stage that does not exist would never be
 * shown) and the criterion must be one of its criteria.
 */
export function readQuestionInput(job: Job, raw: unknown): StageQuestionInput {
  const body = (raw || {}) as Record<string, unknown>;
  const stages = stagesOf(job);
  const stageId = clean(body.stageId, 40);
  if (!stages.some((s) => s.id === stageId)) {
    throw new QuestionError('مرحلهٔ مصاحبه را از بین ستون‌های همین آگهی انتخاب کنید.', 400, 'UNKNOWN_STAGE');
  }
  const text = clean(body.text, 400);
  if (text.length < 8) throw new QuestionError('متن سؤال باید دست‌کم ۸ نویسه باشد.', 400, 'TEXT_TOO_SHORT');
  const criterionId = clean(body.criterionId, 40) || null;
  const criteria = job.understanding?.criteria || [];
  const minutesRaw = Number(body.minutes);
  return {
    stageId,
    text,
    listen: clean(body.listen, 400),
    red: clean(body.red, 400),
    minutes: Number.isFinite(minutesRaw) ? Math.min(30, Math.max(1, Math.round(minutesRaw))) : 5,
    // A criterion id that no longer exists is dropped rather than kept as a
    // dangling reference; the question itself stays useful.
    criterionId: criterionId && criteria.some((c) => c.id === criterionId) ? criterionId : null,
    enabled: body.enabled === undefined ? true : Boolean(body.enabled),
  };
}

/** The bank plus what the editor needs to label it — one request, no joins. */
export function bankOf(orgId: string, job: Job, rows: StageQuestion[]): StageQuestionBank {
  const stages = stagesOf(job).map((s) => ({ id: s.id, name: s.name, kind: s.kind }));
  const criteria = (job.understanding?.criteria || []).map((c) => ({
    id: c.id,
    title: c.title,
    weight: c.weight,
    mustHave: c.mustHave,
  }));
  const totals = stages.map((s) => {
    const of = rows.filter((q) => q.stageId === s.id && q.enabled);
    return { stageId: s.id, count: of.length, minutes: of.reduce((n, q) => n + q.minutes, 0) };
  });
  return { questions: rows, stages, criteria, totals };
}

/**
 * A question copied out of the generated kit, so «کیت پیشنهادی» can become the
 * workspace's own text in one click instead of being retyped.
 */
export function seedFromKit(job: Job, stageId: string, actorName: string, atISO: string, newId: () => string, kit: unknown): StageQuestion[] {
  const sections = ((kit as any)?.sections || []) as Array<{ id?: string; title?: string; questions?: any[] }>;
  const out: StageQuestion[] = [];
  let n = 0;
  for (const section of sections) {
    for (const q of Array.isArray(section.questions) ? section.questions : []) {
      const text = clean(q?.text, 400);
      if (text.length < 8) continue;
      out.push({
        id: newId(),
        stageId,
        text,
        listen: clean(q?.listen, 400),
        red: clean(q?.red, 400),
        minutes: 5,
        criterionId: clean(q?.criterionId, 40) || null,
        enabled: true,
        createdAtISO: atISO,
        createdByName: actorName,
      });
      n += 1;
      if (n >= 20) return out;
    }
  }
  return out;
}
