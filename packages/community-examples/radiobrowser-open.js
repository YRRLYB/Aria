/**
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
  if (!/^https?:\/\//i.test(streamUrl)) return false;
  if (/\.(m3u8|m3u|pls|asx)(\?|$)/i.test(streamUrl)) return false;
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
        "User-Agent": "Aria/0.9.2",
        "Icy-MetaData": "0",
      },
    };
  },
};
