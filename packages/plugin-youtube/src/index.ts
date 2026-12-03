import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureYoutubeStateStore } from "../../../server/sources/youtube/client";
import { youtubeSource } from "../../../server/sources/youtube/source";
import type { StoredYoutubeOauth } from "../../../server/types";

export default defineAriaPlugin(async (ctx) => {
  configureYoutubeStateStore({
    readProxy: async () => {
      const config = await ctx.getConfig();
      return typeof config.proxyUrl === "string" && config.proxyUrl.trim()
        ? config.proxyUrl.trim()
        : null;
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
      return {
        cookie: cookieRaw ?? "",
        oauth,
      };
    },
    writeCookie: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
    },
    writeOauth: async (oauth: StoredYoutubeOauth | null, cookie?: string | null) => {
      if (oauth) {
        await ctx.secrets.set("oauth", JSON.stringify(oauth));
      } else {
        await ctx.secrets.delete("oauth");
      }
      if (typeof cookie === "string" && cookie.trim()) {
        await ctx.secrets.set("cookie", cookie.trim());
      }
    },
    clearAuth: async () => {
      await Promise.all([ctx.secrets.delete("cookie"), ctx.secrets.delete("oauth")]);
    },
  });

  return {
    source: youtubeSource as unknown as PluginContributions["source"],
  };
});
