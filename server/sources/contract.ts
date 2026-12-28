import type { ProviderAlbum, ProviderArtist, ProviderPlaylist, ProviderTrack } from "../providers/musicProvider";
import type { LyricLine } from "../../src/lib/lyricTypes";
import { HttpError } from "../utils/httpError";

/**
 * Identifiers for built-in sources, including Private Cloud (OpenSubsonic & WebDAV).
 */
export const BUILTIN_SOURCE_IDS = ["netease", "qq", "bilibili", "youtube", "subsonic", "webdav"] as const;

export type BuiltinSourceId = (typeof BUILTIN_SOURCE_IDS)[number];

/**
 * Dynamic plugin-backed source id (`plugin:<shortId>`).
 */
export type PluginSourceId = `plugin:${string}`;

export type SourceId = BuiltinSourceId | PluginSourceId;

export const SOURCE_IDS: readonly BuiltinSourceId[] = BUILTIN_SOURCE_IDS;

const PLUGIN_SHORT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function isBuiltinSourceId(value: string): value is BuiltinSourceId {
  return (BUILTIN_SOURCE_IDS as readonly string[]).includes(value);
}

export function isPluginSourceId(value: string): value is PluginSourceId {
  if (!value.startsWith("plugin:")) return false;
  const shortId = value.slice("plugin:".length);
  return PLUGIN_SHORT_ID_RE.test(shortId);
}

export function isSourceId(value: string): value is SourceId {
  return isBuiltinSourceId(value) || isPluginSourceId(value);
}

/**
 * A track identity is `<source>:<externalId>`. Built-in sources split on the
 * first colon, while dynamic plugin sources use `<plugin:<shortId>>:<externalId>`
 * and split on the second colon.
 */
export type TrackKey = `${SourceId}:${string}`;

export type ParsedTrackKey = { source: SourceId; externalId: string };

export function formatTrackKey(source: SourceId, externalId: string): TrackKey {
  return `${source}:${externalId}`;
}

/** Returns null for malformed keys instead of throwing; callers decide fallbacks. */
export function parseTrackKey(key: string): ParsedTrackKey | null {
  if (key.startsWith("plugin:")) {
    const secondSeparator = key.indexOf(":", "plugin:".length);
    if (secondSeparator <= "plugin:".length) return null;
    const source = key.slice(0, secondSeparator);
    const externalId = key.slice(secondSeparator + 1);
    if (!isPluginSourceId(source) || !externalId) return null;
    return { source, externalId };
  }

  const separator = key.indexOf(":");
  if (separator <= 0) return null;
  const source = key.slice(0, separator);
  const externalId = key.slice(separator + 1);
  if (!isBuiltinSourceId(source) || !externalId) return null;
  return { source, externalId };
}

/**
 * JSON-serializable egress policy for upstream CDN streaming so workers never
 * pass non-serializable fetch callbacks across thread/process boundaries.
 */
export type StreamEgress =
  | "direct"
  | "public"
  | "system"
  | { proxyUrl: string };

export type SourceTrait =
  | "source.core"
  | "source.video"
  | "auth.qr"
  | "auth.cookie"
  | "auth.credentials"
  | "collection.liked"
  | "collection.playlists"
  | "discovery.daily"
  | "discovery.explore"
  | "discovery.radar"
  | "storage.cloudDrive"
  | "media.lyrics"
  | "extension.neteaseListenTogether";

export type AriaLevel = "standard" | "higher" | "exhigh" | "lossless" | "hires" | "jymaster";

export const ARIA_LEVELS: readonly AriaLevel[] = ["standard", "higher", "exhigh", "lossless", "hires", "jymaster"];

export function isAriaLevel(value: string): value is AriaLevel {
  return (ARIA_LEVELS as readonly string[]).includes(value);
}

/** Levels ordered from lowest to highest; used for graceful degradation. */
export function levelsUpTo(level: AriaLevel | null | undefined): AriaLevel[] {
  if (!level) return [];
  const index = ARIA_LEVELS.indexOf(level);
  return index < 0 ? [] : ARIA_LEVELS.slice(0, index + 1);
}

export type SourceSearchMode = "tracks" | "artists" | "playlists" | "albums";

export type SourceCapabilities = {
  /** Search modes this source can answer. Unsupported modes return empty data. */
  searchModes: SourceSearchMode[];
  playback: boolean;
  lyrics: boolean;
  wordLyrics: boolean;
  account: boolean;
  liked: boolean;
  playlistsRead: boolean;
  playlistsWrite: boolean;
  recommendations: boolean;
  artistDetail: boolean;
  albumDetail: boolean;
  qualitySelection: boolean;
  /** Muxed video stream in addition to the audio stream. */
  videoPlayback: boolean;
  /** Whether Listen Together may broadcast a CDN directUrl across peers (false for private cloud/local/YouTube). */
  directShareable?: boolean;
  /** Whether requests use an isolated per-source proxy configuration. */
  usesDedicatedProxy?: boolean;
  /** True for untrusted community scripts executed inside QuickJS-WASM (triggers AriaRoom 320kbps default cap). */
  communitySandboxed?: boolean;
};

export type SourceSearchQuery = {
  query: string;
  mode: SourceSearchMode;
  limit: number;
  offset: number;
};

export type SourceSearchPage = {
  tracks: ProviderTrack[];
  artists: ProviderArtist[];
  playlists: ProviderPlaylist[];
  albums?: ProviderAlbum[];
};

export type SourceAccount = {
  connected: boolean;
  nickname: string | null;
  userId: string | null;
  avatarUrl: string | null;
  isVip?: boolean;
};

export type SourceQrLoginStart = {
  /** Session handle for checkQrLogin. */
  key: string;
  /** data: URL of the QR image, ready for <img src>. */
  qrImage: string;
  /** Seconds until the QR expires; the caller should offer regeneration. */
  expiresIn: number;
  /**
   * Device-code flows only (YouTube RFC 8628): the short code the user must
   * enter on their phone after scanning; QR-only sources leave this unset.
   */
  userCode?: string;
  /** Device-code flows only: the verification page URL (also in the QR). */
  verificationUrl?: string;
};

export type SourceQrLoginStatus = "waiting" | "scanned" | "expired" | "success";

export type SourceQrLoginCheck = {
  /** Platform status code (66 waiting / 67 scanned / 65 expired / 0 success). */
  code: number;
  status: SourceQrLoginStatus;
  message: string;
  account: SourceAccount | null;
};

/**
 * What a stream proxy needs to fetch audio. `headers` are upstream request
 * headers (Referer/User-Agent/Cookie) and must never reach the renderer; the
 * stream-meta route strips them before responding.
 */
export type SourceStreamMeta = {
  url: string;
  headers?: Record<string, string>;
  /** Upstream MIME type to expose when the CDN sends octet-stream. */
  mimeType?: string | null;
  bitrate?: number | null;
  sampleRate?: number | null;
  size?: number | null;
  quality?: ProviderTrack["quality"] | null;
  currentLevel?: AriaLevel | null;
  availableLevels?: AriaLevel[];
  /** True when provider only returned a 30s preview clip (e.g. NetEase freeTrialInfo). */
  isTrial?: boolean;
  trialDurationSec?: number | null;
  /** Unix ms after which the URL is assumed stale; proxies re-resolve past it. */
  expiresAt?: number | null;
  /**
   * JSON-serializable egress declaration so worker-hosted plugins can pass
   * stream metadata across thread/process boundaries without callbacks.
   */
  egress?: StreamEgress;
  /**
   * Opt-in TLS bypass strictly for user-configured self-hosted servers
   * (e.g. Subsonic / WebDAV NAS with self-signed certificates).
   */
  allowInsecureTls?: boolean;
  /**
   * Strips `Authorization` across HTTP 3xx redirect hops (used by WebDAV /
   * Alist / OpenList when redirecting to external cloud CDNs).
   */
  stripAuthOnRedirect?: boolean;
};

export type SourceVideoQuality = {
  id: number;
  label: string;
  width?: number | null;
  height?: number | null;
  /** Codec string of the stream that will be served for this quality. */
  codecs?: string | null;
};

export type SourceVideoMeta = {
  url: string;
  headers?: Record<string, string>;
  /**
   * Separate DASH audio track. When present the video stream is video-only and
   * the client must play this URL in a synchronised audio element. Muxed
   * streams (durl / progressive MP4) leave this empty.
   */
  audioUrl?: string | null;
  audioQuality?: string | null;
  audioCodecs?: string | null;
  /** Audio levels actually available for this video (FLAC / Dolby / AAC). */
  availableAudioLevels?: AriaLevel[];
  mode?: "muxed" | "dash" | null;
  mimeType?: string | null;
  quality?: string | null;
  /** Platform quality id (Bilibili qn) currently granted. */
  qualityId?: number | null;
  /** Selectable qualities reported by the platform for this video. */
  availableQualities?: SourceVideoQuality[];
  width?: number | null;
  height?: number | null;
  expiresAt?: number | null;
  /**
   * JSON-serializable egress declaration so worker-hosted plugins can pass
   * stream metadata across thread/process boundaries without callbacks.
   */
  egress?: StreamEgress;
  /**
   * Opt-in TLS bypass strictly for user-configured self-hosted servers
   * (e.g. Subsonic / WebDAV NAS with self-signed certificates).
   */
  allowInsecureTls?: boolean;
  /**
   * Strips `Authorization` across HTTP 3xx redirect hops (used by WebDAV /
   * Alist / OpenList when redirecting to external cloud CDNs).
   */
  stripAuthOnRedirect?: boolean;
};

export type SourceManifest = {
  id: SourceId;
  name: string;
  shortName: string;
  version: string;
  /** Hosts the source is allowed to proxy artwork from (suffix match). */
  artworkHosts: string[];
  capabilities: SourceCapabilities;
  /** Declarative capability traits used by Core UI slots and plugin adapters. */
  traits?: SourceTrait[];
};

/**
 * Canonical RFC-001 v1.3 plugin error taxonomy driving circuit breaking and
 * cross-source fallback UX.
 */
export type PluginErrorCode =
  | "NEED_LOGIN"
  | "VIP_ONLY"
  | "REGION_BLOCKED"
  | "TRACK_GONE"
  | "INVALID_CONFIG"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "TIMEOUT";

export type SourceErrorCode =
  | "AUTH_REQUIRED"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "UNSUPPORTED"
  | "TIMEOUT"
  | "UPSTREAM_FAILED"
  | PluginErrorCode;

const SOURCE_ERROR_STATUS: Record<SourceErrorCode, number> = {
  AUTH_REQUIRED: 401,
  NEED_LOGIN: 401,
  VIP_ONLY: 403,
  REGION_BLOCKED: 403,
  RATE_LIMITED: 429,
  UNAVAILABLE: 404,
  TRACK_GONE: 404,
  UNSUPPORTED: 400,
  INVALID_CONFIG: 400,
  TIMEOUT: 504,
  UPSTREAM_FAILED: 502,
  UPSTREAM_ERROR: 502,
};

const SOURCE_TO_PLUGIN_ERROR: Record<SourceErrorCode, PluginErrorCode> = {
  AUTH_REQUIRED: "NEED_LOGIN",
  NEED_LOGIN: "NEED_LOGIN",
  VIP_ONLY: "VIP_ONLY",
  REGION_BLOCKED: "REGION_BLOCKED",
  RATE_LIMITED: "RATE_LIMITED",
  UNAVAILABLE: "TRACK_GONE",
  TRACK_GONE: "TRACK_GONE",
  UNSUPPORTED: "INVALID_CONFIG",
  INVALID_CONFIG: "INVALID_CONFIG",
  TIMEOUT: "TIMEOUT",
  UPSTREAM_FAILED: "UPSTREAM_ERROR",
  UPSTREAM_ERROR: "UPSTREAM_ERROR",
};

const CIRCUIT_BREAKER_PLUGIN_CODES = new Set<PluginErrorCode>([
  "RATE_LIMITED",
  "UPSTREAM_ERROR",
  "TIMEOUT",
]);

export function toPluginErrorCode(code: SourceErrorCode): PluginErrorCode {
  return SOURCE_TO_PLUGIN_ERROR[code];
}

export function isCircuitBreakerErrorCode(code: SourceErrorCode): boolean {
  return CIRCUIT_BREAKER_PLUGIN_CODES.has(toPluginErrorCode(code));
}

export class SourceError extends Error {
  readonly source?: SourceId;
  readonly retryAfterMs?: number;
  readonly pluginCode: PluginErrorCode;

  constructor(
    readonly code: SourceErrorCode,
    message: string,
    options: { source?: SourceId; retryAfterMs?: number; pluginCode?: PluginErrorCode } = {},
  ) {
    super(message);
    this.source = options.source;
    this.retryAfterMs = options.retryAfterMs;
    this.pluginCode = options.pluginCode ?? toPluginErrorCode(code);
  }

  toHttpError(): HttpError {
    return new HttpError(SOURCE_ERROR_STATUS[this.code], this.message, `SOURCE_${this.code}`);
  }
}

export type SourceDiscoveryMood = {
  id: string;
  name: string;
  query: string;
};

export type SourceDiscoveryBundle = {
  quickPicks: ProviderTrack[];
  trendingTracks: ProviderTrack[];
  charts: ProviderPlaylist[];
  playlists: ProviderPlaylist[];
  moods: SourceDiscoveryMood[];
};

/** Only information from playback on this source, never queue or account data. */
export type PlaybackReport = {
  playlistId?: string;
  positionSec: number;
  durationSec: number;
  playedSec: number;
};

export type MusicSource = {
  readonly manifest: SourceManifest;
  healthCheck?(instanceId?: string): Promise<{ ok: boolean; latencyMs?: number; reason?: string; serverVersion?: string }>;
  search(query: SourceSearchQuery, signal?: AbortSignal): Promise<SourceSearchPage>;
  /**
   * Resolve a playable URL. `options.refresh` bypasses any internal URL cache
   * after the stream proxy saw an upstream expiry (403/410).
   */
  resolveStreamMeta(
    trackId: string,
    options: { level?: AriaLevel; refresh?: boolean },
    signal?: AbortSignal,
  ): Promise<SourceStreamMeta>;
  /** Optional muxed video stream (Bilibili). Audio playback uses resolveStreamMeta. */
  resolveVideoMeta?(
    trackId: string,
    options: { level?: AriaLevel; refresh?: boolean; qn?: number },
    signal?: AbortSignal,
  ): Promise<SourceVideoMeta>;
  getLyrics?(trackId: string, signal?: AbortSignal): Promise<LyricLine[]>;
  getAccount?(signal?: AbortSignal): Promise<SourceAccount>;
  reportPlayback?(trackId: string, report: PlaybackReport): Promise<void>;
  getRecentPlays?(): Promise<{ id: string; title: string; artist: string; playedAt: number }[]>;
  /** Account-owned favourites/liked tracks, when the source can read them. */
  getLikedTracks?(): Promise<ProviderTrack[]>;
  /** 账号自己的歌单（B站收藏夹）；只读能力，UI 按 playlistsRead 显示入口。 */
  getPlaylists?(): Promise<ProviderPlaylist[]>;
  /** 歌单曲目详情。B站 playlistId 形如 folder:<id> / season:<mid>:<seasonId>。 */
  getPlaylistTracks?(playlistId: string): Promise<{ title?: string; tracks: ProviderTrack[] }>;
  /** Resolve a pasted platform link (video, album, favourite folder, ...). */
  resolveLink?(url: string): Promise<{ kind: "video" | "folder" | "playlist"; title?: string; tracks: ProviderTrack[] }>;
  /** 收藏/取消收藏（QQ 红心、B站默认收藏夹等）；未实现的源不提供该入口。 */
  setLike?(trackId: string, liked: boolean): Promise<{ ok: boolean; liked: boolean }>;
  /** 歌手详情页（简介 + 基础资料）。 */
  getArtistDetail?(artistId: string): Promise<{ artist: ProviderArtist; description: string; sections: Array<{ title: string; text: string }> }>;
  /** 歌手专辑分页。 */
  getArtistAlbums?(artistId: string, limit: number, offset: number): Promise<{ albums: ProviderAlbum[]; more: boolean }>;
  /** 歌手曲目分页。 */
  getArtistTracks?(artistId: string, limit: number, offset: number): Promise<{ tracks: ProviderTrack[]; more: boolean }>;
  /** 专辑详情 + 曲目。 */
  getAlbum?(albumId: string): Promise<{ album: ProviderAlbum; tracks: ProviderTrack[] }>;
  /** 每日推荐(源内聚实现;网易云走旧路由,这里服务于新源)。 */
  getDailyRecommendTracks?(signal?: AbortSignal, options?: { refresh?: boolean }): Promise<ProviderTrack[]>;
  /** 私人漫游:随机发现,excludeIds 为最近播放的 TrackKey。 */
  getRoamTracks?(limit: number, excludeIds: string[], signal?: AbortSignal): Promise<ProviderTrack[]>;
  /** 探索发现聚合（精选推荐、流行榜单、歌单与流派）。 */
  getDiscovery?(signal?: AbortSignal): Promise<SourceDiscoveryBundle>;
  saveCookie?(cookie: string): Promise<SourceAccount>;
  clearCookie?(): Promise<SourceAccount>;
  startQrLogin?(): Promise<SourceQrLoginStart>;
  checkQrLogin?(key: string): Promise<SourceQrLoginCheck>;
  /**
   * Source-specific extension RPC (e.g. `extension.neteaseListenTogether`).
   * Routed through `POST /api/sources/:sourceId/extension/:action`.
   */
  invokeExtension?(action: string, payload?: unknown): Promise<unknown>;
};

export const SEARCH_TIMEOUT_MS = 8_000;
export const STREAM_RESOLVE_TIMEOUT_MS = 12_000;
export const LYRICS_TIMEOUT_MS = 8_000;
