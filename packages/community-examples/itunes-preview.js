/**
 * @name iTunes 全球试听
 * @version 1.0.0
 * @author Aria Community
 * @description 基于 Apple iTunes Search 公开接口的第三方 MusicFree 示例音源，免登录搜索全球曲目并试听高清 AAC 片段
 */
const axios = require("axios");

module.exports = {
  platform: "iTunes 全球试听",
  version: "1.0.0",
  author: "Aria Community",
  description: "基于 Apple iTunes 公开接口的第三方示例音源，免登录即搜即听高清试听片段",
  srcUrl: "https://itunes.apple.com",
  async search(query, page, type) {
    if (type !== "music") {
      return { isEnd: true, data: [] };
    }
    const limit = 20;
    const offset = Math.max(0, (Number(page || 1) - 1) * limit);
    const res = await axios.get("https://itunes.apple.com/search", {
      params: {
        term: query,
        media: "music",
        entity: "song",
        country: "cn",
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
    return {
      isEnd: list.length < limit,
      data,
    };
  },
  async getMediaSource(musicItem) {
    const res = await axios.get("https://itunes.apple.com/lookup", {
      params: {
        id: musicItem && musicItem.id ? musicItem.id : "",
        entity: "song",
      },
    });
    const list = Array.isArray(res.data && res.data.results) ? res.data.results : [];
    const track = list[0];
    if (!track || !track.previewUrl) {
      return null;
    }
    return {
      url: track.previewUrl,
      mimeType: "audio/mp4",
    };
  },
};
