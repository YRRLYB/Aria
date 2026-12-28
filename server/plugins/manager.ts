import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { version as appVersion } from "../../package.json";
import { HttpError } from "../utils/httpError";
import { dataDir as defaultDataDir } from "../utils/paths";
import {
  compareSemver,
  detectPermissionExpansion,
  parsePluginManifest,
  resolvePluginRelativePath,
  sanitizePluginSvg,
  satisfiesAriaEngine,
  type AriaPluginManifest,
} from "./manifest";
import {
  computeDirectoryDigest,
  KillSwitchStore,
  resolveOfficialPublicKeyPem,
  verifyPluginDirectorySignature,
  type KillSwitchState,
} from "./security";
import {
  buildDefaultPluginConfig,
  PluginDataStore,
  PluginSecretStore,
  validatePluginConfigPatch,
  type PluginScopedSecrets,
  type PluginScopedStorage,
} from "./storage";
import { extractZipSafe } from "./zipExtract";
import { isSecretField, publicPluginConfig, savedSecret } from "../../src/lib/pluginConfig";
import { decryptSecret, encryptSecret } from "../utils/secretBox";

const BOOT_CRASH_WINDOW_MS = 10_000;
const BOOT_CRASH_THRESHOLD = 2;

export type PluginLifecycleState = "installed" | "active" | "disabled" | "revoked" | "failed";

export type InstallPluginOptions = {
  allowPermissionExpansion?: boolean;
  allowUnsignedDev?: boolean;
  trustedBundledOfficial?: boolean;
  expected?: { id: string; version: string };
};

type PackageReceipt = {
  origin: "signed" | "bundled" | "development";
  sha256: string;
};

function receiptDigest(fileList: string): string {
  return createHash("sha256").update(fileList).digest("hex");
}

export type InstalledPluginRecord = {
  id: string;
  manifest: AriaPluginManifest;
  enabled: boolean;
  state: PluginLifecycleState;
  currentVersion: string;
  previousVersion: string | null;
  installedAt: number;
  updatedAt: number;
  activatedAt: number | null;
  lastError: string | null;
  crashTimestamps: number[];
  config: Record<string, unknown>;
  unsignedDev?: boolean;
  receipt?: PackageReceipt;
  previousReceipt?: PackageReceipt;
};

export type PluginSummary = InstalledPluginRecord & {
  canRollback: boolean;
  installPath: string;
};

type PluginRegistryFile = {
  version: 1;
  plugins: Record<string, InstalledPluginRecord>;
};

export class PluginPermissionExpansionError extends HttpError {
  readonly addedPermissions: string[];

  constructor(pluginId: string, addedPermissions: string[]) {
    super(
      409,
      `插件 ${pluginId} 请求新增权限（${addedPermissions.join("、")}），需用户确认后方可更新`,
      "PLUGIN_PERMISSION_EXPANSION",
    );
    this.addedPermissions = addedPermissions;
  }
}

export type PluginManagerOptions = {
  dataDir?: string;
  ariaVersion?: string;
  publicKeyPem?: string;
  secretKeyFile?: string;
};

async function readJsonFileIfExists<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(tempPath, filePath);
}

/**
 * Manages `.aria` (standard ZIP) plugin lifecycle: safe ZIP staging, Ed25519 verification,
 * monotonic version anti-downgrade, dual-version atomic rollback, boot-crash
 * watchdog, signed Kill Switch enforcement, and per-plugin isolated storage/secrets.
 */
export class PluginManager {
  readonly dataDir: string;
  readonly pluginsDir: string;
  readonly installedDir: string;
  readonly registryPath: string;
  readonly ariaVersion: string;
  readonly publicKeyPem: string;
  readonly killSwitch: KillSwitchStore;
  readonly secrets: PluginSecretStore;
  readonly storage: PluginDataStore;
  private readonly keyFile: string;

  private registry: PluginRegistryFile = { version: 1, plugins: {} };
  private initialized = false;
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(options: PluginManagerOptions = {}) {
    this.dataDir = path.resolve(options.dataDir ?? defaultDataDir);
    this.pluginsDir = path.join(this.dataDir, "plugins");
    this.installedDir = path.join(this.pluginsDir, "installed");
    this.registryPath = path.join(this.pluginsDir, "registry.json");
    this.ariaVersion = options.ariaVersion ?? appVersion;
    this.publicKeyPem = resolveOfficialPublicKeyPem(options.publicKeyPem);
    this.killSwitch = new KillSwitchStore(this.pluginsDir, { publicKeyPem: this.publicKeyPem });
    this.secrets = new PluginSecretStore(this.dataDir, { keyFile: options.secretKeyFile });
    this.storage = new PluginDataStore(this.dataDir);
    this.keyFile = options.secretKeyFile ?? path.join(this.dataDir, ".secret-key");
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opQueue.catch(() => undefined).then(fn);
    this.opQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await mkdir(this.installedDir, { recursive: true });
    await this.killSwitch.load();
    const saved = await readJsonFileIfExists<Partial<PluginRegistryFile>>(this.registryPath);
    if (saved?.version === 1 && saved.plugins && typeof saved.plugins === "object") {
      const plugins: PluginRegistryFile["plugins"] = {};
      for (const [id, persisted] of Object.entries(saved.plugins)) {
        const { encryptedConfig, ...record } = persisted as InstalledPluginRecord & { encryptedConfig?: string };
        if (encryptedConfig) {
          const credentials = JSON.parse(decryptSecret(encryptedConfig, this.keyFile));
          record.config = { ...record.config, ...credentials };
        }
        plugins[id] = record;
      }
      this.registry = { version: 1, plugins };
    } else {
      this.registry = { version: 1, plugins: {} };
    }
    await this.reconcileKillSwitchState(false);
    this.initialized = true;
  }

  async init(): Promise<void> {
    return this.enqueue(() => this.ensureInitialized());
  }

  private async persistRegistry(): Promise<void> {
    const plugins = Object.fromEntries(Object.entries(this.registry.plugins).map(([id, record]) => {
      const fields = Object.entries(record.config);
      const secrets = fields.filter(([key, value]) => isSecretField(key) && typeof value === "string" && value);
      if (!secrets.length) return [id, record];
      const config = publicPluginConfig(record.config);
      for (const [key] of secrets) delete config[key];
      const encryptedConfig = encryptSecret(JSON.stringify(Object.fromEntries(secrets)), this.keyFile);
      return [id, { ...record, config, encryptedConfig }];
    }));
    await writeJsonAtomic(this.registryPath, { version: 1, plugins });
  }

  private pluginVersionDir(pluginId: string, version: string): string {
    return path.join(this.installedDir, pluginId, version);
  }

  private toSummary(record: InstalledPluginRecord): PluginSummary {
    return {
      ...record,
      manifest: record.manifest,
      crashTimestamps: [...record.crashTimestamps],
      config: publicPluginConfig(record.config),
      canRollback: Boolean(record.previousVersion),
      installPath: this.pluginVersionDir(record.id, record.currentVersion),
    };
  }

  private async reconcileKillSwitchState(alwaysPersist: boolean): Promise<boolean> {
    let changed = false;
    for (const record of Object.values(this.registry.plugins)) {
      const reason = this.killSwitch.getRevocationReason(record.id, record.currentVersion);
      if (reason && (record.state !== "revoked" || record.enabled)) {
        record.state = "revoked";
        record.enabled = false;
        record.lastError = `已被安全吊销: ${reason}`;
        record.updatedAt = Date.now();
        changed = true;
      }
    }
    if (changed || alwaysPersist) {
      await this.persistRegistry();
    }
    return changed;
  }

  private async pruneOldVersions(pluginId: string, keepVersions: Array<string | null>): Promise<void> {
    const keepSet = new Set(keepVersions.filter((v): v is string => Boolean(v)));
    const pluginRoot = path.join(this.installedDir, pluginId);
    const { readdir } = await import("node:fs/promises");
    let entries: string[];
    try {
      entries = await readdir(pluginRoot);
    } catch {
      return;
    }
    for (const name of entries) {
      if (!keepSet.has(name)) {
        await rm(path.join(pluginRoot, name), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 80,
        });
      }
    }
  }

  async listPlugins(): Promise<PluginSummary[]> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      return Object.values(this.registry.plugins)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((record) => this.toSummary(record));
    });
  }

  async getPlugin(pluginId: string): Promise<PluginSummary | null> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      return record ? this.toSummary(record) : null;
    });
  }

  getKillSwitchSummary(): KillSwitchState {
    return this.killSwitch.getSummary();
  }

  async installFromZip(
    zipBuffer: Buffer,
    options: InstallPluginOptions = {},
  ): Promise<PluginSummary> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const stagingDir = path.join(this.pluginsDir, `.staging-${randomUUID()}`);

      try {
        await extractZipSafe(zipBuffer, stagingDir);

        const rawManifest = await readJsonFileIfExists<unknown>(path.join(stagingDir, "aria-plugin.json"));
        if (!rawManifest) {
          throw new HttpError(400, "插件包缺少 aria-plugin.json 清单", "PLUGIN_MANIFEST_MISSING");
        }

        const manifest = parsePluginManifest(rawManifest);
        if (options.expected && (manifest.id !== options.expected.id || manifest.version !== options.expected.version)) {
          throw new HttpError(409, "插件标识或版本与目录不符，请刷新后重试", "PLUGIN_CATALOG_IDENTITY_MISMATCH");
        }

        if (!satisfiesAriaEngine(this.ariaVersion, manifest.engines.aria)) {
          throw new HttpError(
            400,
            `插件 ${manifest.id} 要求 Aria 版本 ${manifest.engines.aria}，当前版本为 ${this.ariaVersion}`,
            "PLUGIN_ENGINE_INCOMPATIBLE",
          );
        }

        const entryPath = resolvePluginRelativePath(stagingDir, manifest.entry);
        const entryStat = await stat(entryPath).catch(() => null);
        if (!entryStat?.isFile()) {
          throw new HttpError(400, `插件入口文件不存在: ${manifest.entry}`, "PLUGIN_ENTRY_MISSING");
        }

        if (manifest.sourceMeta?.iconSvg) {
          const iconPath = resolvePluginRelativePath(stagingDir, manifest.sourceMeta.iconSvg);
          const svgRaw = await readFile(iconPath, "utf8").catch(() => "");
          sanitizePluginSvg(svgRaw);
        }

        let receipt: PackageReceipt;
        if (!options.allowUnsignedDev && !options.trustedBundledOfficial) {
          const sigResult = await verifyPluginDirectorySignature(stagingDir, this.publicKeyPem);
          if (!sigResult.ok) {
            throw new HttpError(
              403,
              `插件 ${manifest.id} 签名校验失败: ${sigResult.reason ?? "无效签名"}`,
              "PLUGIN_SIGNATURE_INVALID",
            );
          }
          receipt = { origin: "signed", sha256: receiptDigest(sigResult.digest) };
        } else {
          receipt = {
            origin: options.allowUnsignedDev ? "development" : "bundled",
            sha256: receiptDigest(await computeDirectoryDigest(stagingDir)),
          };
        }

        const revokedReason = this.killSwitch.getRevocationReason(manifest.id, manifest.version);
        if (revokedReason) {
          throw new HttpError(
            403,
            `插件 ${manifest.id}@${manifest.version} 已被安全吊销: ${revokedReason}`,
            "PLUGIN_REVOKED",
          );
        }

        const existing = this.registry.plugins[manifest.id];
        if (existing) {
          if (compareSemver(manifest.version, existing.currentVersion) <= 0) {
            throw new HttpError(
              409,
              `禁止降级或覆盖同版本安装 (${manifest.version} <= ${existing.currentVersion})`,
              "PLUGIN_DOWNGRADE_BLOCKED",
            );
          }

          const expanded = detectPermissionExpansion(existing.manifest.permissions, manifest.permissions);
          if (expanded.length > 0 && !options.allowPermissionExpansion) {
            throw new PluginPermissionExpansionError(manifest.id, expanded);
          }
        }

        const targetVersionDir = this.pluginVersionDir(manifest.id, manifest.version);
        await rm(targetVersionDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
        await mkdir(path.dirname(targetVersionDir), { recursive: true });
        await rename(stagingDir, targetVersionDir);

        const now = Date.now();
        const previousVersion = existing ? existing.currentVersion : null;
        await this.pruneOldVersions(manifest.id, [manifest.version, previousVersion]);

        const mergedConfig = {
          ...buildDefaultPluginConfig(manifest.configSchema),
          ...(existing?.config ?? {}),
        };

        const enabled = existing ? existing.enabled : true;
        const record: InstalledPluginRecord = {
          id: manifest.id,
          manifest,
          enabled,
          state: enabled ? "installed" : "disabled",
          currentVersion: manifest.version,
          previousVersion,
          receipt,
          previousReceipt: existing?.receipt,
          installedAt: existing?.installedAt ?? now,
          updatedAt: now,
          activatedAt: enabled ? now : null,
          lastError: null,
          crashTimestamps: [],
          config: mergedConfig,
          ...(options.allowUnsignedDev ? { unsignedDev: true } : {}),
        };

        this.registry.plugins[manifest.id] = record;
        await this.persistRegistry();
        return this.toSummary(record);
      } finally {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  private async rollbackInternal(pluginId: string, reason?: string): Promise<PluginSummary> {
    const record = this.registry.plugins[pluginId];
    if (!record) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    if (!record.previousVersion) {
      throw new HttpError(400, `插件 ${pluginId} 没有可回滚的历史版本`, "PLUGIN_ROLLBACK_UNAVAILABLE");
    }

    const prevVersion = record.previousVersion;
    const prevDir = this.pluginVersionDir(pluginId, prevVersion);
    const prevRawManifest = await readJsonFileIfExists<unknown>(path.join(prevDir, "aria-plugin.json"));
    if (!prevRawManifest) {
      throw new HttpError(
        500,
        `插件 ${pluginId} 历史版本 ${prevVersion} 文件缺失，无法回滚`,
        "PLUGIN_ROLLBACK_CORRUPTED",
      );
    }
    const prevManifest = parsePluginManifest(prevRawManifest);
    if (prevManifest.id !== pluginId || prevManifest.version !== prevVersion ||
        !satisfiesAriaEngine(this.ariaVersion, prevManifest.engines.aria) ||
        !(await this.verifyFiles(prevDir, record.previousReceipt))) {
      throw new HttpError(409, "历史版本完整性或兼容性检查未通过，已保留当前版本", "PLUGIN_ROLLBACK_CORRUPTED");
    }

    const revokedReason = this.killSwitch.getRevocationReason(pluginId, prevVersion);
    if (revokedReason) {
      throw new HttpError(
        403,
        `历史版本 ${pluginId}@${prevVersion} 已被安全吊销: ${revokedReason}`,
        "PLUGIN_REVOKED",
      );
    }

    const now = Date.now();
    record.manifest = prevManifest;
    record.currentVersion = prevVersion;
    record.receipt = record.previousReceipt;
    record.previousReceipt = undefined;
    record.unsignedDev = record.receipt?.origin === "development";
    record.previousVersion = null;
    record.crashTimestamps = [];
    record.activatedAt = record.enabled ? now : null;
    record.state = record.enabled ? "installed" : "disabled";
    record.lastError = reason ? `已自动/手动回滚至 ${prevVersion}: ${reason}` : null;
    record.updatedAt = now;

    await this.persistRegistry();
    return this.toSummary(record);
  }

  async rollback(pluginId: string, reason?: string): Promise<PluginSummary> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      return this.rollbackInternal(pluginId, reason);
    });
  }

  private async verifyFiles(directory: string, receipt?: PackageReceipt): Promise<boolean> {
    try {
      if (!receipt || receipt.origin === "signed") {
        const signature = await verifyPluginDirectorySignature(directory, this.publicKeyPem);
        return signature.ok && (!receipt || receipt.sha256 === receiptDigest(signature.digest));
      }
      return receipt.sha256 === receiptDigest(await computeDirectoryDigest(directory));
    } catch {
      return false;
    }
  }

  // Only on worker creation. Keep hashed file reads out of the playback path.
  async verifyForActivation(
    target: { pluginId: string; version: string; entryPath: string; manifest: AriaPluginManifest },
    readBundled: (id: string) => Promise<{ version: string; zipBuffer: Buffer; trustedBundledOfficial: boolean } | null>,
  ): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[target.pluginId];
      if (!record?.enabled || record.state === "failed" || record.state === "revoked" ||
          record.currentVersion !== target.version || record.id !== target.pluginId) {
        throw new HttpError(409, "插件状态已变更，请刷新后重试", "PLUGIN_STATE_CHANGED");
      }
      const dir = this.pluginVersionDir(record.id, record.currentVersion);
      const manifest = parsePluginManifest(await readJsonFileIfExists(path.join(dir, "aria-plugin.json")));
      const mismatch = () => new HttpError(403, "插件文件完整性校验失败，请重新安装", "PLUGIN_INTEGRITY_FAILED");
      if (manifest.id !== record.id || manifest.version !== record.currentVersion ||
          JSON.stringify(manifest) !== JSON.stringify(target.manifest) ||
          resolvePluginRelativePath(dir, manifest.entry) !== target.entryPath) throw mismatch();
      if (await this.verifyFiles(dir, record.receipt)) return;
      if (record.receipt) throw mismatch();

      // Old profiles have no receipt. Only migrate unsigned files if they
      // match the exact archive shipped with this version of the desktop app.
      const bundle = await readBundled(record.id);
      if (!bundle?.trustedBundledOfficial || bundle.version !== record.currentVersion) throw mismatch();
      const staging = path.join(this.pluginsDir, `.verify-${randomUUID()}`);
      try {
        await extractZipSafe(bundle.zipBuffer, staging);
        const receipt: PackageReceipt = { origin: "bundled", sha256: receiptDigest(await computeDirectoryDigest(staging)) };
        if (!(await this.verifyFiles(dir, receipt))) throw mismatch();
        record.receipt = receipt;
        await this.persistRegistry();
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    });
  }

  async reportRuntimeCrash(
    pluginId: string,
    reason: string,
    options: { now?: number; immediate?: boolean } = {},
  ): Promise<{ rolledBack: boolean; activeVersion: string; record: PluginSummary }> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      if (!record) {
        throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
      }

      const now = options.now ?? Date.now();
      const windowStart = now - BOOT_CRASH_WINDOW_MS;
      const recentCrashes = record.crashTimestamps.filter((ts) => ts >= windowStart);
      recentCrashes.push(now);
      record.crashTimestamps = recentCrashes;
      record.lastError = reason;
      record.updatedAt = now;

      const withinBootWindow =
        record.activatedAt !== null && now - record.activatedAt <= BOOT_CRASH_WINDOW_MS;
      const shouldRollback =
        Boolean(record.previousVersion) &&
        (options.immediate || (withinBootWindow && recentCrashes.length >= BOOT_CRASH_THRESHOLD));

      if (shouldRollback) {
        try {
          const rolled = await this.rollbackInternal(pluginId, reason);
          return {
            rolledBack: true,
            activeVersion: rolled.currentVersion,
            record: rolled,
          };
        } catch {
          // Fall through to mark failed if previous version itself was revoked/missing.
        }
      }

      if (recentCrashes.length >= BOOT_CRASH_THRESHOLD || options.immediate) {
        record.state = "failed";
        record.enabled = false;
      }

      await this.persistRegistry();
      return {
        rolledBack: false,
        activeVersion: record.currentVersion,
        record: this.toSummary(record),
      };
    });
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<PluginSummary> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      if (!record) {
        throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
      }

      if (enabled) {
        const revokedReason = this.killSwitch.getRevocationReason(pluginId, record.currentVersion);
        if (revokedReason) {
          throw new HttpError(
            403,
            `插件 ${pluginId}@${record.currentVersion} 已被安全吊销: ${revokedReason}`,
            "PLUGIN_REVOKED",
          );
        }
      }

      const now = Date.now();
      record.enabled = enabled;
      record.state = enabled ? "installed" : "disabled";
      record.activatedAt = enabled ? now : null;
      if (enabled) {
        record.crashTimestamps = [];
        record.lastError = null;
      }
      record.updatedAt = now;
      await this.persistRegistry();
      return this.toSummary(record);
    });
  }

  async getPluginConfig(pluginId: string): Promise<Record<string, unknown>> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      if (!record) {
        throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
      }
      return {
        ...buildDefaultPluginConfig(record.manifest.configSchema),
        ...record.config,
      };
    });
  }

  async updatePluginConfig(
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<PluginSummary> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      if (!record) {
        throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
      }
      const updates = Object.fromEntries(Object.entries(patch).filter(
        ([key, value]) => !(isSecretField(key) && value === savedSecret),
      ));
      const config = validatePluginConfigPatch(
        record.manifest.configSchema,
        record.config,
        updates,
      );
      const updated = { ...record, config, updatedAt: Date.now() };
      this.registry.plugins[pluginId] = updated;
      try {
        await this.persistRegistry();
        return this.toSummary(updated);
      } catch (error) {
        this.registry.plugins[pluginId] = record;
        throw error;
      }
    });
  }

  async applyKillSwitch(
    payload: unknown,
  ): Promise<{ updated: boolean; state: KillSwitchState; revokedPlugins: string[] }> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const applied = await this.killSwitch.applyPayload(payload);
      const revokedPlugins: string[] = [];
      let changed = false;

      for (const record of Object.values(this.registry.plugins)) {
        const reason = this.killSwitch.getRevocationReason(record.id, record.currentVersion);
        if (reason) {
          revokedPlugins.push(record.id);
          if (record.state !== "revoked" || record.enabled) {
            record.state = "revoked";
            record.enabled = false;
            record.lastError = `已被安全吊销: ${reason}`;
            record.updatedAt = Date.now();
            changed = true;
          }
        }
      }

      if (changed) {
        await this.persistRegistry();
      }
      return { ...applied, revokedPlugins };
    });
  }

  async uninstall(pluginId: string): Promise<{ removed: boolean }> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.plugins[pluginId];
      if (!record) {
        throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
      }
      delete this.registry.plugins[pluginId];
      await this.persistRegistry();
      await rm(path.join(this.installedDir, pluginId), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 80,
      });
      await this.storage.purgePlugin(pluginId);
      await this.secrets.purgePlugin(pluginId);
      return { removed: true };
    });
  }

  async getSecretsForPlugin(pluginId: string): Promise<PluginScopedSecrets> {
    await this.init();
    const record = this.registry.plugins[pluginId];
    if (!record) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    if (!record.manifest.permissions.secrets) {
      throw new HttpError(403, `插件 ${pluginId} 未声明 secrets 权限`, "PLUGIN_PERMISSION_DENIED");
    }
    return this.secrets.forPlugin(pluginId);
  }

  async getStorageForPlugin(pluginId: string): Promise<PluginScopedStorage> {
    await this.init();
    const record = this.registry.plugins[pluginId];
    if (!record) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    return this.storage.forPlugin(pluginId, record.manifest.permissions.storageQuotaMb);
  }
}

let defaultManager: PluginManager | null = null;

export function getDefaultPluginManager(): PluginManager {
  if (!defaultManager) {
    defaultManager = new PluginManager();
  }
  return defaultManager;
}
