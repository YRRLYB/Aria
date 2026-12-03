# Aria 插件生态与开发适配指南（Pure Core v1.3+）

Aria 采用 **纯核心 + 零信任扩展（Pure Core Zero-Trust Plugin Architecture）**。桌面核心仅包含本地无损音频播放（MPV WASAPI / CoreAudio、本地目录扫描、CUE/内嵌元信息、桌面歌词、Aria 官方一起听、OpenSubsonic/WebDAV 私有云），商业在线音源、第三方源、开放歌词库与 Scrobble 同步均通过插件系统热插拔加载。

---

## 目录

1. [体系概览与双运行时安全模型](#1-体系概览与双运行时安全模型)
2. [`.aria` 插件包格式与 `aria-plugin.json` 全字段参考](#2-aria-插件包格式与-aria-pluginjson-全字段参考)
3. [Aria 原生插件开发（`packages/plugin-sdk`）](#3-aria-原生插件开发packagesplugin-sdk)
4. [第三方 **MusicFree** 独立音源适配规范（`.js`）](#4-第三方-musicfree-独立音源适配规范js)
5. [第三方 **LX Music（洛雪）** 换源解析适配规范（`.js`）](#5-第三方-lx-music洛雪换源解析适配规范js)
6. [社区订阅源（JSON Feed）分发规范](#6-社区订阅源json-feed分发规范)
7. [打包、签名、权限升级与安全自检清单](#7-打包签名权限升级与安全自检清单)

---

## 1. 体系概览与双运行时安全模型

Aria 在「插件中心」与后端同时清晰区分 **官方源插件** 与 **第三方源插件**：

| 维度 | 官方扩展包（`aria.*` `.aria`） | 第三方扩展包（非 `aria.*` `.aria`） | 社区单文件脚本（`.js`） |
| --- | --- | --- | --- |
| 运行时 | 独立 Node `worker_threads` | 独立 Node `worker_threads` | QuickJS-WASM 零信任沙箱（无磁盘/进程/Node 权限） |
| 信任标识 | Ed25519 公钥签名或安装包内置目录 SHA-256 校验 | 本地导入 / 手动授权权限清单 | 本地导入 / 订阅源 / 官方开源示例 |
| 资源限制 | 隔离目录 `secrets` (AES-256) / `storage` 配额 | 同左 + 域名白名单守卫 | **32MB 内存上限 · 10 秒执行超时 · 拦截内网/本机 SSRF** |
| 支持能力 | 音源、歌词服务、字幕、Scrobble、HTTP 集成、私有设置表单 | 音源、歌词、换源、元信息、HTTP 集成 | `MusicFree` 独立搜听歌词 / `LX` 换源解析 |
| 一起听约束 | 完整支持 | 跨源房间可播 / 受权限约束 | 强制经服务端脱敏中转，独立音源默认限流 320kbps |

---

## 2. `.aria` 插件包格式与 `aria-plugin.json` 全字段参考

`.aria` 是标准 ZIP 压缩包（向后兼容旧版 `.ariaplugin` / `.zip` 导入），根目录至少包含清单文件与打包后的 ES Module 入口：

```text
my-plugin.aria
├── aria-plugin.json      # 必填：插件声明清单
├── dist/index.mjs        # 必填：与 manifest.entry 一致的标准 ESM 入口
└── SIGNATURE.ed25519     # 可选：规范 SHA-256 清单摘要的 Ed25519 签名（Base64）
```

> 严禁在 `.aria` 包内包含任何 `.node` 原生二进制模块，解包校验阶段会直接拒绝。

### `aria-plugin.json` 字段完整说明

```json
{
  "schemaVersion": 1,
  "id": "community.source.example",
  "name": "示例第三方音源",
  "version": "1.0.0",
  "description": "兼容 Aria Pure Core 的 Worker 扩展包",
  "author": "Your Name",
  "engines": {
    "aria": ">=0.9.2 <2.0.0"
  },
  "runtime": "official-worker",
  "domains": ["source", "lyrics"],
  "entry": "dist/index.mjs",
  "sourceMeta": {
    "sourceId": "example",
    "shortLabel": "Example",
    "accentColor": "#5b5ce6"
  },
  "traits": ["source.core", "media.lyrics", "audio.lossless"],
  "permissions": {
    "network": ["api.example.com", "*.cdn.example.com"],
    "secrets": true,
    "storageQuotaMb": 32,
    "playbackEvents": false,
    "webviewLogin": false
  },
  "configSchema": [
    {
      "key": "mirrorUrl",
      "type": "string",
      "label": "自定义镜像地址",
      "description": "可选：留空使用官方节点",
      "default": "https://api.example.com"
    },
    {
      "key": "preferFlac",
      "type": "boolean",
      "label": "优先尝试无损音质",
      "default": true
    },
    {
      "key": "timeoutSec",
      "type": "number",
      "label": "请求超时（秒）",
      "default": 8
    },
    {
      "key": "quality",
      "type": "select",
      "label": "默认音质档位",
      "default": "exhigh",
      "options": [
        { "label": "高品 320K", "value": "exhigh" },
        { "label": "无损 FLAC", "value": "lossless" }
      ]
    }
  ]
}
```

#### 字段说明

- `id`：唯一反转域名标识（小写字母/数字/`-`/`.`/`_`）；官方核心扩展使用 `aria.*` 前缀，第三方扩展请使用 `community.*` 或自定义域名反写（如 `dev.music.foo`）。
- `domains`（可多选）：
  - `"source"`：完整音乐数据源（搜索、解析流地址、可选歌词/歌单/账号）
  - `"stream-resolver"`：换源解析器（为无法直播曲目提供可播音流）
  - `"lyrics"`：开放歌词服务（如 LRCLIB）
  - `"scraper"`：歌曲元信息 / 封面 / 百科补全
  - `"http-integration"`：监听播放总线的外部同步集成（如 Last.fm Scrobbler）
- `sourceMeta.sourceId`：当包含 `"source"` 域且非官方覆盖包时，Aria 会自动挂载为 `plugin:<sourceId>`。
- `permissions`：任何升级版本若新增 `network` 域名、`secrets`、`playbackEvents` 或 `webviewLogin`，安装时都会弹出「权限升级确认框」，经用户授权才允许覆盖。
- `configSchema`：插件中心「配置」抽屉将自动渲染表单控件，用户修改后写入隔离配置文件，无需手写设置界面。

---

## 3. Aria 原生插件开发（`packages/plugin-sdk`）

Aria 提供零外部运行时依赖的 TypeScript SDK：[index.ts](file:///e:/Code/Aria/packages/plugin-sdk/index.ts)。

```ts
import { defineAriaPlugin, PluginError, type TrackBasicMeta } from "../../packages/plugin-sdk/index";

export default defineAriaPlugin(async (ctx) => {
  return {
    lyricsProvider: {
      async search(meta: TrackBasicMeta) {
        const cfg = await ctx.getConfig();
        const res = await ctx.http.fetch(
          `https://lrclib.net/api/search?track_name=${encodeURIComponent(meta.title)}`,
          { timeoutMs: 8000 },
        );
        if (!res.ok) throw new PluginError("UPSTREAM_ERROR", "歌词服务请求失败");
        const rows = await res.json();
        return rows.slice(0, 6).map((item: any) => ({
          id: String(item.id),
          source: "CustomLrc",
          title: item.trackName,
          artist: item.artistName,
          album: item.albumName ?? "",
          coverUrl: null,
          score: 90,
          preview: [],
        }));
      },
      async fetch(id: string) {
        return [];
      },
    },
    httpIntegration: {
      async onPlaybackEvent(event) {
        if (event.type === "track_end" && event.scrobbleEligible) {
          // scrobbleEligible 已由核心严格按 50% 或 240s 规则校验去重
        }
      },
    },
  };
});
```

### `ctx` 上下文能力

- `ctx.http.fetch(url, init)`：宿主代理发包，仅允许请求 `permissions.network` 白名单内的域名。
- `ctx.secrets.get/set/delete`：基于系统密钥（AES-256-GCM）加密存储 Token / Cookie / API Key，前端完全不可读。
- `ctx.storage.getJson/setJson/remove`：持久化缓存与断点状态，受 `storageQuotaMb` 配额限制。
- `ctx.getConfig()`：读取 `configSchema` 用户实时保存的参数。
- `PluginError(code, message, retryAfterSec?)`：标准错误码（`NEED_LOGIN` / `VIP_ONLY` / `REGION_BLOCKED` / `TRACK_GONE` / `INVALID_CONFIG` / `RATE_LIMITED` / `UPSTREAM_ERROR` / `TIMEOUT`）会被安全映射为前端友好的状态提示。

---

## 4. 第三方 **MusicFree** 独立音源适配规范（`.js`）

单文件 `.js` 放入「插件中心 → 第三方插件 → 导入 .js 脚本」或通过订阅源导入后，Aria 会自动识别协议并挂载为独立音源（`plugin:mf-<slug>`），直接在顶部全局搜索栏参与搜索并在播放页播放。

### 运行时内建全局 API（QuickJS-WASM）

- **模块导入（`require`）**：
  - `require("axios")`：支持 `axios(cfg)`、`axios.get(url, { params, headers, timeout })`、`axios.post(url, data, cfg)`；返回 `{ status, statusCode, ok, headers, data, body, rawBody }`
  - `require("crypto")` / `require("crypto-js")`：提供 `createHash`、`createHmac`、`md5`、`sha1`、`sha256`、`hmacSha256`、`aesEncrypt`、`aesDecrypt`、`randomBytes`
  - `require("buffer")`：提供兼容 Node 的 `Buffer.from`、`Buffer.alloc`、`Buffer.isBuffer`
- **全局工具**：`Buffer`、`atob`、`btoa`、`module.exports`、`exports`。
- **注意**：QuickJS-WASM 不提供 Node `fs`/`net`/`child_process`/`os` 及浏览器 `URLSearchParams`/`document`，请使用 `axios.get(url, { params })` 自动拼接查询参数。

### 必填/可选导出接口

```js
/**
 * @name 我的第三方音源
 * @version 1.0.0
 * @author Community Author
 * @description 免登录搜歌与播放适配示例
 */
const axios = require("axios");

module.exports = {
  platform: "我的第三方音源",
  version: "1.0.0",
  author: "Community Author",
  description: "免登录搜歌与播放适配示例",

  /**
   * 曲目搜索：Aria 将调用 search(query, page, "music")
   */
  async search(query, page, type) {
    if (type !== "music") return { isEnd: true, data: [] };
    const res = await axios.get("https://itunes.apple.com/search", {
      params: { term: query, media: "music", entity: "song", limit: 20, offset: (page - 1) * 20 },
    });
    const list = Array.isArray(res.data?.results) ? res.data.results : [];
    return {
      isEnd: list.length < 20,
      data: list.map((t) => ({
        id: String(t.trackId),       // 必填：唯一曲目 ID
        title: t.trackName,          // 必填：歌名
        artist: t.artistName,        // 必填：歌手
        album: t.collectionName,     // 可选：专辑名
        artwork: t.artworkUrl100,    // 可选：高清封面 URL
        duration: Math.round((t.trackTimeMillis || 0) / 1000), // 秒
      })),
    };
  },

  /**
   * 解析播放流：quality ∈ "low" | "high" | "super"
   */
  async getMediaSource(musicItem, quality) {
    const res = await axios.get("https://itunes.apple.com/lookup", {
      params: { id: musicItem.id, entity: "song" },
    });
    const hit = res.data?.results?.[0];
    return hit?.previewUrl ? { url: hit.previewUrl, mimeType: "audio/mp4" } : null;
  },

  /**
   * [可选] 拉取时间轴歌词，Aria 会解析 [mm:ss.xx] 为同步歌词
   */
  async getLyric(musicItem) {
    return { rawLrc: "[00:00.00]暂无歌词" };
  },
};
```

参考仓库内可直接运行的完整示例代码：
- [itunes-preview.js](file:///e:/Code/Aria/packages/community-examples/itunes-preview.js)
- [radiobrowser-open.js](file:///e:/Code/Aria/packages/community-examples/radiobrowser-open.js)

---

## 5. 第三方 **LX Music（洛雪）** 换源解析适配规范（`.js`）

Aria 兼容常见洛雪换源脚本头注释与 `globalThis.lx`（`lx`）全局对象：

```js
/**
 * @name LX 换源参考模板
 * @description 演示洛雪换源事件监听、音质映射与域名白名单
 * @version 1.0.0
 * @author Community Author
 */
const { EVENT_NAMES, on, send, request } = globalThis.lx;

on(EVENT_NAMES.request, ({ action, info }) => {
  if (action !== "musicUrl") return Promise.reject(new Error("不支持的 action"));
  // info.type 为 "128k" | "320k" | "flac" | "flac24bit"
  // info.musicInfo 包含 name / singer / albumName / songmid
  return new Promise((resolve, reject) => {
    request("https://api.example.com/resolve", { method: "GET" }, (err, resp, body) => {
      if (err || !body?.url) return reject(new Error("解析失败"));
      resolve(body.url); // 或 { url, headers? }
    });
  });
});

send(EVENT_NAMES.inited, {
  sources: {
    wy: { name: "网易云换源", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
  },
});
```

> **零信任脱敏代理**：LX 脚本返回的原始上游 URL 和鉴权头永远不会发送给前端窗口，统一经过 `/api/plugins/resolved-stream/:token` 短效 Token 中转音频流。

参考模板：[lx-resolver-template.js](file:///e:/Code/Aria/packages/community-examples/lx-resolver-template.js)

---

## 6. 社区订阅源（JSON Feed）分发规范

开发者或社区维护者可将多个 `.js` 脚本索引为一个标准 JSON 清单，托管到 HTTPS 静态站点或 GitHub Releases / Raw CDN：

```json
{
  "name": "社区开源音乐扩展清单",
  "plugins": [
    {
      "name": "iTunes 全球试听",
      "version": "1.0.0",
      "author": "Aria Community",
      "protocol": "musicfree",
      "description": "Apple iTunes 公开接口搜索与试听",
      "url": "https://cdn.example.com/aria-plugins/itunes-preview.js"
    },
    {
      "name": "LX 换源模板",
      "version": "1.0.0",
      "author": "Community",
      "protocol": "lx",
      "description": "跨源解析示例脚本",
      "url": "https://cdn.example.com/aria-plugins/lx-resolver-template.js"
    }
  ]
}
```

- 兼容 MusicFree 数组格式 `[ { name, url, version? } ]` 与 `{ name, plugins: [...] }` 格式。
- Aria 在拉取前会对订阅 URL 与目标脚本内检测到的外网域名进行 SSRF 检查（阻断 `localhost` / `127.0.0.1` / 私网 IP / `.local`），并在安装前弹出「外网域名白名单确认」。

---

## 7. 打包、签名、权限升级与安全自检清单

1. **构建 `.aria` 包**
   ```bash
   node scripts/pack-plugin.mjs ./my-plugin-dir --out ./community.source.demo-1.0.0.aria
   ```
2. **可选：生成测试密钥并签名**
   ```bash
   node scripts/pack-plugin.mjs --generate-dev-key ./dev-signing
   node scripts/pack-plugin.mjs ./my-plugin-dir --key ./dev-signing.key.pem --out ./community.source.demo-1.0.0.aria
   ```
3. **上线自检清单**
   - `aria-plugin.json` 中 `permissions.network` 仅填写实际调用的主机名（不要无脑写 `*`）。
   - 未申请的域名、磁盘、环境变量在运行时均会被强制拒绝。
   - MusicFree `search` 返回曲目的 `duration` 单位为 **秒**（非毫秒），避免进度条时长异常。
   - 若请求报错 `403 COMMUNITY_NETWORK_DENIED`，请用户在「插件中心 → 已安装 → 域名白名单」确认放行对应接口域名。
