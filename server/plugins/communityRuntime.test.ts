import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveExternalUpstream } from "../ariaRoom/byteCache";
import { getSource } from "../sources/registry";
import {
  assertCommunityUrlAllowed,
  CommunityScriptManager,
  inspectCommunityScript,
  runInCommunitySandbox,
} from "./communityRuntime";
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
    expect(resolved?.streamMeta.egress).toBe("direct");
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
});
