import { afterEach, describe, expect, it, vi } from "vitest";
import { tracks } from "@/data/music";
import { readPlayHistory, restoreHistorySelection, writePlayHistory } from "./playHistory";

afterEach(() => vi.unstubAllGlobals());

describe("history on startup", () => {
  it("keeps the recent song shown on Home while the online library is arriving", () => {
    const old = { ...tracks[0], id: "netease:6", source: "netease" as const, streamUrl: "/api/providers/netease/tracks/6/stream" };
    const recent = { ...old, id: "netease:7", streamUrl: "/api/providers/netease/tracks/7/stream" };
    const entries = [{ track: old, playedAt: 10, count: 8 }, { track: recent, playedAt: 20, count: 1 }];
    const restored = restoreHistorySelection({ volume: 22 }, entries);
    expect(restored).toMatchObject({ activeTrackId: recent.id, activeTrackSnapshot: recent, volume: 22, playing: false });
    expect(restored.playQueueIds).toEqual([recent.id, old.id]);
    expect(entries[0].track).toBe(old);
    const selected = { activeTrackId: old.id, activeTrackSnapshot: old, playQueueIds: [old.id] };
    expect(restoreHistorySelection(selected, entries)).toBe(selected);
    expect(restoreHistorySelection({ activeTrackId: "netease:99" }, entries).activeTrackSnapshot).toBeUndefined();
  });
  it("does not revive an ended room or replace a previously saved queue with history", () => {
    const track = { ...tracks[0], id: "aria-room:guest", streamUrl: "/api/aria-room/guest/stream/example" };
    const saved = { playQueueIds: ["local:2"] };
    const entries = [{ track, playedAt: 12, count: 1 }];
    expect(restoreHistorySelection({}, entries)).toEqual({});
    expect(restoreHistorySelection(saved, entries)).toBe(saved);
  });
  it("recovers valid entries around a broken snapshot and an invalid date", () => {
    const track = { ...tracks[0], source: "plugin:radio", streamUrl: "/stream/radio" };
    const stored = [
      { track: { ...track, id: "bad-date" }, playedAt: 1e22 },
      { track: { id: "incomplete" }, playedAt: 1000 },
      { track: { ...track, duration: null, lyrics: [null], album: undefined }, playedAt: 1200, count: 2 },
      { track: tracks[1], playedAt: 1100 },
    ];
    const values = new Map([["aria-play-history", JSON.stringify(stored)]]);
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } });
    const history = readPlayHistory();
    expect(history.map((entry) => entry.track.id)).toEqual([track.id, tracks[1].id]);
    expect(history[0].track).toMatchObject({ duration: "--:--", album: "Aria", lyrics: [] });
    writePlayHistory(history);
    expect(readPlayHistory()[0]).toMatchObject({ count: 2, track: { source: "plugin:radio", streamUrl: "/stream/radio" } });
  });
});
