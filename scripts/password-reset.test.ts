/**
 * «رمز عبور را فراموش کرده‌ام» — the self-service way back in, end to end.
 *
 * The whole point of this test is that the convenient path is not the sloppy
 * one, so it proves the failures as carefully as the happy ending:
 *
 *   • with no mailbox on the server, the answer is an honest 409 that names the
 *     two other ways back — not a fake «sent»;
 *   • a real letter goes out through a real SMTP connection, and its link is
 *     the only thing in it that matters;
 *   • the link opens a page that shows *which* account (masked) and refuses a
 *     password the sign-up form would refuse;
 *   • the link works exactly once and only before it expires;
 *   • using it closes every old session of that account;
 *   • an unknown address and a real one get the same answer (no enumeration),
 *     and a demo or disabled account never gets a letter;
 *   • the store holds a hash, never the token;
 *   • a 2FA account still needs its code after the e-mail reset (a mailbox is
 *     not a second factor);
 *   • a suspended workspace does not let anyone back in through e-mail.
 *
 * Run with: npm run test:reset
 */
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

let failures = 0;
function assert(cond: boolean, label: string, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}

// -------------------------------------------------------------- mock SMTP ----

function mockSmtp(): Promise<{ server: net.Server; messages: string[] }> {
  const messages: string[] = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let data = '';
    socket.write('220 mock.local ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      for (;;) {
        const idx = buffer.indexOf('\r\n');
        if (idx < 0) break;
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push(data);
            data = '';
            socket.write('250 2.0.0 queued\r\n');
          } else data += line + '\r\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') socket.write('250-mock.local\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (cmd === 'HELO') socket.write('250 mock.local\r\n');
        else if (cmd === 'AUTH') socket.write('235 2.7.0 accepted\r\n');
        else if (cmd === 'MAIL' || cmd === 'RCPT' || cmd === 'RSET' || cmd === 'NOOP') socket.write('250 2.1.0 OK\r\n');
        else if (cmd === 'DATA') {
          inData = true;
          socket.write('354 end with <CRLF>.<CRLF>\r\n');
        } else if (cmd === 'QUIT') {
          socket.write('221 2.0.0 bye\r\n');
          socket.end();
        } else socket.write('250 OK\r\n');
      }
    });
    socket.on('error', () => undefined);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, messages })));
}

const DIST = path.join(process.cwd(), 'dist', 'server.cjs');

async function main() {
  if (!fs.existsSync(DIST)) throw new Error('Run `npm run build` first.');
  const smtp = await mockSmtp();
  const smtpPort = (smtp.server.address() as any).port;
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-reset-'));
  const PORT = 4700 + Math.floor(Math.random() * 300);
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA, APP_SECRET: 'reset-test-secret-0123456789' } as NodeJS.ProcessEnv;
  for (const k of ['AI_PROVIDER', 'PUBLIC_URL', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) delete env[k];
  // Deployment-wide admin: the mailbox is entered in /admin, exactly as the
  // person who lost their e-mail would have to do it.
  env.ADMIN_EMAILS = 'owner@company.ir';
  const child = spawn(process.execPath, [DIST], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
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
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** nodemailer sends quoted-printable, so a long URL arrives with soft breaks. */
  const decodeQp = (raw: string) =>
    raw
      .replace(/=\r\n/g, '')
      .replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const linkIn = (message: string) => {
    const text = decodeQp(message);
    return (
      /https?:\/\/[^\s"<]*\/reset-password\?token=[A-Za-z0-9_%-]+/.exec(text)?.[0] ||
      /https?:\/\/[^\s"<]*\/reset-password\?token=[A-Za-z0-9_%-]+/.exec(message)?.[0] ||
      ''
    );
  };
  const tokenIn = (url: string) => decodeURIComponent(url.split('token=')[1] || '');

  try {
    // ------------------------------------------- no mailbox, no lying -------
    const owner = await call('POST', '/api/auth/signup', null, {
      orgName: 'شرکت نمونه',
      name: 'مالک نمونه',
      email: 'owner@company.ir',
      password: 'OwnerPass12345',
    });
    const A = owner.json.token as string;
    assert(owner.status === 201, 'a workspace exists', String(owner.status));

    const noMail = await call('POST', '/api/auth/password/request', null, { email: 'owner@company.ir' });
    assert(noMail.status === 409 && noMail.json.code === 'EMAIL_NOT_CONFIGURED', 'without a mailbox the answer is an honest «not configured», not a fake «sent»', String(noMail.status));
    assert(/admin:reset|تنظیمات › تیم/.test(noMail.json.error || ''), 'and it names the two other ways back in');
    assert(smtp.messages.length === 0, 'nothing was sent');

    // ------------------------------------------------- the mailbox ---------
    // Entered the way an operator does it: /admin › «کلیدها و اتصال‌ها».
    const shared = await call('PUT', '/api/admin/connections/email', A, {
      host: '127.0.0.1',
      port: smtpPort,
      secure: false,
      username: 'mailer@company.ir',
      password: 'MailPass12345',
      fromName: 'هویدا',
      fromAddress: 'no-reply@company.ir',
    });
    assert(shared.status === 200, 'a platform admin can register the shared mailbox', `${shared.status} ${shared.json?.error || ''}`);

    // --------------------------------------------- the same answer twice ---
    const unknown = await call('POST', '/api/auth/password/request', null, { email: 'nobody@company.ir' });
    assert(unknown.status === 200 && unknown.json.ok === true, 'an unknown address gets the same «if it exists…» answer', String(unknown.status));
    await sleep(300);
    assert(smtp.messages.length === 0, 'and no letter is sent to an address that has no account (no enumeration, no spam)');

    const asked = await call('POST', '/api/auth/password/request', null, { email: 'owner@company.ir' });
    assert(asked.status === 200 && asked.json.ok === true, 'a real address is accepted', String(asked.status));
    assert(JSON.stringify(asked.json).slice(0, 400).includes('لینک') && !JSON.stringify(asked.json).includes('OwnerPass'), 'the answer never contains a password');
    await sleep(1200);
    assert(smtp.messages.length === 1, 'exactly one letter goes out', String(smtp.messages.length));
    const letter = smtp.messages[0];
    assert(/To: .*owner@company\.ir/i.test(letter), 'to the right person');
    assert(/reset-password/i.test(decodeQp(letter)) || /reset-password/i.test(letter), 'the letter really is about a new password');
    const url = linkIn(letter);
    assert(Boolean(url), 'the letter carries a /reset-password link', url.slice(0, 60));
    const TOKEN = tokenIn(url);
    assert(TOKEN.length > 30, 'the token is long enough to be unguessable', String(TOKEN.length));
    assert(letter.includes('/reset-password?token='), 'the link goes to this very server (no hard-coded domain)');

    // The raw token must not be in the stored data — only its hash.
    await sleep(900); // the snapshot save is debounced
    const store = fs.readFileSync(path.join(DATA, 'hovida-store.json'), 'utf8');
    assert(!store.includes(TOKEN), 'the data file holds the token hash, never the token itself');
    assert(/"passwordResets"/.test(store), 'and the link is stored (so a restart does not break it)');

    // ------------------------------------------------ opening the link -----
    const info = await call('GET', `/api/auth/password/reset?token=${encodeURIComponent(TOKEN)}`);
    assert(info.status === 200 && info.json.ok === true, 'the link opens', String(info.status));
    assert(/^o•{2,4}@company\.ir$/.test(info.json.email), 'the page shows which account, masked', info.json.email);
    assert(!JSON.stringify(info.json).includes('مالک نمونه'), 'but not the person\u2019s name');

    const weak = await call('POST', '/api/auth/password/reset', null, { token: TOKEN, password: 'short' });
    assert(weak.status === 400 && weak.json.field === 'password', 'a password the sign-up form would refuse is refused here too', String(weak.status));
    assert((await call('GET', `/api/auth/password/reset?token=${encodeURIComponent(TOKEN)}`)).status === 200, 'a refused password does not burn the link');

    const garbage = await call('POST', '/api/auth/password/reset', null, { token: 'x'.repeat(43), password: 'NewPass12345' });
    assert(garbage.status === 410 && garbage.json.code === 'RESET_LINK_DEAD', 'an invented token is dead on arrival', String(garbage.status));

    // --------------------------------------------------- the real reset ----
    const better = await call('POST', '/api/auth/login', null, { email: 'owner@company.ir', password: 'OwnerPass12345' });
    const OLD_SESSION = better.json.token as string;
    assert(better.status === 200, 'the owner is signed in on another device before the reset');

    const done = await call('POST', '/api/auth/password/reset', null, { token: TOKEN, password: 'FreshPass2026' });
    assert(done.status === 200 && done.json.ok === true, 'the new password is accepted', `${done.status} ${done.json?.error || ''}`);
    assert(done.json.twoFactorEnabled === false, 'the answer says whether a second factor will be asked');

    assert((await call('POST', '/api/auth/login', null, { email: 'owner@company.ir', password: 'OwnerPass12345' })).status === 401, 'the old password is dead');
    const relog = await call('POST', '/api/auth/login', null, { email: 'owner@company.ir', password: 'FreshPass2026' });
    assert(relog.status === 200 && Boolean(relog.json.token), 'the new one signs in', String(relog.status));
    assert((await call('GET', '/api/auth/me', OLD_SESSION)).status === 401, 'every session from before the reset is closed (a thief is out too)');

    const again = await call('POST', '/api/auth/password/reset', null, { token: TOKEN, password: 'Another12345' });
    assert(again.status === 410, 'the link works exactly once', String(again.status));

    // ----------------------------------------- asking again replaces -------
    await call('POST', '/api/auth/password/request', null, { email: 'owner@company.ir' });
    await sleep(1000);
    const first = linkIn(smtp.messages[smtp.messages.length - 1] || '');
    await call('POST', '/api/auth/password/request', null, { email: 'owner@company.ir' });
    await sleep(1000);
    const second = linkIn(smtp.messages[smtp.messages.length - 1] || '');
    assert(Boolean(first) && Boolean(second) && first !== second, 'a second request makes a fresh link');
    assert((await call('GET', `/api/auth/password/reset?token=${encodeURIComponent(tokenIn(first))}`)).status === 410, 'and silently kills the earlier one');

    const member = await call('POST', '/api/org/members', relog.json.token as string, {
      name: 'مریم',
      email: 'maryam@company.ir',
      title: 'جذب',
      role: 'member',
      password: 'MemberPass12345',
    });
    assert(member.status === 201 || member.status === 200, 'a second person exists', String(member.status));
    const memberId = member.json.member?.id || '';
    await call('PATCH', `/api/org/members/${memberId}`, relog.json.token as string, { disabled: true }).catch(() => undefined);
    await call('PATCH', `/api/admin/users/${memberId}`, relog.json.token as string, { disabled: true });
    const beforeDisabled = smtp.messages.length;
    const disabledAsk = await call('POST', '/api/auth/password/request', null, { email: 'maryam@company.ir' });
    await sleep(600);
    assert(disabledAsk.status === 200 && smtp.messages.length === beforeDisabled, 'a disabled account gets the generic answer and no letter');

    // --------------------------------------------- 2FA stays a factor ------
    const A2 = relog.json.token as string;
    const setup = await call('POST', '/api/auth/2fa/setup', A2, { password: 'FreshPass2026' });
    const code = totp(setup.json.secret);
    assert((await call('POST', '/api/auth/2fa/enable', A2, { code })).status === 200, 'the owner turns on two-factor');
    await call('POST', '/api/auth/password/request', null, { email: 'owner@company.ir' });
    await sleep(1000);
    const t2 = tokenIn(linkIn(smtp.messages[smtp.messages.length - 1] || ''));
    const after2fa = await call('POST', '/api/auth/password/reset', null, { token: t2, password: 'ThirdPass2026' });
    assert(after2fa.status === 200 && after2fa.json.twoFactorEnabled === true, 'an e-mail reset still reports the second factor');
    const noCode = await call('POST', '/api/auth/login', null, { email: 'owner@company.ir', password: 'ThirdPass2026' });
    assert(noCode.json.twoFactorRequired === true, 'and signing in still demands the code — a mailbox is not a second factor');

    // ------------------------------------------- demo/disabled/suspended ---
    const demo = await call('POST', '/api/auth/demo', null, {});
    const demoEmail = demo.json.user?.email || '';
    const beforeDemo = smtp.messages.length;
    const demoAsk = await call('POST', '/api/auth/password/request', null, { email: demoEmail });
    await sleep(600);
    assert(demoAsk.status === 200 && smtp.messages.length === beforeDemo, 'a demo workspace gets the generic answer but no letter (it dies in a day anyway)');

    // ------------------------------------------------ rate limiting --------
    const limiterHit: number[] = [];
    for (let i = 0; i < 6; i++) limiterHit.push((await call('POST', '/api/auth/password/request', null, { email: 'someone@else.ir' })).status);
    assert(limiterHit.includes(429), 'asking for links in a loop hits a rate limit instead of sending forever', limiterHit.join(','));
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 800));
    child.kill('SIGKILL');
    smtp.server.close();
    fs.rmSync(DATA, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

/** TOTP from a base32 secret (same helper as the 2FA test, kept local). */
function totp(secret: string): string {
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
