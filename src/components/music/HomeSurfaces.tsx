import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, CalendarDays, Check, ChevronDown, Headphones, History, Play } from "@/components/icons/controls";
import { AriaIcon } from "@/components/icons/aria";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { CopyableTrackText, CoverArt, EmptyState, StatTile } from "@/components/music/shared";
import { useTrackContextMenu } from "@/components/music/TrackContextMenu";
import { getSourceMeta, SourceBadge, SourceLogo, SourceToggle, type SourceToggleOption } from "@/components/music/SourceLogos";
import { formatAudioDetail } from "@/lib/playerPresentation";
import type { PlayHistoryEntry } from "@/lib/playHistory";
import { getSourceLabel } from "@/lib/trackLabels";
import type { Track } from "@/data/music";
import { useVirtualRows } from "@/lib/virtualRows";
import { cn } from "@/lib/utils";
import { HistorySyncControl } from "./HistorySyncControl";
import type { HistorySync } from "@/hooks/useListeningHistory";

export function HomeSidePanel({
  tracks,
  playCounts,
  playHistory,
  onOpenHistory,
  onOpenStats,
  onPickTrack,
}: {
  tracks: Track[];
  playCounts: Record<string, number>;
  playHistory: PlayHistoryEntry[];
  onOpenHistory: () => void;
  onOpenStats: () => void;
  onPickTrack: (id: string) => void;
}) {
  const trackMenu = useTrackContextMenu();
  const todayStart = useMemo(() => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }, []);
  const weekStart = useMemo(() => todayStart - 6 * 24 * 60 * 60 * 1000, [todayStart]);
  const todayPlays = playHistory
    .filter((entry) => entry.playedAt >= todayStart)
    .reduce((sum, entry) => sum + entry.count, 0);
  const weekPlays = playHistory
    .filter((entry) => entry.playedAt >= weekStart)
    .reduce((sum, entry) => sum + entry.count, 0);
  const rankedTracks = useMemo(
    () =>
      tracks
        .filter((track) => (playCounts[track.id] ?? 0) > 0)
        .sort((left, right) => (playCounts[right.id] ?? 0) - (playCounts[left.id] ?? 0))
        .slice(0, 4),
    [playCounts, tracks],
  );

  return (
    <aside className="glass hidden min-h-0 flex-col rounded-[1.5rem] p-4 lg:flex">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">听歌洞察</h2>
        <Button variant="ghost" size="icon" aria-label="查看听歌统计" onClick={onOpenStats}>
          <BarChart3 />
        </Button>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-[1.2rem] bg-white/64 p-3.5 shadow-sm">
          <CalendarDays className="size-4 text-neutral-400" />
          <p className="mt-5 text-2xl font-semibold">{todayPlays}</p>
          <p className="mt-1 text-xs text-neutral-500">今日播放</p>
        </div>
        <div className="rounded-[1.2rem] bg-white/64 p-3.5 shadow-sm">
          <Headphones className="size-4 text-neutral-400" />
          <p className="mt-5 text-2xl font-semibold">{weekPlays}</p>
          <p className="mt-1 text-xs text-neutral-500">近七天播放</p>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-neutral-500">常听曲目</p>
        <Button variant="ghost" size="sm" onClick={onOpenHistory}>
          <History />
          历史
        </Button>
      </div>
      <div className="no-scrollbar mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {rankedTracks.map((track, index) => (
          <button
            key={track.id}
            data-track-context-row="true"
            className="grid w-full grid-cols-[1.5rem_2.5rem_minmax(0,1fr)] items-center gap-2 rounded-[1rem] px-2 py-2 text-left transition hover:bg-white/72"
            onClick={() => onPickTrack(track.id)}
            onContextMenu={(event) => trackMenu?.open(event, track, rankedTracks)}
          >
            <span className="text-center text-xs font-semibold text-neutral-400">{String(index + 1).padStart(2, "0")}</span>
            <CoverArt track={track} className="size-10 rounded-xl" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">
                <CopyableTrackText track={track} field="title">{track.title}</CopyableTrackText>
              </span>
              <span className="block truncate text-xs text-neutral-500"><CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText> · {playCounts[track.id]} 次</span>
            </span>
          </button>
        ))}
        {!rankedTracks.length && <EmptyState text="开始播放后，这里会显示常听曲目。" />}
      </div>
    </aside>
  );
}

export function HomeSurface({
  activeTrack,
  tracks: homeTracks,
  playCounts,
  playHistory,
  playing,
  localTrackCount,
  neteaseLikedCount,
  playlistCount,
  onTogglePlay,
  onPickTrack,
  onOpenPlayer,
}: {
  activeTrack: Track;
  tracks: Track[];
  playCounts: Record<string, number>;
  playHistory: PlayHistoryEntry[];
  playing: boolean;
  localTrackCount: number;
  neteaseLikedCount: number;
  playlistCount: number;
  onTogglePlay: () => void;
  onPickTrack: (id: string) => void;
  onOpenPlayer: () => void;
}) {
  const trackMenu = useTrackContextMenu();
  const rankedTracks = useMemo(
    () =>
      [...homeTracks]
        .sort((left, right) => {
          const byCount = (playCounts[right.id] ?? 0) - (playCounts[left.id] ?? 0);
          if (byCount !== 0) return byCount;
          return left.title.localeCompare(right.title, "zh-CN");
        })
        .slice(0, 20),
    [homeTracks, playCounts],
  );
  const recentHistory = playHistory.slice(0, 8);

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,0.86fr)_minmax(0,1.14fr)] gap-4 overflow-hidden">
      <section className="glass home-hero grid min-h-0 overflow-hidden rounded-[1.5rem] lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
        <div className="relative z-10 p-5 sm:p-7">
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight sm:text-5xl">
            音乐从这里开始
          </h1>
          <p className="mt-3 max-w-xl text-neutral-500">
            把本地音乐、网易云喜欢、QQ 音乐搜索、每日推荐和云盘放在同一个主页里。
          </p>
          <div className="mt-8 grid gap-3 sm:grid-cols-3">
            <StatTile label="本地曲库" value={String(localTrackCount)} />
            <StatTile label="网易云喜欢" value={String(neteaseLikedCount)} />
            <StatTile label="歌单" value={String(playlistCount)} />
          </div>
        </div>
        <button
          className="group relative z-10 m-4 min-h-72 overflow-hidden rounded-[1.65rem] border border-neutral-950/10 bg-neutral-950 p-0 text-left shadow-[0_24px_70px_rgba(20,24,35,0.18)]"
          onClick={onOpenPlayer}
        >
          <div className="absolute inset-0" data-taskbar-anchor="home-cover">
            <CoverArt track={activeTrack} className="size-full rounded-[1.65rem]" large />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-black/82 via-black/24 to-transparent" />
          <div className="absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.14),transparent_34%,rgba(0,0,0,0.24))]" />
          <div className="absolute right-5 top-5 z-20">
            <Button
              className="bg-white text-neutral-950 shadow-[0_14px_34px_rgba(0,0,0,0.18)] hover:bg-white/92"
              size="iconLg"
              aria-label={playing ? "pause" : "play"}
              onClick={(event) => {
                event.stopPropagation();
                onTogglePlay();
              }}
            >
              {playing ? <AriaIcon name="playing" className="size-6" /> : <AriaIcon name="play" className="size-6" />}
            </Button>
          </div>
          {activeTrack.id === "idle" ? (
            <div className="absolute inset-x-5 bottom-5 z-20 rounded-[1rem] border border-white/20 bg-neutral-950/35 px-4 py-3 text-white backdrop-blur-sm">
              <p className="text-lg font-semibold">暂无播放</p>
              <p className="mt-1 text-xs text-white/70">从本地音乐、网易云或 QQ 音乐选择一首歌开始。</p>
            </div>
          ) : (
            <div className="absolute bottom-5 left-5 right-5 z-20">
              <h2 className="line-clamp-2 text-3xl font-semibold leading-tight text-white drop-shadow">
                <CopyableTrackText track={activeTrack} field="title" marquee={false}>{activeTrack.title}</CopyableTrackText>
              </h2>
              <p className="mt-2 truncate text-base font-medium text-white/84">
                <CopyableTrackText track={activeTrack} field="artist">{activeTrack.artist}</CopyableTrackText>
              </p>
              <p className="mt-1 truncate text-xs font-medium uppercase tracking-[0.16em] text-white/58">
                {activeTrack.album} · {getSourceLabel(activeTrack.source)} · {formatAudioDetail(activeTrack)}
              </p>
            </div>
          )}
        </button>
      </section>

      <section className="grid min-h-0 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">
        <div className="glass min-h-0 overflow-hidden rounded-[1.5rem] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">听歌排行</h2>
            <Badge>周榜</Badge>
          </div>
          <div className="no-scrollbar mt-4 grid max-h-[calc(100%-3.5rem)] gap-2 overflow-y-auto pr-1">
            {rankedTracks.map((track, index) => (
              <button
                key={track.id}
                data-track-context-row="true"
                className="grid grid-cols-[2rem_3rem_1fr_auto] items-center gap-3 rounded-[1.1rem] p-2 text-left transition hover:bg-white/65"
                onClick={() => onPickTrack(track.id)}
                onContextMenu={(event) => trackMenu?.open(event, track, rankedTracks)}
              >
                <span className="text-center text-sm font-semibold text-neutral-400">{index + 1}</span>
                <CoverArt track={track} className="size-12 rounded-xl" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    <CopyableTrackText track={track} field="title">{track.title}</CopyableTrackText>
                  </p>
                  <p className="truncate text-xs text-neutral-500">
                    <CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText>
                  </p>
                </div>
                <span className="text-sm text-neutral-500">{playCounts[track.id] ? `${playCounts[track.id]} 次` : track.duration}</span>
              </button>
            ))}
            {!rankedTracks.length && <EmptyState text="扫描本地目录或登录在线音源后显示排行。" />}
          </div>
        </div>

        <div className="aria-page-shell min-h-0 overflow-hidden rounded-[1.5rem] p-5">
          <div className="aria-page-header flex items-center justify-between pb-3">
            <h2 className="text-lg font-semibold">最近播放</h2>
            <span className="text-xs text-neutral-400 tabular-nums">{recentHistory.length} 首</span>
          </div>
          <div className="no-scrollbar mt-3 grid max-h-[calc(100%-3.5rem)] gap-0.5 overflow-y-auto pr-1">
            {recentHistory.map((entry) => (
              <button
                key={`${entry.track.id}-${entry.playedAt}`}
                data-track-context-row="true"
                className="aria-flat-row grid grid-cols-[3rem_1fr_auto] items-center gap-3 rounded-xl px-2 py-2.5 text-left"
                onClick={() => onPickTrack(entry.track.id)}
                onContextMenu={(event) => trackMenu?.open(event, entry.track, recentHistory.map((item) => item.track))}
              >
                <CoverArt track={entry.track} className="size-12 rounded-xl" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    <CopyableTrackText track={entry.track} field="title">{entry.track.title}</CopyableTrackText>
                  </p>
                  <p className="truncate text-xs text-neutral-500">
                    <CopyableTrackText track={entry.track} field="artist">{entry.track.artist}</CopyableTrackText>
                  </p>
                </div>
                <span className="text-right text-xs font-medium leading-5 text-neutral-500">
                  {new Date(entry.playedAt).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })}
                  <br />
                  {entry.count} 次
                </span>
              </button>
            ))}
            {!recentHistory.length && <EmptyState text="播放过歌曲后，这里会显示最近记录。" />}
          </div>
        </div>
      </section>
    </div>
  );
}

type HistorySourceFilter = SourceToggleOption;

function formatHistoryTimestamp(timestamp: number) {
  const date = new Date(timestamp);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const clock = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (timestamp >= todayMs) return `今天 ${clock}`;
  if (timestamp >= todayMs - 86_400_000) return `昨天 ${clock}`;
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function cleanAlbumSubtitle(track: Track) {
  const album = track.album?.trim();
  if (!album || album === "Aria" || album === track.title.trim()) return null;
  return album;
}

const MAX_VISIBLE_HISTORY_SOURCES = 6;

export function HistorySurface({
  history,
  historySync,
  activeTrackId,
  playing = false,
  availableSources,
  sourceLabels,
  onPickTrack,
}: {
  history: PlayHistoryEntry[];
  historySync?: HistorySync;
  activeTrackId?: string;
  playing?: boolean;
  availableSources?: Set<string>;
  sourceLabels?: Record<string, string>;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  const [sourceFilter, setSourceFilter] = useState<HistorySourceFilter>("all");
  const [filterQuery, setFilterQuery] = useState("");
  const [moreSourcesOpen, setMoreSourcesOpen] = useState(false);
  const moreSourcesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreSourcesOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (moreSourcesRef.current && !moreSourcesRef.current.contains(event.target as Node)) {
        setMoreSourcesOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreSourcesOpen(false);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [moreSourcesOpen]);

  const { totalPlays, todayCount, sourceCounts, toggleOptions, toggleCounts } = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayMs = todayStart.getTime();
    let plays = 0;
    let today = 0;
    const counts: Record<string, number> = {
      local: 0,
      cloud: 0,
      netease: 0,
      qq: 0,
      bilibili: 0,
      youtube: 0,
      subsonic: 0,
      webdav: 0,
    };
    const pluginIdsInHistory = new Set<`plugin:${string}`>();
    for (const entry of history) {
      plays += entry.count;
      if (entry.playedAt >= todayMs) today += 1;
      counts[entry.track.source] = (counts[entry.track.source] ?? 0) + 1;
      if (entry.track.source.startsWith("plugin:")) {
        pluginIdsInHistory.add(entry.track.source as `plugin:${string}`);
      }
    }

    const pluginIds = new Set<`plugin:${string}`>();
    for (const id of pluginIdsInHistory) {
      pluginIds.add(id);
    }
    if (availableSources) {
      for (const id of availableSources) {
        if (id.startsWith("plugin:") && ((counts[id] ?? 0) > 0 || sourceFilter === id)) {
          pluginIds.add(id as `plugin:${string}`);
        }
      }
    }

    const privateCloudCount = (counts.subsonic ?? 0) + (counts.webdav ?? 0);
    const perOptionCounts: Partial<Record<SourceToggleOption, number>> = {
      all: history.length,
      local: counts.local ?? 0,
      cloud: counts.cloud ?? 0,
      netease: counts.netease ?? 0,
      qq: counts.qq ?? 0,
      bilibili: counts.bilibili ?? 0,
      youtube: counts.youtube ?? 0,
      privateCloud: privateCloudCount,
    };
    for (const pluginId of pluginIds) {
      perOptionCounts[pluginId] = counts[pluginId] ?? 0;
    }

    // Only surface sources that actually appear in listening history (plus the
    // currently selected filter) so empty installed sources don't crowd the bar.
    const candidateSources: SourceToggleOption[] = (
      [
        "local",
        "netease",
        "qq",
        "bilibili",
        "youtube",
        ...pluginIds,
        "privateCloud",
        "cloud",
      ] as SourceToggleOption[]
    ).filter((id) => (perOptionCounts[id] ?? 0) > 0 || sourceFilter === id);

    // Order active sources by history volume descending so the most-played
    // sources stay immediately reachable in the primary pill bar.
    candidateSources.sort((left, right) => (perOptionCounts[right] ?? 0) - (perOptionCounts[left] ?? 0));

    const options: SourceToggleOption[] = ["all", ...candidateSources];

    return {
      totalPlays: plays,
      todayCount: today,
      sourceCounts: counts,
      toggleOptions: options,
      toggleCounts: perOptionCounts,
    };
  }, [availableSources, history, sourceFilter]);

  const primaryToggleOptions = useMemo(
    () =>
      toggleOptions.length > MAX_VISIBLE_HISTORY_SOURCES
        ? toggleOptions.slice(0, MAX_VISIBLE_HISTORY_SOURCES)
        : toggleOptions,
    [toggleOptions],
  );
  const overflowToggleOptions = useMemo(
    () =>
      toggleOptions.length > MAX_VISIBLE_HISTORY_SOURCES
        ? toggleOptions.slice(MAX_VISIBLE_HISTORY_SOURCES)
        : [],
    [toggleOptions],
  );
  const activeOverflowOption = overflowToggleOptions.includes(sourceFilter) ? sourceFilter : null;

  useEffect(() => {
    if (!toggleOptions.includes(sourceFilter)) {
      setSourceFilter("all");
    }
  }, [toggleOptions, sourceFilter]);

  const filteredHistory = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return history.filter((entry) => {
      if (sourceFilter === "privateCloud") {
        if (entry.track.source !== "subsonic" && entry.track.source !== "webdav") return false;
      } else if (sourceFilter !== "all" && entry.track.source !== sourceFilter) {
        return false;
      }
      if (!q) return true;
      const track = entry.track;
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q)
      );
    });
  }, [filterQuery, history, sourceFilter]);

  const filteredQueue = useMemo(() => filteredHistory.map((entry) => entry.track), [filteredHistory]);

  return (
    <section
      className="history-surface aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7"
      aria-label="播放历史"
    >
      <header className="aria-page-header flex shrink-0 flex-col gap-4 pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">播放历史</h1>
          <p className="mt-1 text-xs text-neutral-400 tabular-nums">
            共 {history.length} 首 · 累计 {totalPlays} 次 · 今日 {todayCount} 首
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {historySync && <HistorySyncControl sync={historySync} />}
          <SearchInput
            value={filterQuery}
            onChange={setFilterQuery}
            placeholder="搜索历史歌曲、歌手或专辑"
            ariaLabel="搜索播放历史"
            clearAriaLabel="清空历史筛选"
            size="sm"
            className="history-search min-w-[200px] sm:w-64"
          />
          <Button
            size="sm"
            disabled={!filteredQueue.length}
            onClick={() => {
              const first = filteredQueue[0];
              if (first) onPickTrack(first.id, filteredQueue);
            }}
          >
            <Play className="size-3.5 fill-current" />
            从最近播放
          </Button>
        </div>
      </header>

      {toggleOptions.length > 2 && (
        <div className="mt-4 flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <div className="min-w-0 max-w-full">
              <SourceToggle
                value={sourceFilter}
                onChange={(next) => {
                  setSourceFilter(next);
                  setMoreSourcesOpen(false);
                }}
                options={primaryToggleOptions}
                counts={toggleCounts}
                labels={sourceLabels}
                ariaLabel="按音源筛选历史"
              />
            </div>

            {overflowToggleOptions.length > 0 && (
              <div ref={moreSourcesRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={moreSourcesOpen}
                  aria-label="更多音源筛选"
                  onClick={() => setMoreSourcesOpen((open) => !open)}
                  className={cn(
                    "flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-2.5 text-sm font-medium shadow-sm transition-colors",
                    activeOverflowOption
                      ? "border-neutral-900 bg-neutral-950 text-white dark:border-white/25 dark:bg-white dark:text-neutral-950"
                      : "border-white/70 bg-white/52 text-neutral-600 hover:bg-white/80 hover:text-neutral-900 dark:border-white/12 dark:bg-white/8 dark:text-neutral-300 dark:hover:bg-white/14 dark:hover:text-white",
                  )}
                >
                  {activeOverflowOption ? (
                    <>
                      <SourceLogo source={activeOverflowOption} className="size-4 shrink-0" />
                      <span>{getSourceMeta(activeOverflowOption, sourceLabels?.[activeOverflowOption]).label}</span>
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          activeOverflowOption ? "opacity-75" : "text-neutral-400",
                        )}
                      >
                        {toggleCounts[activeOverflowOption] ?? 0}
                      </span>
                    </>
                  ) : (
                    <span>更多 +{overflowToggleOptions.length}</span>
                  )}
                  <ChevronDown
                    className={cn("size-3.5 shrink-0 transition-transform duration-200", moreSourcesOpen && "rotate-180")}
                  />
                </button>

                {moreSourcesOpen && (
                  <div
                    role="listbox"
                    aria-label="折叠的音源列表"
                    className="glass no-scrollbar absolute right-0 top-[calc(100%+8px)] z-30 max-h-72 min-w-[200px] max-w-[260px] overflow-y-auto rounded-2xl border border-white/60 p-1.5 shadow-xl backdrop-blur-2xl dark:border-white/12"
                  >
                    {overflowToggleOptions.map((option) => {
                      const active = sourceFilter === option;
                      const meta = getSourceMeta(option, sourceLabels?.[option]);
                      const count = toggleCounts[option] ?? 0;
                      return (
                        <button
                          key={option}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setSourceFilter(option);
                            setMoreSourcesOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                            active
                              ? "bg-neutral-950 text-white dark:bg-white dark:text-neutral-950"
                              : "text-neutral-700 hover:bg-black/5 dark:text-neutral-200 dark:hover:bg-white/10",
                          )}
                        >
                          <SourceLogo source={option} className="size-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate font-medium">{meta.label}</span>
                          <span className={cn("text-xs tabular-nums", active ? "opacity-75" : "text-neutral-400")}>
                            {count}
                          </span>
                          {active && <Check className="size-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          {(sourceFilter !== "all" || filterQuery.trim()) && (
            <span className="text-xs text-neutral-400">显示 {filteredHistory.length} 条记录</span>
          )}
        </div>
      )}
      {toggleOptions.length <= 2 && filterQuery.trim() && (
        <div className="mt-4 flex shrink-0 justify-end">
          <span className="text-xs text-neutral-400">显示 {filteredHistory.length} 条记录</span>
        </div>
      )}

      <VirtualHistoryList
        history={filteredHistory}
        queue={filteredQueue}
        activeTrackId={activeTrackId}
        playing={playing}
        filtered={sourceFilter !== "all" || filterQuery.trim().length > 0}
        onPickTrack={onPickTrack}
      />
    </section>
  );
}

function VirtualHistoryList({
  history,
  queue,
  activeTrackId,
  playing,
  filtered,
  onPickTrack,
}: {
  history: PlayHistoryEntry[];
  queue: Track[];
  activeTrackId?: string;
  playing: boolean;
  filtered: boolean;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  const trackMenu = useTrackContextMenu();
  const virtual = useVirtualRows({ count: history.length, rowHeight: 80, overscan: 8 });

  if (!history.length) {
    return (
      <div className="mt-6 flex min-h-0 flex-1 items-center justify-center">
        <EmptyState text={filtered ? "当前筛选条件下没有匹配的播放记录。" : "还没有播放历史，播放一首歌后这里会开始记录。"} />
      </div>
    );
  }

  return (
    <div ref={virtual.containerRef} className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
      <div className="relative" style={{ height: virtual.totalHeight }}>
        {virtual.rows.map(({ index, offsetTop }) => {
          const entry = history[index];
          if (!entry) return null;
          const isCurrent = activeTrackId === entry.track.id;
          const albumText = cleanAlbumSubtitle(entry.track);
          const audioDetail = formatAudioDetail(entry.track);
          return (
            <button
              key={`${entry.track.id}-${entry.playedAt}`}
              type="button"
              data-track-context-row="true"
              style={{ top: offsetTop }}
              onClick={() => onPickTrack(entry.track.id, queue)}
              onContextMenu={(event) => trackMenu?.open(event, entry.track, queue)}
              className={cn(
                "history-row group absolute left-0 right-0 grid aria-flat-row h-[76px] grid-cols-[2rem_3.5rem_minmax(0,1fr)_auto] items-center gap-3.5 rounded-xl border-b px-3 text-left transition",
                isCurrent && "is-current",
              )}
            >
              <span className="flex items-center justify-center text-xs font-medium tabular-nums text-neutral-400">
                {isCurrent && playing ? (
                  <AriaIcon name="playing" className="size-4 text-[var(--accent)]" />
                ) : (
                  String(index + 1).padStart(2, "0")
                )}
              </span>
              <CoverArt track={entry.track} className="size-14 rounded-xl" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold" title={entry.track.title}>
                  <CopyableTrackText track={entry.track} field="title">{entry.track.title}</CopyableTrackText>
                </p>
                <p className="mt-0.5 truncate text-xs text-neutral-500">
                  <CopyableTrackText track={entry.track} field="artist">{entry.track.artist}</CopyableTrackText>
                  {albumText ? <span className="text-neutral-400"> · {albumText}</span> : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <SourceBadge source={entry.track.source} compact />
                <Badge className="shrink-0 whitespace-nowrap">{audioDetail}</Badge>
                <span className="hidden min-w-[4.75rem] flex-col items-end text-right tabular-nums sm:flex">
                  <span className="text-[11px] font-medium text-neutral-600">{formatHistoryTimestamp(entry.playedAt)}</span>
                  <span className="text-[11px] text-neutral-400">{entry.count} 次</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}


