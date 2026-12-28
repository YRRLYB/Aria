import { api } from "./api";

type ScanResult = Awaited<ReturnType<typeof api.getLibraryScanProgress>>;
export type LibraryScanProgress = Pick<ScanResult, "status" | "phase" | "processed" | "total" | "error">;

/** Keep the complete library out of the UI's long-lived progress state. */
export async function scanLibraryFolder(path: string, report?: (progress: LibraryScanProgress) => void) {
  let progress: LibraryScanProgress = {
    status: "running", phase: "discovering", processed: 0, total: 0, error: null,
  };
  report?.(progress);
  try {
    const { jobId } = await api.startLibraryScan(path);
    while (true) {
      const result = await api.getLibraryScanProgress(jobId);
      const { status, phase, processed, total, error } = result;
      progress = { status, phase, processed, total, error };
      if (status === "error") throw new Error(error || "扫描失败，请检查目录后重试。");
      report?.(progress);
      if (status === "complete") return result;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } catch (cause) {
    const error = progress.error || "暂时无法连接曲库服务，请稍后重试。";
    report?.({ ...progress, status: "error", error });
    throw new Error(error, { cause });
  }
}
