import crypto from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { getQuickJS, type QuickJSContext, type QuickJSWASMModule } from "quickjs-emscripten";
import { z } from "zod";
import { SourceError, type MusicSource, type SourceId, type SourceManifest } from "../sources/contract";
import { registerDynamicSource, unregisterDynamicSource } from "../sources/registry";
import { HttpError } from "../utils/httpError";
import {
  COMMUNITY_SHOWCASE_DEFINITIONS,
  LEGACY_COMMUNITY_SHOWCASE_DEFINITIONS,
} from "./communityShowcase";

const ALL_SHOWCASE_DEFINITIONS = [
  ...COMMUNITY_SHOWCASE_DEFINITIONS,
  ...LEGACY_COMMUNITY_SHOWCASE_DEFINITIONS,
];
import { compareSemver } from "./manifest";
import { isHostAllowedByNetworkPermissions } from "./workerProtocol";

const DEFAULT_SANDBOX_TIMEOUT_MS = 10_000;
const DEFAULT_SANDBOX_MEMORY_BYTES = 32 * 1024 * 1024;
const DEFAULT_SANDBOX_STACK_BYTES = 512 * 1024;
const MAX_COMMUNITY_SCRIPT_BYTES = 512 * 1024;
const MAX_COMMUNITY_HTTP_BYTES = 4 * 1024 * 1024;

let quickJsPromise: Promise<QuickJSWASMModule> | null = null;
function loadQuickJS(): Promise<QuickJSWASMModule> {
  if (!quickJsPromise) {
    quickJsPromise = getQuickJS();
  }
  return quickJsPromise;
}

export type CommunityScriptProtocol = "lx" | "musicfree";

export type CommunityScriptOrigin = "local" | "subscription" | "example";

export type CommunityScriptRecord = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  protocol: CommunityScriptProtocol;
  origin?: CommunityScriptOrigin;
  sourceId: SourceId | null;
  enabled: boolean;
  allowedHosts: string[];
  detectedHosts: string[];
  filename: string;
  installedAt: number;
  updatedAt: number;
};

type CommunityRegistryFile = {
  version: 1;
  scripts: Record<string, CommunityScriptRecord>;
};

const CommunityRegistrySchema = z.object({
  version: z.literal(1),
  scripts: z.record(
    z.string(),
    z.object({
      id: z.string(),
      name: z.string(),
      version: z.string(),
      description: z.string(),
      author: z.string(),
      protocol: z.enum(["lx", "musicfree"]),
      origin: z.enum(["local", "subscription", "example"]).optional(),
      sourceId: z.string().nullable(),
      enabled: z.boolean(),
      allowedHosts: z.array(z.string()),
      detectedHosts: z.array(z.string()),
      filename: z.string(),
      installedAt: z.number(),
      updatedAt: z.number(),
    }),
  ),
});

function isPrivateOrLoopbackIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
    const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(lower);
    if (v4Mapped?.[1]) return isPrivateOrLoopbackIp(v4Mapped[1]);
    return false;
  }
  return false;
}

/**
 * Zero-trust SSRF check rejecting non-HTTP protocols, localhost, `.local`,
 * and loopback / RFC1918 / link-local IP addresses.
 */
export function assertPublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(403, `非法 URL: ${rawUrl}`, "COMMUNITY_SSRF_BLOCKED");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(403, `仅允许 HTTP/HTTPS 请求: ${rawUrl}`, "COMMUNITY_SSRF_BLOCKED");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    isPrivateOrLoopbackIp(host)
  ) {
    throw new HttpError(403, `已拦截社区脚本访问内网或本机地址: ${host}`, "COMMUNITY_SSRF_BLOCKED");
  }
  return parsed;
}

/**
 * Zero-trust URL guard executed BEFORE every QuickJS-WASM outbound request.
 * Blocks SSRF into loopback / RFC1918 / link-local addresses and enforces the
 * user-approved per-script domain allowlist.
 */
export function assertCommunityUrlAllowed(
  rawUrl: string,
  allowedHosts: readonly string[],
): void {
  const parsed = assertPublicHttpUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!isHostAllowedByNetworkPermissions(rawUrl, allowedHosts)) {
    throw new HttpError(
      403,
      `社区脚本未获域名访问授权: ${host}`,
      "COMMUNITY_NETWORK_DENIED",
    );
  }
}

function normalizeTextInput(input: string, enc: string): Buffer {
  if (enc === "base64") return Buffer.from(input, "base64");
  if (enc === "hex") return Buffer.from(input, "hex");
  return Buffer.from(input, "utf8");
}

function formatBufferOutput(buf: Buffer, enc: string): string {
  if (enc === "base64") return buf.toString("base64");
  if (enc === "hex") return buf.toString("hex");
  return buf.toString("utf8");
}

function normalizeCipherAlgo(mode: string, keyBuf: Buffer): string {
  const cleanMode = mode.trim().toLowerCase();
  const bits = keyBuf.byteLength <= 16 ? 128 : keyBuf.byteLength <= 24 ? 192 : 256;
  const paddedMode = cleanMode.includes("ecb") ? "ecb" : "cbc";
  return `aes-${bits}-${paddedMode}`;
}

function fitKeyLength(keyBuf: Buffer): Buffer {
  const target = keyBuf.byteLength <= 16 ? 16 : keyBuf.byteLength <= 24 ? 24 : 32;
  if (keyBuf.byteLength === target) return keyBuf;
  const out = Buffer.alloc(target);
  keyBuf.copy(out, 0, 0, Math.min(target, keyBuf.byteLength));
  return out;
}

const COMMUNITY_SANDBOX_PRELUDE = `
const module = { exports: {} };
const exports = module.exports;
const console = {
  log() {},
  info() {},
  warn() {},
  error() {},
  debug() {},
};

function __bytesFromInput(input, enc = "utf8") {
  if (input && input.__isAriaBuf) {
    return input._b64;
  }
  if (Array.isArray(input)) {
    return __ariaHost.bytesArrayToB64(JSON.stringify(input));
  }
  return __ariaHost.textToB64(String(input ?? ""), String(enc || "utf8"));
}

function __wrapBuffer(b64) {
  const len = __ariaHost.b64ByteLength(b64);
  return {
    __isAriaBuf: true,
    _b64: b64,
    length: len,
    toString(enc = "utf8") {
      return __ariaHost.b64ToText(b64, String(enc || "utf8"));
    },
    toJSON() {
      return { type: "Buffer", data: JSON.parse(__ariaHost.b64ToBytesArray(b64)) };
    }
  };
}

const Buffer = {
  from(input, enc = "utf8") {
    return __wrapBuffer(__bytesFromInput(input, enc));
  },
  alloc(size, fill = 0) {
    const arr = new Array(Math.max(0, Number(size) || 0)).fill(Number(fill) & 0xff);
    return __wrapBuffer(__ariaHost.bytesArrayToB64(JSON.stringify(arr)));
  },
  isBuffer(val) {
    return Boolean(val && val.__isAriaBuf);
  }
};

function atob(b64) {
  return __ariaHost.b64ToText(String(b64 || ""), "utf8");
}

function btoa(str) {
  return __ariaHost.textToB64(String(str ?? ""), "utf8");
}

function __buildQueryUrl(url, params) {
  if (!params || typeof params !== "object") return String(url);
  const pairs = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    pairs.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(v)));
  }
  if (!pairs.length) return String(url);
  return String(url) + (String(url).includes("?") ? "&" : "?") + pairs.join("&");
}

async function __ariaHttpCall(url, opts = {}) {
  let targetUrl = __buildQueryUrl(url, opts.params);
  let body = opts.body !== undefined ? opts.body : opts.data;
  const headers = Object.assign({}, opts.headers || {});
  if (body !== undefined && body !== null && typeof body === "object" && !Buffer.isBuffer(body)) {
    body = JSON.stringify(body);
    if (!headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = "application/json";
    }
  } else if (Buffer.isBuffer(body)) {
    body = body.toString("utf8");
  }
  const rawJson = await __ariaHost.httpFetch(targetUrl, JSON.stringify({
    method: opts.method || "GET",
    headers,
    body: body !== undefined && body !== null ? String(body) : undefined,
    timeoutMs: opts.timeout || opts.timeoutMs
  }));
  const raw = JSON.parse(rawJson);
  let parsedData = raw.body;
  try {
    parsedData = JSON.parse(raw.body);
  } catch {
    // Keep string body when non-JSON
  }
  return {
    status: raw.status,
    statusCode: raw.status,
    statusText: raw.statusText || "",
    ok: raw.ok,
    headers: raw.headers || {},
    rawBody: raw.body,
    data: parsedData,
    body: parsedData
  };
}

function axios(configOrUrl, maybeConfig) {
  const cfg = typeof configOrUrl === "string"
    ? Object.assign({ url: configOrUrl }, maybeConfig || {})
    : Object.assign({}, configOrUrl || {});
  return __ariaHttpCall(cfg.url, cfg);
}
axios.request = (cfg) => axios(cfg);
axios.get = (url, cfg) => axios(url, Object.assign({}, cfg, { method: "GET" }));
axios.post = (url, data, cfg) => axios(url, Object.assign({}, cfg, { method: "POST", data }));

const __cryptoShim = {
  createHash(algo) {
    let chunks = "";
    return {
      update(v) { chunks += String(v ?? ""); return this; },
      digest(enc = "hex") { return __ariaHost.hash(String(algo), chunks, String(enc)); }
    };
  },
  createHmac(algo, key) {
    let chunks = "";
    return {
      update(v) { chunks += String(v ?? ""); return this; },
      digest(enc = "hex") { return __ariaHost.hmac(String(algo), String(key ?? ""), chunks, String(enc)); }
    };
  },
  md5: (t) => __ariaHost.hash("md5", String(t ?? ""), "hex"),
  sha1: (t) => __ariaHost.hash("sha1", String(t ?? ""), "hex"),
  sha256: (t) => __ariaHost.hash("sha256", String(t ?? ""), "hex"),
  hmacSha256: (t, k) => __ariaHost.hmac("sha256", String(k ?? ""), String(t ?? ""), "hex"),
  aesEncrypt(bufOrText, mode, key, iv) {
    const plain = Buffer.isBuffer(bufOrText) ? bufOrText.toString("utf8") : String(bufOrText ?? "");
    const keyStr = Buffer.isBuffer(key) ? key.toString("utf8") : String(key ?? "");
    const ivStr = Buffer.isBuffer(iv) ? iv.toString("utf8") : String(iv ?? "");
    return __wrapBuffer(__ariaHost.aesEncrypt(plain, String(mode || "cbc"), keyStr, ivStr));
  },
  aesDecrypt(bufOrText, mode, key, iv) {
    const cipherB64 = Buffer.isBuffer(bufOrText) ? bufOrText._b64 : String(bufOrText ?? "");
    const keyStr = Buffer.isBuffer(key) ? key.toString("utf8") : String(key ?? "");
    const ivStr = Buffer.isBuffer(iv) ? iv.toString("utf8") : String(iv ?? "");
    return __wrapBuffer(__ariaHost.aesDecrypt(cipherB64, String(mode || "cbc"), keyStr, ivStr));
  },
  randomBytes(size) {
    return __wrapBuffer(__ariaHost.randomBytesB64(Number(size) || 16));
  }
};

function require(modName) {
  const clean = String(modName || "").replace(/^node:/, "");
  if (clean === "axios") return axios;
  if (clean === "crypto" || clean === "crypto-js") return __cryptoShim;
  if (clean === "buffer") return { Buffer };
  const err = new Error("COMMUNITY_MODULE_FORBIDDEN: " + modName + " is disabled inside sandbox");
  err.code = "COMMUNITY_MODULE_FORBIDDEN";
  throw err;
}

const lx = {
  EVENT_NAMES: {
    request: "request",
    inited: "inited",
    updateAlert: "updateAlert"
  },
  version: "2.0.0",
  env: "desktop",
  _handlers: {},
  on(eventName, handler) {
    this._handlers[eventName] = handler;
  },
  send(eventName, payload) {
    return Promise.resolve(payload);
  },
  request(url, opts, cb) {
    if (typeof opts === "function") {
      cb = opts;
      opts = {};
    }
    const p = __ariaHttpCall(url, opts || {}).then(
      (res) => {
        if (cb) cb(null, { statusCode: res.status, headers: res.headers, body: res.body }, res.body);
        return { statusCode: res.status, headers: res.headers, body: res.body };
      },
      (err) => {
        if (cb) cb(err, null, null);
        throw err;
      }
    );
    return p;
  },
  utils: {
    buffer: {
      from: Buffer.from,
      bufToString: (buf, enc = "utf8") => (Buffer.isBuffer(buf) ? buf.toString(enc) : Buffer.from(buf).toString(enc))
    },
    crypto: {
      md5: __cryptoShim.md5,
      aesEncrypt: __cryptoShim.aesEncrypt,
      aesDecrypt: __cryptoShim.aesDecrypt,
      hmacSha256: __cryptoShim.hmacSha256,
      randomBytes: __cryptoShim.randomBytes,
      rsaEncrypt: (bufOrText, keyPem) => __wrapBuffer(__ariaHost.rsaEncrypt(
        Buffer.isBuffer(bufOrText) ? bufOrText.toString("utf8") : String(bufOrText ?? ""),
        String(keyPem || "")
      ))
    }
  }
};
globalThis.lx = lx;
`;

export async function runInCommunitySandbox<T = unknown>(
  scriptCode: string,
  invokeExpr: string,
  options: {
    allowedHosts: readonly string[];
    timeoutMs?: number;
    httpFetcher?: typeof fetch;
  },
): Promise<T> {
  const QuickJS = await loadQuickJS();
  const runtime = QuickJS.newRuntime();
  const timeoutMs = options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;
  const httpFetcher = options.httpFetcher ?? fetch;
  const deadline = Date.now() + timeoutMs;

  runtime.setMemoryLimit(DEFAULT_SANDBOX_MEMORY_BYTES);
  runtime.setMaxStackSize(DEFAULT_SANDBOX_STACK_BYTES);
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  const pendingHostTasks = new Set<Promise<void>>();
  let disposed = false;

  const bindFn = (
    hostObj: ReturnType<QuickJSContext["newObject"]>,
    name: string,
    fn: Parameters<QuickJSContext["newFunction"]>[1],
  ) => {
    const handle = vm.newFunction(name, fn);
    vm.setProp(hostObj, name, handle);
    handle.dispose();
  };

  try {
    const hostBridge = vm.newObject();

    bindFn(hostBridge, "textToB64", (txtH, encH) => {
      const txt = vm.getString(txtH);
      const enc = encH ? vm.getString(encH) : "utf8";
      return vm.newString(normalizeTextInput(txt, enc).toString("base64"));
    });
    bindFn(hostBridge, "b64ToText", (b64H, encH) => {
      const buf = Buffer.from(vm.getString(b64H), "base64");
      const enc = encH ? vm.getString(encH) : "utf8";
      return vm.newString(formatBufferOutput(buf, enc));
    });
    bindFn(hostBridge, "b64ByteLength", (b64H) => {
      return vm.newNumber(Buffer.from(vm.getString(b64H), "base64").byteLength);
    });
    bindFn(hostBridge, "bytesArrayToB64", (jsonH) => {
      const arr = JSON.parse(vm.getString(jsonH)) as number[];
      return vm.newString(Buffer.from(arr).toString("base64"));
    });
    bindFn(hostBridge, "b64ToBytesArray", (b64H) => {
      return vm.newString(JSON.stringify(Array.from(Buffer.from(vm.getString(b64H), "base64"))));
    });

    bindFn(hostBridge, "hash", (algoH, txtH, encH) => {
      const algo = vm.getString(algoH).toLowerCase();
      if (!["md5", "sha1", "sha256", "sha512"].includes(algo)) {
        throw new Error(`Unsupported hash algo: ${algo}`);
      }
      const enc = encH ? vm.getString(encH) : "hex";
      const digest = crypto.createHash(algo).update(vm.getString(txtH), "utf8");
      return vm.newString(enc === "base64" ? digest.digest("base64") : digest.digest("hex"));
    });

    bindFn(hostBridge, "hmac", (algoH, keyH, txtH, encH) => {
      const algo = vm.getString(algoH).toLowerCase();
      if (!["sha1", "sha256", "sha512", "md5"].includes(algo)) {
        throw new Error(`Unsupported hmac algo: ${algo}`);
      }
      const enc = encH ? vm.getString(encH) : "hex";
      const mac = crypto.createHmac(algo, vm.getString(keyH)).update(vm.getString(txtH), "utf8");
      return vm.newString(enc === "base64" ? mac.digest("base64") : mac.digest("hex"));
    });

    bindFn(hostBridge, "aesEncrypt", (plainH, modeH, keyH, ivH) => {
      const keyBuf = fitKeyLength(Buffer.from(vm.getString(keyH), "utf8"));
      const algo = normalizeCipherAlgo(vm.getString(modeH), keyBuf);
      const ivBuf = algo.endsWith("-ecb") ? null : fitKeyLength(Buffer.from(vm.getString(ivH), "utf8")).subarray(0, 16);
      const cipher = crypto.createCipheriv(algo, keyBuf, ivBuf);
      const encrypted = Buffer.concat([cipher.update(vm.getString(plainH), "utf8"), cipher.final()]);
      return vm.newString(encrypted.toString("base64"));
    });

    bindFn(hostBridge, "aesDecrypt", (cipherB64H, modeH, keyH, ivH) => {
      const keyBuf = fitKeyLength(Buffer.from(vm.getString(keyH), "utf8"));
      const algo = normalizeCipherAlgo(vm.getString(modeH), keyBuf);
      const ivBuf = algo.endsWith("-ecb") ? null : fitKeyLength(Buffer.from(vm.getString(ivH), "utf8")).subarray(0, 16);
      const decipher = crypto.createDecipheriv(algo, keyBuf, ivBuf);
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(vm.getString(cipherB64H), "base64")),
        decipher.final(),
      ]);
      return vm.newString(decrypted.toString("base64"));
    });

    bindFn(hostBridge, "randomBytesB64", (sizeH) => {
      const len = Math.min(256, Math.max(1, Math.floor(vm.getNumber(sizeH))));
      return vm.newString(crypto.randomBytes(len).toString("base64"));
    });

    bindFn(hostBridge, "rsaEncrypt", (plainH, pubPemH) => {
      const encrypted = crypto.publicEncrypt(
        {
          key: vm.getString(pubPemH),
          padding: crypto.constants.RSA_PKCS1_PADDING,
        },
        Buffer.from(vm.getString(plainH), "utf8"),
      );
      return vm.newString(encrypted.toString("base64"));
    });

    bindFn(hostBridge, "httpFetch", (urlH, optsJsonH) => {
      const targetUrl = vm.getString(urlH);
      const opts = JSON.parse(optsJsonH ? vm.getString(optsJsonH) : "{}") as {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        timeoutMs?: number;
      };

      const deferred = vm.newPromise();
      try {
        assertCommunityUrlAllowed(targetUrl, options.allowedHosts);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errHandle = vm.newError(msg);
        if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
          const codeHandle = vm.newString(err.code);
          vm.setProp(errHandle, "code", codeHandle);
          codeHandle.dispose();
        }
        deferred.reject(errHandle);
        errHandle.dispose();
        deferred.settled.then(() => {
          if (!disposed) vm.runtime.executePendingJobs();
        });
        return deferred.handle;
      }

      const task = (async () => {
        try {
          const reqTimeout = Math.min(8_000, Math.max(500, Number(opts.timeoutMs) || 8_000));
          const res = await httpFetcher(targetUrl, {
            method: opts.method ?? "GET",
            headers: opts.headers,
            body: opts.body,
            signal: AbortSignal.timeout(reqTimeout),
          });
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.byteLength > MAX_COMMUNITY_HTTP_BYTES) {
            throw new HttpError(413, "社区脚本 HTTP 响应体超出 4MB 限制", "COMMUNITY_HTTP_TOO_LARGE");
          }
          if (disposed) return;
          const headers: Record<string, string> = {};
          res.headers.forEach((v, k) => {
            headers[k] = v;
          });
          const jsonStr = JSON.stringify({
            status: res.status,
            statusText: res.statusText,
            ok: res.ok,
            headers,
            body: buf.toString("utf8"),
          });
          const strHandle = vm.newString(jsonStr);
          deferred.resolve(strHandle);
          strHandle.dispose();
        } catch (err) {
          if (disposed) return;
          const msg = err instanceof Error ? err.message : String(err);
          const errHandle = vm.newError(msg);
          if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
            const codeHandle = vm.newString(err.code);
            vm.setProp(errHandle, "code", codeHandle);
            codeHandle.dispose();
          }
          deferred.reject(errHandle);
          errHandle.dispose();
        } finally {
          pendingHostTasks.delete(task);
          if (!disposed) {
            vm.runtime.executePendingJobs();
          }
        }
      })();
      pendingHostTasks.add(task);
      return deferred.handle;
    });

    vm.setProp(vm.global, "__ariaHost", hostBridge);
    hostBridge.dispose();

    const wrappedCode = `
${COMMUNITY_SANDBOX_PRELUDE}
;(function(module, exports, require) {
${scriptCode}
})(module, exports, require);
globalThis.__ariaDone = undefined;
Promise.resolve()
  .then(() => (${invokeExpr}))
  .then(
    (r) => {
      globalThis.__ariaDone = JSON.stringify({ __ok: true, value: r === undefined ? null : r });
    },
    (e) => {
      globalThis.__ariaDone = JSON.stringify({
        __ok: false,
        message: e && e.message ? String(e.message) : String(e),
        code: e && e.code ? String(e.code) : undefined
      });
    }
  );
`;

    const evalRes = vm.evalCode(wrappedCode);
    if (evalRes.error) {
      const dumped = vm.dump(evalRes.error) as { message?: string; name?: string } | string;
      evalRes.error.dispose();
      const message = typeof dumped === "string" ? dumped : dumped?.message ?? "Sandbox evaluation failed";
      if (message.includes("interrupted")) {
        throw new SourceError("TIMEOUT", `社区脚本执行超时 (${timeoutMs}ms)`);
      }
      throw new HttpError(400, message, "COMMUNITY_SCRIPT_ERROR");
    }
    evalRes.value.dispose();

    while (true) {
      const jobsRes = vm.runtime.executePendingJobs();
      if (jobsRes.error) {
        const dumped = vm.dump(jobsRes.error) as { message?: string } | string;
        jobsRes.error.dispose();
        const message = typeof dumped === "string" ? dumped : dumped?.message ?? "Sandbox job failed";
        if (message.includes("interrupted")) {
          throw new SourceError("TIMEOUT", `社区脚本执行超时 (${timeoutMs}ms)`);
        }
        throw new HttpError(400, message, "COMMUNITY_SCRIPT_ERROR");
      }

      const doneHandle = vm.getProp(vm.global, "__ariaDone");
      const doneType = vm.typeof(doneHandle);
      if (doneType === "string") {
        const parsed = JSON.parse(vm.getString(doneHandle)) as {
          __ok: boolean;
          value?: T;
          message?: string;
          code?: string;
        };
        doneHandle.dispose();
        if (!parsed.__ok) {
          if (/interrupted/i.test(parsed.message ?? "") || Date.now() > deadline) {
            throw new SourceError("TIMEOUT", `社区脚本执行超时 (${timeoutMs}ms)`);
          }
          if (parsed.code === "COMMUNITY_SSRF_BLOCKED" || parsed.code === "COMMUNITY_NETWORK_DENIED" || parsed.code === "COMMUNITY_MODULE_FORBIDDEN") {
            throw new HttpError(403, parsed.message ?? parsed.code, parsed.code);
          }
          if (parsed.message?.includes("COMMUNITY_SSRF_BLOCKED")) {
            throw new HttpError(403, parsed.message, "COMMUNITY_SSRF_BLOCKED");
          }
          if (parsed.message?.includes("COMMUNITY_NETWORK_DENIED")) {
            throw new HttpError(403, parsed.message, "COMMUNITY_NETWORK_DENIED");
          }
          throw new HttpError(400, parsed.message ?? "社区脚本执行失败", parsed.code ?? "COMMUNITY_SCRIPT_ERROR");
        }
        return parsed.value as T;
      }
      doneHandle.dispose();

      if (Date.now() > deadline) {
        throw new SourceError("TIMEOUT", `社区脚本执行超时 (${timeoutMs}ms)`);
      }

      if (pendingHostTasks.size > 0) {
        await Promise.race([
          ...pendingHostTasks,
          new Promise((resolve) => setTimeout(resolve, 25)),
        ]);
      } else if (vm.runtime.hasPendingJob()) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      } else {
        throw new HttpError(400, "社区脚本返回的 Promise 未能完成且无挂起请求", "COMMUNITY_SCRIPT_UNSETTLED");
      }
    }
  } finally {
    disposed = true;
    vm.dispose();
    runtime.dispose();
  }
}

export function inspectCommunityScript(
  code: string,
  filename = "script.js",
  explicitProtocol?: CommunityScriptProtocol,
): {
  name: string;
  version: string;
  description: string;
  author: string;
  protocol: CommunityScriptProtocol;
  detectedHosts: string[];
} {
  const matchTag = (tag: string): string => {
    const re = new RegExp(`@${tag}\\s+([^\\r\\n*]+)`, "i");
    return code.match(re)?.[1]?.trim() ?? "";
  };

  const isLx =
    explicitProtocol === "lx" ||
    (explicitProtocol !== "musicfree" &&
      (/\blx\.on\s*\(/.test(code) || /\bEVENT_NAMES\b/.test(code) || /\blx\.request\s*\(/.test(code)));

  const protocol: CommunityScriptProtocol = isLx ? "lx" : "musicfree";
  const detectedSet = new Set<string>();
  const urlMatches = code.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi);
  for (const m of urlMatches) {
    if (m[1]) detectedSet.add(m[1].toLowerCase());
  }

  const baseName = filename.replace(/\.[^.]+$/, "").trim() || "community-script";
  return {
    name: matchTag("name") || baseName,
    version: matchTag("version") || "1.0.0",
    description: matchTag("description") || "",
    author: matchTag("author") || "",
    protocol,
    detectedHosts: Array.from(detectedSet).sort(),
  };
}

function makeScriptSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const hash = crypto.createHash("sha1").update(name).digest("hex").slice(0, 6);
  return cleaned && /^[a-z0-9]/.test(cleaned) ? `${cleaned}-${hash}` : `mf-${hash}`;
}

export class CommunityScriptManager {
  readonly scriptsDir: string;
  readonly indexPath: string;
  private readonly httpFetcher: typeof fetch;
  private registry: CommunityRegistryFile = { version: 1, scripts: {} };
  private initialized = false;
  private registeredSourceIds = new Map<string, SourceId>();
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    options: { httpFetcher?: typeof fetch } = {},
  ) {
    this.scriptsDir = path.join(path.resolve(dataDir), "plugins", "community-scripts");
    this.indexPath = path.join(this.scriptsDir, "index.json");
    this.httpFetcher = options.httpFetcher ?? fetch;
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
    await mkdir(this.scriptsDir, { recursive: true });
    try {
      const raw = await readFile(this.indexPath, "utf8");
      const parsed = CommunityRegistrySchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        this.registry = parsed.data;
      }
    } catch {
      this.registry = { version: 1, scripts: {} };
    }
    let upgradedAny = false;
    for (const record of Object.values(this.registry.scripts)) {
      const def = ALL_SHOWCASE_DEFINITIONS.find(
        (item) => item.kind !== "aria-package" && item.protocol === record.protocol && item.name === record.name,
      );
      if (
        def &&
        (record.origin === "example" || !record.origin) &&
        compareSemver(def.version, record.version) > 0
      ) {
        const mergedHosts = Array.from(
          new Set([...record.allowedHosts, ...def.detectedHosts].map((h) => h.trim().toLowerCase()).filter(Boolean)),
        );
        await writeFile(path.join(this.scriptsDir, record.filename), def.code, "utf8");
        record.version = def.version;
        record.description = def.description;
        record.origin = "example";
        record.detectedHosts = [...def.detectedHosts];
        record.allowedHosts = mergedHosts;
        record.updatedAt = Date.now();
        upgradedAny = true;
      }
      this.syncMusicFreeSource(record);
    }
    if (upgradedAny) {
      await this.persist();
    }
    this.initialized = true;
  }

  async init(): Promise<void> {
    return this.enqueue(() => this.ensureInitialized());
  }

  private async persist(): Promise<void> {
    await mkdir(this.scriptsDir, { recursive: true });
    const tmp = `${this.indexPath}.${crypto.randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(this.registry, null, 2)}\n`, "utf8");
    await rename(tmp, this.indexPath);
  }

  private async readScriptCode(id: string): Promise<string> {
    const record = this.registry.scripts[id];
    if (!record) {
      throw new HttpError(404, `未找到社区脚本: ${id}`, "COMMUNITY_SCRIPT_NOT_FOUND");
    }
    return readFile(path.join(this.scriptsDir, record.filename), "utf8");
  }

  private syncMusicFreeSource(record: CommunityScriptRecord | null, scriptId = record?.id ?? ""): void {
    const prevSourceId = this.registeredSourceIds.get(scriptId);
    if (prevSourceId && (!record || !record.enabled || record.sourceId !== prevSourceId)) {
      unregisterDynamicSource(prevSourceId);
      this.registeredSourceIds.delete(scriptId);
    }
    if (!record || !record.enabled || record.protocol !== "musicfree" || !record.sourceId) {
      return;
    }

    const sourceId = record.sourceId;
    const manifest: SourceManifest = {
      id: sourceId,
      name: `${record.name} (社区)`,
      shortName: record.name.slice(0, 6) || "社区",
      version: record.version,
      artworkHosts: [...record.allowedHosts],
      traits: ["source.core", "media.lyrics"],
      capabilities: {
        searchModes: ["tracks"],
        playback: true,
        lyrics: true,
        wordLyrics: false,
        account: false,
        liked: false,
        playlistsRead: false,
        playlistsWrite: false,
        recommendations: false,
        artistDetail: false,
        albumDetail: false,
        qualitySelection: true,
        videoPlayback: false,
        // RFC §5.1 mandatory community restrictions
        directShareable: false,
        communitySandboxed: true,
      },
    };

    const runMusicFree = async <R>(invokeExpr: string): Promise<R> => {
      const active = this.registry.scripts[record.id];
      if (!active || !active.enabled) {
        throw new SourceError("UNAVAILABLE", `社区脚本 ${record.name} 已停用`, { source: sourceId });
      }
      const code = await this.readScriptCode(record.id);
      return runInCommunitySandbox<R>(code, invokeExpr, {
        allowedHosts: active.allowedHosts,
        httpFetcher: this.httpFetcher,
      });
    };

    const mfSource: MusicSource = {
      manifest,
      async search(query) {
        if (query.mode !== "tracks") {
          return { tracks: [], artists: [], playlists: [], albums: [] };
        }
        const pageNum = Math.floor(query.offset / Math.max(1, query.limit)) + 1;
        const validLevelSet = new Set(["standard", "higher", "exhigh", "lossless", "hires", "jymaster"] as const);
        type StdLevel = "standard" | "higher" | "exhigh" | "lossless" | "hires" | "jymaster";
        const qualityFromStdLevel = (lvl: StdLevel) => {
          if (lvl === "jymaster") return "臻品" as const;
          if (lvl === "hires") return "Hi-Res" as const;
          if (lvl === "lossless") return "FLAC" as const;
          if (lvl === "exhigh") return "320K" as const;
          if (lvl === "higher") return "128K" as const;
          return "128K" as const;
        };

        const result = await runMusicFree<{
          data?: Array<{
            id?: string | number;
            title?: string;
            artist?: string;
            album?: string;
            artwork?: string;
            duration?: number;
            bitrate?: number;
            availableLevels?: string[];
            currentLevel?: string;
          }>;
        }>(`module.exports.search(${JSON.stringify(query.query)}, ${pageNum}, "music")`);

        const items = Array.isArray(result?.data) ? result.data : [];
        return {
          tracks: items.map((item) => {
            const rawBitrate =
              typeof item.bitrate === "number" && Number.isFinite(item.bitrate) && item.bitrate > 0
                ? item.bitrate
                : undefined;
            const parsedLevels = Array.isArray(item.availableLevels)
              ? item.availableLevels.filter((lvl): lvl is StdLevel => validLevelSet.has(lvl as StdLevel))
              : [];
            const availableLevels: StdLevel[] = parsedLevels.length
              ? parsedLevels
              : rawBitrate && rawBitrate >= 256_000
                ? ["standard", "higher", "exhigh"]
                : rawBitrate && rawBitrate >= 160_000
                  ? ["standard", "higher"]
                  : ["standard"];
            const currentLevel: StdLevel =
              typeof item.currentLevel === "string" && validLevelSet.has(item.currentLevel as StdLevel)
                ? (item.currentLevel as StdLevel)
                : (availableLevels[availableLevels.length - 1] ?? "standard");
            return {
              id: String(item.id ?? ""),
              title: String(item.title ?? "未知歌曲"),
              artist: String(item.artist ?? "未知歌手"),
              album: String(item.album ?? manifest.name),
              duration: Number(item.duration ?? 0) || 0,
              quality: qualityFromStdLevel(currentLevel),
              currentLevel,
              availableLevels,
              ...(rawBitrate ? { bitrate: rawBitrate } : {}),
              source: sourceId,
              coverUrl: item.artwork ? String(item.artwork) : undefined,
            };
          }),
          artists: [],
          playlists: [],
          albums: [],
        };
      },
      async resolveStreamMeta(trackId, options) {
        const qualityArg = options.level === "standard" ? "low" : options.level === "hires" ? "super" : "high";
        const result = await runMusicFree<{
          url?: string;
          headers?: Record<string, string>;
          mimeType?: string;
          bitrate?: number;
          currentLevel?: string;
        } | null>(
          `module.exports.getMediaSource({ id: ${JSON.stringify(trackId)} }, ${JSON.stringify(qualityArg)})`,
        );
        if (!result?.url) {
          throw new SourceError("TRACK_GONE", `社区音源未能解析 ${trackId} 的播放地址`, { source: sourceId });
        }
        const rawBitrate =
          typeof result.bitrate === "number" && Number.isFinite(result.bitrate) && result.bitrate > 0
            ? result.bitrate
            : undefined;
        return {
          url: result.url,
          headers: result.headers,
          mimeType: result.mimeType ?? null,
          ...(rawBitrate ? { bitrate: rawBitrate } : {}),
          currentLevel: result.currentLevel ?? options.level ?? "standard",
          egress: "direct",
        };
      },
      async getLyrics(trackId) {
        const res = await runMusicFree<{ rawLrc?: string } | null>(
          `typeof module.exports.getLyric === "function" ? module.exports.getLyric({ id: ${JSON.stringify(trackId)} }) : null`,
        );
        if (!res?.rawLrc) return [];
        return res.rawLrc
          .split(/\r?\n/)
          .map((line) => {
            const match = /^\[(\d{2}:\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/.exec(line.trim());
            if (!match?.[1]) return null;
            return { time: match[1], text: match[2] ?? "" };
          })
          .filter((row): row is { time: string; text: string } => Boolean(row));
      },
    };

    registerDynamicSource(manifest, async () => mfSource, { replace: true });
    this.registeredSourceIds.set(record.id, sourceId);
  }

  async listScripts(): Promise<CommunityScriptRecord[]> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      return Object.values(this.registry.scripts)
        .map((r) => ({ ...r, allowedHosts: [...r.allowedHosts], detectedHosts: [...r.detectedHosts] }))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  async getScript(id: string): Promise<CommunityScriptRecord | null> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.scripts[id];
      return record ? { ...record, allowedHosts: [...record.allowedHosts], detectedHosts: [...record.detectedHosts] } : null;
    });
  }

  async installScript(input: {
    filename: string;
    code: string;
    allowedHosts?: string[];
    protocol?: CommunityScriptProtocol;
    origin?: CommunityScriptOrigin;
  }): Promise<CommunityScriptRecord> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      if (!input.code.trim() || Buffer.byteLength(input.code, "utf8") > MAX_COMMUNITY_SCRIPT_BYTES) {
        throw new HttpError(400, "社区脚本内容为空或超出 512KB 限制", "COMMUNITY_SCRIPT_TOO_LARGE");
      }

      const info = inspectCommunityScript(input.code, input.filename, input.protocol);
      const slug = makeScriptSlug(`${info.protocol}-${info.name}`);
      const id = `community.${slug}`;
      const filename = `${slug}.js`;
      const sourceId: SourceId | null =
        info.protocol === "musicfree" ? (`plugin:mf-${slug}` as SourceId) : null;
      const existing = this.registry.scripts[id];
      const now = Date.now();

      const record: CommunityScriptRecord = {
        id,
        name: info.name,
        version: info.version,
        description: info.description,
        author: info.author,
        protocol: info.protocol,
        origin: input.origin ?? existing?.origin ?? "local",
        sourceId,
        enabled: existing ? existing.enabled : true,
        allowedHosts: (input.allowedHosts ?? existing?.allowedHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean),
        detectedHosts: info.detectedHosts,
        filename,
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
      };

      await writeFile(path.join(this.scriptsDir, filename), input.code, "utf8");
      this.registry.scripts[id] = record;
      await this.persist();
      this.syncMusicFreeSource(record);
      return { ...record, allowedHosts: [...record.allowedHosts], detectedHosts: [...record.detectedHosts] };
    });
  }

  async setEnabled(id: string, enabled: boolean): Promise<CommunityScriptRecord> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.scripts[id];
      if (!record) {
        throw new HttpError(404, `未找到社区脚本: ${id}`, "COMMUNITY_SCRIPT_NOT_FOUND");
      }
      record.enabled = enabled;
      record.updatedAt = Date.now();
      await this.persist();
      this.syncMusicFreeSource(record);
      return { ...record, allowedHosts: [...record.allowedHosts], detectedHosts: [...record.detectedHosts] };
    });
  }

  async updateAllowedHosts(id: string, allowedHosts: string[]): Promise<CommunityScriptRecord> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.scripts[id];
      if (!record) {
        throw new HttpError(404, `未找到社区脚本: ${id}`, "COMMUNITY_SCRIPT_NOT_FOUND");
      }
      record.allowedHosts = allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
      record.updatedAt = Date.now();
      await this.persist();
      this.syncMusicFreeSource(record);
      return { ...record, allowedHosts: [...record.allowedHosts], detectedHosts: [...record.detectedHosts] };
    });
  }

  async removeScript(id: string): Promise<{ removed: boolean }> {
    return this.enqueue(async () => {
      await this.ensureInitialized();
      const record = this.registry.scripts[id];
      if (!record) {
        throw new HttpError(404, `未找到社区脚本: ${id}`, "COMMUNITY_SCRIPT_NOT_FOUND");
      }
      this.syncMusicFreeSource(null, id);
      delete this.registry.scripts[id];
      await this.persist();
      await rm(path.join(this.scriptsDir, record.filename), {
        force: true,
        maxRetries: 5,
        retryDelay: 80,
      });
      return { removed: true };
    });
  }

  async resolveStreamViaLxScripts(
    meta: { title: string; artist: string; album?: string; durationSec?: number; source?: string; externalId?: string },
    preferredQuality = "320k",
  ): Promise<{ scriptId: string; streamMeta: Record<string, unknown> } | null> {
    await this.init();
    const lxScripts = Object.values(this.registry.scripts).filter(
      (s) => s.enabled && s.protocol === "lx",
    );
    const lxSource =
      meta.source === "qq"
        ? "tx"
        : meta.source === "netease"
          ? "wy"
          : meta.source || "wy";
    const qualityType =
      preferredQuality === "hires"
        ? "flac24bit"
        : preferredQuality === "lossless"
          ? "flac"
          : preferredQuality === "standard"
            ? "128k"
            : "320k";

    for (const script of lxScripts) {
      try {
        const code = await this.readScriptCode(script.id);
        const invokeExpr = `(async () => {
          const h = lx._handlers[lx.EVENT_NAMES.request];
          if (typeof h !== "function") return null;
          const res = await h({
            source: ${JSON.stringify(lxSource)},
            action: "musicUrl",
            info: {
              type: ${JSON.stringify(qualityType)},
              musicInfo: {
                songmid: ${JSON.stringify(meta.externalId ?? "")},
                hash: ${JSON.stringify(meta.externalId ?? "")},
                name: ${JSON.stringify(meta.title)},
                singer: ${JSON.stringify(meta.artist)},
                albumName: ${JSON.stringify(meta.album ?? "")}
              }
            }
          });
          if (typeof res === "string") return { url: res };
          return res;
        })()`;

        const out = await runInCommunitySandbox<Record<string, unknown> | null>(code, invokeExpr, {
          allowedHosts: script.allowedHosts,
          httpFetcher: this.httpFetcher,
        });
        if (out && typeof out.url === "string" && out.url.length > 0) {
          return {
            scriptId: script.id,
            streamMeta: {
              url: out.url,
              headers: out.headers,
              mimeType: out.mimeType ?? null,
              egress: "direct",
            },
          };
        }
      } catch {
        // Isolate failing LX script and continue to next script.
      }
    }
    return null;
  }

  disposeAll(): void {
    for (const sourceId of this.registeredSourceIds.values()) {
      unregisterDynamicSource(sourceId);
    }
    this.registeredSourceIds.clear();
  }
}
