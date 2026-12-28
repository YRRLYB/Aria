import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../utils/httpError";
import { decryptSecret, encryptSecret } from "../utils/secretBox";
import type { PluginConfigField } from "./manifest";

const SAFE_DATA_KEY_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_PLUGIN_ID_RE = /^[a-z0-9][a-z0-9.-]{2,63}$/;

export type PluginScopedSecrets = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

export type PluginScopedStorage = {
  getJson<T = unknown>(key: string): Promise<T | null>;
  setJson<T = unknown>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
};

function assertSafeKey(kind: string, key: string): void {
  if (!SAFE_DATA_KEY_RE.test(key) || key.includes("..")) {
    throw new HttpError(400, `非法插件${kind}键名: ${key}`, "PLUGIN_STORAGE_KEY_INVALID");
  }
}

function assertSafePluginId(pluginId: string): void {
  if (!SAFE_PLUGIN_ID_RE.test(pluginId) || pluginId.includes("..")) {
    throw new HttpError(400, `非法插件 ID: ${pluginId}`, "PLUGIN_ID_INVALID");
  }
}

async function writeAtomicFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(tempPath, content, { encoding: "utf8", mode: 0o600 });
  await rename(tempPath, filePath);
}

/**
 * Encrypts per-plugin secrets using Aria's AES-256-GCM `secretBox` and enforces
 * the `plugin:<pluginId>:<key>` namespace prefix on every persisted entry.
 */
export class PluginSecretStore {
  private readonly storePath: string;
  private readonly keyFile: string;
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string, options: { keyFile?: string } = {}) {
    this.storePath = path.join(dataDir, "plugin-secrets.enc.json");
    this.keyFile = options.keyFile ?? path.join(dataDir, ".secret-key");
  }

  private async enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.pending.catch(() => undefined).then(fn);
    this.pending = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async readMap(): Promise<Record<string, string>> {
    try {
      const raw = await readFile(this.storePath, "utf8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, string>)
        : {};
    } catch {
      return {};
    }
  }

  private scopedKey(pluginId: string, key: string): string {
    assertSafePluginId(pluginId);
    assertSafeKey("密钥", key);
    return `plugin:${pluginId}:${key}`;
  }

  async readRawMap(): Promise<Record<string, string>> {
    return this.readMap();
  }

  forPlugin(pluginId: string): PluginScopedSecrets {
    return {
      get: (key: string) =>
        this.enqueue(async () => {
          const map = await this.readMap();
          const fullKey = this.scopedKey(pluginId, key);
          const stored = map[fullKey];
          if (!stored) return null;
          return decryptSecret(stored, this.keyFile);
        }),
      set: (key: string, value: string) =>
        this.enqueue(async () => {
          const map = await this.readMap();
          const fullKey = this.scopedKey(pluginId, key);
          if (!value) {
            delete map[fullKey];
          } else {
            map[fullKey] = encryptSecret(value, this.keyFile);
          }
          await writeAtomicFile(this.storePath, `${JSON.stringify(map, null, 2)}\n`);
        }),
      delete: (key: string) =>
        this.enqueue(async () => {
          const map = await this.readMap();
          const fullKey = this.scopedKey(pluginId, key);
          if (fullKey in map) {
            delete map[fullKey];
            await writeAtomicFile(this.storePath, `${JSON.stringify(map, null, 2)}\n`);
          }
        }),
    };
  }

  async purgePlugin(pluginId: string): Promise<void> {
    return this.enqueue(async () => {
      const map = await this.readMap();
      const prefix = `plugin:${pluginId}:`;
      let changed = false;
      for (const key of Object.keys(map)) {
        if (key.startsWith(prefix)) {
          delete map[key];
          changed = true;
        }
      }
      if (changed) {
        await writeAtomicFile(this.storePath, `${JSON.stringify(map, null, 2)}\n`);
      }
    });
  }
}

/**
 * Isolated per-plugin JSON storage under `<dataDir>/plugin-data/<pluginId>/`
 * with hard disk quota enforcement.
 */
export class PluginDataStore {
  private readonly baseDir: string;

  constructor(private readonly dataDir: string) {
    this.baseDir = path.join(dataDir, "plugin-data");
  }

  private pluginDir(pluginId: string): string {
    assertSafePluginId(pluginId);
    return path.join(this.baseDir, pluginId);
  }

  private filePath(pluginId: string, key: string): string {
    assertSafeKey("存储", key);
    return path.join(this.pluginDir(pluginId), `${key}.json`);
  }

  private async measureDirectoryBytes(dir: string, excludeFile?: string): Promise<number> {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return 0;
    }
    let total = 0;
    for (const name of entries) {
      const target = path.join(dir, name);
      if (excludeFile && target === excludeFile) continue;
      try {
        const st = await stat(target);
        if (st.isFile()) total += st.size;
      } catch {
        // Ignore transient entries.
      }
    }
    return total;
  }

  forPlugin(pluginId: string, quotaMb = 16): PluginScopedStorage {
    const quotaBytes = Math.max(0, quotaMb) * 1024 * 1024;
    return {
      getJson: async <T = unknown>(key: string): Promise<T | null> => {
        const target = this.filePath(pluginId, key);
        try {
          const raw = await readFile(target, "utf8");
          return JSON.parse(raw) as T;
        } catch {
          return null;
        }
      },
      setJson: async <T = unknown>(key: string, value: T): Promise<void> => {
        const target = this.filePath(pluginId, key);
        const dir = this.pluginDir(pluginId);
        const serialized = JSON.stringify(value);
        if (serialized === undefined) {
          throw new HttpError(400, "插件存储仅支持可 JSON 序列化的数据", "PLUGIN_STORAGE_INVALID");
        }
        const nextBytes = Buffer.byteLength(serialized, "utf8");
        const existingOtherBytes = await this.measureDirectoryBytes(dir, target);
        if (existingOtherBytes + nextBytes > quotaBytes) {
          throw new HttpError(
            413,
            `插件 ${pluginId} 存储空间已超配额 (${quotaMb} MB)`,
            "PLUGIN_STORAGE_QUOTA_EXCEEDED",
          );
        }
        await writeAtomicFile(target, serialized);
      },
      remove: async (key: string): Promise<void> => {
        const target = this.filePath(pluginId, key);
        await rm(target, { force: true });
      },
    };
  }

  async purgePlugin(pluginId: string): Promise<void> {
    await rm(this.pluginDir(pluginId), { recursive: true, force: true });
  }
}

/**
 * Merges schema defaults, current saved config, and incoming config patches
 * while validating every key/value strictly against `configSchema`.
 */
export function buildDefaultPluginConfig(schema: PluginConfigField[] = []): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const field of schema) {
    if (field.default !== undefined) {
      defaults[field.key] = field.default;
    }
  }
  return defaults;
}

export function validatePluginConfigPatch(
  schema: PluginConfigField[] = [],
  currentConfig: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const fieldByKey = new Map<string, PluginConfigField>(schema.map((field) => [field.key, field]));
  const merged: Record<string, unknown> = {
    ...buildDefaultPluginConfig(schema),
    ...currentConfig,
  };

  for (const [key, value] of Object.entries(patch)) {
    const field = fieldByKey.get(key);
    if (!field) {
      throw new HttpError(400, `未知插件配置项: ${key}`, "PLUGIN_CONFIG_INVALID");
    }
    if (value === null || value === undefined) {
      if (field.required && field.default === undefined) {
        throw new HttpError(400, `插件配置项 ${key} 不能为空`, "PLUGIN_CONFIG_INVALID");
      }
      if (field.default !== undefined) {
        merged[key] = field.default;
      } else {
        delete merged[key];
      }
      continue;
    }

    switch (field.type) {
      case "string":
        if (typeof value !== "string") {
          throw new HttpError(400, `配置项 ${key} 必须为字符串`, "PLUGIN_CONFIG_INVALID");
        }
        if (field.required && !value.trim()) {
          throw new HttpError(400, `配置项 ${key} 不能为空`, "PLUGIN_CONFIG_INVALID");
        }
        merged[key] = value;
        break;
      case "boolean":
        if (typeof value !== "boolean") {
          throw new HttpError(400, `配置项 ${key} 必须为布尔值`, "PLUGIN_CONFIG_INVALID");
        }
        merged[key] = value;
        break;
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          throw new HttpError(400, `配置项 ${key} 必须为有效数字`, "PLUGIN_CONFIG_INVALID");
        }
        merged[key] = value;
        break;
      case "select": {
        if (typeof value !== "string") {
          throw new HttpError(400, `配置项 ${key} 必须为选项值`, "PLUGIN_CONFIG_INVALID");
        }
        const allowed = field.options?.map((opt) => opt.value) ?? [];
        if (allowed.length && !allowed.includes(value)) {
          throw new HttpError(400, `配置项 ${key} 取值不在允许范围内: ${value}`, "PLUGIN_CONFIG_INVALID");
        }
        merged[key] = value;
        break;
      }
    }
  }

  return merged;
}
