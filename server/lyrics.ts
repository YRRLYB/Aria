import { loadNeteaseApi } from "./clients/neteaseApi";
import { cleanYoutubeTrackQuery } from "../src/lib/localMetadata";
import type { LyricLine } from "../src/lib/lyricTypes";
import type { LyricCandidate, ScannedTrack } from "./types";
import { getDefaultPluginRuntimeHost } from "./plugins/runtimeHost";
import { fetchNeteaseLyrics } from "./services/lyricService";
import { getQqLyrics, searchQqTracks } from "./sources/qq/client";
import { isSourceActiveAndEnabled } from "./sources/registry";
import { HttpError } from "./utils/httpError";
import { parseNeteaseLyrics } from "./utils/lyricParser";

type SearchSong = {
  id: number | string;
  name: string;
  ar?: Array<{ name: string }>;
  artists?: Array<{ name: string }>;
  al?: { name?: string; picUrl?: string };
  album?: { name?: string; picUrl?: string };
};

export async function searchLyricCandidates(query: {
  title: string;
  artist?: string;
  album?: string;
}, options?: { previewLimit?: number }): Promise<LyricCandidate[]> {
  const cleaned = cleanYoutubeTrackQuery(query);
  const titleQuery = cleaned.title || query.title.trim();
  const artistQuery = cleaned.artist || undefined;
  const keywords = [titleQuery, artistQuery].filter(Boolean).join(" ");
  const previewLimit = options?.previewLimit ?? 6;

  const [neteaseAvailable, qqAvailable] = await Promise.all([
    isSourceActiveAndEnabled("netease"),
    isSourceActiveAndEnabled("qq"),
  ]);

  const [neteaseResult, qqResult, pluginResult] = await Promise.allSettled([
    neteaseAvailable
      ? loadNeteaseApi().then(api => api.cloudsearch({ keywords, type: 1, limit: 6 }))
      : null,
    qqAvailable ? searchQqTracks(keywords, 4, 0) : Promise.resolve([]),
    getDefaultPluginRuntimeHost()
      .searchLyricsViaPlugins({
        title: titleQuery,
        artist: artistQuery ?? "",
        album: cleaned.album || undefined,
      })
      .catch(() => []),
  ]);

  const songs =
    neteaseResult.status === "fulfilled"
      ? (((neteaseResult.value?.body?.result as { songs?: SearchSong[] } | undefined)?.songs ?? []).slice(0, 6))
      : [];
  const qqTracks = qqResult.status === "fulfilled" ? qqResult.value.slice(0, 4) : [];
  const pluginBatches = pluginResult.status === "fulfilled" ? pluginResult.value : [];

  const neteaseCandidates = await Promise.all(
    songs.map(async (song, index) => {
      const lyric = index < previewLimit ? await readLyricPreview(song.id) : [];
      return {
        id: `netease:${song.id}`,
        source: "网易云" as const,
        title: song.name,
        artist: (song.ar ?? song.artists ?? []).map((artist) => artist.name).join(" / ") || artistQuery || "未知艺人",
        album: song.al?.name ?? song.album?.name ?? cleaned.album ?? "未知专辑",
        coverUrl: song.al?.picUrl ?? song.album?.picUrl ?? null,
        score: Math.max(72, 98 - index * 5),
        preview: lyric,
      };
    }),
  );

  const remainingPreviewSlots = Math.max(0, previewLimit - neteaseCandidates.length);
  const qqCandidates = await Promise.all(
    qqTracks.map(async (track, index) => {
      const lyric = index < remainingPreviewSlots ? await readQqLyricPreview(track.id) : [];
      return {
        id: `qq:${track.id}`,
        source: "QQ音乐" as const,
        title: track.title,
        artist: track.artist || artistQuery || "未知艺人",
        album: track.album || cleaned.album || "未知专辑",
        coverUrl: track.coverUrl ?? null,
        score: Math.max(70, 96 - index * 5),
        preview: lyric,
      };
    }),
  );

  const pluginCandidates: LyricCandidate[] = [];
  for (const batch of pluginBatches) {
    for (let index = 0; index < batch.candidates.length; index += 1) {
      const raw = batch.candidates[index];
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const rawId = typeof item.id === "string" || typeof item.id === "number" ? String(item.id) : "";
      const rawTitle = typeof item.title === "string" ? item.title.trim() : "";
      if (!rawId || !rawTitle) continue;
      const scoreNum =
        typeof item.score === "number" && Number.isFinite(item.score)
          ? Math.max(1, Math.min(100, Math.round(item.score)))
          : Math.max(68, 92 - index * 4);
      const preview = Array.isArray(item.preview)
        ? item.preview
            .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
            .slice(0, 3)
        : [];
      pluginCandidates.push({
        id: `plugin:${batch.pluginId}:${rawId}`,
        source:
          typeof item.source === "string" && item.source.trim()
            ? item.source.trim()
            : batch.pluginId,
        title: rawTitle,
        artist:
          typeof item.artist === "string" && item.artist.trim()
            ? item.artist.trim()
            : artistQuery || "未知艺人",
        album:
          typeof item.album === "string" && item.album.trim()
            ? item.album.trim()
            : cleaned.album || "未知专辑",
        coverUrl: typeof item.coverUrl === "string" ? item.coverUrl : null,
        score: scoreNum,
        preview,
      });
    }
  }

  return [...neteaseCandidates, ...qqCandidates, ...pluginCandidates];
}

export function candidatesFromTrack(track: ScannedTrack) {
  return searchLyricCandidates({
    title: track.title,
    artist: track.artist,
    album: track.album,
  });
}

function normalizePluginFetchedLyrics(fetched: unknown): LyricLine[] {
  if (!fetched) return [];
  if (typeof fetched === "string") {
    return parseNeteaseLyrics({ lrc: { lyric: fetched } });
  }
  if (Array.isArray(fetched)) {
    const normalized: LyricLine[] = [];
    for (const item of fetched) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.time !== "string" || typeof rec.text !== "string") continue;
      normalized.push({
        time: rec.time,
        text: rec.text,
        ...(typeof rec.startTime === "number" ? { startTime: rec.startTime } : {}),
        ...(typeof rec.duration === "number" ? { duration: rec.duration } : {}),
        ...(typeof rec.translation === "string" ? { translation: rec.translation } : {}),
      });
    }
    return normalized;
  }
  if (typeof fetched === "object") {
    const obj = fetched as { lrc?: unknown; tlyric?: unknown };
    if (typeof obj.lrc === "string") {
      return parseNeteaseLyrics({
        lrc: { lyric: obj.lrc },
        ...(typeof obj.tlyric === "string" ? { tlyric: { lyric: obj.tlyric } } : {}),
      });
    }
  }
  return [];
}

export async function resolveLyricLines(candidateId: string) {
  let lines: LyricLine[] = [];
  const source = candidateId.split(":", 1)[0];
  if ((source === "netease" || source === "qq") && !(await isSourceActiveAndEnabled(source))) {
    const name = source === "netease" ? "网易云音乐" : "QQ 音乐";
    throw new HttpError(409, `请先启用${name}音源，或重新匹配歌词。`, "SOURCE_PLUGIN_REQUIRED");
  }
  if (candidateId.startsWith("netease:")) {
    lines = await fetchNeteaseLyrics(candidateId.slice("netease:".length));
  } else if (candidateId.startsWith("qq:")) {
    lines = await getQqLyrics(candidateId.slice("qq:".length));
  } else if (candidateId.startsWith("plugin:")) {
    const rest = candidateId.slice("plugin:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const pluginId = rest.slice(0, sep);
      const innerId = rest.slice(sep + 1);
      const fetched = await getDefaultPluginRuntimeHost().fetchLyricsViaPlugin(pluginId, innerId);
      lines = normalizePluginFetchedLyrics(fetched);
    }
  }
  if (!lines.length) return [];
  try {
    const transformed = await getDefaultPluginRuntimeHost().transformLyricsViaPlugins(lines, {
      title: "",
      artist: "",
    });
    return Array.isArray(transformed) && transformed.length > 0
      ? (transformed as LyricLine[])
      : lines;
  } catch {
    return lines;
  }
}

async function readQqLyricPreview(songmid: string) {
  try {
    const lines = await getQqLyrics(songmid);
    return lines
      .map((line) => line.text.trim())
      .filter((line) => line && !line.includes("作词") && !line.includes("作曲"))
      .slice(0, 3);
  } catch {
    return [];
  }
}

async function readLyricPreview(songId: string | number) {
  try {
    const response = await (await loadNeteaseApi()).lyric({ id: songId });
    const lyric = (response.body?.lrc as { lyric?: string } | undefined)?.lyric ?? "";
    return lyric
      .split("\n")
      .map((line) => line.replace(/\[[^\]]+\]/g, "").trim())
      .filter((line) => line && !line.includes("作词") && !line.includes("作曲"))
      .slice(0, 3);
  } catch {
    return [];
  }
}
