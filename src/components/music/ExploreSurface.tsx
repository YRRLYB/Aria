import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, LoaderCircle, Play, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Track } from "@/data/music";
import type { ProviderPlaylist } from "@/lib/api";
import { formatAudioDetail } from "@/lib/playerPresentation";
import { cn } from "@/lib/utils";
import { useVirtualRows } from "@/lib/virtualRows";
import { ArtworkImage } from "./ArtworkImage";
import { SourceToggle } from "./SourceLogos";
import { CopyableTrackText, CoverArt, EmptyState } from "./shared";

export type YoutubeExploreDiscovery = {
  quickPicks: Track[];
  trendingTracks: Track[];
  charts: ProviderPlaylist[];
  playlists: ProviderPlaylist[];
  moods: Array<{ id: string; name: string; query: string }>;
};

export type ExploreStyle = {
  id: string;
  name: string;
  coverUrl?: string | null;
};

export type ExploreStyleGroup = {
  id: string;
  name: string;
  styles: ExploreStyle[];
};

export type ExploreSelectedStyle = ExploreStyle & {
  description?: string | null;
};

export type ExploreTab = "discover" | "styles";

export function ExploreSurface({
  styleGroups,
  selectedStyle,
  tracks,
  activeTab,
  selectedStyleId,
  stylesLoading,
  loading,
  loadingMore,
  styleError,
  discovery,
  discoveryLoading,
  discoveryError,
  sort,
  onSelectStyle,
  onRetryStyles,
  onSortChange,
  onLoadMore,
  onLoadDiscovery,
  onRetryDiscovery,
  onSearchHot,
  onOpenPlaylist,
  onPickTrack,
  onTabChange,
  exploreSource = "netease",
  onExploreSourceChange,
  availableSources = ["netease", "youtube"],
  youtubeDiscovery = null,
  youtubeDiscoveryLoading = false,
  youtubeDiscoveryError = null,
  onRetryYoutubeDiscovery,
  onOpenYoutubePlaylist,
}: {
  styleGroups: ExploreStyleGroup[];
  selectedStyle: ExploreSelectedStyle | null;
  tracks: Track[];
  activeTab: ExploreTab;
  selectedStyleId: string | null;
  stylesLoading: boolean;
  loading: boolean;
  loadingMore: boolean;
  styleError: string | null;
  discovery: { hotSearches: string[]; rankings: ProviderPlaylist[]; playlists: ProviderPlaylist[] } | null;
  discoveryLoading: boolean;
  discoveryError: string | null;
  sort: "hot" | "new";
  onSelectStyle: (id: string) => void;
  onRetryStyles: () => void;
  onSortChange: (sort: "hot" | "new") => void;
  onLoadMore?: () => void;
  onLoadDiscovery: () => void;
  onRetryDiscovery: () => void;
  onSearchHot: (value: string) => void;
  onOpenPlaylist: (playlist: ProviderPlaylist) => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onTabChange: (tab: ExploreTab) => void;
  exploreSource?: "netease" | "youtube";
  onExploreSourceChange?: (source: "netease" | "youtube") => void;
  availableSources?: Array<"netease" | "youtube">;
  youtubeDiscovery?: YoutubeExploreDiscovery | null;
  youtubeDiscoveryLoading?: boolean;
  youtubeDiscoveryError?: string | null;
  onRetryYoutubeDiscovery?: () => void;
  onOpenYoutubePlaylist?: (playlist: ProviderPlaylist) => void;
}) {
  const tabId = useId();
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [pickedGroupId, setPickedGroupId] = useState<string | null>(null);

  const activeGroup = useMemo(() => {
    if (!styleGroups.length) return null;
    if (pickedGroupId) {
      const explicit = styleGroups.find((group) => group.id === pickedGroupId);
      if (explicit) return explicit;
    }
    if (selectedStyleId) {
      const matching = styleGroups.find((group) =>
        group.styles.some((style) => style.id === selectedStyleId),
      );
      if (matching) return matching;
    }
    return styleGroups[0] ?? null;
  }, [pickedGroupId, selectedStyleId, styleGroups]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const tabs: ExploreTab[] = ["discover", "styles"];
    let tab: ExploreTab;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const offset = event.key === "ArrowRight" ? 1 : -1;
      tab = tabs[(tabs.indexOf(activeTab) + offset + tabs.length) % tabs.length];
    } else if (event.key === "Home") {
      tab = "discover";
    } else if (event.key === "End") {
      tab = "styles";
    } else {
      return;
    }
    event.preventDefault();
    onTabChange(tab);
    if (tab === "discover") onLoadDiscovery();
    tabListRef.current?.querySelector<HTMLButtonElement>(`[data-explore-tab="${tab}"]`)?.focus();
  }

  function playTracks(items: Track[]) {
    const first = items[0];
    if (first) onPickTrack(first.id, items);
  }

  const showRefresh =
    (exploreSource === "netease" && activeTab === "discover") ||
    (exploreSource === "youtube" && Boolean(onRetryYoutubeDiscovery));
  const refreshing = exploreSource === "youtube" ? youtubeDiscoveryLoading : discoveryLoading;

  return (
    <section
      className="explore-surface aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7"
      aria-label="探索音乐"
    >
      <header className="aria-page-header flex shrink-0 flex-wrap items-center justify-between gap-4 pb-4">
        <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">探索发现</h1>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onExploreSourceChange && availableSources.length > 1 && (
            <SourceToggle
              value={exploreSource}
              onChange={(source) => {
                if (source === "netease" || source === "youtube") onExploreSourceChange(source);
              }}
              options={availableSources}
              ariaLabel="探索来源"
            />
          )}
          {showRefresh && (
            <Button
              type="button"
              variant="glass"
              size="sm"
              className="size-9 px-0"
              aria-label={exploreSource === "youtube" ? "刷新 YouTube 探索推荐" : "刷新探索推荐"}
              title={exploreSource === "youtube" ? "刷新 YouTube Music 推荐" : "刷新榜单与热搜"}
              disabled={refreshing}
              onClick={exploreSource === "youtube" ? onRetryYoutubeDiscovery : onRetryDiscovery}
            >
              <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
            </Button>
          )}
        </div>
      </header>

      {exploreSource === "youtube" ? (
        <YoutubeDiscoveryPanel
          discovery={youtubeDiscovery}
          loading={youtubeDiscoveryLoading}
          error={youtubeDiscoveryError}
          onRetry={onRetryYoutubeDiscovery}
          onSearchMood={onSearchHot}
          onOpenPlaylist={onOpenYoutubePlaylist ?? onOpenPlaylist}
          onPickTrack={onPickTrack}
        />
      ) : (
        <>
          <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div
              ref={tabListRef}
              onKeyDown={handleTabKeyDown}
              className="aria-segment inline-flex items-center gap-1 rounded-full p-1"
              role="tablist"
              aria-label="探索模式"
            >
              <button
                type="button"
                role="tab"
                id={`${tabId}-discover-tab`}
                data-explore-tab="discover"
                aria-controls={`${tabId}-discover-panel`}
                aria-selected={activeTab === "discover"}
                tabIndex={activeTab === "discover" ? 0 : -1}
                className={cn(
                  "aria-segment-item rounded-full px-4 py-1 text-xs font-medium",
                  activeTab === "discover" && "is-active",
                )}
                onClick={() => {
                  onTabChange("discover");
                  onLoadDiscovery();
                }}
              >
                榜单与精选
              </button>
              <button
                type="button"
                role="tab"
                id={`${tabId}-styles-tab`}
                data-explore-tab="styles"
                aria-controls={`${tabId}-styles-panel`}
                aria-selected={activeTab === "styles"}
                tabIndex={activeTab === "styles" ? 0 : -1}
                className={cn(
                  "aria-segment-item rounded-full px-4 py-1 text-xs font-medium",
                  activeTab === "styles" && "is-active",
                )}
                onClick={() => onTabChange("styles")}
              >
                曲风漫游
              </button>
            </div>

            {activeTab === "styles" && (
              <div className="flex items-center gap-2">
                <div className="aria-segment inline-flex items-center gap-1 rounded-full p-1" role="group" aria-label="曲风歌曲排序">
                  {(["hot", "new"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={sort === value}
                      disabled={!selectedStyleId || loading || loadingMore}
                      onClick={() => onSortChange(value)}
                      className={cn(
                        "aria-segment-item rounded-full px-3 py-1 text-xs font-medium disabled:opacity-45",
                        sort === value && "is-active",
                      )}
                    >
                      {value === "hot" ? "最热" : "最新"}
                    </button>
                  ))}
                </div>
                <Button size="sm" disabled={!tracks.length || loading} onClick={() => playTracks(tracks)}>
                  <Play className="size-3.5 fill-current" />
                  播放全部
                </Button>
              </div>
            )}
          </div>

          {/* Discover Tab */}
          <div
            id={`${tabId}-discover-panel`}
            role="tabpanel"
            aria-labelledby={`${tabId}-discover-tab`}
            hidden={activeTab !== "discover"}
            className={cn("mt-5 min-h-0 flex-1 flex-col overflow-hidden", activeTab === "discover" ? "flex" : "hidden")}
          >
            {activeTab === "discover" && (
              <>
                {discoveryError && <ErrorMessage message={discoveryError} onRetry={onRetryDiscovery} disabled={discoveryLoading} />}
                {discoveryLoading && !discovery && (
                  <div className="flex min-h-48 flex-1 items-center justify-center text-sm text-neutral-400">
                    <LoaderCircle className="mr-2 size-4 animate-spin" /> 正在载入探索推荐…
                  </div>
                )}
                {discovery && (
                  <div className="no-scrollbar min-h-0 flex-1 space-y-9 overflow-y-auto pr-1">
                    {discovery.hotSearches.length > 0 && (
                      <section aria-label="热门搜索" className="flex flex-wrap items-center gap-2">
                        <span className="mr-1 shrink-0 text-xs font-medium text-neutral-400">热搜</span>
                        {discovery.hotSearches.slice(0, 12).map((term, index) => (
                          <button
                            key={`${term}-${index}`}
                            type="button"
                            className={cn(
                              "explore-hot-chip inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition",
                              index < 3 && "text-neutral-900 dark:text-white",
                            )}
                            onClick={() => onSearchHot(term)}
                          >
                            {index < 3 && <span className="size-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />}
                            <span>{term}</span>
                          </button>
                        ))}
                      </section>
                    )}

                    <DiscoveryPlaylistSection
                      title="榜单"
                      playlists={discovery.rankings}
                      onOpenPlaylist={onOpenPlaylist}
                      emptyText="暂无榜单数据"
                    />

                    <DiscoveryPlaylistSection
                      title="精选歌单"
                      playlists={discovery.playlists}
                      onOpenPlaylist={onOpenPlaylist}
                      emptyText="暂无歌单数据"
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {/* Styles Tab */}
          <div
            id={`${tabId}-styles-panel`}
            role="tabpanel"
            aria-labelledby={`${tabId}-styles-tab`}
            hidden={activeTab !== "styles"}
            className={cn("mt-4 min-h-0 flex-1 flex-col gap-3.5 overflow-hidden", activeTab === "styles" ? "flex" : "hidden")}
          >
            {activeTab === "styles" && (
              <>
                <div className="shrink-0 space-y-2.5" aria-busy={stylesLoading}>
                  {stylesLoading && !styleGroups.length && (
                    <div className="flex items-center gap-2 py-1 text-xs text-neutral-400">
                      <LoaderCircle className="size-3.5 animate-spin" /> 正在加载曲风分类…
                    </div>
                  )}
                  {styleGroups.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {styleGroups.map((group) => {
                        const isActiveGroup = activeGroup?.id === group.id;
                        return (
                          <button
                            key={group.id}
                            type="button"
                            onClick={() => {
                              setPickedGroupId(group.id);
                              const firstStyle = group.styles[0];
                              if (firstStyle && !group.styles.some((s) => s.id === selectedStyleId)) {
                                onSelectStyle(firstStyle.id);
                              }
                            }}
                            className={cn(
                              "rounded-full px-3 py-1 text-xs font-medium transition",
                              isActiveGroup
                                ? "bg-[var(--surface-strong,rgba(18,19,24,0.08))] text-[var(--text-primary)] font-semibold"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                            )}
                          >
                            {group.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {activeGroup && activeGroup.styles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activeGroup.styles.map((style) => {
                        const selected = selectedStyleId === style.id;
                        return (
                          <button
                            key={style.id}
                            type="button"
                            aria-pressed={selected}
                            className={cn(
                              "explore-style-chip rounded-full border px-3 py-1 text-xs font-medium transition",
                              selected && "is-active",
                            )}
                            onClick={() => onSelectStyle(style.id)}
                          >
                            {style.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {selectedStyle?.description && (
                    <p className="line-clamp-1 text-xs text-neutral-500" title={selectedStyle.description}>
                      {selectedStyle.description}
                    </p>
                  )}
                  {!stylesLoading && !styleGroups.length && !styleError && <EmptyState text="暂无曲风数据" />}
                </div>

                {styleError && <ErrorMessage message={styleError} onRetry={onRetryStyles} disabled={stylesLoading || loading || loadingMore} />}

                <ExploreTrackList
                  tracks={tracks}
                  loading={loading}
                  error={Boolean(styleError)}
                  onPickTrack={onPickTrack}
                  emptyText={selectedStyle ? "这个曲风暂时没有歌曲" : "从上方选择一个曲风"}
                />

                {onLoadMore && tracks.length > 0 && (
                  <div className="shrink-0 pt-1 text-center">
                    <Button variant="ghost" size="sm" disabled={loading || loadingMore} onClick={onLoadMore}>
                      {loadingMore && <LoaderCircle className="animate-spin" />}
                      {loadingMore ? "正在加载…" : "加载更多曲目"}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function YoutubeDiscoveryPanel({
  discovery,
  loading,
  error,
  onRetry,
  onSearchMood,
  onOpenPlaylist,
  onPickTrack,
}: {
  discovery: YoutubeExploreDiscovery | null;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  onSearchMood: (query: string) => void;
  onOpenPlaylist: (playlist: ProviderPlaylist) => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  return (
    <div className="mt-5 flex min-h-0 flex-1 flex-col gap-5 overflow-hidden">
      {error && onRetry && <ErrorMessage message={error} onRetry={onRetry} disabled={loading} />}
      {loading && !discovery && (
        <div className="flex min-h-48 flex-1 items-center justify-center text-sm text-neutral-400">
          <LoaderCircle className="mr-2 size-4 animate-spin" /> 正在连接 YouTube Music 推荐…
        </div>
      )}
      {discovery && (
        <div className="no-scrollbar min-h-0 flex-1 space-y-9 overflow-y-auto pr-1">
          {discovery.moods.length > 0 && (
            <section aria-label="心情与流派" className="flex flex-wrap items-center gap-2">
              <span className="mr-1 shrink-0 text-xs font-medium text-neutral-400">心情与流派</span>
              {discovery.moods.map((mood) => (
                <button
                  key={mood.id}
                  type="button"
                  className="explore-hot-chip inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition"
                  onClick={() => onSearchMood(mood.query)}
                >
                  {mood.name}
                </button>
              ))}
            </section>
          )}

          {discovery.quickPicks.length > 0 && (
            <YoutubeTrackGridSection
              title="为你推荐 · 快捷精选"
              tracks={discovery.quickPicks}
              onPickTrack={onPickTrack}
            />
          )}

          {discovery.charts.length > 0 && (
            <DiscoveryPlaylistSection
              title="YouTube Charts 官方榜单"
              playlists={discovery.charts}
              onOpenPlaylist={onOpenPlaylist}
              emptyText="暂无官方榜单"
            />
          )}

          {discovery.playlists.length > 0 && (
            <DiscoveryPlaylistSection
              title="精选歌单"
              playlists={discovery.playlists}
              onOpenPlaylist={onOpenPlaylist}
              emptyText="暂无推荐歌单"
            />
          )}

          {discovery.trendingTracks.length > 0 && (
            <YoutubeTrackGridSection
              title="热门单曲"
              tracks={discovery.trendingTracks}
              onPickTrack={onPickTrack}
            />
          )}

          {!discovery.moods.length &&
            !discovery.quickPicks.length &&
            !discovery.charts.length &&
            !discovery.playlists.length &&
            !discovery.trendingTracks.length && <EmptyState text="暂无 YouTube 推荐内容，请确认代理运行正常后刷新。" />}
        </div>
      )}
    </div>
  );
}

function YoutubeTrackGridSection({
  title,
  tracks,
  onPickTrack,
}: {
  title: string;
  tracks: Track[];
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  return (
    <section className="min-h-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <Button size="sm" variant="glass" onClick={() => tracks[0] && onPickTrack(tracks[0].id, tracks)}>
          <Play className="size-3.5 fill-current" />
          播放全部
        </Button>
      </div>

      <div className="mt-3.5 grid gap-1.5 sm:grid-cols-2">
        {tracks.slice(0, 12).map((track, index) => (
          <button
            key={`${track.id}-${index}`}
            type="button"
            className="aria-flat-row group grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2.5 py-2 text-left transition"
            onClick={() => onPickTrack(track.id, tracks)}
            aria-label={`播放 ${track.title}`}
          >
            <CoverArt track={track} className="size-12 rounded-xl" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold" title={track.title}>
                <CopyableTrackText track={track} field="title">{track.title}</CopyableTrackText>
              </span>
              <span className="mt-0.5 block truncate text-xs text-neutral-500">
                <CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText>
              </span>
            </span>
            <span className="text-xs tabular-nums text-neutral-400">
              {track.duration !== "--:--" ? track.duration : "MV"}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function DiscoveryPlaylistSection({
  title,
  playlists,
  onOpenPlaylist,
  emptyText,
}: {
  title: string;
  playlists: ProviderPlaylist[];
  onOpenPlaylist: (playlist: ProviderPlaylist) => void;
  emptyText: string;
}) {
  return (
    <section className="min-h-0">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <span className="text-xs text-neutral-400 tabular-nums">{playlists.length}</span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
        {playlists.map((playlist) => (
          <button
            key={playlist.id}
            type="button"
            className="explore-playlist-card canvas-art-card group flex min-w-0 flex-col rounded-2xl border border-transparent p-1.5 text-left transition"
            onClick={() => onOpenPlaylist(playlist)}
            title={playlist.name}
          >
            <div className="canvas-art-card-cover relative aspect-square w-full overflow-hidden rounded-2xl bg-neutral-900/5">
              <ArtworkImage
                src={playlist.coverUrl}
                alt=""
                className="size-full object-cover transition duration-300 group-hover:scale-105"
              />
              <span className="explore-card-play pointer-events-none absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-full shadow-lg opacity-0 transition duration-200 group-hover:opacity-100">
                <Play className="size-3.5 fill-current" />
              </span>
            </div>
            <span className="mt-2.5 line-clamp-1 text-sm font-semibold leading-snug">
              {playlist.name}
            </span>
            <span className="mt-0.5 truncate text-xs text-neutral-400 tabular-nums">
              {playlist.trackCount > 0 ? `${playlist.trackCount} 首` : playlist.description || "精选"}
            </span>
          </button>
        ))}
        {!playlists.length && <p className="col-span-full py-6 text-center text-sm text-neutral-400">{emptyText}</p>}
      </div>
    </section>
  );
}

function ExploreTrackList({
  tracks,
  loading,
  error,
  onPickTrack,
  emptyText,
}: {
  tracks: Track[];
  loading: boolean;
  error: boolean;
  onPickTrack: (id: string, queue?: Track[]) => void;
  emptyText: string;
}) {
  const virtual = useVirtualRows({ count: tracks.length, rowHeight: 70, overscan: 8 });
  const firstTrackId = tracks[0]?.id;

  useEffect(() => {
    virtual.containerRef.current?.scrollTo({ top: 0 });
  }, [firstTrackId, virtual.containerRef]);

  return (
    <div ref={virtual.containerRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto pr-1" aria-busy={loading}>
      {loading && !tracks.length && (
        <div className="flex min-h-40 items-center justify-center text-sm text-neutral-400">
          <LoaderCircle className="mr-2 size-4 animate-spin" /> 正在加载曲风歌曲…
        </div>
      )}
      {!loading && !error && !tracks.length && <EmptyState text={emptyText} />}
      <div className="relative" style={{ height: virtual.totalHeight }}>
        {virtual.rows.map(({ index, offsetTop }) => {
          const track = tracks[index];
          if (!track) return null;
          return (
            <button
              key={`${track.id}-${index}`}
              type="button"
              aria-label={`播放 ${track.title}`}
              style={{ top: offsetTop }}
              className="explore-track-row group absolute inset-x-0 grid h-[64px] grid-cols-[1.75rem_3rem_minmax(0,1fr)_auto_1rem] items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition"
              onClick={() => onPickTrack(track.id, tracks)}
            >
              <span className="text-center text-xs tabular-nums text-neutral-400">{String(index + 1).padStart(2, "0")}</span>
              <CoverArt track={track} className="size-11 rounded-xl" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold" title={track.title}>
                  <CopyableTrackText track={track} field="title">{track.title}</CopyableTrackText>
                </span>
                <span className="mt-0.5 block truncate text-xs text-neutral-500">
                  <CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText>
                  {track.album && track.album !== track.title ? (
                    <span className="text-neutral-400"> · {track.album}</span>
                  ) : null}
                </span>
              </span>
              <Badge className="shrink-0 whitespace-nowrap">{formatAudioDetail(track)}</Badge>
              <ChevronRight className="size-4 text-neutral-300 transition group-hover:translate-x-0.5 group-hover:text-neutral-600" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ErrorMessage({ message, onRetry, disabled }: { message: string; onRetry: () => void; disabled: boolean }) {
  return (
    <div role="alert" className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
      <p className="min-w-0">{message}</p>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={onRetry}>重试</Button>
    </div>
  );
}
