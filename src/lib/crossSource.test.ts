import { describe, expect, it } from "vitest";
import { tracks, type Track } from "@/data/music";
import {
  applyCrossSourceBindingToTrack,
  buildCrossSourceSearchQuery,
  detectVersionFlags,
  normalizeTrackText,
  readCrossSourceBindings,
  scoreCrossSourceCandidate,
  writeCrossSourceBindings,
  type CrossSourceBinding,
} from "./crossSource";

function makeTrack(overrides: Partial<Track>): Track {
  return {
    ...tracks[0],
    id: "netease:1001",
    providerId: "1001",
    source: "netease",
    title: "晴天",
    artist: "周杰伦",
    album: "叶惠美",
    duration: "04:29",
    quality: "FLAC",
    streamUrl: "http://127.0.0.1:3636/api/providers/netease/tracks/1001/stream",
    ...overrides,
  };
}

describe("crossSource matching, binding, and persistence", () => {
  it("normalizes parenthetical suffixes and detects version flags accurately", () => {
    expect(normalizeTrackText("晴天 (2003 Remaster)")).toBe("晴天");
    expect(normalizeTrackText("晴天（电影《不能说的秘密》主题曲）")).toBe("晴天");
    expect(normalizeTrackText("夜曲 (Live) feat. 某人")).toBe("夜曲");
    expect(detectVersionFlags("晴天 (Live 现场版)").live).toBe(true);
    expect(detectVersionFlags("晴天 (伴奏)").instrumental).toBe(true);
    expect(detectVersionFlags("晴天 (Remix DJ)").remix).toBe(true);
    expect(detectVersionFlags("晴天 Cover").cover).toBe(true);
  });

  it("builds concise cross-source search queries without long parenthetical annotations", () => {
    expect(buildCrossSourceSearchQuery("晴天（电影《不能说的秘密》主题曲）", "周杰伦")).toBe("晴天 周杰伦");
    expect(buildCrossSourceSearchQuery("ジェスチャ (feat. 初音ミク)", "DECO*27 / 初音ミク")).toBe("ジェスチャ DECO*27 初音ミク");
    expect(buildCrossSourceSearchQuery("far in the blue sky...(Hypertrance Bootleg)", "dj Toast")).toBe("far in the blue sky... dj Toast");
    expect(buildCrossSourceSearchQuery("【东方】Bad Apple!! [Full Ver.]", "nomico (のみこ)")).toBe("Bad Apple!! nomico");
    expect(buildCrossSourceSearchQuery("(Untitled)", "A / B / C")).toBe("Untitled A B");
  });

  it("ranks high-confidence matching lossless/local candidates ahead of live/cover/VIP mismatches", () => {
    const origin = makeTrack({ id: "netease:1001", title: "晴天", artist: "周杰伦", duration: "04:29" });
    const exactLocal = makeTrack({
      id: "local:abc",
      providerId: undefined,
      source: "local",
      title: "晴天",
      artist: "周杰伦",
      duration: "04:29",
      quality: "Hi-Res",
      streamUrl: "/api/library/tracks/local:abc/stream",
    });
    const exactQqVip = makeTrack({
      id: "qq:2002",
      providerId: "2002",
      source: "qq",
      title: "晴天",
      artist: "周杰伦",
      duration: "04:29",
      quality: "FLAC",
      vip: true,
    });
    const liveVersion = makeTrack({
      id: "bilibili:bv1",
      providerId: "bv1",
      source: "bilibili",
      title: "晴天 (Live 现场版)",
      artist: "周杰伦",
      duration: "05:10",
      quality: "192K" as Track["quality"],
    });
    const instrumentalVersion = makeTrack({
      id: "qq:2003",
      providerId: "2003",
      source: "qq",
      title: "晴天 (伴奏)",
      artist: "周杰伦",
      duration: "04:29",
      quality: "320K",
    });

    const scoredLocal = scoreCrossSourceCandidate(origin, exactLocal);
    const scoredVip = scoreCrossSourceCandidate(origin, exactQqVip);
    const scoredLive = scoreCrossSourceCandidate(origin, liveVersion);
    const scoredInst = scoreCrossSourceCandidate(origin, instrumentalVersion);

    expect(scoredLocal.confidence).toBe("high");
    expect(scoredLocal.score).toBeGreaterThan(90);
    expect(scoredLocal.tags).toContain("高度匹配");
    expect(scoredLocal.tags).toContain("时长一致");
    expect(scoredLocal.tags).toContain("无损优先");
    expect(scoredLocal.score).toBeGreaterThan(scoredVip.score);
    expect(scoredVip.tags).toContain("VIP 受限");
    expect(scoredLive.score).toBeLessThan(scoredLocal.score - 25);
    expect(scoredInst.score).toBeLessThan(scoredLocal.score - 20);
  });

  it("preserves original track identity, cover, and lyrics while overriding playback stream fields", () => {
    const origin = makeTrack({
      id: "netease:1001",
      source: "netease",
      title: "晴天",
      coverUrl: "https://example.com/origin-cover.jpg",
      lyrics: [{ time: "00:10", text: "故事的小黄花" }],
      lyricStatus: "linked",
    });
    const target = makeTrack({
      id: "qq:q999",
      providerId: "q999",
      source: "qq",
      title: "晴天 (QQ Hi-Res)",
      quality: "Hi-Res",
      bitrate: 2304000,
      sampleRate: 96000,
      streamUrl: "/api/sources/qq/tracks/q999/stream",
    });
    const binding: CrossSourceBinding = {
      originTrackId: origin.id,
      target,
      boundAt: Date.now(),
      mode: "manual",
    };

    const applied = applyCrossSourceBindingToTrack(origin, binding);
    expect(applied.id).toBe("netease:1001");
    expect(applied.originTrackId).toBe("netease:1001");
    expect(applied.title).toBe("晴天");
    expect(applied.coverUrl).toBe("https://example.com/origin-cover.jpg");
    expect(applied.lyrics).toEqual([{ time: "00:10", text: "故事的小黄花" }]);
    expect(applied.source).toBe("qq");
    expect(applied.providerId).toBe("q999");
    expect(applied.quality).toBe("Hi-Res");
    expect(applied.sampleRate).toBe(96000);
    expect(applied.streamUrl).toContain("/api/sources/qq/tracks/q999/stream");
  });

  it("persists and loads cross-source bindings in localStorage when available", () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    };
    try {
      const target = makeTrack({ id: "qq:2002", source: "qq", providerId: "2002" });
      writeCrossSourceBindings({
        "netease:1001": {
          originTrackId: "netease:1001",
          target,
          boundAt: 123456,
          mode: "manual",
        },
      });
      const loaded = readCrossSourceBindings();
      expect(loaded["netease:1001"]?.target.id).toBe("qq:2002");
      expect(loaded["netease:1001"]?.mode).toBe("manual");
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });
});
