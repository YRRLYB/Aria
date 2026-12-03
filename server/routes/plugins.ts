import express from "express";
import { z } from "zod";
import { HttpError } from "../utils/httpError";
import {
  getDefaultPluginManager,
  PluginPermissionExpansionError,
  type PluginManager,
} from "../plugins/manager";

export function createPluginsRouter(manager: PluginManager = getDefaultPluginManager()) {
  const router = express.Router();

  router.get("/", async (_req, res, next) => {
    try {
      const plugins = await manager.listPlugins();
      const killSwitch = manager.getKillSwitchSummary();
      res.json({ plugins, killSwitch });
    } catch (error) {
      next(error);
    }
  });

  router.get("/killswitch", async (_req, res, next) => {
    try {
      await manager.init();
      res.json(manager.getKillSwitchSummary());
    } catch (error) {
      next(error);
    }
  });

  router.post("/killswitch", async (req, res, next) => {
    try {
      const result = await manager.applyKillSwitch(req.body);
      res.json(result);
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
        const installed = await manager.installFromZip(req.body, {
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
      const plugin = await manager.getPlugin(req.params.pluginId);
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
      const plugin = await manager.setEnabled(req.params.pluginId, body.enabled);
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
      const plugin = await manager.rollback(req.params.pluginId, body?.reason);
      res.json({ plugin });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:pluginId/config", async (req, res, next) => {
    try {
      const config = await manager.getPluginConfig(req.params.pluginId);
      res.json({ config });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:pluginId/config", async (req, res, next) => {
    try {
      const patch = z.record(z.string(), z.unknown()).parse(req.body);
      const plugin = await manager.updatePluginConfig(req.params.pluginId, patch);
      res.json({ plugin, config: plugin.config });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:pluginId", async (req, res, next) => {
    try {
      const result = await manager.uninstall(req.params.pluginId);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
