import { describe, expect, it } from "vitest";
import { canPlayTrackVideo, isStandaloneMvSource, resolveNextVideoMode } from "./features";

describe("video capability feature gates", () => {
  it("allows video mode for bilibili, youtube, netease and qq tracks when videoUrl is present", () => {
    expect(canPlayTrackVideo({ source: "netease", videoUrl: "/api/sources/netease/tracks/1/video" })).toBe(true);
    expect(canPlayTrackVideo({ source: "qq", videoUrl: "/api/sources/qq/tracks/mid1/video" })).toBe(true);
    expect(canPlayTrackVideo({ source: "bilibili", videoUrl: "/api/sources/bilibili/tracks/bv1/video" })).toBe(true);
    expect(canPlayTrackVideo({ source: "youtube", videoUrl: "/api/sources/youtube/tracks/yt1/video" })).toBe(true);
    expect(canPlayTrackVideo({ source: "netease", videoUrl: undefined })).toBe(false);
    expect(canPlayTrackVideo({ source: "local", videoUrl: "/fake" })).toBe(false);
  });

  it("identifies NetEase and QQ as standalone muxed MV sources", () => {
    expect(isStandaloneMvSource("netease")).toBe(true);
    expect(isStandaloneMvSource("qq")).toBe(true);
    expect(isStandaloneMvSource("bilibili")).toBe(false);
    expect(isStandaloneMvSource("youtube")).toBe(false);
    expect(isStandaloneMvSource("local")).toBe(false);
  });

  it("offers lookup for cached official tracks, without auto-opening an empty stage on the next song", () => {
    for (const source of ["netease", "qq"] as const) {
      const track = { source, providerId: "123" };
      expect(canPlayTrackVideo(track)).toBe(true);
      expect(canPlayTrackVideo(track, false)).toBe(false);
      expect(resolveNextVideoMode(true, track)).toBe(false);
      expect(canPlayTrackVideo({ source, id: source + ":123" })).toBe(true);
      expect(canPlayTrackVideo({ source, providerId: " " })).toBe(false);
      expect(resolveNextVideoMode(true, { ...track, videoUrl: "/video" })).toBe(true);
    }
  });
});
