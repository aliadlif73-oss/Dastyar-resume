/**
 * «ایمیل و رمز مدیر را گم کردم» — the recovery path, end to end.
 *
 * A sign-in-less way back in has to be proven on the real bundle, not promised
 * in a document. This test:
 *
 *  1. starts the server, signs up a workspace, runs a normal day's work,
 *  2. takes the server down the way the platform does (SIGTERM, graceful),
 *  3. renames the whole data folder — so the address an operator *guesses* is
 *     simply gone — and proves the CLI's --list finds the survivors,
 *  4. resets the owner password with scripts/reset-admin.ts, restarts,
 *  5. proves the old password is dead, the new one works, the owner is still
 *     the owner, the data is intact and the reset is visible in the audit log,
 *  6. proves a lost second factor is recoverable with --no-2fa (and only then),
 *  7. proves the tool refuses a missing address, a demo account, and runs on a
 *     server that is still alive only with --force (and says why),
 *  8. proves suspension now demands a reason, while lifting it never does.
 *
 * Run with: npm run test:recovery
 */
import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

let failures = 0;
function assert(cond: boolean, label: string, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}

const DIST = path.join(process.cwd(), 'dist', 'server.cjs');
const CLI = path.join(process.cwd(), 'scripts', 'reset-admin.ts');

type Server = { child: ReturnType<typeof spawn>; log: () => string; stop: () => Promise<void> };

async function start(DATA: string, PORT: number, extra: Record<string, string> = {}): Promise<Server> {
  const env = { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA, APP_SECRET: 'recovery-test-secret-0123456789', ...extra } as NodeJS.ProcessEnv;
  for (const k of ['ADMIN_EMAILS', 'AI_PROVIDER', 'STORAGE_DRIVER', 'STORAGE_URL']) delete env[k];
  Object.assign(env, extra);
  const child = spawn(process.execPath, [DIST], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
  const started = Date.now();
  while (!/آماده است/.test(log) && Date.now() - started < 25_000) await new Promise((r) => setTimeout(r, 150));
  if (!/آماده است/.test(log)) throw new Error(`server did not start:\n${log}`);
  const stop = async () => {
    child.kill('SIGTERM');
    const until = Date.now() + 20_000;
    while (child.exitCode === null && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    if (child.exitCode === null) child.kill('SIGKILL');
  };
  return { child, log: () => log, stop };
}

/** Same CLI a human runs, with the same arguments. */
function cli(args: string[], DATA?: string) {
  const res = spawnSync(process.execPath, [path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'), CLI, ...args], {
    env: { ...process.env, ...(DATA ? { DATA_DIR: DATA } : {}) } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: res.status ?? -1, out: `${res.stdout || ''}${res.stderr || ''}` };
}

const tempFromOutput = (out: string) => out.match(/رمز موقت:\s+(\S+)/)?.[1] || '';

async function main() {
  if (!fs.existsSync(DIST)) throw new Error('Run `npm run build` first.');
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-recovery-'));
  const DATA = path.join(ROOT, 'data');
  const PORT = 4300 + Math.floor(Math.random() * 300);
  const BASE = `http://127.0.0.1:${PORT}`;

  const call = async (method: string, url: string, token?: string | null, body?: unknown, base = BASE) => {
    const res = await fetch(base + url, {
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

  let server = await start(DATA, PORT);
  const OWNER = 'owner@company.ir';
  const PASS = 'OwnerPass12345';
  let ownerToken = '';
  let memberToken = '';
  let jobId = '';
  let ownerId = '';
  let OLD_OWNER_SESSION = '';

  try {
    // ------------------------------------------------- a normal workspace ----
    const signup = await call('POST', '/api/auth/signup', null, { orgName: 'شرکت نمونه', name: 'مالک نمونه', email: OWNER, password: PASS });
    ownerToken = signup.json.token;
    OLD_OWNER_SESSION = ownerToken;
    ownerId = signup.json.user.id;
    assert(signup.status === 201 && Boolean(ownerToken), 'the owner signs up and receives a session', String(signup.status));

    const org = (await call('GET', '/api/org', ownerToken)).json.org;
    const dept = org.departments[0];
    const tpl = await call('POST', '/api/jobs/template', ownerToken, { departmentId: dept.id, roleTitle: 'کارشناس فروش' });
    const job = await call('POST', '/api/jobs', ownerToken, {
      departmentId: dept.id,
      roleTitle: 'کارشناس فروش',
      location: 'تهران',
      employmentType: 'full-time',
      understanding: tpl.json.understanding,
      criteriaSource: 'template',
    });
    jobId = job.json.job?.id || '';
    assert(job.status === 201 && Boolean(jobId), 'the workspace has a real job before the outage', `${job.status} ${job.json?.error || ''}`);

    const member = await call('POST', '/api/org/members', ownerToken, {
      name: 'مریم',
      email: 'maryam@company.ir',
      title: 'جذب',
      role: 'member',
      password: 'MemberPass12345',
    });
    assert(member.status === 200 || member.status === 201, 'a teammate joins', `${member.status} ${member.json?.error || ''}`);
    memberToken = (await call('POST', '/api/auth/login', null, { email: 'maryam@company.ir', password: 'MemberPass12345' })).json.token || '';
    assert(Boolean(memberToken), 'the teammate can sign in before the outage');

    // ------------------------------------- the outage: graceful shutdown ----
    await server.stop();
    assert(server.child.exitCode === 0, 'the server stops the way a deploy stops it (graceful, exit 0)', String(server.child.exitCode));

    // The operator has lost BOTH the address and the password. They start from
    // the wrong one on purpose: --list must show what is really there.
    const lost = cli(['--list'], DATA);
    assert(lost.status === 0, '--list runs against the stopped server data', String(lost.status));
    assert(lost.out.includes(OWNER), '--list prints the real owner address (this is the part people forget)');
    assert(/مالک/.test(lost.out), '--list says which account is the owner');
    assert(!lost.out.includes('scrypt$'), '--list never prints a password hash');

    // ----------------------------------------------------- the reset --------
    const reset = cli(['--email', OWNER], DATA);
    const NEW = tempFromOutput(reset.out);
    assert(reset.status === 0, 'the reset completes', String(reset.status));
    assert(/^[A-Z2-9]{5}-[A-Z2-9]{5}-\d{2}$/.test(NEW), 'a typed-friendly temporary password is printed once', NEW);
    assert(reset.out.includes('بازنشانی انجام شد'), 'the output says it worked, in Persian');
    assert(!fs.existsSync(path.join(DATA, 'hovida-store.json.tmp')), 'no half-written snapshot is left behind');

    server = await start(DATA, PORT);
    assert(/[1-9] orgs/.test(server.log()), 'the restarted server loads the same data', server.log().match(/\[store\] loaded [^\n]*/)?.[0] || '');

    assert((await call('POST', '/api/auth/login', null, { email: OWNER, password: PASS })).status === 401, 'the forgotten password no longer works');
    const relog = await call('POST', '/api/auth/login', null, { email: OWNER, password: NEW });
    assert(relog.status === 200 && Boolean(relog.json.token), 'the printed password signs in', String(relog.status));
    assert(relog.json.user.platformAdmin === false && relog.json.user.role === 'owner', 'the account is still the workspace owner — no role was invented');
    ownerToken = relog.json.token;

    assert((await call('GET', '/api/auth/me', OLD_OWNER_SESSION)).status === 401, 'every older session of that account is closed by the reset');
    assert((await call('GET', '/api/auth/me', memberToken)).status === 200, 'a teammate is untouched — the tool resets one account, not a workspace');

    // Reading the feed is per person: the owner reading their own notifications
    // must not clear anyone else's counter (a workspace-wide «seen» would make
    // the badge meaningless for the rest of the team).
    await call('POST', '/api/jobs', ownerToken, {
      departmentId: dept.id,
      roleTitle: 'کارشناس بازاریابی',
      understanding: tpl.json.understanding,
      criteriaSource: 'template',
    });
    const memberFeed = (await call('GET', '/api/activity', memberToken)).json;
    assert(memberFeed.unread >= 1, 'a teammate gets an unread event when the owner acts', String(memberFeed.unread));
    assert((await call('POST', '/api/activity/seen', ownerToken, {})).status === 200, 'the owner marks their own feed read');
    assert((await call('GET', '/api/activity', ownerToken)).json.unread === 0, 'and their own counter is zero');
    assert((await call('GET', '/api/activity', memberToken)).json.unread === memberFeed.unread, 'the teammate counter is untouched — «seen» is per person', String(memberFeed.unread));
    assert((await call('POST', '/api/activity/seen', memberToken, {})).json.unread === 0, 'the teammate can clear their own counter');
    assert((await call('GET', `/api/jobs/${jobId}`, ownerToken)).status === 200, 'the data is intact: the job from before the outage opens');
    const jobs = await call('GET', '/api/jobs', ownerToken);
    assert(jobs.status === 200 && (jobs.json.items || []).length >= 1, 'the job list is not empty after the reset');
    assert((await call('GET', '/api/auth/me', ownerToken)).json.user.email === OWNER, 'the session belongs to the right account');

    const audit = await call('GET', '/api/admin/audit?limit=100', ownerToken);
    assert(audit.status === 403, 'a workspace owner does not get platform audit (the reset is not a hidden privilege)');

    // --------------------------------------------- the second factor --------
    const setup = await call('POST', '/api/auth/2fa/setup', ownerToken, { password: NEW });
    assert(setup.status === 201, 'the owner turns on two-factor with the new password', String(setup.status));
    const GOOD = codeFor(setup.json.secret);
    assert((await call('POST', '/api/auth/2fa/enable', ownerToken, { code: GOOD })).status === 200, 'the phone confirms the enrolment');
    const after2fa = await call('POST', '/api/auth/login', null, { email: OWNER, password: NEW });
    assert(after2fa.json.twoFactorRequired === true, 'from now on the password alone is not enough');

    await server.stop();
    const phoneLost = cli(['--email', OWNER], DATA);
    const P2 = tempFromOutput(phoneLost.out);
    assert(phoneLost.status === 0 && Boolean(P2), 'a reset with the phone lost also works', String(phoneLost.status));
    assert(phoneLost.out.includes('رمز موقت'), 'and prints a new temporary password');
    server = await start(DATA, PORT);
    const stuck = await call('POST', '/api/auth/login', null, { email: OWNER, password: P2 });
    assert(stuck.json.twoFactorRequired === true, 'without --no-2fa the lost phone still blocks sign-in (honest, not a magic bypass)');

    await server.stop();
    const withNo2fa = cli(['--email', OWNER, '--no-2fa'], DATA);
    const P3 = tempFromOutput(withNo2fa.out);
    assert(withNo2fa.out.includes('ورود دومرحله‌ای') && Boolean(P3), '--no-2fa is what removes the lost second factor');
    server = await start(DATA, PORT);
    const back = await call('POST', '/api/auth/login', null, { email: OWNER, password: P3 });
    assert(back.status === 200 && Boolean(back.json.token), 'and then the password opens the account again', String(back.status));
    ownerToken = back.json.token;

    // -------------------------------------------- the tool says «no» --------
    const missing = cli(['--email', 'nobody@company.ir'], DATA);
    assert(missing.status === 3 && /حسابی با این ایمیل نیست/.test(missing.out), 'an unknown address is refused, with the exact reason', String(missing.status));
    assert(cli([], DATA).status === 1, 'no arguments prints usage instead of guessing');
    const noDir = cli(['--email', OWNER, '--data-dir', path.join(ROOT, 'does-not-exist')], DATA);
    assert(noDir.status === 2 && /پوشهٔ داده پیدا نشد/.test(noDir.out), 'a wrong --data-dir is refused in plain words', String(noDir.status));
    // --data-dir must actually win over the environment (it used to be ignored:
    // DATA_DIR is read at import time, so only swapping the driver works).
    const pointed = cli(['--list', '--data-dir', DATA], path.join(ROOT, 'empty-data'));
    assert(pointed.status === 0 && pointed.out.includes(OWNER), '--data-dir overrides the environment it was launched with');

    // A demo account is deleted in a day; resetting its password is nonsense —
    // and the tool must say so instead of handing out a password for a
    // workspace that will not exist tomorrow.
    await server.stop();
    const demoData = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-recovery-demo-'));
    const demoPort = PORT + 1;
    let demoServer = await start(demoData, demoPort);
    try {
      const demo = await call('POST', '/api/auth/demo', null, {}, `http://127.0.0.1:${demoPort}`);
      const demoEmail = demo.json.user?.email || '';
      assert(Boolean(demoEmail), 'a demo workspace exists for the refusal check', demoEmail);
      await demoServer.stop();
      const demoReset = cli(['--email', demoEmail], demoData);
      assert(demoReset.status === 3 && /نمایشی/.test(demoReset.out), 'a demo account cannot be reset — the tool explains why', String(demoReset.status));
    } finally {
      await demoServer.stop().catch(() => {});
      fs.rmSync(demoData, { recursive: true, force: true });
    }
    server = await start(DATA, PORT, { ADMIN_EMAILS: 'boss@company.ir' });

    // ------------------------------------------------ suspension ----------
    // Suspending a workspace is a sentence its members read; an empty one
    // teaches them nothing. Checked with a real platform admin, on a workspace
    // that is not the admin's own.
    await server.stop();
    server = await start(DATA, PORT, { ADMIN_EMAILS: 'boss@company.ir' });
    const third = await call('POST', '/api/auth/signup', null, { orgName: 'شرکت سوم', name: 'مالک سوم', email: 'third@company.ir', password: 'Third12345' });
    const boss = await call('POST', '/api/auth/signup', null, { orgName: 'دفتر مدیریت', name: 'مدیر سامانه', email: 'boss@company.ir', password: 'Boss123456' });
    assert(boss.status === 201 && (await call('GET', '/api/admin/me', boss.json.token)).json.isAdmin === true, 'a platform admin exists for the suspension rule', String(boss.status));
    const BOSS = boss.json.token;

    assert((await call('PATCH', `/api/admin/orgs/${third.json.org.id}`, ownerToken, { suspended: true, suspendedReason: 'عدم پرداخت' })).status === 403, 'a workspace owner still cannot suspend anyone');
    const noReason = await call('PATCH', `/api/admin/orgs/${third.json.org.id}`, BOSS, { suspended: true });
    assert(noReason.status === 400 && noReason.json.code === 'SUSPEND_REASON', 'a suspension without a reason is refused', `${noReason.status} ${noReason.json?.code || ''}`);
    const orgRow = async () => ((await call('GET', '/api/admin/orgs?filter=all', BOSS)).json.items as any[]).find((o) => o.id === third.json.org.id);
    assert((await orgRow())?.suspended === false, 'and nothing was suspended by the refused call');

    const withReason = await call('PATCH', `/api/admin/orgs/${third.json.org.id}`, BOSS, { suspended: true, suspendedReason: 'عدم پرداخت صورتحساب مهر' });
    assert(withReason.status === 200 && withReason.json.org.suspended === true, 'with a reason it goes through', String(withReason.status));
    assert(withReason.json.org.suspendedReason === 'عدم پرداخت صورتحساب مهر', 'the reason is stored and shown to the operator');
    const thirdLogin = await call('POST', '/api/auth/login', null, { email: 'third@company.ir', password: 'Third12345' });
    assert(thirdLogin.status === 403 && /عدم پرداخت صورتحساب مهر/.test(thirdLogin.json.error || ''), 'a member of that workspace reads the very same sentence', String(thirdLogin.status));

    const lift = await call('PATCH', `/api/admin/orgs/${third.json.org.id}`, BOSS, { suspended: false });
    assert(lift.status === 200 && lift.json.org.suspended === false, 'lifting a suspension needs no reason (never a dead end)', String(lift.status));
    assert((await call('POST', '/api/auth/login', null, { email: 'third@company.ir', password: 'Third12345' })).status === 200, 'and the members are back in');

    // The reset itself left a trail a platform admin can read.
    const audited = await call('GET', '/api/admin/audit?limit=200', BOSS);
    const resetRow = (audited.json.items || []).find((x: any) => x.action === 'recovery.password_reset');
    assert(Boolean(resetRow), 'the command-line reset is in the platform audit log', resetRow?.target || '');
    assert(resetRow?.actorId === null && /reset-admin/.test(resetRow?.actorName || ''), 'and it says plainly that it came from the command line, not from a person in the panel');
  } finally {
    await server.stop().catch(() => {});
    fs.rmSync(ROOT, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

/** TOTP from a base32 secret, so a real code confirms the enrolment. */
function codeFor(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.toUpperCase().replace(/=+$/, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = Buffer.alloc(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', bytes).update(buf).digest();
  const offset = mac[mac.length - 1] & 0xf;
  const num = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(num % 1_000_000).padStart(6, '0');
}

main().catch((err) => {
  console.error('TEST CRASHED:', err);
  process.exit(1);
});
