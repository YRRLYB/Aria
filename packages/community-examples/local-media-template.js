/**
 * @name Local Media Notes
 * @author Aria
 * @version 1.0.0
 * @description 读取所选文件夹中描述文件引用的本地歌曲，跳过音效。可按自己的曲库格式修改解析规则。
 * @ariaCapabilities local-media
 *
 * 文件夹由用户逐次选择。每批只包含一组目录中的媒体文件名、临时 ID 和
 * .osu / .cue / .m3u / .m3u8 的文本开头。脚本没有文件系统或联网权限。
 */
function readNotes(file) {
  const rows = file.text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries = [];
  if (/\.osu$/i.test(file.name)) {
    const fields = {};
    let section = "";
    for (const row of rows) {
      const line = row.trim();
      if (line.startsWith("[")) section = line.toLowerCase();
      if (section === "[general]" || section === "[metadata]") {
        const split = line.indexOf(":");
        if (split > 0) fields[line.slice(0, split).trim()] = line.slice(split + 1).trim();
      } else if (section === "[events]" && !fields.cover) {
        const bg = /^(?:0|Background)\s*,\s*0\s*,\s*"([^"]+)"/i.exec(line);
        if (bg) fields.cover = bg[1];
      }
    }
    entries.push({ file: fields.AudioFilename, image: fields.cover,
      title: fields.TitleUnicode || fields.Title, artist: fields.ArtistUnicode || fields.Artist,
      album: fields.Source || "osu!" });
  } else {
    for (const row of rows) {
      const line = row.trim();
      if (!line || line.startsWith("#")) continue;
      const cue = /^FILE\s+"([^"]+)"/i.exec(line);
      if (cue || !/\.cue$/i.test(file.name)) entries.push({ file: cue ? cue[1] : line });
    }
  }
  return entries;
}

module.exports = {
  importLocalMedia(folders) {
    const result = [];
    for (const folder of folders) {
      const key = value => String(value || "").trim().replace(/^"|"$/g, "").replace(/^\.([\\/])/, "").toLowerCase();
      const audio = new Map(folder.audio.map(file => [key(file.name), file.id]));
      const images = new Map(folder.images.map(file => [key(file.name), file.id]));
      for (const file of folder.descriptors) {
        for (const item of readNotes(file)) {
          const audioId = audio.get(key(item.file));
          if (audioId) result.push({ audioId, imageId: images.get(key(item.image)),
            title: item.title, artist: item.artist, album: item.album });
        }
      }
    }
    return result;
  },
};
