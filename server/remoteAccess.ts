import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataDir } from "./utils/paths";
import type { RequestHandler } from "express";

// Remote access lets a phone (Aria mobile) reach this server over the LAN.
// Config lives in <dataDir>/remote.json and is written either by the desktop
// app (settings toggle) or by hand for standalone server usage. When enabled
// the server binds 0.0.0.0 and every /api request must carry the token unless
// it originates from the loopback interface (the desktop's own renderer).

export type RemoteAccessConfig = {
  enabled: boolean;
  token: string;
};

const remoteAccessFile = path.join(dataDir, "remote.json");

function envEnabled(): boolean | null {
  const raw = process.env.ARIA_REMOTE_ENABLED;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return null;
}

export function generateRemoteToken(): string {
  return randomBytes(16).toString("base64url");
}

export function loadRemoteAccessConfig(): RemoteAccessConfig {
  const config: RemoteAccessConfig = { enabled: false, token: "" };
  try {
    const parsed = JSON.parse(readFileSync(remoteAccessFile, "utf8")) as Partial<RemoteAccessConfig>;
    if (typeof parsed.enabled === "boolean") config.enabled = parsed.enabled;
    if (typeof parsed.token === "string") config.token = parsed.token;
  } catch {
    // Missing or unreadable file: defaults below apply.
  }

  const envToggle = envEnabled();
  if (envToggle !== null) config.enabled = envToggle;
  const envToken = process.env.ARIA_REMOTE_TOKEN;
  if (envToken) config.token = envToken;

  // A standalone server that is told to enable remote access without a token
  // mints one so the QR/manual pairing flow always has something to show.
  if (config.enabled && !config.token) config.token = generateRemoteToken();
  return config;
}

export function loopbackAddress(requested: string | undefined): boolean {
  if (!requested) return false;
  return (
    requested === "127.0.0.1" ||
    requested === "::1" ||
    requested === "::ffff:127.0.0.1"
  );
}

const desktopHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const mobileOrigins = new Set(["capacitor://localhost", "http://localhost", "https://localhost"]);

export function apiAccessGuard(
  getConfig: () => RemoteAccessConfig,
  desktopSession = process.env.ARIA_DESKTOP_SESSION ?? "",
  devUrl = process.env.ARIA_DEV_SERVER_URL,
): RequestHandler {
  const devOrigins = new Set(["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]);
  if (devUrl) {
    const url = new URL(devUrl);
    if (desktopHosts.has(url.hostname) && /^https?:$/.test(url.protocol)) devOrigins.add(url.origin);
  }
  return (req, res, next) => {
    const local = loopbackAddress(req.ip);
    const config = getConfig();
    const origin = req.headers.origin;
    const preflight = req.method === "OPTIONS" && Boolean(req.headers["access-control-request-method"]);
    const desktop = local && matchesRemoteToken(desktopSession, req.get("x-aria-desktop") ?? "");
    // Reject before CORS or body parsing. A non-browser local player (mpv,
    // CLI, internal media requests) does not send an Origin or fetch metadata.
    const trustedOrigin = origin === "null" ? desktop || (local && preflight && !!desktopSession)
      : origin ? (local && devOrigins.has(origin)) || (!local && config.enabled && mobileOrigins.has(origin))
        : desktop || !local || !req.get("sec-fetch-site") || req.get("sec-fetch-site") === "same-origin";
    if ((local && !desktopHosts.has(req.hostname)) || !trustedOrigin) {
      res.status(403).json({ error: "禁止来自此来源的访问", code: "API_ORIGIN_DENIED" });
      return;
    }
    if (local || preflight || (req.path === "/health" && req.method === "GET")) {
      next();
      return;
    }
    if (!config.enabled || !matchesRemoteToken(config.token, extractRequestToken(req.headers, req.query.token))) {
      res.status(401).json({ error: "Unauthorized", code: "REMOTE_TOKEN_REQUIRED" });
      return;
    }
    if (/^\/remote-access\/?$/i.test(req.path)) {
      res.status(403).json({ error: "仅本机可管理配对信息", code: "LOCAL_ONLY" });
      return;
    }
    next();
  };
}

export function extractRequestToken(headers: { authorization?: string }, queryToken: unknown): string {
  const header = headers.authorization;
  if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  return typeof queryToken === "string" ? queryToken : "";
}

export function matchesRemoteToken(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, providedBuffer);
}

export function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}
