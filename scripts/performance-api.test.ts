/**
 * End-to-end API test of «مدیریت عملکرد» — the review, and who may move it.
 *
 *   • HR writes a cycle and a rubric, a reviewer fills a draft and sends it;
 *   • a closed period is frozen *end to end* — not just for the reviewer: the
 *     employee can no longer sign a review for a period HR has already closed;
 *   • the employee keeps their right to read what was written about them;
 *   • a read-only member can read their own sheet and nothing else: no cycles,
 *     no templates, no signing somebody else's review.
 *
 * Run with: npm run build && npx tsx scripts/performance-api.test.ts
 */
import { localTestPort } from './local-test-port';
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
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-performance-'));
  const PORT = await localTestPort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    DATA_DIR: DATA,
    APP_SECRET: 'performance-secret-0123456789',
    INTERVIEW_REMINDERS: 'off',
  } as NodeJS.ProcessEnv;
  for (const k of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'AI_PROVIDER', 'ADMIN_EMAILS', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI']) delete env[k];
  const child = spawn(process.execPath, [dist], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const started = Date.now();
  while (!/آماده است/.test(log) && Date.now() - started < 25_000) await new Promise((r) => setTimeout(r, 150));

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
      json = text;
    }
    return { status: res.status, json };
  };

  try {
    const A = (await call('POST', '/api/auth/signup', null, { orgName: 'شرکت الف', name: 'مدیر منابع انسانی', email: 'hr@example.com', password: 'Password12345' })).json.token as string;
    const other = (await call('POST', '/api/auth/signup', null, { orgName: 'شرکت ب', name: 'مدیر دیگر', email: 'hr2@example.com', password: 'Password12345' })).json.token as string;
    const added = await call('POST', '/api/org/members', A, { name: 'سارا محمدی', email: 'sara@example.com', password: 'Password12345', role: 'member' });
    assert(added.status === 201, 'the employee is a member', String(added.status));
    const employeeId = added.json.member.id as string;
    const M = (await call('POST', '/api/auth/login', null, { email: 'sara@example.com', password: 'Password12345' })).json.token as string;

    // ------------------------------------------------------------- a cycle ----
    const tpl = await call('POST', '/api/performance/templates', A, {
      name: 'قالب فصلی',
      criteria: [
        { title: 'کیفیت کار', type: 'scale', max: 5, weight: 1, mustHave: true },
        { title: 'یک نکته', type: 'text' },
      ],
    });
    assert(tpl.status === 201, 'a rubric is created', String(tpl.status));
    const scaleId = tpl.json.template.criteria.find((c: any) => c.type === 'scale').id;
    const cycle = await call('POST', '/api/performance/cycles', A, { name: 'ارزیابی پاییز', templateId: tpl.json.template.id, status: 'open' });
    assert(cycle.status === 201 && cycle.json.cycle.status === 'open', 'a period in progress is created', String(cycle.status));
    const cycleId = cycle.json.cycle.id as string;

    assert((await call('POST', `/api/performance/cycles/${cycleId}/people`, A, { people: [{ kind: 'member', id: employeeId, reviewerId: employeeId }] })).json.code === 'SELF_REVIEW', 'nobody reviews themselves');
    const people = await call('POST', `/api/performance/cycles/${cycleId}/people`, A, { people: [{ kind: 'member', id: employeeId }] });
    assert(people.status === 201 && people.json.added === 1, 'the employee joins the cycle, reviewed by the manager', `${people.status} ${people.json?.code}`);

    // A bad row in the middle of a list must not enrol the rows before it: the
    // request answers 400, so nothing may have been written. A second member is
    // added for this, so the batch has somebody new to write about.
    const extraMember = await call('POST', '/api/org/members', A, { name: 'رضا کریمی', email: 'reza@example.com', password: 'Password12345', role: 'member' });
    const beforeBad = (await call('GET', `/api/performance/cycles/${cycleId}`, A)).json.sheets.length;
    const badBatch = await call('POST', `/api/performance/cycles/${cycleId}/people`, A, {
      people: [{ kind: 'member', id: extraMember.json.member.id }, { kind: 'member', id: 'usr_does_not_exist' }],
    });
    assert(badBatch.status === 400 && badBatch.json.code === 'UNKNOWN_PERSON', 'a bad person in a batch is refused', `${badBatch.status} ${badBatch.json?.code}`);
    const afterBad = (await call('GET', `/api/performance/cycles/${cycleId}`, A)).json.sheets.length;
    assert(afterBad === beforeBad, 'and the refused batch wrote nothing', `${beforeBad} → ${afterBad}`);

    const detail = await call('GET', `/api/performance/cycles/${cycleId}`, A);
    const sheet = detail.json.sheets[0];
    assert(Boolean(sheet?.id), 'the sheet exists');
    assert((await call('GET', `/api/performance/sheets/${sheet.id}`, M)).status === 200, 'the employee can open their own sheet');
    assert((await call('PATCH', `/api/performance/sheets/${sheet.id}`, M, { strengths: 'من', improvements: 'خودم' })).status === 403, 'but cannot write it');
    // A draft may be half-written — that is what a draft is — but it cannot be sent
    // until every scale is answered and every score below the top has a reason.
    const halfDraft = await call('PATCH', `/api/performance/sheets/${sheet.id}`, A, { strengths: 'دقت بالا', improvements: 'سرعت' });
    assert(halfDraft.status === 200 && halfDraft.json.sheet.status === 'draft', 'a half-written draft saves', String(halfDraft.status));
    assert((await call('POST', `/api/performance/sheets/${sheet.id}/submit`, A, {})).json.code === 'UNANSWERED', 'an unanswered scale stops the send');

    const saved = await call('PATCH', `/api/performance/sheets/${sheet.id}`, A, {
      answers: [{ criterionId: scaleId, value: 4, note: 'نمونهٔ روشن' }],
      strengths: 'دقت بالا',
      improvements: 'سرعت',
    });
    assert(saved.status === 200 && saved.json.sheet.status === 'draft', 'the manager saves a draft', String(saved.status));
    const sent = await call('POST', `/api/performance/sheets/${sheet.id}/submit`, A, {});
    assert(sent.status === 200 && sent.json.sheet.status === 'submitted', 'and sends it to the employee', String(sent.status));

    // ---------------------------------------- a closed period is frozen ----
    const closed = await call('PATCH', `/api/performance/cycles/${cycleId}`, A, { status: 'closed' });
    assert(closed.status === 200 && closed.json.cycle.status === 'closed', 'HR closes the period', String(closed.status));
    const lateAck = await call('POST', `/api/performance/sheets/${sheet.id}/acknowledge`, M, { note: 'دیدم' });
    assert(lateAck.status === 409 && lateAck.json.code === 'CYCLE_CLOSED', 'a signature cannot land in a closed period', `${lateAck.status} ${lateAck.json?.code}`);
    assert((await call('PATCH', `/api/performance/sheets/${sheet.id}`, A, { strengths: 'دیگر', improvements: 'نیست' })).status === 409, 'nor can the text be edited after closing');
    assert((await call('POST', `/api/performance/sheets/${sheet.id}/submit`, A, {})).status === 409, 'nor re-sent');
    const stillReadable = await call('GET', `/api/performance/sheets/${sheet.id}`, M);
    assert(stillReadable.status === 200 && stillReadable.json.sheet.strengths === 'دقت بالا', 'the employee still reads what was written');

    // ---------------------------------------- signing in an open period ----
    const second = await call('POST', '/api/performance/cycles', A, { name: 'ارزیابی زمستان', templateId: tpl.json.template.id, status: 'open' });
    await call('POST', `/api/performance/cycles/${second.json.cycle.id}/people`, A, { people: [{ kind: 'member', id: employeeId }] });
    const sheet2 = (await call('GET', `/api/performance/cycles/${second.json.cycle.id}`, A)).json.sheets[0];
    await call('PATCH', `/api/performance/sheets/${sheet2.id}`, A, { answers: [{ criterionId: scaleId, value: 5, note: '' }], strengths: 'عالی', improvements: 'ادامه بده' });
    await call('POST', `/api/performance/sheets/${sheet2.id}/submit`, A, {});
    assert((await call('POST', `/api/performance/sheets/${sheet2.id}/acknowledge`, A, {})).status === 403, 'the manager cannot sign for the employee');
    const ack = await call('POST', `/api/performance/sheets/${sheet2.id}/acknowledge`, M, { note: 'قبول دارم' });
    assert(ack.status === 200 && ack.json.sheet.status === 'acknowledged', 'in an open period, the employee signs it', `${ack.status} ${ack.json?.code}`);
    const twice = await call('POST', `/api/performance/sheets/${sheet2.id}/acknowledge`, M, {});
    assert(twice.status === 409 && twice.json.code === 'NOT_SUBMITTED', 'signing twice is refused', `${twice.status} ${twice.json?.code}`);

    // --------------------------------------------- what a member may see ----
    assert((await call('POST', '/api/performance/templates', M, { name: 'قالب من', criteria: [{ title: 'x', type: 'scale', max: 5 }] })).status === 403, 'a member cannot write a rubric');
    assert((await call('POST', '/api/performance/cycles', M, { name: 'دورهٔ من', templateId: tpl.json.template.id })).status === 403, 'nor open a period');
    assert((await call('GET', `/api/performance/cycles/${cycleId}`, M)).status === 403, 'nor read the whole period');
    assert((await call('DELETE', `/api/performance/cycles/${cycleId}`, M)).status === 403, 'nor delete it');
    const mine = await call('GET', '/api/performance', M);
    assert(mine.status === 200 && mine.json.mine.every((s: any) => s.subjectId === employeeId), 'a member sees only their own reviews');

    // ------------------------------------------------------- isolation -----
    assert((await call('GET', `/api/performance/sheets/${sheet2.id}`, other)).status === 404, 'another workspace cannot open the sheet');
    assert((await call('POST', `/api/performance/sheets/${sheet2.id}/acknowledge`, other, {})).status === 404, 'nor sign it');

    // --------------------------------------------------------- restart -----
    child.kill();
    await new Promise((r) => setTimeout(r, 600));
    const child2 = spawn(process.execPath, [dist], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    log = '';
    child2.stdout.on('data', (d) => (log += d));
    child2.stderr.on('data', (d) => (log += d));
    const restarted = Date.now();
    while (!/آماده است/.test(log) && Date.now() - restarted < 25_000) await new Promise((r) => setTimeout(r, 150));
    const after = await call('GET', `/api/performance/sheets/${sheet2.id}`, A);
    assert(after.status === 200 && after.json.sheet.status === 'acknowledged', 'the signature survives a restart', String(after.status));
    child2.kill();
  } finally {
    child.kill();
    fs.rmSync(DATA, { recursive: true, force: true });
  }

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
  if (failures) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
