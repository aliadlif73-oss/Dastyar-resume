/** Hovida's real workspace API against a loopback-only fake Meli Payamak. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const a = { username: 'test-tenant-alpha', apiKey: 'fixture-key-pct-%-α', sender: '500000001' };
const b = { username: 'test-tenant-beta', apiKey: 'fixture-key-two-β', sender: '500000002' };
const seen: Array<{ path: string; method: string | undefined; params: URLSearchParams }> = [];
let dispatched = 0;
const provider = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const route = req.url || '';
  seen.push({ path: route, method: req.method, params });
  const reply = (value: string, accepted: number, status = 200) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      Value: value,
      RetStatus: accepted,
      StrRetStatus: accepted === 1 ? 'Ok' : params.get('password'), // deliberate provider echo
    }));
  const account = [a, b].find((item) => item.username === params.get('username') && item.apiKey === params.get('password'));
  if (!account) return reply('0', 0);
  if (route === '/api/SendSMS/GetCredit') return reply(account === a ? '0' : '1000.50', 1);
  if (route === '/api/SendSMS/SendSMS') {
    dispatched++;
    if (params.get('from') !== account.sender) return reply('5', 1);
    if (params.get('text')?.includes('https://')) return reply('14', 1);
    return reply(account === a ? '8123456789' : '9123456789', 1);
  }
  return reply('0', 0, 404);
});
const listen = (server: http.Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
const close = (server: http.Server) => new Promise<void>((resolve) => server.close(() => resolve()));
const data = await fs.mkdtemp(path.join(os.tmpdir(), 'hovida-meli-mock-'));
const providerPort = await listen(provider);
const reservation = http.createServer();
const port = await listen(reservation);
await close(reservation);
let child: ChildProcess | undefined;
try {
  let log = '';
  child = spawn(process.execPath, ['dist/server.cjs'], {
    env: {
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: data,
      STORAGE_DRIVER: 'fs',
      APP_SECRET: 'hovida-meli-mock-local-only-fixture-key',
      MELIPAYAMAK_API_BASE: `http://127.0.0.1:${providerPort}`,
      // An accidental provider switch should also stay on loopback.
      KAVENEGAR_API_BASE: `http://127.0.0.1:${providerPort}`,
      SMSIR_API_BASE: `http://127.0.0.1:${providerPort}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (part) => (log += part));
  for (let i = 0; i < 200 && !log.includes('آماده است') && child.exitCode === null; i++) await sleep(100);
  assert(log.includes('آماده است'), 'local Hovida API started: ' + log);
  const call = async (method: string, url: string, token?: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/${url}`, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: {
        ...(token ? { 'X-Hovida-Session': token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() as any };
  };
  const tenant = async (label: string) => {
    const r = await call('POST', 'auth/signup', undefined, {
      orgName: 'سازمان ساختگی ' + label, name: 'مسئول تست', password: 'LocalTest12345',
      email: `${label}@example.test`,
    });
    assert.equal(typeof r.data.token, 'string', JSON.stringify(r.data));
    return r.data.token as string;
  };
  const A = await tenant('alpha'), B = await tenant('beta');
  const set = (token: string, body: object) => call('PUT', 'integrations/sms', token, body);
  const status = (token: string) => call('GET', 'integrations/status', token);
  const send = (token: string, text: string) => call('POST', 'integrations/sms/send', token, {
    to: '+۹۸۹۱۲۱۲۳۴۵۶۷', text,
  });
  const first = await set(A, { provider: 'melipayamak', ...a });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.sms.provider, 'melipayamak');
  assert.equal(first.data.sms.hasUsername, true);
  assert.equal(first.data.sms.lastTestOk, true); // Zero balance still verifies account access.
  for (const v of [a.username, a.apiKey, 'usernameEnc']) assert(!JSON.stringify(first.data).includes(v));
  assert.equal((await status(B)).data.sms.configured, false);
  assert.equal((await send(B, 'پیام آزمایشی')).status, 409);
  assert.equal(dispatched, 0);
  const bad = await set(A, { provider: 'melipayamak', ...a, apiKey: 'malicious-echo-value' });
  assert.equal(bad.status, 400);
  assert(!JSON.stringify(bad.data).includes('malicious-echo-value'));
  assert.equal((await set(A, { provider: 'smsir', sender: a.sender })).status, 400);
  assert.equal((await set(A, { provider: 'melipayamak', sender: a.sender, username: b.username })).status, 400);
  assert.equal((await set(A, { provider: 'melipayamak', sender: a.sender })).status, 200);
  assert.equal((await set(B, { provider: 'melipayamak', ...b })).status, 200);
  const probe = await call('POST', 'integrations/sms/test', A, {});
  assert.equal(probe.data.ok, true);
  assert(seen.every((r) => r.path === '/api/SendSMS/GetCredit' && r.method === 'POST'));
  assert.equal(dispatched, 0, 'saving/testing connection never dispatches');
  const good = await send(A, 'یادآوری جلسه & ساعت ۱۴');
  assert.equal(good.status, 200);
  assert.equal(good.data.sms.providerMessageId, '8123456789');
  assert.equal(seen.at(-1)?.params.get('to'), '09121234567');
  assert.equal(seen.at(-1)?.params.get('text'), 'یادآوری جلسه & ساعت ۱۴');
  assert.equal(seen.at(-1)?.params.get('isFlash'), 'false');
  assert.equal(seen.at(-1)?.params.get('from'), a.sender);
  const restricted = await send(A, 'صفحه https://example.test');
  assert.equal(restricted.status, 502);
  assert.match(restricted.data.error, /لینک/);
  assert.equal((await send(B, 'مصاحبهٔ آزمایشی')).data.sms.providerMessageId, '9123456789');
  assert.equal(seen.at(-1)?.params.get('username'), b.username);
  assert.equal(seen.at(-1)?.params.get('from'), b.sender);
  const logB = await call('GET', 'integrations/sms', B);
  assert.equal(logB.data.items.length, 1);
  assert.equal(logB.data.items[0].providerMessageId, '9123456789');
  assert.equal((await call('DELETE', 'integrations/sms', A)).data.sms.active, false);
  assert.equal((await send(A, 'ارسال متوقف')).status, 409);
  assert.equal((await status(B)).data.sms.active, true);
  assert.equal(dispatched, 3, 'two accepted mock calls and one rejected; no hidden retries');
  console.log('PASS  Meli Payamak HTTP contract, zero-credit probe, no secret echo, provider switch guard, receipt/error, two-tenant isolation, disconnect');
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child!.once('exit', resolve));
    child.kill('SIGTERM');
    await Promise.race([exited, sleep(3000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  await close(provider);
  await fs.rm(data, { force: true, recursive: true });
}
