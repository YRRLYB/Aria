import type { Track } from "@/data/music";

export function playableTracks(tracks: Track[]) {
  return tracks.filter((track) => Boolean(track.streamUrl));
}

// Startup can restore a remote queue before its source collection has finished
// loading. Prefer the freshest live track whenever it arrives, while keeping
// the persisted snapshot playable during that gap.
function indexPlayableTracks(tracks: Track[]) {
  const index = new Map<string, Track>();
  for (const track of tracks) {
    const existing = index.get(track.id);
    if (!existing || Boolean(track.streamUrl) || !existing.streamUrl) {
      index.set(track.id, track);
    }
  }
  return index;
}

export function mergeQueueTrackSources(queueIds: string[], liveTracks: Track[] | ReadonlyMap<string, Track>, cachedTracks: Track[]) {
  if (!queueIds.length) return [];
  const liveById = Array.isArray(liveTracks) ? indexPlayableTracks(liveTracks) : liveTracks;
  let cachedById: Map<string, Track> | undefined;
  const seen = new Set<string>();
  const merged: Track[] = [];

  for (const id of queueIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const live = liveById.get(id);
    const track = live?.streamUrl ? live : (cachedById ??= indexPlayableTracks(cachedTracks)).get(id) ?? live;
    if (track?.streamUrl) merged.push(track);
  }
  return merged;
}

export function orderedQueueIds(tracks: Track[]) {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const track of playableTracks(tracks)) {
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    ids.push(track.id);
  }
  return ids;
}

export function shuffleQueueIds(tracks: Track[], anchorId?: string) {
  const ids = orderedQueueIds(tracks);
  const anchor = anchorId && ids.includes(anchorId) ? anchorId : ids[0];
  const rest = ids.filter((id) => id !== anchor);

  for (let index = rest.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [rest[index], rest[swapIndex]] = [rest[swapIndex], rest[index]];
  }

  return anchor ? [anchor, ...rest] : rest;
}

export function materializeQueueIds(tracks: Track[], activeTrackId: string, shuffled: boolean) {
  return shuffled ? shuffleQueueIds(tracks, activeTrackId) : orderedQueueIds(tracks);
}
