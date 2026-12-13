/**
 * «آموزش و توسعه» — the catalogue, who is enrolled, and my own progress.
 *
 * The page answers three questions and nothing else:
 *   • what do we teach? (the workspace's own catalogue — no bundled library)
 *   • who is on which course, and who is late? (computed from the due date)
 *   • what is mine? (a member only ever needs this tab)
 */
import { useMemo, useState } from 'react';
import { BookOpenCheck, CheckCircle2, Clock3, GraduationCap, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import {
  Button,
  Callout,
  Card,
  CardHeader,
  Chip,
  ConfirmDialog,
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
import { useAuth, useCan } from '../lib/auth';
import { toPersianDigits } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useTitle } from '../lib/useTitle';
import {
  TRAINING_FORMAT_LABEL,
  TRAINING_LEVEL_LABEL,
  TRAINING_STATUS_LABEL,
  type TrainingAssignmentStatus,
  type TrainingCourse,
  type TrainingCourseInput,
  type TrainingFormat,
  type TrainingLevel,
} from '../types/learning';

const TONE: Record<TrainingAssignmentStatus, 'brand' | 'warning' | 'neutral' | 'outline'> = {
  assigned: 'outline',
  in_progress: 'warning',
  completed: 'brand',
  dropped: 'neutral',
};

export default function Training() {
  useTitle('آموزش و توسعه');
  const canAdmin = useCan('admin');
  const auth = useAuth();
  const myId = auth.user?.id || '';
  const overview = useAsync(() => api.training.overview(), []);
  const [tab, setTab] = useState<'courses' | 'people' | 'mine'>('courses');
  const [courseOpen, setCourseOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingCourse | null>(null);
  const [assignFor, setAssignFor] = useState<TrainingCourse | null>(null);
  const [toDelete, setToDelete] = useState<TrainingCourse | null>(null);
  const [busy, setBusy] = useState(false);

  const data = overview.data;
  const counts = data?.counts;

  const setStatus = async (id: string, status: TrainingAssignmentStatus) => {
    setBusy(true);
    try {
      await api.training.setStatus(id, status);
      overview.reload();
      toast(`وضعیت به «${TRAINING_STATUS_LABEL[status]}» تغییر کرد.`);
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'تغییر وضعیت ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1080px]">
      <PageHeader
        breadcrumb={[{ label: 'تیم', to: '/app/onboarding' }, { label: 'آموزش و توسعه' }]}
        title="آموزش و توسعه"
        subtitle="دوره‌ها، کسانی که باید بگذرانند، و سابقهٔ واقعی — همان چیزی که بعد از استخدام اتفاق می‌افتد."
        actions={
          canAdmin ? (
            <Button
              icon={Plus}
              onClick={() => {
                setEditing(null);
                setCourseOpen(true);
              }}
            >
              دورهٔ تازه
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-4">
        <Stat icon={GraduationCap} label="دوره‌ها" value={toPersianDigits(counts?.activeCourses ?? 0)} note={counts?.courses ? `${toPersianDigits(counts.courses)} با بایگانی` : 'هنوز دوره‌ای نیست'} tone="brand" />
        <Stat icon={Users} label="ثبت‌نام‌ها" value={toPersianDigits((counts?.assigned ?? 0) + (counts?.inProgress ?? 0))} note="در انتظار شروع یا در حال یادگیری" />
        <Stat icon={CheckCircle2} label="تمام‌شده" value={toPersianDigits(counts?.completed ?? 0)} note="با تأیید خودِ فرد یا منابع انسانی" />
        <Stat icon={Clock3} label="گذشته از مهلت" value={toPersianDigits(counts?.overdue ?? 0)} note={counts?.overdue ? 'مهلت را بازنگری کنید' : 'همه در زمان خودشان'} tone={counts?.overdue ? 'review' : 'neutral'} />
      </div>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {(
          [
            ['courses', 'کاتالوگ دوره‌ها'],
            ['people', 'ثبت‌نام و پیشرفت'],
            ['mine', 'دوره‌های من'],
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

      {data && tab === 'courses' && (
        <>
          {data.courses.length === 0 ? (
            <Card>
              <EmptyState
                icon={BookOpenCheck}
                title="هنوز دوره‌ای ثبت نشده است"
                description="این کاتالوگ فقط چیزی را دارد که خودتان بنویسید؛ کتابخانهٔ آماده‌ای وجود ندارد. اولین دوره را با عنوان، مدت و نتیجه‌ای که انتظار دارید بسازید."
                action={
                  canAdmin ? (
                    <Button
                      icon={Plus}
                      onClick={() => {
                        setEditing(null);
                        setCourseOpen(true);
                      }}
                    >
                      دورهٔ تازه
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.courses.map((course) => (
                <Card key={course.id} className={course.archived ? 'opacity-70' : ''}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold text-ink">{course.title}</p>
                      <p className="text-[11.5px] text-ink-3 mt-0.5">
                        {TRAINING_FORMAT_LABEL[course.format]} · {TRAINING_LEVEL_LABEL[course.level]}
                        {course.hours ? `، ${toPersianDigits(course.hours)} ساعت` : ''}
                        {course.provider ? ` · ${course.provider}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {course.archived && <Chip tone="neutral">بایگانی</Chip>}
                      {course.required && <Chip tone="warning">الزامی</Chip>}
                    </div>
                  </div>

                  {course.outcomes && <p className="text-[12px] text-ink-2 leading-relaxed mt-2 whitespace-pre-wrap">{course.outcomes}</p>}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-[11.5px] text-ink-3">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" /> {toPersianDigits(course.assignedCount)} نفر ثبت‌نام
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> {toPersianDigits(course.completedCount)} تمام‌شده
                    </span>
                    {course.link && (
                      <a href={course.link} target="_blank" rel="noreferrer" className="text-brand-stronger hover:underline">
                        نشانی دوره
                      </a>
                    )}
                  </div>

                  <div className="h-1.5 rounded-full bg-line-2 mt-2 overflow-hidden">
                    <div className="h-full bg-brand" style={{ width: `${Math.max(2, course.progress)}%` }} />
                  </div>

                  {canAdmin ? (
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <Button size="sm" icon={UserPlus} onClick={() => setAssignFor(course)}>
                        ثبت‌نام افراد
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditing(course);
                          setCourseOpen(true);
                        }}
                      >
                        ویرایش
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void api.training.archive(course.id, !course.archived).then(() => overview.reload())}>
                        {course.archived ? 'از بایگانی' : 'بایگانی'}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-low-ink" icon={Trash2} onClick={() => setToDelete(course)} aria-label="حذف دوره">
                        حذف
                      </Button>
                    </div>
                  ) : null}
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {data && tab === 'people' && (
        <Card padded={false}>
          <div className="p-4">
            <CardHeader
              title="چه کسی، چه دوره‌ای"
              subtitle="وضعیت را همان کسی که یاد می‌گیرد (یا منابع انسانی، با ثبت نام) تغییر می‌دهد؛ تیک خودکار وجود ندارد."
              icon={Users}
            />
          </div>
          {data.assignments.length === 0 ? (
            <div className="p-4 pt-0">
              <p className="text-[12px] text-ink-3">هنوز کسی در دوره‌ای ثبت‌نام نشده است.</p>
            </div>
          ) : (
            <div className="overflow-x-auto px-4 pb-4">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-ink-3 text-right">
                    <th className="py-1.5 font-semibold">فرد</th>
                    <th className="py-1.5 font-semibold">دوره</th>
                    <th className="py-1.5 font-semibold">وضعیت</th>
                    <th className="py-1.5 font-semibold">مهلت</th>
                    <th className="py-1.5 font-semibold">تغییر</th>
                  </tr>
                </thead>
                <tbody>
                  {data.assignments.map((a) => (
                    <tr key={a.id} className="border-t border-line-2">
                      <td className="py-1.5 text-ink font-medium">{a.personName}</td>
                      <td className="py-1.5 text-ink-2">{a.courseTitle}</td>
                      <td className="py-1.5">
                        <Chip tone={TONE[a.status]}>{TRAINING_STATUS_LABEL[a.status]}</Chip>
                      </td>
                      <td className="py-1.5 text-ink-3 hv-num">
                        {a.dueJalali || '—'}
                        {a.overdueDays > 0 && <span className="text-low-ink"> ({toPersianDigits(a.overdueDays)} روز گذشته)</span>}
                      </td>
                      <td className="py-1.5">
                        <div className="flex items-center gap-1">
                          {/* A member may only move their own row; showing them a
                              control that answers 403 is worse than showing none. */}
                          {canAdmin || (a.personKind === 'member' && a.personId === myId) ? (
                            <Select
                              compact
                              aria-label="وضعیت"
                              value={a.status}
                              onChange={(e) => void setStatus(a.id, e.target.value as TrainingAssignmentStatus)}
                              options={(Object.keys(TRAINING_STATUS_LABEL) as TrainingAssignmentStatus[]).map((s) => ({ value: s, label: TRAINING_STATUS_LABEL[s] }))}
                            />
                          ) : (
                            <Chip tone={TONE[a.status]}>{TRAINING_STATUS_LABEL[a.status]}</Chip>
                          )}
                          {canAdmin && a.status !== 'completed' && (
                            <Button size="sm" variant="ghost" className="text-low-ink" onClick={() => void api.training.removeAssignment(a.id).then(() => overview.reload())} aria-label="حذف ثبت‌نام">
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {data && tab === 'mine' && <MyCourses />}

      <CourseModal
        open={courseOpen}
        course={editing}
        departments={data?.departments || []}
        onClose={() => setCourseOpen(false)}
        onSaved={() => {
          setCourseOpen(false);
          overview.reload();
        }}
      />

      <AssignModal
        course={assignFor}
        people={data?.people || []}
        onClose={() => setAssignFor(null)}
        onSaved={() => {
          setAssignFor(null);
          overview.reload();
        }}
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        title={`حذف «${toDelete?.title || ''}»`}
        description="دوره‌ای که کسی تمامش کرده باشد حذف نمی‌شود — سابقهٔ آموزش پاک‌شدنی نیست. در آن حالت از «بایگانی» استفاده کنید."
        confirmLabel="حذف می‌کنم"
        onConfirm={() => {
          if (!toDelete) return;
          void api.training
            .removeCourse(toDelete.id)
            .then(() => {
              toast('دوره حذف شد.');
              setToDelete(null);
              overview.reload();
            })
            .catch((e: any) => toast(e instanceof ApiError ? e.message : 'حذف ممکن نشد.', 'error'));
        }}
      />

      {busy && <span className="sr-only" role="status">در حال ذخیره…</span>}
      <p className="text-[11px] text-ink-4 mt-4 leading-relaxed">
        هیچ دوره‌ای خودکار «تمام‌شده» نمی‌شود و هیچ دوره‌ای جلوی استخدام یا پیشنهاد را نمی‌گیرد؛ این بخش سابقهٔ رشد است، نه دروازه.
        {' '}
        <span dir="ltr" className="font-mono">docs/LEARNING.md</span>
      </p>
    </div>
  );
}

/** What a member sees: only their own courses, with the one button they need. */
function MyCourses() {
  const mine = useAsync(() => api.training.mine(), []);
  const items = mine.data?.items || [];
  return (
    <Card>
      <CardHeader title="دوره‌های من" subtitle="هر دوره‌ای که برای شما ثبت شده است؛ وضعیتش را خودتان به‌روز می‌کنید." icon={GraduationCap} />
      {mine.error && <ErrorState message={mine.error} onRetry={mine.reload} />}
      {!mine.data && !mine.error && <Skeleton className="h-24" />}
      {mine.data && items.length === 0 && <p className="text-[12px] text-ink-3">هنوز دوره‌ای برای شما ثبت نشده است.</p>}
      <div className="flex flex-col gap-2">
        {items.map((a) => (
          <div key={a.id} className="rounded-control border border-line-2 bg-canvas p-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[13px] font-medium text-ink">{a.courseTitle}</p>
              <p className="text-[11px] text-ink-3 mt-0.5">
                {TRAINING_STATUS_LABEL[a.status]}
                {a.dueJalali ? ` · مهلت ${a.dueJalali}` : ''}
                {a.completedAtJalali ? ` · تمام‌شده ${a.completedAtJalali}` : ''}
              </p>
              {a.note && <p className="text-[11.5px] text-ink-2 mt-1 leading-relaxed">{a.note}</p>}
            </div>
            <div className="flex gap-1.5">
              {a.status === 'assigned' && (
                <Button size="sm" variant="secondary" onClick={() => void api.training.setStatus(a.id, 'in_progress').then(() => mine.reload())}>
                  شروع کردم
                </Button>
              )}
              {a.status !== 'completed' && a.status !== 'dropped' && (
                <Button size="sm" icon={CheckCircle2} onClick={() => void api.training.setStatus(a.id, 'completed').then(() => mine.reload())}>
                  تمام شد
                </Button>
              )}
              {a.status === 'completed' && <Chip tone="brand">تمام‌شده</Chip>}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function CourseModal({
  open,
  course,
  departments,
  onClose,
  onSaved,
}: {
  open: boolean;
  course: TrainingCourse | null;
  departments: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<TrainingCourseInput>({});
  const [busy, setBusy] = useState(false);
  const initial = useMemo<TrainingCourseInput>(
    () =>
      course
        ? {
            title: course.title,
            provider: course.provider,
            format: course.format,
            level: course.level,
            hours: course.hours,
            outcomes: course.outcomes,
            link: course.link,
            departmentId: course.departmentId,
            required: course.required,
          }
        : { title: '', provider: '', format: 'online', level: 'basic', hours: 0, outcomes: '', link: '', required: false },
    [course]
  );

  const value = { ...initial, ...form };
  const patch = (next: Partial<TrainingCourseInput>) => setForm((f) => ({ ...f, ...next }));

  const save = async () => {
    setBusy(true);
    try {
      if (course) await api.training.updateCourse(course.id, value);
      else await api.training.createCourse(value);
      toast('ذخیره شد.');
      setForm({});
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
      title={course ? 'ویرایش دوره' : 'دورهٔ تازه'}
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
        <TextInput label="عنوان دوره" value={String(value.title || '')} onChange={(e) => patch({ title: e.target.value })} placeholder="امنیت اطلاعات برای همه" />
        <div className="grid sm:grid-cols-2 gap-3">
          <Select
            label="نوع"
            value={String(value.format || 'online')}
            onChange={(e) => patch({ format: e.target.value as TrainingFormat })}
            options={(Object.keys(TRAINING_FORMAT_LABEL) as TrainingFormat[]).map((f) => ({ value: f, label: TRAINING_FORMAT_LABEL[f] }))}
          />
          <Select
            label="سطح"
            value={String(value.level || 'basic')}
            onChange={(e) => patch({ level: e.target.value as TrainingLevel })}
            options={(Object.keys(TRAINING_LEVEL_LABEL) as TrainingLevel[]).map((l) => ({ value: l, label: TRAINING_LEVEL_LABEL[l] }))}
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <TextInput label="مدت (ساعت)" value={String(value.hours ?? '')} onChange={(e) => patch({ hours: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })} latin inputMode="numeric" />
          <TextInput label="ارائه‌دهنده" value={String(value.provider || '')} onChange={(e) => patch({ provider: e.target.value })} placeholder="داخلی / نام مؤسسه" />
        </div>
        {departments.length > 0 && (
          <Select
            label="برای دپارتمان (اختیاری)"
            value={String(value.departmentId || '')}
            onChange={(e) => patch({ departmentId: e.target.value || null })}
            options={[{ value: '', label: 'همهٔ تیم' }, ...departments.map((d) => ({ value: d.id, label: d.name }))]}
          />
        )}
        <TextArea
          label="پس از این دوره چه کاری را می‌تواند انجام دهد"
          hint="همین جمله را می‌شود به کارمند و به بازرس نشان داد؛ «آشنایی کلی» یک نتیجه نیست."
          value={String(value.outcomes || '')}
          onChange={(e) => patch({ outcomes: e.target.value })}
          rows={3}
          maxLength={800}
        />
        <TextInput label="نشانی دوره (اختیاری)" value={String(value.link || '')} onChange={(e) => patch({ link: e.target.value })} latin placeholder="https://…" />
        <label className="flex items-center gap-2 text-[12.5px] text-ink-2">
          <input type="checkbox" checked={Boolean(value.required)} onChange={(e) => patch({ required: e.target.checked })} />
          برای این نقش الزامی است (فقط یک یادآوری برای تیم؛ هیچ استخدامی را قفل نمی‌کند)
        </label>
      </div>
    </Modal>
  );
}

function AssignModal({
  course,
  people,
  onClose,
  onSaved,
}: {
  course: TrainingCourse | null;
  people: { kind: 'hire' | 'member'; id: string; name: string; subtitle: string; departmentId?: string | null }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  // «فقط دپارتمان هدف» — a course written for sales is most often given to sales,
  // but the filter is off by default so nobody's name silently disappears.
  const [onlyDept, setOnlyDept] = useState(false);

  const targetDept = course?.departmentId || null;
  const offered = people.filter((p) => {
    if (onlyDept && targetDept && p.departmentId && p.departmentId !== targetDept) return false;
    const q = query.trim();
    return !q || p.name.includes(q) || p.subtitle.includes(q);
  });

  const save = async () => {
    if (!course) return;
    const chosen = people.filter((p) => picked.includes(`${p.kind}:${p.id}`)).map((p) => ({ kind: p.kind, id: p.id }));
    if (!chosen.length) {
      toast('دست‌کم یک نفر را انتخاب کنید.', 'error');
      return;
    }
    setBusy(true);
    try {
      const r = await api.training.assign({ courseId: course.id, people: chosen, dueJalali: due.trim() || undefined, note: note.trim() || undefined });
      toast(`${toPersianDigits(r.assigned)} نفر ثبت‌نام شدند.`);
      setPicked([]);
      setDue('');
      setNote('');
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'ثبت‌نام ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(course)}
      onClose={onClose}
      title={`ثبت‌نام در «${course?.title || ''}»`}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            ثبت‌نام
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {people.length === 0 ? (
          <Callout tone="info">
            هنوز کسی برای ثبت‌نام نیست. افراد از «تحویل پس از استخدام» (استخدام‌شده‌ها) و اعضای تیم می‌آیند.
          </Callout>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <TextInput placeholder="جست‌وجوی نام یا نقش" value={query} onChange={(e) => setQuery(e.target.value)} wrapperClassName="flex-1 min-w-[180px]" />
              {targetDept && (
                <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
                  <input type="checkbox" checked={onlyDept} onChange={(e) => setOnlyDept(e.target.checked)} />
                  فقط دپارتمان هدف
                </label>
              )}
            </div>
            <div className="max-h-64 overflow-y-auto hv-scroll rounded-control border border-line-2 divide-y divide-line-2">
            {offered.length === 0 && <p className="px-3 py-2 text-[12px] text-ink-4">کسی با این جست‌وجو پیدا نشد.</p>}
            {offered.map((p) => {
              const key = `${p.kind}:${p.id}`;
              return (
                <label key={key} className="flex items-center gap-2 px-3 py-2 text-[12.5px] cursor-pointer hover:bg-canvas">
                  <input
                    type="checkbox"
                    checked={picked.includes(key)}
                    onChange={(e) => setPicked((list) => (e.target.checked ? [...list, key] : list.filter((k) => k !== key)))}
                  />
                  <span className="text-ink font-medium">{p.name}</span>
                  <span className="text-ink-4 mr-auto text-[11px]">{p.subtitle}</span>
                </label>
              );
            })}
            </div>
          </>
        )}
        <TextInput label="مهلت (شمسی، اختیاری)" value={due} onChange={(e) => setDue(e.target.value)} placeholder="۱۴۰۵/۰۹/۳۰" latin />
        <TextArea label="یادداشت برای فرد (اختیاری)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={400} />
        <p className="text-[11px] text-ink-4 leading-relaxed">هیچ ایمیلی فرستاده نمی‌شود؛ دوره در «دوره‌های من» همان فرد دیده می‌شود.</p>
      </div>
    </Modal>
  );
}
