import { sampleZip } from './sample.mjs';

const element = id => document.getElementById(id);
const [workspace, board, title, description, review, preview, fill, reviewStatus, form, boardTitle,
  boardDescription, destination, submit, receipt, download, file, importButton, importStatus] =
  ['workspace','board','title','description','review','preview','fill','review-status','mock-form','board-title',
    'board-description','destination','submit','receipt','download','file','import','import-status'].map(element);
const workspaces = new Map([['org-a','شرکت آزمایشی الف'],['org-b','شرکت آزمایشی ب']]);
const boards = new Map([['board-a','کاریابی آزمایشی یک'],['board-b','کاریابی آزمایشی دو']]);
const zip = Uint8Array.from(atob(sampleZip), c => c.charCodeAt(0));
let version = 0;
let reviewed;
let filled;
let approvedReceipt;
let chosen;
let selection = 0;
let nextReceipt = 1;
const receipts = new Map();
const imported = new Set();

function scope() {
  const values = {org:workspace.value, board:board.value, job:'fixture-job-001', version,
    title:title.value.trim(), description:description.value.trim()};
  return workspaces.has(values.org) && boards.has(values.board) &&
    values.title && values.title.length <= 160 && values.description && values.description.length <= 4_000
    ? values : null;
}
function key(values) {
  return JSON.stringify([values.org,values.board,values.job,values.version,values.title,values.description]);
}
function current(values) {
  const live = scope();
  return !!values && !!live && key(values) === key(live);
}
function display(node, message = '') { node.textContent = message; }
function zipFor(id) {
  // The fake export has a deterministic ZIP comment for its workspace-owned receipt.
  // This is a demo marker, not a signature or a trust mechanism for external files.
  const comment = new TextEncoder().encode(id);
  const bytes = new Uint8Array(zip.length + comment.length);
  bytes.set(zip);
  new DataView(bytes.buffer).setUint16(zip.length - 2,comment.length,true);
  bytes.set(comment,zip.length);
  return bytes;
}
function clearHandoff() {
  selection++;
  file.value = '';
  chosen = undefined;
  file.disabled = true;
  download.disabled = true;
  importButton.disabled = true;
  display(importStatus);
}
function invalidate() {
  version++;
  reviewed = filled = approvedReceipt = undefined;
  preview.hidden = true;
  display(preview);
  fill.disabled = submit.disabled = true;
  boardTitle.value = boardDescription.value = '';
  display(destination);
  display(receipt);
  display(reviewStatus, 'مقصد یا متن عوض شد؛ پیش‌نمایش تازه بگیر.');
  clearHandoff();
}
for (const field of [workspace,board,title,description]) field.addEventListener('input', invalidate);

review.addEventListener('click', () => {
  const next = scope();
  if (!next) return display(reviewStatus, 'عنوان و متن عمومی معتبر لازم است.');
  reviewed = next;
  preview.hidden = false;
  display(preview, [workspaces.get(next.org),boards.get(next.board),next.title,next.description].join('\n'));
  fill.disabled = false;
  display(reviewStatus, 'این پیش‌نمایش فقط برای همین شرکت، شغل، مقصد و نسخه معتبر است.');
});
fill.addEventListener('click', () => {
  if (!current(reviewed)) return;
  filled = reviewed;
  boardTitle.value = filled.title;
  boardDescription.value = filled.description;
  display(destination, `${workspaces.get(filled.org)} / ${boards.get(filled.board)}`);
  display(reviewStatus, 'فرم آماده است؛ هنوز ثبت نشده.');
  submit.disabled = false;
});
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!current(filled)) return;
  // Only a deliberate click of the fixture's submit button may issue a receipt.
  if (event.submitter !== submit) return;
  const draft = key(filled);
  let id = receipts.get(draft);
  if (!id) { id = `MOCK-${nextReceipt++}`; receipts.set(draft,id); }
  approvedReceipt = { id, draft, scope:filled, filename:`mock-export-${id}.zip` };
  display(receipt, `رسید ${id} · در انتظار بررسی آزمایشی؛ منتشر نشده`);
  clearHandoff();
  file.disabled = download.disabled = false;
});
download.addEventListener('click', () => {
  if (!current(approvedReceipt?.scope)) return;
  const url = URL.createObjectURL(new Blob([zipFor(approvedReceipt.id)], {type:'application/zip'}));
  const link = document.createElement('a');
  link.href = url; link.download = approvedReceipt.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 300);
});
file.addEventListener('change', async () => {
  const ticket = ++selection;
  const stable = approvedReceipt;
  const picked = file.files?.[0];
  chosen = undefined;
  importButton.disabled = true;
  if (!picked || !stable || !current(stable.scope)) return;
  const expected = zipFor(stable.id);
  if (picked.name !== stable.filename || picked.size !== expected.length) {
    display(importStatus, 'تنها خروجی ساختگی همین آگهی در این تمرین پذیرفته می‌شود.'); return;
  }
  try {
    const bytes = new Uint8Array(await picked.arrayBuffer());
    if (ticket !== selection || stable !== approvedReceipt || !current(stable.scope)) return;
    if (bytes.length !== expected.length || !bytes.every((value,i) => value === expected[i])) {
      display(importStatus, 'فایل نمونه با خروجی همین آگهی مطابقت ندارد.'); return;
    }
    chosen = stable;
    display(importStatus, 'دو رزومهٔ نمونه برای همین شغل آمادهٔ ورود هستند.');
    importButton.disabled = false;
  } catch {
    if (ticket === selection) display(importStatus, 'خواندن فایل ممکن نشد؛ دوباره انتخابش کن.');
  }
});
importButton.addEventListener('click', () => {
  if (!chosen || chosen !== approvedReceipt || !current(chosen.scope)) return;
  const id = chosen.draft;
  if (imported.has(id)) return display(importStatus, 'این خروجی قبلاً ثبت شده؛ رزومه‌ای تکرار نشد.');
  imported.add(id);
  display(importStatus, `۲ فایل ساختگی برای ${workspaces.get(chosen.scope.org)} و همین شغل ثبت شدند. تحلیل اجرا نشد.`);
});
