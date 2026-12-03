import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getSource, getSourceManifest, isOfficialSourceOverridden } from "../sources/registry";
import { PluginManager } from "./manager";
import { PluginRuntimeHost } from "./runtimeHost";
import { generateEd25519KeyPairForTests } from "./security";

describe("Pilot official .ariaplugin hot-override (packages/plugin-bilibili)", () => {
  const hosts: PluginRuntimeHost[] = [];
  const dirsToClean: string[] = [];

  afterEach(async () => {
    while (hosts.length) {
      await hosts.pop()!.disposeAll();
    }
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it("bundles real packages/plugin-bilibili to signed .ariaplugin, hot-overrides registry, executes in worker, and cleanly restores built-in on uninstall", async () => {
    const keys = generateEd25519KeyPairForTests();
    const { buildBilibiliPluginZip } = await import("../../scripts/build-plugin-bilibili.mjs");
    const built = await buildBilibiliPluginZip({
      privateKeyPem: keys.privateKeyPem,
      versionOverride: "1.0.1",
    });

    expect(built.zipBytes).toBeLessThan(1024 * 1024);
    expect(built.manifest.id).toBe("aria.source.bilibili");

    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-bili-pilot-"));
    dirsToClean.push(dataDir);
    const manager = new PluginManager({
      dataDir,
      ariaVersion: "0.9.2",
      publicKeyPem: keys.publicKeyPem,
    });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0 });
    hosts.push(host);

    expect(isOfficialSourceOverridden("bilibili")).toBe(false);
    expect(getSourceManifest("bilibili")?.version).toBe("1.0.0");

    const summary = await host.installFromZip(built.zipBuffer);
    expect(summary.currentVersion).toBe("1.0.1");
    expect(isOfficialSourceOverridden("bilibili")).toBe(true);
    expect(getSourceManifest("bilibili")?.version).toBe("1.0.1");

    // Live execution inside worker_threads OfficialRuntime reading injected ctx.secrets (empty by default).
    const bili = await getSource("bilibili");
    const account = await bili.getAccount?.();
    expect(account).toEqual({
      connected: false,
      nickname: null,
      userId: null,
      avatarUrl: null,
    });

    // Disabling or uninstalling cleanly restores built-in Bilibili source.
    await host.uninstall("aria.source.bilibili");
    expect(isOfficialSourceOverridden("bilibili")).toBe(false);
    expect(getSourceManifest("bilibili")?.version).toBe("1.0.0");
  });
});
