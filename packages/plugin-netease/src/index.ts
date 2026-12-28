import { defineAriaPlugin, type PluginContributions } from "../../plugin-sdk/index";
import { neteaseSource } from "../../../server/sources/netease/source";

export default defineAriaPlugin(async () => {
  return {
    source: neteaseSource as unknown as PluginContributions["source"],
  };
});
