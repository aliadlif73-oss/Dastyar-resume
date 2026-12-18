/** Provenance for user-selected archive members: UI-only, never a disk path. */
export interface UploadSource {
  archiveName?: string;
  relativePath: string;
}

const sources = new WeakMap<File, UploadSource>();
const originals = new WeakMap<File, File>();

export function rememberUploadOriginal(prepared: File, original: File): void {
  if (prepared !== original) originals.set(prepared, original);
}

export function uploadOriginal(file: File): File {
  return originals.get(file) ?? file;
}

export function setUploadSource(file: File, source: UploadSource): void {
  sources.set(file, source);
}

export function uploadSourceLabel(file: File): string {
  const source = sources.get(file);
  if (!source) return file.name;
  return source.archiveName ? `${source.archiveName} / ${source.relativePath}` : source.relativePath;
}

/**
 * Distinct candidates can have the same file name, size, last-modified date,
 * and even identical files. Only dedupe the same selected File object, never
 * infer a duplicate candidate from file metadata.
 */
export function mergeStagedFiles(
  latest: File[],
  picked: File[],
  limits: { maxBytes: number; maxFiles: number }
): { files: File[]; oversized: number; overLimit: number; repeats: number } {
  const files = [...latest];
  const known = new Set(latest);
  let oversized = 0;
  let overLimit = 0;
  let repeats = 0;
  for (const file of picked) {
    if (known.has(file)) {
      repeats++;
    } else if (uploadOriginal(file).size > limits.maxBytes) {
      oversized++;
    } else if (files.length >= limits.maxFiles) {
      overLimit++;
    } else {
      known.add(file);
      files.push(file);
    }
  }
  return { files, oversized, overLimit, repeats };
}

/** A clear or dialog exit invalidates every pending operation from that view. */
export function createStagingSession() {
  let current = new AbortController();
  let pending = 0;
  return {
    begin() {
      const session = current;
      pending++;
      let finished = false;
      return {
        signal: session.signal,
        isCurrent: () => !session.signal.aborted,
        finish() {
          if (finished || session.signal.aborted) return false;
          finished = true;
          return --pending === 0;
        },
      };
    },
    reset() {
      current.abort();
      pending = 0;
      current = new AbortController();
    },
  };
}
