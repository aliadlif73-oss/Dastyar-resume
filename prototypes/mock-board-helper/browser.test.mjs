import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureServer } from './serve.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = fixtureServer();
const temp = await mkdtemp(join(tmpdir(),'mock-board-helper-'));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  const executablePath = process.env.CHROME_BIN || undefined;
  browser = await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const context = await browser.newContext({acceptDownloads:true});
  const network = [];
  await context.route('**/*', route => {
    const url = route.request().url();
    network.push(url);
    return url.startsWith(origin + '/') ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const el = id => page.locator('#' + id);
  const mustSay = async (id,regex) => {
    await page.waitForFunction(([id,source])=>new RegExp(source).test(document.getElementById(id)?.textContent),[id,regex.source]);
    assert.match(await el(id).innerText(),regex);
  };
  await page.goto(origin);
  assert.equal(await el('submit').isDisabled(), true);
  await el('review').click();
  await mustSay('preview', /آزمایشی یک/u);
  await el('board').selectOption('board-b');
  assert.equal(await el('fill').isDisabled(),true);
  assert.equal(await el('submit').isDisabled(),true);

  await el('review').click();
  await mustSay('preview', /آزمایشی دو/u);
  await el('fill').click();
  await mustSay('destination',/الف .* دو/u);
  assert.equal(await el('board-title').inputValue(),'کارشناس استخدام');
  assert.match(await el('board-description').inputValue(),/شرحی|منابع انسانی/u);
  assert.equal(await el('receipt').innerText(),'');
  await el('title').fill('کارشناس جذب');
  assert.equal(await el('submit').isDisabled(),true);
  assert.equal(await el('board-title').inputValue(),'');

  await el('review').click();
  await el('fill').click();
  await el('submit').click();
  await mustSay('receipt', /MOCK-1.*منتشر نشده/u);
  await el('submit').click();
  await mustSay('receipt', /MOCK-1/u);
  const firstDownload = page.waitForEvent('download');
  await el('download').click();
  const exported = await firstDownload;
  assert.equal(exported.suggestedFilename(),'mock-export-MOCK-1.zip');
  const firstPath = join(temp,exported.suggestedFilename());
  await exported.saveAs(firstPath);
  const firstBytes = await readFile(firstPath);
  assert.equal(firstBytes.readUInt32LE(0),0x04034b50);
  assert.equal(firstBytes.subarray(-6).toString(),'MOCK-1');
  await el('file').setInputFiles(firstPath);
  await mustSay('import-status',/آمادهٔ ورود/u);
  await el('import').click();
  await mustSay('import-status',/۲ فایل.*الف/u);
  await el('import').click();
  await mustSay('import-status',/تکرار نشد/u);

  await el('workspace').selectOption('org-b');
  assert.equal(await el('submit').isDisabled(),true);
  assert.equal(await el('download').isDisabled(),true);
  await el('review').click();
  await el('fill').click();
  await el('submit').click();
  await mustSay('receipt', /MOCK-2/u);
  await el('file').setInputFiles({name:'mock-export-MOCK-2.zip',mimeType:'application/zip',buffer:firstBytes});
  await mustSay('import-status',/مطابقت ندارد/u);
  assert.equal(await el('import').isDisabled(),true);
  const secondDownload = page.waitForEvent('download');
  await el('download').click();
  const second = await secondDownload;
  const secondPath = join(temp,second.suggestedFilename());
  await second.saveAs(secondPath);
  await el('file').setInputFiles(secondPath);
  await mustSay('import-status',/آمادهٔ ورود/u);
  await el('import').click();
  await mustSay('import-status',/۲ فایل.*ب/u);
  assert.ok(network.length >= 3);
  assert.ok(network.every(url=>url.startsWith(origin + '/')),'no external site request');
  console.log('PASS mock-board browser: exact scope and new approvals, fill does not submit, mock receipt replay, user-picked ZIP, duplicate/foreign export rejection, and no external network requests');
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  await rm(temp,{recursive:true,force:true});
}
