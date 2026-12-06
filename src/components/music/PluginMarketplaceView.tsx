import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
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
} from "lucide-react";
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

export type MarketplaceTab = "discover" | "installed" | "community" | "docs";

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
      setActiveTab(nextTab);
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
    setLoadingSub(true);
    setBannerError(null);
    try {
      const res = await pluginsApi.getSubscriptionPlugins(subId, refresh);
      setSubPlugins(res.plugins);
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === subId ? res.subscription : s)),
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "无法读取订阅源脚本");
    } finally {
      setLoadingSub(false);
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
    if (selectedSubId && activeTab === "community") {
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
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      });
    }
  }

  function handleSubPluginsChanged() {
    setBannerNotice(null);
    setBannerError(null);
    void loadCatalog(false);
    void loadShowcase();
    window.dispatchEvent(new Event("aria-sources-changed"));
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
        className="aria-plugin-row aria-plugin-row-expandable rounded-2xl px-4 py-3.5"
      >
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={() => setExpandedId((prev) => (prev === item.id ? null : item.id))}
            className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
          >
            <PluginDomainGlyph iconKey={item.iconKey} className="size-10" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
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
            <div className="flex flex-wrap gap-1">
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
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1060px] flex-col overflow-y-auto bg-transparent px-5 pb-28 pt-2 sm:px-8">
      {/* Whisper-Quiet Single Header Row */}
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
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
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "discover"}
              onClick={() => switchTab("discover")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "discover"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              官方商城
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "community"}
              onClick={() => switchTab("community")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "community"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              第三方插件{showcase.length > 0 ? ` (${showcase.length})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "installed"}
              onClick={() => switchTab("installed")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "installed"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              已安装{installedCount > 0 ? ` (${installedCount})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "docs"}
              onClick={() => switchTab("docs")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "docs"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              开发文档
            </button>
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

      {/* TAB 1: DISCOVER */}
      {activeTab === "discover" && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {CATEGORY_FILTERS.filter(
                (cat) => cat.id === "all" || catalog.some((item) => item.category === cat.id),
              ).map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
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
              <section key={group.key} className="space-y-3">
                {group.title && (
                  <div className="flex items-center gap-2 px-1">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                      {group.title}
                    </h2>
                    <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] dark:bg-white/[0.08]">
                      {group.items.length}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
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
        <div className="space-y-6 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
          {/* Section A: Working Third-Party Example Showcase */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  第三方示例扩展（音源示范 + 排版美化示范）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  精选可运行的双路线开发示范：1 款独立音源扩展（搜索与直播流）+ 1 款百变排版与视觉美化扩展（左侧栏/黑胶/镜像布局）。
                </p>
              </div>
              <Button
                size="sm"
                variant="subtle"
                onClick={() => switchTab("docs")}
              >
                <BookOpen className="size-3.5" />
                开发与适配指南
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
                      授权并安装第三方扩展：{pendingShowcaseConfirm.item.name}
                    </p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      协议：{pendingShowcaseConfirm.item.protocol === "lx" ? "LX 换源解析" : "MusicFree 独立音源"} · v{pendingShowcaseConfirm.item.version} · QuickJS-WASM 沙箱隔离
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
                    仅放行以下外网域名（自动阻断内网/本机 SSRF）：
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

            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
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
                              <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                                {item.protocol === "aria-theme"
                                  ? "第三方示范 · 排版美化"
                                  : item.protocol === "lx"
                                    ? "第三方源 · LX 换源"
                                    : "第三方源 · MusicFree 音源"}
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
                支持添加标准 JSON 订阅链接（兼容 MusicFree / Aria 清单），脚本将运行于 QuickJS-WASM 隔离沙箱并拦截内网 SSRF。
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
                              await pluginsApi.removeSubscription(sub.id);
                              await loadSubscriptions();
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

          <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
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
                支持原生 `.aria` 独立包（独立 Worker 线程）、MusicFree 独立音源（`.js`）与 LX 换源解析（`.js`），完整文档见仓库 `docs/plugin-ecosystem-guide.md`。
              </p>
            </div>
            <div className="settings-segment inline-flex flex-wrap items-center gap-0.5 rounded-full p-1">
              {(
                [
                  ["native", "Aria 原生 .aria"],
                  ["theme", "美化 / 布局插件"],
                  ["musicfree", "MusicFree 音源"],
                  ["lx", "LX 换源解析"],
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
                    1. `aria-plugin.json` 清单规范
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
                  `.aria` 是标准 ZIP 包，根目录包含 `aria-plugin.json` 与编译后的 ES Module `dist/index.mjs`；非 `aria.*` ID 将自动标识为第三方插件包，支持 `configSchema` 动态设置表单与 `SIGNATURE.ed25519` 校验。
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`{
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
                    2. 插件入口与打包命令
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
                  SDK 导出 `defineAriaPlugin(ctx)`，注入受网络白名单约束的 `ctx.http.fetch`、AES-256 加密 `ctx.secrets`、`ctx.storage` 及 `onPlaybackEvent` 总线；禁止 `.node` 原生二进制。
                </p>
                <div className="rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">
                  <p className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <Terminal className="size-3.5" /> 打包与签名 CLI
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
                    1. `ui-theme` 双通道换肤与声明式布局协议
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
          navPosition: "left",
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
                  声明 `"domains": ["ui-theme"]` 并实现 `uiTheme.getStylesheet(config)`。返回 `css`（最大 64KB，自动拦截外链 `@import`/`url()` 与脚本注入）控制任意视觉样式与动画，同时通过白名单 `layout` 字段安全切换宿主导航、播放舞台、侧栏方位与排版几何，修改配置后零重启实时生效。
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`uiTheme: {
  getStylesheet(config) {
    return {
      css: ":root { --aria-accent: #e11d48; }",
      layout: {
        navPosition: "left",       // top | left | floating-top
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
                  2. 宿主稳定 CSS Hook 与 `data-aria-layout-*` 节点参考
                </span>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  插件的 `css` 除了覆盖 CSS 变量（`--aria-accent` / `--canvas-wash` / `--page`），也可直接针对以下宿主结构选择器定制排版、栅格顺序、卡片列数或隐藏局部组件：
                </p>
                <pre className="overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`• .app-header / .app-sidebar-nav / .app-workspace / .app-content
• .player-surface / .player-main-grid / .player-artwork-pane
• .player-artwork-stage / .player-cover-frame / .player-detail-panel
• .player-side-panel / .player-lyrics-surface
• html[data-aria-layout-nav="left" | "top" | "floating-top"]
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
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  MusicFree 独立音源适配规范（`.js`）
                </span>
                <span className="rounded-full bg-violet-500/12 px-2.5 py-0.5 text-[11px] text-violet-700 dark:text-violet-300">
                  QuickJS-WASM 32MB / 10s 隔离沙箱
                </span>
              </div>
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                导出 CommonJS `module.exports = &#123; platform, version, search, getMediaSource, getLyric &#125;`，自动挂载为独立音源（`plugin:mf-...`），用户搜索时实时并行参与检索并在「第三方插件」筛选芯片下展示。沙箱内置 `axios`、`crypto`/`crypto-js`、`Buffer`、`atob`/`btoa`，禁用磁盘和 Node/系统模块，且仅放行用户显式批准的外网域名。
              </p>
              <div className="grid grid-cols-1 gap-2.5 text-xs md:grid-cols-3">
                <div className="rounded-xl bg-black/[0.04] p-3 dark:bg-white/[0.05]">
                  <p className="font-semibold text-[var(--text-primary)]">search(query, page, "music")</p>
                  <p className="mt-1 text-[var(--text-secondary)]">返回 `&#123; isEnd, data: [&#123; id, title, artist, album, artwork, duration &#125;] &#125;`（秒）。</p>
                </div>
                <div className="rounded-xl bg-black/[0.04] p-3 dark:bg-white/[0.05]">
                  <p className="font-semibold text-[var(--text-primary)]">getMediaSource(item, quality)</p>
                  <p className="mt-1 text-[var(--text-secondary)]">`quality` 为 `"low" | "high" | "super"`，返回 `&#123; url, headers?, mimeType? &#125;`。</p>
                </div>
                <div className="rounded-xl bg-black/[0.04] p-3 dark:bg-white/[0.05]">
                  <p className="font-semibold text-[var(--text-primary)]">getLyric(item) [可选]</p>
                  <p className="mt-1 text-[var(--text-secondary)]">返回 `&#123; rawLrc: "[00:12.30]..." &#125;`，自动解析为 Aria 时间轴歌词。</p>
                </div>
              </div>
            </div>
          )}

          {docSection === "lx" && (
            <div className="aria-plugin-card space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  LX Music（洛雪）换源解析规范（`.js`）
                </span>
                <span className="rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                  换源取流 · 客户端不暴露真实上游 URL
                </span>
              </div>
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                兼容洛雪脚本头注释（`@name` / `@description` / `@version` / `@author`）与 `globalThis.lx.on(lx.EVENT_NAMES.request, handler)`。Aria 仅提取服务端签名播放流并通过短效一次性代理 Token（`/api/plugins/resolved-stream/:token`）中转音频字节，避免上游密钥和隐私头泄漏给渲染层或一起听房间。
              </p>
              <pre className="overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`lx.on(lx.EVENT_NAMES.request, async ({ source, action, info }) => {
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
                  社区订阅源 JSON 规范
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
                将清单 JSON 托管到 HTTPS（如 GitHub Releases / Cloudflare R2 / Gist），用户在「第三方插件 → 第三方社区订阅源」粘贴订阅 URL 即可预览每个脚本的协议和所需外网域名，按需逐项授权安装。
              </p>
              <pre className="overflow-auto rounded-xl bg-black/[0.05] p-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] dark:bg-black/40">{`{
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
