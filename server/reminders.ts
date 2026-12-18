/**
 * «یادآوری مصاحبه» — one day before the interview, from the workspace's own
 * mailbox, to the candidate (and the interviewers).
 *
 * Rules that matter:
 *   • only interviews that are still `scheduled` and not yet reminded;
 *   • only when the workspace really has a mailbox (no fake success);
 *   • record accepted recipients individually and retry only recipients who failed;
 *   • send separate messages so recipients do not see each other's addresses;
 *   • a failure is logged per interview and never blocks the others.
 *
 * The runner is called by a timer in server.ts and can be triggered by hand from
 * the admin panel / a cron job (`POST /api/interviews/reminders`).
 */
import * as db from './db';
import { friendlySmtpError, isEmailConfigured, sendMail } from './mailer';
import { formatJalaliDate, toPersianDigits } from '../src/utils/jalali';
import { jalaliAndTehranTime, tehranJalaliOf } from './tehran-time';
import { mailBrandOf } from './mail-brand';

const inFlight = new Set<string>();

export interface ReminderOutcome {
  /** How many interviews fall inside the window right now. */
  due: number;
  sent: number;
  /** Interviews skipped with a reason (no mailbox, no address, no notes…). */
  skipped: Array<{ interviewId: string; reason: string }>;
  failed: Array<{ interviewId: string; error: string }>;
  /** ISO instant the run happened. */
  atISO: string;
}

/** Hours before the interview when the reminder goes out (env override). */
export function reminderHours(): number {
  const n = Number(process.env.INTERVIEW_REMINDER_HOURS);
  return Number.isFinite(n) && n > 0 ? Math.min(24 * 7, Math.round(n)) : 24;
}

/** Set `INTERVIEW_REMINDERS=off` to stop the automatic timer. */
export function remindersEnabled(): boolean {
  return !/^(off|0|false|no)$/i.test(String(process.env.INTERVIEW_REMINDERS || '').trim());
}

function bodyFor(row: db.InterviewRecordRow, organizer: string, isCandidate: boolean): string {
  const when = jalaliAndTehranTime(row.startsAtISO);
  const jalali = tehranJalaliOf(new Date(row.startsAtISO));
  const lines = [
    isCandidate ? `${row.candidateName} عزیز،` : 'همکار گرامی،',
    '',
    `یادآوری می‌کنیم جلسهٔ «${row.title}» ${formatJalaliDate(jalali, true)} ساعت ${toPersianDigits(when.time)} به وقت تهران برگزار می‌شود.`,
    '',
    `فرصت شغلی: ${row.jobTitle}`,
    ...(!isCandidate ? [`کارجو: ${row.candidateName}`] : []),
  ];
  if (row.location) lines.push(`محل برگزاری: ${row.location}`);
  if (row.meetLink) lines.push(`لینک جلسهٔ آنلاین: ${row.meetLink}`);
  if (row.interviewerNames.length) lines.push(`مصاحبه‌کننده‌ها: ${row.interviewerNames.join('، ')}`);
  if (row.notes) lines.push('', `توضیح: ${row.notes}`);
  if (isCandidate) lines.push('', 'اگر این زمان برای شما مناسب نیست، همین ایمیل را پاسخ دهید تا زمان دیگری هماهنگ کنیم.');
  lines.push('', organizer);
  return lines.join('\n');
}

/**
 * Sends every reminder that is due now. Safe to call often: it is idempotent
 * through `reminderSentAtISO` on the interview.
 */
export async function sendInterviewReminders(now = new Date(), orgId?: string): Promise<ReminderOutcome> {
  const atISO = now.toISOString();
  const hours = reminderHours();
  const untilISO = new Date(now.getTime() + hours * 3600_000).toISOString();
  // A manual run is always scoped to the caller's workspace; only the timer
  // (no orgId) sweeps every workspace.
  const rows = db
    .listInterviewsForReminder(atISO, untilISO)
    .filter((row) => !orgId || row.orgId === orgId);
  const outcome: ReminderOutcome = { due: rows.length, sent: 0, skipped: [], failed: [], atISO };

  for (const row of rows) {
    if (inFlight.has(row.id)) {
      outcome.skipped.push({ interviewId: row.id, reason: 'یادآوری هم‌اکنون در حال ارسال است' });
      continue;
    }
    const candidate = row.candidateEmail?.trim().toLowerCase();
    if (!candidate) {
      outcome.skipped.push({ interviewId: row.id, reason: 'کارجو ایمیل ندارد' });
      continue;
    }
    const recipients = Array.from(
      new Set([candidate, ...(row.interviewerEmails || [])].map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))
    );
    const accepted = new Set(row.reminderAcceptedTo || []);
    const errors: string[] = [];
    let blocked = false;
    inFlight.add(row.id);
    try {
      for (const recipient of recipients) {
        if (accepted.has(recipient)) continue;
        const latest = db.getInterview(row.orgId, row.id);
        if (!latest || latest.status !== 'scheduled') {
          outcome.skipped.push({ interviewId: row.id, reason: 'مصاحبه دیگر فعال نیست' });
          blocked = true;
          break;
        }
        // Consent can change between SMTP calls. Never keep sending the remainder
        // using credentials captured before the workspace disconnected.
        const effective = db.resolveOrgSecrets(row.orgId);
        if (!isEmailConfigured(effective) || !effective.email) {
          outcome.skipped.push({ interviewId: row.id, reason: 'صندوق ایمیل این فضای کاری وصل نیست' });
          blocked = true;
          break;
        }
        const sender = effective.email;
        const organizer = sender.fromName || sender.fromAddress;
        try {
          const result = await sendMail(sender, {
            to: recipient,
            subject: `یادآوری مصاحبه — ${row.title}`,
            text: bodyFor(row, organizer, recipient === candidate),
            brand: mailBrandOf(db.getOrg(row.orgId)),
          });
          if (!result.accepted.some((address) => address.toLowerCase() === recipient)) {
            throw new Error('سرور ایمیل پذیرش گیرنده را تأیید نکرد.');
          }
          accepted.add(recipient);
          const current = db.getInterview(row.orgId, row.id);
          if (current) db.saveInterview({ ...current, reminderAcceptedTo: [...accepted] });
        } catch (err) {
          errors.push(friendlySmtpError(err));
        }
      }
      if (errors.length) {
        outcome.failed.push({ interviewId: row.id, error: `${errors.length} گیرنده تأیید نشد: ${errors[0]}` });
      }
      const current = db.getInterview(row.orgId, row.id);
      if (!blocked && !errors.length && current?.status === 'scheduled' && recipients.every((address) => accepted.has(address))) {
        db.saveInterview({ ...current, reminderSentAtISO: atISO });
        db.logActivity(row.orgId, null, 'interview.reminder', `سرور ایمیل یادآوری مصاحبهٔ «${row.candidateName}» را پذیرفت`, { jobId: row.jobId });
        outcome.sent += 1;
      }
    } finally {
      inFlight.delete(row.id);
    }
  }
  return outcome;
}

/** Called by the server timer; never throws into the timer. */
export async function runRemindersQuietly(): Promise<void> {
  try {
    const result = await sendInterviewReminders();
    if (result.sent || result.failed.length) {
      console.log(`[reminders] due=${result.due} sent=${result.sent} failed=${result.failed.length} skipped=${result.skipped.length}`);
    }
  } catch (err: any) {
    console.error('[reminders] run failed:', err?.message || err);
  }
}
