import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent } from "undici";
import { HttpError } from "./httpError";

// BlockList also checks IPv4-mapped IPv6 addresses against the IPv4 rules.
const internal = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) internal.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 96], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) internal.addSubnet(address, prefix, "ipv6");

function blocked() {
  return new HttpError(403, "禁止访问内网或本机地址", "COMMUNITY_SSRF_BLOCKED");
}

function isInternal(address: string) {
  const family = isIP(address);
  return family !== 0 && internal.check(address, family === 4 ? "ipv4" : "ipv6");
}

export function assertPublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try { parsed = new URL(rawUrl); }
  catch { throw new HttpError(403, "非法 URL", "COMMUNITY_SSRF_BLOCKED"); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new HttpError(403, "仅允许不含凭据的 HTTP/HTTPS 地址", "COMMUNITY_SSRF_BLOCKED");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || isInternal(host)) {
    throw blocked();
  }
  return parsed;
}

// Validate the addresses returned to the socket itself. A separate preflight
// DNS lookup would allow the answer to change before connection.
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (!addresses.length || addresses.some(({ address }) => isInternal(address))) {
      return callback(blocked(), []);
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

let publicAgent: Agent | undefined;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
type HttpPolicy = {
  fetcher?: typeof fetch;
  checkUrl?: (url: string) => void;
  // Trusted first-party workers and explicit local test fixtures only.
  allowLocal?: boolean;
};

export async function fetchWithPolicy(url: string, init: RequestInit = {}, policy: HttpPolicy = {}): Promise<Response> {
  const fetcher = policy.fetcher ?? fetch;
  let current = url;
  const headers = new Headers(init.headers);
  for (const key of ["host", "connection", "content-length", "transfer-encoding", "upgrade", "proxy-authorization"]) {
    headers.delete(key);
  }
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  for (let hop = 0; ; hop++) {
    const target = policy.allowLocal ? new URL(current) : assertPublicHttpUrl(current);
    policy.checkUrl?.(target.href);
    const request: RequestInit = {
      ...init, method, body, headers, redirect: "manual",
    };
    if (!policy.allowLocal) {
      // Node's fetch and our installed undici have separate Dispatcher declarations.
      const agent = publicAgent ??= new Agent({ connect: { lookup: publicLookup }, connections: 4 });
      request.dispatcher = agent as unknown as RequestInit["dispatcher"];
    }
    const response = await fetcher(target.href, request);
    const location = response.headers.get("location");
    if (!redirectStatuses.has(response.status) || !location) return response;
    await response.body?.cancel().catch(() => undefined);
    if (hop >= 5) throw new HttpError(502, "重定向次数超出限制", "PLUGIN_REDIRECT_LIMIT");
    const next = new URL(location, target);
    if (response.status === 303 || (method === "POST" && (response.status === 301 || response.status === 302))) {
      method = method === "HEAD" ? "HEAD" : "GET";
      body = undefined;
      headers.delete("content-type");
    }
    if (target.origin !== next.origin) {
      if (body != null) throw new HttpError(403, "禁止跨站转发请求正文", "PLUGIN_REDIRECT_DENIED");
      for (const name of Array.from(headers.keys())) {
        if (!/^(accept|range|user-agent|accept-language)$/i.test(name)) headers.delete(name);
      }
    }
    current = next.href;
  }
}
