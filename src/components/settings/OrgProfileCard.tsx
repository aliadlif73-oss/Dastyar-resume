/**
 * «پروفایل سازمان» — the employer's own words, edited where the workspace lives.
 *
 * The card shows its own readiness (which section is still empty, which value is
 * still a slogan) because that is the honest way to ask a team for copy: not
 * «complete your profile», but «this section has nothing in it yet, and the
 * portal will not show it».
 */
import { useEffect, useState } from 'react';
import { Plus, Save, Sparkles, Trash2, Workflow } from 'lucide-react';
import { Button, Callout, Card, CardHeader, Chip, TextArea, TextInput, toast } from '../ui';
import { api } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { toPersianDigits } from '../../lib/format';
import { EMPTY_ORG_PROFILE, type OrgProfile } from '../../types/org-profile';

type ValueRow = OrgProfile['values'][number];
type StepRow = OrgProfile['process'][number];

let seq = 0;
const newValue = (): ValueRow => ({ id: `v-${++seq}`, title: '', statement: '', inPractice: '' });
const newStep = (): StepRow => ({ id: `s-${++seq}`, title: '', duration: '', detail: '' });

export function OrgProfileCard() {
  const canEdit = useCan('admin');
  const [profile, setProfile] = useState<OrgProfile>(EMPTY_ORG_PROFILE);
  const [readiness, setReadiness] = useState<{ percent: number; sloganValues: string[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.org.profile
      .get()
      .then((r) => {
        setProfile(r.profile);
        setReadiness(r.readiness);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const patch = (next: Partial<OrgProfile>) => setProfile((p) => ({ ...p, ...next }));

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.org.profile.save(profile);
      setProfile(r.profile);
      setReadiness(r.readiness);
      toast(r.readiness.percent === 100 ? 'پروفایل سازمان کامل ذخیره شد.' : `ذخیره شد — ${toPersianDigits(r.readiness.percent)}٪ کامل است.`);
    } catch (e: any) {
      toast(e?.message || 'ذخیره ممکن نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-[820px]">
      <CardHeader
        icon={Sparkles}
        title="پروفایل سازمان و فرهنگ"
        subtitle="همان چیزی که کارجو پیش از درخواست می‌خواند: مأموریت، فرهنگ، مزایا و فرایند استخدام — با کلمات خودِ تیم."
        action={<Chip tone={readiness && readiness.percent >= 80 ? 'brand' : 'neutral'}>{readiness ? `${toPersianDigits(readiness.percent)}٪` : '—'}</Chip>}
      />

      {!canEdit && (
        <Callout tone="info" className="mb-4">
          این متن شرکت را در صفحهٔ عمومی نشان می‌دهد؛ ویرایشش با مدیر یا مالک فضای کاری است.
        </Callout>
      )}

      {readiness && readiness.percent < 100 && (
        <Callout tone="info" className="mb-4">
          بخش‌هایی که خالی بمانند در صفحهٔ عمومی نمایش داده نمی‌شوند؛ متن آماده‌ای جای آن‌ها نمی‌گذاریم. الان{' '}
          {toPersianDigits(readiness.percent)}٪ پر است.
        </Callout>
      )}

      <div className="flex flex-col gap-4">
        <TextArea
          label="مأموریت — در یک پاراگراف"
          hint="چه کاری انجام می‌دهید و برای چه کسی. همین متن با عنوان «دربارهٔ ما» در پورتال شغلی می‌آید."
          value={profile.mission}
          onChange={(e) => patch({ mission: e.target.value })}
          rows={4}
          maxLength={1200}
          disabled={!canEdit || loading}
        />
        <TextArea
          label="چرا اینجا؟"
          hint="چه چیزی اینجا هست که در جای دیگر نیست. اگر چیزی نیست، خالی بگذارید — جملهٔ کلی بهتر از سکوت نیست."
          value={profile.whyUs}
          onChange={(e) => patch({ whyUs: e.target.value })}
          rows={3}
          maxLength={800}
          disabled={!canEdit || loading}
        />

        <div>
          <p className="text-[13px] font-semibold text-ink-2 mb-1">فرهنگ — ارزش‌هایی که در عمل دیده می‌شوند</p>
          <p className="text-[11.5px] text-ink-3 leading-relaxed mb-2">
            برای هر ارزش، بنویسید «در یک روز عادی چه شکلی است». ارزشی که فقط یک کلمه باشد، شعار است و در کارت زیر همین را می‌گوییم.
          </p>
          {readiness?.sloganValues.length ? (
            <Callout tone="warning" className="mb-2">
              این ارزش‌ها هنوز شعارند (بدون «در عمل»): {readiness.sloganValues.join('، ')}
            </Callout>
          ) : null}
          <div className="flex flex-col gap-3">
            {profile.values.map((v, i) => (
              <div key={v.id} className="rounded-control border border-line-2 bg-canvas p-3 flex flex-col gap-2">
                <div className="flex items-end gap-2">
                  <TextInput
                    label={`ارزش ${toPersianDigits(i + 1)}`}
                    value={v.title}
                    onChange={(e) => patch({ values: profile.values.map((x) => (x.id === v.id ? { ...x, title: e.target.value } : x)) })}
                    placeholder="شفافیت"
                    disabled={!canEdit}
                    wrapperClassName="flex-1"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Trash2}
                    onClick={() => patch({ values: profile.values.filter((x) => x.id !== v.id) })}
                    disabled={!canEdit}
                    aria-label="حذف ارزش"
                  >
                    حذف
                  </Button>
                </div>
                <TextArea
                  label="یعنی چه"
                  value={v.statement}
                  onChange={(e) => patch({ values: profile.values.map((x) => (x.id === v.id ? { ...x, statement: e.target.value } : x)) })}
                  rows={2}
                  maxLength={400}
                  disabled={!canEdit}
                />
                <TextArea
                  label="در عمل چه شکلی است"
                  value={v.inPractice}
                  onChange={(e) => patch({ values: profile.values.map((x) => (x.id === v.id ? { ...x, inPractice: e.target.value } : x)) })}
                  rows={2}
                  maxLength={400}
                  disabled={!canEdit}
                />
              </div>
            ))}
            {profile.values.length < 6 && (
              <div>
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => patch({ values: [...profile.values, newValue()] })} disabled={!canEdit}>
                  افزودن ارزش
                </Button>
              </div>
            )}
          </div>
        </div>

        <div>
          <p className="text-[13px] font-semibold text-ink-2 mb-1">مزایا</p>
          <p className="text-[11.5px] text-ink-3 mb-2">هر خط یک مزیت واقعی — بیمه، دورکاری، بودجهٔ آموزش، مرخصی. چیزی که نمی‌دهید را ننویسید.</p>
          <div className="flex flex-col gap-2">
            {profile.benefits.map((b, i) => (
              <div key={i} className="flex items-end gap-2">
                <TextInput
                  value={b}
                  onChange={(e) => patch({ benefits: profile.benefits.map((x, j) => (j === i ? e.target.value : x)) })}
                  placeholder="بیمهٔ تکمیلی برای خود و خانواده"
                  disabled={!canEdit}
                  wrapperClassName="flex-1"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Trash2}
                  onClick={() => patch({ benefits: profile.benefits.filter((_, j) => j !== i) })}
                  disabled={!canEdit}
                  aria-label="حذف مزیت"
                >
                  حذف
                </Button>
              </div>
            ))}
            {profile.benefits.length < 20 && (
              <div>
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => patch({ benefits: [...profile.benefits, ''] })} disabled={!canEdit}>
                  افزودن مزیت
                </Button>
              </div>
            )}
          </div>
        </div>

        <div>
          <p className="text-[13px] font-semibold text-ink-2 mb-1 flex items-center gap-1.5">
            <Workflow className="w-4 h-4" /> فرایند استخدام
          </p>
          <p className="text-[11.5px] text-ink-3 mb-2">مرحله‌ها را به ترتیب بنویسید؛ کارجو می‌داند چه انتظاری داشته باشد و چند وقت طول می‌کشد.</p>
          <div className="flex flex-col gap-3">
            {profile.process.map((s, i) => (
              <div key={s.id} className="rounded-control border border-line-2 bg-canvas p-3 flex flex-col gap-2">
                <div className="flex items-end gap-2">
                  <TextInput
                    label={`مرحله ${toPersianDigits(i + 1)}`}
                    value={s.title}
                    onChange={(e) => patch({ process: profile.process.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)) })}
                    placeholder="گفت‌وگوی اول با منابع انسانی"
                    disabled={!canEdit}
                    wrapperClassName="flex-1"
                  />
                  <TextInput
                    label="مدت"
                    value={s.duration}
                    onChange={(e) => patch({ process: profile.process.map((x) => (x.id === s.id ? { ...x, duration: e.target.value } : x)) })}
                    placeholder="۳۰ دقیقه"
                    disabled={!canEdit}
                    wrapperClassName="w-32"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Trash2}
                    onClick={() => patch({ process: profile.process.filter((x) => x.id !== s.id) })}
                    disabled={!canEdit}
                    aria-label="حذف مرحله"
                  >
                    حذف
                  </Button>
                </div>
                <TextArea
                  label="با چه کسی و برای چه"
                  value={s.detail}
                  onChange={(e) => patch({ process: profile.process.map((x) => (x.id === s.id ? { ...x, detail: e.target.value } : x)) })}
                  rows={2}
                  maxLength={400}
                  disabled={!canEdit}
                />
              </div>
            ))}
            {profile.process.length < 8 && (
              <div>
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => patch({ process: [...profile.process, newStep()] })} disabled={!canEdit}>
                  افزودن مرحله
                </Button>
              </div>
            )}
          </div>
        </div>

        <TextInput
          label="چند روزه پاسخ می‌دهیم؟"
          hint="صفر یعنی قولی نمی‌دهیم و پورتال چیزی نمی‌نویسد. عدد را فقط وقتی بنویسید که واقعاً رعایتش می‌کنید."
          value={String(profile.responseDays || '')}
          onChange={(e) => patch({ responseDays: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })}
          latin
          inputMode="numeric"
          disabled={!canEdit || loading}
          wrapperClassName="w-48"
        />
      </div>

      {canEdit && (
        <div className="flex justify-end mt-5 pt-4 border-t border-line-2">
          <Button icon={Save} onClick={() => void save()} loading={busy} disabled={loading}>
            ذخیرهٔ پروفایل
          </Button>
        </div>
      )}
    </Card>
  );
}
