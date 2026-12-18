/** Isolated intake pilot: no live boards, records, credentials, or model calls. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import JSZip from 'jszip';
import type * as ExtractText from '../src/lib/extractText';
import type * as UploadStaging from '../src/lib/uploadStaging';
import { runResumeExportBatch } from '../src/lib/resumeExportBatch';

const archive = new JSZip();
const names = Array.from({ length: 1_000 }, (_, i) => String(i).padStart(4, '0'));
const text = (name: string) => 'رزومهٔ ساختگی برای آزمون ' + name;
for (const name of names) {
  archive.file(`${name}/resume.txt`, text(name), { date: new Date('2026-01-01T00:00:00Z') });
}
archive.file('__MACOSX/._resume.txt', 'irrelevant');
const compressed = new File([await archive.generateAsync({ type: 'arraybuffer' })], 'fictional-export.zip');

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: null, ws: false },
  appType: 'custom',
});
const limits = { maxEntryBytes: 500, maxFiles: 1000 };
let picker: { files: File[] };
try {
  const { processUploadFiles } = await vite.ssrLoadModule('/src/lib/extractText.ts') as typeof ExtractText;
  const { createStagingSession, mergeStagedFiles, uploadSourceLabel } = await vite.ssrLoadModule('/src/lib/uploadStaging.ts') as typeof UploadStaging;
  const unpacked = await processUploadFiles([compressed], undefined, limits);
  picker = mergeStagedFiles([], unpacked, { maxBytes: 500, maxFiles: 1000 });
  assert.equal(picker.files.length, 1000);
  assert.equal(new Set(picker.files.map((file) => file.name)).size, 1);
  assert.equal(new Set(picker.files.map((file) => file.size)).size, 1);
  assert.equal(new Set(picker.files.map((file) => file.lastModified)).size, 1);
  assert.equal(uploadSourceLabel(picker.files[0]), 'fictional-export.zip / 0000/resume.txt');
  assert.equal(uploadSourceLabel(picker.files[999]), 'fictional-export.zip / 0999/resume.txt');
  assert.equal(mergeStagedFiles(picker.files, [picker.files[0]], { maxBytes: 500, maxFiles: 1000 }).repeats, 1);
  const oldSelection = createStagingSession();
  const pending = oldSelection.begin();
  const unpacking = processUploadFiles([compressed], () => oldSelection.reset(), { ...limits, signal: pending.signal });
  await assert.rejects(unpacking, { name: 'AbortError' });
  assert.equal(pending.isCurrent(), false);
  assert.equal(pending.finish(), false);
  assert.equal(oldSelection.begin().finish(), true);
  console.log('PASS  actual ZIP: 1,000 same-name/same-size/time entries preserved; cancelled unpacking ignored');
} finally {
  await vite.close();
}
const fixture = await Promise.all(picker.files.map(async (file) => ({ contents: await file.text(), file, requestId: randomUUID() })));

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'hv-intake-api-'));
const port = 5760 + Math.floor(Math.random() * 150);
const base = `http://127.0.0.1:${port}`;
let child: ChildProcess | undefined;
let log = '';
async function start() {
  child = spawn(process.execPath, ['dist/server.cjs'], {
    env: { PATH: process.env.PATH, NODE_ENV: 'production', PORT: String(port), DATA_DIR: data,
      APP_SECRET: 'fictional-hovida-resume-export-pilot', INTERVIEW_REMINDERS: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const active = child;
  active.stdout?.on('data', chunk => { log += chunk; });
  active.stderr?.on('data', chunk => { log += chunk; });
  for (let i = 0; i < 200; i++) {
    if (active.exitCode !== null) throw new Error(log);
    if ((await fetch(base + '/api/health').catch(() => null))?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error('test server unavailable: ' + log);
}

async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL'); // no graceful flush: a successful receipt must already be durable
  await exited;
}
async function call(method: string, route: string, token?: string, data?: unknown) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(token ? { 'X-Hovida-Session': token } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data !== undefined ? JSON.stringify(data) : undefined,
  });
  return { status: response.status, json: await response.json() as any };
}
async function setup(tag: string) {
  const signed = await call('POST', '/api/auth/signup', undefined,
    { orgName: 'سازمان آزمایشی ' + tag, name: 'مدیر تست', email: tag + '@example.test', password: 'Pilot-Not-A-Real-Credential-2026' });
  assert.equal(signed.status, 201, JSON.stringify(signed));
  const token: string = signed.json.token;
  const org = (await call('GET', '/api/org', token)).json.org;
  const departmentId = org.departments[0].id;
  const roleTitle = 'آگهی آزمایشی توسعه‌دهنده ' + tag;
  const tpl = await call('POST', '/api/jobs/template', token, { departmentId, roleTitle });
  const created = await call('POST', '/api/jobs', token,
    { departmentId, roleTitle, understanding: tpl.json.understanding, criteriaSource: 'template' });
  assert.ok(created.json.job, JSON.stringify(created));
  return { token, org, job: created.json.job };
}
const payload = (item: typeof fixture[number], board = 'jobvision') => ({
  board, requestId: item.requestId, fileName: item.file.name, fileBase64: Buffer.from(item.contents).toString('base64'),
});

try {
  await start();
  const a = await setup('a');
  const b = await setup('b');
  const routeA = `/api/jobs/${a.job.id}/resume-export`;
  const routeB = `/api/jobs/${b.job.id}/resume-export`;
  assert.equal((await call('POST', routeA, b.token, payload(fixture[0]))).status, 404);
  assert.equal((await call('POST', routeA, undefined, payload(fixture[0]))).status, 401);

  // Cause a real write failure in the isolated local storage, not merely an invalid payload.
  const pathA = path.join(data, 'resumes', a.org.id, a.job.id);
  await fs.mkdir(path.dirname(pathA), { recursive: true });
  await fs.writeFile(pathA, 'fixture blocking the originals directory');
  const failed = await Promise.all(fixture.slice(0, 10).map(item => call('POST', routeA, a.token, payload(item))));
  assert.ok(failed.every(r => r.status === 503 && r.json.code === 'IMPORT_RETRY'), JSON.stringify(failed));
  assert.equal((await call('GET', `/api/resumes?jobId=${a.job.id}`, a.token)).json.total, 0);
  await fs.unlink(pathA);
  console.log('PASS  10 real local original-write failures produce no receipt or candidate');

  const race = await Promise.all(Array.from({ length: 3 }, () => call('POST', routeA, a.token, payload(fixture[0]))));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 200, 201]);
  assert.equal(new Set(race.map(r => r.json.id)).size, 1);
  const items = new Map(fixture.map(item => [item.file, item]));
  const ids = new Map<string, string>();
  const outcome = await runResumeExportBatch(picker.files, (file) => items.get(file)!.requestId, async (file, id) => {
    const response = await call('POST', routeA, a.token, payload(items.get(file)!));
    assert.equal(response.status, id === fixture[0].requestId ? 200 : 201, JSON.stringify(response));
    ids.set(id, response.json.id);
    return response.json;
  });
  assert.equal(outcome.saved, 1000, JSON.stringify(outcome.failed.slice(0, 4)));
  assert.equal(new Set(ids.values()).size, 1000);
  assert.equal((await fs.readdir(pathA)).length, 1000);
  const resumes = await call('GET', `/api/resumes?jobId=${a.job.id}`, a.token);
  assert.equal(resumes.json.total, 1000);
  assert.ok(resumes.json.items.every((record: any) => record.engine === null && record.decisionStatus === 'none'));
  assert.ok(resumes.json.items.every((record: any) => record.exportImport.board === 'jobvision'));
  assert.equal((await call('GET', `/api/resumes?jobId=${a.job.id}`, b.token)).json.total, 0);
  assert.equal((await call('POST', routeA, a.token, payload({ ...fixture[0], contents: 'different' }))).status, 409);
  assert.equal((await call('POST', routeB, b.token, payload(fixture[0], 'jobinja'))).status, 201);
  console.log('PASS  1,000 originals stored to the selected job; no analysis, workspace isolation');

  await stop();
  await start();
  const replay = await Promise.all(fixture.slice(0, 20).map(item => call('POST', routeA, a.token, payload(item))));
  replay.forEach((value, i) => assert.deepEqual(value, { status: 200, json: { id: ids.get(fixture[i].requestId), replayed: true } }));
  assert.equal((await call('GET', `/api/resumes?jobId=${a.job.id}`, a.token)).json.total, 1000);
  assert.equal((await call('GET', `/api/resumes?jobId=${b.job.id}`, b.token)).json.total, 1);
  assert.equal(await fs.readFile(path.join(pathA, ids.get(fixture[0].requestId) + '.txt'), 'utf8'), fixture[0].contents);
  console.log('PASS  hard restart: 20 replayed requests return the same records, count and original preserved');
} finally {
  await stop();
  await fs.rm(data, { recursive: true, force: true });
}
