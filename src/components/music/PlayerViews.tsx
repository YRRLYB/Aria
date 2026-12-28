import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { lazy, Suspense } from "react";
import {
  X,
  ArrowLeftRight,
  AudioLines,
  Captions,
  Copy,
  BookOpen,
  ImagePlus,
  Languages,
  Image as ImageIcon,
  PictureInPicture2,
  LoaderCircle,
  Video,
} from "@/components/icons/controls";
import { AriaSelect } from "@/components/ui/aria-select";
import { PlayerQuality } from "./PlayerQuality";
import { SourceLogo } from "./SourceLogos";
import { Button } from "@/components/ui/button";
import { AriaIcon, ariaVolumeIcon } from "@/components/icons/aria";
import { AddToPlaylistButton } from "./PlaylistActions";
import { WordLyricText } from "./WordLyricText";
import { getLyricStartTime } from "@/lib/lyricTiming";
import { normalizeBilingualLyrics } from "@/lib/lyricNormalize";
import { SpectrumCanvas } from "@/components/music/SpectrumCanvas";
import { CopyableTrackText, CoverArt } from "@/components/music/shared";
import { VideoStage } from "@/components/music/VideoStage";
import type { DesktopLyricsStyle } from "@/lib/api";
import type { VideoControl } from "@/hooks/useVideoPlayback";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import type { Track } from "@/data/music";
import { copyArtworkToClipboard } from "@/lib/clipboard";
import {
  adaptPaletteForTheme,
  colorWithAlpha,
  formatAudioDetail,
  formatDuration,
  getActiveLyricIndex,
  parseDuration,
  qualityOptions,
  readableForegroundForAccent,
  resolveDisplayedQualityLevel,
  type AudioOutputMode,
  type CoverPalette,
  type QualityLevel,
} from "@/lib/playerPresentation";
import { getSourceLabel } from "@/lib/trackLabels";
import { formatYoutubeVideoOffset } from "@/lib/youtubeVideoOffset";
import { BILIBILI_LYRICS_ENABLED, BILIBILI_VIDEO_ENABLED, canPlayTrackVideo, isStandaloneMvSource } from "@/lib/features";
import { getPlaybackTime, subscribePlaybackTime, usePlaybackTime } from "@/lib/playbackClock";
import { LyricContextMenu, type LyricContextMenuTarget } from "./LyricContextMenu";
import { LosslessAuditPopover } from "./LosslessAuditPopover";
import { cn } from "@/lib/utils";
const SongEncyclopediaDialog = lazy(() => import("./SongEncyclopediaDialog"));

function PlayerTransportCluster({
  playing,
  liked,
  shuffleEnabled,
  repeatMode,
  volume,
  palette,
  controlsAriaLabel = "播放控制",
  volumeAriaLabel = "音量",
  compact = false,
  immersive = false,
  onTogglePlay,
  onToggleShuffle,
  onCycleRepeatMode,
  onPrevious,
  onNext,
  onToggleLike,
  onVolumeChange,
}: {
  playing: boolean;
  liked: boolean;
  shuffleEnabled: boolean;
  repeatMode: "all" | "one";
  volume: number;
  palette: CoverPalette;
  controlsAriaLabel?: string;
  volumeAriaLabel?: string;
  compact?: boolean;
  immersive?: boolean;
  onTogglePlay: () => void;
  onToggleShuffle: () => void;
  onCycleRepeatMode: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleLike: () => void;
  onVolumeChange: (volume: number) => void;
}) {
  return (
    <div className={compact ? "aria-mv-control-bar" : "player-control-stack"}>
      <div className="player-controls" role="group" aria-label={controlsAriaLabel}>
        <Button
          className={cn("player-control-button", shuffleEnabled && "is-active")}
          variant="ghost"
          size="icon"
          aria-label="随机播放"
          aria-pressed={shuffleEnabled}
          title="随机播放"
          onClick={onToggleShuffle}
        >
          <AriaIcon name="shuffle" className="size-5" />
        </Button>
        <Button className="player-control-button" variant="ghost" size="icon" aria-label="上一首" title="上一首" onClick={onPrevious}>
          <AriaIcon name="prev" className="size-5" />
        </Button>
        <Button
          className="player-play-button"
          size="iconLg"
          aria-label={playing ? "暂停" : "播放"}
          title={playing ? "暂停" : "播放"}
          onClick={onTogglePlay}
        >
          <AriaIcon name={playing ? "playing" : "play"} className="size-6" />
        </Button>
        <Button className="player-control-button" variant="ghost" size="icon" aria-label="下一首" title="下一首" onClick={onNext}>
          <AriaIcon name="next" className="size-5" />
        </Button>
        <Button
          className={cn("player-control-button", repeatMode === "one" && "is-active")}
          variant="ghost"
          size="icon"
          aria-label="循环播放"
          aria-pressed={repeatMode === "one"}
          title="循环播放"
          onClick={onCycleRepeatMode}
        >
          <AriaIcon name={repeatMode === "one" ? "repeat-one" : "repeat"} className="size-5" />
        </Button>
        {!immersive && <LikeButton liked={liked} onToggleLike={onToggleLike} />}
      </div>
      {!immersive && <PlayerVolume {...{ volume, palette, volumeAriaLabel, onVolumeChange }} />}
    </div>
  );
}

function LikeButton({ liked, onToggleLike }: { liked: boolean; onToggleLike: () => void }) {
  return (
    <Button
      className={cn("player-control-button", liked && "is-liked")}
      variant="ghost"
      size="icon"
      aria-label={liked ? "取消喜欢" : "喜欢"}
      aria-pressed={liked}
      title={liked ? "取消喜欢" : "喜欢"}
      onClick={onToggleLike}
    >
      <AriaIcon name={liked ? "heart-fill" : "heart"} className="size-5" />
    </Button>
  );
}

function PlayerVolume({ volume, palette, volumeAriaLabel, onVolumeChange }: {
  volume: number;
  palette: CoverPalette;
  volumeAriaLabel: string;
  onVolumeChange: (volume: number) => void;
}) {
  const lastNonZeroVolumeRef = useRef(volume > 0 ? volume : 65);
  if (volume > 0) lastNonZeroVolumeRef.current = volume;
  return (
    <div
      className="player-volume"
      onWheel={(event) => {
        event.preventDefault();
        const delta = event.deltaY < 0 ? 2 : -2;
        onVolumeChange(Math.max(0, Math.min(100, Math.round(volume + delta))));
      }}
    >
      <button
        type="button"
        className="player-volume-button"
        aria-label={volume <= 0 ? "恢复音量" : "静音"}
        title={volume <= 0 ? "恢复音量" : "静音"}
        onClick={() => {
          if (volume > 0) {
            lastNonZeroVolumeRef.current = volume;
            onVolumeChange(0);
          } else {
            onVolumeChange(lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 65);
          }
        }}
      >
        <AriaIcon name={ariaVolumeIcon(volume, false)} className="player-volume-icon size-5" />
      </button>
      <input
        aria-label={volumeAriaLabel}
        type="range"
        min="0"
        max="100"
        value={volume}
        onChange={(event) => onVolumeChange(Number(event.target.value))}
        className="player-range min-w-0 w-full"
        style={
          {
            "--range-color": palette.primary,
            "--range-value": Math.min(1, Math.max(0, volume / 100)),
          } as CSSProperties
        }
      />
      <span className="player-volume-value text-xs font-medium leading-none tabular-nums text-neutral-500">{volume}</span>
    </div>
  );
}

const videoAudioLevelLabels: Record<string, string> = {
  hires: "Hi-Res 无损",
  lossless: "杜比全景声",
  exhigh: "192K",
  higher: "132K",
  standard: "64K",
};

const bilibiliQualityOptions: Array<{ value: QualityLevel; label: string }> = [
  { value: "standard", label: "64K" },
  { value: "higher", label: "132K" },
  { value: "exhigh", label: "192K" },
  { value: "lossless", label: "杜比" },
  { value: "hires", label: "Hi-Res" },
];

const youtubeQualityOptions: Array<{ value: QualityLevel; label: string }> = [
  { value: "standard", label: "AAC 128K" },
  { value: "higher", label: "Opus 70K" },
  { value: "exhigh", label: "Opus 160K" },
];

function sourceQualityOptionsForTrack(source: Track["source"]) {
  if (source === "bilibili") return bilibiliQualityOptions;
  if (source === "youtube") return youtubeQualityOptions;
  return qualityOptions;
}

function MvAudioQualitySelect({
  activeTrack,
  qualityLevel,
  onQualityLevelChange,
  videoAudioLevel = null,
  videoAudioLevels = [],
  videoAudioQuality = null,
  onVideoAudioLevelChange,
  variant = "glass",
}: {
  activeTrack: Track;
  qualityLevel?: QualityLevel;
  onQualityLevelChange?: (level: QualityLevel) => void;
  videoAudioLevel?: string | null;
  videoAudioLevels?: string[];
  videoAudioQuality?: string | null;
  onVideoAudioLevelChange?: (level: string | null) => void;
  variant?: "glass" | "dark";
}) {
  const qualitySwitchableSource =
    activeTrack.source === "netease" ||
    activeTrack.source === "qq" ||
    activeTrack.source === "bilibili" ||
    activeTrack.source === "youtube" ||
    activeTrack.source.startsWith("plugin:");
  if (onQualityLevelChange && qualitySwitchableSource) {
    const availableLevels = activeTrack.availableLevels ?? [];
    const hasKnown = availableLevels.length > 0;
    const baseOptions = sourceQualityOptionsForTrack(activeTrack.source);
    const filtered = baseOptions
      .filter((option) => !hasKnown || option.value === "standard" || availableLevels.includes(option.value));
    const options = (filtered.length ? filtered : baseOptions)
      .map((option) => ({ value: option.value, label: `音质 · ${option.label}` }));
    return (
      <AriaSelect
        ariaLabel="音质选择"
        variant={variant}
        size="sm"
        align="right"
        value={qualityLevel ?? "hires"}
        onChange={(value) => {
          const nextLevel = value as QualityLevel;
          onQualityLevelChange(nextLevel);
          if (onVideoAudioLevelChange) {
            onVideoAudioLevelChange(nextLevel);
          }
        }}
        options={options}
      />
    );
  }
  if (onVideoAudioLevelChange && videoAudioLevels.length > 0) {
    return (
      <AriaSelect
        ariaLabel="音质选择"
        variant={variant}
        size="sm"
        align="right"
        value={videoAudioLevel ?? ""}
        onChange={(value) => onVideoAudioLevelChange(value || null)}
        options={[
          { value: "", label: videoAudioQuality ? `自动 · ${videoAudioQuality}` : "自动音质" },
          ...videoAudioLevels.map((level) => ({ value: level, label: videoAudioLevelLabels[level] ?? level })),
        ]}
      />
    );
  }
  return null;
}

function PlayerVideoCurtain({
  activeTrack,
  palette,
  playing,
  immersive = false,
  volume,
  onVolumeChange,
  liked,
  onToggleLike,
  exclusiveMode,
  shuffleEnabled,
  repeatMode,
  onToggleShuffle,
  onCycleRepeatMode,
  videoActive,
  standaloneMvAudio = false,
  videoControlRef,
  videoUrl,
  videoAudioUrl,
  videoQualities,
  videoQualityId,
  onVideoQualityChange,
  qualityLevel,
  onQualityLevelChange,
  videoAudioLevel,
  videoAudioLevels,
  videoAudioQuality,
  onVideoAudioLevelChange,
  onVideoDuration,
  onVideoEnded,
  onVideoError,
  youtubeWebviewActive = false,
  youtubeActiveQuality = null,
  youtubeOffsetSeconds = 0,
  onYoutubeOffsetChange,
  onYoutubeQualities,
  onYoutubeWebviewFallback,
  onSeek,
  durationSeconds,
  playbackSpeed = 1,
  onTogglePlay,
  onPrevious,
  onNext,
  onOpenImmersive,
  onCloseImmersive,
  onCloseVideo,
}: {
  activeTrack: Track;
  palette: CoverPalette;
  playing: boolean;
  immersive?: boolean;
  volume: number;
  onVolumeChange: (volume: number) => void;
  liked: boolean;
  onToggleLike: () => void;
  exclusiveMode: boolean;
  shuffleEnabled: boolean;
  repeatMode: "all" | "one";
  onToggleShuffle: () => void;
  onCycleRepeatMode: () => void;
  videoActive: boolean;
  standaloneMvAudio?: boolean;
  videoControlRef: { current: VideoControl | null };
  videoUrl?: string;
  videoAudioUrl?: string;
  videoQualities: Array<{ id: number; label: string }>;
  videoQualityId: number | null;
  onVideoQualityChange?: (qn: number | null) => void;
  qualityLevel: QualityLevel;
  onQualityLevelChange: (level: QualityLevel) => void;
  videoAudioLevel?: string | null;
  videoAudioLevels?: string[];
  videoAudioQuality?: string | null;
  onVideoAudioLevelChange?: (level: string | null) => void;
  onVideoDuration: (seconds: number) => void;
  onVideoEnded: () => void;
  onVideoError: (message: string) => void;
  youtubeWebviewActive?: boolean;
  youtubeActiveQuality?: string | null;
  youtubeOffsetSeconds?: number;
  onYoutubeOffsetChange?: (deltaOrReset: number | "reset") => void;
  onYoutubeQualities?: (qualities: Array<{ id: number; label: string }>, activeLabel: string | null) => void;
  onYoutubeWebviewFallback?: (reason: string) => void;
  onSeek: (time: number) => void;
  durationSeconds: number;
  playbackSpeed?: number;
  onTogglePlay: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onOpenImmersive: () => void;
  onCloseImmersive?: () => void;
  onCloseVideo: () => void;
}) {
  const isPresent = useIsPresent();
  const pipSupported = !youtubeWebviewActive && typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const chromeHoveredRef = useRef(false);
  const [chromeVisible, setChromeVisible] = useState(true);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideChrome = useCallback(() => {
    clearHideTimer();
    if (!immersive || !playing || chromeHoveredRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      if (chromeHoveredRef.current) return;
      if (stageRef.current?.querySelector('[role="listbox"]')) return;
      setChromeVisible(false);
    }, 2600);
  }, [clearHideTimer, immersive, playing]);

  const wakeChrome = useCallback(() => {
    setChromeVisible(true);
    scheduleHideChrome();
  }, [scheduleHideChrome]);

  useEffect(() => {
    if (!immersive || !playing) {
      clearHideTimer();
      setChromeVisible(true);
      return;
    }
    setChromeVisible(true);
    scheduleHideChrome();
    return clearHideTimer;
  }, [clearHideTimer, immersive, playing, scheduleHideChrome]);

  async function togglePictureInPicture() {
    try {
      const element = videoControlRef.current?.element;
      if (!element) return;
      if (document.pictureInPictureElement === element) {
        await document.exitPictureInPicture();
      } else {
        await element.requestPictureInPicture();
      }
    } catch {
      // PiP may be unavailable before the first video frame is decoded.
    }
  }

  const activeCurtainPalette = useMemo(
    () => (immersive ? adaptPaletteForTheme(palette, true) : palette),
    [immersive, palette],
  );
  const audioDetailText = standaloneMvAudio ? "MV 原声" : formatAudioDetail(activeTrack);
  const selectVariant = immersive ? "dark" : "glass";
  const controlsDimmed = immersive && playing && !chromeVisible;

  return (
    <motion.div
      ref={stageRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      style={
        immersive
          ? ({
              ["--track-accent" as string]: activeCurtainPalette.primary,
              ["--track-accent-fg" as string]: readableForegroundForAccent(activeCurtainPalette.primary),
            } as CSSProperties)
          : ({
              ["--track-accent" as string]: activeCurtainPalette.primary,
              ["--track-accent-fg" as string]: readableForegroundForAccent(activeCurtainPalette.primary),
              backgroundImage: `linear-gradient(155deg, var(--player-panel-sheen), ${colorWithAlpha(activeCurtainPalette.primary, 0.14)} 48%, ${colorWithAlpha(activeCurtainPalette.secondary, 0.22)})`,
            } as CSSProperties)
      }
      onPointerMove={immersive ? wakeChrome : undefined}
      onPointerDown={immersive ? wakeChrome : undefined}
      className={cn(
        immersive
          ? "aria-immersive aria-mv-stage aria-mv-immersive fixed inset-0 z-[80] overflow-hidden bg-black text-white"
          : "aria-mv-stage video-stage absolute inset-0 z-20 grid h-full max-h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden p-4 pb-7 sm:p-6 sm:pb-9 2xl:p-7 2xl:pb-10",
        controlsDimmed && "cursor-none",
      )}
      aria-label={
        activeTrack.source === "youtube"
          ? "YouTube 实时视频舞台"
          : isStandaloneMvSource(activeTrack.source)
            ? `${getSourceLabel(activeTrack.source)}官方 MV 舞台`
            : "B站实时视频舞台"
      }
    >
      {!immersive && (
        <div
          className="pointer-events-none absolute inset-0 opacity-85"
          aria-hidden="true"
          style={{
            background: `radial-gradient(circle at 22% 24%, ${palette.primary}34, transparent 26rem), radial-gradient(circle at 82% 78%, ${palette.secondary}28, transparent 22rem)`,
          }}
        />
      )}

      {/* Top header */}
      <div
        onPointerEnter={immersive ? () => { chromeHoveredRef.current = true; clearHideTimer(); setChromeVisible(true); } : undefined}
        onPointerLeave={immersive ? () => { chromeHoveredRef.current = false; scheduleHideChrome(); } : undefined}
        className={cn(
          "relative z-20 flex flex-wrap items-start justify-between gap-3",
          immersive && "aria-immersive-header absolute inset-x-0 top-0 bg-gradient-to-b from-black/78 via-black/38 to-transparent p-5 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] sm:p-7",
          controlsDimmed && "pointer-events-none -translate-y-2 opacity-0",
        )}
      >
        <div className="min-w-0 flex-1">
          <p className={cn("flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em]", immersive ? "text-white/60" : "text-neutral-500")}>
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: palette.primary }} />
            <span className="truncate">
              {youtubeWebviewActive
                ? `YouTube Music · 音画融合${youtubeActiveQuality ? ` · ${youtubeActiveQuality}` : ""}`
                : isStandaloneMvSource(activeTrack.source)
                  ? `${getSourceLabel(activeTrack.source)} · 官方 MV ${immersive ? "沉浸播放" : "原声播放"}`
                  : `${getSourceLabel(activeTrack.source)} · MV ${immersive ? "沉浸画面" : "实时画面"} · ${exclusiveMode ? "直通播放" : "独立音频输出"}`}
            </span>
          </p>
          <h2 className={cn("mt-1 truncate text-base font-semibold sm:text-lg", immersive ? "text-white" : "text-neutral-950")} title={activeTrack.title}>
            {activeTrack.title}
          </h2>
          <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs">
            <span className={cn("min-w-0 truncate font-medium", immersive ? "text-white/65" : "text-neutral-500")}>
              {activeTrack.artist}
            </span>
            <span className={cn("shrink-0 whitespace-nowrap", immersive ? "text-white/55" : "text-neutral-400")}>
              · {audioDetailText}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {youtubeWebviewActive && onYoutubeOffsetChange && (
            <div
              role="group"
              aria-label="音画偏移微调"
              className={cn(
                "flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px]",
                immersive
                  ? "border-white/15 bg-black/55 text-white/80"
                  : "border-neutral-200/80 bg-white/75 text-neutral-700",
              )}
            >
              <button
                type="button"
                aria-label="画面提前 0.1 秒"
                onClick={() => onYoutubeOffsetChange(-0.1)}
                className="rounded-full px-1.5 py-0.5 hover:bg-black/10"
              >
                -0.1s
              </button>
              <button
                type="button"
                aria-label="重置音画偏移"
                title="点击归零音画偏移"
                onClick={() => onYoutubeOffsetChange("reset")}
                className="min-w-[3.1rem] text-center font-mono tabular-nums"
              >
                {formatYoutubeVideoOffset(youtubeOffsetSeconds)}
              </button>
              <button
                type="button"
                aria-label="画面延后 0.1 秒"
                onClick={() => onYoutubeOffsetChange(0.1)}
                className="rounded-full px-1.5 py-0.5 hover:bg-black/10"
              >
                +0.1s
              </button>
            </div>
          )}
          {onVideoQualityChange && (
            <AriaSelect
              ariaLabel="视频画质"
              variant={selectVariant}
              size="sm"
              align="right"
              value={videoQualityId !== null ? String(videoQualityId) : ""}
              onChange={(value) => onVideoQualityChange(value ? Number(value) : null)}
              options={[
                {
                  value: "",
                  label: youtubeWebviewActive
                    ? youtubeActiveQuality
                      ? `自动 · ${youtubeActiveQuality}`
                      : "自动画质"
                    : activeTrack.videoQuality
                      ? `自动 · ${activeTrack.videoQuality}`
                      : "自动画质",
                },
                ...videoQualities.map((quality) => ({ value: String(quality.id), label: quality.label })),
              ]}
            />
          )}
          {!standaloneMvAudio && (
            <MvAudioQualitySelect
              activeTrack={activeTrack}
              qualityLevel={qualityLevel}
              onQualityLevelChange={onQualityLevelChange}
              videoAudioLevel={videoAudioLevel}
              videoAudioLevels={videoAudioLevels}
              videoAudioQuality={videoAudioQuality}
              onVideoAudioLevelChange={onVideoAudioLevelChange}
              variant={selectVariant}
            />
          )}
          {pipSupported && (
            <Button
              variant={immersive ? "ghost" : "glass"}
              size="sm"
              className={cn("size-8 px-0", immersive && "bg-white/12 text-white hover:bg-white/20")}
              aria-label="画中画悬浮窗"
              title="弹出画中画小窗（切页面也可继续观看）"
              onClick={() => void togglePictureInPicture()}
            >
              <PictureInPicture2 className="size-3.5" />
            </Button>
          )}
          {immersive ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="size-8 bg-white/12 px-0 text-white hover:bg-white/20"
                aria-label="切回封面与音频模式"
                title="切回封面与音频模式"
                onClick={onCloseVideo}
              >
                <ImageIcon className="size-4" />
              </Button>
              <Button
                className="size-8 bg-white px-0 text-neutral-950 hover:bg-white/90"
                size="sm"
                aria-label="退出沉浸全屏"
                title="退出沉浸全屏 (Esc)"
                onClick={() => (onCloseImmersive ?? onCloseVideo)()}
              >
                <AriaIcon name="close" className="size-4" />
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="glass"
                size="sm"
                className="size-8 px-0"
                aria-label="沉浸全屏观看"
                title="进入沉浸全屏观看"
                onClick={onOpenImmersive}
              >
                <AriaIcon name="immersive" className="size-4" />
              </Button>
              <Button
                variant="glass"
                size="sm"
                className="size-8 px-0"
                aria-label={standaloneMvAudio ? "返回歌曲" : "收起实时视频"}
                title={standaloneMvAudio ? "收起 MV，返回原曲" : "收起视频画面，返回专辑封面"}
                onClick={onCloseVideo}
              >
                <AriaIcon name="close" className="size-4" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Preserved 3-div wrapper structure around VideoStage so windowed <-> immersive never unmounts <video> */}
      <div className={immersive ? "absolute inset-0 z-10" : "player-video-area relative z-10 min-h-0 min-w-0"}>
        <div className={immersive ? "size-full" : "player-video-frame"}>
          <div
            onClick={() => {
              onTogglePlay();
              if (immersive) wakeChrome();
            }}
            onDoubleClick={immersive ? (onCloseImmersive ?? onCloseVideo) : onOpenImmersive}
            className={
              immersive
                ? "relative size-full cursor-pointer overflow-hidden bg-black"
                : "aria-mv-viewport relative max-h-full cursor-pointer overflow-hidden rounded-[1.25rem] border border-white/65 bg-black shadow-[0_22px_60px_rgba(31,35,58,0.18)]"
            }
          >
            {!immersive && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                <CoverArt track={activeTrack} className="size-full scale-110 opacity-35 blur-xl" fit="cover" large />
              </div>
            )}
            <VideoStage
              key="active-video-stage"
              track={activeTrack}
              src={videoUrl}
              audioSrc={videoAudioUrl}
              standaloneAudio={standaloneMvAudio}
              active={isPresent && videoActive}
              playing={isPresent && playing}
              volume={volume}
              playbackSpeed={playbackSpeed}
              controlRef={videoControlRef}
              onDuration={onVideoDuration}
              onEnded={onVideoEnded}
              onError={onVideoError}
              youtubeWebviewEnabled={youtubeWebviewActive}
              youtubeQualityId={videoQualityId}
              youtubeOffsetSeconds={youtubeOffsetSeconds}
              onYoutubeQualities={onYoutubeQualities}
              onYoutubeWebviewFallback={onYoutubeWebviewFallback}
              className={immersive ? "absolute inset-0 z-10 size-full bg-black object-contain" : "absolute inset-0 z-10 size-full bg-transparent object-contain"}
            />
            {youtubeWebviewActive && (
              <div className="absolute inset-0 z-20" aria-hidden="true" />
            )}
          </div>
        </div>
      </div>

      {/* Bottom Aria progress & transport dock */}
      <div
        onPointerEnter={immersive ? () => { chromeHoveredRef.current = true; clearHideTimer(); setChromeVisible(true); } : undefined}
        onPointerLeave={immersive ? () => { chromeHoveredRef.current = false; scheduleHideChrome(); } : undefined}
        aria-hidden={controlsDimmed}
        className={cn(
          "aria-mv-dock relative z-20",
          immersive
            ? "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/38 to-transparent p-4 pb-6 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] sm:p-6 sm:pb-8"
            : "z-10 space-y-2.5 pb-1 sm:pb-1.5",
          controlsDimmed && "pointer-events-none translate-y-3 opacity-0",
        )}
      >
        <div
          className={cn(
            "mx-auto w-full space-y-2.5",
            immersive
              ? "max-w-[44rem] space-y-3 rounded-[1.5rem] border border-white/12 bg-black/78 p-4"
              : "max-w-[40rem]",
          )}
        >
          <PlaybackProgress
            palette={palette}
            durationSeconds={durationSeconds}
            activeTrack={activeTrack}
            onSeek={onSeek}
            active={videoActive}
            label="视频进度"
            compact
            timeClassName={immersive ? "text-white/60" : undefined}
          />
          <PlayerTransportCluster
            playing={playing}
            liked={liked}
            shuffleEnabled={shuffleEnabled}
            repeatMode={repeatMode}
            volume={volume}
            palette={palette}
            controlsAriaLabel="MV 播放控制"
            volumeAriaLabel="视频舞台音量"
            compact
            onTogglePlay={onTogglePlay}
            onToggleShuffle={onToggleShuffle}
            onCycleRepeatMode={onCycleRepeatMode}
            onPrevious={onPrevious}
            onNext={onNext}
            onToggleLike={onToggleLike}
            onVolumeChange={onVolumeChange}
          />
        </div>
      </div>
    </motion.div>
  );
}

export function PlayerSurface({
  activeTrack,
  palette,
  playing,
  visualizerPlaying,
  visualizerActive,
  shuffleEnabled,
  repeatMode,
  onTogglePlay,
  onToggleShuffle,
  onCycleRepeatMode,
  onNext,
  onPrevious,
  onOpenImmersive,
  immersive = false,
  onCloseImmersive,
  videoMode,
  resolvingMv = false,
  onToggleVideoMode,
  videoUrlOverride,
  videoAudioUrlOverride,
  videoQualities = [],
  videoQualityId = null,
  videoAudioQuality = null,
  videoAudioLevel = null,
  videoAudioLevels = [],
  onVideoAudioLevelChange,
  onVideoQualityChange,
  videoActive,
  standaloneMvAudio = false,
  videoControlRef,
  onVideoDuration,
  onVideoEnded,
  onVideoError,
  youtubeWebviewActive = false,
  youtubeActiveQuality = null,
  youtubeOffsetSeconds = 0,
  onYoutubeOffsetChange,
  onYoutubeQualities,
  onYoutubeWebviewFallback,
  equalizerEnabled,
  onOpenEqualizer,
  onReplaceLocalArtwork,
  liked,
  onToggleLike,
  volume,
  onVolumeChange,
  qualityLevel,
  onQualityLevelChange,
  hifiEnabled,
  masterQualityEnabled,
  onMasterQualityEnabledChange,
  exclusiveMode,
  durationSeconds,
  analyserRef,
  visualizerMode,
  lyricDisplayMode,
  onLyricDisplayModeChange,
  playbackSpeed = 1,
  onPlaybackSpeedChange,
  playbackSpeedLocked = false,
  playbackSpeedHint,
  sleepTimerMode = "off",
  sleepTimerRemainingSec = null,
  onSleepTimerSelect,
  crossfadeSeconds = 0,
  onCrossfadeSecondsChange,
  crossfadeBypassed = false,
  desktopLyricsOpen = false,
  desktopLyricsLocked = false,
  desktopLyricsStyle = "glass",
  onToggleDesktopLyrics,
  onToggleDesktopLyricsLock,
  onDesktopLyricsStyleChange,
  onSeek,
  activeStreamUrl,
  normalizationEnabled = false,
  crossSourceActive = null,
  onOpenCrossSource,
  onClearCrossSource,
}: {
  activeTrack: Track;
  palette: CoverPalette;
  playing: boolean;
  visualizerPlaying: boolean;
  visualizerActive: boolean;
  shuffleEnabled: boolean;
  repeatMode: "all" | "one";
  onTogglePlay: () => void;
  onToggleShuffle: () => void;
  onCycleRepeatMode: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onOpenImmersive: () => void;
  immersive?: boolean;
  onCloseImmersive?: () => void;
  videoMode: boolean;
  resolvingMv?: boolean;
  onToggleVideoMode: () => void;
  standaloneMvAudio?: boolean;
  videoUrlOverride?: string;
  videoAudioUrlOverride?: string;
  videoQualities?: Array<{ id: number; label: string }>;
  videoQualityId?: number | null;
  videoAudioQuality?: string | null;
  videoAudioLevel?: string | null;
  videoAudioLevels?: string[];
  onVideoAudioLevelChange?: (level: string | null) => void;
  onVideoQualityChange?: (qn: number | null) => void;
  videoActive: boolean;
  videoControlRef: { current: VideoControl | null };
  onVideoDuration: (seconds: number) => void;
  onVideoEnded: () => void;
  onVideoError: (message: string) => void;
  youtubeWebviewActive?: boolean;
  youtubeActiveQuality?: string | null;
  youtubeOffsetSeconds?: number;
  onYoutubeOffsetChange?: (deltaOrReset: number | "reset") => void;
  onYoutubeQualities?: (qualities: Array<{ id: number; label: string }>, activeLabel: string | null) => void;
  onYoutubeWebviewFallback?: (reason: string) => void;
  equalizerEnabled: boolean;
  onOpenEqualizer: () => void;
  onReplaceLocalArtwork: (trackId: string, file: File) => Promise<void>;
  liked: boolean;
  onToggleLike: () => void;
  volume: number;
  onVolumeChange: (volume: number) => void;
  qualityLevel: QualityLevel;
  onQualityLevelChange: (level: QualityLevel) => void;
  hifiEnabled: boolean;
  masterQualityEnabled: boolean;
  onMasterQualityEnabledChange: (enabled: boolean) => void;
  exclusiveMode: boolean;
  durationSeconds: number;
  analyserRef: { current: AnalyserNode | null };
  visualizerMode: AudioOutputMode;
  lyricDisplayMode: "original" | "bilingual";
  onLyricDisplayModeChange: (mode: "original" | "bilingual") => void;
  playbackSpeed?: number;
  onPlaybackSpeedChange?: (speed: number) => void;
  playbackSpeedLocked?: boolean;
  playbackSpeedHint?: string;
  sleepTimerMode?: "off" | "duration" | "track-end";
  sleepTimerRemainingSec?: number | null;
  onSleepTimerSelect?: (option: "off" | "track-end" | number) => void;
  crossfadeSeconds?: number;
  onCrossfadeSecondsChange?: (seconds: 0 | 2 | 4 | 6) => void;
  crossfadeBypassed?: boolean;
  desktopLyricsOpen?: boolean;
  desktopLyricsLocked?: boolean;
  desktopLyricsStyle?: DesktopLyricsStyle;
  onToggleDesktopLyrics?: () => void;
  onToggleDesktopLyricsLock?: () => void;
  onDesktopLyricsStyleChange?: (style: DesktopLyricsStyle) => void;
  onSeek: (time: number) => void;
  activeStreamUrl?: string;
  normalizationEnabled?: boolean;
  crossSourceActive?: { source: Track["source"]; title: string; quality: Track["quality"] } | null;
  onOpenCrossSource?: () => void;
  onClearCrossSource?: () => void;
}) {
  const canPlayVideo = canPlayTrackVideo(activeTrack);
  const showVideo = canPlayVideo && videoMode && Boolean(videoUrlOverride || activeTrack.videoUrl);
  const availableLevels = activeTrack.availableLevels ?? [];
  const qualitySwitchableSource =
    activeTrack.source === "netease" ||
    activeTrack.source === "qq" ||
    activeTrack.source === "bilibili" ||
    activeTrack.source === "youtube" ||
    activeTrack.source.startsWith("plugin:");
  // When a requested tier (e.g. Hi-Res) is unavailable on the current track,
  // highlight the resolved fallback tier (e.g. 无损) so the pill group never
  // renders with zero active selection.
  const resolvedQualityLevel = qualitySwitchableSource
    ? resolveDisplayedQualityLevel(qualityLevel, availableLevels, activeTrack.currentLevel, hifiEnabled)
    : qualityLevel;
  const [artworkMenuPosition, setArtworkMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [songOptionsOpen, setSongOptionsOpen] = useState(false);
  const songOptionsButtonRef = useRef<HTMLButtonElement>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [encyclopediaOpen, setEncyclopediaOpen] = useState(false);
  const artworkFileInputRef = useRef<HTMLInputElement | null>(null);
  const canReplaceArtwork = activeTrack.source === "local";

  useEffect(() => {
    setArtworkMenuPosition(null);
    setSongOptionsOpen(false);
    setAuditOpen(false);
    setEncyclopediaOpen(false);
  }, [activeTrack.id]);

  useEffect(() => {
    if (!artworkMenuPosition && !songOptionsOpen && !auditOpen) return;
    const closePointerMenus = () => {
      setArtworkMenuPosition(null);
      setSongOptionsOpen(false);
      setAuditOpen(false);
    };
    const closeFocusMenus = () => {
      setArtworkMenuPosition(null);
      setSongOptionsOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      closePointerMenus();
      if (songOptionsOpen) songOptionsButtonRef.current?.focus();
    };
    window.addEventListener("keydown", closeWithEscape, true);
    window.addEventListener("pointerdown", closePointerMenus);
    window.addEventListener("blur", closeFocusMenus);
    return () => {
      window.removeEventListener("keydown", closeWithEscape, true);
      window.removeEventListener("pointerdown", closePointerMenus);
      window.removeEventListener("blur", closeFocusMenus);
    };
  }, [artworkMenuPosition, songOptionsOpen, auditOpen]);

  function openArtworkMenu(event: ReactMouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const menuWidth = 190;
    const menuHeight = canReplaceArtwork ? 108 : 58;
    setArtworkMenuPosition({
      x: Math.min(event.clientX, window.innerWidth - menuWidth - 12),
      y: Math.min(event.clientY, window.innerHeight - menuHeight - 12),
    });
  }

  async function handleArtworkFile(file: File | undefined) {
    if (!file || !canReplaceArtwork) return;
    await onReplaceLocalArtwork(activeTrack.id, file);
  }

  const accentForeground = readableForegroundForAccent(palette.primary);

  return (
    <div
      className="player-surface relative grid h-full max-h-full min-h-0 overflow-hidden rounded-[1.5rem]"
      style={{
        ["--track-accent" as string]: palette.primary,
        ["--track-accent-fg" as string]: accentForeground,
        ["--track-secondary" as string]: palette.secondary,
      }}
    >
      {encyclopediaOpen && <Suspense fallback={null}><SongEncyclopediaDialog key={activeTrack.id} track={activeTrack} onClose={() => setEncyclopediaOpen(false)} /></Suspense>}
      <input
        ref={artworkFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          void handleArtworkFile(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      {artworkMenuPosition && (
        <div
          className="fixed z-[120] w-48 rounded-[1rem] border border-white/80 bg-white/90 p-1.5 text-sm shadow-[0_18px_48px_rgba(23,23,23,0.16)] backdrop-blur-2xl"
          style={{ left: artworkMenuPosition.x, top: artworkMenuPosition.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            className="flex w-full items-center gap-2 rounded-[0.8rem] px-3 py-2 text-left font-medium text-neutral-700 transition hover:bg-neutral-950 hover:text-white"
            onClick={() => {
              setArtworkMenuPosition(null);
              void copyArtworkToClipboard(activeTrack);
            }}
          >
            <Copy className="size-4" />
            复制曲绘
          </button>
          {canReplaceArtwork && (
            <button
              className="mt-1 flex w-full items-center gap-2 rounded-[0.8rem] px-3 py-2 text-left font-medium text-neutral-700 transition hover:bg-neutral-950 hover:text-white"
              onClick={() => {
                setArtworkMenuPosition(null);
                artworkFileInputRef.current?.click();
              }}
            >
              <ImagePlus className="size-4" />
              更换曲绘
            </button>
          )}
        </div>
      )}
      <div className="player-main-grid relative grid h-full min-h-0" data-video={showVideo}>
        <div className="player-artwork-overlay">
          <LosslessAuditPopover
            open={auditOpen && !showVideo}
            onClose={() => setAuditOpen(false)}
            track={activeTrack}
            streamUrl={activeStreamUrl}
            analyserRef={analyserRef}
            outputMode={visualizerMode}
            equalizerEnabled={equalizerEnabled}
            normalizationEnabled={normalizationEnabled}
            playbackSpeed={playbackSpeed}
          />
        </div>
        <div className="player-artwork-pane" inert={showVideo}>
          <div className="player-artwork-stage" data-taskbar-anchor="player-cover">
            {activeTrack.id === "idle" ? (
              <div
                className="player-idle-cover flex size-full items-center justify-center p-8 text-center"
                style={{ background: "radial-gradient(circle at 30% 20%, rgba(255,255,255,0.8), transparent 42%), linear-gradient(145deg, var(--idle-cover-a), var(--idle-cover-b))" }}
              >
                <div>
                  <p className="text-2xl font-semibold text-neutral-900">暂无播放</p>
                  <p className="mt-2 text-sm text-neutral-600">从本地音乐、网易云或 QQ 音乐选择一首歌开始。</p>
                </div>
              </div>
            ) : (
              <div className={cn("player-cover-frame aria-cover-breathe size-full origin-center", playing && "scale-[1.015]")}>
                <CoverArt
                  track={activeTrack}
                  className="size-full"
                  fit="cover"
                  large unshaded
                  onArtworkContextMenu={openArtworkMenu}
                />
              </div>
            )}
          </div>
        </div>

        <div className="player-detail-panel no-scrollbar" inert={showVideo}>
          <div className="player-info">
            <div className="player-toolbar">
              <div className="player-origin">
                <div className="player-source-state">
                  <span className="player-source-name">
                    <SourceLogo source={activeTrack.source} className="size-4 shrink-0" />
                    <span className="truncate">{getSourceLabel(activeTrack.source)}</span>
                    <span className="player-source-status">· {exclusiveMode ? "直通" : crossSourceActive ? "跨源中" : playing ? "正在播放" : "已暂停"}</span>
                  </span>
                  {onOpenCrossSource && activeTrack.id !== "idle" && (
                    <button
                      type="button"
                      onClick={onOpenCrossSource}
                      title={
                        crossSourceActive
                          ? `当前已跨源至 ${getSourceLabel(crossSourceActive.source)}（点击更换或恢复原音源）`
                          : "跨源搜索并无缝切换其他可用音源"
                      }
                      className={cn(
                        "inline-flex items-center gap-1 normal-case tracking-normal underline-offset-2 transition hover:underline",
                        crossSourceActive
                          ? "text-[var(--accent)]"
                          : "text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-100",
                      )}
                    >
                      <ArrowLeftRight className="size-3" />
                      {crossSourceActive ? `已换源 (${getSourceLabel(crossSourceActive.source)})` : "换源"}
                    </button>
                  )}
                  {crossSourceActive && onClearCrossSource && (
                    <button
                      type="button"
                      onClick={onClearCrossSource}
                      className="normal-case tracking-normal font-medium text-neutral-400 underline-offset-2 hover:text-neutral-700 hover:underline dark:hover:text-neutral-200"
                    >
                      恢复原源
                    </button>
                  )}
                </div>
              </div>
              <div className="player-header-actions ml-auto flex shrink-0 items-center gap-1.5">
                {activeTrack.source === "netease" && /^\d{1,20}$/.test(activeTrack.providerId ?? activeTrack.id.replace(/^netease:/, "")) && <Button variant="glass" size="icon" aria-label="歌曲百科" title="歌曲百科与制作人员" onClick={() => setEncyclopediaOpen(true)}><BookOpen /></Button>}
                <AddToPlaylistButton track={activeTrack} />
                <div className="relative">
                  <Button
                    variant="glass"
                    size="icon"
                    aria-label="歌曲选项"
                    ref={songOptionsButtonRef}
                    aria-expanded={songOptionsOpen}
                    onPointerDown={(event) => event.stopPropagation()}
                    title="歌曲选项（歌词 / 倍速 / 定时 / 淡入淡出）"
                    className={cn(
                      "relative",
                      (sleepTimerMode !== "off" || Math.abs(playbackSpeed - 1) > 0.01 || crossfadeSeconds > 0) &&
                        "text-violet-700",
                    )}
                    onClick={() => {
                      setAuditOpen(false);
                      setSongOptionsOpen((open) => !open);
                    }}
                  >
                    <AriaIcon name="sliders" className="size-4" />
                    {(sleepTimerMode !== "off" || Math.abs(playbackSpeed - 1) > 0.01 || crossfadeSeconds > 0) && (
                      <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-violet-500" />
                    )}
                  </Button>
                  <AnimatePresence>
                    {songOptionsOpen && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: -4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: -3 }}
                        transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                        className="aria-select-menu player-options-menu absolute top-full z-30 mt-2 w-72 origin-top-right space-y-3 overflow-y-auto rounded-[1.2rem] border border-white/80 bg-white/94 p-3.5 shadow-[0_18px_46px_rgba(23,23,23,0.16)] backdrop-blur-2xl"
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <div className="flex items-center justify-between text-sm font-semibold">
                          <span className="flex items-center gap-2">
                            <Languages className="size-4 text-neutral-500" />
                            播放与歌词选项
                          </span>
                          {sleepTimerMode !== "off" && (
                            <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-semibold text-violet-600 tabular-nums">
                              {sleepTimerMode === "track-end"
                                ? "播完本首停止"
                                : sleepTimerRemainingSec !== null
                                  ? `${formatDuration(sleepTimerRemainingSec)}`
                                  : "定时中"}
                            </span>
                          )}
                        </div>

                        <div>
                          <p className="text-[11px] font-medium text-neutral-500">歌词显示</p>
                          <div className="mt-1.5 grid grid-cols-2 rounded-xl bg-neutral-950/[0.05] p-1">
                            <button
                              className={cn(
                                "rounded-lg px-2 py-1.5 text-xs font-semibold transition",
                                lyricDisplayMode === "original" ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                              )}
                              onClick={() => {
                                onLyricDisplayModeChange("original");
                                setSongOptionsOpen(false);
                              }}
                            >
                              仅原文
                            </button>
                            <button
                              className={cn(
                                "rounded-lg px-2 py-1.5 text-xs font-semibold transition",
                                lyricDisplayMode === "bilingual" ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                              )}
                              onClick={() => {
                                onLyricDisplayModeChange("bilingual");
                                setSongOptionsOpen(false);
                              }}
                            >
                              双语
                            </button>
                          </div>
                        </div>

                        {onPlaybackSpeedChange && (
                          <div>
                            <div className="flex items-center justify-between text-[11px] text-neutral-500">
                              <span className="font-medium">播放倍速</span>
                              {(playbackSpeedHint || playbackSpeedLocked) && (
                                <span className={cn("text-[10px]", playbackSpeedLocked ? "text-amber-600" : "text-[var(--accent)]")}>
                                  {playbackSpeedHint ?? "一起听锁定 1.0x"}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 grid grid-cols-6 gap-1 rounded-xl bg-neutral-950/[0.05] p-1">
                              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => {
                                const active = Math.abs(playbackSpeed - speed) < 0.01;
                                return (
                                  <button
                                    key={speed}
                                    type="button"
                                    disabled={playbackSpeedLocked}
                                    onClick={() => onPlaybackSpeedChange(speed)}
                                    className={cn(
                                      "rounded-lg py-1 text-[11px] font-semibold tabular-nums transition disabled:opacity-45",
                                      active ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                                    )}
                                  >
                                    {speed}x
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {onSleepTimerSelect && (
                          <div>
                            <p className="text-[11px] font-medium text-neutral-500">定时关闭（结束前 10s 渐弱淡出）</p>
                            <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl bg-neutral-950/[0.05] p-1">
                              {([
                                { key: "off", label: "关闭" },
                                { key: 15, label: "15 分" },
                                { key: 30, label: "30 分" },
                                { key: 45, label: "45 分" },
                                { key: 60, label: "60 分" },
                                { key: "track-end", label: "播完本首" },
                              ] as const).map((item) => {
                                const active =
                                  (item.key === "off" && sleepTimerMode === "off") ||
                                  (item.key === "track-end" && sleepTimerMode === "track-end");
                                return (
                                  <button
                                    key={String(item.key)}
                                    type="button"
                                    onClick={() => onSleepTimerSelect(item.key)}
                                    className={cn(
                                      "rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition",
                                      active ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                                    )}
                                  >
                                    {item.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {onCrossfadeSecondsChange && (
                          <div>
                            <div className="flex items-center justify-between text-[11px] text-neutral-500">
                              <span className="font-medium">曲间淡入淡出</span>
                              {crossfadeBypassed && <span className="text-[10px] text-amber-600">独占/一起听旁路</span>}
                            </div>
                            <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-xl bg-neutral-950/[0.05] p-1">
                              {([0, 2, 4, 6] as const).map((sec) => {
                                const active = crossfadeSeconds === sec;
                                return (
                                  <button
                                    key={sec}
                                    type="button"
                                    onClick={() => onCrossfadeSecondsChange(sec)}
                                    className={cn(
                                      "rounded-lg py-1 text-[11px] font-semibold tabular-nums transition",
                                      active ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                                    )}
                                  >
                                    {sec === 0 ? "关闭" : `${sec}s`}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {onToggleDesktopLyrics && (
                          <div>
                            <p className="text-[11px] font-medium text-neutral-500">桌面歌词摆件</p>
                            <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl bg-neutral-950/[0.05] p-1">
                              <button
                                type="button"
                                onClick={onToggleDesktopLyrics}
                                className={cn(
                                  "rounded-lg py-1.5 text-[11px] font-semibold transition",
                                  desktopLyricsOpen ? "bg-neutral-950 text-white shadow-sm" : "text-neutral-500 hover:text-neutral-950",
                                )}
                              >
                                {desktopLyricsOpen ? "已开启" : "已关闭"}
                              </button>
                              <button
                                type="button"
                                disabled={!desktopLyricsOpen}
                                onClick={() => onToggleDesktopLyricsLock?.()}
                                className={cn(
                                  "rounded-lg py-1.5 text-[11px] font-semibold transition disabled:opacity-40",
                                  desktopLyricsOpen && desktopLyricsLocked
                                    ? "bg-neutral-950 text-white shadow-sm"
                                    : "text-neutral-500 hover:text-neutral-950",
                                )}
                              >
                                {desktopLyricsLocked ? "已锁定穿透" : "鼠标可拖拽"}
                              </button>
                            </div>
                            {onDesktopLyricsStyleChange && (
                              <div className="mt-2">
                                <p className="text-[10px] font-medium text-neutral-400">摆件款式</p>
                                <div className="mt-1 grid grid-cols-5 gap-1 rounded-xl bg-neutral-950/[0.05] p-1">
                                  {(
                                    [
                                      { id: "glass", label: "晶透" },
                                      { id: "floating", label: "悬浮" },
                                      { id: "paper", label: "纸墨" },
                                      { id: "vinyl", label: "黑胶" },
                                      { id: "minimal", label: "胶囊" },
                                    ] as const
                                  ).map((item) => {
                                    const active = desktopLyricsStyle === item.id;
                                    return (
                                      <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => onDesktopLyricsStyleChange(item.id)}
                                        className={cn(
                                          "rounded-lg py-1 text-[11px] font-semibold transition",
                                          active
                                            ? "bg-neutral-950 text-white shadow-sm"
                                            : "text-neutral-500 hover:text-neutral-950",
                                        )}
                                      >
                                        {item.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                {onToggleDesktopLyrics && (
                  <Button
                    variant="glass"
                    size="sm"
                    title={desktopLyricsOpen ? (desktopLyricsLocked ? "桌面歌词已开启（穿透锁定）" : "关闭桌面歌词") : "开启桌面歌词"}
                    aria-label={desktopLyricsOpen ? "关闭桌面歌词" : "开启桌面歌词"}
                    aria-pressed={desktopLyricsOpen}
                    className={cn("relative size-8 px-0", desktopLyricsOpen && "text-violet-700")}
                    onClick={onToggleDesktopLyrics}
                  >
                    <Captions />
                    {desktopLyricsOpen && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-violet-500" />}
                  </Button>
                )}
                <Button
                  variant="glass"
                  size="sm"
                  title={equalizerEnabled ? "均衡器已启用，点击调整" : "打开均衡器"}
                  aria-label={equalizerEnabled ? "均衡器已启用，点击调整" : "打开均衡器"}
                  aria-pressed={equalizerEnabled}
                  className={cn("size-8 px-0", equalizerEnabled && "text-violet-700")}
                  onClick={onOpenEqualizer}
                >
                  <AudioLines />
                  {equalizerEnabled && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-violet-500" />}
                </Button>
                {BILIBILI_VIDEO_ENABLED && (
                  <Button
                    variant="glass"
                    size="sm"
                    disabled={!canPlayVideo}
                    aria-busy={resolvingMv}
                    title={resolvingMv ? "正在查找 MV，点击取消" : !canPlayVideo
                      ? "当前曲目暂无关联 MV 或视频（支持网易云、QQ 音乐、B站与 YouTube）"
                      : isStandaloneMvSource(activeTrack.source)
                        ? videoMode ? "收起 MV 画面" : "播放官方 MV"
                        : videoMode ? "收起实时视频" : "播放实时视频（不中断音频输出）"}
                    aria-label={resolvingMv ? "取消查找 MV" : !canPlayVideo
                      ? "当前曲目无视频"
                      : isStandaloneMvSource(activeTrack.source)
                        ? videoMode ? "收起 MV 画面" : "播放官方 MV"
                        : videoMode ? "收起实时视频" : "播放实时视频"}
                    aria-pressed={showVideo}
                    className={cn(
                      "player-mv-toggle relative size-8 px-0",
                      showVideo && "text-violet-700",
                      !canPlayVideo && "cursor-not-allowed opacity-40",
                    )}
                    onClick={onToggleVideoMode}
                  >
                    {resolvingMv ? <LoaderCircle className="motion-safe:animate-spin" /> : <Video />}
                    <span aria-hidden="true">MV</span>
                    {showVideo && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-violet-500" />}
                  </Button>
                )}
                <Button variant="glass" size="sm" className="size-8 px-0" aria-label="打开沉浸视图" title="打开沉浸视图" onClick={onOpenImmersive}>
                  <AriaIcon name="immersive" className="size-4" />
                </Button>
              </div>
            </div>

            {activeTrack.id === "idle" ? (
              <div className="mt-4 rounded-[1.25rem] border border-white/70 bg-white/55 p-5 shadow-sm">
                <h1 className="text-3xl font-semibold text-neutral-950">暂无播放</h1>
                <p className="mt-2 text-sm text-neutral-500">从本地音乐、网易云或 QQ 音乐选择一首歌开始。</p>
              </div>
            ) : (
              <>
                <h1 className="player-track-title font-semibold" title={activeTrack.title}>
                  <CopyableTrackText track={activeTrack} field="title">{activeTrack.title}</CopyableTrackText>
                </h1>
                <p className="player-artist truncate" title={activeTrack.artist}>
                  <CopyableTrackText track={activeTrack} field="artist">{activeTrack.artist}</CopyableTrackText>
                </p>
                {activeTrack.album && <p className="player-album truncate" title={activeTrack.album}>{activeTrack.album}</p>}
              </>
            )}
          </div>

          <div className="player-deck">
            <div className="player-meter">
              <SpectrumCanvas
                className="player-spectrum"
                analyserRef={analyserRef}
                playing={visualizerPlaying}
                active={visualizerActive && !showVideo}
                palette={palette}
                fallback={activeTrack.waveform}
                outputMode={visualizerMode}
                outputVolume={volume}
              />
              <PlaybackProgress
                palette={palette}
                durationSeconds={durationSeconds}
                activeTrack={activeTrack}
                onSeek={onSeek}
                active={visualizerActive || videoActive}
              />
            </div>

            <div className="player-transport">
              <PlayerTransportCluster
                playing={playing}
                liked={liked}
                shuffleEnabled={shuffleEnabled}
                repeatMode={repeatMode}
                volume={volume}
                palette={palette}
                onTogglePlay={onTogglePlay}
                onToggleShuffle={onToggleShuffle}
                onCycleRepeatMode={onCycleRepeatMode}
                onPrevious={onPrevious}
                onNext={onNext}
                onToggleLike={onToggleLike}
                onVolumeChange={onVolumeChange}
              />
            </div>

            <PlayerQuality
              track={activeTrack}
              level={resolvedQualityLevel}
              selectable={qualitySwitchableSource}
              hifi={hifiEnabled}
              onChange={onQualityLevelChange}
              auditOpen={auditOpen}
              onAudit={() => {
                setSongOptionsOpen(false);
                setAuditOpen(open => !open);
              }}
            />
          </div>
        </div>

        <AnimatePresence>
          {showVideo && (
            <PlayerVideoCurtain
              activeTrack={activeTrack}
              palette={palette}
              playing={playing}
              immersive={immersive}
              volume={volume}
              onVolumeChange={onVolumeChange}
              liked={liked}
              onToggleLike={onToggleLike}
              exclusiveMode={exclusiveMode}
              shuffleEnabled={shuffleEnabled}
              repeatMode={repeatMode}
              onToggleShuffle={onToggleShuffle}
              onCycleRepeatMode={onCycleRepeatMode}
              videoActive={videoActive}
              standaloneMvAudio={standaloneMvAudio}
              videoControlRef={videoControlRef}
              videoUrl={videoUrlOverride}
              videoAudioUrl={videoAudioUrlOverride}
              videoQualities={videoQualities}
              videoQualityId={videoQualityId ?? null}
              onVideoQualityChange={onVideoQualityChange}
              qualityLevel={resolvedQualityLevel}
              onQualityLevelChange={onQualityLevelChange}
              videoAudioLevel={videoAudioLevel}
              videoAudioLevels={videoAudioLevels}
              videoAudioQuality={videoAudioQuality}
              onVideoAudioLevelChange={onVideoAudioLevelChange}
              onVideoDuration={onVideoDuration}
              onVideoEnded={onVideoEnded}
              onVideoError={onVideoError}
              youtubeWebviewActive={youtubeWebviewActive}
              youtubeActiveQuality={youtubeActiveQuality}
              youtubeOffsetSeconds={youtubeOffsetSeconds}
              onYoutubeOffsetChange={onYoutubeOffsetChange}
              onYoutubeQualities={onYoutubeQualities}
              onYoutubeWebviewFallback={onYoutubeWebviewFallback}
              onSeek={onSeek}
              durationSeconds={durationSeconds}
              playbackSpeed={playbackSpeed}
              onTogglePlay={onTogglePlay}
              onPrevious={onPrevious}
              onNext={onNext}
              onOpenImmersive={onOpenImmersive}
              onCloseImmersive={onCloseImmersive}
              onCloseVideo={onToggleVideoMode}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

const noopHandler = () => undefined;

// The stage uses the original pigments. Only interactive elements need a
// lighter version for contrast against the dark background.
function ImmersiveBackdrop({ colors }: { colors: CoverPalette }) {
  return (
    <div
      className="immersive-light"
      aria-hidden="true"
      style={{ "--cover-primary": colors.primary, "--cover-secondary": colors.secondary } as CSSProperties}
    />
  );
}

export function ImmersivePlayerView({
  activeTrack,
  palette: coverColors,
  playing,
  visualizerPlaying,
  durationSeconds,
  analyserRef,
  visualizerMode,
  volume,
  onVolumeChange,
  shuffleEnabled = false,
  repeatMode = "all",
  liked = false,
  onToggleShuffle = noopHandler,
  onCycleRepeatMode = noopHandler,
  onToggleLike = noopHandler,
  qualityLevel,
  onQualityLevelChange,
  visualizerActive,
  onClose,
  onTogglePlay,
  onNext,
  onPrevious,
  onSeek,
  videoMode,
  resolvingMv = false,
  onToggleVideoMode,
  standaloneMvAudio = false,
  videoControlRef,
  videoUrlOverride,
  videoAudioUrlOverride,
  videoQualities = [],
  videoQualityId = null,
  videoAudioLevel = null,
  videoAudioLevels = [],
  videoAudioQuality = null,
  onVideoAudioLevelChange,
  onVideoQualityChange,
  onVideoDuration,
  onVideoEnded,
  onVideoError,
  videoActive,
  lyricDisplayMode = "bilingual",
  playbackSpeed = 1,
  onLyricCopied,
}: {
  activeTrack: Track;
  palette: CoverPalette;
  playing: boolean;
  visualizerPlaying: boolean;
  durationSeconds: number;
  analyserRef: { current: AnalyserNode | null };
  visualizerMode: AudioOutputMode;
  volume: number;
  onVolumeChange: (volume: number) => void;
  shuffleEnabled?: boolean;
  repeatMode?: "all" | "one";
  liked?: boolean;
  onToggleShuffle?: () => void;
  onCycleRepeatMode?: () => void;
  onToggleLike?: () => void;
  qualityLevel?: QualityLevel;
  onQualityLevelChange?: (level: QualityLevel) => void;
  visualizerActive: boolean;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (time: number) => void;
  videoMode: boolean;
  resolvingMv?: boolean;
  onToggleVideoMode: () => void;
  standaloneMvAudio?: boolean;
  videoControlRef: { current: VideoControl | null };
  videoUrlOverride?: string;
  videoAudioUrlOverride?: string;
  videoQualities?: Array<{ id: number; label: string }>;
  videoQualityId?: number | null;
  videoAudioLevel?: string | null;
  videoAudioLevels?: string[];
  videoAudioQuality?: string | null;
  onVideoAudioLevelChange?: (level: string | null) => void;
  onVideoQualityChange?: (qn: number | null) => void;
  onVideoDuration: (seconds: number) => void;
  onVideoEnded: () => void;
  onVideoError: (message: string) => void;
  videoActive: boolean;
  lyricDisplayMode?: "original" | "bilingual";
  playbackSpeed?: number;
  onLyricCopied?: (message: string) => void;
}) {
  const palette = useMemo(() => adaptPaletteForTheme(coverColors, true), [coverColors]);
  const lyrics = useMemo(() => {
    if (activeTrack.source === "bilibili" && !BILIBILI_LYRICS_ENABLED) return [];
    return normalizeBilingualLyrics(activeTrack.lyrics);
  }, [activeTrack.lyrics, activeTrack.source]);
  const activeLyricIndex = useSyncExternalStore(
    subscribePlaybackTime,
    () => getActiveLyricIndex(lyrics, getPlaybackTime()),
    () => getActiveLyricIndex(lyrics, getPlaybackTime()),
  );
  const videoActiveMode = BILIBILI_VIDEO_ENABLED && videoMode && Boolean(activeTrack.videoUrl);
  const lyricFlowRef = useRef<HTMLDivElement>(null);
  const currentLineRef = useRef<HTMLButtonElement>(null);
  const manualScrollUntilRef = useRef(0);
  const manualScrollTimerRef = useRef<number | null>(null);
  const [manualScrolling, setManualScrolling] = useState(false);
  const [lyricMenu, setLyricMenu] = useState<LyricContextMenuTarget | null>(null);
  const jewelCaseRef = useRef<HTMLDivElement | null>(null);
  const canOpenVideo = canPlayTrackVideo(activeTrack);
  const reducedMotion = useReducedMotion();

  const handleStagePointerMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!playing || reducedMotion || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const node = jewelCaseRef.current;
    if (!node) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    node.style.transform = `rotateY(${nx * 7}deg) rotateX(${-ny * 7}deg)`;
    node.style.setProperty("--glare-x", `${nx * 32}%`);
  };

  const resetJewelTilt = useCallback(() => {
    const node = jewelCaseRef.current;
    if (!node) return;
    node.style.transform = "";
    node.style.removeProperty("--glare-x");
  }, []);

  useEffect(() => {
    if (!playing || reducedMotion) resetJewelTilt();
  }, [playing, reducedMotion, resetJewelTilt]);

  useEffect(() => () => {
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    setLyricMenu(null);
    manualScrollUntilRef.current = 0;
    setManualScrolling(false);
    resetJewelTilt();
  }, [activeTrack.id, resetJewelTilt]);

  const centerLine = useCallback((behavior: ScrollBehavior) => {
    const flow = lyricFlowRef.current;
    const line = currentLineRef.current;
    if (!flow || !line || Date.now() < manualScrollUntilRef.current) return;
    const bounds = flow.getBoundingClientRect();
    const row = line.getBoundingClientRect();
    const top = flow.scrollTop + row.top - bounds.top + (row.height - bounds.height) / 2;
    flow.scrollTo({ top, behavior });
  }, []);

  useLayoutEffect(() => {
    const flow = lyricFlowRef.current;
    if (!flow) return;
    centerLine("instant");
    const observer = new ResizeObserver(() => centerLine("instant"));
    observer.observe(flow);
    return () => observer.disconnect();
  }, [activeTrack.id, lyrics.length, lyricDisplayMode, videoActiveMode, centerLine]);

  useLayoutEffect(() => {
    if (!manualScrolling) centerLine(reducedMotion ? "instant" : "smooth");
  }, [activeLyricIndex, lyrics, reducedMotion, manualScrolling, centerLine]);

  const holdManualScroll = () => {
    manualScrollUntilRef.current = Date.now() + 3500;
    setManualScrolling((current) => (current ? current : true));
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      manualScrollTimerRef.current = null;
      if (Date.now() >= manualScrollUntilRef.current) {
        setManualScrolling(false);
      }
    }, 3550);
  };

  return (
    <motion.div
      className="aria-immersive fixed inset-0 z-[80] overflow-hidden bg-[#07080c] text-white"
      style={{
        ["--track-accent" as string]: palette.primary,
        ["--track-accent-fg" as string]: readableForegroundForAccent(palette.primary),
      } as CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.23, 1, 0.32, 1] }}
    >
      {videoActiveMode ? (
        <div className="relative h-full w-full bg-black" onDoubleClick={onClose}>
          <VideoStage
            track={activeTrack}
            src={videoUrlOverride}
            audioSrc={videoAudioUrlOverride}
            standaloneAudio={standaloneMvAudio}
            active={videoActive}
            playing={playing}
            volume={volume}
            playbackSpeed={playbackSpeed}
            controlRef={videoControlRef}
            onDuration={onVideoDuration}
            onEnded={onVideoEnded}
            onError={onVideoError}
            className="absolute inset-0 size-full"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/80" />

          <div className="aria-immersive-header absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-4 p-5 sm:p-7">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.3em] text-white/55">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: palette.primary }} />
                <span>Now playing · MV</span>
              </p>
              <h1 className="mt-2 max-w-[62vw] truncate text-2xl font-semibold" title={activeTrack.title}>
                {activeTrack.title}
              </h1>
              <p className="mt-1 truncate text-sm text-white/55">{activeTrack.artist} · {activeTrack.album}</p>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                <span className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2 py-0.5 text-white/75">{formatAudioDetail(activeTrack)}</span>
                {activeTrack.videoQuality && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/75">{activeTrack.videoQuality}</span>}
                {videoAudioQuality && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-emerald-200">{videoAudioQuality} 音轨</span>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {videoQualities.length > 0 && onVideoQualityChange && (
                <AriaSelect
                  ariaLabel="视频画质"
                  variant="dark"
                  size="sm"
                  align="right"
                  value={videoQualityId !== null ? String(videoQualityId) : ""}
                  onChange={(value) => onVideoQualityChange(value ? Number(value) : null)}
                  options={[
                    { value: "", label: "自动" },
                    ...videoQualities.map((quality) => ({ value: String(quality.id), label: quality.label })),
                  ]}
                />
              )}
              {!standaloneMvAudio && (
                <MvAudioQualitySelect
                  activeTrack={activeTrack}
                  qualityLevel={qualityLevel}
                  onQualityLevelChange={onQualityLevelChange}
                  videoAudioLevel={videoAudioLevel}
                  videoAudioLevels={videoAudioLevels}
                  videoAudioQuality={videoAudioQuality}
                  onVideoAudioLevelChange={onVideoAudioLevelChange}
                  variant="dark"
                />
              )}
              <Button
                className="bg-white/12 text-white hover:bg-white/20"
                size="icon"
                aria-label="切回封面与音频模式"
                title="切回封面与音频模式"
                onClick={onToggleVideoMode}
              >
                <ImageIcon className="size-4" />
              </Button>
              <Button className="bg-white text-neutral-950 hover:bg-white/90" size="icon" aria-label="关闭沉浸视图" onClick={onClose}>
                <AriaIcon name="close" className="size-5" />
              </Button>
            </div>
          </div>

          <div className="aria-mv-dock absolute inset-x-0 bottom-0 z-10 p-4 pb-6 sm:p-6 sm:pb-8">
            <div className="mx-auto w-full max-w-[44rem] space-y-3 rounded-[1.5rem] border border-white/12 bg-black/78 p-4">
              <PlaybackProgress
                palette={palette}
                durationSeconds={durationSeconds}
                activeTrack={activeTrack}
                onSeek={onSeek}
                active={videoActive}
                label="视频进度"
                compact
                timeClassName="text-white/60"
              />
              <PlayerTransportCluster
                playing={playing}
                liked={liked}
                shuffleEnabled={shuffleEnabled}
                repeatMode={repeatMode}
                volume={volume}
                palette={palette}
                controlsAriaLabel="MV 播放控制"
                volumeAriaLabel="沉浸音量"
                compact
                onTogglePlay={onTogglePlay}
                onToggleShuffle={onToggleShuffle}
                onCycleRepeatMode={onCycleRepeatMode}
                onPrevious={onPrevious}
                onNext={onNext}
                onToggleLike={onToggleLike}
                onVolumeChange={onVolumeChange}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="immersive-audio" data-lyrics={lyrics.length > 0}>
          <ImmersiveBackdrop colors={coverColors} />
          <div aria-hidden="true" className="aria-immersive-grain" />
          <header className="aria-immersive-header">
            <div className="immersive-source">
              <span>{getSourceLabel(activeTrack.source)}</span>
              <span className="immersive-quality">{formatAudioDetail(activeTrack)}</span>
            </div>
            <div className="immersive-tools">
              <PlayerVolume volume={volume} onVolumeChange={onVolumeChange} palette={palette} volumeAriaLabel="沉浸音量" />
              {canOpenVideo && (
                <button type="button" aria-busy={resolvingMv} aria-label={resolvingMv ? "取消查找 MV" : "观看视频"}
                  title={resolvingMv ? "正在查找 MV，点击取消" : "观看视频"} onClick={onToggleVideoMode}>
                  {resolvingMv ? <LoaderCircle className="motion-safe:animate-spin" /> : <Video />}
                </button>
              )}
              <button type="button" aria-label="关闭沉浸视图" title="退出沉浸播放 (Esc)" onClick={onClose}>
                <X />
              </button>
            </div>
          </header>
          <div className="immersive-composition">
            <div className="immersive-album">
              <div
                className="aria-jewel-wrap"
                data-taskbar-anchor="immersive"
                onMouseMove={handleStagePointerMove}
                onMouseLeave={resetJewelTilt}
              >
                <div ref={jewelCaseRef} className="aria-jewel-case">
                  <CoverArt track={activeTrack} className="immersive-artwork-image size-full" large unshaded />
                  <div className="aria-jewel-glare" aria-hidden="true" />
                </div>
              </div>
              <div className="immersive-caption">
                <div className="min-w-0">
                  <h1 title={activeTrack.title}>
                    <CopyableTrackText track={activeTrack} field="title" />
                  </h1>
                  <p title={[activeTrack.artist, activeTrack.album].filter(Boolean).join(" · ")}>
                    <CopyableTrackText track={activeTrack} field="artist" />
                    {activeTrack.album && activeTrack.album !== activeTrack.title && (
                      <span> · {activeTrack.album}</span>
                    )}
                  </p>
                </div>
                <LikeButton liked={liked} onToggleLike={onToggleLike} />
              </div>
              <div className="aria-immersive-stage-controls">
                <SpectrumCanvas
                  key={activeTrack.id}
                  analyserRef={analyserRef}
                  playing={visualizerPlaying}
                  active={visualizerActive && visualizerPlaying && playing && !reducedMotion && volume > 0}
                  palette={palette}
                  fallback={activeTrack.waveform}
                  outputMode={visualizerMode}
                  outputVolume={volume}
                  className="aria-immersive-spectrum"
                />
                <PlaybackProgress
                  palette={palette}
                  durationSeconds={durationSeconds}
                  activeTrack={activeTrack}
                  onSeek={onSeek}
                  active={visualizerActive}
                  label="沉浸播放进度"
                  timeClassName="text-white/70"
                />
                <PlayerTransportCluster
                  immersive
                  playing={playing}
                  liked={liked}
                  shuffleEnabled={shuffleEnabled}
                  repeatMode={repeatMode}
                  volume={volume}
                  palette={palette}
                  controlsAriaLabel="沉浸播放控制"
                  onTogglePlay={onTogglePlay}
                  onToggleShuffle={onToggleShuffle}
                  onCycleRepeatMode={onCycleRepeatMode}
                  onPrevious={onPrevious}
                  onNext={onNext}
                  onToggleLike={onToggleLike}
                  onVolumeChange={onVolumeChange}
                />
              </div>
            </div>

            {lyrics.length > 0 ? (
              <div
                className="aria-immersive-lyric-flow no-scrollbar"
                ref={lyricFlowRef}
                aria-label="同步歌词"
                onWheel={holdManualScroll}
                onTouchStart={holdManualScroll}
                onPointerDown={holdManualScroll}
              >
                <div className="immersive-verses">
                  {lyrics.map((line, index) => {
                    const active = index === activeLyricIndex;
                    const distance = Math.abs(index - activeLyricIndex);
                    return (
                      <button
                        type="button"
                        key={`${activeTrack.id}-immersive-${index}`}
                        ref={active ? currentLineRef : undefined}
                        aria-current={active ? "true" : undefined}
                        style={{ opacity: active ? 1 : manualScrolling || reducedMotion ? 0.74 : distance === 1 ? 0.65 : 0.44 }}
                        className={cn("aria-immersive-lyric-row", active && "is-active")}
                        onClick={() => {
                          manualScrollUntilRef.current = 0;
                          setManualScrolling(false);
                          onSeek(getLyricStartTime(line));
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setLyricMenu({ x: event.clientX, y: event.clientY, line, lines: lyrics, mode: lyricDisplayMode });
                        }}
                      >
                        <span className="immersive-original">
                          <WordLyricText
                            line={line}
                            active={active}
                            playing={playing}
                            color="#ffffff"
                            pendingColor="rgba(255,255,255,0.53)"
                          />
                        </span>
                        {lyricDisplayMode === "bilingual" && line.translation && (
                          <span className="immersive-translation">{line.translation}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="immersive-lyric-status" role="status">
                {activeTrack.lyricStatus === "searchable" ? "正在加载歌词…" : "纯音乐或暂无歌词"}
              </p>
            )}
          </div>
        </div>
      )}
      <LyricContextMenu
        target={lyricMenu}
        tone="dark"
        onClose={() => setLyricMenu(null)}
        onCopied={onLyricCopied}
      />
    </motion.div>
  );
}

function PlaybackProgress({
  palette,
  durationSeconds,
  activeTrack,
  onSeek,
  active = true,
  label = "播放进度",
  compact = false,
  timeClassName = "text-neutral-500",
}: {
  palette: CoverPalette;
  durationSeconds: number;
  activeTrack: Track;
  onSeek: (time: number) => void;
  active?: boolean;
  label?: string;
  compact?: boolean;
  timeClassName?: string;
}) {
  const currentTime = usePlaybackTime(active);
  const isLiveDuration = durationSeconds === Infinity;
  const resolvedDuration =
    (Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0) ||
    parseDuration(activeTrack.duration);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ time: number; ratio: number } | null>(null);
  const [showRemaining, setShowRemaining] = useState(false);
  const draggingRef = useRef(false);
  const scrubTimeRef = useRef<number | null>(null);

  useEffect(() => {
    draggingRef.current = false;
    scrubTimeRef.current = null;
    setScrubTime(null);
  }, [activeTrack.id]);

  const displayTime = scrubTime !== null ? scrubTime : currentTime;
  const maxSeconds = Math.max(1, resolvedDuration || 0);
  const clampedDisplayTime = Math.min(displayTime, resolvedDuration || displayTime || 0);
  const progressFraction = resolvedDuration ? Math.min(1, Math.max(0, displayTime / resolvedDuration)) : 0;

  const commitScrub = () => {
    const finalTime = scrubTimeRef.current;
    draggingRef.current = false;
    scrubTimeRef.current = null;
    setScrubTime(null);
    if (finalTime !== null) {
      onSeek(finalTime);
    }
  };

  const updateHoverFromPointer = (clientX: number, rect: DOMRect) => {
    if (!rect.width || !resolvedDuration) {
      setHoverPreview((prev) => (prev ? null : prev));
      return;
    }
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const nextTime = ratio * resolvedDuration;
    setHoverPreview((prev) =>
      prev && Math.abs(prev.ratio - ratio) < 0.004 && Math.round(prev.time) === Math.round(nextTime)
        ? prev
        : { time: nextTime, ratio },
    );
  };

  const tooltipState =
    scrubTime !== null && resolvedDuration > 0
      ? { time: scrubTime, ratio: Math.min(1, Math.max(0, scrubTime / resolvedDuration)) }
      : hoverPreview;

  const elapsedLabel = clampedDisplayTime === 0 && resolvedDuration > 0 ? "0:00" : formatDuration(clampedDisplayTime);
  const remaining = Math.max(0, resolvedDuration - clampedDisplayTime);
  const rightTimeText = isLiveDuration
    ? "LIVE"
    : showRemaining && resolvedDuration > 0
      ? remaining === 0 ? "-0:00" : `-${formatDuration(remaining)}`
      : formatDuration(resolvedDuration);

  const rangeElement = (
    <div className="relative flex min-w-0 flex-1 items-center">
      {tooltipState && (
        <div
          aria-hidden="true"
          className="aria-scrub-tooltip pointer-events-none absolute -top-8 z-20 -translate-x-1/2 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
          style={{ left: `${Math.min(96, Math.max(4, tooltipState.ratio * 100))}%` }}
        >
          {tooltipState.time > 0 ? formatDuration(tooltipState.time) : "0:00"}
        </div>
      )}
      <input
        aria-label={label}
        aria-valuetext={isLiveDuration ? "直播" : `${elapsedLabel} / ${formatDuration(resolvedDuration)}`}
        disabled={isLiveDuration || !resolvedDuration}
        type="range"
        min="0"
        max={maxSeconds}
        step="0.1"
        data-scrubbing={scrubTime !== null ? "true" : undefined}
        value={clampedDisplayTime}
        onPointerDown={(event) => {
          draggingRef.current = true;
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Synthetic or non-capturable pointers safely ignore pointer capture.
          }
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width && resolvedDuration > 0) {
            const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
            const next = ratio * resolvedDuration;
            scrubTimeRef.current = next;
            setScrubTime(next);
          }
        }}
        onPointerMove={(event) => {
          updateHoverFromPointer(event.clientX, event.currentTarget.getBoundingClientRect());
        }}
        onPointerLeave={() => {
          setHoverPreview(null);
        }}
        onPointerUp={commitScrub}
        onPointerCancel={commitScrub}
        onLostPointerCapture={commitScrub}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (draggingRef.current) {
            scrubTimeRef.current = next;
            setScrubTime(next);
          } else {
            onSeek(next);
          }
        }}
        className="player-range w-full"
        style={
          {
            "--range-color": palette.primary,
            "--range-value": progressFraction,
          } as CSSProperties
        }
      />
    </div>
  );

  if (compact) {
    return (
      <div className="flex items-center gap-3">
        <span className={cn("w-11 shrink-0 text-xs font-medium tabular-nums", timeClassName)}>
          {elapsedLabel}
        </span>
        {rangeElement}
        <button
          type="button"
          onClick={() => setShowRemaining((prev) => !prev)}
          title="切换总时长 / 剩余时间"
          aria-label="切换总时长或剩余时间"
          className={cn("w-12 shrink-0 text-right text-xs font-medium tabular-nums transition-opacity hover:opacity-80", timeClassName)}
        >
          {rightTimeText}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3">
      {rangeElement}
      <div className={cn("mt-2 flex items-center justify-between text-xs font-medium tabular-nums", timeClassName)}>
        <span>{elapsedLabel}</span>
        <button
          type="button"
          onClick={() => setShowRemaining((prev) => !prev)}
          title="切换总时长 / 剩余时间"
          aria-label="切换总时长或剩余时间"
          className="transition-opacity hover:opacity-80"
        >
          {rightTimeText}
        </button>
      </div>
    </div>
  );
}
