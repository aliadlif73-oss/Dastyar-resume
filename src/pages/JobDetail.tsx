import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCheck2,
  Globe2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Columns3,
  CopyCheck,
  Download,
  NotebookText,
  ExternalLink,
  FileStack,
  FileText,
  Globe,
  ListChecks,
  Lock,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  MailCheck,
  SearchX,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UploadCloud,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import { CandidatePanel } from '../components/candidates/CandidatePanel';
import { CandidateTable } from '../components/candidates/CandidateTable';
import { PipelineBoard } from '../components/jobs/PipelineBoard';
import { InterviewList } from '../components/candidates/InterviewModal';
import { AnalysisProgress } from '../components/jobs/AnalysisProgress';
import { CriteriaEditor, QuestionsEditor } from '../components/jobs/JobEditors';
import { UploadDropzone } from '../components/jobs/UploadDropzone';
import { JobAccessModal } from '../components/jobs/JobAccessModal';
import { StageQuestionsPanel } from '../components/jobs/StageQuestions';

import { PublicationCard } from '../components/jobs/PublicationCard';
import { RequisitionPanel } from '../components/jobs/RequisitionPanel';
import {
  Button,
  ButtonLink,
  Callout,
  Card,
  CardHeader,
  Chip,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  IconButton,
  JobStatusPill,
  Menu,
  Modal,
  Pagination,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  Stat,
  Tabs,
  TextArea,
  TextInput,
  toast,
} from '../components/ui';
import { RejectModal } from '../components/candidates/CandidateModals';
import { api, ApiError, fileToBase64 } from '../lib/api';
import { runResumeExportBatch } from '../lib/resumeExportBatch';
import { uploadOriginal } from '../lib/uploadStaging';
import { useAuth, useCan } from '../lib/auth';
import { useAnalysis } from '../lib/analysis';
import { clearCompare, forgetCompareJob, removeFromCompare, toggleCompare } from '../lib/compare';
import { emitChange, useOnChange } from '../lib/events';
import { exportJobToExcel } from '../lib/excelExport';
import { EMPLOYMENT_LABELS, MATCH_FILTERS } from '../lib/match';
import { candidateName, faDate, faNumber, toPersianDigits } from '../lib/format';
import { navigate, setQuery, useLocation } from '../lib/router';
import { useAsync, useDebounced, useMediaQuery } from '../lib/useAsync';
import { useTitle } from '../lib/useTitle';
import { ROLE_DOC_VERSION_CAP, type DecisionFilter, type DecisionStatus, type Job, type JobAccessPayload, type MatchFilter, type NoveltyFilter, type ResumeExportBoard, type ResumeListItem, type ResumeSort, type RoleDoc } from '../types/screening';

type JobTab = 'candidates' | 'board' | 'interviews' | 'roledoc' | 'questions' | 'requisition' | 'criteria' | 'publish';

function EditJobModal({ job, open, onClose, onSaved }: { job: Job; open: boolean; onClose: () => void; onSaved: (j: Job) => void }) {
  const [roleTitle, setRoleTitle] = useState(job.roleTitle);
  const [location, setLocation] = useState(job.location);
  const [extraNotes, setExtraNotes] = useState(job.extraNotes);
  // «مهلت درخواست» — a Jalali date the public page and the schema.org markup
  // both honour; empty means «تا اطلاع ثانوی».
  const [applyBy, setApplyBy] = useState(job.applyByJalali || '');
  // «نسخهٔ انگلیسی آگهی» — free text the recruiter writes (or approves); the
  // bilingual portal never machine-translates on its own.
  const [titleEn, setTitleEn] = useState(job.titleEn || '');
  const [descriptionEn, setDescriptionEn] = useState(job.descriptionEn || '');
  const [saving, setSaving] = useState(false);
  const jobRef = useRef(job);
  jobRef.current = job;
  // Seed the form when it opens — not on every background refresh of the job
  // (those arrive every few seconds during an analysis and would wipe typing).
  useEffect(() => {
    if (open) {
      setRoleTitle(jobRef.current.roleTitle);
      setLocation(jobRef.current.location);
      setExtraNotes(jobRef.current.extraNotes);
      setApplyBy(jobRef.current.applyByJalali || '');
      setTitleEn(jobRef.current.titleEn || '');
      setDescriptionEn(jobRef.current.descriptionEn || '');
    }
  }, [open]);
  const save = async () => {
    setSaving(true);
    try {
      const { job: updated } = await api.jobs.update(job.id, {
        roleTitle: roleTitle.trim(),
        location: location.trim(),
        extraNotes,
        applyBy: applyBy.trim(),
        titleEn: titleEn.trim(),
        descriptionEn,
      });
      onSaved(updated);
      emitChange('jobs', job.id);
      toast('اطلاعات فرصت شغلی به‌روز شد.');
      onClose();
    } catch (e: any) {
      toast(e?.message || 'ذخیره ممکن نشد.', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ویرایش اطلاعات فرصت شغلی"
      description="معیارهای ارزیابی پس از شروع تحلیل ثابت می‌مانند تا امتیاز کاندیداها قابل مقایسه بماند."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={save} loading={saving} disabled={roleTitle.trim().length < 2}>
            ذخیره
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextInput label="عنوان" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} />
        <TextInput label="محل کار" optional value={location} onChange={(e) => setLocation(e.target.value)} />
        <TextArea label="شرح شغل و نکات مهم" optional rows={5} value={extraNotes} onChange={(e) => setExtraNotes(e.target.value)} />
        <TextInput
          label="مهلت درخواست (شمسی)"
          optional
          placeholder="۱۴۰۴/۰۸/۱۲"
          value={applyBy}
          onChange={(e) => setApplyBy(e.target.value)}
          hint="خالی بگذارید تا باز بماند. پس از این تاریخ، آگهی از پورتال شغلی و نتایج گوگل برداشته می‌شود و فرم بسته می‌شود."
        />
        <div className="rounded-[12px] border border-line-2 px-3.5 py-3 space-y-3">
          <p className="text-[12.5px] font-semibold text-ink-2">نسخهٔ انگلیسی (برای پورتال دوزبانه)</p>
          <TextInput
            label="عنوان انگلیسی"
            optional
            latin
            placeholder="Senior Backend Engineer"
            value={titleEn}
            onChange={(e) => setTitleEn(e.target.value)}
            hint="اگر خالی بماند، صفحهٔ انگلیسی عنوان فارسی را نشان می‌دهد و توضیح می‌دهد که آگهی فارسی است."
          />
          <TextArea
            label="شرح انگلیسی"
            optional
            dir="ltr"
            rows={4}
            placeholder="What the role is about, in English…"
            value={descriptionEn}
            onChange={(e) => setDescriptionEn(e.target.value)}
          />
        </div>
      </div>
    </Modal>
  );
}

/**
 * «سند شغلی» — the role as a human wrote it.
 *
 * Deliberately not merged with «معیارها»: the criteria are the machine's reading
 * of the role and they drive screening, while this document is what a candidate
 * reads before applying and what a new hire opens in week one. If the document
 * is empty the panel says so rather than filling it with the AI's guess.
 */
/** The same text the candidate reads — one renderer, so preview and reality agree. */
function RoleDocReadView({ form, bullets }: { form: RoleDoc; bullets: (t: string) => string[] }) {
  return (
    <>
          {form.responsibilities.trim() && (
            <div>
              <p className="font-bold text-ink mb-1">مسئولیت‌ها</p>
              <ul className="list-disc pr-5 flex flex-col gap-1">
                {bullets(form.responsibilities).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {form.requirements.trim() && (
            <div>
              <p className="font-bold text-ink mb-1">آنچه باید بداند</p>
              <ul className="list-disc pr-5 flex flex-col gap-1">
                {bullets(form.requirements).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {form.success90.trim() && (
            <div>
              <p className="font-bold text-ink mb-1">۹۰ روز اول</p>
              <p className="whitespace-pre-wrap">{form.success90}</p>
            </div>
          )}
          <p className="text-[12px] text-ink-3">
            {form.reportsTo ? `گزارش به: ${form.reportsTo}` : ''}
            {form.teamSize ? `${form.reportsTo ? '، ' : ''}تیم ${toPersianDigits(form.teamSize)} نفره` : ''}
          </p>

    </>
  );
}

function RoleDocPanel({ job, onSaved, canEdit }: { job: Job; onSaved: () => void; canEdit: boolean }) {
  const empty: RoleDoc = {
    responsibilities: '',
    requirements: '',
    success90: '',
    reportsTo: '',
    teamSize: null,
    updatedAtISO: null,
    updatedByName: null,
  };
  const [form, setForm] = useState<RoleDoc>({ ...empty, ...(job.roleDoc || {}) });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [restoreN, setRestoreN] = useState<number | null>(null);
  const [ackBusy, setAckBusy] = useState(false);

  useEffect(() => {
    setForm({ ...empty, ...(job.roleDoc || {}) });
    setDirty(false);
  }, [job.id, job.roleDoc?.updatedAtISO]);

  const patch = (next: Partial<RoleDoc>) => {
    setForm((f) => ({ ...f, ...next }));
    setDirty(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.jobs.update(job.id, {
        roleDoc: {
          responsibilities: form.responsibilities,
          requirements: form.requirements,
          success90: form.success90,
          reportsTo: form.reportsTo,
          teamSize: form.teamSize,
        },
      });
      toast('سند شغلی ذخیره شد.');
      setDirty(false);
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'ذخیره ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  /**
   * «خواندم و تأیید می‌کنم» signs the version that is current right now — not
   * whatever is in the form. Reading it first is the point, so the button lives
   * under the text, and it signs only after the unsaved edits are saved.
   */
  const sign = async () => {
    setAckBusy(true);
    try {
      await api.jobs.ackRoleDoc(job.id);
      toast('تأیید شما زیر همین نسخه ثبت شد.');
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'ثبت تأیید ممکن نشد.', 'error');
    } finally {
      setAckBusy(false);
    }
  };

  /**
   * Restoring copies the old text into a *new* version — it never deletes the
   * versions in between. The dialog says so, because «بازگرداندن» could easily
   * be misread as «rewind».
   */
  const restore = async () => {
    if (!restoreN) return;
    setBusy(true);
    try {
      await api.jobs.restoreRoleDoc(job.id, restoreN);
      toast(`متن نسخهٔ ${toPersianDigits(restoreN)} به‌عنوان نسخهٔ تازه ثبت شد.`);
      setDirty(false);
      setRestoreN(null);
      onSaved();
    } catch (e: any) {
      toast(e instanceof ApiError ? e.message : 'بازگرداندن ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const bullets = (text: string) =>
    text
      .split('\n')
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);

  const filled = [form.responsibilities, form.requirements, form.success90, form.reportsTo].filter((v) => v.trim()).length;
  const completeness = Math.round((filled / 4) * 100);
  const versions = form.versions || [];
  const current = versions[versions.length - 1] || null;
  const acks = current?.acks || [];
  const me = useAuth().user;

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-5">
      <Card>
        <CardHeader
          icon={FileText}
          title="سند شغلی"
          subtitle="مسئولیت‌ها، الزامات و «۹۰ روز اول» — چیزی که هم کارجو پیش از درخواست می‌خواند و هم تازه‌وارد در هفتهٔ اول."
          action={
            canEdit ? (
              <Button variant="secondary" size="sm" onClick={() => setPreview((p) => !p)}>
                {preview ? 'ویرایش' : 'پیش‌نمایش کارجو'}
              </Button>
            ) : undefined
          }
        />
        {!canEdit ? (
          <div className="flex flex-col gap-4 text-[13px] leading-[1.9] text-ink-2">
            {filled === 0 ? (
              <p className="text-ink-4">سند شغلی این نقش هنوز نوشته نشده است؛ نوشتنش کار مدیر فضای کاری است.</p>
            ) : (
              <RoleDocReadView form={form} bullets={bullets} />
            )}
            <p className="text-[11.5px] text-ink-4">
              ویرایش سند شغلی در دسترس مدیر و مالک فضای کاری است؛ شما می‌توانید بخوانید و تأیید کنید.
            </p>
          </div>
        ) : preview ? (
          <div className="flex flex-col gap-4 text-[13px] leading-[1.9] text-ink-2">
            {filled === 0 ? (
              <p className="text-ink-4">هنوز چیزی نوشته نشده؛ کارجو در پورتال همین را می‌بیند: «سند شغلی برای این نقش منتشر نشده است».</p>
            ) : (
              <RoleDocReadView form={form} bullets={bullets} />
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <TextArea
              label="مسئولیت‌ها"
              hint="هر خط یک مسئولیت. جمله را با فعل شروع کنید: «مدیریت…»، «ساختن…»"
              rows={5}
              maxLength={2000}
              value={form.responsibilities}
              onChange={(e) => patch({ responsibilities: e.target.value })}
            />
            <TextArea
              label="آنچه باید بداند (الزامات)"
              hint="مهارت و تجربهٔ واقعاً لازم — نه فهرست آرزوها."
              rows={5}
              maxLength={2000}
              value={form.requirements}
              onChange={(e) => patch({ requirements: e.target.value })}
            />
            <TextArea
              label="۹۰ روز اول"
              hint="در پایان سه ماه چه چیزی تحویل داده شده باشد؟ همین بند در ارزیابی عملکرد هم به کار می‌آید."
              rows={4}
              maxLength={1500}
              value={form.success90}
              onChange={(e) => patch({ success90: e.target.value })}
            />
            <div className="grid sm:grid-cols-2 gap-3">
              <TextInput label="گزارش به (اختیاری)" value={form.reportsTo} onChange={(e) => patch({ reportsTo: e.target.value })} placeholder="مدیر مهندسی" />
              <TextInput
                label="اندازهٔ تیم (اختیاری)"
                latin
                inputMode="numeric"
                value={form.teamSize === null ? '' : String(form.teamSize)}
                onChange={(e) => patch({ teamSize: e.target.value ? Number(e.target.value.replace(/[^\d]/g, '')) || null : null })}
                placeholder="۵"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-2 pt-3">
              <span className="text-[11.5px] text-ink-4">
                {form.updatedByName
                  ? `آخرین ویرایش: ${form.updatedByName}${form.updatedAtISO ? `، ${faDate(form.updatedAtISO)}` : ''}`
                  : 'هنوز ذخیره نشده است'}
              </span>
              <div className="flex items-center gap-2">
                {dirty && <span className="text-[11.5px] text-review-ink">تغییرات ذخیره‌نشده</span>}
                <Button onClick={() => void save()} loading={busy} disabled={!dirty}>
                  ذخیره
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <div className="flex flex-col gap-3">
        <Card>
          <p className="text-[12px] font-semibold text-ink-2 mb-2">کامل بودن سند</p>
          <div className="h-1.5 rounded-full bg-line-2 overflow-hidden">
            <div className="h-full bg-brand transition-all" style={{ width: `${Math.max(2, completeness)}%` }} />
          </div>
          <p className="text-[11.5px] text-ink-3 mt-2">{toPersianDigits(filled)} از ۴ بخش نوشته شده است.</p>
          <ul className="mt-3 flex flex-col gap-1 text-[11.5px]">
            {[
              ['مسئولیت‌ها', form.responsibilities],
              ['الزامات', form.requirements],
              ['۹۰ روز اول', form.success90],
              ['گزارش‌دهی', form.reportsTo],
            ].map(([label, value]) => (
              <li key={label} className="flex items-center justify-between gap-2">
                <span className="text-ink-2">{label}</span>
                <span className={value.trim() ? 'text-brand-stronger' : 'text-ink-4'}>{value.trim() ? 'نوشته شده' : 'خالی'}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <p className="text-[12px] font-semibold text-ink-2 mb-2">نسخه‌های منتشرشده</p>
          {versions.length === 0 ? (
            <p className="text-[11.5px] text-ink-4 leading-relaxed">
              هنوز نسخه‌ای ثبت نشده است. با اولین ذخیره، شمارهٔ ۱ ساخته می‌شود و از آن به بعد هر تغییر معنادار یک نسخهٔ تازه می‌سازد.
            </p>
          ) : (
            <>
              <ol className="flex flex-col gap-1.5 text-[11.5px]">
                {versions.map((v, i) => (
                  <li key={v.n} className="flex items-start justify-between gap-2">
                    <span className="text-ink-2">
                      نسخهٔ {toPersianDigits(v.n)}
                      {i === versions.length - 1 && <span className="text-brand-stronger">، اکنون</span>}
                    </span>
                    <span className="flex items-center gap-2 text-ink-4 text-left">
                      <span>
                        {faDate(v.atISO)}
                        {v.byName ? `، ${v.byName}` : ''}
                      </span>
                      {canEdit && i < versions.length - 1 && (
                        <button
                          type="button"
                          className="underline decoration-dotted underline-offset-2 hover:text-ink-2 disabled:opacity-50"
                          disabled={busy || dirty}
                          title={dirty ? 'اول تغییرات ذخیره‌نشده را ذخیره کنید.' : `متن نسخهٔ ${toPersianDigits(v.n)} به‌عنوان یک نسخهٔ تازه بازمی‌گردد`}
                          onClick={() => setRestoreN(v.n)}
                        >
                          بازگرداندن
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="text-[11px] text-ink-4 mt-2 leading-relaxed">
                تغییر متن، نسخهٔ تازه می‌سازد؛ ذخیرهٔ بی‌تغییر نسخه نمی‌سازد. آخرین {toPersianDigits(ROLE_DOC_VERSION_CAP)} نسخه نگه داشته می‌شود.
              </p>
            </>
          )}
        </Card>
        <Card>
          <p className="text-[12px] font-semibold text-ink-2 mb-2">خواندم و تأیید می‌کنم</p>
          {!current ? (
            <p className="text-[11.5px] text-ink-4 leading-relaxed">
              با اولین ذخیره، نسخهٔ ۱ ساخته می‌شود و از آن به بعد هر کس می‌تواند زیر همان نسخه امضا کند.
            </p>
          ) : (
            <>
              <p className="text-[11.5px] text-ink-3 leading-relaxed">
                امضاها به نسخهٔ {toPersianDigits(current.n)} چسبیده‌اند؛ اگر متن فردا عوض شود، نسخهٔ تازه بی‌امضا شروع می‌شود و امضاهای امروز زیر همین متن می‌مانند.
              </p>
              {acks.length === 0 ? (
                <p className="text-[11.5px] text-ink-4 mt-2">هنوز کسی این نسخه را تأیید نکرده است.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-1 text-[11.5px]">
                  {acks.map((a) => (
                    <li key={a.id} className="flex items-start justify-between gap-2">
                      <span className="text-ink-2">{a.name}</span>
                      <span className="text-ink-4 text-left">{faDate(a.atISO)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {me && acks.some((a) => a.id === me.id) ? (
                <p className="text-[11.5px] text-brand-stronger mt-2">شما این نسخه را تأیید کرده‌اید.</p>
              ) : (
                <div className="mt-2 flex flex-col gap-1">
                  <Button variant="secondary" size="sm" onClick={() => void sign()} loading={ackBusy} disabled={dirty} className="self-start">
                    خواندم و تأیید می‌کنم
                  </Button>
                  {dirty && <span className="text-[11px] text-review-ink">اول تغییرات ذخیره‌نشده را ذخیره کنید؛ امضا روی نسخهٔ ذخیره‌شده می‌نشیند.</span>}
                </div>
              )}
            </>
          )}
        </Card>
        <Callout tone="info">
          سند شغلی جای «معیارهای ارزیابی» را نمی‌گیرد: معیارها قاعدهٔ غربال‌اند، این سند قرارِ انسانی. یکی را با دیگری قاطی نکنید.
        </Callout>
      </div>
      <ConfirmDialog
        open={restoreN !== null}
        onClose={() => setRestoreN(null)}
        onConfirm={() => void restore()}
        tone="primary"
        title={restoreN ? `متن نسخهٔ ${toPersianDigits(restoreN)} بازگردانده شود؟` : 'بازگرداندن نسخه'}
        description="متن آن نسخه به‌عنوان یک نسخهٔ تازه ثبت می‌شود و نسخهٔ کنونی هم در تاریخچه می‌ماند؛ چیزی پاک نمی‌شود. کارجویان تازه، همین متن را می‌بینند."
        confirmLabel="بازگردان"
        loading={busy}
      />
    </div>
  );
}

export default function JobDetail({ id }: { id: string }) {
  const { query } = useLocation();
  const { user } = useAuth();
  const canManageAccess = useCan('admin');
  const analysis = useAnalysis();
  const run = analysis.runFor(id);
  const isWide = useMediaQuery('(min-width: 1280px)');

  const jobQ = useAsync((signal) => api.jobs.get(id, { signal }), [id]);
  const job = jobQ.data?.job || null;
  useTitle(job?.roleTitle || 'فرصت شغلی');

  const [tab, setTab] = useState<JobTab>('candidates');
  const [match, setMatch] = useState<MatchFilter>('all');
  const [decision, setDecision] = useState<DecisionFilter>('all');
  const [minYears, setMinYears] = useState(0);
  const [sort, setSort] = useState<ResumeSort>('match');
  // Duplicates are judged against this department's earlier screenings.
  const [novelty, setNovelty] = useState<NoveltyFilter>('all');
  const [interviewVersion, setInterviewVersion] = useState(0);
  const interviewsQ = useAsync(() => api.interviews.list({ jobId: id }), [id, interviewVersion]);
  const [reminderBusy, setReminderBusy] = useState(false);
  /**
   * The automatic timer sends these hourly; this button exists for the moments a
   * recruiter wants them out now (and so the result is never a silent guess).
   */
  const sendReminders = async () => {
    setReminderBusy(true);
    try {
      const res = await api.interviews.sendReminders();
      const { sent, due, skipped, failed } = res.reminders;
      if (sent > 0) toast(`${toPersianDigits(sent)} یادآوری فرستاده شد.`, 'success');
      else if (failed.length) toast(`ارسال ناموفق بود؛ در «تنظیمات ← اتصال‌ها» صندوق ایمیل را بررسی کنید.`, 'error');
      else if (due === 0) toast(`جلسه‌ای در ${toPersianDigits(res.hours)} ساعت آینده نیست.`, 'info');
      else toast(`${toPersianDigits(skipped.length)} جلسه یادآوری نشد (بدون ایمیل کارجو یا بدون صندوق ایمیل).`, 'info');
      setInterviewVersion((v) => v + 1);
    } catch (err: any) {
      toast(err?.message || 'ارسال یادآوری ممکن نشد.', 'error');
    } finally {
      setReminderBusy(false);
    }
  };
  const interviews = useMemo(() => (interviewsQ.data?.items || []).filter((i) => i.status !== 'cancelled'), [interviewsQ.data]);
  const cancelInterview = async (interviewId: string) => {
    try {
      const res = await api.interviews.cancel(interviewId);
      if (res.calendarError) toast(res.calendarError, 'error');
      else toast('جلسه لغو شد.');
      setInterviewVersion((v) => v + 1);
      emitChange('activity');
    } catch (e: any) {
      toast(e?.message || 'لغو جلسه ممکن نشد.', 'error');
    }
  };

  const [qInput, setQInput] = useState('');
  const q = useDebounced(qInput, 250);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [match, decision, minYears, sort, q, novelty]);

  const listQ = useAsync(
    (signal) => api.resumes.list({ jobId: id, match, decision, minYears: minYears || undefined, sort, novelty, q, page, pageSize: 10 }, { signal }),
    [id, match, decision, minYears, sort, novelty, q, page]
  );
  const items = listQ.data?.items || [];
  const counts = listQ.data?.counts;
  // The server clamps an out-of-range page (the last page emptied by a
  // delete): follow it, or a later refresh would jump to the stale number.
  useEffect(() => {
    if (listQ.data && listQ.data.page !== page) setPage(listQ.data.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQ.data]);

  useOnChange(['resumes', 'jobs'], (d) => {
    if (d.jobId && d.jobId !== id) return;
    listQ.refresh();
    jobQ.refresh();
  });

  // Selected candidate (?c=) — from the current page, or fetched directly.
  const selectedId = query.get('c');
  const [selected, setSelected] = useState<ResumeListItem | null>(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const fetchingRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedId) {
      setSelected(null);
      return;
    }
    const inList = items.find((r) => r.id === selectedId);
    if (inList) {
      setSelected(inList);
      return;
    }
    if (selected?.id === selectedId || fetchingRef.current === selectedId) return;
    fetchingRef.current = selectedId;
    api.resumes
      .get(selectedId)
      .then(({ record }) => {
        if (selectedIdRef.current !== record.id) return; // another candidate was opened meanwhile
        if (record.jobId !== id) {
          // A link to a candidate of another opening: show it where it belongs.
          navigate(`/app/jobs/${record.jobId}?c=${record.id}`, { replace: true });
          return;
        }
        const { extractedText: _t, ...item } = record;
        setSelected(item);
      })
      .catch((err) => {
        if (selectedIdRef.current !== selectedId) return;
        toast(err?.status === 404 ? 'این کاندید حذف شده است.' : err?.message || 'باز کردن کاندید ممکن نشد.', err?.status === 404 ? 'info' : 'error');
        setQuery({ c: null });
      })
      .finally(() => {
        if (fetchingRef.current === selectedId) fetchingRef.current = null;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, listQ.data]);

  const openCandidate = (r: ResumeListItem) => setQuery({ c: r.id }, { replace: false });
  const closeCandidate = () => setQuery({ c: null });

  const updateItem = (r: ResumeListItem) => {
    setSelected((s) => (s && s.id === r.id ? r : s));
    listQ.setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === r.id ? r : x)) } : d));
  };

  // Bulk selection
  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => setSel(new Set()), [id, match, decision, minYears, sort, q, page]);
  const toggle = (rid: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(rid)) n.delete(rid);
      else n.add(rid);
      return n;
    });
  const toggleAll = () => setSel((s) => (items.every((i) => s.has(i.id)) ? new Set() : new Set(items.map((i) => i.id))));
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkReject, setBulkReject] = useState(false);
  const [bulkDelete, setBulkDelete] = useState(false);

  const bulkDecide = async (status: DecisionStatus, note?: string) => {
    setBulkBusy(true);
    try {
      const { updated } = await api.resumes.bulk(Array.from(sel), 'decision', status, note);
      toast(`وضعیت ${faNumber(updated)} کاندید ثبت شد.`);
      setSel(new Set());
      setBulkReject(false);
      emitChange('resumes', id);
      emitChange('activity');
    } catch (e: any) {
      toast(e?.message || 'انجام نشد.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };
  const doBulkDelete = async () => {
    setBulkBusy(true);
    try {
      const ids = Array.from(sel);
      const { updated } = await api.resumes.bulk(ids, 'delete');
      toast(`${faNumber(updated)} رزومه برای همیشه حذف شد.`);
      removeFromCompare(...ids);
      setSel(new Set());
      setBulkDelete(false);
      if (selectedId && sel.has(selectedId)) closeCandidate();
      emitChange('resumes', id);
    } catch (e: any) {
      toast(e?.message || 'حذف ممکن نشد.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };
  const bulkCompare = () => {
    const chosen = items.filter((i) => sel.has(i.id)).slice(0, 4);
    if (chosen.length < 2) return toast('برای مقایسه دست‌کم دو کاندید انتخاب کنید.', 'info');
    clearCompare();
    chosen.forEach((r) => toggleCompare(id, job?.roleTitle || '', { id: r.id, name: candidateName(r), score: r.score, category: r.category }));
    navigate(`/app/compare?ids=${chosen.map((c) => c.id).join(',')}`);
  };

  // Upload / job actions
  const [uploadOpen, setUploadOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  // The board is its own read (columns + light cards) and refreshes after a move.
  const [boardVersion, setBoardVersion] = useState(0);
  const boardQ = useAsync(() => api.jobs.board(id), [id, boardVersion, tab === 'board']);
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadPreparing, setUploadPreparing] = useState(false);

  const [exportSource, setExportSource] = useState<ResumeExportBoard | ''>('');
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [importFailures, setImportFailures] = useState<string[]>([]);
  const importBusy = useRef(false);
  const importIds = useRef(new WeakMap<File, string>());

  const cancelUploadSelection = () => {
    if (importBusy.current) return;
    setUploadFiles([]);
    setUploadPreparing(false);
    setExportSource('');
    setImportFailures([]);
    importIds.current = new WeakMap();
    setUploadOpen(false);
  };

  const startExportImport = async () => {
    if (!job || !exportSource || !uploadFiles.length || uploadPreparing || importBusy.current) return;
    const planned = uploadFiles;
    const board = exportSource;
    importBusy.current = true;
    setImportFailures([]);
    setImportProgress({ done: 0, total: planned.length });
    try {
      const result = await runResumeExportBatch(
        planned,
        (file) => {
          let requestId = importIds.current.get(file);
          if (!requestId) {
            requestId = globalThis.crypto.randomUUID();
            importIds.current.set(file, requestId);
          }
          return requestId;
        },
        async (file, requestId) => {
          const original = uploadOriginal(file);
          return api.jobs.importResumeExport(job.id, { board, requestId, fileName: original.name, fileBase64: await fileToBase64(original) });
        },
        (done, total) => setImportProgress({ done, total })
      );
      setUploadFiles(result.failed.map(({ file }) => file));
      setImportFailures(result.failed.map(({ file, error }) => `${file.name}: ${error}`));
      if (result.saved) {
        emitChange('resumes', id);
        emitChange('jobs', id);
      }
      toast(
        `${toPersianDigits(result.saved)} فایل بدون تحلیل ثبت شد${result.failed.length ? `؛ ${toPersianDigits(result.failed.length)} مورد نیاز به تلاش دوباره دارد` : ''}.`,
        result.failed.length ? 'info' : 'success'
      );
    } finally {
      importBusy.current = false;
      setImportProgress(null);
    }
  };

  const [editOpen, setEditOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const running = run?.status === 'running';

  const startUpload = (files: File[]) => {
    if (!job || uploadPreparing) return;
    if (analysis.start(job, files)) cancelUploadSelection();
  };

  const setStatus = async (status: Job['status']) => {
    if (!job) return;
    try {
      // A closed opening accepts no more resumes: stop this tab's run first.
      if (status === 'closed' && running) analysis.cancel(id);
      const { job: updated } = await api.jobs.update(job.id, { status });
      jobQ.setData({ job: updated });
      emitChange('jobs', job.id);
      emitChange('activity');
      toast(status === 'open' ? 'فرصت شغلی دوباره باز شد.' : status === 'paused' ? 'فرصت شغلی متوقف شد.' : 'فرصت شغلی بسته شد.');
    } catch (e: any) {
      toast(e?.message || 'انجام نشد.', 'error');
    }
  };

  const doDeleteJob = async () => {
    if (!job) return;
    try {
      if (running) analysis.cancel(id);
      await api.jobs.remove(job.id);
      forgetCompareJob(job.id);
      emitChange('jobs');
      toast('فرصت شغلی و همه رزومه‌هایش حذف شد.');
      navigate('/app/jobs', { replace: true, force: true });
    } catch (e: any) {
      toast(e?.message || 'حذف ممکن نشد.', 'error');
    }
  };

  const doExport = async () => {
    if (!job) return;
    setExporting(true);
    try {
      const n = await exportJobToExcel(job);
      toast(`فایل اکسل با ${faNumber(n)} کاندید آماده شد.`);
    } catch (e: any) {
      toast(e?.message || 'ساخت فایل اکسل ممکن نشد.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const canDelete = job && user && (user.role !== 'member' || job.createdBy === user.id);

  const subtitle = useMemo(() => {
    if (!job) return null;
    const parts = [job.departmentName, job.location, job.employmentType ? EMPLOYMENT_LABELS[job.employmentType] : null, `ایجاد ${faDate(job.createdAtISO)}`];
    if (job.createdByName) parts.push(`توسط ${job.createdByName}`);
    return parts.filter(Boolean).join('، ');
  }, [job]);

  // A hiccup while the opening is already on screen (after an action, say)
  // keeps the page; a 4xx — deleted, no access — replaces it.
  if (jobQ.error && (!job || (jobQ.errorStatus !== null && jobQ.errorStatus >= 400 && jobQ.errorStatus < 500))) {
    // Deleted or never existed: «try again» cannot help — offer the way back instead.
    if (jobQ.errorStatus === 403) {
      return (
        <div className="hv-card mt-6">
          <EmptyState
            icon={Lock}
            titleAs="h1"
            title="این فرصت شغلی برای شما به اشتراک گذاشته نشده است"
            description="مدیر فضای کاری دسترسی این آگهی را به افراد مشخصی محدود کرده است. اگر برای کار روی این استخدام لازم است، از او بخواهید نام شما را اضافه کند."
            action={<ButtonLink to="/app/jobs">بازگشت به فرصت‌های شغلی</ButtonLink>}
          />
        </div>
      );
    }
    if (jobQ.errorStatus === 404) {
      return (
        <div className="hv-card mt-6">
          <EmptyState
            icon={SearchX}
            titleAs="h1"
            title="این فرصت شغلی پیدا نشد"
            description="ممکن است حذف شده باشد یا پیوند اشتباه باشد."
            action={<ButtonLink to="/app/jobs">بازگشت به فرصت‌های شغلی</ButtonLink>}
          />
        </div>
      );
    }
    return (
      <div>
        <PageHeader breadcrumb={[{ label: 'فرصت‌های شغلی', to: '/app/jobs' }]} title="فرصت شغلی" />
        <div className="hv-card">
          <ErrorState message={jobQ.error} onRetry={jobQ.reload} />
        </div>
      </div>
    );
  }
  if (!job) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-72" />
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[92px] rounded-card" />
          ))}
        </div>
        <Skeleton className="h-[420px] rounded-card" />
      </div>
    );
  }

  const s = job.stats;
  /** «پورتال شغلی» — publishing is one explicit switch, with its link in hand. */
  const togglePublish = async () => {
    if (!job) return;
    setPublishBusy(true);
    try {
      const next = !job.isPublic;
      const res = await api.careers.publish(job.id, next);
      jobQ.setData((d) => (d ? { ...d, job: { ...d.job, ...res.job } } : d));
      if (next) {
        const settings = await api.careers.settings();
        toast(
          `آگهی منتشر شد. نشانی صفحه: ${settings.careers.url.replace(/^https?:\/\//, '')}/careers/…`,
          'success',
          { label: 'کپی نشانی', onClick: () => void navigator.clipboard?.writeText(`${location.origin}/careers/${settings.careers.slug}/jobs/${job.id}`) },
          8000
        );
      } else {
        toast('آگهی از پورتال شغلی برداشته شد؛ صفحهٔ عمومی دیگر نمایش داده نمی‌شود.', 'info');
      }
      emitChange('jobs');
    } catch (err: any) {
      toast(err?.message || 'تغییر وضعیت انتشار ممکن نشد.', 'error');
    } finally {
      setPublishBusy(false);
    }
  };

  /** Opens the public page exactly as a candidate sees it. */
  const openPublicPage = async () => {
    try {
      const settings = await api.careers.settings();
      window.open(`${location.origin}/careers/${settings.careers.slug}/jobs/${job?.id}`, '_blank', 'noopener');
    } catch (err: any) {
      toast(err?.message || 'نشانی پورتال خوانده نشد.', 'error');
    }
  };

  const closed = job.status === 'closed';
  const panelOpen = Boolean(selected);
  const sidePanel = selected && (
    <CandidatePanel
      key={selected.id}
      record={selected}
      jobTitle={job.roleTitle}
      criteria={job.understanding.criteria}
      stages={job.stages}
      onChange={updateItem}
      onDeleted={() => {
        const goneId = selected.id;
        closeCandidate();
        listQ.setData((d) => (d ? { ...d, items: d.items.filter((x) => x.id !== goneId) } : d));
        listQ.refresh();
        jobQ.refresh();
      }}
      onClose={closeCandidate}
    />
  );

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: 'فرصت‌های شغلی', to: '/app/jobs' }, { label: job.roleTitle }]}
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            {job.roleTitle}
            <JobStatusPill status={job.status} />
            {job.isPublic && (
              <Chip tone="brand" icon={Globe} title="این آگهی در پورتال شغلی عمومی دیده می‌شود">
                منتشرشده
              </Chip>
            )}
            {job.accessMode === 'restricted' && (
              <Chip tone="warning" icon={Lock} title="این آگهی فقط برای افراد انتخاب‌شده و مدیران دیده می‌شود">
                دسترسی محدود
              </Chip>
            )}
            {job.criteriaSource === 'template' && (
              <Chip tone="outline" icon={FileStack} title="معیارهای این فرصت از الگوی آماده دپارتمان ساخته شده است">
                الگوی آماده
              </Chip>
            )}
          </span>
        }
        subtitle={subtitle}
        actions={
          <>
            <ButtonLink to={`/app/jobs/${job.id}/kit`} variant="secondary" icon={NotebookText} className="max-sm:hidden">
              کیت مصاحبه
            </ButtonLink>
            <Button icon={UploadCloud} onClick={() => setUploadOpen(true)} disabled={closed || running} title={closed ? 'فرصت بسته است' : undefined}>
              افزودن رزومه
            </Button>
            <Button variant="secondary" icon={Download} onClick={doExport} loading={exporting} disabled={!s.total} className="max-sm:hidden">
              خروجی اکسل
            </Button>
            <Button
              variant={job.isPublic ? 'soft' : 'secondary'}
              icon={Globe}
              loading={publishBusy}
              onClick={() => void togglePublish()}
              disabled={closed}
              title={job.isPublic ? 'آگهی در پورتال شغلی منتشر است؛ برای برداشتن کلیک کنید' : 'انتشار در پورتال شغلی عمومی'}
              className="max-lg:hidden"
            >
              {job.isPublic ? 'منتشرشده در پورتال' : 'انتشار در پورتال'}
            </Button>
            <Menu
              align="end"
              width={220}
              items={[
                { label: 'ویرایش اطلاعات', icon: Pencil, onClick: () => setEditOpen(true) },
                ...(canManageAccess ? [{ label: 'دسترسی به این آگهی', icon: Lock, onClick: () => setAccessOpen(true) }] : []),
                {
                  label: job.isPublic ? 'برداشتن از پورتال شغلی' : 'انتشار در پورتال شغلی',
                  icon: Globe,
                  onClick: () => void togglePublish(),
                  disabled: closed || publishBusy,
                },
                ...(job.isPublic
                  ? [
                      {
                        label: 'باز کردن صفحهٔ عمومی',
                        icon: ExternalLink,
                        onClick: () => void openPublicPage(),
                      },
                    ]
                  : []),
                { label: exporting ? 'در حال ساخت فایل اکسل…' : 'خروجی اکسل', icon: Download, onClick: () => void doExport(), disabled: !s.total || exporting },
                'divider',
                job.status !== 'open'
                  ? { label: 'باز کردن دوباره', icon: Play, onClick: () => void setStatus('open') }
                  : { label: 'توقف موقت', icon: Pause, onClick: () => void setStatus('paused') },
                ...(job.status !== 'closed' ? [{ label: 'بستن فرصت شغلی', icon: XCircle, onClick: () => void setStatus('closed') }] : []),
                'divider',
                { label: 'حذف فرصت شغلی', icon: Trash2, tone: 'danger', onClick: () => setDeleteOpen(true), disabled: !canDelete },
              ]}
              trigger={({ toggle }) => <IconButton icon={MoreHorizontal} label="کارهای بیشتر" onClick={toggle} className="border border-line bg-surface" />}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-5">
        <Stat icon={Users} label="کل رزومه‌ها" value={faNumber(s.total)} note={s.avgScore ? `میانگین تطابق ${toPersianDigits(s.avgScore)}٪` : undefined} />
        <Stat icon={CheckCircle2} label="تطابق بالا" value={faNumber(s.interview)} note={`${faNumber(s.review)} نیازمند بررسی`} tone="high" />
        <Stat icon={Clock3} label="در انتظار تصمیم" value={faNumber(s.undecided)} note="بدون تصمیم ثبت‌شده" tone="review" />
        <Stat icon={ThumbsUp} label="تأییدشده" value={faNumber(s.approved)} note={`${faNumber(s.rejected)} رد شده`} tone="brand" />
      </div>

      {run && (
        <div className="mb-5">
          <AnalysisProgress run={run} onCancel={() => analysis.cancel(id)} onDismiss={() => analysis.dismiss(id)} />
        </div>
      )}
      {!run && job.analysisStatus === 'processing' && (
        <Callout tone="info" className="mb-5">
          یکی از اعضای تیم در حال تحلیل رزومه‌های این فرصت است؛ نتایج به‌محض آماده شدن در فهرست ظاهر می‌شوند.
        </Callout>
      )}

      <Tabs<JobTab>
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'candidates', label: 'کاندیداها', count: s.total },
          { id: 'board', label: 'تختهٔ جذب', icon: Columns3, count: s.total },
          { id: 'interviews', label: 'جلسه‌های مصاحبه', icon: CalendarClock, count: interviews.length || undefined },
          { id: 'roledoc', label: 'سند شغلی', icon: FileText },
          { id: 'questions', label: 'سؤال‌های مصاحبه', icon: ListChecks },
          { id: 'requisition', label: 'نیازمندسنجی', icon: FileCheck2 },
          { id: 'criteria', label: 'معیارها و پرسش‌نامه', icon: ListChecks },
          { id: 'publish', label: 'انتشار', icon: Globe2 },
        ]}
      />

      {tab === 'board' && (
        <Card>
          <CardHeader
            icon={Columns3}
            title="تختهٔ جذب"
            subtitle="همان کاندیداها، در ستون‌های مرحلهٔ استخدام. با «بعدی» یا منوی هر کارت جابه‌جا کنید؛ هر جابه‌جایی در فعالیت‌ها ثبت می‌شود."
            action={
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setBoardVersion((v) => v + 1)}>
                  تازه‌سازی
                </Button>
              </div>
            }
          />
          <PipelineBoard
            board={boardQ.data}
            loading={boardQ.loading && !boardQ.data}
            onRefresh={() => setBoardVersion((v) => v + 1)}
            canMove={!closed}
            onOpen={async (card) => {
              try {
                const res = await api.resumes.get(card.id);
                setSelected(res.record);
                setQuery({ c: card.id }, { replace: false });
              } catch {
                toast('این رزومه باز نشد؛ ممکن است حذف شده باشد.', 'error');
              }
            }}
          />
        </Card>
      )}

      {tab === 'interviews' && (
        <Card>
          <CardHeader
            icon={CalendarClock}
            title="جلسه‌های مصاحبه"
            subtitle="جلسه‌هایی که از داخل هویدا برای کاندیداهای این فرصت شغلی تعیین شده‌اند."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={MailCheck}
                  loading={reminderBusy}
                  onClick={() => void sendReminders()}
                  title="یادآوری یک روز قبل از هر جلسه، از صندوق ایمیل همین فضای کاری"
                >
                  ارسال یادآوری‌های سررسید
                </Button>
                <ButtonLink to={`/app/candidates?job=${id}`} variant="secondary" size="sm" icon={Users}>
                  انتخاب کاندیدا
                </ButtonLink>
              </div>
            }
          />
          {interviewsQ.loading ? (
            <Skeleton className="h-20" />
          ) : interviews.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="هنوز جلسه‌ای تعیین نشده است"
              description="از پنل هر کاندیدا دکمهٔ «تعیین جلسهٔ مصاحبه» را بزنید؛ تاریخ، ساعت، مصاحبه‌گر و لینک جلسه در یک فرم ثبت می‌شود."
            />
          ) : (
            <InterviewList items={interviews} onCancel={(iid) => void cancelInterview(iid)} />
          )}
        </Card>
      )}

      {tab === 'roledoc' && <RoleDocPanel job={job} onSaved={() => jobQ.refresh()} canEdit={canManageAccess} />}

      {tab === 'questions' && <StageQuestionsPanel jobId={job.id} />}

      {tab === 'requisition' && (
        <RequisitionPanel jobId={id} departmentId={job.departmentId} payload={jobQ.data?.requisition} onChange={() => jobQ.refresh()} />
      )}

      {tab === 'publish' && <PublicationCard jobId={id} isPublic={Boolean(job.isPublic)} />}

      {tab === 'criteria' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <Card>
            <CardHeader
              title="معیارهای ارزیابی"
              subtitle={job.criteriaSource === 'template' ? 'ساخته‌شده از الگوی آماده دپارتمان' : 'پیشنهاد هویدا، تأییدشده هنگام ساخت فرصت'}
              icon={job.criteriaSource === 'template' ? FileStack : Sparkles}
            />
            <p className="text-[13px] text-ink-2 leading-relaxed mb-4">{job.understanding.plainExplanation}</p>
            <CriteriaEditor understanding={job.understanding} readOnly />
            <p className="text-[12px] text-ink-3 mt-4">
              تطابق بالا از {toPersianDigits(job.understanding.thresholds.interview)}٪ و نیازمند بررسی از {toPersianDigits(job.understanding.thresholds.review)}٪ · سطح نقش:{' '}
              {job.understanding.seniority}
            </p>
          </Card>
          <div className="flex flex-col gap-5">
            <Card>
              <CardHeader title="پرسش‌نامه" subtitle="پاسخ‌های ثبت‌شده هنگام ساخت فرصت شغلی" icon={ListChecks} />
              <QuestionsEditor questions={job.understanding.questions} answers={job.answers} readOnly />
            </Card>
            {job.extraNotes && (
              <Card>
                <CardHeader title="شرح شغل و نکات مهم" />
                <p className="text-[13.5px] text-ink-2 leading-[1.9] whitespace-pre-wrap">{job.extraNotes}</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'candidates' && (
        <div className={`grid gap-5 ${panelOpen && isWide ? 'grid-cols-[minmax(0,1fr)_440px]' : 'grid-cols-1'}`}>
          <Card padded={false} className="min-w-0">
            <div className="p-4 sm:p-5 border-b border-line-2 flex flex-col gap-3">
              {/* One row only from xl: below it the three filters would wrap one by one beside the search box. */}
              <div className={`flex flex-col gap-3 ${panelOpen && isWide ? '' : 'xl:flex-row xl:items-center'}`}>
                <SearchInput value={qInput} onChange={setQInput} placeholder="جست‌وجوی نام، مهارت، شهر…" className={panelOpen && isWide ? '' : 'xl:w-[260px]'} size="sm" />
                <div className={`flex flex-wrap items-center gap-2 ${panelOpen && isWide ? '' : 'xl:mr-auto'}`}>
                  <Select
                    compact
                    aria-label="تصمیم"
                    value={decision}
                    onChange={(e) => setDecision(e.target.value as DecisionFilter)}
                    options={[
                      { value: 'all', label: 'همه تصمیم‌ها' },
                      { value: 'undecided', label: `بدون تصمیم (${toPersianDigits(counts?.undecided ?? 0)})` },
                      { value: 'approved', label: `تأیید شده (${toPersianDigits(counts?.approved ?? 0)})` },
                      { value: 'review', label: `نیاز به بررسی (${toPersianDigits(counts?.reviewDecision ?? 0)})` },
                      { value: 'rejected', label: `رد شده (${toPersianDigits(counts?.rejected ?? 0)})` },
                    ]}
                  />
                  <Select
                    compact
                    aria-label="وضعیت تکرار"
                    title="نسبت به رزومه‌هایی که پیش‌تر در همین دپارتمان غربال شده‌اند"
                    value={novelty}
                    onChange={(e) => setNovelty(e.target.value as NoveltyFilter)}
                    options={[
                      { value: 'all', label: `همه (${toPersianDigits(counts?.novel ?? 0)} تازه، ${toPersianDigits(counts?.duplicate ?? 0)} تکراری)` },
                      { value: 'new', label: `فقط تازه‌ها (${toPersianDigits(counts?.novel ?? 0)})` },
                      { value: 'duplicate', label: `فقط تکراری‌ها (${toPersianDigits(counts?.duplicate ?? 0)})` },
                      { value: 'unknown', label: `نامشخص (${toPersianDigits(counts?.unknownNovelty ?? 0)})` },
                    ]}
                  />
                  <Select
                    compact
                    aria-label="سابقه کار"
                    value={String(minYears)}
                    onChange={(e) => setMinYears(Number(e.target.value))}
                    options={[
                      { value: '0', label: 'هر میزان سابقه' },
                      { value: '1', label: 'دست‌کم ۱ سال' },
                      { value: '3', label: 'دست‌کم ۳ سال' },
                      { value: '5', label: 'دست‌کم ۵ سال' },
                    ]}
                  />
                  <Select
                    compact
                    aria-label="مرتب‌سازی"
                    value={sort}
                    onChange={(e) => setSort(e.target.value as ResumeSort)}
                    options={[
                      { value: 'match', label: 'بیشترین تطابق' },
                      { value: 'newest', label: 'جدیدترین' },
                      { value: 'experience', label: 'بیشترین سابقه' },
                      { value: 'name', label: 'نام' },
                    ]}
                  />
                </div>
              </div>
              <Segmented<MatchFilter>
                size="sm"
                value={match}
                onChange={setMatch}
                items={MATCH_FILTERS.map((m) => ({ id: m.id, label: m.label, count: counts ? counts[m.id === 'all' ? 'all' : m.id] : undefined }))}
              />
            </div>

            {/* Screening against this department's own history: say it out loud. */}
            {novelty === 'all' && (counts?.duplicate ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5 py-2.5 bg-review-soft border-b border-review/20">
                <CopyCheck className="w-4 h-4 text-review-ink shrink-0" strokeWidth={2} />
                <span className="text-[12.5px] text-review-ink font-medium">
                  {toPersianDigits(counts?.duplicate ?? 0)} رزومه در غربالگری‌های قبلی «{job?.departmentName}» ثبت شده بود؛
                  {toPersianDigits(counts?.novel ?? 0)} رزومه تازه است.
                </span>
                <Button size="sm" variant="secondary" className="mr-auto" onClick={() => setNovelty('duplicate')}>
                  نمایش تکراری‌ها
                </Button>
              </div>
            )}

            {sel.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5 py-2.5 bg-brand-tint border-b border-brand/15 animate-fade-in">
                <span className="text-[13px] font-bold text-brand-stronger ml-2">{toPersianDigits(sel.size)} مورد انتخاب شد</span>
                <Button size="sm" icon={ThumbsUp} onClick={() => bulkDecide('approved')} loading={bulkBusy}>
                  تأیید
                </Button>
                <Button size="sm" variant="secondary" icon={Clock3} onClick={() => bulkDecide('review')} disabled={bulkBusy}>
                  نیاز به بررسی
                </Button>
                <Button size="sm" variant="secondary" icon={ThumbsDown} onClick={() => setBulkReject(true)} disabled={bulkBusy}>
                  رد
                </Button>
                <Button size="sm" variant="secondary" icon={Columns3} onClick={bulkCompare} disabled={sel.size < 2 || sel.size > 4} title="۲ تا ۴ کاندید">
                  مقایسه
                </Button>
                <Button size="sm" variant="danger-soft" icon={Trash2} onClick={() => setBulkDelete(true)} disabled={bulkBusy}>
                  حذف
                </Button>
                <IconButton icon={X} label="لغو انتخاب" size="sm" onClick={() => setSel(new Set())} className="mr-auto" />
              </div>
            )}

            <div className="p-2 sm:p-0">
              {listQ.error ? (
                <ErrorState message={listQ.error} onRetry={listQ.reload} />
              ) : (
                <CandidateTable
                  items={items}
                  loading={listQ.loading}
                  activeId={selected?.id}
                  onOpen={openCandidate}
                  selected={sel}
                  onToggle={toggle}
                  onToggleAll={toggleAll}
                  compact={panelOpen && isWide}
                  emptyState={
                    s.total === 0 && !running ? (
                      <div className="p-5 sm:p-8">
                        <EmptyState
                          icon={UploadCloud}
                          title="هنوز رزومه‌ای برای این فرصت ثبت نشده است"
                          description={closed ? 'این فرصت بسته شده است؛ برای افزودن رزومه آن را دوباره باز کنید.' : 'رزومه‌ها را بارگذاری کنید تا هویدا آن‌ها را با معیارهای این فرصت بسنجد.'}
                          compact
                        />
                        {!closed && !uploadOpen && (
                          <div className="max-w-[640px] mx-auto">
                            <UploadDropzone files={uploadFiles} onChange={setUploadFiles} onBusyChange={setUploadPreparing} compact />
                            {uploadFiles.length > 0 && (
                              <div className="flex justify-end mt-3">
                                <Button icon={Play} disabled={uploadPreparing} onClick={() => startUpload(uploadFiles)}>
                                  شروع تحلیل {toPersianDigits(uploadFiles.length)} رزومه
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <EmptyState icon={Users} title="کاندیدایی با این فیلترها پیدا نشد" description="فیلترها یا عبارت جست‌وجو را تغییر دهید." compact />
                    )
                  }
                />
              )}
            </div>
            {listQ.data && listQ.data.total > 0 && (
              <div className="px-4 sm:px-5 py-3.5 border-t border-line-2">
                <Pagination page={listQ.data.page} totalPages={listQ.data.totalPages} total={listQ.data.total} pageSize={listQ.data.pageSize} onChange={setPage} />
              </div>
            )}
          </Card>

          {panelOpen && isWide && (
            <aside aria-label="جزئیات کاندید" className="hv-card sticky top-[88px] h-[calc(100vh-108px)] overflow-hidden animate-fade-in">
              {sidePanel}
            </aside>
          )}
        </div>
      )}

      {!isWide && (
        <Drawer open={panelOpen} onClose={closeCandidate} width={520} label="جزئیات کاندید">
          {sidePanel}
        </Drawer>
      )}

      <Modal
        open={uploadOpen}
        onClose={cancelUploadSelection}
        size="lg"
        icon={<UploadCloud className="w-5 h-5 text-brand-strong" />}
        title={`افزودن رزومه به «${job.roleTitle}»`}
        description="فایل‌ها را برای همین فرصت انتخاب کنید. می‌توانید بدون تحلیل ثبت کنید یا جداگانه تحلیل را شروع کنید."
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(importProgress)} onClick={cancelUploadSelection}>
              انصراف
            </Button>
            <Button variant="secondary" icon={UploadCloud} loading={Boolean(importProgress)}
              disabled={!exportSource || !uploadFiles.length || uploadPreparing || Boolean(importProgress)}
              onClick={() => void startExportImport()}>
              {importFailures.length ? 'تلاش دوبارهٔ فایل‌های باقی‌مانده' : 'ثبت بدون تحلیل'}
            </Button>
            <Button icon={Play} disabled={!uploadFiles.length || uploadPreparing || Boolean(importProgress) || importFailures.length > 0} onClick={() => startUpload(uploadFiles)}>
              {uploadFiles.length ? `شروع تحلیل ${toPersianDigits(uploadFiles.length)} رزومه` : 'شروع تحلیل'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block text-[13px] font-semibold">
            منبع فایل‌ها برای ثبت بدون تحلیل
            <select className="mt-1 block w-full rounded-md border border-line bg-surface px-2 py-2"
              disabled={Boolean(importProgress) || importFailures.length > 0}
              value={exportSource} onChange={(e) => setExportSource(e.currentTarget.value as ResumeExportBoard | '')}>
              <option value="">منبع را انتخاب کنید</option>
              <option value="jobvision">جاب‌ویژن</option>
              <option value="jobinja">جابینجا</option>
              <option value="other">بارگذاری دستی / منبع دیگر</option>
            </select>
          </label>
          <p className="text-[12px] text-ink-3">این مسیر فقط فایل‌های انتخابی شما را وارد می‌کند؛ اتصال یا همگام‌سازی کاریابی نیست.</p>
          <UploadDropzone files={uploadFiles} onChange={setUploadFiles} onBusyChange={setUploadPreparing}
            disabled={Boolean(importProgress) || importFailures.length > 0} />
          {importProgress && <p role="status">{toPersianDigits(importProgress.done)} از {toPersianDigits(importProgress.total)} فایل بررسی شد.</p>}
          {importFailures.length > 0 && (
            <details className="text-[12px] text-ink-3" open>
              <summary>{toPersianDigits(importFailures.length)} فایل ثبت نشد؛ فقط همان‌ها دوباره ارسال می‌شوند.</summary>
              <ul className="max-h-32 overflow-auto">{importFailures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>
            </details>
          )}
        </div>
      </Modal>

      <EditJobModal job={job} open={editOpen} onClose={() => setEditOpen(false)} onSaved={(j) => jobQ.setData({ job: j })} />
      <JobAccessModal
        jobId={job.id}
        jobTitle={job.roleTitle}
        open={accessOpen}
        onClose={() => setAccessOpen(false)}
        access={jobQ.data?.access ?? null}
        onSaved={(acc: JobAccessPayload) =>
          jobQ.setData((d) => (d ? { ...d, access: acc, job: { ...d.job, accessMode: acc.accessMode, allowedUserIds: acc.allowedUserIds } } : d))
        }
      />
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={doDeleteJob}
        title="حذف فرصت شغلی؟"
        description={`«${job.roleTitle}» همراه با ${faNumber(s.total)} رزومه و فایل‌های اصلی‌شان برای همیشه حذف می‌شود. اگر فقط می‌خواهید دریافت رزومه متوقف شود، فرصت را «بسته» کنید.`}
        confirmLabel="حذف دائمی"
      />
      <ConfirmDialog
        open={bulkDelete}
        onClose={() => setBulkDelete(false)}
        onConfirm={doBulkDelete}
        loading={bulkBusy}
        title={`حذف ${toPersianDigits(sel.size)} رزومه؟`}
        description="رزومه‌های انتخاب‌شده و فایل‌های اصلی‌شان برای همیشه حذف می‌شوند."
        confirmLabel="حذف دائمی"
      />
      <RejectModal
        open={bulkReject}
        name={`${toPersianDigits(sel.size)} کاندید`}
        onClose={() => setBulkReject(false)}
        onConfirm={(note) => bulkDecide('rejected', note)}
        loading={bulkBusy}
      />
    </div>
  );
}
