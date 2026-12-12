/**
 * «دسترسی به هر آگهی» — the per-opening lock, end to end.
 *
 * A list-only lock is a lock on a door with no wall. This suite proves the rule
 * holds on every path a member could take to a confidential opening:
 *   • it disappears from the list, the counts, search and the activity feed;
 *   • its board, its candidates, their files and notes answer 403;
 *   • offers and interviews for it are hidden too;
 *   • only an admin can narrow or widen it, only real members can be chosen,
 *     and the creator never loses their own opening;
 *   • switching back to «همهٔ اعضا» restores everything, and it all survives a
 *     restart.
 *
 * Run with: npm run build && npx tsx scripts/job-access.test.ts
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

let failures = 0;
function assert(cond: boolean, label: string, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}

async function main() {
  const dist = path.join(process.cwd(), 'dist', 'server.cjs');
  if (!fs.existsSync(dist)) throw new Error('Run `npm run build` first.');
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-access-'));
  const PORT = 3800 + Math.floor(Math.random() * 150);
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    DATA_DIR: DATA,
    APP_SECRET: 'job-access-secret-0123456789',
    AI_PROVIDER: 'off',
  } as NodeJS.ProcessEnv;
  for (const k of ['PUBLIC_URL', 'GEMINI_API_KEY', 'OPENAI_API_KEY', 'ADMIN_EMAILS']) delete env[k];

  let child = spawn(process.execPath, [dist], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const boot = async () => {
    log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    const started = Date.now();
    while (!/آماده است/.test(log) && Date.now() - started < 25_000) await new Promise((r) => setTimeout(r, 150));
  };
  await boot();

  const call = async (method: string, url: string, token?: string | null, body?: unknown) => {
    const res = await fetch(BASE + url, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-Hovida-Session': token } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };

  try {
    // ------------------------------------------------------------ workspace ----
    const owner = await call('POST', '/api/auth/signup', null, {
      orgName: 'سازمان محرمانه',
      name: 'مدیر منابع انسانی',
      email: 'owner@example.com',
      password: 'Owner12345',
    });
    const A = owner.json.token as string;
    const org = (await call('GET', '/api/org', A)).json.org;
    const dept = org.departments[0];

    const addMember = async (name: string, email: string) =>
      (await call('POST', '/api/org/members', A, { name, email, title: 'جذب', role: 'member', password: 'Member12345' })).json.member.id as string;
    const m1Id = await addMember('همکار مجاز', 'allowed@example.com');
    const m2Id = await addMember('همکار دیگر', 'other@example.com');
    const login = async (email: string) => (await call('POST', '/api/auth/login', null, { email, password: 'Member12345' })).json.token as string;
    const M1 = await login('allowed@example.com');
    const M2 = await login('other@example.com');
    assert(Boolean(M1 && M2), 'two members can sign in');

    const makeJob = async (token: string, title: string) => {
      const tpl = await call('POST', '/api/jobs/template', token, { departmentId: dept.id, roleTitle: title });
      return (
        await call('POST', '/api/jobs', token, {
          departmentId: dept.id,
          roleTitle: title,
          understanding: tpl.json.understanding,
          criteriaSource: 'template',
        })
      ).json.job;
    };
    const open = await makeJob(A, 'کارشناس فروش');
    const secret = await makeJob(A, 'مدیر مالی (محرمانه)');

    // A candidate in the confidential opening, created through the licensed CSV path.
    const csv = [
      'First Name,Last Name,Headline,Location,Current Company,Profile URL,Open to work,Skills,Email',
      'نگار,رستمی,"مدیر مالی با ده سال تجربه",تهران,آلفا,https://www.linkedin.com/in/negar,Yes,"مالی،حسابداری",negar@example.ir',
    ].join('\r\n');
    const imported = await call('POST', '/api/sourcing/csv', A, { csv, departmentId: dept.id, jobId: secret.id, openToWorkOnly: true });
    const profileId = imported.json.search.results[0].id as string;
    const candidate = (await call('POST', `/api/sourcing/searches/${imported.json.search.id}/import`, A, { profileId, jobId: secret.id })).json.record;
    assert(Boolean(candidate?.id), 'the confidential opening has a candidate');

    // ------------------------------------------------------------- the rule ----
    assert(secret.accessMode === undefined || secret.accessMode === 'everyone', 'an opening starts open to the whole team');
    const bothForM2 = await call('GET', '/api/jobs', M2);
    assert(bothForM2.json.items.length === 2, 'a member sees every opening by default', String(bothForM2.json.items.length));

    const memberTries = await call('PUT', `/api/jobs/${secret.id}/access`, M1, { accessMode: 'restricted', allowedUserIds: [m1Id] });
    assert(memberTries.status === 403, 'a member cannot narrow access', `${memberTries.status}`);

    const empty = await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'restricted', allowedUserIds: [] });
    assert(empty.status === 400 && empty.json.code === 'ACCESS_MEMBERS_REQUIRED', 'restricting to nobody is refused', `${empty.status}`);

    const ghost = await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'restricted', allowedUserIds: ['ghost-user'] });
    assert(ghost.status === 400, 'an outsider id is not a member and does not count', `${ghost.status}`);

    const restricted = await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'restricted', allowedUserIds: [m1Id] });
    assert(restricted.status === 200 && restricted.json.access.accessMode === 'restricted', 'an admin can restrict the opening', `${restricted.status}`);
    assert(restricted.json.access.allowedUserIds.length === 1 && restricted.json.access.allowedUserIds[0] === m1Id, 'exactly the chosen member holds it');
    assert(restricted.json.access.members.length === 3, 'the editor sees the whole team to choose from', String(restricted.json.access.members.length));

    // -------------------------------------------------------- what M2 loses ----
    const m2List = await call('GET', '/api/jobs', M2);
    const m2Ids = m2List.json.items.map((j: any) => j.id);
    assert(!m2Ids.includes(secret.id), 'the confidential opening leaves the list');
    assert(m2List.json.counts.all === 1 && m2List.json.counts.open === 1, 'the counters above the list follow it too', JSON.stringify(m2List.json.counts));

    const m2Detail = await call('GET', `/api/jobs/${secret.id}`, M2);
    assert(m2Detail.status === 403 && m2Detail.json.code === 'JOB_FORBIDDEN', 'opening it directly is refused', `${m2Detail.status}`);
    assert(typeof m2Detail.json.error === 'string' && !m2Detail.json.error.includes('undefined'), 'the refusal explains what to do');

    assert((await call('GET', `/api/jobs/${secret.id}/board`, M2)).status === 403, 'the board is closed to them');
    assert((await call('GET', `/api/jobs/${secret.id}`, M1)).status === 200, 'the chosen member still opens it');
    assert((await call('GET', `/api/jobs/${secret.id}/board`, M1)).status === 200, 'and its board');

    const m2Candidates = await call('GET', '/api/resumes', M2);
    assert(!m2Candidates.json.items.some((r: any) => r.id === candidate.id), 'the candidate is not in their list');
    const m2Filtered = await call('GET', `/api/resumes?jobId=${secret.id}`, M2);
    assert(m2Filtered.json.items.length === 0, 'filtering by that job returns nothing', String(m2Filtered.json.items?.length));
    const m1Filtered = await call('GET', `/api/resumes?jobId=${secret.id}`, M1);
    assert(m1Filtered.json.items.some((r: any) => r.id === candidate.id), 'the chosen member sees the candidate');

    const m2Record = await call('GET', `/api/resumes/${candidate.id}`, M2);
    assert(m2Record.status === 403, 'the candidate panel is refused', `${m2Record.status}`);
    assert((await call('GET', `/api/resumes/${candidate.id}/comments`, M2)).status === 403, 'their notes are refused');
    assert((await call('GET', `/api/resumes/${candidate.id}/file-url`, M2)).status === 403, 'and the résumé file');
    assert((await call('POST', `/api/resumes/${candidate.id}/comments`, M2, { body: 'نظر من' })).status === 403, 'writing a note is refused');

    const board = await call('GET', `/api/jobs/${secret.id}/board`, M1);
    const interviewStage = board.json.stages.find((s: any) => s.kind === 'interview');
    assert(
      (await call('POST', `/api/resumes/${candidate.id}/stage`, M2, { stageId: interviewStage.id })).status === 403,
      'a member cannot move a candidate of a hidden opening'
    );

    // Sourcing writes into a funnel: importing candidates into an opening they
    // cannot see would put names into a list they were never shown.
    const secretCsv = [
      'First Name,Last Name,Headline,Email',
      'سارا,کاویانی,«مدیر مالی»,sara.k@example.ir',
    ].join('\r\n');
    const m2Import = await call('POST', '/api/sourcing/csv', M2, { csv: secretCsv, departmentId: dept.id, jobId: secret.id, openToWorkOnly: true });
    assert(m2Import.status === 403, 'a member cannot import candidates into a hidden opening', String(m2Import.status));
    const m2Preview = await call('POST', '/api/sourcing/csv/preview', M2, { csv: secretCsv, departmentId: dept.id, jobId: secret.id });
    assert(m2Preview.status === 403, 'nor preview a file against it', String(m2Preview.status));
    const m2Brief = await call('POST', '/api/sourcing/brief', M2, { departmentId: dept.id, jobId: secret.id, prompt: 'مدیر مالی' });
    assert(m2Brief.status === 403, 'nor ask for its sourcing brief', String(m2Brief.status));
    const m2Search = await call('POST', '/api/sourcing/searches', M2, { departmentId: dept.id, jobId: secret.id, query: 'مدیر مالی' });
    assert(m2Search.status === 403, 'nor start a search filed under it', String(m2Search.status));
    const m2Reuse = await call('POST', `/api/sourcing/searches/${imported.json.search.id}/import`, M2, { profileId, jobId: secret.id });
    assert(m2Reuse.status === 403, "and a saved search cannot be used as a door into it", String(m2Reuse.status));
    const m1Import = await call('POST', '/api/sourcing/csv', M1, { csv: secretCsv, departmentId: dept.id, jobId: secret.id, openToWorkOnly: true });
    assert(m1Import.status === 200, 'the chosen member can still import into it', `${m1Import.status} ${m1Import.json?.error || ''}`);

    // Reference checks are per candidate: the referee's name and phone number are
    // personal data of somebody in a funnel this member cannot open.
    const m2Refs = await call('GET', `/api/references/${candidate.id}`, M2);
    assert(m2Refs.status === 403, 'the reference case of a hidden candidate is refused', String(m2Refs.status));
    assert((await call('POST', `/api/references/${candidate.id}/consent`, M2, { note: 'x' })).status === 403, 'and its consent cannot be recorded');
    const m1Refs = await call('GET', `/api/references/${candidate.id}`, M1);
    assert(m1Refs.status === 200, 'the chosen member still opens it', String(m1Refs.status));
    const newReferee = await call('POST', `/api/references/${candidate.id}/referees`, M1, { name: 'حسین رضایی', phone: '09120000000' });
    assert(newReferee.status === 201, 'and can add a referee', String(newReferee.status));
    const refereeId = newReferee.json.referees?.[0]?.id || newReferee.json.referee?.id;
    if (refereeId) {
      assert((await call('PATCH', `/api/references/referees/${refereeId}`, M2, { name: 'دستکاری' })).status === 403, 'a hidden candidate\'s referee cannot be edited by others');
      assert((await call('DELETE', `/api/references/referees/${refereeId}`, M2)).status === 403, 'nor deleted');
    }

    // The same rule for every candidate-scoped module: a score, a video, a
    // personality profile or a parting comment is personal to somebody in a
    // funnel this member cannot open — and so are the lists that report them.
    await call('PUT', '/api/video/settings', A, {
      jobId: secret.id,
      enabled: true,
      questions: [{ text: 'چرا این نقش؟', seconds: 60 }],
    });
    const m2Video = await call('POST', '/api/video/invites', M2, { resumeId: candidate.id });
    assert(m2Video.status === 403, 'a member cannot invite a hidden candidate to a video interview', String(m2Video.status));
    const video = await call('POST', '/api/video/invites', A, { resumeId: candidate.id });
    assert(video.status === 201, 'the admin can', String(video.status));
    const inviteId = video.json.invite?.id as string;
    const m2VideoList = await call('GET', '/api/video', M2);
    assert(!m2VideoList.json.invites.some((i: any) => i.id === inviteId), 'the invitation is not in their video list');
    const m1VideoList = await call('GET', '/api/video', M1);
    assert(m1VideoList.json.invites.some((i: any) => i.id === inviteId), 'the chosen member sees it');
    assert((await call('POST', `/api/video/invites/${inviteId}/viewed`, M2)).status === 403, 'nor can they read the recording');
    assert((await call('POST', `/api/video/invites/${inviteId}/review`, M2, { rating: 1 })).status === 403, 'nor rate it');

    const codeInvite = await call('POST', '/api/code/invites', A, { resumeId: candidate.id, challengeId: 'normalize-phones' });
    const codeId = codeInvite.json.invite?.id as string;
    const m2Code = await call('POST', '/api/code/invites', M2, { resumeId: candidate.id, challengeId: 'normalize-phones' });
    assert(m2Code.status === 403, 'the coding challenge of a hidden candidate is refused', String(m2Code.status));
    assert(!(await call('GET', '/api/code/invites', M2)).json.items.some((i: any) => i.id === codeId), 'and never listed to them');
    assert((await call('GET', `/api/code/invites/${codeId}`, M2)).status === 403, 'nor opened by its id');

    const psychInvite = await call('POST', '/api/psych/invites', A, { resumeId: candidate.id });
    const psychId = psychInvite.json.invite?.id as string;
    assert((await call('POST', '/api/psych/invites', M2, { resumeId: candidate.id })).status === 403, 'nor sent a personality test');
    assert(!(await call('GET', '/api/psych/invites', M2)).json.items.some((i: any) => i.id === psychId), 'nor is the result listed to them');
    assert((await call('GET', `/api/psych/invites/${psychId}`, M2)).status === 403, 'nor readable by its id');

    const assessment = await call('POST', '/api/assessments', A, { resumeId: candidate.id, templateId: 'behavioral-core' });
    const assessmentId = assessment.json.assessment?.id as string;
    assert((await call('POST', '/api/assessments', M2, { resumeId: candidate.id, templateId: 'behavioral-core' })).status === 403, 'nor invited to an assessment');
    assert(!(await call('GET', '/api/assessments', M2)).json.items.some((a: any) => a.id === assessmentId), 'nor is the assessment listed to them');
    assert((await call('GET', `/api/assessments/${assessmentId}`, M2)).status === 403, 'nor its score by id');

    const survey = await call('POST', '/api/surveys', A, { resumeId: candidate.id, stage: 'after_interview' });
    const surveyId = survey.json.survey?.id as string;
    assert((await call('POST', '/api/surveys', M2, { resumeId: candidate.id, stage: 'after_interview' })).status === 403, 'nor surveys a hidden candidate');
    const m2Surveys = await call('GET', '/api/surveys', M2);
    assert(!m2Surveys.json.items.some((x: any) => x.id === surveyId), 'nor reads their parting comment');
    assert(m2Surveys.json.report.sent === 0, 'the roll-up counts only what they may read', String(m2Surveys.json.report.sent));
    assert((await call('GET', `/api/surveys/${surveyId}`, M2)).status === 403, 'nor by its id');

    assert((await call('GET', `/api/background/${candidate.id}`, M2)).status === 403, 'nor the background check of a hidden candidate');
    // Scheduling is where a member does legitimately act, so the lock has to be
    // exact here: booking into, or looking at, a hidden opening is refused, while
    // the same member can still book into an opening they were given.
    const ivDate = '1405/12/01';
    const bookBody = (jId: string) => ({ jobId: jId, resumeId: candidate.id, title: 'مصاحبهٔ فنی', date: ivDate, time: '10:00', durationMin: 45 });
    const m2Book = await call('POST', '/api/interviews', M2, bookBody(secret.id));
    assert(m2Book.status === 403, 'a member cannot book an interview into a hidden opening', String(m2Book.status));
    const m1Book = await call('POST', '/api/interviews', M1, bookBody(secret.id));
    assert(m1Book.status === 200, 'the chosen member can', `${m1Book.status} ${m1Book.json?.error || ''}`);
    const interviewId = m1Book.json.interview?.id as string;
    assert(
      (await call('GET', `/api/interviews/free-slots?date=${encodeURIComponent(ivDate)}&jobId=${secret.id}`, M2)).status === 403,
      'the free-slot finder refuses a hidden opening'
    );
    assert((await call('GET', `/api/interviews/${interviewId}/ics`, M2)).status === 403, 'its calendar file is refused');
    assert((await call('DELETE', `/api/interviews/${interviewId}`, M2)).status === 403, 'and the meeting cannot be cancelled');
    assert((await call('GET', `/api/interviews/${interviewId}/ics`, M1)).status === 200, 'the chosen member still reads it');

    // The two analysis passes that finish an opening also hand back its record.
    assert((await call('POST', `/api/jobs/${secret.id}/calibrate`, M2, { count: 0 })).status === 403, 'nor run the calibration of a hidden opening');

    const search = await call('GET', `/api/search?q=${encodeURIComponent('مدیر مالی')}`, M2);
    assert(!search.json.jobs.some((j: any) => j.id === secret.id), 'search does not reveal the opening');
    assert(!search.json.candidates.some((c: any) => c.id === candidate.id), 'nor its candidate');

    const feed = await call('GET', '/api/activity?limit=100', M2);
    assert(!feed.json.items.some((a: any) => a.jobId === secret.id), 'the activity feed hides what happened on it');

    // An offer for that candidate never reaches them either.
    const offer = await call('POST', '/api/offers', A, {
      resumeId: candidate.id,
      terms: { title: 'مدیر مالی', salaryAmount: 90000000, salaryPeriod: 'monthly', startDate: '۱۴۰۵/۰۱/۱۵', probationMonths: 3 },
    });
    assert(offer.status === 200 || offer.status === 201, 'the admin drafts an offer for the candidate', `${offer.status}`);
    const m2Offers = await call('GET', '/api/offers', M2);
    assert(!m2Offers.json.items.some((o: any) => o.id === offer.json.offer.id), 'the offer is not in their list');
    assert((await call('GET', `/api/offers/${offer.json.offer.id}`, M2)).status === 403, 'opening it directly is refused');

    // ---------------------------------------------------------- the creator ----
    // A member creates an opening; the admin restricts it to someone else. The
    // creator must not lose their own work.
    const byMember = await makeJob(M1, 'کارشناس بازاریابی');
    const creatorStill = await call('PUT', `/api/jobs/${byMember.id}/access`, A, { accessMode: 'restricted', allowedUserIds: [m2Id] });
    assert(creatorStill.status === 200, 'the admin can restrict a member-created opening', `${creatorStill.status}`);
    assert((await call('GET', `/api/jobs/${byMember.id}`, M1)).status === 200, 'the creator keeps seeing their own opening');
    assert((await call('GET', `/api/jobs/${byMember.id}`, M2)).status === 200, 'the newly chosen member sees it');
    assert((await call('PUT', `/api/jobs/${byMember.id}/access`, M1, { accessMode: 'everyone' })).status === 403, 'the creator still cannot re-share it');

    // ------------------------------------------------------------- widening ----
    const widened = await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'everyone' });
    assert(widened.status === 200 && widened.json.access.accessMode === 'everyone', 'an admin can open it again');
    assert(widened.json.access.allowedUserIds.length === 0, 'the old list is cleared, not kept in the dark');
    assert((await call('GET', `/api/jobs/${secret.id}`, M2)).status === 200, 'the member sees it again');

    // ------------------------------------------------------------- the API key ----
    // A key is minted by the admin and speaks for the workspace, so it must keep
    // reading every opening — narrowing what a *member* may open must never
    // quietly turn the API into a filtered view. (Check the plumbing against a
    // restricted opening: the key still sees it, and a member still does not.)
    await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'restricted', allowedUserIds: [m1Id] });
    const apiKey = (await call('POST', '/api/developer/keys', A, { name: 'سامانهٔ خارجی', scopes: ['read'] })).json.key as string;
    const v1 = async (url: string) => {
      const res = await fetch(BASE + url, { headers: { Authorization: `Bearer ${apiKey}` } });
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    const keyJobs = await v1('/api/v1/jobs');
    assert(keyJobs.status === 200 && keyJobs.json.items.some((j: any) => j.id === secret.id), 'an API key still reads a restricted opening', String(keyJobs.status));
    const keyCandidates = await v1(`/api/v1/candidates?jobId=${secret.id}`);
    assert(keyCandidates.json.total === 1, 'and its candidate', String(keyCandidates.json.total));
    assert((await v1(`/api/v1/candidates/${candidate.id}`)).status === 200, 'and one candidate by id');
    assert((await v1(`/api/v1/jobs/${secret.id}`)).status === 200, 'and one opening by id');
    const memberJobsAfterKey = await call('GET', '/api/jobs', M2);
    assert(!memberJobsAfterKey.json.items.some((j: any) => j.id === secret.id), 'while the member still cannot');

    // ------------------------------------------------------------ persistence ----
    await call('PUT', `/api/jobs/${secret.id}/access`, A, { accessMode: 'restricted', allowedUserIds: [m1Id] });
    await new Promise((r) => setTimeout(r, 400));
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 700));
    child = spawn(process.execPath, [dist], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    await boot();
    const afterRestart = await call('GET', `/api/jobs/${secret.id}`, M2);
    assert(afterRestart.status === 403, 'the restriction survives a restart', `${afterRestart.status}`);
    const m1After = await call('GET', '/api/jobs', M1);
    assert(m1After.json.items.length === 3, 'everyone who may see it still does', String(m1After.json.items.length));
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(DATA, { recursive: true, force: true });
  }

  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
