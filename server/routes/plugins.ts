import crypto from "node:crypto";
import express from "express";
import { z } from "zod";
import { communityMethods, type CommunityMethod } from "../../packages/plugin-sdk/community";
import { previewCommunityMethod } from "../plugins/communityRuntime";
import { HttpError } from "../utils/httpError";
import { loopbackAddress, matchesRemoteToken } from "../remoteAccess";
import { upsertLibraryTracks } from "../libraryStore";
import { publicPluginConfig } from "../../src/lib/pluginConfig";
import {
  PluginManager,
  PluginPermissionExpansionError,
  type InstallPluginOptions,
} from "../plugins/manager";
import { getDefaultPluginRuntimeHost, PluginRuntimeHost } from "../plugins/runtimeHost";
import { getCommunityShowcaseById, listCommunityShowcase } from "../plugins/communityShowcase";
import { proxyAudioStream, type UpstreamStream } from "../sources/streamProxy";
import { normalizeYoutubeProxyInput } from "../sources/youtube/client";
import { updateStore } from "../store";
import type { StreamEgress } from "../sources/contract";

const RESOLVED_STREAM_TTL_MS = 20 * 60_000;
const RESOLVED_STREAM_MAX = 64;

type CachedResolvedStream = {
  upstream: UpstreamStream;
  expiresAt: number;
};

function sanitizeHeadersRecord(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeEgress(raw: unknown): StreamEgress | undefined {
  if (raw === "direct" || raw === "system" || raw === "public") return raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const proxyUrl = (raw as { proxyUrl?: unknown }).proxyUrl;
    if (typeof proxyUrl === "string" && proxyUrl.trim()) {
      return { proxyUrl: proxyUrl.trim() };
    }
  }
  return undefined;
}

function buildUpstreamStream(meta: Record<string, unknown>, url: string): UpstreamStream {
  return {
    url,
    headers: sanitizeHeadersRecord(meta.headers),
    mimeType: typeof meta.mimeType === "string" ? meta.mimeType : null,
    bitrate: typeof meta.bitrate === "number" && Number.isFinite(meta.bitrate) ? meta.bitrate : null,
    sampleRate:
      typeof meta.sampleRate === "number" && Number.isFinite(meta.sampleRate) ? meta.sampleRate : null,
    currentLevel: typeof meta.currentLevel === "string" ? meta.currentLevel : null,
    egress: sanitizeEgress(meta.egress),
    allowInsecureTls: typeof meta.allowInsecureTls === "boolean" ? meta.allowInsecureTls : undefined,
    stripAuthOnRedirect:
      typeof meta.stripAuthOnRedirect === "boolean" ? meta.stripAuthOnRedirect : undefined,
  };
}

export function createPluginsRouter(
  target: PluginManager | PluginRuntimeHost = getDefaultPluginRuntimeHost(),
) {
  const router = express.Router();
  const runtimeHost = target instanceof PluginRuntimeHost ? target : null;
  const controller = target;
  const resolvedStreamCache = new Map<string, CachedResolvedStream>();

  function pruneResolvedStreams(now = Date.now()) {
    for (const [token, entry] of resolvedStreamCache) {
      if (entry.expiresAt <= now) {
        resolvedStreamCache.delete(token);
      }
    }
    while (resolvedStreamCache.size >= RESOLVED_STREAM_MAX) {
      const oldestKey = resolvedStreamCache.keys().next().value;
      if (!oldestKey) break;
      resolvedStreamCache.delete(oldestKey);
    }
  }

  router.get("/", async (_req, res, next) => {
    try {
      const plugins = await controller.listPlugins();
      const killSwitch = controller.getKillSwitchSummary();
      res.json({ plugins, killSwitch });
    } catch (error) {
      next(error);
    }
  });

  router.get("/ui-themes", async (_req, res, next) => {
    try {
      const themes = runtimeHost ? await runtimeHost.getActiveUiThemes() : [];
      res.json({ themes });
    } catch (error) {
      next(error);
    }
  });

  router.get("/killswitch", async (_req, res, next) => {
    try {
      if (runtimeHost) {
        await runtimeHost.manager.init();
      } else {
        await (target as PluginManager).init();
      }
      res.json(controller.getKillSwitchSummary());
    } catch (error) {
      next(error);
    }
  });

  router.post("/killswitch", async (req, res, next) => {
    try {
      const result = await controller.applyKillSwitch(req.body);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/resolve-stream", async (req, res, next) => {
    try {
      const body = z
        .object({
          title: z.string().trim().min(1).max(300),
          artist: z.string().trim().max(300).default(""),
          album: z.string().trim().max(300).optional(),
          durationSec: z.number().nonnegative().optional(),
          source: z.string().max(80).optional(),
          externalId: z.string().max(300).optional(),
          preferredQuality: z.string().max(32).optional(),
        })
        .parse(req.body);
      if (!runtimeHost) {
        res.json({ match: null });
        return;
      }
      const { preferredQuality, ...meta } = body;
      const match = await runtimeHost.resolveStreamViaPlugins(meta, preferredQuality);
      if (!match || typeof match.streamMeta.url !== "string" || !match.streamMeta.url) {
        res.json({ match: null });
        return;
      }
      const upstream = buildUpstreamStream(match.streamMeta, match.streamMeta.url);
      pruneResolvedStreams();
      const token = crypto.randomBytes(16).toString("hex");
      resolvedStreamCache.set(token, {
        upstream,
        expiresAt: Date.now() + RESOLVED_STREAM_TTL_MS,
      });
      res.json({
        match: {
          pluginId: match.pluginId,
          streamUrl: `/api/plugins/resolved-stream/${token}`,
          mimeType: upstream.mimeType ?? null,
          bitrate: upstream.bitrate ?? null,
          sampleRate: upstream.sampleRate ?? null,
          currentLevel: upstream.currentLevel ?? null,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/resolved-stream/:token", async (req, res, next) => {
    try {
      const token = req.params.token;
      const entry = resolvedStreamCache.get(token);
      if (!entry || entry.expiresAt <= Date.now()) {
        resolvedStreamCache.delete(token);
        throw new HttpError(404, "解析音频链接已过期，请重新换源", "RESOLVED_STREAM_EXPIRED");
      }
      await proxyAudioStream(req, res, async () => entry.upstream);
    } catch (error) {
      next(error);
    }
  });

  router.post("/playback-event", async (req, res, next) => {
    try {
      const body = z
        .object({
          type: z.enum(["track_start", "track_progress", "track_end"]),
          track: z.object({
            title: z.string().trim().min(1).max(300),
            artist: z.string().trim().max(300).default(""),
            album: z.string().trim().max(300).optional(),
            durationSec: z.number().nonnegative().optional(),
            source: z.string().max(80).optional(),
            externalId: z.string().max(300).optional(),
          }),
          positionSec: z.number().nonnegative(),
          durationSec: z.number().nonnegative(),
          scrobbleEligible: z.boolean(),
        })
        .parse(req.body);
      if (!runtimeHost) {
        res.json({ delivered: [], failed: [] });
        return;
      }
      res.json(await runtimeHost.emitPlaybackEvent(body));
    } catch (error) {
      next(error);
    }
  });

  router.get("/community", async (_req, res, next) => {
    try {
      if (!runtimeHost) {
        res.json({ scripts: [] });
        return;
      }
      res.json({ scripts: await runtimeHost.community.listScripts() });
    } catch (error) {
      next(error);
    }
  });

  // The main process chooses the path via the OS picker. The renderer and
  // remote clients never receive the additional picker header.
  let importingMedia = false;
  router.post("/community/:scriptId/import-media", async (req, res, next) => {
    if (!runtimeHost || !loopbackAddress(req.ip) || req.get("origin") ||
        !matchesRemoteToken(process.env.ARIA_DESKTOP_SESSION ?? "", req.get("x-aria-local-import") ?? "")) {
      res.status(403).json({ error: "请在桌面端选择文件夹。" });
      return;
    }
    if (importingMedia) {
      res.status(409).json({ error: "已有导入任务正在进行。" });
      return;
    }
    importingMedia = true;
    try {
      const { folder } = z.object({ folder: z.string().min(1).max(32767) }).strict().parse(req.body);
      const tracks = await runtimeHost.community.scanLocalMedia(req.params.scriptId, folder);
      if (tracks.length) await upsertLibraryTracks(tracks);
      res.json({ count: tracks.length });
    } catch (error) { next(error); }
    finally { importingMedia = false; }
  });

  router.post("/community/preview", async (req, res, next) => {
    try {
      const { code, method, args } = z.object({
        code: z.string().trim().min(1).max(524288),
        method: z.string().refine(value => Object.hasOwn(communityMethods, value)),
        args: z.array(z.unknown()).max(8),
      }).strict().parse(req.body);
      res.json(await previewCommunityMethod(code, method as CommunityMethod, args));
    } catch (error) { next(error); }
  });

  router.post("/community/install", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "CommunityRuntime 未挂载", "COMMUNITY_NOT_AVAILABLE");
      }
      const body = z
        .object({
          filename: z.string().trim().min(1).max(160),
          code: z.string().min(1).max(524_288),
          createOnly: z.boolean().optional(),
          allowedHosts: z.array(z.string().trim().min(1).max(255)).optional(),
          protocol: z.enum(["lx", "musicfree"]).optional(),
        })
        .parse(req.body);
      const script = await runtimeHost.community.installScript(body);
      res.status(201).json({ script });
    } catch (error) {
      next(error);
    }
  });

  router.put("/community/:scriptId/enabled", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "CommunityRuntime 未挂载", "COMMUNITY_NOT_AVAILABLE");
      }
      const body = z.object({ enabled: z.boolean() }).parse(req.body);
      res.json({ script: await runtimeHost.community.setEnabled(req.params.scriptId, body.enabled) });
    } catch (error) {
      next(error);
    }
  });

  router.put("/community/:scriptId/hosts", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "CommunityRuntime 未挂载", "COMMUNITY_NOT_AVAILABLE");
      }
      const body = z
        .object({ allowedHosts: z.array(z.string().trim().min(1).max(255)) })
        .parse(req.body);
      res.json({
        script: await runtimeHost.community.updateAllowedHosts(
          req.params.scriptId,
          body.allowedHosts,
        ),
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/community/:scriptId", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "CommunityRuntime 未挂载", "COMMUNITY_NOT_AVAILABLE");
      }
      res.json(await runtimeHost.community.removeScript(req.params.scriptId));
    } catch (error) {
      next(error);
    }
  });

  async function respondInstallZip(
    res: express.Response,
    next: express.NextFunction,
    zipBuffer: Buffer,
    options: InstallPluginOptions,
  ) {
    try {
      const installed = await controller.installFromZip(zipBuffer, options);
      res.status(201).json({ plugin: installed });
    } catch (error) {
      if (error instanceof PluginPermissionExpansionError) {
        res.status(error.status).json({
          error: error.message,
          code: error.code,
          addedPermissions: error.addedPermissions,
        });
        return;
      }
      next(error);
    }
  }

  router.get("/catalog", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件目录服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      const refresh = req.query.refresh === "1" || req.query.refresh === "true";
      const installed = await controller.listPlugins();
      res.json(await runtimeHost.catalog.getCatalog(installed, { refresh }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/catalog/install", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件目录服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      const body = z
        .object({
          pluginId: z.string().trim().min(1).max(160),
          allowPermissionExpansion: z.boolean().optional(),
        })
        .parse(req.body);
      const pkg = await runtimeHost.catalog.resolveOfficialPluginPackage(body.pluginId);
      await respondInstallZip(res, next, pkg.zipBuffer, {
        expected: { id: body.pluginId, version: pkg.version },
        allowPermissionExpansion: body.allowPermissionExpansion,
        allowUnsignedDev: pkg.allowUnsignedDev,
        trustedBundledOfficial: pkg.trustedBundledOfficial,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/subscriptions", async (_req, res, next) => {
    try {
      if (!runtimeHost) {
        res.json({ subscriptions: [] });
        return;
      }
      res.json({ subscriptions: await runtimeHost.catalog.listSubscriptions() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/subscriptions", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件订阅服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      const body = z
        .object({
          url: z.string().trim().url().max(1000),
          name: z.string().trim().max(120).optional(),
        })
        .parse(req.body);
      const result = await runtimeHost.catalog.addSubscription(body);
      const installedScripts = await runtimeHost.community.listScripts();
      const synced = await runtimeHost.catalog.getSubscriptionPlugins(
        result.subscription.id,
        installedScripts,
      );
      res.status(201).json(synced);
    } catch (error) {
      next(error);
    }
  });

  router.get("/subscriptions/:subId/plugins", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件订阅服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      const refresh = req.query.refresh === "1" || req.query.refresh === "true";
      const installedScripts = await runtimeHost.community.listScripts();
      res.json(
        await runtimeHost.catalog.getSubscriptionPlugins(
          req.params.subId,
          installedScripts,
          { refresh },
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post("/subscriptions/install", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件订阅服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      const body = z
        .object({
          url: z.string().trim().url().max(1000),
          filename: z.string().trim().min(1).max(160).optional(),
          allowedHosts: z.array(z.string().trim().min(1).max(255)).optional(),
          protocol: z.enum(["lx", "musicfree"]).optional(),
          previewOnly: z.boolean().optional(),
        })
        .parse(req.body);
      const fetched = await runtimeHost.catalog.fetchCommunityScriptFromUrl(
        body.url,
        body.filename,
      );
      if (body.previewOnly) {
        res.json({
          filename: fetched.filename,
          preview: fetched.preview,
        });
        return;
      }
      const script = await runtimeHost.community.installScript({
        filename: body.filename ?? fetched.filename,
        code: fetched.code,
        allowedHosts: body.allowedHosts ?? fetched.preview.detectedHosts,
        protocol: body.protocol ?? fetched.preview.protocol,
        origin: "subscription",
      });
      res.status(201).json({ script });
    } catch (error) {
      next(error);
    }
  });

  router.get("/community-showcase", async (_req, res, next) => {
    try {
      const [scripts, packages] = await Promise.all([
        runtimeHost ? runtimeHost.community.listScripts() : Promise.resolve([]),
        runtimeHost ? runtimeHost.listPlugins() : Promise.resolve([]),
      ]);
      res.json({ plugins: listCommunityShowcase(scripts, packages) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/community-showcase/:exampleId/install", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "社区脚本运行时未挂载", "COMMUNITY_RUNTIME_UNAVAILABLE");
      }
      const item = getCommunityShowcaseById(req.params.exampleId);
      if (!item) {
        throw new HttpError(404, `未找到第三方示例插件: ${req.params.exampleId}`, "SHOWCASE_NOT_FOUND");
      }
      if (item.kind === "aria-package" && item.pluginId) {
        const pkg = await runtimeHost.catalog.resolveOfficialPluginPackage(item.pluginId);
        await respondInstallZip(res, next, pkg.zipBuffer, {
          expected: { id: item.pluginId, version: pkg.version },
          allowPermissionExpansion: false,
          allowUnsignedDev: pkg.allowUnsignedDev,
          trustedBundledOfficial: pkg.trustedBundledOfficial,
        });
        return;
      }
      const body = z
        .object({
          allowedHosts: z.array(z.string().trim().min(1).max(255)).optional(),
        })
        .parse(req.body ?? {});
      const script = await runtimeHost.community.installScript({
        filename: item.filename,
        code: item.code,
        allowedHosts: body.allowedHosts ?? item.detectedHosts,
        protocol: item.protocol as "lx" | "musicfree",
        origin: "example",
      });
      res.status(201).json({ script });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/subscriptions/:subId", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "插件订阅服务未挂载", "CATALOG_NOT_AVAILABLE");
      }
      res.json(await runtimeHost.catalog.removeSubscription(req.params.subId));
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/install",
    express.raw({ type: ["application/zip", "application/octet-stream"], limit: "32mb" }),
    async (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          throw new HttpError(
            400,
            "请以 application/zip 或 application/octet-stream 上传 .aria 插件包",
            "PLUGIN_ZIP_REQUIRED",
          );
        }
        const allowPermissionExpansion =
          req.query.allowPermissionExpansion === "true" || req.query.allowPermissionExpansion === "1";
        await respondInstallZip(res, next, req.body, { allowPermissionExpansion });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/:pluginId", async (req, res, next) => {
    try {
      const plugin = await controller.getPlugin(req.params.pluginId);
      if (!plugin) {
        throw new HttpError(404, `未找到插件: ${req.params.pluginId}`, "PLUGIN_NOT_FOUND");
      }
      res.json({ plugin });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:pluginId/enabled", async (req, res, next) => {
    try {
      const body = z.object({ enabled: z.boolean() }).parse(req.body);
      const plugin = await controller.setEnabled(req.params.pluginId, body.enabled);
      res.json({ plugin });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:pluginId/rollback", async (req, res, next) => {
    try {
      const body = z
        .object({ reason: z.string().max(300).optional() })
        .optional()
        .parse(req.body);
      const plugin = await controller.rollback(req.params.pluginId, body?.reason);
      res.json({ plugin });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:pluginId/reload", async (req, res, next) => {
    try {
      if (runtimeHost) {
        res.json(await runtimeHost.reload(req.params.pluginId));
        return;
      }
      const plugin = await controller.getPlugin(req.params.pluginId);
      if (!plugin) {
        throw new HttpError(404, `未找到插件: ${req.params.pluginId}`, "PLUGIN_NOT_FOUND");
      }
      res.json({ plugin, restarted: false });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:pluginId/health", async (req, res, next) => {
    try {
      if (runtimeHost) {
        res.json(await runtimeHost.healthCheck(req.params.pluginId));
        return;
      }
      const plugin = await controller.getPlugin(req.params.pluginId);
      if (!plugin) {
        throw new HttpError(404, `未找到插件: ${req.params.pluginId}`, "PLUGIN_NOT_FOUND");
      }
      res.json({
        ok: plugin.enabled && plugin.state !== "revoked" && plugin.state !== "failed",
        latencyMs: 0,
        workerActive: false,
        version: plugin.currentVersion,
        state: plugin.state,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:pluginId/config", async (req, res, next) => {
    try {
      const config = await controller.getPluginConfig(req.params.pluginId);
      res.json({ config: publicPluginConfig(config) });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:pluginId/config", async (req, res, next) => {
    try {
      const patch = z.record(z.string(), z.unknown()).parse(req.body);
      if (req.params.pluginId === "aria.source.youtube" && typeof patch.proxyUrl === "string") {
        const rawProxy = patch.proxyUrl.trim();
        const normalized = normalizeYoutubeProxyInput(rawProxy);
        if (rawProxy && !normalized) {
          throw new HttpError(
            400,
            "代理格式不正确：请填写端口（如 7890）、host:port 或 http:// 地址；目前仅支持 HTTP 代理",
            "YOUTUBE_PROXY_INVALID",
          );
        }
        patch.proxyUrl = normalized ?? "";
        await updateStore((store) => ({ ...store, youtubeProxy: normalized }));
      }
      const plugin = await controller.updatePluginConfig(req.params.pluginId, patch);
      res.json({ plugin, config: plugin.config });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:pluginId", async (req, res, next) => {
    try {
      const result = await controller.uninstall(req.params.pluginId);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
