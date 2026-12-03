import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginDataStore, PluginSecretStore, validatePluginConfigPatch } from "./storage";

const dirsToClean: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "aria-plugin-store-"));
  dirsToClean.push(dir);
  return dir;
}

describe("plugin isolated storage, secretBox prefixing & config validation", () => {
  afterEach(async () => {
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it("encrypts secrets with mandatory plugin:<id>:* key prefix and isolates plugins", async () => {
    const dir = await makeTempDir();
    const secrets = new PluginSecretStore(dir);
    const a = secrets.forPlugin("aria.source.a");
    const b = secrets.forPlugin("aria.source.b");

    await a.set("cookie", "MUSIC_U=top-secret-token");
    await b.set("cookie", "QQ=other-token");

    await expect(a.get("cookie")).resolves.toBe("MUSIC_U=top-secret-token");
    await expect(b.get("cookie")).resolves.toBe("QQ=other-token");

    const rawMap = await secrets.readRawMap();
    expect(Object.keys(rawMap)).toEqual([
      "plugin:aria.source.a:cookie",
      "plugin:aria.source.b:cookie",
    ]);
    expect(rawMap["plugin:aria.source.a:cookie"]).toMatch(/^enc:v1:/);
    expect(rawMap["plugin:aria.source.a:cookie"]).not.toContain("top-secret-token");

    const diskJson = await readFile(path.join(dir, "plugin-secrets.enc.json"), "utf8");
    expect(diskJson).not.toContain("top-secret-token");

    await secrets.purgePlugin("aria.source.a");
    await expect(a.get("cookie")).resolves.toBeNull();
    await expect(b.get("cookie")).resolves.toBe("QQ=other-token");
  });

  it("enforces per-plugin disk quota and rejects traversal keys", async () => {
    const dir = await makeTempDir();
    const dataStore = new PluginDataStore(dir);
    const tinyQuotaMb = 0.001; // ~1 KB
    const scoped = dataStore.forPlugin("aria.source.quota", tinyQuotaMb);

    await scoped.setJson("small", { ok: true });
    await expect(scoped.getJson("small")).resolves.toEqual({ ok: true });

    await expect(scoped.setJson("huge", { blob: "x".repeat(4096) })).rejects.toMatchObject({
      code: "PLUGIN_STORAGE_QUOTA_EXCEEDED",
      status: 413,
    });

    await expect(scoped.getJson("../escape")).rejects.toMatchObject({
      code: "PLUGIN_STORAGE_KEY_INVALID",
    });
  });

  it("validates config patches strictly against configSchema", () => {
    const schema = [
      { key: "realIp", type: "string" as const, label: "IP" },
      { key: "lossless", type: "boolean" as const, label: "Lossless", default: true },
      {
        key: "quality",
        type: "select" as const,
        label: "Quality",
        default: "flac",
        options: [
          { label: "320k", value: "320k" },
          { label: "FLAC", value: "flac" },
        ],
      },
    ];

    const updated = validatePluginConfigPatch(schema, {}, { realIp: "1.2.3.4", lossless: false });
    expect(updated).toEqual({ realIp: "1.2.3.4", lossless: false, quality: "flac" });

    expect(() => validatePluginConfigPatch(schema, updated, { unknownKey: 1 })).toThrowError();
    expect(() => validatePluginConfigPatch(schema, updated, { lossless: "yes" })).toThrowError();
    expect(() => validatePluginConfigPatch(schema, updated, { quality: "wav" })).toThrowError();
  });
});
