/**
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
