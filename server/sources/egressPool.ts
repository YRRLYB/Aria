import { Agent, ProxyAgent, fetch as undiciFetch } from "undici";
import type { Dispatcher } from "undici";
import type { StreamEgress } from "./contract";
import { fetchWithPolicy } from "../utils/publicHttp";

export type EgressFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type EgressFetchOptions = {
  egress?: StreamEgress;
  allowInsecureTls?: boolean;
  stripAuthOnRedirect?: boolean;
};

const MAX_AGENTS = 16;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type CachedDispatcher = {
  key: string;
  dispatcher: Dispatcher;
};

const dispatcherCache = new Map<string, CachedDispatcher>();

function getSystemProxyUrl(): string | undefined {
  const candidates = [
    process.env.HTTPS_PROXY,
    process.env.https_proxy,
    process.env.HTTP_PROXY,
    process.env.http_proxy,
    process.env.ALL_PROXY,
    process.env.all_proxy,
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function getOrCreateDispatcher(key: string, create: () => Dispatcher): Dispatcher {
  const existing = dispatcherCache.get(key);
  if (existing) {
    // Refresh recency in insertion-ordered Map so least-recently-used stays first.
    dispatcherCache.delete(key);
    dispatcherCache.set(key, existing);
    return existing.dispatcher;
  }

  if (dispatcherCache.size >= MAX_AGENTS) {
    const oldestKey = dispatcherCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = dispatcherCache.get(oldestKey);
      dispatcherCache.delete(oldestKey);
      if (oldest) {
        void oldest.dispatcher.close().catch(() => {});
      }
    }
  }

  const dispatcher = create();
  dispatcherCache.set(key, { key, dispatcher });
  return dispatcher;
}

function wrapDispatcherFetch(dispatcher: Dispatcher): EgressFetch {
  return (url: string, init?: RequestInit): Promise<Response> =>
    undiciFetch(
      url,
      {
        ...(init as Record<string, unknown>),
        dispatcher,
      } as Parameters<typeof undiciFetch>[1],
    ) as unknown as Promise<Response>;
}

function copyHeadersToRecord(headers: RequestInit["headers"] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      out[key] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) {
      out[key] = String(value);
    }
  }
  return out;
}

function wrapStripAuthOnRedirect(baseFetch: EgressFetch): EgressFetch {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    let currentUrl = url;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const headers = copyHeadersToRecord(init?.headers);
      if (hop > 0) {
        for (const key of Object.keys(headers)) {
          if (/^authorization$/i.test(key)) {
            delete headers[key];
          }
        }
      }

      const res = await baseFetch(currentUrl, {
        ...init,
        method: hop === 0 ? init?.method ?? "GET" : "GET",
        headers,
        body: hop === 0 ? init?.body : undefined,
        redirect: "manual",
      });

      if (!REDIRECT_STATUSES.has(res.status)) {
        return res;
      }

      const location = res.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        return res;
      }

      await res.body?.cancel();
      currentUrl = new URL(location, currentUrl).toString();
    }

    return baseFetch(currentUrl, init);
  };
}

/**
 * Resolves a JSON-serializable `StreamEgress` + TLS/redirect policy into an
 * in-process `fetch` function backed by a bounded LRU pool of `undici` dispatchers.
 */
export function resolveEgressFetch(options?: StreamEgress | EgressFetchOptions): EgressFetch {
  if (!options) return fetch;

  const normalized: EgressFetchOptions =
    typeof options === "string" || "proxyUrl" in options
      ? { egress: options }
      : options;

  const { egress, allowInsecureTls = false, stripAuthOnRedirect = false } = normalized;
  // Community streams may use public CDNs separate from the search API,
  // but never a local network, desktop proxy or insecure TLS.
  if (egress === "public") return fetchWithPolicy;
  let proxyUrl: string | undefined;

  if (egress && typeof egress === "object" && "proxyUrl" in egress) {
    proxyUrl = egress.proxyUrl.trim() || undefined;
  } else if (egress === "system") {
    proxyUrl = getSystemProxyUrl();
  }

  let baseFetch: EgressFetch;
  if (proxyUrl) {
    const key = `proxy:${proxyUrl}|insecure=${allowInsecureTls ? "1" : "0"}`;
    const dispatcher = getOrCreateDispatcher(key, () =>
      new ProxyAgent({
        uri: proxyUrl,
        requestTls: {
          timeout: 15_000,
          ...(allowInsecureTls ? { rejectUnauthorized: false } : {}),
        },
      }),
    );
    baseFetch = wrapDispatcherFetch(dispatcher);
  } else if (allowInsecureTls) {
    const key = "direct|insecure=1";
    const dispatcher = getOrCreateDispatcher(key, () =>
      new Agent({
        connect: { rejectUnauthorized: false },
      }),
    );
    baseFetch = wrapDispatcherFetch(dispatcher);
  } else {
    baseFetch = fetch;
  }

  return stripAuthOnRedirect ? wrapStripAuthOnRedirect(baseFetch) : baseFetch;
}

export async function resetEgressPoolForTests(): Promise<void> {
  const entries = Array.from(dispatcherCache.values());
  dispatcherCache.clear();
  await Promise.all(entries.map((entry) => entry.dispatcher.close().catch(() => {})));
}

export function getEgressPoolSizeForTests(): number {
  return dispatcherCache.size;
}
