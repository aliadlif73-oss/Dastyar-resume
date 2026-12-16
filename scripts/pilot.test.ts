import { tehranJalaliOf } from '../server/tehran-time';
import { formatJalaliDate } from '../src/utils/jalali';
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


/**
 * The Cloudflare deployment, tested under the real Workers runtime (workerd,
 * through `wrangler dev`) — no Docker or Cloudflare account needed:
 *  - the edge router (cloudflare/router.ts): visitor IP, platform errors → a
 *    Persian JSON 503, bundles (404 instead of the HTML shell, year-long cache)
 *  - the D1 storage handler (cloudflare/d1-storage-handler.ts) against the
 *    server's remote driver: conditional writes, checksums, paging, streams
 *  - the whole path: browser → edge Worker with the production assets
 *    settings (SPA, _headers, .assetsignore) → Node server in remote mode → D1
 *    handler: the API smoke test, persistence across a server restart, and a
 *    friendly answer while the server is down
 * Run with: npm run build && npx tsx scripts/cloudflare.test.ts
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { CLIENT_IP_HEADER, routeRequest } from '../cloudflare/router';
import { PreconditionFailedError, RemoteStorage } from '../server/storage';

let failures = 0;
function assert(cond: boolean, label: string, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ROOT = process.cwd();

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

interface Proc {
  child: ChildProcess;
  log: () => string;
}

function run(cmd: string, args: string[], env: Record<string, string> = {}): Proc {
  const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
  return { child, log: () => log };
}

async function waitFor(p: Proc, pattern: RegExp, ms: number, what: string) {
  const t0 = Date.now();
  while (!pattern.test(p.log()) && Date.now() - t0 < ms) {
    if (p.child.exitCode !== null) break;
    await sleep(200);
  }
  if (!pattern.test(p.log())) throw new Error(`${what} did not start:\n${p.log().slice(-2000)}`);
}

async function stop(p: Proc | null) {
  if (!p || p.child.exitCode !== null) return;
  const exited = new Promise((r) => p.child.once('exit', r));
  try {
    process.kill(-p.child.pid!, 'SIGTERM');
  } catch {
    p.child.kill('SIGTERM');
  }
  await Promise.race([exited, sleep(10_000)]);
  if (p.child.exitCode === null) {
    try {
      process.kill(-p.child.pid!, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
}

const WRANGLER = path.join(ROOT, 'node_modules', '.bin', 'wrangler');

async function wranglerDev(config: string, port: number, extra: string[] = []): Promise<Proc> {
  const p = run(WRANGLER, ['dev', '-c', config, '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(await freePort()), ...extra], {
    WRANGLER_SEND_METRICS: 'false',
    CI: '1',
  });
  await waitFor(p, /Ready on http/, 60_000, `wrangler dev (${config})`);
  return p;
}

async function startNode(port: number, storageUrl: string): Promise<Proc> {
  const env: Record<string, string> = {
    NODE_ENV: 'production',
    PORT: String(port),
    STORAGE_DRIVER: 'remote',
    STORAGE_URL: storageUrl,
    CLIENT_IP_HEADER,
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hv-cf-unused-')),
    APP_SECRET: 'cloudflare-test-secret-0123456789',
    ADMIN_EMAILS: 'cf-admin@example.com',
  };
  const p = run(process.execPath, [path.join(ROOT, 'dist', 'server.cjs')], env);
  await waitFor(p, /آماده است/, 30_000, 'HOVIDA server');
  return p;
}

// ------------------------------------------------------------ router unit ----

async function routerUnitTests() {
  const seen: Request[] = [];
  const assets = {
    fetch: async (req: Request) => {
      const p = new URL(req.url).pathname;
      if (p === '/assets/app-1.js') return new Response('console.log(1)', { headers: { 'content-type': 'text/javascript' } });
      if (p === '/assets/old-0.js') return new Response('<!doctype html><div id="root"></div>', { headers: { 'content-type': 'text/html' } });
      if (p === '/assets/cached.js') return new Response(null, { status: 304 });
      return new Response('<!doctype html><div id="root"></div>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  };
  const ok = (body: unknown, init: ResponseInit = {}) => async (req: Request) => {
    seen.push(req);
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });
  };
  const api = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => new Request('https://hovida.example' + path, { headers, ...init });

  await routeRequest(api('/api/health', { 'cf-connecting-ip': '81.12.1.9', [CLIENT_IP_HEADER]: '6.6.6.6' }), { assets, backend: ok({ ok: true }) });
  assert(seen.at(-1)!.headers.get(CLIENT_IP_HEADER) === '81.12.1.9', 'router: the visitor IP comes from Cloudflare, a forged header is overwritten');
  await routeRequest(api('/api/health', { [CLIENT_IP_HEADER]: '6.6.6.6' }), { assets, backend: ok({ ok: true }) });
  assert(seen.at(-1)!.headers.get(CLIENT_IP_HEADER) === '', 'router: without a Cloudflare address the forged value is still dropped');
  await routeRequest(api('/api/jobs/1/evaluate', { 'content-type': 'application/json', 'x-hovida-session': 'tok' }, { method: 'POST', body: '{"a":1}' }), {
    assets,
    backend: ok({ ok: true }),
  });
  const fwd = seen.at(-1)!;
  assert(fwd.method === 'POST' && (await fwd.text()) === '{"a":1}' && fwd.headers.get('x-hovida-session') === 'tok', 'router: method, body and session header reach the server');

  const thrown = await routeRequest(api('/api/health'), { assets, backend: async () => Promise.reject(new Error('network connection lost')) });
  const thrownBody = (await thrown.json()) as any;
  assert(thrown.status === 503 && thrownBody.code === 'SERVER_STARTING' && /راه‌اندازی/.test(thrownBody.error) && thrown.headers.get('retry-after') === '5', 'router: an unreachable server → JSON 503 with a Persian message');
  const platform500 = await routeRequest(api('/api/health'), { assets, backend: async () => new Response('Failed to start container: timeout', { status: 500 }) });
  assert(platform500.status === 503 && ((await platform500.json()) as any).code === 'SERVER_STARTING', 'router: a plain-text platform error (container starting) → JSON 503');
  const platform429 = await routeRequest(api('/api/health'), { assets, backend: async () => new Response('rate limited', { status: 429 }) });
  assert(platform429.status === 503 && /زیاد/.test(((await platform429.json()) as any).error), 'router: a platform 429 → JSON 503 «too many requests»');
  const appError = await routeRequest(api('/api/x'), { assets, backend: ok({ error: 'خطای داخلی سرور' }, { status: 500 }) });
  assert(appError.status === 500 && ((await appError.json()) as any).error === 'خطای داخلی سرور', 'router: the app’s own JSON errors pass through unchanged');
  const maint = await routeRequest(api('/api/x'), { assets, backend: ok({ error: 'نگهداری', code: 'MAINTENANCE' }, { status: 503 }) });
  assert(maint.status === 503 && ((await maint.json()) as any).code === 'MAINTENANCE', 'router: maintenance mode (JSON 503) is not rewritten');

  const js = await routeRequest(api('/assets/app-1.js'), { assets, backend: ok({}) });
  assert(js.status === 200 && js.headers.get('cache-control') === 'public, max-age=31536000, immutable', 'router: hashed bundles are cached for a year');
  const stale = await routeRequest(api('/assets/old-0.js'), { assets, backend: ok({}) });
  assert(stale.status === 404 && (await stale.text()) === 'Not found', 'router: a bundle of an older build → 404, never the HTML shell');
  const notModified = await routeRequest(api('/assets/cached.js'), { assets, backend: ok({}) });
  assert(notModified.status === 304, 'router: 304 revalidations pass through');
  const page = await routeRequest(api('/app/jobs'), { assets, backend: ok({}) });
  assert(page.status === 200 && (await page.text()).includes('id="root"'), 'router: pages come from static assets');
}

// ------------------------------------------------------------------ main ----

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'server.cjs'))) throw new Error('Run `npm run build` first.');
  await routerUnitTests();

  const prep = spawnSync(process.execPath, ['scripts/cloudflare/prepare-assets.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert(prep.status === 0 && fs.existsSync('dist/_headers') && fs.readFileSync('dist/.assetsignore', 'utf8').includes('server.cjs'), 'build:cloudflare adds _headers and .assetsignore to dist/');

  const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-cf-d1-'));
  const sPort = await freePort();
  const nPort = await freePort();
  const ePort = await freePort();
  let storageDev: Proc | null = null;
  let node: Proc | null = null;
  let edge: Proc | null = null;
  try {
    const migrate = spawnSync(WRANGLER, ['d1', 'migrations', 'apply', 'DB', '--local', '--config', 'scripts/cloudflare/wrangler.storage-dev.jsonc', '--persist-to', persist], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
    if (migrate.status !== 0) throw new Error(migrate.stdout + migrate.stderr);
    storageDev = await wranglerDev('scripts/cloudflare/wrangler.storage-dev.jsonc', sPort, ['--persist-to', persist]);
    const S = `http://127.0.0.1:${sPort}`;

    // ------------------------------------------ D1 handler conformance ----
    const d1 = new RemoteStorage(S);
    const w1 = await d1.put('hovida-store.json', '{"v":1}', { ifNoneMatch: '*' });
    let refused = false;
    try {
      await d1.put('hovida-store.json', '{"v":"x"}', { ifNoneMatch: '*' });
    } catch (e) {
      refused = e instanceof PreconditionFailedError;
    }
    assert(Boolean(w1.etag) && refused, 'D1 handler: create-only write, then 412 for an existing key');
    await sleep(1100);
    const w2 = await d1.put('hovida-store.json', '{"v":2}', { ifMatch: w1.etag });
    let stale = false;
    try {
      await d1.put('hovida-store.json', '{"v":"old"}', { ifMatch: w1.etag });
    } catch (e) {
      stale = e instanceof PreconditionFailedError;
    }
    assert(Boolean(w2.etag) && stale && (await d1.get('hovida-store.json'))?.body.toString() === '{"v":2}', 'D1 handler: conditional write on the current version; an old version is refused');
    const head = await fetch(`${S}/v1/o/hovida-store.json`, { method: 'HEAD' });
    const md5 = crypto.createHash('md5').update('{"v":2}').digest('hex');
    assert(head.headers.get('x-hovida-md5') === md5 && head.headers.get('x-hovida-size') === '7', 'D1 handler: HEAD reports size and MD5 (lost-answer recovery)');
    for (let i = 0; i < 30; i++) await d1.put(`resumes/o1/j${i % 3}/r${i}.pdf`, Buffer.alloc(200 + i, i));
    assert((await d1.list('resumes/o1/')).length === 30 && (await d1.usage('resumes/')).objects === 30, 'D1 handler: listing and usage');
    const big = Buffer.alloc(5 * 1024 * 1024, 7);
    await d1.put('resumes/o1/big.pdf', big);
    const got = await d1.openStream('resumes/o1/big.pdf');
    let n = 0;
    for await (const c of got!.stream) n += (c as Buffer).length;
    assert(n === big.length && got!.size === big.length, 'D1 handler: a 5 MB file streams in and out');
    assert((await d1.deletePrefix('resumes/o1/')) === 31 && (await d1.list('resumes/')).length === 0, 'D1 handler: delete a whole folder');
    assert((await fetch(`${S}/v1/o/..%2Fsecret`)).status === 400, 'D1 handler: unsafe keys are refused');
    await d1.delete('hovida-store.json');

    // ---------------------------------------------------- the full path ----
    node = await startNode(nPort, S);
    edge = await wranglerDev('scripts/cloudflare/wrangler.edge-dev.jsonc', ePort, ['--var', `BACKEND_URL:http://127.0.0.1:${nPort}`]);
    const E = `http://127.0.0.1:${ePort}`;

    const home = await fetch(E + '/');
    assert(
      home.status === 200 && /text\/html/.test(home.headers.get('content-type') || '') && /must-revalidate/.test(home.headers.get('cache-control') || '') && home.headers.get('x-content-type-options') === 'nosniff',
      'edge: the app shell (never cached stale) with security headers from _headers'
    );
    const deep = await fetch(E + '/app/jobs/123', { headers: { 'sec-fetch-mode': 'navigate' } });
    assert(deep.status === 200 && (await deep.text()).includes('id="root"'), 'edge: deep links get the SPA shell');
    const bundleName = fs.readdirSync('dist/assets').find((f) => /^index-.*\.js$/.test(f))!;
    const bundle = await fetch(E + '/assets/' + bundleName);
    assert(bundle.status === 200 && /javascript/.test(bundle.headers.get('content-type') || '') && /immutable/.test(bundle.headers.get('cache-control') || ''), 'edge: bundles are served with a year-long cache');
    const gone = await fetch(E + '/assets/index-0000old.js');
    assert(gone.status === 404 && !(await gone.text()).includes('<html'), 'edge: a bundle of an older build is a 404, not HTML');
    const leak = await fetch(E + '/server.cjs');
    const leakText = await leak.text();
    assert(!leakText.includes('require(') && !leakText.includes('sourceMappingURL'), 'edge: the server bundle is never published (.assetsignore)');
    const font = await fetch(E + '/favicon.svg');
    assert(font.headers.get('cache-control') === 'public, max-age=86400', 'edge: static images get a day of cache');
    const health = await fetch(E + '/api/health', { headers: { 'sec-fetch-mode': 'navigate' } });
    const hj = (await health.json()) as any;
    assert(health.status === 200 && hj.app === 'HOVIDA' && hj.storage === 'remote', 'edge: /api reaches the server even as a page navigation (downloads)');

    const smoke = spawnSync(process.execPath, ['scripts/smoke.mjs'], { cwd: ROOT, env: { ...process.env, BASE: E }, encoding: 'utf8', timeout: 180_000 });
    const passed = (smoke.stdout.match(/^PASS/gm) || []).length;
    const failed = (smoke.stdout.match(/^FAIL/gm) || []).length;
    assert(smoke.status === 0 && failed === 0 && passed > 50, 'edge: the full API smoke test passes through Worker → server → D1', `${passed} passed, ${failed} failed`);

    // A workspace created through the edge survives a server restart (new container, empty disk).
    const call = async (method: string, url: string, body?: unknown, token?: string) => {
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(E + url, {
            method,
            headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-hovida-session': token } : {}) },
            body: body ? JSON.stringify(body) : undefined,
          });
          return { status: res.status, json: (await res.json().catch(() => null)) as any };
        } catch (err) {
          // A kept-alive connection the dev proxy already closed: retry on a fresh one.
          if (attempt >= 3) {
            console.error('edge log tail:\n' + edge?.log().slice(-3000));
            throw err;
          }
          await sleep(500);
        }
      }
    };
    const su = await call('POST', '/api/auth/signup', { orgName: 'آزمون ابری', name: 'مدیر ابری', email: 'cf-admin@example.com', password: 'CfAdmin12345' });
    assert(su.status === 201 && su.json.user.platformAdmin === true, 'edge: sign-up through the edge (ADMIN_EMAILS → platform admin)');
    const info = await call('GET', '/api/admin/backup', undefined, su.json.token);
    assert(info.json?.storage?.driver === 'remote', 'edge: /admin reports the remote store');
    const api=(method:string,path:string,token:string|null,body?:unknown)=>call(method,path,body,token??undefined);
    const smtp = await mockSmtp();
    const date = formatJalaliDate(tehranJalaliOf(new Date(Date.now()+7*86400000)),true);
    async function flow(i:number) {
      const email = 'pilot'+i+'@example.com';
      const signup=await call('POST','/api/auth/signup',{orgName:'آزمایش '+i,name:'مدیر',email,password:'PilotPass12345'});
      if(signup.status!==201) throw Error('signup '+signup.status);
      const A=signup.json.token;
      const org = (await api('GET', '/api/org', A)).json.org;
    const dept = org.departments[0];
    const tpl = await api('POST', '/api/jobs/template', A, { departmentId: dept.id, roleTitle: 'کارشناس شبکه' });
    const job = (await api('POST', '/api/jobs', A, {
      departmentId: dept.id,
      roleTitle: 'کارشناس شبکه',
      understanding: tpl.json.understanding,
      criteriaSource: 'template',
    })).json.job;

    const csv = [
      'First Name,Last Name,Headline,Location,Current Company,Profile URL,Open to work,Skills,Email',
      'سارا,محمدی,"کارشناس شبکه با شش سال تجربه",تهران,آلفا,https://www.linkedin.com/in/sara,Yes,"شبکه",sara@example.ir',
      'رضا,کریمی,"کارشناس شبکه",کرج,بتا,https://www.linkedin.com/in/reza,Yes,"شبکه",reza@example.ir',
    ].join('\r\n');
    const imported = await api('POST', '/api/sourcing/csv', A, { csv, departmentId: dept.id, jobId: job.id, openToWorkOnly: true });
    const records: any[] = [];
    for (const p of imported.json.search.results) {
      const r = await api('POST', `/api/sourcing/searches/${imported.json.search.id}/import`, A, { profileId: p.id, jobId: job.id });
      if (r.json.record) records.push(r.json.record);
    }
    assert(records.length === 2, 'two candidates are ready');

    
      const interview = await api('POST','/api/interviews',A,{jobId:job.id,resumeId:records[0].id,title:'مصاحبه',date,time:'۱۰:۳۰',durationMin:45,interviewerIds:[],sendInvite:false,withMeet:false});
      assert(interview.status===200 && Boolean(interview.json.interview?.id),'interview '+i,String(interview.status));
      const draft = await api('POST', '/api/offers', A, {
      resumeId: records[0].id,
      terms: {
        title: 'کارشناس شبکه',
        salaryAmount: 48000000,
        salaryPeriod: 'monthly',
        benefitsNote: 'بیمهٔ تکمیلی',
        startDate: '۱۴۰۷/۰۹/۰۱',
        location: 'تهران — ترکیبی',
        employmentType: 'تمام‌وقت',
        probationMonths: 3,
        notes: 'دو روز دورکاری در هفته',
      },
    });
    assert(draft.status === 201 && draft.json.offer.status === 'draft', 'a draft is created', `${draft.status} ${JSON.stringify(draft.json?.error || '')}`);
    assert(Boolean(draft.json.offer.url), 'the draft comes with the candidate link');
    const token = String(draft.json.offer.url).split('/offer/')[1];
    
      const smtpPort = (smtp.server.address() as any).port;
    const mailbox = await api('PUT', '/api/integrations/email', A, {
      host: '127.0.0.1',
      port: smtpPort,
      secure: false,
      username: 'hr@company.ir',
      password: 'smtp-secret-123',
      fromName: 'واحد منابع انسانی',
      fromAddress: 'hr@company.ir',
    });
    assert(mailbox.status === 200, 'the workspace mailbox is connected');

    const sent = await api('POST', `/api/offers/${draft.json.offer.id}/send`, A, {});
    
      assert(sent.status===200,'local offer mail '+i,String(sent.status));
      const accepted = await api('POST', `/api/offers/public/${token}/accept`, null, { name: 'سارا محمدی', note: 'با کمال میل' });
    
      assert(accepted.json.offer?.status==='accepted','offer accepted '+i,String(accepted.status));
      return {A,email,job:job.id,offer:draft.json.offer.id,dept:dept.id,tpl:tpl.json.understanding};
    }
    const tenants=await Promise.all([0,1].map(flow)).finally(()=>smtp.server.close());
    assert(smtp.messages.length===2,'two local deliveries');
    for (const n of [5,15,30]) {
      const times:number[]=[];let errors=0;
      const start=Date.now();
      await Promise.all(Array.from({length:n},async (_,k)=>{
        const t=tenants[k%2],other=tenants[1-k%2];
        for(let i=0;i<8;i++){
          const begin=Date.now();
          const path=['/api/jobs','/api/resumes?jobId='+t.job,'/api/interviews?jobId='+t.job,'/api/offers/'+t.offer,'/api/offers/'+other.offer,'/api/auth/me','/api/integrations/status','/api/jobs'][i];
          const resp=await call('GET',path,undefined,t.A);
          times.push(Date.now()-begin);
          if(resp.status!==(i===4?404:200))errors++;
          if(i===0&&resp.json?.items?.some((x:any)=>x.id===other.job))throw Error('wrong workspace');
        }
      }));
      times.sort((a,b)=>a-b);
      console.log('LOAD',JSON.stringify({concurrency:n,requests:times.length,errors,p50:times[Math.floor(times.length*.5)],p95:times[Math.ceil(times.length*.95)-1],max:times.at(-1),elapsed:Date.now()-start}));
      assert(errors===0,'response status '+n,String(errors));
    }
    const writes=await Promise.all(Array.from({length:10},async (_,i)=>{
      const t=tenants[i%2];
      const result=await call('POST','/api/jobs',{departmentId:t.dept,roleTitle:'کارشناس '+i,understanding:t.tpl,criteriaSource:'template'},t.A);
      if(!result.json?.job?.id)throw Error('write '+result.status);
      return result.json.job.id;
    }));
    assert(new Set(writes).size===10,'ten concurrent job creations');
    await stop(node);
    node = null;
    const down = await fetch(E + '/api/health');
    const dj = (await down.json().catch(() => ({}))) as any;
    assert(down.status === 503 && dj.code === 'SERVER_STARTING' && /راه‌اندازی/.test(dj.error || ''), 'edge: while the server is down the app gets a Persian JSON 503');
    node = await startNode(nPort, S);
    const back = await call('POST', '/api/auth/login', { email: 'cf-admin@example.com', password: 'CfAdmin12345' });
    assert(back.status === 200 && back.json.org.name === 'آزمون ابری', 'edge: after a restart the workspace is loaded back from D1');
    for(const [idx,t] of tenants.entries()){
      const logged=await call('POST','/api/auth/login',{email:t.email,password:'PilotPass12345'});
      const jobs=await call('GET','/api/jobs',undefined,logged.json.token);
      const ids=new Set(jobs.json.items.map((j:any)=>j.id));
      assert(writes.every((id,i)=>ids.has(id)===(i%2===idx)),'restart retains only own writes '+idx);
      const offer=await call('GET','/api/offers/'+t.offer,undefined,logged.json.token);
      assert(offer.json.offer.status==='accepted','restart retains offer '+idx);
    }
  } finally {
    await stop(edge);
    await stop(node);
    await stop(storageDev);
    fs.rmSync(persist, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('TEST CRASHED:', e);
  process.exit(1);
});
