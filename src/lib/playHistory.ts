import type { Track } from "@/data/music";
import { maxCachedQueueTracks, restoreTrackSnapshot, type CachedPlayerState } from "@/lib/playerPresentation";

export type PlayHistoryEntry = {
  track: Track;
  playedAt: number;
  count: number;
};

const playHistoryCacheKey = "aria-play-history";
export const MAX_PLAY_HISTORY = 2000;

/** Home can paint from history before a saved queue or the online library
 * has loaded. Pin that selection so a late recommendation cannot replace
 * it between pointer-down and playback. A real saved selection always wins. */
export function restoreHistorySelection(cache: CachedPlayerState, history: PlayHistoryEntry[]): CachedPlayerState {
  if (cache.activeTrackSnapshot || !history.length) return cache;
  const usable = ({ track }: PlayHistoryEntry) => Boolean(track.streamUrl) &&
    track.id !== "idle" && !track.id.startsWith("aria-room:") && !track.streamUrl?.includes("/api/aria-room/");
  if (cache.activeTrackId && cache.activeTrackId !== "idle") {
    const selected = history.find(entry => entry.track.id === cache.activeTrackId && usable(entry));
    return selected ? { ...cache, activeTrackSnapshot: selected.track } : cache;
  }
  if (cache.playQueueIds?.length || cache.playQueueSnapshots?.length) return cache;
  const recent = history.filter(usable).sort((a, b) => b.playedAt - a.playedAt);
  const first = recent[0]?.track;
  if (!first) return cache;
  const queue = recent.slice(0, maxCachedQueueTracks).map(entry => entry.track);
  return { ...cache, activeTrackId: first.id, activeTrackSnapshot: first, playing: false,
    playQueueIds: queue.map(track => track.id), playQueueSnapshots: queue };
}

export function createPlayerCacheSnapshot(track: Track): Track {
  const snapshot = { ...track };
  // Artwork overrides are persisted separately. Avoid duplicating up to
  // ~900KB data URLs in every history/player snapshot.
  if (snapshot.coverUrl?.startsWith("data:")) {
    snapshot.coverUrl = undefined;
  }
  return snapshot;
}

function compactHistoryTrack(track: Track): Track {
  const snapshot = createPlayerCacheSnapshot(track);
  // Lyrics are cached separately per track; omit from history list persistence so 2,000+ entries fit comfortably in localStorage.
  return snapshot.lyrics?.length ? { ...snapshot, lyrics: [] } : snapshot;
}

export function readPlayHistory(): PlayHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(playHistoryCacheKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PlayHistoryEntry[];
    if (!Array.isArray(parsed)) return [];
    const history: PlayHistoryEntry[] = [];
    for (const entry of parsed) {
      const playedAt = entry?.playedAt;
      if (!Number.isFinite(playedAt) || playedAt <= 0 || !Number.isFinite(new Date(playedAt).getTime())) continue;
      const track = restoreTrackSnapshot(entry.track);
      if (!track) continue;
      history.push({
        track,
        playedAt,
        count: Number.isFinite(entry.count) ? Math.max(1, Math.round(entry.count)) : 1,
      });
      if (history.length === MAX_PLAY_HISTORY) break;
    }
    return history;
  } catch {
    return [];
  }
}

export function writePlayHistory(history: PlayHistoryEntry[]) {
  try {
    const compactHistory = history.slice(0, MAX_PLAY_HISTORY).map((entry) => ({
      ...entry,
      track: compactHistoryTrack(entry.track),
    }));
    window.localStorage.setItem(playHistoryCacheKey, JSON.stringify(compactHistory));
  } catch {
    // History should never block playback.
  }
}
