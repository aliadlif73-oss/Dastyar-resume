// ================================================================
// HOVIDA («هویدا») — shared domain types for resume screening.
// Used by both the React client and the Express server.
// ================================================================

import type { PipelineStage } from './pipeline';
import type { EeoAnswer } from './eeo';

export type Recommendation = 'INTERVIEW' | 'REVIEW' | 'REJECT';
/**
 * Internal AI category codes. They are never shown raw in the UI: the client
 * maps them to match-level labels («تطابق بالا / نیازمند بررسی / تطابق پایین /
 * اطلاعات ناکافی») — the AI describes the match, a human makes the decision.
 */
export type ResumeCategory = 'INTERVIEW' | 'REVIEW' | 'REJECT' | 'UNJUDGEABLE' | 'ERROR';
export type Confidence = 'high' | 'medium' | 'low';
export type AnalysisEngine = 'ai' | 'local';

/** Human decision on a candidate. `none` = nobody has decided yet. */
export type DecisionStatus = 'none' | 'approved' | 'rejected' | 'review';
export type DecidedStatus = Exclude<DecisionStatus, 'none'>;

/** `standard` = fast screening pass, `deep` = user-requested evidence-by-evidence review. */
export type AnalysisMode = 'standard' | 'deep';

export interface Criterion {
  id: string;
  title: string;
  weight: number; // sums to 100 across criteria
  mustHave: boolean;
}

// ---------- Screening questionnaire ----------

export type QuestionKind = 'knockout' | 'bonus';

export interface BooleanQuestion {
  id: string;
  kind: QuestionKind;
  type: 'boolean';
  label: string;
  weight: number;
  defaultChecked: boolean;
}

export interface SingleChoiceQuestion {
  id: string;
  kind: QuestionKind;
  type: 'single';
  label: string;
  weight: number;
  options: { value: string; label: string }[];
  defaultValue: string;
}

export interface MultiChoiceQuestion {
  id: string;
  kind: QuestionKind;
  type: 'multi';
  label: string;
  weight: number;
  options: { value: string; label: string }[];
  defaultValues: string[];
}

export type ScreeningQuestion = BooleanQuestion | SingleChoiceQuestion | MultiChoiceQuestion;

/** Answers keyed by question id: boolean → boolean, single → string, multi → string[] */
export type ScreeningAnswers = Record<string, boolean | string | string[]>;

export interface Thresholds {
  interview: number; // 70-85
  review: number; // 45-60
}

export interface JobUnderstanding {
  department: string;
  departmentId: string;
  roleTitle: string;
  seniority: string;
  plainExplanation: string;
  thresholds: Thresholds;
  criteria: Criterion[];
  questions: ScreeningQuestion[];
}

/** Where a job's criteria came from — shown honestly in the UI. */
export type CriteriaSource = 'ai' | 'template';

// ---------- Resume evaluation ----------

export interface CandidateContact {
  phone: string | null;
  email: string | null;
  city: string | null;
}

export interface CandidateFacts {
  yearsExperience: number | null;
  education: string | null;
  lastRole: string | null;
  skills: string[];
  expectedSalary: string | null;
}

export interface CriterionScore {
  criterionId: string;
  title?: string;
  score: number; // 0-100
  rationale: string;
  evidence: string; // real quote from the resume
}

export interface EvidencePoint {
  point: string;
  evidence: string;
  severity?: 'knockout' | 'major' | 'minor';
}

export interface EvaluationFlags {
  irrelevant: boolean;
  insufficientInfo: boolean;
  scannedNoText: boolean;
  /** The file is not a resume (cover letter only, certificate, ID card, job ad…). */
  notResume?: boolean;
  /** The file holds more than one person's resume; the first/main one was evaluated. */
  multipleCandidates?: boolean;
  /** Parts of the document could not be read (blurry scan, cut pages…). */
  partiallyReadable?: boolean;
  /** Only the AI can read this file (scan, photo, audio…) and it was unavailable — re-run later. */
  needsAi?: boolean;
}

/** How a resume was read and judged — shown in the candidate panel and admin reports. */
export interface EvaluationMeta {
  /** Human label of the source format, e.g. «PDF اسکن‌شده», «پاورپوینت». */
  format: string | null;
  /** Industry guide applied by the behaviour system. */
  industry: string | null;
  behaviorVersion: number | null;
  /** resume | cover_letter | certificate | … (AI-detected). */
  documentType: string | null;
  language: string | null;
  warnings: string[];
}

/** Extra output of a user-requested deep review. Only filled by the AI engine. */
export interface DeepFindings {
  focusPoints: string[];
  interviewQuestions: string[];
  risks: string[];
}

export interface CandidateEvaluation {
  candidateName: string | null;
  contact: CandidateContact;
  facts: CandidateFacts;
  criterionScores: CriterionScore[];
  score: number;
  confidence: Confidence;
  engine: AnalysisEngine;
  recommendation: Recommendation;
  summary: string;
  whyCategory: string;
  strengths: EvidencePoint[];
  weaknesses: EvidencePoint[];
  knockoutMisses: string[];
  tags: string[];
  bankSuggested: boolean;
  flags: EvaluationFlags;
  deepFindings?: DeepFindings | null;
  meta?: EvaluationMeta;
}

// ---------- Jobs («فرصت شغلی») ----------

export type JobStatus = 'open' | 'paused' | 'closed';
export type AnalysisStatus = 'idle' | 'processing' | 'done' | 'cancelled';
export type EmploymentType = 'full-time' | 'part-time' | 'contract' | 'remote' | 'hybrid' | 'internship';

export interface JobStats {
  total: number;
  interview: number;
  review: number;
  reject: number;
  unjudgeable: number;
  error: number;
  /** Human decisions */
  approved: number;
  rejected: number;
  reviewDecision: number;
  /** Analysed candidates with no human decision yet (excludes errors). */
  undecided: number;
  avgScore: number;
}

/** Who may open an opening: everybody in the workspace, or a named list. */
export type JobAccessMode = 'everyone' | 'restricted';

/** What the «دسترسی» dialog needs: the rule, the chosen people and the team. */
export interface JobAccessPayload {
  accessMode: JobAccessMode;
  allowedUserIds: string[];
  members: { id: string; name: string; email: string; role: 'owner' | 'admin' | 'member'; isCreator: boolean }[];
}

/**
 * The role document. Kept separate from `understanding` on purpose: the AI's
 * reading must never overwrite the manager's own words, and vice versa.
 */
export interface RoleDoc {
  /** What this person is responsible for, in bullets («هر خط یک مسئولیت»). */
  responsibilities: string;
  /** Must-haves a human wrote. */
  requirements: string;
  /** «۹۰ روز اول» — what done looks like. */
  success90: string;
  /** Who they report to, as the team writes it. */
  reportsTo: string;
  /** People on the team, when the manager wants it public. */
  teamSize: number | null;
  /** When it was last edited, so «who changed the role» has an answer. */
  updatedAtISO: string | null;
  updatedByName: string | null;
  /**
   * Every published version, oldest first. Appended (never rewritten) each time
   * the four human fields change — so «which role document was the candidate
   * looking at when they applied» has an answer, and a rewrite cannot erase it.
   */
  versions?: RoleDocVersion[];
}

/** How many versions are kept; older ones fall off the front. Shown in the UI. */
export const ROLE_DOC_VERSION_CAP = 30;

export interface RoleDocVersion {
  /** 1-based and increasing; the newest version is `versions.length`. */
  n: number;
  atISO: string;
  byName: string | null;
  responsibilities: string;
  requirements: string;
  success90: string;
  reportsTo: string;
  teamSize: number | null;
  /**
   * «خواندم و تأیید می‌کنم» — who signed *this* text, and when.
   *
   * The signature belongs to a version, not to the document: if the role is
   * rewritten tomorrow, yesterday's signatures stay attached to yesterday's
   * words and the new text starts unsigned. Nothing here is required to publish
   * a role or to run a hiring process.
   */
  acks?: RoleDocAck[];
}

/** One person's signature under one version of the role document. */
export interface RoleDocAck {
  /** Members of the team (`member`) — a candidate never signs an internal doc. */
  kind: 'member';
  id: string;
  name: string;
  atISO: string;
  /** The version that was read; equal to the version this list belongs to. */
  n: number;
}

export interface Job {
  id: string;
  orgId: string | null;
  createdBy: string | null;
  createdByName: string | null;
  departmentId: string;
  departmentName: string;
  roleTitle: string;
  extraNotes: string;
  location: string;
  employmentType: EmploymentType | null;
  understanding: JobUnderstanding;
  answers: ScreeningAnswers;
  criteriaSource: CriteriaSource;
  status: JobStatus;
  analysisStatus: AnalysisStatus;
  /**
   * «سند شغلی» — the role written down, not just inferred: what the person owns,
   * what they must know, what success looks like after 90 days, and where they
   * sit. The criteria stay the screening rules; this is the human document that
   * a candidate and a new hire both read.
   */
  roleDoc?: RoleDoc;
  /**
   * «نسخهٔ انگلیسی آگهی» — what the bilingual portal shows to an English reader.
   * Empty means the posting is Persian-only and the portal says so; HOVIDA never
   * puts a machine translation in the employer's mouth.
   */
  titleEn?: string | null;
  descriptionEn?: string | null;
  /** Listed on the public career portal (`/careers/<slug>`). */
  isPublic?: boolean;
  publishedAtISO?: string | null;
  /**
   * «مهلت درخواست» — end of the stated Jalali day, in ISO. After it the opening
   * is no longer advertised (and `JobPosting.validThrough` says the same thing),
   * so a candidate never applies to a listing that quietly expired.
   */
  applyByISO?: string | null;
  /** The same deadline as the recruiter typed it (۱۴۰۴/۰۸/۱۲), for display. */
  applyByJalali?: string | null;
  /**
   * «دسترسی به این آگهی» — `everyone` (default) is how every other hiring tool
   * starts. `restricted` hides the opening, its candidates and their files from
   * members who are not on `allowedUserIds`; admins and the creator always see
   * it. Confidential searches (a CFO, a founder's replacement) are the reason.
   */
  accessMode?: JobAccessMode;
  /** Only meaningful with `accessMode: 'restricted'`. Members, never outside users. */
  allowedUserIds?: string[];
  /**
   * «نیازمندسنجی» — the approved requisition this opening spends headcount from.
   * `null` means no requisition; when the workspace turns the gate on, such an
   * opening cannot be published on the public portal.
   */
  requisitionId?: string | null;
  /** The board's columns for this opening (defaults applied when absent). */
  stages?: PipelineStage[];
  stats: JobStats;
  createdAtJalali: string;
  createdAtISO: string;
  updatedAtISO: string;
}

export type JobSummary = Omit<Job, 'understanding' | 'answers'> & {
  criteriaCount: number;
  thresholds: Thresholds;
};

// ---------- Candidates ----------

export interface AnalysisHistoryEntry {
  score: number;
  atJalali: string;
  atISO?: string;
  reason: 'initial' | 'rerun' | 'deep' | 'calibration';
  engine: AnalysisEngine;
  mode?: AnalysisMode;
}

/** Where a candidate came from — set for sourced profiles, null for uploads. */
export interface ResumeSource {
  /**
   * Where the candidate came from: `careers` = the public career portal,
   * `referral` = a colleague's referral link, `linkedin` = a sourced profile or
   * a CSV export.
   */
  kind: 'linkedin' | 'careers' | 'referral';
  profileUrl: string;
  headline: string;
  company: string | null;
  location: string;
  openToWork: boolean;
  /** The sourcing search that found this profile. */
  searchId: string | null;
  /** For `referral`: the colleague the candidate names (free text, never resolved). */
  referrer?: string | null;
  /** «چطور با ما آشنا شدید؟» — kept as answered, for the source-of-hire report. */
  heardFrom?: string | null;
}

export type ResumeExportBoard = 'jobvision' | 'jobinja' | 'other';

export interface ResumeRecord {
  id: string;
  jobId: string;
  orgId: string | null;
  uploadedBy: string | null;
  departmentId: string;
  departmentName: string;
  roleTitle: string | null;
  fileName: string;
  /** SHA-256 of the uploaded file — one of the duplicate signals. */
  fileHash?: string | null;
  filePath: string | null;
  fileSize: number | null;
  extractedText: string;
  /**
   * «سند شغلی در لحظهٔ درخواست» — the version number the candidate could read
   * when they applied. Stored as a number, not a copy: the text lives once on the
   * job, and `roleDoc.versions` still holds that version if it was replaced.
   */
  roleDocVersionAtApply?: number | null;
  /** Present when the candidate was added from a sourcing search. */
  source?: ResumeSource | null;
  /** A manually selected export file; not proof of a job-board connection. */
  exportImport?: { board: ResumeExportBoard; requestId: string };
  unjudgeableReason: string | null;
  errorMessage: string | null;

  candidateName: string | null;
  contact: CandidateContact | null;
  facts: CandidateFacts | null;
  criterionScores: CriterionScore[];
  score: number;
  confidence: Confidence | null;
  engine: AnalysisEngine | null;
  recommendation: Recommendation | null;
  summary: string;
  whyCategory: string;
  strengths: EvidencePoint[];
  weaknesses: EvidencePoint[];
  knockoutMisses: string[];
  tags: string[];
  bankSuggested: boolean;
  flags: EvaluationFlags | null;
  deepFindings: DeepFindings | null;
  analysisMeta?: EvaluationMeta | null;

  category: ResumeCategory;
  rankInCategory: number | null;
  analysisHistory: AnalysisHistoryEntry[];

  /**
   * Duplicate screening: compared only against earlier resumes of the same
   * workspace and department («اولین غربالگری»). `unknown` = no identifying
   * signal yet (e.g. unreadable file), so neither «تکراری» nor «جدید».
   */
  novelty?: ResumeNovelty;
  duplicateOf?: DuplicateLink | null;

  /** Talent pool («بانک استعداد») */
  inBank: boolean;
  bankDepartmentId: string | null;
  bankNote: string | null;
  bankTags: string[];
  addedToBankAtJalali: string | null;
  addedToBankAtISO: string | null;

  /** Which column of the pipeline board this candidate sits in. */
  stageId?: string | null;

  /**
   * «برابری فرصت‌ها» — the candidate's own, voluntary answer. It is **never**
   * sent to a member: it is stripped from every candidate payload and appears
   * only as a suppressed aggregate in the EEO report. Screening never reads it.
   */
  eeo?: EeoAnswer | null;

  messageStatus: 'none' | 'sent';
  lastMessagedAtJalali: string | null;

  decisionStatus: DecisionStatus;
  decidedAtJalali: string | null;
  decidedAtISO: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  deepAnalysisAtJalali: string | null;

  createdAtISO: string;
  createdAtJalali: string;
  updatedAtISO: string;
  /** Set when the retention policy stripped the personal data but kept the numbers. */
  anonymizedAtISO?: string | null;
  /**
   * The server removed the identity from this copy because «غربالگری بی‌طرف»
   * is on. The record on disk still has it; `POST /resumes/:id/reveal` returns
   * it once, and writes the reveal to the workspace history.
   */
  blindHidden?: boolean;
}

/** Lightweight list shape: the extracted resume text stays on the server. */
export type ResumeListItem = Omit<ResumeRecord, 'extractedText'>;

export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export type ResumeNovelty = 'new' | 'duplicate' | 'unknown';
export type DuplicateReason = 'file' | 'text' | 'email' | 'phone';
export type NoveltyFilter = 'all' | 'new' | 'duplicate' | 'unknown';

export interface DuplicateLink {
  resumeId: string;
  jobId: string;
  roleTitle: string | null;
  createdAtISO: string;
  reason: DuplicateReason;
}

export type MatchFilter = 'all' | 'high' | 'review' | 'low' | 'insufficient';
export type DecisionFilter = 'all' | 'undecided' | 'pending' | 'approved' | 'rejected' | 'review';
export type ResumeSort = 'match' | 'newest' | 'oldest' | 'experience' | 'name' | 'decided';

export interface ResumeQuery {
  jobId?: string;
  /** Narrowing for job-level access: only résumés of these openings. */
  jobIds?: string[];
  match?: MatchFilter;
  decision?: DecisionFilter;
  q?: string;
  departmentId?: string;
  minScore?: number;
  minYears?: number;
  fromJalali?: string;
  toJalali?: string;
  sort?: ResumeSort;
  /** «جدید»، «تکراری» یا فاقد اطلاعات کافی برای تطبیق. */
  novelty?: NoveltyFilter;
  page?: number;
  pageSize?: number;
}

export interface ResumeCounts {
  all: number;
  novel: number;
  duplicate: number;
  unknownNovelty: number;
  high: number;
  review: number;
  low: number;
  insufficient: number;
  undecided: number;
  pending: number;
  approved: number;
  rejected: number;
  reviewDecision: number;
}

export interface ResumePage extends PagedResult<ResumeListItem> {
  counts: ResumeCounts;
}

// ---------- Client-side upload queue ----------

export type FileProcessingStatus =
  | 'idle'
  | 'extracting'
  | 'queued'
  | 'evaluating'
  | 'success'
  | 'error'
  | 'unjudgeable';

export interface ResumeFileItem {
  id: string;
  file?: File;
  name: string;
  size: number;
  extractedText?: string;
  unjudgeableReason?: string;
  status: FileProcessingStatus;
  errorMessage?: string;
  recordId?: string;
  category?: ResumeCategory;
  score?: number;
}

export interface ScreeningProgressUpdate {
  items: ResumeFileItem[];
  currentEvaluatingName?: string;
  activeEvaluatingNames?: string[];
  processedCount: number;
  totalCount: number;
  statusText: string;
  subStatusText?: string;
  phase?: 'extracting' | 'evaluating' | 'calibrating' | 'done';
  extractedCount?: number;
  estimatedSecondsRemaining?: number;
  speedPerMinute?: number;
  overallPercent?: number;
  warningText?: string;
}

// ---------- Messages ----------

export type MessageKind = 'INTERVIEW_INVITE' | 'INFO_REQUEST' | 'BANK_NOTICE' | 'REJECTION';

export interface DraftMessage {
  kind: MessageKind;
  subject: string;
  body: string;
  engine: AnalysisEngine;
}

/**
 * «سؤال‌های هر مصاحبه» — the workspace's own bank, stage by stage.
 *
 * The generated kit is a starting point composed from the job's criteria; this is
 * where HR replaces it with what they actually ask. A question belongs to a
 * *stage* (not to a title) because the second interview asks different things
 * than the first, and an interviewer opening the room should see the questions
 * for that stage, in the order HR wrote them.
 */
export interface StageQuestion {
  id: string;
  stageId: string;
  text: string;
  /** What a strong answer contains — the interviewer listens for these. */
  listen: string;
  /** A warning sign. */
  red: string;
  /** Minutes this question deserves, so the stage has a length. */
  minutes: number;
  /** Id of the job criterion it probes, when it maps to one. */
  criterionId: string | null;
  /** Bank questions can be switched off for one opening without being deleted. */
  enabled: boolean;
  createdAtISO: string;
  createdByName: string | null;
}

/** Everything the stage-question editor needs in one request. */
export interface StageQuestionBank {
  questions: StageQuestion[];
  stages: Array<{ id: string; name: string; kind: string }>;
  criteria: Array<{ id: string; title: string; weight: number; mustHave: boolean }>;
  /** Per stage: how many questions and how many minutes they add up to. */
  totals: Array<{ stageId: string; count: number; minutes: number }>;
}

/** What the stage-question editor sends. Everything but stage and text is optional. */
export interface StageQuestionInput {
  stageId: string;
  text: string;
  listen?: string;
  red?: string;
  minutes?: number;
  criterionId?: string | null;
  enabled?: boolean;
}
