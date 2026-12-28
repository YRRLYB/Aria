import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  generateEd25519KeyPairForTests,
  KillSwitchStore,
  packSignedPluginZip,
  signKillSwitchPayload,
  signPluginDirectory,
  verifyPluginDirectorySignature,
} from "./security";
import { createZipBuffer, extractZipSafe } from "./zipExtract";

const dirsToClean: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  dirsToClean.push(dir);
  return dir;
}

describe("plugin security: Ed25519 signing, safe zip, and Kill Switch", () => {
  afterEach(async () => {
    while (dirsToClean.length) {
      const dir = dirsToClean.pop()!;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("verifies signed plugin directory and rejects tampered files or wrong public key", async () => {
    const keys = generateEd25519KeyPairForTests();
    const otherKeys = generateEd25519KeyPairForTests();
    const dir = await makeTempDir("aria-plugin-sig-");

    await writeFile(path.join(dir, "aria-plugin.json"), '{"id":"aria.source.demo"}\n', "utf8");
    await writeFile(path.join(dir, "index.mjs"), "export default {};\n", "utf8");
    await signPluginDirectory(dir, keys.privateKeyPem);

    await expect(verifyPluginDirectorySignature(dir, keys.publicKeyPem)).resolves.toMatchObject({ ok: true });
    await expect(verifyPluginDirectorySignature(dir, otherKeys.publicKeyPem)).resolves.toMatchObject({ ok: false });

    await writeFile(path.join(dir, "index.mjs"), "export default { tampered: true };\n", "utf8");
    await expect(verifyPluginDirectorySignature(dir, keys.publicKeyPem)).resolves.toMatchObject({ ok: false });
  });

  it("packs signed ZIP matching extracted directory digest and blocks traversal or .node binaries", async () => {
    const keys = generateEd25519KeyPairForTests();
    const zip = packSignedPluginZip(
      {
        "aria-plugin.json": '{"id":"aria.source.zipdemo"}\n',
        "dist/index.mjs": "export const ok = true;\n",
      },
      keys.privateKeyPem,
    );

    const extractDir = await makeTempDir("aria-plugin-zip-");
    const files = await extractZipSafe(zip, extractDir);
    expect(files).toContain("SIGNATURE.ed25519");
    expect(files).toContain("dist/index.mjs");
    await expect(verifyPluginDirectorySignature(extractDir, keys.publicKeyPem)).resolves.toMatchObject({ ok: true });

    const nativeZip = createZipBuffer({
      "aria-plugin.json": "{}",
      "native/addon.node": Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
    });
    await expect(extractZipSafe(nativeZip, await makeTempDir("aria-native-"))).rejects.toMatchObject({
      code: "PLUGIN_NATIVE_BINARY_FORBIDDEN",
    });

    const traversalZip = createZipBuffer({
      "../escape.txt": "bad",
    });
    await expect(extractZipSafe(traversalZip, await makeTempDir("aria-trav-"))).rejects.toMatchObject({
      code: "PLUGIN_ZIP_PATH_INVALID",
    });
  });

  it("enforces Kill Switch Ed25519 signature, anti-replay revision persistence, and Fail-Open fetch", async () => {
    const keys = generateEd25519KeyPairForTests();
    const attackerKeys = generateEd25519KeyPairForTests();
    const pluginsDir = await makeTempDir("aria-ks-");

    const store = new KillSwitchStore(pluginsDir, { publicKeyPem: keys.publicKeyPem });
    await store.load();

    const signedRev5 = signKillSwitchPayload(
      {
        revision: 5,
        issuedAt: "2026-12-03T00:00:00Z",
        revoked: [{ pluginId: "aria.source.bad", versions: ["1.0.0"], reason: "broken upstream signature" }],
      },
      keys.privateKeyPem,
    );

    const applied = await store.applyPayload(signedRev5);
    expect(applied.updated).toBe(true);
    expect(store.isRevoked("aria.source.bad", "1.0.0")).toBe(true);
    expect(store.isRevoked("aria.source.bad", "1.0.1")).toBe(false);

    // Reload from disk and verify stale revision 4 replay is rejected.
    const reloaded = new KillSwitchStore(pluginsDir, { publicKeyPem: keys.publicKeyPem });
    await reloaded.load();
    expect(reloaded.getSummary().revision).toBe(5);
    const savedPath = path.join(pluginsDir, "killswitch-state.json");
    const saved = JSON.parse(await readFile(savedPath, "utf8"));
    await writeFile(savedPath, JSON.stringify({ ...saved, revision: 500, revoked: [] }));
    // A bad disk refresh cannot replace an already verified snapshot.
    await reloaded.load();
    expect(reloaded.getSummary().revision).toBe(5);
    expect(reloaded.isRevoked("aria.source.bad", "1.0.0")).toBe(true);

    const staleRev4 = signKillSwitchPayload(
      {
        revision: 4,
        issuedAt: "2026-12-02T00:00:00Z",
        revoked: [],
      },
      keys.privateKeyPem,
    );
    await expect(reloaded.applyPayload(staleRev4)).rejects.toMatchObject({ code: "KILLSWITCH_REPLAY" });

    // Forged signature is rejected.
    const forged = signKillSwitchPayload(
      {
        revision: 99,
        issuedAt: "2026-12-03T00:00:00Z",
        revoked: [],
      },
      attackerKeys.privateKeyPem,
    );
    await expect(reloaded.applyPayload(forged)).rejects.toMatchObject({ code: "KILLSWITCH_INVALID_SIGNATURE" });

    // Fail-Open remote fetch never throws when offline or unreachable.
    const offlineFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("ETIMEDOUT"));
    const refreshRes = await reloaded.refreshFromRemote("https://offline.example/killswitch.json", {
      fetcher: offlineFetch,
    });
    expect(refreshRes.updated).toBe(false);
    expect(refreshRes.revision).toBe(5);
    expect(refreshRes.error).toContain("ETIMEDOUT");
  });
});
