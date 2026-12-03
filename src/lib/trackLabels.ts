import type { Track } from "@/data/music";

export const sourceLabel: Record<string, string> = {
  local: "本地",
  cloud: "云盘",
  netease: "网易云",
  qq: "QQ音乐",
  bilibili: "B站",
  youtube: "YouTube",
  subsonic: "私有云",
  webdav: "WebDAV",
  privateCloud: "私有云",
  "super-mix": "Super混合",
};

const dynamicSourceLabels: Record<string, string> = {};

/** 将插件源码名称精简为音源栏适合展示的名称（去掉冗余的“(社区)”后缀）。 */
export function formatPluginSourceDisplayName(rawName: string): string {
  return rawName
    .trim()
    .replace(/\s*[（(]社区[）)]\s*$/u, "")
    .trim();
}

export function setDynamicSourceLabels(labels: Record<string, string>) {
  for (const key of Object.keys(dynamicSourceLabels)) {
    delete dynamicSourceLabels[key];
  }
  for (const [key, value] of Object.entries(labels)) {
    const formatted = formatPluginSourceDisplayName(value);
    if (formatted) {
      dynamicSourceLabels[key] = formatted;
    }
  }
}

export function getSourceLabel(source: Track["source"] | string): string {
  if (source in sourceLabel) {
    return sourceLabel[source]!;
  }
  if (source in dynamicSourceLabels) {
    return dynamicSourceLabels[source]!;
  }
  if (source.startsWith("plugin:")) {
    const lower = source.toLowerCase();
    if (lower.includes("itunes")) return "iTunes 全球试听";
    if (lower.includes("radio")) return "全球开放电台";
    if (lower.includes("lx")) return "LX 换源";
    const shortId = source
      .slice("plugin:".length)
      .replace(/^mf-/i, "")
      .replace(/^community\./i, "");
    return shortId || "扩展音源";
  }
  return source;
}
