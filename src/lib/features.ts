import type { Track } from "@/data/music";

/**
 * Feature switches and transition rules for source-specific playback features.
 */
export const BILIBILI_VIDEO_ENABLED = true;
export const BILIBILI_LYRICS_ENABLED = false;

type VideoTrack = Pick<Track, "source" | "videoUrl" | "providerId"> & Partial<Pick<Track, "id">>;

// Old queue snapshots may have only a canonical source:id key. Strip just
// the source prefix, never the rest of a multi-part provider ID.
export function videoProviderId(track: VideoTrack) {
  const prefix = track.source + ":";
  const id = track.providerId?.trim() || (track.id?.startsWith(prefix) ? track.id : "");
  return (id.startsWith(prefix) ? id.slice(prefix.length) : id).trim();
}

export function canPlayTrackVideo(
  track: VideoTrack,
  enabled = BILIBILI_VIDEO_ENABLED,
): boolean {
  if (!enabled) return false;
  if (isStandaloneMvSource(track.source)) return Boolean(track.videoUrl || videoProviderId(track));
  return (track.source === "bilibili" || track.source === "youtube") && Boolean(track.videoUrl);
}

export function isStandaloneMvSource(source: Track["source"]): boolean {
  return source === "netease" || source === "qq";
}

/**
 * A lookup is available on demand. Only carry video mode across a track
 * change when the new track already has a playable video route.
 */
export function resolveNextVideoMode(
  currentVideoMode: boolean,
  nextTrack: VideoTrack,
  enabled = BILIBILI_VIDEO_ENABLED,
): boolean {
  return currentVideoMode && Boolean(nextTrack.videoUrl) && canPlayTrackVideo(nextTrack, enabled);
}
