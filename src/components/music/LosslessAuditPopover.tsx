import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  Disc3,
  Headphones,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from "@/components/icons/controls";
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
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setResult(getCachedLosslessAudit(track.id, streamUrl ?? undefined));
    setError(null);
    setLoading(false);
    return () => abortRef.current?.abort();
  }, [track.id, streamUrl, open]);

  useEffect(() => {
    if (!open) return;
    const trigger = document.querySelector<HTMLButtonElement>('[aria-controls="hifi-audit"]');
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    return () => {
      if (panel?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    };
  }, [open]);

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
      if (!controller.signal.aborted && (err as { name?: string })?.name !== "AbortError") {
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
    return parts.length ? parts.join(" · ") : "未启用音效";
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
          ref={panelRef}
          role="dialog"
          id="hifi-audit"
          tabIndex={-1}
          aria-label="HiFi 检测"
          initial={{ opacity: 0, y: 6, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          onPointerDown={(e) => e.stopPropagation()}
          className="aria-canvas-sheet audit-panel scrollbar-thin"
        >
          <header className="audit-header">
            <span className="audit-symbol"><AudioLines className="size-6" /></span>
            <div className="min-w-0 flex-1">
              <h2>HiFi 检测</h2>
              <p className="truncate" title={track.title}>{track.title} · {track.artist}</p>
            </div>
            <Button type="button" size="icon" variant="ghost" onClick={onClose} aria-label="收起信号链面板">
              <X className="size-5" />
            </Button>
          </header>
          <dl className="audit-chain">
            <div><dt><Disc3 />音源</dt><dd>{formatAudioDetail(track)}</dd></div>
            <div><dt><Activity />音效</dt><dd>{dspSummary}</dd></div>
            <div><dt><Headphones />输出</dt><dd>{outputLabel}</dd></div>
          </dl>
          {error && (
            <p role="alert" className="mt-2.5 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </p>
          )}

          {result && (
            <div className="mt-3 space-y-3" role="status">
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
                  <p className="mt-1 text-sm leading-relaxed">{result.summary}</p>
                </div>
              </div>

              <SpectrumProfileChart result={result} />

              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-[var(--text-secondary)] tabular-nums">
                <span>{(result.sampleRate / 1000).toFixed(1)} kHz · 高频陡降 {result.shelfDropDb} dB</span>
                <span>{result.method === "offline-pcm" ? "整轨采样" : "实时估算"}</span>
              </div>
            </div>
          )}
          <footer>
            {!result && !error && <p>{loading ? "正在分析频谱，播放不受影响。" : "分析高频截止点，辅助判断是否有损压缩或升频。检测结果仅供参考。"}</p>}
            <Button type="button" className="audit-action" aria-busy={loading} disabled={loading}
              onClick={() => void runAudit(Boolean(result))}>
              {loading ? <LoaderCircle className="animate-spin" /> : result || error ? <RefreshCw /> : <Activity />}
              {loading ? "分析中…" : result || error ? "重新检测" : "开始检测"}
            </Button>
          </footer>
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
