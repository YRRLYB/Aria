import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { HttpError } from "../utils/httpError";

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_FILES = 500;

function computeCrc32(buf: Buffer): number {
  const maybeBuiltin = (zlib as unknown as { crc32?: (data: Buffer) => number }).crc32;
  if (typeof maybeBuiltin === "function") {
    return maybeBuiltin(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizeZipEntryPath(rawName: string): string {
  const posix = rawName.replace(/\\/g, "/");
  if (!posix || posix.includes("\0")) {
    throw new HttpError(400, `非法 ZIP 条目路径: ${rawName}`, "PLUGIN_ZIP_PATH_INVALID");
  }
  if (posix.startsWith("/") || /^[A-Za-z]:/.test(posix)) {
    throw new HttpError(400, `禁止绝对路径 ZIP 条目: ${rawName}`, "PLUGIN_ZIP_PATH_INVALID");
  }
  const parts = posix.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.some((part) => part === "..")) {
    throw new HttpError(400, `禁止路径穿越 ZIP 条目: ${rawName}`, "PLUGIN_ZIP_PATH_INVALID");
  }
  if (posix.endsWith("/")) {
    return `${parts.join("/")}/`;
  }
  return parts.join("/");
}

function findEocdOffset(zipBuffer: Buffer): number {
  const minOffset = Math.max(0, zipBuffer.length - 22 - 65535);
  for (let offset = zipBuffer.length - 22; offset >= minOffset; offset -= 1) {
    if (zipBuffer.readUInt32LE(offset) === EOCD_SIG) {
      return offset;
    }
  }
  throw new HttpError(400, "无效的插件 ZIP 包（缺少 EOCD 头）", "PLUGIN_ZIP_INVALID");
}

/**
 * Extracts a standard ZIP (or `.aria` / legacy `.ariaplugin`) archive safely to `destDir`,
 * rejecting symlinks, path traversal, CRC mismatches, and `.node` binaries.
 */
export async function extractZipSafe(
  zipBuffer: Buffer,
  destDir: string,
  options: { maxTotalBytes?: number; maxFiles?: number } = {},
): Promise<string[]> {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new HttpError(400, "无效的插件 ZIP 包", "PLUGIN_ZIP_INVALID");
  }

  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const eocdOffset = findEocdOffset(zipBuffer);

  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (entryCount > maxFiles) {
    throw new HttpError(400, `插件包内文件数量超出限制 (${entryCount} > ${maxFiles})`, "PLUGIN_ZIP_TOO_MANY_FILES");
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new HttpError(400, "损坏的插件 ZIP 目录结构", "PLUGIN_ZIP_INVALID");
  }

  await mkdir(destDir, { recursive: true });
  const resolvedDest = path.resolve(destDir);
  const extractedFiles: string[] = [];
  let totalUncompressed = 0;
  let cursor = cdOffset;

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(cursor) !== CD_SIG) {
      throw new HttpError(400, "损坏的插件 ZIP 中央目录条目", "PLUGIN_ZIP_INVALID");
    }

    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const externalAttr = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    // Unix mode in upper 16 bits of external file attributes.
    const unixType = (externalAttr >>> 16) & 0o170000;
    if (unixType === 0o120000) {
      throw new HttpError(400, `禁止插件包内包含符号链接: ${rawName}`, "PLUGIN_SYMLINK_FORBIDDEN");
    }

    const normPath = normalizeZipEntryPath(rawName);
    if (!normPath || normPath.endsWith("/")) {
      continue;
    }

    if (normPath.toLowerCase().endsWith(".node")) {
      throw new HttpError(400, `严禁官方/社区插件包含原生 .node 二进制: ${normPath}`, "PLUGIN_NATIVE_BINARY_FORBIDDEN");
    }

    if ((flags & 0x01) !== 0) {
      throw new HttpError(400, `不支持加密 ZIP 条目: ${normPath}`, "PLUGIN_ZIP_INVALID");
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new HttpError(413, `插件解压总大小超出限制 (${maxTotalBytes} bytes)`, "PLUGIN_ZIP_TOO_LARGE");
    }

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== LFH_SIG) {
      throw new HttpError(400, `损坏的本地文件头: ${normPath}`, "PLUGIN_ZIP_INVALID");
    }

    const lfhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new HttpError(400, `插件 ZIP 条目数据越界: ${normPath}`, "PLUGIN_ZIP_INVALID");
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      try {
        content = zlib.inflateRawSync(compressedSlice, {
          maxOutputLength: Math.max(uncompressedSize, maxTotalBytes),
        });
      } catch (error) {
        throw new HttpError(
          400,
          `插件 ZIP 条目解压失败 (${normPath}): ${error instanceof Error ? error.message : String(error)}`,
          "PLUGIN_ZIP_INVALID",
        );
      }
    } else {
      throw new HttpError(400, `不支持的 ZIP 压缩方式 (${method}): ${normPath}`, "PLUGIN_ZIP_UNSUPPORTED_METHOD");
    }

    if (content.length !== uncompressedSize || computeCrc32(content) !== expectedCrc) {
      throw new HttpError(400, `插件 ZIP 校验和失败: ${normPath}`, "PLUGIN_ZIP_CRC_MISMATCH");
    }

    const targetPath = path.resolve(resolvedDest, normPath);
    const relCheck = path.relative(resolvedDest, targetPath);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      throw new HttpError(400, `ZIP 条目路径越界: ${normPath}`, "PLUGIN_ZIP_PATH_INVALID");
    }

    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, content);
    extractedFiles.push(normPath);
  }

  return extractedFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Builds a deterministic standard ZIP archive from in-memory file entries.
 */
export function createZipBuffer(files: Record<string, Buffer | string>): Buffer {
  const entries = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [rawName, rawContent] of entries) {
    const name = rawName.replace(/\\/g, "/");
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(rawContent, "utf8");
    const crc = computeCrc32(dataBuf);
    const compressed = zlib.deflateRawSync(dataBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(LFH_SIG, 0);
    lfh.writeUInt16LE(20, 4); // version needed: 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(CD_SIG, 0);
    cdh.writeUInt16LE(0x0314, 4); // UNIX + 2.0
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file permissions
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compressed);
    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}
