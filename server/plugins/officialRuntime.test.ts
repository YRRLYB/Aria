import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceError } from "../sources/contract";
import { PluginManager } from "./manager";
import { parsePluginManifest } from "./manifest";
import { OfficialRuntime } from "./officialRuntime";
import { generateEd25519KeyPairForTests, packSignedPluginZip } from "./security";

describe("OfficialRuntime (node:worker_threads)", () => {
  const dirsToClean: string[] = [];
  const runtimes: OfficialRuntime[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
    while (runtimes.length) {
      await runtimes.pop()!.disposeAll();
    }
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it("bridges PluginContext (config/secrets/storage/network allowlist), preserves PluginErrorCode, and reaps idle workers", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-official-rt-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });

    const manifestObj = {
      schemaVersion: 1,
      id: "aria.source.rt-test",
      name: "RT Test",
      version: "1.0.0",
      engines: { aria: ">=0.9.2" },
      runtime: "official-worker",
      domains: ["source"],
      entry: "dist/index.mjs",
      permissions: {
        network: ["allowed.example.com", "*.cdn.example.net"],
        secrets: true,
        storageQuotaMb: 8,
        playbackEvents: false,
        webviewLogin: false,
      },
      configSchema: [
        { key: "region", type: "string", label: "Region", default: "cn" },
      ],
    };

    const pluginEntry = `
      export default async function activate(ctx) {
        return {
          source: {
            async search(query) {
              const cfg = await ctx.getConfig();
              await ctx.secrets.set("tok", "s3cr3t");
              const tok = await ctx.secrets.get("tok");
              await ctx.storage.setJson("lastQuery", { q: query.query });
              const saved = await ctx.storage.getJson("lastQuery");
              const res = await ctx.http.fetch("https://sub.cdn.example.net/api?q=" + encodeURIComponent(query.query));
              const body = await res.json();
              return {
                tracks: [{
                  id: "plugin:rt-test:1",
                  title: body.title + ":" + cfg.region + ":" + tok + ":" + saved.q,
                  artist: "Tester",
                  album: "Album",
                  duration: 180,
                  quality: "FLAC",
                  source: "plugin:rt-test"
                }],
                artists: [],
                playlists: []
              };
            },
            async resolveStreamMeta(trackId) {
              if (trackId === "vip") {
                const err = new Error("VIP track");
                err.code = "VIP_ONLY";
                throw err;
              }
              if (trackId === "bad-host") {
                await ctx.http.fetch("https://blocked.evil.test/steal");
              }
              return { url: "https://sub.cdn.example.net/1.flac", egress: "direct" };
            }
          }
        };
      }
    `;

    const zip = packSignedPluginZip(
      {
        "aria-plugin.json": JSON.stringify(manifestObj),
        "dist/index.mjs": pluginEntry,
      },
      keys.privateKeyPem,
    );
    const summary = await manager.installFromZip(zip);

    const mockFetcher = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ title: "Echo" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const runtime = new OfficialRuntime(manager, {
      httpFetcher: mockFetcher,
      idleTimeoutMs: 50,
      reapIntervalMs: 0,
    });
    runtimes.push(runtime);

    const target = {
      pluginId: summary.id,
      version: summary.currentVersion,
      entryPath: path.join(summary.installPath, "dist/index.mjs"),
      manifest: parsePluginManifest(manifestObj),
    };

    const page = (await runtime.call(target, "source.search", [{ query: "hello", mode: "tracks", limit: 10, offset: 0 }])) as {
      tracks: Array<{ title: string }>;
    };
    expect(page.tracks[0]?.title).toBe("Echo:cn:s3cr3t:hello");
    expect(mockFetcher).toHaveBeenCalledTimes(1);

    // Network allowlist blocks unapproved domain.
    await expect(
      runtime.call(target, "source.resolveStreamMeta", ["bad-host", {}], { sourceId: "plugin:rt-test" }),
    ).rejects.toMatchObject({ code: "PLUGIN_NETWORK_DENIED" });
    expect(mockFetcher).toHaveBeenCalledTimes(1);

    // Preserves PluginErrorCode (VIP_ONLY -> SourceError with pluginCode === "VIP_ONLY").
    let caught: unknown;
    try {
      await runtime.call(target, "source.resolveStreamMeta", ["vip", {}], { sourceId: "plugin:rt-test" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SourceError);
    expect((caught as SourceError).pluginCode).toBe("VIP_ONLY");

    // Active-tier pinning prevents idle reclamation until unpinned.
    runtime.markPlaybackActive(summary.id, true);
    await new Promise((r) => setTimeout(r, 70));
    await expect(runtime.reapIdleWorkers()).resolves.toEqual([]);
    expect(runtime.getActiveWorkerInfo(summary.id)?.pinnedActive).toBe(true);

    runtime.markPlaybackActive(summary.id, false);
    await new Promise((r) => setTimeout(r, 70));
    await expect(runtime.reapIdleWorkers()).resolves.toEqual([summary.id]);
    expect(runtime.getActiveWorkerInfo(summary.id)).toBeNull();
  });

  it("supports direct file activation entry outside ZIP via worker thread", async () => {
    vi.stubEnv("ARIA_DESKTOP_SESSION", "session-fixture");
    vi.stubEnv("ARIA_REMOTE_TOKEN", "pairing-fixture");
    vi.stubEnv("UNRELATED_PRIVATE_SETTING", "environment-fixture");
    const dir = await mkdtemp(path.join(tmpdir(), "aria-official-direct-"));
    dirsToClean.push(dir);
    const entry = path.join(dir, "plugin.mjs");
    await writeFile(
      entry,
      `export default () => ({ source: {
        ping: async (x) => x + 1,
        dataDirectory: async () => process.env.ARIA_DATA_DIR,
        inheritedSecrets: async () => ["ARIA_DESKTOP_SESSION", "ARIA_REMOTE_TOKEN", "UNRELATED_PRIVATE_SETTING"]
          .filter(name => Object.hasOwn(process.env, name))
      } });\n`,
      "utf8",
    );
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir: dir, publicKeyPem: keys.publicKeyPem });
    const runtime = new OfficialRuntime(manager, { reapIntervalMs: 0 });
    runtimes.push(runtime);

    const manifest = parsePluginManifest({
      schemaVersion: 1,
      id: "aria.source.direct-entry",
      name: "Direct",
      version: "1.0.0",
      engines: { aria: ">=0.9.2" },
      runtime: "official-worker",
      domains: ["source"],
      entry: "plugin.mjs",
    });

    await expect(
      runtime.call(
        { pluginId: manifest.id, version: manifest.version, entryPath: entry, manifest },
        "source.ping",
        [41],
      ),
    ).resolves.toBe(42);
    // Bundled sources import the same path helper as the host. A second
    // profile must never load the parent process's account or library.
    await expect(
      runtime.call(
        { pluginId: manifest.id, version: manifest.version, entryPath: entry, manifest },
        "source.dataDirectory",
        [],
      ),
    ).resolves.toBe(dir);
    await expect(runtime.call(
      { pluginId: manifest.id, version: manifest.version, entryPath: entry, manifest },
      "source.inheritedSecrets", [],
    )).resolves.toEqual([]);
  });

  it("settles pending activation when a worker is disabled during startup", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aria-worker-stop-"));
    dirsToClean.push(dir);
    const entry = path.join(dir, "plugin.mjs");
    await writeFile(entry, "export default async () => new Promise(() => {});");
    const runtime = new OfficialRuntime(new PluginManager({ dataDir: dir }), { reapIntervalMs: 0 });
    runtimes.push(runtime);
    const manifest = parsePluginManifest({
      schemaVersion: 1, id: "aria.source.pending", name: "Pending", version: "1.0.0",
      engines: { aria: ">=0.9.2" }, runtime: "official-worker", domains: ["source"], entry: "plugin.mjs",
    });
    const activation = runtime.ensureStarted({ pluginId: manifest.id, version: manifest.version, entryPath: entry, manifest });
    const failure = expect(activation).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await runtime.terminateWorker(manifest.id);
    await failure;
    expect(runtime.listActiveWorkers()).toHaveLength(0);
  }, 1500);
});
