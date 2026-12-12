/**
 * Unit tests for HOVIDA's pure logic and for the bugs fixed in the rebuild.
 * Run with: npx tsx scripts/unit.test.ts
 */
import { buildAnswersBrief, buildTemplateUnderstanding, evaluateResumeLocal, finalizeEvaluation, repairUnderstanding } from '../server/ai/screening';
import { rtfToText } from '../src/lib/rtf';
import { safeExt } from '../server/db';
import { matchesSearch, normalizeForSearch, normalizePersianText } from '../src/lib/normalizeFa';
import { faRelative } from '../src/lib/format';
import { assemblePageText, restoreZwnj, type PdfTextItem } from '../src/lib/pdfLayout';
import { blindLabel, maskText, redactRecord } from '../server/blind';
import { bankSummary, buildInterviewKit, matchPacksByCriteria, matchRole } from '../server/interview-kit';
import { buildTeamReport } from '../server/team-report';
import { COST_KINDS, byKind, normalizeAssumption, readAssumptionInput, readCostInput } from '../server/costs';
import { ASSESSMENT_TEMPLATES, QUESTION_COUNT, TEMPLATE_COUNT, templateById } from '../server/assessment-bank';
import { bandOf, scoreAnswers, suggestTemplateId } from '../server/assessments';
import { OidcError, decodeJwt, safeEndpoint, verifyIdToken, clearOidcCaches } from '../server/oidc';
import { emailDomain, identityFromClaims, normalizeDomains } from '../server/sso';
import crypto from 'crypto';
import { base32Decode, base32Encode, generateRecoveryCodes, generateSecret, hashRecoveryCode, hotp, otpauthUrl, secondsLeft, stepAt, verifyTotp } from '../server/totp';
import fs from 'fs';
import path from 'path';
import type { JobUnderstanding, StageQuestion } from '../src/types/screening';
import { daysBetween, rolePromiseOf, scoreOf } from '../server/performance';
import { EMPTY_ORG_PROFILE, type OrgProfile } from '../src/types/org-profile';
import { publicProfileOf, readinessOf } from '../server/org-profile';
import { bankOf, readQuestionInput, seedFromKit } from '../server/stage-questions';
import { parseClock, parseJalali, suggestSlots, tehranClock, tehranInstant } from '../server/free-slots';
import { acknowledgeRoleDoc, ackedCurrentVersion, readRoleDoc, restoreRoleDoc, roleDocEmpty, versionAt } from '../server/role-doc';
import { mergeApplicantIdentity } from '../server/applicant';
import { ROLE_DOC_VERSION_CAP, type RoleDoc } from '../src/types/screening';

let failures = 0;
function assert(cond: boolean, label: string, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}

const u: JobUnderstanding = {
  department: 'فروش',
  departmentId: 'sales',
  roleTitle: 'کارشناس فروش',
  seniority: 'کارشناسی',
  plainExplanation: 'تست',
  thresholds: { interview: 75, review: 50 },
  criteria: [
    { id: 'c1', title: 'سابقه فروش', weight: 60, mustHave: true },
    { id: 'c2', title: 'مذاکره', weight: 40, mustHave: false },
  ],
  questions: [
    { id: 'q1', kind: 'knockout', type: 'boolean', label: 'سابقه فروش حضوری', weight: 20, defaultChecked: true },
    { id: 'q2', kind: 'bonus', type: 'boolean', label: 'کار با CRM', weight: 10, defaultChecked: false },
    { id: 'q3', kind: 'bonus', type: 'boolean', label: 'گواهی‌نامه رانندگی', weight: 10, defaultChecked: true },
  ],
};

// ---- buildAnswersBrief: explicit answers always win (bug #1) ----
{
  const brief = buildAnswersBrief(u, { q2: true, q3: false });
  assert(brief.includes('کار با CRM'), 'a user-ticked optional criterion (default unchecked) is sent to the AI', brief);
  assert(!brief.includes('گواهی‌نامه رانندگی'), 'an explicitly un-ticked default criterion is not sent');
  assert(brief.includes('سابقه فروش حضوری'), 'an unanswered default-checked knockout still applies');
}

// ---- finalizeEvaluation: no more inflated experience (bug #2) ----
{
  const raw = { score: 70, criterionScores: [], facts: { yearsExperience: null } };
  const text = 'تحصیلات ۱۳۸۸ تا ۱۳۹۲ — دانشگاه تهران\nسوابق: کارشناس فروش از ۱۴۰۲ تا ۱۴۰۴';
  const ev = finalizeEvaluation(raw, u, {}, 'ai', text);
  assert(ev.facts.yearsExperience === null, 'years mentioned in education are no longer counted as experience', String(ev.facts.yearsExperience));

  const ev2 = finalizeEvaluation(raw, u, {}, 'ai', 'دارای ۵ سال سابقه فروش میدانی');
  assert(ev2.facts.yearsExperience === 5, 'an explicitly stated «۵ سال سابقه» fills a missing value', String(ev2.facts.yearsExperience));

  const ev3 = finalizeEvaluation({ ...raw, facts: { yearsExperience: 3 } }, u, {}, 'ai', 'بیش از ۱۰ سال سابقه در صنعت');
  assert(ev3.facts.yearsExperience === 3, 'the model value is never overridden by text heuristics', String(ev3.facts.yearsExperience));
}

// ---- hard ceiling rules still hold ----
{
  const ev = finalizeEvaluation(
    { score: 90, criterionScores: [{ criterionId: 'c1', score: 20 }, { criterionId: 'c2', score: 95 }], knockoutMisses: [] },
    u,
    {},
    'ai'
  );
  assert(ev.score <= 45 && ev.recommendation === 'REJECT', 'a missing must-have caps the score at 45', `score=${ev.score}`);
}

// ---- finalizeEvaluation: messy model output never zeroes or crashes (bug audit) ----
{
  const ev = finalizeEvaluation({ score: '78/100', criterionScores: [{ criterionId: 'c1', score: '' }, { criterionId: 'c2', score: '85/100' }] }, u, {}, 'ai');
  const c1 = ev.criterionScores.find((c) => c.criterionId === 'c1')!;
  const c2 = ev.criterionScores.find((c) => c.criterionId === 'c2')!;
  assert(c1.score === 40, 'an empty criterion score falls back to 40 (not 0 → must-have cap)', String(c1.score));
  assert(c2.score === 85, '«85/100» reads as 85 (not 85100 → 100)', String(c2.score));

  const map = finalizeEvaluation({ score: 75, criterionScores: { c1: 80, c2: { score: '۷۰٪', rationale: 'مذاکره با مشتریان کلیدی' } } }, u, {}, 'ai');
  assert(
    map.criterionScores.find((c) => c.criterionId === 'c1')?.score === 80 && map.criterionScores.find((c) => c.criterionId === 'c2')?.score === 70,
    'criterionScores as an object map are understood',
    JSON.stringify(map.criterionScores.map((c) => c.score))
  );

  let threw = '';
  let messy: ReturnType<typeof finalizeEvaluation> | null = null;
  try {
    messy = finalizeEvaluation(
      {
        score: 70,
        criterionScores: [null, { criterionId: 'c1', score: 72 }, { criterionId: 'c2', score: 68 }],
        strengths: ['ارتباط قوی با مشتری', null, { point: 'مذاکره', evidence: 'قرارداد سالانه' }],
        weaknesses: [null, 'سابقه مدیریتی ذکر نشده'],
        knockoutMisses: [null],
        tags: [{ label: 'فروش' }, 'B2B', null],
        facts: { yearsExperience: 'نامشخص', skills: [{ name: 'Excel' }, 'CRM', null, { skill: 'مذاکره' }], expectedSalary: 45 },
      },
      u,
      {},
      'ai'
    );
  } catch (e: any) {
    threw = e.message;
  }
  assert(!threw && messy !== null, 'null entries and plain strings in lists do not throw (the AI result is kept)', threw);
  if (messy) {
    assert(messy.strengths.length === 2 && messy.strengths[0].point === 'ارتباط قوی با مشتری', 'string strengths become points', JSON.stringify(messy.strengths));
    assert(messy.weaknesses.length === 1 && messy.weaknesses[0].point === 'سابقه مدیریتی ذکر نشده', 'string weaknesses become points');
    assert(messy.facts.yearsExperience === null, 'non-numeric years → unknown (not 0)', String(messy.facts.yearsExperience));
    assert(messy.facts.skills.join(',') === 'Excel,CRM,مذاکره', 'skills given as objects are named, not «[object Object]»', messy.facts.skills.join(','));
    assert(messy.tags.join(',') === 'فروش,B2B', 'tags given as objects are named', messy.tags.join(','));
    assert(messy.facts.expectedSalary === '45', 'a numeric salary is kept as text');
  }
  const yrs = finalizeEvaluation({ score: 70, criterionScores: [], facts: { yearsExperience: '۵ سال' } }, u, {}, 'ai');
  assert(yrs.facts.yearsExperience === 5, '«۵ سال» → 5', String(yrs.facts.yearsExperience));
  const ko = finalizeEvaluation({ score: 90, criterionScores: [{ criterionId: 'c1', score: 90 }, { criterionId: 'c2', score: 90 }], knockoutMisses: [{ title: 'سابقه فروش حضوری' }] }, u, {}, 'ai');
  assert(ko.knockoutMisses.length === 1 && ko.knockoutMisses[0] === 'سابقه فروش حضوری', 'knockout misses given as objects still count', JSON.stringify(ko.knockoutMisses));
}

// ---- repairUnderstanding: user-edited criteria are normalized ----
{
  const dept = { id: 'sales', name: 'فروش', hint: '' };
  const edited = repairUnderstanding({ ...u, criteria: [{ id: 'a', title: 'یک', weight: 30, mustHave: false }, { id: 'b', title: 'دو', weight: 30, mustHave: false }] }, dept, 'x', { userEdited: true });
  assert(Boolean(edited), 'two edited criteria are accepted');
  assert(edited!.criteria.reduce((s, c) => s + c.weight, 0) === 100, 'weights are rescaled to 100');
  assert(edited!.criteria.some((c) => c.mustHave), 'at least one criterion becomes must-have');
  assert(repairUnderstanding({ ...u, criteria: [] }, dept, 'x', { userEdited: true }) === null, 'an empty criteria list is rejected');
}

// ---- templates map custom departments to the closest template ----
{
  const t = buildTemplateUnderstanding({ id: 'online-sales', name: 'فروش اینترنتی', hint: '' }, 'کارشناس فروش آنلاین');
  assert(t.criteria.some((c) => c.title.includes('فروش')), 'a custom «فروش …» department gets the sales template');
  assert(t.departmentId === 'online-sales' && t.department === 'فروش اینترنتی', 'template keeps the custom department identity');
  const generic = buildTemplateUnderstanding({ id: 'legal', name: 'حقوقی', hint: '' }, 'کارشناس حقوقی');
  assert(generic.plainExplanation.includes('حقوقی'), 'unknown departments get the generic template with their own name');
}

// ---- Persian-aware search (bug #5) ----
{
  assert(normalizeForSearch('علي كريمي') === normalizeForSearch('علی کریمی'), 'Arabic ي/ك equal Persian ی/ک');
  assert(matchesSearch(['کارشناس جذب‌و‌استخدام'], 'جذب و استخدام'), 'ZWNJ and spaces are interchangeable');
  assert(matchesSearch(['۰۹۱۲۱۲۳۴۵۶۷'], '0912'), 'Persian and ASCII digits match');
  assert(matchesSearch(['آموزش و توسعه'], 'اموزش'), 'آ matches ا');
  assert(matchesSearch(['مدیر برنامۀ توسعه'], 'برنامه'), 'ۀ matches ه');
  assert(matchesSearch(['مدیر برنامهٔ توسعه'], 'برنامه'), 'هٔ matches ه');
  assert(!matchesSearch(['حسابداری'], 'فروش'), 'unrelated words do not match');
}

{
  // «دیروز» means the previous calendar day in Tehran, not «24–48 hours ago».
  const realNow = Date.now;
  try {
    Date.now = () => Date.parse('2026-10-16T03:30:00Z'); // 07:00 Tehran
    assert(faRelative('2026-10-15T04:30:00Z') === '۲۳ ساعت پیش', 'under a day: hours', faRelative('2026-10-15T04:30:00Z'));
    assert(faRelative('2026-10-15T02:30:00Z') === 'دیروز', '25 hours ago, yesterday morning → «دیروز»', faRelative('2026-10-15T02:30:00Z'));
    assert(faRelative('2026-10-14T19:30:00Z') === '۲ روز پیش', '32 hours ago, 23:00 two calendar days back → «۲ روز پیش»', faRelative('2026-10-14T19:30:00Z'));
    assert(faRelative('2026-10-08T03:30:00Z') === '۱ هفته پیش', 'eight days → one week', faRelative('2026-10-08T03:30:00Z'));
  } finally {
    Date.now = realNow;
  }
}

// ---- ورود دومرحله‌ای: TOTP matches the RFC and the apps in people's pockets ----
{
  // RFC 6238, appendix B: the ASCII secret "12345678901234567890" at T=59 is 94287082.
  const rfcSecret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
  assert(hotp(rfcSecret, Math.floor(59 / 30), 8) === '94287082', 'TOTP follows the RFC 6238 vector (T=59)', hotp(rfcSecret, 1, 8));
  assert(hotp(rfcSecret, Math.floor(1111111109 / 30), 8) === '07081804', 'TOTP follows the RFC 6238 vector (T=1111111109)');
  // Base32 is what the app reads off the screen: it must survive the round trip.
  const raw = Buffer.from([0, 1, 2, 250, 251, 252, 253]);
  assert(base32Decode(base32Encode(raw)).equals(raw), 'base32 round-trips arbitrary bytes');
  assert(!/[^A-Z2-7]/.test(generateSecret()), 'a generated secret is clean base32');
  assert(base32Decode(generateSecret()).length === 20, 'a secret carries 160 bits');

  // One step of drift is tolerated, two are not: a phone a minute behind works.
  const secret = generateSecret();
  const now = 1_700_000_000_000;
  const step = stepAt(now);
  const at = (s: number) => hotp(secret, s);
  assert(verifyTotp(secret, at(step), { at: now }) === step, 'the current code is accepted');
  assert(verifyTotp(secret, at(step - 1), { at: now }) === step - 1, 'one step in the past is accepted');
  assert(verifyTotp(secret, at(step + 2), { at: now }) === null, 'two steps ahead is refused');
  assert(verifyTotp(secret, '12345', { at: now }) === null, 'five digits is not a code');
  assert(verifyTotp(secret, 'abcdef', { at: now }) === null, 'letters are not a code');
  assert(verifyTotp(secret, ` ${at(step).slice(0, 3)} ${at(step).slice(3)} `, { at: now }) === step, 'a spaced code still works');

  const url = new URL(otpauthUrl({ secret, account: 'hr@company.ir', issuer: 'شرکت نمونه' }));
  assert(url.protocol === 'otpauth:' && url.host === 'totp', 'the setup link is an otpauth://totp address');
  assert(url.searchParams.get('secret') === secret && url.searchParams.get('digits') === '6' && url.searchParams.get('period') === '30', 'it names the secret, six digits and thirty seconds');

  // Recovery codes: unambiguous alphabet, single-use hashes, no clear text.
  const codes = generateRecoveryCodes();
  assert(codes.length === 8 && new Set(codes).size === 8, 'eight distinct recovery codes');
  assert(codes.every((c) => /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(c)), 'no I, O, 0 or 1 to misread on paper', codes[0]);
  assert(hashRecoveryCode(codes[0]) === hashRecoveryCode(codes[0].toLowerCase().replace('-', '')), 'a typed code normalizes before hashing');
  assert(hashRecoveryCode(codes[0]) !== hashRecoveryCode(codes[1]), 'different codes hash differently');
  assert(secondsLeft(now) > 0 && secondsLeft(now) <= 30, 'the window countdown is within one step');
}

// ---- غربالگری بی‌طرف: masking never leaves the identity behind ----
{
  const names = ['مینا رضایی', 'Mina Rezaei'];
  const masked = maskText('مینا رضایی — mina.rezaei@gmail.com — https://linkedin.com/in/mina — ۰۹۱۲۱۲۳۴۵۶۷ — ۰۲۱۸۸۷۷۶۶۵۵', names);
  assert(!masked.includes('مینا') && !masked.includes('رضایی'), 'a Persian full name is masked, token by token');
  assert(!masked.includes('mina.rezaei@') && masked.includes('«ایمیل»'), 'an e-mail becomes a placeholder');
  assert(!/linkedin\.com/i.test(masked) && masked.includes('«پیوند»'), 'a profile link becomes a placeholder');
  assert(!masked.includes('۰۹۱۲۱۲۳۴۵۶۷') && masked.includes('«تلفن»'), 'a mobile number in Persian digits is masked');
  assert(!maskText('تماس: 0912 123 4567', names).includes('4567'), 'and so is one in Latin digits');
  assert(masked.includes('«نام»'), 'the placeholder is the Persian word for the name');

  // The mask must not eat ordinary words that merely share letters.
  const kept = maskText('کارشناس شبکه با ۵ سال سابقه در مسیریابی', names);
  assert(kept === 'کارشناس شبکه با ۵ سال سابقه در مسیریابی', 'unrelated text is untouched');

  // A stuttered pair of placeholders reads as one.
  const tidy = maskText('پروفایل «مینا رضایی» را دید', names);
  assert(!/«نام»\s+«نام»/.test(tidy), 'the placeholders do not repeat', tidy);

  // Labels are stable, distinct and carry nothing of the person.
  const a = blindLabel('res_abc123');
  assert(a === blindLabel('res_abc123'), 'the blind label is stable for one candidate');
  assert(a !== blindLabel('res_xyz789'), 'and different for another');
  assert(/^کارجوی [۰-۹]{4}$/.test(a), 'it looks like «کارجوی ۲۴۸۱»', a);

  // The redacted copy keeps the decision material and drops the identity.
  const rec = {
    id: 'res_1',
    fileName: 'Mina-Rezaei-CV.pdf',
    filePath: 'resumes/res_1.pdf',
    fileHash: 'abc',
    candidateName: 'مینا رضایی',
    contact: { phone: '09121234567', email: 'mina@example.ir', city: 'تهران' },
    extractedText: 'مینا رضایی\nmina@example.ir',
    summary: 'مینا رضایی سابقهٔ شبکه دارد',
    whyCategory: 'امتیاز بالا',
    strengths: [{ point: 'مسیریابی', evidence: 'مینا رضایی: OSPF در آلفا' }],
    weaknesses: [],
    criterionScores: [{ criterionId: 'c1', score: 80, rationale: 'شاهد دارد', evidence: 'مینا رضایی — OSPF' }],
    knockoutMisses: [],
    deepFindings: null,
    bankNote: null,
    decisionNote: null,
    unjudgeableReason: null,
    errorMessage: null,
    source: null,
  } as any;
  const red = redactRecord(rec);
  assert(red.fileName.endsWith('.pdf') && !red.fileName.includes('Mina'), 'the file name keeps its extension but loses the name');
  assert(red.contact.email === null && red.contact.phone === null && red.contact.city === 'تهران', 'contact is null; the city (not identifying) stays');
  const json = JSON.stringify(red);
  assert(!json.includes('مینا') && !json.includes('mina@example.ir'), 'nothing identifying survives the redaction');
  assert(red.strengths[0].point === 'مسیریابی' && red.criterionScores[0].score === 80, 'the evidence and the scores stay');
}

// ---- کیت مصاحبه: the bank matches work, not words ----
{
  const bank = bankSummary();
  assert(bank.packCount === 30 && bank.roleCount === 30, 'thirty packs and thirty roles', `${bank.packCount}/${bank.roleCount}`);
  assert(bank.questionCount >= 70, 'the bank holds at least seventy questions', String(bank.questionCount));
  assert(bank.packs.every((p) => p.questions >= 2), 'no pack is a single question');

  // Role matching prefers the longest alias, so «فرانت‌اند» does not become «بک‌اند».
  assert(matchRole('کارشناس ارشد شبکه و زیرساخت')?.title === 'کارشناس شبکه', 'a senior network title maps to the network role');
  assert(matchRole('برنامه‌نویس فرانت‌اند')?.title === 'برنامه‌نویس فرانت‌اند', 'frontend stays frontend');
  assert(matchRole('برنامه‌نویس بک‌اند')?.title === 'برنامه‌نویس بک‌اند', 'backend stays backend');
  assert(matchRole('کارشناس فروش تلفنی')?.title === 'کارشناس فروش تلفنی', 'phone sales is its own role, not generic sales');
  assert(matchRole('هماهنگ‌کنندهٔ رویداد') === null, 'an unknown role is honestly unmatched');

  // Criteria pull packs by the job's own words, and only on word boundaries.
  const ids = (criteria: Array<{ id: string; title: string; weight: number }>) => matchPacksByCriteria(criteria).map((m) => m.pack.id);
  assert(ids([{ id: 'c1', title: 'تولید محتوا برای شبکه‌های اجتماعی', weight: 50 }]).includes('content'), '«تولید محتوا» pulls the content pack');
  assert(!ids([{ id: 'c1', title: 'تولید محتوا برای شبکه‌های اجتماعی', weight: 50 }]).includes('production'), 'and not the factory pack');
  assert(!ids([{ id: 'c1', title: 'نگهداری مشتریان کلیدی', weight: 50 }]).includes('maintenance'), '«نگهداری مشتری» is not machine maintenance');
  assert(ids([{ id: 'c1', title: 'مذاکره و بستن قرارداد فروش', weight: 50 }]).includes('negotiation'), 'negotiation is recognised');
  assert(ids([{ id: 'c1', title: 'برقراری ارتباط مؤثر با همکاران', weight: 50 }]).length === 0, '«برقراری» does not match «برق»');
  const many = matchPacksByCriteria([
    { id: 'a', title: 'فروش و مذاکره', weight: 30 },
    { id: 'b', title: 'تارگت و پورسانت', weight: 80 },
    { id: 'c', title: 'مدیریت مشتری در CRM', weight: 50 },
    { id: 'd', title: 'کشف نیاز مشتری', weight: 60 },
    { id: 'e', title: 'گزارش فروش', weight: 10 },
  ]);
  assert(many.length <= 4, 'criteria never pull more than four packs', String(many.length));
  const top = many.slice(0, 2).map((m) => m.pack.id).sort();
  assert(top.join(',') === 'negotiation,targets', 'the packs pulled by the heaviest criterion come first', top.join(','));
  assert(many.every((m) => Boolean(m.criterionId)), 'each matched pack records which criterion pulled it');
}

// ---- «عملکرد تیم»: counts real work, never ranks people ----
{
  const now = new Date().toISOString();
  const report = buildTeamReport({
    range: '90',
    nowISO: now,
    members: [
      { id: 'u1', name: 'مریم', role: 'admin', title: 'مدیر منابع انسانی' },
      { id: 'u2', name: 'حسین', role: 'member', title: 'کارشناس جذب' },
      { id: 'u3', name: 'رضا', role: 'member', title: 'مدیر فنی' },
    ],
    decisions: [
      { resumeId: 'r1', decidedBy: 'u1', decidedAtISO: now, arrivedAtISO: now, approved: true },
      { resumeId: 'r2', decidedBy: 'u1', decidedAtISO: now, arrivedAtISO: new Date(Date.now() - 10 * 86400_000).toISOString(), approved: false },
      { resumeId: 'r3', decidedBy: 'u2', decidedAtISO: now, arrivedAtISO: now, approved: true },
    ],
    scorecards: [{ reviewerId: 'u2', atISO: now }],
    comments: [{ authorId: 'u1', atISO: now }],
    interviews: [{ interviewerIds: ['u3'], startsAtISO: now, status: 'scheduled' }],
    offersSent: [{ userId: 'u2', atISO: now }],
    activity: [{ userId: 'u3', atISO: now }],
  });
  const by = (id: string) => report.members.find((m) => m.userId === id)!;
  assert(report.totals.decisions === 3 && report.totals.approved === 2 && report.totals.rejected === 1, 'decisions are split by outcome');
  assert(by('u1').decisions === 2 && by('u1').comments === 1, 'each member carries only their own work');
  assert(by('u2').scorecards === 1 && by('u2').offersSent === 1, 'scorecards and offers land on their author');
  assert(by('u3').interviews === 1 && by('u3').decisions === 0, 'an interviewer with no decisions still appears');
  assert(report.members[report.members.length - 1].userId === 'u3', 'the lightest workload sorts last');
  assert(report.totals.activeMembers === 3 && report.totals.members === 3, 'every member is counted');
  assert(report.concentration === 67, 'the busiest member holds two of three decisions', String(report.concentration));
  assert(report.fastShare === 67, 'two of three decisions came within 72 hours', String(report.fastShare));
  assert(by('u1').medianDecideHours === 120, 'the median sits between immediate and ten days', String(by('u1').medianDecideHours));

  const empty = buildTeamReport({
    range: '30',
    nowISO: now,
    members: [{ id: 'u1', name: 'مریم', role: 'owner', title: '' }],
    decisions: [],
    scorecards: [],
    comments: [],
    interviews: [],
    offersSent: [],
    activity: [],
  });
  assert(empty.concentration === null && empty.fastShare === null, 'no decisions ⇒ no percentages, not zero');
  assert(empty.members[0].totalActions === 0 && empty.members[0].lastActiveISO === null, 'an idle member is shown honestly');
}

// ---- «هزینهٔ هر استخدام»: money only when a human typed it ----
{
  assert(COST_KINDS.length === 7 && new Set(COST_KINDS.map((k) => k.id)).size === 7, 'seven distinct cost kinds');
  const clamp = normalizeAssumption({ hourlyRate: -5, minutesPerScorecard: 9999, minutesPerComment: 'x', minutesPerDecision: 12 });
  assert(clamp.hourlyRate === 0, 'a negative rate becomes zero');
  assert(clamp.minutesPerScorecard === 600, 'absurd minutes are capped');
  assert(clamp.minutesPerComment === 5 && clamp.minutesPerDecision === 12, 'missing fields fall back, typed ones are kept');

  const ok = readCostInput({ kind: 'advertising', amount: '۲٬۵۰۰٬۰۰۰', note: '  آگهی  ' });
  assert(!('error' in ok) && ok.amount === 2500000 && ok.note === 'آگهی', 'a Persian-digit amount with separators is accepted, and the note is trimmed');
  assert(!('error' in ok) && ok.jobId === null && ok.atISO === null, 'empty date and opening stay null');

  const bad = (body: unknown) => 'error' in readCostInput(body);
  assert(bad({ kind: 'nope', amount: 10 }), 'an unknown kind is refused');
  assert(bad({ kind: 'tools', amount: -1 }), 'a negative amount is refused');
  assert(bad({ kind: 'tools', amount: 0 }), 'zero is refused');
  assert(bad({ kind: 'tools', amount: 1_000_000_000_001 }), 'an absurd amount is refused');
  assert(bad({ kind: 'tools', amount: 10, atISO: 'not-a-date' }), 'an unreadable date is refused');
  assert(bad({ kind: 'tools', amount: 10, atISO: new Date(Date.now() + 30 * 86400_000).toISOString() }), 'a future date is refused');

  assert('error' in readAssumptionInput({ hourlyRate: 999_999_999 }, normalizeAssumption({})), 'an absurd hourly rate is refused');
  const kept = readAssumptionInput({ hourlyRate: 250_000 }, normalizeAssumption({ minutesPerComment: 7 }));
  assert(!('error' in kept) && kept.value.hourlyRate === 250_000 && kept.value.minutesPerComment === 7, 'saving the rate keeps the minute settings');

  const entries = [
    { id: 'c1', kind: 'advertising', amount: 3_000_000 },
    { id: 'c2', kind: 'advertising', amount: 1_000_000 },
    { id: 'c3', kind: 'agency', amount: 5_000_000 },
  ] as any[];
  const kinds = byKind(entries);
  assert(kinds.length === 2 && kinds[0].kind === 'agency', 'empty kinds are hidden and the biggest comes first');
  assert(kinds.find((k) => k.kind === 'advertising')!.count === 2, 'kinds also count their rows');
}

// ---- «ورود سازمانی»: the token checks that keep a session trustworthy ----
{
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as any), kid: 'k1', alg: 'RS256', use: 'sig' };
  const issuer = 'https://idp.example.ir';
  const doc = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
  };
  const realFetch = globalThis.fetch;
  // Only the key set is fetched during verification; everything else stays real.
  (globalThis as any).fetch = async (url: any, init?: any) => {
    if (String(url) === doc.jwks_uri) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return realFetch(url, init);
  };
  clearOidcCaches();

  const sign = (claims: Record<string, unknown>, signingKey = key.privateKey, alg = 'RS256') => {
    const h = Buffer.from(JSON.stringify({ alg, typ: 'JWT', kid: 'k1' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`), signingKey).toString('base64url');
    return `${h}.${p}.${sig}`;
  };
  const base = {
    iss: issuer,
    aud: 'hovida',
    sub: 'sub-1',
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    nonce: 'n-1',
    email: 'sara@company.ir',
    email_verified: true,
    name: 'سارا محمدی',
  };

  const good = await verifyIdToken(sign(base), { doc, clientId: 'hovida', nonce: 'n-1' });
  assert(good.email === 'sara@company.ir', 'a correctly signed token is accepted');
  const identity = identityFromClaims(good);
  assert(identity.name === 'سارا محمدی' && identity.subject === 'sub-1', 'the identity keeps the provider name and subject');

  const rejects = async (label: string, token: string, nonce = 'n-1') => {
    let code = '';
    try {
      await verifyIdToken(token, { doc, clientId: 'hovida', nonce });
    } catch (e) {
      code = e instanceof OidcError ? e.code : 'OTHER';
    }
    assert(Boolean(code), label, code);
  };

  await rejects('a token signed with an unknown key is refused', sign(base, other.privateKey));
  await rejects('a token for another audience is refused', sign({ ...base, aud: 'someone-else' }));
  await rejects('an expired token is refused', sign({ ...base, exp: Math.floor(Date.now() / 1000) - 120 }));
  await rejects('a token from another issuer is refused', sign({ ...base, iss: 'https://evil.example' }));
  await rejects('a token issued for another login (nonce) is refused', sign({ ...base, nonce: 'n-2' }));
  await rejects('an unsigned (alg=none) token is refused', sign(base, undefined, 'none'));
  await rejects('a malformed token is refused', 'not-a-jwt');

  let emailCode = '';
  try {
    identityFromClaims({ ...base, email_verified: false } as any);
  } catch (e) {
    emailCode = e instanceof OidcError ? e.code : '';
  }
  assert(emailCode === 'EMAIL_UNVERIFIED', 'an unverified e-mail is not a verified identity', emailCode);
  let noEmail = '';
  try {
    identityFromClaims({ ...base, email: undefined, preferred_username: undefined } as any);
  } catch (e) {
    noEmail = e instanceof OidcError ? e.code : '';
  }
  assert(noEmail === 'NO_EMAIL', 'a token without an e-mail is refused', noEmail);

  (globalThis as any).fetch = realFetch;
  clearOidcCaches();

  // URLs: https everywhere, except a provider on loopback.
  assert(safeEndpoint('https://accounts.google.com').host === 'accounts.google.com', 'an https issuer is accepted');
  assert(safeEndpoint('http://127.0.0.1:8080/realms/x').port === '8080', 'a loopback provider may use http (self-hosted Keycloak)');
  let insecure = '';
  try {
    safeEndpoint('http://idp.example.ir');
  } catch (e) {
    insecure = e instanceof OidcError ? e.code : '';
  }
  assert(insecure === 'INSECURE_URL', 'a public http issuer is refused', insecure);
  let badUrl = '';
  try {
    safeEndpoint('not a url');
  } catch (e) {
    badUrl = e instanceof OidcError ? e.code : '';
  }
  assert(badUrl === 'BAD_URL', 'a non-URL is refused', badUrl);

  const parts = decodeJwt(sign(base));
  assert(parts.header.alg === 'RS256' && parts.payload.aud === 'hovida', 'a JWT can be inspected without trusting it');

  // Domains: what the workspace may claim.
  assert(JSON.stringify(normalizeDomains(['@Company.IR', 'company.ir', ' x ', 'bad domain', 'sub.company.ir'])) === JSON.stringify(['company.ir', 'sub.company.ir']), 'domains are cleaned, lowercased and de-duplicated');
  assert(normalizeDomains('a.ir, b.com').length === 2, 'a comma-separated string works too');
  assert(normalizeDomains([]).length === 0 && normalizeDomains('localhost').length === 0, 'an empty or single-label domain is not accepted');
  assert(emailDomain('Sara@Company.IR') === 'company.ir' && emailDomain('nope') === null, 'the domain is read from the address, honestly');
}

// ---- «آزمون و ارزیابی»: a real bank, an honest key, no accidental zeroes ----
{
  assert(TEMPLATE_COUNT === 5 && QUESTION_COUNT >= 40, 'the bank holds five templates and at least forty items', `${TEMPLATE_COUNT}/${QUESTION_COUNT}`);

  const ids = new Set<string>();
  let reverse = 0;
  let keyed = 0;
  let scales = 0;
  for (const tpl of ASSESSMENT_TEMPLATES) {
    assert(tpl.questions.length >= 6, `${tpl.id} has enough items to mean something`, String(tpl.questions.length));
    assert(Boolean(tpl.reading && tpl.reading.length > 40), `${tpl.id} explains how its result is read`);
    const dims = new Set(tpl.dimensions.map((d) => d.id));
    for (const q of tpl.questions) {
      assert(!ids.has(`${tpl.id}:${q.id}`), `question ids are unique inside ${tpl.id}`, q.id);
      ids.add(`${tpl.id}:${q.id}`);
      if (q.type === 'single') {
        keyed++;
        assert(q.options.length === 4, `${q.id} offers four answers`, String(q.options.length));
        assert(new Set(q.options.map((o) => o.id)).size === 4, `${q.id} option ids are unique`);
        assert(q.options.every((o) => o.score >= 0 && o.score <= 10), `${q.id} scores stay inside 0–10`);
        assert(Math.max(...q.options.map((o) => o.score)) === 10, `${q.id} has one clearly best answer`);
        assert(new Set(q.options.map((o) => o.label)).size === 4, `${q.id} answers are distinct`);
      } else {
        scales++;
        if (q.reverse) reverse++;
        assert(dims.has(q.dimension), `${q.id} feeds a declared dimension`, q.dimension);
      }
    }
    if (tpl.scored) assert(tpl.questions.every((q) => q.type === 'single'), `${tpl.id} is keyed end to end`);
    else assert(tpl.dimensions.length > 0, `${tpl.id} declares its dimensions`);
  }
  assert(keyed >= 30 && scales > 10 && reverse >= 3, 'both keyed and behavioural items are present', `${keyed}/${scales}/${reverse}`);

  // The key is used here exactly as the server uses it.
  const recruiting = templateById('situational-recruiting')!;
  const best: Record<string, string> = {};
  const worst: Record<string, string> = {};
  for (const q of recruiting.questions) {
    if (q.type !== 'single') continue;
    const ranked = [...q.options].sort((a, b) => b.score - a.score);
    best[q.id] = ranked[0].id;
    worst[q.id] = ranked[ranked.length - 1].id;
  }
  assert(scoreAnswers(recruiting, best).score === 100, 'the best answer on every item is 100');
  assert(scoreAnswers(recruiting, best).band === 'strong', 'and it reads as «هم‌راستا با نقش»');
  const worstResult = scoreAnswers(recruiting, worst);
  assert((worstResult.score || 0) < 25 && worstResult.band === 'review', 'the weakest set is a low score, not a crash', String(worstResult.score));
  assert(scoreAnswers(recruiting, {}).score === 0, 'an empty set scores zero instead of throwing');
  assert(scoreAnswers(recruiting, { ...best, 'rec-1': 'made-up' }).score === scoreAnswers(recruiting, { ...best, 'rec-1': '' }).score, 'an unknown option is ignored, not counted');

  // Bands are a reading, never a verdict.
  assert([bandOf(100), bandOf(75), bandOf(74), bandOf(55), bandOf(54), bandOf(0)].join(',') === 'strong,strong,medium,medium,review,review', 'band thresholds are exactly 75 and 55');

  // Behavioural: reverse-keyed statements must count in the right direction.
  const behavioural = templateById('behavioral-core')!;
  const straight: Record<string, number> = {};
  const inverted: Record<string, number> = {};
  for (const q of behavioural.questions) {
    if (q.type !== 'scale') continue;
    straight[q.id] = q.reverse ? 1 : 5;
    inverted[q.id] = q.reverse ? 5 : 1;
  }
  const straightDims = scoreAnswers(behavioural, straight).dimensions || [];
  const invertedDims = scoreAnswers(behavioural, inverted).dimensions || [];
  assert(straightDims.length === 5, 'five dimensions come back');
  assert(straightDims.every((d) => d.score === 100), 'agreeing with the positive and rejecting the negative is 100', JSON.stringify(straightDims.map((d) => d.score)));
  assert(invertedDims.every((d) => d.score === 0), 'the opposite answers are 0, not 100', JSON.stringify(invertedDims.map((d) => d.score)));
  assert(scoreAnswers(behavioural, straight).score === null, 'a profile never pretends to be a total score');

  // A role is pointed at a sensible starting test, not a random one.
  assert(suggestTemplateId('کارشناس فروش') === 'situational-sales', 'sales roles start with the sales test');
  assert(suggestTemplateId('مدیر تیم فنی') === 'situational-management', 'managers start with the leadership test');
  assert(suggestTemplateId('کارشناس جذب') === 'situational-recruiting', 'recruiters start with the recruiting test');
  assert(suggestTemplateId('برنامه‌نویس') === 'behavioral-core', 'everything else starts with the behavioural profile');
}

// ---- file extensions are preserved (bug #4) ----
{
  assert(safeExt('scan.PNG') === 'png' && safeExt('a.heic') === 'heic' && safeExt('cv.pdf') === 'pdf', 'image and document extensions are kept');
  assert(safeExt('evil.exe') === 'bin' && safeExt('noext') === 'bin', 'unknown extensions become .bin');
}

// ---- PDF text layout: Persian glyph order, spaces, columns (extraction bug) ----
{
  const fixture = (name: string) => {
    const fx = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'pdf', `${name}.json`), 'utf8'));
    return (fx.pages as Array<{ width: number; items: Array<[string, number, number, number, number]> }>).map((p) =>
      normalizePersianText(assemblePageText(p.items.map(([str, x, y, w, h]): PdfTextItem => ({ str, x, y, w, h })), p.width))
    );
  };
  const [ali] = fixture('fa-ali-rezaei');
  const aliLines = ali.split('\n');
  assert(aliLines[0] === 'علی رضایی', 'per-glyph Persian PDF: the name is rebuilt in order', aliLines[0]);
  assert(aliLines[1] === 'کارشناس ارشد جذب و استخدام — تهران', 'spaces come from real gaps, not item boundaries', aliLines[1]);
  assert(ali.includes('ایمیل: ali.rezaei@example.com — تلفن: ۰۹۱۲۳۴۵۶۷۸۹'), 'emails and phone numbers stay intact inside RTL lines');
  assert(ali.includes('(۱۳۹۷ تا اکنون)'), 'mirrored brackets are restored');
  assert(ali.includes('طراحی مصاحبه‌های ساختاریافته'), 'a single-column page is not cut in half; ZWNJ restored', ali.slice(0, 0));
  assert(ali.includes('مهارت‌ها') && ali.includes('برنامه‌ریزی'), 'half-spaces are restored from glyph forms');

  const [mahsa] = fixture('fa-mahsa-two-column');
  const sideEnd = mahsa.indexOf('انگلیسی (IELTS 7)');
  assert(mahsa.indexOf('اطلاعات تماس') < sideEnd && sideEnd < mahsa.indexOf('سوابق کاری'), 'two-column RTL page: sidebar read as a block, then the main column');
  assert(mahsa.includes('Excel و Power BI'), 'Latin runs keep their order inside Persian lines');
  assert(mahsa.includes('مدیر جذب و استخدام — هلدینگ صنایع غذایی آریا (۱۳۹۸ تا اکنون)'), 'main-column lines are not interleaved with the sidebar');

  const sara = fixture('fa-sara-mohammadi-long');
  assert(sara.length === 2 && sara[0].includes('حسابدار — شرکت شماره 1 (1390 تا 1392)'), 'numbers and brackets in RTL lines follow the bidi rules', sara[0].split('\n')[3]);
  assert(sara[1].startsWith('دوره‌ها'), 'every page is assembled');

  const [john] = fixture('en-two-column');
  assert(john.includes('Phone: +98 912 000 1111') && john.includes('ATS (Greenhouse)'), 'English pages are untouched by the RTL logic');
  assert(john.indexOf('Employer branding') < john.indexOf('Experience'), 'two-column LTR page: left column first');

  const [seed] = fixture('en-seed-simple');
  assert(seed.split('\n')[1] === 'Tehran, Iran | 09121234567 | sara.mohammadi@example.com', 'line-level English PDFs are unchanged');

  assert(restoreZwnj('\uFEEA\uFEEB') === '\uFEEA\u200C\uFEEB' && restoreZwnj('\uFEEC\uFEEB') === '\uFEEC\uFEEB', 'ZWNJ only where the glyph forms prove a broken join');
}

// ---- RTF / local engine text quality ----
{
  const rtf = String.raw`{\rtf1\ansi\ansicpg1256{\fonttbl{\f0 B Nazanin;}}{\*\generator Riched20}\uc1\pard\rtlpar \'da\'e1\'ed \u1585?\u1590?\u1575?\u1740?\u1740?\par Excel \{ok\}\tab done\par}`;
  assert(normalizePersianText(rtfToText(rtf)) === 'علی رضایی\nExcel {ok} done', 'RTF: cp1256 bytes, \\u escapes, groups and tables', JSON.stringify(rtfToText(rtf)));

  const hr = buildTemplateUnderstanding({ id: 'sales', name: 'فروش', hint: '' }, 'کارشناس جذب و استخدام');
  assert(hr.criteria.some((c) => c.title.includes('جذب')), 'the role title picks the template even under another department');
  const cv = [
    'ندا احمدی',
    'کارشناس منابع انسانی — شیراز — neda.ahmadi@example.com — ۰۹۱۷۱۲۳۴۵۶۷',
    'کارشناس جذب و استخدام — شرکت مهرگان: غربالگری رزومه، هماهنگی مصاحبه‌ها و تهیه گزارش‌های ماهانه جذب.',
    'تحصیلات: کارشناسی مدیریت دولتی',
    'تلفن همراه در بالا آمده است',
  ].join('\n');
  const ev = evaluateResumeLocal(cv, hr, {}, 'neda.docx');
  assert(ev.facts.lastRole === 'کارشناس منابع انسانی', 'local engine: role is the title segment, not the whole contact line', String(ev.facts.lastRole));
  assert(ev.facts.education === 'کارشناسی مدیریت دولتی', 'local engine: education stops at the line end', String(ev.facts.education));
  assert(!/\d/.test(ev.summary), 'local engine: summary uses Persian digits');
  const interview = ev.criterionScores.find((c) => c.title?.includes('مصاحبه'));
  assert(Boolean(interview?.evidence.includes('هماهنگی مصاحبه‌ها')), 'local engine: evidence is the line with the keyword', interview?.evidence);
}

// ---- Comparison tray: one tray per workspace, never shown in another ----
{
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
  store.set('hovida.compare.v1', JSON.stringify({ jobId: 'j0', jobTitle: 'old', items: [{ id: 'r0', name: 'legacy', score: 1, category: 'REVIEW' }] }));
  const c = await import('../src/lib/compare');
  const item = (id: string) => ({ id, name: id, score: 50, category: 'REVIEW' });
  const trayKeys = () => Array.from(store.keys()).filter((k) => k.startsWith('hovida.compare'));
  assert(!store.has('hovida.compare.v1'), 'compare: the old browser-wide tray is dropped');
  assert(c.toggleCompare('j1', 'job', item('a')) === 'added' && trayKeys().length === 0, 'compare: nothing is persisted while signed out');
  c.clearCompare();
  c.setCompareScope('orgA');
  c.toggleCompare('j1', 'job', item('a'));
  c.toggleCompare('j1', 'job', item('b'));
  assert(JSON.parse(store.get('hovida.compare.v2:orgA') || '{}').items?.length === 2, 'compare: the tray is stored under its own workspace');
  c.setCompareScope('orgB');
  assert(!c.isInCompare('a') && !c.isInCompare('b'), 'compare: another workspace starts with its own empty tray');
  c.toggleCompare('j9', 'other', item('z'));
  c.setCompareScope('orgA');
  assert(c.isInCompare('a') && c.isInCompare('b') && !c.isInCompare('z'), 'compare: switching back shows the first tray untouched');
  c.clearCompare();
  c.setCompareScope(null);
  assert(
    JSON.parse(store.get('hovida.compare.v2:orgA') || '{}').items?.length === 0 && JSON.parse(store.get('hovida.compare.v2:orgB') || '{}').items?.length === 1,
    'compare: signing out clears only the current workspace tray'
  );
  assert(!c.isInCompare('a') && !c.isInCompare('z'), 'compare: signed out, the tray is empty');
  delete (globalThis as any).localStorage;
}


// ---- «مدیریت عملکرد»: نمره فقط از معیار، و امضا فقط توسط دو طرف ----
{
  const criteria = [
    { id: 'c1', title: 'کیفیت', hint: '', type: 'scale' as const, max: 5, options: [], weight: 2 },
    { id: 'c2', title: 'همکاری', hint: '', type: 'scale' as const, max: 5, options: [], weight: 1 },
    { id: 'c3', title: 'یادداشت', hint: '', type: 'text' as const, max: 0, options: [], weight: 0 },
  ];
  assert(scoreOf([], []) === null, 'performance: no rubric means no score');
  assert(scoreOf(criteria, []) === null, 'performance: an empty sheet has no score');
  const weighted = scoreOf(criteria, [
    { criterionId: 'c1', value: 5, note: 'شاهد' },
    { criterionId: 'c2', value: 2, note: 'کمتر از سقف' },
    { criterionId: 'c3', value: 'متن آزاد', note: '' },
  ]);
  // (100×2 + 40×1) / 3 = 80 — normalised to 0–100, and the text answer never becomes a number.
  assert(weighted === 80, 'performance: score is the weighted mean of scale answers only', String(weighted));
  const partial = scoreOf(criteria, [{ criterionId: 'c1', value: 4, note: '' }]);
  assert(partial === 80, 'performance: unanswered scales are not counted as zero', String(partial));
}

// ---- «پروفایل سازمان»: ارزش بی‌«در عمل» یک شعار است، و بخش خالی منتشر نمی‌شود ----
{
  const empty = EMPTY_ORG_PROFILE;
  const r0 = readinessOf(empty);
  assert(r0.percent === 0 && r0.sloganValues.length === 0, 'profile: an empty profile is 0٪, without inventing a slogan');

  const profile: OrgProfile = {
    ...empty,
    mission: 'ما نرم‌افزار پرداخت برای فروشگاه‌های کوچک می‌سازیم و آن را ساده نگه می‌داریم.',
    whyUs: '',
    values: [
      { id: 'v1', title: 'شفافیت', statement: 'اعداد را همه می‌بینند', inPractice: 'داشبورد درآمد در جلسهٔ هفتگی' },
      { id: 'v2', title: 'مالکیت', statement: 'هر کار یک صاحب دارد', inPractice: '' },
    ],
    benefits: ['بیمهٔ تکمیلی', 'دورکاری', 'بودجهٔ آموزش'],
    process: [
      { id: 'p1', title: 'گفت‌وگوی اول', duration: '۳۰ دقیقه', detail: 'با منابع انسانی' },
      { id: 'p2', title: 'مصاحبهٔ فنی', duration: '۶۰ دقیقه', detail: 'با سرپرست تیم' },
    ],
    responseDays: 5,
  };
  const r = readinessOf(profile);
  assert(r.mission && r.values && r.benefits && r.process && !r.whyUs, 'profile: readiness names exactly the missing sections');
  assert(r.sloganValues.length === 1 && r.sloganValues[0] === 'مالکیت', 'profile: a value with no «در عمل» is flagged as a slogan', r.sloganValues.join(','));
  const pub = publicProfileOf(profile);
  assert(pub.filled && pub.values.length === 2 && pub.benefits[0] === 'بیمهٔ تکمیلی' && pub.process.length === 2, 'profile: the public view carries what was written');
  assert(!publicProfileOf(empty).filled, 'profile: an empty profile is not published at all');
  assert(publicProfileOf(null).values.length === 0, 'profile: a missing profile has no invented values');
}

// ---- «سؤال‌های هر مصاحبه»: مرحله باید از خود آگهی باشد، و ویرایش یک‌فیلدی بقیه را نمی‌خورد ----
{
  const job = { id: 'j1', roleTitle: 'کارشناس فروش', understanding: u } as any;
  const ok = readQuestionInput(job, { stageId: 'stage_interview', text: 'یک مذاکرهٔ سخت را بگویید.', minutes: 99 });
  assert(ok.minutes === 30, 'questions: a 99-minute question is capped at 30', String(ok.minutes));
  assert(ok.criterionId === null && ok.enabled === true, 'questions: defaults are «no criterion» and enabled');
  assert(readQuestionInput(job, { stageId: 'stage_screening', text: 'یک سؤال معتبر دیگر', criterionId: 'nope' }).criterionId === null, 'questions: a criterion that does not exist is dropped, the question stays');

  const caught = (body: any) => {
    try {
      readQuestionInput(job, body);
      return null;
    } catch (e: any) {
      return e.code;
    }
  };
  assert(caught({ stageId: 'nope', text: 'این یک سؤال با متن کافی است' }) === 'UNKNOWN_STAGE', 'questions: a stage from another board is refused');
  assert(caught({ stageId: 'stage_interview', text: 'کوتاه' }) === 'TEXT_TOO_SHORT', 'questions: an eight-character question is refused');

  const rows: StageQuestion[] = [
    { id: 'q1', stageId: 'stage_interview', text: 'اول', listen: '', red: '', minutes: 5, criterionId: null, enabled: true, createdAtISO: '2026-01-01T00:00:00.000Z', createdByName: 'الف' },
    { id: 'q2', stageId: 'stage_interview', text: 'دوم', listen: '', red: '', minutes: 7, criterionId: null, enabled: false, createdAtISO: '2026-01-02T00:00:00.000Z', createdByName: 'ب' },
  ];
  const bank = bankOf('org', job, rows);
  const total = bank.totals.find((t) => t.stageId === 'stage_interview')!;
  assert(total.count === 1 && total.minutes === 5, 'questions: a switched-off question does not count toward the stage length');
  assert(bank.stages.length === (job.understanding ? 6 : 0) && bank.criteria.length === 2, 'questions: the editor gets the job\'s own stages and criteria');

  const seeded = seedFromKit(job, 'stage_interview', 'الف', '2026-01-01T00:00:00.000Z', () => 'sq_x', buildInterviewKit({ org: {} as any, job, candidate: null }));
  assert(seeded.length > 0 && seeded.every((q) => q.stageId === 'stage_interview' && q.text.length >= 8), 'questions: the kit seeds real questions into the chosen stage', String(seeded.length));
  assert(seeded.length <= 20, 'questions: an import never dumps an unbounded list into one stage');
}

// ---- «سند شغلی» و «کیت مصاحبه»: سؤال‌های خودی، به‌ترتیب، در کنار پیشنهادها ----
{
  const job = { id: 'j1', roleTitle: 'کارشناس فروش', departmentName: 'فروش', understanding: u } as any;
  const kit = buildInterviewKit({ org: {} as any, job, candidate: null });
  assert(kit.sections.length >= 3 && kit.durationMin > 0, 'kit: still composed and timed as before');
  assert(kit.ownQuestions === undefined, 'kit: the builder itself knows nothing about the workspace bank (the route attaches it)');
}


// ---- «تایم خالی»: تداخل مصاحبه‌گر و کارجو، و مرزهای روز کاری ----
{
  const day = '۱۴۰۵/۰۸/۱۲';
  const at = (t: string) => tehranInstant(day, t)!;
  assert(at('09:00').endsWith('05:30:00.000Z'), 'slots: 09:00 Tehran is 05:30Z', at('09:00'));
  assert(tehranClock(at('10:30')) === '10:30', 'slots: the clock round-trips in Tehran time', tehranClock(at('10:30')));
  assert(parseClock('۱۰:۳۰')?.h === 10 && parseClock('9:05')?.m === 5, 'slots: Persian and plain digits both parse');
  assert(parseClock('25:00') === null && parseJalali('۱۴۰۵/۱۳/۰۱') === null, 'slots: an impossible clock or month is refused');

  const busy = [
    { id: 'i1', startsAtISO: at('10:00'), durationMin: 45, interviewerIds: ['m1'], candidateEmail: 'a@b.c', jobTitle: '', candidateName: '', title: 'اول' },
    { id: 'i2', startsAtISO: at('14:00'), durationMin: 60, interviewerIds: ['m2'], candidateEmail: null, jobTitle: '', candidateName: '', title: 'دوم' },
  ];
  const now = new Date(at('08:00'));
  const base = { dateJalali: day, durationMin: 30, interviewerIds: ['m1'], from: '09:00', to: '18:00', stepMin: 30, now };

  const slots = suggestSlots(base, busy);
  const find = (t: string) => slots.find((s) => s.time === t)!;
  assert(slots.length > 10 && slots[0].time === '09:00', 'slots: the day starts at 09:00 and offers the whole window');
  assert(find('09:30').busyInterviewerIds.length === 0, 'slots: 09:30–10:00 ends exactly when the other starts — not a conflict');
  assert(find('10:00').busyInterviewerIds.includes('m1'), 'slots: the booked half hour is marked for that interviewer');
  assert(find('10:30').busyInterviewerIds.includes('m1'), 'slots: 10:30 still overlaps a 10:00+45 session');
  assert(find('11:00').busyInterviewerIds.length === 0, 'slots: 11:00 is free again');
  assert(find('17:30') !== undefined, 'slots: a session that ends exactly at 18:00 is still inside the day');
  const longSlots = suggestSlots({ ...base, durationMin: 45 }, busy);
  assert(longSlots.find((s) => s.time === '17:30') === undefined && longSlots.find((s) => s.time === '17:00') !== undefined, 'slots: a session that would end after 18:00 is not offered');
  assert(find('10:00').candidateBusy === false, 'slots: the candidate is only marked when their e-mail matches');

  const otherPanel = suggestSlots({ ...base, interviewerIds: ['m2'] }, busy);
  assert(otherPanel.find((s) => s.time === '10:00')!.busyInterviewerIds.length === 0, 'slots: another interviewer is free at the same time');
  assert(otherPanel.find((s) => s.time === '14:00')!.busyInterviewerIds.includes('m2'), 'slots: the second conflict is that interviewer\'s own');

  const withCandidate = suggestSlots({ ...base, candidateEmail: 'A@B.C' }, busy);
  assert(withCandidate.find((s) => s.time === '10:00')!.candidateBusy === true, 'slots: the same candidate is never double-booked, case-insensitively');

  const past = suggestSlots({ ...base, now: new Date(at('12:00')) }, busy);
  assert(past[0].time === '12:00', 'slots: times that already passed are not offered', past[0].time);

  const empty = suggestSlots(base, []);
  assert(empty.every((s) => s.busyInterviewerIds.length === 0), 'slots: with nothing booked, every slot is free');
  assert(suggestSlots({ ...base, dateJalali: 'nope' }, busy).length === 0, 'slots: an unreadable date offers nothing rather than guessing');
  assert(suggestSlots({ ...base, from: '16:00', to: '10:00' }, busy).length === 0, 'slots: a window that ends before it starts offers nothing (not a falsely «full» day)');
  assert(suggestSlots({ ...base, from: '13:00', to: '13:00' }, busy).length === 0, 'slots: an empty window is empty, not a loop');
}


// ---- «سند شغلی»: نسخه فقط با تغییر واقعی، و نسخهٔ زمان درخواست ----
{
  const actor = { id: 'u1', name: 'مدیر' };
  const empty = { responsibilities: '', requirements: '', success90: '', reportsTo: '', teamSize: null };
  const v1 = readRoleDoc({ ...empty, responsibilities: 'مدیریت تیم' }, actor, null, '2026-01-01T00:00:00.000Z');
  assert(v1.versions?.length === 1 && v1.versions[0].n === 1, 'role doc: the first save creates version 1');
  assert(v1.versions![0].responsibilities === 'مدیریت تیم', 'role doc: the version keeps the text as written');

  const same = readRoleDoc({ ...empty, responsibilities: 'مدیریت تیم' }, { id: 'u2', name: 'همکار' }, v1, '2026-01-02T00:00:00.000Z');
  assert(same.versions?.length === 1, 'role doc: saving identical text does not invent a version');
  assert(same.updatedByName === 'همکار', 'role doc: attribution still moves to the last editor');

  const v2 = readRoleDoc({ ...empty, responsibilities: 'مدیریت تیم', success90: 'تحویل نسخهٔ اول' }, actor, same, '2026-01-03T00:00:00.000Z');
  assert(v2.versions?.length === 2 && v2.versions[1].n === 2, 'role doc: a real change appends version 2');
  assert(v2.versions![0].responsibilities === 'مدیریت تیم' && v2.versions![0].success90 === '', 'role doc: the old version is not rewritten');

  // «کارجو این را چه زمانی دید» — the version in force at an instant.
  const atApply = versionAt(v2, '2026-01-02T12:00:00.000Z');
  assert(atApply?.n === 1 && atApply.responsibilities === 'مدیریت تیم', 'role doc: an application two days ago points at version 1', String(atApply?.n));
  assert(versionAt(v2, '2026-02-01T00:00:00.000Z')?.n === 2, 'role doc: later applications point at version 2');
  assert(versionAt(null, '2026-02-01T00:00:00.000Z') === null, 'role doc: no document, no version');

  // The cap holds, and it is the oldest that fall off.
  let doc = v1;
  for (let i = 0; i < 45; i++) {
    doc = readRoleDoc({ ...empty, responsibilities: `متن ${i}` }, actor, doc, `2026-02-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`);
  }
  assert(doc.versions!.length === ROLE_DOC_VERSION_CAP, 'role doc: history is capped', String(doc.versions!.length));
  assert(doc.versions![doc.versions!.length - 1].responsibilities === 'متن 44', 'role doc: the newest version survives the cap');
  const blank: RoleDoc = { ...empty, updatedAtISO: null, updatedByName: null };
  assert(roleDocEmpty(blank) && !roleDocEmpty(v2), 'role doc: «empty» means nothing a candidate could read');

  // «بازگرداندن» copies forward: v1's text comes back as v3, v2 stays in history.
  const restored = restoreRoleDoc(v2, 1, { id: 'u3', name: 'مالک' }, '2026-01-04T00:00:00.000Z')!;
  assert(restored.responsibilities === 'مدیریت تیم' && restored.success90 === '', 'role doc: restore brings back the old text');
  assert(restored.versions!.length === 3 && restored.versions![2].n === 3, 'role doc: restore appends a version instead of rewinding', String(restored.versions!.length));
  assert(restored.versions![1].n === 2 && restored.versions![1].success90 === 'تحویل نسخهٔ اول', 'role doc: the version that was replaced stays in history');
  assert(restored.updatedByName === 'مالک', 'role doc: the restore is attributed to whoever restored it');
  assert(restoreRoleDoc(v2, 99, actor) === null, 'role doc: an unknown version is refused, not guessed');
  assert(restoreRoleDoc(null, 1, actor) === null, 'role doc: restoring with no document is a no-op');
  assert(restoreRoleDoc(v2, 1, actor, '2026-01-05T00:00:00.000Z')!.versions!.length === 3, 'role doc: restoring the same text twice does not add another version');
}


// ---- «خواندم و تأیید می‌کنم»: امضا به نسخه می‌چسبد، نه به سند ----
{
  const actor = { id: 'u1', name: 'مریم' };
  const base = readRoleDoc({ responsibilities: 'مدیریت تیم', teamSize: 3 }, actor, null, '2026-03-01T00:00:00.000Z');
  assert((base.versions![0].acks || []).length === 0, 'role doc: a new version starts unsigned');
  assert(ackedCurrentVersion(base, 'u1') === false, 'role doc: nobody has signed it yet');

  const signed = acknowledgeRoleDoc(base, actor, '2026-03-02T00:00:00.000Z')!;
  assert(ackedCurrentVersion(signed, 'u1'), 'role doc: signing marks the current version as read');
  assert(signed.versions![0].acks![0].n === 1 && signed.versions![0].acks![0].name === 'مریم', 'role doc: the signature records who signed and which version');

  // Signing twice must not move the timestamp: it is when they actually read it.
  const again = acknowledgeRoleDoc(signed, actor, '2026-03-05T00:00:00.000Z')!;
  assert(again.versions![0].acks!.length === 1, 'role doc: one signature per person per version');
  assert(again.versions![0].acks![0].atISO === '2026-03-02T00:00:00.000Z', 'role doc: re-signing keeps the first timestamp');

  // A colleague has to sign the same version themselves.
  const both = acknowledgeRoleDoc(again, { id: 'u2', name: 'حسین' }, '2026-03-03T00:00:00.000Z')!;
  assert(both.versions![0].acks!.length === 2, 'role doc: each person has their own signature');

  // A rewrite starts a fresh list; the old signatures stay under the old words.
  const rewritten = readRoleDoc({ responsibilities: 'مدیریت تیم و بودجه', teamSize: 3 }, actor, both, '2026-04-01T00:00:00.000Z');
  assert(rewritten.versions!.length === 2, 'role doc: a rewrite appends a version');
  assert((rewritten.versions![1].acks || []).length === 0, 'role doc: the new text starts unsigned');
  assert(ackedCurrentVersion(rewritten, 'u1') === false, 'role doc: yesterday’s signature does not cover today’s text');
  assert(rewritten.versions![0].acks!.length === 2, 'role doc: the old signatures are not erased');

  // Restoring the old text also produces a new, unsigned version.
  const restored = restoreRoleDoc(rewritten, 1, actor, '2026-04-02T00:00:00.000Z')!;
  assert((restored.versions![2].acks || []).length === 0, 'role doc: a restored version starts unsigned too');

  assert(acknowledgeRoleDoc(null, actor) === null, 'role doc: signing with no document is a no-op');
  assert(acknowledgeRoleDoc({ ...base, versions: [] }, actor) === null, 'role doc: signing a document with no versions is a no-op');
}

// ---- «هویت کارجو از فرم»: غربال خودکار نام و راه تماس را پاک نمی‌کند ----
{
  // The screening rewrites the whole identity block from the file. A file it
  // could not read to a name used to leave the record blank.
  const rec: { id: string; candidateName: string | null; contact: { phone: string | null; email: string | null; city: string | null } | null } = {
    id: 'r1',
    candidateName: null,
    contact: { phone: null, email: null, city: null },
  };
  mergeApplicantIdentity(rec, { name: 'مینا رضایی', email: 'mina@example.com', phone: '۰۹۱۲۳۴۵۶۷۸۹', city: 'تهران' });
  assert(rec.candidateName === 'مینا رضایی', 'applicant: the typed name survives screening');
  assert(rec.contact?.email === 'mina@example.com' && rec.contact?.phone === '۰۹۱۲۳۴۵۶۷۸۹', 'applicant: the typed email and phone survive');

  // A file that *did* yield a contact detail fills only the gap.
  const half = { id: 'r2', candidateName: 'از فایل', contact: { phone: null, email: 'file@x.io', city: null } };
  mergeApplicantIdentity(half, { name: 'از فرم', email: '', phone: '۰۹۱۲۰۰۰۰۰۰۰', city: '' });
  assert(half.candidateName === 'از فرم', 'applicant: the form name wins over the file name');
  assert(half.contact.email === 'file@x.io', 'applicant: an empty form field keeps what the file found');
  assert(half.contact.phone === '۰۹۱۲۰۰۰۰۰۰۰', 'applicant: the form phone is used when the file had none');

  // Nothing typed, nothing changed — no invented identity.
  const blank = { id: 'r3', candidateName: null, contact: null };
  mergeApplicantIdentity(blank, { name: '  ', email: '', phone: '', city: '' });
  assert(blank.candidateName === null && blank.contact === null, 'applicant: a blank form leaves the record alone');
  mergeApplicantIdentity(blank, undefined);
  assert(blank.candidateName === null, 'applicant: no identity passed is a no-op');
}

// ---- «۹۰ روز اول» در ارزیابی عملکرد: فقط از سند شغلی خودِ همان استخدام ----
{
  // A member was not hired through this workspace: there is no opening to take a
  // promise from, and we do not invent one from a job title.
  assert(rolePromiseOf('org_none', 'member', 'u1') === null, 'performance: a member has no role promise to show');
  assert(rolePromiseOf('org_none', 'hire', 'unknown-resume') === null, 'performance: an unknown hire yields nothing, not a blank promise');
  // The day count is derived from a real date, and an unreadable date is «unknown».
  assert(daysBetween('2026-01-01T00:00:00.000Z', '2026-01-31T00:00:00.000Z') === 30, 'performance: the day count is real days');
  assert(daysBetween('2026-01-31T00:00:00.000Z', '2026-01-01T00:00:00.000Z') === 0, 'performance: a future start date is not a negative history');
  assert(daysBetween(null, '2026-01-01T00:00:00.000Z') === null, 'performance: no start date, no count');
  // Calendar days in Tehran: 21:00Z is already the next day in Tehran (00:30).
  assert(daysBetween('2026-01-01T20:00:00.000Z', '2026-01-01T21:00:00.000Z') === 1, 'performance: the day count follows the Tehran date, not 24-hour blocks');
  assert(daysBetween('2026-01-01T05:00:00.000Z', '2026-01-01T20:00:00.000Z') === 0, 'performance: one Tehran day is zero days, even across a UTC midnight');
}

// ---- «·» never touches a number on screen ----
// In Vazirmatn the Persian zero «۰» is a dot: in RTL «… · ۱ کاربر» reads «۱۰ کاربر»
// and «۱۴۰۵ · …» reads «۰۱۴۰۵». Lists with numbers use the Persian comma «،».
{
  const NUM = String.raw`(?:faNumber|toPersianDigits|faPercent|faRelative|faDate|faDateTime|faDuration|faBytes)\(|[A-Za-z_$][\w$.]*\.toLocaleString\(`;
  const dotThenNumber = new RegExp(String.raw`·\s*(?:\{|\$\{)[^{}\n]*?(?:${NUM})|·\s*[۰-۹]`);
  const numberThenDot = new RegExp(String.raw`(?:${NUM})[^{}\n]*\}\s*·|[۰-۹]\s*·`);
  const flags = (line: string) => dotThenNumber.test(line) || numberThenDot.test(line);
  // The detector itself: known-bad lines are caught, word separators are not.
  assert(
    flags('{faNumber(a)} فضای کاری · {faNumber(b)} کاربر') &&
      flags('` · ${toPersianDigits(y)} سال`') &&
      flags('{h.atISO ? faDate(h.atISO) : h.atJalali} · {engine}') &&
      flags('حسابدار ارشد · ۹ سال سابقه') &&
      flags('`${m} · ${n.toLocaleString("fa-IR")} از`') &&
      !flags('{user.title} · {org.name}') &&
      !flags('`${faNumber(kb)} کیلوبایت · `') &&
      !flags('وزن {toPersianDigits(w)}٪ · الزامی'),
    'number-dot guard: detects «·» next to a number, ignores word separators'
  );
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  ['src', 'server'].forEach((d) => walk(path.join(process.cwd(), d)));
  const offenders: string[] = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const t = line.trim();
        if (t.startsWith('*') || t.startsWith('/*') || t.startsWith('//')) return;
        // A lone «·» text node between two elements: its neighbours (numbers?) are unknown here.
        if (flags(line) || t === '·') offenders.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
      });
  }
  assert(files.length > 50 && offenders.length === 0, 'no «·» next to a number in src/ or server/ (use «،»)', offenders.join(', ') || `${files.length} files`);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
