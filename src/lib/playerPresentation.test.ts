import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adaptPaletteForTheme,
  contrastRatio,
  createCachedQueueSnapshots,
  extractDominantColors,
  fallbackReachableQuality,
  formatAudioDetail,
  formatBitrate,
  formatDuration,
  formatSampleRate,
  hasSyncedLyrics,
  mergeTrackRecord,
  mergeTracks,
  normalizeQuality,
  parseDuration,
  readCachedAudioSettings,
  readCachedCoverPalette,
  readCachedPlayerState,
  readableForegroundForAccent,
  resolveDisplayedQualityLevel,
  restoreTrackLyrics,
  restoreTrackSnapshot,
  selectPlaybackQuality,
  trimTrackCache,
  writeCachedAudioSettings,
  writeCachedCoverPalette,
  writeCachedLyrics,
  writeCachedPlayerState,
} from "./playerPresentation";
import { mergeQueueTrackSources } from "./playQueue";
import { tracks } from "@/data/music";

function mockLocalStorage() {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  vi.stubGlobal("window", { localStorage });
  return localStorage;
}

afterEach(() => vi.unstubAllGlobals());

describe("playerPresentation", () => {
  function sampleCover(...swatches: Array<[number, number, number, number, number]>) {
    const data = new Uint8ClampedArray(swatches.flatMap(([n, ...rgba]) => Array(n).fill(rgba).flat()));
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data }) }) }),
    });
    return extractDominantColors({ naturalWidth: 72, naturalHeight: 72 } as HTMLImageElement);
  }

  it("samples only the visible square in the middle of a wide cover", () => {
    const drawImage = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({ drawImage, getImageData: () => ({ data: [] }) }) }),
    });
    const cover = { naturalWidth: 1280, naturalHeight: 720 } as HTMLImageElement;
    extractDominantColors(cover);
    expect(drawImage).toHaveBeenCalledWith(cover, 280, 0, 720, 720, 0, 0, 72, 72);
    const bitmap = { width: 320, height: 480 } as ImageBitmap;
    extractDominantColors(bitmap);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 80, 320, 320, 0, 0, 72, 72);
  });

  it("keeps the artwork's pigment and the second hue even with black margins and white type", () => {
    const colors = sampleCover([65, 24, 24, 24, 255], [15, 250, 250, 250, 255],
      [13, 37, 141, 145, 255], [7, 232, 137, 76, 255], [70, 0, 255, 0, 0]);
    expect(colors).toEqual({ primary: "#258d91", secondary: "#e8894c" });
  });

  it("retains the hue of dark and high-key covers without rounding them to a preset", () => {
    expect(sampleCover([10, 4, 17, 30, 255]).primary).toBe("#04111e");
    expect(sampleCover([10, 247, 227, 219, 255]).primary).toBe("#f7e3db");
  });

  it("keeps monochrome covers neutral even on a dark stage", () => {
    const raw = sampleCover([50, 12, 12, 12, 255], [48, 244, 244, 244, 255], [2, 255, 0, 0, 255]);
    expect(raw).toEqual({ primary: "#0c0c0c", secondary: "#f4f4f4" });
    const palette = adaptPaletteForTheme(raw, true);
    for (const hex of [palette.primary, palette.secondary]) {
      expect(hex.slice(1, 3)).toEqual(hex.slice(3, 5));
      expect(hex.slice(3, 5)).toEqual(hex.slice(5));
      expect(contrastRatio(hex, "#14141d")).toBeGreaterThan(4.5);
    }
  });

  it("preserves the fallback artwork for both the restored player and its queue", () => {
    mockLocalStorage();
    const track = { ...tracks[0], coverUrl: undefined, coverFallbackUrl: "/covers/fallback.jpg" };
    writeCachedPlayerState({
      activeTrackId: track.id,
      activeTrackSnapshot: track,
      playQueueSnapshots: createCachedQueueSnapshots([track]),
    });
    const restored = readCachedPlayerState();
    expect(restored.activeTrackSnapshot?.coverFallbackUrl).toBe(track.coverFallbackUrl);
    expect(restored.playQueueSnapshots?.[0].coverFallbackUrl).toBe(track.coverFallbackUrl);
  });

  it("restores a plugin track and the private cloud instance in a mixed queue after restart", () => {
    mockLocalStorage();
    const radio = { ...tracks[0], id: "plugin:radio:42", source: "plugin:radio" as const, providerId: "42" };
    const cloud = { ...tracks[1], id: "webdav:nas:3", source: "webdav" as const, privateCloudInstanceId: "nas" };
    writeCachedPlayerState({
      activeTrackId: radio.id,
      activeTrackSnapshot: radio,
      playQueueSnapshots: createCachedQueueSnapshots([radio, cloud]),
    });
    const restored = readCachedPlayerState();
    expect(restored.activeTrackSnapshot).toMatchObject({ source: "plugin:radio", providerId: "42" });
    expect(restored.playQueueSnapshots).toMatchObject([
      { source: "plugin:radio" },
      { source: "webdav", privateCloudInstanceId: "nas" },
    ]);
  });

  it("formats and parses durations", () => {
    expect(formatDuration(null)).toBe("--:--");
    expect(formatDuration(0)).toBe("--:--");
    expect(formatDuration(Infinity)).toBe("--:--");
    expect(formatDuration(-5)).toBe("--:--");
    expect(formatDuration(65)).toBe("1:05");
    expect(parseDuration("[01:02.50]")).toBe(62.5);
    expect(parseDuration("1:02:03")).toBe(3723);
    expect(parseDuration("bad")).toBe(0);
  });

  it("normalizes quality and audio details", () => {
    expect(normalizeQuality("Hi-Res")).toBe("Hi-Res");
    expect(normalizeQuality("unknown")).toBe("320K");
    expect(formatBitrate(1_411_200)).toBe("1411 kbps");
    expect(formatBitrate(1_411_200, true)).toBe("1411k");
    expect(formatSampleRate(44_100)).toBe("44.1 kHz");
    expect(formatSampleRate(96_000, true)).toBe("96kHz");

    const track = {
      quality: "Lossless",
      bitrate: 1_411_200,
      sampleRate: 44_100,
      currentLevel: null,
    } as Parameters<typeof formatAudioDetail>[0];
    const detail = formatAudioDetail(track);
    expect(detail).toContain("Lossless");
    expect(detail).toContain("1411k");
    expect(detail).toContain("44.1kHz");

    expect(normalizeQuality("臻品")).toBe("臻品");
    expect(formatAudioDetail({ ...track, currentLevel: "jymaster" })).toContain("臻品");
    expect(formatAudioDetail({ ...track, currentLevel: "hires" }, "jymaster")).toContain("Hi-Res");
    expect(formatAudioDetail({ ...track, currentLevel: "hires" }, "jymaster")).not.toContain("臻品");
  });

  it("merges and trims tracks without reordering unique entries", () => {
    const first = { id: "a" } as Parameters<typeof mergeTracks>[0][number];
    const duplicate = { id: "a" } as Parameters<typeof mergeTracks>[0][number];
    const second = { id: "b" } as Parameters<typeof mergeTracks>[0][number];
    const third = { id: "c" } as Parameters<typeof mergeTracks>[0][number];

    expect(mergeTracks([first, duplicate, second]).map((track) => track.id)).toEqual(["a", "b"]);
    expect(trimTrackCache([first, second, third], 2).map((track) => track.id)).toEqual(["b", "c"]);
  });

  it("refreshes a cached track when a playable copy arrives later", () => {
    const stale = {
      id: "netease:42",
      title: "Song",
      artist: "Artist",
      album: "Album",
      duration: "03:00",
      quality: "Lossless",
      source: "netease",
      cover: "#111",
      accent: "#111",
      waveform: [],
      lyricStatus: "searchable",
      lyrics: [],
    } as Parameters<typeof trimTrackCache>[0][number];
    const fresh = { ...stale, streamUrl: "/api/providers/netease/tracks/42/stream" };

    expect(trimTrackCache([stale, fresh])[0].streamUrl).toBe(fresh.streamUrl);
    // Never trade a playable cached copy for a metadata-only refresh.
    expect(trimTrackCache([fresh, stale])[0].streamUrl).toBe(fresh.streamUrl);
  });

  it("restores a NetEase song with metadata only in the active slot and queue before a library refresh", () => {
    const storage = mockLocalStorage();
    const song = { id: "netease:7210", title: "Restored", artist: "Singer", source: "netease" };
    storage.setItem("aria-player-state", JSON.stringify({
      activeTrackId: song.id, activeTrackSnapshot: song, playQueueIds: [song.id],
      playQueueSnapshots: [{ ...song, streamUrl: " " }],
    }));
    const restored = readCachedPlayerState();
    const expected = { providerId: "7210", streamUrl: "/api/providers/netease/tracks/7210/stream" };
    expect(restored.activeTrackSnapshot).toMatchObject(expected);
    const queue = mergeQueueTrackSources(restored.playQueueIds!, [], restored.playQueueSnapshots!);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject(expected);
  });

  it("rebinds obsolete NetEase proxy routes to the current session without touching room relays, custom streams or invalid ids", () => {
    const song = { id: "netease:72", providerId: "netease:72", source: "netease", title: "Song", artist: "Singer" };
    for (const streamUrl of ["/api/providers/netease/stream/72", "http://127.0.0.1:3637/api/providers/netease/tracks/72/stream?level=hires&token=old"]) {
      expect(restoreTrackSnapshot({ ...song, streamUrl })).toMatchObject({
        providerId: "72", streamUrl: "/api/providers/netease/tracks/72/stream",
      });
    }
    const relay = "/api/aria-room/guest/stream/local-test";
    expect(restoreTrackSnapshot({ ...song, id: "aria-room:guest", streamUrl: relay })?.streamUrl).toBe(relay);
    expect(restoreTrackSnapshot({ ...song, streamUrl: "/custom/test.wav" })?.streamUrl).toBe("/custom/test.wav");
    expect(restoreTrackSnapshot({ ...song, id: "netease:x", providerId: "../broken" })?.streamUrl).toBeUndefined();
    expect(restoreTrackSnapshot({ ...song, source: "local" })?.streamUrl).toBeUndefined();
  });

  it("creates compact queue snapshots without losing playback metadata", () => {
    const track = {
      id: "netease:42",
      providerId: "42",
      title: "Remote song",
      artist: "Artist",
      album: "Album",
      duration: "03:20",
      quality: "Lossless",
      source: "netease",
      streamUrl: "/api/providers/netease/stream/42",
      coverUrl: "data:image/jpeg;base64,large",
      cover: "linear-gradient(#fff,#000)",
      accent: "#222",
      waveform: [1, 2, 3],
      lyrics: [{ time: "00:01", text: "long lyric" }],
      lyricStatus: "linked",
    } as Parameters<typeof createCachedQueueSnapshots>[0][number];

    const [snapshot] = createCachedQueueSnapshots([track]);
    expect(snapshot).toMatchObject({ id: track.id, streamUrl: track.streamUrl, source: "netease" });
    expect(snapshot.coverUrl).toBeUndefined();
    expect(snapshot.waveform).toEqual([]);
    expect(snapshot.lyrics).toEqual([]);
    expect(snapshot.lyricStatus).toBe("searchable");
  });

  it("deduplicates large queue snapshots in insertion order", () => {
    const first = { id: "a", title: "first" } as Parameters<typeof createCachedQueueSnapshots>[0][number];
    const replacement = { id: "a", title: "replacement" } as Parameters<typeof createCachedQueueSnapshots>[0][number];
    const second = { id: "b", title: "second" } as Parameters<typeof createCachedQueueSnapshots>[0][number];

    expect(createCachedQueueSnapshots([first, replacement, second], 2).map((track) => track.id)).toEqual(["a", "b"]);
    expect(createCachedQueueSnapshots([first, replacement, second], 2)[0].title).toBe("first");
    expect(createCachedQueueSnapshots([first], 0)).toEqual([]);
  });

  it("chooses highest original quality and treats master quality as a separate opt-in", () => {
    const full = { source: "netease" as const, availableLevels: ["standard", "lossless", "hires", "jymaster"] as const };
    const track = { ...full, availableLevels: [...full.availableLevels] };
    const settings = { qualityLevel: "hires" as const, hifiEnabled: true, masterQualityEnabled: false };
    expect(selectPlaybackQuality(track, settings)).toBe("hires");
    expect(selectPlaybackQuality(track, { ...settings, masterQualityEnabled: true })).toBe("jymaster");
    expect(selectPlaybackQuality(track, settings)).toBe("hires");
    expect(selectPlaybackQuality({ source: "netease", availableLevels: ["lossless", "exhigh"] }, settings)).toBe("lossless");
    expect(selectPlaybackQuality({ source: "netease", availableLevels: ["exhigh"] }, { ...settings, masterQualityEnabled: true })).toBe("exhigh");
    expect(selectPlaybackQuality(undefined, settings)).toBe("hires");
    expect(selectPlaybackQuality(track, { ...settings, hifiEnabled: false, qualityLevel: "exhigh" })).toBe("exhigh");
    expect(selectPlaybackQuality(track, { ...settings, hifiEnabled: false, qualityLevel: "jymaster" })).toBe("hires");
    expect(selectPlaybackQuality({ source: "local", availableLevels: ["jymaster"] }, { ...settings, masterQualityEnabled: true })).toBe("hires");
    // QQ has no 臻品母带 tier: HiFi picks the highest original level, and a
    // master-quality preference degrades to Hi-Res instead of jymaster.
    expect(selectPlaybackQuality({ source: "qq", availableLevels: ["standard", "exhigh", "lossless", "hires"] }, settings)).toBe("hires");
    expect(selectPlaybackQuality({ source: "qq", availableLevels: ["standard", "exhigh", "lossless"] }, settings)).toBe("lossless");
    expect(selectPlaybackQuality({ source: "qq", availableLevels: ["standard", "exhigh"] }, settings)).toBe("hires");
    expect(selectPlaybackQuality({ source: "qq", availableLevels: ["standard"] }, { ...settings, hifiEnabled: false, qualityLevel: "exhigh" })).toBe("exhigh");
    expect(selectPlaybackQuality({ source: "bilibili", availableLevels: ["standard", "exhigh", "hires"] }, { ...settings, bilibiliDefaultAudioLevel: "hires" })).toBe("hires");
    expect(selectPlaybackQuality({ source: "bilibili", availableLevels: ["standard", "exhigh", "hires"] }, { ...settings, bilibiliDefaultAudioLevel: "exhigh" })).toBe("exhigh");
  });

  it("persists master quality independently and defaults legacy audio settings to disabled", () => {
    const storage = mockLocalStorage();
    storage.setItem("aria-audio-settings", JSON.stringify({ hifiEnabled: true }));
    expect(readCachedAudioSettings()).toMatchObject({
      masterQualityEnabled: false,
      bilibiliDefaultVideoQn: 120,
      bilibiliDefaultAudioLevel: "hires",
    });
    writeCachedAudioSettings({ sinkId: "default", hifiEnabled: true, masterQualityEnabled: true, gaplessEnabled: false, exclusiveMode: false, outputMode: "system", bilibiliDefaultVideoQn: 116, bilibiliDefaultAudioLevel: "exhigh" });
    expect(readCachedAudioSettings()).toMatchObject({ hifiEnabled: true, masterQualityEnabled: true, bilibiliDefaultVideoQn: 116, bilibiliDefaultAudioLevel: "exhigh" });
    writeCachedAudioSettings({ sinkId: "default", hifiEnabled: true, masterQualityEnabled: false, gaplessEnabled: false, exclusiveMode: false, outputMode: "system" });
    expect(readCachedAudioSettings()).toMatchObject({ hifiEnabled: true, masterQualityEnabled: false, bilibiliDefaultVideoQn: 116, bilibiliDefaultAudioLevel: "exhigh" });
  });

  it("hydrates compact queue lyrics and keeps an empty legacy linked snapshot eligible for sync", () => {
    const storage = mockLocalStorage();
    const track = {
      id: "netease:lyric-restore",
      title: "Restored song",
      artist: "Artist",
      album: "Album",
      duration: "03:00",
      quality: "Hi-Res",
      source: "netease",
      providerId: "lyric-restore",
      streamUrl: "/stream/lyric-restore",
      cover: "#111",
      accent: "#222",
      waveform: [],
      lyrics: [{ time: "00:01", text: "Lyrics survive restart" }],
      lyricStatus: "linked",
    } as Parameters<typeof createCachedQueueSnapshots>[0][number];
    writeCachedLyrics(track.id, track.lyrics);
    storage.setItem("aria-player-state", JSON.stringify({ activeTrackId: track.id, activeTrackSnapshot: track, playQueueIds: [track.id], playQueueSnapshots: createCachedQueueSnapshots([track]) }));
    const cached = readCachedPlayerState();
    const [rendered] = mergeQueueTrackSources(cached.playQueueIds ?? [], [], cached.playQueueSnapshots ?? []);
    expect(rendered.lyrics).toEqual(track.lyrics);
    expect(hasSyncedLyrics(rendered)).toBe(true);

    const legacy = { ...track, id: "netease:legacy-without-lyrics", lyrics: [] };
    storage.setItem("aria-player-state", JSON.stringify({ activeTrackId: legacy.id, activeTrackSnapshot: legacy, playQueueSnapshots: [legacy] }));
    const withoutLyrics = readCachedPlayerState();
    expect(withoutLyrics.activeTrackSnapshot?.lyricStatus).toBe("searchable");
    expect(withoutLyrics.playQueueSnapshots?.[0].lyricStatus).toBe("searchable");
    expect(hasSyncedLyrics(withoutLyrics.playQueueSnapshots![0])).toBe(false);
    const updatedQueue = withoutLyrics.playQueueSnapshots!.map((item) => ({ ...item, lyrics: track.lyrics, lyricStatus: "linked" as const }));
    expect(mergeQueueTrackSources([legacy.id], [], updatedQueue)[0].lyrics).toEqual(track.lyrics);
  });

  it("restores real lyrics over placeholders while preserving fresh synchronized lyrics", () => {
    const cachedLyrics = [{ time: "00:01", text: "Saved lyric" }];
    const placeholder = { lyrics: [{ time: "00:00", text: "歌词等待同步" }], lyricStatus: "searchable" } as Parameters<typeof restoreTrackLyrics>[0];
    expect(restoreTrackLyrics(placeholder, cachedLyrics)).toMatchObject({ lyrics: cachedLyrics, lyricStatus: "linked" });
    const synced = { ...placeholder, lyrics: [{ time: "00:01", text: "Fresh lyric" }], lyricStatus: "linked" as const };
    expect(restoreTrackLyrics(synced, cachedLyrics)).toBe(synced);
  });

  it("allows manual Bilibili quality switching and formats accurate Bilibili tier labels", () => {
    const biliTrack = {
      source: "bilibili" as const,
      quality: "320K" as const,
      currentLevel: "exhigh" as const,
      availableLevels: ["standard", "higher", "exhigh", "hires"] as const,
      bitrate: 192_000,
      sampleRate: 48_000,
    };
    expect(
      selectPlaybackQuality(
        { source: "bilibili", availableLevels: [...biliTrack.availableLevels] },
        { qualityLevel: "standard", hifiEnabled: false, masterQualityEnabled: false, bilibiliDefaultAudioLevel: "hires" },
      ),
    ).toBe("standard");
    expect(
      selectPlaybackQuality(
        { source: "bilibili", availableLevels: ["standard", "exhigh", "hires"] },
        { qualityLevel: "lossless", hifiEnabled: false, masterQualityEnabled: false, bilibiliDefaultAudioLevel: "hires" },
      ),
    ).toBe("exhigh");
    const formatted = formatAudioDetail({ ...biliTrack, availableLevels: [...biliTrack.availableLevels] } as Parameters<typeof formatAudioDetail>[0]);
    expect(formatted).toContain("192K");
    expect(formatted).not.toContain("320K");
  });

  it("keeps bright, saturated and near-white artwork readable on light and dark controls", () => {
    for (const color of ["#ffff00", "#f0ff7c", "#fffffb", "#00ff00", "#00ffff", "#ffffcc", "#ff2368", "#2043ff", "#9900ff", "#101010"]) {
      for (const dark of [true, false]) {
        const swatch = adaptPaletteForTheme({ primary: color, secondary: color }, dark);
        for (const hex of Object.values(swatch)) {
          expect(contrastRatio(hex, dark ? "#14141d" : "#ffffff")).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(hex, readableForegroundForAccent(hex))).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("lifts very dark album cover accents in dark mode for crisp control contrast", () => {
    const pitchBlack = adaptPaletteForTheme({ primary: "#141418", secondary: "#0e1116" }, true);
    expect(contrastRatio(pitchBlack.primary, "#14141d")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(pitchBlack.secondary, "#14141d")).toBeGreaterThanOrEqual(4.5);
    const fg = readableForegroundForAccent(pitchBlack.primary);
    expect(contrastRatio(pitchBlack.primary, fg)).toBeGreaterThanOrEqual(4.5);
  });

  it("preserves runtime stream metadata and pins the active track across cache merges", () => {
    const richTrack = {
      id: "netease:active-1",
      title: "Active",
      artist: "Artist",
      album: "Album",
      duration: "03:45",
      quality: "Hi-Res" as const,
      source: "netease" as const,
      streamUrl: "/stream/active",
      cover: "#111",
      accent: "#7c5ce6",
      waveform: [],
      availableLevels: ["standard", "exhigh", "lossless", "hires"] as const,
      currentLevel: "hires" as const,
      bitrate: 1_900_000,
      lyrics: [{ time: "00:01", text: "Hello" }],
      lyricStatus: "linked" as const,
    };
    const shallowIncoming = {
      ...richTrack,
      availableLevels: [],
      currentLevel: null,
      bitrate: null,
      lyrics: [],
      lyricStatus: "searchable" as const,
    };
    const merged = mergeTrackRecord(
      richTrack as unknown as Parameters<typeof mergeTrackRecord>[0],
      shallowIncoming as unknown as Parameters<typeof mergeTrackRecord>[1],
    );
    expect(merged.availableLevels).toEqual(["standard", "exhigh", "lossless", "hires"]);
    expect(merged.bitrate).toBe(1_900_000);
    expect(merged.lyricStatus).toBe("linked");

    const filler = Array.from({ length: 10 }, (_, idx) => ({ ...shallowIncoming, id: `netease:f-${idx}` }));
    const trimmed = trimTrackCache(
      [richTrack, ...filler] as unknown as Parameters<typeof trimTrackCache>[0],
      4,
      richTrack.id,
    );
    expect(trimmed.some((item) => item.id === richTrack.id)).toBe(true);
  });

  it("scrubs legacy NetEase placeholder lyrics from persisted snapshots and preserves missing status across merges", () => {
    const storage = mockLocalStorage();
    const stalePlaceholderTrack = {
      id: "netease:1844160090",
      providerId: "1844160090",
      title: "Crystal Gravity",
      artist: "Tanchiky / siromaru",
      album: "Crystal Gravity",
      duration: "02:04",
      quality: "320K",
      source: "netease",
      streamUrl: "/stream/1844160090",
      cover: "#111",
      accent: "#7c5ce6",
      waveform: [],
      lyrics: [
        { time: "00:00", text: "歌词等待同步" },
        { time: "00:15", text: "网易云歌曲已接入真实账号数据" },
        { time: "00:30", text: "后续会按歌曲 ID 同步滚动歌词" },
      ],
      lyricStatus: "linked",
    };
    storage.setItem(
      "aria-player-state",
      JSON.stringify({
        activeTrackId: stalePlaceholderTrack.id,
        activeTrackSnapshot: stalePlaceholderTrack,
        playQueueIds: [stalePlaceholderTrack.id],
        playQueueSnapshots: [stalePlaceholderTrack],
      }),
    );

    const restored = readCachedPlayerState();
    expect(restored.activeTrackSnapshot?.lyrics).toEqual([]);
    expect(restored.activeTrackSnapshot?.lyricStatus).toBe("searchable");
    expect(hasSyncedLyrics(restored.activeTrackSnapshot!)).toBe(false);
    expect(restored.playQueueSnapshots?.[0].lyrics).toEqual([]);
    expect(restored.playQueueSnapshots?.[0].lyricStatus).toBe("searchable");

    const resolvedInstrumental = {
      ...restored.activeTrackSnapshot!,
      lyrics: [],
      lyricStatus: "missing" as const,
    };
    const incomingSearchable = {
      ...restored.activeTrackSnapshot!,
      lyrics: [],
      lyricStatus: "searchable" as const,
    };
    const merged = mergeTrackRecord(resolvedInstrumental, incomingSearchable);
    expect(merged.lyricStatus).toBe("missing");
    expect(merged.lyrics).toEqual([]);
  });

  it("falls back to the highest reachable tier when preferred Hi-Res is missing", () => {
    const noHires = ["standard", "higher", "exhigh", "lossless"] as const;
    expect(
      selectPlaybackQuality(
        { source: "netease", availableLevels: [...noHires] },
        { qualityLevel: "hires", hifiEnabled: true, masterQualityEnabled: false },
      ),
    ).toBe("lossless");
    expect(fallbackReachableQuality("hires", [...noHires])).toBe("lossless");
    expect(fallbackReachableQuality("hires", ["standard", "exhigh"])).toBe("exhigh");
    expect(resolveDisplayedQualityLevel("hires", [...noHires], "lossless", true)).toBe("lossless");
    expect(resolveDisplayedQualityLevel("hires", [...noHires], null, false)).toBe("lossless");
    expect(resolveDisplayedQualityLevel("hires", [], "lossless", true)).toBe("lossless");
    // Explicit available lower tier stays selected even when currentLevel is higher.
    expect(resolveDisplayedQualityLevel("standard", ["standard", "lossless"], "lossless", false)).toBe("standard");
  });

  it("persists and restores activePalette and bounded cover palette cache for instant startup", () => {
    mockLocalStorage();
    writeCachedPlayerState({
      activeTrackId: "local:1",
      activePalette: { primary: "#c85a32", secondary: "#3b2c59" },
    });
    const restored = readCachedPlayerState();
    expect(restored.activePalette).toEqual({ primary: "#c85a32", secondary: "#3b2c59" });

    writeCachedCoverPalette(
      ["/api/tracks/local:1/cover", "local:1", "data:image/png;base64,ignored"],
      { primary: "#1f7a8c", secondary: "#bfdbf7" },
    );
    expect(readCachedCoverPalette(["/api/tracks/local:1/cover"])).toEqual({
      primary: "#1f7a8c",
      secondary: "#bfdbf7",
    });
    expect(readCachedCoverPalette(["missing", "local:1"])).toEqual({
      primary: "#1f7a8c",
      secondary: "#bfdbf7",
    });
    expect(readCachedCoverPalette(["data:image/png;base64,ignored"])).toBeUndefined();
  });
});
