/**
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
