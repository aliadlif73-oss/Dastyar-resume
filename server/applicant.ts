/**
 * «هویت کارجو از فرم» — the one thing a screening run must never overwrite.
 *
 * A public application arrives with a name and a way to reach the person, typed
 * by the candidate. The automatic screening that runs a second later fills in
 * everything else from the file — and `updateResumeEvaluation` writes the whole
 * identity block at once, so a file the model could not parse to a name used to
 * replace «مینا رضایی» with null and delete her e-mail. The record then showed a
 * file name and HR had no way back to the person.
 *
 * The rule here: the form wins, the file fills the gaps, and nothing is ever
 * blanked out just because the extractor was unsure.
 */

export type FormIdentity = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
};

type Identified = {
  candidateName?: string | null;
  contact?: { phone?: string | null; email?: string | null; city?: string | null } | null;
};

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Merges the form's identity over whatever the screening produced. A missing
 * form field keeps the extracted value; a present one replaces it.
 */
export function mergeApplicantIdentity<T extends Identified>(rec: T, form: FormIdentity | undefined | null): T {
  if (!form) return rec;
  const name = clean(form.name);
  const email = clean(form.email);
  const phone = clean(form.phone);
  const city = clean(form.city);
  if (!name && !email && !phone && !city) return rec;
  rec.candidateName = name || rec.candidateName || null;
  const prev = rec.contact || {};
  rec.contact = {
    ...prev,
    email: email || prev.email || null,
    phone: phone || prev.phone || null,
    city: city || prev.city || null,
  };
  return rec;
}
