/**
 * «آموزش و توسعه» — the part of the employee lifecycle an ATS normally drops.
 *
 * The funnel ends at «استخدام شد», and then the same person needs onboarding,
 * a course, and a record that it happened. This module keeps that next step in
 * the same workspace as the hire, so «what did we train people on this year» has
 * an answer that is not a folder of PDFs.
 *
 * What it refuses to do:
 *   • **no invented courses.** A catalogue entry the workspace did not write does
 *     not exist; there is no bundled library pretending to be a curriculum.
 *   • **no fake completion.** Only the learner (or HR, on their behalf — recorded)
 *     ticks «تمام شد»; there is no auto-complete on a timer.
 *   • **nothing gated.** A course never blocks a candidate or an offer; it is a
 *     development record, not a screening gate.
 */

export type TrainingFormat = 'online' | 'in_person' | 'self_study' | 'workshop';
export type TrainingLevel = 'basic' | 'intermediate' | 'advanced';
export type TrainingAssignmentStatus = 'assigned' | 'in_progress' | 'completed' | 'dropped';

export const TRAINING_FORMAT_LABEL: Record<TrainingFormat, string> = {
  online: 'آنلاین',
  in_person: 'حضوری',
  self_study: 'خودآموز',
  workshop: 'کارگاه',
};

export const TRAINING_LEVEL_LABEL: Record<TrainingLevel, string> = {
  basic: 'مقدماتی',
  intermediate: 'میانی',
  advanced: 'پیشرفته',
};

export const TRAINING_STATUS_LABEL: Record<TrainingAssignmentStatus, string> = {
  assigned: 'در انتظار شروع',
  in_progress: 'در حال یادگیری',
  completed: 'تمام شد',
  dropped: 'رها شد',
};

export interface TrainingCourseRowSeed {
  title: string;
  provider: string;
  format: TrainingFormat;
  level: TrainingLevel;
  /** Hours of study, not «credits». 0 = the workspace did not say. */
  hours: number;
  /** What a person can do after it — the only claim the product makes. */
  outcomes: string;
  /** Where the material lives (a URL a human opens, not an embed). */
  link: string;
  /** Who it is for: a department id, or empty for everyone. */
  departmentId: string | null;
  /** True when the workspace requires it for the role (still not a hiring gate). */
  required: boolean;
  archived: boolean;
}

export interface TrainingCourse extends TrainingCourseRowSeed {
  id: string;
  createdAtISO: string;
  createdByName: string;
  assignedCount: number;
  completedCount: number;
  /** Mean progress of the people assigned, 0–100. */
  progress: number;
}

export interface TrainingAssignment {
  id: string;
  courseId: string;
  courseTitle: string;
  personKind: 'hire' | 'member';
  personId: string;
  personName: string;
  status: TrainingAssignmentStatus;
  assignedAtISO: string;
  assignedAtJalali: string;
  assignedByName: string;
  startedAtISO: string | null;
  completedAtISO: string | null;
  completedAtJalali: string | null;
  dueISO: string | null;
  dueJalali: string | null;
  /** Days past the due date while unfinished; negative = still to come. */
  overdueDays: number;
  note: string;
}

export interface TrainingOverview {
  courses: TrainingCourse[];
  assignments: TrainingAssignment[];
  counts: {
    courses: number;
    activeCourses: number;
    assigned: number;
    inProgress: number;
    completed: number;
    overdue: number;
  };
  /** Who can be enrolled: hired people and the workspace's own members. */
  people: { kind: 'hire' | 'member'; id: string; name: string; subtitle: string; departmentId: string | null }[];
  departments: { id: string; name: string }[];
}

export interface TrainingCourseInput {
  title?: string;
  provider?: string;
  format?: TrainingFormat;
  level?: TrainingLevel;
  hours?: number;
  outcomes?: string;
  link?: string;
  departmentId?: string | null;
  required?: boolean;
  archived?: boolean;
}
