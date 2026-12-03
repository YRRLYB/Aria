import { createHash } from "node:crypto";
import { defineAriaPlugin, type PlaybackBusEvent } from "../../plugin-sdk/index";

type LastfmConfig = {
  apiKey?: string;
  apiSecret?: string;
  sessionKey?: string;
  enableNowPlaying?: boolean;
  endpoint?: string;
};

export function computeLastfmApiSig(
  params: Record<string, string>,
  apiSecret: string,
): string {
  const base = Object.keys(params)
    .filter((key) => key !== "format" && key !== "callback")
    .sort()
    .map((key) => `${key}${params[key]}`)
    .join("");
  return createHash("md5").update(`${base}${apiSecret}`, "utf8").digest("hex");
}

function buildTrackKey(event: PlaybackBusEvent): string {
  return `${event.track.source ?? ""}:${event.track.externalId ?? ""}:${event.track.title}:${event.track.artist}`;
}

export default defineAriaPlugin(async (ctx) => {
  let scrobbledTrackKey: string | null = null;
  let lastStartedTrackKey: string | null = null;

  async function resolveCredentials(): Promise<{
    apiKey: string;
    apiSecret: string;
    sessionKey: string;
    enableNowPlaying: boolean;
    endpoint: string;
  } | null> {
    const config = (await ctx.getConfig().catch(() => ({}))) as LastfmConfig;
    const apiKey =
      (typeof config.apiKey === "string" ? config.apiKey.trim() : "") ||
      ((await ctx.secrets.get("apiKey")) ?? "").trim();
    const apiSecret =
      (typeof config.apiSecret === "string" ? config.apiSecret.trim() : "") ||
      ((await ctx.secrets.get("apiSecret")) ?? "").trim();
    const sessionKey =
      (typeof config.sessionKey === "string" ? config.sessionKey.trim() : "") ||
      ((await ctx.secrets.get("sessionKey")) ?? "").trim();
    if (!apiKey || !apiSecret || !sessionKey) return null;

    const endpoint =
      typeof config.endpoint === "string" && config.endpoint.trim()
        ? config.endpoint.trim()
        : "https://ws.audioscrobbler.com/2.0/";

    return {
      apiKey,
      apiSecret,
      sessionKey,
      enableNowPlaying: config.enableNowPlaying !== false,
      endpoint,
    };
  }

  async function postSigned(
    endpoint: string,
    params: Record<string, string>,
    apiSecret: string,
  ): Promise<void> {
    const apiSig = computeLastfmApiSig(params, apiSecret);
    const body = new URLSearchParams({
      ...params,
      api_sig: apiSig,
      format: "json",
    }).toString();

    await ctx.http.fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      timeoutMs: 8_000,
    });
  }

  return {
    httpIntegration: {
      async onPlaybackEvent(event: PlaybackBusEvent) {
        if (!event.track?.title?.trim()) return;
        const creds = await resolveCredentials();
        if (!creds) return;

        const trackKey = buildTrackKey(event);
        const artist = event.track.artist?.trim() || "Unknown Artist";
        const track = event.track.title.trim();

        if (event.type === "track_start") {
          if (trackKey !== lastStartedTrackKey) {
            scrobbledTrackKey = null;
          }
          lastStartedTrackKey = trackKey;
          if (!creds.enableNowPlaying) return;
          const params: Record<string, string> = {
            method: "track.updateNowPlaying",
            artist,
            track,
            api_key: creds.apiKey,
            sk: creds.sessionKey,
          };
          if (event.track.album?.trim()) params.album = event.track.album.trim();
          if (typeof event.durationSec === "number" && event.durationSec >= 1) {
            params.duration = String(Math.round(event.durationSec));
          }
          await postSigned(creds.endpoint, params, creds.apiSecret);
          return;
        }

        if (event.scrobbleEligible && scrobbledTrackKey !== trackKey) {
          scrobbledTrackKey = trackKey;
          const params: Record<string, string> = {
            method: "track.scrobble",
            artist,
            track,
            timestamp: String(Math.floor(Date.now() / 1000)),
            api_key: creds.apiKey,
            sk: creds.sessionKey,
          };
          if (event.track.album?.trim()) params.album = event.track.album.trim();
          if (typeof event.durationSec === "number" && event.durationSec >= 1) {
            params.duration = String(Math.round(event.durationSec));
          }
          await postSigned(creds.endpoint, params, creds.apiSecret);
        }
      },
    },
  };
});
