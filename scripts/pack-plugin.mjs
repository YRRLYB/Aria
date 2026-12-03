#!/usr/bin/env node
import crypto from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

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

async function collectPluginFiles(rootDir) {
  const files = {};
  const digestRows = [];

  async function walk(currentDir, prefixPosix) {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      const relPosix = prefixPosix ? `${prefixPosix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        throw new Error(`Refusing symlink inside plugin directory: ${relPosix}`);
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        await walk(fullPath, relPosix);
        continue;
      }
      if (!entry.isFile()) continue;
      if (relPosix === SIGNATURE_FILENAME) continue;
      if (relPosix.toLowerCase().endsWith(".node")) {
        throw new Error(`Native .node binary is forbidden inside .ariaplugin: ${relPosix}`);
      }
      const content = await readFile(fullPath);
      files[relPosix] = content;
      const hash = crypto.createHash("sha256").update(content).digest("hex");
      digestRows.push({ relPosix, hash });
    }
  }

  await walk(path.resolve(rootDir), "");
  digestRows.sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));
  const canonicalDigest = digestRows.map((row) => `${row.relPosix}  ${row.hash}\n`).join("");
  return { files, canonicalDigest };
}

function parseArgs(argv) {
  const result = {
    pluginDir: null,
    keyPath: null,
    outPath: null,
    generateDevKeyPrefix: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      result.help = true;
    } else if (arg === "--key") {
      result.keyPath = argv[++i] ?? null;
    } else if (arg === "--out") {
      result.outPath = argv[++i] ?? null;
    } else if (arg === "--generate-dev-key") {
      result.generateDevKeyPrefix = argv[++i] ?? null;
    } else if (!arg.startsWith("-") && !result.pluginDir) {
      result.pluginDir = arg;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.generateDevKeyPrefix && !args.pluginDir)) {
    console.log(
      [
        "Usage:",
        "  node scripts/pack-plugin.mjs <pluginDir> [--key <private.pem>] [--out <out.ariaplugin>]",
        "  node scripts/pack-plugin.mjs --generate-dev-key <prefix>",
      ].join("\n"),
    );
    return;
  }

  if (args.generateDevKeyPrefix) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const pubPath = `${args.generateDevKeyPrefix}.pub.pem`;
    const privPath = `${args.generateDevKeyPrefix}.key.pem`;
    await mkdir(path.dirname(path.resolve(pubPath)), { recursive: true });
    await writeFile(pubPath, publicKey, "utf8");
    await writeFile(privPath, privateKey, { encoding: "utf8", mode: 0o600 });
    console.log(`Generated Ed25519 keypair:\n  public : ${pubPath}\n  private: ${privPath}`);
    if (!args.pluginDir) return;
  }

  const pluginDir = path.resolve(args.pluginDir);
  const manifestRaw = await readFile(path.join(pluginDir, "aria-plugin.json"), "utf8");
  const manifest = JSON.parse(manifestRaw);
  if (!manifest?.id || !manifest?.version) {
    throw new Error("aria-plugin.json must define valid `id` and `version` fields.");
  }

  const { files, canonicalDigest } = await collectPluginFiles(pluginDir);
  if (args.keyPath) {
    const privPem = await readFile(path.resolve(args.keyPath), "utf8");
    const signature = crypto.sign(null, Buffer.from(canonicalDigest, "utf8"), privPem).toString("base64");
    files[SIGNATURE_FILENAME] = `${signature}\n`;
  }

  const zipBuf = createZipBuffer(files);
  const outPath = path.resolve(args.outPath || `${manifest.id}-${manifest.version}.ariaplugin`);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, zipBuf);
  console.log(
    `Packed ${outPath} (${(zipBuf.length / 1024).toFixed(1)} KB, signed=${Boolean(args.keyPath)})`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
