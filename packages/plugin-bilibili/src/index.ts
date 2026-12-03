import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { configureBilibiliCookieStore } from "../../../server/sources/bilibili/client";
import { bilibiliSource } from "../../../server/sources/bilibili/source";

export default defineAriaPlugin(async (ctx) => {
  configureBilibiliCookieStore({
    read: async () => (await ctx.secrets.get("cookie")) ?? "",
    write: async (cookie: string) => {
      await ctx.secrets.set("cookie", cookie);
    },
    clear: async () => {
      await ctx.secrets.delete("cookie");
    },
  });

  return {
    source: bilibiliSource as unknown as PluginContributions["source"],
  };
});
