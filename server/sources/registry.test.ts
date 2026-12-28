import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  store: { sources: {} } as Record<string, unknown>,
}));

vi.mock("../store", () => ({
  readStore: async () => state.store,
  updateStore: async (updater: (store: Record<string, unknown>) => Record<string, unknown>) => {
    state.store = await updater(state.store);
    return state.store;
  },
}));

import { SourceError, type MusicSource, type SourceManifest } from "./contract";
import { bilibiliManifest } from "./bilibili/manifest";
import {
  clearOfficialSourceOverride,
  getSource,
  getSourceManifest,
  isOfficialSourceOverridden,
  isPureCoreMode,
  listSourceManifests,
  listSourceStates,
  readSourceEnabledMap,
  registerDynamicSource,
  registerOfficialSourceOverride,
  resetSourceCircuit,
  setSourceEnabled,
  unregisterDynamicSource,
} from "./registry";

describe("source registry switches", () => {
  beforeEach(() => {
    state.store = { sources: {} };
    resetSourceCircuit();
  });

  it("lists the built-in sources sorted by id", () => {
    expect(listSourceManifests().map((manifest) => manifest.id)).toEqual([
      "bilibili",
      "netease",
      "qq",
      "subsonic",
      "webdav",
      "youtube",
    ]);
  });

  it("treats a source missing from the store as enabled", async () => {
    await expect(readSourceEnabledMap()).resolves.toEqual({
      netease: true,
      qq: true,
      bilibili: true,
      youtube: true,
      subsonic: true,
      webdav: true,
    });
  });

  it("persists a disabled source and reports it everywhere", async () => {
    const states = await setSourceEnabled("qq", false);
    expect(states.find((state) => state.manifest.id === "qq")?.enabled).toBe(false);
    expect((state.store.sources as Record<string, { enabled?: boolean }>).qq).toEqual({ enabled: false });
    // Cache must have been invalidated, otherwise the UI would keep the old flag.
    await expect(readSourceEnabledMap()).resolves.toEqual({
      netease: true,
      qq: false,
      bilibili: true,
      youtube: true,
      subsonic: true,
      webdav: true,
    });
  });

  it("keeps flags for other sources while toggling one", async () => {
    await setSourceEnabled("qq", false);
    await setSourceEnabled("netease", false);
    expect(state.store.sources).toEqual({ qq: { enabled: false }, netease: { enabled: false } });
    await setSourceEnabled("qq", true);
    expect(state.store.sources).toEqual({ qq: { enabled: true }, netease: { enabled: false } });
  });

  it("rejects an unknown source id", async () => {
    await expect(setSourceEnabled("myspace", false)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("refuses to hand out a disabled source", async () => {
    await setSourceEnabled("netease", false);
    await expect(getSource("netease")).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("reports no circuit when nothing failed", async () => {
    const states = await listSourceStates();
    expect(states.map((state) => state.unavailableUntil)).toEqual([null, null, null, null, null, null]);
  });

  describe("dynamic plugin sources & circuit breaker classification", () => {
    const pluginId = "plugin:test-demo" as const;
    const baseManifest: SourceManifest = {
      id: pluginId,
      name: "Test Demo Plugin",
      shortName: "Demo",
      version: "1.0.0",
      artworkHosts: [],
      traits: ["source.core"],
      capabilities: {
        searchModes: ["tracks"],
        playback: true,
        lyrics: false,
        wordLyrics: false,
        account: false,
        liked: false,
        playlistsRead: false,
        playlistsWrite: false,
        recommendations: false,
        artistDetail: false,
        albumDetail: false,
        qualitySelection: false,
        videoPlayback: false,
        directShareable: false,
      },
    };

    afterEach(() => {
      unregisterDynamicSource(pluginId);
    });

    it("registers and unregisters dynamic plugin sources while protecting built-ins", async () => {
      const mockSource: MusicSource = {
        manifest: baseManifest,
        search: vi.fn(async () => ({ tracks: [], artists: [], playlists: [] })),
        resolveStreamMeta: vi.fn(async () => ({ url: "https://example.com/a.mp3", egress: "direct" })),
      };

      expect(() =>
        registerDynamicSource({ ...baseManifest, id: "netease" }, async () => mockSource),
      ).toThrowError(SourceError);

      registerDynamicSource(baseManifest, async () => mockSource);
      expect(listSourceManifests().some((m) => m.id === pluginId)).toBe(true);
      const loaded = await getSource(pluginId);
      expect(loaded.manifest.id).toBe(pluginId);

      expect(() => registerDynamicSource(baseManifest, async () => mockSource)).toThrowError(SourceError);
      registerDynamicSource({ ...baseManifest, version: "1.0.1" }, async () => mockSource, { replace: true });
      expect(listSourceManifests().find((m) => m.id === pluginId)?.version).toBe("1.0.1");

      expect(unregisterDynamicSource("netease")).toBe(false);
      expect(unregisterDynamicSource(pluginId)).toBe(true);
      expect(listSourceManifests().some((m) => m.id === pluginId)).toBe(false);
    });

    it("does not trip circuit breaker on VIP_ONLY/NEED_LOGIN but trips after 3 UPSTREAM_ERRORs", async () => {
      const failingSource: MusicSource = {
        manifest: baseManifest,
        search: vi.fn(async () => ({ tracks: [], artists: [], playlists: [] })),
        resolveStreamMeta: vi.fn(async (trackId: string) => {
          if (trackId === "vip") {
            throw new SourceError("VIP_ONLY", "VIP only", { source: pluginId });
          }
          if (trackId === "login") {
            throw new SourceError("NEED_LOGIN", "Need login", { source: pluginId });
          }
          throw new SourceError("UPSTREAM_ERROR", "Upstream 502", { source: pluginId });
        }),
      };

      registerDynamicSource(baseManifest, async () => failingSource);
      const source = await getSource(pluginId);

      for (let i = 0; i < 5; i += 1) {
        await expect(source.resolveStreamMeta("vip", {})).rejects.toMatchObject({
          code: "VIP_ONLY",
          pluginCode: "VIP_ONLY",
        });
        await expect(source.resolveStreamMeta("login", {})).rejects.toMatchObject({
          code: "NEED_LOGIN",
          pluginCode: "NEED_LOGIN",
        });
      }

      let states = await listSourceStates();
      expect(states.find((s) => s.manifest.id === pluginId)?.unavailableUntil).toBeNull();

      for (let i = 0; i < 3; i += 1) {
        await expect(source.resolveStreamMeta("boom", {})).rejects.toMatchObject({
          code: "UPSTREAM_ERROR",
          pluginCode: "UPSTREAM_ERROR",
        });
      }

      states = await listSourceStates();
      const openUntil = states.find((s) => s.manifest.id === pluginId)?.unavailableUntil;
      expect(openUntil).not.toBeNull();
      expect(openUntil!).toBeGreaterThan(Date.now());
      await expect(getSource(pluginId)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });
  });

  describe("ARIA_PURE_CORE mode and official hot-overrides", () => {
    const prevPureCore = process.env.ARIA_PURE_CORE;

    afterEach(() => {
      clearOfficialSourceOverride("bilibili");
      if (prevPureCore === undefined) delete process.env.ARIA_PURE_CORE;
      else process.env.ARIA_PURE_CORE = prevPureCore;
    });

    it("hides commercial built-ins in ARIA_PURE_CORE mode and restores individual sources via official override", async () => {
      process.env.ARIA_PURE_CORE = "1";
      expect(isPureCoreMode()).toBe(true);
      expect(listSourceManifests().map((m) => m.id)).toEqual(["subsonic", "webdav"]);
      await expect(getSource("netease")).rejects.toMatchObject({ code: "UNAVAILABLE" });

      const overrideManifest: SourceManifest = { ...bilibiliManifest, version: "1.9.9" };
      const overrideSource: MusicSource = {
        manifest: overrideManifest,
        search: vi.fn(async () => ({ tracks: [], artists: [], playlists: [] })),
        resolveStreamMeta: vi.fn(async () => ({ url: "https://example.com/bili.m4a", egress: "direct" })),
      };

      registerOfficialSourceOverride("bilibili", overrideManifest, async () => overrideSource);
      expect(isOfficialSourceOverridden("bilibili")).toBe(true);
      expect(getSourceManifest("bilibili")?.version).toBe("1.9.9");
      expect(listSourceManifests().map((m) => m.id)).toEqual(["bilibili", "subsonic", "webdav"]);

      const loaded = await getSource("bilibili");
      expect(loaded.manifest.version).toBe("1.9.9");

      expect(clearOfficialSourceOverride("bilibili")).toBe(true);
      expect(isOfficialSourceOverridden("bilibili")).toBe(false);
      expect(listSourceManifests().map((m) => m.id)).toEqual(["subsonic", "webdav"]);
    });
  });
});
