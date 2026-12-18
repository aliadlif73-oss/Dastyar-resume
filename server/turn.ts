/**
 * «رلهٔ TURN» — the one piece of a live interview that a self-hosted product
 * cannot supply by itself.
 *
 * A direct browser-to-browser call (STUN) works on most home and mobile
 * networks and fails on symmetric NAT and strict corporate firewalls. The fix
 * is a relay the two sides can both reach — and the honest position is: *you*
 * run it (coturn on your own server, or a TURN service you already pay for),
 * we read your settings and hand the browser the right ICE servers.
 *
 * Two credential shapes, because that is what coturn offers:
 *   • `static-auth-secret` → ephemeral username/password, HMAC-SHA1 over
 *     `<expiry>:<label>` with base64 output (the coturn/RFC 5766 convention).
 *     Short-lived, per call, nothing permanent in the page.
 *   • a fixed username/password → handed over as-is. Simpler, weaker: anyone who
 *     reads the page can relay through your server until you change it, and the
 *     settings card says so in those words.
 *
 * The stored workspace settings and effective per-room browser configuration
 * are reported separately; neither proves that media selected a relay.
 */
import crypto from 'crypto';
import * as db from './db';
import { decryptSecret, encryptSecret } from './secret';
import { toPersianDigits } from '../src/utils/jalali';
import type { RoomIceConfig } from '../src/types/room';

/** The always-available part: two public STUN servers, no account needed. */
const STUN_ONLY = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

/**
 * Deployments that run their relay outside the workspace can still hand in a
 * full ICE list with `ROOM_ICE_SERVERS` — the same JSON shape the browser takes.
 * It is a fallback for the operator, not a secret hiding place: whatever it
 * contains reaches the page, so it should hold credentials you accept exposing.
 */
function envIce(): IceServer[] | null {
  const raw = process.env.ROOM_ICE_SERVERS;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const servers: IceServer[] = [];
    for (const entry of parsed.slice(0, 4)) {
      if (!entry || typeof entry !== 'object') continue;
      const urls: unknown[] = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      const usable = urls.filter((url): url is string => {
        if (typeof url !== 'string') return false;
        if (/^stuns?:[^\s]+$/i.test(url)) return true;
        return /^turns?:[^\s]+$/i.test(url) &&
          typeof entry.username === 'string' && entry.username.trim().length > 0 &&
          typeof entry.credential === 'string' && entry.credential.trim().length > 0;
      });
      if (!usable.length) continue;
      servers.push({
        urls: usable,
        ...(usable.some((url) => /^turns?:/i.test(url)) ? { username: entry.username, credential: entry.credential } : {}),
      });
    }
    return servers.length ? servers : null;
  } catch {
    // A malformed value must not break the call: fall through to STUN.
  }
  return null;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface TurnPublicStatus {
  configured: boolean;
  /** Addresses saved by the workspace; not proof of effective or selected relay. */
  urls: string[];
  /** «secret» = ephemeral HMAC credentials, «static» = fixed user/password. */
  mode: 'secret' | 'static' | 'none';
  ttlMin: number;
  username: string | null;
  /** Never the password itself — only whether one is stored. */
  hasCredential: boolean;
  updatedAtISO: string | null;
  updatedByName: string | null;
  /** The honest sentence the settings card and the call page both show. */
  note: string;
}

function urlsOf(raw: string | undefined): string[] {
  if (!raw) return [];
  // Accept «turn:a:3478, turns:b:5349» or one per line — both are typed by hand.
  return raw
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter((u) => /^turns?:[^\s]+$/i.test(u))
    .slice(0, 4);
}

function raw(orgId: string) {
  return db.getOrgSecrets(orgId).turn || null;
}

export function turnStatus(orgId: string): TurnPublicStatus {
  const row = raw(orgId);
  const urls = urlsOf(row?.urls);
  const mode: TurnPublicStatus['mode'] = !row || urls.length === 0 ? 'none' : row.secretEnc ? 'secret' : 'static';
  const note =
    mode === 'none'
      ? 'رله‌ای برای این سازمان ثبت نشده است. گزینهٔ واقعی تماس در اتاق مصاحبه نشان داده می‌شود.'
      : mode === 'secret'
        ? `رلهٔ سازمان ثبت شده است؛ برای تنظیمات معتبر، هر تماس گذرواژهٔ موقت ${toPersianDigits(row?.ttlMin || 60)} دقیقه‌ای می‌گیرد (HMAC از کلید مشترک).`
        : 'رلهٔ سازمان با نام کاربری و گذرواژهٔ ثابت ثبت شده است؛ برای امنیت بیشتر، کلید مشترک (static-auth-secret) را ترجیح دهید.';
  return {
    configured: mode !== 'none',
    urls,
    mode,
    ttlMin: row?.ttlMin || 60,
    // In secret mode there is no standing username to show; each call mints one.
    username: row?.usernameEnc ? (decryptSecret(row.usernameEnc) ?? null) : null,
    hasCredential: Boolean(row?.credentialEnc),
    updatedAtISO: row?.updatedAtISO || null,
    updatedByName: row?.updatedByName || null,
    note,
  };
}

/** One result describes the exact browser configuration, without implying which ICE pair wins. */
export function roomIceFor(orgId: string, who: 'host' | 'candidate'): RoomIceConfig {
  const row = raw(orgId);
  const turnUrls = urlsOf(row?.urls);
  const companyConfigured = turnUrls.length > 0;
  let workspaceRelay: IceServer | undefined;
  if (row && companyConfigured) {
    if (row.secretEnc) {
      const secret = decryptSecret(row.secretEnc);
      if (secret) {
        const ttlSec = Math.min(Math.max(row.ttlMin || 60, 5), 1440) * 60;
        const username = `${Math.floor(Date.now() / 1000) + ttlSec}:${who}`;
        const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
        workspaceRelay = { urls: turnUrls, username, credential };
      }
    } else {
      const username = row.usernameEnc ? decryptSecret(row.usernameEnc) : null;
      const credential = row.credentialEnc ? decryptSecret(row.credentialEnc) : null;
      if (username && credential) workspaceRelay = { urls: turnUrls, username, credential };
    }
  }

  const servers = workspaceRelay ? [...STUN_ONLY, workspaceRelay] : envIce() || [...STUN_ONLY];
  const relaySource = workspaceRelay ? 'company' : servers.some(({ urls }) =>
    (typeof urls === 'string' ? [urls] : urls).some((url) => /^turns?:/i.test(url))
  ) ? 'operator' : 'none';
  const fallbackExplanation = companyConfigured && relaySource !== 'company'
    ? 'تنظیمات رلهٔ سازمان برای این تماس قابل استفاده نیست. '
    : '';
  const privacyNote = 'صدا و تصویر روی سرور برنامه ضبط نمی‌شود.';
  const note = relaySource === 'company'
    ? `مرورگر می‌تواند مستقیم وصل شود یا در صورت نیاز از رلهٔ سازمان استفاده کند. ${privacyNote}`
    : relaySource === 'operator'
      ? `${fallbackExplanation}در صورت نیاز، مرورگر از رلهٔ پلتفرم استفاده می‌کند. ${privacyNote}`
      : `${fallbackExplanation}رله‌ای در اختیار مرورگر نیست؛ اگر شبکه اجازهٔ تماس مستقیم ندهد، از گزینهٔ دیگری مثل Meet استفاده کنید. ${privacyNote}`;

  return { servers, relayConfigured: relaySource !== 'none', relaySource, note };
}

export interface TurnInput {
  urls?: string;
  username?: string;
  credential?: string;
  secret?: string;
  ttlMin?: number;
}

/**
 * Saves the relay settings. Blank username/credential/secret mean «remove it»,
 * so an admin can switch from a fixed password back to a shared secret without
 * leaving the old password behind.
 */
export function saveTurn(orgId: string, input: TurnInput, actor: { id: string; name: string }): TurnPublicStatus {
  const previous = raw(orgId);
  const urls = String(input.urls || '').trim().slice(0, 500);
  const clean = urlsOf(urls);
  if (urls && clean.length === 0) {
    throw Object.assign(new Error('نشانی رله باید با turn: یا turns: شروع شود (مثلاً turn:turn.example.ir:3478).'), {
      status: 400,
      code: 'BAD_TURN_URL',
    });
  }
  if (clean.length > 4) {
    throw Object.assign(new Error('حداکثر چهار نشانی رله.'), { status: 400, code: 'TOO_MANY_TURN_URLS' });
  }
  const hasSecret = typeof input.secret === 'string' && input.secret.trim().length > 0;
  const hasUser = typeof input.username === 'string' && input.username.trim().length > 0;
  const hasCred = typeof input.credential === 'string' && input.credential.trim().length > 0;
  if (clean.length > 0 && !hasSecret && !(hasUser && hasCred)) {
    throw Object.assign(
      new Error('برای رلهٔ TURN یا «کلید مشترک» را وارد کنید یا هم نام کاربری و هم گذرواژه را.'),
      { status: 400, code: 'TURN_CREDENTIALS_REQUIRED' }
    );
  }
  const ttl = Math.min(Math.max(Number(input.ttlMin) || previous?.ttlMin || 60, 5), 1440);
  const next: NonNullable<db.OrgSecrets['turn']> = {
    urls: clean.join(','),
    secretEnc: hasSecret ? encryptSecret(input.secret!.trim()) : hasUser ? null : previous?.secretEnc ?? null,
    usernameEnc: hasUser ? encryptSecret(input.username!.trim()) : hasSecret ? null : previous?.usernameEnc ?? null,
    credentialEnc: hasCred ? encryptSecret(input.credential!.trim()) : hasSecret ? null : previous?.credentialEnc ?? null,
    ttlMin: ttl,
    updatedAtISO: new Date().toISOString(),
    updatedByName: actor.name,
  };
  if (clean.length === 0) {
    db.patchOrgSecrets(orgId, { turn: undefined });
    return turnStatus(orgId);
  }
  db.patchOrgSecrets(orgId, { turn: next });
  return turnStatus(orgId);
}

/** Removes the relay settings — the call page falls back to direct/STUN. */
export function clearTurn(orgId: string): TurnPublicStatus {
  db.patchOrgSecrets(orgId, { turn: undefined });
  return turnStatus(orgId);
}
