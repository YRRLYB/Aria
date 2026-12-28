import type { Track } from "@/data/music";

export const historySources = ["netease", "bilibili", "youtube", "subsonic"] as const;
export type HistorySource = typeof historySources[number];
export type HistoryAccounts = Record<HistorySource, string | null>;
export type RecentPlayCheck = { id: string; since: number; previous: number };

export function changedHistoryAccounts(before: HistoryAccounts | null, after: HistoryAccounts | null) {
  return historySources.filter(source => (before?.[source] ?? null) !== (after?.[source] ?? null));
}

export function confirmsRecentPlay(last: RecentPlayCheck, items: { id: string; playedAt: number }[]) {
  return items.some(item => item.id === last.id && item.playedAt >= last.since && item.playedAt > last.previous);
}
export type HistoryReceipt = { positionSec: number; durationSec: number; playedSec: number; playlistId?: string };

export function historyTarget(track: Pick<Track, "id" | "source" | "providerId">) {
  if (track.id.startsWith("aria-room:") || track.id === "idle") return null;
  const source = historySources.find(id => track.source === id);
  if (!source) return null;
  const prefix = source + ":";
  const raw = track.providerId?.trim() || (track.id.startsWith(prefix) ? track.id : "");
  const id = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  if (!id || (source === "subsonic" && id.indexOf(":") < 1)) return null;
  return { source, id };
}

/** Accumulate advancing media time, bounded by real elapsed time. The player
 * clock also emits on seeks, decoder changes and metadata updates. */
export class ListeningSession {
  private position = 0;
  private clock = 0;
  private listened = 0;
  private submitted = false;

  anchor(position: number, now: number) {
    this.position = position;
    this.clock = now;
  }

  advance(position: number, duration: number, now: number, speed: number, catalogDuration = 0): HistoryReceipt | null {
    if (this.submitted || !Number.isFinite(position) || !Number.isFinite(now)) return null;
    const delta = position - this.position;
    const elapsed = (now - this.clock) / 1000;
    this.anchor(position, now);
    if (!Number.isFinite(duration) || duration < 30 || position < 0 || position > duration + 1) return null;
    // Some services deliver a 30-second preview even though the listing is full length.
    if (catalogDuration > 45 && duration <= 36) return null;
    if (elapsed <= 0 || delta <= 0 || delta > Math.min(12, elapsed * speed + .65)) return null;
    this.listened += Math.min(delta, elapsed * speed + .08);
    const durationSec = Math.round(duration);
    const playedSec = Math.min(Math.floor(this.listened), durationSec);
    if (playedSec < Math.min(durationSec / 2, 30)) return null;
    this.submitted = true;
    return { playedSec, durationSec, positionSec: Math.min(Math.floor(position), durationSec) };
  }
}
