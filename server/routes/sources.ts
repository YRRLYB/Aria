import express from "express";
import { z } from "zod";
import type { RemoteCoverCache } from "../remoteCoverCache";
import {
  SourceError,
  isAriaLevel,
  isBuiltinSourceId,
  type AriaLevel,
  type SourceManifest,
} from "../sources/contract";
import { getDefaultPluginRuntimeHost } from "../plugins/runtimeHost";
import {
  clearSourceEnabledCache,
  getBuiltinSourceManifest,
  getSource,
  listSourceStates,
  setSourceEnabled,
} from "../sources/registry";
import { updateStore } from "../store";
import { proxyAudioStream } from "../sources/streamProxy";
import { handleCoverRequest } from "./remoteCover";
import { createCommunityCoverCache } from "../plugins/communityArtwork";

export type SourcesRouterOptions = {
  coverCaches: Partial<Record<string, RemoteCoverCache>>;
  communityCoverDir?: string;
};

const searchQuery = z.object({
  q: z.string().trim().min(1).max(120),
  mode: z.enum(["tracks", "artists", "playlists", "albums"]).default("tracks"),
  limit: z.coerce.number().int().min(1).max(50).default(24),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
});

const enabledBody = z.object({ enabled: z.boolean() });

const historyBody = z.object({
  playId: z.string().uuid(),
  playlistId: z.string().regex(/^\d{1,20}$/).optional(),
  positionSec: z.number().int().min(0).max(172800),
  durationSec: z.number().int().min(30).max(172800),
  playedSec: z.number().int().min(1).max(172800),
}).strict().refine(({ playedSec, durationSec, positionSec }) =>
  playedSec <= durationSec && positionSec <= durationSec && playedSec >= Math.min(durationSec / 2, 30));

/** Manifests plus runtime flags, including disabled-but-installed official source plugins. */
async function describeSources() {
  const states = await listSourceStates();
  const byId = new Map<string, SourceManifest & { enabled: boolean; unavailableUntil: number | null }>();
  for (const state of states) {
    byId.set(state.manifest.id, {
      ...state.manifest,
      enabled: state.enabled,
      unavailableUntil: state.unavailableUntil,
    });
  }

  const runtimeHost = getDefaultPluginRuntimeHost();
  const plugins = await runtimeHost.listPlugins().catch(() => []);
  for (const plugin of plugins) {
    if (
      plugin.unsignedDev ||
      plugin.manifest.runtime !== "official-worker" ||
      !plugin.manifest.id.startsWith("aria.source.") ||
      !plugin.manifest.domains.includes("source")
    ) {
      continue;
    }
    const candidate = plugin.manifest.sourceMeta?.sourceId;
    if (!candidate || !isBuiltinSourceId(candidate) || byId.has(candidate)) {
      continue;
    }
    const baseManifest = getBuiltinSourceManifest?.(candidate);
    if (!baseManifest) continue;
    byId.set(candidate, {
      ...baseManifest,
      version: plugin.currentVersion,
      enabled: plugin.enabled,
      unavailableUntil: null,
    });
  }

  return [...byId.values()];
}

/**
 * Unified built-in source routes. Source implementations are loaded lazily by
 * the registry; unknown ids fail as `SOURCE_UNAVAILABLE` without touching any
 * platform API.
 */
export function createSourcesRouter(options: SourcesRouterOptions) {
  const router = express.Router();
  const receipts = new Map<string, Promise<void>>();
  const communityCovers = new WeakMap<SourceManifest, RemoteCoverCache>();

  router.use(async (_req, _res, next) => {
    try {
      await getDefaultPluginRuntimeHost().ensureBooted();
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get("/", async (_req, res, next) => {
    try {
      res.json({ sources: await describeSources() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:sourceId/enabled", async (req, res, next) => {
    try {
      const body = enabledBody.parse(req.body);
      const sourceId = req.params.sourceId;
      const runtimeHost = getDefaultPluginRuntimeHost();
      const officialPluginId = isBuiltinSourceId(sourceId) ? `aria.source.${sourceId}` : null;
      const officialPlugin = officialPluginId
        ? await runtimeHost.getPlugin(officialPluginId).catch(() => null)
        : null;

      if (officialPlugin && !officialPlugin.unsignedDev) {
        await runtimeHost.setEnabled(officialPlugin.id, body.enabled);
        await updateStore((store) => ({
          ...store,
          sources: {
            ...(store.sources ?? {}),
            [sourceId]: { ...(store.sources?.[sourceId] ?? {}), enabled: body.enabled },
          },
        }));
        clearSourceEnabledCache?.();
        res.json({
          ok: true,
          sources: await describeSources(),
        });
        return;
      }

      const states = await setSourceEnabled(sourceId, body.enabled);
      res.json({
        ok: true,
        sources: states.map((state) => ({
          ...state.manifest,
          enabled: state.enabled,
          unavailableUntil: state.unavailableUntil,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/health", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      const instanceId = typeof req.query.instanceId === "string" ? req.query.instanceId : undefined;
      const health = source.healthCheck ? await source.healthCheck(instanceId) : { ok: true };
      res.json({ sourceId: req.params.sourceId, ...health });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/search", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      const query = searchQuery.parse(req.query);
      const page = await source.search({
        query: query.q,
        mode: query.mode,
        limit: query.limit,
        offset: query.offset,
      });
      res.json({ sourceId: req.params.sourceId, ...page });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/artists/:artistId", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getArtistDetail) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持歌手详情`, { source: source.manifest.id });
      }
      res.json(await source.getArtistDetail(req.params.artistId));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/artists/:artistId/albums", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getArtistAlbums) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持歌手专辑`, { source: source.manifest.id });
      }
      const query = z.object({
        limit: z.coerce.number().int().min(1).max(80).default(30),
        offset: z.coerce.number().int().min(0).max(10000).default(0),
      }).parse(req.query);
      res.json(await source.getArtistAlbums(req.params.artistId, query.limit, query.offset));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/artists/:artistId/tracks", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getArtistTracks) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持歌手曲目`, { source: source.manifest.id });
      }
      const query = z.object({
        limit: z.coerce.number().int().min(1).max(100).default(60),
        offset: z.coerce.number().int().min(0).max(10000).default(0),
      }).parse(req.query);
      res.json(await source.getArtistTracks(req.params.artistId, query.limit, query.offset));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/albums/:albumId", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getAlbum) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持专辑详情`, { source: source.manifest.id });
      }
      res.json(await source.getAlbum(req.params.albumId));
    } catch (error) {
      next(error);
    }
  });

  router.get("/netease/history", async (_req, res, next) => {
    try {
      const source = await getSource("netease");
      if (!source.getRecentPlays || source.manifest.capabilities.communitySandboxed) {
        throw new SourceError("UNSUPPORTED", "请更新网易云插件后重试", { source: "netease" });
      }
      const entries = await source.getRecentPlays();
      res.setHeader("Cache-Control", "no-store");
      res.json({ entries });
    } catch (error) { next(error); }
  });

  router.post("/:sourceId/tracks/:trackId/history", async (req, res, next) => {
    try {
      // Account writes are limited to known first-party adapters. Community
      // sources do not inherit access to listening history on registration.
      const sourceId = z.enum(["netease", "bilibili", "youtube"]).parse(req.params.sourceId);
      const trackId = z.string().regex(/^[\w:-]{1,128}$/).parse(req.params.trackId);
      const { playId, ...report } = historyBody.parse(req.body);
      if (sourceId !== "netease") delete report.playlistId;
      const source = await getSource(sourceId);
      if (source.manifest.capabilities.communitySandboxed || !source.reportPlayback) {
        throw new SourceError("UNSUPPORTED", "当前音源不支持同步播放记录", { source: sourceId });
      }
      const key = sourceId + ":" + trackId + ":" + playId;
      let receipt = receipts.get(key);
      if (!receipt) {
        receipt = source.reportPlayback(trackId, report);
        receipts.set(key, receipt);
        if (receipts.size > 512) receipts.delete(receipts.keys().next().value!);
      }
      try {
        await receipt;
      } catch (error) {
        if (receipts.get(key) === receipt) receipts.delete(key);
        if (error instanceof SourceError && error.code === "AUTH_REQUIRED") throw error;
        if (error && typeof error === "object" && "status" in error && error.status === 401) {
          throw new SourceError("AUTH_REQUIRED", "请重新登录对应音源", { source: sourceId });
        }
        throw new SourceError("UPSTREAM_FAILED", "平台未确认播放记录", { source: sourceId });
      }
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.get("/:sourceId/tracks/:trackId/stream-meta", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      const level = parseLevelQuery(req.query.level);
      const meta = await source.resolveStreamMeta(req.params.trackId, { level });
      // Upstream headers may contain cookies and egress policies are resolved
      // server-side in `streamProxy.ts`; never expose them to the renderer.
      const { headers, egress, allowInsecureTls, stripAuthOnRedirect, ...publicMeta } = meta;
      void headers;
      void egress;
      void allowInsecureTls;
      void stripAuthOnRedirect;
      if (source.manifest.capabilities.communitySandboxed || source.manifest.id === "webdav" || source.manifest.id === "subsonic") {
        publicMeta.url = `/api/sources/${encodeURIComponent(source.manifest.id)}/tracks/${encodeURIComponent(req.params.trackId)}/stream`;
      }
      res.json(publicMeta);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/tracks/:trackId/stream", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      const level = parseLevelQuery(req.query.level);
      await proxyAudioStream(req, res, async (attempt) => {
        const meta = await source.resolveStreamMeta(req.params.trackId, {
          level,
          refresh: attempt > 0,
        });
        return meta;
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/tracks/:trackId/video-meta", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.resolveVideoMeta) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}不提供视频流`, { source: source.manifest.id });
      }
      const level = parseLevelQuery(req.query.level);
      const qn = parseQnQuery(req.query.qn);
      const meta = await source.resolveVideoMeta(req.params.trackId, { level, qn });
      const { headers, audioUrl, egress, allowInsecureTls, stripAuthOnRedirect, ...publicMeta } = meta;
      void headers;
      void audioUrl;
      void egress;
      void allowInsecureTls;
      void stripAuthOnRedirect;
      res.json({ ...publicMeta, hasSeparateAudio: Boolean(meta.audioUrl) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/tracks/:trackId/video", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.resolveVideoMeta) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}不提供视频流`, { source: source.manifest.id });
      }
      const level = parseLevelQuery(req.query.level);
      const qn = parseQnQuery(req.query.qn);
      await proxyAudioStream(req, res, async (attempt) => {
        const meta = await source.resolveVideoMeta!(req.params.trackId, {
          level,
          qn,
          refresh: attempt > 0,
        });
        return meta;
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/tracks/:trackId/video-audio", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.resolveVideoMeta) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}不提供视频音轨`, { source: source.manifest.id });
      }
      const level = parseLevelQuery(req.query.level);
      const qn = parseQnQuery(req.query.qn);
      await proxyAudioStream(req, res, async (attempt) => {
        const meta = await source.resolveVideoMeta!(req.params.trackId, {
          level,
          qn,
          refresh: attempt > 0,
        });
        if (!meta.audioUrl) {
          if (meta.mode === "muxed" && meta.url) {
            return { ...meta, url: meta.url, mimeType: "audio/mp4" };
          }
          throw new SourceError("UNAVAILABLE", `${source.manifest.name}视频没有独立音轨`, { source: source.manifest.id });
        }
        return { ...meta, url: meta.audioUrl, mimeType: /flac/i.test(meta.audioCodecs ?? "") ? "audio/flac" : meta.mimeType?.startsWith("audio/") ? meta.mimeType : "audio/mp4" };
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/tracks/:trackId/lyrics", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getLyrics) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}不提供歌词`, { source: source.manifest.id });
      }
      res.json({ lyrics: await source.getLyrics(req.params.trackId) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/liked", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getLikedTracks) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持同步收藏`, { source: source.manifest.id });
      }
      res.json({ tracks: await source.getLikedTracks() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/playlists", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getPlaylists) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持账号歌单`, { source: source.manifest.id });
      }
      res.json({ playlists: await source.getPlaylists() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/playlists/:playlistId/tracks", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getPlaylistTracks) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持歌单曲目`, { source: source.manifest.id });
      }
      res.json(await source.getPlaylistTracks(req.params.playlistId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/:sourceId/resolve-link", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.resolveLink) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持链接导入`, { source: source.manifest.id });
      }
      const body = z.object({ url: z.string().trim().min(3).max(2_000) }).parse(req.body);
      res.json(await source.resolveLink(body.url));
    } catch (error) {
      next(error);
    }
  });

  router.post("/:sourceId/cookie", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.saveCookie) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持 Cookie 登录`, { source: source.manifest.id });
      }
      const body = z.object({ cookie: z.string().trim().min(1).max(20_000) }).parse(req.body);
      res.json({ ok: true, account: await source.saveCookie(body.cookie) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:sourceId/cookie", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.clearCookie) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持退出登录`, { source: source.manifest.id });
      }
      res.json({ ok: true, account: await source.clearCookie() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:sourceId/qr/start", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.startQrLogin) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持扫码登录`, { source: source.manifest.id });
      }
      res.json(await source.startQrLogin());
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/qr/check", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.checkQrLogin) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持扫码登录`, { source: source.manifest.id });
      }
      const query = z.object({ key: z.string().min(1).max(256) }).parse(req.query);
      res.json(await source.checkQrLogin(query.key));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/account", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getAccount) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}不支持账号`, { source: source.manifest.id });
      }
      res.json({ account: await source.getAccount() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/cover", async (req, res, next) => {
    try {
      const id = req.params.sourceId;
      let cache = Object.hasOwn(options.coverCaches, id) ? options.coverCaches[id] : undefined;
      if (!cache && id.startsWith("plugin:mf-") && options.communityCoverDir) {
        const { manifest } = await getSource(id);
        if (manifest.capabilities.communitySandboxed && manifest.id === id) {
          cache = communityCovers.get(manifest);
          if (!cache) {
            cache = createCommunityCoverCache(options.communityCoverDir, manifest.artworkHosts);
            communityCovers.set(manifest, cache);
          }
        }
      }
      if (!cache) {
        throw new SourceError("UNAVAILABLE", `未知的播放源封面代理: ${req.params.sourceId}`);
      }
      await handleCoverRequest(cache, req, res);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/daily", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getDailyRecommendTracks) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持每日推荐`, { source: source.manifest.id });
      }
      const query = z.object({ refresh: z.string().optional() }).parse(req.query);
      const refresh = query.refresh === "1" || query.refresh === "true";
      res.json({
        sourceId: req.params.sourceId,
        tracks: await source.getDailyRecommendTracks(undefined, { refresh }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/roam", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getRoamTracks) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持私人漫游`, { source: source.manifest.id });
      }
      const query = z.object({
        limit: z.coerce.number().int().min(1).max(50).default(30),
        exclude: z.string().optional(),
      }).parse(req.query);
      const excludeIds = (query.exclude ?? "").split(",").map((id) => id.trim()).filter(Boolean);
      res.json({ sourceId: req.params.sourceId, tracks: await source.getRoamTracks(query.limit, excludeIds) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:sourceId/discovery", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.getDiscovery) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持探索发现`, { source: source.manifest.id });
      }
      res.json({ sourceId: req.params.sourceId, ...(await source.getDiscovery()) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:sourceId/extension/:action", async (req, res, next) => {
    try {
      const source = await getSource(req.params.sourceId);
      if (!source.invokeExtension) {
        throw new SourceError("UNSUPPORTED", `${source.manifest.name}暂不支持扩展能力`, {
          source: source.manifest.id,
        });
      }
      const action = z.string().trim().min(1).max(64).parse(req.params.action);
      const result = await source.invokeExtension(action, req.body);
      res.json(result ?? { ok: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function parseLevelQuery(value: unknown): AriaLevel | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string" || !isAriaLevel(value)) {
    throw new SourceError("UNSUPPORTED", `无效的音质档位: ${String(value)}`);
  }
  return value;
}

function parseQnQuery(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const qn = Number(value);
  if (!Number.isInteger(qn) || qn < 1 || qn > 4320) {
    throw new SourceError("UNSUPPORTED", `无效的视频画质: ${String(value)}`);
  }
  return qn;
}
