import type { BuiltinSourceId, MusicSource, SourceId, SourceManifest } from "./contract";
import { isBuiltinSourceId, isCircuitBreakerErrorCode, isPluginSourceId, SourceError } from "./contract";
import { neteaseManifest } from "./netease/manifest";
import { qqManifest } from "./qq/manifest";
import { bilibiliManifest } from "./bilibili/manifest";
import { youtubeManifest } from "./youtube/manifest";
import { subsonicManifest } from "./subsonic/manifest";
import { webdavManifest } from "./webdav/manifest";
import { readStore, updateStore } from "../store";
import type { AppStore } from "../types";

/**
 * Built-in source registry. Manifests are plain data imported at startup;
 * source implementations load through dynamic import on first use, so an
 * unused source's client never runs and issues no requests.
 */
const BUILTIN_MANIFESTS: Partial<Record<BuiltinSourceId, SourceManifest>> = {
  netease: neteaseManifest,
  qq: qqManifest,
  bilibili: bilibiliManifest,
  youtube: youtubeManifest,
  subsonic: subsonicManifest,
  webdav: webdavManifest,
};

const BUILTIN_LOADERS: Partial<Record<BuiltinSourceId, () => Promise<MusicSource>>> = {
  netease: () => import("./netease/source").then((module) => module.neteaseSource),
  qq: () => import("./qq/source").then((module) => module.qqSource),
  bilibili: () => import("./bilibili/source").then((module) => module.bilibiliSource),
  youtube: () => import("./youtube/source").then((module) => module.youtubeSource),
  subsonic: () => import("./subsonic/source").then((module) => module.subsonicSource),
  webdav: () => import("./webdav/source").then((module) => module.webdavSource),
};

const COMMERCIAL_BUILTIN_IDS = new Set<BuiltinSourceId>(["netease", "qq", "bilibili", "youtube"]);

const manifests: Partial<Record<SourceId, SourceManifest>> = { ...BUILTIN_MANIFESTS };
const loaders: Partial<Record<SourceId, () => Promise<MusicSource>>> = { ...BUILTIN_LOADERS };
const officialOverrides = new Set<BuiltinSourceId>();

export function isPureCoreMode(): boolean {
  const flag = process.env.ARIA_PURE_CORE?.trim().toLowerCase();
  if (flag === "0" || flag === "false") return false;
  if (flag === "1" || flag === "true") return true;
  return !process.env.VITEST;
}

export function isSourceAvailable(id: string): boolean {
  return isActiveSourceId(id);
}

export async function isSourceActiveAndEnabled(id: string): Promise<boolean> {
  if (!isActiveSourceId(id)) return false;
  const enabledMap = await readSourceEnabledMap();
  return enabledMap[id] !== false;
}

function isActiveSourceId(id: string): id is SourceId {
  if (!Object.prototype.hasOwnProperty.call(loaders, id)) return false;
  if (
    isPureCoreMode() &&
    COMMERCIAL_BUILTIN_IDS.has(id as BuiltinSourceId) &&
    !officialOverrides.has(id as BuiltinSourceId)
  ) {
    return false;
  }
  return true;
}

const instances = new Map<SourceId, MusicSource>();

/**
 * Circuit breaker state. A source that keeps failing upstream is taken out of
 * rotation for a short window instead of letting every keystroke in the search
 * box hit a broken provider again (`multi-source-impl` §5).
 */
const FAILURE_THRESHOLD = 3;
const FAILURE_WINDOW_MS = 60_000;
const OPEN_MS = 30_000;
type CircuitState = { failures: number[]; openUntil: number };
const circuits = new Map<SourceId, CircuitState>();

const enabledCacheTtl = 5_000;
let enabledCache: { expiresAt: number; value: Record<string, boolean> } | null = null;

export type SourceRuntimeState = {
  manifest: SourceManifest;
  enabled: boolean;
  /** ms timestamp until which the source is skipped after repeated failures. */
  unavailableUntil: number | null;
};

export function getBuiltinSourceManifest(id: BuiltinSourceId): SourceManifest | undefined {
  return BUILTIN_MANIFESTS[id];
}

export function clearSourceEnabledCache(): void {
  enabledCache = null;
}

export function getSourceManifest(id: string): SourceManifest | undefined {
  return isActiveSourceId(id) ? manifests[id] : undefined;
}

export function listSourceManifests(): SourceManifest[] {
  return Object.keys(loaders)
    .filter(isActiveSourceId)
    .sort()
    .map((id) => manifests[id])
    .filter((manifest): manifest is SourceManifest => Boolean(manifest));
}

/** Enabled flags persisted in the store; defaults to enabled when unset. */
export async function readSourceEnabledMap(): Promise<Record<string, boolean>> {
  if (enabledCache && enabledCache.expiresAt > Date.now()) return enabledCache.value;
  const store = await readStore().catch(() => null);
  const stored = (store as AppStore | null)?.sources ?? {};
  const value: Record<string, boolean> = {};
  for (const id of Object.keys(loaders).filter(isActiveSourceId)) {
    value[id] = stored[id]?.enabled !== false;
  }
  enabledCache = { expiresAt: Date.now() + enabledCacheTtl, value };
  return value;
}

export async function setSourceEnabled(id: string, enabled: boolean) {
  if (!isRegisteredSource(id)) {
    throw new SourceError("UNAVAILABLE", `未知的播放源: ${id}`);
  }
  await updateStore((store) => ({
    ...store,
    sources: {
      ...(store.sources ?? {}),
      [id]: { ...(store.sources?.[id] ?? {}), enabled },
    },
  }));
  enabledCache = null;
  if (enabled) circuits.delete(id as SourceId);
  return listSourceStates();
}

export async function listSourceStates(): Promise<SourceRuntimeState[]> {
  const enabled = await readSourceEnabledMap();
  return listSourceManifests().map((manifest) => {
    const circuit = circuits.get(manifest.id);
    return {
      manifest,
      enabled: enabled[manifest.id] !== false,
      unavailableUntil: circuit && circuit.openUntil > Date.now() ? circuit.openUntil : null,
    };
  });
}

export async function getSource(id: string): Promise<MusicSource> {
  const sourceId = (isRegisteredSource(id) ? id : null) as SourceId | null;
  if (!sourceId || !loaders[sourceId]) {
    throw new SourceError("UNAVAILABLE", `未知的播放源: ${id}`);
  }
  const enabled = await readSourceEnabledMap();
  if (enabled[sourceId] === false) {
    throw new SourceError("UNAVAILABLE", `${id} 播放源已停用`, { source: sourceId });
  }
  const circuit = circuits.get(sourceId);
  if (circuit && circuit.openUntil > Date.now()) {
    throw new SourceError("UNAVAILABLE", `${id} 播放源暂时不可用，请稍后重试`, {
      source: sourceId,
      retryAfterMs: circuit.openUntil - Date.now(),
    });
  }
  let source = instances.get(sourceId);
  if (!source) {
    source = withCircuitBreaker(sourceId, await loaders[sourceId]!());
    instances.set(sourceId, source);
  }
  return source;
}

export function resetSourceCircuit(id?: string) {
  if (id) circuits.delete(id as SourceId);
  else circuits.clear();
}

/**
 * Wraps every method so upstream failures are counted, while user-facing
 * "this track needs a membership" answers are not — those are valid results,
 * not a broken source.
 */
function withCircuitBreaker(sourceId: SourceId, source: MusicSource): MusicSource {
  const wrap = (value: unknown) => {
    if (typeof value !== "function") return value;
    const original = value as (...args: unknown[]) => Promise<unknown>;
    return async (...args: unknown[]) => {
      try {
        const result = await original.apply(source, args);
        recordSuccess(sourceId);
        return result;
      } catch (error) {
        if (error instanceof SourceError) {
          if (isCircuitBreakerErrorCode(error.code)) recordFailure(sourceId);
        } else {
          recordFailure(sourceId);
        }
        throw error;
      }
    };
  };
  return new Proxy(source, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (property === "manifest" || property === "reportPlayback" || property === "getRecentPlays") return value;
      return wrap(value);
    },
  }) as MusicSource;
}

function recordSuccess(sourceId: SourceId) {
  const circuit = circuits.get(sourceId);
  if (!circuit) return;
  circuit.failures = [];
  circuit.openUntil = 0;
}

function recordFailure(sourceId: SourceId) {
  const now = Date.now();
  const circuit = circuits.get(sourceId) ?? { failures: [], openUntil: 0 };
  circuit.failures = circuit.failures.filter((at) => now - at < FAILURE_WINDOW_MS);
  circuit.failures.push(now);
  if (circuit.failures.length >= FAILURE_THRESHOLD) {
    circuit.openUntil = now + OPEN_MS;
    circuit.failures = [];
  }
  circuits.set(sourceId, circuit);
}

function isRegisteredSource(id: string): id is SourceId {
  return isActiveSourceId(id);
}

/**
 * Replaces a built-in source implementation with an Ed25519-verified official
 * `.aria` worker at runtime (also enables that source in Pure Core mode).
 */
export function registerOfficialSourceOverride(
  sourceId: BuiltinSourceId,
  manifest: SourceManifest,
  loader: () => Promise<MusicSource>,
): void {
  if (!isBuiltinSourceId(sourceId) || manifest.id !== sourceId) {
    throw new SourceError("INVALID_CONFIG", `非法官方热更新覆盖目标: ${sourceId}`);
  }
  manifests[sourceId] = manifest;
  loaders[sourceId] = loader;
  officialOverrides.add(sourceId);
  instances.delete(sourceId);
  circuits.delete(sourceId);
  enabledCache = null;
}

/**
 * Restores the built-in implementation for `sourceId` when an official plugin
 * override is disabled, rolled back, revoked, or uninstalled.
 */
export function clearOfficialSourceOverride(sourceId: BuiltinSourceId): boolean {
  if (!officialOverrides.has(sourceId)) return false;
  const builtinManifest = BUILTIN_MANIFESTS[sourceId];
  const builtinLoader = BUILTIN_LOADERS[sourceId];
  if (builtinManifest && builtinLoader) {
    manifests[sourceId] = builtinManifest;
    loaders[sourceId] = builtinLoader;
  }
  officialOverrides.delete(sourceId);
  instances.delete(sourceId);
  circuits.delete(sourceId);
  enabledCache = null;
  return true;
}

export function isOfficialSourceOverridden(sourceId: BuiltinSourceId): boolean {
  return officialOverrides.has(sourceId);
}

/**
 * Registers a runtime-loaded plugin source (`plugin:<shortId>`). Built-in
 * sources cannot be replaced or unregistered through this API.
 */
export function registerDynamicSource(
  manifest: SourceManifest,
  loader: () => Promise<MusicSource>,
  options: { replace?: boolean } = {},
): void {
  if (!isPluginSourceId(manifest.id) || isBuiltinSourceId(manifest.id)) {
    throw new SourceError("INVALID_CONFIG", `非法动态插件播放源 ID: ${manifest.id}`);
  }
  if (Object.prototype.hasOwnProperty.call(loaders, manifest.id) && !options.replace) {
    throw new SourceError("INVALID_CONFIG", `动态插件播放源已存在: ${manifest.id}`);
  }
  manifests[manifest.id] = manifest;
  loaders[manifest.id] = loader;
  instances.delete(manifest.id);
  circuits.delete(manifest.id);
  enabledCache = null;
}

/**
 * Unregisters a previously registered dynamic plugin source (`plugin:<shortId>`).
 */
export function unregisterDynamicSource(id: string): boolean {
  if (!isPluginSourceId(id)) return false;
  if (!Object.prototype.hasOwnProperty.call(loaders, id)) return false;
  const sourceId = id as SourceId;
  delete manifests[sourceId];
  delete loaders[sourceId];
  instances.delete(sourceId);
  circuits.delete(sourceId);
  enabledCache = null;
  return true;
}
