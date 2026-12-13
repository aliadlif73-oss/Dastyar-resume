/**
 * «پروفایل سازمان» — the parts of the company a candidate is deciding about.
 *
 * An ATS already knows what the *role* needs. It rarely knows what the *company*
 * is, so every posting reads like every other posting and nobody can answer the
 * candidate's real question: «do I want to work here?». This profile is that
 * answer, in the employer's own words — mission, the culture statements the team
 * actually chose, the benefits they really give, and the interview process they
 * really run.
 *
 * Two rules:
 *   • **nothing is invented.** A section the workspace left empty is not shown on
 *     the portal at all; no template mission statement is ever filled in.
 *   • **the culture statement is checked against the culture.** Each value is a
 *     line the team wrote plus how they *see* it day to day; a value with no
 *     «what it looks like» line is flagged in the UI as a slogan, not a value.
 */

export interface CultureValue {
  id: string;
  /** «شفافیت»، «مالکیت»، … */
  title: string;
  /** What the team says it means. */
  statement: string;
  /** What it looks like on a normal Tuesday — what a candidate can verify. */
  inPractice: string;
}

/** One step of the hiring process, as the candidate will live it. */
export interface ProcessStep {
  id: string;
  title: string;
  /** How long it takes, e.g. «۴۵ دقیقه» or «۲ روز کاری». */
  duration: string;
  /** Who they will meet, and what that conversation is for. */
  detail: string;
}

export interface OrgProfile {
  /** «مأموریت» — one paragraph, in the team's words. */
  mission: string;
  /** «چرا اینجا» — what a candidate gets that they would not get elsewhere. */
  whyUs: string;
  values: CultureValue[];
  benefits: string[];
  /** «فرایند استخدام» — the steps, in order. */
  process: ProcessStep[];
  /**
   * How long an applicant waits before hearing back, in days. 0 means «we have
   * not promised» and the portal stays silent instead of inventing a promise.
   */
  responseDays: number;
  updatedAtISO: string | null;
  updatedByName: string | null;
}

export const PROFILE_LIMITS = {
  mission: 1200,
  whyUs: 800,
  values: 6,
  benefits: 20,
  process: 8,
} as const;

export const EMPTY_ORG_PROFILE: OrgProfile = {
  mission: '',
  whyUs: '',
  values: [],
  benefits: [],
  process: [],
  responseDays: 0,
  updatedAtISO: null,
  updatedByName: null,
};

/** What the public portal may show — nothing about the person who wrote it. */
export interface PublicOrgProfile {
  mission: string;
  whyUs: string;
  values: { title: string; statement: string; inPractice: string }[];
  benefits: string[];
  process: { title: string; duration: string; detail: string }[];
  responseDays: number;
  /** True when at least one section has content, so the portal can hide the block. */
  filled: boolean;
}

/** A readiness line for the settings page: «what is missing» without a lecture. */
export interface ProfileReadiness {
  mission: boolean;
  whyUs: boolean;
  values: boolean;
  benefits: boolean;
  process: boolean;
  /** Values that are only a slogan (no «what it looks like» line). */
  sloganValues: string[];
  /** 0–100, counted from the sections above, not from character counts. */
  percent: number;
}
