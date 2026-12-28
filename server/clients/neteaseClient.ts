import { loadNeteaseApi } from "./neteaseApi";
import { firstMvUrl } from "../sources/mvUrl";
import type {
  NeteaseSearchMode,
  NeteaseSearchResults,
  ProviderAlbum,
  ProviderArtist,
  ProviderCloudPage,
  ProviderCloudTrack,
  ProviderDailyBundle,
  ProviderDiscoveryBundle,
  ProviderPlaylist,
  ProviderRoamOptions,
  ProviderTrack,
  ProviderUser,
} from "../providers/musicProvider";
import { withNeteaseIdentity } from "./neteaseIdentity";
import { getNeteaseAccountSummary } from "../services/neteaseService";
import { fetchNeteaseLyrics } from "../services/lyricService";
import { readStore } from "../store";
import { HttpError } from "../utils/httpError";
import { quantizeBitrate } from "../utils/bitrate";
import { clearCache, remember } from "../utils/memoryCache";
import { clearPersistent, getPersistent, rememberPersistent, setPersistent } from "../utils/persistentCache";
import { normalizeSongCreators, normalizeSongWiki } from "../utils/songEncyclopedia";
import type { LyricLine } from "../../src/lib/lyricTypes";
import type { SongEncyclopedia } from "../../src/lib/songEncyclopedia";
import { SourceError, type SourceVideoMeta, type SourceVideoQuality } from "../sources/contract";

/**
 * NetEase reports a missing stream for two very different reasons (paid-only
 * track vs expired session) with the same empty URL. One actionable sentence
 * covers both instead of a bare English placeholder.
 */
export const NETEASE_NO_PLAYABLE_URL_MESSAGE =
  "该歌曲暂无可播放的音频链接：可能需要网易云会员，或登录已过期（设置 → 播放源 重新登录）";

type NeteaseSong = {
  id: number | string;
  name: string;
  ar?: Array<{ id?: number | string; name: string }>;
  artists?: Array<{ id?: number | string; name: string }>;
  al?: { id?: number | string; name?: string; picUrl?: string };
  album?: { id?: number | string; name?: string; picUrl?: string };
  dt?: number;
  duration?: number;
  /** 付费标记:1 = VIP 专属(免费账号拿不到高音质甚至拿不到地址)。 */
  fee?: number;
  mv?: number | string | null;
  mvid?: number | string | null;
  lyrics?: string[] | string;
  l?: NeteaseQualityInfo | null;
  m?: NeteaseQualityInfo | null;
  hr?: NeteaseQualityInfo | null;
  sq?: NeteaseQualityInfo | null;
  h?: NeteaseQualityInfo | null;
  jymaster?: NeteaseQualityInfo | null;
  bpm?: number | string | null;
  privilege?: {
    maxbr?: number;
    playMaxbr?: number;
    maxBrLevel?: string;
    playMaxBrLevel?: string;
    fee?: number;
  };
};

type NeteaseStyleTag = {
  tagId?: number | string;
  tagName?: string;
  name?: string;
  enName?: string;
  level?: number;
  picUrl?: string | null;
  desc?: string | null;
  cover?: string[] | string | null;
  childrenTags?: NeteaseStyleTag[] | null;
};

type ProviderStyle = {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string | null;
};

type ProviderStyleGroup = {
  id: string;
  name: string;
  styles: ProviderStyle[];
};

type NeteaseQualityInfo = {
  br?: number;
  bitrate?: number;
  sr?: number;
  sampleRate?: number;
};

type NeteasePlaylist = {
  id: number | string;
  name: string;
  trackCount?: number;
  subscribed?: boolean;
  coverImgUrl?: string;
  userId?: number | string;
  creator?: { userId?: number | string; nickname?: string } | null;
  description?: string | null;
  tags?: string[];
  specialType?: number;
  trackIds?: NeteaseTrackId[];
  privacy?: number;
};

type NeteaseArtist = {
  id: number | string;
  name: string;
  picUrl?: string | null;
  img1v1Url?: string | null;
  musicSize?: number;
  albumSize?: number;
  cover?: string;
  avatar?: string;
  briefDesc?: string;
};

type NeteaseUser = {
  userId: number | string;
  nickname: string;
  avatarUrl?: string;
  signature?: string;
  playlistCount?: number;
  followeds?: number;
  follows?: number;
};

type NeteaseAlbum = {
  id: number | string;
  name: string;
  artist?: { id?: number | string; name?: string };
  artists?: Array<{ id?: number | string; name?: string }>;
  picUrl?: string;
  publishTime?: number;
  size?: number;
  description?: string;
};

type NeteaseTrackId = {
  id?: number | string;
  time?: number;
  t?: number;
  at?: number;
};

type NeteaseCloudSong = {
  songId?: number | string;
  songName?: string;
  artist?: string;
  album?: string;
  fileName?: string;
  fileSize?: number | string;
  bitrate?: number;
  addTime?: number;
  simpleSong?: NeteaseSong;
};

const shortTtl = 5 * 60_000;
const dayTtl = 24 * 60 * 60_000;
const weekTtl = 7 * dayTtl;
const qualityOrder = ["standard", "higher", "exhigh", "lossless", "hires", "jymaster"] as const;
const maxLikedTracks = 2000;
const maxPlaylistTracks = 5000;
// 只对成功解析出的 URL 使用持久缓存；失败/空 URL 绝不能缓存 25 分钟，
// 否则用户登录、网络恢复或频控解除后，点击同一首歌仍然“没反应”。
const streamUrlPending = new Map<string, Promise<NeteaseStreamMeta>>();
const lyricsPending = new Map<string, Promise<LyricLine[]>>();
const lyricsEmptyUntil = new Map<string, number>();
const LYRICS_EMPTY_TTL_MS = 2 * 60_000;
const mvIdCache = new Map<string, number>();
const mvMissingCache = new Map<string, number>();
const mvUrlCache = new Map<string, { meta: SourceVideoMeta; expiresAt: number }>();
const MV_ID_CACHE_MAX = 4000;
const MV_MISSING_TTL_MS = 10 * 60_000;
const MV_URL_TTL_MS = 15 * 60_000;
// 用户主动播放/读取当前歌曲元数据后，后台预取要让路一段时间，避免把
// 播放地址解析配额和频控窗口消耗在用户没点的歌上。
let lastInteractiveStreamAt = 0;

type QualityLevel = (typeof qualityOrder)[number];

type NeteaseStreamMeta = {
  url: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  size: number | null;
  quality: ProviderTrack["quality"];
  currentLevel: QualityLevel | null;
  availableLevels: QualityLevel[];
  isTrial?: boolean;
  trialDurationSec?: number | null;
};

export class NeteaseClient {
  async reportPlayback(songId: string, playedSec: number, playlistId?: string) {
    assertNeteaseId(songId);
    if (playlistId) assertNeteaseId(playlistId);
    const { cookie } = await this.requireSession();
    // The SDK's play log includes sourceId. Zero denotes no provider playlist
    // (search, the local queue, or a cross-source playback).
    const body = await callNetease("scrobble", {
      id: songId, sourceid: playlistId ?? 0, time: playedSec, cookie, timestamp: Date.now(),
    });
    if (Number(body.code) !== 200) {
      throw new SourceError("UPSTREAM_FAILED", "网易云未确认播放记录", { source: "netease" });
    }
  }

  async getRecentPlays() {
    const { cookie } = await this.requireSession();
    const response = await callNetease("record_recent_song", { cookie, limit: 30, timestamp: Date.now() });
    const items = (response.data as { list?: { playTime?: number; data?: NeteaseSong }[] } | null)?.list;
    if (!Array.isArray(items)) throw new SourceError("UPSTREAM_FAILED", "网易云没有返回最近播放列表", { source: "netease" });
    return items.slice(0, 30).flatMap(({ data, playTime }) => {
      if (!data?.id || !data.name || !playTime || !Number.isFinite(playTime)) return [];
      const { id, title, artist } = normalizeSong(data);
      return [{ id, title, artist, playedAt: playTime }];
    });
  }

  async getAccount() {
    return getNeteaseAccountSummary();
  }

  async getCloudTracks(limit = 100, offset = 0, refresh = false): Promise<ProviderCloudPage> {
    const { cookie, userId } = await this.requireSession();
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.floor(offset));
    const cacheKey = `netease:cloud:v1:${userId}:${safeLimit}:${safeOffset}`;
    if (refresh) clearCache(`netease:cloud:v1:${userId}:`);
    return remember(cacheKey, 60_000, async () => {
      const body = await callNetease("user_cloud", { cookie, limit: safeLimit, offset: safeOffset, timestamp: Date.now() });
      const records = (body.data as NeteaseCloudSong[] | undefined) ?? [];
      const nextOffset = safeOffset + records.length;
      const count = nonnegativeNumber(body.count) ?? nextOffset;
      return {
        items: records.filter((record) => record.songId != null || record.simpleSong?.id != null).map(normalizeCloudSong),
        count,
        nextOffset,
        more: records.length > 0 && (typeof body.hasMore === "boolean" ? body.hasMore : typeof body.more === "boolean" ? body.more : nextOffset < count),
        size: nonnegativeNumber(body.size),
        maxSize: nonnegativeNumber(body.maxSize),
      };
    });
  }

  async getCloudTrackDetail(songId: string): Promise<ProviderCloudTrack> {
    assertNeteaseId(songId);
    const { cookie, userId } = await this.requireSession();
    return normalizeCloudSong(await this.getCloudSongCached(songId, cookie, userId));
  }

  private async getCloudSongCached(songId: string, cookie: string, userId: string): Promise<NeteaseCloudSong> {
    return remember(`netease:cloud-detail:v1:${userId}:${songId}`, shortTtl, async () => {
      const body = await callNetease("user_cloud_detail", { id: songId, cookie });
      const record = ((body.data as NeteaseCloudSong[] | undefined) ?? []).find((item) => String(item.songId ?? item.simpleSong?.id) === songId);
      if (!record) throw new HttpError(404, "这首歌曲已不在云盘中，请刷新后重试", "NETEASE_CLOUD_TRACK_UNAVAILABLE");
      return record;
    });
  }

  async getLikedTracks() {
    const { cookie, userId } = await this.requireSession();
    const tracks = await rememberPersistent(`netease:liked:v2:${userId}`, shortTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const liked = await neteaseApi.likelist({ uid: userId, cookie });
      const ids = ((liked.body?.ids as Array<number | string> | undefined) ?? []).slice(0, maxLikedTracks);
      if (!ids.length) return [];
      const likedAtById = await this.getLikedTimeMap(userId, cookie);

      const detailChunks = await Promise.all(
        chunk(ids, 200).map((group) => neteaseApi.song_detail({ ids: group.join(","), cookie })),
      );
      const orderById = new Map(ids.map((id, index) => [String(id), index]));
      return detailChunks
        .flatMap((details) => (details.body?.songs as NeteaseSong[] | undefined) ?? [])
        .map((song) => normalizeSong(song, { likedAt: likedAtById.get(String(song.id)) ?? null }))
        .sort((left, right) => {
          const byLikedAt = (right.likedAt ?? 0) - (left.likedAt ?? 0);
          if (byLikedAt !== 0) return byLikedAt;
          return (orderById.get(left.id) ?? 0) - (orderById.get(right.id) ?? 0);
        });
    });
    return this.attachCachedMetadata(tracks);
  }

  /** Hydrates an ordered list of NetEase song IDs (e.g., Listen Together queue). */
  async getTracksByIds(ids: string[]): Promise<ProviderTrack[]> {
    const cleanIds = [...new Set(ids.map((id) => String(id).trim()).filter((id) => /^\d+$/.test(id)))];
    if (!cleanIds.length) return [];
    const cookie = await this.getOptionalCookie();
    const orderById = new Map(cleanIds.map((id, index) => [id, index]));
    const groups = chunk(cleanIds, 100);
    const neteaseApi = await loadNeteaseApi();
    const detailChunks: Array<{ body?: Record<string, unknown> }> = [];
    for (let i = 0; i < groups.length; i += 4) {
      const wave = await Promise.all(
        groups.slice(i, i + 4).map((group) =>
          withNeteaseTimeout(
            neteaseApi.song_detail({
              ids: group.join(","),
              cookie: cookie || undefined,
            }),
          ),
        ),
      );
      detailChunks.push(...wave);
    }
    const tracks = detailChunks
      .flatMap((details) => (details.body?.songs as NeteaseSong[] | undefined) ?? [])
      .map((song) => normalizeSong(song))
      .sort((left, right) => (orderById.get(left.id) ?? 0) - (orderById.get(right.id) ?? 0));
    return this.attachCachedMetadata(tracks);
  }

  async getPlaylists() {
    const { cookie, userId } = await this.requireSession();
    return remember(`netease:playlists:v2:${userId}`, 60_000, async () => {
      const pageSize = 100;
      const playlists: NeteasePlaylist[] = [];
      for (let offset = 0; offset < 500; offset += pageSize) {
        const body = await callNetease("user_playlist", { uid: userId, cookie, limit: pageSize, offset });
        const batch = (body.playlist as NeteasePlaylist[] | undefined) ?? [];
        playlists.push(...batch);
        if (batch.length < pageSize) break;
      }
      return playlists.map((playlist) => normalizePlaylist(playlist, userId));
    });
  }

  async createPlaylist(name: string, isPrivate = false): Promise<ProviderPlaylist> {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 40) {
      throw new HttpError(400, "歌单名称需要 1–40 个字符", "NETEASE_PLAYLIST_NAME_INVALID");
    }
    const { cookie, userId } = await this.requireSession();
    const neteaseApi = await loadNeteaseApi();
    const response = await neteaseApi.playlist_create({
      name: trimmedName,
      privacy: isPrivate ? 10 : 0,
      cookie,
    }).catch((error: unknown) => {
      const upstream = error as { body?: { message?: string; msg?: string } } | null;
      throw new HttpError(
        502,
        upstream?.body?.message || upstream?.body?.msg || "网易云请求失败，请检查登录状态后重试",
        "NETEASE_PLAYLIST_CREATE_FAILED",
      );
    });
    const body = response.body as { code?: number; message?: string; msg?: string; playlist?: NeteasePlaylist } | undefined;
    if (body?.code !== 200 || !body.playlist?.id) {
      throw new HttpError(
        502,
        body?.message || body?.msg || "网易云暂时无法创建歌单，请稍后重试",
        "NETEASE_PLAYLIST_CREATE_FAILED",
      );
    }
    clearCache(`netease:playlists:v2:${userId}`);
    return normalizePlaylist({ ...body.playlist, userId, subscribed: false }, userId);
  }

  async deletePlaylist(playlistId: string) {
    const { cookie, userId, playlist } = await this.requireOwnedPlaylist(playlistId);
    if (playlist.specialType === 5) {
      throw new HttpError(403, "我喜欢的音乐由网易云管理，不能删除", "NETEASE_PLAYLIST_SPECIAL");
    }
    try {
      await callNetease("playlist_delete", { id: playlistId, cookie, timestamp: Date.now() });
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    return { ok: true as const };
  }

  async getDailyRecommendations(options: { refresh?: boolean } = {}): Promise<ProviderDailyBundle> {
    const { cookie, userId } = await this.requireSession();
    const cacheKey = `netease:daily:v2:${userId}`;
    const loadDaily = async (): Promise<ProviderDailyBundle> => {
      const neteaseApi = await loadNeteaseApi();
      const response = await neteaseApi.recommend_songs({ cookie });
      const data = response.body?.data as { dailySongs?: NeteaseSong[] } | undefined;
      return {
        date: formatLocalDate(new Date()),
        tracks: (data?.dailySongs ?? []).map((song) => normalizeSong(song)),
        reason: "netease-daily-recommendations",
      };
    };
    const bundle = options.refresh
      ? await loadDaily().then(async (fresh) => {
          await setPersistent(cacheKey, shortTtl, fresh);
          return fresh;
        })
      : await rememberPersistent(cacheKey, shortTtl, loadDaily);
    return { ...bundle, tracks: await this.attachCachedMetadata(bundle.tracks) };
  }

  /** Public discovery data used by the Explore surface: hot searches, charts,
   * and the playlist square. These endpoints work before account linking. */
  async getDiscovery(limit = 12): Promise<ProviderDiscoveryBundle> {
    const safeLimit = Math.max(6, Math.min(30, Math.floor(limit)));
    return rememberPersistent(`netease:discovery:v1:${safeLimit}`, shortTtl, async () => {
      const [hotResult, rankingResult, playlistResult] = await Promise.all([
        callNetease("search_hot", { limit: safeLimit }),
        callNetease("toplist", {}),
        callNetease("top_playlist", { order: "hot", limit: safeLimit, offset: 0 }),
      ]);

      const hotData = (hotResult.result ?? hotResult.data ?? {}) as { hots?: Array<{ first?: string }>; realkeyword?: string };
      const hotSearches = (hotData.hots ?? [])
        .map((item) => typeof item.first === "string" ? item.first.trim() : "")
        .filter(Boolean)
        .slice(0, safeLimit);
      const rankingData = (rankingResult.list ?? rankingResult.data ?? []) as Array<Record<string, unknown>>;
      const rankings = rankingData
        .filter((item) => item.id != null && typeof item.name === "string")
        .slice(0, safeLimit)
        .map((item) => normalizePlaylist({
          id: String(item.id),
          name: String(item.name),
          trackCount: Number(item.trackCount ?? item.trackNumberUpdateTime ?? 0) || 0,
          coverImgUrl: typeof item.coverImgUrl === "string" ? item.coverImgUrl : typeof item.coverUrl === "string" ? item.coverUrl : undefined,
          description: typeof item.updateFrequency === "string" ? item.updateFrequency : undefined,
        }));
      const playlistData = (playlistResult.playlists ?? playlistResult.data ?? []) as Array<Record<string, unknown>>;
      const playlists = playlistData
        .filter((item) => item.id != null && typeof item.name === "string")
        .slice(0, safeLimit)
        .map((item) => normalizePlaylist(item as unknown as NeteasePlaylist));
      return { hotSearches, rankings, playlists };
    });
  }

  async getPrivateRoaming(limit = 18, options: ProviderRoamOptions = {}): Promise<ProviderDailyBundle> {
    const { cookie, userId } = await this.requireSession();
    const safeLimit = Math.max(3, Math.min(30, Math.floor(limit)));
    // v3 resolves original stream quality by default and keeps master
    // enhancement opt-in. Older bundles could label unplayed rows as master.
    const cacheKey = `netease:roam:v3:${userId}:${safeLimit}`;
    const excluded = new Set((options.excludeIds ?? []).map((id) => String(id)));
    const loadRoamBundle = async () => {
      const tracks: ProviderTrack[] = [];
      const seen = new Set<string>(excluded);
      const pushSong = (song: NeteaseSong) => {
        const id = String(song.id);
        if (seen.has(id)) return;
        seen.add(id);
        tracks.push(normalizeSong(song));
      };

      const neteaseApi = await loadNeteaseApi();
      const maxAttempts = Math.max(8, Math.ceil(safeLimit / 3) + 6);
      for (let attempt = 0; attempt < maxAttempts && tracks.length < safeLimit; attempt += 1) {
        const response = await neteaseApi.personal_fm({ cookie, timestamp: Date.now() + attempt } as never);
        const batch = (response.body?.data as NeteaseSong[] | undefined) ?? [];
        for (const song of batch) {
          pushSong(song);
          if (tracks.length >= safeLimit) break;
        }
      }

      if (tracks.length < safeLimit) {
        const response = await neteaseApi.recommend_songs({ cookie, timestamp: Date.now() } as never);
        const data = response.body?.data as { dailySongs?: NeteaseSong[] } | undefined;
        for (const song of shuffleSongs(data?.dailySongs ?? [])) {
          pushSong(song);
          if (tracks.length >= safeLimit) break;
        }
      }

      // Resolving every song detail and play URL here delayed the first render
      // by several seconds. Rows use the summary quality immediately; the
      // visible radar rows are enriched lazily by the renderer warmup path.
      return {
        date: formatLocalDate(new Date()),
        tracks,
        reason: "netease-private-roaming",
      };
    };

    const bundle = options.refresh
      ? await loadRoamBundle().then(async (freshBundle) => {
          await setPersistent(cacheKey, 90_000, freshBundle);
          return freshBundle;
        })
      : await rememberPersistent(cacheKey, 90_000, loadRoamBundle);
    return { ...bundle, tracks: await this.attachCachedMetadata(bundle.tracks) };
  }

  async getPlaylistTracks(playlistId: string | number) {
    // Public playlist details can be read without linking an account. This
    // keeps a playlist found through search actionable for new users.
    const cookie = await this.getOptionalCookie();
    const userId = await this.getOptionalUserId();
    const tracks = await rememberPersistent(`netease:playlist-tracks:v3:${playlistId}:${userId ?? "public"}`, shortTtl, async () => {
      const songs: NeteaseSong[] = [];
      const pageSize = 1000;
      for (let offset = 0; offset < maxPlaylistTracks; offset += pageSize) {
        const body = await callNetease("playlist_track_all", {
          id: playlistId,
          limit: pageSize,
          offset,
          cookie,
        });
        const batch = (body.songs as NeteaseSong[] | undefined) ?? [];
        songs.push(...batch.slice(0, maxPlaylistTracks - songs.length));
        if (batch.length < pageSize || songs.length >= maxPlaylistTracks) break;
      }
      return songs.map((song) => normalizeSong(song));
    });
    return this.attachCachedMetadata(tracks);
  }

  async searchTracks(keywords: string, limit = 24) {
    // Public cloudsearch results do not require an account. Keep search useful
    // before the user links NetEase; playback and private data still use
    // requireSession below.
    const cookie = await this.getOptionalCookie();
    const safeKeywords = keywords.trim().slice(0, 120);
    if (!safeKeywords) return [];
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const tracks = await rememberPersistent(`netease:search:tracks:v2:${safeKeywords}:${safeLimit}`, 5 * 60_000, async () => {
      const neteaseApi = await loadNeteaseApi();
      const response = await retryOnNetworkError(async () => neteaseApi.cloudsearch(await withNeteaseIdentity({
        keywords: safeKeywords,
        type: 1,
        limit: safeLimit,
        cookie,
      })));
      const result = response.body?.result as { songs?: NeteaseSong[] } | undefined;
      return (result?.songs ?? []).map((song) => normalizeSong(song));
    });
    return this.attachCachedMetadata(tracks);
  }

  async searchArtists(keywords: string, limit = 18) {
    const cookie = await this.getOptionalCookie();
    const safeKeywords = keywords.trim().slice(0, 120);
    if (!safeKeywords) return [];
    const safeLimit = Math.max(1, Math.min(40, Math.floor(limit)));
    return rememberPersistent(`netease:search:artists:${safeKeywords}:${safeLimit}`, dayTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const response = await retryOnNetworkError(async () => neteaseApi.cloudsearch(await withNeteaseIdentity({
        keywords: safeKeywords,
        type: 100,
        limit: safeLimit,
        cookie,
      })));
      const result = response.body?.result as { artists?: NeteaseArtist[] } | undefined;
      return (result?.artists ?? []).map(normalizeArtist);
    });
  }

  /** Search public playlists through NetEase's cloudsearch endpoint. */
  async searchPlaylists(keywords: string, limit = 18) {
    const cookie = await this.getOptionalCookie();
    const safeKeywords = keywords.trim().slice(0, 120);
    if (!safeKeywords) return [];
    const safeLimit = Math.max(1, Math.min(40, Math.floor(limit)));
    return rememberPersistent(`netease:search:playlists:${safeKeywords}:${safeLimit}`, shortTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const response = await retryOnNetworkError(async () => neteaseApi.cloudsearch(await withNeteaseIdentity({
        keywords: safeKeywords,
        type: 1000,
        limit: safeLimit,
        cookie,
      })));
      const result = response.body?.result as { playlists?: NeteasePlaylist[] } | undefined;
      return (result?.playlists ?? []).map((playlist) => normalizePlaylist(playlist));
    });
  }

  async getArtistTopTracks(artistId: string | number) {
    const cookie = await this.getOptionalCookie();
    const tracks = await rememberPersistent(`netease:artist-top:v2:${artistId}`, dayTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const response = await neteaseApi.artist_top_song({ id: artistId, cookie });
      const songs = (response.body?.songs as NeteaseSong[] | undefined) ?? [];
      return songs.slice(0, 60).map((song) => normalizeSong(song));
    });
    return this.attachCachedMetadata(tracks);
  }

  /** Query one result category, avoiding six provider requests per keystroke. */
  async search(keywords: string, mode: NeteaseSearchMode, limit = 24, offset = 0): Promise<NeteaseSearchResults> {
    const query = keywords.trim().slice(0, 120);
    const empty: NeteaseSearchResults = { query, mode, tracks: [], artists: [], playlists: [], users: [], albums: [], total: 0 };
    if (!query) return empty;
    const cookie = await this.getOptionalCookie();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.min(1000, Math.floor(offset)));
    const type = { tracks: 1, artists: 100, playlists: 1000, users: 1002, albums: 10, lyrics: 1006 }[mode];
    return remember(`netease:search:mode:${mode}:${query}:${safeLimit}:${safeOffset}`, shortTtl, async () => {
      const body = await callNetease("cloudsearch", { keywords: query, type, limit: safeLimit, offset: safeOffset, cookie });
      const result = (body.result ?? {}) as Record<string, unknown>;
      switch (mode) {
        case "tracks":
        case "lyrics": {
          const tracks = ((result.songs as NeteaseSong[] | undefined) ?? []).map((song) => normalizeSong(song));
          return { ...empty, tracks, total: Number(result.songCount ?? tracks.length) };
        }
        case "artists": {
          const artists = ((result.artists as NeteaseArtist[] | undefined) ?? []).map(normalizeArtist);
          return { ...empty, artists, total: Number(result.artistCount ?? artists.length) };
        }
        case "playlists": {
          const playlists = ((result.playlists as NeteasePlaylist[] | undefined) ?? []).map((playlist) => normalizePlaylist(playlist));
          return { ...empty, playlists, total: Number(result.playlistCount ?? playlists.length) };
        }
        case "users": {
          const users = ((result.userprofiles as NeteaseUser[] | undefined) ?? []).map(normalizeUser);
          return { ...empty, users, total: Number(result.userprofileCount ?? result.userCount ?? users.length) };
        }
        case "albums": {
          const albums = ((result.albums as NeteaseAlbum[] | undefined) ?? []).map(normalizeAlbum);
          return { ...empty, albums, total: Number(result.albumCount ?? albums.length) };
        }
      }
    });
  }

  async getStyleGroups(): Promise<{ groups: ProviderStyleGroup[] }> {
    return remember("netease:style-groups:v1", weekTtl, async () => {
      const body = await callNetease("style_list", {});
      const data = body.data;
      const tags = Array.isArray(data) ? data as NeteaseStyleTag[] : [];
      const groups = tags.flatMap((tag) => {
        if (tag.tagId == null || !tag.tagName) return [];
        const children = Array.isArray(tag.childrenTags) ? tag.childrenTags : [];
        return [{
          id: String(tag.tagId),
          name: tag.tagName,
          styles: (children.length ? children : [tag])
            .filter((style) => style.tagId != null && Boolean(style.tagName))
            .map((style) => ({ id: String(style.tagId), name: style.tagName!, coverUrl: normalizeStyleCover(style.picUrl) })),
        }];
      });
      return { groups };
    });
  }

  async getStyleDetail(styleId: string, limit = 24, cursor = 0, sort: "hot" | "new" = "hot") {
    assertNeteaseId(styleId);
    const cookie = await this.getOptionalCookie();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const safeCursor = Math.max(0, Math.min(100_000, Math.floor(cursor)));
    const safeSort = sort === "new" ? "new" : "hot";
    return remember(`netease:style-detail:v1:${styleId}:${safeLimit}:${safeCursor}:${safeSort}`, shortTtl, async () => {
      const [detailBody, songsBody] = await Promise.all([
        callNetease("style_detail", { tagId: styleId, cookie }),
        callNetease("style_song", { tagId: styleId, size: safeLimit, cursor: safeCursor, sort: safeSort === "new" ? 1 : 0, cookie }),
      ]);
      const detail = detailBody.data as NeteaseStyleTag | null | undefined;
      if (!detail?.tagId) throw new HttpError(404, "曲风不存在或暂不可访问", "NETEASE_STYLE_UNAVAILABLE");
      const data = songsBody.data as { page?: { cursor?: number | string; size?: number; more?: boolean }; songs?: NeteaseSong[] } | undefined;
      const songs = Array.isArray(data?.songs) ? data.songs : [];
      const pageCursor = nonnegativeNumber(data?.page?.cursor) ?? safeCursor;
      const pageSize = nonnegativeNumber(data?.page?.size) ?? safeLimit;
      const more = Boolean(data?.page?.more);
      const tracks = await this.attachCachedMetadata(songs.map((song) => normalizeSong(song)));
      return {
        style: {
          id: String(detail.tagId),
          name: detail.tagName ?? detail.name ?? "未命名曲风",
          description: detail.desc ?? "",
          coverUrl: normalizeStyleCover(Array.isArray(detail.cover) ? detail.cover[0] : detail.cover),
        },
        tracks,
        cursor: more ? String(pageCursor + Math.max(1, pageSize)) : null,
        more,
      };
    });
  }

  async getSportRadio(bpm = 100, refresh = false) {
    const safeBpm = Math.max(40, Math.min(240, Math.floor(bpm)));
    const cookie = await this.getOptionalCookie();
    const userId = cookie ? await this.getOptionalUserId() : null;
    const cacheKey = `netease:sport-radio:v1:${userId ?? "public"}:${safeBpm}`;
    if (refresh) clearCache(cacheKey);
    return remember(cacheKey, 60_000, async () => {
      const body = await callNetease("radio_sport_get", { bpm: safeBpm, cookie });
      const data = body.data;
      const songs = Array.isArray(data) ? data as NeteaseSong[] : Array.isArray((data as { songs?: unknown[] } | null)?.songs) ? (data as { songs: NeteaseSong[] }).songs : [];
      return {
        tracks: await this.attachCachedMetadata(songs.map((song) => normalizeSong(song))),
        bpm: safeBpm,
      };
    });
  }

  async getSearchSuggestions(keywords: string) {
    const query = keywords.trim().slice(0, 120);
    if (!query) return [];
    const cookie = await this.getOptionalCookie();
    return remember(`netease:suggest:${query}`, shortTtl, async () => {
      const body = await callNetease("search_suggest", { keywords: query, type: "mobile", cookie });
      const result = body.result as { allMatch?: Array<{ keyword?: string }> } | undefined;
      return Array.from(new Set((result?.allMatch ?? []).map((item) => item.keyword ?? "").filter(Boolean))).slice(0, 8);
    });
  }

  async getUserDetail(userId: string) {
    assertNeteaseId(userId);
    const cookie = await this.getOptionalCookie();
    return remember(`netease:user:${userId}`, shortTtl, async () => {
      const body = await callNetease("user_detail", { uid: userId, cookie });
      const profile = body.profile as NeteaseUser | undefined;
      if (!profile?.userId) throw new HttpError(404, "该用户不存在或资料暂不可访问", "NETEASE_USER_UNAVAILABLE");
      return normalizeUser({ ...profile, playlistCount: Number(body.playlistCount ?? profile.playlistCount ?? 0) });
    });
  }

  async getUserPlaylists(userId: string, limit = 100, offset = 0) {
    assertNeteaseId(userId);
    const cookie = await this.getOptionalCookie();
    const currentUserId = await this.getOptionalUserId();
    return remember(`netease:user-playlists:${userId}:${currentUserId ?? "public"}:${limit}:${offset}`, 60_000, async () => {
      const body = await callNetease("user_playlist", { uid: userId, limit, offset, cookie });
      // Respect visibility: never synthesize private playlists from cached data.
      const playlists = ((body.playlist as NeteasePlaylist[] | undefined) ?? [])
        .filter((playlist) => playlist.privacy !== 10 || String(playlist.creator?.userId ?? playlist.userId) === currentUserId)
        .map((playlist) => normalizePlaylist(playlist, currentUserId ?? undefined));
      return { playlists, more: Boolean(body.more) };
    });
  }

  async getAlbum(albumId: string) {
    assertNeteaseId(albumId);
    const cookie = await this.getOptionalCookie();
    return remember(`netease:album:${albumId}`, dayTtl, async () => {
      const body = await callNetease("album", { id: albumId, cookie });
      const album = body.album as NeteaseAlbum | undefined;
      if (!album?.id) throw new HttpError(404, "该专辑暂不可访问", "NETEASE_ALBUM_UNAVAILABLE");
      return { album: normalizeAlbum(album), tracks: ((body.songs as NeteaseSong[] | undefined) ?? []).map((song) => normalizeSong(song)) };
    });
  }

  async getTopArtists(limit = 60): Promise<ProviderArtist[]> {
    const safeLimit = Math.max(12, Math.min(100, Math.floor(limit)));
    return rememberPersistent(`netease:top-artists:v1:${safeLimit}`, shortTtl, async () => {
      const body = await callNetease("top_artists", { limit: safeLimit, offset: 0 });
      const rawArtists = (body.artists as NeteaseArtist[] | undefined) ?? [];
      return rawArtists
        .filter((artist) => artist?.id != null && typeof artist.name === "string" && artist.name.trim())
        .map(normalizeArtist);
    });
  }

  async getArtistDetail(artistId: string) {
    assertNeteaseId(artistId);
    const cookie = await this.getOptionalCookie();
    return remember(`netease:artist-detail:${artistId}`, dayTtl, async () => {
      const body = await callNetease("artist_detail", { id: artistId, cookie });
      const data = body.data as { artist?: NeteaseArtist } | undefined;
      if (!data?.artist?.id) throw new HttpError(404, "该歌手暂不可访问", "NETEASE_ARTIST_UNAVAILABLE");
      // The summary endpoint remains usable when the biography endpoint is restricted.
      let description = data.artist.briefDesc ?? "";
      let sections: Array<{ title: string; text: string }> = [];
      try {
        const biography = await callNetease("artist_desc", { id: artistId, cookie });
        description = String(biography.briefDesc ?? description);
        sections = ((biography.introduction as Array<{ ti?: string; txt?: string }> | undefined) ?? [])
          .map((section) => ({ title: section.ti ?? "", text: section.txt ?? "" })).filter((section) => section.text);
      } catch { /* Optional biography failure does not block the artist summary. */ }
      return { artist: normalizeArtist(data.artist), description, sections };
    });
  }

  async getArtistAlbums(artistId: string, limit = 30, offset = 0) {
    assertNeteaseId(artistId);
    const cookie = await this.getOptionalCookie();
    return remember(`netease:artist-albums:${artistId}:${limit}:${offset}`, dayTtl, async () => {
      const body = await callNetease("artist_album", { id: artistId, limit, offset, cookie });
      return { albums: ((body.hotAlbums as NeteaseAlbum[] | undefined) ?? []).map(normalizeAlbum), more: Boolean(body.more) };
    });
  }

  async getPlaylistDetail(playlistId: string) {
    const cookie = await this.getOptionalCookie();
    const currentUserId = await this.getOptionalUserId();
    const detail = await this.loadPlaylist(playlistId, cookie);
    return { playlist: normalizePlaylist(detail, currentUserId ?? undefined), tracks: await this.getPlaylistTracks(playlistId) };
  }

  async updatePlaylist(playlistId: string, changes: { name?: string; description?: string; tags?: string[] }) {
    if (changes.name !== undefined && (!changes.name.trim() || changes.name.trim().length > 40)) {
      throw new HttpError(400, "歌单名称需要 1–40 个字符", "NETEASE_PLAYLIST_NAME_INVALID");
    }
    if (changes.description !== undefined && changes.description.length > 1000) {
      throw new HttpError(400, "歌单介绍最多 1000 个字符", "NETEASE_PLAYLIST_DESCRIPTION_INVALID");
    }
    const { cookie, userId, playlist } = await this.requireOwnedPlaylist(playlistId);
    if (playlist.specialType === 5) throw new HttpError(403, "我喜欢的音乐由网易云管理，不能修改名称或封面", "NETEASE_PLAYLIST_SPECIAL");
    try {
      if (changes.name !== undefined) await callNetease("playlist_name_update", { id: playlistId, name: changes.name.trim(), cookie, timestamp: Date.now() });
      if (changes.description !== undefined) await callNetease("playlist_desc_update", { id: playlistId, desc: changes.description, cookie, timestamp: Date.now() });
      if (changes.tags !== undefined) await callNetease("playlist_tags_update", { id: playlistId, tags: changes.tags.join(";"), cookie, timestamp: Date.now() });
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    return { playlist: normalizePlaylist(await this.loadPlaylist(playlistId, cookie), userId) };
  }

  async editPlaylistTracks(playlistId: string, trackIds: string[], operation: "add" | "del") {
    const ids = checkedTrackIds(trackIds);
    const { cookie, userId } = await this.requireOwnedPlaylist(playlistId);
    try {
      // The bundled module wraps a successful response in body.body. callNetease
      // unwraps it, and still rejects an inner 403/512 instead of claiming success.
      await callNetease("playlist_tracks", { pid: playlistId, tracks: ids.join(","), op: operation, cookie, timestamp: Date.now() });
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    return { ok: true as const };
  }

  async reorderPlaylistTracks(playlistId: string, trackIds: string[]) {
    const ids = checkedTrackIds(trackIds, maxPlaylistTracks);
    const { cookie, userId, playlist } = await this.requireOwnedPlaylist(playlistId);
    const currentIds = (playlist.trackIds ?? []).map((track) => String(track.id));
    const currentSet = new Set(currentIds);
    if (ids.length !== currentIds.length || currentIds.length !== (playlist.trackCount ?? currentIds.length) || ids.some((id) => !currentSet.has(id))) {
      throw new HttpError(409, "歌单已更新，请重新打开后再排序；排序需包含全部歌曲", "NETEASE_PLAYLIST_ORDER_STALE");
    }
    try {
      await callNetease("song_order_update", { pid: playlistId, ids: JSON.stringify(ids), cookie, timestamp: Date.now() });
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    return { ok: true as const };
  }

  async uploadPlaylistCover(playlistId: string, image: Buffer) {
    if (!image.length || image.length > 8 * 1024 * 1024) throw new HttpError(400, "封面图片需要小于 8 MB", "NETEASE_COVER_SIZE_INVALID");
    const { cookie, userId, playlist } = await this.requireOwnedPlaylist(playlistId);
    if (playlist.specialType === 5) throw new HttpError(403, "我喜欢的音乐的封面由网易云管理", "NETEASE_PLAYLIST_SPECIAL");
    let jpeg: Buffer;
    try {
      // sharp is only needed for playlist cover uploads. Loading it at server
      // boot delayed the first window and every command that starts the API.
      const { default: sharp } = await import("sharp");
      jpeg = await sharp(image, { limitInputPixels: 40_000_000, animated: false }).rotate()
        .resize(1000, 1000, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
    } catch {
      throw new HttpError(400, "无法读取封面图片，请选择 JPG、PNG 或 WebP 图片", "NETEASE_COVER_IMAGE_INVALID");
    }
    let coverUrl: string | undefined;
    try {
      const body = await callNetease("playlist_cover_update", { id: playlistId, imgFile: { name: "aria-playlist-cover.jpg", data: jpeg }, cookie, timestamp: Date.now() });
      coverUrl = (body.data as { url_pre?: string } | undefined)?.url_pre;
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    const refreshed = normalizePlaylist(await this.loadPlaylist(playlistId, cookie), userId);
    return { playlist: coverUrl ? { ...refreshed, coverUrl } : refreshed };
  }

  async subscribePlaylist(playlistId: string, subscribed: boolean) {
    const { cookie, userId } = await this.requireSession();
    const playlist = await this.loadPlaylist(playlistId, cookie);
    if (String(playlist.creator?.userId ?? playlist.userId) === userId) {
      throw new HttpError(400, "自己的歌单无需收藏", "NETEASE_PLAYLIST_IS_OWNED");
    }
    try {
      await callNetease("playlist_subscribe", { id: playlistId, t: subscribed ? 1 : 2, cookie, timestamp: Date.now() });
    } finally {
      await this.invalidatePlaylist(playlistId, userId);
    }
    return { ok: true as const, subscribed };
  }

  async getLyrics(songId: string | number) {
    await this.requireSession();
    return this.getLyricsCached(songId);
  }

  async getSongEncyclopedia(songId: string | number): Promise<SongEncyclopedia> {
    assertNeteaseId(String(songId));
    const cookie = await this.getOptionalCookie();
    const [wikiResult, creatorsResult] = await Promise.allSettled([
      rememberPersistent(`netease:song-wiki:v1:${songId}`, dayTtl, async () => normalizeSongWiki(await callNetease("song_wiki_summary", { id: String(songId), cookie }))),
      rememberPersistent(`netease:song-creators:v1:${songId}`, dayTtl, async () => normalizeSongCreators(await callNetease("song_creators", { id: String(songId), cookie }))),
    ]);
    if (wikiResult.status === "rejected" && creatorsResult.status === "rejected") {
      throw new HttpError(502, "歌曲百科暂时不可用，请稍后重试", "NETEASE_SONG_WIKI_UNAVAILABLE");
    }
    return {
      sections: wikiResult.status === "fulfilled" ? wikiResult.value : [],
      creators: creatorsResult.status === "fulfilled" ? creatorsResult.value : [],
      unavailable: [
        ...(wikiResult.status === "rejected" ? ["wiki" as const] : []),
        ...(creatorsResult.status === "rejected" ? ["creators" as const] : []),
      ],
    };
  }

  async getSongUrl(songId: string | number, level = "lossless") {
    const meta = await this.getStreamMeta(songId, level);
    return meta.url;
  }

  async getStreamMeta(songId: string | number, level = "lossless", refresh = false) {
    // Playback must not depend on a login: NetEase serves free tracks (and the
    // best quality the anonymous session is allowed) without a cookie.
    lastInteractiveStreamAt = Date.now();
    const { cookie, userId } = await this.optionalSession();
    const requested = (qualityOrder.includes(level as QualityLevel) ? level : "lossless") as QualityLevel;
    const requestedIndex = qualityOrder.indexOf(requested);
    const requestedMeta = await this.getSongUrlCached(songId, requested, cookie, userId, refresh);
    if (requestedMeta.url) return requestedMeta;

    // 某些歌曲没有请求档位（例如只有标准/较高），旧实现直接返回 null，
    // 前端表现为“点了没反应”。按歌曲真实存在的低档位逐级回退；详情里
    // 没有档位信息时才盲试所有更低档。
    const knownLower = requestedMeta.availableLevels
      .filter((level) => qualityOrder.indexOf(level) < requestedIndex)
      .sort((left, right) => qualityOrder.indexOf(right) - qualityOrder.indexOf(left));
    // 详情已明确“只有这些档位”时不再盲试；完全不知道档位时才逐级下探。
    const candidates = requestedMeta.availableLevels.length
      ? knownLower
      : qualityOrder.slice(0, requestedIndex).slice().reverse();
    let lastMeta: NeteaseStreamMeta = requestedMeta;
    for (const candidate of candidates) {
      if (neteaseUrlResolveCoolingDown()) break;
      const meta = await this.getSongUrlCached(songId, candidate, cookie, userId);
      if (meta.url) return meta;
      lastMeta = meta;
    }
    return lastMeta ?? {
      url: null,
      bitrate: null,
      sampleRate: null,
      size: null,
      quality: qualityFromLevel(requested),
      currentLevel: null,
      availableLevels: [],
    };
  }

  async setLike(songId: string | number, liked: boolean) {
    const { cookie, userId } = await this.requireSession();
    const neteaseApi = await loadNeteaseApi();
    const likeFn = (neteaseApi as unknown as { like?: (query: Record<string, unknown>) => Promise<unknown> }).like;
    if (!likeFn) throw new HttpError(500, "Netease like API is unavailable", "NETEASE_LIKE_UNAVAILABLE");
    await likeFn({ id: songId, like: liked, cookie, timestamp: Date.now() });
    clearCache(`netease:liked:${userId}`);
    await clearPersistent(`netease:liked:${userId}`);
    await clearPersistent(`netease:liked-times:${userId}`);
    return { ok: true, liked };
  }

  async warmupTracks(songIds: Array<string | number>, level: QualityLevel = "lossless") {
    // Preloading is best-effort: it must keep working for anonymous sessions so
    // a mac install without a NetEase login still gets gapless-friendly URLs.
    if (neteaseUrlResolveCoolingDown()) {
      // 频控冷却期内预取直接让路：用户正在播的那一首不受影响，曲库预取别再火上浇油。
      return 0;
    }
    // 最近 15 秒内有用户主动播放/读取元数据：把配额留给当前歌曲。
    if (Date.now() - lastInteractiveStreamAt < 15_000) return 0;
    const { cookie, userId } = await this.optionalSession();
    const uniqueIds = Array.from(new Set(songIds.map(String).filter(Boolean))).slice(0, 160);
    let cached = 0;
    // 单并发 + 间隔：预取只是后台优化，不能和用户正在点的歌曲抢带宽/触发风控。
    await promisePool(uniqueIds, 1, async (songId) => {
      if (neteaseUrlResolveCoolingDown()) return;
      await Promise.allSettled([this.getLyricsCached(songId), this.getSongUrlCached(songId, level, cookie, userId)]);
      cached += 1;
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    return cached;
  }

  private async requireSession() {
    const store = await readStore();
    if (!store.neteaseCookie) {
      throw new HttpError(401, "Netease cookie is not configured", "NETEASE_COOKIE_REQUIRED");
    }

    const account = await getNeteaseAccountSummary();
    if (!account.userId) {
      throw new HttpError(401, "Netease account is unavailable", "NETEASE_ACCOUNT_UNAVAILABLE");
    }

    return { cookie: store.neteaseCookie, userId: account.userId };
  }

  /**
   * Playback-only session: a missing or broken login must not block streams,
   * because NetEase serves free tracks to anonymous callers. The cache key still
   * separates the anonymous slice from every real account so a public URL is
   * never mixed with a private-cloud one.
   */
  private async optionalSession(): Promise<{ cookie: string; userId: string }> {
    const store = await readStore();
    const cookie = store.neteaseCookie ?? "";
    if (!cookie) return { cookie, userId: "anonymous" };
    try {
      const account = await getNeteaseAccountSummary();
      return { cookie, userId: account.userId ?? "anonymous" };
    } catch {
      return { cookie, userId: "anonymous" };
    }
  }

  private async getOptionalCookie() {
    const store = await readStore();
    return store.neteaseCookie ?? undefined;
  }

  private async getOptionalUserId() {
    if (!(await this.getOptionalCookie())) return null;
    try { return (await getNeteaseAccountSummary()).userId; } catch { return null; }
  }

  private async loadPlaylist(playlistId: string, cookie?: string) {
    assertNeteaseId(playlistId);
    // Always revalidate ownership and metadata with the provider before a write.
    const body = await callNetease("playlist_detail", { id: playlistId, cookie, timestamp: Date.now() });
    const playlist = body.playlist as NeteasePlaylist | undefined;
    if (!playlist?.id) throw new HttpError(404, "歌单不存在或暂不可访问", "NETEASE_PLAYLIST_UNAVAILABLE");
    return playlist;
  }

  private async requireOwnedPlaylist(playlistId: string) {
    const { cookie, userId } = await this.requireSession();
    const playlist = await this.loadPlaylist(playlistId, cookie);
    if (String(playlist.creator?.userId ?? playlist.userId ?? "") !== userId) {
      throw new HttpError(403, "只能编辑自己创建的歌单", "NETEASE_PLAYLIST_NOT_OWNED");
    }
    return { cookie, userId, playlist };
  }

  private async invalidatePlaylist(playlistId: string, userId: string) {
    clearCache(`netease:playlists:v2:${userId}`);
    clearCache(`netease:user-playlists:${userId}:`);
    // Playlist count/subscribed/cover metadata can occur in public search pages.
    clearCache("netease:search:mode:playlists:");
    await Promise.all([
      clearPersistent(`netease:playlist-tracks:v2:${playlistId}`),
      clearPersistent(`netease:playlist-tracks:v3:${playlistId}:`),
      clearPersistent("netease:search:playlists:"),
      clearPersistent(`netease:liked:v2:${userId}`),
      clearPersistent(`netease:liked-times:${userId}`),
    ]);
  }

  private async getLikedTimeMap(userId: string | number, cookie: string) {
    return rememberPersistent(`netease:liked-times:${userId}`, shortTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const playlists = await neteaseApi.user_playlist({ uid: userId, cookie, limit: 1 });
      const likedPlaylist = ((playlists.body?.playlist as NeteasePlaylist[] | undefined) ?? [])[0];
      if (!likedPlaylist?.id) return {} as Record<string, number>;

      const detail = await neteaseApi.playlist_detail({ id: likedPlaylist.id, cookie });
      const trackIds = ((detail.body?.playlist as { trackIds?: NeteaseTrackId[] } | undefined)?.trackIds ?? []).slice(
        0,
        maxLikedTracks,
      );
      return trackIds.reduce<Record<string, number>>((result, item) => {
        if (!item.id) return result;
        const likedAt = item.time ?? item.at ?? item.t;
        if (typeof likedAt === "number" && likedAt > 0) result[String(item.id)] = likedAt;
        return result;
      }, {});
    }).then((items) => new Map(Object.entries(items)));
  }

  private async attachCachedMetadata(tracks: ProviderTrack[]) {
    return tracks.map((track) => ({ ...track, bpm: track.bpm ?? null }));
  }

  private async getLyricsCached(songId: string | number): Promise<LyricLine[]> {
    const key = `netease:lyrics:v5:${songId}`;
    const cached = await getPersistent<LyricLine[]>(key);
    if (Array.isArray(cached) && cached.length > 0) return cached;

    const emptyUntil = lyricsEmptyUntil.get(key);
    if (emptyUntil !== undefined) {
      if (emptyUntil > Date.now()) return [];
      lyricsEmptyUntil.delete(key);
    }

    const pending = lyricsPending.get(key);
    if (pending) return pending;

    const request = fetchNeteaseLyrics(songId)
      .then(async (lines) => {
        if (lines.length > 0) {
          lyricsEmptyUntil.delete(key);
          await setPersistent(key, weekTtl, lines);
          return lines;
        }
        if (lyricsEmptyUntil.size >= 500) {
          const oldest = lyricsEmptyUntil.keys().next().value;
          if (oldest !== undefined) lyricsEmptyUntil.delete(oldest);
        }
        lyricsEmptyUntil.set(key, Date.now() + LYRICS_EMPTY_TTL_MS);
        return [];
      })
      .finally(() => {
        lyricsPending.delete(key);
      });

    lyricsPending.set(key, request);
    return request;
  }

  private async getSongUrlCached(
    songId: string | number,
    level: QualityLevel,
    cookie: string,
    userId: string,
    refresh = false,
  ): Promise<NeteaseStreamMeta> {
    const key = `netease:url:v3:${userId}:${songId}:${level}`;
    if (refresh) {
      await clearPersistent(key);
      streamUrlPending.delete(key);
    } else {
      const cached = await getPersistent<NeteaseStreamMeta>(key);
      // 旧版本会把 url:null 也写进缓存；这里只接受真正可播放的旧条目。
      if (cached?.url) return cached;
    }
    const pending = streamUrlPending.get(key);
    if (pending) return pending;

    let request: Promise<NeteaseStreamMeta>;
    request = (async () => {
      // Private cloud uploads can have no entry in the public song catalogue.
      // Resolve their own metadata before asking the normal URL endpoint. The
      // cloud-disk fallback needs a real session, so an anonymous request keeps
      // the original failure instead of replacing it with a login error.
      const song = await this.getSongDetailCached(songId, cookie).catch(async (error: unknown) => {
        if (!(error instanceof HttpError && error.status === 404) || !cookie) throw error;
        return cloudSongToSong(await this.getCloudSongCached(String(songId), cookie, userId));
      });
      const neteaseApi = await loadNeteaseApi();
      // eapi 通道在部分网络会被网易云判为“环境异常”（-460），而同一账号
      // 的 api 通道可以正常拿到标准/较高/极高/无损/Hi-Res 地址。播放地址
      // 必须走 api；登录、搜索等仍保持各自默认通道。
      const response = await neteaseApi.song_url_v1(await withNeteaseIdentity({
        id: songId,
        level: level as never,
        cookie,
        crypto: "api",
      })).catch((error: unknown) => {
        throw classifyNeteaseUrlError(error);
      });
      const data = response.body?.data as
        | Array<{
            url?: string | null;
            br?: number;
            sr?: number;
            size?: number;
            level?: string;
            time?: number | null;
            freeTrialInfo?: { start?: number; end?: number } | null;
          }>
        | undefined;
      const stream = data?.[0];
      const actualLevel = normalizeLevel(stream?.level) ?? (stream?.url ? level : null);
      const freeTrial = stream?.freeTrialInfo;
      const streamDurationMs = Number(stream?.time ?? 0);
      const fullDurationMs = Number(song?.dt ?? song?.duration ?? 0);
      const isTrial = Boolean(
        freeTrial ||
          (fullDurationMs > 60_000 && streamDurationMs > 0 && streamDurationMs <= 36_000),
      );
      const trialDurationSec = isTrial
        ? Math.max(
            1,
            Math.round(
              (freeTrial?.end ?? (streamDurationMs > 0 ? streamDurationMs / 1000 : 30)) -
                (freeTrial?.start ?? 0),
            ),
          )
        : null;
      const meta = {
        url: stream?.url ?? null,
        bitrate: normalizeBitrate(stream?.br),
        sampleRate: normalizeSampleRate(stream?.sr),
        size: typeof stream?.size === "number" ? Math.round(stream.size) : null,
        quality: qualityFromLevel(actualLevel),
        currentLevel: actualLevel,
        availableLevels: uniqueLevels([...availableLevelsFromSong(song), ...(actualLevel ? [actualLevel] : [])]),
        ...(isTrial ? { isTrial: true, trialDurationSec } : {}),
      } satisfies NeteaseStreamMeta;
      if (meta.url) await setPersistent(key, 25 * 60_000, meta);
      return meta;
    })().finally(() => {
      if (streamUrlPending.get(key) === request) streamUrlPending.delete(key);
    });
    streamUrlPending.set(key, request);
    return request;
  }

  private async getSongDetailCached(songId: string | number, cookie: string) {
    return rememberPersistent(`netease:song-detail:${songId}`, dayTtl, async () => {
      const neteaseApi = await loadNeteaseApi();
      const detail = await neteaseApi.song_detail({ ids: String(songId), cookie: cookie || undefined });
      const song = (detail.body?.songs as NeteaseSong[] | undefined)?.[0];
      if (!song) throw new HttpError(404, "Track detail is unavailable", "NETEASE_TRACK_DETAIL_UNAVAILABLE");
      return song;
    });
  }

  async getMvMeta(
    songId: string,
    options: { qn?: number; refresh?: boolean } = {},
  ): Promise<SourceVideoMeta> {
    assertNeteaseId(songId);
    const cookie = (await this.getOptionalCookie()) ?? "";
    let mvId = mvIdCache.get(songId) ?? 0;

    if (!mvId) {
      const missingUntil = mvMissingCache.get(songId);
      if (!options.refresh && missingUntil && missingUntil > Date.now()) {
        throw new SourceError("UNAVAILABLE", "当前网易云歌曲暂无官方 MV", { source: "netease" });
      }
      mvMissingCache.delete(songId);

      const song = await this.getSongDetailCached(songId, cookie);
      mvId = nonnegativeNumber(song.mv) || nonnegativeNumber(song.mvid) || 0;

      if (!mvId && song.name) {
        const artistNames = (song.ar ?? song.artists ?? []).map((a) => a.name).filter(Boolean);
        const primaryArtist = artistNames[0] ?? "";
        const keywords = `${song.name} ${primaryArtist}`.trim();
        try {
          const searchBody = await callNetease("cloudsearch", {
            keywords,
            type: 1004,
            limit: 5,
            offset: 0,
            cookie: cookie || undefined,
          });
          const mvs = ((searchBody.result as { mvs?: Array<{ id?: number; name?: string; artistName?: string }> } | undefined)?.mvs ?? []);
          const matched = mvs.find((mv) =>
            mv.id && matchMvCandidate(song.name, artistNames, mv.name ?? "", mv.artistName ?? ""),
          );
          if (matched?.id) mvId = Number(matched.id);
        } catch {
          // MV fallback search is best-effort.
        }
      }

      if (mvId > 0) {
        rememberNeteaseMvId(songId, mvId);
      } else {
        if (mvMissingCache.size >= 1000) {
          const oldest = mvMissingCache.keys().next().value;
          if (oldest !== undefined) mvMissingCache.delete(oldest);
        }
        mvMissingCache.set(songId, Date.now() + MV_MISSING_TTL_MS);
        throw new SourceError("UNAVAILABLE", "当前网易云歌曲暂无官方 MV", { source: "netease" });
      }
    }

    const detailBody = await rememberPersistent(`netease:mv-detail:${mvId}`, 2 * 60 * 60_000, async () => {
      const neteaseApi = await loadNeteaseApi();
      const response = await neteaseApi.mv_detail(await withNeteaseIdentity({ mvid: mvId, cookie: cookie || undefined }));
      return response.body as { data?: { brs?: Array<{ br?: number }> | Record<string, unknown> } } | undefined;
    }).catch(() => undefined);
    // The quality list is advisory. Only mv_url decides whether this user
    // can actually play the video.
    const brs = detailBody?.data?.brs;
    const rawBrs = Array.isArray(brs) ? brs.map(entry => Number(entry?.br)) :
      brs && typeof brs === "object" ? Object.keys(brs).map(Number) : [];
    const uniqueBrs = [...new Set(rawBrs.filter(br => Number.isInteger(br) && br > 0 && br <= 4320))].sort((a, b) => b - a);
    const availableQualities: SourceVideoQuality[] = uniqueBrs.map((br) => ({ id: br, label: `${br}P` }));

    const requestedBr = options.qn || uniqueBrs[0] || 1080;

    const cacheKey = `${mvId}:${requestedBr}`;
    if (!options.refresh) {
      const cached = mvUrlCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.meta;
      mvUrlCache.delete(cacheKey);
    } else {
      mvUrlCache.delete(cacheKey);
    }

    const neteaseApi = await loadNeteaseApi();
    const mvUrlFn = (neteaseApi as unknown as {
      mv_url?: (query: Record<string, unknown>) => Promise<{ body?: { data?: { url?: string | null; r?: number } } }>;
    }).mv_url;
    if (!mvUrlFn) {
      throw new SourceError("UNAVAILABLE", "网易云 MV 解析模块不可用", { source: "netease" });
    }

    const candidateBrs = [...new Set([requestedBr, ...uniqueBrs, 1080, 720, 480, 240].filter((br) => br > 0 && br <= requestedBr))];
    for (const br of candidateBrs) {
      try {
        const res = await mvUrlFn(await withNeteaseIdentity({ id: mvId, r: br, cookie: cookie || undefined }));
        const data = res.body?.data;
        const rawUrl = firstMvUrl(data?.url);
        if (!rawUrl) continue;
        const actualBr = Number(data?.r ?? br) || br;
        const meta: SourceVideoMeta = {
          url: rawUrl.replace(/^http:/i, "https:"),
          mimeType: "video/mp4",
          mode: "muxed",
          quality: `${actualBr}P`,
          qualityId: actualBr,
          availableQualities: uniqueBrs.includes(actualBr) ? availableQualities
            : [...availableQualities, { id: actualBr, label: `${actualBr}P` }].sort((a, b) => b.id - a.id),
          expiresAt: Date.now() + MV_URL_TTL_MS,
        };
        if (mvUrlCache.size >= 400) {
          const oldest = mvUrlCache.keys().next().value;
          if (oldest !== undefined) mvUrlCache.delete(oldest);
        }
        mvUrlCache.set(cacheKey, { meta, expiresAt: meta.expiresAt! });
        return meta;
      } catch {
        // Try next bitrate candidate.
      }
    }

    throw new SourceError("UNAVAILABLE", "该 MV 暂时无法播放或受版权限制", { source: "netease" });
  }
}

export function normalizeSong(song: NeteaseSong, extra: Partial<ProviderTrack> = {}): ProviderTrack {
  const availableLevels = availableLevelsFromSong(song);
  const currentLevel = extra.currentLevel ?? availableLevels.filter((level) => level !== "jymaster").at(-1) ?? null;
  const qualityInfo = qualityInfoForLevel(song, currentLevel) ?? song.hr ?? song.sq ?? song.h ?? song.m ?? song.l ?? null;
  const mvId = nonnegativeNumber(song.mv) || nonnegativeNumber(song.mvid);
  const hasMv = mvId != null && mvId > 0;
  if (hasMv && song.id != null) {
    rememberNeteaseMvId(String(song.id), mvId);
  }
  return {
    id: String(song.id),
    title: song.name,
    artist: (song.ar ?? song.artists ?? []).map((artist) => artist.name).join(" / ") || "Unknown Artist",
    album: song.al?.name ?? song.album?.name ?? "Unknown Album",
    albumId: song.al?.id != null ? String(song.al.id) : song.album?.id != null ? String(song.album.id) : null,
    artistIds: (song.ar ?? song.artists ?? []).flatMap((artist) => artist.id == null ? [] : [String(artist.id)]),
    matchedLyric: normalizeMatchedLyric(song.lyrics),
    vip: (song.fee ?? song.privilege?.fee) === 1,
    duration: Math.round((song.dt ?? song.duration ?? 0) / 1000),
    quality: qualityFromLevel(currentLevel),
    source: "netease",
    streamUrl: `/api/providers/netease/tracks/${song.id}/stream`,
    ...(hasMv ? { hasVideo: true, videoUrl: `/api/sources/netease/tracks/${song.id}/video` } : {}),
    coverUrl: song.al?.picUrl ?? song.album?.picUrl ?? null,
    likedAt: extra.likedAt ?? null,
    bpm: normalizeBpm(extra.bpm ?? song.bpm),
    bitrate: extra.bitrate ?? normalizeBitrate(qualityInfo?.br ?? qualityInfo?.bitrate),
    sampleRate: extra.sampleRate ?? normalizeSampleRate(qualityInfo?.sr ?? qualityInfo?.sampleRate),
    currentLevel,
    availableLevels,
  };
}

function cloudSongToSong(record: NeteaseCloudSong): NeteaseSong {
  const song = record.simpleSong;
  const artist = song?.ar ?? song?.artists;
  const album = song?.al ?? song?.album;
  return {
    ...song,
    // Use the upload ID, even when simpleSong points at a matched public song.
    id: record.songId ?? song?.id ?? "",
    name: record.songName || song?.name || record.fileName?.replace(/\.[^.]+$/, "") || "未命名歌曲",
    ar: artist?.some((item) => item.name) ? artist : [{ name: record.artist || "未知歌手" }],
    al: { ...album, name: album?.name || record.album || "未知专辑" },
  };
}

export function normalizeCloudSong(record: NeteaseCloudSong): ProviderCloudTrack {
  const song = cloudSongToSong(record);
  return {
    track: normalizeSong(song, { bitrate: normalizeBitrate(record.bitrate) }),
    fileName: record.fileName || song.name,
    fileSize: nonnegativeNumber(record.fileSize),
    uploadedAt: nonnegativeNumber(record.addTime),
  };
}

function nonnegativeNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

function rememberNeteaseMvId(songId: string, mvId: number) {
  if (!songId || !Number.isSafeInteger(mvId) || mvId <= 0) return;
  if (mvIdCache.size >= MV_ID_CACHE_MAX) {
    const oldest = mvIdCache.keys().next().value;
    if (oldest !== undefined) mvIdCache.delete(oldest);
  }
  mvIdCache.set(songId, mvId);
  mvMissingCache.delete(songId);
}

function normalizeMvMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s\-_·・()（）[\]【】'"`,.!！?？:：/\\]+/g, "")
    .trim();
}

export function matchMvCandidate(
  songName: string,
  artistNames: string[],
  mvName: string,
  mvArtist: string,
): boolean {
  const normSong = normalizeMvMatchText(songName);
  const normMv = normalizeMvMatchText(mvName);
  if (!normSong || !normMv) return false;
  const titleMatch = normMv === normSong || normMv.startsWith(normSong) || normSong.startsWith(normMv);
  if (!titleMatch) return false;
  const normMvArtist = normalizeMvMatchText(mvArtist);
  if (!normMvArtist) return false;
  return artistNames.some((artist) => {
    const normArtist = normalizeMvMatchText(artist);
    return Boolean(normArtist) && (normMvArtist.includes(normArtist) || normArtist.includes(normMvArtist));
  });
}

function normalizeBpm(value: unknown): number | null {
  const bpm = nonnegativeNumber(value);
  return bpm != null && bpm > 0 ? bpm : null;
}

function normalizeStyleCover(value?: string | null): string | null {
  if (!value) return null;
  if (value.startsWith("yyimgs/")) return `https://p1.music.126.net/${value.slice("yyimgs/".length)}`;
  return /^https?:\/\//.test(value) ? value.replace(/^http:/, "https:") : null;
}

function availableLevelsFromSong(song: NeteaseSong): QualityLevel[] {
  const levels = qualityOrder.filter((level) => {
    switch (level) {
      case "standard":
        return Boolean(song.l);
      case "higher":
        return Boolean(song.m);
      case "exhigh":
        return Boolean(song.h);
      case "lossless":
        return Boolean(song.sq);
      case "hires":
        return Boolean(song.hr);
      case "jymaster":
        return Boolean(song.jymaster);
      default:
        return false;
    }
  });
  const maxBitrate = Math.max(Number(song.privilege?.maxbr ?? 0), Number(song.privilege?.playMaxbr ?? 0));
  if ((maxBitrate >= 999_000 || song.privilege?.maxBrLevel === "jymaster" || song.privilege?.playMaxBrLevel === "jymaster") && !levels.includes("jymaster")) {
    levels.push("jymaster");
  }
  return levels;
}

function qualityInfoForLevel(song: NeteaseSong, level: QualityLevel | null | undefined) {
  switch (level) {
    case "standard":
      return song.l;
    case "higher":
      return song.m;
    case "exhigh":
      return song.h;
    case "lossless":
      return song.sq;
    case "hires":
      return song.hr;
    case "jymaster":
      return song.jymaster;
    default:
      return song.hr ?? song.sq ?? song.h ?? song.m ?? song.l ?? song.jymaster ?? null;
  }
}

function normalizeLevel(value?: string | null): QualityLevel | null {
  if (!value) return null;
  if (qualityOrder.includes(value as QualityLevel)) return value as QualityLevel;
  return null;
}

export function qualityFromLevel(level: QualityLevel | null | undefined): ProviderTrack["quality"] {
  switch (level) {
    case "jymaster":
      return "臻品";
    case "hires":
      return "Hi-Res";
    case "lossless":
      return "Lossless";
    default:
      return "320K";
  }
}

function normalizeBitrate(value?: number) {
  if (!value || !Number.isFinite(value)) return null;
  const bps = value > 10_000 ? Math.round(value) : Math.round(value * 1000);
  return quantizeBitrate(bps);
}

function normalizeSampleRate(value?: number) {
  if (!value || !Number.isFinite(value)) return null;
  return Math.round(value);
}

function normalizePlaylist(playlist: NeteasePlaylist, currentUserId?: string): ProviderPlaylist {
  const ownerId = playlist.creator?.userId ?? playlist.userId ?? null;
  const owned = Boolean(currentUserId && ownerId != null && String(ownerId) === String(currentUserId));
  return {
    id: String(playlist.id),
    name: playlist.name,
    source: "netease",
    trackCount: playlist.trackCount ?? 0,
    subscribed: Boolean(playlist.subscribed),
    ownerId: ownerId == null ? null : String(ownerId),
    owned,
    canEdit: owned && playlist.specialType !== 5,
    coverColor: "#d85f6a",
    coverUrl: playlist.coverImgUrl ?? null,
    description: playlist.description ?? "",
    creatorName: playlist.creator?.nickname ?? "",
    tags: playlist.tags ?? [],
  };
}

function uniqueLevels(levels: QualityLevel[]) {
  return qualityOrder.filter((level) => levels.includes(level));
}

const NETEASE_PLACEHOLDER_AVATAR_RE = /(?:5639395138885805\.jpg|109951165434255510\.jpg|default_avatar)/i;

/** Rejects empty URLs and NetEase's default blank silhouette artist images. */
export function sanitizeNeteaseArtistAvatar(url?: string | null): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || NETEASE_PLACEHOLDER_AVATAR_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeArtist(artist: NeteaseArtist): ProviderArtist {
  return {
    id: String(artist.id),
    name: artist.name,
    source: "netease",
    avatarUrl:
      sanitizeNeteaseArtistAvatar(artist.avatar) ??
      sanitizeNeteaseArtistAvatar(artist.cover) ??
      sanitizeNeteaseArtistAvatar(artist.picUrl) ??
      sanitizeNeteaseArtistAvatar(artist.img1v1Url) ??
      null,
    trackCount: artist.musicSize ?? null,
    albumCount: artist.albumSize ?? null,
  };
}

function normalizeUser(user: NeteaseUser): ProviderUser {
  return {
    id: String(user.userId), nickname: user.nickname, avatarUrl: user.avatarUrl ?? null,
    signature: user.signature ?? "", playlistCount: user.playlistCount ?? null,
    followCount: user.follows ?? null, followerCount: user.followeds ?? null,
  };
}

function normalizeMatchedLyric(lyrics?: string[] | string): string | null {
  const lines = Array.isArray(lyrics) ? lyrics : lyrics ? [lyrics] : [];
  // Provider matches may contain <b>/<em> emphasis. Return plain text so the
  // renderer never needs to trust provider HTML for a lyric preview.
  const line = lines.find((item) => /<(?:b|em)>/i.test(item)) ?? lines.find((item) => item.trim());
  return line ? line.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim().slice(0, 200) || null : null;
}

function normalizeAlbum(album: NeteaseAlbum): ProviderAlbum {
  const artists = album.artists?.length ? album.artists : album.artist ? [album.artist] : [];
  return {
    id: String(album.id), name: album.name, source: "netease",
    artist: artists.map((artist) => artist.name).filter(Boolean).join(" / ") || "Unknown Artist",
    artistId: (album.artist?.id ?? artists[0]?.id) != null ? String(album.artist?.id ?? artists[0]?.id) : null,
    coverUrl: album.picUrl ?? null, publishTime: album.publishTime ?? null,
    trackCount: album.size ?? null, description: album.description ?? "",
  };
}

function assertNeteaseId(id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new HttpError(400, "网易云资源编号无效", "NETEASE_ID_INVALID");
}

function checkedTrackIds(trackIds: string[], limit = 500) {
  if (!trackIds.length || trackIds.length > limit || new Set(trackIds).size !== trackIds.length) {
    throw new HttpError(400, `请选择 1–${limit} 首不重复的歌曲`, "NETEASE_TRACK_IDS_INVALID");
  }
  trackIds.forEach(assertNeteaseId);
  return trackIds;
}

/** Older NCM modules wrap responses; validate both outer and inner codes. */
function isNeteaseRateLimited(error: unknown): boolean {
  const upstream = error as { body?: { code?: number; message?: string; msg?: string }; status?: number } | null;
  const code = Number(upstream?.body?.code ?? upstream?.status ?? 0);
  const text = String(upstream?.body?.message ?? upstream?.body?.msg ?? "");
  return code === 405 || /操作频繁/.test(text);
}

async function callNetease(name: string, query: Record<string, unknown>): Promise<Record<string, unknown>> {
  const neteaseApi = await loadNeteaseApi();
  const fn = (neteaseApi as unknown as Record<string, (query: Record<string, unknown>) => Promise<{ body?: Record<string, unknown> }>>)[name];
  if (!fn) throw new HttpError(501, "当前网易云接口不支持该功能", "NETEASE_API_UNAVAILABLE");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await withNeteaseTimeout(fn(await withNeteaseIdentity(query)));
      let body = response.body ?? {};
      if (body.body && typeof body.body === "object") body = body.body as Record<string, unknown>;
      checkNeteaseBody(body);
      // playlist_cover_update always wraps code=200, even for a rejected update.
      if (body.data && typeof body.data === "object") checkNeteaseBody(body.data as Record<string, unknown>);
      return body;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (attempt === 0 && isNeteaseRateLimited(error)) {
        await new Promise((resolve) => setTimeout(resolve, 1_200));
        continue;
      }
      const upstream = error as { body?: Record<string, unknown>; message?: string } | null;
      if (upstream?.body) checkNeteaseBody(upstream.body);
      throw new HttpError(502, String(upstream?.body?.message ?? upstream?.body?.msg ?? upstream?.message ?? "网易云请求失败，请稍后重试"), "NETEASE_REQUEST_FAILED");
    }
  }
  throw new HttpError(502, "网易云请求失败，请稍后重试", "NETEASE_REQUEST_FAILED");
}

function withNeteaseTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new HttpError(504, "网易云响应超时，请稍后重试", "NETEASE_TIMEOUT")), 10_000);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * 网易云对播放地址解析接口有频控（405 操作频繁）与 IP 风控（-460 网络风险）。
 * 曲库预取一次翻页就会打几十上百次解析，触发 405 后必须整体退避，否则越打越死。
 */
const urlResolveCooldown = { until: 0 };
const urlResolveCooldownMs = 60_000;

export function neteaseUrlResolveCoolingDown(): boolean {
  return Date.now() < urlResolveCooldown.until;
}

function classifyNeteaseUrlError(error: unknown): Error {
  const upstream = error as { body?: { code?: number; message?: string; msg?: string }; message?: string } | null;
  const code = Number(upstream?.body?.code ?? 0);
  const text = String(upstream?.body?.message ?? upstream?.body?.msg ?? "");
  if (code === 405 || /操作频繁/.test(text)) {
    urlResolveCooldown.until = Date.now() + urlResolveCooldownMs;
    return new HttpError(429, "网易云暂时限制了请求频率，请等十几秒再试", "NETEASE_RATE_LIMITED");
  }
  if (code === -460 || code === 460 || /网络环境存在风险/.test(text)) {
    return new HttpError(502, "网易云检测到网络环境风险：海外或云主机出口请在 设置 → 播放源 配置网络环境补偿，或稍后再试", "NETEASE_RISK_CONTROL");
  }
  if (upstream?.body) {
    try {
      checkNeteaseBody(upstream.body);
    } catch (wrapped) {
      return wrapped instanceof Error ? wrapped : new HttpError(502, "网易云请求失败，请稍后重试", "NETEASE_REQUEST_FAILED");
    }
  }
  return new HttpError(502, String(text || upstream?.message || "网易云请求失败，请稍后重试"), "NETEASE_REQUEST_FAILED");
}

/**
 * SDK 的网络层错误（axios AggregateError / ECONNRESET 等，没有 body）是瞬时
 * 抖动，直接 502 表现为前端"搜索没反应"。业务错误（带 body）不重试；
 * 网络错误最多重试两次（400ms/800ms 退避），覆盖冷启动首击。
 */
async function retryOnNetworkError<T>(attempt: () => Promise<T>): Promise<T> {
  for (let round = 0; ; round += 1) {
    try {
      return await attempt();
    } catch (error) {
      const upstream = error as { body?: unknown };
      const rateLimited = isNeteaseRateLimited(error);
      if ((upstream?.body && !rateLimited) || round >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, rateLimited ? 1_200 * (round + 1) : 400 * (round + 1)));
    }
  }
}

function checkNeteaseBody(body: Record<string, unknown>) {
  if (body.code == null || Number(body.code) === 200) return;
  const code = Number(body.code);
  const status = code === 301 || code === 401 ? 401 : code === 403 ? 403 : code === 404 ? 404 : code === 405 ? 429 : 502;
  const fallback = status === 401 ? "请重新登录网易云" : status === 403 ? "网易云拒绝了操作，请检查歌单权限或稍后重试" : status === 429 ? "网易云请求过于频繁，请稍后再试" : "网易云暂时无法完成该请求";
  throw new HttpError(status, String(body.message ?? body.msg ?? fallback), "NETEASE_REQUEST_FAILED");
}

function shuffleSongs(songs: NeteaseSong[]) {
  const copy = [...songs];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function chunk<T>(items: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function promisePool<T>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<void>) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      const item = items[index];
      cursor += 1;
      await worker(item, index);
    }
  });
  await Promise.all(workers);
}

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const neteaseClient = new NeteaseClient();
