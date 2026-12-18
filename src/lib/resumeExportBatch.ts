/** Upload independently so one broken file never discards the rest of the batch. */
export async function runResumeExportBatch(
  files: File[],
  requestIdOf: (file: File) => string,
  send: (file: File, requestId: string) => Promise<{ id: string }>,
  progress: (done: number, total: number) => void = () => {}
): Promise<{ saved: number; failed: { file: File; error: string }[] }> {
  let next = 0;
  let done = 0;
  let saved = 0;
  const failures = new Map<number, { file: File; error: string }>();
  async function worker() {
    while (next < files.length) {
      const index = next++;
      const file = files[index];
      try {
        await send(file, requestIdOf(file));
        saved++;
      } catch (error) {
        failures.set(index, { file, error: error instanceof Error ? error.message : 'ثبت تأیید نشد.' });
      } finally {
        progress(++done, files.length);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  return { saved, failed: [...failures.entries()].sort(([a],[b]) => a-b).map(([,failure]) => failure) };
}
