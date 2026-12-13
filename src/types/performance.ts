/**
 * «مدیریت عملکرد» — the review cycle, written so it cannot be used as a weapon.
 *
 * Every ATS-shaped product eventually gets asked for "performance reviews" and
 * most of them ship a number in a box with no evidence. This one is built the
 * opposite way:
 *
 *   • **two signatures, in order.** The reviewer writes; the employee reads and
 *     either acknowledges it or writes their objection. Both are kept verbatim —
 *     the record is the conversation, not the verdict.
 *   • **the evidence is attached.** Every answer can point at real work recorded
 *     elsewhere in the workspace (a completed onboarding plan, a finished course,
 *     a hiring outcome), and the UI shows what is linked.
 *   • **no score without a rubric.** An overall number requires the template to
 *     have criteria; a free-floating 1–5 star rating is not offered at all.
 *   • **nothing here touches a candidate.** Performance records are about people
 *     who already work here; they are never shown on a candidate page, never used
 *     by screening, and can be exported or erased per person (DSAR).
 */

export type ReviewAnswerType = 'scale' | 'text' | 'choice';
export type ReviewCycleStatus = 'draft' | 'open' | 'closed';
export type ReviewAnswerStatus = 'draft' | 'submitted' | 'acknowledged';

export const REVIEW_STATUS_LABEL: Record<ReviewAnswerStatus, string> = {
  draft: 'در حال نوشتن',
  submitted: 'فرستاده‌شده به کارمند',
  acknowledged: 'دیده و امضا شد',
};

export const CYCLE_STATUS_LABEL: Record<ReviewCycleStatus, string> = {
  draft: 'پیش‌نویس',
  open: 'در جریان',
  closed: 'بسته‌شده',
};

/** One criterion HR writes once and every cycle reuses. */
export interface ReviewCriterion {
  id: string;
  title: string;
  /** What «good» looks like, so two managers score the same thing the same way. */
  hint: string;
  type: ReviewAnswerType;
  /** For `scale`: the 1..max scale; 5 is the default and the maximum. */
  max: number;
  /** For `choice`: the options, in the order HR wrote them. */
  options: string[];
  /** Weight in the weighted mean of the scale answers. */
  weight: number;
}

export interface ReviewTemplateRowSeed {
  name: string;
  /** Which template is the default for a new cycle. */
  criteria: ReviewCriterion[];
  note: string;
}

export interface ReviewTemplate extends ReviewTemplateRowSeed {
  id: string;
  createdAtISO: string;
  createdByName: string;
  /** How many cycles have used it. */
  usedIn: number;
}

export interface ReviewCycleRowSeed {
  name: string;
  templateId: string;
  /** «۱۴۰۵/۰۷/۰۱» — the period being reviewed, free text on purpose. */
  periodLabel: string;
  dueISO: string | null;
  status: ReviewCycleStatus;
}

export interface ReviewCycle extends ReviewCycleRowSeed {
  id: string;
  createdAtISO: string;
  createdByName: string;
  dueJalali: string | null;
  templateName: string;
  counts: { people: number; draft: number; submitted: number; acknowledged: number };
  /** True when every review sheet is acknowledged (or there are none). */
  complete: boolean;
}

export interface ReviewAnswer {
  criterionId: string;
  /** 1..max for `scale`; the chosen option for `choice`; '' when unanswered. */
  value: number | string | null;
  /** Why — required for anything other than the top of the scale. */
  note: string;
}

export interface ReviewSheet {
  id: string;
  cycleId: string;
  cycleName: string;
  templateName: string;
  subjectKind: 'hire' | 'member';
  subjectId: string;
  subjectName: string;
  reviewerKind: 'hire' | 'member';
  reviewerId: string;
  reviewerName: string;
  status: ReviewAnswerStatus;
  criteria: ReviewCriterion[];
  answers: ReviewAnswer[];
  strengths: string;
  improvements: string;
  /** Weighted mean of the scale answers, 0–100. Null when nothing was scored. */
  score: number | null;
  submittedAtISO: string | null;
  submittedAtJalali: string | null;
  acknowledgedAtISO: string | null;
  acknowledgedAtJalali: string | null;
  ackNote: string;
  updatedAtISO: string;
  /** What this person actually did in the workspace, for the reviewer. */
  evidence: ReviewEvidence;
  /** May the reader edit/acknowledge it? */
  canEdit: boolean;
  canAcknowledge: boolean;
}

export interface ReviewEvidence {
  /** Courses finished while employed here. */
  training: { title: string; completedAtJalali: string | null; status: string }[];
  /** Onboarding checklist progress, when this person was hired through HOVIDA. */
  onboarding: { done: number; total: number; startDateJalali: string | null } | null;
  /** Months since the start date, when known. */
  tenureMonths: number | null;
  /**
   * «۹۰ روز اول» — the promise written in this person's role document, verbatim.
   * The reviewer reads the same sentence the candidate read before applying; it
   * is context for the review, never a score and never auto-checked.
   */
  roleDoc: { jobId: string; jobTitle: string; success90: string; reportsTo: string; versionN: number | null } | null;
  /** Days since the first working day, when the start date is known. */
  daysSinceStart: number | null;
}

export interface ReviewOverview {
  templates: ReviewTemplate[];
  cycles: ReviewCycle[];
  /** Sheets this reader may act on (their own review, or one they wrote). */
  mine: ReviewSheet[];
  people: { kind: 'hire' | 'member'; id: string; name: string; subtitle: string }[];
}

export interface ReviewCycleInput {
  name?: string;
  templateId?: string;
  periodLabel?: string;
  dueJalali?: string | null;
  status?: ReviewCycleStatus;
}
