import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getEgressPoolSizeForTests,
  resetEgressPoolForTests,
  resolveEgressFetch,
} from "./egressPool";

const PROXY_ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
] as const;

const savedEnv: Partial<Record<(typeof PROXY_ENV_KEYS)[number], string | undefined>> = {};
for (const key of PROXY_ENV_KEYS) {
  savedEnv[key] = process.env[key];
}

function clearProxyEnv() {
  for (const key of PROXY_ENV_KEYS) {
    delete process.env[key];
  }
}

describe("egressPool", () => {
  it("restricts community playback to public destinations with no local proxy fallback", async () => {
    const play = resolveEgressFetch({ egress: "public", allowInsecureTls: true });
    await expect(play("http://localhost/media")).rejects.toMatchObject({ code: "COMMUNITY_SSRF_BLOCKED" });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const key of PROXY_ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await resetEgressPoolForTests();
  });

  it("returns global fetch and allocates no agents for direct or omitted options", () => {
    expect(resolveEgressFetch()).toBe(fetch);
    expect(resolveEgressFetch("direct")).toBe(fetch);
    expect(resolveEgressFetch({ egress: "direct" })).toBe(fetch);
    expect(getEgressPoolSizeForTests()).toBe(0);
  });

  it("pools and reuses ProxyAgent dispatchers by proxyUrl", () => {
    const f1 = resolveEgressFetch({ proxyUrl: "http://127.0.0.1:7890" });
    expect(f1).not.toBe(fetch);
    expect(getEgressPoolSizeForTests()).toBe(1);

    resolveEgressFetch({ proxyUrl: "http://127.0.0.1:7890" });
    expect(getEgressPoolSizeForTests()).toBe(1);

    resolveEgressFetch({ proxyUrl: "http://127.0.0.1:7891" });
    expect(getEgressPoolSizeForTests()).toBe(2);
  });

  it("enforces bounded LRU pool size of 16 agents", () => {
    for (let i = 0; i < 20; i += 1) {
      resolveEgressFetch({ proxyUrl: `http://127.0.0.1:${18000 + i}` });
    }
    expect(getEgressPoolSizeForTests()).toBe(16);
  });

  it("resolves system egress from HTTPS_PROXY when present and falls back to fetch when unset", () => {
    clearProxyEnv();
    expect(resolveEgressFetch("system")).toBe(fetch);
    expect(getEgressPoolSizeForTests()).toBe(0);

    process.env.HTTPS_PROXY = "http://127.0.0.1:8888";
    const systemFetch = resolveEgressFetch("system");
    expect(systemFetch).not.toBe(fetch);
    expect(getEgressPoolSizeForTests()).toBe(1);
  });

  it("caches insecure TLS dispatchers separately from strict entries", () => {
    resolveEgressFetch({ egress: "direct", allowInsecureTls: true });
    expect(getEgressPoolSizeForTests()).toBe(1);

    resolveEgressFetch({ egress: { proxyUrl: "http://127.0.0.1:7890" }, allowInsecureTls: false });
    resolveEgressFetch({ egress: { proxyUrl: "http://127.0.0.1:7890" }, allowInsecureTls: true });
    expect(getEgressPoolSizeForTests()).toBe(3);
  });

  it("strips Authorization headers on 302 redirects and forces GET when stripAuthOnRedirect is true", async () => {
    const seenCalls: Array<{ url: string; method?: string; auth?: string; redirect?: RequestRedirect }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      seenCalls.push({
        url,
        method: init?.method,
        auth: headers.get("authorization") ?? undefined,
        redirect: init?.redirect,
      });
      if (seenCalls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.com/audio/track.flac?token=abc" },
        });
      }
      return new Response("ok", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const wrappedFetch = resolveEgressFetch({
      egress: "direct",
      stripAuthOnRedirect: true,
    });
    const res = await wrappedFetch("https://nas.example.com/dav/track.flac", {
      method: "HEAD",
      headers: {
        Authorization: "Basic dXNlcjpwYXNz",
        "User-Agent": "Aria/0.9.0",
      },
    });

    expect(res.status).toBe(200);
    expect(seenCalls).toEqual([
      {
        url: "https://nas.example.com/dav/track.flac",
        method: "HEAD",
        auth: "Basic dXNlcjpwYXNz",
        redirect: "manual",
      },
      {
        url: "https://cdn.example.com/audio/track.flac?token=abc",
        method: "GET",
        auth: undefined,
        redirect: "manual",
      },
    ]);
  });
});
