/**
 * Mount the actual publication card in a simulated browser with deferred API replies.
 * Run with: node --import tsx scripts/publication-card.test.mjs
 */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createElement, act } from 'react';

const dom = new JSDOM('<!doctype html><html dir="rtl"><body><div id="root"></div></body></html>', {
  url: 'https://hovida.example.test/',
  pretendToBeVisual: true,
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const k of ['navigator', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'MutationObserver', 'localStorage']) {
  Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
}
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import('react-dom/client');
const { api } = await import('../src/lib/api');
const { PublicationCard } = await import('../src/components/jobs/PublicationCard');
const labels = { jobinja: 'جابینجا', jobvision: 'جاب‌ویژن' };
const boards = Object.entries(labels).map(([id, label]) => ({ id, label, requires: 'آزمایشی', live: false }));
const queued = [];
const confirmations = [];
api.publications.list = async () => ({ boards, items: [], portalUrl: null });
api.publications.kit = (jobId, board, applyMode) =>
  new Promise((resolve, reject) => queued.push({ jobId, board, applyMode, resolve, reject }));
api.publications.rehearse = async (jobId, input) => {
  confirmations.push({ jobId, ...input });
  return { receipt: { mode: 'simulation', receiptId: 'demo-0123456789', published: false } };
};

const makeKit = ({ board, applyMode }) => ({
  board, applyMode, boardLabel: labels[board], draftVersion: `version-${board}`,
  text: `PUBLIC-${board}`, title: 'نقش آزمایشی', organizationName: 'شرکت تست', portalUrl: null, missing: [],
});
const root = createRoot(document.getElementById('root'));
const button = (label) => {
  const match = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label);
  assert.ok(match, `missing button: ${label}`);
  return match;
};

try {
  await act(async () => root.render(createElement(PublicationCard, { jobId: 'demo-job', isPublic: false })));
  await act(async () => {
    button('متن جابینجا').click();
    button('متن جاب‌ویژن').click();
  });
  assert.equal(queued.length, 2);
  assert.equal(queued[1].applyMode, 'board');
  await act(async () => queued[1].resolve({ kit: makeKit(queued[1]) }));
  assert.match(document.body.textContent, /PUBLIC-jobvision/);
  await act(async () => queued[0].resolve({ kit: makeKit(queued[0]) }));
  assert.match(document.body.textContent, /PUBLIC-jobvision/);
  assert.doesNotMatch(document.body.textContent, /PUBLIC-jobinja/);
  await act(async () => button('تأیید برای اجرای آزمایشی').click());
  assert.deepEqual(confirmations, [{ jobId: 'demo-job', board: 'jobvision', applyMode: 'board', draftVersion: 'version-jobvision' }]);
  assert.match(document.body.textContent, /هیچ آگهی واقعی منتشر نشد/);
  await act(async () => button('بستن').click());
  await act(async () => {
    button('متن جاب‌ویژن').click();
    button('متن جابینجا').click();
  });
  await act(async () => queued[2].reject(new Error('stale preview fixture')));
  assert.match(document.body.textContent, /پیش‌نمایش در حال آماده‌شدن است/);
  await act(async () => queued[3].resolve({ kit: makeKit(queued[3]) }));
  assert.match(document.body.textContent, /PUBLIC-jobinja/);
  console.log('PASS real PublicationCard: stale success and failure ignored, approval bound, mock-only receipt shown');
} finally {
  await act(async () => root.unmount());
  dom.window.close();
}
