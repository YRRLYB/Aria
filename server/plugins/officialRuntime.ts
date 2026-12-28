import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { SourceId } from "../sources/contract";
import { SourceError } from "../sources/contract";
import { readStore, updateStore } from "../store";
import type { StoredYoutubeOauth } from "../types";
import { HttpError } from "../utils/httpError";
import { readResponseBuffer } from "../utils/responseBuffer";
import { fetchWithPolicy } from "../utils/publicHttp";
import type { PluginManager } from "./manager";
import type { AriaPluginManifest } from "./manifest";
import {
  deserializePluginError,
  isHostAllowedByNetworkPermissions,
  serializeUnknownError,
  type HostContextOp,
  type HostToWorkerMessage,
  type SerializedHttpResponse,
  type SerializedPluginError,
  type WorkerCapabilities,
  type WorkerToHostMessage,
} from "./workerProtocol";

const DEFAULT_RPC_TIMEOUT_MS = 35_000;
const DEFAULT_BOOT_TIMEOUT_MS = 10_000;
const DEFAULT_IDLE_TIMEOUT_MS = 3 * 60_000;
const DEFAULT_REAP_INTERVAL_MS = 30_000;
const MAX_HOST_HTTP_BYTES = 10 * 1024 * 1024;
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 48,
  maxYoungGenerationSizeMb: 8,
  codeRangeSizeMb: 16,
};

function resolveHostNodeModulesDir(): string | null {
  const candidates: string[] = [];
  if (process.env.ARIA_HOST_NODE_MODULES?.trim()) {
    candidates.push(process.env.ARIA_HOST_NODE_MODULES.trim());
  }
  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === "string" && resourcesPath) {
    candidates.push(
      path.join(resourcesPath, "app.asar.unpacked", "dist-server", "node_modules"),
    );
  }
  if (typeof __dirname === "string" && __dirname) {
    candidates.push(path.join(__dirname, "node_modules"));
    candidates.push(path.resolve(__dirname, "..", "node_modules"));
    candidates.push(path.resolve(__dirname, "..", "..", "node_modules"));
  }
  candidates.push(path.join(process.cwd(), "node_modules"));

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "NeteaseCloudMusicApi"))) {
      return dir;
    }
  }
  return null;
}

/**
 * Self-contained worker bootstrap executed with `{ eval: true }` so worker
 * spawning is immune to tsx/vitest/esbuild single-bundle path quirks.
 */
const OFFICIAL_WORKER_BOOTSTRAP_SCRIPT = `
"use strict";
const { parentPort, workerData } = require("node:worker_threads");
const { pathToFileURL } = require("node:url");

if (!parentPort) {
  throw new Error("OfficialRuntime worker missing parentPort");
}

let hostReqSeq = 0;
const pendingHostReqs = new Map();
let contributions = null;

function serializeErr(err) {
  if (!err || typeof err !== "object") {
    return { message: String(err) };
  }
  return {
    message: typeof err.message === "string" ? err.message : String(err),
    ...(typeof err.code === "string" ? { code: err.code } : {}),
    ...(typeof err.retryAfterMs === "number" ? { retryAfterMs: err.retryAfterMs } : {}),
    ...(typeof err.status === "number" ? { status: err.status } : {}),
  };
}

function callHost(op, args) {
  const id = "h" + (++hostReqSeq);
  return new Promise((resolve, reject) => {
    pendingHostReqs.set(id, { resolve, reject });
    parentPort.postMessage({ kind: "host_req", id, op, args });
  });
}

function normalizeHeadersInit(headersInit) {
  const out = {};
  if (!headersInit) return out;
  if (typeof Headers !== "undefined" && headersInit instanceof Headers) {
    headersInit.forEach((v, k) => { out[k] = v; });
    return out;
  }
  if (Array.isArray(headersInit)) {
    for (const [k, v] of headersInit) out[String(k)] = String(v);
    return out;
  }
  for (const [k, v] of Object.entries(headersInit)) {
    if (v !== undefined) out[k] = String(v);
  }
  return out;
}

function buildContext() {
  return {
    pluginId: workerData.pluginId,
    ariaVersion: workerData.ariaVersion,
    secrets: {
      get: (key) => callHost("secrets.get", [key]),
      set: (key, value) => callHost("secrets.set", [key, value]),
      delete: (key) => callHost("secrets.delete", [key]),
    },
    storage: {
      getJson: (key) => callHost("storage.getJson", [key]),
      setJson: (key, value) => callHost("storage.setJson", [key, value]),
      remove: (key) => callHost("storage.remove", [key]),
    },
    getConfig: () => callHost("config.get", []),
    host: {
      getYoutubeProxy: () => callHost("host.proxy.getYoutube", []),
      resolveYoutubeProxyRelay: (uri) => callHost("host.proxy.resolveRelay", [uri]),
      getSourceAuth: () => callHost("host.store.getSourceAuth", []),
      setSourceAuth: (patch) => callHost("host.store.setSourceAuth", [patch]),
    },
    http: {
      fetch: async (url, init = {}) => {
        const serialized = {
          method: init && init.method ? String(init.method) : "GET",
          headers: normalizeHeadersInit(init && init.headers),
          ...(typeof init?.body === "string" ? { body: init.body } : {}),
          ...(typeof init?.timeoutMs === "number" ? { timeoutMs: init.timeoutMs } : {}),
        };
        const resPayload = await callHost("http.fetch", [String(url), serialized]);
        const noBodyStatus = resPayload.status === 101 || resPayload.status === 204 || resPayload.status === 205 || resPayload.status === 304;
        const body = noBodyStatus || !resPayload.bodyBase64
          ? null
          : Buffer.from(resPayload.bodyBase64, "base64");
        return new Response(body, {
          status: resPayload.status,
          statusText: resPayload.statusText,
          headers: resPayload.headers,
        });
      },
    },
  };
}

function collectCapabilities(contrib) {
  const sourceObj = contrib && contrib.source && typeof contrib.source === "object" ? contrib.source : null;
  const sourceMethods = sourceObj
    ? Object.keys(sourceObj).filter((key) => typeof sourceObj[key] === "function")
    : [];
  return {
    hasSource: Boolean(sourceObj),
    hasStreamResolver: Boolean(contrib && contrib.streamResolver && typeof contrib.streamResolver.resolve === "function"),
    hasLyricsProvider: Boolean(contrib && contrib.lyricsProvider),
    hasLyricsProcessor: Boolean(contrib && contrib.lyricsProcessor),
    hasMetadataScraper: Boolean(contrib && contrib.metadataScraper),
    hasHttpIntegration: Boolean(contrib && contrib.httpIntegration),
    hasUiTheme: Boolean(contrib && contrib.uiTheme && typeof contrib.uiTheme.getStylesheet === "function"),
    sourceMethods,
  };
}

async function invokeContribution(method, args) {
  if (!contributions || typeof contributions !== "object") {
    const err = new Error("Plugin not initialized");
    err.code = "UPSTREAM_ERROR";
    throw err;
  }
  if (method === "__dispose") {
    if (typeof contributions.dispose === "function") {
      await contributions.dispose();
    }
    return { ok: true };
  }
  const dot = method.indexOf(".");
  if (dot <= 0) {
    const err = new Error("Unsupported RPC method: " + method);
    err.code = "UNSUPPORTED";
    throw err;
  }
  const domain = method.slice(0, dot);
  const fnName = method.slice(dot + 1);
  const target = contributions[domain];
  if (!target || typeof target[fnName] !== "function") {
    const err = new Error("Plugin does not implement " + method);
    err.code = "UNSUPPORTED";
    throw err;
  }
  return await target[fnName](...(Array.isArray(args) ? args : []));
}

parentPort.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.kind === "host_res") {
    const pending = pendingHostReqs.get(msg.id);
    if (!pending) return;
    pendingHostReqs.delete(msg.id);
    if (msg.ok) {
      pending.resolve(msg.result);
    } else {
      const err = new Error(msg.error && msg.error.message ? msg.error.message : "Host RPC failed");
      if (msg.error && msg.error.code) err.code = msg.error.code;
      if (msg.error && typeof msg.error.status === "number") err.status = msg.error.status;
      pending.reject(err);
    }
    return;
  }

  if (msg.kind === "rpc_req") {
    try {
      const result = await invokeContribution(msg.method, msg.args);
      parentPort.postMessage({ kind: "rpc_res", id: msg.id, ok: true, result });
      if (msg.method === "__dispose") {
        parentPort.close();
      }
    } catch (err) {
      parentPort.postMessage({ kind: "rpc_res", id: msg.id, ok: false, error: serializeErr(err) });
    }
  }
});

(async () => {
  try {
    const loaded = await import(pathToFileURL(workerData.entryPath).href);
    const factory = typeof loaded.default === "function"
      ? loaded.default
      : typeof loaded.activate === "function"
        ? loaded.activate
        : null;
    const ctx = buildContext();
    contributions = factory
      ? await factory(ctx)
      : (loaded.default && typeof loaded.default === "object" ? loaded.default : loaded);
    parentPort.postMessage({ kind: "ready", capabilities: collectCapabilities(contributions) });
  } catch (err) {
    parentPort.postMessage({ kind: "init_error", error: serializeErr(err) });
  }
})();
`;

export type WorkerTarget = {
  pluginId: string;
  version: string;
  entryPath: string;
  manifest: AriaPluginManifest;
};

type PendingRpc = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  sourceId?: SourceId;
  abortCleanup?: () => void;
};

type WorkerSlot = {
  pluginId: string;
  version: string;
  entryPath: string;
  manifest: AriaPluginManifest;
  worker: Worker;
  capabilities: WorkerCapabilities | null;
  readyPromise: Promise<WorkerCapabilities>;
  rejectReady: (error: Error) => void;
  abort: AbortController;
  lastUsedAt: number;
  pinnedActive: boolean;
  pendingRpcs: Map<string, PendingRpc>;
  terminating: boolean;
};

export type ActiveWorkerInfo = {
  pluginId: string;
  version: string;
  pinnedActive: boolean;
  lastUsedAt: number;
  capabilities: WorkerCapabilities | null;
  pendingCalls: number;
};

export type OfficialRuntimeOptions = {
  beforeStart?: (target: WorkerTarget) => Promise<void>;
  rpcTimeoutMs?: number;
  bootTimeoutMs?: number;
  idleTimeoutMs?: number;
  reapIntervalMs?: number;
  httpFetcher?: typeof fetch;
  onWorkerCrash?: (pluginId: string, reason: string) => void | Promise<void>;
};

export class OfficialRuntime {
  private readonly beforeStart?: OfficialRuntimeOptions["beforeStart"];
  private readonly slots = new Map<string, WorkerSlot>();
  private readonly rpcTimeoutMs: number;
  private readonly bootTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly httpFetcher: typeof fetch;
  private readonly onWorkerCrash?: (pluginId: string, reason: string) => void | Promise<void>;
  private readonly reapTimer: ReturnType<typeof setInterval> | null;

  constructor(
    private readonly manager: PluginManager,
    options: OfficialRuntimeOptions = {},
  ) {
    this.beforeStart = options.beforeStart;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.bootTimeoutMs = options.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.httpFetcher = options.httpFetcher ?? fetch;
    this.onWorkerCrash = options.onWorkerCrash;

    const reapMs = options.reapIntervalMs ?? DEFAULT_REAP_INTERVAL_MS;
    if (reapMs > 0) {
      this.reapTimer = setInterval(() => {
        void this.reapIdleWorkers();
      }, reapMs);
      this.reapTimer.unref?.();
    } else {
      this.reapTimer = null;
    }
  }

  private async handleHostRequest(
    slot: WorkerSlot,
    op: HostContextOp,
    args: unknown[],
  ): Promise<unknown> {
    const pluginId = slot.pluginId;
    const perms = slot.manifest.permissions;

    switch (op) {
      case "secrets.get": {
        if (!perms.secrets) {
          throw new HttpError(403, `插件 ${pluginId} 未声明 secrets 权限`, "PLUGIN_PERMISSION_DENIED");
        }
        return this.manager.secrets.forPlugin(pluginId).get(String(args[0] ?? ""));
      }
      case "secrets.set": {
        if (!perms.secrets) {
          throw new HttpError(403, `插件 ${pluginId} 未声明 secrets 权限`, "PLUGIN_PERMISSION_DENIED");
        }
        await this.manager.secrets
          .forPlugin(pluginId)
          .set(String(args[0] ?? ""), String(args[1] ?? ""));
        return true;
      }
      case "secrets.delete": {
        if (!perms.secrets) {
          throw new HttpError(403, `插件 ${pluginId} 未声明 secrets 权限`, "PLUGIN_PERMISSION_DENIED");
        }
        await this.manager.secrets.forPlugin(pluginId).delete(String(args[0] ?? ""));
        return true;
      }
      case "storage.getJson": {
        return this.manager.storage
          .forPlugin(pluginId, perms.storageQuotaMb)
          .getJson(String(args[0] ?? ""));
      }
      case "storage.setJson": {
        await this.manager.storage
          .forPlugin(pluginId, perms.storageQuotaMb)
          .setJson(String(args[0] ?? ""), args[1]);
        return true;
      }
      case "storage.remove": {
        await this.manager.storage
          .forPlugin(pluginId, perms.storageQuotaMb)
          .remove(String(args[0] ?? ""));
        return true;
      }
      case "config.get": {
        return this.manager.getPluginConfig(pluginId);
      }
      case "host.proxy.getYoutube": {
        if (slot.manifest.runtime !== "official-worker" || pluginId !== "aria.source.youtube") {
          throw new HttpError(403, `插件 ${pluginId} 无权读取 YouTube 代理配置`, "PLUGIN_HOST_OP_FORBIDDEN");
        }
        const store = await readStore();
        return store.youtubeProxy ?? null;
      }
      case "host.proxy.resolveRelay": {
        if (slot.manifest.runtime !== "official-worker" || pluginId !== "aria.source.youtube") {
          throw new HttpError(403, `插件 ${pluginId} 无权解析本地代理中继`, "PLUGIN_HOST_OP_FORBIDDEN");
        }
        const rawUri = String(args[0] ?? "").trim();
        if (!rawUri) return null;
        const relayFn = (
          globalThis as { __ariaEnsureYoutubeProxyRelay?: (uri: string) => Promise<string | null> }
        ).__ariaEnsureYoutubeProxyRelay;
        if (typeof relayFn !== "function") return null;
        return (await relayFn(rawUri)) ?? null;
      }
      case "host.store.getSourceAuth": {
        if (slot.manifest.runtime !== "official-worker" || !perms.secrets) {
          throw new HttpError(403, `插件 ${pluginId} 无权访问宿主凭据存储`, "PLUGIN_HOST_OP_FORBIDDEN");
        }
        const store = await readStore();
        if (pluginId === "aria.source.youtube") {
          return {
            youtubeCookie: store.youtubeCookie ?? null,
            youtubeOauth: store.youtubeOauth ?? null,
          };
        }
        if (pluginId === "aria.source.qq") {
          return { qqCookie: store.qqCookie ?? null };
        }
        if (pluginId === "aria.source.bilibili") {
          return { bilibiliCookie: store.bilibiliCookie ?? null };
        }
        return {};
      }
      case "host.store.setSourceAuth": {
        if (slot.manifest.runtime !== "official-worker" || !perms.secrets) {
          throw new HttpError(403, `插件 ${pluginId} 无权写入宿主凭据存储`, "PLUGIN_HOST_OP_FORBIDDEN");
        }
        const patch = (args[0] && typeof args[0] === "object" ? args[0] : {}) as Record<string, unknown>;
        await updateStore((store) => {
          if (pluginId === "aria.source.youtube") {
            return {
              ...store,
              ...("youtubeCookie" in patch
                ? {
                    youtubeCookie:
                      typeof patch.youtubeCookie === "string" && patch.youtubeCookie.trim()
                        ? patch.youtubeCookie.trim()
                        : null,
                  }
                : {}),
              ...("youtubeOauth" in patch
                ? { youtubeOauth: (patch.youtubeOauth as StoredYoutubeOauth | null | undefined) ?? null }
                : {}),
            };
          }
          if (pluginId === "aria.source.qq" && "qqCookie" in patch) {
            return {
              ...store,
              qqCookie:
                typeof patch.qqCookie === "string" && patch.qqCookie.trim() ? patch.qqCookie.trim() : null,
            };
          }
          if (pluginId === "aria.source.bilibili" && "bilibiliCookie" in patch) {
            return {
              ...store,
              bilibiliCookie:
                typeof patch.bilibiliCookie === "string" && patch.bilibiliCookie.trim()
                  ? patch.bilibiliCookie.trim()
                  : null,
            };
          }
          return store;
        });
        return true;
      }
      case "http.fetch": {
        const url = String(args[0] ?? "");
        if (!isHostAllowedByNetworkPermissions(url, perms.network)) {
          throw new HttpError(
            403,
            `插件 ${pluginId} 无权访问未声明域名: ${url}`,
            "PLUGIN_NETWORK_DENIED",
          );
        }
        const init = (args[1] ?? {}) as {
          method?: string;
          headers?: Record<string, string>;
          body?: string;
          timeoutMs?: number;
        };
        const timeoutMs = Math.min(30_000, Math.max(500, init.timeoutMs ?? 10_000));
        const res = await fetchWithPolicy(url, {
          method: init.method ?? "GET",
          headers: init.headers,
          body: init.body,
          signal: AbortSignal.any([slot.abort.signal, AbortSignal.timeout(timeoutMs)]),
        }, {
          fetcher: this.httpFetcher,
          allowLocal: true,
          checkUrl: next => {
            if (!isHostAllowedByNetworkPermissions(next, perms.network)) {
              throw new HttpError(403, "插件未声明该域名", "PLUGIN_NETWORK_DENIED");
            }
          },
        });
        const buf = await readResponseBuffer(res, MAX_HOST_HTTP_BYTES, () =>
          new HttpError(413, "插件 HTTP 响应体超过 10MB 限制", "PLUGIN_HTTP_TOO_LARGE"));
        const headers: Array<[string, string]> = [];
        res.headers.forEach((value, key) => {
          headers.push([key, value]);
        });
        const payload: SerializedHttpResponse = {
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          url: res.url || url,
          headers,
          bodyBase64: buf.toString("base64"),
        };
        return payload;
      }
      default:
        throw new HttpError(400, `未知宿主能力调用: ${String(op)}`, "PLUGIN_HOST_OP_UNKNOWN");
    }
  }

  private async ensureSlot(target: WorkerTarget): Promise<WorkerSlot> {
    const existing = this.slots.get(target.pluginId);
    if (existing && !existing.terminating) {
      if (existing.version === target.version && existing.entryPath === target.entryPath) {
        existing.lastUsedAt = Date.now();
        await existing.readyPromise;
        return existing;
      }
      await this.terminateWorker(target.pluginId);
    }

    if (this.beforeStart) {
      await this.beforeStart(target);
      // A concurrent caller can have started the same worker while the
      // integrity check was reading its files.
      if (this.slots.has(target.pluginId)) return this.ensureSlot(target);
    }
    const env: NodeJS.ProcessEnv = { ARIA_DATA_DIR: this.manager.dataDir };
    for (const key of ["TEMP", "TMP", "TMPDIR", "SystemRoot", "LANG", "TZ"]) {
      if (process.env[key] !== undefined) env[key] = process.env[key];
    }
    if (target.pluginId === "aria.source.netease") {
      const modules = resolveHostNodeModulesDir();
      if (modules) env.ARIA_HOST_NODE_MODULES = modules;
      if (process.env.ARIA_NETEASE_REAL_IP) env.ARIA_NETEASE_REAL_IP = process.env.ARIA_NETEASE_REAL_IP;
      // This first-party source still reads the host profile for legacy
      // playlist and Listen Together functions.
      if (process.env.ARIA_SECRET_KEY) env.ARIA_SECRET_KEY = process.env.ARIA_SECRET_KEY;
    }
    const worker = new Worker(OFFICIAL_WORKER_BOOTSTRAP_SCRIPT, {
      eval: true,
      resourceLimits: WORKER_RESOURCE_LIMITS,
      env,
      workerData: {
        pluginId: target.pluginId,
        version: target.version,
        ariaVersion: this.manager.ariaVersion,
        entryPath: target.entryPath,
      },
    });

    let resolveReady!: (caps: WorkerCapabilities) => void;
    let rejectReady!: (err: Error) => void;
    const readyPromise = new Promise<WorkerCapabilities>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Prevent unhandled rejection warnings if boot fails before caller awaits.
    readyPromise.catch(() => undefined);

    const slot: WorkerSlot = {
      pluginId: target.pluginId,
      version: target.version,
      entryPath: target.entryPath,
      manifest: target.manifest,
      worker,
      capabilities: null,
      readyPromise,
      rejectReady,
      abort: new AbortController(),
      lastUsedAt: Date.now(),
      pinnedActive: false,
      pendingRpcs: new Map(),
      terminating: false,
    };

    const bootTimer = setTimeout(() => {
      if (!slot.capabilities && !slot.terminating) {
        rejectReady(
          new SourceError("TIMEOUT", `插件 ${target.pluginId} Worker 启动超时`),
        );
        void this.terminateWorker(target.pluginId);
      }
    }, this.bootTimeoutMs);
    bootTimer.unref?.();

    const failSlotOnCrash = async (reason: string) => {
      clearTimeout(bootTimer);
      if (slot.terminating) return;
      slot.terminating = true;
      slot.abort.abort();
      if (this.slots.get(target.pluginId) === slot) {
        this.slots.delete(target.pluginId);
      }

      if (this.onWorkerCrash) {
        try {
          await Promise.resolve(this.onWorkerCrash(target.pluginId, reason));
        } catch {
          // Do not swallow RPC failure propagation if crash reporter throws.
        }
      }

      const crashErr = new SourceError("UPSTREAM_ERROR", `插件 Worker 异常退出: ${reason}`);
      rejectReady(crashErr);
      for (const [rpcId, pending] of slot.pendingRpcs.entries()) {
        slot.pendingRpcs.delete(rpcId);
        clearTimeout(pending.timer);
        pending.abortCleanup?.();
        pending.reject(
          new SourceError("UPSTREAM_ERROR", `插件 Worker 异常退出: ${reason}`, {
            source: pending.sourceId,
          }),
        );
      }
    };

    worker.on("message", (rawMsg: WorkerToHostMessage) => {
      if (slot.terminating || !rawMsg || typeof rawMsg !== "object") return;

      if (rawMsg.kind === "ready") {
        clearTimeout(bootTimer);
        slot.capabilities = rawMsg.capabilities;
        resolveReady(rawMsg.capabilities);
        return;
      }

      if (rawMsg.kind === "init_error") {
        void failSlotOnCrash(rawMsg.error.message);
        void worker.terminate().catch(() => undefined);
        return;
      }

      if (rawMsg.kind === "host_req") {
        void this.handleHostRequest(slot, rawMsg.op, rawMsg.args)
          .then((result) => {
            if (!slot.terminating) {
              const reply: HostToWorkerMessage = {
                kind: "host_res",
                id: rawMsg.id,
                ok: true,
                result,
              };
              worker.postMessage(reply);
            }
          })
          .catch((error) => {
            if (!slot.terminating) {
              const reply: HostToWorkerMessage = {
                kind: "host_res",
                id: rawMsg.id,
                ok: false,
                error: serializeUnknownError(error),
              };
              worker.postMessage(reply);
            }
          });
        return;
      }

      if (rawMsg.kind === "rpc_res") {
        const pending = slot.pendingRpcs.get(rawMsg.id);
        if (!pending) return;
        slot.pendingRpcs.delete(rawMsg.id);
        clearTimeout(pending.timer);
        pending.abortCleanup?.();
        if (rawMsg.ok) {
          pending.resolve(rawMsg.result);
        } else {
          pending.reject(deserializePluginError(rawMsg.error, pending.sourceId));
        }
      }
    });

    worker.on("error", (err) => {
      void failSlotOnCrash(err instanceof Error ? err.message : String(err));
    });

    worker.on("exit", (code) => {
      if (!slot.terminating) {
        void failSlotOnCrash(`exit code ${code}`);
      } else {
        clearTimeout(bootTimer);
        if (this.slots.get(target.pluginId) === slot) {
          this.slots.delete(target.pluginId);
        }
      }
    });

    this.slots.set(target.pluginId, slot);
    await readyPromise;
    return slot;
  }

  async ensureStarted(target: WorkerTarget): Promise<WorkerCapabilities> {
    const slot = await this.ensureSlot(target);
    return slot.capabilities ?? (await slot.readyPromise);
  }

  async call(
    target: WorkerTarget,
    method: string,
    args: unknown[],
    options: { signal?: AbortSignal; timeoutMs?: number; sourceId?: SourceId } = {},
  ): Promise<unknown> {
    if (options.signal?.aborted) {
      throw new HttpError(499, "请求已取消", "REQUEST_ABORTED");
    }

    const slot = await this.ensureSlot(target);
    if (options.signal?.aborted) throw new HttpError(499, "请求已取消", "REQUEST_ABORTED");
    if (slot.terminating) throw new SourceError("UNAVAILABLE", "插件已停用");
    slot.lastUsedAt = Date.now();
    const id = randomUUID();
    const timeoutMs = options.timeoutMs ?? this.rpcTimeoutMs;

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (slot.pendingRpcs.delete(id)) {
          pending.abortCleanup?.();
          reject(
            new SourceError("TIMEOUT", `插件 ${target.pluginId} 调用 ${method} 超时 (${timeoutMs}ms)`, {
              source: options.sourceId,
            }),
          );
        }
      }, timeoutMs);
      timer.unref?.();

      const onAbort = () => {
        if (slot.pendingRpcs.delete(id)) {
          clearTimeout(timer);
          reject(new HttpError(499, "请求已取消", "REQUEST_ABORTED"));
        }
      };

      const pending: PendingRpc = {
        resolve,
        reject,
        timer,
        sourceId: options.sourceId,
        abortCleanup: options.signal
          ? () => options.signal?.removeEventListener("abort", onAbort)
          : undefined,
      };

      if (options.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      slot.pendingRpcs.set(id, pending);
      const reqMsg: HostToWorkerMessage = {
        kind: "rpc_req",
        id,
        method,
        args,
      };
      slot.worker.postMessage(reqMsg);
    });
  }

  markPlaybackActive(pluginId: string, active: boolean): void {
    const slot = this.slots.get(pluginId);
    if (!slot) return;
    slot.pinnedActive = active;
    slot.lastUsedAt = Date.now();
  }

  async reapIdleWorkers(now = Date.now(), maxIdleMs = this.idleTimeoutMs): Promise<string[]> {
    const reaped: string[] = [];
    for (const [pluginId, slot] of Array.from(this.slots.entries())) {
      if (slot.terminating || slot.pinnedActive || slot.pendingRpcs.size > 0) {
        continue;
      }
      if (now - slot.lastUsedAt >= maxIdleMs) {
        reaped.push(pluginId);
        await this.terminateWorker(pluginId);
      }
    }
    return reaped;
  }

  async terminateWorker(pluginId: string): Promise<void> {
    const slot = this.slots.get(pluginId);
    if (!slot) return;
    slot.terminating = true;
    slot.abort.abort();
    slot.rejectReady(new SourceError("UNAVAILABLE", `插件 ${pluginId} Worker 已卸载`));
    this.slots.delete(pluginId);

    for (const [rpcId, pending] of slot.pendingRpcs.entries()) {
      slot.pendingRpcs.delete(rpcId);
      clearTimeout(pending.timer);
      pending.abortCleanup?.();
      pending.reject(
        new SourceError("UNAVAILABLE", `插件 ${pluginId} Worker 已卸载`, {
          source: pending.sourceId,
        }),
      );
    }

    await slot.worker.terminate().catch(() => undefined);
  }

  getActiveWorkerInfo(pluginId: string): ActiveWorkerInfo | null {
    const slot = this.slots.get(pluginId);
    if (!slot || slot.terminating) return null;
    return {
      pluginId: slot.pluginId,
      version: slot.version,
      pinnedActive: slot.pinnedActive,
      lastUsedAt: slot.lastUsedAt,
      capabilities: slot.capabilities,
      pendingCalls: slot.pendingRpcs.size,
    };
  }

  listActiveWorkers(): ActiveWorkerInfo[] {
    const list: ActiveWorkerInfo[] = [];
    for (const pluginId of this.slots.keys()) {
      const info = this.getActiveWorkerInfo(pluginId);
      if (info) list.push(info);
    }
    return list;
  }

  async disposeAll(): Promise<void> {
    if (this.reapTimer) {
      clearInterval(this.reapTimer);
    }
    const pluginIds = Array.from(this.slots.keys());
    await Promise.all(pluginIds.map((id) => this.terminateWorker(id)));
  }
}
