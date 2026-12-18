import { createHash } from 'node:crypto';
/**
 * «انتشار در جاب‌بورد» — the copy, the record, and the honest limits.
 *
 * What this module does:
 *   • writes one paste-ready ad per opening (plain text, plus the schema.org
 *     `JobPosting` the workspace's own page already serves);
 *   • keeps a record of where a human posted it, with the board's link and the
 *     Jalali date, so «آیا جابینجا گذاشتیم؟» has an answer;
 *   • names, per board, what is needed before posting — an employer account and
 *     a paid posting contract — instead of a disabled button that explains
 *     nothing.
 *
 * What it does not do, on purpose: send anything to a board. No Iranian job board
 * offers a public write API; posting is a contract plus a human in a form. A
 * «publish» button that quietly did nothing would be worse than none.
 */
import * as db from './db';
import { formatJalaliDate } from '../src/utils/jalali';
import { tehranJalaliOf } from './tehran-time';
import {
  JOB_BOARDS,
  JOB_BOARD_LABEL,
  type JobBoardId,
  type JobPublication,
  type PublicationKit,
  type PublicationApplyMode,
  type PublicationDryRunReceipt,
  type PublicationsView,
  type PublicationStatus,
} from '../src/types/jobboard';
import type { Job } from '../src/types/screening';
import { EMPLOYMENT_LABELS } from '../src/lib/match';
import type { OrgPublic } from '../src/types/app';

const BOARD_IDS = new Set(JOB_BOARDS.map((b) => b.id));
const STATUSES: PublicationStatus[] = ['submitted', 'changes_requested', 'live', 'expired', 'removed'];

export function boardIdOf(value: unknown): JobBoardId | null {
  const id = String(value || '').trim() as JobBoardId;
  return BOARD_IDS.has(id) ? id : null;
}

function viewOf(row: db.PublicationRow): JobPublication {
  return {
    id: row.id,
    jobId: row.jobId,
    board: (boardIdOf(row.board) || 'other') as JobBoardId,
    status: (row.status === 'live' && !row.url ? 'submitted' : STATUSES.includes(row.status as PublicationStatus) ? row.status : 'submitted') as PublicationStatus,
    url: row.url,
    note: row.note,
    postedAtISO: row.postedAtISO,
    postedAtJalali: row.postedAtJalali,
    postedByName: row.postedByName,
    closedAtISO: row.closedAtISO,
  };
}

/** The workspace's own public page for this opening, when it is published. */
export function portalUrlFor(org: OrgPublic, job: Job, origin: string): string | null {
  if (!job.isPublic) return null;
  return `${origin.replace(/\/$/, '')}/careers/${org.careerSlug}/jobs/${job.id}`;
}

export function publicationsView(org: OrgPublic, job: Job, origin: string): PublicationsView {
  const items = db.listPublications(org.id, job.id).map(viewOf);
  const live = items.filter((i) => i.status === 'live').length;
  return {
    jobId: job.id,
    items,
    boards: JOB_BOARDS.map((b) => ({
      ...b,
      count: items.filter((i) => i.board === b.id).length,
      live: items.some((i) => i.board === b.id && i.status === 'live'),
    })),
    portalUrl: portalUrlFor(org, job, origin),
    isPublic: Boolean(job.isPublic),
    readyToPost: Boolean(job.isPublic && job.status === 'open'),
    counts: { total: items.length, live, removed: items.filter((i) => i.status === 'removed').length },
  };
}

/**
 * The ad as a person would paste it. Facts only — every line comes from the
 * opening itself, and a line we do not have is left out rather than invented.
 */
export function kitFor(
  org: OrgPublic, job: Job, board: JobBoardId, origin: string, applyMode: PublicationApplyMode = 'hovida'
): PublicationKit {
  const meta = JOB_BOARDS.find((b) => b.id === board) || JOB_BOARDS[JOB_BOARDS.length - 1];
  const portalUrl = applyMode === 'hovida' && job.status === 'open' ? portalUrlFor(org, job, origin) : null;
  const description = String(job.extraNotes || '').trim();
  const lines = [
    `${job.roleTitle} — ${org.name}`,
    job.departmentName ? `دپارتمان: ${job.departmentName}` : '',
    job.location ? `محل کار: ${job.location}` : '',
    job.employmentType ? `نوع همکاری: ${EMPLOYMENT_LABELS[job.employmentType] || job.employmentType}` : '',
    job.applyByJalali ? `مهلت درخواست: ${job.applyByJalali}` : '',
    description,
    portalUrl ? `برای دیدن جزئیات و ارسال درخواست: ${portalUrl}` : '',
  ].filter(Boolean);

  const missing: string[] = [];
  if (!job.location?.trim()) missing.push('محل کار');
  if (!job.employmentType) missing.push('نوع همکاری (تمام‌وقت/پاره‌وقت/دورکاری)');
  if (!description) missing.push('شرح شغل');
  if (applyMode === 'hovida' && !portalUrl) missing.push('لینک درخواست (آگهی عمومی نشده)');

  const payload: Omit<PublicationKit, 'draftVersion'> = {
    board: meta.id,
    boardLabel: meta.label,
    title: job.roleTitle,
    organizationName: org.name,
    applyMode,
    text: lines.join('\n'),
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: job.titleEn || job.roleTitle,
      description: (job.descriptionEn?.trim() || description).slice(0, 5000),
      datePosted: job.publishedAtISO || job.createdAtISO,
      hiringOrganization: { '@type': 'Organization', name: org.name },
      jobLocation: {
        '@type': 'Place',
        address: { '@type': 'PostalAddress', ...(job.location ? { addressLocality: job.location } : {}), addressCountry: 'IR' },
      },
      ...(portalUrl ? { url: portalUrl, directApply: true } : {}),
      ...(job.applyByISO ? { validThrough: job.applyByISO } : {}),
    },
    portalUrl,
    requires: meta.requires,
    missing,
  };
  const draftVersion = createHash('sha256')
    .update(JSON.stringify([org.id, job.id, job.status, payload])).digest('hex');
  return { ...payload, draftVersion };
}

/** A local deterministic receipt only. No HTTP, real record, or board session. */
export function dryRunPublication(kit: PublicationKit, confirmedVersion: unknown): PublicationDryRunReceipt {
  if (confirmedVersion !== kit.draftVersion) {
    throw Object.assign(new Error('پیش‌نمایش تغییر کرده است. نسخهٔ تازه را دوباره بررسی کنید.'), { status: 409, code: 'STALE_PUBLICATION_DRAFT' });
  }
  if (kit.missing.length) {
    throw Object.assign(new Error('قبل از اجرای آزمایشی، موارد ناقص آگهی را کامل کنید.'), { status: 400, code: 'INCOMPLETE_PUBLICATION_DRAFT' });
  }
  return {
    mode: 'simulation',
    receiptId: `demo-${kit.draftVersion}`,
    draftVersion: kit.draftVersion,
    board: kit.board,
    applyMode: kit.applyMode,
    status: 'pending_review',
    published: false,
  };
}

function checkPublicationUrl(board: JobBoardId, status: PublicationStatus, url: string | null) {
  if (!url && status === 'live') {
    throw Object.assign(new Error('برای ثبت وضعیت «منتشر شده»، لینک آگهی را وارد کنید.'), { status: 400, code: 'LIVE_URL_REQUIRED' });
  }
  if (!url) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error();
  } catch {
    throw Object.assign(new Error('لینک آگهی باید نشانی معتبر http یا https باشد.'), { status: 400, code: 'BAD_URL' });
  }
  const host = JOB_BOARDS.find((item) => item.id === board)?.host;
  if (status === 'live' && host && parsed.hostname !== host && !parsed.hostname.endsWith(`.${host}`)) {
    throw Object.assign(new Error('لینک آگهی با جاب‌بورد انتخاب‌شده مطابقت ندارد.'), { status: 400, code: 'WRONG_BOARD_URL' });
  }
}

export interface PublicationInput {
  board?: unknown;
  url?: unknown;
  note?: unknown;
  status?: unknown;
}

/** Records a posting a human made. Nothing leaves the workspace. */
export function recordPublication(
  org: OrgPublic,
  job: Job,
  input: PublicationInput,
  actor: { id: string; name: string }
): JobPublication {
  const board = boardIdOf(input.board);
  if (!board) {
    throw Object.assign(new Error('جاب‌بورد را انتخاب کنید.'), { status: 400, code: 'BAD_BOARD' });
  }
  const url = String(input.url || '').trim().slice(0, 500);
  const stamp = new Date();
  const status = (STATUSES.includes(input.status as PublicationStatus) ? input.status : 'submitted') as PublicationStatus;
  checkPublicationUrl(board, status, url);
  const row: db.PublicationRow = {
    id: db.uid('pub'),
    orgId: org.id,
    jobId: job.id,
    board,
    status,
    url: url || null,
    note: String(input.note || '').slice(0, 400),
    postedAtISO: stamp.toISOString(),
    postedAtJalali: formatJalaliDate(tehranJalaliOf(stamp), true),
    postedByUserId: actor.id,
    postedByName: actor.name,
    closedAtISO: null,
  };
  db.savePublication(row);
  return viewOf(row);
}

/** Changes the state of a posting: it went live, expired, or was taken down. */
export function updatePublication(
  org: OrgPublic,
  id: string,
  input: PublicationInput
): JobPublication | null {
  const row = db.getPublication(org.id, id);
  if (!row) return null;
  const status = STATUSES.includes(input.status as PublicationStatus)
    ? (input.status as PublicationStatus)
    : viewOf(row).status;
  const url = input.url === undefined ? row.url : String(input.url || '').trim().slice(0, 500) || null;
  checkPublicationUrl(boardIdOf(row.board) || 'other', status, url);
  const closed = status === 'removed' || status === 'expired';
  return viewOf(
    db.savePublication({
      ...row,
      status,
      url,
      note: input.note === undefined ? row.note : String(input.note || '').slice(0, 400),
      // Keep the first closing moment: a posting that was withdrawn stays dated.
      closedAtISO: closed ? row.closedAtISO || new Date().toISOString() : null,
    })
  );
}

export function boardLabel(id: JobBoardId): string {
  return JOB_BOARD_LABEL[id];
}
