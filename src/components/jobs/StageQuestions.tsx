/**
 * «سؤال‌های هر مصاحبه» — one editor, one column per interview stage.
 *
 * The stage is the unit, not the role: the first interview and the final one ask
 * different things, and an interviewer who opens this the morning of the call
 * should see exactly the questions for the stage they are running — in the order
 * HR wrote them, with the note on what a strong answer sounds like.
 *
 * Both writing and reading live here. Reading is allowed for anyone who can open
 * the opening; the server decides that, not the component.
 */
import { useState } from 'react';
import { ChevronDown, ClipboardList, Copy, ListChecks, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button, Callout, Card, CardHeader, Chip, Select, Skeleton, TextArea, TextInput, toast } from '../ui';
import { api, ApiError } from '../../lib/api';
import { toPersianDigits } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import type { StageQuestion, StageQuestionBank, StageQuestionInput } from '../../types/screening';
import type { InterviewKit } from '../../types/interview-kit';

type OwnQuestion = NonNullable<InterviewKit['ownQuestions']>[number];

export function StageQuestionsPanel({ jobId }: { jobId: string }) {
  const q = useAsync(() => api.jobs.questions.list(jobId), [jobId]);
  const [bank, setBank] = useState<StageQuestionBank | null>(null);
  const data = bank || q.data?.bank || null;
  const [stageId, setStageId] = useState<string>('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<StageQuestionInput>({ stageId: '', text: '', listen: '', red: '', minutes: 5 });
  const [busy, setBusy] = useState(false);

  const stage = stageId || data?.stages[0]?.id || '';
  const questions = (data?.questions || []).filter((x) => x.stageId === stage);
  const totals = data?.totals.find((t) => t.stageId === stage);

  const apply = (next: StageQuestionBank) => {
    setBank(next);
    q.reload();
  };

  const run = async (fn: () => Promise<StageQuestionBank | void>, message?: string) => {
    setBusy(true);
    try {
      const next = await fn();
      if (next) apply(next);
      if (message) toast(message);
      return true;
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'این کار ممکن نشد.', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!stage) return;
    if (draft.text.trim().length < 8) {
      toast('متن سؤال باید دست‌کم ۸ نویسه باشد.', 'error');
      return;
    }
    const ok = await run(
      () => api.jobs.questions.add(jobId, { ...draft, stageId: stage, minutes: draft.minutes || 5 }).then((r) => r.bank),
      'سؤال اضافه شد.'
    );
    if (ok) {
      setDraft({ stageId: '', text: '', listen: '', red: '', minutes: 5 });
      setAdding(false);
    }
  };

  const importKit = async () => {
    if (!stage) return;
    setBusy(true);
    try {
      const r = await api.jobs.questions.importKit(jobId, stage);
      apply(r.bank);
      toast(r.added ? `${toPersianDigits(r.added)} سؤال از کیت پیشنهادی اضافه شد؛ متنشان را ویرایش کنید.` : 'همهٔ سؤال‌های کیت پیشنهادی از قبل در این مرحله هست.', r.added ? 'success' : 'info');
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'برداشتن از کیت ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        icon={ClipboardList}
        title="سؤال‌های هر مصاحبه"
        subtitle="برای هر مرحله، سؤال‌هایی که واقعاً می‌پرسید — با یادداشت «چه چیزی را بشنویم». کیت تولیدشده پیشنهاد است؛ این متنِ شماست."
        action={
          <Button size="sm" variant="secondary" icon={Sparkles} loading={busy} onClick={() => void importKit()} disabled={!stage}>
            برداشتن از کیت پیشنهادی
          </Button>
        }
      />

      {q.error && !bank && <Callout tone="warning">{q.error}</Callout>}
      {!data && !q.error && <Skeleton className="h-32" />}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Select
              compact
              aria-label="مرحلهٔ مصاحبه"
              value={stage}
              onChange={(e) => setStageId(e.target.value)}
              options={data.stages.map((s) => ({ value: s.id, label: s.name }))}
            />
            {totals && (
              <span className="text-[11.5px] text-ink-3">
                {toPersianDigits(totals.count)} سؤال · حدود {toPersianDigits(totals.minutes)} دقیقه
              </span>
            )}
            <Button size="sm" icon={Plus} className="mr-auto" onClick={() => setAdding((a) => !a)}>
              سؤال تازه
            </Button>
          </div>

          {adding && (
            <div className="rounded-control border border-line-2 bg-canvas p-3 mb-3 flex flex-col gap-2">
              <TextArea
                label="متن سؤال"
                rows={2}
                maxLength={400}
                autoFocus
                value={draft.text}
                onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
                placeholder="یک تصمیم فنی را بگویید که بعداً پشیمان شدید؛ چه چیزی را از دست دادید؟"
              />
              <div className="grid sm:grid-cols-2 gap-2">
                <TextInput label="پاسخ قوی چه دارد" optional value={draft.listen || ''} onChange={(e) => setDraft((d) => ({ ...d, listen: e.target.value }))} placeholder="مثال مشخص، نقش خودش، پیامد" />
                <TextInput label="علامت هشدار" optional value={draft.red || ''} onChange={(e) => setDraft((d) => ({ ...d, red: e.target.value }))} placeholder="کلی‌گویی، نسبت دادن همه‌چیز به دیگران" />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <TextInput
                  label="دقیقه"
                  latin
                  inputMode="numeric"
                  value={String(draft.minutes ?? 5)}
                  onChange={(e) => setDraft((d) => ({ ...d, minutes: Number(e.target.value.replace(/[^\d]/g, '')) || 5 }))}
                />
                <Select
                  label="معیار مرتبط (اختیاری)"
                  value={draft.criterionId || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, criterionId: e.target.value || null }))}
                  options={[{ value: '', label: 'بدون معیار مشخص' }, ...data.criteria.map((c) => ({ value: c.id, label: c.title }))]}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                  انصراف
                </Button>
                <Button size="sm" loading={busy} onClick={() => void saveDraft()}>
                  افزودن
                </Button>
              </div>
            </div>
          )}

          {questions.length === 0 ? (
            <div className="rounded-control border border-dashed border-line-2 p-4 text-center">
              <p className="text-[12.5px] text-ink-3 leading-relaxed">
                برای این مرحله سؤالی نوشته نشده است. می‌توانید از کیت پیشنهادی شروع کنید و متن را به زبان خودتان بازنویسی کنید.
              </p>
            </div>
          ) : (
            <ol className="flex flex-col gap-2">
              {questions.map((item, i) => (
                <QuestionRow
                  key={item.id}
                  index={i}
                  item={item}
                  criteria={data.criteria}
                  busy={busy}
                  onSave={(patch) => run(() => api.jobs.questions.update(jobId, item.id, patch).then((r) => r.bank), 'ذخیره شد.')}
                  onRemove={() =>
                    run(
                      () => api.jobs.questions.remove(jobId, item.id).then((r) => r.bank),
                      'سؤال حذف شد.'
                    )
                  }
                />
              ))}
            </ol>
          )}

          <p className="text-[11px] text-ink-4 mt-3 leading-relaxed">
            این سؤال‌ها در «کیت مصاحبه» همان آگهی هم دیده می‌شوند، کنار سؤال‌های پیشنهادی. پاسخ‌ها را مصاحبه‌گر در فرم بازخورد می‌نویسد؛ هیچ نمره‌ای خودکار ساخته نمی‌شود.
          </p>
        </>
      )}
    </Card>
  );
}

function QuestionRow({
  index,
  item,
  criteria,
  busy,
  onSave,
  onRemove,
}: {
  index: number;
  item: StageQuestion;
  criteria: StageQuestionBank['criteria'];
  busy: boolean;
  onSave: (patch: Partial<StageQuestionInput>) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(item.text);
  const [listen, setListen] = useState(item.listen);
  const [red, setRed] = useState(item.red);
  const [minutes, setMinutes] = useState(item.minutes);
  const [criterionId, setCriterionId] = useState(item.criterionId || '');
  const [confirming, setConfirming] = useState(false);

  const dirty = text !== item.text || listen !== item.listen || red !== item.red || minutes !== item.minutes || (criterionId || null) !== (item.criterionId || null);

  return (
    <li className={`rounded-control border p-3 ${item.enabled ? 'border-line-2' : 'border-line-2 bg-canvas opacity-70'}`}>
      <div className="flex items-start gap-2">
        <span className="w-6 h-6 rounded-full bg-brand-tint text-brand-strong text-[11px] font-bold flex items-center justify-center shrink-0 hv-num">
          {toPersianDigits(index + 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] text-ink leading-relaxed">{item.text}</p>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <span className="text-[11px] text-ink-4">{toPersianDigits(item.minutes)} دقیقه</span>
            {item.criterionId && criteria.find((c) => c.id === item.criterionId) && (
              <Chip tone="outline">{criteria.find((c) => c.id === item.criterionId)!.title}</Chip>
            )}
            {!item.enabled && <Chip tone="neutral">خاموش</Chip>}
            {item.createdByName && <span className="text-[11px] text-ink-4">نوشتهٔ {item.createdByName}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            className="text-[11.5px] text-ink-3 hover:text-ink px-1.5 py-1 rounded"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            title="ویرایش"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-2 pl-8 flex flex-col gap-2">
          <TextArea label="متن سؤال" rows={2} maxLength={400} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="grid sm:grid-cols-2 gap-2">
            <TextInput label="پاسخ قوی چه دارد" optional value={listen} onChange={(e) => setListen(e.target.value)} />
            <TextInput label="علامت هشدار" optional value={red} onChange={(e) => setRed(e.target.value)} />
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            <TextInput label="دقیقه" latin inputMode="numeric" value={String(minutes)} onChange={(e) => setMinutes(Number(e.target.value.replace(/[^\d]/g, '')) || 5)} />
            <Select
              label="معیار مرتبط"
              value={criterionId}
              onChange={(e) => setCriterionId(e.target.value)}
              options={[{ value: '', label: 'بدون معیار مشخص' }, ...criteria.map((c) => ({ value: c.id, label: c.title }))]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              loading={busy}
              disabled={!dirty}
              onClick={() => {
                void onSave({ text, listen, red, minutes, criterionId: criterionId || null }).then((ok) => ok && setOpen(false));
              }}
            >
              ذخیره
            </Button>
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void onSave({ enabled: !item.enabled })}>
              {item.enabled ? 'موقتاً خاموش کن' : 'روشن کن'}
            </Button>
            <Button size="sm" variant="ghost" icon={Copy} onClick={() => void navigator.clipboard?.writeText(item.text).then(() => toast('متن سؤال کپی شد.'))}>
              کپی
            </Button>
            <div className="mr-auto">
              {confirming ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11.5px] text-low-ink">حذف شود؟</span>
                  <Button size="sm" variant="ghost" className="text-low-ink" loading={busy} onClick={() => void onRemove()}>
                    بله
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                    نه
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="ghost" className="text-low-ink" icon={Trash2} onClick={() => setConfirming(true)}>
                  حذف
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

/** A read-only list for the interview kit page: what to ask, in order. */
export function OwnQuestionsList({ items }: { items: OwnQuestion[] }) {
  if (!items.length) return null;
  const byStage = new Map<string, OwnQuestion[]>();
  for (const item of items) {
    const list = byStage.get(item.stageName) || [];
    list.push(item);
    byStage.set(item.stageName, list);
  }
  return (
    <div className="flex flex-col gap-3">
      {Array.from(byStage.entries()).map(([stageName, list]) => (
        <div key={stageName}>
          <p className="text-[12px] font-semibold text-ink-2 mb-1.5 flex items-center gap-1.5">
            <ListChecks className="w-3.5 h-3.5" /> {stageName}
          </p>
          <ol className="flex flex-col gap-1.5">
            {list.map((item, i) => (
              <li key={item.id} className="rounded-control border border-line-2 p-2.5">
                <p className="text-[12.5px] text-ink leading-relaxed">
                  <span className="text-ink-4 hv-num">{toPersianDigits(i + 1)}. </span>
                  {item.text}
                </p>
                {item.listen && (
                  <p className="text-[11px] text-ink-3 mt-1 leading-relaxed">
                    <span className="font-semibold text-ink-2">بشنوید: </span>
                    {item.listen}
                  </p>
                )}
                {item.red && (
                  <p className="text-[11px] text-review-ink mt-0.5 leading-relaxed">
                    <span className="font-semibold">هشدار: </span>
                    {item.red}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}
