import type { Track } from "@/data/music";
import type { LocalPlaylist } from "./localPlaylists";

export function indexPlaylistTracks(tracks: readonly Track[]): ReadonlyMap<string, Track> {
  const index = new Map<string, Track>();
  for (const track of tracks) index.set(track.id, track);
  return index;
}

export function resolveLocalPlaylistTracks(
  playlist: LocalPlaylist | null | undefined,
  tracks: Track[] | ReadonlyMap<string, Track>,
) {
  if (!playlist) return [];
  const liveById = Array.isArray(tracks) ? indexPlaylistTracks(tracks) : tracks;
  const resolved: Track[] = [];
  for (const id of playlist.trackIds) {
    const live = liveById.get(id);
    const cached = playlist.trackSnapshots && Object.hasOwn(playlist.trackSnapshots, id)
      ? playlist.trackSnapshots[id] : undefined;
    // Prefer a playable copy, but keep a metadata-only live row so unavailable
    // songs remain visible instead of silently disappearing from the playlist.
    const track = live?.streamUrl ? live : cached?.streamUrl ? cached : live ?? cached;
    if (track) resolved.push(track);
  }
  return resolved;
}
