#!/usr/bin/env node
import crypto from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_DIR = path.join(REPO_ROOT, "packages", "plugin-bilibili");

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const SIGNATURE_FILENAME = "SIGNATURE.ed25519";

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

export async function buildBilibiliPluginZip(options = {}) {
  const manifestRaw = await readFile(path.join(PLUGIN_DIR, "aria-plugin.json"), "utf8");
  const manifest = JSON.parse(manifestRaw);
  if (options.versionOverride) {
    manifest.version = options.versionOverride;
  }

  const workDir = await mkdtemp(path.join(tmpdir(), "aria-build-bili-"));
  const outEntry = path.join(workDir, "dist", "index.mjs");
  try {
    await esbuild.build({
      entryPoints: [path.join(PLUGIN_DIR, "src", "index.ts")],
      outfile: outEntry,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
      minify: true,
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
  let outPath = path.join(REPO_ROOT, "dist-plugins", "aria.source.bilibili.ariaplugin");
  let versionOverride = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--key") keyPath = argv[++i] ?? null;
    else if (arg === "--out") outPath = argv[++i] ?? outPath;
    else if (arg === "--version") versionOverride = argv[++i] ?? null;
  }

  const privateKeyPem = keyPath ? await readFile(path.resolve(keyPath), "utf8") : undefined;
  const result = await buildBilibiliPluginZip({ outPath, privateKeyPem, versionOverride });
  console.log(
    `Built ${result.manifest.id}@${result.manifest.version}: bundle=${(result.bundleBytes / 1024).toFixed(1)} KB, zip=${(result.zipBytes / 1024).toFixed(1)} KB -> ${result.outPath}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
