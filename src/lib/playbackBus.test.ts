import { describe, expect, it, vi } from "vitest";
import { PlaybackScrobbleBus, isScrobbleEligible } from "./playbackBus";

describe("playback scrobble bus", () => {
  it("enforces RFC-001 §4.3 scrobbleEligible thresholds (>= 30s and >= 50% or >= 240s)", () => {
    expect(isScrobbleEligible(15, 29)).toBe(false);
    expect(isScrobbleEligible(14.9, 30)).toBe(false);
    expect(isScrobbleEligible(15, 30)).toBe(true);
    expect(isScrobbleEligible(239, 600)).toBe(false);
    expect(isScrobbleEligible(240, 600)).toBe(true);
    expect(isScrobbleEligible(Number.NaN, 120)).toBe(false);
  });

  it("emits track_start, single progress threshold, track_end and supports replay", () => {
    const emit = vi.fn().mockResolvedValue({ delivered: [], failed: [] });
    const bus = new PlaybackScrobbleBus(emit);
    const track = {
      id: "netease:123",
      title: "夜に駆ける",
      artist: "YOASOBI",
      album: "THE BOOK",
      durationSec: 260,
      source: "netease",
      externalId: "123",
    };

    bus.onTrackStart(track, 260);
    bus.onTrackStart(track, 260);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "track_start",
        scrobbleEligible: false,
      }),
    );

    bus.onTrackProgress(track, 20, 260);
    expect(emit).toHaveBeenCalledTimes(1);

    bus.onTrackProgress(track, 130, 260);
    bus.onTrackProgress(track, 180, 260);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "track_progress",
        positionSec: 130,
        scrobbleEligible: true,
      }),
    );

    bus.onTrackEnd(track, 260, 260);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "track_end",
        scrobbleEligible: true,
      }),
    );

    // Trailing EOF tick right after onTrackEnd must not emit a duplicate progress event
    bus.onTrackProgress(track, 260, 260);
    expect(emit).toHaveBeenCalledTimes(3);

    // Repeat-one replay triggers a fresh start & scrobble cycle
    bus.onTrackStart(track, 260);
    bus.onTrackProgress(track, 140, 260);
    expect(emit).toHaveBeenCalledTimes(5);
  });

  it("swallows emitter rejections without throwing", () => {
    const emit = vi.fn().mockRejectedValue(new Error("network down"));
    const bus = new PlaybackScrobbleBus(emit);
    expect(() =>
      bus.onTrackStart({ id: "t1", title: "Track", artist: "Artist" }, 180),
    ).not.toThrow();
  });
});
