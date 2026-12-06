import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import { HttpError } from "../utils/httpError";
import type { StreamEgress } from "./contract";
import { resolveEgressFetch } from "./egressPool";

export type UpstreamStream = {
  url: string;
  /** Upstream request headers (Referer/User-Agent/Cookie); never sent to the renderer. */
  headers?: Record<string, string>;
  /** Override the upstream content type when a CDN serves octet-stream. */
  mimeType?: string | null;
  bitrate?: number | null;
  sampleRate?: number | null;
  currentLevel?: string | null;
  cacheMaxAgeSeconds?: number;
  /** JSON-serializable egress policy resolved by Core `egressPool`. */
  egress?: StreamEgress;
  /** Opt-in self-signed TLS bypass for user-configured self-hosted servers. */
  allowInsecureTls?: boolean;
  /** Strips `Authorization` across HTTP 3xx redirect hops (WebDAV/Alist). */
  stripAuthOnRedirect?: boolean;
};

const HEADER_CONNECT_TIMEOUT_MS = 10_000;

/** Upstream statuses that mean "this signed URL expired" or Range was rejected on live radio streams. */
const RETRYABLE_UPSTREAM_STATUS = new Set([403, 410]);
const RANGE_REJECTED_STATUS = new Set([400, 416]);

async function fetchUpstreamWithHeaderTimeout(
  upstreamFetch: ReturnType<typeof resolveEgressFetch>,
  url: string,
  init: RequestInit,
  outerSignal: AbortSignal,
): Promise<globalThis.Response> {
  const headerController = new AbortController();
  const onOuterAbort = () => headerController.abort();
  outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  const timer = setTimeout(() => headerController.abort(), HEADER_CONNECT_TIMEOUT_MS);
  timer.unref?.();
  try {
    return await upstreamFetch(url, { ...init, signal: headerController.signal });
  } finally {
    clearTimeout(timer);
    outerSignal.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Forward an audio stream with Range/206 passthrough (extracted from the
 * original NetEase stream route, same headers and response shape).
 *
 * `resolve` is called with the current attempt number: 0 for the first fetch
 * and 1 for a single retry after the upstream rejected an expiring signed URL
 * (QQ purl, Bilibili DASH, YouTube googlevideo). The original Range header is
 * kept for the retry so the player can continue seamlessly.
 */
export async function proxyAudioStream(
  req: Request,
  res: Response,
  resolve: (attempt: number) => Promise<UpstreamStream>,
): Promise<void> {
  const controller = new AbortController();
  const abortUpstream = () => {
    if (!res.writableEnded) controller.abort();
  };
  req.once("aborted", abortUpstream);
  res.once("close", abortUpstream);
  try {
    let upstream: globalThis.Response | null = null;
    let meta: UpstreamStream | null = null;
    let skipRange = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      meta = await resolve(attempt);
      if (controller.signal.aborted) return;
      const upstreamFetch = resolveEgressFetch({
        egress: meta.egress,
        allowInsecureTls: meta.allowInsecureTls,
        stripAuthOnRedirect: meta.stripAuthOnRedirect,
      });
      const includeRange = !skipRange && Boolean(req.headers.range);
      upstream = await fetchUpstreamWithHeaderTimeout(
        upstreamFetch,
        meta.url,
        {
          headers: {
            ...(meta.headers ?? {}),
            ...(includeRange && req.headers.range ? { Range: req.headers.range } : {}),
          },
        },
        controller.signal,
      );
      if (upstream.ok || upstream.status === 206) {
        const ct = upstream.headers.get("content-type")?.toLowerCase() ?? "";
        if (ct.startsWith("text/html") || ct.startsWith("application/json")) {
          await upstream.body?.cancel();
          upstream = null;
          throw new HttpError(502, "Upstream audio request failed", "AUDIO_UPSTREAM_FAILED");
        }
        break;
      }
      if (includeRange && RANGE_REJECTED_STATUS.has(upstream.status) && attempt === 0) {
        skipRange = true;
        await upstream.body?.cancel();
        upstream = null;
        continue;
      }
      if (!RETRYABLE_UPSTREAM_STATUS.has(upstream.status) || attempt === 1) break;
      await upstream.body?.cancel();
      upstream = null;
    }

    if (!upstream || !meta) {
      throw new HttpError(502, "Upstream audio request failed", "AUDIO_UPSTREAM_FAILED");
    }
    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel();
      throw new HttpError(502, "Upstream audio request failed", "AUDIO_UPSTREAM_FAILED");
    }

    res.status(upstream.status);
    if (meta.mimeType) {
      res.setHeader("content-type", meta.mimeType);
    } else {
      const contentType = upstream.headers.get("content-type");
      if (contentType) res.setHeader("content-type", contentType);
    }
    for (const header of ["content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    if (meta.bitrate) res.setHeader("x-aria-bitrate", String(meta.bitrate));
    if (meta.sampleRate) res.setHeader("x-aria-sample-rate", String(meta.sampleRate));
    if (meta.currentLevel) res.setHeader("x-aria-level", meta.currentLevel);
    const hasContentLength = Boolean(upstream.headers.get("content-length"));
    res.setHeader(
      "Cache-Control",
      hasContentLength ? `private, max-age=${meta.cacheMaxAgeSeconds ?? 600}` : "no-store",
    );

    if (req.method === "HEAD" || !upstream.body) {
      res.end();
      // Fetch uses GET to preserve upstream headers; HEAD must release its body.
      await upstream.body?.cancel();
      return;
    }
    res.flushHeaders?.();
    await pipeline(Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream<Uint8Array>), res);
  } catch (error) {
    if (controller.signal.aborted) return;
    // Once headers are sent Express cannot turn this into a JSON error; doing
    // so only logs ERR_HTTP_HEADERS_SENT and can leave the renderer with a
    // half-open media request. Tear the response down instead.
    if (!res.headersSent) throw error;
    res.destroy(error instanceof Error ? error : undefined);
  } finally {
    req.removeListener("aborted", abortUpstream);
    res.removeListener("close", abortUpstream);
  }
}
