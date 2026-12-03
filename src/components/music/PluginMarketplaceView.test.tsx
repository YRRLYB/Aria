import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UiCatalogPlugin, UiCommunitySubscription } from "@/lib/pluginsApi";
import { PluginDomainGlyph, PluginStoreIcon } from "./PluginStoreIcon";
import { PluginMarketplaceView } from "./PluginMarketplaceView";

const sampleCatalog: UiCatalogPlugin[] = [
  {
    id: "aria.source.bilibili",
    name: "哔哩哔哩",
    version: "1.0.1",
    tagline: "DASH 高音质音轨、CC 字幕歌词",
    description: "Aria 官方 Bilibili Worker 插件",
    author: "Aria Official",
    category: "source",
    domains: ["source", "lyrics"],
    accentColor: "#00aeec",
    iconKey: "bilibili",
    verifiedOfficial: true,
    builtinEquivalent: "bilibili",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.1",
    tags: ["音源", "DASH"],
    permissions: {
      network: ["api.bilibili.com"],
      secrets: true,
      playbackEvents: false,
    },
    installedVersion: "1.0.0",
    installedEnabled: true,
    installedState: "active",
    hasUpdate: true,
    installMode: "bundled",
    canInstall: true,
    sizeBytes: 31_000,
    sha256: "abc123",
  },
  {
    id: "aria.lyrics.lrclib",
    name: "LRCLIB 开源歌词",
    version: "1.0.0",
    tagline: "开放社区时间轴 LRC 歌词库检索与绑定",
    description: "连接 lrclib.net 检索纯文本/时间轴歌词",
    author: "Aria Official",
    category: "lyrics",
    domains: ["lyrics"],
    accentColor: "#6e56cf",
    iconKey: "lrclib",
    verifiedOfficial: true,
    builtinEquivalent: null,
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.0",
    tags: ["歌词", "开源词库"],
    permissions: {
      network: ["lrclib.net"],
      secrets: false,
      playbackEvents: false,
    },
    installedVersion: null,
    installedEnabled: false,
    installedState: null,
    hasUpdate: false,
    installMode: "bundled",
    canInstall: true,
    sizeBytes: 1800,
    sha256: "def456",
  },
];

const sampleSubs: UiCommunitySubscription[] = [
  {
    id: "sub123",
    name: "公开订阅清单",
    url: "https://example.com/plugins.json",
    addedAt: 1700000000000,
    lastSyncedAt: 1700000000000,
    lastError: null,
    pluginCount: 2,
  },
];

describe("PluginStoreIcon & PluginMarketplaceView", () => {
  it("renders custom SVG store icon and all domain glyphs cleanly", () => {
    const storeSvg = renderToStaticMarkup(<PluginStoreIcon className="size-4" />);
    expect(storeSvg).toContain("<svg");
    expect(storeSvg).toContain("<rect");

    for (const key of [
      "netease",
      "qq",
      "bilibili",
      "youtube",
      "lrclib",
      "lastfm",
      "community",
      "generic",
    ] as const) {
      const glyphHtml = renderToStaticMarkup(<PluginDomainGlyph iconKey={key} />);
      expect(glyphHtml).toContain("<svg");
    }
  });

  it("renders Luminous marketplace tabs, update badge, catalog cards, and community compliance copy", () => {
    const discoverHtml = renderToStaticMarkup(
      <PluginMarketplaceView
        initialCatalog={sampleCatalog}
        initialSubscriptions={sampleSubs}
      />,
    );
    expect(discoverHtml).toContain("插件商城");
    expect(discoverHtml).toContain("发现商城");
    expect(discoverHtml).toContain("已安装");
    expect(discoverHtml).toContain("社区订阅源");
    expect(discoverHtml).toContain("1 项可更新");
    expect(discoverHtml).toContain("更新至 v1.0.1");
    expect(discoverHtml).toContain("一键安装");
    expect(discoverHtml).toContain("LRCLIB 开源歌词");

    const communityHtml = renderToStaticMarkup(
      <PluginMarketplaceView
        initialTab="community"
        initialCatalog={sampleCatalog}
        initialSubscriptions={sampleSubs}
      />,
    );
    expect(communityHtml).toContain("第三方社区订阅源");
    expect(communityHtml).toContain("Aria 默认不内置、不推荐任何第三方源");
    expect(communityHtml).toContain("公开订阅清单 (2)");
  });
});
