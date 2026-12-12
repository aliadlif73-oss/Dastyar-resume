/**
 * «تایم خالی» — a row of times that actually fit, under the date and panel.
 *
 * The recruiter still types a time if they want to; this only removes the
 * arithmetic. A time where one interviewer is already in another room is shown
 * disabled with that person's name, not silently dropped — «چرا ۱۰:۳۰ نیست؟» is
 * a question the UI should answer on the spot.
 */
import { useState } from 'react';
import { Clock3, RefreshCw } from 'lucide-react';
import { Button, Skeleton } from '../ui';
import { api } from '../../lib/api';
import { toPersianDigits } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';

export function FreeSlotPicker({
  date,
  durationMin,
  interviewerIds,
  candidateEmail,
  value,
  onPick,
}: {
  date: string;
  durationMin: number;
  interviewerIds: string[];
  candidateEmail?: string;
  value: string;
  onPick: (time: string) => void;
}) {
  const key = [date, durationMin, [...interviewerIds].sort().join('|'), candidateEmail || ''].join('#');
  const q = useAsync(
    () =>
      date.trim()
        ? api.interviews.freeSlots({ date, durationMin, interviewerIds, candidateEmail: candidateEmail || null })
        : Promise.resolve(null),
    [key]
  );

  const [allowBusy, setAllowBusy] = useState(false);
  const data = q.data;

  return (
    <div className="rounded-control border border-line-2 bg-canvas p-3">
      <div className="flex items-center gap-2 mb-2">
        <Clock3 className="w-3.5 h-3.5 text-ink-3" />
        <p className="text-[12px] font-semibold text-ink-2">زمان‌های خالی همین روز</p>
        <Button
          size="sm"
          variant="ghost"
          icon={RefreshCw}
          className="mr-auto"
          loading={q.loading}
          onClick={() => q.reload()}
          aria-label="تازه‌سازی زمان‌های خالی"
        >
          تازه‌سازی
        </Button>
      </div>

      {!date.trim() && <p className="text-[11.5px] text-ink-4">اول تاریخ را بنویسید.</p>}
      {date.trim() && q.error && <p className="text-[11.5px] text-low-ink">{q.error}</p>}
      {date.trim() && !data && !q.error && <Skeleton className="h-8" />}

      {data && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {data.slots.length === 0 && (
              <p className="text-[11.5px] text-ink-3 leading-relaxed">
                در این روز بین ۹ تا ۱۸ زمانی با این مدت پیدا نشد؛ روز دیگری را ببینید یا مدت جلسه را کمتر کنید.
              </p>
            )}
            {data.slots.map((slot) => {
              const blocked = slot.busyInterviewerIds.length > 0 && !allowBusy;
              const active = value === slot.time;
              const conflict = slot.busyInterviewerIds.length > 0;
              return (
                <button
                  key={slot.time}
                  type="button"
                  disabled={blocked}
                  aria-pressed={active}
                  onClick={() => onPick(slot.time)}
                  title={conflict ? `این زمان برای ${toPersianDigits(slot.busyInterviewerIds.length)} نفر از مصاحبه‌گرها پر است` : 'انتخاب این زمان'}
                  className={`h-8 px-2.5 rounded-full border text-[12px] font-semibold transition-colors hv-num ${
                    active
                      ? 'bg-brand-strong border-brand-strong text-white'
                      : blocked
                        ? 'bg-surface border-line-2 text-ink-4 line-through cursor-not-allowed'
                        : 'bg-surface border-line text-ink-2 hover:border-line-strong'
                  }`}
                >
                  {toPersianDigits(slot.time)}
                  {conflict && <span className="mr-1 text-[10px] font-normal">پر</span>}
                  {!blocked && slot.candidateBusy && <span className="mr-1 text-[10px] font-normal">کارجو هم‌زمان</span>}
                </button>
              );
            })}
          </div>

          {data.busy.length > 0 && (
            <p className="text-[11px] text-ink-4 mt-2 leading-relaxed">
              برنامهٔ این روز: {data.busy.map((b) => `${toPersianDigits(b.time)} ${b.title}`).join('؛ ')}
            </p>
          )}
          <p className="text-[11px] text-ink-4 mt-1.5 leading-relaxed">{data.note}</p>
          {data.slots.some((s) => s.busyInterviewerIds.length > 0) && (
            <button
              type="button"
              aria-pressed={allowBusy}
              className="text-[11px] text-ink-3 mt-1.5 hover:underline"
              onClick={() => setAllowBusy((v) => !v)}
            >
              {allowBusy ? 'فقط زمان‌های آزاد را نشان بده' : 'زمان‌های پر را هم نشان بده (با تداخل)'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
