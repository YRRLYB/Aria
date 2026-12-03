import type { Track } from "@/data/music";
import { searchCrossSourceCandidates } from "./crossSourceSearch";

/**
 * Determines whether a playlist/history snapshot belongs to an online source
 * or dynamic plugin that is currently disabled or uninstalled, and has not
 * yet been cross-source rescued.
 */
export function isTrackSourceUnavailable(
  track: Pick<Track, "id" | "source">,
  enabledOnlineSources?: ReadonlySet<string> | null,
  rescuedTrackIds?: ReadonlySet<string> | null,
): boolean {
  if (!track.source || track.source === "local" || track.source === "cloud") {
    return false;
  }
  if (!enabledOnlineSources) {
    return false;
  }
  if (rescuedTrackIds?.has(track.id)) {
    return false;
  }
  return !enabledOnlineSources.has(track.source);
}

export function findUnavailableTracks(
  tracks: Track[],
  enabledOnlineSources?: ReadonlySet<string> | null,
  rescuedTrackIds?: ReadonlySet<string> | null,
): Track[] {
  if (!enabledOnlineSources) return [];
  return tracks.filter((track) =>
    isTrackSourceUnavailable(track, enabledOnlineSources, rescuedTrackIds),
  );
}

export type BatchRescueMatch = {
  origin: Track;
  target: Track;
  score: number;
};

export type BatchRescueResult = {
  rescued: BatchRescueMatch[];
  failed: Track[];
};

export async function batchRescueTracks(
  unavailableTracks: Track[],
  options: {
    localTracks: Track[];
    privateCloudTracks: Track[];
    minScore?: number;
    signal?: AbortSignal;
    searchFn?: typeof searchCrossSourceCandidates;
  },
): Promise<BatchRescueResult> {
  const {
    localTracks,
    privateCloudTracks,
    minScore = 65,
    signal,
    searchFn = searchCrossSourceCandidates,
  } = options;

  const rescued: BatchRescueMatch[] = [];
  const failed: Track[] = [];

  for (const origin of unavailableTracks) {
    if (signal?.aborted) {
      failed.push(origin);
      continue;
    }

    try {
      const candidates = await searchFn({
        originTrack: origin,
        query: `${origin.title} ${origin.artist}`.trim(),
        includeSameSource: false,
        localTracks,
        privateCloudTracks,
        signal,
      });

      const best =
        candidates.find((c) => !c.track.vip && c.score >= minScore) ??
        candidates.find((c) => c.score >= minScore);

      if (best) {
        rescued.push({ origin, target: best.track, score: best.score });
      } else {
        failed.push(origin);
      }
    } catch {
      failed.push(origin);
    }
  }

  return { rescued, failed };
}
