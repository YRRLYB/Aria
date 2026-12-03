# Aria 微内核与轻量化插件化架构设计方案（RFC-001）

- **文档编号**：RFC-001
- **状态**：最终施工定稿版（v1.3，已完成源码级评审收敛，建议封版开工）
- **基准代码版本**：`Aria v0.9.1`
- **技术栈基线**：Electron 43 · React 19 · TypeScript · Tailwind CSS v4 · Express (Node.js 24) · mpv Native Engine (WASAPI / CoreAudio) · AES-256-GCM (`secretBox`) · WebRTC / WebSocket 一起听

> **v1.3 核心设计原则**：
> 1. **算清真实账本**：核心价值严格锚定在**平台接口风控分钟级热修**与**纯净版剥离灰色平台依赖**，不盲目追求“大而全生态”或“大幅缩小安装包（大头在 Electron 与 mpv）”。
> 2. **不造私有格式**：插件包采用标准 ZIP（已将标准后缀由早期 `.ariaplugin` 精简为 `.aria`，详细适配指南见 [plugin-ecosystem-guide.md](plugin-ecosystem-guide.md)），社区脚本直接兼容单文件 `.js`（清晰区分 **LX 换源取流** 与 **MusicFree 独立音源**）。
> 3. **双轨轻量化隔离与诚实安全边界**：官方可信源走 **`worker_threads` + Ed25519 强验签**，第三方社区脚本走真正零权限的 **`QuickJS-WASM` 能力沙箱**。
> 4. **先验证再开工**：通过 Phase 0 极简 POC 提前验证 `NeteaseCloudMusicApi` 打包、Worker 冷启动耗时与 QuickJS 垫片后再进入正式开发。

---

## 1. 背景、核心痛点与范围收敛

### 1.1 为什么要推进插件化

1. **平台接口风控绑架整包发布**：B站 WBI 签名升级、YouTube 风控轮换、QQ/网易云接口变动每隔数月发生，当前必须重编分发 `141–197 MB` 的完整安装包，无法分钟级热修复。
2. **合规边界与纯净版需求**：将网易云等在线平台依赖拆出为第一方官方插件后，Aria Core 可作为纯粹的本地无损 Hi-Fi 播放器发布「Pure Core 纯净版」，同时继续提供预装官方插件的「All-in-One 完整版」。
3. **消除历史特判**：借机清理网易云历史旁路代码，建立统一的错误分类、契约测试与曲目元数据快照机制。

### 1.2 v1.3 范围收敛清单

| 能力模块 | v1.3 决策 | 决策依据 |
| :--- | :--- | :--- |
| **域 1：官方音源与流媒体** | **核心必做** | 解决热修与合规隔离痛点（网易云 / QQ / B站 / YouTube / 私有云） |
| **域 1C：社区脚本（双协议定位）** | **核心必做（Phase 3B）** | **洛雪 LX 协议**定位为「跨源换源/解灰取流解析器」；**MusicFree 协议**定位为「全新独立音源（搜+播+词）」 |
| **域 2：歌词、翻译与刮削** | **核心必做** | 管线边界清晰（LRCLIB、双语翻译、本地元数据补全） |
| **域 3：纯 HTTP 外部联动** | **核心必做** | 仅服务纯出站 HTTP 场景（Last.fm / ListenBrainz / Webhook） |
| **网易云官方一起听** | **保留，随网易云插件走** | 高频实用功能必须保留；不抽通用 Domain 5 协议，通过官方插件 `invokeExtension` 挂载，UI 留在 Core 按插件状态动态显隐 |
| **Discord RPC / OBS 叠加** | **划归 Core 内置** | 二者需本地 IPC 管道或本地监听端口，超出出站 HTTP SDK 能力；内置代码量极小且更稳 |
| **主题 / 歌词皮肤 / EQ 预设** | **纯数据预设包** | 采用 JSON/CSS 导入导出与分享，不纳入插件代码生命周期 |
| **智能分析 / 第三方音频 DSP** | **正式移除** | 避免冷启动期无人维护的空壳抽象；防止第三方 DSP 破坏 mpv 独占直通稳定性 |

---

## 2. 封装格式与磁盘目录规范（不自研私有格式）

### 2.1 双轨封装规范

1. **官方第一方插件（`.ariaplugin`，本质标准 ZIP）**
   - 不发明任何私有二进制容器或加密封装，打包即标准 ZIP，开发态支持直接加载本地文件夹。
   - 针对 `NeteaseCloudMusicApi` 等依赖 `fs.readdirSync` 动态扫目录加载模块的库，允许在编译期生成静态 `moduleMap` 替换动态扫描，或在 ZIP 包内保留受控 `vendor/` 目录（由 Phase 0 POC 验证择优）。

```text
aria.source.netease-1.0.2.ariaplugin (标准 ZIP)
├── aria-plugin.json        # 清单：元信息、兼容范围、Traits、权限声明、配置表单
├── dist/
│   └── index.mjs           # esbuild 打包入口（严禁原生 .node 二进制）
├── vendor/                 # 可选：若静态 moduleMap 不可行时存放纯 JS 动态依赖
├── assets/
│   └── icon.svg            # 经静态白名单净化器校验的图标
└── SIGNATURE.ed25519       # 对清单与全部文件 SHA-256 摘要表的 Ed25519 签名
```

2. **第三方社区脚本（标准单文件 `.js`）**
   - 直接支持拖入单文件 `.js`，不强求社区为 Aria 重写新格式。

### 2.2 运行期本机落盘目录（支持原子切换与一键回滚）

```text
<userData>/
├── plugins/
│   ├── registry.json                  # 启停状态、当前版本、上一可用版本指针、熔断记录
│   ├── killswitch-state.json          # 本地持久化的远端吊销表 revision（防旧表重放）
│   ├── installed/
│   │   └── aria.source.netease/
│   │       ├── 1.0.1/                 # 保留上一可用版本，新版本启动崩溃时自动秒回滚
│   │       └── 1.0.2/                 # 当前生效版本
│   └── community-scripts/
│       ├── lx-resolver.js             # 洛雪 LX 单曲换源解析脚本
│       └── mf-source.js               # MusicFree 独立音源脚本
├── plugin-data/
│   └── aria.source.netease/           # 按插件严格隔离的私有 JSON/缓存存储目录
└── secrets.enc                        # 复用现有 secretBox，键名强制加前缀 plugin:<pluginId>:*
```

---

## 3. 微内核边界与双轨运行时架构

### 3.1 Aria Core 不可动摇的底座

- **音频与同步引擎**：mpv 原生播放引擎（WASAPI / CoreAudio 独占与共享、Gapless、10/15/PEQ、4096 点无损频谱鉴伪）、Aria 官方一起听（`AriaRoom`）时钟同步，以及轻量内置的 Discord RPC / OBS 状态输出。
- **视觉与交互底线**：Luminous Canvas 统一壳层、WCAG 对比度保底。**严禁插件注入任意 React/DOM 或 `<iframe>`**；常规列表与设置走 Trait + `configSchema`，网易云等重源的专属交互（含网易云一起听弹窗 Tab）保留在 Core 预设槽位。
- **本地资产与安全仲裁**：本地无损曲库、混合歌单（含元数据快照）、播放历史、`secretBox` 主密钥、Ed25519 公钥验签与回滚管理器。

### 3.2 双轨轻量化运行时与诚实安全边界

```mermaid
flowchart TB
  subgraph CORE["Aria Core（内置微内核）"]
    UI["Luminous Canvas UI（Trait 槽位 + ConfigSchema 自动表单）"]
    API["Express 统一网关 (/api/sources, /api/plugins, /api/stream-proxy)"]
    AUDIO["mpv 原生引擎 + 无损鉴伪 + 内置 Discord RPC / OBS"]
    DATA["本地曲库 / 混合歌单（元数据快照） / 历史 / 跨源换源 / AriaRoom"]
    BROKER["PluginManager（Ed25519 验签 / 双版本回滚 / Kill Switch / 熔断器）"]
  end

  subgraph RUNTIMES["双轨轻量化运行时"]
    R1["OfficialRuntime\n(Node worker_threads · 活跃常驻/冷门回收 · Ed25519 信任边界)"]
    R2["CommunityRuntime\n(QuickJS-WASM · 零信任强沙箱 · 注入 http/Buffer/crypto)"]
  end

  subgraph DOMAINS["核心插件域"]
    D1["官方音源\n(网易云含一起听 / QQ / B站 / YT / 私有云)"]
    D1LX["社区换源解析器\n(洛雪 LX 协议 · 接入 CrossSourceDialog)"]
    D1MF["社区独立音源\n(MusicFree 协议 · 搜+播+词)"]
    D2["歌词与刮削\n(LRCLIB / 翻译 / 刮削)"]
    D3["纯 HTTP 联动\n(Last.fm / ListenBrainz / Webhook)"]
  end

  UI <--> API
  API <--> BROKER & AUDIO & DATA
  BROKER <--> R1 & R2
  R1 --> D1 & D2 & D3
  R2 --> D1LX & D1MF
```

1. **`OfficialRuntime`（`worker_threads` + 分级回收）**
   - **定位与性能**：承载官方第一方签名插件，比独立 Node 子进程显著省内存；未捕获异常仅终止当前 Worker。为避免网易云 189 个模块频繁冷启动卡顿，采用**活跃度回收策略**：当前正在播放或高频使用的源保持常驻，仅回收超过 20–30 分钟无请求的冷门源 Worker。
   - **诚实安全边界**：因 `NeteaseCloudMusicApi` 等上游库底层直接使用 `axios` 而不走 `ctx.http`，`OfficialRuntime` 的安全边界依靠 **Ed25519 官方签名 + 代码审计**，`worker_threads` 负责崩溃隔离与热更新；清单中的 `permissions.network` 仅作权限声明与审计用途（及约束走 `ctx.http` 的请求），不制造“运行时强拦截”的虚假安全感。
   - **红线**：严禁包含原生 C++ `.node` 模块。

2. **`CommunityRuntime`（`QuickJS-WASM` 真正零信任沙箱）**
   - **定位与安全**：第三方社区脚本天生**零磁盘权限、零原生网络、零子进程**，`permissions.network` 由宿主 100% 强制拦截。
   - **必备垫片（Shims）**：宿主必须向 QuickJS-WASM 注入受白名单管控的 `http`（适配 `axios` 等常见调用）、`Buffer` 以及常用加密原语（`MD5` / `AES` / `RSA` / `HMAC`），确保社区脚本开箱即跑。
   - **合规红线**：官方仓库只提供空壳运行能力，**绝不内置、也不在官方列表推荐任何第三方破解源**。

---

## 4. 核心清单与 TypeScript SDK 契约

### 4.1 清单文件示例（`aria-plugin.json`）

```json
{
  "schemaVersion": 1,
  "id": "aria.source.netease",
  "name": "网易云音乐",
  "version": "1.0.2",
  "engines": { "aria": ">=0.9.2 <2.0.0" },
  "runtime": "official-worker",
  "domains": ["source", "lyrics"],
  "entry": "dist/index.mjs",
  "sourceMeta": {
    "sourceId": "netease",
    "shortLabel": "网易云",
    "accentColor": "#ec4141",
    "iconSvg": "assets/icon.svg"
  },
  "traits": [
    "source.core",
    "auth.qr",
    "collection.liked",
    "collection.playlists",
    "discovery.daily",
    "discovery.explore",
    "discovery.radar",
    "storage.cloudDrive",
    "extension.neteaseListenTogether"
  ],
  "permissions": {
    "network": ["music.163.com", "*.music.163.com", "*.music.126.net"],
    "secrets": true,
    "storageQuotaMb": 64,
    "playbackEvents": false,
    "webviewLogin": false
  },
  "configSchema": [
    { "key": "realIp", "type": "string", "label": "自定义真实 IP（海外加速可选）" },
    { "key": "preferLossless", "type": "boolean", "label": "优先解析无损音质", "default": true }
  ]
}
```

> **SDK 弃用策略**：主版本号变更前至少保留 2 个次版本的向后兼容期，并在日志与插件中心提前提示。

### 4.2 标准错误分类（熔断与跨源换源基石）

```ts
export type PluginErrorCode =
  | 'NEED_LOGIN'        // 未登录或 Cookie 失效 -> 引导登录，不计入熔断
  | 'VIP_ONLY'          // 版权/VIP 受限 -> 触发 CrossSourceDialog 换源，不计入熔断
  | 'REGION_BLOCKED'    // 地区受限 -> 提示配置代理或换源，不计入熔断
  | 'TRACK_GONE'        // 曲目已下架 -> 触发换源，不计入熔断
  | 'INVALID_CONFIG'    // 用户配置错误 -> 引导至设置页，不计入熔断
  | 'RATE_LIMITED'      // 上游风控/429 -> 计入熔断器，退避重试
  | 'UPSTREAM_ERROR'    // 接口改版/5xx -> 计入熔断器（连续 3 次熔断 30s）
  | 'TIMEOUT';          // 请求超时（默认 15s）-> 计入熔断器

export class PluginError extends Error {
  constructor(
    public readonly code: PluginErrorCode,
    message: string,
    public readonly retryAfterSec?: number
  ) {
    super(message);
  }
}
```

### 4.3 可序列化的流元数据与核心接口（`@aria/plugin-sdk`）

> **关键修正**：彻底移除原 `SourceStreamMeta` 中无法跨 `worker_threads` 序列化的 `fetcher` 内存函数，替换为纯 JSON 的 `egress` 代理声明，由 Core 主后端的 `streamProxy.ts` 统一维护并复用 `undici.ProxyAgent` 连接池。

```ts
export type StreamEgress =
  | 'direct'
  | 'system'
  | { proxyUrl: string };

export interface StreamMeta {
  url: string;
  headers?: Record<string, string>;
  mimeType?: string;
  bitrate?: number;
  sampleRate?: number;
  expiresAt?: number;
  /** 纯 JSON 可序列化代理声明，取代原不可跨线程的 fetcher 函数 */
  egress?: StreamEgress;
  /** 仅限用户显式配置自建 NAS/WebDAV 自签名证书时生效 */
  allowInsecureTls?: boolean;
}

export interface PluginContext {
  readonly pluginId: string;
  readonly ariaVersion: string;
  readonly http: {
    fetch(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response>;
  };
  readonly secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  readonly storage: {
    getJson<T>(key: string): Promise<T | null>;
    setJson<T>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  getConfig<T extends Record<string, unknown>>(): Promise<T>;
  /** 仅限 Ed25519 官方签名插件可用，防止社区插件套取整站 Cookie */
  requestWebviewAuth?(opts: { url: string; targetDomain: string; title: string }): Promise<{ cookies: Record<string, string> }>;
  /** 只读播放事件（scrobbleEligible 强制满足：总时长 >= 30s 且播放 >= 50% 或 >= 240s） */
  onPlaybackEvent?(handler: (event: PlaybackBusEvent) => void): () => void;
}

export interface PluginMusicSource {
  search(query: string, opts: SearchOptions): Promise<SearchResult>;
  resolveStreamMeta(externalId: string, preferredQuality: QualityLevel): Promise<StreamMeta>;
  healthCheck(): Promise<{ ok: boolean; latencyMs: number }>;

  auth?: { startQr?(): Promise<QrSession>; pollQr?(key: string): Promise<AuthStatus>; logout(): Promise<void> };
  collection?: { getLiked?(): Promise<Track[]>; toggleLike?(id: string, like: boolean): Promise<void>; getPlaylists?(): Promise<Playlist[]> };
  discovery?: { getDaily?(): Promise<Track[]>; getRadar?(seed?: string): Promise<Track[]>; getExplore?(): Promise<ExploreSection[]> };
  cloudDrive?: { list(page: number): Promise<Track[]> };

  /** 官方插件专属轻量扩展口（如网易云官方一起听） */
  invokeExtension?<T = unknown>(action: string, payload?: unknown): Promise<T>;
}

export interface PluginContributions {
  source?: PluginMusicSource;
  /** 专用于洛雪 LX 协议等单曲换源/解灰解析器，直接接入 CrossSourceDialog */
  streamResolver?: {
    resolve(meta: TrackBasicMeta, preferredQuality: QualityLevel): Promise<StreamMeta | null>;
  };
  lyricsProvider?: { search(meta: TrackBasicMeta): Promise<LyricCandidate[]>; fetch(id: string): Promise<LyricPayload> };
  lyricsProcessor?: { transform(lines: LyricLine[], meta: TrackBasicMeta): Promise<LyricLine[]> };
  metadataScraper?: { lookup(meta: TrackBasicMeta): Promise<EnrichedMetadata | null> };
  httpIntegration?: { onPlaybackEvent(event: PlaybackBusEvent): Promise<void> };
}
```

---

## 5. 核心数据流、安全红线与历史兼容

### 5.1 大音频流零拷贝与一起听带宽控制

- **常规直链/代理流（99% 场景）**：插件仅返回几十字节的 `StreamMeta`，Core 的 `streamProxy.ts` 根据 `egress` 从 `undici.ProxyAgent` 连接池取代理，直接与上游 CDN 建立 `Range 206` 管道喂给 mpv，音频字节 **0 跨线程拷贝**。
- **加密切片流兜底**：极少数需插件逐片解密拼装的场景，由插件在严格绑定 `127.0.0.1` 的随机端口 + 单次 Token Header 上开启本地回环流服务，避免触发 Windows 防火墙弹窗并避开 Named Pipe 兼容坑。
- **一起听带宽保护（不误伤官方无损源）**：
  - 官方插件（含 OpenSubsonic / WebDAV 私有云）维持现有**无损直连/代理转发策略**。
  - `CommunityRuntime` 社区脚本源默认 `directShareable = false` 强制走房主字节代理，并默认施加 **320kbps 码率上限与听众人数限制**（允许房主在设置中手动放开），防止家庭宽带上行被打满。

### 5.2 供应链安全、国内网络适配与 Kill Switch

1. **Ed25519 强签名**：所有官方热更新包必须附带 Ed25519 数字签名，公钥硬编码在 Aria Core 中。
2. **防降级与双版本自动回滚**：强制校验版本号单调递增；更新时自动保留上一可用版本，若新版本激活失败或启动后 10 秒内连续异常，自动秒回滚。
3. **国内网络友好的 Kill Switch（防阻塞、防伪造、防重放）**：
   - **Fail-Open 且异步非阻塞**：启动后后台拉取远端吊销表，拉取超时绝不阻塞启动，更不误禁用本地已装插件。
   - **复用多通道探测**：复用 `updater.cjs` 的探测逻辑（系统代理 → YouTube 代理 → 直连/镜像）。
   - **防伪造与防旧表重放**：吊销表本身必须带 **Ed25519 签名**，且载荷内含单调递增的 `revision` 编号并持久化至本地，拒绝任何 `revision` 低于本地记录的旧表覆盖。
4. **权限扩张拦截与 `auth.*` 收紧**：热更新若新增权限则阻断静默更新并弹窗二次确认；`requestWebviewAuth` 仅向官方签名插件开放。

### 5.3 历史 `TrackKey` 零损兼容与卸载降级

- 官方源保留历史前缀（`netease:<id>`、`qq:<id>`、`bilibili:<bvid>:<cid>`、`youtube:<id>`），老歌单零迁移成本 100% 续播；第三方源统一为 `plugin:<shortId>:<externalId>`。
- **强制元数据快照**：曲目入库歌单与历史时，本地冗余保存 `{ title, artist, album, durationSec }` 快照。
- **卸载降级体验**：停用或卸载某音源插件后，歌单老曲目不丢失，灰显“来源插件未启用”微标；点击单曲或歌单工具栏的“一键批量换源”，直接利用快照呼出 `CrossSourceDialog`（可联动 LX 社区解析器）补全续播。

---

## 6. 框架耦合与跨端协同

- **Electron vs. Tauri 前置判断**：`worker_threads` 宿主依赖 Electron/Node 运行时，但通过纯 JSON 契约与社区 QuickJS-WASM 沙箱，已将耦合严格控制在宿主层。若未来 1 年内计划切 Tauri，应先定框架再启动 Phase 2。
- **Aria-Mobile 协同**：阶段一通过局域网代理让安卓端消费桌面端插件能力；未来 QuickJS-WASM 社区脚本具备直接跨端复用的天然潜力。

---

## 7. 五阶段实施路线图（含 POC 门禁与务实工时）

| 阶段 | 核心交付物 | 粗估工时 | 阶段判断门禁（Go / No-Go） |
| :--- | :--- | :--- | :--- |
| **Phase 0 · 前置验证** | 明确未来 1 年框架基调；并行跑 4 个极简 POC：① 拆包体积实测；② `NeteaseCloudMusicApi` 在 `.ariaplugin` ZIP 内打包加载（静态 `moduleMap` vs `vendor/`）；③ `worker_threads` 内存与网易云冷启动耗时实测；④ QuickJS-WASM（含 `Buffer`/加密垫片）跑通 1 个 LX 或 MusicFree 脚本 | 1–2 天 | 确认 NCM 可干净打包、Worker 内存与冷启可接受、QuickJS 垫片跑通后再开干 |
| **Phase 1 · 无悔打底** | 消灭网易云旁路（收口进 `/api/sources/*`）；`StreamMeta` 去除 `fetcher` 改用 `egress` 代理池；落地 `PluginErrorCode` 与新熔断规则；曲目元数据快照与失效换源 UI；建立录制回放型契约测试（Fixture Tests） | 3–5 天 | 既有全量测试全绿；**哪怕后面完全不做插件，这一步对代码库也是净赚** |
| **Phase 2 · 热更新闭环** | 落地 `PluginManager`（Ed25519 验签 / 防降级 / 双版本回滚 / 签名 Kill Switch）、`OfficialRuntime`、插件中心 UI 与热重载 dev 脚手架；在 Monorepo（`packages/plugin-*`）中先拆 **B站或 YouTube** 跑通全链路 | 5–7 天 | 修改试点源几行代码，独立打包几十 KB `.ariaplugin` 拉取/拖入后秒生效且无需重装主包 |
| **Phase 3A · 官方全拆与双包** | 拆出网易云（含官方一起听扩展口）、QQ、私有云；重构前端 4 套数据 Hook 为 Trait 驱动动态状态机；打通「All-in-One 完整版 / Pure Core 纯净版」双发行包 CI | 10–14 天 | 纯净版无任何平台报错与残余 Tab；老歌单 100% 续播，卸载后可一键批量换源 |
| **Phase 3B · 社区沙箱与外围生态** | 上线 `CommunityRuntime`（QuickJS-WASM）并接入 LX 换源解析器与 MusicFree 独立音源适配（主仓不内置/不推荐具体源）；Core 内置 Discord RPC / OBS；产出 LRCLIB 与 Last.fm 标杆插件 | 6–8 天 | 社区 `.js` 脚本在零权限沙箱内稳定运行，且代理一起听触发默认 320kbps 保护 |
