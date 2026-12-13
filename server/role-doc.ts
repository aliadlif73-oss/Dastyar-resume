/**
 * «سند شغلی» — the role document, bounded, attributed, and versioned.
 *
 * Two rules that matter more than the fields:
 *
 *   • **a human wrote it.** The AI's reading of a role lives in `understanding`
 *     and drives screening; this document is what a candidate reads and what a
 *     new hire opens in week one. They are never merged.
 *   • **a rewrite is not an erasure.** Each time the four human fields change, a
 *     numbered version is appended. «Which version did the candidate see when
 *     they applied» then has an answer, and editing the text tomorrow cannot
 *     quietly change what was promised yesterday.
 *
 * Versions are capped (30): an old one falls off the front rather than letting a
 * job grow without bound. The cap is stated in the UI, not discovered later.
 */
import { ROLE_DOC_VERSION_CAP, type RoleDoc, type RoleDocAck, type RoleDocVersion } from '../src/types/screening';

export { ROLE_DOC_VERSION_CAP };

const clean = (value: unknown, max: number): string =>
  String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .slice(0, max);

/** The four human fields, identical in shape to a stored version. */
function fields(doc: Pick<RoleDoc, 'responsibilities' | 'requirements' | 'success90' | 'reportsTo' | 'teamSize'>) {
  return {
    responsibilities: clean(doc.responsibilities, 4000),
    requirements: clean(doc.requirements, 4000),
    success90: clean(doc.success90, 2000),
    reportsTo: clean(doc.reportsTo, 120),
    teamSize: doc.teamSize && doc.teamSize > 0 ? Math.min(500, Math.round(doc.teamSize)) : null,
  };
}

const same = (a: ReturnType<typeof fields>, b: ReturnType<typeof fields>): boolean =>
  a.responsibilities === b.responsibilities &&
  a.requirements === b.requirements &&
  a.success90 === b.success90 &&
  a.reportsTo === b.reportsTo &&
  a.teamSize === b.teamSize;

/**
 * Read what the client sent into a document, appending a version **only** when
 * the human fields actually changed. Saving an identical document updates the
 * attribution but does not invent a version — otherwise the history fills with
 * noise and stops being evidence of anything.
 */
export function readRoleDoc(
  raw: unknown,
  actor: { id: string; name: string },
  previous?: RoleDoc | null,
  atISO: string = new Date().toISOString()
): RoleDoc {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const next = fields({
    responsibilities: d.responsibilities as string,
    requirements: d.requirements as string,
    success90: d.success90 as string,
    reportsTo: d.reportsTo as string,
    teamSize: Number(d.teamSize) || null,
  });
  const versions = Array.isArray(previous?.versions) ? [...previous!.versions!] : [];
  const last = versions[versions.length - 1];
  const changed = !last || !same(next, last);
  if (changed) {
    // A rewrite starts a fresh signature list: yesterday's signatures stay under
    // yesterday's words (see `acknowledgeRoleDoc`).
    const version: RoleDocVersion = {
      n: (last?.n || 0) + 1,
      atISO,
      byName: actor.name,
      ...next,
      acks: [],
    };
    versions.push(version);
    if (versions.length > ROLE_DOC_VERSION_CAP) versions.splice(0, versions.length - ROLE_DOC_VERSION_CAP);
  }
  return {
    ...next,
    updatedAtISO: atISO,
    updatedByName: actor.name,
    versions,
  };
}

/** True when the document has nothing a candidate could read. */
export function roleDocEmpty(doc: RoleDoc | null | undefined): boolean {
  if (!doc) return true;
  const f = fields(doc);
  return !f.responsibilities && !f.requirements && !f.success90 && !f.reportsTo && !f.teamSize;
}

/**
 * The version behind an instant: the newest one written at or before it. Used to
 * answer «کارجو این را چه زمانی دید» without storing a copy on every résumé.
 */
export function versionAt(doc: RoleDoc | null | undefined, iso: string): RoleDocVersion | null {
  const versions = doc?.versions || [];
  let found: RoleDocVersion | null = null;
  for (const v of versions) if (v.atISO <= iso) found = v;
  return found || versions[0] || null;
}

/**
 * «بازگرداندن نسخهٔ قبلی» — restore, never rewind.
 *
 * Choosing version 3 copies its text into a **new** version 4 attributed to the
 * person who restored it. The history stays a record of what actually happened:
 * you can always see that the text was once v3, then v1, then v3 again. Erasing
 * the versions in between would make the history useless as evidence, which is
 * the only reason it exists.
 */
export function restoreRoleDoc(
  doc: RoleDoc | null | undefined,
  n: number,
  actor: { id: string; name: string },
  atISO: string = new Date().toISOString()
): RoleDoc | null {
  const target = (doc?.versions || []).find((v) => v.n === n);
  if (!target) return null;
  return readRoleDoc(
    {
      responsibilities: target.responsibilities,
      requirements: target.requirements,
      success90: target.success90,
      reportsTo: target.reportsTo,
      teamSize: target.teamSize,
    },
    actor,
    doc,
    atISO
  );
}

/**
 * «خواندم و تأیید می‌کنم» — sign the *current* version.
 *
 * One signature per person per version: signing twice moves nothing (the first
 * timestamp is the one that matters — it is when they actually read it). Signing
 * an older version is impossible by construction, because the signature is
 * written into whichever version is newest right now; a rewrite therefore
 * starts a fresh, empty signature list and the old signatures stay under the
 * old words.
 */
export function acknowledgeRoleDoc(
  doc: RoleDoc | null | undefined,
  actor: { id: string; name: string },
  atISO: string = new Date().toISOString()
): RoleDoc | null {
  if (!doc) return null;
  const versions = [...(doc.versions || [])];
  const last = versions[versions.length - 1];
  if (!last) return null;
  const acks = [...(last.acks || [])];
  if (acks.some((a) => a.kind === 'member' && a.id === actor.id)) return doc;
  const ack: RoleDocAck = { kind: 'member', id: actor.id, name: actor.name, atISO, n: last.n };
  acks.push(ack);
  versions[versions.length - 1] = { ...last, acks };
  return { ...doc, versions };
}

/** Has this person signed the current version? */
export function ackedCurrentVersion(doc: RoleDoc | null | undefined, userId: string): boolean {
  const last = (doc?.versions || [])[(doc?.versions || []).length - 1];
  return Boolean(last?.acks?.some((a) => a.kind === 'member' && a.id === userId));
}
