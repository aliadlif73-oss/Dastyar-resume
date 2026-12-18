/** Isolated HTTP regression: error, retry, and receipt survival after hard restart. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = (socket.address() as AddressInfo).port;
await new Promise<void>((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
const base = 'http://127.0.0.1:' + port;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hovida-careers-receipt-'));
const snapshot = path.join(dir,'hovida-store.json');
const originals = path.join(dir, 'resumes');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let child: ChildProcess | undefined;
async function start() {
  child = spawn(process.execPath, ['dist/server.cjs'], {
    env: { PATH: process.env.PATH, NODE_ENV: 'production', PORT: String(port), DATA_DIR: dir,
      APP_SECRET: 'fictional-careers-receipt-test-20261218', PUBLIC_URL: base, AI_PROVIDER: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (data) => { log += data; });
  for (let tries = 0; tries < 90; tries++) {
    await sleep(100);
    if (child.exitCode != null) break;
    try {
      if ((await fetch(base + '/api/health')).ok) return;
    } catch { /* still starting */ }
  }
  throw new Error('test server not ready:' + log);
}
async function stop() {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL'); // no graceful persistence can mask a missing receipt barrier
  await exited;
}
async function request(method: string, url: string, data?: unknown, token?: string) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { 'X-Hovida-Session': token } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: res.status, data: await res.json() as any };
}
try {
  await start();
  const { data: { token } } = await request('POST', '/api/auth/signup', {
    name: 'Fictional Owner', email: 'owner@example.test', password: 'LocalTest12345', orgName: 'Fictional Team',
  });
  assert.ok(token);
  const { data: { org } } = await request('GET', '/api/org', undefined, token);
  const departmentId = org.departments[0].id;
  const roleTitle = 'کارشناس نمونه';
  const { data: { understanding } } = await request('POST', '/api/jobs/template', { departmentId, roleTitle }, token);
  const { data: { job } } = await request('POST', '/api/jobs', { departmentId, roleTitle, understanding, criteriaSource: 'template' }, token);
  assert.equal((await request('PUT', '/api/careers/settings', { slug: 'fixture-team' }, token)).status, 200);
  assert.equal((await request('POST', '/api/jobs/' + job.id + '/publish', { isPublic: true }, token)).status, 200);
  const apply = '/api/careers/fixture-team/jobs/' + job.id + '/apply';
  const text = 'Fictional resume: five years of documented experience building small test fixtures for this acceptance suite.';
  const baseForm = { name: 'Fictional Applicant', phone: '+۹۸۹۱۲۱۲۳۴۵۶۷', consent: true,
    fileName: 'fictional.txt', fileBase64: Buffer.from(text).toString('base64') };
  await fs.rename(originals, originals + '.dir');
  await fs.writeFile(originals, 'fake filesystem failure');
  const bad = await request('POST', apply, baseForm);
  assert.equal(bad.status, 503);
  assert.equal(bad.data.code, 'APPLICATION_STORAGE_PENDING');
  assert.equal(bad.data.applicationId, undefined);
  await fs.rm(originals);
  await fs.rename(originals + '.dir', originals);
  const ok = await request('POST', apply, baseForm);
  assert.equal(ok.status, 200);
  assert.ok(ok.data.applicationId);
  await stop();
  await start();
  const read = await request('GET', '/api/resumes/' + ok.data.applicationId, undefined, token);
  assert.equal(read.status, 200);
  assert.equal(read.data.record.contact.phone, '09121234567');
  const replay = await request('POST', apply, { ...baseForm, phone: '09121234567' });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.applicationId, '');
  const after = await request('GET', '/api/resumes?jobId=' + job.id, undefined, token);
  assert.equal(after.data.total, 1);
  assert.ok(read.data.record.filePath, 'The applicant record points at its saved original');

  // Refuse writing the authoritative snapshot while leaving original uploads available.
  await fs.rename(snapshot, snapshot + '.saved');
  await fs.mkdir(snapshot);
  const second = { ...baseForm, name: 'Second Fictional Applicant', phone: '09123456789' };
  const failedSnapshot = await request('POST', apply, second);
  assert.equal(failedSnapshot.status, 503);
  assert.equal(failedSnapshot.data.code, 'APPLICATION_STORAGE_PENDING');
  assert.equal(failedSnapshot.data.applicationId, undefined);
  await fs.rmdir(snapshot);
  await fs.rename(snapshot + '.saved', snapshot);
  const recovered = await request('POST', apply, second);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.applicationId, '', 'The in-memory application is not duplicated on retry');
  await stop();
  await start();
  const final = await request('GET', '/api/resumes?jobId=' + job.id, undefined, token);
  assert.equal(final.data.total, 2);
  console.log('PASS careers API: original failure, snapshot failure, canonical phone retry, receipt persistence after forced restart');
} finally {
  await stop();
  await fs.rm(dir, { recursive: true, force: true });
}
