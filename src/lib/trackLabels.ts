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
};

export function getSourceLabel(source: Track["source"] | string): string {
  if (source in sourceLabel) {
    return sourceLabel[source]!;
  }
  if (source.startsWith("plugin:")) {
    const shortId = source.slice("plugin:".length);
    return shortId ? `插件·${shortId}` : "外部插件";
  }
  return source;
}
