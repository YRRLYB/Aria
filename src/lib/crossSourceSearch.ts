import type { Track } from "@/data/music";
import { api, apiUrl } from "@/lib/api";
import { pluginsApi } from "@/lib/pluginsApi";
import { providerTrackToUiTrack } from "@/lib/trackMappers";
import {
  buildCrossSourceSearchQuery,
  normalizeTrackText,
  scoreCrossSourceCandidate,
  type CrossSourceCandidate,
} from "./crossSource";

const ONLINE_CROSS_SOURCES = ["netease", "qq", "bilibili", "youtube"] as const;
const SOURCE_TIMEOUT_MS = 4_500;

function matchesLocalQuery(track: Track, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const hay = normalizeTrackText(`${track.title} ${track.artist} ${track.album}`);
  return tokens.some((tok) => hay.includes(tok));
}

function parseDurationSeconds(duration?: string): number | undefined {
  if (!duration) return undefined;
  const parts = duration.split(":").map((p) => Number(p));
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
    return parts[0] * 60 + parts[1];
  }
  return undefined;
}

function mapLevelToQuality(
  level: string | null | undefined,
  fallback: Track["quality"],
): Track["quality"] {
  switch (level) {
    case "jymaster":
      return "臻品";
    case "hires":
      return "Hi-Res";
    case "lossless":
      return "Lossless";
    case "exhigh":
      return "320K";
    case "standard":
    case "higher":
      return "128K";
    default:
      return fallback;
  }
}

function sortCandidates(list: CrossSourceCandidate[]): CrossSourceCandidate[] {
  return [...list].sort((a, b) => b.score - a.score);
}

export async function searchCrossSourceCandidates(params: {
  originTrack: Track;
  query: string;
  includeSameSource?: boolean;
  localTracks: Track[];
  privateCloudTracks: Track[];
  signal?: AbortSignal;
  onPartial?: (candidates: CrossSourceCandidate[]) => void;
}): Promise<CrossSourceCandidate[]> {
  const {
    originTrack,
    query,
    includeSameSource = false,
    localTracks,
    privateCloudTracks,
    signal,
    onPartial,
  } = params;

  const trimmed = query.trim() || buildCrossSourceSearchQuery(originTrack.title, originTrack.artist);
  const normalizedQuery = normalizeTrackText(trimmed);
  const tokens = normalizedQuery.split(/\s+/).filter((t) => t.length >= 1);

  const byId = new Map<string, CrossSourceCandidate>();
  const ingestTracks = (items: Track[]) => {
    for (const item of items) {
      if (item.id === originTrack.id) continue;
      if (!includeSameSource && item.source === originTrack.source) continue;
      const scored = scoreCrossSourceCandidate(originTrack, item);
      const existing = byId.get(item.id);
      if (!existing || scored.score > existing.score) {
        byId.set(item.id, scored);
      }
    }
  };

  // 1. Instant local & private cloud matching (0ms)
  const offlineMatches = [...localTracks, ...privateCloudTracks].filter((t) =>
    matchesLocalQuery(t, tokens),
  );
  ingestTracks(offlineMatches);
  if (byId.size > 0) {
    onPartial?.(sortCandidates(Array.from(byId.values())));
  }

  if (signal?.aborted) return sortCandidates(Array.from(byId.values()));

  // 2. Discover enabled online & dynamic plugin sources
  let enabledIds: string[] = [...ONLINE_CROSS_SOURCES];
  try {
    const res = await api.listSources();
    const available = res.sources
      .filter(
        (s) =>
          s.enabled !== false &&
          s.capabilities.playback &&
          s.id !== "subsonic" &&
          s.id !== "webdav",
      )
      .map((s) => s.id);
    if (available.length > 0) {
      enabledIds = available;
    }
  } catch {
    // Use default source list if /api/sources failed
  }

  const targetSources = includeSameSource
    ? enabledIds
    : enabledIds.filter((id) => id !== originTrack.source);

  const resolverTask = (async () => {
    if (signal?.aborted) return;
    try {
      const resolvePromise = pluginsApi.resolveStream({
        title: originTrack.title || trimmed,
        artist: originTrack.artist || "",
        album: originTrack.album || undefined,
        durationSec: parseDurationSeconds(originTrack.duration),
        source: originTrack.source,
        externalId: originTrack.providerId ?? originTrack.id,
      });
      const timeoutPromise = new Promise<null>((resolve) => {
        const timer = setTimeout(() => resolve(null), SOURCE_TIMEOUT_MS);
        signal?.addEventListener("abort", () => clearTimeout(timer), { once: true });
      });
      const result = await Promise.race([resolvePromise, timeoutPromise]);
      if (!result?.match?.streamUrl || signal?.aborted) return;
      const resolvedTrack: Track = {
        ...originTrack,
        id: `plugin:resolver:${result.match.pluginId}:${originTrack.id}`,
        source: `plugin:${result.match.pluginId}` as Track["source"],
        streamUrl: apiUrl(result.match.streamUrl),
        quality: mapLevelToQuality(result.match.currentLevel, originTrack.quality),
        bitrate:
          typeof result.match.bitrate === "number" && result.match.bitrate > 0
            ? result.match.bitrate
            : originTrack.bitrate,
        sampleRate:
          typeof result.match.sampleRate === "number" && result.match.sampleRate > 0
            ? result.match.sampleRate
            : originTrack.sampleRate,
      };
      ingestTracks([resolvedTrack]);
      onPartial?.(sortCandidates(Array.from(byId.values())));
    } catch {
      // Ignore resolver errors so source searches remain unaffected
    }
  })();

  await Promise.all([
    resolverTask,
    ...targetSources.map(async (sourceId) => {
      if (signal?.aborted) return;
      try {
        const searchPromise = api.searchSource(sourceId, trimmed, "tracks", 12, 0);
        const timeoutPromise = new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), SOURCE_TIMEOUT_MS);
          signal?.addEventListener("abort", () => clearTimeout(timer), { once: true });
        });
        const page = await Promise.race([searchPromise, timeoutPromise]);
        if (!page || signal?.aborted) return;
        const mapped = (page.tracks ?? []).map((item, idx) => providerTrackToUiTrack(item, idx));
        if (mapped.length > 0) {
          ingestTracks(mapped);
          onPartial?.(sortCandidates(Array.from(byId.values())));
        }
      } catch {
        // Ignore single-source failure so remaining sources succeed
      }
    }),
  ]);

  return sortCandidates(Array.from(byId.values()));
}
