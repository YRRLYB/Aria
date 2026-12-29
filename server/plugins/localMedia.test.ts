import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { CommunityScriptManager } from "./communityRuntime";
import { readOrExtractLocalCover } from "../localCoverCache";

const workspaces: string[] = [];
afterEach(async () => {
  for (const dir of workspaces.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

async function fixture() {
  const base = await mkdtemp(path.join(tmpdir(), "aria-media-"));
  workspaces.push(base);
  const songs = path.join(base, "Songs");
  const map = path.join(songs, "01 一首歌");
  await mkdir(map, { recursive: true });
  const audio = Buffer.alloc(44 + 16000);
  audio.write("RIFF"); audio.writeUInt32LE(audio.length - 8, 4); audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28); audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34); audio.write("data", 36); audio.writeUInt32LE(16000, 40);
  await writeFile(path.join(map, "song.wav"), audio);
  await writeFile(path.join(map, "hit.wav"), audio);
  await writeFile(path.join(map, "other.txt"), "unrelated");
  await sharp({ create: { width: 24, height: 24, channels: 3, background: "#880088" } }).png().toFile(path.join(map, "art.png"));
  const desc = '\uFEFFosu file format v14\r\n[General]\r\nAudioFilename: SONG.WAV\r\n[Metadata]\r\nTitle: Title\r\nTitleUnicode: 星夜\r\nArtist: 山谷\r\n[Events]\r\n0,0,"art.png",0,0';
  for (const level of ["easy", "hard"]) await writeFile(path.join(map, level + ".osu"), desc);
  const manager = new CommunityScriptManager(base);
  const code = await readFile("packages/community-examples/local-media-template.js", "utf8");
  const script = await manager.installScript({ code, filename: "adapter.js", allowedHosts: ["example.org"] });
  return { manager, script, songs, map, base };
}

describe("local media importer", () => {
  it("imports only referenced music, reuses artwork, and does not grant online playback access", async () => {
    const { manager, script, songs, map } = await fixture();
    expect(script.sourceId).toBeNull();
    expect(script.allowedHosts).toEqual([]);
    const tracks = await manager.scanLocalMedia(script.id, songs);
    expect(tracks).toHaveLength(1);
    // macOS exposes its temporary directory via /var, which resolves to
    // /private/var. The importer canonicalizes the user-selected directory.
    const expectedAudio = await realpath(path.join(map, "song.wav"));
    expect(tracks[0]).toMatchObject({ path: expectedAudio, artist: "山谷", album: "osu!", title: "星夜", hasCover: true });
    expect((await readOrExtractLocalCover(tracks[0], 320)).contentType).toBe("image/webp");
    expect((await manager.scanLocalMedia(script.id, songs))[0].id).toBe(tracks[0].id);
    await manager.setEnabled(script.id, false);
    await expect(manager.scanLocalMedia(script.id, songs)).rejects.toThrow();
  });
  it("keeps unselected directories, full paths and non-media files out of the parser", async () => {
    const { manager, songs, base } = await fixture();
    const outside = path.join(base, "unselected");
    await mkdir(outside);
    await writeFile(path.join(outside, "private.osu"), "unrelated");
    await symlink(outside, path.join(songs, "redirect"), process.platform === "win32" ? "junction" : "dir");
    const code = '// @name Local test\n// @ariaCapabilities local-media\nmodule.exports.importLocalMedia = folders => {' +
      'if(/unrelated|aria-media-|other.txt|private.osu/.test(JSON.stringify(folders))) throw Error("exposed");' +
      'return [{audioId:"../hidden.wav"}, {audioId:folders[0].images[0].id}];}';
    const script = await manager.installScript({ filename: "test.js", code });
    expect(await manager.scanLocalMedia(script.id, songs)).toEqual([]);
  });
  it("refuses network access in local parsers and rejects scripts without a media declaration", async () => {
    const { manager, songs } = await fixture();
    const ordinary = await manager.installScript({ filename: "ordinary.js", code: "module.exports = {}" });
    await expect(manager.scanLocalMedia(ordinary.id, songs)).rejects.toThrow();
    await manager.removeScript(ordinary.id);
    const code = '// @name Location\n// @ariaCapabilities local-media\nmodule.exports.importLocalMedia=()=>aria.request("https://example.org")';
    const parser = await manager.installScript({ filename: "local.js", code, allowedHosts: ["example.org"] });
    await expect(manager.scanLocalMedia(parser.id, songs)).rejects.toThrow(/授权|网络/);
  });
});
