import type { CommunityScriptProtocol, CommunityScriptRecord } from "./communityRuntime";

export type CommunityShowcaseIconKey = "itunes" | "radio" | "lx" | "community";

export type CommunityShowcaseDefinition = {
  id: string;
  name: string;
  version: string;
  author: string;
  protocol: CommunityScriptProtocol;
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
    };
  },
};
`;

const RADIO_BROWSER_CODE = `/**
 * @name 全球开放电台
 * @version 1.2.0
 * @author Aria Community
 * @description 连接 Radio Browser 开源公共电台目录，搜索全球网络音乐电台并直连收听
 */
const axios = require("axios");

const DEAD_HOSTS = ["lhttp-hw.qtfm.cn", "0nlineradio.radioho.st", "rautemusik.fm"];

const ZH_TAG_MAP = {
  "流行": "pop",
  "爵士": "jazz",
  "轻音乐": "ambient",
  "纯音乐": "instrumental",
  "古典": "classical",
  "摇滚": "rock",
  "电子": "electronic",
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

function mapStations(stations) {
  const data = [];
  for (let i = 0; i < stations.length; i += 1) {
    const station = stations[i];
    if (!isDirectPlayableStation(station)) continue;
    data.push({
      id: String(station.stationuuid),
      title: String(station.name || "开放电台").trim(),
      artist: String(station.country || station.language || "Online Radio"),
      album: String(station.tags || "Radio Browser").split(",").slice(0, 2).join(" · ") || "Radio Browser",
      artwork: typeof station.favicon === "string" && station.favicon.startsWith("http") ? station.favicon : undefined,
      duration: 0,
    });
  }
  return data;
}

module.exports = {
  platform: "全球开放电台",
  version: "1.2.0",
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
      const mappedTag = ZH_TAG_MAP[trimmed] || trimmed;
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
    return {
      url,
      mimeType: "audio/mpeg",
      headers: {
        "User-Agent": "Aria/0.9.2",
        "Icy-MetaData": "0",
      },
    };
  },
};
`;

const LX_RESOLVER_TEMPLATE_CODE = `/**
 * @name LX 换源参考模板
 * @description 开发者参考脚本：演示洛雪 LX 换源事件注册、音质映射与网络白名单访问，在播放页触发第三方换源时生效
 * @version 1.0.0
 * @author Aria Community
 */
const { EVENT_NAMES, on, send, request } = globalThis.lx;

on(EVENT_NAMES.request, ({ action, info }) => {
  if (action !== "musicUrl") {
    return Promise.reject(new Error("不支持的动作类型: " + action));
  }
  const musicInfo = (info && info.musicInfo) || {};
  const term = [musicInfo.name || "", musicInfo.singer || ""].join(" ").trim();
  if (!term) {
    return Promise.reject(new Error("缺少曲目标题或歌手信息"));
  }
  const query = encodeURIComponent(term);
  const url = "https://itunes.apple.com/search?term=" + query + "&media=music&entity=song&limit=1";
  return new Promise((resolve, reject) => {
    request(url, { method: "GET" }, (err, resp, body) => {
      if (err || !resp || resp.statusCode >= 400) {
        return reject(new Error("请求换源接口失败"));
      }
      const list = Array.isArray(body && body.results) ? body.results : [];
      const hit = list[0];
      if (!hit || !hit.previewUrl) {
        return reject(new Error("未匹配到可播放直链"));
      }
      resolve(hit.previewUrl);
    });
  });
});

send(EVENT_NAMES.inited, {
  openDevTools: false,
  sources: {
    kw: { name: "酷我兼容通道", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k"] },
    wy: { name: "网易云换源参考", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
  },
});
`;

export const COMMUNITY_SHOWCASE_DEFINITIONS: CommunityShowcaseDefinition[] = [
  {
    id: "itunes-preview",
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
  {
    id: "radiobrowser-open",
    name: "全球开放电台",
    version: "1.2.0",
    author: "Aria Community",
    protocol: "musicfree",
    tagline: "Radio Browser 全球音乐广播电台直连示例",
    description:
      "检索社区维护的开源公共电台索引（de1.api.radio-browser.info），在顶部搜索框按关键词搜电台并直接播放网络音频流。",
    iconKey: "radio",
    tags: ["MusicFree 音源", "开源电台", "直播流"],
    detectedHosts: ["de1.api.radio-browser.info"],
    filename: "radiobrowser-open.js",
    code: RADIO_BROWSER_CODE,
  },
  {
    id: "lx-resolver-template",
    name: "LX 换源参考模板",
    version: "1.0.0",
    author: "Aria Community",
    protocol: "lx",
    tagline: "洛雪协议（LX Music）换源取流与签名模板",
    description:
      "完整演示 globalThis.lx 事件监听、musicUrl 回调与域名白名单访问；安装后可用于换源匹配测试或作为编写自定义 LX 脚本的起点。",
    iconKey: "lx",
    tags: ["LX 换源解析", "开发模板", "沙箱隔离"],
    detectedHosts: ["itunes.apple.com"],
    filename: "lx-resolver-template.js",
    code: LX_RESOLVER_TEMPLATE_CODE,
  },
];

export function getCommunityShowcaseById(id: string): CommunityShowcaseDefinition | null {
  return COMMUNITY_SHOWCASE_DEFINITIONS.find((item) => item.id === id) ?? null;
}

export function listCommunityShowcase(
  installedScripts: CommunityScriptRecord[],
): CommunityShowcasePlugin[] {
  return COMMUNITY_SHOWCASE_DEFINITIONS.map((def) => {
    const match = installedScripts.find(
      (script) => script.protocol === def.protocol && script.name === def.name,
    );
    return {
      ...def,
      installed: Boolean(match),
      installedScriptId: match?.id ?? null,
      installedEnabled: Boolean(match?.enabled),
    };
  });
}
