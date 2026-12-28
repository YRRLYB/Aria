import { SourceError, type SourceErrorCode, type SourceId } from "../sources/contract";
import { HttpError } from "../utils/httpError";

export type SerializedPluginError = {
  message: string;
  code?: string;
  retryAfterMs?: number;
  status?: number;
};

export type WorkerCapabilities = {
  hasSource: boolean;
  hasStreamResolver: boolean;
  hasLyricsProvider: boolean;
  hasLyricsProcessor: boolean;
  hasMetadataScraper: boolean;
  hasHttpIntegration: boolean;
  hasUiTheme?: boolean;
  sourceMethods: string[];
};

export type HostContextOp =
  | "secrets.get"
  | "secrets.set"
  | "secrets.delete"
  | "storage.getJson"
  | "storage.setJson"
  | "storage.remove"
  | "config.get"
  | "http.fetch"
  | "host.proxy.getYoutube"
  | "host.proxy.resolveRelay"
  | "host.store.getSourceAuth"
  | "host.store.setSourceAuth";

export type HostToWorkerMessage =
  | {
      kind: "rpc_req";
      id: string;
      method: string;
      args: unknown[];
    }
  | {
      kind: "host_res";
      id: string;
      ok: true;
      result: unknown;
    }
  | {
      kind: "host_res";
      id: string;
      ok: false;
      error: SerializedPluginError;
    };

export type WorkerToHostMessage =
  | {
      kind: "ready";
      capabilities: WorkerCapabilities;
    }
  | {
      kind: "init_error";
      error: SerializedPluginError;
    }
  | {
      kind: "rpc_res";
      id: string;
      ok: true;
      result: unknown;
    }
  | {
      kind: "rpc_res";
      id: string;
      ok: false;
      error: SerializedPluginError;
    }
  | {
      kind: "host_req";
      id: string;
      op: HostContextOp;
      args: unknown[];
    };

export type SerializedHttpResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Array<[string, string]>;
  bodyBase64: string;
};

const SOURCE_ERROR_CODES = new Set<string>([
  "AUTH_REQUIRED",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "UNSUPPORTED",
  "TIMEOUT",
  "UPSTREAM_FAILED",
  "NEED_LOGIN",
  "VIP_ONLY",
  "REGION_BLOCKED",
  "TRACK_GONE",
  "INVALID_CONFIG",
  "UPSTREAM_ERROR",
]);

export function isSourceErrorCode(code: string): code is SourceErrorCode {
  return SOURCE_ERROR_CODES.has(code);
}

export function serializeUnknownError(error: unknown): SerializedPluginError {
  if (error instanceof SourceError) {
    return {
      message: error.message,
      code: error.code,
      retryAfterMs: error.retryAfterMs,
    };
  }
  if (error instanceof HttpError) {
    return {
      message: error.message,
      code: error.code,
      status: error.status,
    };
  }
  if (error instanceof Error) {
    const raw = error as Error & { code?: unknown; status?: unknown; retryAfterMs?: unknown };
    return {
      message: error.message,
      ...(typeof raw.code === "string" ? { code: raw.code } : {}),
      ...(typeof raw.retryAfterMs === "number" ? { retryAfterMs: raw.retryAfterMs } : {}),
      ...(typeof raw.status === "number" ? { status: raw.status } : {}),
    };
  }
  return { message: String(error) };
}

export function deserializePluginError(
  err: SerializedPluginError,
  sourceId?: SourceId,
): Error {
  if (err.code && isSourceErrorCode(err.code)) {
    return new SourceError(err.code, err.message, {
      source: sourceId,
      retryAfterMs: err.retryAfterMs,
    });
  }
  return new HttpError(
    typeof err.status === "number" ? err.status : 502,
    err.message,
    err.code ?? "PLUGIN_RPC_ERROR",
  );
}

/**
 * Validates outbound plugin HTTP URLs against declared `permissions.network`
 * patterns (exact host, `*.domain` wildcard, or `*`).
 */
export function isHostAllowedByNetworkPermissions(
  urlString: string,
  allowlist: readonly string[],
): boolean {
  if (!allowlist.length) return false;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return false;

  for (const rawPattern of allowlist) {
    const pattern = rawPattern.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern === "*") return true;
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(2);
      if (!suffix) continue;
      if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
        return true;
      }
      continue;
    }
    if (hostname === pattern) {
      return true;
    }
  }
  return false;
}
