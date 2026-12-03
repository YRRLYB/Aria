import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Track } from "@/data/music";
import {
  auditTrackLossless,
  getCachedLosslessAudit,
  type LosslessAuditResult,
} from "@/lib/losslessAudit";
import { formatAudioDetail, type AudioOutputMode } from "@/lib/playerPresentation";
import { isMacPlatform } from "@/lib/keyboardShortcuts";
import { cn } from "@/lib/utils";

/**
 * Anchored floating signal-chain & 4096-pt spectral lossless audit popover
 * emerging directly from the Now Playing header without compressing layout or
 * blurring the window.
 */
export function LosslessAuditPopover({
  open,
  onClose,
  track,
  streamUrl,
  analyserRef,
  outputMode,
  equalizerEnabled,
  normalizationEnabled,
  playbackSpeed,
}: {
  open: boolean;
  onClose: () => void;
  track: Track;
  streamUrl?: string | null;
  analyserRef: { current: AnalyserNode | null };
  outputMode: AudioOutputMode;
  equalizerEnabled: boolean;
  normalizationEnabled: boolean;
  playbackSpeed: number;
}) {
  const [result, setResult] = useState<LosslessAuditResult | null>(() =>
    getCachedLosslessAudit(track.id, streamUrl ?? undefined),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setResult(getCachedLosslessAudit(track.id, streamUrl ?? undefined));
    setError(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [track.id, streamUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  async function runAudit(forceRefresh = false) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const next = await auditTrackLossless({
        track,
        streamUrl,
        analyser: analyserRef.current,
        allowLiveAnalyserFallback: outputMode === "system",
        forceRefresh,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setResult(next);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "频谱鉴伪失败，请稍后重试");
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }

  const dspSummary = useMemo(() => {
    const parts: string[] = [];
    if (equalizerEnabled) parts.push("EQ");
    if (normalizationEnabled) parts.push("响度均衡");
    if (Math.abs(playbackSpeed - 1) > 0.01) parts.push(`${playbackSpeed}x`);
    return parts.length ? parts.join(" · ") : "Bit-Exact 直通";
  }, [equalizerEnabled, normalizationEnabled, playbackSpeed]);

  const isMac = isMacPlatform();
  const outputLabel =
    outputMode === "exclusive"
      ? isMac
        ? "CoreAudio 独占"
        : "WASAPI 独占"
      : outputMode === "shared"
        ? isMac
          ? "CoreAudio 共享"
          : "WASAPI 共享"
        : isMac
          ? "macOS 默认输出"
          : "系统 WebAudio";

  const toneClass =
    result?.verdict === "true-hires" || result?.verdict === "true-cd-lossless"
      ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
      : result?.verdict === "suspected-fake-lossless"
        ? "bg-rose-500/12 text-rose-600 dark:text-rose-300"
        : result?.verdict === "upsampled-hires" || result?.verdict === "natural-rolloff"
          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
          : "bg-black/[0.06] text-neutral-600 dark:bg-white/[0.08] dark:text-neutral-300";

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.section
          key="inline-lossless-audit"
          aria-label="音频信号链与频谱鉴伪"
          initial={{ opacity: 0, y: -6, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          onPointerDown={(e) => e.stopPropagation()}
          className="aria-canvas-sheet absolute left-0 top-full z-40 mt-2 w-full max-w-[440px] origin-top-left rounded-[1.25rem] border border-[var(--canvas-border-subtle)] bg-[var(--canvas-popover-bg)] p-4 text-[var(--text-primary)] shadow-[0_22px_58px_rgba(15,18,32,0.18)] backdrop-blur-2xl"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold tracking-tight">
              <Activity className="size-3.5 shrink-0 text-[var(--accent)]" />
              <span className="whitespace-nowrap">信号链与无损鉴伪</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                variant={result ? "glass" : "default"}
                disabled={loading}
                onClick={() => void runAudit(Boolean(result))}
                className="h-7 px-2.5 text-[11px]"
              >
                {loading ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                {loading ? "分析中…" : result ? "重新检测" : "开始检测"}
              </Button>
              <button
                type="button"
                onClick={onClose}
                aria-label="收起信号链面板"
                className="flex size-7 items-center justify-center rounded-full text-neutral-400 transition-[background-color,color] duration-150 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          {/* 3-Step Horizontal Signal Path */}
          <div className="mt-3 flex items-stretch gap-1.5">
            <div className="min-w-0 flex-1 rounded-xl bg-[var(--canvas-wash)] px-3 py-2">
              <p className="whitespace-nowrap text-[10px] font-medium text-neutral-400">音源封装</p>
              <p className="mt-0.5 truncate text-xs font-semibold tabular-nums" title={formatAudioDetail(track)}>
                {formatAudioDetail(track)}
              </p>
            </div>
            <div className="flex shrink-0 items-center text-neutral-300 dark:text-neutral-600" aria-hidden="true">
              <ArrowRight className="size-3" />
            </div>
            <div className="min-w-0 flex-1 rounded-xl bg-[var(--canvas-wash)] px-3 py-2">
              <p className="whitespace-nowrap text-[10px] font-medium text-neutral-400">DSP 处理</p>
              <p className="mt-0.5 truncate text-xs font-semibold tabular-nums">{dspSummary}</p>
            </div>
            <div className="flex shrink-0 items-center text-neutral-300 dark:text-neutral-600" aria-hidden="true">
              <ArrowRight className="size-3" />
            </div>
            <div className="min-w-0 flex-1 rounded-xl bg-[var(--canvas-wash)] px-3 py-2">
              <p className="whitespace-nowrap text-[10px] font-medium text-neutral-400">输出模式</p>
              <p className="mt-0.5 truncate text-xs font-semibold">{outputLabel}</p>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-2.5 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </p>
          )}

          {!result && !loading && !error && (
            <p className="mt-2.5 rounded-xl bg-[var(--canvas-wash)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              点击右侧「开始检测」，以 4096-pt FFT 检查高频截止点并鉴别伪无损或 CD 升频封装。
            </p>
          )}

          {result && (
            <div className="mt-2.5 space-y-2.5">
              <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2", toneClass)}>
                {result.verdict === "true-hires" || result.verdict === "true-cd-lossless" ? (
                  <CheckCircle2 className="size-4 shrink-0" />
                ) : result.verdict === "suspected-fake-lossless" ? (
                  <ShieldAlert className="size-4 shrink-0" />
                ) : (
                  <AlertTriangle className="size-4 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{result.label}</span>
                    <span className="text-xs font-semibold tabular-nums">
                      {(result.effectiveCutoffHz / 1000).toFixed(1)} kHz
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] opacity-85">{result.summary}</p>
                </div>
              </div>

              <SpectrumProfileChart result={result} />

              <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 tabular-nums">
                <span>{(result.sampleRate / 1000).toFixed(1)} kHz · 高频陡降 {result.shelfDropDb} dB</span>
                <span>{result.method === "offline-pcm" ? "PCM 整轨确定性鉴伪" : "实时播放估算（仅作参考）"}</span>
              </div>
            </div>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function SpectrumProfileChart({ result }: { result: LosslessAuditResult }) {
  const gradId = useId();
  const width = 420;
  const height = 116;
  const padX = 12;
  const padT = 10;
  const padB = 18;
  const plotH = height - padT - padB;
  const pts = result.profileDb;

  const coords = pts.map((db, i) => {
    const x = padX + (i / Math.max(1, pts.length - 1)) * (width - padX * 2);
    const norm = Math.max(0, Math.min(1, -db / 96));
    const y = padT + norm * plotH;
    return [x, y] as const;
  });

  const polylinePoints = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaPoints = coords.length
    ? `${padX},${padT + plotH} ${polylinePoints} ${(width - padX).toFixed(1)},${padT + plotH}`
    : "";

  const markers = [16_000, 20_000, 22_050].filter((hz) => hz < result.nyquistHz * 0.96);
  const dbGuides = [24, 48, 72];
  const strokeColor =
    result.verdict === "suspected-fake-lossless"
      ? "#e11d48"
      : result.verdict === "true-hires" || result.verdict === "true-cd-lossless"
        ? "#16a34a"
        : result.verdict === "upsampled-hires" || result.verdict === "natural-rolloff"
          ? "#d97706"
          : "var(--accent)";

  return (
    <div className="overflow-hidden rounded-xl bg-[var(--canvas-wash)] p-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-[116px] w-full">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {dbGuides.map((db) => {
          const y = padT + (db / 96) * plotH;
          return (
            <g key={db}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeWidth="1"
              />
              <text x={padX + 2} y={y - 2} fontSize="8" fill="currentColor" opacity={0.35}>
                -{db}dB
              </text>
            </g>
          );
        })}
        {markers.map((hz) => {
          const x = padX + (hz / result.nyquistHz) * (width - padX * 2);
          return (
            <g key={hz}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke="currentColor"
                strokeOpacity={0.22}
                strokeDasharray="3 3"
              />
              <text x={x + 3} y={height - 4} fontSize="9" fill="currentColor" opacity={0.5}>
                {(hz / 1000).toFixed(0)}k
              </text>
            </g>
          );
        })}
        {areaPoints && <polygon points={areaPoints} fill={`url(#${gradId})`} />}
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePoints}
        />
      </svg>
    </div>
  );
}
