/**
 * @name 全球开放电台
 * @version 1.0.0
 * @author Aria Community
 * @description 连接 Radio Browser 开源公共电台目录，搜索全球网络音乐电台并直连收听
 */
const axios = require("axios");

module.exports = {
  platform: "全球开放电台",
  version: "1.0.0",
  author: "Aria Community",
  description: "连接 Radio Browser 开源公共电台目录，免登录搜索并直连全球音乐广播流",
  srcUrl: "https://de1.api.radio-browser.info",
  async search(query, page, type) {
    if (type !== "music") {
      return { isEnd: true, data: [] };
    }
    const limit = 20;
    const offset = Math.max(0, (Number(page || 1) - 1) * limit);
    const res = await axios.get("https://de1.api.radio-browser.info/json/stations/search", {
      params: {
        name: query,
        limit,
        offset,
        hidebroken: true,
        order: "clickcount",
        reverse: true,
      },
    });
    const stations = Array.isArray(res.data) ? res.data : [];
    const data = [];
    for (let i = 0; i < stations.length; i += 1) {
      const station = stations[i];
      if (!station || !station.stationuuid || !(station.url_resolved || station.url)) continue;
      data.push({
        id: String(station.stationuuid),
        title: String(station.name || "开放电台"),
        artist: String(station.country || station.language || "Online Radio"),
        album: String(station.tags || "Radio Browser").split(",").slice(0, 2).join(" · ") || "Radio Browser",
        artwork: typeof station.favicon === "string" && station.favicon.startsWith("http") ? station.favicon : undefined,
        duration: 0,
      });
    }
    return {
      isEnd: stations.length < limit,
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
    };
  },
};
