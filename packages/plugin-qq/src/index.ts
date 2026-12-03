import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureQqCookieStore } from "../../../server/sources/qq/client";
import { qqSource } from "../../../server/sources/qq/source";

export default defineAriaPlugin(async (ctx) => {
  configureQqCookieStore({
    read: async () => await ctx.secrets.get("cookie"),
    write: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
    },
    clear: async () => {
      await ctx.secrets.delete("cookie");
    },
  });

  return {
    source: qqSource as unknown as PluginContributions["source"],
  };
});
