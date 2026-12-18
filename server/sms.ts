/**
 * «پیامک سازمان» — sending a text to a candidate through the workspace's own
 * Iranian gateway (Kavenegar, sms.ir or Meli Payamak).
 *
 * Why a separate channel from e-mail: in Iran a large share of candidates never
 * check e-mail, so a hiring product that cannot text them is a demo, not a tool.
 * As with e-mail, the workspace brings its own account: nothing is sent from a
 * shared line, and an unconfigured gateway says so instead of pretending.
 */
import type { OrgSecrets } from './db';
import type { SmsProvider, SmsSettingsInput, SmsSettingsPublic } from '../src/types/integrations';
import { decryptSecret, encryptSecret } from './secret';

export class SmsNotConfiguredError extends Error {
  code = 'SMS_NOT_CONFIGURED';
  constructor() {
    super('پیامک سازمان هنوز متصل نشده است؛ مدیر فضای کاری می‌تواند در «تنظیمات ← اتصال‌ها» آن را وصل کند.');
  }
}

export class SmsRequestError extends Error {
  code = 'SMS_REQUEST_FAILED';
  constructor(message: string) {
    super(message);
  }
}

/**
 * Read per call, not at module load: the admin can change the base URL for a
 * private gateway (or the tests point it at a mock server) and the next send
 * uses the new value — an import-time constant would silently ignore it.
 */
function kavenegarBase(): string {
  return (process.env.KAVENEGAR_API_BASE || 'https://api.kavenegar.com').replace(/\/$/, '');
}
function smsirBase(): string {
  return (process.env.SMSIR_API_BASE || 'https://api.sms.ir').replace(/\/$/, '');
}

/** «۰۹۱۲…», «+98912…», «9121234567» → «09121234567». */
export function normalizeIranMobile(raw: unknown): string | null {
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  const latin = String(raw ?? '')
    .split('')
    .map((ch) => (fa.includes(ch) ? String(fa.indexOf(ch)) : ar.includes(ch) ? String(ar.indexOf(ch)) : ch))
    .join('')
    .replace(/[^\d+]/g, '');
  let digits = latin.replace(/^\+?98/, '0');
  if (/^9\d{9}$/.test(digits)) digits = `0${digits}`;
  return /^09\d{9}$/.test(digits) ? digits : null;
}

export function isSmsConfigured(secrets: OrgSecrets): boolean {
  const s = secrets.sms;
  return Boolean(s && s.provider && s.sender && s.apiKeyEnc && decryptSecret(s.apiKeyEnc)
    && (s.provider !== 'melipayamak' || (s.usernameEnc && decryptSecret(s.usernameEnc))));
}

export function smsStatus(secrets: OrgSecrets): SmsSettingsPublic {
  const s = secrets.sms;
  if (!s) {
    return {
      configured: false,
      active: false,
      source: null,
      provider: null,
      sender: null,
      hasApiKey: false,
      lastTestAtISO: null,
      lastTestOk: null,
      lastError: null,
    };
  }
  return {
    configured: isSmsConfigured(secrets),
    active: isSmsConfigured(secrets),
    source: s.source ?? 'workspace',
    provider: s.provider,
    sender: s.sender,
    hasApiKey: Boolean(s.apiKeyEnc),
    hasUsername: Boolean(s.usernameEnc),
    lastTestAtISO: s.lastTestAtISO ?? null,
    lastTestOk: s.lastTestOk ?? null,
    lastError: s.lastError ?? null,
  };
}

/** Validates what the panel sent, before anything is stored or called. */
export function prepareSmsSettings(input: SmsSettingsInput, previous: OrgSecrets['sms'] | undefined): NonNullable<OrgSecrets['sms']> {
  const provider = input.provider;
  if (provider !== 'smsir' && provider !== 'kavenegar' && provider !== 'melipayamak') {
    throw new SmsRequestError('سرویس پیامک را انتخاب کنید.');
  }
  const sender = String(input.sender || '').trim();
  if (!(provider === 'melipayamak' ? /^\d{3,20}$/ : /^(\+?\d{3,14}|[A-Za-z0-9._-]{2,20})$/).test(sender)) {
    throw new SmsRequestError('شمارهٔ خط فرستنده معتبر نیست (مثلاً 10004346 یا 3000…).');
  }
  // An unchanged provider can reuse its own key; never forward a key from a different provider.
  const stored = previous?.provider === provider ? previous : undefined;
  const key = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (!key && !stored?.apiKeyEnc) throw new SmsRequestError('کلید API سرویس پیامک را وارد کنید.');
  if (provider === 'melipayamak') {
    if (!username && !stored?.usernameEnc) throw new SmsRequestError('نام کاربری پنل ملی‌پیامک را وارد کنید.');
    if (username && !key && username !== decryptSecret(stored?.usernameEnc ?? '')) {
      throw new SmsRequestError('برای تغییر نام کاربری، کلید API همان حساب ملی‌پیامک را هم وارد کنید.');
    }
  }
  return {
    provider,
    sender,
    apiKeyEnc: key ? encryptSecret(key) : stored!.apiKeyEnc,
    ...(provider === 'melipayamak' ? { usernameEnc: username ? encryptSecret(username) : stored?.usernameEnc } : {}),
    lastTestAtISO: stored?.lastTestAtISO ?? null,
    lastTestOk: stored?.lastTestOk ?? null,
    lastError: stored?.lastError ?? null,
  };
}

function describe(provider: SmsProvider, key: string): { url: string; headers: Record<string, string> } {
  return provider === 'smsir'
    ? { url: `${smsirBase()}/v1/send/bulk`, headers: { 'x-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' } }
    : {
        url: `${kavenegarBase()}/v1/${encodeURIComponent(key)}/sms/send.json`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      };
}

// Official HTTPS REST API: melipayamak.com/api/getcredit and /api/sendsimplesms2/.
function meliBase(): string {
  return (process.env.MELIPAYAMAK_API_BASE || 'https://rest.payamak-panel.com').replace(/\/$/, '');
}

function meliError(detail: unknown, httpStatus: number): string {
  const code = String(detail ?? '').trim();
  if (code === '-110' || code === '0' || httpStatus === 401 || httpStatus === 403) {
    return 'نام کاربری یا کلید API ملی‌پیامک پذیرفته نشد؛ کلید اختصاصی پنل را وارد کنید، نه رمز ورود.';
  }
  if (code === '-109') return 'ملی‌پیامک به IP مجاز نیاز دارد؛ تنظیمات وب‌سرویس حساب و IP خروجی میزبان را بررسی کنید.';
  if (code === '-108') return 'ملی‌پیامک IP میزبان را موقتاً مسدود کرده است؛ پیش از تلاش دوباره پنل را بررسی کنید.';
  if (code === '2') return 'اعتبار پنل ملی‌پیامک کافی نیست.';
  if (code === '3' || code === '4' || httpStatus === 429) return 'محدودیت ارسال ملی‌پیامک فعال است.';
  if (code === '5' || code === '9') return 'خط فرستنده برای ارسال وب‌سرویس ملی‌پیامک تأیید نشده است.';
  if (code === '14') return 'ملی‌پیامک این متن را به دلیل داشتن لینک نپذیرفت.';
  if (code === '35') return 'ملی‌پیامک ارسال با این خط را به گیرندهٔ فهرست مسدود نپذیرفت.';
  // Never echo provider payloads. They may reflect credentials or candidate data.
  return 'ملی‌پیامک درخواست را تأیید نکرد؛ گزارش وب‌سرویس پنل را بررسی کنید.';
}

async function meliRequest(
  settings: NonNullable<OrgSecrets['sms']>,
  key: string,
  operation: 'GetCredit' | 'SendSMS',
  fields: Record<string, string> = {}
): Promise<{ status: number; ok: boolean; body: any }> {
  const username = decryptSecret(settings.usernameEnc ?? '');
  if (!username) throw new SmsRequestError('نام کاربری ملی‌پیامک ذخیره نشده یا خوانا نیست.');
  let res: Response;
  try {
    res = await fetch(`${meliBase()}/api/SendSMS/${operation}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      // The provider field is named password, but must contain the dedicated API key.
      body: new URLSearchParams({ username, password: key, ...fields }).toString(),
      signal: AbortSignal.timeout(operation === 'GetCredit' ? 20_000 : 25_000),
      redirect: 'error',
    });
  } catch {
    // After a lost send response, do not retry automatically: the provider may have accepted it.
    throw new SmsRequestError(operation === 'SendSMS'
      ? 'نتیجهٔ ثبت پیامک در ملی‌پیامک مشخص نیست؛ پیش از ارسال دوباره گزارش پنل را بررسی کنید.'
      : 'ارتباط با ملی‌پیامک برقرار نشد؛ شبکهٔ میزبان را بررسی کنید.');
  }
  const body = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, body };
}

async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 200) };
  }
}

/** True when the provider answered that the account is usable. */
export async function verifySms(settings: NonNullable<OrgSecrets['sms']>): Promise<{ ok: boolean; error: string | null }> {
  const key = decryptSecret(settings.apiKeyEnc);
  if (!key) return { ok: false, error: 'کلید API ذخیره‌شده خوانا نیست؛ دوباره واردش کنید.' };
  try {
    if (settings.provider === 'melipayamak') {
      const { ok, status, body } = await meliRequest(settings, key, 'GetCredit');
      // Zero credit still proves connectivity; this is not a send or delivery check.
      const good = ok && Number(body?.RetStatus) === 1 && /^\d+(?:\.\d+)?$/.test(String(body?.Value ?? '').trim());
      return good ? { ok: true, error: null } : { ok: false, error: meliError(body?.Value, status) };
    }
    if (settings.provider === 'smsir') {
      const res = await fetch(`${smsirBase()}/v1/credit`, {
        headers: { 'x-api-key': key, Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      const body = await readJson(res);
      if (res.ok && (body?.status === 1 || body?.data !== undefined)) return { ok: true, error: null };
      return { ok: false, error: friendlySmsError(body, res.status) };
    }
    const res = await fetch(`${kavenegarBase()}/v1/${encodeURIComponent(key)}/account/info.json`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    const body = await readJson(res);
    if (res.ok && (body?.return?.status === 200 || body?.entries)) return { ok: true, error: null };
    return { ok: false, error: friendlySmsError(body, res.status) };
  } catch (err: any) {
    return { ok: false, error: friendlySmsError(err, 0) };
  }
}

export interface SmsSendResult {
  messageId: string | null;
}

/** Sends one message. Throws a Persian, actionable error on failure. */
export async function sendSms(
  settings: NonNullable<OrgSecrets['sms']>,
  input: { to: string; text: string }
): Promise<SmsSendResult> {
  const key = decryptSecret(settings.apiKeyEnc);
  if (!key) throw new SmsNotConfiguredError();
  const to = normalizeIranMobile(input.to);
  if (!to) throw new SmsRequestError('شمارهٔ موبایل گیرنده معتبر نیست (نمونه: ۰۹۱۲۱۲۳۴۵۶۷).');
  const text = String(input.text || '').trim().slice(0, 900);
  if (!text) throw new SmsRequestError('متن پیامک خالی است.');
  if (settings.provider === 'melipayamak') {
    const { ok, status, body } = await meliRequest(settings, key, 'SendSMS', { to, from: settings.sender, text, isFlash: 'false' });
    const receipt = String(body?.Value ?? '').trim();
    // Reject the provider's short numeric error codes even if HTTP itself succeeded.
    if (!ok || Number(body?.RetStatus) !== 1 || !/^[1-9]\d{2,24}$/.test(receipt)) {
      throw new SmsRequestError(meliError(body?.Value, status));
    }
    return { messageId: receipt };
  }
  const { url, headers } = describe(settings.provider, key);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body:
        settings.provider === 'smsir'
          ? JSON.stringify({ lineNumber: settings.sender, messageText: text, mobiles: [to] })
          : new URLSearchParams({ receptor: to, sender: settings.sender, message: text }).toString(),
      signal: AbortSignal.timeout(25_000),
    });
    const body = await readJson(res);
    if (!res.ok) throw new SmsRequestError(friendlySmsError(body, res.status));
    if (settings.provider === 'smsir') {
      if (body?.status !== 1) throw new SmsRequestError(friendlySmsError(body, res.status));
      return { messageId: String(body?.data?.packId ?? body?.data?.messageIds?.[0] ?? '') || null };
    }
    if (body?.return?.status !== 200) throw new SmsRequestError(friendlySmsError(body, res.status));
    return { messageId: String(body?.entries?.[0]?.messageid ?? '') || null };
  } catch (err: any) {
    if (err instanceof SmsRequestError) throw err;
    throw new SmsRequestError(friendlySmsError(err, 0));
  }
}

/** Turns provider errors into a sentence a recruiter can act on. */
export function friendlySmsError(err: any, status: number): string {
  if (err instanceof SmsRequestError || err instanceof SmsNotConfiguredError) return err.message;
  const message = String(err?.message ?? err?.return?.message ?? err?.statusText ?? '').trim();
  const text = `${status} ${message} ${JSON.stringify(err ?? '').slice(0, 200)}`;
  if (/401|403|invalid api|apikey|کلید|unauthor/i.test(text)) return 'کلید API سرویس پیامک پذیرفته نشد؛ کلید را از پنل سرویس دوباره بگیرید.';
  if (/credit|اعتبار|موجودی|insufficient/i.test(text)) return 'اعتبار پنل پیامک کافی نیست؛ حساب سرویس پیامک را شارژ کنید.';
  if (/line|sender|خط/i.test(text)) return 'خط فرستنده در سرویس پیامک تأیید نشده است؛ شمارهٔ خط را در پنل سرویس بررسی کنید.';
  if (/402/i.test(text)) return 'سرویس پیامک درخواست را رد کرد (۴۰۲)؛ متن یا شمارهٔ گیرنده را بررسی کنید.';
  if (/timeout|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|fetch failed/i.test(text)) return 'ارتباط با سرویس پیامک برقرار نشد؛ شبکهٔ میزبان را بررسی کنید.';
  return message || 'ارسال پیامک ممکن نشد.';
}
