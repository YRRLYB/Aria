import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureBilibiliCookieStore } from "../../../server/sources/bilibili/client";
import { bilibiliSource } from "../../../server/sources/bilibili/source";

export default defineAriaPlugin(async (ctx) => {
  configureBilibiliCookieStore({
    read: async () => {
      const secret = await ctx.secrets.get("cookie");
      if (secret && secret.trim()) return secret;
      const hostAuth = await ctx.host?.getSourceAuth().catch(() => null);
      return typeof hostAuth?.bilibiliCookie === "string" ? hostAuth.bilibiliCookie.trim() : "";
    },
    write: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
      await ctx.host?.setSourceAuth({ bilibiliCookie: cookie });
    },
    clear: async () => {
      await Promise.all([
        ctx.secrets.delete("cookie"),
        ctx.host?.setSourceAuth({ bilibiliCookie: null }),
      ]);
    },
  });

  return {
    source: bilibiliSource as unknown as PluginContributions["source"],
  };
});
