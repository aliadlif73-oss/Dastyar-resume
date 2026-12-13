/**
 * «مدیریت عملکرد» — cycles that end in a conversation, not a score floating alone.
 *
 * Three panes, because there are three readers:
 *   • **mine** — a review I wrote or one written about me, with the one action
 *     that is mine (write, send, acknowledge, object);
 *   • **cycles** — what is open, who is late, and who is in it (admin);
 *   • **templates** — the rubric every cycle reuses, written once.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, FileSignature, ListChecks, Plus, Send, Trash2, Users } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import {
  Button,
  Callout,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  ErrorState,
  Modal,
  Select,
  Skeleton,
  Stat,
  TextArea,
  TextInput,
  toast,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useCan } from '../lib/auth';
import { toPersianDigits } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useTitle } from '../lib/useTitle';
import {
  CYCLE_STATUS_LABEL,
  REVIEW_STATUS_LABEL,
  type ReviewAnswer,
  type ReviewCriterion,
  type ReviewCycle,
  type ReviewCycleStatus,
  type ReviewSheet,
  type ReviewTemplate,
} from '../types/performance';

const STATUS_TONE: Record<ReviewSheet['status'], 'brand' | 'warning' | 'neutral'> = {
  draft: 'neutral',
  submitted: 'warning',
  acknowledged: 'brand',
};

export default function Performance() {
  useTitle('مدیریت عملکرد');
  const canAdmin = useCan('admin');
  const overview = useAsync(() => api.performance.overview(), []);
  const [tab, setTab] = useState<'mine' | 'cycles' | 'templates'>('mine');
  const [openSheet, setOpenSheet] = useState<string | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [peopleFor, setPeopleFor] = useState<ReviewCycle | null>(null);
  const [detailFor, setDetailFor] = useState<string | null>(null);

  const data = overview.data;

  return (
    <div className="max-w-[1080px]">
      <PageHeader
        breadcrumb={[{ label: 'تیم', to: '/app/onboarding' }, { label: 'مدیریت عملکرد' }]}
        title="مدیریت عملکرد"
        subtitle="ارزیابی با معیار نوشته‌شده، شواهد واقعی، و امضای هر دو طرف — نمرهٔ بی‌دلیل نداریم."
        actions={
          canAdmin ? (
            <div className="flex gap-2">
              <Button variant="secondary" icon={ListChecks} onClick={() => setTemplateOpen(true)}>
                قالب ارزیابی
              </Button>
              <Button icon={Plus} onClick={() => setCycleOpen(true)}>
                دورهٔ ارزیابی
              </Button>
            </div>
          ) : undefined
        }
      />

      {data && (
        <div className="grid gap-3 sm:grid-cols-3 mb-4">
          <Stat icon={FileSignature} label="در انتظار اقدام من" value={toPersianDigits(data.mine.filter((s) => s.canEdit || s.canAcknowledge).length)} note="نوشتن یا امضا" tone="brand" />
          <Stat icon={ClipboardList} label="دوره‌های در جریان" value={toPersianDigits(data.cycles.filter((c) => c.status === 'open').length)} note={`${toPersianDigits(data.cycles.length)} دوره در کل`} />
          <Stat icon={CheckCircle2} label="امضاشده" value={toPersianDigits(data.mine.filter((s) => s.status === 'acknowledged').length)} note="از طرف هر دو نفر" />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 mb-4">
        {(
          [
            ['mine', 'ارزیابی‌های من'],
            ['cycles', 'دوره‌ها'],
            ['templates', 'قالب‌ها'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`text-[12px] px-3 py-1.5 rounded-full border transition-colors ${
              tab === id ? 'border-brand bg-brand-tint text-brand-stronger font-bold' : 'border-line-2 text-ink-3 hover:border-line-strong'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {overview.error && <ErrorState message={overview.error} onRetry={overview.reload} />}
      {!data && !overview.error && <Skeleton className="h-56" />}

      {data && tab === 'mine' && (
        <>
          {data.mine.length === 0 ? (
            <Card>
              <EmptyState
                icon={FileSignature}
                title="ارزیابی‌ای برای شما نیست"
                description="وقتی مدیری ارزیابی‌ای بنویسد یا خودتان ارزیاب کسی باشید، همین‌جا می‌آید — با شواهد و با امکان نوشتن نظر خودتان."
              />
            </Card>
          ) : (
            <div className="flex flex-col gap-2">
              {data.mine.map((sheet) => (
                <Card key={sheet.id} className="cursor-pointer hover:border-line-strong" >
                  <div className="flex flex-wrap items-start justify-between gap-2" onClick={() => setOpenSheet(sheet.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenSheet(sheet.id)}>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-bold text-ink">
                        {sheet.reviewerId === sheet.subjectId ? sheet.subjectName : `${sheet.subjectName} — ارزیاب: ${sheet.reviewerName}`}
                      </p>
                      <p className="text-[11.5px] text-ink-3 mt-0.5">
                        {sheet.cycleName} · {sheet.templateName}
                        {sheet.acknowledgedAtJalali ? ` · امضا ${sheet.acknowledgedAtJalali}` : sheet.submittedAtJalali ? ` · فرستاده ${sheet.submittedAtJalali}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {sheet.score !== null && <span className="text-[13px] font-bold text-ink hv-num">{toPersianDigits(sheet.score)}</span>}
                      <Chip tone={STATUS_TONE[sheet.status]}>{REVIEW_STATUS_LABEL[sheet.status]}</Chip>
                      {sheet.canAcknowledge && <Chip tone="warning">منتظر شما</Chip>}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {data && tab === 'cycles' && (
        <div className="flex flex-col gap-2">
          {data.cycles.length === 0 ? (
            <Card>
              <EmptyState
                icon={ClipboardList}
                title="دوره‌ای ساخته نشده است"
                description={canAdmin ? 'اول یک قالب با معیارها بسازید، بعد دوره را باز کنید و افراد را اضافه کنید.' : 'دوره‌های ارزیابی را مدیر فضای کاری می‌سازد.'}
                action={canAdmin ? <Button icon={Plus} onClick={() => setCycleOpen(true)}>دورهٔ ارزیابی</Button> : undefined}
              />
            </Card>
          ) : (
            data.cycles.map((cycle) => (
              <Card key={cycle.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold text-ink">{cycle.name}</p>
                    <p className="text-[11.5px] text-ink-3 mt-0.5">
                      {cycle.templateName} · {cycle.periodLabel || 'بدون برچسب دوره'}
                      {cycle.dueJalali ? ` · مهلت ${cycle.dueJalali}` : ''}
                    </p>
                    <p className="text-[11.5px] text-ink-3 mt-1">
                      {toPersianDigits(cycle.counts.people)} نفر، {toPersianDigits(cycle.counts.draft)} در حال نوشتن،{' '}
                      {toPersianDigits(cycle.counts.submitted)} فرستاده‌شده، {toPersianDigits(cycle.counts.acknowledged)} امضاشده
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Chip tone={cycle.status === 'open' ? 'brand' : cycle.status === 'closed' ? 'neutral' : 'outline'}>{CYCLE_STATUS_LABEL[cycle.status]}</Chip>
                  </div>
                </div>
                {canAdmin && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    <Button size="sm" variant="secondary" onClick={() => setDetailFor(cycle.id)}>
                      افراد و پیشرفت
                    </Button>
                    <Button size="sm" icon={Users} onClick={() => setPeopleFor(cycle)}>
                      افزودن افراد
                    </Button>
                    <Select
                      compact
                      aria-label="وضعیت دوره"
                      value={cycle.status}
                      onChange={(e) =>
                        void api.performance
                          .updateCycle(cycle.id, { status: e.target.value as ReviewCycleStatus })
                          .then(() => {
                            overview.reload();
                            toast('وضعیت دوره تغییر کرد.');
                          })
                          .catch((err: any) => toast(err instanceof ApiError ? err.message : 'تغییر وضعیت ممکن نشد.', 'error'))
                      }
                      options={(Object.keys(CYCLE_STATUS_LABEL) as ReviewCycleStatus[]).map((s) => ({ value: s, label: CYCLE_STATUS_LABEL[s] }))}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-low-ink"
                      icon={Trash2}
                      onClick={() =>
                        void api.performance
                          .removeCycle(cycle.id)
                          .then(() => overview.reload())
                          .catch((err: any) => toast(err instanceof ApiError ? err.message : 'حذف ممکن نشد.', 'error'))
                      }
                    >
                      حذف
                    </Button>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {data && tab === 'templates' && (
        <div className="flex flex-col gap-2">
          {data.templates.length === 0 ? (
            <Card>
              <EmptyState
                icon={ListChecks}
                title="قالبی نوشته نشده است"
                description="قالب، معیارهایی است که هر دوره تکرار می‌شود — بدون قالب، نمره‌ای هم وجود ندارد."
                action={canAdmin ? <Button icon={ListChecks} onClick={() => setTemplateOpen(true)}>قالب ارزیابی</Button> : undefined}
              />
            </Card>
          ) : (
            data.templates.map((tpl) => (
              <Card key={tpl.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-[14px] font-bold text-ink">{tpl.name}</p>
                  <Chip tone="outline">{toPersianDigits(tpl.criteria.length)} معیار</Chip>
                </div>
                <ul className="mt-2 flex flex-col gap-1">
                  {tpl.criteria.map((c) => (
                    <li key={c.id} className="text-[12px] text-ink-2">
                      <span className="font-medium text-ink">{c.title}</span>
                      {c.type === 'scale' ? ` — نمرهٔ ۱ تا ${toPersianDigits(c.max)}` : c.type === 'choice' ? ` — ${c.options.join(' / ')}` : ' — پاسخ تشریحی'}
                      {c.hint ? <span className="text-ink-4"> · {c.hint}</span> : null}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-ink-4 mt-2">
                  ساختهٔ {tpl.createdByName} · در {toPersianDigits(tpl.usedIn)} دوره استفاده شده
                </p>
              </Card>
            ))
          )}
        </div>
      )}

      <SheetModal id={openSheet} onClose={() => setOpenSheet(null)} onChanged={overview.reload} />
      <TemplateModal
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        onSaved={() => {
          setTemplateOpen(false);
          overview.reload();
        }}
      />
      <CycleModal
        open={cycleOpen}
        templates={data?.templates || []}
        onClose={() => setCycleOpen(false)}
        onSaved={() => {
          setCycleOpen(false);
          overview.reload();
        }}
      />
      <p className="text-[11px] text-ink-4 mt-4 leading-relaxed">
        نمره فقط از معیارهای نوشته‌شده می‌آید و هر دو طرف امضا می‌کنند؛ اعتراض کارمند پاک نمی‌شود.{' '}
        <span dir="ltr" className="font-mono">docs/PERFORMANCE.md</span>
      </p>

      {detailFor && <CycleDetail cycleId={detailFor} onClose={() => setDetailFor(null)} onChanged={overview.reload} />}
      <PeopleModal
        cycle={peopleFor}
        people={data?.people || []}
        onClose={() => setPeopleFor(null)}
        onSaved={() => {
          setPeopleFor(null);
          overview.reload();
        }}
      />
    </div>
  );
}

/** Everyone in a cycle, with their status and the one action an admin has. */
function CycleDetail({ cycleId, onClose, onChanged }: { cycleId: string; onClose: () => void; onChanged: () => void }) {
  const q = useAsync(() => api.performance.cycle(cycleId), [cycleId]);
  const cycle = q.data?.cycle || null;
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (id: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(id);
    try {
      await fn();
      toast(message);
      q.reload();
      onChanged();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'انجام این کار ممکن نشد.', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open onClose={onClose} title={cycle ? `افراد دورهٔ «${cycle.name}»` : 'افراد دوره'} size="lg" footer={null}>
      {!q.data && !q.error && <Skeleton className="h-40" />}
      {q.error && <ErrorState message={q.error} onRetry={q.reload} />}
      {q.data && (
        <div className="flex flex-col gap-3">
          {cycle && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
              <Chip tone={cycle.status === 'open' ? 'brand' : cycle.status === 'closed' ? 'neutral' : 'outline'}>{CYCLE_STATUS_LABEL[cycle.status]}</Chip>
              <span>{cycle.templateName}</span>
              {cycle.dueJalali && <span>· مهلت {cycle.dueJalali}</span>}
            </div>
          )}
          {cycle?.status === 'draft' && (
            <Callout tone="info">
              این دوره هنوز «در جریان» نیست: برگه‌ها ساخته شده‌اند، ولی کسی نمی‌تواند بفرستد. اول همهٔ افراد را اضافه کنید، بعد دوره را باز کنید.
              <div className="mt-2">
                <Button size="sm" onClick={() => void act('open', () => api.performance.updateCycle(cycleId, { status: 'open' }), 'دوره در جریان شد.')} loading={busy === 'open'}>
                  شروع دوره
                </Button>
              </div>
            </Callout>
          )}
          {q.data.sheets.length === 0 ? (
            <p className="text-[12.5px] text-ink-3">هنوز کسی به این دوره اضافه نشده است.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-ink-3 text-right">
                    <th className="py-1.5 font-semibold">فرد</th>
                    <th className="py-1.5 font-semibold">ارزیاب</th>
                    <th className="py-1.5 font-semibold">وضعیت</th>
                    <th className="py-1.5 font-semibold">نمره</th>
                    <th className="py-1.5 font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {q.data.sheets.map((s) => (
                    <tr key={s.id} className="border-t border-line-2">
                      <td className="py-1.5 text-ink font-medium">{s.subjectName}</td>
                      <td className="py-1.5 text-ink-2">{s.reviewerName}</td>
                      <td className="py-1.5">
                        <Chip tone={STATUS_TONE[s.status]}>{REVIEW_STATUS_LABEL[s.status]}</Chip>
                      </td>
                      <td className="py-1.5 text-ink hv-num">{s.score === null ? '—' : toPersianDigits(s.score)}</td>
                      <td className="py-1.5 text-left">
                        {s.status === 'draft' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-low-ink"
                            icon={Trash2}
                            loading={busy === s.id}
                            onClick={() => void act(s.id, () => api.performance.removeSheet(s.id), 'برگهٔ پیش‌نویس حذف شد.')}
                          >
                            حذف
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-ink-4 leading-relaxed">
            حذف فقط برای برگهٔ پیش‌نویس ممکن است؛ ارزیابی فرستاده‌شده سابقهٔ گفت‌وگوست و پاک نمی‌شود.
          </p>
        </div>
      )}
    </Modal>
  );
}

/** The sheet itself: rubric, evidence, the reviewer's narrative, the employee's answer. */
function SheetModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const q = useAsync(() => (id ? api.performance.sheet(id) : Promise.resolve(null)), [id]);
  const sheet = q.data?.sheet || null;
  const [answers, setAnswers] = useState<Record<string, ReviewAnswer>>({});
  const [strengths, setStrengths] = useState('');
  const [improvements, setImprovements] = useState('');
  const [ackNote, setAckNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sheet) return;
    const map: Record<string, ReviewAnswer> = {};
    for (const a of sheet.answers) map[a.criterionId] = a;
    setAnswers(map);
    setStrengths(sheet.strengths);
    setImprovements(sheet.improvements);
    setAckNote(sheet.ackNote);
  }, [sheet?.id, sheet?.updatedAtISO]);

  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await fn();
      toast(message);
      q.reload();
      onChanged();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'انجام این کار ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(
      () =>
        api.performance.saveSheet(sheet!.id, {
          answers: Object.values(answers),
          strengths,
          improvements,
        }),
      'پیش‌نویس ذخیره شد.'
    );

  return (
    <Modal open={Boolean(id)} onClose={onClose} title={sheet ? `ارزیابی ${sheet.subjectName}` : 'ارزیابی'} size="lg" footer={null}>
      {!sheet && !q.error && <Skeleton className="h-64" />}
      {q.error && <ErrorState message={q.error} onRetry={q.reload} />}
      {sheet && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={STATUS_TONE[sheet.status]}>{REVIEW_STATUS_LABEL[sheet.status]}</Chip>
            <span className="text-[12px] text-ink-3">
              {sheet.cycleName} · ارزیاب: {sheet.reviewerName}
              {sheet.score !== null ? ` · نمرهٔ وزنی ${toPersianDigits(sheet.score)}` : ''}
            </span>
          </div>

          <div className="rounded-control border border-line-2 bg-canvas p-3">
            <p className="text-[12px] font-semibold text-ink-2 mb-1">شواهد موجود در همین فضای کاری</p>
            <ul className="text-[11.5px] text-ink-2 flex flex-col gap-0.5">
              <li>
                دوره‌های آموزشی: {sheet.evidence.training.length ? sheet.evidence.training.map((t) => `${t.title}${t.completedAtJalali ? ` (${t.completedAtJalali})` : ''}`).join('، ') : 'ثبت‌شده‌ای نیست'}
              </li>
              <li>
                تحویل پس از استخدام: {sheet.evidence.onboarding ? `${toPersianDigits(sheet.evidence.onboarding.done)} از ${toPersianDigits(sheet.evidence.onboarding.total)} کار انجام شده` : 'برای این فرد ثبت نشده'}
              </li>
              <li>سابقه: {sheet.evidence.tenureMonths !== null ? `${toPersianDigits(sheet.evidence.tenureMonths)} ماه` : 'نامشخص'}</li>
            </ul>
            {sheet.evidence.roleDoc ? (
              <div className="mt-2 border-t border-line-2 pt-2">
                <p className="text-[11.5px] text-ink-3">
                  «۹۰ روز اول» نوشته‌شده برای سمت {sheet.evidence.roleDoc.jobTitle}
                  {sheet.evidence.roleDoc.versionN ? `، نسخهٔ ${toPersianDigits(sheet.evidence.roleDoc.versionN)}` : ''}
                  {sheet.evidence.roleDoc.reportsTo ? `، گزارش به ${sheet.evidence.roleDoc.reportsTo}` : ''}:
                </p>
                {sheet.evidence.roleDoc.success90 ? (
                  <p className="text-[11.5px] text-ink-2 mt-1 whitespace-pre-wrap leading-relaxed">{sheet.evidence.roleDoc.success90}</p>
                ) : (
                  <p className="text-[11.5px] text-ink-4 mt-1">این سند «۹۰ روز اول» ندارد؛ فقط خط گزارش‌دهی نوشته شده است.</p>
                )}
                {sheet.evidence.daysSinceStart !== null && (
                  <p className="text-[11px] text-ink-4 mt-1">
                    {sheet.evidence.daysSinceStart < 90
                      ? `${toPersianDigits(90 - sheet.evidence.daysSinceStart)} روز از پنجرهٔ ۹۰ روز باقی است.`
                      : `${toPersianDigits(sheet.evidence.daysSinceStart)} روز از شروع کار گذشته است.`}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-ink-4 mt-2 border-t border-line-2 pt-2 leading-relaxed">
                این فرد از طریق HOVIDA استخدام نشده یا سند شغلی آگهی‌اش «۹۰ روز اول» ندارد؛ پس وعده‌ای برای نشان دادن نیست — چیزی هم حدس زده نمی‌شود.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {sheet.criteria.map((c) => {
              const answer = answers[c.id] || { criterionId: c.id, value: null, note: '' };
              const set = (next: Partial<ReviewAnswer>) =>
                setAnswers((m) => ({ ...m, [c.id]: { ...answer, ...next } }));
              return (
                <div key={c.id} className="rounded-control border border-line-2 p-3">
                  <p className="text-[12.5px] font-semibold text-ink">{c.title}</p>
                  {c.hint && <p className="text-[11px] text-ink-4 mt-0.5">{c.hint}</p>}
                  <div className="mt-2">
                    {c.type === 'scale' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {Array.from({ length: c.max }, (_, i) => i + 1).map((n) => (
                          <button
                            key={n}
                            disabled={!sheet.canEdit}
                            onClick={() => set({ value: n })}
                            aria-pressed={Number(answer.value) === n}
                            className={`w-8 h-8 rounded-full text-[12px] font-bold border transition-colors hv-num ${
                              Number(answer.value) === n ? 'bg-brand-strong border-brand-strong text-white' : 'border-line-2 text-ink-2 hover:border-line-strong'
                            } disabled:cursor-not-allowed`}
                          >
                            {toPersianDigits(n)}
                          </button>
                        ))}
                      </div>
                    )}
                    {c.type === 'choice' && (
                      <Select
                        value={String(answer.value ?? '')}
                        disabled={!sheet.canEdit}
                        onChange={(e) => set({ value: e.target.value })}
                        options={[{ value: '', label: 'انتخاب کنید…' }, ...c.options.map((o) => ({ value: o, label: o }))]}
                      />
                    )}
                    {c.type === 'text' && (
                      <TextArea value={String(answer.value ?? '')} disabled={!sheet.canEdit} onChange={(e) => set({ value: e.target.value })} rows={2} maxLength={2000} />
                    )}
                  </div>
                  {c.type === 'scale' && (
                    <TextInput
                      className="mt-2"
                      placeholder={Number(answer.value) > 0 && Number(answer.value) < c.max ? 'دلیل این نمره (برای کمتر از سقف الزامی است)' : 'شاهد یا توضیح (اختیاری)'}
                      value={answer.note}
                      disabled={!sheet.canEdit}
                      onChange={(e) => set({ note: e.target.value })}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <TextArea label="نقاط قوت" value={strengths} onChange={(e) => setStrengths(e.target.value)} rows={3} maxLength={2000} disabled={!sheet.canEdit} />
          <TextArea label="زمینهٔ بهبود" value={improvements} onChange={(e) => setImprovements(e.target.value)} rows={3} maxLength={2000} disabled={!sheet.canEdit} />

          {sheet.canEdit && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line-2 pt-3">
              <Button variant="secondary" onClick={() => void save()} loading={busy}>
                ذخیرهٔ پیش‌نویس
              </Button>
              <Button icon={Send} loading={busy} onClick={() => void run(() => api.performance.submitSheet(sheet.id), 'ارزیابی برای کارمند فرستاده شد.')}>
                فرستادن برای کارمند
              </Button>
            </div>
          )}

          {sheet.status !== 'draft' && (
            <div className="rounded-control border border-line-2 bg-canvas p-3">
              <p className="text-[12px] font-semibold text-ink-2 mb-1">
                {sheet.status === 'acknowledged' ? 'پاسخ کارمند' : 'در انتظار دیدن و امضای کارمند'}
              </p>
              {sheet.status === 'acknowledged' ? (
                <>
                  <p className="text-[11px] text-ink-4">{sheet.acknowledgedAtJalali}</p>
                  {sheet.ackNote ? <p className="text-[12px] text-ink-2 mt-1 whitespace-pre-wrap leading-relaxed">{sheet.ackNote}</p> : <p className="text-[12px] text-ink-3 mt-1">بدون یادداشت؛ فقط امضا شده است.</p>}
                </>
              ) : (
                <p className="text-[12px] text-ink-3">کارمند هنوز این ارزیابی را ندیده است؛ امضا یا نظر او در همین کادر ثبت می‌شود.</p>
              )}
            </div>
          )}

          {!sheet.canAcknowledge && sheet.status === 'submitted' && (
            <Callout tone="warning" icon={AlertTriangle}>
              این دوره بسته شده است؛ امضا پس از بستن دوره ثبت نمی‌شود. متن ارزیابی برای شما خواندنی می‌ماند — برای پیگیری با
              مدیر منابع انسانی صحبت کنید.
            </Callout>
          )}

          {sheet.canAcknowledge && (
            <div className="border-t border-line-2 pt-3 flex flex-col gap-2">
              <Callout tone="info" icon={AlertTriangle}>
                این ارزیابی دربارهٔ شماست. اگر جایی موافق نیستید، همین‌جا بنویسید؛ متن شما کنار متن ارزیاب می‌ماند و پاک نمی‌شود.
              </Callout>
              <TextArea label="نظر شما (اختیاری)" value={ackNote} onChange={(e) => setAckNote(e.target.value)} rows={3} maxLength={1500} />
              <div className="flex justify-end">
                <Button
                  icon={CheckCircle2}
                  loading={busy}
                  onClick={() => void run(() => api.performance.acknowledgeSheet(sheet.id, ackNote), ackNote.trim() ? 'نظر شما ثبت شد.' : 'ارزیابی امضا شد.')}
                >
                  {ackNote.trim() ? 'ثبت نظر' : 'دیده‌ام و امضا می‌کنم'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function TemplateModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [criteria, setCriteria] = useState<ReviewCriterion[]>([
    { id: 'c1', title: 'کیفیت کار', hint: '', type: 'scale', max: 5, options: [], weight: 1 },
  ]);
  const [busy, setBusy] = useState(false);

  const patch = (id: string, next: Partial<ReviewCriterion>) => setCriteria((list) => list.map((c) => (c.id === id ? { ...c, ...next } : c)));

  const save = async () => {
    setBusy(true);
    try {
      await api.performance.createTemplate({ name, note, criteria });
      toast('قالب ذخیره شد.');
      setName('');
      setNote('');
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'ذخیره ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="قالب ارزیابی"
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            ذخیره
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <TextInput label="نام قالب" value={name} onChange={(e) => setName(e.target.value)} placeholder="ارزیابی سالانهٔ فنی" />
        <TextArea label="توضیح (اختیاری)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={600} />
        <p className="text-[12px] font-semibold text-ink-2">معیارها</p>
        {criteria.map((c, i) => (
          <div key={c.id} className="rounded-control border border-line-2 p-3 flex flex-col gap-2">
            <div className="flex items-end gap-2">
              <TextInput label={`معیار ${toPersianDigits(i + 1)}`} value={c.title} onChange={(e) => patch(c.id, { title: e.target.value })} wrapperClassName="flex-1" />
              <Select
                label="نوع"
                value={c.type}
                onChange={(e) => patch(c.id, { type: e.target.value as ReviewCriterion['type'] })}
                options={[
                  { value: 'scale', label: 'نمره' },
                  { value: 'text', label: 'تشریحی' },
                  { value: 'choice', label: 'انتخابی' },
                ]}
                wrapperClassName="w-28"
              />
              <Button variant="ghost" size="sm" icon={Trash2} onClick={() => setCriteria((list) => list.filter((x) => x.id !== c.id))} disabled={criteria.length === 1}>
                حذف
              </Button>
            </div>
            <TextInput label="راهنمای ارزیاب (اختیاری)" value={c.hint} onChange={(e) => patch(c.id, { hint: e.target.value })} placeholder="«خوب» چه شکلی است" />
            {c.type === 'choice' && (
              <TextInput label="گزینه‌ها (با کاما)" value={c.options.join(', ')} onChange={(e) => patch(c.id, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
            )}
            {c.type === 'scale' && (
              <TextInput
                label="سقف نمره (۲ تا ۱۰)"
                value={String(c.max)}
                latin
                inputMode="numeric"
                onChange={(e) => patch(c.id, { max: Math.min(10, Math.max(2, Number(e.target.value.replace(/[^\d]/g, '')) || 5)) })}
                wrapperClassName="w-32"
              />
            )}
          </div>
        ))}
        {criteria.length < 12 && (
          <div>
            <Button
              size="sm"
              variant="secondary"
              icon={Plus}
              onClick={() => setCriteria((list) => [...list, { id: `c${list.length + 1}-${Date.now()}`, title: '', hint: '', type: 'scale', max: 5, options: [], weight: 1 }])}
            >
              افزودن معیار
            </Button>
          </div>
        )}
        <p className="text-[11px] text-ink-4 leading-relaxed">نمرهٔ کلی، میانگین وزنی همین معیارهاست؛ فرم بدون معیار نمره هم ندارد.</p>
      </div>
    </Modal>
  );
}

function CycleModal({
  open,
  templates,
  onClose,
  onSaved,
}: {
  open: boolean;
  templates: ReviewTemplate[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [period, setPeriod] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.performance.createCycle({ name, templateId, periodLabel: period, dueJalali: due || undefined, status: 'draft' });
      toast('دوره ساخته شد؛ حالا افراد را اضافه کنید و آن را «در جریان» بگذارید.');
      setName('');
      setPeriod('');
      setDue('');
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'ساخت دوره ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="دورهٔ ارزیابی تازه"
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!templates.length}>
            ساخت
          </Button>
        </div>
      }
    >
      {!templates.length && <Callout tone="warning" className="mb-3">اول یک قالب ارزیابی بسازید؛ دوره بدون معیار ساخته نمی‌شود.</Callout>}
      <div className="flex flex-col gap-3">
        <TextInput label="نام دوره" value={name} onChange={(e) => setName(e.target.value)} placeholder="ارزیابی پاییز ۱۴۰۵" />
        <Select
          label="قالب"
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          options={[{ value: '', label: 'انتخاب کنید…' }, ...templates.map((t) => ({ value: t.id, label: `${t.name} (${toPersianDigits(t.criteria.length)} معیار)` }))]}
        />
        <div className="grid sm:grid-cols-2 gap-3">
          <TextInput label="برچسب دوره (اختیاری)" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="مهر تا آذر ۱۴۰۵" />
          <TextInput label="مهلت (شمسی)" value={due} onChange={(e) => setDue(e.target.value)} placeholder="۱۴۰۵/۰۹/۳۰" latin />
        </div>
      </div>
    </Modal>
  );
}

function PeopleModal({
  cycle,
  people,
  onClose,
  onSaved,
}: {
  cycle: ReviewCycle | null;
  people: { kind: 'hire' | 'member'; id: string; name: string; subtitle: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [reviewer, setReviewer] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!cycle) return;
    const chosen = people
      .filter((p) => picked.includes(`${p.kind}:${p.id}`))
      .map((p) => ({ kind: p.kind, id: p.id, ...(reviewer ? { reviewerKind: 'member' as const, reviewerId: reviewer } : {}) }));
    if (!chosen.length) {
      toast('دست‌کم یک نفر را انتخاب کنید.', 'error');
      return;
    }
    setBusy(true);
    try {
      const r = await api.performance.addPeople(cycle.id, chosen);
      toast(`${toPersianDigits(r.added)} نفر اضافه شدند.`);
      setPicked([]);
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'افزودن افراد ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(cycle)}
      onClose={onClose}
      title={`افراد دورهٔ «${cycle?.name || ''}»`}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            افزودن
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Select
          label="ارزیاب (برای همهٔ افراد انتخاب‌شده)"
          hint="اگر خالی بماند، خودتان ارزیاب هستید. کسی نمی‌تواند ارزیاب خودش باشد؛ اگر خودتان را انتخاب کرده‌اید، همکار دیگری را به‌عنوان ارزیاب بگذارید."
          value={reviewer}
          onChange={(e) => setReviewer(e.target.value)}
          options={[
            { value: '', label: 'خودم (مدیر/منابع انسانی)' },
            ...people.filter((p) => p.kind === 'member').map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
        <div className="max-h-64 overflow-y-auto hv-scroll rounded-control border border-line-2 divide-y divide-line-2">
          {people.map((p) => {
            const key = `${p.kind}:${p.id}`;
            return (
              <label key={key} className="flex items-center gap-2 px-3 py-2 text-[12.5px] cursor-pointer hover:bg-canvas">
                <input type="checkbox" checked={picked.includes(key)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, key] : l.filter((k) => k !== key)))} />
                <span className="text-ink font-medium">{p.name}</span>
                <span className="text-ink-4 mr-auto text-[11px]">{p.subtitle}</span>
              </label>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
