import { mkdtemp, readFile, rm } from "node:fs/promises";
import { communityMethods, type CommunityMethod } from "../../packages/plugin-sdk/community";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { version as appVersion } from "../../package.json";
import { resolveExternalUpstream } from "../ariaRoom/byteCache";
import { getSource } from "../sources/registry";
import {
  assertCommunityUrlAllowed,
  CommunityScriptManager,
  inspectCommunityScript,
  runInCommunitySandbox,
  previewCommunityMethod,
} from "./communityRuntime";
import { getCommunityShowcaseById } from "./communityShowcase";
import { PluginManager } from "./manager";
import { PluginRuntimeHost } from "./runtimeHost";

describe("CommunityRuntime (QuickJS-WASM zero-trust sandbox, LX & MusicFree)", () => {
  const dirsToClean: string[] = [];
  const managers: CommunityScriptManager[] = [];
  const hosts: PluginRuntimeHost[] = [];

  afterEach(async () => {
    while (hosts.length) {
      await hosts.pop()!.disposeAll();
    }
    while (managers.length) {
      managers.pop()!.disposeAll();
    }
    while (dirsToClean.length) {
      await rm(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it("only forwards approved artwork through the host, even for artist and album metadata", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-community-art-"));
    dirsToClean.push(dataDir);
    const manager = new CommunityScriptManager(dataDir);
    managers.push(manager);
    const urls = ["https://img.example.org/cover.jpg", "https://other.example.org/a.jpg",
      "https://sub.img.example.org/b.jpg", "https://127.0.0.1/c.jpg", "https://user@img.example.org/d.jpg",
      "https://img.example.org:8080/e.jpg", "https://is1-ssl.mzstatic.com/image/thumb/f.jpg"];
    const script = await manager.installScript({ filename: "covers.js", allowedHosts: ["img.example.org", "127.0.0.1"],
      code: `// @name Album artwork
        // @ariaCapabilities artists, albums
        module.exports = {
          search() { return { data: ${JSON.stringify(urls)}.map((artwork, i) => ({id:String(i), artwork, name:"x"})) }; }
        };`,
    });
    const source = await getSource(script.sourceId!);
    const expected = `/api/sources/${encodeURIComponent(script.sourceId!)}/cover?url=${encodeURIComponent(urls[0])}`;
    for (const mode of ["tracks", "artists", "albums"] as const) {
      const page = await source.search({ mode, query: "demo", offset: 0, limit: 10 });
      const items = mode === "artists" ? page.artists.map(row => row.avatarUrl)
        : mode === "albums" ? page.albums!.map(row => row.coverUrl) : page.tracks.map(row => row.coverUrl);
      expect(items.filter(Boolean)).toEqual([expected]);
    }
    await manager.updateAllowedHosts(script.id, []);
    expect((await source.search({ mode: "tracks", query: "demo", offset: 0, limit: 10 })).tracks[0]?.coverUrl).toBeUndefined();
  });

  it("aborts outstanding HTTP work on the sandbox deadline and allows a subsequent call", async () => {
    let cancelled = false;
    await expect(runInCommunitySandbox("", "axios.get('https://api.example/slow')", {
      allowedHosts: ["api.example"], timeoutMs: 120,
      httpFetcher: async (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => { cancelled = true; reject(new Error("aborted")); }, { once: true });
      }),
    })).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(cancelled).toBe(true);
    await expect(runInCommunitySandbox("", "1 + 2", { allowedHosts: [] })).resolves.toBe(3);
  });

  it("applies approved domains to every redirect and does not forward requests outside them", async () => {
    const requested: string[] = [];
    const httpFetcher: typeof fetch = async (url) => {
      requested.push(String(url));
      return new Response(null, { status: 302, headers: { location: "https://other.example/next" } });
    };
    await expect(runInCommunitySandbox("", "axios.get('https://api.example/start')", {
      allowedHosts: ["api.example"], httpFetcher,
    })).rejects.toMatchObject({ code: "COMMUNITY_NETWORK_DENIED" });
    expect(requested).toEqual(["https://api.example/start"]);
    for (const local of ["http://localhost./", "http://[::ffff:127.0.0.1]/", "http://[fe90::1]/"]) {
      expect(() => assertCommunityUrlAllowed(local, ["*"])).toThrow("内网或本机");
    }
  });

  it("blocks Node globals, SSRF into localhost/LAN, unauthorized domains, and CPU infinite loops", async () => {
    expect(() => assertCommunityUrlAllowed("http://127.0.0.1:3636/api/settings", ["*"])).toThrowError(
      "内网或本机",
    );
    expect(() => assertCommunityUrlAllowed("http://192.168.1.10/status", ["*"])).toThrowError(
      "内网或本机",
    );
    expect(() => assertCommunityUrlAllowed("https://api.allowed.test/v1", ["other.test"])).toThrowError(
      "未获域名访问授权",
    );

    const probe = await runInCommunitySandbox<{
      hasProcess: boolean;
      fsBlocked: boolean;
      ssrfBlocked: boolean;
      deniedBlocked: boolean;
    }>(
      ``,
      `(async () => {
        let fsBlocked = false;
        try { require("fs"); } catch (e) { fsBlocked = String(e.code || e).includes("COMMUNITY_MODULE_FORBIDDEN"); }

        let ssrfBlocked = false;
        try { await axios.get("http://127.0.0.1:3636/api/settings"); } catch (e) { ssrfBlocked = String(e.code || e).includes("COMMUNITY_SSRF_BLOCKED"); }

        let deniedBlocked = false;
        try { await axios.get("https://unapproved.evil.test/steal"); } catch (e) { deniedBlocked = String(e.code || e).includes("COMMUNITY_NETWORK_DENIED"); }

        return {
          hasProcess: typeof process !== "undefined",
          fsBlocked,
          ssrfBlocked,
          deniedBlocked
        };
      })()`,
      { allowedHosts: ["api.allowed.test"] },
    );

    expect(probe).toEqual({
      hasProcess: false,
      fsBlocked: true,
      ssrfBlocked: true,
      deniedBlocked: true,
    });

    await expect(
      runInCommunitySandbox("", "(() => { while (true) {} })()", {
        allowedHosts: [],
        timeoutMs: 80,
      }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("runs async LX script via PluginRuntimeHost.resolveStreamViaPlugins with MD5/AES/Buffer/http shims", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-community-lx-"));
    dirsToClean.push(dataDir);

    const mockFetch = vi.fn<typeof fetch>(async (url) => {
      return new Response(
        JSON.stringify({ url: `https://cdn.demo.test/resolved.flac?from=${encodeURIComponent(String(url))}` }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2" });
    const host = new PluginRuntimeHost(manager, { reapIntervalMs: 0, httpFetcher: mockFetch });
    hosts.push(host);

    const lxScript = `
      // @name 测试洛雪解析脚本
      // @version 1.2.0
      // @author CommunityDev
      const { md5, aesEncrypt } = lx.utils.crypto;
      lx.on(lx.EVENT_NAMES.request, async ({ source, info }) => {
        const sig = md5(source + ":" + info.musicInfo.songmid + ":" + info.type);
        const enc = aesEncrypt(info.musicInfo.songmid, "cbc", "1234567890abcdef", "fedcba0987654321").toString("hex");
        const tok = lx.utils.buffer.from(sig).toString("base64");
        const resp = await lx.request("https://api.lx.test/url?s=" + source + "&sig=" + tok + "&c=" + enc, { method: "GET" });
        return { url: resp.body.url, mimeType: "audio/flac" };
      });
    `;

    const meta = inspectCommunityScript(lxScript, "demo-lx.js");
    expect(meta.protocol).toBe("lx");
    expect(meta.name).toBe("测试洛雪解析脚本");
    expect(meta.detectedHosts).toEqual(["api.lx.test"]);

    const installed = await host.community.installScript({
      filename: "demo-lx.js",
      code: lxScript,
      allowedHosts: ["api.lx.test"],
    });
    expect(installed.protocol).toBe("lx");
    expect(installed.sourceId).toBeNull();

    const resolved = await host.resolveStreamViaPlugins(
      { title: "晴天", artist: "周杰伦", source: "qq", externalId: "0039MnYb0qxYhV" },
      "lossless",
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(resolved?.pluginId).toBe(installed.id);
    expect(resolved?.streamMeta.url).toContain("https://cdn.demo.test/resolved.flac");
    expect(resolved?.streamMeta.egress).toBe("public");
  });

  it("runs every workbench example offline and restores all declared catalog methods", async () => {
    const code = await readFile("packages/community-examples/aria-library-template.js", "utf8");
    for (const [method, spec] of Object.entries(communityMethods)) {
      const example = method === "importLocalMedia" ? await readFile("packages/community-examples/local-media-template.js", "utf8") : code;
      const result = await previewCommunityMethod(example, method as CommunityMethod, [...spec.args]);
      expect(result).toHaveProperty("value");
    }
    const dir = await mkdtemp(path.join(tmpdir(), "aria-catalog-"));
    dirsToClean.push(dir);
    const manager = new CommunityScriptManager(dir);
    managers.push(manager);
    const script = await manager.installScript({ filename: "catalog.js", code });
    manager.disposeAll();
    const restored = new CommunityScriptManager(dir);
    managers.push(restored);
    await restored.init();
    const source = await getSource(script.sourceId!);
    expect(source.manifest.capabilities.directShareable).toBe(false);
    const track = expect.objectContaining({ source: script.sourceId, artistIds: ["a1"], albumId: "r1", sampleRate: 44100 });
    expect((await source.search({ query: "山谷", mode: "tracks", limit: 1, offset: 1 })).tracks).toEqual([track]);
    expect((await source.search({ query: "山谷", mode: "artists", limit: 5, offset: 0 })).artists[0].id).toBe("a1");
    expect((await source.getPlaylists!())[0].id).toBe("p1");
    expect((await source.getPlaylistTracks!("p1")).tracks).toEqual([track, track]);
    expect((await source.getAlbum!("r1")).album.name).toBe("初夏");
    expect((await source.getArtistDetail!("a1")).artist.name).toBe("山谷工作室");
    expect((await source.getArtistTracks!("a1", 1, 0)).more).toBe(true);
    expect((await source.getArtistAlbums!("a1", 12, 0)).albums).toHaveLength(1);
    expect((await source.getDailyRecommendTracks!())).toHaveLength(2);
    expect((await source.getRoamTracks!(4, ["1"])).map(t => t.id)).toEqual(["2"]);
    expect((await source.getDiscovery!()).quickPicks).toHaveLength(2);
    await restored.setEnabled(script.id, false);
    await expect(source.getPlaylists!()).rejects.toThrow(/停用/);
  });

  it("does not give workbench previews network, arbitrary methods or oversized results", async () => {
    await expect(previewCommunityMethod("module.exports.search=()=>aria.request('https://example.com')", "search", []))
      .rejects.toThrow(/授权|网络/);
    await expect(previewCommunityMethod("module.exports={}", "constructor" as CommunityMethod, [])).rejects.toThrow();
    await expect(previewCommunityMethod("module.exports.search=()=> 'x'.repeat(100000)", "search", [])).rejects.toThrow();
  });

  it("mounts MusicFree script as directShareable=false source and enforces AriaRoom 320kbps cap", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-community-mf-"));
    dirsToClean.push(dataDir);

    const mockFetch = vi.fn<typeof fetch>(async (url) => {
      if (String(url).includes("/search")) {
        return new Response(
          JSON.stringify({ items: [{ id: "mf101", title: "Sandbox Song", artist: "MF Artist", duration: 240 }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const commMgr = new CommunityScriptManager(dataDir, { httpFetcher: mockFetch });
    managers.push(commMgr);

    const mfScript = `
      // @name MF社区音源
      // @version 2.0.0
      const ax = require("axios");
      module.exports = {
        platform: "MF社区音源",
        async search(query, page) {
          const r = await ax.get("https://api.mf.test/search?q=" + encodeURIComponent(query) + "&p=" + page);
          return { isEnd: true, data: r.data.items };
        },
        async getMediaSource(item, quality) {
          return {
            url: "https://cdn.mf.test/stream/" + item.id + ".mp3?q=" + quality,
            mimeType: "audio/mpeg"
          };
        },
        getLyric(item) {
          return { rawLrc: "[00:00.00]" + item.id + "\\n[00:10.00]Sandboxed Lyric" };
        }
      };
    `;

    const installed = await commMgr.installScript({
      filename: "mf-demo.js",
      code: mfScript,
      allowedHosts: ["api.mf.test"],
    });
    expect(installed.protocol).toBe("musicfree");
    expect(installed.sourceId).toMatch(/^plugin:mf-/);

    const source = await getSource(installed.sourceId!);
    expect(source.manifest.capabilities.directShareable).toBe(false);
    expect(source.manifest.capabilities.communitySandboxed).toBe(true);

    const page = await source.search({ query: "Sandbox", mode: "tracks", limit: 10, offset: 0 });
    expect(page.tracks[0]?.title).toBe("Sandbox Song");

    const lyrics = await source.getLyrics?.("mf101");
    expect(lyrics).toHaveLength(2);
    expect(lyrics?.[1]?.text).toBe("Sandboxed Lyric");

    // Verify AriaRoom enforces default 320kbps cap ("exhigh" -> MusicFree "high", not "hires" -> "super").
    const upstream = await resolveExternalUpstream(
      {
        nonce: "n1",
        id: `${installed.sourceId}:mf101`,
        source: installed.sourceId!,
        title: "Sandbox Song",
        artist: "MF Artist",
        album: "MF Album",
        duration: "04:00",
        quality: "FLAC",
      },
      3636,
    );
    expect(upstream.url).toBe("https://cdn.mf.test/stream/mf101.mp3?q=high");
    expect(upstream.currentLevel).toBe("exhigh");
  });

  it("auto-upgrades bundled showcase scripts from v1.0.0 to v1.1.0 and handles iTunes hk/us + RadioBrowser m3u8 filtering", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-community-showcase-"));
    dirsToClean.push(dataDir);

    const mockFetch = vi.fn<typeof fetch>(async (url) => {
      const target = String(url);
      if (target.startsWith("https://itunes.apple.com/search")) {
        const parsed = new URL(target);
        if (parsed.searchParams.get("country") === "hk") {
          return new Response(JSON.stringify({ resultCount: 0, results: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            resultCount: 1,
            results: [
              {
                trackId: 998877,
                trackName: "Yellow",
                artistName: "Coldplay",
                collectionName: "Parachutes",
                previewUrl: "https://audio-ssl.itunes.apple.com/preview/yellow.m4a",
                artworkUrl100: "https://is1-ssl.mzstatic.com/image/100x100bb.jpg",
                trackTimeMillis: 269000,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.startsWith("https://itunes.apple.com/lookup")) {
        const parsed = new URL(target);
        if (parsed.searchParams.get("country") === "hk") {
          return new Response(JSON.stringify({ resultCount: 0, results: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            resultCount: 1,
            results: [{ trackId: 998877, previewUrl: "https://audio-ssl.itunes.apple.com/preview/yellow.m4a" }],
          }),
          { status: 200 },
        );
      }
      if (target.startsWith("https://de1.api.radio-browser.info/json/stations/search")) {
        const parsed = new URL(target);
        expect(parsed.searchParams.get("codec")).toBe("MP3");
        if (parsed.searchParams.get("name")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (parsed.searchParams.get("tag") === "不存在的冷门电台") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (parsed.searchParams.get("tag") === "dance") {
          return new Response(
            JSON.stringify([
              {
                stationuuid: "dj-dance-1",
                name: "Club DJ Radio",
                country: "DE",
                tags: "dance,dj",
                url_resolved: "https://radio.example/dj.mp3",
                lastcheckok: 1,
                hls: 0,
                codec: "MP3",
                bitrate: 192,
              },
            ]),
            { status: 200 },
          );
        }
        if (parsed.searchParams.get("tag") === "pop") {
          return new Response(
            JSON.stringify([
              {
                stationuuid: "hls-skip",
                name: "HLS Flagged Stream",
                url_resolved: "https://radio.example/live/stream",
                lastcheckok: 1,
                hls: 1,
                codec: "MP3",
              },
              {
                stationuuid: "m3u8-skip",
                name: "HLS Extension Stream",
                url_resolved: "https://radio.example/live/playlist.m3u8",
                lastcheckok: 1,
                hls: 0,
                codec: "AAC",
              },
              {
                stationuuid: "pls-skip",
                name: "Playlist File Stream",
                url_resolved: "https://radio.example/listen.pls",
                lastcheckok: 1,
                hls: 0,
                codec: "MP3",
              },
              {
                stationuuid: "dead-host-skip",
                name: "Dead Host Radio",
                url_resolved: "https://lhttp-hw.qtfm.cn/live/4915/64k.mp3",
                lastcheckok: 1,
                hls: 0,
                codec: "MP3",
              },
              {
                stationuuid: "spam-skip",
                name: "A".repeat(90),
                url_resolved: "https://radio.example/spam.mp3",
                lastcheckok: 1,
                hls: 0,
                codec: "MP3",
              },
              {
                stationuuid: "dead-skip",
                name: "Offline Station",
                url_resolved: "https://radio.example/offline.mp3",
                lastcheckok: 0,
                hls: 0,
                codec: "MP3",
              },
              {
                stationuuid: "good-mp3",
                name: "Pop FM Direct",
                country: "CN",
                tags: "pop,hits",
                url_resolved: "https://radio.example/pop.mp3",
                lastcheckok: 1,
                hls: 0,
                codec: "MP3",
              },
            ]),
            { status: 200 },
          );
        }
        expect(parsed.searchParams.get("tag")).toBe("music");
        return new Response(
          JSON.stringify([
            {
              stationuuid: "fallback-mp3",
              name: "Global Music Fallback",
              country: "US",
              tags: "music",
              url_resolved: "https://radio.example/fallback.mp3",
              lastcheckok: 1,
              hls: 0,
              codec: "MP3",
            },
          ]),
          { status: 200 },
        );
      }
      if (target.startsWith("https://de1.api.radio-browser.info/json/stations/byuuid/good-mp3")) {
        return new Response(
          JSON.stringify([{ stationuuid: "good-mp3", url_resolved: "https://radio.example/pop.mp3", codec: "MP3" }]),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    // Install legacy v1.0.0 example scripts first, then reload in a fresh manager to assert auto-upgrade to v1.1.0.
    const mgr1 = new CommunityScriptManager(dataDir, { httpFetcher: mockFetch });
    managers.push(mgr1);
    const itLegacy = await mgr1.installScript({
      filename: "itunes-preview.js",
      origin: "example",
      allowedHosts: ["itunes.apple.com"],
      code: `/** @name iTunes 全球试听\n * @version 1.0.0\n */\nmodule.exports = { async search() { return { isEnd: true, data: [] }; }, async getMediaSource() { return null; } };`,
    });
    const rbLegacy = await mgr1.installScript({
      filename: "radiobrowser-open.js",
      origin: "example",
      allowedHosts: ["de1.api.radio-browser.info"],
      code: `/** @name 全球开放电台\n * @version 1.0.0\n */\nmodule.exports = { async search() { return { isEnd: true, data: [] }; }, async getMediaSource() { return null; } };`,
    });
    // A showcase code update must not undo the user's network preferences.
    await mgr1.updateAllowedHosts(rbLegacy.id, []);
    mgr1.disposeAll();

    const mgr2 = new CommunityScriptManager(dataDir, { httpFetcher: mockFetch });
    managers.push(mgr2);
    await mgr2.init();

    const itUpgraded = await mgr2.getScript(itLegacy.id);
    const rbUpgraded = await mgr2.getScript(rbLegacy.id);
    expect(itUpgraded?.version).toBe(getCommunityShowcaseById("itunes-preview")?.version);
    expect(rbUpgraded?.version).toBe(getCommunityShowcaseById("radiobrowser-open")?.version);
    expect(rbUpgraded?.allowedHosts).toEqual([]);
    await mgr2.updateAllowedHosts(rbLegacy.id, ["de1.api.radio-browser.info"]);

    const itSource = await getSource(itUpgraded!.sourceId!);
    const itPage = await itSource.search({ query: "Coldplay", mode: "tracks", limit: 20, offset: 0 });
    expect(itPage.tracks).toHaveLength(1);
    expect(itPage.tracks[0]?.title).toBe("Yellow");
    const itStream = await itSource.resolveStreamMeta("998877", {});
    expect(itStream.url).toBe("https://audio-ssl.itunes.apple.com/preview/yellow.m4a");

    const rbSource = await getSource(rbUpgraded!.sourceId!);
    const rbPage = await rbSource.search({ query: "流行", mode: "tracks", limit: 20, offset: 0 });
    expect(rbPage.tracks).toHaveLength(1);
    expect(rbPage.tracks[0]?.id).toBe("good-mp3");
    const rbStream = await rbSource.resolveStreamMeta("good-mp3", {});
    expect(rbStream.url).toBe("https://radio.example/pop.mp3");
    expect(rbStream.mimeType).toBe("audio/mpeg");
    expect(rbStream.headers).toEqual({
      "User-Agent": `Aria/${appVersion}`,
      "Icy-MetaData": "0",
    });

    const rbFallbackPage = await rbSource.search({ query: "不存在的冷门电台", mode: "tracks", limit: 20, offset: 0 });
    expect(rbFallbackPage.tracks).toHaveLength(1);
    expect(rbFallbackPage.tracks[0]?.id).toBe("fallback-mp3");
    expect(rbFallbackPage.tracks[0]?.availableLevels).toEqual(["standard"]);

    const djPage = await rbSource.search({ query: "DJ", mode: "tracks", limit: 20, offset: 0 });
    expect(djPage.tracks).toHaveLength(1);
    expect(djPage.tracks[0]?.id).toBe("dj-dance-1");
    expect(djPage.tracks[0]?.availableLevels).toEqual(["standard", "higher"]);
    expect(djPage.tracks[0]?.bitrate).toBe(192000);
  });
});
