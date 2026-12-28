import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { createLogger } from "./logger.cjs";

it("keeps route and status diagnostics but omits credentials from both log channels", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aria-log-test-"));
  try {
    const logger = createLogger({ isReady: () => true, getPath: () => dir });
    logger.writeLog("desktop.log", "401 https://name:fixture@host.test/track?token=fixture&level=lossless", {
      headers: { "Authorization": "Bearer fixture", Cookie: "first=fixture; second=fixture" },
      youtubeOauth: { accessToken: "fixture" }, config: { sessionKey: "fixture" },
    });
    logger.logRendererPayload({ message: "GET /api/plugins/resolved-stream/fixture?token=fixture", context: { password: "fixture" } });
    const logs = ["desktop.log", "renderer.log"].map(f => readFileSync(path.join(dir,"logs",f),"utf8")).join("");
    expect(logs).toContain("401");
    expect(logs).toContain("/track");
    expect(logs.includes("fixture")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
