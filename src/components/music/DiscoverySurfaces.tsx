import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  Cloud,
  Disc3,
  FileText,
  ListMusic,
  Music4,
  Play,
  Search,
  Shuffle,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { EmptyState, ArtistAvatar } from "@/components/music/shared";
import { SourceLogo, SourceToggle, type SourceLogoOption, type SourceToggleOption } from "./SourceLogos";
import { artistSourceLabel, type ArtistSourceChannel, type ArtistSummary } from "@/lib/artists";
import type { ProviderAlbum, ProviderPlaylist, ProviderUser } from "@/lib/api";
import { mergeTracks } from "@/lib/playerPresentation";
import { cn } from "@/lib/utils";
import type { Track } from "@/data/music";

function artistChannelToLogoSource(channel: ArtistSourceChannel | "mixed"): SourceLogoOption | "super-mix" {
  if (channel === "privateCloud") return "subsonic";
  if (channel === "mixed") return "super-mix";
  return channel;
}
import type { DiscoverySearchMode } from "@/hooks/useDiscovery";
import {
  AlbumDiscoveryCard,
  DiscoveryArtwork,
  DiscoveryError,
  DiscoveryLoadMore,
  DiscoveryTrackRow,
  PlaylistDiscoveryCard,
  type DiscoveryArtistDetail,
} from "./DiscoveryDetails";

export function SearchSurface({
  query,
  loading,
  localTracks,
  neteaseTracks,
  qqTracks = [],
  bilibiliTracks = [],
  youtubeTracks = [],
  privateCloudTracks = [],
  pluginTracks = [],
  qqError = null,
  bilibiliError = null,
  youtubeError = null,
  artists,
  playlists,
  users = [],
  albums = [],
  artistAvatarCache,
  mode = "tracks",
  onModeChange,
  availableSources,
  sourceLabels,
  error = null,
  total = 0,
  more = false,
  qqMore = false,
  bilibiliMore = false,
  youtubeMore = false,
  onRetry = () => {},
  onLoadMore = () => {},
  onPickTrack,
  onPickArtist,
  onPickPlaylist,
  onPickUser,
  onPickAlbum,
}: {
  query: string;
  loading: boolean;
  localTracks: Track[];
  neteaseTracks: Track[];
  qqTracks?: Track[];
  bilibiliTracks?: Track[];
  youtubeTracks?: Track[];
  privateCloudTracks?: Track[];
  pluginTracks?: Track[];
  qqError?: string | null;
  bilibiliError?: string | null;
  youtubeError?: string | null;
  artists: ArtistSummary[];
  playlists: ProviderPlaylist[];
  users?: ProviderUser[];
  albums?: ProviderAlbum[];
  artistAvatarCache: Record<string, string | null>;
  mode?: DiscoverySearchMode;
  onModeChange?: (mode: DiscoverySearchMode) => void;
  availableSources?: Set<string>;
  sourceLabels?: Record<string, string>;
  error?: string | null;
  total?: number;
  more?: boolean;
  /** QQ 搜索没有 total，用“上一页是否满页”推断是否还有下一页。 */
  qqMore?: boolean;
  bilibiliMore?: boolean;
  youtubeMore?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onPickArtist: (artist: ArtistSummary) => void;
  onPickPlaylist: (playlist: ProviderPlaylist) => void;
  onPickUser?: (user: ProviderUser) => void;
  onPickAlbum?: (album: ProviderAlbum) => void;
}) {
  const tracks = useMemo(
    () =>
      mergeTracks([
        ...localTracks,
        ...neteaseTracks,
        ...qqTracks,
        ...bilibiliTracks,
        ...youtubeTracks,
        ...privateCloudTracks,
        ...pluginTracks,
      ]),
    [localTracks, neteaseTracks, qqTracks, bilibiliTracks, youtubeTracks, privateCloudTracks, pluginTracks],
  );
  // 融合但不同时铺开：长滑条切到单一源时，只显示该源的结果（每个第三方源作为独立音源平铺展示）。
  const [sourceFilter, setSourceFilter] = useState<SourceToggleOption>("all");
  const installedPluginSourceIds = useMemo(() => {
    const ids = new Set<`plugin:${string}`>();
    if (availableSources) {
      for (const id of availableSources) {
        if (id.startsWith("plugin:")) {
          ids.add(id as `plugin:${string}`);
        }
      }
    }
    for (const track of pluginTracks) {
      if (track.source.startsWith("plugin:")) {
        ids.add(track.source as `plugin:${string}`);
      }
    }
    return [...ids];
  }, [availableSources, pluginTracks]);

  const toggleOptions = useMemo<SourceToggleOption[]>(() => {
    const hasNetease = !availableSources || availableSources.has("netease");
    const hasQq = !availableSources || availableSources.has("qq");
    const hasBilibili = !availableSources || availableSources.has("bilibili");
    const hasYoutube = !availableSources || availableSources.has("youtube");
    const hasPrivateCloud =
      !availableSources || availableSources.has("subsonic") || availableSources.has("webdav");
    return [
      "all",
      ...(hasNetease ? (["netease"] as const) : []),
      ...(hasQq ? (["qq"] as const) : []),
      ...(hasBilibili ? (["bilibili"] as const) : []),
      ...(hasYoutube ? (["youtube"] as const) : []),
      ...installedPluginSourceIds,
      ...(hasPrivateCloud ? (["privateCloud"] as const) : []),
      "local",
    ];
  }, [availableSources, installedPluginSourceIds]);

  const sourceCounts = useMemo<Partial<Record<SourceToggleOption, number>>>(() => {
    const counts: Partial<Record<SourceToggleOption, number>> = {
      all: tracks.length,
      local: 0,
      netease: 0,
      qq: 0,
      bilibili: 0,
      youtube: 0,
      privateCloud: 0,
    };
    for (const pluginId of installedPluginSourceIds) {
      counts[pluginId] = 0;
    }
    for (const track of tracks) {
      if (track.source === "subsonic" || track.source === "webdav") {
        counts.privateCloud = (counts.privateCloud ?? 0) + 1;
      } else if (track.source.startsWith("plugin:")) {
        const key = track.source as `plugin:${string}`;
        counts[key] = (counts[key] ?? 0) + 1;
      } else if (track.source in counts) {
        const key = track.source as SourceToggleOption;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return counts;
  }, [installedPluginSourceIds, tracks]);

  useEffect(() => {
    if (!toggleOptions.includes(sourceFilter)) {
      setSourceFilter("all");
    }
  }, [toggleOptions, sourceFilter]);

  const filteredTracks = useMemo(
    () =>
      sourceFilter === "all"
        ? tracks
        : sourceFilter === "privateCloud"
          ? tracks.filter((track) => track.source === "subsonic" || track.source === "webdav")
          : tracks.filter((track) => track.source === sourceFilter),
    [tracks, sourceFilter],
  );
  // 本地没有分页；QQ 没有 total，只能按“是否满页”判断。切到“全部”时
  // 任一源还有下一页就保留按钮，否则网易云翻完后 QQ 也会被一起藏掉。
  const effectiveMore =
    mode !== "tracks" && mode !== "lyrics"
      ? more || qqMore
      : sourceFilter === "local"
        ? false
        : sourceFilter === "qq"
          ? qqMore
          : sourceFilter === "bilibili"
            ? bilibiliMore
            : sourceFilter === "youtube"
              ? youtubeMore
              : sourceFilter === "netease"
                ? more
                : more || qqMore || bilibiliMore || youtubeMore;
  const localQueue = useMemo(
    () => tracks.filter((track) => track.source === "local"),
    [tracks],
  );
  const neteaseQueue = useMemo(
    () => tracks.filter((track) => track.source === "netease"),
    [tracks],
  );
  const qqQueue = useMemo(
    () => tracks.filter((track) => track.source === "qq"),
    [tracks],
  );
  const bilibiliQueue = useMemo(
    () => tracks.filter((track) => track.source === "bilibili"),
    [tracks],
  );
    const youtubeQueue = useMemo(
    () => tracks.filter((track) => track.source === "youtube"),
    [tracks],
  );
  const privateCloudQueue = useMemo(
    () => tracks.filter((track) => track.source === "subsonic" || track.source === "webdav"),
    [tracks],
  );
  const pluginQueues = useMemo(() => {
    const grouped = new Map<string, Track[]>();
    for (const track of tracks) {
      if (!track.source.startsWith("plugin:")) continue;
      const list = grouped.get(track.source) ?? [];
      list.push(track);
      grouped.set(track.source, list);
    }
    return grouped;
  }, [tracks]);
  const count =
    mode === "tracks" || mode === "lyrics"
      ? filteredTracks.length
      : mode === "artists"
        ? artists.length
        : mode === "playlists"
          ? playlists.length
          : mode === "users"
            ? users.length
            : albums.length;

  return (
    <section className="aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7">
      <header className="flex shrink-0 items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl" title={query}>
            {query}
          </h1>
        </div>
        <Search className="size-5 shrink-0 text-neutral-300" />
      </header>
      <div className="aria-page-header mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3 pb-3">
        <div
          role="tablist"
          aria-label="搜索类型"
          className="aria-segment flex flex-wrap items-center gap-1 rounded-full p-1"
        >
          {(
            [
              ["tracks", "歌曲", ListMusic],
              ["artists", "歌手", UserRound],
              ["playlists", "歌单", Cloud],
              ["users", "用户", UsersRound],
              ["albums", "专辑", Disc3],
              ["lyrics", "歌词", FileText],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={cn(
                "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium",
                mode === value && "is-active",
              )}
              onClick={() => onModeChange?.(value)}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-neutral-400">
          {loading
            ? "搜索中…"
            : total
              ? `已显示 ${count} 项 · 网易云共 ${total} 项`
              : `${count} 项结果`}
        </span>
      </div>
      {(mode === "tracks" || mode === "lyrics") && toggleOptions.length > 2 && (
        <div className="mt-4 min-w-0 shrink-0">
          <SourceToggle
            value={sourceFilter}
            onChange={setSourceFilter}
            options={toggleOptions}
            counts={sourceCounts}
            labels={sourceLabels}
            ariaLabel="搜索结果来源"
          />
        </div>
      )}
      <div
        role="tabpanel"
        className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto pr-1"
      >
        <DiscoveryError error={error} onRetry={onRetry} />
        {mode === "tracks" && qqError && sourceFilter !== "qq" && (
          <p className="mb-3 rounded-2xl bg-amber-50 px-4 py-2 text-xs text-amber-700">
            QQ音乐：{qqError}
          </p>
        )}
        {mode === "tracks" && bilibiliError && sourceFilter !== "bilibili" && (
          <p className="mb-3 rounded-2xl bg-amber-50 px-4 py-2 text-xs text-amber-700">
            B站：{bilibiliError}
          </p>
        )}
        {mode === "tracks" && youtubeError && sourceFilter !== "youtube" && (
          <p className="mb-3 rounded-2xl bg-amber-50 px-4 py-2 text-xs text-amber-700">
            YouTube：{youtubeError}
          </p>
        )}
        {(mode === "tracks" || mode === "lyrics") && (
          <div className="grid gap-2">
            {filteredTracks.map((track) => (
              <DiscoveryTrackRow
                key={track.id}
                track={track}
                queue={
                  track.source === "local"
                    ? localQueue
                    : track.source === "qq"
                      ? qqQueue
                      : track.source === "bilibili"
                        ? bilibiliQueue
                        : track.source === "youtube"
                          ? youtubeQueue
                          : track.source === "subsonic" || track.source === "webdav"
                            ? privateCloudQueue
                            : track.source.startsWith("plugin:")
                              ? (pluginQueues.get(track.source) ?? [track])
                              : neteaseQueue
                }
                onPickTrack={onPickTrack}
                showMatchedLyric={mode === "lyrics"}
              />
            ))}
          </div>
        )}
        {mode === "artists" && (
          <div className="grid gap-3 xl:grid-cols-3 2xl:grid-cols-4">
            {artists.map((artist) => (
              <ArtistCard
                key={artist.id}
                artist={artist}
                avatarUrl={
                  artist.avatarUrl ??
                  artistAvatarCache[artist.name.toLowerCase()] ??
                  null
                }
                onPick={onPickArtist}
              />
            ))}
          </div>
        )}
        {mode === "playlists" && (
          <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
            {playlists.map((playlist) => (
              <PlaylistDiscoveryCard
                key={playlist.id}
                playlist={playlist}
                onPick={onPickPlaylist}
              />
            ))}
          </div>
        )}
        {mode === "albums" && (
          <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
            {albums.map((album) => (
              <AlbumDiscoveryCard
                key={album.id}
                album={album}
                onPick={(selected) => onPickAlbum?.(selected)}
              />
            ))}
          </div>
        )}
        {mode === "users" && (
          <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
            {users.map((user) => (
              <button
                key={user.id}
                type="button"
                onClick={() => onPickUser?.(user)}
                className="flex min-w-0 items-center gap-3 rounded-2xl bg-white/55 p-4 text-left transition hover:bg-white"
              >
                <ArtistAvatar
                  name={user.nickname}
                  avatarUrl={user.avatarUrl}
                  className="size-16 rounded-full"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {user.nickname}
                  </span>
                  <span className="mt-1 block truncate text-xs text-neutral-500">
                    {user.signature || "暂无签名"}
                  </span>
                  <span className="mt-1.5 block text-xs text-neutral-400">
                    查看公开歌单
                    {user.playlistCount != null &&
                      ` · ${user.playlistCount} 个`}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        {!count && !error && (
          <EmptyState
            text={
              loading
                ? "正在查找相关结果。"
                : mode === "tracks" && sourceFilter !== "all" && tracks.length
                  ? "这个来源没有匹配结果，点其他来源图标或换个关键词试试。"
                  : "没有找到相关结果，换个关键词试试。"
            }
          />
        )}
        <DiscoveryLoadMore
          loading={loading && Boolean(count)}
          more={effectiveMore}
          onLoadMore={onLoadMore}
        />
      </div>
    </section>
  );
}

type ArtistDetailProps = {
  libraryOnly?: boolean;
  onExploreOnline?: (artistName: string) => void;
  artistDetail?: DiscoveryArtistDetail | null;
  artistAlbums?: ProviderAlbum[];
  detailLoading?: boolean;
  detailError?: string | null;
  albumsMore?: boolean;
  onRetryDetail?: () => void;
  onLoadMoreAlbums?: () => void;
  onPickAlbum?: (album: ProviderAlbum) => void;
  tracksLoading?: boolean;
  tracksError?: string | null;
  onRetryTracks?: () => void;
  onPlayNext?: (id: string) => void;
};

export function ArtistsSurface({
  artists,
  selectedArtist,
  tracks,
  artistAvatarCache,
  onPickArtist,
  onBack,
  onPickTrack,
  ...detailProps
}: {
  artists: ArtistSummary[];
  selectedArtist: ArtistSummary | null;
  tracks: Track[];
  artistAvatarCache: Record<string, string | null>;
  onPickArtist: (artist: ArtistSummary) => void;
  onBack: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
} & ArtistDetailProps) {
  const [artistQuery, setArtistQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | ArtistSourceChannel>("all");
  const [sortBy, setSortBy] = useState<"tracks" | "name">("tracks");
  const [showAllArtists, setShowAllArtists] = useState(false);

  const artistChannels = (artist: ArtistSummary): ArtistSourceChannel[] => {
    if (artist.sources?.length) return artist.sources;
    if (artist.source === "mixed") return ["local", "netease"];
    return [artist.source];
  };

  const sourceCounts = useMemo(() => {
    const counts: Record<"all" | ArtistSourceChannel, number> = {
      all: artists.length,
      local: 0,
      netease: 0,
      qq: 0,
      cloud: 0,
      privateCloud: 0,
      bilibili: 0,
      youtube: 0,
    };
    for (const artist of artists) {
      for (const ch of artistChannels(artist)) {
        counts[ch] += 1;
      }
    }
    return counts;
  }, [artists]);

  const filteredArtists = useMemo(() => {
    const q = artistQuery.trim().toLowerCase();
    const list = artists.filter((artist) => {
      if (sourceFilter !== "all" && !artistChannels(artist).includes(sourceFilter)) {
        return false;
      }
      if (!q) return true;
      return artist.name.toLowerCase().includes(q);
    });
    const sorted = [...list];
    if (sortBy === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    } else {
      sorted.sort((a, b) => (b.trackCount ?? 0) - (a.trackCount ?? 0) || a.name.localeCompare(b.name, "zh-CN"));
    }
    return sorted;
  }, [artists, artistQuery, sourceFilter, sortBy]);

  if (selectedArtist) {
    return (
      <ArtistDetailView
        key={selectedArtist.id}
        artist={selectedArtist}
        avatarUrl={
          selectedArtist.avatarUrl ??
          artistAvatarCache[selectedArtist.name.toLowerCase()] ??
          null
        }
        tracks={tracks}
        onBack={onBack}
        onPickTrack={onPickTrack}
        {...detailProps}
      />
    );
  }

  const visibleLimit = artistQuery.trim() || showAllArtists ? filteredArtists.length : 60;
  const visibleArtists = filteredArtists.slice(0, visibleLimit);
  const hasMoreArtists = filteredArtists.length > visibleArtists.length;

  return (
    <section className="aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7">
      <header className="aria-page-header flex shrink-0 flex-wrap items-end justify-between gap-4 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">歌手</h1>
          <p className="mt-1 text-xs text-neutral-500 tabular-nums">
            {artists.length} 位歌手
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={artistQuery}
            onChange={setArtistQuery}
            placeholder="筛选歌手…"
            ariaLabel="筛选歌手"
            clearAriaLabel="清空歌手筛选"
            size="sm"
            className="w-56"
          />
          <Button
            variant="glass"
            size="sm"
            onClick={() => setSortBy((current) => (current === "tracks" ? "name" : "tracks"))}
            title="切换排序方式"
          >
            <ArrowUpDown className="size-3.5" />
            {sortBy === "tracks" ? "按曲目数" : "按名称"}
          </Button>
        </div>
      </header>

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="aria-segment inline-flex flex-wrap items-center gap-1 rounded-full p-1">
          {(
            [
              ["all", "全部", sourceCounts.all, true],
              ["local", "本地", sourceCounts.local, true],
              ["netease", "网易云", sourceCounts.netease, true],
              ["qq", "QQ 音乐", sourceCounts.qq, true],
              ["cloud", "云盘", sourceCounts.cloud, false],
              ["privateCloud", "私有云", sourceCounts.privateCloud, false],
              ["bilibili", "B站", sourceCounts.bilibili, false],
              ["youtube", "YouTube", sourceCounts.youtube, false],
            ] as const
          )
            .filter(([id, _label, count, alwaysShow]) => alwaysShow || count > 0 || sourceFilter === id)
            .map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSourceFilter(id)}
                className={cn(
                  "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium tabular-nums",
                  sourceFilter === id && "is-active",
                )}
              >
                <SourceLogo
                  source={id === "all" ? "all" : artistChannelToLogoSource(id)}
                  className="size-3.5 shrink-0"
                />
                <span>{label}</span>
                <span className="opacity-65">{count}</span>
              </button>
            ))}
        </div>
        {artistQuery.trim() && (
          <span className="text-xs text-neutral-400 tabular-nums">
            匹配 {filteredArtists.length} 位歌手
          </span>
        )}
      </div>

      <div className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
        {visibleArtists.length > 0 ? (
          <>
            <div className="grid auto-rows-min grid-cols-2 gap-5 pt-1 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {visibleArtists.map((artist) => (
                <ArtistCard
                  key={artist.id}
                  artist={artist}
                  avatarUrl={
                    artist.avatarUrl ??
                    artistAvatarCache[artist.name.toLowerCase()] ??
                    null
                  }
                  onPick={onPickArtist}
                />
              ))}
            </div>
            {hasMoreArtists && (
              <div className="flex justify-center pt-5">
                <Button variant="glass" size="sm" onClick={() => setShowAllArtists(true)}>
                  显示全部（{filteredArtists.length} 位歌手）
                </Button>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            text={
              artists.length === 0
                ? "导入音乐或登录在线音源后会生成歌手页。"
                : sourceFilter !== "all" && !artistQuery.trim()
                  ? "该渠道暂无已收录歌手，扫描本地音乐、同步歌单或播放曲目后会自动归类。"
                  : "没有找到匹配的歌手，试试调整搜索词或音源筛选。"
            }
          />
        )}
      </div>
    </section>
  );
}

function ArtistDetailView({
  artist,
  avatarUrl,
  tracks,
  onBack,
  onPickTrack,
  libraryOnly = false,
  onExploreOnline,
  artistDetail = null,
  artistAlbums = [],
  detailLoading = false,
  detailError = null,
  albumsMore = false,
  onRetryDetail = () => {},
  onLoadMoreAlbums = () => {},
  onPickAlbum,
  tracksLoading = false,
  tracksError = null,
  onRetryTracks = () => {},
  onPlayNext,
}: {
  artist: ArtistSummary;
  avatarUrl: string | null;
  tracks: Track[];
  onBack: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
} & ArtistDetailProps) {
  const [tab, setTab] = useState<"tracks" | "albums" | "about">("tracks");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "netease" | "qq" | "local" | "cloud" | "privateCloud" | "bilibili" | "youtube"
  >("all");
  const [trackQuery, setTrackQuery] = useState("");

  const filteredByQuery = useMemo(() => {
    const q = trackQuery.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((track) =>
      `${track.title} ${track.album}`.toLowerCase().includes(q),
    );
  }, [tracks, trackQuery]);

  const localTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "local"),
    [filteredByQuery],
  );
  const neteaseTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "netease"),
    [filteredByQuery],
  );
  const qqTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "qq"),
    [filteredByQuery],
  );
  const cloudTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "cloud"),
    [filteredByQuery],
  );
  const privateCloudTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "subsonic" || track.source === "webdav"),
    [filteredByQuery],
  );
  const bilibiliTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "bilibili"),
    [filteredByQuery],
  );
  const youtubeTracks = useMemo(
    () => filteredByQuery.filter((track) => track.source === "youtube"),
    [filteredByQuery],
  );
  const playAllQueue =
    sourceFilter === "local"
      ? localTracks
      : sourceFilter === "netease"
        ? neteaseTracks
        : sourceFilter === "qq"
          ? qqTracks
          : sourceFilter === "cloud"
            ? cloudTracks
            : sourceFilter === "privateCloud"
              ? privateCloudTracks
              : sourceFilter === "bilibili"
                ? bilibiliTracks
                : sourceFilter === "youtube"
                  ? youtubeTracks
                  : filteredByQuery;

  const sections = artistDetail?.sections ?? [];
  const description = artistDetail?.description ?? "";
  const resolvedAvatar = avatarUrl || artistDetail?.artist.avatarUrl || null;
  const heroFallback =
    artist.fallbackCoverUrl ??
    tracks.find((track) => Boolean(track.coverUrl))?.coverUrl ??
    null;
  const displayTrackCount = libraryOnly
    ? tracks.length
    : artistDetail?.artist.trackCount || tracks.length || artist.trackCount || 0;
  const displayAlbumCount = libraryOnly
    ? new Set(tracks.map((track) => track.album).filter(Boolean)).size
    : artistDetail?.artist.albumCount ?? artist.albumCount ?? artistAlbums.length ?? 0;

  function handleShufflePlay() {
    if (!playAllQueue.length) return;
    const shuffled = [...playAllQueue];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    if (shuffled[0]) onPickTrack(shuffled[0].id, shuffled);
  }

  return (
    <section className="aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7">
      <div className="flex shrink-0 items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          返回歌手列表
        </Button>
        {libraryOnly && onExploreOnline && (
          <Button
            variant="glass"
            size="sm"
            onClick={() => onExploreOnline(artist.name)}
            title="前往搜索页查看该歌手全部在线专辑与曲目"
          >
            <Search className="size-3.5" />
            搜索全网作品
          </Button>
        )}
      </div>

      <header className="relative mt-2 flex shrink-0 flex-wrap items-end justify-between gap-5 overflow-hidden rounded-3xl px-2 py-5 sm:px-4">
        {(resolvedAvatar || heroFallback) && (
          <img
            src={resolvedAvatar ?? heroFallback ?? ""}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-[0.14] blur-3xl dark:opacity-[0.22]"
            style={{
              WebkitMaskImage: "linear-gradient(to bottom, #000 35%, transparent 100%)",
              maskImage: "linear-gradient(to bottom, #000 35%, transparent 100%)",
            }}
          />
        )}
        <div className="relative z-10 flex min-w-0 flex-1 items-center gap-5">
          <ArtistAvatar
            name={artist.name}
            avatarUrl={resolvedAvatar}
            fallbackUrl={heroFallback}
            className="canvas-art-card-cover size-28 shrink-0 rounded-full ring-1 ring-black/5 sm:size-32 dark:ring-white/10"
          />
          <div className="min-w-0">
            <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">
              {libraryOnly ? `${artistSourceLabel(artist.source)} · 我的曲库` : artistSourceLabel(artist.source)}
            </span>
            <h1
              className="mt-1.5 truncate text-3xl font-bold tracking-[-0.03em] leading-[1.12] sm:text-4xl"
              title={artist.name}
            >
              {artist.name}
            </h1>
            <p className="mt-2 text-xs text-neutral-500 tabular-nums">
              {libraryOnly
                ? `曲库收录 ${displayTrackCount} 首曲目 · ${displayAlbumCount} 张专辑`
                : `${displayTrackCount} 首曲目 · ${displayAlbumCount} 张专辑`}
            </p>
          </div>
        </div>

        <div className="relative z-10 flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            disabled={!playAllQueue.length}
            onClick={() =>
              playAllQueue[0] && onPickTrack(playAllQueue[0].id, playAllQueue)
            }
          >
            <Play className="size-3.5 fill-current" />
            播放全部
          </Button>
          <Button
            size="sm"
            variant="glass"
            disabled={playAllQueue.length < 2}
            onClick={handleShufflePlay}
          >
            <Shuffle className="size-3.5" />
            随机播放
          </Button>
        </div>
      </header>

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-transparent pb-2">
        <div role="tablist" aria-label="歌手内容" className="aria-segment inline-flex items-center gap-1 rounded-full p-1">
          {(
            libraryOnly
              ? ([["tracks", "已收录曲目"], ["about", "简介"]] as const)
              : ([["tracks", "曲目"], ["albums", "专辑"], ["about", "简介"]] as const)
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "aria-segment-item rounded-full px-4 py-1 text-xs font-medium",
                tab === value && "is-active",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "tracks" && (
          <SearchInput
            value={trackQuery}
            onChange={setTrackQuery}
            placeholder="筛选该歌手曲目…"
            ariaLabel="筛选该歌手曲目"
            clearAriaLabel="清空曲目筛选"
            size="sm"
            className="w-56"
          />
        )}
      </div>

      <div
        role="tabpanel"
        className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto pr-1"
      >
        {tab === "tracks" && (
          <>
            <DiscoveryError error={tracksError} onRetry={onRetryTracks} />
            {(neteaseTracks.length > 0 || qqTracks.length > 0 || localTracks.length > 0 || cloudTracks.length > 0 || privateCloudTracks.length > 0 || bilibiliTracks.length > 0 || youtubeTracks.length > 0) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="aria-segment inline-flex flex-wrap gap-1 rounded-full p-1">
                  {(
                    [
                      ["all", "全部", filteredByQuery.length],
                      ["local", "本地", localTracks.length],
                      ["netease", "网易云", neteaseTracks.length],
                      ["qq", "QQ 音乐", qqTracks.length],
                      ["cloud", "云盘", cloudTracks.length],
                      ["privateCloud", "私有云", privateCloudTracks.length],
                      ["bilibili", "B站", bilibiliTracks.length],
                      ["youtube", "YouTube", youtubeTracks.length],
                    ] as const
                  )
                    .filter(([value, _label, count]) => value === "all" || count > 0)
                    .map(([value, label, count]) => (
                      <button
                        type="button"
                        key={value}
                        onClick={() => setSourceFilter(value)}
                        className={cn(
                          "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium tabular-nums",
                          sourceFilter === value && "is-active",
                        )}
                      >
                        <SourceLogo
                          source={value === "all" ? "all" : value === "privateCloud" ? "subsonic" : value}
                          className="size-3.5 shrink-0"
                        />
                        <span>{label}</span>
                        <span className="opacity-65">{count}</span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {!libraryOnly && tracksLoading && filteredByQuery.length === 0 && (
              <p className="aria-flat-well rounded-xl px-4 py-4 text-xs text-neutral-400">
                正在加载歌手曲目…
              </p>
            )}

            {(sourceFilter === "all" || sourceFilter === "local") && localTracks.length > 0 && (
              <ArtistTrackGroup
                title="本地文件"
                icon={<SourceLogo source="local" className="size-4" />}
                tracks={localTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={false}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "cloud") && cloudTracks.length > 0 && (
              <ArtistTrackGroup
                title="云盘"
                icon={<SourceLogo source="cloud" className="size-4" />}
                tracks={cloudTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={false}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "privateCloud") && privateCloudTracks.length > 0 && (
              <ArtistTrackGroup
                title="私有云"
                icon={<SourceLogo source="subsonic" className="size-4" />}
                tracks={privateCloudTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={false}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "netease") && neteaseTracks.length > 0 && (
              <ArtistTrackGroup
                title={libraryOnly ? "网易云收录" : "网易云流媒体"}
                icon={<SourceLogo source="netease" className="size-4" />}
                tracks={neteaseTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={!libraryOnly && tracksLoading}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "qq") && qqTracks.length > 0 && (
              <ArtistTrackGroup
                title="QQ 音乐"
                icon={<SourceLogo source="qq" className="size-4" />}
                tracks={qqTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={!libraryOnly && tracksLoading}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "bilibili") && bilibiliTracks.length > 0 && (
              <ArtistTrackGroup
                title="B站"
                icon={<SourceLogo source="bilibili" className="size-4" />}
                tracks={bilibiliTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={!libraryOnly && tracksLoading}
              />
            )}
            {(sourceFilter === "all" || sourceFilter === "youtube") && youtubeTracks.length > 0 && (
              <ArtistTrackGroup
                title="YouTube"
                icon={<SourceLogo source="youtube" className="size-4" />}
                tracks={youtubeTracks}
                onPickTrack={onPickTrack}
                onPlayNext={onPlayNext}
                loading={!libraryOnly && tracksLoading}
              />
            )}

            {filteredByQuery.length === 0 && !tracksLoading && !tracksError && (
              <EmptyState
                text={
                  trackQuery.trim()
                    ? "没有找到匹配该关键字的曲目。"
                    : "暂未获取到该歌手的可播放曲目。"
                }
              />
            )}
          </>
        )}
        {tab === "albums" && (
          <>
            <DiscoveryError error={detailError} onRetry={onRetryDetail} />
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {artistAlbums.map((album) => (
                <button
                  key={album.id}
                  type="button"
                  onClick={() => onPickAlbum?.(album)}
                  className="aria-flat-tile group flex flex-col rounded-2xl p-3 text-left"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl">
                    <DiscoveryArtwork
                      src={album.coverUrl}
                      name={album.name}
                      className="size-full rounded-xl"
                      cacheSize={240}
                    />
                  </div>
                  <span className="mt-2.5 line-clamp-2 text-sm font-semibold leading-snug group-hover:text-[var(--accent)]">
                    {album.name}
                  </span>
                  <span className="mt-1 block truncate text-xs text-neutral-400 tabular-nums">
                    {album.publishTime ? new Date(album.publishTime).getFullYear() : "专辑"}
                    {album.trackCount != null ? ` · ${album.trackCount} 首` : ""}
                  </span>
                </button>
              ))}
            </div>
            {!artistAlbums.length && !detailError && (
              <EmptyState
                text={
                  detailLoading
                    ? "正在加载歌手专辑。"
                    : artist.providerId
                      ? "暂未找到该歌手的专辑。"
                      : "未匹配到线上歌手，暂时无法查看专辑。"
                }
              />
            )}
            <DiscoveryLoadMore
              loading={detailLoading}
              more={albumsMore}
              onLoadMore={onLoadMoreAlbums}
            />
          </>
        )}
        {tab === "about" && (
          <div className="max-w-3xl space-y-6 pb-4">
            <DiscoveryError error={detailError} onRetry={onRetryDetail} />
            {description && (
              <section className="aria-flat-well rounded-2xl p-5">
                <h2 className="text-sm font-semibold text-neutral-500">歌手简介</h2>
                <p className="mt-2.5 whitespace-pre-line text-sm leading-7 text-neutral-700 dark:text-neutral-200">
                  {description}
                </p>
              </section>
            )}
            {sections.map((section, index) => (
              <section
                key={`${section.title}-${index}`}
                className="aria-flat-well rounded-2xl p-5"
              >
                <h2 className="text-base font-semibold">{section.title}</h2>
                <p className="mt-2.5 whitespace-pre-line text-sm leading-7 text-neutral-600 dark:text-neutral-300">
                  {section.text}
                </p>
              </section>
            ))}
            {!description && !sections.length && !detailError && (
              <EmptyState
                text={detailLoading ? "正在加载歌手资料。" : "暂无歌手简介。"}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ArtistTrackGroup({
  title,
  icon,
  tracks,
  onPickTrack,
  onPlayNext,
  loading,
}: {
  title: string;
  icon: React.ReactNode;
  tracks: Track[];
  onPickTrack: (id: string, queue?: Track[]) => void;
  onPlayNext?: (id: string) => void;
  loading: boolean;
}) {
  return (
    <section className="mb-6">
      <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {icon}
        <span>{title}</span>
        <span className="font-normal text-neutral-400 tabular-nums">· {tracks.length} 首</span>
      </div>
      <div className="grid gap-1.5">
        {tracks.map((track, index) => (
          <DiscoveryTrackRow
            key={track.id}
            index={index}
            track={track}
            queue={tracks}
            onPickTrack={onPickTrack}
            onPlayNext={onPlayNext}
          />
        ))}
      </div>
      {!tracks.length && loading && (
        <p className="aria-flat-well rounded-xl px-4 py-4 text-xs text-neutral-400">
          正在加载歌曲…
        </p>
      )}
    </section>
  );
}

function ArtistCard({
  artist,
  avatarUrl,
  onPick,
}: {
  artist: ArtistSummary;
  avatarUrl: string | null;
  onPick: (artist: ArtistSummary) => void;
}) {
  const logos = (artist.sources?.length ? artist.sources : [artist.source]).slice(0, 3);
  return (
    <button
      type="button"
      className="canvas-art-card group flex min-w-0 flex-col items-center p-2 text-center"
      onClick={() =>
        onPick({ ...artist, avatarUrl: artist.avatarUrl ?? avatarUrl })
      }
    >
      <ArtistAvatar
        name={artist.name}
        avatarUrl={avatarUrl}
        fallbackUrl={artist.fallbackCoverUrl ?? null}
        className="canvas-art-card-cover size-24 rounded-full ring-1 ring-black/5 sm:size-28 dark:ring-white/10"
      />
      <span className="mt-3 block w-full truncate text-sm font-semibold group-hover:text-[var(--accent)]">
        {artist.name}
      </span>
      <span className="mt-1 inline-flex w-full items-center justify-center gap-1.5 truncate text-xs text-neutral-500 tabular-nums">
        <span className="inline-flex shrink-0 items-center gap-0.5">
          {logos.map((ch) => (
            <SourceLogo
              key={ch}
              source={artistChannelToLogoSource(ch)}
              className="size-3.5 shrink-0"
            />
          ))}
        </span>
        <span className="truncate">
          {artistSourceLabel(artist.source)} · {artist.trackCount || 0} 首
        </span>
      </span>
    </button>
  );
}
