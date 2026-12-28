import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { LocalMediaFolder, LocalMediaSelection } from "../../packages/plugin-sdk/community";
import { isAudioFileName, scanAudioFiles } from "../musicScanner";
import type { ScannedTrack } from "../types";
import { HttpError } from "../utils/httpError";

type BatchDir = { directory: string; folder: LocalMediaFolder };
const descriptorPattern = /\.(?:osu|cue|m3u8?)$/i;
const artPattern = /\.(?:png|jpe?g|webp)$/i;
const invalid = (message: string) => new HttpError(400, message, "INVALID_LOCAL_MEDIA");

function contained(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}
async function regularFile(root: string, filename: string) {
  try {
    const info = await lstat(filename);
    return info.isFile() && !info.isSymbolicLink() && contained(root, await realpath(filename));
  } catch { return false; }
}

async function prefix(root: string, file: string) {
  if (!await regularFile(root, file)) return "";
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally { await handle.close(); }
}

async function* groups(root: string, check: () => void) {
  const pending = [root];
  let visited = 0;
  let serial = 0;
  while (pending.length) {
    check();
    const directory = pending.pop()!;
    if (++visited > 50_000) throw invalid("文件夹过多，请分批选择子目录。");
    if (!contained(root, await realpath(directory))) continue;
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (directory === root) throw error;
      return [];
    });
    const folder: LocalMediaFolder = { audio: [], images: [], descriptors: [] };
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".")) pending.push(path.join(directory, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (isAudioFileName(name)) folder.audio.push({ name, id: "a" + ++serial });
      else if (artPattern.test(name)) folder.images.push({ name, id: "i" + ++serial });
    }
    if (!folder.audio.length) continue;
    if (folder.audio.length + folder.images.length > 10000) throw invalid("单个目录中媒体过多，请分批导入。");
    const descriptions = entries.filter(e => e.isFile() && descriptorPattern.test(e.name));
    for (const item of descriptions) {
      const text = await prefix(root, path.join(directory, item.name)).catch(() => "");
      if (!text) continue;
      folder.descriptors.push({ name: item.name, text });
      if (folder.descriptors.length === 6) {
        yield { directory, folder: { ...folder, descriptors: folder.descriptors } };
        folder.descriptors = [];
      }
    }
    if (folder.descriptors.length || !descriptions.length) yield { directory, folder };
  }
}

export async function scanSelectedMedia(rootPath: string, parse: (folders: LocalMediaFolder[]) => Promise<unknown>,
  check: () => void): Promise<ScannedTrack[]> {
  if (!path.isAbsolute(rootPath)) throw invalid("请选择本地文件夹。");
  const root = await realpath(rootPath);
  if (path.parse(root).root === root || !(await lstat(root)).isDirectory()) throw invalid("请选择音乐子目录。");
  let batch: BatchDir[] = [];
  let bytes = 0;
  const selected = new Map<string, { info: LocalMediaSelection; image?: string }>();
  const flush = async () => {
    if (!batch.length) return;
    check();
    const picks = await parse(batch.map(entry => entry.folder));
    if (!Array.isArray(picks) || picks.length > 20000) throw invalid("本地插件必须返回歌曲列表。");
    const available = new Map<string, { directory: string; name: string; images: Map<string, string> }>();
    for (const { directory, folder } of batch) {
      const images = new Map(folder.images.map(item => [item.id, item.name]));
      for (const item of folder.audio) available.set(item.id, { directory, name: item.name, images });
    }
    for (const pick of picks) {
      if (!pick || typeof pick.audioId !== "string") continue;
      const entry = available.get(pick.audioId);
      if (!entry) continue;
      const file = path.join(entry.directory, entry.name);
      if (selected.has(file)) continue;
      const image = entry.images.get(pick.imageId);
      // Never resolve script-supplied names or return paths. Use the host's
      // original directory entries and ignore every field except display tags.
      const label = (value: unknown) => typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 240) : "";
      selected.set(file, { info: { audioId: entry.name, title: label(pick.title), artist: label(pick.artist), album: label(pick.album) }, image });
      if (selected.size > 20000) throw invalid("一次最多导入 20,000 首歌曲。");
    }
    batch = [];
    bytes = 0;
  };
  for await (const entry of groups(root, check)) {
    const next = Buffer.byteLength(JSON.stringify(entry.folder));
    if (next > 1_500_000) throw invalid("单个目录的描述信息过大。");
    if (batch.length >= 20 || bytes + next > 512 * 1024) await flush();
    batch.push(entry);
    bytes += next;
  }
  await flush();
  const result: ScannedTrack[] = [];
  const files = [...selected.keys()];
  for (let start = 0; start < files.length; start += 6) {
    check();
    const verified = await Promise.all(files.slice(start, start + 6).map(async file => await regularFile(root, file) ? file : ""));
    const tracks = await scanAudioFiles(verified.filter(Boolean));
    for (const track of tracks) {
      const { info, image } = selected.get(track.path)!;
      if (info.title) track.title = info.title;
      if (info.artist) track.artist = track.albumArtist = info.artist;
      if (info.album) track.album = info.album;
      if (image && await regularFile(root, path.join(path.dirname(track.path), image))) {
        track.localArtwork = image;
        track.hasCover = true;
      }
      result.push(track);
    }
  }
  check();
  return result;
}
