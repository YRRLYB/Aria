/**
 * @name 全球开放电台
 * @version 1.1.0
 * @author Aria Community
 * @description 连接 Radio Browser 开源公共电台目录，搜索全球网络音乐电台并直连收听
 */
const axios = require("axios");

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
};

function isDirectPlayableStation(station) {
  if (!station || !station.stationuuid) return false;
  if (station.lastcheckok === 0) return false;
  const streamUrl = String(station.url_resolved || station.url || "").trim();
  if (!/^https?:\/\//i.test(streamUrl)) return false;
  if (/\.(m3u8|m3u|pls|asx)(\?|$)/i.test(streamUrl)) return false;
  return true;
}

function mapStations(stations) {
  const data = [];
  for (let i = 0; i < stations.length; i += 1) {
    const station = stations[i];
    if (!isDirectPlayableStation(station)) continue;
    data.push({
      id: String(station.stationuuid),
      title: String(station.name || "开放电台"),
      artist: String(station.country || station.language || "Online Radio"),
      album: String(station.tags || "Radio Browser").split(",").slice(0, 2).join(" · ") || "Radio Browser",
      artwork: typeof station.favicon === "string" && station.favicon.startsWith("http") ? station.favicon : undefined,
      duration: 0,
    });
  }
  return data;
}

function inferRadioMimeType(station, url) {
  const codec = String((station && station.codec) || "").toLowerCase();
  if (codec.indexOf("aac") !== -1) return "audio/aac";
  if (codec.indexOf("ogg") !== -1 || codec.indexOf("opus") !== -1) return "audio/ogg";
  if (codec.indexOf("flac") !== -1) return "audio/flac";
  if (codec.indexOf("mp3") !== -1) return "audio/mpeg";
  if (/\.aac(\?|$)/i.test(url)) return "audio/aac";
  if (/\.(ogg|opus)(\?|$)/i.test(url)) return "audio/ogg";
  if (/\.flac(\?|$)/i.test(url)) return "audio/flac";
  return "audio/mpeg";
}

module.exports = {
  platform: "全球开放电台",
  version: "1.1.0",
  author: "Aria Community",
  description: "连接 Radio Browser 开源公共电台目录，免登录搜索并直连全球音乐广播流",
  srcUrl: "https://de1.api.radio-browser.info",
  async search(query, page, type) {
    if (type !== "music") {
      return { isEnd: true, data: [] };
    }
    const limit = 20;
    const offset = Math.max(0, (Number(page || 1) - 1) * limit);
    const trimmed = String(query || "").trim();
    const res = await axios.get("https://de1.api.radio-browser.info/json/stations/search", {
      params: {
        name: trimmed,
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
      mimeType: inferRadioMimeType(station, String(url)),
    };
  },
};
