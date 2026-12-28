import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceError } from "../sources/contract";
import { getSource, listSourceManifests } from "../sources/registry";
import { PluginManager } from "./manager";
import { PluginRuntimeHost } from "./runtimeHost";
import { generateEd25519KeyPairForTests, packSignedPluginZip, signKillSwitchPayload } from "./security";

describe("PluginRuntimeHost end-to-end registry, worker hot-upgrade & auto-rollback", () => {
  const hosts: PluginRuntimeHost[] = [];
  const dirsToClean: string[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
    while (hosts.length) {
      await hosts.pop()!.disposeAll();
    }
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  function manifestJson(version: string) {
    return JSON.stringify({
      schemaVersion: 1,
      id: "aria.source.demo-worker",
      name: "Demo Worker Source",
      version,
      engines: { aria: ">=0.9.2 <2.0.0" },
      runtime: "official-worker",
      domains: ["source"],
      entry: "dist/index.mjs",
      sourceMeta: {
        sourceId: "demo-worker",
        shortLabel: "DemoW",
      },
      traits: ["source.core", "media.lyrics"],
      permissions: {
        network: ["cdn.demo.test"],
        secrets: false,
        storageQuotaMb: 8,
        playbackEvents: false,
        webviewLogin: false,
      },
    });
  }

  it("starts offline and asynchronously disables a running plugin on a signed revocation", async () => {
    vi.stubEnv("ARIA_PLUGIN_KILLSWITCH_URL", "https://updates.example.org/revocations");
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-revocations-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, publicKeyPem: keys.publicKeyPem });
    const installed = await manager.installFromZip(packSignedPluginZip({
      "aria-plugin.json": manifestJson("1.0.0"),
      "dist/index.mjs": "export default () => ({ source: {} })",
    }, keys.privateKeyPem));
    let send!: (response: Response) => void;
    const response = new Promise<Response>(resolve => { send = resolve; });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0, httpFetcher: () => response });
    hosts.push(host);
    await host.bootAll();
    expect((await host.healthCheck(installed.id)).ok).toBe(true);
    send(Response.json(signKillSwitchPayload({
      revision: 7, issuedAt: "2026-12-27T00:00:00Z", revoked: [{ pluginId: installed.id, reason: "test" }],
    }, keys.privateKeyPem)));
    await vi.waitFor(() => expect(host.getKillSwitchSummary().revision).toBe(7));
    expect((await host.getPlugin(installed.id))?.state).toBe("revoked");
    await vi.waitFor(() => expect(host.runtime.listActiveWorkers()).toHaveLength(0));
    expect(listSourceManifests().some(source => source.id === "plugin:demo-worker")).toBe(false);
  });

  it("checks the installed files again on a cold worker start after reload", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-activation-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const host = new PluginRuntimeHost(new PluginManager({ dataDir, publicKeyPem: keys.publicKeyPem }), { reapIntervalMs: 0 });
    hosts.push(host);
    const installed = await host.installFromZip(packSignedPluginZip({
      "aria-plugin.json": manifestJson("1.0.0"),
      "dist/index.mjs": "export default async function activate(){return { source: {} }}",
    }, keys.privateKeyPem));
    await expect(host.healthCheck(installed.id)).resolves.toMatchObject({ ok: true });
    await host.reload(installed.id);
    await writeFile(path.join(installed.installPath, "dist/index.mjs"), "export default async () => ({ source: {} })");
    await expect(host.healthCheck(installed.id)).rejects.toMatchObject({ code: "PLUGIN_INTEGRITY_FAILED" });
    expect(host.runtime.listActiveWorkers()).toHaveLength(0);
  });

  it("installs signed worker plugin into registry, serves live calls, auto-rolls back crashing upgrade, and enforces Kill Switch", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-rt-host-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0 });
    hosts.push(host);

    const v1Zip = packSignedPluginZip(
      {
        "aria-plugin.json": manifestJson("1.0.0"),
        "dist/index.mjs": `
          export default async function activate() {
            return {
              source: {
                async healthCheck() {
                  return { ok: true };
                },
                async search(q) {
                  return {
                    tracks: [{
                      id: "plugin:demo-worker:t1",
                      title: "v1-" + q.query,
                      artist: "DemoArtist",
                      album: "DemoAlbum",
                      duration: 200,
                      quality: "FLAC",
                      source: "plugin:demo-worker"
                    }],
                    artists: [],
                    playlists: []
                  };
                },
                async resolveStreamMeta(trackId) {
                  return {
                    url: "https://cdn.demo.test/" + trackId + ".flac",
                    mimeType: "audio/flac",
                    egress: "direct"
                  };
                },
                async invokeExtension(action, payload) {
                  return { action, echoed: payload, version: "1.0.0" };
                }
              }
            };
          }
        `,
      },
      keys.privateKeyPem,
    );

    const summaryV1 = await host.installFromZip(v1Zip);
    expect(summaryV1.currentVersion).toBe("1.0.0");
    expect(listSourceManifests().some((m) => m.id === "plugin:demo-worker")).toBe(true);

    // Execute live source calls through sources/registry.ts -> worker thread.
    const sourceV1 = await getSource("plugin:demo-worker");
    const pageV1 = await sourceV1.search({ query: "Aria", mode: "tracks", limit: 10, offset: 0 });
    expect(pageV1.tracks[0]?.title).toBe("v1-Aria");

    const streamMeta = await sourceV1.resolveStreamMeta("t1", { level: "lossless" });
    expect(streamMeta).toMatchObject({
      url: "https://cdn.demo.test/t1.flac",
      egress: "direct",
    });

    const extResult = await sourceV1.invokeExtension?.("ping", { n: 42 });
    expect(extResult).toEqual({ action: "ping", echoed: { n: 42 }, version: "1.0.0" });

    const health = await host.healthCheck("aria.source.demo-worker");
    expect(health).toMatchObject({ ok: true, workerActive: true, version: "1.0.0" });

    // Hot-upgrade to v1.1.0 whose worker terminates on startup; two boot failures auto-rollback to 1.0.0.
    const v2CrashZip = packSignedPluginZip(
      {
        "aria-plugin.json": manifestJson("1.1.0"),
        "dist/index.mjs": `process.exit(1);\n`,
      },
      keys.privateKeyPem,
    );
    const summaryV2 = await host.installFromZip(v2CrashZip);
    expect(summaryV2.currentVersion).toBe("1.1.0");
    expect(summaryV2.previousVersion).toBe("1.0.0");

    const sourceV2 = await getSource("plugin:demo-worker");
    await expect(sourceV2.search({ query: "boom1", mode: "tracks", limit: 5, offset: 0 })).rejects.toBeInstanceOf(SourceError);
    await expect(sourceV2.search({ query: "boom2", mode: "tracks", limit: 5, offset: 0 })).rejects.toBeInstanceOf(SourceError);

    // Watchdog has automatically rolled back registry + disk state to 1.0.0!
    const afterCrash = await host.getPlugin("aria.source.demo-worker");
    expect(afterCrash?.currentVersion).toBe("1.0.0");
    expect(afterCrash?.previousVersion).toBeNull();

    const recoveredSource = await getSource("plugin:demo-worker");
    const recoveredPage = await recoveredSource.search({ query: "Back", mode: "tracks", limit: 5, offset: 0 });
    expect(recoveredPage.tracks[0]?.title).toBe("v1-Back");

    // Kill Switch terminates worker and removes dynamic source from registry.
    const ks = signKillSwitchPayload(
      {
        revision: 1,
        issuedAt: "2026-12-03T18:00:00Z",
        revoked: [{ pluginId: "aria.source.demo-worker", reason: "test revoke" }],
      },
      keys.privateKeyPem,
    );
    await host.applyKillSwitch(ks);
    expect(host.runtime.getActiveWorkerInfo("aria.source.demo-worker")).toBeNull();
    expect(listSourceManifests().some((m) => m.id === "plugin:demo-worker")).toBe(false);
  });

  it("dispatches domain plugins (stream-resolver & http-integration playback events) cleanly", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-rt-domain-"));
    dirsToClean.push(dataDir);
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0 });
    hosts.push(host);

    const domainManifest = JSON.stringify({
      schemaVersion: 1,
      id: "aria.domain.combo",
      name: "Domain Combo Plugin",
      version: "1.0.0",
      engines: { aria: ">=0.9.2" },
      runtime: "official-worker",
      domains: ["stream-resolver", "http-integration", "lyrics"],
      entry: "dist/index.mjs",
      permissions: {
        network: [],
        secrets: false,
        storageQuotaMb: 4,
        playbackEvents: true,
        webviewLogin: false,
      },
    });

    const domainZip = packSignedPluginZip(
      {
        "aria-plugin.json": domainManifest,
        "dist/index.mjs": `
          export default function activate(ctx) {
            return {
              streamResolver: {
                async resolve(meta, preferredQuality) {
                  if (meta.title === "Miss") return null;
                  return {
                    url: "https://cdn.resolved.test/" + encodeURIComponent(meta.title) + ".flac",
                    mimeType: "audio/flac",
                    quality: preferredQuality || "lossless",
                    egress: "direct"
                  };
                }
              },
              lyricsProvider: {
                async search(meta) {
                  return [{ id: "lrc-1", title: meta.title, artist: meta.artist }];
                },
                async fetch(id) {
                  return { id, lyrics: [{ time: "00:01.00", text: "Hello domain" }] };
                }
              },
              httpIntegration: {
                async onPlaybackEvent(event) {
                  await ctx.storage.setJson("lastEvent", event);
                }
              }
            };
          }
        `,
      },
      keys.privateKeyPem,
    );

    await host.installFromZip(domainZip);

    const resolved = await host.resolveStreamViaPlugins(
      { title: "Blue Bird", artist: "Ikimono", durationSec: 215 },
      "lossless",
    );
    expect(resolved).toEqual({
      pluginId: "aria.domain.combo",
      streamMeta: {
        url: "https://cdn.resolved.test/Blue%20Bird.flac",
        mimeType: "audio/flac",
        quality: "lossless",
        egress: "direct",
      },
    });

    await expect(
      host.resolveStreamViaPlugins({ title: "Miss", artist: "Nobody" }),
    ).resolves.toBeNull();

    const lyricResults = await host.searchLyricsViaPlugins({
      title: "Blue Bird",
      artist: "Ikimono",
    });
    expect(lyricResults).toEqual([
      {
        pluginId: "aria.domain.combo",
        candidates: [{ id: "lrc-1", title: "Blue Bird", artist: "Ikimono" }],
      },
    ]);

    const eventRes = await host.emitPlaybackEvent({
      type: "track_end",
      track: { title: "Blue Bird", artist: "Ikimono", durationSec: 215 },
      positionSec: 180,
      durationSec: 215,
      scrobbleEligible: true,
    });
    expect(eventRes).toEqual({ delivered: ["aria.domain.combo"], failed: [] });

    const scopedStorage = await manager.getStorageForPlugin("aria.domain.combo");
    await expect(scopedStorage.getJson("lastEvent")).resolves.toMatchObject({
      type: "track_end",
      scrobbleEligible: true,
    });
  });
});
