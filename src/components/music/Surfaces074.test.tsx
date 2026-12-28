import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { tracks } from "@/data/music";
import { localDateKey } from "@/lib/dailyActivity";
import { defaultKeyboardShortcuts, shortcutDefinitions } from "@/lib/keyboardShortcuts";
import { HomeSurface } from "./HomeDashboard";
import { ArtistsSurface } from "./DiscoverySurfaces";
import { FloatingNav } from "./FloatingNav";
import { ExploreSurface } from "./ExploreSurface";
import { HistorySurface } from "./HomeSurfaces";
import { BilibiliLogo, NeteaseLogo, QqLogo, SourceBadge } from "./SourceLogos";
import { CollectionSurface, StatsSurface } from "./CollectionSurfaces";
import { EqualizerPanel } from "./EqualizerPanel";
import { PlayerSidePanel } from "./PlayerSidePanels";
import { CopyableTrackText } from "./shared";
import { SettingsPanel } from "./SettingsPanels";
import { PlayerSurface } from "./PlayerViews";

describe("Aria v0.7.4 surfaces and polish", () => {
  it("uses 年度声迹 with a compact two-month home preview and hides verbose log-note chrome on HomeDashboard", () => {
    const todayKey = localDateKey(new Date());
    const markup = renderToStaticMarkup(
      <HomeSurface
        activeTrack={tracks[0]}
        playHistory={[{ track: tracks[0], playedAt: Date.now(), count: 2 }]}
        dailyActivity={{ [todayKey]: { plays: 3, seconds: 660 } }}
        playing={false}
        onTogglePlay={vi.fn()}
        onPickTrack={vi.fn()}
        onOpenPlayer={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(markup).toContain("年度声迹");
    expect(markup).toContain("月 · 放大");
    expect(markup).toContain("近两月 3 次播放");
    // Exactly two calendar months. The legend lives in the expanded dialog.
    const cellCount = (markup.match(/home-heatmap-cell(?=[" ])/g) ?? []).length;
    expect(cellCount).toBeGreaterThanOrEqual(59);
    expect(cellCount).toBeLessThanOrEqual(62);
    expect(markup).not.toContain("var(--home-heatmap-cell)");
    expect(markup).toContain("minmax(0, 1fr)");
    expect(markup).not.toContain("按每日聆听日志统计");
    expect(markup).not.toContain("home-today-note");
    expect(markup).not.toContain("聆听绿格子");
    expect(markup).not.toContain("home-heatmap-expand");
    expect(markup).not.toContain("home-today-icon");
  });

  it("keeps the original floating navigation icons, wave paths and timing", () => {
    const markup = renderToStaticMarkup(
      <FloatingNav
        activeView="artists"
        open
        onOpenChange={vi.fn()}
        onRequestClose={vi.fn()}
        onPick={vi.fn()}
      />,
    );

    expect(markup).not.toContain("floating-nav-artists-badge");
    expect(markup).toContain('aria-label="歌手"');
    expect(markup).toContain('aria-controls="floating-nav-nodes"');
    expect(markup).toContain('data-aria-icon="nav-orb"');
    expect(markup).toContain('data-aria-icon="nav-player"');
    expect(markup).toContain('data-aria-icon="nav-artists"');
    expect(markup.match(/class="nav-wave-base"/g)).toHaveLength(7);
    expect(markup.match(/class="nav-wave-flow"/g)).toHaveLength(7);
    expect(markup).toContain("M 42 428 C ");
    expect(markup).toContain("transition-delay:114ms");
    expect(markup).toContain("animation-delay:540ms");
    expect(markup).toContain('aria-current="page"');
    expect(markup).not.toContain("more-pages");
  });

  it("keeps closed shortcuts out of tab order and stops their flow animation", () => {
    const markup = renderToStaticMarkup(
      <FloatingNav activeView="home" open={false} visibleIds={["player", "artists", "stats"]}
        onOpenChange={vi.fn()} onRequestClose={vi.fn()} onPick={vi.fn()} />,
    );
    expect(markup).toContain('aria-expanded="false"');
    expect(markup.match(/tabIndex="-1"/gi)).toHaveLength(3);
    expect(markup).not.toContain("nav-wave-flow");
    expect(markup).not.toContain('aria-label="每日推荐"');
    expect(markup).toContain("120 252");
    expect(markup).toContain("120 364");
  });

  it("renders the redesigned ExploreSurface without 节拍电台 / BPM controls", () => {
    const markup = renderToStaticMarkup(
      <ExploreSurface
        styleGroups={[{ id: "g1", name: "流行", styles: [{ id: "s1", name: "Synthpop" }] }]}
        selectedStyle={{ id: "s1", name: "Synthpop", description: "合成器流行" }}
        tracks={tracks.slice(0, 2)}
        activeTab="discover"
        selectedStyleId="s1"
        stylesLoading={false}
        loading={false}
        loadingMore={false}
        styleError={null}
        discovery={{
          hotSearches: ["City Pop", "Yoasobi"],
          rankings: [{ id: "1", name: "热歌榜", coverUrl: null, coverColor: "#7c5ce6", trackCount: 50, subscribed: false, owned: false, description: "每日热歌", source: "netease" }],
          playlists: [{ id: "2", name: "午夜霓虹", coverUrl: null, coverColor: "#ec4899", trackCount: 25, subscribed: false, owned: false, description: "夜色清单", source: "netease" }],
        }}
        discoveryLoading={false}
        discoveryError={null}
        sort="hot"
        onSelectStyle={vi.fn()}
        onRetryStyles={vi.fn()}
        onSortChange={vi.fn()}
        onLoadMore={vi.fn()}
        onLoadDiscovery={vi.fn()}
        onRetryDiscovery={vi.fn()}
        onSearchHot={vi.fn()}
        onOpenPlaylist={vi.fn()}
        onPickTrack={vi.fn()}
        onTabChange={vi.fn()}
      />,
    );

    expect(markup).toContain("探索发现");
    expect(markup).toContain("榜单与精选");
    expect(markup).toContain("曲风漫游");
    expect(markup).toContain("热歌榜");
    expect(markup).toContain("午夜霓虹");
    expect(markup).toContain("aria-page-shell");
    expect(markup).not.toContain("EXPLORE ·");
    expect(markup).not.toContain("节拍电台");
    expect(markup).not.toContain("BPM");
  });

  it("renders the redesigned HistorySurface with color-coded source badges and audio bitrate", () => {
    const entries = [
      {
        track: { ...tracks[0], source: "netease" as const, quality: "FLAC" as const, bitrate: 980_000, sampleRate: 44_100 },
        playedAt: Date.now(),
        count: 3,
      },
      {
        track: { ...tracks[0], id: "qq:mid1", source: "qq" as const, quality: "Hi-Res" as const, bitrate: 1_850_000, sampleRate: 96_000 },
        playedAt: Date.now() - 60_000,
        count: 1,
      },
      {
        track: { ...tracks[0], id: "bilibili:BV1xx411c7mD", source: "bilibili" as const, quality: "320K" as const, bitrate: 192_000, sampleRate: 48_000 },
        playedAt: Date.now() - 120_000,
        count: 2,
      },
    ];
    const markup = renderToStaticMarkup(
      <HistorySurface history={entries} activeTrackId={entries[0].track.id} playing onPickTrack={vi.fn()} />,
    );

    expect(markup).toContain("history-surface");
    expect(markup).toContain("aria-page-shell");
    expect(markup).not.toContain("LISTENING JOURNAL");
    expect(markup).toContain("source-badge-netease");
    expect(markup).toContain("source-badge-qq");
    expect(markup).toContain("source-badge-bilibili");
    expect(markup).toContain("980k");
    expect(markup).toContain("1850k");
    expect(markup).toContain("192k");

    // When many sources exist in play history, fold overflow sources into "更多 +N"
    // and omit 0-count sources that have no history records.
    const manyEntries = [
      ...entries,
      { track: { ...tracks[0], id: "local:1", source: "local" as const }, playedAt: Date.now() - 180_000, count: 1 },
      { track: { ...tracks[0], id: "youtube:abc", source: "youtube" as const }, playedAt: Date.now() - 240_000, count: 1 },
      { track: { ...tracks[0], id: "subsonic:inst:1", source: "subsonic" as const }, playedAt: Date.now() - 300_000, count: 1 },
      { track: { ...tracks[0], id: "plugin:p1:1", source: "plugin:p1" as const }, playedAt: Date.now() - 360_000, count: 1 },
      { track: { ...tracks[0], id: "plugin:p2:1", source: "plugin:p2" as const }, playedAt: Date.now() - 420_000, count: 1 },
    ];
    const overflowMarkup = renderToStaticMarkup(
      <HistorySurface
        history={manyEntries}
        availableSources={new Set(["netease", "qq", "bilibili", "youtube", "plugin:p1", "plugin:p2", "plugin:empty"])}
        sourceLabels={{ "plugin:p1": "音源一", "plugin:p2": "音源二", "plugin:empty": "空音源" }}
        onPickTrack={vi.fn()}
      />,
    );
    expect(overflowMarkup).toContain("更多 +3");
    expect(overflowMarkup).not.toContain("空音源");
  });

  it("renders distinct color-coded SourceBadges and suppresses buggy Bilibili CC banners", () => {
    const badges = renderToStaticMarkup(
      <div>
        <SourceBadge source="local" compact />
        <SourceBadge source="netease" compact />
        <SourceBadge source="qq" compact />
        <SourceBadge source="bilibili" compact />
        <SourceBadge source="cloud" compact />
      </div>,
    );
    expect(badges).toContain("source-badge-local");
    expect(badges).toContain("source-badge-netease");
    expect(badges).toContain("source-badge-qq");
    expect(badges).toContain("source-badge-bilibili");
    expect(badges).toContain("source-badge-cloud");

    const biliPanel = renderToStaticMarkup(
      <PlayerSidePanel
        mode="lyrics"
        onModeChange={vi.fn()}
        track={{ ...tracks[0], id: "bilibili:BV1test", source: "bilibili", lyricStatus: "missing", lyrics: [] }}
        palette={{ primary: "#7c5ce6", secondary: "#e06c9f" }}
        lyricDisplayMode="bilingual"
        tracks={[]}
        activeTrackId="bilibili:BV1test"
        onPickTrack={vi.fn()}
        onSeek={vi.fn()}
      />,
    );
    expect(biliPanel).toContain("B站曲目默认不加载歌词");
    expect(biliPanel).not.toContain("CC 字幕");
  });

  it("renders official vector paths for NetEase, QQ Music, and Bilibili logos", () => {
    const logos = renderToStaticMarkup(
      <div>
        <NeteaseLogo />
        <QqLogo />
        <BilibiliLogo />
      </div>,
    );
    expect(logos).toContain("#E60026");
    expect(logos).toContain("#FDCD18");
    expect(logos).toContain("#0DAF52");
    expect(logos).toContain("#00AEEC");
  });

  it("renders redesigned StatsSurface insights and scientific HiFi EqualizerPanel", () => {
    const stats = renderToStaticMarkup(
      <StatsSurface
        tracks={tracks}
        playCounts={{ [tracks[0].id]: 4 }}
        playHistory={[{ track: tracks[0], playedAt: Date.now(), count: 4 }]}
        activeTrackId={tracks[0].id}
        playing
        onPickTrack={vi.fn()}
      />,
    );
    expect(stats).toContain("听歌洞察");
    expect(stats).toContain("24 小时听歌节律");
    expect(stats).toContain("多音源聆听版图");
    expect(stats).toContain("单曲循环榜");

    const eq = renderToStaticMarkup(
      <EqualizerPanel
        enabled
        bands={[3, 2, 0, 0, 1, 2, 1, 0, 1, 2]}
        preset="harman"
        customPresets={[]}
        onEnabledChange={vi.fn()}
        onBandsChange={vi.fn()}
        onPresetChange={vi.fn()}
        onSavePreset={() => true}
        onDeletePreset={vi.fn()}
        onImportPresets={vi.fn()}
      />,
    );
    expect(eq).toContain("IIR Biquad Peaking");
    expect(eq).toContain("防削波余量");
    expect(eq).toContain("哈曼目标");
    expect(eq).toContain("处理激活");
  });

  it("marks single-line titles for slow marquee scrolling unless explicitly disabled or non-title", () => {
    const titleMarkup = renderToStaticMarkup(
      <CopyableTrackText track={tracks[0]} field="title">
        <span>{tracks[0].title}</span>
      </CopyableTrackText>,
    );
    expect(titleMarkup).toContain("aria-slow-marquee");

    const disabledMarqueeMarkup = renderToStaticMarkup(
      <CopyableTrackText track={tracks[0]} field="title" marquee={false}>
        <span>{tracks[0].title}</span>
      </CopyableTrackText>,
    );
    expect(disabledMarqueeMarkup).not.toContain("aria-slow-marquee");

    const artistMarkup = renderToStaticMarkup(
      <CopyableTrackText track={tracks[0]} field="artist">
        <span>{tracks[0].artist}</span>
      </CopyableTrackText>,
    );
    expect(artistMarkup).not.toContain("aria-slow-marquee");
  });

  it("renders redesigned SettingsPanel with category tabs, preserved HiFi/臻品 chain, and all 10 shortcuts", () => {
    const settingsMarkup = renderToStaticMarkup(
      <SettingsPanel
        backgroundEnabled={false}
        onBackgroundEnabledChange={vi.fn()}
        neteaseAccount={null}
        libraryMeta={{ roots: [], updatedAt: null }}
        libraryAutoScanEnabled
        libraryWatchState={null}
        onAddLibraryFolder={vi.fn()}
        onRemoveLibraryRoot={vi.fn()}
        onToggleLibraryAutoScan={vi.fn()}
        trackCount={12}
        likedCount={4}
        lyricProgress={75}
        volume={68}
        onVolumeChange={vi.fn()}
        audioOutputDevices={[{ id: "default", label: "系统默认输出" }]}
        onRefreshAudioOutputDevices={vi.fn()}
        selectedSinkId="default"
        onSelectedSinkIdChange={vi.fn()}
        hifiEnabled
        onHifiEnabledChange={vi.fn()}
        masterQualityEnabled
        onMasterQualityEnabledChange={vi.fn()}
        gaplessEnabled
        onGaplessEnabledChange={vi.fn()}
        normalizationEnabled={false}
        onNormalizationEnabledChange={vi.fn()}
        normalizationError={null}
        nativeAudioSupported={false}
        nativeAudioState={null}
        audioOutputMode="system"
        onAudioOutputModeChange={vi.fn()}
        exclusiveMode={false}
        keyboardShortcuts={defaultKeyboardShortcuts}
        onKeyboardShortcutsChange={vi.fn()}
        theme="light"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(settingsMarkup).not.toContain(">全部</button>");
    expect(settingsMarkup.match(/role="tabpanel"/g)).toHaveLength(7);
    expect(settingsMarkup).toContain('id="settings-output" role="tabpanel" class="settings-section" hidden=""');
    expect(settingsMarkup).toContain("音频与音质");
    expect(settingsMarkup).toContain("播放源与账号");
    expect(settingsMarkup).toContain(">快捷键</button>");
    expect(settingsMarkup).toContain(">曲库</button>");
    expect(settingsMarkup).toContain("系统与外观");
    expect(settingsMarkup).toContain("HiFi 优先");
    expect(settingsMarkup).toContain("臻品增强");
    expect(settingsMarkup).toContain("臻品母带 24bit/192kHz");
    expect(settingsMarkup).toContain("Hi-Res");
    expect(settingsMarkup).toContain("无损 FLAC");
    expect(settingsMarkup).toContain("320K");
    expect(settingsMarkup).toContain('aria-label="切换音量标准化"');
    expect(settingsMarkup).toContain('aria-label="返回上一页"');
    expect(settingsMarkup).toContain('aria-label="刷新播放设备"');
    expect(settingsMarkup).toContain("刷新设备");
    expect(settingsMarkup).toContain("应用内快捷键");
    expect(settingsMarkup).not.toContain("settings-rail");
    expect(settingsMarkup).not.toContain("已同步「我喜欢」、歌单、每日推荐与云盘");
    expect(settingsMarkup).not.toContain("可同步「我喜欢」、歌单与每日推荐");
    expect(settingsMarkup).not.toContain("已同步「Aria」收藏夹与账号收藏列表");
    expect(settingsMarkup).not.toContain("网络环境补偿");
    expect(settingsMarkup).not.toContain("窗口扫码登录");
    for (const def of shortcutDefinitions) {
      expect(settingsMarkup).toContain(def.label);
    }
  });

  it("renders unified 6-tier quality strip on PlayerSurface with unavailable YouTube/Bilibili tiers as empty slots", () => {
    const baseProps = {
      palette: {
        primary: "#7c5ce6",
        secondary: "#9db2ff",
        tint: "rgba(124,92,230,0.12)",
        glow: "rgba(124,92,230,0.22)",
        ink: "#17171b",
      },
      playing: false,
      visualizerPlaying: false,
      visualizerActive: false,
      shuffleEnabled: false,
      repeatMode: "all" as const,
      onTogglePlay: vi.fn(),
      onToggleShuffle: vi.fn(),
      onCycleRepeatMode: vi.fn(),
      onNext: vi.fn(),
      onPrevious: vi.fn(),
      onOpenImmersive: vi.fn(),
      videoMode: false,
      onToggleVideoMode: vi.fn(),
      videoActive: false,
      videoControlRef: { current: null },
      onVideoDuration: vi.fn(),
      onVideoEnded: vi.fn(),
      onVideoError: vi.fn(),
      equalizerEnabled: false,
      onOpenEqualizer: vi.fn(),
      onReplaceLocalArtwork: vi.fn(async () => undefined),
      liked: false,
      onToggleLike: vi.fn(),
      volume: 70,
      onVolumeChange: vi.fn(),
      qualityLevel: "hires" as const,
      onQualityLevelChange: vi.fn(),
      hifiEnabled: true,
      masterQualityEnabled: false,
      onMasterQualityEnabledChange: vi.fn(),
      exclusiveMode: false,
      durationSeconds: 180,
      analyserRef: { current: null },
      visualizerMode: "system" as const,
      lyricDisplayMode: "original" as const,
      onLyricDisplayModeChange: vi.fn(),
      onSeek: vi.fn(),
    };

    const ytMarkup = renderToStaticMarkup(
      <PlayerSurface
        {...baseProps}
        activeTrack={{
          ...tracks[0],
          id: "youtube:dQw4w9WgXcQ",
          providerId: "dQw4w9WgXcQ",
          source: "youtube",
          availableLevels: ["standard"],
          currentLevel: "standard",
        }}
      />,
    );
    const ytQualitySection = ytMarkup.slice(ytMarkup.indexOf("player-quality-group"));
    expect((ytQualitySection.match(/player-quality-option/g) ?? []).length).toBe(6);
    expect((ytQualitySection.match(/is-empty-slot/g) ?? []).length).toBe(5);
    expect(ytQualitySection).toContain(">标准</button>");
    expect(ytQualitySection).toContain(">臻品</button>");

    const biliMarkup = renderToStaticMarkup(
      <PlayerSurface
        {...baseProps}
        activeTrack={{
          ...tracks[0],
          id: "bilibili:BV1xx411c7mD",
          providerId: "BV1xx411c7mD",
          source: "bilibili",
          availableLevels: ["standard", "exhigh"],
          currentLevel: "exhigh",
        }}
      />,
    );
    const biliQualitySection = biliMarkup.slice(biliMarkup.indexOf("player-quality-group"));
    expect((biliQualitySection.match(/player-quality-option/g) ?? []).length).toBe(6);
    expect((biliQualitySection.match(/is-empty-slot/g) ?? []).length).toBe(4);
  });

  it("supports YouTube Music in CollectionSurface recommendations and ExploreSurface discovery", () => {
    const collectionMarkup = renderToStaticMarkup(
      <CollectionSurface
        title="YouTube 每日推荐"
        subtitle="YouTube Music 精选动态推荐"
        icon={<span />}
        tracks={tracks.slice(0, 1)}
        onPickTrack={vi.fn()}
        sourceToggle={{ value: "youtube", onChange: vi.fn() }}
      />,
    );
    expect(collectionMarkup).toContain('aria-label="推荐来源"');
    expect(collectionMarkup).toContain("YouTube 每日推荐");

    const exploreMarkup = renderToStaticMarkup(
      <ExploreSurface
        styleGroups={[]}
        selectedStyle={null}
        tracks={[]}
        activeTab="discover"
        selectedStyleId={null}
        stylesLoading={false}
        loading={false}
        loadingMore={false}
        styleError={null}
        discovery={null}
        discoveryLoading={false}
        discoveryError={null}
        sort="hot"
        onSelectStyle={vi.fn()}
        onRetryStyles={vi.fn()}
        onSortChange={vi.fn()}
        onLoadDiscovery={vi.fn()}
        onRetryDiscovery={vi.fn()}
        onSearchHot={vi.fn()}
        onOpenPlaylist={vi.fn()}
        onPickTrack={vi.fn()}
        onTabChange={vi.fn()}
        exploreSource="youtube"
        onExploreSourceChange={vi.fn()}
        youtubeDiscovery={{
          quickPicks: tracks.slice(0, 1),
          trendingTracks: tracks.slice(0, 1),
          charts: [
            {
              id: "PLchart1",
              name: "日本热门榜单",
              source: "youtube",
              trackCount: 0,
              subscribed: false,
              coverColor: "#FF0033",
            },
          ],
          playlists: [],
          moods: [{ id: "m1", name: "ACG 动漫", query: "ACG 动漫 音乐" }],
        }}
      />,
    );
    expect(exploreMarkup).toContain('aria-label="探索来源"');
    expect(exploreMarkup).toContain("为你推荐 · 快捷精选");
    expect(exploreMarkup).toContain("心情与流派");
    expect(exploreMarkup).toContain("YouTube Charts 官方榜单");
    expect(exploreMarkup).toContain("日本热门榜单");
  });

  it("renders ArtistsSurface detail tracks across all sources without hiding non-NetEase tracks", () => {
    const baseTrack = tracks[0];
    const multiSourceTracks = [
      { ...baseTrack, id: "local:1", source: "local" as const, title: "本地星辰" },
      { ...baseTrack, id: "netease:1", source: "netease" as const, title: "网易云海" },
      { ...baseTrack, id: "qq:1", source: "qq" as const, title: "QQ月光" },
      { ...baseTrack, id: "cloud:1", source: "cloud" as const, title: "云盘晚风" },
      { ...baseTrack, id: "subsonic:1", source: "subsonic" as const, title: "私有云回响" },
      { ...baseTrack, id: "bilibili:1", source: "bilibili" as const, title: "B站现场" },
      { ...baseTrack, id: "youtube:1", source: "youtube" as const, title: "YouTube现场" },
    ];
    const artist = {
      id: "artist:multi",
      name: baseTrack.artist,
      source: "mixed" as const,
      sources: ["local", "netease", "qq", "cloud", "privateCloud", "bilibili", "youtube"] as const,
      trackCount: multiSourceTracks.length,
    };
    const markup = renderToStaticMarkup(
      <ArtistsSurface
        artists={[{ ...artist, sources: [...artist.sources] }]}
        selectedArtist={{ ...artist, sources: [...artist.sources] }}
        tracks={multiSourceTracks}
        libraryOnly
        artistAvatarCache={{}}
        onPickArtist={vi.fn()}
        onBack={vi.fn()}
        onPickTrack={vi.fn()}
      />,
    );
    expect(markup).toContain("本地星辰");
    expect(markup).toContain("网易云海");
    expect(markup).toContain("QQ月光");
    expect(markup).toContain("云盘晚风");
    expect(markup).toContain("私有云回响");
    expect(markup).toContain("B站现场");
    expect(markup).toContain("YouTube现场");
    expect(markup).toContain("私有云");
    expect(markup).toContain("B站");
    expect(markup).toContain("YouTube");
  });
});
