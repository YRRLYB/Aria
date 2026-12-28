import { describe, expect, it } from "vitest";
import { ListeningSession, confirmsRecentPlay, historyTarget, changedHistoryAccounts } from "./listeningHistory";

describe("playback history receipts", () => {
  it("does not accept an older play of the same track or a stale cloud snapshot as this receipt", () => {
    const last = { id: "1", since: 40000, previous: 41000 };
    expect(confirmsRecentPlay(last, [{ id: "1", playedAt: 41000 }, { id: "2", playedAt: 42000 }])).toBe(false);
    expect(confirmsRecentPlay({ ...last, previous: 0 }, [{ id: "1", playedAt: 29999 }])).toBe(false);
    expect(confirmsRecentPlay(last, [{ id: "1", playedAt: 42000 }])).toBe(true);
  });
  it("clears pending receipts on logout, account replacement, and library changes without disturbing other accounts", () => {
    const before = { netease: "1", bilibili: "2", youtube: "a", subsonic: "home" };
    expect(changedHistoryAccounts(before, { ...before })).toEqual([]);
    expect(changedHistoryAccounts(before, { ...before, bilibili: null, youtube: "b", subsonic: "work" }))
      .toEqual(["bilibili", "youtube", "subsonic"]);
    expect(changedHistoryAccounts(before, null)).toEqual(["netease", "bilibili", "youtube", "subsonic"]);
  });
  it("measures real progress once, ignoring a scrub across the threshold and a paused interval", () => {
    const session = new ListeningSession();
    session.anchor(0, 0);
    expect(session.advance(70, 100, 300, 1)).toBeNull();
    for (let i = 1; i <= 20; i++) expect(session.advance(70 + i, 100, 300 + 1000 * i, 1)).toBeNull();
    session.anchor(10, 70_000);
    for (let i = 1; i < 10; i++) expect(session.advance(10 + i, 100, 70_000 + 1000 * i, 1)).toBeNull();
    expect(session.advance(20, 100, 80_000, 1)).toEqual({ playedSec: 30, durationSec: 100, positionSec: 20 });
    session.anchor(40, 101_000);
    expect(session.advance(41, 100, 102_000, 1)).toBeNull();
  });
  it("submits a long listen before the midpoint and tolerates ordinary clock jitter", () => {
    const session = new ListeningSession();
    session.anchor(0, 0);
    for (let i = 1; i < 30; i++) expect(session.advance(i, 360, i * 1000, 1)).toBeNull();
    expect(session.advance(30.1, 360, 30100, 1)).toMatchObject({ playedSec: 30 });
  });
  it("does not report stalls, previews or unknown durations", () => {
    const session = new ListeningSession();
    session.anchor(0, 0);
    for (let i = 1; i <= 60; i++) {
      expect(session.advance(0, 60, i * 1000, 1)).toBeNull();
    }
    for (let i = 1; i <= 30; i++) {
      expect(session.advance(i, 30, (i + 60) * 1000, 1, 240)).toBeNull();
    }
    expect(session.advance(31, 0, 91_000, 1)).toBeNull();
  });
  it("uses a source-specific id on a manual switch and preserves private library ids", () => {
    expect(historyTarget({ id: "qq:aa", providerId: "netease:42", source: "netease" })).toEqual({ source: "netease", id: "42" });
    expect(historyTarget({ id: "bilibili:BVabc:44", source: "bilibili" })).toEqual({ source: "bilibili", id: "BVabc:44" });
    expect(historyTarget({ id: "subsonic:nas:a:2", source: "subsonic" })).toEqual({ source: "subsonic", id: "nas:a:2" });
    expect(historyTarget({ id: "aria-room:guest", providerId: "43", source: "netease" })).toBeNull();
    expect(historyTarget({ id: "file", source: "local" })).toBeNull();
    expect(historyTarget({ id: "qq:aa", source: "netease" })).toBeNull();
  });
});
