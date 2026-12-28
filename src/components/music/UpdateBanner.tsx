import { useState } from "react";
import { Download, ExternalLink, RefreshCw, RotateCw, Sparkles, X } from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import type { UpdateState } from "@/lib/api";
import { cn } from "@/lib/utils";

export function formatTransferSpeed(bytesPerSecond: number | null | undefined): string | null {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return null;
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

export function isUpdateVersionNewer(
  availableVersion: string | null | undefined,
  currentVersion: string | null | undefined,
): boolean {
  const parse = (input: string) => {
    const cleaned = input.trim().replace(/^v/i, "");
    const [core, pre = ""] = cleaned.split("-", 2);
    const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return { major: nums[0] || 0, minor: nums[1] || 0, patch: nums[2] || 0, pre };
  };
  const available = typeof availableVersion === "string" ? availableVersion.trim() : "";
  const current = typeof currentVersion === "string" ? currentVersion.trim() : "";
  if (!available || !current) return false;
  const left = parse(available);
  const right = parse(current);
  for (const key of ["major", "minor", "patch"] as const) {
    if (left[key] !== right[key]) return left[key] > right[key];
  }
  if (!left.pre && right.pre) return true;
  if (left.pre && !right.pre) return false;
  return left.pre > right.pre;
}

export function UpdateHeaderPill({
  state,
  onClick,
}: {
  state: UpdateState | null;
  onClick: () => void;
}) {
  if (!state) return null;
  const isAvailable = state.status === "available";
  const isDownloading = state.status === "downloading";
  const isDownloaded = state.status === "downloaded";
  const isInstalling = state.status === "installing";
  if (!isAvailable && !isDownloading && !isDownloaded && !isInstalling) {
    return null;
  }
  if (!isInstalling && !isUpdateVersionNewer(state.availableVersion, state.currentVersion)) {
    return null;
  }

  const percent = Math.max(0, Math.min(100, Math.round(state.percent ?? 0)));
  const titleText = isDownloaded
    ? `v${state.availableVersion ?? ""} 已就绪，点击重启并更新`
    : isDownloading
      ? `正在下载 v${state.availableVersion ?? ""} (${percent}%)`
      : isInstalling
        ? "正在启动安装程序…"
        : `发现新版本 v${state.availableVersion ?? ""}`;
  const ringRadius = 15;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - percent / 100);

  return (
    <div className="relative shrink-0">
      <Button
        type="button"
        variant="glass"
        size="icon"
        onClick={onClick}
        title={titleText}
        aria-label={titleText}
        className={cn(
          "relative overflow-visible",
          (isDownloaded || isInstalling) &&
            "!bg-emerald-500/15 !text-emerald-600 hover:!bg-emerald-500/22 dark:!text-emerald-300",
        )}
      >
        {isDownloading && (
          <svg
            aria-hidden="true"
            viewBox="0 0 36 36"
            className="pointer-events-none absolute inset-0 size-9 -rotate-90"
          >
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.18"
              strokeWidth="2"
            />
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
            />
          </svg>
        )}
        {isDownloaded ? (
          <RotateCw className="size-4" />
        ) : isInstalling ? (
          <RefreshCw className="size-4 animate-spin" />
        ) : isDownloading ? (
          <Download className="size-3.5" />
        ) : (
          <Sparkles className="size-4" />
        )}
      </Button>
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute right-0 top-0 size-2.5 rounded-full ring-2 ring-white dark:ring-[#15151f]",
          isDownloaded || isInstalling ? "bg-emerald-500" : "bg-[var(--accent)]",
          isDownloading && "animate-pulse",
        )}
      />
    </div>
  );
}

export function UpdateToastCard({
  state,
  open,
  onClose,
  onRunAction,
}: {
  state: UpdateState | null;
  open: boolean;
  onClose: () => void;
  onRunAction: (action: () => Promise<UpdateState | boolean>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  if (!open || !state) return null;
  const visibleStatus =
    state.status === "available" ||
    state.status === "downloading" ||
    state.status === "downloaded" ||
    state.status === "installing" ||
    (state.status === "error" && Boolean(state.availableVersion));
  if (!visibleStatus) return null;
  if (state.status !== "installing" && !isUpdateVersionNewer(state.availableVersion, state.currentVersion)) {
    return null;
  }

  const updates = window.ariaDesktop?.updates;
  if (!updates) return null;
  const speedText = formatTransferSpeed(state.bytesPerSecond);

  const invoke = async (fn: () => Promise<UpdateState | boolean>) => {
    setBusy(true);
    try {
      await onRunAction(fn);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Aria 软件更新"
      className="fixed bottom-5 right-5 z-[85] w-[min(92vw,372px)] rounded-2xl border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-[var(--text-primary)] shadow-[0_24px_60px_rgba(18,22,36,0.22)] backdrop-blur-xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {state.status === "downloaded"
                ? `v${state.availableVersion ?? ""} 已准备就绪`
                : state.status === "installing"
                  ? "正在安装更新…"
                  : `发现新版本 v${state.availableVersion ?? ""}`}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              当前 v{state.currentVersion}
              {state.availableVersion ? ` → v${state.availableVersion}` : ""}
            </p>
          </div>
        </div>
        {state.status !== "installing" && (
          <button
            type="button"
            aria-label="稍后再说"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {state.releaseNotes && (
        <div className="mt-3 max-h-36 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
          {state.releaseNotes}
        </div>
      )}

      {state.status === "downloading" && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
            <span>正在下载安装包… {Math.round(state.percent ?? 0)}%</span>
            {speedText && <span>{speedText}</span>}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
              style={{ width: `${Math.max(2, Math.min(100, state.percent ?? 0))}%` }}
            />
          </div>
        </div>
      )}

      {state.status === "error" && state.error && (
        <p className="mt-3 rounded-xl border border-rose-500/20 bg-rose-500/8 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          {state.error}
        </p>
      )}

      <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
        {state.status !== "downloading" && state.status !== "installing" && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
            稍后提醒
          </Button>
        )}
        {state.status === "available" && state.manualDownloadOnly && updates.openReleases && (
          <Button size="sm" disabled={busy} onClick={() => void invoke(() => updates.openReleases!())}>
            <ExternalLink />
            前往下载
          </Button>
        )}
        {state.status === "available" && !state.manualDownloadOnly && (
          <Button size="sm" disabled={busy} onClick={() => void invoke(() => updates.download())}>
            <Download />
            立即下载更新
          </Button>
        )}
        {state.status === "error" && state.availableVersion && !state.manualDownloadOnly && (
          <Button size="sm" disabled={busy} onClick={() => void invoke(() => updates.download())}>
            <RefreshCw />
            重试下载
          </Button>
        )}
        {(state.status === "error" || state.manualDownloadOnly) && updates.openReleases && (
          <Button size="sm" variant="glass" disabled={busy} onClick={() => void invoke(() => updates.openReleases!())}>
            打开发布页
          </Button>
        )}
        {state.status === "downloaded" && (
          <Button size="sm" disabled={busy} onClick={() => void invoke(() => updates.install())}>
            <RotateCw />
            立即重启并安装
          </Button>
        )}
      </div>
    </div>
  );
}
