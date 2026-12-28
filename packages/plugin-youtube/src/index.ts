import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureYoutubeStateStore } from "../../../server/sources/youtube/client";
import { youtubeSource } from "../../../server/sources/youtube/source";
import type { StoredYoutubeOauth } from "../../../server/types";

export default defineAriaPlugin(async (ctx) => {
  (
    globalThis as { __ariaEnsureYoutubeProxyRelay?: (uri: string) => Promise<string | null> }
  ).__ariaEnsureYoutubeProxyRelay = async (uri: string) =>
    (await ctx.host?.resolveYoutubeProxyRelay(uri)) ?? null;

  configureYoutubeStateStore({
    readProxy: async () => {
      const config = await ctx.getConfig();
      if (typeof config.proxyUrl === "string" && config.proxyUrl.trim()) {
        return config.proxyUrl.trim();
      }
      return (await ctx.host?.getYoutubeProxy()) ?? null;
    },
    readAuth: async () => {
      const [cookieRaw, oauthRaw] = await Promise.all([
        ctx.secrets.get("cookie"),
        ctx.secrets.get("oauth"),
      ]);
      let oauth: StoredYoutubeOauth | null = null;
      if (oauthRaw) {
        try {
          oauth = JSON.parse(oauthRaw) as StoredYoutubeOauth;
        } catch {
          oauth = null;
        }
      }
      let cookie = cookieRaw ?? "";
      if (!cookie || !oauth) {
        const hostAuth = await ctx.host?.getSourceAuth().catch(() => null);
        if (!cookie && typeof hostAuth?.youtubeCookie === "string" && hostAuth.youtubeCookie.trim()) {
          cookie = hostAuth.youtubeCookie.trim();
        }
        if (!oauth && hostAuth?.youtubeOauth && typeof hostAuth.youtubeOauth === "object") {
          oauth = hostAuth.youtubeOauth as StoredYoutubeOauth;
        }
      }
      return {
        cookie,
        oauth,
      };
    },
    writeCookie: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
      await ctx.host?.setSourceAuth({ youtubeCookie: cookie });
    },
    writeOauth: async (oauth: StoredYoutubeOauth | null, cookie?: string | null) => {
      if (oauth) {
        await ctx.secrets.set("oauth", JSON.stringify(oauth));
      } else {
        await ctx.secrets.delete("oauth");
      }
      const nextCookie = typeof cookie === "string" && cookie.trim() ? cookie.trim() : null;
      if (nextCookie) {
        await ctx.secrets.set("cookie", nextCookie);
      }
      await ctx.host?.setSourceAuth({
        youtubeOauth: oauth,
        ...(nextCookie ? { youtubeCookie: nextCookie } : {}),
      });
    },
    clearAuth: async () => {
      await Promise.all([
        ctx.secrets.delete("cookie"),
        ctx.secrets.delete("oauth"),
        ctx.host?.setSourceAuth({ youtubeCookie: null, youtubeOauth: null }),
      ]);
    },
  });

  return {
    source: youtubeSource as unknown as PluginContributions["source"],
  };
});
