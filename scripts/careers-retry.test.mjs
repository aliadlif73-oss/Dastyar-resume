/** Mount the real careers components with browser-scoped fixture responses. */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createElement, act } from 'react';
const url = 'https://hovida.example.test/careers/example/jobs/role?lang=en&ref=ref-123&src=jobvision&utm_campaign=fake';
const dom = new JSDOM('<div id="root"></div>', { url, pretendToBeVisual: true });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const k of ['navigator', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'MutationObserver', 'localStorage']) {
  Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import('react-dom/client');
const { default: Careers } = await import('../src/pages/Careers');
const root = createRoot(document.getElementById('root'));
const org = { name: 'Fictional employer', about: '', slug: 'example', branding: null };
const role = { id: 'role', roleTitle: 'نقش', titleEn: 'Fictional job', descriptionEn: 'Approved public copy', departmentName: 'Product',
  summary: '', expired: false, requirements: [], formQuestions: [], questions: [], roleDoc: null };
const page = { org, jobs: [role], portal: { languages: ['fa', 'en'], defaultLang: 'fa', eeoEnabled: false }, profile: null };
let jobReads = 0;
let pageReads = 0;
const json = (body, status = 200) => Response.json(body, { status });
const methods = [];
globalThis.fetch = async (target, options) => {
  methods.push(options.method);
  if (target === '/api/careers/example') return ++pageReads === 1 ? json({ error: 'edge fixture' }, 503) : json(page);
  if (target === '/api/careers/example/jobs/role') {
    return ++jobReads === 1 ? json({ error: 'edge fixture' }, 503) : json({ job: role, org });
  }
  if (target === '/api/careers/example/jobs/missing') return json({ error: 'not published' }, 404);
  if (target === '/api/careers/missing') return json({ error: 'not found' }, 404);
  throw new Error('Unplanned network request in fixture: ' + target);
};
const text = () => document.body.textContent;
const button = (label) => {
  const match = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label);
  assert.ok(match, 'Missing button: ' + label);
  return match;
};
try {
  await act(async () => root.render(createElement(Careers, { slug: 'example', jobId: 'role' })));
  assert.match(text(), /This page could not load/);
  assert.doesNotMatch(text(), /not published/);
  assert.equal(window.location.href, url);
  await act(async () => button('Try again').click());
  assert.equal(pageReads, 2);
  assert.equal(jobReads, 1);
  assert.match(text(), /This page could not load/);
  assert.equal(window.location.href, url);
  await act(async () => button('Try again').click());
  assert.match(text(), /Fictional job/);
  assert.equal(window.location.href, url);
  await act(async () => root.render(createElement(Careers, { slug: 'example', jobId: 'missing' })));
  assert.match(text(), /This role is not published/);
  assert.doesNotMatch(text(), /Try again/);
  await act(async () => root.render(createElement(Careers, { slug: 'missing' })));
  assert.match(text(), /This careers page is not available/);
  assert.doesNotMatch(text(), /Try again/);
  assert.ok(methods.every((method) => method === 'GET'));
  console.log('PASS careers UI: organization and job recovery, deep-link language/attribution, true 404, GET-only retries');
} finally {
  await act(async () => root.unmount());
  dom.window.close();
}
