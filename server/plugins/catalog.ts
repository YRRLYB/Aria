import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { isPureCoreMode } from "../sources/registry";
import { HttpError } from "../utils/httpError";
import {
  assertPublicHttpUrl,
  inspectCommunityScript,
  type CommunityScriptProtocol,
  type CommunityScriptRecord,
} from "./communityRuntime";
import { type PluginSummary } from "./manager";
import { compareSemver, type AriaPluginDomain } from "./manifest";

export type CatalogIconKey =
  | "netease"
  | "qq"
  | "bilibili"
  | "youtube"
  | "lrclib"
  | "lastfm"
  | "aurora"
  | "generic";

export type CatalogCategory = "source" | "lyrics" | "integration" | "theme";

export type CatalogSeedItem = {
  id: string;
  name: string;
  version: string;
  tagline: string;
  description: string;
  author: string;
  category: CatalogCategory;
  domains: AriaPluginDomain[];
  accentColor: string;
  iconKey: CatalogIconKey;
  verifiedOfficial: boolean;
  builtinEquivalent?: string | null;
  minAriaVersion: string;
  changelog: string;
  tags: string[];
  permissions: {
    network: string[];
    secrets: boolean;
    playbackEvents: boolean;
  };
  downloadUrl?: string;
  sha256?: string;
  sizeBytes?: number;
};

export type CatalogPluginItem = CatalogSeedItem & {
  installedVersion: string | null;
  installedEnabled: boolean;
  installedState: PluginSummary["state"] | null;
  hasUpdate: boolean;
  installMode: "remote" | "bundled" | "unavailable";
  canInstall: boolean;
  sizeBytes: number | null;
  sha256: string | null;
};

export type PluginCatalogResponse = {
  updatedAt: string;
  pureCoreMode: boolean;
  remoteCatalogUrl: string | null;
  remoteError: string | null;
  plugins: CatalogPluginItem[];
};

export type SubscriptionPluginEntry = {
  name: string;
  url: string;
  version: string;
  author: string;
  description: string;
  protocol?: CommunityScriptProtocol;
  installed: boolean;
  installedScriptId: string | null;
};

export type CommunitySubscriptionRecord = {
  id: string;
  name: string;
  url: string;
  addedAt: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  pluginCount: number;
  cachedPlugins: Array<{
    name: string;
    url: string;
    version: string;
    author: string;
    description: string;
    protocol?: CommunityScriptProtocol;
  }>;
};

export type CommunitySubscriptionSummary = Omit<CommunitySubscriptionRecord, "cachedPlugins">;

const SUBSCRIPTIONS_FILE = "subscriptions.json";
const REMOTE_CATALOG_TTL_MS = 5 * 60_000;
const MAX_SUBSCRIPTION_JSON_BYTES = 2 * 1024 * 1024;
const MAX_COMMUNITY_SCRIPT_BYTES = 512 * 1024;
const MAX_CATALOG_PACKAGE_BYTES = 32 * 1024 * 1024;

const BundledCatalogFileSchema = z.object({
  schemaVersion: z.number().optional(),
  updatedAt: z.string().optional(),
  signed: z.boolean().optional(),
  plugins: z.array(
    z.object({
      id: z.string(),
      version: z.string(),
      filename: z.string(),
      sha256: z.string(),
      sizeBytes: z.number().optional(),
      signed: z.boolean().optional(),
    }),
  ),
});

const RemoteCatalogFileSchema = z.object({
  schemaVersion: z.number().optional(),
  updatedAt: z.string().optional(),
  plugins: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      version: z.string(),
      tagline: z.string().optional(),
      description: z.string().optional(),
      author: z.string().optional(),
      category: z.enum(["source", "lyrics", "integration", "theme"]).optional(),
      domains: z
        .array(z.enum(["source", "stream-resolver", "lyrics", "scraper", "http-integration", "ui-theme"]))
        .optional(),
      accentColor: z.string().optional(),
      iconKey: z.enum(["netease", "qq", "bilibili", "youtube", "lrclib", "lastfm", "aurora", "generic"]).optional(),
      verifiedOfficial: z.boolean().optional(),
      builtinEquivalent: z.string().nullable().optional(),
      minAriaVersion: z.string().optional(),
      changelog: z.string().optional(),
      tags: z.array(z.string()).optional(),
      permissions: z
        .object({
          network: z.array(z.string()),
          secrets: z.boolean(),
          playbackEvents: z.boolean(),
        })
        .optional(),
      downloadUrl: z.string().optional(),
      sha256: z.string().optional(),
      sizeBytes: z.number().optional(),
    }),
  ),
});

const SubscriptionStoreSchema = z.object({
  version: z.literal(1),
  subscriptions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      url: z.string(),
      addedAt: z.number(),
      lastSyncedAt: z.number().nullable(),
      lastError: z.string().nullable(),
      pluginCount: z.number(),
      cachedPlugins: z.array(
        z.object({
          name: z.string(),
          url: z.string(),
          version: z.string(),
          author: z.string(),
          description: z.string(),
          protocol: z.enum(["lx", "musicfree"]).optional(),
        }),
      ),
    }),
  ),
});

export const OFFICIAL_CATALOG_SEED: readonly CatalogSeedItem[] = [
  {
    id: "aria.source.netease",
    name: "网易云音乐",
    version: "1.0.0",
    tagline: "逐字歌词、雷达漫游与网易云一起听",
    description:
      "支持无损与 Hi-Res 音质解析、逐字时间轴歌词、私人漫游及网易云一起听房间同步，可独立进行热更新。",
    author: "Aria Official",
    category: "source",
    domains: ["source", "lyrics"],
    accentColor: "#e60026",
    iconKey: "netease",
    verifiedOfficial: true,
    builtinEquivalent: "netease",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.0 · 独立运行网易云曲库与一起听同步能力，支持分钟级热修复。",
    tags: ["音源", "逐字歌词", "一起听"],
    permissions: {
      network: ["music.163.com", "interface.music.163.com", "interface3.music.163.com", "*.music.126.net"],
      secrets: true,
      playbackEvents: false,
    },
  },
  {
    id: "aria.source.qq",
    name: "QQ 音乐",
    version: "1.0.1",
    tagline: "FLAC / 臻品解析、MV 与独立 Cookie 隔离",
    description:
      "支持曲库搜索、FLAC 与臻品音质解析、逐行歌词及扫码 / Cookie 安全登录存储。",
    author: "Aria Official",
    category: "source",
    domains: ["source", "lyrics"],
    accentColor: "#31c27c",
    iconKey: "qq",
    verifiedOfficial: true,
    builtinEquivalent: "qq",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.1 · 同步设置页与插件沙箱 Cookie 状态。",
    tags: ["音源", "无损解析", "MV"],
    permissions: {
      network: ["u.y.qq.com", "c.y.qq.com", "i.y.qq.com", "*.qq.com", "*.gtimg.cn"],
      secrets: true,
      playbackEvents: false,
    },
  },
  {
    id: "aria.source.bilibili",
    name: "哔哩哔哩",
    version: "1.0.1",
    tagline: "DASH 高音质音轨、CC 字幕与视频伴音流",
    description:
      "支持匿名搜播、杜比 / Hi-Res 音轨解析、CC 字幕歌词以及视频 MV 播放流无缝切换。",
    author: "Aria Official",
    category: "source",
    domains: ["source", "lyrics"],
    accentColor: "#00aeec",
    iconKey: "bilibili",
    verifiedOfficial: true,
    builtinEquivalent: "bilibili",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.1 · 同步设置页与插件沙箱 Cookie 状态。",
    tags: ["音源", "DASH", "MV"],
    permissions: {
      network: ["api.bilibili.com", "passport.bilibili.com", "*.bilibili.com", "*.hdslb.com", "*.bilivideo.com"],
      secrets: true,
      playbackEvents: false,
    },
  },
  {
    id: "aria.source.youtube",
    name: "YouTube Music",
    version: "1.0.1",
    tagline: "曲库搜索、OAuth 登录与独立代理设置",
    description:
      "支持 YouTube Music 曲库检索、OAuth / Cookie 登录及独立 HTTP 代理设置，不影响国内直连。",
    author: "Aria Official",
    category: "source",
    domains: ["source"],
    accentColor: "#ff0033",
    iconKey: "youtube",
    verifiedOfficial: true,
    builtinEquivalent: "youtube",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.1 · 接通设置代理、Windows 防分流中继与 Cookie 双向同步。",
    tags: ["音源", "独立代理", "视频"],
    permissions: {
      network: [
        "music.youtube.com",
        "www.youtube.com",
        "oauth2.googleapis.com",
        "www.googleapis.com",
        "*.googlevideo.com",
        "*.ytimg.com",
      ],
      secrets: true,
      playbackEvents: false,
    },
  },
  {
    id: "aria.lyrics.lrclib",
    name: "LRCLIB 开源歌词",
    version: "1.0.0",
    tagline: "开放社区时间轴 LRC 歌词库检索与绑定",
    description:
      "连接 lrclib.net（或自定义镜像）为本地音乐与全平台曲目补充双语或逐行时间轴歌词，无需登录账号。",
    author: "Aria Official",
    category: "lyrics",
    domains: ["lyrics"],
    accentColor: "#5b5ce6",
    iconKey: "lrclib",
    verifiedOfficial: true,
    builtinEquivalent: null,
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.0 · 支持自定义 LRCLIB 实例地址与时间轴 LRC 歌词绑定。",
    tags: ["歌词", "开源词库", "无需登录"],
    permissions: {
      network: ["lrclib.net"],
      secrets: false,
      playbackEvents: false,
    },
  },
  {
    id: "aria.integration.lastfm",
    name: "Last.fm Scrobbler",
    version: "1.0.0",
    tagline: "实时同步正在播放与 50%/240 秒听歌记录",
    description:
      "在曲目播放时自动同步正在播放状态，并在播满一半或 240 秒后自动上报听歌记录到 Last.fm，杜绝重复记录。",
    author: "Aria Official",
    category: "integration",
    domains: ["http-integration"],
    accentColor: "#d51007",
    iconKey: "lastfm",
    verifiedOfficial: true,
    builtinEquivalent: null,
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.0 · 支持 Now Playing 开关、加密保存密钥及标准 Scrobble 去重。",
    tags: ["Scrobble", "听歌统计", "同步"],
    permissions: {
      network: ["ws.audioscrobbler.com"],
      secrets: true,
      playbackEvents: true,
    },
  },
  {
    id: "aria.theme.aurora",
    name: "流光极光 · 百变布局",
    version: "1.1.0",
    tagline: "6 套极光黑胶配色 · 左侧栏 / 旋转黑胶 / 镜像剧场 / 圆角密度热切换",
    description:
      "不仅支持 6 套浅/深双态极光与黑胶暗金配色，还支持通过声明式布局协议自由重排主导航位置（顶部/左侧边栏/灵动岛）、播放页舞台（黑胶唱片/左右镜像/居中剧场/紧凑台）、歌词侧栏方位、全局圆角几何与排版密度。",
    author: "Aria Official",
    category: "theme",
    domains: ["ui-theme"],
    accentColor: "#14b8a6",
    iconKey: "aurora",
    verifiedOfficial: true,
    builtinEquivalent: null,
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.1.0 · 新增左侧边栏导航、黑胶旋转舞台、镜像/剧场布局、侧栏方位、圆角风格与界面密度热切换。",
    tags: ["界面美化", "布局排版", "黑胶舞台", "左侧导航"],
    permissions: {
      network: [],
      secrets: false,
      playbackEvents: false,
    },
  },
];

export function resolveBundledPluginsDir(explicitDir?: string): string | null {
  const candidates: string[] = [];
  if (explicitDir?.trim()) candidates.push(explicitDir.trim());
  if (process.env.ARIA_BUNDLED_PLUGINS_DIR?.trim()) {
    candidates.push(process.env.ARIA_BUNDLED_PLUGINS_DIR.trim());
  }
  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === "string" && resourcesPath) {
    candidates.push(path.join(resourcesPath, "app.asar.unpacked", "dist-plugins"));
  }
  if (typeof __dirname === "string" && __dirname) {
    candidates.push(path.resolve(__dirname, "..", "dist-plugins"));
    candidates.push(path.resolve(__dirname, "..", "..", "dist-plugins"));
  }
  candidates.push(path.join(process.cwd(), "dist-plugins"));

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "catalog.json"))) {
      return dir;
    }
  }
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return dir;
    }
  }
  return null;
}

function normalizeUrlForGuard(rawUrl: string, allowLocalUrlsForTests: boolean): URL {
  if (allowLocalUrlsForTests) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new HttpError(400, `非法订阅或下载 URL: ${rawUrl}`, "PLUGIN_URL_INVALID");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new HttpError(400, `仅支持 HTTP/HTTPS 协议: ${rawUrl}`, "PLUGIN_URL_INVALID");
    }
    return parsed;
  }
  return assertPublicHttpUrl(rawUrl);
}

async function readBoundedResponseBuffer(
  res: Response,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  if (!res.ok) {
    throw new HttpError(
      502,
      `${label} 请求失败 (HTTP ${res.status})`,
      "PLUGIN_CATALOG_FETCH_FAILED",
    );
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new HttpError(
      413,
      `${label} 体积超出限制 (${maxBytes} bytes)`,
      "PLUGIN_CATALOG_TOO_LARGE",
    );
  }
  return buf;
}

function deriveFilenameFromUrl(rawUrl: string, fallbackName: string): string {
  try {
    const parsed = new URL(rawUrl);
    const base = path.posix.basename(parsed.pathname);
    if (base && base.length > 2) return base;
  } catch {
    // ignore
  }
  const slug = fallbackName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "community-plugin"}.js`;
}

function parseSubscriptionPluginsPayload(raw: unknown): {
  feedName: string | null;
  plugins: CommunitySubscriptionRecord["cachedPlugins"];
} {
  if (!raw || typeof raw !== "object") {
    throw new HttpError(400, "订阅源响应不是有效的 JSON 对象", "SUBSCRIPTION_FORMAT_INVALID");
  }
  const obj = raw as Record<string, unknown>;
  const feedName =
    typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : null;
  const rawList = Array.isArray(obj.plugins)
    ? obj.plugins
    : Array.isArray(raw)
      ? raw
      : null;
  if (!rawList) {
    throw new HttpError(
      400,
      "订阅源缺少 plugins 数组（兼容 MusicFree / Aria 订阅格式）",
      "SUBSCRIPTION_FORMAT_INVALID",
    );
  }

  const parsedPlugins: CommunitySubscriptionRecord["cachedPlugins"] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url.trim() : "";
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!url || !name) continue;
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    } catch {
      continue;
    }
    const protocol =
      rec.protocol === "lx" || rec.protocol === "musicfree" ? rec.protocol : undefined;
    parsedPlugins.push({
      name,
      url,
      version:
        typeof rec.version === "string" && rec.version.trim()
          ? rec.version.trim()
          : "1.0.0",
      author:
        typeof rec.author === "string" && rec.author.trim()
          ? rec.author.trim()
          : "Community",
      description:
        typeof rec.description === "string" ? rec.description.trim() : "",
      ...(protocol ? { protocol } : {}),
    });
  }

  return { feedName, plugins: parsedPlugins };
}

export type PluginCatalogServiceOptions = {
  remoteCatalogUrl?: string | null;
  bundledPluginsDir?: string;
  httpFetcher?: typeof fetch;
  allowLocalUrlsForTests?: boolean;
};

export class PluginCatalogService {
  readonly subscriptionsPath: string;
  readonly remoteCatalogUrl: string | null;
  private readonly explicitBundledDir?: string;
  private readonly httpFetcher: typeof fetch;
  private readonly allowLocalUrlsForTests: boolean;

  private remoteCache: {
    fetchedAt: number;
    updatedAt: string | null;
    error: string | null;
    items: Map<string, Partial<CatalogSeedItem> & { id: string; version: string }>;
  } | null = null;

  private loadedSubscriptions: CommunitySubscriptionRecord[] | null = null;

  constructor(
    private readonly dataDir: string,
    options: PluginCatalogServiceOptions = {},
  ) {
    this.subscriptionsPath = path.join(path.resolve(dataDir), "plugins", SUBSCRIPTIONS_FILE);
    const envRemote = process.env.ARIA_PLUGIN_CATALOG_URL?.trim() || null;
    this.remoteCatalogUrl =
      options.remoteCatalogUrl !== undefined ? options.remoteCatalogUrl : envRemote;
    this.explicitBundledDir = options.bundledPluginsDir;
    this.httpFetcher = options.httpFetcher ?? fetch;
    this.allowLocalUrlsForTests = options.allowLocalUrlsForTests ?? false;
  }

  private async readBundledIndex(): Promise<{
    dir: string | null;
    updatedAt: string | null;
    items: Map<
      string,
      {
        id: string;
        version: string;
        filename: string;
        sha256: string;
        sizeBytes: number | null;
        signed: boolean;
      }
    >;
  }> {
    const dir = resolveBundledPluginsDir(this.explicitBundledDir);
    const items = new Map<
      string,
      {
        id: string;
        version: string;
        filename: string;
        sha256: string;
        sizeBytes: number | null;
        signed: boolean;
      }
    >();
    if (!dir) {
      return { dir: null, updatedAt: null, items };
    }
    try {
      const raw = await readFile(path.join(dir, "catalog.json"), "utf8");
      const parsed = BundledCatalogFileSchema.parse(JSON.parse(raw));
      for (const entry of parsed.plugins) {
        const filePath = path.join(dir, path.basename(entry.filename));
        if (!existsSync(filePath)) continue;
        items.set(entry.id, {
          id: entry.id,
          version: entry.version,
          filename: path.basename(entry.filename),
          sha256: entry.sha256,
          sizeBytes: entry.sizeBytes ?? null,
          signed: Boolean(entry.signed ?? parsed.signed),
        });
      }
      return {
        dir,
        updatedAt: parsed.updatedAt ?? null,
        items,
      };
    } catch {
      return { dir, updatedAt: null, items };
    }
  }

  private async getRemoteEntries(forceRefresh = false): Promise<{
    updatedAt: string | null;
    error: string | null;
    items: Map<string, Partial<CatalogSeedItem> & { id: string; version: string }>;
  }> {
    if (!this.remoteCatalogUrl) {
      return { updatedAt: null, error: null, items: new Map() };
    }
    if (
      !forceRefresh &&
      this.remoteCache &&
      Date.now() - this.remoteCache.fetchedAt < REMOTE_CATALOG_TTL_MS
    ) {
      return this.remoteCache;
    }

    const items = new Map<string, Partial<CatalogSeedItem> & { id: string; version: string }>();
    try {
      normalizeUrlForGuard(this.remoteCatalogUrl, this.allowLocalUrlsForTests);
      const res = await this.httpFetcher(this.remoteCatalogUrl, {
        signal: AbortSignal.timeout(8_000),
      });
      const buf = await readBoundedResponseBuffer(res, MAX_SUBSCRIPTION_JSON_BYTES, "官方目录");
      const parsed = RemoteCatalogFileSchema.parse(JSON.parse(buf.toString("utf8")));
      for (const entry of parsed.plugins) {
        items.set(entry.id, entry);
      }
      this.remoteCache = {
        fetchedAt: Date.now(),
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        error: null,
        items,
      };
      return this.remoteCache;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.remoteCache = {
        fetchedAt: Date.now(),
        updatedAt: null,
        error: msg,
        items: new Map(),
      };
      return this.remoteCache;
    }
  }

  async getCatalog(
    installedPlugins: PluginSummary[],
    options: { refresh?: boolean } = {},
  ): Promise<PluginCatalogResponse> {
    const [bundled, remote] = await Promise.all([
      this.readBundledIndex(),
      this.getRemoteEntries(Boolean(options.refresh)),
    ]);

    const installedById = new Map<string, PluginSummary>();
    for (const plugin of installedPlugins) {
      installedById.set(plugin.id, plugin);
    }

    const mergedById = new Map<string, CatalogSeedItem>();
    for (const seed of OFFICIAL_CATALOG_SEED) {
      mergedById.set(seed.id, { ...seed });
    }
    for (const [id, remoteItem] of remote.items.entries()) {
      const base = mergedById.get(id);
      mergedById.set(id, {
        id,
        name: remoteItem.name ?? base?.name ?? id,
        version: remoteItem.version,
        tagline: remoteItem.tagline ?? base?.tagline ?? "",
        description: remoteItem.description ?? base?.description ?? "",
        author: remoteItem.author ?? base?.author ?? "Aria Community",
        category: remoteItem.category ?? base?.category ?? "integration",
        domains: remoteItem.domains ?? base?.domains ?? ["http-integration"],
        accentColor: remoteItem.accentColor ?? base?.accentColor ?? "#9b83e8",
        iconKey: remoteItem.iconKey ?? base?.iconKey ?? "generic",
        verifiedOfficial: remoteItem.verifiedOfficial ?? base?.verifiedOfficial ?? false,
        builtinEquivalent:
          remoteItem.builtinEquivalent !== undefined
            ? remoteItem.builtinEquivalent
            : base?.builtinEquivalent ?? null,
        minAriaVersion: remoteItem.minAriaVersion ?? base?.minAriaVersion ?? ">=0.9.2 <2.0.0",
        changelog: remoteItem.changelog ?? base?.changelog ?? "",
        tags: remoteItem.tags ?? base?.tags ?? [],
        permissions: remoteItem.permissions ??
          base?.permissions ?? { network: [], secrets: false, playbackEvents: false },
        downloadUrl: remoteItem.downloadUrl,
        sha256: remoteItem.sha256,
        sizeBytes: remoteItem.sizeBytes,
      });
    }

    const plugins: CatalogPluginItem[] = [];
    for (const item of mergedById.values()) {
      const bundledMeta = bundled.items.get(item.id);
      const installed = installedById.get(item.id);
      const effectiveVersion =
        item.downloadUrl
          ? item.version
          : bundledMeta?.version && compareSemver(bundledMeta.version, item.version) > 0
            ? bundledMeta.version
            : item.version;

      const installMode: CatalogPluginItem["installMode"] = item.downloadUrl
        ? "remote"
        : bundledMeta
          ? "bundled"
          : "unavailable";

      const installedVersion = installed?.currentVersion ?? null;
      const hasUpdate = Boolean(
        installedVersion &&
          installMode !== "unavailable" &&
          compareSemver(effectiveVersion, installedVersion) > 0,
      );

      plugins.push({
        ...item,
        version: effectiveVersion,
        installedVersion,
        installedEnabled: installed?.enabled ?? false,
        installedState: installed?.state ?? null,
        hasUpdate,
        installMode,
        canInstall: installMode !== "unavailable",
        sizeBytes: item.sizeBytes ?? bundledMeta?.sizeBytes ?? null,
        sha256: item.sha256 ?? bundledMeta?.sha256 ?? null,
      });
    }

    return {
      updatedAt: remote.updatedAt ?? bundled.updatedAt ?? new Date().toISOString(),
      pureCoreMode: isPureCoreMode(),
      remoteCatalogUrl: this.remoteCatalogUrl,
      remoteError: remote.error,
      plugins,
    };
  }

  /** Reads and SHA-256 verifies a locally bundled official `.aria` archive (no network access). */
  async readBundledPackage(pluginId: string): Promise<{
    version: string;
    zipBuffer: Buffer;
    trustedBundledOfficial: boolean;
  } | null> {
    const bundled = await this.readBundledIndex();
    const meta = bundled.items.get(pluginId);
    if (!bundled.dir || !meta) return null;
    const archivePath = path.join(bundled.dir, meta.filename);
    const zipBuffer = await readFile(archivePath);
    const digest = crypto.createHash("sha256").update(zipBuffer).digest("hex");
    if (digest !== meta.sha256.toLowerCase()) {
      throw new HttpError(
        403,
        `本地内置插件包 ${pluginId} SHA-256 校验失败`,
        "PLUGIN_CATALOG_CHECKSUM_MISMATCH",
      );
    }
    return {
      version: meta.version,
      zipBuffer,
      trustedBundledOfficial: !meta.signed,
    };
  }

  async resolveOfficialPluginPackage(pluginId: string): Promise<{
    zipBuffer: Buffer;
    allowUnsignedDev: boolean;
    trustedBundledOfficial: boolean;
  }> {
    const [bundled, remote] = await Promise.all([
      this.readBundledIndex(),
      this.getRemoteEntries(false),
    ]);
    const remoteEntry = remote.items.get(pluginId);

    if (remoteEntry?.downloadUrl) {
      normalizeUrlForGuard(remoteEntry.downloadUrl, this.allowLocalUrlsForTests);
      const res = await this.httpFetcher(remoteEntry.downloadUrl, {
        signal: AbortSignal.timeout(25_000),
      });
      const zipBuffer = await readBoundedResponseBuffer(
        res,
        MAX_CATALOG_PACKAGE_BYTES,
        `插件包 ${pluginId}`,
      );
      if (remoteEntry.sha256) {
        const digest = crypto.createHash("sha256").update(zipBuffer).digest("hex");
        if (digest !== remoteEntry.sha256.toLowerCase()) {
          throw new HttpError(
            403,
            `插件包 ${pluginId} SHA-256 校验不匹配`,
            "PLUGIN_CATALOG_CHECKSUM_MISMATCH",
          );
        }
      }
      return { zipBuffer, allowUnsignedDev: false, trustedBundledOfficial: false };
    }

    const bundledMeta = bundled.items.get(pluginId);
    if (bundled.dir && bundledMeta) {
      const archivePath = path.join(bundled.dir, bundledMeta.filename);
      const zipBuffer = await readFile(archivePath);
      const digest = crypto.createHash("sha256").update(zipBuffer).digest("hex");
      if (digest !== bundledMeta.sha256.toLowerCase()) {
        throw new HttpError(
          403,
          `本地内置插件包 ${pluginId} SHA-256 校验失败`,
          "PLUGIN_CATALOG_CHECKSUM_MISMATCH",
        );
      }
      return {
        zipBuffer,
        allowUnsignedDev: false,
        trustedBundledOfficial: !bundledMeta.signed,
      };
    }

    throw new HttpError(
      404,
      `未找到插件 ${pluginId} 的安装包，请确认 dist-plugins 已构建或配置远程目录`,
      "CATALOG_PACKAGE_UNAVAILABLE",
    );
  }

  private async ensureSubscriptionsLoaded(): Promise<CommunitySubscriptionRecord[]> {
    if (this.loadedSubscriptions) return this.loadedSubscriptions;
    try {
      const raw = await readFile(this.subscriptionsPath, "utf8");
      const parsed = SubscriptionStoreSchema.parse(JSON.parse(raw));
      this.loadedSubscriptions = parsed.subscriptions;
    } catch {
      this.loadedSubscriptions = [];
    }
    return this.loadedSubscriptions;
  }

  private async persistSubscriptions(records: CommunitySubscriptionRecord[]): Promise<void> {
    this.loadedSubscriptions = records;
    await mkdir(path.dirname(this.subscriptionsPath), { recursive: true });
    const tmpPath = `${this.subscriptionsPath}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(
      tmpPath,
      `${JSON.stringify({ version: 1, subscriptions: records }, null, 2)}\n`,
      "utf8",
    );
    await rename(tmpPath, this.subscriptionsPath);
  }

  private toSummary(record: CommunitySubscriptionRecord): CommunitySubscriptionSummary {
    const { cachedPlugins: _cached, ...rest } = record;
    return rest;
  }

  async listSubscriptions(): Promise<CommunitySubscriptionSummary[]> {
    const records = await this.ensureSubscriptionsLoaded();
    return records.map((rec) => this.toSummary(rec));
  }

  async addSubscription(input: {
    url: string;
    name?: string;
  }): Promise<{
    subscription: CommunitySubscriptionSummary;
    plugins: SubscriptionPluginEntry[];
  }> {
    const trimmedUrl = input.url.trim();
    const parsedUrl = normalizeUrlForGuard(trimmedUrl, this.allowLocalUrlsForTests);
    const res = await this.httpFetcher(parsedUrl.toString(), {
      signal: AbortSignal.timeout(10_000),
    });
    const buf = await readBoundedResponseBuffer(res, MAX_SUBSCRIPTION_JSON_BYTES, "社区订阅源");
    let json: unknown;
    try {
      json = JSON.parse(buf.toString("utf8"));
    } catch {
      throw new HttpError(400, "订阅源返回的内容不是有效的 JSON", "SUBSCRIPTION_FORMAT_INVALID");
    }
    const { feedName, plugins } = parseSubscriptionPluginsPayload(json);

    const records = [...(await this.ensureSubscriptionsLoaded())];
    const id = crypto.createHash("sha1").update(trimmedUrl).digest("hex").slice(0, 12);
    const now = Date.now();
    const record: CommunitySubscriptionRecord = {
      id,
      name: input.name?.trim() || feedName || parsedUrl.hostname,
      url: trimmedUrl,
      addedAt: records.find((r) => r.id === id)?.addedAt ?? now,
      lastSyncedAt: now,
      lastError: null,
      pluginCount: plugins.length,
      cachedPlugins: plugins,
    };

    const existingIdx = records.findIndex((r) => r.id === id);
    if (existingIdx >= 0) {
      records[existingIdx] = record;
    } else {
      records.push(record);
    }
    await this.persistSubscriptions(records);

    return {
      subscription: this.toSummary(record),
      plugins: this.attachInstalledState(plugins, []),
    };
  }

  private attachInstalledState(
    entries: CommunitySubscriptionRecord["cachedPlugins"],
    installedScripts: CommunityScriptRecord[],
  ): SubscriptionPluginEntry[] {
    return entries.map((entry) => {
      const matched = installedScripts.find(
        (s) => s.name === entry.name || s.filename === deriveFilenameFromUrl(entry.url, entry.name),
      );
      return {
        ...entry,
        installed: Boolean(matched),
        installedScriptId: matched?.id ?? null,
      };
    });
  }

  async getSubscriptionPlugins(
    subId: string,
    installedScripts: CommunityScriptRecord[],
    options: { refresh?: boolean } = {},
  ): Promise<{
    subscription: CommunitySubscriptionSummary;
    plugins: SubscriptionPluginEntry[];
  }> {
    const records = [...(await this.ensureSubscriptionsLoaded())];
    const index = records.findIndex((r) => r.id === subId);
    if (index < 0) {
      throw new HttpError(404, `未找到社区订阅源: ${subId}`, "SUBSCRIPTION_NOT_FOUND");
    }
    let record = records[index]!;

    if (options.refresh) {
      try {
        const parsedUrl = normalizeUrlForGuard(record.url, this.allowLocalUrlsForTests);
        const res = await this.httpFetcher(parsedUrl.toString(), {
          signal: AbortSignal.timeout(10_000),
        });
        const buf = await readBoundedResponseBuffer(res, MAX_SUBSCRIPTION_JSON_BYTES, "社区订阅源");
        const { feedName, plugins } = parseSubscriptionPluginsPayload(JSON.parse(buf.toString("utf8")));
        record = {
          ...record,
          name: record.name || feedName || parsedUrl.hostname,
          lastSyncedAt: Date.now(),
          lastError: null,
          pluginCount: plugins.length,
          cachedPlugins: plugins,
        };
      } catch (error) {
        record = {
          ...record,
          lastError: error instanceof Error ? error.message : String(error),
        };
      }
      records[index] = record;
      await this.persistSubscriptions(records);
    }

    return {
      subscription: this.toSummary(record),
      plugins: this.attachInstalledState(record.cachedPlugins, installedScripts),
    };
  }

  async removeSubscription(subId: string): Promise<{ removed: boolean }> {
    const records = await this.ensureSubscriptionsLoaded();
    const filtered = records.filter((r) => r.id !== subId);
    if (filtered.length === records.length) {
      return { removed: false };
    }
    await this.persistSubscriptions(filtered);
    return { removed: true };
  }

  async fetchCommunityScriptFromUrl(
    scriptUrl: string,
    explicitFilename?: string,
  ): Promise<{
    code: string;
    filename: string;
    preview: ReturnType<typeof inspectCommunityScript>;
  }> {
    const parsedUrl = normalizeUrlForGuard(scriptUrl.trim(), this.allowLocalUrlsForTests);
    const res = await this.httpFetcher(parsedUrl.toString(), {
      signal: AbortSignal.timeout(12_000),
    });
    const buf = await readBoundedResponseBuffer(res, MAX_COMMUNITY_SCRIPT_BYTES, "社区脚本");
    const code = buf.toString("utf8");
    const filename = explicitFilename?.trim() || deriveFilenameFromUrl(scriptUrl, "community-script");
    const preview = inspectCommunityScript(code, filename);
    return { code, filename, preview };
  }
}
