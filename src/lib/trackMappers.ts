import type { ApiScannedTrack, ProviderPlaylist, ProviderTrack } from "@/lib/api";
import { api } from "@/lib/api";
import { BILIBILI_LYRICS_ENABLED } from "@/lib/features";
import { formatDuration, normalizeQuality, readCachedLyrics } from "@/lib/playerPresentation";
import { applyYoutubeCachedAudioMeta } from "@/lib/youtubeAudioMeta";
import { readCachedArtworkOverride } from "@/lib/artworkOverrides";
import { neteasePlayback } from "./neteasePlayback";
import type { Track } from "@/data/music";

const LOCAL_DEFAULT_WAVEFORM = [28, 42, 64, 38, 72, 54, 46, 82, 58, 36, 68, 48];
const PROVIDER_DEFAULT_WAVEFORM = [24, 40, 66, 48, 78, 56, 36, 84, 62, 42, 70, 52];
const DEFAULT_AVAILABLE_LEVELS: NonNullable<Track["availableLevels"]> = ["standard", "higher", "exhigh"];
const LOCAL_PLACEHOLDER_LYRICS: Track["lyrics"] = [];
const PROVIDER_PLACEHOLDER_LYRICS: Record<string, Track["lyrics"]> = {
  netease: [],
  qq: [],
  bilibili: [],
  youtube: [],
  subsonic: [],
  webdav: [],
};
const EMPTY_AVAILABLE_LEVELS: NonNullable<Track["availableLevels"]> = [];
const EMPTY_ARTIST_IDS: string[] = [];

export const localCoverPalettes = [
  "linear-gradient(135deg, #d9e7f6 0%, #5e8ab8 48%, #182338 100%)",
  "linear-gradient(135deg, #f4d4ce 0%, #c6796d 50%, #241a1a 100%)",
  "linear-gradient(135deg, #d7f1e5 0%, #5aa894 50%, #172823 100%)",
  "linear-gradient(135deg, #e4ddf5 0%, #8680b4 50%, #202036 100%)",
];

export const idleTrack: Track = {
  id: "idle",
  title: "暂无播放",
  artist: "扫描本地目录或同步网易云",
  album: "Aria",
  duration: "--:--",
  quality: "320K",
  source: "local",
  cover: "linear-gradient(135deg, #eef1f5 0%, #aeb7c6 50%, #586273 100%)",
  accent: "#7b8494",
  waveform: [18, 28, 22, 34, 26, 38, 24, 32, 28, 36, 22, 30],
  lyricStatus: "missing",
  lyrics: [{ time: "00:00", text: "暂无歌词" }],
};

export function localTrackToUiTrack(track: ApiScannedTrack, index: number): Track {
  const cachedLyrics = readCachedLyrics(track.id);
  const matchedArtworkAt = track.metadata?.coverUrl ? Date.parse(track.metadata.artworkUpdatedAt ?? track.metadata.updatedAt) || 0 : 0;
  const artworkOverride = readCachedArtworkOverride(track.id, matchedArtworkAt);
  return {
    id: track.id,
    title: track.metadata?.title ?? track.title,
    artist: track.metadata?.artist ?? track.artist,
    album: track.metadata?.album ?? track.album,
    albumArtist: track.albumArtist ?? null,
    duration: formatDuration(track.duration),
    quality: normalizeQuality(track.quality),
    source: "local",
    streamUrl: track.streamUrl ? api.resolveUrl(track.streamUrl) : api.getTrackStreamUrl(track.id),
    coverUrl: artworkOverride ?? (track.metadata?.coverUrl ? api.getNeteaseCoverUrl(track.metadata.coverUrl) : track.hasCover ? api.getTrackCoverUrl(track.id) : undefined),
    trackNumber: track.trackNumber ?? null,
    discNumber: track.discNumber ?? null,
    bitrate: track.bitrate ?? null,
    sampleRate: track.sampleRate ?? null,
    bpm: null,
    libraryRoot: track.libraryRoot,
    localPath: track.mediaKind !== "audio-cd" && typeof track.path === "string" ? track.path : undefined,
    mediaKind: track.mediaKind ?? "file",
    nativeDevice: track.nativeDevice ?? null,
    nativeStart: track.nativeStart ?? null,
    nativeEnd: track.nativeEnd ?? null,
    cdReadQuality: track.cdReadQuality ?? "high",
    requiresNativePlayback: track.requiresNativePlayback ?? false,
    currentLevel: null,
    availableLevels: EMPTY_AVAILABLE_LEVELS,
    cover: localCoverPalettes[index % localCoverPalettes.length],
    accent: ["#5e8ab8", "#c6796d", "#5aa894", "#8680b4"][index % 4],
    waveform: LOCAL_DEFAULT_WAVEFORM,
    lyricStatus: (track.metadata?.lyrics?.length || cachedLyrics.length) ? "linked" : "searchable",
    lyrics: track.metadata?.lyrics?.length ? track.metadata.lyrics : cachedLyrics.length ? cachedLyrics : LOCAL_PLACEHOLDER_LYRICS,
  };
}

export function providerTrackToUiTrack(track: ProviderTrack, index: number): Track {
  const palette = localCoverPalettes[(index + 1) % localCoverPalettes.length];
  const accent = ["#c6796d", "#5aa894", "#8680b4", "#5e8ab8"][index % 4];
  // The id convention is "<source>:<externalId>" for every provider; NetEase
  // keys keep their historical format so snapshots restore unchanged.
  const source: Track["source"] =
    track.source === "qq" ||
    track.source === "bilibili" ||
    track.source === "youtube" ||
    track.source === "subsonic" ||
    track.source === "webdav" ||
    track.source.startsWith("plugin:")
      ? (track.source as Track["source"])
      : "netease";
  const trackKey = track.id.startsWith(`${source}:`) ? track.id : `${source}:${track.id}`;
  const playback = source === "netease" ? neteasePlayback(trackKey, track.id, track.streamUrl)
    : { providerId: track.id, streamUrl: track.streamUrl };
  const lyricsEnabled = source !== "bilibili" || BILIBILI_LYRICS_ENABLED;
  const cachedLyrics = lyricsEnabled ? readCachedLyrics(trackKey) : [];

  const uiTrack: Track = {
    id: trackKey,
    providerId: playback.providerId,
    privateCloudInstanceId: track.privateCloudInstanceId,
    albumId: track.albumId ?? null,
    artistIds: track.artistIds ?? EMPTY_ARTIST_IDS,
    matchedLyric: track.matchedLyric ?? null,
    vip: track.vip === true,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: formatDuration(track.duration),
    quality: normalizeQuality(track.quality),
    source,
    streamUrl: playback.streamUrl
      ? api.resolveUrl(playback.streamUrl)
      : source === "bilibili" || source === "youtube" || source.startsWith("plugin:")
        ? api.getSourceStreamUrl(source, track.id)
        : undefined,
    videoUrl: track.videoUrl
      ? api.resolveUrl(track.videoUrl)
      : source === "bilibili" || source === "youtube"
        ? api.getSourceVideoUrl(source, track.id)
        : undefined,
    hasVideo: track.hasVideo ?? (source === "bilibili" || source === "youtube"),
    videoQuality: track.videoQuality ?? null,
    coverUrl: track.coverUrl
      ? source === "subsonic" || source === "webdav"
        ? api.resolveUrl(track.coverUrl)
        : source.startsWith("plugin:")
          ? track.coverUrl.startsWith("/api/")
            ? api.resolveUrl(track.coverUrl)
            : source.startsWith("plugin:mf-") ? api.getSourceCoverUrl(source, track.coverUrl) : track.coverUrl
          : source === "qq" || source === "bilibili" || source === "youtube"
            ? api.getSourceCoverUrl(source, track.coverUrl)
            : api.getNeteaseCoverUrl(track.coverUrl)
      : undefined,
    likedAt: track.likedAt ?? null,
    bpm: null,
    bitrate: track.bitrate ?? null,
    sampleRate: track.sampleRate ?? null,
    currentLevel: track.currentLevel ?? null,
    availableLevels: track.availableLevels ?? DEFAULT_AVAILABLE_LEVELS,
    cover: palette,
    accent,
    waveform: PROVIDER_DEFAULT_WAVEFORM,
    lyricStatus: !lyricsEnabled ? "missing" : cachedLyrics.length ? "linked" : "searchable",
    lyrics: !lyricsEnabled ? [] : cachedLyrics.length ? cachedLyrics : (PROVIDER_PLACEHOLDER_LYRICS[source] ?? LOCAL_PLACEHOLDER_LYRICS),
  };
  return source === "youtube" ? applyYoutubeCachedAudioMeta(uiTrack) : uiTrack;
}

export function getTrackSearchSignature(tracks: Track[]) {
  return tracks
    .map((track) => [track.id, track.title, track.artist, track.album, track.quality].join("\u0000"))
    .join("\u0001");
}

export function isLikedPlaylist(playlist: ProviderPlaylist | null | undefined, index?: number) {
  if (!playlist) return false;
  return index === 0 || /喜欢|我喜欢|liked|favorite/i.test(playlist.name);
}
