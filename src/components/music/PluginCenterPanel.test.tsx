import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  pluginsApi,
  type UiCommunityScript,
  type UiKillSwitchState,
  type UiPluginSummary,
} from "@/lib/pluginsApi";
import {
  buildConfigDraft,
  coerceConfigDraftForSubmit,
  PluginCenterPanel,
} from "./PluginCenterPanel";

const samplePlugin: UiPluginSummary = {
  id: "aria.source.demo",
  manifest: {
    schemaVersion: 1,
    id: "aria.source.demo",
    name: "Demo 官方音源",
    version: "1.1.0",
    description: "测试插件：支持 Worker 热更新与自动回滚",
    engines: { aria: ">=0.9.2 <2.0.0" },
    runtime: "official-worker",
    domains: ["source", "lyrics"],
    entry: "dist/index.mjs",
    sourceMeta: {
      sourceId: "demo",
      shortLabel: "Demo",
    },
    traits: ["source.core", "auth.qr", "media.lyrics"],
    permissions: {
      network: ["api.demo.test", "*.cdn.demo.test"],
      secrets: true,
      storageQuotaMb: 32,
      playbackEvents: false,
      webviewLogin: false,
    },
    configSchema: [
      { key: "realIp", type: "string", label: "自定义真实 IP", description: "可选加速节点" },
      { key: "preferLossless", type: "boolean", label: "优先解析无损", default: true },
      { key: "timeoutSec", type: "number", label: "超时时间（秒）", default: 10 },
      {
        key: "quality",
        type: "select",
        label: "默认音质",
        default: "flac",
        options: [
          { label: "FLAC 无损", value: "flac" },
          { label: "320K 高品质", value: "320k" },
        ],
      },
    ],
  },
  enabled: true,
  state: "installed",
  currentVersion: "1.1.0",
  previousVersion: "1.0.0",
  installedAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  activatedAt: 1_700_000_100_000,
  lastError: null,
  crashTimestamps: [],
  config: {
    preferLossless: true,
    timeoutSec: 12,
    quality: "flac",
  },
  canRollback: true,
  installPath: "/tmp/plugins/aria.source.demo/1.1.0",
};

const sampleKillSwitch: UiKillSwitchState = {
  revision: 4,
  issuedAt: "2026-12-03T00:00:00Z",
  updatedAt: 1_700_000_200_000,
  revoked: [],
};

describe("PluginCenterPanel, ConfigSchema form helpers & pluginsApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders plugin card, traits, Kill Switch revision, rollback button, and auto-generated ConfigSchema form", () => {
    const markup = renderToStaticMarkup(
      <PluginCenterPanel
        initialPlugins={[samplePlugin]}
        initialKillSwitch={sampleKillSwitch}
        initialExpandedConfigId={samplePlugin.id}
        initialPendingExpansion={{
          file: new Blob(["zip"]),
          fileName: "aria.source.demo-1.2.0.aria",
          message: "插件请求新增网络域名与密钥权限",
          addedPermissions: ["network:cdn2.demo.test", "playbackEvents"],
        }}
      />,
    );

    expect(markup).toContain("插件中心");
    expect(markup).toContain("安全吊销表 rev.4");
    expect(markup).toContain("Demo 官方音源");
    expect(markup).toContain("v1.1.0");
    expect(markup).toContain("官方源");
    expect(markup).toContain("官方 Worker");
    expect(markup).toContain("source.core");
    expect(markup).toContain("回滚至 v1.0.0");
    expect(markup).toContain("网络白名单：api.demo.test, *.cdn.demo.test");
    expect(markup).toContain("配额 32 MB · 密钥隔离");
    expect(markup).toContain("<svg");

    // Auto-generated ConfigSchema form
    expect(markup).toContain("插件参数配置");
    expect(markup).toContain("自定义真实 IP");
    expect(markup).toContain("优先解析无损");
    expect(markup).toContain("超时时间（秒）");
    expect(markup).toContain("默认音质");
    expect(markup).toContain("保存配置");

    // Permission expansion confirmation prompt
    expect(markup).toContain("aria.source.demo-1.2.0.aria 请求新增权限");
    expect(markup).toContain("network:cdn2.demo.test");
    expect(markup).toContain("playbackEvents");
    expect(markup).toContain("确认授权并升级");
  });

  it("builds and coerces ConfigSchema drafts accurately", () => {
    const schema = samplePlugin.manifest.configSchema!;
    const draft = buildConfigDraft(schema, { timeoutSec: 15, preferLossless: false });
    expect(draft).toEqual({
      realIp: "",
      preferLossless: false,
      timeoutSec: 15,
      quality: "flac",
    });

    const patch = coerceConfigDraftForSubmit(schema, {
      ...draft,
      realIp: "114.114.114.114",
      timeoutSec: "20",
      quality: "320k",
    });
    expect(patch).toEqual({
      realIp: "114.114.114.114",
      preferLossless: false,
      timeoutSec: 20,
      quality: "320k",
    });

    expect(() =>
      coerceConfigDraftForSubmit(schema, { ...draft, timeoutSec: "NaN" }),
    ).toThrowError("有效数字");
  });

  it("handles permission expansion 409, retry with allowPermissionExpansion, health, config save, and rollback via pluginsApi", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "需要额外权限确认",
            code: "PLUGIN_PERMISSION_EXPANSION",
            addedPermissions: ["network:extra.test"],
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ plugin: samplePlugin }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            latencyMs: 14,
            workerActive: true,
            version: "1.1.0",
            state: "installed",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ plugin: { ...samplePlugin, currentVersion: "1.0.0", previousVersion: null } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    vi.stubGlobal("fetch", fetchMock);

    const zipBlob = new Blob(["fake-zip"]);
    const firstTry = await pluginsApi.installZip(zipBlob);
    expect(firstTry).toEqual({
      ok: false,
      kind: "permission_expansion",
      message: "需要额外权限确认",
      addedPermissions: ["network:extra.test"],
    });

    const retryTry = await pluginsApi.installZip(zipBlob, { allowPermissionExpansion: true });
    expect(retryTry).toMatchObject({ ok: true, plugin: { id: "aria.source.demo" } });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("allowPermissionExpansion=true");

    const health = await pluginsApi.healthCheck("aria.source.demo");
    expect(health).toMatchObject({ ok: true, latencyMs: 14, workerActive: true });

    const rolled = await pluginsApi.rollback("aria.source.demo", "user requested");
    expect(rolled.plugin.currentVersion).toBe("1.0.0");
  });

  it("renders CommunityRuntime QuickJS-WASM scripts section with compliance notice & host allowlist", () => {
    const sampleScripts: UiCommunityScript[] = [
      {
        id: "community.lx-demo-1234",
        name: "社区 LX 解析",
        version: "1.0.0",
        description: "LX resolver",
        author: "Community",
        protocol: "lx",
        sourceId: null,
        enabled: true,
        allowedHosts: ["api.lx.test"],
        detectedHosts: ["api.lx.test", "cdn.lx.test"],
        filename: "lx-demo.js",
        installedAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
      {
        id: "community.mf-demo-5678",
        name: "MF 独立音源",
        version: "2.1.0",
        description: "MF source",
        author: "Community",
        protocol: "musicfree",
        sourceId: "plugin:mf-demo",
        enabled: true,
        allowedHosts: ["api.mf.test"],
        detectedHosts: ["api.mf.test"],
        filename: "mf-demo.js",
        installedAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ];

    const markup = renderToStaticMarkup(
      <PluginCenterPanel
        initialPlugins={[samplePlugin]}
        initialCommunityScripts={sampleScripts}
      />,
    );

    expect(markup).toContain("官方源插件");
    expect(markup).toContain("第三方源插件");
    expect(markup).toContain("QuickJS-WASM 零信任沙箱");
    expect(markup).toContain("社区 LX 解析");
    expect(markup).toContain("第三方源 · LX 换源解析");
    expect(markup).toContain("MF 独立音源");
    expect(markup).toContain("第三方源 · MusicFree 独立音源");
    expect(markup).toContain("plugin:mf-demo");
    expect(markup).toContain("api.lx.test");
  });
});
