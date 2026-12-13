/**
 * «پروفایل سازمان» — the employer's own words, kept honest.
 *
 * The one rule this file enforces: nothing is ever written that the workspace did
 * not write. There is no seeded mission statement, no default benefit list and no
 * example culture value — an empty section stays empty, and the portal hides it
 * instead of showing a template. `readiness` exists so the settings page can say
 * *what is missing* without dressing the gap up as content.
 */
import * as db from './db';
import { PROFILE_LIMITS, type OrgProfile, type ProfileReadiness, type PublicOrgProfile } from '../src/types/org-profile';

export class ProfileError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'PROFILE_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function list(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((v) => str(v, 160)).filter(Boolean))).slice(0, max);
}

/**
 * What the settings page wants to say: which sections exist, which values are
 * slogans (a title without «what it looks like on a Tuesday»), and a percentage
 * counted from the five sections — not from characters typed.
 */
export function readinessOf(profile: OrgProfile): ProfileReadiness {
  const has = {
    mission: profile.mission.trim().length >= 40,
    whyUs: profile.whyUs.trim().length >= 40,
    values: profile.values.filter((v) => v.title.trim() && v.statement.trim()).length >= 2,
    benefits: profile.benefits.filter(Boolean).length >= 3,
    process: profile.process.filter((s) => s.title.trim()).length >= 2,
  };
  const sloganValues = profile.values
    .filter((v) => v.title.trim() && !v.inPractice.trim())
    .map((v) => v.title.trim());
  const done = Object.values(has).filter(Boolean).length;
  return { ...has, sloganValues, percent: Math.round((done / 5) * 100) };
}

/** The public shape — no author, no timestamps, empty sections as empty. */
export function publicProfileOf(profile: OrgProfile | undefined | null): PublicOrgProfile {
  const p = db.normalizeOrgProfile(profile);
  const values = p.values.filter((v) => v.title.trim() && v.statement.trim());
  const benefits = p.benefits.filter(Boolean);
  const process = p.process.filter((s) => s.title.trim());
  return {
    mission: p.mission,
    whyUs: p.whyUs,
    values: values.map((v) => ({ title: v.title, statement: v.statement, inPractice: v.inPractice })),
    benefits,
    process: process.map((s) => ({ title: s.title, duration: s.duration, detail: s.detail })),
    responseDays: p.responseDays,
    filled: Boolean(p.mission || p.whyUs || values.length || benefits.length || process.length),
  };
}

/**
 * Save. Admin or owner, because this is the company speaking in public — and
 * every change lands in the activity trail with the person's name, so a
 * mission statement cannot be edited by an anonymous hand.
 */
export function saveProfile(
  orgId: string,
  actor: { id: string; name: string },
  body: Record<string, unknown>
): { profile: OrgProfile; readiness: ProfileReadiness } {
  const org = db.getOrg(orgId);
  if (!org) throw new ProfileError('فضای کاری پیدا نشد.', 404, 'ORG_NOT_FOUND');

  const mission = str(body.mission, PROFILE_LIMITS.mission);
  const whyUs = str(body.whyUs, PROFILE_LIMITS.whyUs);

  const values = (Array.isArray(body.values) ? body.values : [])
    .slice(0, PROFILE_LIMITS.values)
    .map((raw) => {
      const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return {
        id: str(v.id, 60) || db.uid('val'),
        title: str(v.title, 60),
        statement: str(v.statement, 400),
        inPractice: str(v.inPractice, 400),
      };
    })
    .filter((v) => v.title || v.statement);

  const process = (Array.isArray(body.process) ? body.process : [])
    .slice(0, PROFILE_LIMITS.process)
    .map((raw) => {
      const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return {
        id: str(s.id, 60) || db.uid('step'),
        title: str(s.title, 80),
        duration: str(s.duration, 40),
        detail: str(s.detail, 400),
      };
    })
    .filter((s) => s.title);

  const responseRaw = Number(body.responseDays);
  const responseDays = Number.isFinite(responseRaw) ? Math.min(60, Math.max(0, Math.round(responseRaw))) : 0;

  if (values.some((v) => v.inPractice.length > 0 && v.inPractice.length < 10)) {
    throw new ProfileError(
      '«در عمل چه شکلی است» را کامل‌تر بنویسید (دست‌کم ۱۰ نویسه) یا خالی بگذارید — یک جملهٔ نیمه‌کاره بدتر از نبودنش است.',
      400,
      'VALUE_PRACTICE_TOO_SHORT'
    );
  }

  const profile: OrgProfile = {
    mission,
    whyUs,
    values,
    benefits: list(body.benefits, PROFILE_LIMITS.benefits),
    process,
    responseDays,
    updatedAtISO: new Date().toISOString(),
    updatedByName: actor.name,
  };

  db.updateOrg(orgId, { profile });
  const readiness = readinessOf(profile);
  db.logActivity(
    orgId,
    actor,
    'settings.changed',
    `پروفایل سازمان (مأموریت، فرهنگ، مزایا، فرایند استخدام) به‌روز شد — ${readiness.percent}٪ کامل`,
    {}
  );
  return { profile, readiness };
}
