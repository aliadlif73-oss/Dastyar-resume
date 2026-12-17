/**
 * «ایمیل و رمز مدیر را گم کردم» — the last resort when nobody can sign in
 * anymore and there is no admin inside the product to help.
 *
 * It edits the SAME store the server uses (DATA_DIR on disk, or STORAGE_URL
 * when STORAGE_DRIVER=remote) and prints a one-time temporary password.
 *
 *   npm run admin:reset -- --list
 *   npm run admin:reset -- --email boss@company.ir
 *   npm run admin:reset -- --email boss@company.ir --no-2fa
 *   npm run admin:reset -- --email boss@company.ir --data-dir /var/hovida/data
 *
 * What it changes, in this order:
 *   1. the password of that ONE account (scrypt, same as sign-in),
 *   2. every other session of that account (a stolen session dies with the
 *      reset; the tool itself prints a fresh password, not a session),
 *   3. the account is re-enabled if it had been disabled,
 *   4. `--no-2fa` only when asked: the second factor is removed, because a lost
 *      phone would otherwise keep the account locked after a new password,
 *   5. the workspace is un-suspended if it had been suspended — a suspended
 *      workspace refuses every sign-in, so a password reset alone would look
 *      like «the tool did nothing»,
 *   6. a line goes into the platform audit log (`recovery.password_reset`) so
 *      the reset is visible in /admin afterwards — this is not a silent bypass.
 *
 * It deliberately does NOT sign up, promote or invent accounts: `--email` must
 * match an account that already exists. `--list` prints addresses so that the
 * right one can be chosen without guessing.
 *
 * Run it with the server STOPPED. The running server keeps its own copy in
 * memory and the next save would overwrite this file; the tool refuses to run
 * when it finds a live server on the same DATA_DIR (unless --force).
 */
import fs from 'fs';
import path from 'path';
import { DATA_DIR, FsStorage, setStorage, storage } from '../server/storage';
import { hashPassword, passwordProblem } from '../server/auth';
import * as db from '../server/db';

interface Args {
  email?: string;
  list: boolean;
  noTwoFactor: boolean;
  enable: boolean;
  unSuspend: boolean;
  dataDir?: string;
  force: boolean;
  password?: string;
}

const argv = process.argv.slice(2);

function usage(code = 0): never {
  const text = `هویدا — بازنشانی رمز مدیر سامانه / workspace owner

  npx tsx scripts/reset-admin.ts --list
  npx tsx scripts/reset-admin.ts --email <address> [--no-2fa] [--password <new>]
                                [--data-dir <path>] [--force]

  --list          فهرست حساب‌ها و نقش‌ها (بدون رمز)
  --email <a>     همان حسابی که رمز/ایمیلش گم شده
  --no-2fa        ورود دومرحله‌ای را از این حساب بردار (وقتی گوشی هم گم شده)
  --password <p>  رمز دلخواه؛ بدون آن یک رمز موقت ساخته و چاپ می‌شود
  --data-dir <p>  اگر سرور با DATA_DIR دیگری اجرا می‌شود
  --force         حتی اگر سرور در حال اجرا باشد (خطر از دست رفتن تغییر)

  اول سرور را متوقف کنید، بعد این را اجرا کنید، بعد سرور را دوباره بالا بیاورید.
`;
  (code === 0 ? console.log : console.error)(text);
  process.exit(code);
}

function parseArgs(): Args {
  const out: Args = { list: false, noTwoFactor: false, enable: true, unSuspend: true, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) usage(1);
      i++;
      return v;
    };
    if (a === '--list' || a === '-l') out.list = true;
    else if (a === '--email' || a === '-e') out.email = next().trim().toLowerCase();
    else if (a === '--password' || a === '-p') out.password = next();
    else if (a === '--data-dir') out.dataDir = path.resolve(next());
    else if (a === '--no-2fa') out.noTwoFactor = true;
    else if (a === '--force') out.force = true;
    else if (a === '--help' || a === '-h') usage(0);
    else {
      console.error(`آرگومان ناشناس: ${a}`);
      usage(1);
    }
  }
  return out;
}

/** A password an operator can read aloud once, and change after signing in. */
function tempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars = Array.from({ length: 10 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}-${Math.floor(10 + Math.random() * 89)}`;
}

/**
 * The server keeps no pid file, so there is nothing reliable to check. The one
 * concrete signal is a snapshot temp file (`hovida-store.json.<pid>.<n>.tmp`)
 * that a save left behind — it means a process was writing here moments ago.
 * It stays a warning: a false positive must never block a real recovery.
 */
function activeServerHint(dataDir: string): string | null {
  try {
    const leftovers = fs.readdirSync(dataDir).filter((f) => /^hovida-store\.json\.\d+\.\d+\.tmp$/.test(f));
    if (leftovers.length > 0) return `فایل موقت ذخیره‌سازی در ${dataDir} دیده شد (${leftovers[0]}) — احتمالاً سرور در حال اجراست.`;
  } catch {
    /* a missing directory is reported later, in plain words */
  }
  return null;
}

async function run() {
  const args = parseArgs();
  if (!args.list && !args.email) usage(1);

  const driver = (process.env.STORAGE_DRIVER || 'fs').trim().toLowerCase();
  if (driver === 'remote') {
    console.error(
      'این ابزار فقط روی ذخیره‌سازی دیسکی کار می‌کند. برای STORAGE_DRIVER=remote (R2) باید فایل\n' +
        'hovida-store.json را از باکت بگیرید، با همین اسکریپت روی یک کپی محلی بازنشانی کنید و دوباره\n' +
        'بارگذاری کنید. مسیر باکت در docs/DEPLOY-CLOUDFLARE.md آمده است.'
    );
    process.exit(2);
  }
  // DATA_DIR is read at import time, so --data-dir has to swap the driver
  // itself; setting process.env here would silently do nothing.
  const dataDir = args.dataDir ?? DATA_DIR;
  setStorage(new FsStorage(dataDir));
  if (!fs.existsSync(dataDir)) {
    console.error(`پوشهٔ داده پیدا نشد: ${dataDir}\nاگر سرور با DATA_DIR دیگری اجرا می‌شود، --data-dir بدهید.`);
    process.exit(2);
  }
  const hint = activeServerHint(dataDir);
  if (hint && !args.force) {
    console.error(`${hint}\nاول سرور را متوقف کنید (یا اگر مطمئنید، --force بدهید).`);
    process.exit(2);
  }

  await db.initStore();
  const users = db.allUsers();

  if (args.list) {
    console.log(`ذخیره‌سازی: ${dataDir}`);
    console.log(`${users.length} حساب:\n`);
    for (const u of users.sort((a, b) => a.email.localeCompare(b.email))) {
      const org = db.getOrg(u.orgId);
      const admin = u.platformAdmin ? ' · مدیر سامانه' : '';
      const off = u.disabled ? ' · غیرفعال' : '';
      const twofa = u.twoFactor?.enabledAtISO ? ' · دومرحله‌ای' : '';
      const susp = org?.suspended ? ' · فضای کاری تعلیق‌شده' : '';
      console.log(`  ${u.email}  —  ${u.name} (${roleFa(u.role)})${admin}${off}${twofa}${susp}`);
      console.log(`      فضای کاری: ${org?.name ?? '—'}${org?.isDemo ? ' (نمایشی)' : ''}`);
    }
    console.log('\nبرای بازنشانی: npx tsx scripts/reset-admin.ts --email <همان ایمیل>');
    return;
  }

  const email = args.email!;
  const target = db.findUserByEmail(email);
  if (!target) {
    console.error(`حسابی با این ایمیل نیست: ${email}\nبرای دیدن فهرست: npx tsx scripts/reset-admin.ts --list`);
    process.exit(3);
  }

  const org = db.getOrg(target.orgId);
  if (org?.isDemo) {
    console.error('این حساب نمایشی است و ۲۴ ساعته پاک می‌شود؛ بازنشانی رمزش معنا ندارد.');
    process.exit(3);
  }

  const password = args.password ?? tempPassword();
  const problem = passwordProblem(password);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  db.updateUser(target.id, { passwordHash: await hashPassword(password) });
  const closedSessions = db.sessionsOfUser(target.id).length;
  db.deleteSessionsOfUser(target.id);
  if (target.disabled) db.updateUser(target.id, { disabled: false });
  if (args.noTwoFactor) db.setTwoFactor(target.id, null);
  if (org?.suspended) db.setOrgSuspended(org.id, false, null);
  db.appendAudit({
    actorId: null,
    actorName: 'بازنشانی از خط فرمان (scripts/reset-admin.ts)',
    action: 'recovery.password_reset',
    target: target.email,
    detail: [
      'رمز از خط فرمان بازنشانی شد',
      closedSessions ? `${closedSessions} نشست بسته شد` : null,
      target.disabled ? 'حساب دوباره فعال شد' : null,
      args.noTwoFactor ? 'ورود دومرحله‌ای برداشته شد' : null,
      org?.suspended ? 'تعلیق فضای کاری برداشته شد' : null,
    ]
      .filter(Boolean)
      .join('، '),
    ip: null,
  });
  await db.flushSave(15_000);

  console.log('──────────────────────────────────────────────────────────────');
  console.log('  بازنشانی انجام شد / done');
  console.log(`  حساب:            ${target.email}  (${roleFa(target.role)})`);
  console.log(`  فضای کاری:       ${org?.name ?? '—'}`);
  console.log(`  رمز موقت:        ${password}`);
  console.log(`  نشست‌های بسته‌شده: ${closedSessions}`);
  if (args.noTwoFactor) console.log('  ورود دومرحله‌ای:  برداشته شد (بعد از ورود دوباره روشنش کنید)');
  if (target.disabled) console.log('  حساب غیرفعال:     دوباره فعال شد');
  if (org?.suspended) console.log('  تعلیق:            برداشته شد');
  console.log('──────────────────────────────────────────────────────────────');
  console.log('سرور را دوباره بالا بیاورید و با همین رمز وارد شوید، سپس از');
  console.log('«تنظیمات › پروفایل» رمز را عوض کنید. این کار در گزارش پنل مدیریت');
  console.log('با عنوان recovery.password_reset ثبت شد.');
}

function roleFa(role: string): string {
  return role === 'owner' ? 'مالک' : role === 'admin' ? 'مدیر' : 'عضو';
}

run().catch((err) => {
  console.error('بازنشانی نشد:', err?.message || err);
  process.exit(1);
});
