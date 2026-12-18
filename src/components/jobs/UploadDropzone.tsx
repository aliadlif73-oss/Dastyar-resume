import React, { useLayoutEffect, useRef, useState } from 'react';
import { Download, FileArchive, FileAudio, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon, Loader2, Mail, Presentation, UploadCloud, X } from 'lucide-react';
import { processUploadFiles } from '../../lib/extractText';
import { createStagingSession, mergeStagedFiles, uploadOriginal, uploadSourceLabel } from '../../lib/uploadStaging';
import { formatFileSize, toPersianDigits } from '../../lib/normalizeFa';
import { toast } from '../ui';
import { usePublicConfig } from '../../lib/config';

function iconFor(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'gif', 'avif', 'svg'].includes(ext)) return ImageIcon;
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz'].includes(ext)) return FileArchive;
  if (['xlsx', 'xls', 'ods', 'csv', 'numbers'].includes(ext)) return FileSpreadsheet;
  if (['pptx', 'ppt', 'odp', 'key'].includes(ext)) return Presentation;
  if (['eml', 'msg'].includes(ext)) return Mail;
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'amr'].includes(ext)) return FileAudio;
  if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'wmv', '3gp'].includes(ext)) return FileVideo;
  return FileText;
}

/**
 * Drag & drop / pick resumes in ANY format — PDF, Word, scans and photos,
 * Excel, PowerPoint, e-mails, web pages, audio/video, or a ZIP of them.
 * The size and batch limits come from /admin › تنظیمات سامانه.
 */
export function UploadDropzone({
  files,
  onChange,
  disabled,
  compact,
  onBusyChange,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { maxFileMb, maxFilesPerBatch } = usePublicConfig();
  const maxBytes = maxFileMb * 1024 * 1024;
  const [dragging, setDragging] = useState(false);
  const [unpacking, setUnpacking] = useState<{ current: number; total: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Multiple picks in the same view merge; quitting that view or clearing
  // aborts its pending work, so it cannot change the next selection.
  const filesRef = useRef(files);
  filesRef.current = files;
  const sessionRef = useRef(createStagingSession());
  const busyRef = useRef(onBusyChange);
  busyRef.current = onBusyChange;
  useLayoutEffect(() => () => {
    sessionRef.current.reset();
    busyRef.current?.(false);
  }, []);

  const setBusy = (busy: boolean) => {
    if (!busy) setUnpacking(null);
    busyRef.current?.(busy);
  };

  const clearAll = () => {
    sessionRef.current.reset();
    setBusy(false);
    filesRef.current = [];
    onChange([]);
  };

  const stage = async (read: () => Promise<File[]> | File[]) => {
    const operation = sessionRef.current.begin();
    setBusy(true);
    setUnpacking({ current: 0, total: 0 });
    try {
      const raw = await read();
      if (!operation.isCurrent() || !raw.length) return;
      const skipped = { oversized: 0, overLimit: 0 };
      const unpacked = await processUploadFiles(
        raw,
        (current, total) => {
          if (operation.isCurrent()) setUnpacking({ current, total });
        },
        { maxEntryBytes: maxBytes, maxFiles: maxFilesPerBatch, signal: operation.signal },
        skipped
      );
      if (!operation.isCurrent()) return;
      const merged = mergeStagedFiles(filesRef.current, unpacked, { maxBytes, maxFiles: maxFilesPerBatch });
      filesRef.current = merged.files;
      onChange(merged.files);
      const tooBig = skipped.oversized + merged.oversized;
      const overBatch = skipped.overLimit + merged.overLimit;
      if (tooBig) toast(`${toPersianDigits(tooBig)} فایل بیش از ${toPersianDigits(maxFileMb)} مگابایت بود و اضافه نشد.`, 'error');
      if (overBatch) toast(`در هر نوبت حداکثر ${toPersianDigits(maxFilesPerBatch)} فایل؛ ${toPersianDigits(overBatch)} فایل اضافه نشد.`, 'error');
    } catch (error) {
      if (operation.isCurrent() && !(error instanceof DOMException && error.name === 'AbortError')) {
        toast('آماده‌سازی فایل‌ها ممکن نشد. دوباره از «انتخاب فایل» استفاده کنید.', 'error');
      }
    } finally {
      if (operation.finish()) setBusy(false);
    }
  };

  const add = (list: FileList | File[]) => {
    const raw = Array.from(list);
    if (raw.length) void stage(() => raw);
  };

  const pickFromDownloads = () => {
    const browser = window as Window & {
      showOpenFilePicker?: (options: { startIn: 'downloads'; multiple: true }) => Promise<Array<{ getFile: () => Promise<File> }>>;
    };
    if (!browser.showOpenFilePicker) return inputRef.current?.click();
    void stage(async () => {
      const handles = await browser.showOpenFilePicker!({ startIn: 'downloads', multiple: true });
      return Promise.all(handles.map((handle) => handle.getFile()));
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        role="button"
        tabIndex={0}
        aria-disabled={disabled}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault(); // Space would also scroll the page
          if (!disabled) inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={(e) => {
          // Moving over the icon or text inside fires dragleave too: only leaving the zone counts.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled && e.dataTransfer.files?.length) void add(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center text-center rounded-[16px] border-2 border-dashed transition-colors ${
          compact ? 'py-7 px-4' : 'py-10 px-6'
        } ${disabled ? 'opacity-60 cursor-not-allowed border-line' : dragging ? 'border-brand bg-brand-tint cursor-copy' : 'border-line-strong bg-surface hover:border-brand/50 hover:bg-brand-tint/50 cursor-pointer'}`}
      >
        <span className="w-12 h-12 rounded-[14px] bg-brand-soft flex items-center justify-center mb-3">
          {unpacking ? <Loader2 className="w-6 h-6 text-brand-strong animate-spin" /> : <UploadCloud className="w-6 h-6 text-brand-strong" strokeWidth={1.7} />}
        </span>
        <p className="text-[14px] font-bold text-ink">
          {unpacking
            ? unpacking.total
              ? `در حال باز کردن فایل فشرده: ${toPersianDigits(unpacking.current)} از ${toPersianDigits(unpacking.total)}`
              : 'در حال آماده‌سازی فایل‌ها…'
            : 'رزومه‌ها را اینجا رها کنید یا برای انتخاب بزنید'}
        </p>
        <p className="text-[12.5px] text-ink-3 mt-1.5 leading-relaxed">
          هر قالبی پذیرفته می‌شود: PDF، Word، عکس و اسکن، اکسل، پاورپوینت، ایمیل، صفحه وب، فایل صوتی/ویدیویی یا یک ZIP از چند رزومه — هر فایل حداکثر {toPersianDigits(maxFileMb)} مگابایت
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
        <button type="button" onClick={pickFromDownloads} disabled={disabled}
          className="inline-flex gap-1.5 items-center font-semibold text-brand-strong px-2 py-1 rounded-md hover:bg-brand-tint">
          <Download className="w-3.5 h-3.5" /> انتخاب فایل‌های دانلودشده
        </button>
        {unpacking && (
          <button type="button" onClick={clearAll} disabled={disabled} className="font-semibold px-2 py-1">
            لغو آماده‌سازی و پاک کردن
          </button>
        )}
      </div>
      {files.length > 0 && (
        <div className="rounded-[12px] border border-line bg-surface">
          <div className="flex items-center justify-between px-3.5 h-10 border-b border-line-2">
            <span className="text-[12.5px] font-bold text-ink-2">{toPersianDigits(files.length)} فایل در پیش‌نمایش، هنوز بارگذاری نشده</span>
            <button type="button" onClick={clearAll} className="text-[12px] font-semibold text-ink-3 hover:text-low-ink" disabled={disabled}>
              پاک کردن همه
            </button>
          </div>
          <ul className="max-h-[220px] overflow-y-auto hv-scroll divide-y divide-line-2">
            {files.map((f, i) => {
              const Icon = iconFor(f.name);
              const sourceLabel = uploadSourceLabel(f);
              return (
                <li key={`${f.name}_${f.size}_${i}`} className="flex items-center gap-3 px-3.5 py-2">
                  <Icon className="w-4 h-4 text-ink-4 shrink-0" strokeWidth={1.8} />
                  <span className="flex-1 min-w-0 text-[13px] text-ink-2 truncate text-right" dir="auto" title={sourceLabel}>
                    {sourceLabel}
                  </span>
                  <span className="text-[11.5px] text-ink-4 shrink-0">{formatFileSize(uploadOriginal(f).size)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      filesRef.current = filesRef.current.filter((entry) => entry !== f);
                      onChange(filesRef.current);
                    }}
                    disabled={disabled}
                    aria-label={`حذف ${f.name}`}
                    className="w-7 h-7 rounded-md flex items-center justify-center text-ink-4 hover:text-low-ink hover:bg-low-soft"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
