import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCopy, ExternalLink, Globe2, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { Button, Callout, Card, CardHeader, Chip, ConfirmDialog, EmptyState, Modal, Select, Skeleton, TextArea, TextInput, toast } from '../ui';
import { api } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { PUBLICATION_STATUS_LABEL, type JobBoardId, type JobPublication, type PublicationsView, type PublicationKit, type PublicationApplyMode, type PublicationDryRunReceipt, type PublicationStatus } from '../../types/jobboard';

/**
 * «انتشار در جاب‌بورد» — the last step is a human's, and it is recorded.
 *
 * The card never claims to have posted anything: it writes the ad, offers the
 * canonical link, and records where the HR person pasted it. The board rows say
 * what each board needs (account + paid contract) instead of a dead button.
 */
export function PublicationCard({ jobId, isPublic }: { jobId: string; isPublic: boolean }) {
  const [view, setView] = useState<PublicationsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [kit, setKit] = useState<PublicationKit | null>(null);
  const [kitBusy, setKitBusy] = useState(false);
  const [applyMode, setApplyMode] = useState<PublicationApplyMode>('board');
  const [receipt, setReceipt] = useState<PublicationDryRunReceipt | null>(null);
  const [rehearsing, setRehearsing] = useState(false);
  const previewRequest = useRef(0);
  const [open, setOpen] = useState(false);
  const [board, setBoard] = useState<JobBoardId>('jobinja');
  const [recordStatus, setRecordStatus] = useState<PublicationStatus>('submitted');
  const [editing, setEditing] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api.publications
      .list(jobId)
      .then(setView)
      .catch((err: any) => toast(err?.message || 'خواندن انتشارها ممکن نشد.', 'error'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [jobId]);

  useEffect(() => {
    setKit(null);
    setKitBusy(false);
    setReceipt(null);
    setRehearsing(false);
    return () => { previewRequest.current++; };
  }, [jobId, isPublic]);

  const dismissKit = () => {
    previewRequest.current++;
    setKit(null);
    setKitBusy(false);
    setReceipt(null);
    setRehearsing(false);
  };

  const showKit = async (id: JobBoardId) => {
    const request = ++previewRequest.current;
    setKit(null);
    setReceipt(null);
    setRehearsing(false);
    setKitBusy(true);
    try {
      const { kit: next } = await api.publications.kit(jobId, id, applyMode);
      if (request === previewRequest.current) setKit(next);
    } catch (err: any) {
      if (request === previewRequest.current) toast(err?.message || 'ساخت متن آگهی ممکن نشد.', 'error');
    } finally {
      if (request === previewRequest.current) setKitBusy(false);
    }
  };

  const rehearse = async () => {
    if (!kit || rehearsing || kit.missing.length) return;
    const request = previewRequest.current;
    setRehearsing(true);
    try {
      const { receipt: result } = await api.publications.rehearse(jobId, {
        board: kit.board, applyMode: kit.applyMode, draftVersion: kit.draftVersion,
      });
      if (request === previewRequest.current) setReceipt(result);
    } catch (err: any) {
      if (request === previewRequest.current) {
        toast(err?.message || 'آزمون انتشار ممکن نشد.', 'error');
        if (err?.status === 409) dismissKit();
      }
    } finally {
      if (request === previewRequest.current) setRehearsing(false);
    }
  };

  const openRecord = (item?: JobPublication) => {
    setEditing(item?.id ?? null);
    setBoard(item?.board ?? 'jobinja');
    setRecordStatus(item?.status ?? 'submitted');
    setUrl(item?.url ?? '');
    setNote(item?.note ?? '');
    setOpen(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const { view: next } = editing
        ? await api.publications.update(editing, { status: recordStatus, url, note })
        : await api.publications.record(jobId, { board, status: recordStatus, url, note });
      if (next) setView(next);
      setOpen(false);
      toast('وضعیت دستی آگهی ثبت شد.');
    } catch (err: any) {
      toast(err?.message || 'ثبت انتشار ممکن نشد.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (id: string, status: string) => {
    try {
      const { view: next } = await api.publications.update(id, { status });
      if (next) setView(next);
      toast(status === 'removed' ? 'برداشته شد.' : 'وضعیت ثبت شد.', 'info');
    } catch (err: any) {
      toast(err?.message || 'تغییر وضعیت ممکن نشد.', 'error');
    }
  };

  return (
    <Card>
      <CardHeader
        icon={Globe2}
        title="انتشار در جاب‌بورد"
        subtitle="متن آماده + ثبت این‌که کجا منتشر شد"
        action={
          <Button size="sm" icon={Plus} onClick={() => openRecord()}>
            ثبت انتشار
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <Callout tone="info" icon={TriangleAlert} title="انتشار خودکار نداریم — و پنهانش نمی‌کنیم">
          متن آگهی را آماده کنید، مسیر دریافت درخواست را انتخاب کنید و پیش‌نمایش را ببینید.
          اجرای آزمایشی به جاب‌بورد وصل نیست و هیچ آگهی‌ای منتشر نمی‌کند.
        </Callout>

        <Select
          label="کارجو کجا درخواست بدهد؟"
          value={applyMode}
          onChange={(e) => { dismissKit(); setApplyMode(e.target.value as PublicationApplyMode); }}
          options={[
            { value: 'board', label: 'در پنل خود جاب‌بورد' },
            { value: 'hovida', label: 'در صفحهٔ استخدام هویدا' },
          ]}
        />
        {applyMode === 'hovida' && !isPublic && (
          <p className="text-[12.5px] text-ink-3 leading-relaxed">
            اول «انتشار در پورتال» را روشن کنید تا لینک درخواست هویدا آماده شود.
          </p>
        )}
        {kitBusy && <p role="status" className="text-[12px] text-ink-3">پیش‌نمایش در حال آماده‌شدن است…</p>}

        {loading && <Skeleton className="h-24" />}

        {view && (
          <>
            <div className="flex flex-wrap gap-2">
              {view.boards.slice(0, 6).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => void showKit(b.id)}
                  className="text-[12px] rounded-full border border-line px-2.5 py-1 inline-flex items-center gap-1 hover:border-brand hover:text-brand-ink transition"
                  title={b.requires}
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  متن {b.label}
                  {b.live && <CheckCircle2 className="w-3.5 h-3.5 text-success-ink" />}
                </button>
              ))}
            </div>

            {view.items.length === 0 ? (
              <EmptyState
                icon={Globe2}
                title="هنوز جایی ثبت نشده است"
                description="متن آگهی را از بالا بردارید، در جاب‌بورد بچسبانید، و یک خط این‌جا ثبت کنید: کجا، با چه لینکی، چه روزی."
              />
            ) : (
              <div className="divide-y divide-line-2">
                {view.items.map((item) => (
                  <div key={item.id} className="py-2.5 flex flex-wrap items-center gap-2">
                    <Chip tone={item.status === 'live' ? 'brand' : item.status === 'removed' ? 'neutral' : 'warning'}>
                      {PUBLICATION_STATUS_LABEL[item.status]}
                    </Chip>
                    <span className="text-[13px] font-semibold text-ink">
                      {view.boards.find((b) => b.id === item.board)?.label || 'جای دیگر'}
                    </span>
                    <span className="text-[11.5px] text-ink-4">
                      {item.postedAtJalali} — {item.postedByName}
                    </span>
                    {item.url && (
                      <a href={item.url} target="_blank" rel="noreferrer" className="text-[12px] text-brand-ink inline-flex items-center gap-1">
                        لینک آگهی
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <div className="mr-auto flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => openRecord(item)}>
                        تغییر وضعیت
                      </Button>
                      {item.status === 'live' && (
                        <Button size="sm" variant="ghost" onClick={() => void setStatus(item.id, 'removed')}>
                          برداشته شد
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => setRemoving(item.id)}
                        title="حذف ثبت"
                        aria-label="حذف ثبت"
                        className="p-1.5 rounded-md text-ink-4 hover:text-low-ink hover:bg-canvas transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {view.portalUrl && (
              <p className="text-[12px] text-ink-3 leading-relaxed">
                لینک اصلی همیشه صفحهٔ خودتان است:{' '}
                <a href={view.portalUrl} target="_blank" rel="noreferrer" className="text-brand-ink">
                  {view.portalUrl}
                </a>{' '}
                — همان‌جا که `JobPosting` معتبر برای گوگل هم سرو می‌شود.
              </p>
            )}
          </>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? 'تغییر وضعیت آگهی' : 'ثبت وضعیت آگهی'}
        description="این ثبت دستی برای تیم شماست؛ چیزی برای جاب‌بورد فرستاده نمی‌شود."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              بستن
            </Button>
            <Button loading={saving} disabled={recordStatus === 'live' && !url.trim()} onClick={() => void save()}>
              ثبت
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Select
            label="جاب‌بورد"
            value={board}
            disabled={Boolean(editing)}
            onChange={(e) => setBoard(e.target.value as JobBoardId)}
            options={(view?.boards || []).map((b) => ({ value: b.id, label: b.label }))}
          />
          <Select
            label="وضعیت"
            value={recordStatus}
            onChange={(e) => setRecordStatus(e.target.value as PublicationStatus)}
            options={Object.entries(PUBLICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
          />
          <TextInput label={recordStatus === 'live' ? 'لینک آگهی منتشرشده (الزامی)' : 'لینک آگهی (اختیاری)'} value={url} onChange={(e) => setUrl(e.target.value)} latin placeholder="https://jobinja.ir/…" />
          <TextArea label="یادداشت (اختیاری)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="مثلاً: بستهٔ ۳۰ روزه، تا پایان ماه." />
        </div>
      </Modal>

      <Modal
        open={Boolean(kit)}
        onClose={dismissKit}
        title={kit ? `متن آگهی برای ${kit.boardLabel}` : 'متن آگهی'}
        description={kit?.requires}
        footer={
          <>
            <Button variant="ghost" onClick={dismissKit}>
              بستن
            </Button>
            <Button
              icon={ClipboardCopy}
              variant="secondary"
              disabled={Boolean(kit?.missing.includes('شرح شغل') || (kit?.applyMode === 'hovida' && !kit?.portalUrl))}
              onClick={() => {
                if (!kit) return;
                void copyText(kit.text).then((ok) => toast(ok ? 'متن کپی شد؛ در فرم جاب‌بورد بچسبانید.' : 'کپی ممکن نشد؛ متن را انتخاب و کپی کنید.', ok ? 'success' : 'error'));
              }}
            >
              کپی متن
            </Button>
            <Button loading={rehearsing} disabled={Boolean(!kit || kit.missing.length || receipt)} onClick={() => void rehearse()}>
              تأیید برای اجرای آزمایشی
            </Button>
          </>
        }
      >
        {kit && (
          <div className="flex flex-col gap-3">
            <p className="text-[12px] text-ink-3">
              {kit.organizationName} · {kit.title} · {kit.boardLabel} · {kit.applyMode === 'board' ? 'دریافت در جاب‌بورد' : 'دریافت در هویدا'}
            </p>
            <pre dir="rtl" className="text-[12.5px] leading-[1.9] whitespace-pre-wrap bg-canvas border border-line-2 rounded-[10px] p-3 max-h-[320px] overflow-auto">
              {kit.text}
            </pre>
            {kit.missing.length > 0 && (
              <p className="text-[12px] text-warning-ink leading-relaxed">
                این‌ها را جاب‌بورد می‌پرسد و ما از خودمان نمی‌سازیم: {kit.missing.join('، ')}.
              </p>
            )}
            {receipt && (
              <div role="status" className="text-[12px] text-ink-3">
                آزمون ثبت شد: «در انتظار بررسی» در پنل آزمایشی. هیچ آگهی واقعی منتشر نشد.
                <span dir="ltr" className="block font-mono">{receipt.receiptId.slice(0, 17)}</span>
              </div>
            )}
            {kit.portalUrl && (
              <p className="text-[11.5px] text-ink-4">
                لینک درخواست به صفحهٔ استخدام شما در هویدا می‌رود.
              </p>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          try {
            const { view: next } = await api.publications.remove(removing);
            if (next) setView(next);
            toast('ثبت پاک شد.', 'info');
          } catch (err: any) {
            toast(err?.message || 'حذف ممکن نشد.', 'error');
          } finally {
            setRemoving(null);
          }
        }}
        title="این ثبت پاک شود؟"
        description="اگر فقط آگهی را برداشته‌اید، بهتر است وضعیتش را «برداشته شد» کنید تا تاریخچه بماند."
        confirmLabel="پاک کن"
      />
    </Card>
  );
}
