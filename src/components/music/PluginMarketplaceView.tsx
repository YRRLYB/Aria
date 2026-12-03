import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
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
  type UiCommunitySubscription,
  type UiSubscriptionPluginItem,
} from "@/lib/pluginsApi";
import { cn } from "@/lib/utils";
import { PluginCenterPanel } from "./PluginCenterPanel";
import { PluginDomainGlyph } from "./PluginStoreIcon";

export type MarketplaceTab = "discover" | "installed" | "community";

export type PluginMarketplaceViewProps = {
  onBack?: () => void;
  onPluginsChanged?: () => void;
  initialTab?: MarketplaceTab;
  initialCatalog?: UiCatalogPlugin[];
  initialSubscriptions?: UiCommunitySubscription[];
  initialPureCoreMode?: boolean;
};

const CATEGORY_FILTERS: Array<{ id: "all" | UiCatalogCategory; label: string }> = [
  { id: "all", label: "全部" },
  { id: "source", label: "音源" },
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
  initialTab = "discover",
  initialCatalog,
  initialSubscriptions,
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
    if (selectedSubId && activeTab === "community") {
      void loadSubscriptionPlugins(selectedSubId, false);
    }
  }, [selectedSubId, activeTab, loadSubscriptionPlugins]);

  const installedCount = useMemo(
    () => catalog.filter((p) => Boolean(p.installedVersion)).length,
    [catalog],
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
    const extensions = filteredCatalog.filter((item) => item.category !== "source");
    const sections: Array<{ key: string; title: string | null; items: UiCatalogPlugin[] }> = [];
    if (sources.length) sections.push({ key: "sources", title: "音源", items: sources });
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
        await loadCatalog(false);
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

  function handleSubPluginsChanged() {
    setRefreshTick((t) => t + 1);
    void loadCatalog(false);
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
                onClick={() => setActiveTab("installed")}
                className="h-8 rounded-full bg-emerald-500/12 px-3.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/18 active:scale-[0.97] dark:text-emerald-300"
              >
                已安装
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
                插件商城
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
            aria-label="插件商城分区"
            className="settings-segment inline-flex items-center gap-0.5 rounded-full p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "discover"}
              onClick={() => setActiveTab("discover")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "discover"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              发现
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "installed"}
              onClick={() => setActiveTab("installed")}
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
              aria-selected={activeTab === "community"}
              onClick={() => setActiveTab("community")}
              className={cn(
                "settings-segment-item rounded-full px-3.5 py-1 text-xs font-medium transition",
                activeTab === "community"
                  ? "is-active"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              订阅源{subscriptions.length > 0 ? ` (${subscriptions.length})` : ""}
            </button>
          </div>

          <Button
            variant="ghost"
            size="icon"
            aria-label="刷新插件商城"
            title="刷新插件商城"
            disabled={loadingCatalog}
            onClick={() => {
              void loadCatalog(true);
              setRefreshTick((t) => t + 1);
              if (selectedSubId && activeTab === "community") {
                void loadSubscriptionPlugins(selectedSubId, true);
              }
            }}
          >
            <RefreshCw className={cn("size-4", loadingCatalog && "animate-spin")} />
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
              {CATEGORY_FILTERS.map((cat) => {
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
                aria-label="搜索插件商城"
                placeholder="搜索扩展…"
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
              <section key={group.key} className="space-y-2.5">
                {group.title && (
                  <h2 className="px-1 text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
                    {group.title}
                  </h2>
                )}
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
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
            section="official"
            refreshTrigger={refreshTick}
            onPluginsChanged={handleSubPluginsChanged}
          />
        </div>
      )}

      {/* TAB 3: SUBSCRIPTIONS */}
      {activeTab === "community" && (
        <div className="space-y-6 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]">
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                第三方社区订阅源
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Aria 默认不内置、不推荐任何第三方源；支持添加标准 JSON 订阅链接（兼容 MusicFree / Aria 清单），脚本将运行于隔离沙箱并拦截内网 SSRF。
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
    </div>
  );
}
