import type { Track } from "../data/music";

export function createLocalTrackSearchIndex(tracks: Track[]) {
  const index = new Map<string, string>();
  for (const track of tracks) {
    index.set(track.id, [track.title, track.artist, track.album, track.quality].join(" ").toLowerCase());
  }
  return index;
}

export function searchLocalTrackIndex(tracks: Track[], index: Map<string, string>, query: string, limit = 60) {
  const text = query.trim().toLowerCase();
  const matches: Track[] = [];
  if (!text || limit <= 0) return matches;
  for (const track of tracks) {
    if (!index.get(track.id)?.includes(text)) continue;
    matches.push(track);
    if (matches.length >= limit) break;
  }
  return matches;
}
