import { useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "@/data/music";
import type { ArtistSummary } from "@/lib/artists";
import type { ProviderAlbum, ProviderPlaylist, ProviderUser } from "@/lib/api";
import {
  artistProviderSource,
  createLocalArtistSummaries,
  mergeArtists,
  providerArtistToUiArtist,
} from "@/lib/artists";
import { api } from "@/lib/api";
import {
  memoryLimits,
  trimRecordCache,
  trimStringSet,
} from "@/lib/memoryCache";
import {
  mergeTracks,
  splitArtistNames,
  trimTrackCache,
} from "@/lib/playerPresentation";
import { providerTrackToUiTrack } from "@/lib/trackMappers";
import { createLocalTrackSearchIndex, searchLocalTrackIndex } from "@/lib/localSearch";

export type SearchBundle = {
  localTracks: Track[];
  neteaseTracks: Track[];
  qqTracks: Track[];
  bilibiliTracks: Track[];
  youtubeTracks: Track[];
  privateCloudTracks: Track[];
  pluginTracks: Track[];
  artists: ArtistSummary[];
  playlists: ProviderPlaylist[];
  users: ProviderUser[];
  albums: ProviderAlbum[];
};

export type DiscoverySearchMode =
  "tracks" | "artists" | "playlists" | "users" | "albums" | "lyrics";
const emptySearchBundle: SearchBundle = {
  localTracks: [],
  neteaseTracks: [],
  qqTracks: [],
  bilibiliTracks: [],
  youtubeTracks: [],
  privateCloudTracks: [],
  pluginTracks: [],
  artists: [],
  playlists: [],
  users: [],
  albums: [],
};
const searchPageSize = 24;

// Owns search + artist discovery: debounced library/stream search, artist
// drill-down with remote track merging, and artist avatar lookups.
export function useDiscovery(options: {
  query: string;
  suggestionQuery?: string;
  localTracks: Track[];
  localSearchSignature: string;
  allTracks: Track[];
  artistSummaries: ArtistSummary[];
  artistDetailScope?: "library" | "online";
  onMergeNeteaseTracks: (updater: (current: Track[]) => Track[]) => void;
  onMergeQqTracks: (updater: (current: Track[]) => Track[]) => void;
  onMergeBilibiliTracks?: (updater: (current: Track[]) => Track[]) => void;
  onMergeYoutubeTracks?: (updater: (current: Track[]) => Track[]) => void;
  onMergePrivateCloudTracks?: (updater: (current: Track[]) => Track[]) => void;
  onMergePluginTracks?: (updater: (current: Track[]) => Track[]) => void;
}) {
  const [searchBundle, setSearchBundle] =
    useState<SearchBundle>(emptySearchBundle);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchMode, setSearchMode] = useState<DiscoverySearchMode>("tracks");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchQqError, setSearchQqError] = useState<string | null>(null);
  const [searchBilibiliError, setSearchBilibiliError] = useState<string | null>(null);
  const [searchYoutubeError, setSearchYoutubeError] = useState<string | null>(null);
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchMore, setSearchMore] = useState(false);
  const [searchQqMore, setSearchQqMore] = useState(false);
  const [searchBilibiliMore, setSearchBilibiliMore] = useState(false);
  const [searchYoutubeMore, setSearchYoutubeMore] = useState(false);
  const [searchRevision, setSearchRevision] = useState(0);
  const searchRequestRef = useRef(0);
  const searchOffsetRef = useRef(0);
  const qqSearchOffsetRef = useRef(0);
  const bilibiliSearchOffsetRef = useRef(0);
  const youtubeSearchOffsetRef = useRef(0);
  const searchLoadingRef = useRef(false);
  const [selectedArtist, setSelectedArtist] = useState<ArtistSummary | null>(
    null,
  );
  const [artistTracks, setArtistTracks] = useState<Track[]>([]);
  const [artistTracksLoading, setArtistTracksLoading] = useState(false);
  const [artistTracksError, setArtistTracksError] = useState<string | null>(
    null,
  );
  const [artistTracksRevision, setArtistTracksRevision] = useState(0);
  const [artistAvatarCache, setArtistAvatarCache] = useState<
    Record<string, string | null>
  >({});
  const [avatarBatchTick, setAvatarBatchTick] = useState(0);
  const artistRequestRef = useRef<Set<string>>(new Set());
  const artistAvatarLookupRef = useRef<Set<string>>(new Set());
  const artistAvatarCacheRef = useRef<Record<string, string | null>>({});
  const localTracksRef = useRef<Track[]>([]);
  const artistRemoteTracksCacheRef = useRef<Map<string, Track[]>>(new Map());
  const artistLookupCacheRef = useRef<Map<string, ArtistSummary | null>>(
    new Map(),
  );
  const selectedArtistIdRef = useRef<string | null>(null);
  // Local artist summaries are independent of the current query. Build them
  // once per library update instead of rebuilding the full index for every
  // debounced artist search.
  const localArtistSummaries = useMemo(
    () => createLocalArtistSummaries(options.localTracks),
    // Artist search only depends on fields included in this signature. This
    // keeps lyric/cover/bitrate updates from rebuilding the index.
    [options.localSearchSignature],
  );
  const localSearchIndex = useMemo(
    () => createLocalTrackSearchIndex(options.localTracks),
    [options.localSearchSignature],
  );

  // Source switches from settings: a disabled or uninstalled source must not
  // receive requests, so fused search skips it instead of surfacing errors.
  const [sourceSwitches, setSourceSwitches] = useState<Record<string, boolean>>({});
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const pluginSourceIds = useMemo(
    () =>
      Object.entries(sourceSwitches)
        .filter(([id, enabled]) => enabled && id.startsWith("plugin:"))
        .map(([id]) => id),
    [sourceSwitches],
  );
  useEffect(() => {
    let alive = true;
    const loadSources = () => {
      void api
        .listSources()
        .then((result) => {
          if (!alive) return;
          const next: Record<string, boolean> = {};
          for (const source of result.sources) next[source.id] = source.enabled !== false;
          setSourceSwitches(next);
          setSourcesLoaded(true);
        })
        .catch(() => {
          if (alive) setSourcesLoaded(true);
        });
    };
    loadSources();
    window.addEventListener("aria-sources-changed", loadSources);
    return () => {
      alive = false;
      window.removeEventListener("aria-sources-changed", loadSources);
    };
  }, []);
  const isSourceEnabled = (id: string) => Boolean(sourcesLoaded && sourceSwitches[id] === true);

  useEffect(() => {
    selectedArtistIdRef.current = selectedArtist?.id ?? null;
  }, [selectedArtist]);

  useEffect(() => {
    localTracksRef.current = options.localTracks;
  }, [options.localTracks]);

  useEffect(() => {
    const text = options.query.trim();
    const requestId = ++searchRequestRef.current;
    searchOffsetRef.current = 0;
    qqSearchOffsetRef.current = 0;
    bilibiliSearchOffsetRef.current = 0;
    youtubeSearchOffsetRef.current = 0;
    setSearchError(null);
    setSearchQqError(null);
    setSearchBilibiliError(null);
    setSearchYoutubeError(null);
    setSearchTotal(0);
    setSearchMore(false);
    setSearchQqMore(false);
    setSearchBilibiliMore(false);
    setSearchYoutubeMore(false);
    const normalizedText = text.toLowerCase();
    const localMatches =
      searchMode === "tracks" && text
        ? searchLocalTrackIndex(localTracksRef.current, localSearchIndex, text)
        : [];
    const localArtists =
      searchMode === "artists" && text
        ? localArtistSummaries
            .filter((artist) => artist.name.toLowerCase().includes(normalizedText))
            .slice(0, 24)
        : [];
    setSearchBundle({
      ...emptySearchBundle,
      localTracks: localMatches,
      artists: localArtists,
    });    setSearchLoading(Boolean(text));
    searchLoadingRef.current = Boolean(text);
    if (!text) return;

    const timer = window.setTimeout(() => {
      // "全部"搜索并行请求各源：单源失败只留在该源的错误通道里，
      // 不清空其它源的结果。网易云仍是主结果通道。
      const neteaseSearch = (isSourceEnabled("netease")
        ? api.searchNetease(text, searchMode, searchPageSize)
        : Promise.resolve(null))
        .then((result) => {
          if (!result || requestId !== searchRequestRef.current) return;
          const remoteTracks = result.tracks.map((track, index) =>
            providerTrackToUiTrack(track, index),
          );
          options.onMergeNeteaseTracks((current) =>
            trimTrackCache([...current, ...remoteTracks]),
          );
          const unique = <T extends { id: string }>(items: T[]) => [
            ...new Map(items.map((item) => [item.id, item])).values(),
          ];
          setSearchBundle((current) => ({
            ...current,
            localTracks: localMatches,
            neteaseTracks: remoteTracks,
            artists: mergeArtists([
              ...current.artists,
              ...localArtists,
              ...result.artists.map(providerArtistToUiArtist),
            ]),
            playlists: unique([...current.playlists, ...result.playlists]),
            users: unique([...current.users, ...result.users]),
            albums: unique([...current.albums, ...result.albums]),
          }));
          const count =
            result.tracks.length +
            result.artists.length +
            result.playlists.length +
            result.users.length +
            result.albums.length;
          searchOffsetRef.current = searchPageSize;
          setSearchTotal(result.total);
          setSearchMore(count > 0 && searchPageSize < result.total);
        })
        .catch((error) => {
          if (requestId === searchRequestRef.current)
            setSearchError(
              error instanceof Error
                ? error.message
                : "搜索暂时不可用，请重试。",
            );
        });
      const qqSearchMode =
        searchMode === "tracks" || searchMode === "artists" || searchMode === "playlists" || searchMode === "albums"
          ? searchMode
          : null;
      const qqSearch =
        qqSearchMode && isSourceEnabled("qq")
          ? api
              .searchSource("qq", text, qqSearchMode, searchPageSize)
              .then((result) => {
                if (requestId !== searchRequestRef.current) return;
                setSearchQqError(null);
                const unique = <T extends { id: string }>(items: T[]) => [
                  ...new Map(items.map((item) => [item.id, item])).values(),
                ];
                const itemCount =
                  qqSearchMode === "artists"
                    ? result.artists.length
                    : qqSearchMode === "playlists"
                      ? result.playlists.length
                      : qqSearchMode === "albums"
                        ? (result.albums ?? []).length
                        : result.tracks.length;
                qqSearchOffsetRef.current = searchPageSize;
                setSearchQqMore(itemCount >= searchPageSize);
                if (qqSearchMode === "tracks") {
                  const qqUiTracks = result.tracks.map((track, index) =>
                    providerTrackToUiTrack(track, index),
                  );
                  // Search results must also reach the app-level track pools so
                  // choosing a QQ row resolves an active track (qq: ids are not
                  // in allTracks otherwise) and survives queue re-resolution.
                  options.onMergeQqTracks((current) =>
                    trimTrackCache([...current, ...qqUiTracks]),
                  );
                  setSearchBundle((current) => ({
                    ...current,
                    qqTracks: qqUiTracks,
                  }));
                } else if (qqSearchMode === "artists") {
                  setSearchBundle((current) => ({
                    ...current,
                    artists: mergeArtists([
                      ...current.artists,
                      ...result.artists.map(providerArtistToUiArtist),
                    ]),
                  }));
                } else if (qqSearchMode === "playlists") {
                  setSearchBundle((current) => ({
                    ...current,
                    playlists: unique([...current.playlists, ...result.playlists]),
                  }));
                } else {
                  setSearchBundle((current) => ({
                    ...current,
                    albums: unique([...current.albums, ...(result.albums ?? [])]),
                  }));
                }
              })
              .catch((error) => {
                if (requestId === searchRequestRef.current)
                  setSearchQqError(
                    error instanceof Error
                      ? error.message
                      : "QQ音乐搜索暂不可用。",
                  );
              })
          : Promise.resolve();
      const bilibiliSearch =
        searchMode === "tracks" && isSourceEnabled("bilibili")
          ? api
              .searchSource("bilibili", text, "tracks", searchPageSize)
              .then((result) => {
                if (requestId !== searchRequestRef.current) return;
                setSearchBilibiliError(null);
                const uiTracks = result.tracks.map((track, index) =>
                  providerTrackToUiTrack(track, index),
                );
                bilibiliSearchOffsetRef.current = searchPageSize;
                setSearchBilibiliMore(result.tracks.length >= searchPageSize);
                options.onMergeBilibiliTracks?.((current) =>
                  trimTrackCache([...current, ...uiTracks]),
                );
                setSearchBundle((current) => ({
                  ...current,
                  bilibiliTracks: uiTracks,
                }));
              })
              .catch((error) => {
                if (requestId === searchRequestRef.current)
                  setSearchBilibiliError(
                    error instanceof Error ? error.message : "B站搜索暂不可用。",
                  );
              })
          : Promise.resolve();
      // YouTube 搜索与B站同构：一次性小页 + continuation 翻页，全部结果
      // 并入应用级曲目池（youtube: 前缀天然隔离）。
      const youtubeSearch =
        searchMode === "tracks" && isSourceEnabled("youtube")
          ? api
              .searchSource("youtube", text, "tracks", searchPageSize)
              .then((result) => {
                if (requestId !== searchRequestRef.current) return;
                setSearchYoutubeError(null);
                const uiTracks = result.tracks.map((track, index) =>
                  providerTrackToUiTrack(track, index),
                );
                youtubeSearchOffsetRef.current = searchPageSize;
                setSearchYoutubeMore(result.tracks.length >= searchPageSize);
                options.onMergeYoutubeTracks?.((current) =>
                  trimTrackCache([...current, ...uiTracks]),
                );
                setSearchBundle((current) => ({
                  ...current,
                  youtubeTracks: uiTracks,
                }));
              })
              .catch((error) => {
                if (requestId === searchRequestRef.current)
                  setSearchYoutubeError(
                    error instanceof Error ? error.message : "YouTube 搜索暂不可用；无法访问时可尝试在设置里配置代理端口。",
                  );
              })
          : Promise.resolve();
      const privateCloudSearch =
        searchMode === "tracks" && sourcesLoaded
          ? Promise.allSettled([
              sourceSwitches.subsonic === false ? Promise.resolve(null) : api.searchSource("subsonic", text, "tracks", searchPageSize),
              sourceSwitches.webdav === false ? Promise.resolve(null) : api.searchSource("webdav", text, "tracks", searchPageSize),
            ]).then((results) => {
              if (requestId !== searchRequestRef.current) return;
              const combined: Track[] = [];
              for (const res of results) {
                if (res.status === "fulfilled" && res.value) {
                  combined.push(...res.value.tracks.map((track, idx) => providerTrackToUiTrack(track, idx)));
                }
              }
              if (!combined.length) return;
              options.onMergePrivateCloudTracks?.((current) =>
                trimTrackCache([...current, ...combined]),
              );
              setSearchBundle((current) => ({
                ...current,
                privateCloudTracks: combined,
              }));
            })
          : Promise.resolve();
      const pluginSearch =
        searchMode === "tracks" && sourcesLoaded && pluginSourceIds.length > 0
          ? Promise.allSettled(
              pluginSourceIds.map((pluginSourceId) =>
                api.searchSource(pluginSourceId, text, "tracks", searchPageSize),
              ),
            ).then((results) => {
              if (requestId !== searchRequestRef.current) return;
              const combined: Track[] = [];
              for (const res of results) {
                if (res.status === "fulfilled" && res.value) {
                  combined.push(
                    ...res.value.tracks.map((track, idx) => providerTrackToUiTrack(track, idx)),
                  );
                }
              }
              if (!combined.length) return;
              options.onMergePluginTracks?.((current) => trimTrackCache([...current, ...combined]));
              setSearchBundle((current) => ({
                ...current,
                pluginTracks: combined,
              }));
            })
          : Promise.resolve();
      Promise.allSettled([neteaseSearch, qqSearch, bilibiliSearch, youtubeSearch, privateCloudSearch, pluginSearch]).finally(() => {
        if (requestId === searchRequestRef.current) {
          setSearchLoading(false);
          searchLoadingRef.current = false;
        }
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      searchRequestRef.current += 1;
    };
  }, [localArtistSummaries, localSearchIndex, options.localSearchSignature, options.query, pluginSourceIds, searchMode, searchRevision, sourcesLoaded, sourceSwitches]);

  const activeSuggestionQuery = options.suggestionQuery ?? options.query;
  useEffect(() => {
    const text = activeSuggestionQuery.trim();
    setSearchSuggestions([]);
    if (!text || !sourcesLoaded || sourceSwitches.netease !== true) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .getNeteaseSearchSuggestions(text)
        .then((result) => {
          if (!cancelled) setSearchSuggestions(result.suggestions.slice(0, 8));
        })
        .catch(() => {
          /* Suggestions never block the actual search. */
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeSuggestionQuery, sourcesLoaded, sourceSwitches.netease]);

  async function loadMoreSearch() {
    // “加载更多”必须同时推进两个在线源。只翻网易云会让 QQ 搜索看起来
    // 永远停在第一页——用户点多少次都看不到新歌。
    const qqSearchMode =
      searchMode === "tracks" || searchMode === "artists" || searchMode === "playlists" || searchMode === "albums"
        ? searchMode
        : null;
    const shouldLoadNetease = Boolean(searchMore && isSourceEnabled("netease"));
    const shouldLoadQq = Boolean(searchQqMore && qqSearchMode && isSourceEnabled("qq"));
    const shouldLoadBilibili = Boolean(
      searchMode === "tracks" && searchBilibiliMore && isSourceEnabled("bilibili"),
    );
    const shouldLoadYoutube = Boolean(
      searchMode === "tracks" && searchYoutubeMore && isSourceEnabled("youtube"),
    );
    if ((!shouldLoadNetease && !shouldLoadQq && !shouldLoadBilibili && !shouldLoadYoutube) || searchLoadingRef.current) return;

    const requestId = searchRequestRef.current;
    const neteaseOffset = searchOffsetRef.current;
    const qqOffset = qqSearchOffsetRef.current;
    const bilibiliOffset = bilibiliSearchOffsetRef.current;
    const youtubeOffset = youtubeSearchOffsetRef.current;
    searchLoadingRef.current = true;
    setSearchLoading(true);

    const tasks: Array<Promise<void>> = [];

    if (shouldLoadNetease) {
      setSearchError(null);
      tasks.push(
        api
          .searchNetease(
            options.query.trim(),
            searchMode,
            searchPageSize,
            neteaseOffset,
          )
          .then((result) => {
            if (requestId !== searchRequestRef.current) return;
            const remoteTracks = result.tracks.map((track, index) =>
              providerTrackToUiTrack(track, index),
            );
            options.onMergeNeteaseTracks((current) =>
              trimTrackCache([...current, ...remoteTracks]),
            );
            const unique = <T extends { id: string }>(items: T[]) => [
              ...new Map(items.map((item) => [item.id, item])).values(),
            ];
            setSearchBundle((current) => ({
              ...current,
              neteaseTracks: mergeTracks([...current.neteaseTracks, ...remoteTracks]),
              artists: mergeArtists([
                ...current.artists,
                ...result.artists.map(providerArtistToUiArtist),
              ]),
              playlists: unique([...current.playlists, ...result.playlists]),
              users: unique([...current.users, ...result.users]),
              albums: unique([...current.albums, ...result.albums]),
            }));
            const next = neteaseOffset + searchPageSize;
            const count =
              result.tracks.length +
              result.artists.length +
              result.playlists.length +
              result.users.length +
              result.albums.length;
            searchOffsetRef.current = next;
            setSearchTotal(result.total);
            setSearchMore(count > 0 && next < result.total);
          })
          .catch((error) => {
            if (requestId === searchRequestRef.current)
              setSearchError(
                error instanceof Error ? error.message : "加载更多失败，请重试。",
              );
          }),
      );
    }

    if (shouldLoadQq && qqSearchMode) {
      setSearchQqError(null);
      tasks.push(
        api
          .searchSource("qq", options.query.trim(), qqSearchMode, searchPageSize, qqOffset)
          .then((result) => {
            if (requestId !== searchRequestRef.current) return;
            const unique = <T extends { id: string }>(items: T[]) => [
              ...new Map(items.map((item) => [item.id, item])).values(),
            ];
            const itemCount =
              qqSearchMode === "artists"
                ? result.artists.length
                : qqSearchMode === "playlists"
                  ? result.playlists.length
                  : qqSearchMode === "albums"
                    ? (result.albums ?? []).length
                    : result.tracks.length;
            qqSearchOffsetRef.current = qqOffset + searchPageSize;
            setSearchQqMore(itemCount >= searchPageSize);
            if (qqSearchMode === "tracks") {
              const qqUiTracks = result.tracks.map((track, index) =>
                providerTrackToUiTrack(track, qqOffset + index),
              );
              options.onMergeQqTracks((current) =>
                trimTrackCache([...current, ...qqUiTracks]),
              );
              setSearchBundle((current) => ({
                ...current,
                qqTracks: mergeTracks([...current.qqTracks, ...qqUiTracks]),
              }));
            } else if (qqSearchMode === "artists") {
              setSearchBundle((current) => ({
                ...current,
                artists: mergeArtists([
                  ...current.artists,
                  ...result.artists.map(providerArtistToUiArtist),
                ]),
              }));
            } else if (qqSearchMode === "playlists") {
              setSearchBundle((current) => ({
                ...current,
                playlists: unique([...current.playlists, ...result.playlists]),
              }));
            } else {
              setSearchBundle((current) => ({
                ...current,
                albums: unique([...current.albums, ...(result.albums ?? [])]),
              }));
            }
          })
          .catch((error) => {
            if (requestId === searchRequestRef.current)
              setSearchQqError(
                error instanceof Error ? error.message : "QQ音乐加载更多失败，请重试。",
              );
          }),
      );
    }

    if (shouldLoadBilibili) {
      setSearchBilibiliError(null);
      tasks.push(
        api
          .searchSource("bilibili", options.query.trim(), "tracks", searchPageSize, bilibiliOffset)
          .then((result) => {
            if (requestId !== searchRequestRef.current) return;
            const tracks = result.tracks.map((track, index) =>
              providerTrackToUiTrack(track, bilibiliOffset + index),
            );
            bilibiliSearchOffsetRef.current = bilibiliOffset + searchPageSize;
            setSearchBilibiliMore(result.tracks.length >= searchPageSize);
            options.onMergeBilibiliTracks?.((current) =>
              trimTrackCache([...current, ...tracks]),
            );
            setSearchBundle((current) => ({
              ...current,
              bilibiliTracks: mergeTracks([...current.bilibiliTracks, ...tracks]),
            }));
          })
          .catch((error) => {
            if (requestId === searchRequestRef.current)
              setSearchBilibiliError(
                error instanceof Error ? error.message : "B站加载更多失败，请重试。",
              );
          }),
      );
    }

    if (shouldLoadYoutube) {
      setSearchYoutubeError(null);
      tasks.push(
        api
          .searchSource("youtube", options.query.trim(), "tracks", searchPageSize, youtubeOffset)
          .then((result) => {
            if (requestId !== searchRequestRef.current) return;
            const tracks = result.tracks.map((track, index) =>
              providerTrackToUiTrack(track, youtubeOffset + index),
            );
            youtubeSearchOffsetRef.current = youtubeOffset + searchPageSize;
            setSearchYoutubeMore(result.tracks.length >= searchPageSize);
            options.onMergeYoutubeTracks?.((current) =>
              trimTrackCache([...current, ...tracks]),
            );
            setSearchBundle((current) => ({
              ...current,
              youtubeTracks: mergeTracks([...current.youtubeTracks, ...tracks]),
            }));
          })
          .catch((error) => {
            if (requestId === searchRequestRef.current)
              setSearchYoutubeError(
                error instanceof Error ? error.message : "YouTube 加载更多失败，请重试。",
              );
          }),
      );
    }

    try {
      await Promise.allSettled(tasks);
    } finally {
      if (requestId === searchRequestRef.current) {
        setSearchLoading(false);
        searchLoadingRef.current = false;
      }
    }
  }

  useEffect(() => {
    if (!selectedArtist) {
      setArtistTracks([]);
      setArtistTracksLoading(false);
      setArtistTracksError(null);
      return;
    }

    const artistId = selectedArtist.id;
    const artistName = selectedArtist.name;
    const nameKey = artistName.toLowerCase();
    // Include every already-known track for this artist across all user sources
    // (local, cloud, privateCloud, NetEase, QQ, Bilibili, YouTube).
    const knownArtistTracks = options.allTracks.filter((track) =>
      splitArtistNames(track.artist).some(
        (name) => name.toLowerCase() === nameKey,
      ),
    );
    if (options.artistDetailScope === "library") {
      setArtistTracks(knownArtistTracks);
      setArtistTracksLoading(false);
      setArtistTracksError(null);
      return;
    }

    const cachedRemoteTracks =
      artistRemoteTracksCacheRef.current.get(artistId) ?? [];
    setArtistTracks(mergeTracks([...cachedRemoteTracks, ...knownArtistTracks]));

    const cacheAndApplyRemoteTracks = (remoteTracks: Track[]) => {
      artistRemoteTracksCacheRef.current.delete(artistId);
      artistRemoteTracksCacheRef.current.set(artistId, remoteTracks);
      while (artistRemoteTracksCacheRef.current.size > 8) {
        const oldest = artistRemoteTracksCacheRef.current.keys().next().value;
        if (oldest === undefined) break;
        artistRemoteTracksCacheRef.current.delete(oldest);
      }
      if (selectedArtistIdRef.current === artistId) {
        setArtistTracks(mergeTracks([...remoteTracks, ...knownArtistTracks]));
        setArtistTracksLoading(false);
      }
    };

    const mergeIntoSourcePool = (
      sourceId: "netease" | "qq" | "bilibili" | "youtube",
      tracksToMerge: Track[],
    ) => {
      if (!tracksToMerge.length) return;
      if (sourceId === "netease") {
        options.onMergeNeteaseTracks((current) => trimTrackCache([...current, ...tracksToMerge]));
      } else if (sourceId === "qq") {
        options.onMergeQqTracks((current) => trimTrackCache([...current, ...tracksToMerge]));
      } else if (sourceId === "bilibili") {
        options.onMergeBilibiliTracks?.((current) => trimTrackCache([...current, ...tracksToMerge]));
      } else if (sourceId === "youtube") {
        options.onMergeYoutubeTracks?.((current) => trimTrackCache([...current, ...tracksToMerge]));
      }
    };

    const searchByArtistName = async (sourceId: "qq" | "bilibili" | "youtube") => {
      const page = await api.searchSource(sourceId, artistName, "tracks", 30, 0);
      const mapped = (page.tracks ?? []).map((track, index) => providerTrackToUiTrack(track, index));
      const matched = mapped.filter(
        (track) =>
          splitArtistNames(track.artist).some((n) => n.toLowerCase() === nameKey) ||
          track.artist.toLowerCase().includes(nameKey),
      );
      return matched.length ? matched : mapped;
    };

    const providerId = selectedArtist.providerId;
    if (providerId) {
      const artistSource = artistProviderSource(selectedArtist);
      if (!isSourceEnabled(artistSource)) {
        setArtistTracksLoading(false);
        return;
      }
      const requestKey = `tracks:${artistSource}:${providerId}`;
      if (
        !artistRemoteTracksCacheRef.current.has(artistId) &&
        !artistRequestRef.current.has(requestKey)
      ) {
        setArtistTracksLoading(true);
        setArtistTracksError(null);
        artistRequestRef.current.add(requestKey);
        trimStringSet(artistRequestRef, memoryLimits.artistRequest);
        (artistSource === "qq"
          ? api
              .getSourceArtistTracks("qq", providerId, 60, 0)
              .then(async (result) => {
                const direct = result.tracks.map((track, index) => providerTrackToUiTrack(track, index));
                if (direct.length > 0) return direct;
                return searchByArtistName("qq").catch(() => direct);
              })
              .catch(async (error) => {
                const fallback = await searchByArtistName("qq").catch(() => []);
                if (fallback.length > 0) return fallback;
                throw error;
              })
          : api
              .getNeteaseArtistTracks(providerId)
              .then((result) =>
                result.tracks.map((track, index) => providerTrackToUiTrack(track, index)),
              ))
          .then((remoteTracks) => {
            artistRequestRef.current.delete(requestKey);
            mergeIntoSourcePool(artistSource, remoteTracks);
            cacheAndApplyRemoteTracks(remoteTracks);
          })
          .catch((error) => {
            artistRequestRef.current.delete(requestKey);
            if (selectedArtistIdRef.current === artistId) {
              setArtistTracksLoading(false);
              if (!knownArtistTracks.length) {
                setArtistTracksError(
                  error instanceof Error
                    ? error.message
                    : "歌曲加载失败，请重试。",
                );
              }
            }
          });
      } else if (artistRemoteTracksCacheRef.current.has(artistId)) {
        setArtistTracksLoading(false);
        setArtistTracksError(null);
      } else {
        setArtistTracksLoading(true);
      }
    } else if (
      selectedArtist.source === "qq" ||
      selectedArtist.source === "bilibili" ||
      selectedArtist.source === "youtube"
    ) {
      const sourceId = selectedArtist.source;
      if (!isSourceEnabled(sourceId)) {
        setArtistTracksLoading(false);
        return;
      }
      const requestKey = `tracks:${sourceId}:name:${nameKey}`;
      if (
        !artistRemoteTracksCacheRef.current.has(artistId) &&
        !artistRequestRef.current.has(requestKey)
      ) {
        setArtistTracksLoading(true);
        setArtistTracksError(null);
        artistRequestRef.current.add(requestKey);
        trimStringSet(artistRequestRef, memoryLimits.artistRequest);
        searchByArtistName(sourceId)
          .then((remoteTracks) => {
            artistRequestRef.current.delete(requestKey);
            mergeIntoSourcePool(sourceId, remoteTracks);
            cacheAndApplyRemoteTracks(remoteTracks);
          })
          .catch((error) => {
            artistRequestRef.current.delete(requestKey);
            if (selectedArtistIdRef.current === artistId) {
              setArtistTracksLoading(false);
              if (!knownArtistTracks.length) {
                setArtistTracksError(
                  error instanceof Error
                    ? error.message
                    : "歌曲加载失败，请重试。",
                );
              }
            }
          });
      } else if (artistRemoteTracksCacheRef.current.has(artistId)) {
        setArtistTracksLoading(false);
        setArtistTracksError(null);
      } else {
        setArtistTracksLoading(true);
      }
    } else {
      // Resolve the streaming provider id for local-only artist cards; this
      // used to be gated on a missing avatar, so a cached avatar (or a null
      // lookup) permanently blocked the artist's streaming track list.
      const requestKey = `lookup:${nameKey}`;
      const applyArtist = (remoteArtist: ArtistSummary | null) => {
        if (!remoteArtist) {
          if (selectedArtistIdRef.current === artistId)
            setArtistTracksLoading(false);
          return;
        }
        setArtistAvatarCache((current) => ({
          ...current,
          [nameKey]: remoteArtist.avatarUrl ?? null,
        }));
        setSelectedArtist((current) =>
          current?.id === artistId
            ? {
                ...current,
                avatarUrl: current.avatarUrl ?? remoteArtist.avatarUrl,
                providerId: current.providerId ?? remoteArtist.providerId,
                providerSource: current.providerId
                  ? current.providerSource
                  : remoteArtist.providerSource,
                source:
                  current.source === "local" && remoteArtist.providerId
                    ? "mixed"
                    : current.source,
              }
            : current,
        );
      };
      if (artistLookupCacheRef.current.has(nameKey)) {
        applyArtist(artistLookupCacheRef.current.get(nameKey) ?? null);
      } else if (!isSourceEnabled("netease") && !isSourceEnabled("qq")) {
        setArtistTracksLoading(false);
      } else if (!artistRequestRef.current.has(requestKey)) {
        setArtistTracksLoading(true);
        setArtistTracksError(null);
        artistRequestRef.current.add(requestKey);
        trimStringSet(artistRequestRef, memoryLimits.artistRequest);
        api
          .lookupArtist(artistName)
          .then((result) => {
            artistRequestRef.current.delete(requestKey);
            const remoteArtist = result.artist
              ? providerArtistToUiArtist(result.artist)
              : null;
            artistLookupCacheRef.current.set(nameKey, remoteArtist);
            while (artistLookupCacheRef.current.size > 32) {
              const oldest = artistLookupCacheRef.current.keys().next().value;
              if (oldest === undefined) break;
              artistLookupCacheRef.current.delete(oldest);
            }
            applyArtist(remoteArtist);
          })
          .catch((error) => {
            artistRequestRef.current.delete(requestKey);
            if (selectedArtistIdRef.current === artistId) {
              setArtistTracksLoading(false);
              if (!knownArtistTracks.length) {
                setArtistTracksError(
                  error instanceof Error
                    ? error.message
                    : "歌手匹配失败，请重试。",
                );
              }
            }
          });
      } else {
        setArtistTracksLoading(true);
      }
    }
  }, [options.allTracks, options.artistDetailScope, selectedArtist, artistTracksRevision]);

  useEffect(() => {
    const visibleArtists = options.artistSummaries.slice(0, 80);
    const pending = visibleArtists.filter((artist) => {
      const key = artist.name.toLowerCase();
      return (
        !artist.avatarUrl &&
        !(key in artistAvatarCacheRef.current) &&
        !artistAvatarLookupRef.current.has(key)
      );
    });
    const candidates = pending.slice(0, 6);
    if (!candidates.length) return;

    let cancelled = false;
    let nextBatchTimer: number | null = null;
    candidates.forEach((artist) =>
      artistAvatarLookupRef.current.add(artist.name.toLowerCase()),
    );
    trimStringSet(artistAvatarLookupRef, memoryLimits.artistAvatarLookup);
    Promise.allSettled(
      candidates.map(async (artist) => {
        const result = await api.lookupArtist(artist.name);
        const remoteArtist = result.artist
          ? providerArtistToUiArtist(result.artist)
          : null;
        return [
          artist.name.toLowerCase(),
          remoteArtist?.avatarUrl ?? null,
        ] as const;
      }),
    ).then((results) => {
      // Results remain useful when the library changes during lookup.
      // Failed requests may retry later; a confirmed missing artist is cached.
      results.forEach((_, index) =>
        artistAvatarLookupRef.current.delete(
          candidates[index].name.toLowerCase(),
        ),
      );
      if (cancelled) return;
      const entries = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      if (entries.length) {
        setArtistAvatarCache((current) => {
          const next = { ...current };
          for (const [key, avatarUrl] of entries) {
            next[key] = avatarUrl;
          }
          return trimRecordCache(next, memoryLimits.artistAvatarCache);
        });
      }
      if (pending.length > candidates.length) {
        nextBatchTimer = window.setTimeout(() => {
          if (!cancelled) setAvatarBatchTick((tick) => tick + 1);
        }, 180);
      }
    });
    return () => {
      cancelled = true;
      if (nextBatchTimer !== null) window.clearTimeout(nextBatchTimer);
    };
  }, [options.artistSummaries, avatarBatchTick]);

  useEffect(() => {
    const trimmedCache = trimRecordCache(
      artistAvatarCache,
      memoryLimits.artistAvatarCache,
    );
    artistAvatarCacheRef.current = trimmedCache;
    if (trimmedCache !== artistAvatarCache) {
      setArtistAvatarCache(trimmedCache);
    }
  }, [artistAvatarCache]);

  return {
    searchBundle,
    searchLoading,
    searchMode,
    setSearchMode,
    searchError,
    searchQqError,
    searchBilibiliError,
    searchSuggestions,
    searchTotal,
    searchMore,
    searchQqMore,
    searchBilibiliMore,
    searchYoutubeError,
    searchYoutubeMore,
    loadMoreSearch,
    retrySearch: () => setSearchRevision((current) => current + 1),
    selectedArtist,
    setSelectedArtist,
    artistTracks,
    artistTracksLoading,
    artistTracksError,
    retryArtistTracks: () => {
      if (!selectedArtist) return;
      const nameKey = selectedArtist.name.toLowerCase();
      artistRequestRef.current.delete(
        selectedArtist.providerId
          ? `tracks:${artistProviderSource(selectedArtist)}:${selectedArtist.providerId}`
          : selectedArtist.source === "qq" ||
              selectedArtist.source === "bilibili" ||
              selectedArtist.source === "youtube"
            ? `tracks:${selectedArtist.source}:name:${nameKey}`
            : `lookup:${nameKey}`,
      );
      artistRemoteTracksCacheRef.current.delete(selectedArtist.id);
      artistLookupCacheRef.current.delete(nameKey);
      setArtistTracksRevision((current) => current + 1);
    },
    artistAvatarCache,
    artistRequestRef,
    artistAvatarLookupRef,
  };
}
