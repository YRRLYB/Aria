import express from "express";
import { z } from "zod";
import { HttpError } from "../utils/httpError";
import {
  PluginManager,
  PluginPermissionExpansionError,
} from "../plugins/manager";
import { getDefaultPluginRuntimeHost, PluginRuntimeHost } from "../plugins/runtimeHost";

export function createPluginsRouter(
  target: PluginManager | PluginRuntimeHost = getDefaultPluginRuntimeHost(),
) {
  const router = express.Router();
  const runtimeHost = target instanceof PluginRuntimeHost ? target : null;
  const controller = target;

  router.get("/", async (_req, res, next) => {
    try {
      const plugins = await controller.listPlugins();
      const killSwitch = controller.getKillSwitchSummary();
      res.json({ plugins, killSwitch });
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
      res.json({ match });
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

  router.post("/community/install", async (req, res, next) => {
    try {
      if (!runtimeHost) {
        throw new HttpError(501, "CommunityRuntime 未挂载", "COMMUNITY_NOT_AVAILABLE");
      }
      const body = z
        .object({
          filename: z.string().trim().min(1).max(160),
          code: z.string().min(1).max(524_288),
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

  router.post(
    "/install",
    express.raw({ type: ["application/zip", "application/octet-stream"], limit: "32mb" }),
    async (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          throw new HttpError(
            400,
            "请以 application/zip 或 application/octet-stream 上传 .ariaplugin 安装包",
            "PLUGIN_ZIP_REQUIRED",
          );
        }
        const allowPermissionExpansion =
          req.query.allowPermissionExpansion === "true" || req.query.allowPermissionExpansion === "1";
        const installed = await controller.installFromZip(req.body, {
          allowPermissionExpansion,
        });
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
      res.json({ config });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:pluginId/config", async (req, res, next) => {
    try {
      const patch = z.record(z.string(), z.unknown()).parse(req.body);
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
