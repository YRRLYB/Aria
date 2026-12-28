/**
 * @name Studio Discovery
 * @version 1.0.0
 * @description 轮换推荐、漫游和榜单
 * @ariaCapabilities daily, roam, discovery, playlists
 */
const songs = ["清晨", "日落", "星夜"].map((title, index) => ({
  id: String(index + 1), title, artist: "山谷工作室", duration: 180 + index,
}));
const lists = [{ id: "p1", name: "今日精选", trackCount: songs.length }];

module.exports = {
  async search(query, page, type, options = {}) {
    const data = type === "playlist" ? lists : songs;
    const matches = data.filter(item =>
      aria.normalizeQuery([item.title, item.artist, item.name].join(" ")).includes(aria.normalizeQuery(query)));
    return aria.page(matches, page, options.limit, options.offset);
  },
  async getDiscovery() {
    return { quickPicks: songs.slice(0, 1), trendingTracks: songs, charts: lists,
      playlists: lists, moods: [{ id: "night", name: "夜色", query: "星夜" }] };
  },
  async getPlaylists() { return lists; },
  async getPlaylistTracks(id) { return { tracks: id === "p1" ? songs : [] }; },
  async getDailyRecommendTracks() { return songs.slice(0, 2); },
  async getRoamTracks(limit, excludeIds) {
    return songs.filter(item => !excludeIds.includes(item.id)).slice(0, limit);
  },
  async getMediaSource(item, quality, options) {
    // 接入你有权分发的服务后，返回 { url, bitrate, sampleRate, mimeType }。
    return null;
  },
};
