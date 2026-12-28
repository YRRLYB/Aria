import { navItems, type LyricLine, type Track, type ViewId } from "@/data/music";
import { BILIBILI_LYRICS_ENABLED } from "./features";
import { normalizeBilingualLyrics } from "./lyricNormalize";
import { getLyricStartTime } from "./lyricTiming";
import { readCachedArtworkOverride } from "@/lib/artworkOverrides";
import { neteasePlayback } from "./neteasePlayback";

export type QualityLevel = "standard" | "higher" | "exhigh" | "lossless" | "hires" | "jymaster";
export type BilibiliDefaultVideoQn = 120 | 116 | 80 | 64;
export type BilibiliDefaultAudioLevel = "hires" | "lossless" | "exhigh" | "standard";
export type CoverPalette = { primary: string; secondary: string };
export type PlayerSideView = "lyrics" | "queue";
export type AudioOutputMode = "system" | "shared" | "exclusive";
export type YoutubeStageMode = "native" | "hifi";

export const bilibiliVideoQualityOptions: Array<{ value: string; label: string }> = [
  { value: "120", label: "超清优先 (4K / 1080P60)" },
  { value: "116", label: "高帧率 (1080P 60帧)" },
  { value: "80", label: "高清 (1080P)" },
  { value: "64", label: "流畅 (720P)" },
];

export const bilibiliAudioQualityOptions: Array<{ value: BilibiliDefaultAudioLevel; label: string }> = [
  { value: "hires", label: "Hi-Res / 无损优先" },
  { value: "lossless", label: "杜比全景声 / 无损" },
  { value: "exhigh", label: "极高 (192K)" },
  { value: "standard", label: "标准 (64K)" },
];

export type CachedPlayerState = {
  activeTrackId?: string;
  activeTrackSnapshot?: Track;
  activePalette?: CoverPalette;
  activeView?: ViewId;
  playerSideView?: PlayerSideView;
  playQueueIds?: string[];
  playQueueSnapshots?: Track[];
  currentTime?: number;
  volume?: number;
  qualityLevel?: QualityLevel;
  shuffleEnabled?: boolean;
  repeatMode?: "all" | "one";
  playing?: boolean;
};

const playerCacheKey = "aria-player-state";
const lyricCacheKey = "aria-lyrics-cache";
const audioSettingsKey = "aria-audio-settings";
const coverPaletteCacheKey = "aria-cover-palette-cache-v2";
const maxCoverPaletteCacheEntries = 64;
export const maxCachedQueueTracks = 400;
const DEFAULT_WAVEFORM = [24, 40, 66, 48, 78, 56, 36, 84, 62, 42, 70, 52];
const EMPTY_LYRICS: LyricLine[] = [];
const EMPTY_AVAILABLE_LEVELS: NonNullable<Track["availableLevels"]> = [];
const LEGACY_PLACEHOLDER_LYRIC_TEXTS = new Set([
  "歌词等待同步",
  "网易云歌曲已接入真实账号数据",
  "后续会按歌曲 ID 同步滚动歌词",
  "QQ音乐歌词会在播放时自动获取",
  "B站视频字幕会在播放时自动获取",
  "歌词等待匹配",
  "播放时会自动跨源匹配同步歌词",
  "也可在歌词栏右上角手动搜词绑定",
  "本地歌词等待匹配",
  "可以在本地音乐页联网搜词后绑定",
  "绑定后会保存到本地索引",
]);

export function isLegacyPlaceholderLyrics(lyrics?: LyricLine[]): boolean {
  if (!Array.isArray(lyrics) || !lyrics.length) return false;
  const nonEmpty = lyrics.filter((line) => typeof line?.text === "string" && line.text.trim().length > 0);
  if (!nonEmpty.length) return false;
  return nonEmpty.every((line) => LEGACY_PLACEHOLDER_LYRIC_TEXTS.has(line.text.trim()));
}

export const qualityOptions: Array<{ value: QualityLevel; label: string }> = [
  { value: "standard", label: "标准" },
  { value: "higher", label: "较高" },
  { value: "exhigh", label: "极高" },
  { value: "lossless", label: "无损" },
  { value: "hires", label: "Hi-Res" },
  { value: "jymaster", label: "臻品" },
];

const qualityLevelLabels: Record<QualityLevel, string> = {
  standard: "标准",
  higher: "较高",
  exhigh: "320K",
  lossless: "无损",
  hires: "Hi-Res",
  jymaster: "臻品",
};

const bilibiliQualityLevelLabels: Record<QualityLevel, string> = {
  standard: "64K",
  higher: "132K",
  exhigh: "192K",
  lossless: "杜比",
  hires: "Hi-Res",
  jymaster: "Hi-Res",
};

const youtubeQualityLevelLabels: Record<QualityLevel, string> = {
  standard: "AAC",
  higher: "Opus",
  exhigh: "Opus",
  lossless: "Opus",
  hires: "Opus",
  jymaster: "Opus",
};

export type PlaybackQualitySettings = {
  qualityLevel: QualityLevel;
  hifiEnabled: boolean;
  masterQualityEnabled: boolean;
  bilibiliDefaultAudioLevel?: BilibiliDefaultAudioLevel;
};

// Original recordings stop at Hi-Res. Master quality is a separate opt-in
// processing mode and must not become the default just because it is listed
// after Hi-Res by the provider.
const QUALITY_TIER_ORDER: QualityLevel[] = ["standard", "higher", "exhigh", "lossless", "hires", "jymaster"];

export function fallbackReachableQuality(
  preferred: QualityLevel,
  availableLevels: readonly QualityLevel[],
): QualityLevel {
  if (!availableLevels.length || availableLevels.includes(preferred)) return preferred;
  const preferredIndex = QUALITY_TIER_ORDER.indexOf(preferred);
  if (preferredIndex >= 0) {
    for (let index = preferredIndex - 1; index >= 0; index -= 1) {
      const candidate = QUALITY_TIER_ORDER[index];
      if (availableLevels.includes(candidate)) return candidate;
    }
    for (let index = preferredIndex + 1; index < QUALITY_TIER_ORDER.length; index += 1) {
      const candidate = QUALITY_TIER_ORDER[index];
      if (availableLevels.includes(candidate)) return candidate;
    }
  }
  return preferred;
}

export function resolveDisplayedQualityLevel(
  preferred: QualityLevel,
  availableLevels: readonly QualityLevel[],
  currentLevel?: QualityLevel | null,
  hifiEnabled?: boolean,
): QualityLevel {
  if (availableLevels.length > 0) {
    if (availableLevels.includes(preferred)) return preferred;
    if (currentLevel && availableLevels.includes(currentLevel)) return currentLevel;
    return fallbackReachableQuality(preferred, availableLevels);
  }
  if (hifiEnabled && currentLevel && QUALITY_TIER_ORDER.includes(currentLevel)) {
    const preferredIndex = QUALITY_TIER_ORDER.indexOf(preferred);
    const currentIndex = QUALITY_TIER_ORDER.indexOf(currentLevel);
    if (currentIndex >= 0 && preferredIndex >= 0 && currentIndex < preferredIndex) {
      return currentLevel;
    }
  }
  return preferred;
}

export function selectPlaybackQuality(
  track: Pick<Track, "source" | "availableLevels"> | undefined,
  settings: PlaybackQualitySettings,
): QualityLevel {
  const originalPreference = settings.qualityLevel === "jymaster" ? "hires" : settings.qualityLevel;
  // QQ Music exposes standard / 320K / lossless / Hi-Res and has no 臻品母带
  // tier, so master quality falls back to the highest original level.
  if (track && track.source === "qq") {
    const qqLevels = track.availableLevels ?? [];
    const ceiling: QualityLevel[] = ["hires", "lossless"];
    if (settings.hifiEnabled) {
      const reachable = ceiling.filter((level) => !qqLevels.length || qqLevels.includes(level));
      return reachable[0] ?? originalPreference;
    }
    return originalPreference;
  }
  if (track && track.source === "bilibili") {
    const levels = track.availableLevels ?? [];
    const preferredOrder: QualityLevel[] = ["standard", "higher", "exhigh", "lossless", "hires"];
    if (!settings.hifiEnabled) {
      if (!levels.length || levels.includes(originalPreference)) return originalPreference;
      const requestedIndex = preferredOrder.indexOf(originalPreference);
      const below = requestedIndex < 0 ? [] : preferredOrder.slice(0, requestedIndex + 1).filter((level) => levels.includes(level));
      return below.at(-1) ?? preferredOrder.find((level) => levels.includes(level)) ?? originalPreference;
    }
    const ceilingLevel = settings.bilibiliDefaultAudioLevel ?? "hires";
    const maxIndex = preferredOrder.indexOf(ceilingLevel);
    const allowed = maxIndex >= 0 ? preferredOrder.slice(0, maxIndex + 1) : preferredOrder;
    const reachable = allowed.filter((level) => !levels.length || levels.includes(level));
    return reachable.at(-1) ?? ceilingLevel;
  }
  if (track && track.source === "youtube") {
    const ytOrder: QualityLevel[] = ["standard", "higher", "exhigh"];
    const ytLevels = track.availableLevels ?? ytOrder;
    if (settings.hifiEnabled) {
      const reachable = [...ytOrder].reverse().filter((level) => ytLevels.includes(level));
      return reachable[0] ?? "exhigh";
    }
    if (ytLevels.includes(originalPreference)) return originalPreference;
    const reqIdx = ytOrder.indexOf(originalPreference);
    if (reqIdx < 0) return ytLevels.at(-1) ?? "exhigh";
    const atOrBelow = ytOrder.slice(0, reqIdx + 1).filter((level) => ytLevels.includes(level));
    return atOrBelow.at(-1) ?? ytLevels[0] ?? "exhigh";
  }
  if (track && track.source !== "netease") return originalPreference;
  const available = track?.availableLevels ?? [];
  if (settings.masterQualityEnabled && (!available.length || available.includes("jymaster"))) return "jymaster";
  if (!settings.hifiEnabled) return originalPreference;
  const originalLevels = qualityOptions.map((option) => option.value).filter((level) => level !== "jymaster");
  return originalLevels.filter((level) => available.includes(level)).at(-1) ?? "hires";
}

export function hasSyncedLyrics(track: Pick<Track, "lyrics" | "lyricStatus">) {
  return (
    track.lyricStatus === "linked" &&
    !isLegacyPlaceholderLyrics(track.lyrics) &&
    track.lyrics.some((line) => line.text.trim().length > 0)
  );
}

export function restoreTrackLyrics(track: Track, fallbackLyrics: LyricLine[] = []): Track {
  if (hasSyncedLyrics(track)) return track;
  if (fallbackLyrics.some((line) => line.text.trim().length > 0)) {
    return { ...track, lyrics: fallbackLyrics, lyricStatus: "linked" };
  }
  // Compact snapshots from older versions could retain "linked" after
  // stripping the lyrics. Keep them eligible for another acquisition.
  return track.lyricStatus === "linked" ? { ...track, lyricStatus: "searchable" } : track;
}

export function readCachedPlayerState(): CachedPlayerState {
  try {
    const raw = window.localStorage.getItem(playerCacheKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CachedPlayerState;
    const navIds = new Set<string>([...navItems.map((item) => item.id), "settings"]);
    const qualityIds = new Set(qualityOptions.map((item) => item.value));

    const playQueueSnapshots = Array.isArray(parsed.playQueueSnapshots)
      ? parsed.playQueueSnapshots
          .map(restoreTrackSnapshot)
          .filter((track): track is Track => Boolean(track))
          .slice(0, maxCachedQueueTracks)
      : [];
    const cachedQueueIds = Array.isArray(parsed.playQueueIds)
      ? parsed.playQueueIds.filter((id): id is string => typeof id === "string")
      : [];

    return {
      activeTrackId: typeof parsed.activeTrackId === "string" ? parsed.activeTrackId : undefined,
      activeTrackSnapshot: restoreTrackSnapshot(parsed.activeTrackSnapshot),
      activePalette: normalizeCoverPalette(parsed.activePalette),
      activeView: parsed.activeView && navIds.has(parsed.activeView) ? parsed.activeView : undefined,
      playerSideView: parsed.playerSideView === "queue" ? "queue" : parsed.playerSideView === "lyrics" ? "lyrics" : undefined,
      playQueueIds: mergeTrackIds(cachedQueueIds, playQueueSnapshots.map((track) => track.id)),
      playQueueSnapshots,
      currentTime: undefined,
      volume:
        typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
          ? Math.max(0, Math.min(100, parsed.volume))
          : undefined,
      qualityLevel: parsed.qualityLevel && qualityIds.has(parsed.qualityLevel) ? parsed.qualityLevel : undefined,
      shuffleEnabled: typeof parsed.shuffleEnabled === "boolean" ? parsed.shuffleEnabled : undefined,
      repeatMode: parsed.repeatMode === "one" ? "one" : parsed.repeatMode === "all" ? "all" : undefined,
      playing: false,
    };
  } catch {
    return {};
  }
}

function mergeTrackIds(...sets: string[][]) {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const values of sets) {
    for (const id of values) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

// Queue persistence needs enough information to resume a remote queue before
// its source view has loaded, but retaining lyrics and waveform payloads for
// hundreds of tracks needlessly consumes localStorage.
export function createCachedQueueSnapshots(
  tracks: Track[],
  maxItems = maxCachedQueueTracks,
) {
  // Queue state is persisted while the active track changes. Avoid the old
  // findIndex-per-row dedupe here: a 1200-item queue otherwise turns each
  // write into an O(n^2) scan on the renderer's main thread.
  const limit = Math.max(0, maxItems);
  if (!limit) return [];
  const uniqueTracks: Track[] = [];
  const seen = new Set<string>();
  for (const track of tracks) {
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    uniqueTracks.push(track);
    if (uniqueTracks.length >= limit) break;
  }
  return uniqueTracks.map((track) => ({
    id: track.id,
    providerId: track.providerId,
    privateCloudInstanceId: track.privateCloudInstanceId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    albumArtist: track.albumArtist ?? null,
    duration: track.duration,
    quality: track.quality,
    source: track.source,
    streamUrl: track.streamUrl,
    videoUrl: track.videoUrl,
    hasVideo: track.hasVideo,
    videoQuality: track.videoQuality ?? null,
    coverUrl: track.coverUrl?.startsWith("data:") ? undefined : track.coverUrl,
    coverFallbackUrl: track.coverFallbackUrl?.startsWith("data:") ? undefined : track.coverFallbackUrl,
    trackNumber: track.trackNumber ?? null,
    discNumber: track.discNumber ?? null,
    bitrate: track.bitrate ?? null,
    sampleRate: track.sampleRate ?? null,
    bpm: null,
    libraryRoot: track.libraryRoot,
    mediaKind: track.mediaKind,
    nativeDevice: track.nativeDevice ?? null,
    nativeStart: track.nativeStart ?? null,
    nativeEnd: track.nativeEnd ?? null,
    cdReadQuality: track.cdReadQuality ?? "high",
    requiresNativePlayback: track.requiresNativePlayback === true,
    likedAt: track.likedAt ?? null,
    currentLevel: track.currentLevel ?? null,
    availableLevels: track.availableLevels ?? [],
    cover: track.cover,
    accent: track.accent,
    waveform: [],
    lyrics: [],
    lyricStatus: track.lyricStatus === "linked" ? "searchable" : track.lyricStatus,
  } satisfies Track));
}

function hydrateTrackLyrics(track?: Track): Track | undefined {
  if (!track) return undefined;
  if (!BILIBILI_LYRICS_ENABLED && track.source === "bilibili") {
    return track.lyrics.length || track.lyricStatus !== "missing"
      ? { ...track, lyrics: [], lyricStatus: "missing" }
      : track;
  }
  return restoreTrackLyrics(track, readCachedLyrics(track.id));
}

export function restoreTrackSnapshot(value: unknown): Track | undefined {
  return hydrateTrackLyrics(normalizeTrackSnapshot(value));
}

function normalizeTrackSnapshot(value: unknown): Track | undefined {
  if (!value || typeof value !== "object") return undefined;
  const track = value as Partial<Track>;
  if (typeof track.id !== "string" || !track.id || typeof track.title !== "string" || typeof track.artist !== "string") {
    return undefined;
  }

  const rawLyrics = validCachedLyrics(track.lyrics);
  const providerId = typeof track.providerId === "string" ? track.providerId : undefined;
  const streamUrl = typeof track.streamUrl === "string" ? track.streamUrl : undefined;
  const cleanLyrics = isLegacyPlaceholderLyrics(rawLyrics) ? EMPTY_LYRICS : rawLyrics;
  const normalizedStatus: Track["lyricStatus"] =
    track.lyricStatus === "linked" && !cleanLyrics.some((line) => typeof line?.text === "string" && line.text.trim().length > 0)
      ? "searchable"
      : track.lyricStatus === "linked" || track.lyricStatus === "searchable" || track.lyricStatus === "missing"
        ? track.lyricStatus
        : "searchable";

  return {
    id: track.id,
    ...(track.source === "netease" ? neteasePlayback(track.id, providerId, streamUrl) : { providerId, streamUrl }),
    privateCloudInstanceId: typeof track.privateCloudInstanceId === "string" ? track.privateCloudInstanceId : undefined,
    artistIds: Array.isArray(track.artistIds) ? track.artistIds.filter((id) => typeof id === "string") : undefined,
    albumId: typeof track.albumId === "string" ? track.albumId : undefined,
    localPath: typeof track.localPath === "string" ? track.localPath : undefined,
    matchedLyric: typeof track.matchedLyric === "string" ? track.matchedLyric : undefined,
    title: track.title,
    artist: track.artist,
    album: typeof track.album === "string" ? track.album : "Aria",
    albumArtist: typeof track.albumArtist === "string" ? track.albumArtist : null,
    duration: typeof track.duration === "string" ? track.duration : "--:--",
    quality:
      track.quality === "臻品" || track.quality === "Hi-Res" || track.quality === "FLAC" || track.quality === "Lossless" || track.quality === "320K" || track.quality === "128K" || track.quality === "AAC"
        ? track.quality
        : "320K",
    source:
      track.source === "netease" ||
      track.source === "cloud" ||
      track.source === "qq" ||
      track.source === "bilibili" ||
      track.source === "youtube" ||
      track.source === "subsonic" ||
      track.source === "webdav" ||
      (typeof track.source === "string" && /^plugin:.+/.test(track.source)) ||
      track.source === "local"
        ? track.source
        : "local",
    videoUrl: typeof track.videoUrl === "string" ? track.videoUrl : undefined,
    hasVideo: track.hasVideo === true,
    videoQuality: typeof track.videoQuality === "string" ? track.videoQuality : null,
    coverUrl: readCachedArtworkOverride(track.id) ?? (typeof track.coverUrl === "string" ? track.coverUrl : undefined),
    coverFallbackUrl: typeof track.coverFallbackUrl === "string" ? track.coverFallbackUrl : undefined,
    trackNumber: typeof track.trackNumber === "number" ? track.trackNumber : null,
    discNumber: typeof track.discNumber === "number" ? track.discNumber : null,
    bitrate: typeof track.bitrate === "number" ? track.bitrate : null,
    sampleRate: typeof track.sampleRate === "number" ? track.sampleRate : null,
    bpm: null,
    libraryRoot: typeof track.libraryRoot === "string" ? track.libraryRoot : undefined,
    mediaKind: track.mediaKind === "audio-cd" ? "audio-cd" : track.mediaKind === "file" ? "file" : undefined,
    nativeDevice: typeof track.nativeDevice === "string" ? track.nativeDevice : null,
    nativeStart: typeof track.nativeStart === "string" ? track.nativeStart : null,
    nativeEnd: typeof track.nativeEnd === "string" ? track.nativeEnd : null,
    cdReadQuality: track.cdReadQuality === "low" ? "low" : "high",
    requiresNativePlayback: track.requiresNativePlayback === true,
    likedAt: typeof track.likedAt === "number" ? track.likedAt : null,
    currentLevel: track.currentLevel ?? null,
    availableLevels: Array.isArray(track.availableLevels) ? track.availableLevels : EMPTY_AVAILABLE_LEVELS,
    cover: typeof track.cover === "string" ? track.cover : "linear-gradient(135deg, #eef1f5 0%, #aeb7c6 50%, #586273 100%)",
    accent: typeof track.accent === "string" ? track.accent : "#7b8494",
    waveform:
      Array.isArray(track.waveform) && track.waveform.some((item) => typeof item === "number")
        ? track.waveform.filter((item): item is number => typeof item === "number")
        : DEFAULT_WAVEFORM,
    lyrics: cleanLyrics,
    lyricStatus: normalizedStatus,
  };
}

export function writeCachedPlayerState(state: CachedPlayerState & { updatedAt?: number }) {
  try {
    window.localStorage.setItem(playerCacheKey, JSON.stringify(state));
  } catch {
    // Player state cache is a comfort feature; playback should continue without it.
  }
}

const VALID_CSS_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\([^)]{3,64}\))$/;

function normalizeCoverPalette(value: unknown): CoverPalette | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Partial<CoverPalette>;
  if (
    typeof candidate.primary !== "string" ||
    typeof candidate.secondary !== "string" ||
    !VALID_CSS_COLOR_RE.test(candidate.primary.trim()) ||
    !VALID_CSS_COLOR_RE.test(candidate.secondary.trim())
  ) {
    return undefined;
  }
  return {
    primary: candidate.primary.trim(),
    secondary: candidate.secondary.trim(),
  };
}

function normalizePaletteCacheKey(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:") || trimmed.length > 512) {
    return null;
  }
  return trimmed;
}

const paletteCacheByStorage = new WeakMap<Storage, Record<string, CoverPalette>>();

function readPaletteCacheMap(): Record<string, CoverPalette> {
  try {
    const storage = window.localStorage;
    const existing = paletteCacheByStorage.get(storage);
    if (existing) return existing;
    const raw = storage.getItem(coverPaletteCacheKey);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const clean: Record<string, CoverPalette> = {};
    if (parsed && typeof parsed === "object") {
      for (const [key, val] of Object.entries(parsed)) {
        const normalized = normalizeCoverPalette(val);
        if (normalized) clean[key] = normalized;
      }
    }
    paletteCacheByStorage.set(storage, clean);
    return clean;
  } catch {
    return {};
  }
}

export function readCachedCoverPalette(keys: Array<string | null | undefined>): CoverPalette | undefined {
  const map = readPaletteCacheMap();
  for (const rawKey of keys) {
    const key = normalizePaletteCacheKey(rawKey);
    if (!key) continue;
    const hit = map[key];
    if (hit) return hit;
  }
  return undefined;
}

export function writeCachedCoverPalette(
  keys: Array<string | null | undefined>,
  palette: CoverPalette,
): void {
  const normalized = normalizeCoverPalette(palette);
  if (!normalized) return;
  const validKeys = Array.from(
    new Set(keys.map(normalizePaletteCacheKey).filter((k): k is string => Boolean(k))),
  );
  if (!validKeys.length) return;
  try {
    const storage = window.localStorage;
    const current = { ...readPaletteCacheMap() };
    for (const key of validKeys) {
      delete current[key];
      current[key] = normalized;
    }
    const entries = Object.entries(current);
    const trimmed =
      entries.length > maxCoverPaletteCacheEntries
        ? Object.fromEntries(entries.slice(-maxCoverPaletteCacheEntries))
        : current;
    paletteCacheByStorage.set(storage, trimmed);
    storage.setItem(coverPaletteCacheKey, JSON.stringify(trimmed));
  } catch {
    // Palette caching is best-effort.
  }
}

// The lyric cache is read once per track while building the library; keeping a
// module-level copy avoids re-parsing the whole localStorage blob per track.
let lyricsCacheState: Record<string, LyricLine[]> | null = null;

function readLyricsCache(): Record<string, LyricLine[]> {
  if (lyricsCacheState) return lyricsCacheState;
  try {
    const raw = window.localStorage.getItem(lyricCacheKey);
    lyricsCacheState = raw ? (JSON.parse(raw) as Record<string, LyricLine[]>) : {};
  } catch {
    lyricsCacheState = {};
  }
  return lyricsCacheState;
}

function validCachedLyrics(value: unknown): LyricLine[] {
  if (!Array.isArray(value) || !value.length) return EMPTY_LYRICS;
  return value.filter((line): line is LyricLine =>
    typeof line?.time === "string" && typeof line.text === "string" &&
    (line.translation == null || typeof line.translation === "string") &&
    (line.words == null || (Array.isArray(line.words) && line.words.every((word: unknown) =>
      typeof (word as LyricLine | null)?.text === "string"))),
  );
}

export function readCachedLyrics(trackId?: string) {
  if (!trackId) return [];
  if (!BILIBILI_LYRICS_ENABLED && trackId.startsWith("bilibili:")) return [];
  const cached = validCachedLyrics(readLyricsCache()?.[trackId]);
  if (!cached.length || isLegacyPlaceholderLyrics(cached)) return [];
  return normalizeBilingualLyrics(cached);
}

export function writeCachedLyrics(trackId: string, lyrics: LyricLine[]) {
  if (!BILIBILI_LYRICS_ENABLED && trackId.startsWith("bilibili:")) return;
  const normalized = normalizeBilingualLyrics(lyrics);
  if (!normalized.length) return;
  try {
    const cache = Object.fromEntries(Object.entries({ ...readLyricsCache(), [trackId]: normalized }).slice(-80));
    lyricsCacheState = cache;
    window.localStorage.setItem(lyricCacheKey, JSON.stringify(cache));
  } catch {
    // Lyric caching is best-effort.
  }
}

export function removeCachedLyrics(trackId: string) {
  const cache = { ...readLyricsCache() };
  delete cache[trackId];
  lyricsCacheState = cache;
  try { window.localStorage.setItem(lyricCacheKey, JSON.stringify(cache)); } catch { /* In-memory removal still applies. */ }
}

/**
 * Bilibili's legacy player endpoint can return an account-personalised "ai-zh"
 * subtitle for a different video. Older builds cached that result as real CC.
 * Clear those caches once so the WBI-first subtitle path is used instead.
 */
const bilibiliLyricsMigrationKey = "aria-bilibili-cc-migration-v4";

export function migrateBilibiliLyricsCache() {
  try {
    if (window.localStorage.getItem(bilibiliLyricsMigrationKey) === "1") return;
    const lyricsRaw = window.localStorage.getItem(lyricCacheKey);
    if (lyricsRaw) {
      const cache = JSON.parse(lyricsRaw) as Record<string, LyricLine[]>;
      for (const key of Object.keys(cache)) {
        if (key.startsWith("bilibili:")) delete cache[key];
      }
      window.localStorage.setItem(lyricCacheKey, JSON.stringify(cache));
    }
    lyricsCacheState = null;

    const sanitize = (track: unknown) => {
      if (!track || typeof track !== "object") return track;
      const candidate = track as Partial<Track>;
      if (candidate.source !== "bilibili") return track;
      return { ...candidate, lyrics: [], lyricStatus: (BILIBILI_LYRICS_ENABLED ? "searchable" : "missing") as Track["lyricStatus"] };
    };
    const playerRaw = window.localStorage.getItem(playerCacheKey);
    if (playerRaw) {
      const state = JSON.parse(playerRaw) as CachedPlayerState;
      if (state.activeTrackSnapshot) state.activeTrackSnapshot = sanitize(state.activeTrackSnapshot) as Track;
      if (Array.isArray(state.playQueueSnapshots)) {
        state.playQueueSnapshots = state.playQueueSnapshots.map(sanitize) as Track[];
      }
      window.localStorage.setItem(playerCacheKey, JSON.stringify(state));
    }

    const playlistsRaw = window.localStorage.getItem("aria-local-playlists-v1");
    if (playlistsRaw) {
      const playlists = JSON.parse(playlistsRaw) as Array<Record<string, unknown>>;
      if (Array.isArray(playlists)) {
        for (const playlist of playlists) {
          if (!playlist || typeof playlist !== "object" || !playlist.trackSnapshots || typeof playlist.trackSnapshots !== "object") continue;
          playlist.trackSnapshots = Object.fromEntries(
            Object.entries(playlist.trackSnapshots as Record<string, unknown>).map(([id, track]) => [id, sanitize(track)]),
          );
        }
        window.localStorage.setItem("aria-local-playlists-v1", JSON.stringify(playlists));
      }
    }
    window.localStorage.setItem(bilibiliLyricsMigrationKey, "1");
  } catch {
    // A broken cache must never block app startup.
  }
}

const validBilibiliVideoQns = new Set<BilibiliDefaultVideoQn>([120, 116, 80, 64]);
const validBilibiliAudioLevels = new Set<BilibiliDefaultAudioLevel>(["hires", "lossless", "exhigh", "standard"]);

export function readCachedAudioSettings() {
  try {
    const raw = window.localStorage.getItem(audioSettingsKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      sinkId?: string;
      hifiEnabled?: boolean;
      masterQualityEnabled?: boolean;
      gaplessEnabled?: boolean;
      normalizationEnabled?: boolean;
      exclusiveMode?: boolean;
      outputMode?: AudioOutputMode;
      bilibiliDefaultVideoQn?: BilibiliDefaultVideoQn;
      bilibiliDefaultAudioLevel?: BilibiliDefaultAudioLevel;
      youtubeStageMode?: YoutubeStageMode;
      youtubeStageModeV2?: YoutubeStageMode;
    };
    const outputMode =
      parsed.outputMode === "shared" || parsed.outputMode === "exclusive" || parsed.outputMode === "system"
        ? parsed.outputMode
        : parsed.exclusiveMode
          ? "exclusive"
          : "system";
    return {
      sinkId: typeof parsed.sinkId === "string" ? parsed.sinkId : "default",
      hifiEnabled: typeof parsed.hifiEnabled === "boolean" ? parsed.hifiEnabled : true,
      masterQualityEnabled: typeof parsed.masterQualityEnabled === "boolean" ? parsed.masterQualityEnabled : false,
      gaplessEnabled: typeof parsed.gaplessEnabled === "boolean" ? parsed.gaplessEnabled : false,
      normalizationEnabled: parsed.normalizationEnabled === true,
      exclusiveMode: typeof parsed.exclusiveMode === "boolean" ? parsed.exclusiveMode : false,
      outputMode,
      bilibiliDefaultVideoQn: validBilibiliVideoQns.has(parsed.bilibiliDefaultVideoQn as BilibiliDefaultVideoQn)
        ? (parsed.bilibiliDefaultVideoQn as BilibiliDefaultVideoQn)
        : 120,
      bilibiliDefaultAudioLevel: validBilibiliAudioLevels.has(parsed.bilibiliDefaultAudioLevel as BilibiliDefaultAudioLevel)
        ? (parsed.bilibiliDefaultAudioLevel as BilibiliDefaultAudioLevel)
        : "hires",
      youtubeStageMode: parsed.youtubeStageMode === "hifi" ? ("hifi" as const) : ("native" as const),
      youtubeStageModeV2:
        parsed.youtubeStageModeV2 === "native" || parsed.youtubeStageModeV2 === "hifi"
          ? parsed.youtubeStageModeV2
          : undefined,
    };
  } catch {
    return {};
  }
}

export function writeCachedAudioSettings(settings: {
  sinkId: string;
  hifiEnabled: boolean;
  masterQualityEnabled: boolean;
  gaplessEnabled: boolean;
  normalizationEnabled?: boolean;
  exclusiveMode: boolean;
  outputMode: AudioOutputMode;
  bilibiliDefaultVideoQn?: BilibiliDefaultVideoQn;
  bilibiliDefaultAudioLevel?: BilibiliDefaultAudioLevel;
  youtubeStageMode?: YoutubeStageMode;
  youtubeStageModeV2?: YoutubeStageMode;
}) {
  try {
    const existing = readCachedAudioSettings();
    window.localStorage.setItem(
      audioSettingsKey,
      JSON.stringify({
        ...settings,
        bilibiliDefaultVideoQn: settings.bilibiliDefaultVideoQn ?? existing.bilibiliDefaultVideoQn ?? 120,
        bilibiliDefaultAudioLevel: settings.bilibiliDefaultAudioLevel ?? existing.bilibiliDefaultAudioLevel ?? "hires",
        youtubeStageMode: settings.youtubeStageMode ?? existing.youtubeStageMode ?? "native",
        ...(settings.youtubeStageModeV2 ?? existing.youtubeStageModeV2
          ? { youtubeStageModeV2: settings.youtubeStageModeV2 ?? existing.youtubeStageModeV2 }
          : {}),
      }),
    );
  } catch {
    // Audio settings are best-effort.
  }
}

export function formatDuration(seconds: number | null) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "--:--";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function parseDuration(value: string) {
  const cleanValue = value.replace(/[[\]]/g, "").trim();
  const parts = cleanValue.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function getActiveLyricIndex(lyrics: Track["lyrics"], currentTime: number) {
  if (!lyrics.length) return 0;
  let activeIndex = 0;
  lyrics.forEach((line, index) => {
    if (getLyricStartTime(line) <= currentTime + (typeof line.startTime === "number" ? 0 : 0.2)) {
      activeIndex = index;
    }
  });
  return activeIndex;
}

export function extractDominantColors(image: HTMLImageElement | ImageBitmap): CoverPalette {
  const canvas = document.createElement("canvas");
  const size = 72;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas is unavailable");

  // Match the centered square crop used by the player, including widescreen thumbnails.
  const width = "naturalWidth" in image ? image.naturalWidth : image.width;
  const height = "naturalHeight" in image ? image.naturalHeight : image.height;
  const side = Math.min(width, height);
  context.drawImage(image, (width - side) / 2, (height - side) / 2,
    side, side, 0, 0, size, size);
  const pixels = context.getImageData(0, 0, size, size).data;
  // Group nearby hues before ranking. A shaded color may occupy most of an
  // illustrated cover while a flat border wins any individual RGB bin.
  type Swatch = { count: number; r: number; g: number; b: number };
  const colors = new Map<number, Swatch>();
  const neutrals = new Map<number, Swatch>();
  let visible = 0;
  let colored = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    if (alpha < 0.5) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const { hue, lightness } = rgbToHsl(r, g, b);
    const hasColor = chroma >= 16;
    const bucket = hasColor
      ? (Math.round(hue * 18) % 18) * 4 + Math.floor(lightness * 4)
      : Math.round(lightness * 6);
    const group = hasColor ? colors : neutrals;
    const sample = group.get(bucket) ?? { count: 0, r: 0, g: 0, b: 0 };
    sample.count += alpha;
    sample.r += r * alpha;
    sample.g += g * alpha;
    sample.b += b * alpha;
    group.set(bucket, sample);
    visible += alpha;
    if (hasColor) colored += alpha;
  }

  // Keep monochrome photography monochrome even if it has a small color logo.
  const group = colored >= visible * 0.055 ? colors : neutrals;
  const ranked = [...group.values()].map(({ count, r, g, b }) => {
    const red = Math.round(r / count), green = Math.round(g / count), blue = Math.round(b / count);
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    const color = rgbToHex(red, green, blue);
    return { color, count, score: count * (1 + chroma / 150) };
  }).sort((a, b) => b.score - a.score);

  const first = ranked[0];
  if (!first) return { primary: "#767676", secondary: "#505050" };
  const second = ranked.find((item) =>
    item.count >= first.count * 0.08 && colorDistance(item.color, first.color) > 70,
  );
  return { primary: first.color, secondary: second?.color ?? first.color };
}

function rgbToHex(red: number, green: number, blue: number) {
  return `#${[red, green, blue]
    .map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0"))
    .join("")}`;
}

function colorDistance(first: string, second: string) {
  const a = hexToRgb(first);
  const b = hexToRgb(second);
  return Math.hypot(a.red - b.red, a.green - b.green, a.blue - b.blue);
}

function hexToRgb(hex: string) {
  const raw = hex.trim().replace("#", "");
  const normalized =
    raw.length === 3
      ? raw.split("").map((char) => `${char}${char}`).join("")
      : raw.length === 6
        ? raw
        : "7b8494";
  const red = Number.parseInt(normalized.slice(0, 2), 16);
  const green = Number.parseInt(normalized.slice(2, 4), 16);
  const blue = Number.parseInt(normalized.slice(4, 6), 16);
  if ([red, green, blue].some((value) => Number.isNaN(value))) {
    return { red: 123, green: 132, blue: 148 };
  }
  return { red, green, blue };
}

function rgbToHsl(red: number, green: number, blue: number) {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return { hue: 0, saturation: 0, lightness };
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue = 0;
  if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return { hue: hue / 6, saturation, lightness };
}

function hslToHex(hue: number, saturation: number, lightness: number) {
  const h = ((hue % 1) + 1) % 1;
  const s = Math.max(0, Math.min(1, saturation));
  const l = Math.max(0, Math.min(1, lightness));
  if (s === 0) {
    const channel = Math.round(l * 255);
    return rgbToHex(channel, channel, channel);
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const toChannel = (t: number) => {
    let wrapped = t;
    if (wrapped < 0) wrapped += 1;
    if (wrapped > 1) wrapped -= 1;
    if (wrapped < 1 / 6) return Math.round((p + (q - p) * 6 * wrapped) * 255);
    if (wrapped < 1 / 2) return Math.round(q * 255);
    if (wrapped < 2 / 3) return Math.round((p + (q - p) * (2 / 3 - wrapped) * 6) * 255);
    return Math.round(p * 255);
  };
  return rgbToHex(toChannel(h + 1 / 3), toChannel(h), toChannel(h - 1 / 3));
}

export function relativeLuminance(hex: string): number {
  const { red, green, blue } = hexToRgb(hex);
  const linearize = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const brightest = Math.max(lumA, lumB);
  const darkest = Math.min(lumA, lumB);
  return (brightest + 0.05) / (darkest + 0.05);
}

/**
 * 保证专辑取色作为控制按钮 / 进度条强调色时在对应深浅背景上清晰可见：
 * 暗黑封面在夜间模式下不再变成黑底黑钮，浅白封面在日间模式下不会发虚。
 */
export function adaptColorForSurface(hex: string, darkSurface: boolean): string {
  const { red, green, blue } = hexToRgb(hex);
  const { hue, saturation, lightness } = rgbToHsl(red, green, blue);
  // Keep artwork hues separate from the foreground ink. HSL lightness
  // alone cannot distinguish fluorescent yellow from saturated blue.
  const neutral = Math.max(red, green, blue) - Math.min(red, green, blue) < 16;
  const chroma = Math.min(saturation, neutral ? 0.06 : 0.86);
  const background = darkSurface ? "#14141d" : "#ffffff";
  const foreground = darkSurface ? "#111118" : "#ffffff";
  const usable = (color: string) =>
    contrastRatio(color, background) >= 5.3 && contrastRatio(color, foreground) >= 5.3;
  if (!neutral && usable(hex) && (!darkSurface || lightness < .80)) return hex;
  const start = darkSurface ? Math.max(.58, Math.min(.78, lightness)) : Math.min(.48, lightness);
  const initial = hslToHex(hue, chroma, neutral ? (darkSurface ? .78 : .37) : start);
  if (usable(initial)) return initial;
  let low = darkSurface ? start : 0;
  let high = darkSurface ? 1 : start;
  for (let i = 0; i < 10; i++) {
    const middle = (low + high) / 2;
    if (usable(hslToHex(hue, chroma, middle)) === darkSurface) high = middle;
    else low = middle;
  }
  return hslToHex(hue, chroma, darkSurface ? high : low);
}

export function adaptPaletteForTheme(palette: CoverPalette, darkSurface: boolean): CoverPalette {
  return {
    primary: adaptColorForSurface(palette.primary, darkSurface),
    secondary: adaptColorForSurface(palette.secondary, darkSurface),
  };
}

export function readableForegroundForAccent(hex: string): "#ffffff" | "#111118" {
  const darkContrast = contrastRatio(hex, "#111118");
  const lightContrast = contrastRatio(hex, "#ffffff");
  return darkContrast >= lightContrast ? "#111118" : "#ffffff";
}

export function colorWithAlpha(hex: string, alpha: number) {
  const { red, green, blue } = hexToRgb(hex);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function normalizeQuality(quality: string): Track["quality"] {
  if (quality === "臻品" || quality === "Hi-Res" || quality === "FLAC" || quality === "Lossless" || quality === "320K" || quality === "128K" || quality === "AAC") {
    return quality;
  }
  return "320K";
}

export function formatBitrate(value?: number | null, compact = false) {
  if (!value || !Number.isFinite(value)) return null;
  return compact ? `${Math.round(value / 1000)}k` : `${Math.round(value / 1000)} kbps`;
}

export function formatSampleRate(value?: number | null, compact = false) {
  if (!value || !Number.isFinite(value)) return null;
  const khz = value / 1000;
  const rendered = Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1);
  return compact ? `${rendered}kHz` : `${rendered} kHz`;
}

export function formatAudioDetail(track: Track, level?: QualityLevel, compact = true) {
  const resolvedLevel = track.currentLevel ?? level ?? null;
  const labels =
    track.source === "bilibili"
      ? bilibiliQualityLevelLabels
      : track.source === "youtube"
        ? youtubeQualityLevelLabels
        : qualityLevelLabels;
  const qualityLabel =
    track.source === "youtube" && resolvedLevel === "exhigh" && track.sampleRate === 44_100
      ? "AAC"
      : resolvedLevel
        ? labels[resolvedLevel]
        : track.quality;
  const bitrate = track.bitrate ? formatBitrate(track.bitrate, compact) : null;
  const sampleRate = formatSampleRate(track.sampleRate, compact);
  return [qualityLabel, bitrate, sampleRate].filter(Boolean).join(" · ");
}

export function splitArtistNames(value: string) {
  return value
    .split(/\s*(?:\/|、|,|，|&|\+| feat\. | ft\. )\s*/i)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function mergeTracks(tracksToMerge: Track[]) {
  const seen = new Set<string>();
  return tracksToMerge.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
}

export function mergeTrackRecord(existing: Track, incoming: Track): Track {
  const existingLyrics = existing.lyrics ?? [];
  const incomingLyrics = incoming.lyrics ?? [];
  const keepLinkedLyrics =
    existing.lyricStatus === "linked" &&
    existingLyrics.length > 0 &&
    !isLegacyPlaceholderLyrics(existingLyrics) &&
    (incoming.lyricStatus !== "linked" || incomingLyrics.length === 0 || isLegacyPlaceholderLyrics(incomingLyrics));
  const keepMissingLyrics =
    existing.lyricStatus === "missing" &&
    existingLyrics.length === 0 &&
    incoming.lyricStatus === "searchable" &&
    incomingLyrics.length === 0;
  return {
    ...existing,
    ...incoming,
    streamUrl: incoming.streamUrl || existing.streamUrl,
    videoUrl: incoming.videoUrl ?? existing.videoUrl,
    hasVideo: incoming.hasVideo || existing.hasVideo,
    videoQuality: incoming.videoQuality ?? existing.videoQuality,
    coverUrl: incoming.coverUrl ?? existing.coverUrl,
    artistIds: incoming.artistIds?.length ? incoming.artistIds : existing.artistIds,
    availableLevels: incoming.availableLevels?.length ? incoming.availableLevels : existing.availableLevels,
    currentLevel: incoming.currentLevel ?? existing.currentLevel,
    bitrate: incoming.bitrate ?? existing.bitrate,
    sampleRate: incoming.sampleRate ?? existing.sampleRate,
    lyrics: keepMissingLyrics
      ? []
      : keepLinkedLyrics
        ? existingLyrics
        : incomingLyrics.length
          ? incomingLyrics
          : existingLyrics,
    lyricStatus: keepMissingLyrics
      ? "missing"
      : keepLinkedLyrics
        ? existing.lyricStatus
        : incoming.lyricStatus ?? existing.lyricStatus,
  };
}

export function trimTrackCache(tracksToMerge: Track[], maxItems = 360, pinnedTrackId?: string) {
  // Later entries usually come from a fresh provider response. Merge rich
  // runtime fields (availableLevels, bitrate, linked lyrics, streamUrl) instead
  // of blindly letting a summary snapshot wipe them out and restart playback.
  const byId = new Map<string, Track>();
  for (const track of tracksToMerge) {
    const existing = byId.get(track.id);
    byId.set(track.id, existing ? mergeTrackRecord(existing, track) : track);
  }
  const merged = [...byId.values()];
  if (merged.length <= maxItems) return merged;
  const sliced = merged.slice(merged.length - maxItems);
  if (pinnedTrackId && !sliced.some((track) => track.id === pinnedTrackId)) {
    const pinned = byId.get(pinnedTrackId);
    if (pinned) return [pinned, ...sliced.slice(1)];
  }
  return sliced;
}
