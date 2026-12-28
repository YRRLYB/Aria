import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureQqCookieStore } from "../../../server/sources/qq/client";
import { qqSource } from "../../../server/sources/qq/source";

export default defineAriaPlugin(async (ctx) => {
  configureQqCookieStore({
    read: async () => {
      const secret = await ctx.secrets.get("cookie");
      if (secret && secret.trim()) return secret;
      const hostAuth = await ctx.host?.getSourceAuth().catch(() => null);
      return typeof hostAuth?.qqCookie === "string" && hostAuth.qqCookie.trim()
        ? hostAuth.qqCookie.trim()
        : null;
    },
    write: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
      await ctx.host?.setSourceAuth({ qqCookie: cookie });
    },
    clear: async () => {
      await Promise.all([
        ctx.secrets.delete("cookie"),
        ctx.host?.setSourceAuth({ qqCookie: null }),
      ]);
    },
  });

  return {
    source: qqSource as unknown as PluginContributions["source"],
  };
});
