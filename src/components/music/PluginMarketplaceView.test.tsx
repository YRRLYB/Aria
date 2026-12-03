import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UiCatalogPlugin, UiCommunitySubscription } from "@/lib/pluginsApi";
import { AccountPanel } from "./SettingsPanels";
import { LikedSurface } from "./CollectionSurfaces";
import { PluginDomainGlyph, PluginStoreIcon } from "./PluginStoreIcon";
import { PluginMarketplaceView } from "./PluginMarketplaceView";

const sampleCatalog: UiCatalogPlugin[] = [
  {
    id: "aria.source.netease",
    name: "网易云音乐",
    version: "1.0.0",
    tagline: "逐字歌词、雷达漫游与网易云一起听",
    description: "网易云音乐官方插件",
    author: "Aria Official",
    category: "source",
    domains: ["source", "lyrics"],
    accentColor: "#e60026",
    iconKey: "netease",
    verifiedOfficial: true,
    builtinEquivalent: "netease",
    minAriaVersion: ">=0.9.2 <2.0.0",
    changelog: "v1.0.0",
    tags: ["音源"],
    permissions: {
      network: ["music.163.com"],
      secrets: true,
      playbackEvents: false,
    },
    installedVersion: null,
    installedEnabled: false,
    installedState: null,
    hasUpdate: false,
    installMode: "bundled",
    canInstall: true,
    sizeBytes: 120_000,
    sha256: "netease123",
  },
  {
    id: "aria.source.bilibili",
    name: "哔哩哔哩",
    version: "1.0.1",
    tagline: "DASH 高音质音轨、CC 字幕与视频伴音流",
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
    accentColor: "#5b5ce6",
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
  it("renders crisp modular store SVG and reuses official SourceLogos SVGs", () => {
    const storeSvg = renderToStaticMarkup(<PluginStoreIcon className="size-4" />);
    expect(storeSvg).toContain("<svg");
    expect(storeSvg).toContain("<rect");

    // Official brand marks from SourceLogos
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="netease" />)).toContain("#E60026");
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="qq" />)).toContain("#0DAF52");
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="bilibili" />)).toContain("#00AEEC");
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="youtube" />)).toContain("#FF0033");
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="lrclib" />)).toContain("#5B5CE6");
    expect(renderToStaticMarkup(<PluginDomainGlyph iconKey="lastfm" />)).toContain("#D51007");
  });

  it("renders borderless marketplace UI (no aria-page-shell box) with accurate status pills", () => {
    const discoverHtml = renderToStaticMarkup(
      <PluginMarketplaceView
        initialCatalog={sampleCatalog}
        initialSubscriptions={sampleSubs}
        initialPureCoreMode={false}
      />,
    );
    expect(discoverHtml).not.toContain("aria-page-shell");
    expect(discoverHtml).toContain("插件商城");
    expect(discoverHtml).toContain("发现");
    expect(discoverHtml).toContain("已安装 (1)");
    expect(discoverHtml).toContain("订阅源 (1)");
    expect(discoverHtml).toContain("1 项可更新");
    expect(discoverHtml).toContain(">更新<");
    expect(discoverHtml).toContain("已内置");
    expect(discoverHtml).toContain(">获取<");
    expect(discoverHtml).toContain("LRCLIB 开源歌词");

    // In Pure Core mode built-in sources are not active, so NetEase offers "获取" instead of "已内置"
    const pureHtml = renderToStaticMarkup(
      <PluginMarketplaceView
        initialCatalog={sampleCatalog}
        initialSubscriptions={sampleSubs}
        initialPureCoreMode={true}
      />,
    );
    expect(pureHtml).not.toContain("已内置");

    const communityHtml = renderToStaticMarkup(
      <PluginMarketplaceView
        initialTab="community"
        initialCatalog={sampleCatalog}
        initialSubscriptions={sampleSubs}
      />,
    );
    expect(communityHtml).toContain("第三方社区订阅源");
    expect(communityHtml).toContain("公开订阅清单 (2)");
  });

  it("gates AccountPanel empty state and LikedSurface tabs by installed plugins", () => {
    const accountHtml = renderToStaticMarkup(
      <AccountPanel sourceAccounts={[]} onClose={() => {}} onOpenMarketplace={() => {}} />,
    );
    expect(accountHtml).toContain("尚未安装在线音源插件");
    expect(accountHtml).toContain("前往插件商城");

    const likedHtml = renderToStaticMarkup(
      <LikedSurface
        localTracks={[]}
        neteaseTracks={[]}
        qqTracks={[]}
        bilibiliTracks={[]}
        youtubeTracks={[]}
        neteaseConnected={false}
        qqConnected={false}
        bilibiliConnected={false}
        youtubeConnected={false}
        availableSources={["local"]}
        onPickTrack={() => {}}
      />,
    );
    expect(likedHtml).toContain("本地我喜欢");
    expect(likedHtml).not.toContain("我喜欢来源");
    expect(likedHtml).not.toContain("网易云我喜欢");
    expect(likedHtml).not.toContain("QQ 音乐");
  });
});
