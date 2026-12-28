import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Globe,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  pluginsApi,
  type UiCatalogCategory,
  type UiCatalogPlugin,
  type UiCommunityScriptPreview,
  type UiCommunityShowcasePlugin,
  type UiCommunitySubscription,
  type UiSubscriptionPluginItem,
} from "@/lib/pluginsApi";
import { cn } from "@/lib/utils";
import { PluginCenterPanel } from "./PluginCenterPanel";
import { PluginDomainGlyph } from "./PluginStoreIcon";
import { PluginWorkbench } from "./PluginWorkbench";
import { communityMethods } from "../../../packages/plugin-sdk/community";
import "./plugin-center.css";

export type MarketplaceTab = "discover" | "installed" | "community" | "studio" | "docs";

export type PluginMarketplaceViewProps = {
  onBack?: () => void;
  onPluginsChanged?: () => void;
  onTrySearch?: (query: string) => void;
  initialTab?: MarketplaceTab;
  initialCatalog?: UiCatalogPlugin[];
  initialSubscriptions?: UiCommunitySubscription[];
  initialShowcase?: UiCommunityShowcasePlugin[];
  initialPureCoreMode?: boolean;
};

const CATEGORY_FILTERS: Array<{ id: "all" | UiCatalogCategory; label: string }> = [
  { id: "all", label: "全部" },
  { id: "source", label: "音源" },
  { id: "theme", label: "界面美化" },
  { id: "lyrics", label: "歌词" },
  { id: "integration", label: "集成" },
];

function formatBytesLabel(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-black/[0.055] px-1 py-0.5 font-mono text-[11px] text-[var(--text-primary)] dark:bg-white/[0.09]">
      {children}
    </code>
  );
}

export function PluginMarketplaceView({
  onBack,
  onPluginsChanged,
  onTrySearch,
  initialTab = "discover",
  initialCatalog,
  initialSubscriptions,
  initialShowcase,
  initialPureCoreMode = false,
}: PluginMarketplaceViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const [studioMounted, setStudioMounted] = useState(initialTab === "studio");
  const [activeTab, setActiveTab] = useState<MarketplaceTab>(initialTab);
  const [catalog, setCatalog] = useState<UiCatalogPlugin[]>(initialCatalog ?? []);
  const [pureCoreMode, setPureCoreMode] = useState(initialPureCoreMode);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(initialCatalog === undefined);
  const [categoryFilter, setCategoryFilter] = useState<"all" | UiCatalogCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [pendingExpansion, setPendingExpansion] = useState<{
    pluginId: string;
    name: string;
    message: string;
    addedPermissions: string[];
  } | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [communityCount, setCommunityCount] = useState(0);
  const [installedPackageCount, setInstalledPackageCount] = useState<number | null>(null);
  const [focusConfigPluginId, setFocusConfigPluginId] = useState<string | null>(null);

  const switchTab = useCallback(
    (nextTab: MarketplaceTab, opts?: { focusConfigId?: string | null }) => {
      setBannerNotice(null);
      setBannerError(null);
      setFocusConfigPluginId(opts?.focusConfigId ?? null);
      if (nextTab === "studio") setStudioMounted(true);
      setActiveTab(nextTab);
      pageRef.current?.scrollTo({ top: 0 });
    },
    [],
  );

  // Third-party showcase & subscriptions state
  const [showcase, setShowcase] = useState<UiCommunityShowcasePlugin[]>(initialShowcase ?? []);
  const [loadingShowcase, setLoadingShowcase] = useState(false);
  const [expandedShowcaseSourceId, setExpandedShowcaseSourceId] = useState<string | null>(null);
  const [pendingShowcaseConfirm, setPendingShowcaseConfirm] = useState<{
    item: UiCommunityShowcasePlugin;
    hostsInput: string;
  } | null>(null);
  const [docSection, setDocSection] = useState<"native" | "theme" | "musicfree" | "lx" | "feed">("native");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const subRequestSeqRef = useRef(0);
  const loadedSubIdRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  // Community subscription state
  const [subscriptions, setSubscriptions] = useState<UiCommunitySubscription[]>(
    initialSubscriptions ?? [],
  );
  const [selectedSubId, setSelectedSubId] = useState<string | null>(
    initialSubscriptions?.[0]?.id ?? null,
  );
  const [subPlugins, setSubPlugins] = useState<UiSubscriptionPluginItem[]>([]);
  const [loadingSub, setLoadingSub] = useState(false);
  const [subUrlInput, setSubUrlInput] = useState("");
  const [subNameInput, setSubNameInput] = useState("");
  const [pendingScriptConfirm, setPendingScriptConfirm] = useState<{
    item: UiSubscriptionPluginItem;
    preview: UiCommunityScriptPreview;
    hostsInput: string;
  } | null>(null);

  const loadCatalog = useCallback(async (forceRefresh = false) => {
    setLoadingCatalog(true);
    setBannerError(null);
    try {
      const res = await pluginsApi.getCatalog(forceRefresh);
      setCatalog(res.plugins);
      setPureCoreMode(Boolean(res.pureCoreMode));
      setCatalogError(res.remoteError);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "无法读取插件目录");
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const loadSubscriptions = useCallback(async () => {
    try {
      const res = await pluginsApi.listSubscriptions();
      setSubscriptions(res.subscriptions);
      setSelectedSubId((prev) =>
        prev && res.subscriptions.some((s) => s.id === prev)
          ? prev
          : res.subscriptions[0]?.id ?? null,
      );
    } catch {
      // Ignore transient errors on initial load.
    }
  }, []);

  const loadSubscriptionPlugins = useCallback(async (subId: string, refresh = false) => {
    const seq = ++subRequestSeqRef.current;
    setLoadingSub(true);
    setBannerError(null);
    try {
      const res = await pluginsApi.getSubscriptionPlugins(subId, refresh);
      if (subRequestSeqRef.current !== seq) return;
      loadedSubIdRef.current = subId;
      setSubPlugins(res.plugins);
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === subId ? res.subscription : s)),
      );
    } catch (err) {
      if (subRequestSeqRef.current !== seq) return;
      setBannerError(err instanceof Error ? err.message : "无法读取订阅源脚本");
    } finally {
      if (subRequestSeqRef.current === seq) {
        setLoadingSub(false);
      }
    }
  }, []);

  const loadShowcase = useCallback(async () => {
    setLoadingShowcase(true);
    try {
      const [showcaseRes, scriptsRes, pkgRes] = await Promise.all([
        pluginsApi.listCommunityShowcase(),
        pluginsApi.listCommunityScripts().catch(() => ({ scripts: [] })),
        pluginsApi.list().catch(() => null),
      ]);
      setShowcase(showcaseRes.plugins);
      setCommunityCount(scriptsRes.scripts.length);
      if (pkgRes) {
        setInstalledPackageCount(pkgRes.plugins.length);
      }
    } catch {
      // Non-fatal if showcase fails transiently.
    } finally {
      setLoadingShowcase(false);
    }
  }, []);

  useEffect(() => {
    if (initialCatalog === undefined) {
      void loadCatalog(false);
    }
  }, [initialCatalog, loadCatalog]);

  useEffect(() => {
    if (initialSubscriptions === undefined) {
      void loadSubscriptions();
    }
  }, [initialSubscriptions, loadSubscriptions]);

  useEffect(() => {
    if (initialShowcase === undefined) {
      void loadShowcase();
    }
  }, [initialShowcase, loadShowcase]);

  useEffect(() => {
    if (selectedSubId && activeTab === "community" && loadedSubIdRef.current !== selectedSubId) {
      void loadSubscriptionPlugins(selectedSubId, false);
    }
  }, [selectedSubId, activeTab, loadSubscriptionPlugins]);

  const installedCount = useMemo(
    () => (installedPackageCount ?? catalog.filter((p) => Boolean(p.installedVersion)).length) + communityCount,
    [catalog, communityCount, installedPackageCount],
  );
  const updateCount = useMemo(
    () => catalog.filter((p) => p.hasUpdate).length,
    [catalog],
  );

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (!q) return true;
      const hay = `${item.name} ${item.id} ${item.tagline} ${item.description} ${item.tags.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalog, categoryFilter, searchQuery]);

  const groupedSections = useMemo(() => {
    if (categoryFilter !== "all" || searchQuery.trim()) {
      return [{ key: "filtered", title: null as string | null, items: filteredCatalog }];
    }
    const sources = filteredCatalog.filter((item) => item.category === "source");
    const themes = filteredCatalog.filter((item) => item.category === "theme");
    const extensions = filteredCatalog.filter((item) => item.category !== "source" && item.category !== "theme");
    const sections: Array<{ key: string; title: string | null; items: UiCatalogPlugin[] }> = [];
    if (sources.length) sections.push({ key: "sources", title: "音源", items: sources });
    if (themes.length) sections.push({ key: "themes", title: "界面美化", items: themes });
    if (extensions.length) sections.push({ key: "extensions", title: "歌词与同步", items: extensions });
    return sections;
  }, [categoryFilter, filteredCatalog, searchQuery]);

  async function handleCatalogInstall(
    item: UiCatalogPlugin,
    allowPermissionExpansion = false,
  ) {
    setInstallingId(item.id);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await pluginsApi.installFromCatalog(item.id, {
        allowPermissionExpansion,
      });
      if (!res.ok && res.kind === "permission_expansion") {
        setPendingExpansion({
          pluginId: item.id,
          name: item.name,
          message: res.message,
          addedPermissions: res.addedPermissions,
        });
        return;
      }
      if (res.ok) {
        setPendingExpansion(null);
        setBannerNotice(`已安装「${item.name}」v${res.plugin.currentVersion}`);
        setRefreshTick((t) => t + 1);
        await Promise.all([loadCatalog(false), loadShowcase()]);
        window.dispatchEvent(new Event("aria-sources-changed"));
        onPluginsChanged?.();
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `安装「${item.name}」失败`);
    } finally {
      setInstallingId(null);
    }
  }

  async function handleAddSubscription(e: React.FormEvent) {
    e.preventDefault();
    const url = subUrlInput.trim();
    if (!url) return;
    setLoadingSub(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await pluginsApi.addSubscription({
        url,
        name: subNameInput.trim() || undefined,
      });
      setSubUrlInput("");
      setSubNameInput("");
      setSubscriptions((prev) => [
        ...prev.filter((s) => s.id !== res.subscription.id),
        res.subscription,
      ]);
      setSelectedSubId(res.subscription.id);
      setSubPlugins(res.plugins);
      setBannerNotice(
        `已订阅「${res.subscription.name}」，共 ${res.plugins.length} 项脚本`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "添加订阅源失败");
    } finally {
      setLoadingSub(false);
    }
  }

  async function handlePrepareSubscriptionScript(item: UiSubscriptionPluginItem) {
    setInstallingId(item.url);
    setBannerError(null);
    try {
      const preview = await pluginsApi.previewCommunityScriptUrl(item.url);
      setPendingScriptConfirm({
        item,
        preview,
        hostsInput: preview.preview.detectedHosts.join(", "),
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `读取「${item.name}」失败`);
    } finally {
      setInstallingId(null);
    }
  }

  async function handleConfirmSubscriptionInstall() {
    if (!pendingScriptConfirm) return;
    const { item, preview, hostsInput } = pendingScriptConfirm;
    setInstallingId(item.url);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const allowedHosts = hostsInput
        .split(/[,\s]+/)
        .map((h) => h.trim())
        .filter(Boolean);
      const res = await pluginsApi.installCommunityScriptFromUrl({
        url: item.url,
        filename: preview.filename,
        allowedHosts,
        protocol: item.protocol ?? preview.preview.protocol,
      });
      setPendingScriptConfirm(null);
      setBannerNotice(`已导入社区脚本「${res.script.name}」`);
      setRefreshTick((t) => t + 1);
      if (selectedSubId) {
        await loadSubscriptionPlugins(selectedSubId, false);
      }
      window.dispatchEvent(new Event("aria-sources-changed"));
      onPluginsChanged?.();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `安装「${item.name}」失败`);
    } finally {
      setInstallingId(null);
    }
  }

  async function installShowcasePlugin(item: UiCommunityShowcasePlugin, allowedHosts?: string[]) {
    setInstallingId(item.id);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await pluginsApi.installCommunityShowcase(item.id, {
        ...(allowedHosts ? { allowedHosts } : {}),
      });
      setPendingShowcaseConfirm(null);
      if (res.plugin) {
        setBannerNotice(`已安装「${res.plugin.manifest.name}」v${res.plugin.currentVersion}，点击「调整排版与配色」即可定制`);
      } else if (res.script) {
        setBannerNotice(`已安装第三方示例「${res.script.name}」，可前往搜索试听并在「已安装」管理`);
      }
      setRefreshTick((t) => t + 1);
      await Promise.all([loadShowcase(), loadCatalog(false)]);
      window.dispatchEvent(new Event("aria-sources-changed"));
      onPluginsChanged?.();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `安装「${item.name}」失败`);
    } finally {
      setInstallingId(null);
    }
  }

  async function handleConfirmShowcaseInstall() {
    if (!pendingShowcaseConfirm) return;
    const { item, hostsInput } = pendingShowcaseConfirm;
    const allowedHosts = hostsInput
      .split(/[,\s]+/)
      .map((h) => h.trim())
      .filter(Boolean);
    await installShowcasePlugin(item, allowedHosts);
  }

  function handleCopySnippet(key: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopiedKey(key);
          if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            setCopiedKey((prev) => (prev === key ? null : prev));
          }, 1800);
        })
        .catch(() => {
          setBannerError("无法访问剪贴板，请手动复制。");
        });
    }
  }

  function handleSubPluginsChanged() {
    setBannerNotice(null);
    setBannerError(null);
    void loadCatalog(false);
    void loadShowcase();
    // PluginCenterPanel already dispatched the source change.
    onPluginsChanged?.();
  }

  function renderPluginRow(item: UiCatalogPlugin) {
    const isInstalled = Boolean(item.installedVersion);
    const isBuiltinActive = !pureCoreMode && Boolean(item.builtinEquivalent) && !isInstalled;
    const isBusy = installingId === item.id;
    const isExpanded = expandedId === item.id;

    return (
      <div
        key={item.id}
        className="aria-plugin-row aria-plugin-row-expandable catalog-item" data-expanded={isExpanded}
      >
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={() => setExpandedId((prev) => (prev === item.id ? null : item.id))}
            className="catalog-identity flex min-w-0 flex-1 items-center gap-3.5 text-left" aria-expanded={isExpanded}
          >
            <span className="plugin-emblem"><PluginDomainGlyph iconKey={item.iconKey} className="size-10 shrink-0" /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-base font-semibold text-[var(--text-primary)]">
                  {item.name}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                  v{item.version}
                </span>
                {updateCount > 0 && item.hasUpdate ? (
                  <span className="shrink-0 text-[11px] font-medium text-[var(--aria-accent)]">
                    可更新
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {item.tagline}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {item.hasUpdate ? (
              <button
                type="button"
                disabled={isBusy || !item.canInstall}
                onClick={() => void handleCatalogInstall(item)}
                className="h-8 rounded-full bg-[var(--text-primary)] px-3.5 text-xs font-medium text-[var(--page)] transition hover:opacity-90 active:scale-[0.97] disabled:opacity-45"
              >
                {isBusy ? "更新中…" : "更新"}
              </button>
            ) : isInstalled ? (
              <button
                type="button"
                onClick={() =>
                  switchTab("installed", {
                    focusConfigId: item.category === "theme" ? item.id : null,
                  })
                }
                className="h-8 rounded-full bg-emerald-500/12 px-3.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/18 active:scale-[0.97] dark:text-emerald-300"
              >
                {item.category === "theme" ? "调整配色" : "已安装"}
              </button>
            ) : isBuiltinActive ? (
              <button
                type="button"
                onClick={() => setExpandedId((prev) => (prev === item.id ? null : item.id))}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-black/[0.05] px-3 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-black/[0.09] hover:text-[var(--text-primary)] active:scale-[0.97] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
              >
                <span>已内置</span>
                <ChevronDown
                  className={cn(
                    "size-3 transition-transform duration-150",
                    isExpanded && "rotate-180",
                  )}
                />
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy || !item.canInstall}
                onClick={() => void handleCatalogInstall(item)}
                className="h-8 rounded-full bg-black/[0.07] px-3.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-black/[0.12] active:scale-[0.97] disabled:opacity-45 dark:bg-white/[0.11] dark:hover:bg-white/[0.18]"
              >
                {isBusy ? "安装中…" : item.canInstall ? "获取" : "不可用"}
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="mt-3 space-y-2.5 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.08]">
            <p className="leading-5 text-[var(--text-secondary)]">{item.description}</p>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
              <span className="min-w-0 truncate">
                {item.changelog}
                {item.sizeBytes ? ` · ${formatBytesLabel(item.sizeBytes)}` : ""}
              </span>
              {!isInstalled && item.canInstall && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleCatalogInstall(item)}
                  className="shrink-0 rounded-full bg-black/[0.07] px-3 py-1 font-medium text-[var(--text-primary)] transition hover:bg-black/[0.12] active:scale-[0.97] disabled:opacity-45 dark:bg-white/[0.12] dark:hover:bg-white/[0.18]"
                >
                  {isBusy
                    ? "安装中…"
                    : isBuiltinActive
                      ? "安装独立插件（热更新版）"
                      : "立即安装"}
                </button>
              )}
            </div>
            <div className="catalog-permissions">
              <span>权限</span>
              {item.permissions.secrets && <span>独立密钥</span>}
              {item.permissions.playbackEvents && <span>播放事件</span>}
              {!item.permissions.network.length && !item.permissions.secrets && !item.permissions.playbackEvents &&
                <span>无需联网或播放记录</span>}
              {item.permissions.network.map((host) => (
                <span
                  key={host}
                  className="rounded-md bg-black/[0.05] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] dark:bg-white/[0.08]"
                >
                  {host}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={pageRef} className="aria-page-shell marketplace-page scrollbar-thin mx-auto flex h-full min-h-0 w-full max-w-[1500px] flex-col overflow-y-auto">
      <header className="aria-page-header mb-5 flex flex-wrap items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="返回"
              title="返回上一页"
              onClick={onBack}
            >
              <ArrowLeft className="size-4" />
            </Button>
          )}
          <div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                插件中心
              </h1>
              {updateCount > 0 ? (
                <span className="text-xs font-medium text-[var(--aria-accent)]">
                  {updateCount} 项可更新
                </span>
              ) : installedCount > 0 ? (
                <span className="text-xs text-[var(--text-secondary)]">
                  已装 {installedCount} 项
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="tablist"
            aria-label="插件中心分区"
            className="settings-segment inline-flex flex-wrap items-center gap-0.5 rounded-full p-1"
          >
            {([
              ["discover", "官方商城"],
              ["community", "第三方插件" + (showcase.length ? ` (${showcase.length})` : "")],
              ["installed", "已安装" + (installedCount ? ` (${installedCount})` : "")],
              ["studio", "开发工作台"],
              ["docs", "开发文档"],
            ] as const).map(([tab, label]) => (
              <button key={tab} type="button" role="tab" aria-selected={activeTab === tab}
                onClick={() => switchTab(tab)} className={cn("settings-segment-item", activeTab === tab && "is-active")}>
                {tab === "studio" && <Code2 className="size-4" />}
                {label}
              </button>
            ))}
          </div>

          <Button
            variant="ghost"
            size="icon"
            aria-label="刷新插件中心"
            title="刷新插件中心"
            disabled={loadingCatalog || loadingShowcase}
            onClick={() => {
              void loadCatalog(true);
              void loadShowcase();
              setRefreshTick((t) => t + 1);
              if (selectedSubId && activeTab === "community") {
                void loadSubscriptionPlugins(selectedSubId, true);
              }
            }}
          >
            <RefreshCw className={cn("size-4", (loadingCatalog || loadingShowcase) && "animate-spin")} />
          </Button>
        </div>
      </header>

      {/* Permission Expansion Confirmation */}
      {pendingExpansion && (
        <div
          role="alertdialog"
          aria-label="插件权限升级确认"
          className="mb-4 rounded-2xl bg-amber-500/12 p-4 text-xs text-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-semibold">
                {pendingExpansion.name} 请求新增权限
              </p>
              <p className="opacity-85">{pendingExpansion.message}</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {pendingExpansion.addedPermissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-md bg-black/8 px-2 py-0.5 font-mono text-[11px] dark:bg-white/10"
                  >
                    {perm}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  size="sm"
                  disabled={installingId === pendingExpansion.pluginId}
                  onClick={() => {
                    const target = catalog.find((p) => p.id === pendingExpansion.pluginId);
                    if (target) void handleCatalogInstall(target, true);
                  }}
                >
                  确认授权并升级
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => setPendingExpansion(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {bannerError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-200"
        >
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} aria-label="关闭提示">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {bannerNotice && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-200">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-3.5 shrink-0" />
            {bannerNotice}
          </span>
          <button type="button" onClick={() => setBannerNotice(null)} aria-label="关闭通知">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {studioMounted && (
        <div hidden={activeTab !== "studio"}>
          <PluginWorkbench onDocs={() => { setDocSection("musicfree"); switchTab("docs"); }}
            onInstall={() => switchTab("community")} onInstalled={() => {
              handleSubPluginsChanged();
              switchTab("installed");
              setBannerNotice("本地插件已安装。点击卡片上的「选择文件夹」即可导入。");
            }} />
        </div>
      )}

      {/* TAB 1: DISCOVER */}
      {activeTab === "discover" && (
        <div className="catalog-sections">
          <div className="catalog-toolbar">
            <div className="catalog-categories" role="group" aria-label="筛选插件">
              {CATEGORY_FILTERS.filter(
                (cat) => cat.id === "all" || catalog.some((item) => item.category === cat.id),
              ).map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(cat.id)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition active:scale-[0.97]",
                      active
                        ? "bg-[var(--text-primary)] text-[var(--page)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--canvas-wash)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--text-secondary)]" />
              <Input
                type="search"
                aria-label="搜索插件中心"
                placeholder="搜索官方扩展…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 rounded-full border-transparent bg-[var(--canvas-wash)] pl-8 text-xs"
              />
            </div>
          </div>

          {catalogError && (
            <p className="text-[11px] text-amber-600 dark:text-amber-300">
              远程目录暂不可用，已切换至本地内置目录
            </p>
          )}

          {groupedSections.length === 0 || filteredCatalog.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
              未找到匹配的插件
            </div>
          ) : (
            groupedSections.map((group) => (
              <section key={group.key} className="catalog-section">
                {group.title && (
                  <div className="flex items-baseline gap-2 px-1">
                    <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">
                      {group.title}
                    </h2>
                    <span className="text-[11px] tabular-nums text-[var(--text-secondary)] opacity-65">
                      {group.items.length}
                    </span>
                  </div>
                )}
                <div className="catalog-grid">
                  {group.items.map(renderPluginRow)}
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {/* TAB 2: INSTALLED */}
      {activeTab === "installed" && (
        <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
          <PluginCenterPanel
            section="all"
            embedded
            refreshTrigger={refreshTick}
            initialExpandedConfigId={focusConfigPluginId}
            onPluginsChanged={handleSubPluginsChanged}
          />
        </div>
      )}

      {/* TAB 3: THIRD-PARTY PLUGINS & SUBSCRIPTIONS */}
      {activeTab === "community" && (
          <div className="community-page space-y-6">
          {/* Section A: Working Third-Party Example Showcase */}
          <div className="space-y-3.5">
            <div className="community-intro">
              <div>
                <h2 className="text-lg font-semibold">
                  第三方示例扩展
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  内置可运行的音源与界面范例，可直接安装体验或查看源码参考。
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => switchTab("studio")}
              >
                <Code2 className="size-4" />
                使用开发模板
              </Button>
            </div>

            {pendingShowcaseConfirm && (
              <div
                role="alertdialog"
                aria-label="第三方示例域名授权确认"
                className="rounded-2xl bg-[var(--canvas-wash-strong)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      确认安装：{pendingShowcaseConfirm.item.name}
                    </p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      {pendingShowcaseConfirm.item.protocol === "lx" ? "LX 换源" : "MusicFree 音源"} · v{pendingShowcaseConfirm.item.version}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingShowcaseConfirm(null)}
                  >
                    取消
                  </Button>
                </div>
                <div className="mt-3 space-y-2">
                  <label className="block text-[11px] text-[var(--text-secondary)]">
                    允许访问的外网域名（仅放行以下白名单，本机与内网地址默认拦截）：
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="text"
                      aria-label="确认授权示例域名"
                      value={pendingShowcaseConfirm.hostsInput}
                      onChange={(e) =>
                        setPendingShowcaseConfirm((prev) =>
                          prev ? { ...prev, hostsInput: e.target.value } : null,
                        )
                      }
                      className="min-w-[16rem] flex-1"
                    />
                    <Button
                      size="sm"
                      disabled={installingId === pendingShowcaseConfirm.item.id}
                      onClick={() => void handleConfirmShowcaseInstall()}
                    >
                      确认授权并安装
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <div className="community-showcase">
              {showcase.map((item) => {
                const isBusy = installingId === item.id;
                const sourceOpen = expandedShowcaseSourceId === item.id;
                return (
                  <div
                    key={item.id}
                    className="aria-plugin-card flex flex-col justify-between rounded-2xl p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <PluginDomainGlyph iconKey={item.iconKey} className="size-10 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                {item.name}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                                v{item.version}
                              </span>
                              <span className="text-[11px] text-[var(--text-secondary)] opacity-75">
                                ·{" "}
                                {item.protocol === "aria-theme"
                                  ? "界面美化"
                                  : item.protocol === "lx"
                                    ? "LX 换源"
                                    : "MusicFree"}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                              {item.tagline}
                            </p>
                          </div>
                        </div>

                        {item.installed ? (
                          <button
                            type="button"
                            onClick={() =>
                              switchTab("installed", {
                                focusConfigId:
                                  item.kind === "aria-package"
                                    ? (item.installedPluginId ?? item.pluginId ?? null)
                                    : null,
                              })
                            }
                            className="h-8 shrink-0 rounded-full bg-emerald-500/12 px-3.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/18 dark:text-emerald-300"
                          >
                            已安装
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (item.kind === "aria-package" || item.detectedHosts.length === 0) {
                                void installShowcasePlugin(item);
                                return;
                              }
                              setPendingShowcaseConfirm({
                                item,
                                hostsInput: item.detectedHosts.join(", "),
                              });
                            }}
                            className="h-8 shrink-0 rounded-full bg-black/[0.07] px-3.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-black/[0.12] active:scale-[0.97] dark:bg-white/[0.11] dark:hover:bg-white/[0.18]"
                          >
                            {isBusy ? "安装中…" : "获取"}
                          </button>
                        )}
                      </div>

                      <p className="mt-2.5 line-clamp-2 text-xs leading-5 text-[var(--text-secondary)]">
                        {item.description}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-black/[0.045] px-2 py-0.5 text-[var(--text-secondary)] dark:bg-white/[0.08]"
                          >
                            {tag}
                          </span>
                        ))}
                        {item.detectedHosts.map((host) => (
                          <span
                            key={host}
                            className="rounded-md bg-black/[0.045] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] dark:bg-white/[0.08]"
                          >
                            <Globe className="mr-1 inline size-2.5" />
                            {host}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3 border-t border-black/[0.055] pt-2.5 dark:border-white/[0.08]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                          {item.filename} · by {item.author}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.installed && item.kind === "aria-package" && (
                            <Button
                              size="sm"
                              onClick={() =>
                                switchTab("installed", {
                                  focusConfigId: item.installedPluginId ?? item.pluginId ?? null,
                                })
                              }
                            >
                              调整排版与配色
                            </Button>
                          )}
                          {item.installed && item.protocol === "musicfree" && onTrySearch && (
                            <Button
                              size="sm"
                              onClick={() => onTrySearch(item.id.includes("radio") ? "dj" : "周杰伦")}
                            >
                              去搜索试听
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setExpandedShowcaseSourceId((prev) => (prev === item.id ? null : item.id))
                            }
                          >
                            <Code2 className="size-3.5" />
                            {sourceOpen ? "收起源码" : "查看源码"}
                          </Button>
                        </div>
                      </div>
                      {sourceOpen && (
                        <div className="mt-2.5 space-y-2">
                          <div className="flex justify-end">
                            <Button
                              size="sm"
                              variant="subtle"
                              onClick={() => handleCopySnippet(item.id, item.code)}
                            >
                              {copiedKey === item.id ? (
                                <Check className="size-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="size-3.5" />
                              )}
                              {copiedKey === item.id ? "已复制" : "复制代码"}
                            </Button>
                          </div>
                          <pre className="max-h-64 overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">
                            {item.code}
                          </pre>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section B: Subscriptions */}
          <div className="space-y-4 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                第三方社区订阅源
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                粘贴兼容的 JSON 订阅链接，按需确认外网域名后导入。
              </p>
            </div>

            <form
              onSubmit={(e) => void handleAddSubscription(e)}
              className="flex flex-wrap items-center gap-2"
            >
              <Input
                type="url"
                aria-label="社区订阅源 JSON URL"
                placeholder="输入订阅源 JSON URL（https://...）"
                value={subUrlInput}
                onChange={(e) => setSubUrlInput(e.target.value)}
                className="min-w-[16rem] flex-1 rounded-full border-transparent bg-[var(--canvas-wash)] text-xs"
              />
              <Input
                type="text"
                aria-label="订阅源名称（可选）"
                placeholder="备注名称（可选）"
                value={subNameInput}
                onChange={(e) => setSubNameInput(e.target.value)}
                className="w-40 rounded-full border-transparent bg-[var(--canvas-wash)] text-xs"
              />
              <Button type="submit" size="sm" disabled={loadingSub || !subUrlInput.trim()}>
                <Plus className="size-3.5" />
                添加订阅
              </Button>
            </form>

            {pendingScriptConfirm && (
              <div
                role="alertdialog"
                aria-label="社区脚本外网域名授权"
                className="rounded-2xl bg-[var(--canvas-wash-strong)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      确认安装社区脚本：{pendingScriptConfirm.preview.preview.name}
                    </p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      协议识别：
                      {pendingScriptConfirm.preview.preview.protocol === "lx"
                        ? "LX 换源解析"
                        : "MusicFree 独立音源"}
                      {" · v"}
                      {pendingScriptConfirm.preview.preview.version}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingScriptConfirm(null)}
                  >
                    取消
                  </Button>
                </div>
                <div className="mt-3 space-y-2">
                  <label className="block text-[11px] text-[var(--text-secondary)]">
                    仅放行以下外网域名（自动拦截内网与本机请求，逗号分隔）：
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="text"
                      aria-label="确认授权域名"
                      value={pendingScriptConfirm.hostsInput}
                      onChange={(e) =>
                        setPendingScriptConfirm((prev) =>
                          prev ? { ...prev, hostsInput: e.target.value } : null,
                        )
                      }
                      className="min-w-[16rem] flex-1"
                    />
                    <Button
                      size="sm"
                      disabled={installingId === pendingScriptConfirm.item.url}
                      onClick={() => void handleConfirmSubscriptionInstall()}
                    >
                      授权并安装
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {subscriptions.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {subscriptions.map((sub) => {
                    const active = sub.id === selectedSubId;
                    return (
                      <div
                        key={sub.id}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full pl-3 pr-1.5 py-1 text-xs transition",
                          active
                            ? "bg-[var(--text-primary)] text-[var(--page)]"
                            : "bg-[var(--canvas-wash)] text-[var(--text-secondary)]",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedSubId(sub.id)}
                          className="font-medium"
                        >
                          {sub.name} ({sub.pluginCount})
                        </button>
                        <button
                          type="button"
                          aria-label={`刷新订阅源 ${sub.name}`}
                          onClick={() => void loadSubscriptionPlugins(sub.id, true)}
                          className="rounded-full p-1 opacity-75 hover:opacity-100"
                        >
                          <RefreshCw className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`移除订阅源 ${sub.name}`}
                          onClick={() =>
                            void (async () => {
                              try {
                                await pluginsApi.removeSubscription(sub.id);
                                if (selectedSubId === sub.id) {
                                  loadedSubIdRef.current = null;
                                  setSubPlugins([]);
                                }
                                await loadSubscriptions();
                              } catch (err) {
                                setBannerError(err instanceof Error ? err.message : "移除订阅源失败");
                              }
                            })()
                          }
                          className="rounded-full p-1 opacity-75 hover:opacity-100"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {subPlugins.length > 0 && (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {subPlugins.map((item) => (
                      <div
                        key={`${item.name}:${item.url}`}
                        className="aria-plugin-row flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <PluginDomainGlyph iconKey="community" className="size-9" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                {item.name}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                                v{item.version}
                              </span>
                            </div>
                            <p className="truncate text-xs text-[var(--text-secondary)]">
                              {item.description || `by ${item.author}`}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={installingId === item.url}
                          onClick={() => void handlePrepareSubscriptionScript(item)}
                          className="h-8 shrink-0 rounded-full bg-black/[0.07] px-3.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-black/[0.12] active:scale-[0.97] dark:bg-white/[0.11] dark:hover:bg-white/[0.18]"
                        >
                          {installingId === item.url
                            ? "读取中…"
                            : item.installed
                              ? "重装"
                              : "获取"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="installed-extensions">
            <PluginCenterPanel
              section="community"
              refreshTrigger={refreshTick}
              onPluginsChanged={handleSubPluginsChanged}
            />
          </div>
        </div>
      )}
      {/* TAB 4: ECOSYSTEM & ADAPTER DOCS */}
      {activeTab === "docs" && (
        <div className="space-y-5 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Aria 插件生态与适配规范
              </h2>
              <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                支持原生 <InlineCode>.aria</InlineCode> 扩展包、MusicFree 音源脚本与 LX 换源脚本，完整说明见仓库{" "}
                <InlineCode>docs/plugin-ecosystem-guide.md</InlineCode>。
              </p>
            </div>
            <div className="settings-segment inline-flex flex-wrap items-center gap-0.5 rounded-full p-1">
              {(
                [
                  ["native", "原生扩展"],
                  ["theme", "界面美化"],
                  ["musicfree", "MusicFree"],
                  ["lx", "LX 换源"],
                  ["feed", "订阅源 JSON"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDocSection(id)}
                  className={cn(
                    "settings-segment-item rounded-full px-3 py-1 text-xs font-medium transition",
                    docSection === id
                      ? "is-active"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {docSection === "native" && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="aria-plugin-card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    清单文件 <InlineCode>aria-plugin.json</InlineCode>
                  </span>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() =>
                      handleCopySnippet(
                        "doc-manifest",
                        `{
  "schemaVersion": 1,
  "id": "community.source.demo",
  "name": "示例第三方音源",
  "version": "1.0.0",
  "engines": { "aria": ">=0.9.2 <2.0.0" },
  "runtime": "official-worker",
  "domains": ["source", "lyrics"],
  "entry": "dist/index.mjs",
  "sourceMeta": { "sourceId": "demo", "shortLabel": "Demo" },
  "traits": ["source.core", "media.lyrics"],
  "permissions": {
    "network": ["api.example.com"],
    "secrets": false,
    "storageQuotaMb": 16,
    "playbackEvents": false,
    "webviewLogin": false
  }
}`,
                      )
                    }
                  >
                    {copiedKey === "doc-manifest" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    {copiedKey === "doc-manifest" ? "已复制" : "复制"}
                  </Button>
                </div>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  <InlineCode>.aria</InlineCode> 为标准 ZIP 压缩包，根目录放置 <InlineCode>aria-plugin.json</InlineCode>{" "}
                  与编译后的 <InlineCode>dist/index.mjs</InlineCode>；支持 <InlineCode>configSchema</InlineCode> 自动生成配置表单。
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`{
  "schemaVersion": 1,
  "id": "community.source.demo",
  "name": "示例第三方音源",
  "version": "1.0.0",
  "engines": { "aria": ">=0.9.2 <2.0.0" },
  "runtime": "official-worker",
  "domains": ["source", "lyrics"],
  "entry": "dist/index.mjs",
  "sourceMeta": { "sourceId": "demo", "shortLabel": "Demo" },
  "permissions": { "network": ["api.example.com"] }
}`}</pre>
              </div>

              <div className="aria-plugin-card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    插件入口与打包命令
                  </span>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() =>
                      handleCopySnippet(
                        "doc-pack",
                        `import { defineAriaPlugin } from "./packages/plugin-sdk";

export default defineAriaPlugin(async (ctx) => ({
  lyricsProvider: {
    async search(meta) { return []; },
    async fetch(id) { return []; },
  },
}));

// 打包成 .aria 安装包（支持拖入「插件中心」或分发）
// node scripts/pack-plugin.mjs ./my-plugin --out ./my-plugin.aria`,
                      )
                    }
                  >
                    {copiedKey === "doc-pack" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    {copiedKey === "doc-pack" ? "已复制" : "复制"}
                  </Button>
                </div>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  通过 <InlineCode>defineAriaPlugin(ctx)</InlineCode> 导出入口，运行时提供受白名单约束的{" "}
                  <InlineCode>ctx.http.fetch</InlineCode>、加密凭据 <InlineCode>ctx.secrets</InlineCode>、私有存储与播放事件订阅。
                </p>
                <div className="rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">
                  <p className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <Terminal className="size-3.5" /> 打包与签名
                  </p>
                  <p className="mt-1">node scripts/pack-plugin.mjs ./my-plugin --out ./demo.aria</p>
                  <p className="mt-1">node scripts/pack-plugin.mjs ./my-plugin --key ./dev.key.pem</p>
                </div>
              </div>
            </div>
          )}

          {docSection === "theme" && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="aria-plugin-card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    主题与布局协议 <InlineCode>ui-theme</InlineCode>
                  </span>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() =>
                      handleCopySnippet(
                        "doc-theme",
                        `import { defineAriaPlugin } from "aria-plugin-sdk";

export default defineAriaPlugin(async () => ({
  uiTheme: {
    getStylesheet(config) {
      return {
        css: \`
          :root { --aria-accent: #e11d48; }
          .player-surface { backdrop-filter: blur(28px); }
        \`,
        layout: {
          navPosition: "floating-top",
          playerLayout: "vinyl",
          sidePanelPosition: "left",
          cornerStyle: "sharp",
          density: "compact",
          lyricsAlign: "center",
        },
        attributes: { preset: String(config.preset || "custom") },
      };
    },
  },
}));`,
                      )
                    }
                  >
                    {copiedKey === "doc-theme" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    {copiedKey === "doc-theme" ? "已复制" : "复制"}
                  </Button>
                </div>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  声明 <InlineCode>ui-theme</InlineCode> 领域并实现 <InlineCode>getStylesheet(config)</InlineCode>。可同时返回自定义{" "}
                  <InlineCode>css</InlineCode> 与声明式 <InlineCode>layout</InlineCode> 配置，保存后即时生效。
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`uiTheme: {
  getStylesheet(config) {
    return {
      css: ":root { --aria-accent: #e11d48; }",
      layout: {
        navPosition: "floating-top",       // top | floating-top
        playerLayout: "vinyl",   // classic | vinyl | mirrored | theater | compact
        sidePanelPosition: "left", // right | left | hidden
        cornerStyle: "sharp",    // soft | round | sharp
        density: "compact",      // comfortable | compact
        lyricsAlign: "center"    // left | center
      }
    };
  }
}`}</pre>
              </div>

              <div className="aria-plugin-card space-y-2.5 rounded-2xl p-4">
                <span className="block text-sm font-semibold text-[var(--text-primary)]">
                  宿主样式选择器与布局属性
                </span>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  除覆盖主题变量外，也可直接针对以下结构类名与 <InlineCode>data-aria-layout-*</InlineCode> 属性微调排版：
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`• .app-header / .app-workspace / .app-content
• .floating-nav-orb / .floating-nav-node / .nav-wave-flow
• .player-surface / .player-main-grid / .player-artwork-pane
• .player-artwork-stage / .player-cover-frame / .player-detail-panel
• .player-side-panel / .player-lyrics-surface
• html[data-aria-layout-nav="top" | "floating-top"]
• html[data-aria-layout-player="vinyl" | "mirrored" | "theater" | "compact"]
• html[data-aria-layout-side="right" | "left" | "hidden"]
• html[data-aria-layout-corners="soft" | "round" | "sharp"]
• html[data-aria-layout-density="comfortable" | "compact"]
• html[data-aria-layout-lyrics="left" | "center"]`}</pre>
              </div>
            </div>
          )}

          {docSection === "musicfree" && (
            <div className="aria-plugin-card space-y-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  MusicFree 独立音源脚本
                </span>
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  沙箱隔离 · 32 MB / 10s
                </span>
              </div>
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                导出 CommonJS 模块 <InlineCode>module.exports</InlineCode> 后会自动挂载为独立音源。运行时内置{" "}
                <InlineCode>axios</InlineCode>、<InlineCode>crypto-js</InlineCode> 与 <InlineCode>Buffer</InlineCode>，仅放行已授权的外网域名。
              </p>
              <p className="mt-3 text-sm leading-relaxed">
                本地导入单独声明 <InlineCode>@ariaCapabilities local-media</InlineCode>，用户选定目录后只提供音频、图片的名称和临时 ID，以及 .osu、.cue、.m3u、.m3u8 的前 64 KiB 文本。本地导入禁止联网。
                在线脚本在注释中用 <InlineCode>@ariaCapabilities playlists, albums, artists, discovery, daily, roam</InlineCode> 声明需要的能力。
                不声明时保留搜索、播放和歌词。内置工具包括 <InlineCode>aria.request</InlineCode>、
                <InlineCode>aria.buildUrl</InlineCode>、<InlineCode>aria.normalizeQuery</InlineCode>、
                <InlineCode>aria.page</InlineCode> 和 <InlineCode>aria.durationSeconds</InlineCode>。
              </p>
              <Button size="sm" onClick={() => switchTab("studio")}><Code2 /> 打开开发工作台</Button>
              <div className="bench-api-reference">
                {Object.entries(communityMethods).map(([method, info]) => (
                  <section key={method}>
                    <h3>{info.label}</h3>
                    <code>{method}({info.params})</code>
                    <p>{info.hint}</p>
                    <small>返回 <code>{info.result}</code></small>
                  </section>
                ))}
              </div>
            </div>
          )}

          {docSection === "lx" && (
            <div className="aria-plugin-card space-y-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  LX Music 换源解析脚本
                </span>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  服务端签名中转 · 不暴露上游链接
                </span>
              </div>
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                兼容脚本头注释与 <InlineCode>lx.on(lx.EVENT_NAMES.request, handler)</InlineCode> 监听。音频流由本地服务端通过短效一次性 Token 中转，不向前端或房间成员暴露上游密钥。
              </p>
              <pre className="overflow-auto rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`lx.on(lx.EVENT_NAMES.request, async ({ source, action, info }) => {
  // action === "musicUrl", info.type ∈ ["128k", "320k", "flac", "flac24bit"]
  // info.musicInfo 包含 name / singer / albumName / songmid
  return "https://cdn.example.com/audio.flac";
});`}</pre>
            </div>
          )}

          {docSection === "feed" && (
            <div className="aria-plugin-card space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  社区订阅源 JSON 格式
                </span>
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() =>
                    handleCopySnippet(
                      "doc-feed",
                      `{
  "name": "我的开源音源清单",
  "plugins": [
    {
      "name": "iTunes 全球试听",
      "version": "1.0.0",
      "author": "Community",
      "protocol": "musicfree",
      "description": "Apple iTunes 公开接口试听源",
      "url": "https://raw.githubusercontent.com/your-org/aria-plugins/main/itunes-preview.js"
    }
  ]
}`,
                    )
                  }
                >
                  {copiedKey === "doc-feed" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                  {copiedKey === "doc-feed" ? "已复制" : "复制"}
                </Button>
              </div>
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                将清单 JSON 托管至 HTTPS 地址后，在「第三方插件 → 第三方社区订阅源」粘贴链接即可浏览并按项授权安装。
              </p>
              <pre className="overflow-auto rounded-xl bg-black/[0.045] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`{
  "name": "我的开源音源清单",
  "plugins": [
    {
      "name": "iTunes 全球试听",
      "version": "1.0.0",
      "protocol": "musicfree",
      "url": "https://example.com/plugins/itunes-preview.js"
    }
  ]
}`}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
