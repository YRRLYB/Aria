import crypto from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { HttpError } from "../utils/httpError";
import { fetchWithPolicy } from "../utils/publicHttp";
import { readResponseBuffer } from "../utils/responseBuffer";
import { createZipBuffer } from "./zipExtract";

export const SIGNATURE_FILENAME = "SIGNATURE.ed25519";

/**
 * Default official Ed25519 SPKI public key embedded in Aria Core.
 * Can be overridden in deployments/tests via `ARIA_PLUGIN_PUBLIC_KEY_PEM`.
 */
export const DEFAULT_OFFICIAL_PLUGIN_PUBLIC_KEY_PEM = [
  "-----BEGIN PUBLIC KEY-----",
  "MCowBQYDK2VwAyEAvqlWGpcrDbx6ZvlIEKEpDrdcrDjRNaiP2iBHdIw8kg0=",
  "-----END PUBLIC KEY-----",
  "",
].join("\n");

export function resolveOfficialPublicKeyPem(override?: string): string {
  const fromArg = override?.trim();
  if (fromArg) return fromArg;
  const fromEnv = process.env.ARIA_PLUGIN_PUBLIC_KEY_PEM?.trim();
  if (fromEnv) return fromEnv;
  return DEFAULT_OFFICIAL_PLUGIN_PUBLIC_KEY_PEM;
}

export function generateEd25519KeyPairForTests(): {
  publicKeyPem: string;
  privateKeyPem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

export function signBytesEd25519(data: Buffer | string, privateKeyPem: string): string {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
  return crypto.sign(null, payload, privateKeyPem).toString("base64");
}

export function verifyBytesEd25519(
  data: Buffer | string,
  signatureBase64: string,
  publicKeyPem: string,
): boolean {
  const trimmedSig = signatureBase64.trim();
  if (!trimmedSig) return false;
  try {
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const sigBuf = Buffer.from(trimmedSig, "base64");
    if (!sigBuf.length) return false;
    return crypto.verify(null, payload, publicKeyPem, sigBuf);
  } catch {
    return false;
  }
}

function sha256Hex(content: Buffer): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

/**
 * Produces a deterministic manifest digest over every file under `rootDir`
 * (excluding top-level `SIGNATURE.ed25519`), rejecting symlinks and `.node`.
 */
export async function computeDirectoryDigest(rootDir: string): Promise<string> {
  const resolvedRoot = path.resolve(rootDir);
  const collected: Array<{ relPath: string; digest: string }> = [];

  async function walk(currentDir: string, prefixPosix: string): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        throw new HttpError(
          400,
          `禁止插件目录包含符号链接: ${prefixPosix ? `${prefixPosix}/${entry.name}` : entry.name}`,
          "PLUGIN_SYMLINK_FORBIDDEN",
        );
      }
      const relPosix = prefixPosix ? `${prefixPosix}/${entry.name}` : entry.name;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        await walk(fullPath, relPosix);
        continue;
      }

      if (!entry.isFile()) continue;
      if (relPosix === SIGNATURE_FILENAME) continue;
      if (relPosix.toLowerCase().endsWith(".node")) {
        throw new HttpError(
          400,
          `严禁插件包含原生 .node 二进制: ${relPosix}`,
          "PLUGIN_NATIVE_BINARY_FORBIDDEN",
        );
      }

      const content = await readFile(fullPath);
      collected.push({ relPath: relPosix, digest: sha256Hex(content) });
    }
  }

  await walk(resolvedRoot, "");
  collected.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return collected.map((item) => `${item.relPath}  ${item.digest}\n`).join("");
}

export async function signPluginDirectory(rootDir: string, privateKeyPem: string): Promise<string> {
  const digest = await computeDirectoryDigest(rootDir);
  const sig = signBytesEd25519(digest, privateKeyPem);
  await writeFile(path.join(rootDir, SIGNATURE_FILENAME), `${sig}\n`, "utf8");
  return sig;
}

export async function verifyPluginDirectorySignature(
  rootDir: string,
  publicKeyPem: string,
): Promise<{ ok: boolean; digest: string; reason?: string }> {
  const digest = await computeDirectoryDigest(rootDir);
  let signatureText: string;
  try {
    signatureText = await readFile(path.join(rootDir, SIGNATURE_FILENAME), "utf8");
  } catch {
    return { ok: false, digest, reason: `缺少签名文件 ${SIGNATURE_FILENAME}` };
  }

  const ok = verifyBytesEd25519(digest, signatureText.trim(), publicKeyPem);
  return ok ? { ok: true, digest } : { ok: false, digest, reason: "Ed25519 签名验证未通过" };
}

/**
 * Computes the canonical SHA-256 file manifest digest over in-memory files,
 * embeds `SIGNATURE.ed25519`, and returns a valid `.aria` ZIP buffer.
 */
export function packSignedPluginZip(
  files: Record<string, Buffer | string>,
  privateKeyPem: string,
): Buffer {
  const normalized: Record<string, Buffer | string> = {};
  const digestRows: Array<{ relPath: string; digest: string }> = [];

  for (const [rawName, content] of Object.entries(files)) {
    const relPath = rawName.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!relPath || relPath === SIGNATURE_FILENAME) continue;
    normalized[relPath] = content;
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    digestRows.push({ relPath, digest: sha256Hex(buf) });
  }

  digestRows.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const canonicalDigest = digestRows.map((row) => `${row.relPath}  ${row.digest}\n`).join("");
  normalized[SIGNATURE_FILENAME] = `${signBytesEd25519(canonicalDigest, privateKeyPem)}\n`;

  return createZipBuffer(normalized);
}

export const RevokedPluginRuleSchema = z.object({
  pluginId: z.string().min(1),
  versions: z.array(z.string().min(1)).optional(),
  reason: z.string().min(1).max(300),
});
export type RevokedPluginRule = z.infer<typeof RevokedPluginRuleSchema>;

export const KillSwitchPayloadSchema = z.object({
  revision: z.number().int().nonnegative(),
  issuedAt: z.string().min(1),
  revoked: z.array(RevokedPluginRuleSchema),
  signature: z.string().min(1),
});
export type KillSwitchPayload = z.infer<typeof KillSwitchPayloadSchema>;

export type KillSwitchState = {
  revision: number;
  issuedAt: string | null;
  updatedAt: number | null;
  revoked: RevokedPluginRule[];
};

export function canonicalKillSwitchBody(
  payload: Pick<KillSwitchPayload, "revision" | "issuedAt" | "revoked">,
): string {
  return JSON.stringify({
    revision: payload.revision,
    issuedAt: payload.issuedAt,
    revoked: payload.revoked,
  });
}

export function signKillSwitchPayload(
  unsigned: Pick<KillSwitchPayload, "revision" | "issuedAt" | "revoked">,
  privateKeyPem: string,
): KillSwitchPayload {
  const signature = signBytesEd25519(canonicalKillSwitchBody(unsigned), privateKeyPem);
  return { ...unsigned, signature };
}

/**
 * Signed, monotonic-revision Kill Switch state persisted under
 * `<pluginsDir>/killswitch-state.json` to block spoofed or stale replay payloads.
 */
export class KillSwitchStore {
  private readonly statePath: string;
  private readonly publicKeyPem: string;
  private state: KillSwitchState = {
    revision: 0,
    issuedAt: null,
    updatedAt: null,
    revoked: [],
  };

  constructor(pluginsDir: string, options: { publicKeyPem?: string } = {}) {
    this.statePath = path.join(pluginsDir, "killswitch-state.json");
    this.publicKeyPem = resolveOfficialPublicKeyPem(options.publicKeyPem);
  }

  async load(): Promise<KillSwitchState> {
    try {
      const raw = await readFile(this.statePath, "utf8");
      const disk = JSON.parse(raw);
      const result = KillSwitchPayloadSchema.safeParse(disk);
      if (result.success && result.data.revision >= this.state.revision &&
          verifyBytesEd25519(canonicalKillSwitchBody(result.data), result.data.signature, this.publicKeyPem)) {
        const parsed = result.data;
        this.state = {
          revision: parsed.revision,
          issuedAt: parsed.issuedAt,
          updatedAt: typeof disk.updatedAt === "number" ? disk.updatedAt : null,
          revoked: parsed.revoked,
        };
      }
    } catch {
      // Keep default empty state when missing or unreadable.
    }
    return this.getSummary();
  }

  private async persist(state: KillSwitchState, signature: string): Promise<void> {
    await mkdir(path.dirname(this.statePath), { recursive: true });
    const tempPath = `${this.statePath}.${crypto.randomUUID()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify({ ...state, signature }, null, 2)}\n`, "utf8");
    await rename(tempPath, this.statePath);
  }

  getSummary(): KillSwitchState {
    return {
      ...this.state,
      revoked: structuredClone(this.state.revoked),
    };
  }

  async applyPayload(rawPayload: unknown): Promise<{ updated: boolean; state: KillSwitchState }> {
    const parsed = KillSwitchPayloadSchema.safeParse(rawPayload);
    if (!parsed.success) {
      throw new HttpError(400, "Kill Switch 吊销表格式非法", "KILLSWITCH_PAYLOAD_INVALID");
    }

    const payload = parsed.data;
    const body = canonicalKillSwitchBody(payload);
    if (!verifyBytesEd25519(body, payload.signature, this.publicKeyPem)) {
      throw new HttpError(400, "Kill Switch 吊销表 Ed25519 签名无效", "KILLSWITCH_INVALID_SIGNATURE");
    }

    if (payload.revision < this.state.revision) {
      throw new HttpError(
        409,
        `拒绝旧版本吊销表重放 (incoming ${payload.revision} < local ${this.state.revision})`,
        "KILLSWITCH_REPLAY",
      );
    }

    if (payload.revision === this.state.revision) {
      return { updated: false, state: this.getSummary() };
    }

    const next = {
      revision: payload.revision,
      issuedAt: payload.issuedAt,
      updatedAt: Date.now(),
      revoked: payload.revoked,
    };
    await this.persist(next, payload.signature);
    this.state = next;
    return { updated: true, state: this.getSummary() };
  }

  getRevocationReason(pluginId: string, version: string): string | null {
    for (const rule of this.state.revoked) {
      if (rule.pluginId !== pluginId) continue;
      if (!rule.versions || rule.versions.length === 0 || rule.versions.includes(version)) {
        return rule.reason;
      }
    }
    return null;
  }

  isRevoked(pluginId: string, version: string): boolean {
    return this.getRevocationReason(pluginId, version) !== null;
  }

  /**
   * Fail-Open background refresh: network/signature/replay failures never throw
   * or block app startup, and never disable already-installed local plugins.
   */
  async refreshFromRemote(
    url: string,
    options: {
      fetcher?: typeof fetch;
      timeoutMs?: number;
      signal?: AbortSignal;
      apply?: (payload: unknown) => Promise<{ updated: boolean; state: KillSwitchState }>;
    } = {},
  ): Promise<{ updated: boolean; revision: number; error?: string }> {
    try {
      const timeout = AbortSignal.timeout(options.timeoutMs ?? 5_000);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      const response = await fetchWithPolicy(url, {
        headers: { accept: "application/json" },
        signal,
      }, { fetcher: options.fetcher });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return {
          updated: false,
          revision: this.state.revision,
          error: `HTTP ${response.status}`,
        };
      }
      const body = await readResponseBuffer(response, 1024 * 1024, () =>
        new HttpError(413, "吊销表超过 1 MiB", "KILLSWITCH_TOO_LARGE"));
      signal.throwIfAborted();
      const payload: unknown = JSON.parse(body.toString("utf8"));
      const applied = await (options.apply ? options.apply(payload) : this.applyPayload(payload));
      return { updated: applied.updated, revision: applied.state.revision };
    } catch (error) {
      return {
        updated: false,
        revision: this.state.revision,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
