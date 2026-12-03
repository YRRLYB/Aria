import express from "express";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { PluginManager } from "../plugins/manager";
import { generateEd25519KeyPairForTests, packSignedPluginZip, signKillSwitchPayload } from "../plugins/security";
import { HttpError } from "../utils/httpError";
import { createPluginsRouter } from "./plugins";

type LocalResponse = { status: number | undefined; headers: IncomingHttpHeaders; body: Buffer };

function sendRequest(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: Buffer | string } = {},
): Promise<LocalResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function sendJson(url: string, method: string, payload?: unknown) {
  const raw = payload === undefined ? undefined : Buffer.from(JSON.stringify(payload), "utf8");
  return sendRequest(url, {
    method,
    headers: raw
      ? { "content-type": "application/json", "content-length": String(raw.length) }
      : undefined,
    body: raw,
  });
}

function jsonOf(response: LocalResponse): Record<string, unknown> {
  return JSON.parse(response.body.toString("utf8")) as Record<string, unknown>;
}

const cleanups: Array<() => Promise<void>> = [];

describe("/api/plugins router", () => {
  afterEach(async () => {
    while (cleanups.length) {
      await cleanups.pop()!();
    }
  });

  async function startServer() {
    const dataDir = await mkdtemp(path.join(tmpdir(), "aria-plugins-route-"));
    const keys = generateEd25519KeyPairForTests();
    const manager = new PluginManager({ dataDir, ariaVersion: "0.9.2", publicKeyPem: keys.publicKeyPem });

    const app = express();
    app.use(express.json({ limit: "1mb" }));
    app.use("/api/plugins", createPluginsRouter(manager));
    app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Bad request", issues: error.issues });
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: error instanceof Error ? error.message : "Unknown error" });
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/plugins`;

    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dataDir, { recursive: true, force: true });
    });

    return { baseUrl, keys };
  }

  it("handles full plugin HTTP lifecycle: install, permission escalation prompt, config, toggle, rollback, killswitch, uninstall", async () => {
    const { baseUrl, keys } = await startServer();

    const emptyList = jsonOf(await sendRequest(baseUrl));
    expect(emptyList.plugins).toEqual([]);

    const manifestBase = {
      schemaVersion: 1,
      id: "aria.source.qq",
      name: "QQ 音乐",
      version: "1.0.0",
      engines: { aria: ">=0.9.2 <2.0.0" },
      runtime: "official-worker",
      domains: ["source"],
      entry: "dist/index.mjs",
      permissions: {
        network: ["u.y.qq.com"],
        secrets: true,
        storageQuotaMb: 16,
        playbackEvents: false,
        webviewLogin: false,
      },
      configSchema: [
        { key: "quality", type: "select", label: "画质", default: "flac", options: [{ label: "FLAC", value: "flac" }, { label: "320K", value: "320k" }] },
      ],
    };

    const zipV1 = packSignedPluginZip(
      {
        "aria-plugin.json": JSON.stringify(manifestBase),
        "dist/index.mjs": "export default { v: 1 };\n",
      },
      keys.privateKeyPem,
    );

    const resInstallV1 = await sendRequest(`${baseUrl}/install`, {
      method: "POST",
      headers: { "content-type": "application/zip", "content-length": String(zipV1.length) },
      body: zipV1,
    });
    expect(resInstallV1.status).toBe(201);
    expect((jsonOf(resInstallV1).plugin as Record<string, unknown>).currentVersion).toBe("1.0.0");

    // Config update & validation.
    const resConfig = await sendJson(`${baseUrl}/aria.source.qq/config`, "PUT", { quality: "320k" });
    expect(resConfig.status).toBe(200);
    expect(jsonOf(resConfig).config).toEqual({ quality: "320k" });

    // Upgrade with new network host -> 409 PLUGIN_PERMISSION_EXPANSION until approved.
    const zipV2 = packSignedPluginZip(
      {
        "aria-plugin.json": JSON.stringify({
          ...manifestBase,
          version: "1.1.0",
          permissions: { ...manifestBase.permissions, network: ["u.y.qq.com", "c.y.qq.com"] },
        }),
        "dist/index.mjs": "export default { v: 2 };\n",
      },
      keys.privateKeyPem,
    );

    const blockedUpgrade = await sendRequest(`${baseUrl}/install`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "content-length": String(zipV2.length) },
      body: zipV2,
    });
    expect(blockedUpgrade.status).toBe(409);
    expect(jsonOf(blockedUpgrade)).toMatchObject({
      code: "PLUGIN_PERMISSION_EXPANSION",
      addedPermissions: ["network:c.y.qq.com"],
    });

    const allowedUpgrade = await sendRequest(`${baseUrl}/install?allowPermissionExpansion=true`, {
      method: "POST",
      headers: { "content-type": "application/zip", "content-length": String(zipV2.length) },
      body: zipV2,
    });
    expect(allowedUpgrade.status).toBe(201);
    expect((jsonOf(allowedUpgrade).plugin as Record<string, unknown>).previousVersion).toBe("1.0.0");

    // Manual rollback returns to 1.0.0.
    const rolledBack = await sendJson(`${baseUrl}/aria.source.qq/rollback`, "POST", { reason: "user downgrade" });
    expect(rolledBack.status).toBe(200);
    expect((jsonOf(rolledBack).plugin as Record<string, unknown>).currentVersion).toBe("1.0.0");

    // Disable & re-enable.
    const disabled = await sendJson(`${baseUrl}/aria.source.qq/enabled`, "PUT", { enabled: false });
    expect(disabled.status).toBe(200);
    expect((jsonOf(disabled).plugin as Record<string, unknown>).enabled).toBe(false);

    // Signed Kill Switch revokes 1.0.0.
    const ksPayload = signKillSwitchPayload(
      {
        revision: 1,
        issuedAt: "2026-12-03T12:30:00Z",
        revoked: [{ pluginId: "aria.source.qq", reason: "emergency kill" }],
      },
      keys.privateKeyPem,
    );
    const ksRes = await sendJson(`${baseUrl}/killswitch`, "POST", ksPayload);
    expect(ksRes.status).toBe(200);
    expect(jsonOf(ksRes).revokedPlugins).toEqual(["aria.source.qq"]);

    const tryReenable = await sendJson(`${baseUrl}/aria.source.qq/enabled`, "PUT", { enabled: true });
    expect(tryReenable.status).toBe(403);
    expect(jsonOf(tryReenable).code).toBe("PLUGIN_REVOKED");

    // Uninstall cleans up.
    const delRes = await sendRequest(`${baseUrl}/aria.source.qq`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(jsonOf(await sendRequest(baseUrl)).plugins).toEqual([]);
  });
});
