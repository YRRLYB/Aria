/** QuickJS scripts are CommonJS. These declarations are also used by the
 * desktop workbench and the server so the advertised API stays executable. */
export const communityCapabilities = ["playlists", "albums", "artists", "daily", "roam", "discovery", "local-media"] as const;
export interface LocalMediaFolder {
  audio: { id: string; name: string }[];
  images: { id: string; name: string }[];
  descriptors: { name: string; text: string }[];
}
export interface LocalMediaSelection {
  audioId: string;
  imageId?: string;
  title?: string;
  artist?: string;
  album?: string;
}
export type CommunityCapability = typeof communityCapabilities[number];
export const communityMethods = {
  importLocalMedia: { label: "本地导入", args: [[{ audio: [{ id: "a1", name: "audio.ogg" }, { id: "a2", name: "hit.wav" }], images: [{ id: "i1", name: "art.jpg" }], descriptors: [{ name: "sample.osu", text: "[General]\nAudioFilename: audio.ogg\n[Metadata]\nTitle: 清晨\nArtist: 山谷工作室\n[Events]\n0,0,\"art.jpg\",0,0" }] }]], params: "folders", result: "{ audioId, imageId?, title?, artist?, album? }[]", hint: "声明 local-media。每个目录提供 audio、images、descriptors。只返回同一目录内的临时 ID，试跑使用虚拟文件。" },
  search: { label: "搜索", args: ["山谷", 1, "music", { limit: 24, offset: 0 }], params: "query, page, type, options", result: "{ data, isEnd }", hint: "type 支持 music、artist、album、playlist。page 从 1 开始，options 提供 limit、offset。" },
  getMediaSource: { label: "播放地址", args: [{ id: "1" }, "high", { level: "exhigh", refresh: false }], params: "item, quality, options", result: "{ url, mimeType?, bitrate?, currentLevel? } | null", hint: "item.id 是源内 ID。options.level 是六档音质之一，refresh 为 true 时重新解析。试跑只展示返回值。" },
  getLyric: { label: "歌词", args: [{ id: "1" }], params: "item", result: "{ rawLrc } | null", hint: "返回带时间戳的 LRC 字符串。没有歌词时返回 null。" },
  getPlaylists: { label: "歌单列表", args: [], params: "", result: "Playlist[]", hint: "声明 playlists。每项包含 id、name、trackCount，可附带 artwork。" },
  getPlaylistTracks: { label: "歌单曲目", args: ["p1"], params: "playlistId", result: "{ title?, tracks }", hint: "使用 getPlaylists 返回的原始 ID，按歌单顺序返回曲目。" },
  getArtistDetail: { label: "歌手详情", args: ["a1"], params: "artistId", result: "{ artist, description, sections }", hint: "声明 artists。sections 是包含 title 和 text 的数组。" },
  getArtistTracks: { label: "歌手歌曲", args: ["a1", 30, 0], params: "artistId, limit, offset", result: "{ tracks, more }", hint: "offset 从 0 开始。还有下一页时 more 为 true。" },
  getArtistAlbums: { label: "歌手专辑", args: ["a1", 30, 0], params: "artistId, limit, offset", result: "{ albums, more }", hint: "专辑至少要有 id 和 name，建议标明 artistId。" },
  getAlbum: { label: "专辑详情", args: ["r1"], params: "albumId", result: "{ album, tracks }", hint: "声明 albums。曲目按碟号、曲序排列，duration 使用秒。" },
  getDiscovery: { label: "探索", args: [], params: "", result: "{ quickPicks, trendingTracks, charts, playlists, moods }", hint: "声明 discovery。榜单和歌单使用 Playlist，moods 包含 id、name 和 query。" },
  getDailyRecommendTracks: { label: "每日推荐", args: [{ refresh: false }], params: "options", result: "Track[]", hint: "声明 daily。refresh 表示用户主动刷新。" },
  getRoamTracks: { label: "漫游", args: [20, ["1"]], params: "limit, excludeIds", result: "Track[]", hint: "声明 roam。排除最近播过的源内 ID，数量不超过 limit。" },
} as const;
export type CommunityMethod = keyof typeof communityMethods;
