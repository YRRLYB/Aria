import type { LibraryScanProgress } from "@/lib/libraryScan";

export function LibraryScanStatus({ progress }: { progress?: LibraryScanProgress | null }) {
  if (!progress || progress.status === "complete") return null;
  if (progress.status === "error") {
    return <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{progress.error || "扫描失败，请检查目录后重试。"}</p>;
  }
  const { total, processed, phase } = progress;
  const label = phase === "metadata" ? "正在读取歌曲信息" : phase === "saving" ? "正在保存曲库" : "正在查找音频文件";
  return (
    <div role="status">
      <div className="flex items-center justify-between gap-3 text-xs font-medium text-[var(--text-secondary)]">
        <span>{label}</span>
        <span className="tabular-nums">{total > 0 ? `${processed}/${total}` : "准备中"}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
        <div
          className="h-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none"
          style={{ transform: `scaleX(${total > 0 ? Math.min(1, processed / total) : 0.08})` }}
        />
      </div>
    </div>
  );
}
