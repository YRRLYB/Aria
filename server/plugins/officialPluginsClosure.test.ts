import crypto from "node:crypto";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

const storeState = vi.hoisted(() => ({
  store: { sources: {} } as Record<string, unknown>,
}));

vi.mock("../store", () => ({
  readStore: async () => storeState.store,
  updateStore: async (updater: (store: Record<string, unknown>) => Record<string, unknown>) => {
    storeState.store = await updater(storeState.store);
    return storeState.store;
  },
}));

import { createPluginsRouter } from "../routes/plugins";
import {
  getSource,
  getSourceManifest,
  isOfficialSourceOverridden,
  isSourceActiveAndEnabled,
  isSourceAvailable,
  setSourceEnabled,
} from "../sources/registry";
import { PluginManager } from "./manager";
import { PluginRuntimeHost, sanitizePluginThemeCss, sanitizePluginUiLayout } from "./runtimeHost";
import { generateEd25519KeyPairForTests, verifyPluginDirectorySignature } from "./security";
import { extractZipSafe } from "./zipExtract";

async function startMockServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}`, port };
}

describe("RFC-001 v1.3 closure: official & reference plugins, domain routing, resolver proxy", () => {
  const hosts: PluginRuntimeHost[] = [];
  const servers: http.Server[] = [];
  const dirsToClean: string[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    storeState.store = { sources: {} };
    while (hosts.length) {
      await hosts.pop()!.disposeAll();
    }
    while (servers.length) {
      await new Promise<void>((resolve) => {
        servers.pop()!.close(() => resolve());
      });
    }
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  async function createHost(publicKeyPem?: string) {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-closure-"));
    dirsToClean.push(dataDir);
    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
      publicKeyPem,
    });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0 });
    hosts.push(host);
    return host;
  }

  it("bundles signed qq & youtube official plugins, hot-overrides sources, and cleanly restores on uninstall", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");

    const qqBuilt = await buildOfficialPluginZip("qq", {
      privateKeyPem: keys.privateKeyPem,
      versionOverride: "1.0.2",
    });
    const ytBuilt = await buildOfficialPluginZip("youtube", {
      privateKeyPem: keys.privateKeyPem,
      versionOverride: "1.0.3",
    });

    const host = await createHost(keys.publicKeyPem);
    expect(isOfficialSourceOverridden("qq")).toBe(false);
    expect(isOfficialSourceOverridden("youtube")).toBe(false);

    await host.installFromZip(qqBuilt.zipBuffer);
    await host.installFromZip(ytBuilt.zipBuffer);

    expect(isOfficialSourceOverridden("qq")).toBe(true);
    expect(isOfficialSourceOverridden("youtube")).toBe(true);
    expect(getSourceManifest("qq")?.version).toBe("1.0.2");
    expect(getSourceManifest("youtube")?.version).toBe("1.0.3");

    const yt = await getSource("youtube");
    const ytAcc = await yt.getAccount?.();
    expect(ytAcc).toEqual({
      connected: false,
      nickname: null,
      userId: null,
      avatarUrl: null,
    });

    await host.uninstall("aria.source.qq");
    await host.uninstall("aria.source.youtube");
    expect(isOfficialSourceOverridden("qq")).toBe(false);
    expect(isOfficialSourceOverridden("youtube")).toBe(false);
    expect(getSourceManifest("qq")?.version).toBe("1.0.0");
    expect(getSourceManifest("youtube")?.version).toBe("1.0.0");
  });

  it("bundles signed netease official plugin with valid Ed25519 archive signature", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const neteaseBuilt = await buildOfficialPluginZip("netease", {
      privateKeyPem: keys.privateKeyPem,
    });

    expect(neteaseBuilt.manifest.id).toBe("aria.source.netease");
    expect(neteaseBuilt.manifest.traits).toContain("extension.neteaseListenTogether");
    expect(neteaseBuilt.zipBytes).toBeGreaterThan(1000);

    const verifyDir = await mkdtemp(path.join(tmpdir(), "aria-netease-verify-"));
    dirsToClean.push(verifyDir);
    await extractZipSafe(neteaseBuilt.zipBuffer, verifyDir);
    const verified = await verifyPluginDirectorySignature(verifyDir, keys.publicKeyPem);
    expect(verified.ok).toBe(true);
  });

  it("runs LRCLIB reference lyrics plugin inside worker_threads for search and synced LRC fetch", async () => {
    const mockLrclib = await startMockServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("content-type", "application/json");
      if (reqUrl.pathname === "/api/search") {
        res.end(
          JSON.stringify([
            {
              id: 42,
              trackName: "夜に駆ける",
              artistName: "YOASOBI",
              albumName: "THE BOOK",
              syncedLyrics: "[00:01.00]沈むように溶けてゆくように\n[00:05.50]二人だけの空が広がる夜に",
            },
          ]),
        );
        return;
      }
      if (reqUrl.pathname === "/api/get/42") {
        res.end(
          JSON.stringify({
            id: 42,
            trackName: "夜に駆ける",
            artistName: "YOASOBI",
            syncedLyrics: "[00:01.00]沈むように溶けてゆくように\n[00:05.50]二人だけの空が広がる夜に",
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
    servers.push(mockLrclib.server);

    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const built = await buildOfficialPluginZip("lrclib", {
      privateKeyPem: keys.privateKeyPem,
      manifestPatch: {
        permissions: {
          network: ["127.0.0.1"],
        },
      },
    });

    const host = await createHost(keys.publicKeyPem);
    await host.installFromZip(built.zipBuffer);
    await host.updatePluginConfig("aria.lyrics.lrclib", { baseUrl: mockLrclib.baseUrl });

    const batches = await host.searchLyricsViaPlugins({
      title: "夜に駆ける",
      artist: "YOASOBI",
    });
    expect(batches).toHaveLength(1);
    expect(batches[0].pluginId).toBe("aria.lyrics.lrclib");
    expect(batches[0].candidates[0]).toMatchObject({
      id: "42",
      source: "LRCLIB",
      title: "夜に駆ける",
      preview: ["沈むように溶けてゆくように", "二人だけの空が広がる夜に"],
    });

    const lines = (await host.fetchLyricsViaPlugin("aria.lyrics.lrclib", "42")) as Array<{
      time: string;
      text: string;
    }>;
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ time: "00:01", text: "沈むように溶けてゆくように" });
    expect(lines[1]).toMatchObject({ time: "00:05", text: "二人だけの空が広がる夜に" });
  });

  it("runs Last.fm Scrobbler plugin with MD5 api_sig and single-scrobble deduplication", async () => {
    const receivedCalls: Array<Record<string, string>> = [];
    const mockLastfm = await startMockServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const params = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
        receivedCalls.push(params);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true }));
      });
    });
    servers.push(mockLastfm.server);

    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const built = await buildOfficialPluginZip("lastfm", {
      privateKeyPem: keys.privateKeyPem,
      manifestPatch: {
        permissions: {
          network: ["127.0.0.1"],
        },
      },
    });

    const host = await createHost(keys.publicKeyPem);
    await host.installFromZip(built.zipBuffer);
    await host.updatePluginConfig("aria.integration.lastfm", {
      apiKey: "test-api-key",
      apiSecret: "test-secret",
      sessionKey: "test-sk",
      enableNowPlaying: true,
      endpoint: mockLastfm.baseUrl,
    });

    const track = {
      title: "Idol",
      artist: "YOASOBI",
      album: "THE BOOK 3",
      durationSec: 210,
      source: "netease",
      externalId: "999",
    };

    const startRes = await host.emitPlaybackEvent({
      type: "track_start",
      track,
      positionSec: 0,
      durationSec: 210,
      scrobbleEligible: false,
    });
    expect(startRes.delivered).toEqual(["aria.integration.lastfm"]);

    await host.emitPlaybackEvent({
      type: "track_progress",
      track,
      positionSec: 110,
      durationSec: 210,
      scrobbleEligible: true,
    });

    // Subsequent track_end must NOT double-scrobble the same playback session.
    await host.emitPlaybackEvent({
      type: "track_end",
      track,
      positionSec: 210,
      durationSec: 210,
      scrobbleEligible: true,
    });

    expect(receivedCalls).toHaveLength(2);
    expect(receivedCalls[0].method).toBe("track.updateNowPlaying");
    expect(receivedCalls[1].method).toBe("track.scrobble");

    const scrobbleParams = { ...receivedCalls[1] };
    const actualSig = scrobbleParams.api_sig;
    delete scrobbleParams.api_sig;
    delete scrobbleParams.format;
    const expectedRaw =
      Object.keys(scrobbleParams)
        .sort()
        .map((k) => `${k}${scrobbleParams[k]}`)
        .join("") + "test-secret";
    const expectedSig = crypto.createHash("md5").update(expectedRaw, "utf8").digest("hex");
    expect(actualSig).toBe(expectedSig);
  });

  it("sanitizes /api/plugins/resolve-stream and streams bytes via /api/plugins/resolved-stream/:token with upstream headers", async () => {
    const audioPayload = Buffer.from("ID3-ARIA-STREAM-TEST-BYTES");
    const mockAudioCdn = await startMockServer((req, res) => {
      if (req.headers["x-upstream-secret"] !== "top-secret-token") {
        res.statusCode = 403;
        res.end("forbidden");
        return;
      }
      res.setHeader("content-type", "audio/mpeg");
      res.setHeader("accept-ranges", "bytes");
      res.setHeader("content-length", String(audioPayload.length));
      res.end(audioPayload);
    });
    servers.push(mockAudioCdn.server);
    // Route the public test CDN to the fixture at the transport boundary.
    // The script is never allowed to request loopback, even in this test.
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) =>
      String(input) === "https://cdn.example.org/track.mp3"
        ? realFetch(mockAudioCdn.baseUrl + "/track.mp3", { headers: init?.headers })
        : realFetch(input, init));

    const keys = generateEd25519KeyPairForTests();
    const host = await createHost(keys.publicKeyPem);
    await host.community.installScript({
      filename: "resolver-proxy-test.js",
      allowedHosts: ["cdn.example.org"],
      code: `
        /*!
         * @name Resolver Proxy Test
         * @version 1.0.0
         */
        globalThis.lx.on(globalThis.lx.EVENT_NAMES.request, ({ action, info }) => {
          if (action !== "musicUrl") return null;
          return {
            url: "https://cdn.example.org/track.mp3",
            headers: { "x-upstream-secret": "top-secret-token" }
          };
        });
      `,
    });

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(host));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const resolvedRes = await fetch(`${apiServer.baseUrl}/api/plugins/resolve-stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Test Track",
        artist: "Test Artist",
        source: "wy",
        externalId: "12345",
      }),
    });
    expect(resolvedRes.status).toBe(200);
    const resolvedJson = (await resolvedRes.json()) as {
      match: { pluginId: string; streamUrl: string } | null;
    };
    expect(resolvedJson.match).not.toBeNull();
    expect(resolvedJson.match!.streamUrl).toMatch(/^\/api\/plugins\/resolved-stream\/[0-9a-f]{32}$/);
    // Raw upstream URL and headers must never leak to the client
    const serialized = JSON.stringify(resolvedJson);
    expect(serialized).not.toContain("top-secret-token");
    expect(serialized).not.toContain("cdn.example.org");
    expect(serialized).not.toContain(`127.0.0.1:${mockAudioCdn.port}`);

    const streamRes = await fetch(`${apiServer.baseUrl}${resolvedJson.match!.streamUrl}`);
    expect(streamRes.status).toBe(200);
    const downloaded = Buffer.from(await streamRes.arrayBuffer());
    expect(downloaded.equals(audioPayload)).toBe(true);
  });

  it("activates unsigned bundled official netease plugin in strict Pure Core and resolves host NeteaseCloudMusicApi in worker_threads", async () => {
    const prevPureCore = process.env.ARIA_PURE_CORE;
    process.env.ARIA_PURE_CORE = "1";
    try {
      const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
      const neteaseBuilt = await buildOfficialPluginZip("netease");
      const host = await createHost();

      expect(isSourceAvailable("netease")).toBe(false);
      await host.installFromZip(neteaseBuilt.zipBuffer, { trustedBundledOfficial: true });
      expect(isSourceAvailable("netease")).toBe(true);

      const neteaseSource = await getSource("netease");
      // A new profile is signed out. The real extension must preserve the
      // authentication error across the worker boundary without going online.
      await expect(neteaseSource.getAccount?.()).resolves.toMatchObject({ connected: false });
      await expect(neteaseSource.invokeExtension?.("listenTogether.status", {})).rejects.toMatchObject({
        status: 401,
        code: "NETEASE_AUTH_REQUIRED",
      });

      await host.uninstall("aria.source.netease");
      expect(isSourceAvailable("netease")).toBe(false);
    } finally {
      if (prevPureCore === undefined) {
        delete process.env.ARIA_PURE_CORE;
      } else {
        process.env.ARIA_PURE_CORE = prevPureCore;
      }
    }
  });

  it("bridges YouTube proxy, Windows relay, and cookie/config sync across worker_threads boundary", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const ytBuilt = await buildOfficialPluginZip("youtube", {
      privateKeyPem: keys.privateKeyPem,
    });

    let connectCount = 0;
    const relayServer = http.createServer((_req, res) => {
      res.statusCode = 502;
      res.end();
    });
    relayServer.on("connect", (_req, socket) => {
      connectCount += 1;
      socket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      relayServer.listen(0, "127.0.0.1", () => resolve());
    });
    servers.push(relayServer);
    const relayAddr = relayServer.address();
    const relayPort = typeof relayAddr === "object" && relayAddr ? relayAddr.port : 0;

    const prevRelayFn = (
      globalThis as { __ariaEnsureYoutubeProxyRelay?: (uri: string) => Promise<string | null> }
    ).__ariaEnsureYoutubeProxyRelay;
    (
      globalThis as { __ariaEnsureYoutubeProxyRelay?: (uri: string) => Promise<string | null> }
    ).__ariaEnsureYoutubeProxyRelay = async (uri: string) =>
      uri.includes("7890") ? `http://127.0.0.1:${relayPort}` : null;

    try {
      storeState.store = { sources: {}, youtubeProxy: "http://127.0.0.1:7890" };
      const host = await createHost(keys.publicKeyPem);
      await host.installFromZip(ytBuilt.zipBuffer);

      const yt = await getSource("youtube");
      const acc = await yt.saveCookie?.("SID=test_sid; HSID=1; SSID=1; SAPISID=test_sapisid");
      expect(acc?.connected).toBe(true);
      expect(connectCount).toBeGreaterThanOrEqual(1);
      expect(storeState.store.youtubeCookie).toBe("SID=test_sid; HSID=1; SSID=1; SAPISID=test_sapisid");

      const app = express();
      app.use(express.json());
      app.use("/api/plugins", createPluginsRouter(host));
      const apiServer = await startMockServer(app);
      servers.push(apiServer.server);

      const cfgRes = await fetch(`${apiServer.baseUrl}/api/plugins/aria.source.youtube/config`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proxyUrl: "7891" }),
      });
      expect(cfgRes.status).toBe(200);
      const cfgJson = (await cfgRes.json()) as { config: { proxyUrl?: string } };
      expect(cfgJson.config.proxyUrl).toBe("http://127.0.0.1:7891");
      expect(storeState.store.youtubeProxy).toBe("http://127.0.0.1:7891");

      const badCfgRes = await fetch(`${apiServer.baseUrl}/api/plugins/aria.source.youtube/config`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proxyUrl: "socks5://127.0.0.1:1080" }),
      });
      expect(badCfgRes.status).toBe(400);

      await yt.clearCookie?.();
      expect(storeState.store.youtubeCookie).toBeNull();

      // Turning off YouTube and uninstalling + reinstalling should re-enable its source switch
      // even though PluginManager reports state === "installed" (not "active").
      await setSourceEnabled("youtube", false);
      expect(await isSourceActiveAndEnabled("youtube")).toBe(false);
      await host.uninstall("aria.source.youtube");
      await host.installFromZip(ytBuilt.zipBuffer);
      expect(await isSourceActiveAndEnabled("youtube")).toBe(true);
      expect((storeState.store.sources as Record<string, { enabled?: boolean }>)?.youtube?.enabled).toBe(true);
    } finally {
      if (prevRelayFn) {
        (
          globalThis as { __ariaEnsureYoutubeProxyRelay?: (uri: string) => Promise<string | null> }
        ).__ariaEnsureYoutubeProxyRelay = prevRelayFn;
      } else {
        delete (globalThis as { __ariaEnsureYoutubeProxyRelay?: unknown }).__ariaEnsureYoutubeProxyRelay;
      }
    }
  });

  it("bundles aria.theme.aurora UI theme plugin, updates preset live via config, sanitizes CSS, and clears on disable", async () => {
    const dirtyCss = sanitizePluginThemeCss(
      `@import url("https://evil.example/a.css");\n:root { --bg: url(https://evil.example/x.png); width: expression(alert(1)); -moz-binding: url("x"); behavior: url("y"); color: javascript:alert(1); --ok: #0d9488; }`,
    );
    expect(dirtyCss).not.toContain("@import url(");
    expect(dirtyCss).not.toMatch(/url\s*\(/i);
    expect(dirtyCss).not.toMatch(/expression\s*\(/i);
    expect(dirtyCss).not.toMatch(/javascript\s*:/i);
    expect(dirtyCss).not.toMatch(/-moz-binding\s*:/i);
    expect(dirtyCss).not.toMatch(/behavior\s*:/i);
    expect(dirtyCss).toContain("--ok: #0d9488");

    const hugeCss = ":root { --x: 1; }\n".repeat(5000);
    expect(sanitizePluginThemeCss(hugeCss).length).toBeLessThanOrEqual(64 * 1024);

    expect(
      sanitizePluginUiLayout({
        navPosition: "left",
        playerLayout: "vinyl",
        sidePanelPosition: "evil-arbitrary-value",
        cornerStyle: "sharp",
        density: "compact",
        lyricsAlign: "center",
        injected: "<script>",
      }),
    ).toEqual({
      navPosition: "top",
      playerLayout: "vinyl",
      cornerStyle: "sharp",
      density: "compact",
      lyricsAlign: "center",
    });

    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const auroraBuilt = await buildOfficialPluginZip("aurora", {
      privateKeyPem: keys.privateKeyPem,
    });
    expect(auroraBuilt.manifest.id).toBe("aria.theme.aurora");
    expect(auroraBuilt.manifest.domains).toEqual(["ui-theme"]);

    const host = await createHost(keys.publicKeyPem);
    await host.installFromZip(auroraBuilt.zipBuffer);

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(host));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const initialRes = await fetch(`${apiServer.baseUrl}/api/plugins/ui-themes`);
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as {
      themes: Array<{ pluginId: string; css: string; attributes: Record<string, string>; layout?: Record<string, string> }>;
    };
    expect(initialJson.themes).toHaveLength(1);
    expect(initialJson.themes[0].pluginId).toBe("aria.theme.aurora");
    expect(initialJson.themes[0].css).toContain("--aria-accent: #0d9488");
    expect(initialJson.themes[0].attributes["data-aria-theme-preset"]).toBe("aurora");
    expect(initialJson.themes[0].layout).toMatchObject({
      navPosition: "top",
      playerLayout: "classic",
      sidePanelPosition: "right",
    });

    const cfgRes = await fetch(`${apiServer.baseUrl}/api/plugins/aria.theme.aurora/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        preset: "vinyl-noir",
        navPosition: "floating-top",
        playerLayout: "vinyl",
        sidePanelPosition: "left",
        cornerStyle: "sharp",
        density: "compact",
        lyricsAlign: "center",
        ambientIntensity: "vivid",
      }),
    });
    expect(cfgRes.status).toBe(200);

    const updatedRes = await fetch(`${apiServer.baseUrl}/api/plugins/ui-themes`);
    expect(updatedRes.status).toBe(200);
    const updatedJson = (await updatedRes.json()) as {
      themes: Array<{ pluginId: string; css: string; attributes: Record<string, string>; layout?: Record<string, string> }>;
    };
    expect(updatedJson.themes).toHaveLength(1);
    expect(updatedJson.themes[0].css).toContain("--aria-accent: #b45309");
    expect(updatedJson.themes[0].attributes["data-aria-theme-preset"]).toBe("vinyl-noir");
    expect(updatedJson.themes[0].attributes["data-aria-theme-intensity"]).toBe("vivid");
    expect(updatedJson.themes[0].attributes["data-aria-layout-nav"]).toBe("floating-top");
    expect(updatedJson.themes[0].attributes["data-aria-layout-player"]).toBe("vinyl");
    expect(updatedJson.themes[0].attributes["data-aria-layout-side"]).toBe("left");
    expect(updatedJson.themes[0].attributes["data-aria-layout-corners"]).toBe("sharp");
    expect(updatedJson.themes[0].layout).toEqual({
      navPosition: "floating-top",
      playerLayout: "vinyl",
      sidePanelPosition: "left",
      cornerStyle: "sharp",
      density: "compact",
      lyricsAlign: "center",
    });

    const disableRes = await fetch(`${apiServer.baseUrl}/api/plugins/aria.theme.aurora/enabled`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableRes.status).toBe(200);

    const disabledRes = await fetch(`${apiServer.baseUrl}/api/plugins/ui-themes`);
    const disabledJson = (await disabledRes.json()) as { themes: unknown[] };
    expect(disabledJson.themes).toEqual([]);
  });
});
