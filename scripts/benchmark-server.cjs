// Cold Pure Core start. Use a throwaway data directory, never the desktop profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(__dirname, "..");
async function run() {
  if (process.argv.includes("--sample")) {
    const port = await new Promise((resolve) => {
      const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => resolve(port));
      });
    });
    process.env.ARIA_API_PORT = String(port);
    const before = process.cpuUsage();
    const start = performance.now();
    require(path.join(root, "dist-server/index.cjs"));
    const endpoint = "http://127.0.0.1:" + port;
    const sources = await fetch(endpoint + "/api/sources").then(r => r.json());
    assert.deepEqual(sources.sources.map(s => s.id).sort(), ["subsonic", "webdav"]);
    const startupMs = performance.now() - start;
    const cpu = process.cpuUsage(before);
    await delay(300);
    global.gc();
    const { rss, heapUsed } = process.memoryUsage();
    const metrics = {
      startupMs: Math.round(startupMs), cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      rssMiB: +(rss / 1048576).toFixed(2), heapMiB: +(heapUsed / 1048576).toFixed(2),
      ncmLoaded: Object.keys(require.cache).some(f => f.includes("NeteaseCloudMusicApi")),
    };
    assert.equal(metrics.ncmLoaded, false, "Pure Core should not load the NetEase client on startup");
    process.stdout.write("SERVER_METRICS " + JSON.stringify(metrics) + "\n", () => process.exit(0));
    return;
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "aria-api-bench-"));
  try {
    const env = {
      ...process.env, ARIA_DATA_DIR: temp, ARIA_PURE_CORE: "1", ARIA_REMOTE_ENABLED: "0",
      ARIA_PLUGIN_CATALOG_URL: "", ARIA_PLUGIN_KILLSWITCH_URL: "",
    };
    const res = spawnSync(process.execPath, ["--expose-gc", __filename, "--sample"], {
      env, cwd: temp, stdio: "inherit", windowsHide: true, timeout: 20000,
    });
    if (res.error) throw res.error;
    assert.equal(res.status, 0);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
run().catch(e => { console.error(e); process.exit(1); });
