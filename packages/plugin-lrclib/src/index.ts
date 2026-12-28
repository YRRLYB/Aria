import { defineAriaPlugin, type TrackBasicMeta } from "../../plugin-sdk/index";

type LrclibRecord = {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
};

type ParsedLyricLine = {
  time: string;
  startTime: number;
  text: string;
  timingVersion: number;
};

function formatDisplayTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parseSyncedLrc(raw: string): ParsedLyricLine[] {
  const offset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000;
  const lines: ParsedLyricLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const matches = [...row.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const last = matches[matches.length - 1];
    const text = row.slice((last.index ?? 0) + last[0].length).trim();
    if (!text) continue;
    for (const match of matches) {
      const frac = match[3] ? Number(`0.${match[3]}`) : 0;
      const startTime = Math.max(0, Number(match[1]) * 60 + Number(match[2]) + frac + offset);
      lines.push({
        time: formatDisplayTime(startTime),
        startTime,
        text,
        timingVersion: 1,
      });
    }
  }
  return lines.sort((a, b) => a.startTime - b.startTime);
}

function parsePlainLyrics(raw: string): ParsedLyricLine[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text, index) => ({
      time: formatDisplayTime(index * 4),
      startTime: index * 4,
      text,
      timingVersion: 1,
    }));
}

function extractPreview(item: LrclibRecord): string[] {
  const raw = item.syncedLyrics || item.plainLyrics || "";
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[^\]]+\]/g, "").trim())
    .filter(Boolean)
    .slice(0, 3);
}

async function resolveBaseUrl(getConfig: () => Promise<Record<string, unknown>>): Promise<string> {
  const config = await getConfig().catch(() => ({}));
  const raw =
    typeof (config as { baseUrl?: unknown }).baseUrl === "string"
      ? (config as { baseUrl: string }).baseUrl.trim()
      : "";
  return (raw || "https://lrclib.net").replace(/\/+$/, "");
}

export default defineAriaPlugin(async (ctx) => {
  return {
    lyricsProvider: {
      async search(meta: TrackBasicMeta) {
        const title = meta.title.trim();
        if (!title) return [];
        const baseUrl = await resolveBaseUrl(() => ctx.getConfig());
        const params = new URLSearchParams({ track_name: title });
        if (meta.artist?.trim()) params.set("artist_name", meta.artist.trim());
        if (meta.album?.trim()) params.set("album_name", meta.album.trim());

        const res = await ctx.http.fetch(`${baseUrl}/api/search?${params.toString()}`, {
          timeoutMs: 8_000,
        });
        if (!res.ok) return [];
        const rows = (await res.json().catch(() => [])) as LrclibRecord[];
        if (!Array.isArray(rows)) return [];
        return rows
          .filter((row) => row && typeof row.id === "number" && (row.syncedLyrics || row.plainLyrics))
          .slice(0, 6)
          .map((row, index) => ({
            id: String(row.id),
            source: "LRCLIB",
            title: row.trackName?.trim() || title,
            artist: row.artistName?.trim() || meta.artist || "未知艺人",
            album: row.albumName?.trim() || meta.album || "未知专辑",
            coverUrl: null,
            score: Math.max(68, (row.syncedLyrics ? 92 : 78) - index * 4),
            preview: extractPreview(row),
          }));
      },

      async fetch(id: string) {
        const baseUrl = await resolveBaseUrl(() => ctx.getConfig());
        const res = await ctx.http.fetch(`${baseUrl}/api/get/${encodeURIComponent(id)}`, {
          timeoutMs: 8_000,
        });
        if (!res.ok) return [];
        const item = (await res.json().catch(() => null)) as LrclibRecord | null;
        if (!item) return [];
        if (typeof item.syncedLyrics === "string" && item.syncedLyrics.trim()) {
          const synced = parseSyncedLrc(item.syncedLyrics);
          if (synced.length > 0) return synced;
        }
        if (typeof item.plainLyrics === "string" && item.plainLyrics.trim()) {
          return parsePlainLyrics(item.plainLyrics);
        }
        return [];
      },
    },
  };
});
