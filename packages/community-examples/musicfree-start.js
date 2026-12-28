/**
 * @name My Collection
 * @version 1.0.0
 * @author Aria
 * @description 从一个关键词搜索开始
 */
const catalogue = [
  { id: "1", title: "清晨", artist: "山谷工作室", album: "初夏", duration: aria.durationSeconds("03:24") },
];

module.exports = {
  async search(query, page, type, options = {}) {
    if (type !== "music") return { data: [], isEnd: true };
    const matches = catalogue.filter(track =>
      aria.normalizeQuery(track.title + " " + track.artist).includes(aria.normalizeQuery(query))
    );
    return aria.page(matches, page, options.limit || 24, options.offset);
  },
  async getMediaSource(item, quality, options = {}) {
    // 在这里查询你自己的授权服务。安装时授予服务域名访问权限。
    // const res = await aria.request("https://media.example.org/audio", { params: { id: item.id, level: options.level } });
    // return res.ok ? { url: res.data.url, mimeType: res.data.mimeType } : null;
    return null;
  },
  async getLyric(item) { return { rawLrc: "" }; },
};
