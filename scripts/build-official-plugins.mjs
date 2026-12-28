#!/usr/bin/env node
import crypto from "node:crypto";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const SIGNATURE_FILENAME = "SIGNATURE.ed25519";

export const OFFICIAL_PLUGIN_PACKAGES = {
  bilibili: { dir: "plugin-bilibili", external: [] },
  qq: { dir: "plugin-qq", external: [] },
  youtube: { dir: "plugin-youtube", external: [] },
  netease: { dir: "plugin-netease", external: ["NeteaseCloudMusicApi"] },
  lrclib: { dir: "plugin-lrclib", external: [] },
  lastfm: { dir: "plugin-lastfm", external: [] },
  aurora: { dir: "plugin-aurora-theme", external: [] },
};

function crc32(buf) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files) {
  const entries = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [rawName, content] of entries) {
    const name = rawName.replace(/\\/g, "/");
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const crc = crc32(dataBuf);
    const compressed = zlib.deflateRawSync(dataBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(LFH_SIG, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(CD_SIG, 0);
    cdh.writeUInt16LE(0x0314, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compressed);
    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export async function buildOfficialPluginZip(pluginKey, options = {}) {
  const entry = OFFICIAL_PLUGIN_PACKAGES[pluginKey];
  if (!entry) {
    throw new Error(`Unknown plugin package key: ${pluginKey}`);
  }
  const pluginDir = path.join(REPO_ROOT, "packages", entry.dir);
  const manifestRaw = await readFile(path.join(pluginDir, "aria-plugin.json"), "utf8");
  let manifest = JSON.parse(manifestRaw);
  if (options.versionOverride) {
    manifest.version = options.versionOverride;
  }
  if (options.manifestPatch && typeof options.manifestPatch === "object") {
    manifest = {
      ...manifest,
      ...options.manifestPatch,
      permissions: {
        ...manifest.permissions,
        ...(options.manifestPatch.permissions ?? {}),
      },
    };
  }

  const workDir = await mkdtemp(path.join(tmpdir(), `aria-build-${pluginKey}-`));
  const outEntry = path.join(workDir, "dist", "index.mjs");
  try {
    const hostNcmShimPlugin = {
      name: "aria-host-ncm-shim",
      setup(build) {
        build.onResolve({ filter: /^NeteaseCloudMusicApi$/ }, () => ({
          path: "NeteaseCloudMusicApi",
          namespace: "aria-host-ncm",
        }));
        build.onLoad({ filter: /.*/, namespace: "aria-host-ncm" }, () => ({
          contents: `
            import { createRequire as _ariaCreateRequire } from "node:module";
            import path from "node:path";
            const hostDir = process.env.ARIA_HOST_NODE_MODULES;
            const req = hostDir
              ? _ariaCreateRequire(path.join(hostDir, "_anchor.cjs"))
              : _ariaCreateRequire(import.meta.url);
            const ncmApi = req("NeteaseCloudMusicApi");
            export default ncmApi;
          `,
          loader: "js",
        }));
      },
    };

    await esbuild.build({
      entryPoints: [path.join(pluginDir, "src", "index.ts")],
      outfile: outEntry,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
      minify: true,
      plugins: entry.external.includes("NeteaseCloudMusicApi") ? [hostNcmShimPlugin] : [],
      external: entry.external.filter((pkg) => pkg !== "NeteaseCloudMusicApi"),
      banner: {
        js: 'import { createRequire as __ariaCreateRequire } from "node:module"; const require = __ariaCreateRequire(import.meta.url);',
      },
    });

    const bundleBuf = await readFile(outEntry);
    const manifestBuf = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const files = {
      "aria-plugin.json": manifestBuf,
      "dist/index.mjs": bundleBuf,
    };

    if (options.privateKeyPem) {
      const digestRows = Object.entries(files)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([relPath, buf]) => {
          const hex = crypto.createHash("sha256").update(buf).digest("hex");
          return `${relPath}  ${hex}\n`;
        })
        .join("");
      const sig = crypto
        .sign(null, Buffer.from(digestRows, "utf8"), options.privateKeyPem)
        .toString("base64");
      files[SIGNATURE_FILENAME] = `${sig}\n`;
    }

    const zipBuffer = createZipBuffer(files);
    const zipSha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
    let outPath = null;
    if (options.outPath) {
      outPath = path.resolve(options.outPath);
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(outPath, zipBuffer);
    }

    return {
      manifest,
      bundleBytes: bundleBuf.byteLength,
      zipBytes: zipBuffer.byteLength,
      zipSha256,
      zipBuffer,
      outPath,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function runCli() {
  const argv = process.argv.slice(2);
  let keyPath = null;
  let outDir = path.join(REPO_ROOT, "dist-plugins");
  let versionOverride = null;
  let pluginName = null;
  let buildAll = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--key") keyPath = argv[++i] ?? null;
    else if (arg === "--out-dir") outDir = argv[++i] ?? outDir;
    else if (arg === "--version") versionOverride = argv[++i] ?? null;
    else if (arg === "--plugin") pluginName = argv[++i] ?? null;
    else if (arg === "--all") buildAll = true;
  }

  const keys =
    buildAll || !pluginName ? Object.keys(OFFICIAL_PLUGIN_PACKAGES) : [pluginName];

  const privateKeyPem = keyPath ? await readFile(path.resolve(keyPath), "utf8") : undefined;
  await mkdir(outDir, { recursive: true });
  const existingEntries = await readdir(outDir).catch(() => []);
  for (const existing of existingEntries) {
    if (existing.endsWith(".ariaplugin")) {
      await rm(path.join(outDir, existing), { force: true }).catch(() => undefined);
    }
  }
  const catalogEntries = [];
  for (const key of keys) {
    const entry = OFFICIAL_PLUGIN_PACKAGES[key];
    if (!entry) {
      console.error(`Unknown plugin: ${key}`);
      process.exitCode = 1;
      return;
    }
    const manifest = JSON.parse(
      await readFile(path.join(REPO_ROOT, "packages", entry.dir, "aria-plugin.json"), "utf8"),
    );
    const filename = `${manifest.id}.aria`;
    const outPath = path.join(outDir, filename);
    const result = await buildOfficialPluginZip(key, {
      privateKeyPem,
      outPath,
      versionOverride: versionOverride ?? undefined,
    });
    catalogEntries.push({
      id: result.manifest.id,
      version: result.manifest.version,
      filename,
      sha256: result.zipSha256,
      sizeBytes: result.zipBytes,
      signed: Boolean(privateKeyPem),
    });
    console.log(
      `[build-official-plugins] ${result.manifest.id}@${result.manifest.version} -> ${result.outPath} (${result.zipBytes} bytes, signed=${Boolean(privateKeyPem)})`,
    );
  }

  await mkdir(outDir, { recursive: true });
  const catalogPath = path.join(outDir, "catalog.json");
  await writeFile(
    catalogPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        signed: Boolean(privateKeyPem),
        plugins: catalogEntries,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log(`[build-official-plugins] wrote catalog -> ${catalogPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    console.error("[build-official-plugins] failed:", error);
    process.exitCode = 1;
  });
}
