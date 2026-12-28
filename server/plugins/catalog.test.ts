import http from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPluginsRouter } from "../routes/plugins";
import { getSource, isSourceAvailable } from "../sources/registry";
import { PluginManager } from "./manager";
import { PluginCatalogService } from "./catalog";
import { PluginRuntimeHost } from "./runtimeHost";
import { generateEd25519KeyPairForTests } from "./security";

async function startMockServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("Plugin Marketplace catalog & community subscriptions", () => {
  const hosts: PluginRuntimeHost[] = [];
  const servers: http.Server[] = [];
  const dirsToClean: string[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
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

  it("cancels an oversized subscription while it is streaming, even without a content length", async () => {
    let cancelled = false;
    let sent = 0;
    const chunk = new Uint8Array(256 * 1024);
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-feed-"));
    dirsToClean.push(dataDir);
    const service = new PluginCatalogService(dataDir, {
      httpFetcher: async () => new Response(new ReadableStream({
        pull(controller) {
          if (++sent > 32) controller.close();
          else controller.enqueue(chunk);
        },
        cancel() { cancelled = true; },
      })),
    });
    await expect(service.addSubscription({ url: "https://feed.example.org/plugins" }))
      .rejects.toMatchObject({ code: "PLUGIN_CATALOG_TOO_LARGE" });
    expect(cancelled).toBe(true);
  });

  it("keeps the installed version when a bundled update requests additional network access", async () => {
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-update-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, publicKeyPem: keys.publicKeyPem });
    const original = await buildOfficialPluginZip("lrclib", { privateKeyPem: keys.privateKeyPem });
    await manager.installFromZip(original.zipBuffer);
    const filename = original.manifest.id + ".aria";
    const newer = await buildOfficialPluginZip("lrclib", {
      privateKeyPem: keys.privateKeyPem, versionOverride: "1.9.0",
      manifestPatch: { permissions: { network: ["lrclib.net", "new.example.org"] } },
      outPath: path.join(dataDir, filename),
    });
    await writeFile(path.join(dataDir, "catalog.json"), JSON.stringify({
      schemaVersion: 1, signed: true, updatedAt: "2026-12-27T00:00:00Z",
      plugins: [{ id: newer.manifest.id, filename, version: newer.manifest.version,
        sha256: newer.zipSha256, sizeBytes: newer.zipBytes, signed: true }],
    }));
    vi.stubEnv("VITEST", "");
    const host = new PluginRuntimeHost(manager, {
      reapIntervalMs: 0, catalogOptions: { bundledPluginsDir: dataDir, remoteCatalogUrl: null },
    });
    hosts.push(host);
    await host.bootAll();
    expect(await host.getPlugin(original.manifest.id)).toMatchObject({
      currentVersion: original.manifest.version, enabled: true,
    });
    await expect(host.installFromZip(newer.zipBuffer)).rejects.toMatchObject({ code: "PLUGIN_PERMISSION_EXPANSION" });
    await expect(host.installFromZip(newer.zipBuffer, { allowPermissionExpansion: true }))
      .resolves.toMatchObject({ currentVersion: newer.manifest.version });
  });

  it("serves merged catalog from bundled archives, installs official plugin in 1 click, and marks installed", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const bundledDir = await mkdtemp(path.join(tmpdir(), "aria-bundled-plugins-"));
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-catalog-data-"));
    dirsToClean.push(bundledDir, dataDir);

    const lrclib = await buildOfficialPluginZip("lrclib", {
      privateKeyPem: keys.privateKeyPem,
      versionOverride: "1.0.2",
      outPath: path.join(bundledDir, "aria.lyrics.lrclib.aria"),
    });
    await writeFile(
      path.join(bundledDir, "catalog.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-03T00:00:00Z",
        signed: true,
        plugins: [
          {
            id: lrclib.manifest.id,
            version: lrclib.manifest.version,
            filename: "aria.lyrics.lrclib.aria",
            sha256: lrclib.zipSha256,
            sizeBytes: lrclib.zipBytes,
            signed: true,
          },
        ],
      }),
      "utf8",
    );

    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
      publicKeyPem: keys.publicKeyPem,
    });
    const host = new PluginRuntimeHost(manager, {
      reapIntervalMs: 0,
      catalogOptions: {
        bundledPluginsDir: bundledDir,
        remoteCatalogUrl: null,
      },
    });
    hosts.push(host);

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(host));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const initialCatalogRes = await fetch(`${apiServer.baseUrl}/api/plugins/catalog`);
    expect(initialCatalogRes.status).toBe(200);
    const initialCatalog = (await initialCatalogRes.json()) as {
      plugins: Array<{
        id: string;
        version: string;
        installMode: string;
        canInstall: boolean;
        installedVersion: string | null;
      }>;
    };
    const lrcEntry = initialCatalog.plugins.find((p) => p.id === "aria.lyrics.lrclib");
    expect(lrcEntry).toMatchObject({
      version: "1.0.2",
      installMode: "bundled",
      canInstall: true,
      installedVersion: null,
    });

    const installRes = await fetch(`${apiServer.baseUrl}/api/plugins/catalog/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pluginId: "aria.lyrics.lrclib" }),
    });
    expect(installRes.status).toBe(201);

    const afterCatalogRes = await fetch(`${apiServer.baseUrl}/api/plugins/catalog`);
    const afterCatalog = (await afterCatalogRes.json()) as {
      plugins: Array<{ id: string; installedVersion: string | null; hasUpdate: boolean }>;
    };
    expect(afterCatalog.plugins.find((p) => p.id === "aria.lyrics.lrclib")).toMatchObject({
      installedVersion: "1.0.2",
      hasUpdate: false,
    });
  });

  it("blocks local SSRF subscriptions in strict mode and installs MusicFree feed scripts when allowed", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-sub-data-"));
    dirsToClean.push(dataDir);
    await mkdir(dataDir, { recursive: true });

    const remoteFeed = await startMockServer((req, res) => {
      if (req.url === "/feed.json") {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            name: "测试社区订阅仓库",
            plugins: [
              {
                name: "Demo LX Resolver",
                version: "1.1.0",
                author: "Tester",
                description: "Test LX resolver from subscription",
                url: `${remoteFeed.baseUrl}/demo-lx.js`,
              },
            ],
          }),
        );
        return;
      }
      if (req.url === "/demo-lx.js") {
        res.setHeader("content-type", "application/javascript");
        res.end(`
          // @name Demo LX Resolver
          // @version 1.1.0
          // @author Tester
          lx.on(lx.EVENT_NAMES.request, async () => {
            const resp = await lx.request("https://api.community.test/v1/url");
            return { url: resp.body.url };
          });
        `);
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });
    servers.push(remoteFeed.server);

    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
      publicKeyPem: keys.publicKeyPem,
    });

    // Strict SSRF check rejects 127.0.0.1 subscription URLs
    const strictHost = new PluginRuntimeHost(manager, { reapIntervalMs: 0 });
    hosts.push(strictHost);
    await expect(
      strictHost.catalog.addSubscription({ url: `${remoteFeed.baseUrl}/feed.json` }),
    ).rejects.toMatchObject({ code: "COMMUNITY_SSRF_BLOCKED" });

    // Local test host allows mock subscription endpoints
    const testHost = new PluginRuntimeHost(manager, {
      reapIntervalMs: 0,
      catalogOptions: { allowLocalUrlsForTests: true },
    });
    hosts.push(testHost);

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(testHost));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const addRes = await fetch(`${apiServer.baseUrl}/api/plugins/subscriptions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: `${remoteFeed.baseUrl}/feed.json` }),
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as {
      subscription: { id: string; name: string; pluginCount: number };
      plugins: Array<{ name: string; url: string; installed: boolean }>;
    };
    expect(added.subscription.name).toBe("测试社区订阅仓库");
    expect(added.subscription.pluginCount).toBe(1);
    expect(added.plugins[0].installed).toBe(false);

    const previewRes = await fetch(`${apiServer.baseUrl}/api/plugins/subscriptions/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: added.plugins[0].url, previewOnly: true }),
    });
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      preview: { protocol: string; detectedHosts: string[] };
    };
    expect(previewJson.preview.protocol).toBe("lx");
    expect(previewJson.preview.detectedHosts).toEqual(["api.community.test"]);

    const installScriptRes = await fetch(`${apiServer.baseUrl}/api/plugins/subscriptions/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: added.plugins[0].url,
        allowedHosts: ["api.community.test"],
      }),
    });
    expect(installScriptRes.status).toBe(201);

    const refreshedRes = await fetch(
      `${apiServer.baseUrl}/api/plugins/subscriptions/${added.subscription.id}/plugins`,
    );
    const refreshed = (await refreshedRes.json()) as {
      plugins: Array<{ installed: boolean }>;
    };
    expect(refreshed.plugins[0].installed).toBe(true);

    const delRes = await fetch(
      `${apiServer.baseUrl}/api/plugins/subscriptions/${added.subscription.id}`,
      { method: "DELETE" },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ removed: true });
  });

  it("enforces strict Pure Core until an unsigned SHA-256 verified bundled catalog source is installed", async () => {
    const prevPureCore = process.env.ARIA_PURE_CORE;
    process.env.ARIA_PURE_CORE = "1";
    try {
      const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
      const bundledDir = await mkdtemp(path.join(tmpdir(), "aria-pure-bundled-"));
      const dataDir = await mkdtemp(path.join(tmpdir(), "aria-pure-data-"));
      dirsToClean.push(bundledDir, dataDir);

      const qqBuilt = await buildOfficialPluginZip("qq", {
        versionOverride: "1.0.5",
        outPath: path.join(bundledDir, "aria.source.qq.aria"),
      });
      await writeFile(
        path.join(bundledDir, "catalog.json"),
        JSON.stringify({
          schemaVersion: 1,
          updatedAt: "2026-12-03T00:00:00Z",
          signed: false,
          plugins: [
            {
              id: qqBuilt.manifest.id,
              version: qqBuilt.manifest.version,
              filename: "aria.source.qq.aria",
              sha256: qqBuilt.zipSha256,
              sizeBytes: qqBuilt.zipBytes,
              signed: false,
            },
          ],
        }),
        "utf8",
      );

      const manager = new PluginManager({
        dataDir,
        ariaVersion: "0.9.2",
      });
      const host = new PluginRuntimeHost(manager, {
        reapIntervalMs: 0,
        catalogOptions: {
          bundledPluginsDir: bundledDir,
          remoteCatalogUrl: null,
        },
      });
      hosts.push(host);

      const app = express();
      app.use(express.json());
      app.use("/api/plugins", createPluginsRouter(host));
      const apiServer = await startMockServer(app);
      servers.push(apiServer.server);

      expect(isSourceAvailable("qq")).toBe(false);
      const catalogRes = await fetch(`${apiServer.baseUrl}/api/plugins/catalog`);
      expect(catalogRes.status).toBe(200);
      const catalogJson = (await catalogRes.json()) as { pureCoreMode: boolean };
      expect(catalogJson.pureCoreMode).toBe(true);

      const installRes = await fetch(`${apiServer.baseUrl}/api/plugins/catalog/install`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "aria.source.qq" }),
      });
      expect(installRes.status).toBe(201);
      expect(isSourceAvailable("qq")).toBe(true);

      const uninstallRes = await fetch(`${apiServer.baseUrl}/api/plugins/aria.source.qq`, {
        method: "DELETE",
      });
      expect(uninstallRes.status).toBe(200);
      expect(isSourceAvailable("qq")).toBe(false);
    } finally {
      if (prevPureCore === undefined) {
        delete process.env.ARIA_PURE_CORE;
      } else {
        process.env.ARIA_PURE_CORE = prevPureCore;
      }
    }
  });

  it("lists community showcase examples, installs itunes-preview, and executes live MusicFree search & playback inside QuickJS-WASM", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-showcase-data-"));
    dirsToClean.push(dataDir);

    const mockHttpFetcher: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://itunes.apple.com/search")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                trackId: 987654321,
                trackName: "Aria Showcase Song",
                artistName: "Aria Community",
                collectionName: "Showcase EP",
                artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg",
                trackTimeMillis: 185000,
                previewUrl: "https://audio-ssl.itunes.apple.com/preview.m4a",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.startsWith("https://itunes.apple.com/lookup")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                trackId: 987654321,
                previewUrl: "https://audio-ssl.itunes.apple.com/preview.m4a",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
    });
    const host = new PluginRuntimeHost(manager, {
      reapIntervalMs: 0,
      httpFetcher: mockHttpFetcher,
      catalogOptions: { remoteCatalogUrl: null },
    });
    hosts.push(host);

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(host));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const listRes = await fetch(`${apiServer.baseUrl}/api/plugins/community-showcase`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      plugins: Array<{ id: string; installed: boolean; detectedHosts: string[]; protocol: string; kind?: string }>;
    };
    expect(listJson.plugins.map((p) => p.id)).toEqual(["radiobrowser-open", "aurora-layout"]);
    expect(listJson.plugins[0]).toMatchObject({
      id: "radiobrowser-open",
      installed: false,
      protocol: "musicfree",
      detectedHosts: ["de1.api.radio-browser.info"],
    });
    expect(listJson.plugins[1]).toMatchObject({
      id: "aurora-layout",
      kind: "aria-package",
      installed: false,
      protocol: "aria-theme",
      detectedHosts: [],
    });

    const installRes = await fetch(
      `${apiServer.baseUrl}/api/plugins/community-showcase/itunes-preview/install`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allowedHosts: ["itunes.apple.com"] }),
      },
    );
    expect(installRes.status).toBe(201);
    const installJson = (await installRes.json()) as {
      script: { id: string; sourceId: string; origin: string; enabled: boolean };
    };
    expect(installJson.script).toMatchObject({
      origin: "example",
      enabled: true,
    });
    expect(installJson.script.sourceId).toMatch(/^plugin:mf-/);

    const source = await getSource(installJson.script.sourceId);
    const searchResult = await source.search({
      query: "Showcase",
      mode: "tracks",
      limit: 10,
      offset: 0,
    });
    expect(searchResult.tracks).toHaveLength(1);
    expect(searchResult.tracks[0]).toMatchObject({
      id: "987654321",
      title: "Aria Showcase Song",
      artist: "Aria Community",
      duration: 185,
      coverUrl: `/api/sources/${encodeURIComponent(installJson.script.sourceId)}/cover?url=${encodeURIComponent("https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg")}`,
      bitrate: 256000,
      availableLevels: ["standard", "higher", "exhigh"],
      currentLevel: "exhigh",
      quality: "320K",
    });

    const meta = await source.resolveStreamMeta("987654321", { level: "exhigh" });
    expect(meta).toMatchObject({
      url: "https://audio-ssl.itunes.apple.com/preview.m4a",
      mimeType: "audio/mp4",
    });
  });

  it("installs the bundled aurora-layout showcase package via community-showcase and tracks installed state", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildOfficialPluginZip } = await import("../../scripts/build-official-plugins.mjs");
    const bundledDir = await mkdtemp(path.join(tmpdir(), "aria-showcase-aurora-"));
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-showcase-aurora-data-"));
    dirsToClean.push(bundledDir, dataDir);

    const aurora = await buildOfficialPluginZip("aurora", {
      privateKeyPem: keys.privateKeyPem,
      outPath: path.join(bundledDir, "aria.theme.aurora.aria"),
    });
    await writeFile(
      path.join(bundledDir, "catalog.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-06T00:00:00Z",
        signed: true,
        plugins: [
          {
            id: aurora.manifest.id,
            version: aurora.manifest.version,
            filename: "aria.theme.aurora.aria",
            sha256: aurora.zipSha256,
            sizeBytes: aurora.zipBytes,
            signed: true,
          },
        ],
      }),
      "utf8",
    );

    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
      publicKeyPem: keys.publicKeyPem,
    });
    const host = new PluginRuntimeHost(manager, {
      reapIntervalMs: 0,
      catalogOptions: {
        bundledPluginsDir: bundledDir,
        remoteCatalogUrl: null,
      },
    });
    hosts.push(host);

    const app = express();
    app.use(express.json());
    app.use("/api/plugins", createPluginsRouter(host));
    const apiServer = await startMockServer(app);
    servers.push(apiServer.server);

    const instRes = await fetch(
      `${apiServer.baseUrl}/api/plugins/community-showcase/aurora-layout/install`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    );
    expect(instRes.status).toBe(201);
    const instJson = (await instRes.json()) as { plugin: { id: string; enabled: boolean } };
    expect(instJson.plugin.id).toBe("aria.theme.aurora");

    const listAfter = (await (
      await fetch(`${apiServer.baseUrl}/api/plugins/community-showcase`)
    ).json()) as { plugins: Array<{ id: string; installed: boolean; installedPluginId?: string | null }> };
    expect(listAfter.plugins.find((p) => p.id === "aurora-layout")).toMatchObject({
      installed: true,
      installedPluginId: "aria.theme.aurora",
    });

    const themes = (await (await fetch(`${apiServer.baseUrl}/api/plugins/ui-themes`)).json()) as {
      themes: Array<{ pluginId: string; layout?: Record<string, string> }>;
    };
    expect(themes.themes).toHaveLength(1);
    expect(themes.themes[0].pluginId).toBe("aria.theme.aurora");
  });
});
