import { version as appVersion } from "../../package.json";
import type { CommunityScriptProtocol, CommunityScriptRecord } from "./communityRuntime";
import type { PluginSummary } from "./manager";

export type CommunityShowcaseIconKey = "itunes" | "radio" | "lx" | "aurora" | "community";

export type CommunityShowcaseDefinition = {
  id: string;
  kind?: "community-script" | "aria-package";
  pluginId?: string;
  name: string;
  version: string;
  author: string;
  protocol: CommunityScriptProtocol | "aria-theme";
  tagline: string;
  description: string;
  iconKey: CommunityShowcaseIconKey;
  tags: string[];
  detectedHosts: string[];
  filename: string;
  code: string;
};

export type CommunityShowcasePlugin = CommunityShowcaseDefinition & {
  installed: boolean;
  installedScriptId: string | null;
  installedPluginId?: string | null;
  installedEnabled: boolean;
};

const ITUNES_PREVIEW_CODE = `/**
 * @name iTunes 全球试听
 * @version 1.1.0
 * @author Aria Community
 * @description 基于 Apple iTunes Search 公开接口的第三方 MusicFree 示例音源，免登录搜索全球曲目并试听高清 AAC 片段
 */
const axios = require("axios");

async function searchCountry(query, limit, offset, country) {
  const res = await axios.get("https://itunes.apple.com/search", {
    params: {
      term: query,
      media: "music",
      entity: "song",
      country,
      limit,
      offset,
    },
  });
  const list = Array.isArray(res.data && res.data.results) ? res.data.results : [];
  const data = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || !item.trackId || !item.previewUrl) continue;
    const artwork =
      typeof item.artworkUrl100 === "string"
        ? item.artworkUrl100.replace("100x100bb", "600x600bb")
        : undefined;
    data.push({
      id: String(item.trackId),
      title: String(item.trackName || "未知歌曲"),
      artist: String(item.artistName || "未知歌手"),
      album: String(item.collectionName || "iTunes Preview"),
      artwork,
      duration: Math.round(Number(item.trackTimeMillis || 0) / 1000),
      bitrate: 256000,
      availableLevels: ["standard", "higher", "exhigh"],
    });
  }
  return { rawCount: list.length, data };
}

async function lookupCountry(trackId, country) {
  const res = await axios.get("https://itunes.apple.com/lookup", {
    params: {
      id: trackId,
      entity: "song",
      country,
    },
  });
  const list = Array.isArray(res.data && res.data.results) ? res.data.results : [];
  const track = list[0];
  return track && track.previewUrl ? track.previewUrl : null;
}

module.exports = {
  platform: "iTunes 全球试听",
  version: "1.1.0",
  author: "Aria Community",
  description: "基于 Apple iTunes 公开接口的第三方示例音源，免登录即搜即听高清试听片段",
  srcUrl: "https://itunes.apple.com",
  async search(query, page, type) {
    if (type !== "music") {
      return { isEnd: true, data: [] };
    }
    const limit = 20;
    const offset = Math.max(0, (Number(page || 1) - 1) * limit);
    let result = await searchCountry(query, limit, offset, "hk");
    if (result.data.length === 0) {
      result = await searchCountry(query, limit, offset, "us");
    }
    return {
      isEnd: result.rawCount < limit,
      data: result.data,
    };
  },
  async getMediaSource(musicItem) {
    const trackId = musicItem && musicItem.id ? musicItem.id : "";
    let url = await lookupCountry(trackId, "hk");
    if (!url) {
      url = await lookupCountry(trackId, "us");
    }
    if (!url) {
      return null;
    }
    return {
      url,
      mimeType: "audio/mp4",
      bitrate: 256000,
      currentLevel: "exhigh",
    };
  },
};
`;

const RADIO_BROWSER_CODE = `/**
 * @name 全球开放电台
 * @version 1.2.1
 * @author Aria Community
 * @description 连接 Radio Browser 开源公共电台目录，免登录搜索 DJ / 流行 / 爵士 / 古典电台并直连实时音频流
 */
const axios = require("axios");

const DEAD_HOSTS = ["lhttp-hw.qtfm.cn", "0nlineradio.radioho.st", "rautemusik.fm"];

const ZH_TAG_MAP = {
  "dj": "dance",
  "DJ": "dance",
  "舞曲": "dance",
  "慢摇": "dance",
  "电音": "electronic",
  "电子": "electronic",
  "流行": "pop",
  "爵士": "jazz",
  "轻音乐": "ambient",
  "纯音乐": "instrumental",
  "古典": "classical",
  "摇滚": "rock",
  "民谣": "folk",
  "说唱": "hiphop",
  "嘻哈": "hiphop",
  "华语": "chinese",
  "中文": "chinese",
  "国语": "chinese",
  "粤语": "cantopop",
  "日语": "anime",
  "动漫": "anime",
  "助眠": "sleep",
  "睡眠": "sleep",
  "新闻": "news",
  "怀旧": "oldies",
  "经典": "oldies",
  "电台": "music",
  "音乐": "music",
};

function isDirectPlayableStation(station) {
  if (!station || !station.stationuuid) return false;
  if (station.lastcheckok !== 1 || station.hls === 1) return false;
  const title = String(station.name || "").trim();
  if (!title || title.length > 80) return false;
  const streamUrl = String(station.url_resolved || station.url || "").trim();
  if (!/^https?:\\/\\//i.test(streamUrl)) return false;
  if (/\\.(m3u8|m3u|pls|asx)(\\?|$)/i.test(streamUrl)) return false;
  const lowerUrl = streamUrl.toLowerCase();
  for (let i = 0; i < DEAD_HOSTS.length; i += 1) {
    if (lowerUrl.indexOf(DEAD_HOSTS[i]) !== -1) return false;
  }
  return true;
}

function levelsFromBitrate(kbps) {
  if (kbps >= 256) return ["standard", "higher", "exhigh"];
  if (kbps >= 160) return ["standard", "higher"];
  return ["standard"];
}

function mapStations(stations) {
  const data = [];
  for (let i = 0; i < stations.length; i += 1) {
    const station = stations[i];
    if (!isDirectPlayableStation(station)) continue;
    const kbps = Number(station.bitrate || 0) || 128;
    data.push({
      id: String(station.stationuuid),
      title: String(station.name || "开放电台").trim(),
      artist: String(station.country || station.language || "Online Radio"),
      album: String(station.tags || "Radio Browser").split(",").slice(0, 2).join(" · ") || "Radio Browser",
      artwork: typeof station.favicon === "string" && station.favicon.startsWith("http") ? station.favicon : undefined,
      duration: 0,
      bitrate: kbps > 0 ? kbps * 1000 : undefined,
      availableLevels: levelsFromBitrate(kbps),
    });
  }
  return data;
}

module.exports = {
  platform: "全球开放电台",
  version: "1.2.1",
  author: "Aria Community",
  description: "连接 Radio Browser 开源公共电台目录，免登录搜索并直连全球高可用 MP3 音乐广播流",
  srcUrl: "https://de1.api.radio-browser.info",
  async search(query, page, type) {
    if (type !== "music") {
      return { isEnd: true, data: [] };
    }
    const limit = 30;
    const offset = Math.max(0, (Number(page || 1) - 1) * limit);
    const trimmed = String(query || "").trim();
    const res = await axios.get("https://de1.api.radio-browser.info/json/stations/search", {
      params: {
        name: trimmed,
        codec: "MP3",
        limit,
        offset,
        hidebroken: true,
        order: "clickcount",
        reverse: true,
      },
    });
    let rawList = Array.isArray(res.data) ? res.data : [];
    let data = mapStations(rawList);

    if (data.length === 0 && trimmed) {
      const mappedTag = ZH_TAG_MAP[trimmed] || ZH_TAG_MAP[trimmed.toLowerCase()] || trimmed;
      const tagRes = await axios.get("https://de1.api.radio-browser.info/json/stations/search", {
        params: {
          tag: mappedTag,
          codec: "MP3",
          limit,
          offset,
          hidebroken: true,
          order: "clickcount",
          reverse: true,
        },
      });
      rawList = Array.isArray(tagRes.data) ? tagRes.data : [];
      data = mapStations(rawList);
    }

    if (data.length === 0) {
      const fallbackRes = await axios.get("https://de1.api.radio-browser.info/json/stations/search", {
        params: {
          tag: "music",
          codec: "MP3",
          limit,
          offset,
          hidebroken: true,
          order: "clickcount",
          reverse: true,
        },
      });
      rawList = Array.isArray(fallbackRes.data) ? fallbackRes.data : [];
      data = mapStations(rawList);
    }

    return {
      isEnd: rawList.length < limit,
      data,
    };
  },
  async getMediaSource(musicItem) {
    const id = encodeURIComponent(String((musicItem && musicItem.id) || ""));
    const res = await axios.get("https://de1.api.radio-browser.info/json/stations/byuuid/" + id);
    const list = Array.isArray(res.data) ? res.data : [];
    const station = list[0];
    const url = station && (station.url_resolved || station.url);
    if (!url) return null;
    const kbps = Number(station.bitrate || 0) || 128;
    const levels = levelsFromBitrate(kbps);
    return {
      url,
      mimeType: "audio/mpeg",
      bitrate: kbps > 0 ? kbps * 1000 : undefined,
      currentLevel: levels[levels.length - 1],
      headers: {
        "User-Agent": "Aria/${appVersion}",
        "Icy-MetaData": "0",
      },
    };
  },
};
`;

const AURORA_LAYOUT_DEMO_CODE = `/**
 * @name 流光百变布局
 * @version 1.1.0
 * @domain ui-theme
 * @description 示范第三方排版重排与视觉美化扩展：一键切换顶部导航、黑胶舞台、镜像分栏与 6 套极光暗金配色
 */
import { defineAriaPlugin } from "aria-plugin-sdk";

export default defineAriaPlugin(async () => ({
  uiTheme: {
    getStylesheet(config) {
      return {
        css: \`
          :root { --aria-accent: \${config.preset === "vinyl-noir" ? "#b45309" : "#0d9488"}; }
          .aria-fruit-wash, .home-ambient::before { animation: aria-aurora-drift 22s ease-in-out infinite; }
        \`,
        layout: {
          navPosition: config.navPosition || "top",             // "top" | "floating-top"
          playerLayout: config.playerLayout || "classic",       // "classic" | "vinyl" | "mirrored" | "theater" | "compact"
          sidePanelPosition: config.sidePanelPosition || "right",// "right" | "left" | "hidden"
          cornerStyle: config.cornerStyle || "soft",            // "soft" | "round" | "sharp"
          density: config.density || "comfortable",             // "comfortable" | "compact"
          lyricsAlign: config.lyricsAlign || "left",            // "left" | "center"
        },
        attributes: { preset: String(config.preset || "aurora") },
      };
    },
  },
}));
`;

export const COMMUNITY_SHOWCASE_DEFINITIONS: CommunityShowcaseDefinition[] = [
  {
    id: "radiobrowser-open",
    kind: "community-script",
    name: "全球开放电台",
    version: "1.2.1",
    author: "Aria Community",
    protocol: "musicfree",
    tagline: "音源示范 · DJ / 流行 / 爵士开放电台直连",
    description:
      "第三方音源开发示范：连接 Radio Browser 公共索引（de1.api.radio-browser.info），支持标准音质档位、实时频谱解码与中文分类搜索，免登录直听全球电台。",
    iconKey: "radio",
    tags: ["音源示范", "DJ / 电台", "实时频谱"],
    detectedHosts: ["de1.api.radio-browser.info"],
    filename: "radiobrowser-open.js",
    code: RADIO_BROWSER_CODE,
  },
  {
    id: "aurora-layout",
    kind: "aria-package",
    pluginId: "aria.theme.aurora",
    name: "流光百变布局",
    version: "1.1.0",
    author: "Aria Official Demo",
    protocol: "aria-theme",
    tagline: "排版美化示范 · 左侧栏 / 旋转黑胶 / 镜像剧场 / 6 套配色",
    description:
      "界面重排与美化开发示范：通过 ui-theme 协议零重启切换顶部导航、黑胶旋转唱片舞台、镜像/剧场排版、侧栏方位、锐利直角与 6 套极光暗金配色。",
    iconKey: "aurora",
    tags: ["排版美化示范", "黑胶舞台", "零网络权限"],
    detectedHosts: [],
    filename: "aria.theme.aurora.aria",
    code: AURORA_LAYOUT_DEMO_CODE,
  },
];

export const LEGACY_COMMUNITY_SHOWCASE_DEFINITIONS: CommunityShowcaseDefinition[] = [
  {
    id: "itunes-preview",
    kind: "community-script",
    name: "iTunes 全球试听",
    version: "1.1.0",
    author: "Aria Community",
    protocol: "musicfree",
    tagline: "Apple iTunes 公开曲库搜索 + 高清试听直连示例",
    description:
      "基于 MusicFree 独立音源协议编写，展示如何在 QuickJS-WASM 沙箱中通过白名单域名检索外部公开曲库、返回 600px 封面并直接在搜索与播放页试听。",
    iconKey: "itunes",
    tags: ["MusicFree 音源", "免登录即搜", "开源示例"],
    detectedHosts: ["itunes.apple.com"],
    filename: "itunes-preview.js",
    code: ITUNES_PREVIEW_CODE,
  },
];

export function getCommunityShowcaseById(id: string): CommunityShowcaseDefinition | null {
  return (
    COMMUNITY_SHOWCASE_DEFINITIONS.find((item) => item.id === id) ??
    LEGACY_COMMUNITY_SHOWCASE_DEFINITIONS.find((item) => item.id === id) ??
    null
  );
}

export function listCommunityShowcase(
  installedScripts: CommunityScriptRecord[],
  installedPackages: PluginSummary[] = [],
): CommunityShowcasePlugin[] {
  return COMMUNITY_SHOWCASE_DEFINITIONS.map((def) => {
    if (def.kind === "aria-package" && def.pluginId) {
      const pkgMatch = installedPackages.find((pkg) => pkg.id === def.pluginId);
      return {
        ...def,
        installed: Boolean(pkgMatch),
        installedScriptId: null,
        installedPluginId: pkgMatch?.id ?? null,
        installedEnabled: Boolean(pkgMatch?.enabled),
      };
    }
    const match = installedScripts.find(
      (script) => script.protocol === def.protocol && script.name === def.name,
    );
    return {
      ...def,
      installed: Boolean(match),
      installedScriptId: match?.id ?? null,
      installedPluginId: null,
      installedEnabled: Boolean(match?.enabled),
    };
  });
}
