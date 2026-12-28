import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginManager, PluginPermissionExpansionError } from "./manager";
import { generateEd25519KeyPairForTests, packSignedPluginZip, signKillSwitchPayload } from "./security";

const dirsToClean: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "aria-plugin-mgr-"));
  dirsToClean.push(dir);
  return dir;
}

function buildManifestJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    schemaVersion: 1,
    id: "aria.source.demo",
    name: "Demo Source",
    version: "1.0.0",
    engines: { aria: ">=0.9.2 <2.0.0" },
    runtime: "official-worker",
    domains: ["source"],
    entry: "dist/index.mjs",
    permissions: {
      network: ["api.demo.test"],
      secrets: true,
      storageQuotaMb: 16,
      playbackEvents: false,
      webviewLogin: false,
    },
    configSchema: [
      { key: "preferLossless", type: "boolean", label: "Lossless", default: true },
    ],
    ...overrides,
  });
}

describe("PluginManager lifecycle, dual-version rollback & supply-chain security", () => {
  afterEach(async () => {
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it("installs signed zip, enforces anti-downgrade and permission expansion, and auto-rolls back on boot crash", async () => {
    const keys = generateEd25519KeyPairForTests();
    const attackerKeys = generateEd25519KeyPairForTests();
    const dataDir = await makeTempDir();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });

    const v1Zip = packSignedPluginZip(
      {
        "aria-plugin.json": buildManifestJson({ version: "1.0.0" }),
        "dist/index.mjs": "export const version = '1.0.0';\n",
      },
      keys.privateKeyPem,
    );

    const installedV1 = await manager.installFromZip(v1Zip);
    expect(installedV1.currentVersion).toBe("1.0.0");
    expect(installedV1.previousVersion).toBeNull();
    expect(installedV1.canRollback).toBe(false);
    expect(installedV1.config).toEqual({ preferLossless: true });

    // Reject forged signature.
    const badSigZip = packSignedPluginZip(
      {
        "aria-plugin.json": buildManifestJson({ version: "1.0.1" }),
        "dist/index.mjs": "export const version = 'bad';\n",
      },
      attackerKeys.privateKeyPem,
    );
    await expect(manager.installFromZip(badSigZip)).rejects.toMatchObject({ code: "PLUGIN_SIGNATURE_INVALID" });

    // Reject downgrade / equal version.
    await expect(manager.installFromZip(v1Zip)).rejects.toMatchObject({ code: "PLUGIN_DOWNGRADE_BLOCKED" });

    // Upgrade requesting new host triggers PluginPermissionExpansionError (409) until approved.
    const v2ExpandedZip = packSignedPluginZip(
      {
        "aria-plugin.json": buildManifestJson({
          version: "1.1.0",
          permissions: {
            network: ["api.demo.test", "cdn2.demo.test"],
            secrets: true,
            storageQuotaMb: 32,
            playbackEvents: false,
            webviewLogin: false,
          },
        }),
        "dist/index.mjs": "export const version = '1.1.0';\n",
      },
      keys.privateKeyPem,
    );

    await expect(manager.installFromZip(v2ExpandedZip)).rejects.toBeInstanceOf(PluginPermissionExpansionError);
    const installedV2 = await manager.installFromZip(v2ExpandedZip, { allowPermissionExpansion: true });
    expect(installedV2.currentVersion).toBe("1.1.0");
    expect(installedV2.previousVersion).toBe("1.0.0");
    expect(installedV2.canRollback).toBe(true);

    // Boot-crash watchdog: 2 crashes within 10s of activation auto-roll back to 1.0.0.
    const bootTime = installedV2.activatedAt ?? Date.now();
    const crash1 = await manager.reportRuntimeCrash("aria.source.demo", "boom-1", { now: bootTime + 1_000 });
    expect(crash1.rolledBack).toBe(false);
    expect(crash1.activeVersion).toBe("1.1.0");

    const crash2 = await manager.reportRuntimeCrash("aria.source.demo", "boom-2", { now: bootTime + 3_000 });
    expect(crash2.rolledBack).toBe(true);
    expect(crash2.activeVersion).toBe("1.0.0");
    expect(crash2.record.previousVersion).toBeNull();
    expect(crash2.record.manifest.version).toBe("1.0.0");
  });

  it("keeps credentials private when listing plugins and updating unrelated options after restart", async () => {
    const keys = generateEd25519KeyPairForTests();
    const options = { dataDir: await makeTempDir(), publicKeyPem: keys.publicKeyPem };
    const manager = new PluginManager(options);
    const { id } = await manager.installFromZip(packSignedPluginZip({
      "aria-plugin.json": buildManifestJson({
        configSchema: [{ key: "sessionKey", type: "string", label: "Key" }, { key: "active", type: "boolean", label: "Active" }],
      }),
      "dist/index.mjs": "export default {}",
    }, keys.privateKeyPem));
    const saved = await manager.updatePluginConfig(id, { sessionKey: "fixture-credential", active: true });
    expect(JSON.stringify(saved).includes("fixture-credential")).toBe(false);
    expect((await readFile(manager.registryPath, "utf8")).includes("fixture-credential")).toBe(false);
    const restarted = new PluginManager(options);
    const [summary] = await restarted.listPlugins();
    expect(summary.config).toMatchObject({ active: true });
    await restarted.updatePluginConfig(id, { ...summary.config, active: false });
    expect(await restarted.getPluginConfig(id)).toMatchObject({ sessionKey: "fixture-credential", active: false });
    await restarted.updatePluginConfig(id, { sessionKey: null });
    expect((await restarted.getPluginConfig(id)).sessionKey).toBeUndefined();
  });

  it("binds a catalog install to the selected package and checks the previous files before rollback", async () => {
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir: await makeTempDir(), publicKeyPem: keys.publicKeyPem });
    const archive = (version: string) => packSignedPluginZip({
      "aria-plugin.json": buildManifestJson({ version }),
      "dist/index.mjs": "export default {}",
    }, keys.privateKeyPem);
    await expect(manager.installFromZip(archive("1.0.0"), {
      expected: { id: "aria.source.other", version: "1.0.0" },
    })).rejects.toMatchObject({ code: "PLUGIN_CATALOG_IDENTITY_MISMATCH" });
    await expect(manager.installFromZip(archive("1.0.0"), {
      expected: { id: "aria.source.demo", version: "1.1.0" },
    })).rejects.toMatchObject({ code: "PLUGIN_CATALOG_IDENTITY_MISMATCH" });
    const first = await manager.installFromZip(archive("1.0.0"));
    await manager.installFromZip(archive("1.1.0"));
    await writeFile(path.join(first.installPath, "dist/index.mjs"), "export default null");
    await expect(manager.rollback(first.id)).rejects.toMatchObject({ code: "PLUGIN_ROLLBACK_CORRUPTED" });
    expect((await manager.getPlugin(first.id))?.currentVersion).toBe("1.1.0");
  });

  it("prunes versions older than current+previous, revokes via Kill Switch, and cleans up on uninstall", async () => {
    const keys = generateEd25519KeyPairForTests();
    const dataDir = await makeTempDir();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });

    for (const ver of ["1.0.0", "1.0.1", "1.0.2"]) {
      const zip = packSignedPluginZip(
        {
          "aria-plugin.json": buildManifestJson({ version: ver }),
          "dist/index.mjs": `export const v = '${ver}';\n`,
        },
        keys.privateKeyPem,
      );
      await manager.installFromZip(zip);
    }

    const pluginRoot = path.join(manager.installedDir, "aria.source.demo");
    await expect(stat(path.join(pluginRoot, "1.0.0"))).rejects.toThrow();
    await expect(stat(path.join(pluginRoot, "1.0.1"))).resolves.toBeTruthy();
    await expect(stat(path.join(pluginRoot, "1.0.2"))).resolves.toBeTruthy();

    // Persisted secrets & storage.
    const secrets = await manager.getSecretsForPlugin("aria.source.demo");
    await secrets.set("cookie", "abc=123");

    // Kill Switch revokes 1.0.2 immediately and blocks re-enabling.
    const ksPayload = signKillSwitchPayload(
      {
        revision: 1,
        issuedAt: "2026-12-03T12:00:00Z",
        revoked: [{ pluginId: "aria.source.demo", versions: ["1.0.2"], reason: "security hotfix" }],
      },
      keys.privateKeyPem,
    );
    const ksRes = await manager.applyKillSwitch(ksPayload);
    expect(ksRes.revokedPlugins).toEqual(["aria.source.demo"]);

    const revokedSummary = await manager.getPlugin("aria.source.demo");
    expect(revokedSummary?.state).toBe("revoked");
    expect(revokedSummary?.enabled).toBe(false);
    await expect(manager.setEnabled("aria.source.demo", true)).rejects.toMatchObject({ code: "PLUGIN_REVOKED" });

    // Uninstall removes files and secret entries.
    await manager.uninstall("aria.source.demo");
    await expect(manager.getPlugin("aria.source.demo")).resolves.toBeNull();
    expect(await manager.secrets.readRawMap()).toEqual({});
  });
});
