import path from "node:path";
import { z } from "zod";
import type { SourceTrait } from "../sources/contract";
import { HttpError } from "../utils/httpError";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9.-]{2,63}$/;
const CONFIG_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;

export const SOURCE_TRAIT_LIST = [
  "source.core",
  "source.video",
  "auth.qr",
  "auth.cookie",
  "auth.credentials",
  "collection.liked",
  "collection.playlists",
  "discovery.daily",
  "discovery.explore",
  "discovery.radar",
  "storage.cloudDrive",
  "media.lyrics",
  "extension.neteaseListenTogether",
] as const satisfies readonly SourceTrait[];

export const PluginRuntimeSchema = z.enum(["official-worker", "community-sandbox"]);
export type PluginRuntime = z.infer<typeof PluginRuntimeSchema>;

export const PluginDomainSchema = z.enum([
  "source",
  "stream-resolver",
  "lyrics",
  "scraper",
  "http-integration",
  "ui-theme",
]);
export type PluginDomain = z.infer<typeof PluginDomainSchema>;

export const PluginPermissionsSchema = z.object({
  network: z.array(z.string().trim().min(1).max(255)).default([]),
  secrets: z.boolean().default(false),
  storageQuotaMb: z.number().min(0).max(512).default(16),
  playbackEvents: z.boolean().default(false),
  webviewLogin: z.boolean().default(false),
});
export type PluginPermissions = z.infer<typeof PluginPermissionsSchema>;

export const PluginConfigFieldSchema = z.object({
  key: z.string().regex(CONFIG_KEY_RE, "Invalid config field key"),
  type: z.enum(["string", "boolean", "number", "select"]),
  label: z.string().trim().min(1).max(120),
  description: z.string().max(400).optional(),
  default: z.union([z.string(), z.boolean(), z.number()]).optional(),
  required: z.boolean().optional(),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        value: z.string().min(1),
      }),
    )
    .optional(),
});
export type PluginConfigField = z.infer<typeof PluginConfigFieldSchema>;

export const PluginSourceMetaSchema = z.object({
  sourceId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  shortLabel: z.string().trim().min(1).max(24),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
  iconSvg: z.string().trim().min(1).max(200).optional(),
});
export type PluginSourceMeta = z.infer<typeof PluginSourceMetaSchema>;

export const AriaPluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(PLUGIN_ID_RE, "Invalid plugin id"),
    name: z.string().trim().min(1).max(80),
    version: z.string().regex(SEMVER_RE, "Plugin version must be valid semver"),
    description: z.string().max(500).optional(),
    author: z.string().max(120).optional(),
    engines: z.object({
      aria: z.string().trim().min(1).max(64),
    }),
    runtime: PluginRuntimeSchema,
    domains: z.array(PluginDomainSchema).min(1),
    entry: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((entry) => !entry.startsWith("/") && !entry.startsWith("\\"), "Entry path must be relative")
      .refine((entry) => !entry.includes("\0") && !/^[A-Za-z]:/.test(entry), "Invalid entry path")
      .refine(
        (entry) => !entry.split(/[\\/]+/).includes(".."),
        "Entry path must not traverse directories",
      )
      .refine((entry) => !entry.toLowerCase().endsWith(".node"), "Native .node entries are forbidden"),
    sourceMeta: PluginSourceMetaSchema.optional(),
    traits: z.array(z.enum(SOURCE_TRAIT_LIST)).optional(),
    permissions: PluginPermissionsSchema.default({
      network: [],
      secrets: false,
      storageQuotaMb: 16,
      playbackEvents: false,
      webviewLogin: false,
    }),
    configSchema: z.array(PluginConfigFieldSchema).optional(),
  })
  .strict();

export type AriaPluginManifest = z.infer<typeof AriaPluginManifestSchema>;

export function parsePluginManifest(raw: unknown): AriaPluginManifest {
  const parsed = AriaPluginManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const where = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
    throw new HttpError(
      400,
      `插件清单 aria-plugin.json 校验失败: ${where}${firstIssue?.message ?? "格式错误"}`,
      "PLUGIN_MANIFEST_INVALID",
    );
  }
  return parsed.data;
}

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
};

function parseSemver(version: string): ParsedSemver {
  const match = version.trim().match(SEMVER_RE);
  if (!match) {
    throw new HttpError(400, `非法语义化版本号: ${version}`, "PLUGIN_SEMVER_INVALID");
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  if (pa.prerelease === null && pb.prerelease === null) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

export function satisfiesAriaEngine(ariaVersion: string, range: string): boolean {
  const normalized = range.trim();
  if (!normalized || normalized === "*") return true;

  const orClauses = normalized.split(/\s*\|\|\s*/).filter(Boolean);
  if (!orClauses.length) return false;

  return orClauses.some((clause) => {
    const tokens = clause.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    return tokens.every((token) => matchComparator(ariaVersion, token));
  });
}

function matchComparator(version: string, token: string): boolean {
  if (token === "*") return true;

  if (token.startsWith("^")) {
    const target = token.slice(1);
    const parsedTarget = parseSemver(target);
    if (compareSemver(version, target) < 0) return false;
    let upperBound: string;
    if (parsedTarget.major > 0) {
      upperBound = `${parsedTarget.major + 1}.0.0-0`;
    } else if (parsedTarget.minor > 0) {
      upperBound = `0.${parsedTarget.minor + 1}.0-0`;
    } else {
      upperBound = `0.0.${parsedTarget.patch + 1}-0`;
    }
    return compareSemver(version, upperBound) < 0;
  }

  if (token.startsWith("~")) {
    const target = token.slice(1);
    const parsedTarget = parseSemver(target);
    if (compareSemver(version, target) < 0) return false;
    const upperBound = `${parsedTarget.major}.${parsedTarget.minor + 1}.0-0`;
    return compareSemver(version, upperBound) < 0;
  }

  const opMatch = token.match(/^(>=|<=|>|<|=)(.+)$/);
  if (!opMatch) {
    return compareSemver(version, token) === 0;
  }

  const [, op, target] = opMatch;
  const cmp = compareSemver(version, target);
  switch (op) {
    case ">=":
      return cmp >= 0;
    case "<=":
      return cmp <= 0;
    case ">":
      return cmp > 0;
    case "<":
      return cmp < 0;
    case "=":
      return cmp === 0;
    default:
      return false;
  }
}

export function detectPermissionExpansion(
  prev: PluginPermissions,
  next: PluginPermissions,
): string[] {
  const expanded: string[] = [];
  const prevHosts = new Set(prev.network.map((host) => host.toLowerCase()));
  for (const host of next.network) {
    if (!prevHosts.has(host.toLowerCase())) {
      expanded.push(`network:${host}`);
    }
  }
  if (!prev.secrets && next.secrets) expanded.push("secrets");
  if (!prev.playbackEvents && next.playbackEvents) expanded.push("playbackEvents");
  if (!prev.webviewLogin && next.webviewLogin) expanded.push("webviewLogin");
  if (next.storageQuotaMb > prev.storageQuotaMb) {
    expanded.push(`storageQuotaMb:${prev.storageQuotaMb}->${next.storageQuotaMb}`);
  }
  return expanded;
}

const MAX_SVG_BYTES = 64 * 1024;
const UNSAFE_SVG_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /<\s*script\b/i, reason: "<script> is forbidden" },
  { pattern: /<\s*foreignObject\b/i, reason: "<foreignObject> is forbidden" },
  { pattern: /<\s*iframe\b/i, reason: "<iframe> is forbidden" },
  { pattern: /<\s*object\b/i, reason: "<object> is forbidden" },
  { pattern: /<\s*embed\b/i, reason: "<embed> is forbidden" },
  { pattern: /\son[a-z0-9_-]+\s*=/i, reason: "inline event handlers are forbidden" },
  { pattern: /\b(?:javascript|vbscript)\s*:/i, reason: "script URI schemes are forbidden" },
  { pattern: /\bdata\s*:\s*text\/html/i, reason: "data:text/html URIs are forbidden" },
  { pattern: /(?:xlink:)?href\s*=\s*["']\s*https?:\/\//i, reason: "external http(s) references are forbidden" },
];

export function sanitizePluginSvg(svgText: string): string {
  const trimmed = svgText.trim();
  if (!trimmed || Buffer.byteLength(trimmed, "utf8") > MAX_SVG_BYTES) {
    throw new HttpError(400, "插件 SVG 图标为空或超过 64KB 限制", "PLUGIN_SVG_UNSAFE");
  }
  if (!/^<(?:svg\b|\?xml[\s\S]*?<svg\b)/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    throw new HttpError(400, "插件图标必须为合法的独立 SVG 文档", "PLUGIN_SVG_UNSAFE");
  }
  for (const rule of UNSAFE_SVG_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      throw new HttpError(400, `插件 SVG 图标未通过安全校验: ${rule.reason}`, "PLUGIN_SVG_UNSAFE");
    }
  }
  return trimmed;
}

/** Resolves a relative file inside `rootDir` and guards against path escape. */
export function resolvePluginRelativePath(rootDir: string, relativePath: string): string {
  const normalizedRel = relativePath.replace(/\\/g, "/");
  if (
    !normalizedRel ||
    normalizedRel.startsWith("/") ||
    normalizedRel.includes("\0") ||
    /^[A-Za-z]:/.test(normalizedRel) ||
    normalizedRel.split("/").some((segment) => segment === "..")
  ) {
    throw new HttpError(400, `非法插件内路径: ${relativePath}`, "PLUGIN_PATH_INVALID");
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalizedRel);
  const relBack = path.relative(resolvedRoot, resolvedTarget);
  if (!relBack || relBack.startsWith("..") || path.isAbsolute(relBack)) {
    throw new HttpError(400, `插件路径越界: ${relativePath}`, "PLUGIN_PATH_INVALID");
  }
  return resolvedTarget;
}
