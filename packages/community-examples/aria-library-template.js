/**
 * @name Aria Studio Library
 * @author Aria
 * @version 1.0.0
 * @description 一份可以离线调试的曲库模板。请接入自己获授权的内容。
 * @ariaCapabilities playlists, albums, artists, daily, roam, discovery
 */

// 演示数据只含元信息。换成你的目录服务后，在安装界面核对所需域名。
const artist = { id: "a1", name: "山谷工作室", description: "录音室作品与现场记录" };
const album = { id: "r1", name: "初夏", artist: artist.name, artistId: artist.id, trackCount: 2 };
const list = { id: "p1", name: "工作室精选", trackCount: 2 };
const tracks = ["清晨", "午后"].map((title, i) => ({
  id: String(i + 1), title, album: album.name, albumId: album.id,
  artist: artist.name, artistIds: [artist.id], duration: i ? 186 : 204,
  availableLevels: ["standard", "lossless"], currentLevel: "lossless",
  bitrate: 1411200, sampleRate: 44100,
}));

module.exports = {
  platform: "Aria Studio Library",
  async search(query, page, type, options = {}) {
    const records = { music: tracks, playlist: [list], album: [album], artist: [artist] }[type] || [];
    const key = aria.normalizeQuery(query);
    const matches = records.filter(r => aria.normalizeQuery([r.title, r.name, r.artist, r.album].join(" ")).includes(key));
    return aria.page(matches, page, options.limit || 24, options.offset);
  },
  async getMediaSource(item, quality, options) {
    // 真实服务可使用 await aria.request(url, { params: { id: item.id, level: options.level } })。
    // 成功时返回 { url: ... , mimeType: ... , bitrate: ... }。禁止向脚本粘贴账号凭据。
    return null;
  },
  async getLyric(item) {
    return { rawLrc: "" };
  },
  async getPlaylists() { return [list]; },
  async getPlaylistTracks(id) {
    return { title: list.name, tracks: id === list.id ? tracks : [] };
  },
  async getAlbum(id) {
    return { album, tracks: id === album.id ? tracks : [] };
  },
  async getArtistDetail(id) {
    return { artist, description: artist.description, sections: [] };
  },
  async getArtistTracks(id, limit, offset) {
    return { tracks: tracks.slice(offset, offset + limit), more: offset + limit < tracks.length };
  },
  async getArtistAlbums(id, limit, offset) {
    return { albums: offset === 0 ? [album] : [], more: false };
  },
  async getDiscovery() {
    return { quickPicks: tracks, playlists: [list], charts: [], trendingTracks: tracks.slice(0, 1),
      moods: [{ id: "morning", name: "早晨", query: "清晨" }] };
  },
  async getDailyRecommendTracks(options) { return tracks; },
  async getRoamTracks(limit, excludeIds) {
    return tracks.filter(track => !excludeIds.includes(track.id)).slice(0, limit);
  },
};
