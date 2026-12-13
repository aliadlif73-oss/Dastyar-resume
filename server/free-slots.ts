/**
 * «تایم خالی برای مصاحبه» — when can the people we need actually sit down?
 *
 * HOVIDA already knows every interview it booked, so the most common conflict —
 * the same interviewer in two rooms at 11:00 — is avoidable with data it has.
 * This module answers one question for a chosen day: which clock times fit a
 * given length between the working hours, while nobody on the panel is busy and
 * the candidate is not already booked.
 *
 * What it deliberately does *not* do:
 *   • it does not read anyone's private calendar (no Google free/busy without an
 *     explicit connection, and nothing is written to a calendar by looking);
 *   • it does not "find the perfect time" behind HR's back — it offers slots, a
 *     human picks one, and the booking itself is the existing interview form.
 *
 * Everything is Tehran time: the workspace schedules in Tehran, and a slot
 * printed as «۱۰:۳۰» must mean 10:30 in Tehran whatever the reader's browser says.
 */
import type { InterviewRecordRow } from './db';
import { jalaliAndTehranTime, tehranIsoFromJalali } from './tehran-time';

export interface BusyRow {
  id: string;
  startsAtISO: string;
  durationMin: number;
  interviewerIds: string[];
  candidateEmail: string | null;
  jobTitle: string;
  candidateName: string;
  title: string;
}

export interface SlotSuggestion {
  /** «۱۰:۳۰» — Tehran. */
  time: string;
  /** ISO instant, so the client never re-does timezone arithmetic. */
  startsAtISO: string;
  endsAtISO: string;
  /** Interviewers who are free at this time (all of them, or the slot is not offered). */
  freeInterviewerIds: string[];
  /** Interviewers who are busy — kept so the UI can explain why a time is missing. */
  busyInterviewerIds: string[];
  /** True when the candidate already has an interview that overlaps. */
  candidateBusy: boolean;
}

export interface FreeSlotQuery {
  /** Jalali day, e.g. «۱۴۰۵/۰۸/۱۲». */
  dateJalali: string;
  durationMin: number;
  /** Member ids that must all be free. Empty = any time inside working hours. */
  interviewerIds: string[];
  candidateEmail?: string | null;
  /** «HH:MM» in Tehran. Defaults keep interviews inside a normal working day. */
  from?: string;
  to?: string;
  /** Minutes between offered slots; 15 by default. */
  stepMin?: number;
  /** Ignore interviews ending before "now" when the day is today. */
  now?: Date;
  limit?: number;
}

const MIN = 60_000;

/** «۱۰:۳۰» or «10:30» → «HH:MM» — Persian digits are what a Persian keyboard emits. */
export function parseClock(raw: unknown): { h: number; m: number } | null {
  const s = String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return { h, m };
}

/** «۱۴۰۵/۰۸/۱۲» with either digit set, into the three numbers. */
export function parseJalali(raw: unknown): { y: number; m: number; d: number } | null {
  const s = String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/-/g, '/')
    .trim();
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

const clockString = (c: { h: number; m: number }) => `${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}`;

/**
 * The instant of «date at clock» in Tehran. Delegated to `tehran-time` so the
 * finder and the booking form can never disagree about when 10:30 is.
 */
export function tehranInstant(dateJalali: string, clock: string): string | null {
  if (!parseJalali(dateJalali) || !parseClock(clock)) return null;
  return tehranIsoFromJalali(dateJalali, clockString(parseClock(clock)!));
}

/** «۱۰:۳۰» in Tehran for an instant — what the panel and the candidate both read. */
export function tehranClock(iso: string): string {
  return jalaliAndTehranTime(iso).time;
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;

/**
 * The suggestion list. A slot is offered only when **every** chosen interviewer
 * is free and the candidate has nothing overlapping; slots where only some are
 * free are returned too, marked, so the UI can say «این زمان برای یک نفر آزاد
 * نیست» rather than silently hiding it.
 */
export function suggestSlots(query: FreeSlotQuery, busy: BusyRow[]): SlotSuggestion[] {
  const durationMin = Math.max(15, Math.min(480, Math.round(query.durationMin || 45)));
  const step = Math.max(5, Math.min(60, Math.round(query.stepMin || 15)));
  const from = parseClock(query.from || '09:00') || { h: 9, m: 0 };
  const to = parseClock(query.to || '18:00') || { h: 18, m: 0 };
  const fromISO = tehranInstant(query.dateJalali, `${String(from.h).padStart(2, '0')}:${String(from.m).padStart(2, '0')}`);
  const toISO = tehranInstant(query.dateJalali, `${String(to.h).padStart(2, '0')}:${String(to.m).padStart(2, '0')}`);
  if (!fromISO || !toISO) return [];

  const windowStart = new Date(fromISO).getTime();
  const windowEnd = new Date(toISO).getTime();
  const now = (query.now || new Date()).getTime();
  // A window that ends before it starts is a mistake, not «no free time»: the
  // answer would be an empty list that reads as a fully booked day.
  if (toISO <= fromISO) return [];
  const interviewerIds = Array.from(new Set(query.interviewerIds.filter(Boolean)));
  const candidateEmail = (query.candidateEmail || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(96, query.limit || 48));

  const out: SlotSuggestion[] = [];
  for (let start = windowStart; start + durationMin * MIN <= windowEnd && out.length < limit; start += step * MIN) {
    // A slot that already ended is noise; a slot starting a minute ago is not
    // offered either — the interviewer would arrive late by definition.
    if (start < now) continue;
    const end = start + durationMin * MIN;
    const busyIds = new Set<string>();
    let candidateBusy = false;
    for (const row of busy) {
      const rowStart = new Date(row.startsAtISO).getTime();
      if (!Number.isFinite(rowStart)) continue;
      const rowEnd = rowStart + Math.max(5, row.durationMin) * MIN;
      if (!overlaps(start, end, rowStart, rowEnd)) continue;
      for (const id of row.interviewerIds || []) if (interviewerIds.includes(id)) busyIds.add(id);
      if (candidateEmail && row.candidateEmail && row.candidateEmail.toLowerCase() === candidateEmail) candidateBusy = true;
    }
    out.push({
      time: tehranClock(new Date(start).toISOString()),
      startsAtISO: new Date(start).toISOString(),
      endsAtISO: new Date(end).toISOString(),
      freeInterviewerIds: interviewerIds.filter((id) => !busyIds.has(id)),
      busyInterviewerIds: Array.from(busyIds),
      candidateBusy,
    });
  }
  return out;
}

/** Map a stored interview to the shape the finder needs. */
export function busyRowOf(row: InterviewRecordRow): BusyRow {
  return {
    id: row.id,
    startsAtISO: row.startsAtISO,
    durationMin: row.durationMin,
    interviewerIds: row.interviewerIds || [],
    candidateEmail: row.candidateEmail || null,
    jobTitle: row.jobTitle,
    candidateName: row.candidateName,
    title: row.title,
  };
}
