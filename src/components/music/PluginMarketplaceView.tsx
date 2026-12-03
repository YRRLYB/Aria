import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Globe,
  KeyRound,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { PluginDomainGlyph, PluginStoreIcon } from "./PluginStoreIcon";

export type MarketplaceTab = "discover" | "installed" | "community";

export type PluginMarketplaceViewProps = {
  onBack?: () => void;
  onPluginsChanged?: () => void;
  initialTab?: MarketplaceTab;
  initialCatalog?: UiCatalogPlugin[];
  initialSubscriptions?: UiCommunitySubscription[];
};

const CATEGORY_TABS: Array<{ id: "all" | UiCatalogCategory; label: string }> = [
  { id: "all", label: "全部" },
  { id: "source", label: "音源引擎" },
  { id: "lyrics", label: "歌词服务" },
  { id: "integration", label: "听歌与集成" },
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
}: PluginMarketplaceViewProps) {
  const [activeTab, setActiveTab] = useState<MarketplaceTab>(initialTab);
  const [catalog, setCatalog] = useState<UiCatalogPlugin[]>(initialCatalog ?? []);
  const [catalogMeta, setCatalogMeta] = useState<{
    updatedAt: string | null;
    remoteError: string | null;
  }>({ updatedAt: null, remoteError: null });
  const [loadingCatalog, setLoadingCatalog] = useState(initialCatalog === undefined);
  const [categoryFilter, setCategoryFilter] = useState<"all" | UiCatalogCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);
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
      setCatalogMeta({ updatedAt: res.updatedAt, remoteError: res.remoteError });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "无法获取插件商城目录");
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
      // Ignore transient errors on initial subscription load.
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

  const detailItem = useMemo(
    () => catalog.find((item) => item.id === selectedDetailId) ?? null,
    [catalog, selectedDetailId],
  );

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
        `已订阅「${res.subscription.name}」，共发现 ${res.plugins.length} 个脚本`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "添加社区订阅源失败");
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
      setBannerError(err instanceof Error ? err.message : `解析脚本「${item.name}」失败`);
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
      setBannerNotice(`已将社区脚本「${res.script.name}」安装至 QuickJS 沙箱`);
      setRefreshTick((t) => t + 1);
      if (selectedSubId) {
        await loadSubscriptionPlugins(selectedSubId, false);
      }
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
    onPluginsChanged?.();
  }

  return (
    <div className="aria-page-shell mx-auto flex h-full min-h-0 w-full max-w-[1380px] flex-col overflow-y-auto px-2 pb-10 pt-1">
      {/* Top Floating Bar */}
      <div className="aria-page-header mb-5 flex flex-wrap items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <Button
              variant="glass"
              size="sm"
              className="gap-1.5"
              onClick={onBack}
            >
              <ArrowLeft className="size-3.5" />
              返回
            </Button>
          )}
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex size-9 items-center justify-center rounded-2xl border border-[var(--canvas-border-subtle)] shadow-sm"
              style={{
                background:
                  "color-mix(in srgb, var(--aria-accent) 16%, var(--canvas-wash, rgba(255,255,255,0.85)))",
                color: "var(--aria-accent)",
              }}
            >
              <PluginStoreIcon className="size-[18px]" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                  插件商城
                </h1>
                {updateCount > 0 && (
                  <Badge className="border-transparent bg-[var(--aria-accent)]/15 text-[var(--aria-accent)]">
                    {updateCount} 项可更新
                  </Badge>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                模块化音源、开放歌词服务与听歌集成扩展中心
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Segmented Tabs */}
          <div
            role="tablist"
            aria-label="插件商城分区"
            className="aria-plugin-segment inline-flex items-center gap-1 rounded-full p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "discover"}
              onClick={() => setActiveTab("discover")}
              className={cn(
                "aria-plugin-segment-item rounded-full px-3.5 py-1.5 text-xs font-medium",
                activeTab === "discover" && "is-active",
              )}
            >
              发现商城
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "installed"}
              onClick={() => setActiveTab("installed")}
              className={cn(
                "aria-plugin-segment-item flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium",
                activeTab === "installed" && "is-active",
              )}
            >
              <span>已安装</span>
              {installedCount > 0 && (
                <span className="rounded-full bg-current/12 px-1.5 py-0 text-[10px] tabular-nums">
                  {installedCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "community"}
              onClick={() => setActiveTab("community")}
              className={cn(
                "aria-plugin-segment-item flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium",
                activeTab === "community" && "is-active",
              )}
            >
              <span>社区订阅源</span>
              {subscriptions.length > 0 && (
                <span className="rounded-full bg-current/12 px-1.5 py-0 text-[10px] tabular-nums">
                  {subscriptions.length}
                </span>
              )}
            </button>
          </div>

          <Button
            variant="glass"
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
      </div>

      {/* Global Alerts */}
      {pendingExpansion && (
        <div
          role="alertdialog"
          aria-label="插件权限升级确认"
          className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-semibold">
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
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-200"
        >
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} aria-label="关闭提示">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {bannerNotice && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-200">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-3.5 shrink-0" />
            {bannerNotice}
          </span>
          <button type="button" onClick={() => setBannerNotice(null)} aria-label="关闭通知">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: DISCOVER MARKETPLACE */}
      {activeTab === "discover" && (
        <div className="space-y-5">
          {/* Luminous Hero Banner */}
          <div className="aria-plugin-store-hero rounded-[1.6rem] p-5 md:p-6">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canvas-wash)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <Sparkles className="size-3 text-[var(--aria-accent)]" />
                  Aria RFC-001 · 官方热更新与零信任沙箱
                </div>
                <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                  官方插件目录与域扩展
                </h2>
                <p className="max-w-2xl text-xs leading-5 text-[var(--text-secondary)]">
                  所有官方插件均运行在独立 `worker_threads` 线程并受域名白名单与 AES-256 凭据隔离保护；支持双版本热切换与启动崩坏 10 秒自动回滚，无需重装客户端。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canvas-wash)] px-3 py-1.5">
                  <ShieldCheck className="size-3.5 text-emerald-500" />
                  Ed25519 / SHA-256 校验
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canvas-wash)] px-3 py-1.5">
                  <Radio className="size-3.5 text-[var(--aria-accent)]" />
                  播放总线 50%/240s 规则
                </span>
              </div>
            </div>

            {catalogMeta.remoteError && (
              <p className="mt-3 text-[11px] text-amber-600 dark:text-amber-300">
                远程目录拉取降级（已显示本地打包与内置目录）：{catalogMeta.remoteError}
              </p>
            )}
          </div>

          {/* Filter Pills + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORY_TABS.map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={cn(
                      "rounded-full px-3.5 py-1.5 text-xs font-medium transition active:scale-[0.97]",
                      active
                        ? "bg-[var(--text-primary)] text-[var(--page)] shadow-sm"
                        : "bg-[var(--canvas-wash)] text-[var(--text-secondary)] hover:bg-[var(--canvas-wash-hover)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--text-secondary)]" />
              <Input
                type="search"
                aria-label="搜索插件商城"
                placeholder="搜索名称、ID 或能力…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 rounded-full border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] pl-8 text-xs"
              />
            </div>
          </div>

          {/* Expanded Detail Sheet */}
          {detailItem && (
            <div className="aria-plugin-card rounded-[1.5rem] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <PluginDomainGlyph
                    iconKey={detailItem.iconKey}
                    accentColor={detailItem.accentColor}
                    className="size-12"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {detailItem.name}
                      </h3>
                      <span className="font-mono text-xs text-[var(--text-secondary)]">
                        v{detailItem.version}
                      </span>
                      {detailItem.verifiedOfficial && (
                        <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                          官方认证
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      {detailItem.id} · 兼容 Aria {detailItem.minAriaVersion}
                      {detailItem.sizeBytes ? ` · ${formatBytesLabel(detailItem.sizeBytes)}` : ""}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => setSelectedDetailId(null)}
                >
                  收起详情
                </Button>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="space-y-2 text-xs text-[var(--text-secondary)]">
                  <p className="leading-5 text-[var(--text-primary)]">{detailItem.description}</p>
                  <p className="rounded-xl bg-[var(--canvas-wash)] px-3 py-2 text-[11px]">
                    <strong className="font-semibold text-[var(--text-primary)]">版本日志：</strong>
                    {detailItem.changelog}
                  </p>
                  {detailItem.sha256 && (
                    <p className="truncate font-mono text-[10px] opacity-75">
                      SHA-256: {detailItem.sha256}
                    </p>
                  )}
                </div>

                <div className="space-y-2 rounded-2xl bg-[var(--canvas-wash)] p-3.5 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">权限声明与沙箱边界</p>
                  <div className="flex flex-wrap gap-1.5">
                    {detailItem.permissions.secrets && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] dark:bg-white/10">
                        <KeyRound className="size-3" /> AES-256 加密凭据
                      </span>
                    )}
                    {detailItem.permissions.playbackEvents && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] dark:bg-white/10">
                        <Radio className="size-3" /> 订阅播放事件
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {detailItem.permissions.network.map((host) => (
                      <span
                        key={host}
                        className="rounded-md bg-black/6 px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] dark:bg-white/10"
                      >
                        {host}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Plugin Cards Grid */}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredCatalog.map((item) => {
              const isInstalled = Boolean(item.installedVersion);
              const isBusy = installingId === item.id;
              return (
                <article
                  key={item.id}
                  className="aria-plugin-card flex flex-col justify-between rounded-[1.45rem] p-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <PluginDomainGlyph
                          iconKey={item.iconKey}
                          accentColor={item.accentColor}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                              {item.name}
                            </h3>
                            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                              v{item.version}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                            {item.tagline}
                          </p>
                        </div>
                      </div>

                      {item.hasUpdate ? (
                        <Badge className="shrink-0 border-transparent bg-[var(--aria-accent)]/18 text-[var(--aria-accent)]">
                          可更新
                        </Badge>
                      ) : isInstalled ? (
                        <Badge className="shrink-0 border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                          已安装
                        </Badge>
                      ) : item.builtinEquivalent ? (
                        <Badge className="shrink-0 border-transparent bg-[var(--canvas-wash)] text-[var(--text-secondary)]">
                          核心内置 · 可独立热更
                        </Badge>
                      ) : (
                        <Badge className="shrink-0 border-transparent bg-[var(--canvas-wash)] text-[var(--text-secondary)]">
                          官方扩展
                        </Badge>
                      )}
                    </div>

                    <p className="line-clamp-2 text-xs leading-5 text-[var(--text-secondary)]">
                      {item.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-[var(--canvas-wash)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        >
                          {tag}
                        </span>
                      ))}
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--canvas-wash)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        <Globe className="size-3" />
                        {item.permissions.network.length} 域名
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDetailId((prev) => (prev === item.id ? null : item.id))
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                    >
                      <span>{selectedDetailId === item.id ? "收起详情" : "查看详情"}</span>
                      <ArrowUpRight className="size-3.5" />
                    </button>

                    {isInstalled && !item.hasUpdate ? (
                      <Button
                        size="sm"
                        variant="subtle"
                        onClick={() => setActiveTab("installed")}
                      >
                        已安装 · 管理
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={isBusy || !item.canInstall}
                        onClick={() => void handleCatalogInstall(item)}
                      >
                        <Download className="size-3.5" />
                        {isBusy
                          ? "安装中…"
                          : item.hasUpdate
                            ? `更新至 v${item.version}`
                            : item.canInstall
                              ? "一键安装"
                              : "暂未构建包"}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: INSTALLED & LOCAL .ARIAPLUGIN MANAGEMENT */}
      {activeTab === "installed" && (
        <div className="aria-plugin-card rounded-[1.5rem] p-5">
          <PluginCenterPanel
            section="official"
            refreshTrigger={refreshTick}
            onPluginsChanged={handleSubPluginsChanged}
          />
        </div>
      )}

      {/* TAB 3: COMMUNITY SUBSCRIPTION REPOSITORIES */}
      {activeTab === "community" && (
        <div className="space-y-5">
          {/* Subscription Manager Card */}
          <div className="aria-plugin-card rounded-[1.5rem] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  第三方社区订阅源
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Aria 默认不内置、不推荐任何第三方源；支持添加标准 JSON 订阅地址（兼容 MusicFree / Aria 清单），安装后自动运行于 QuickJS-WASM 沙箱。
                </p>
              </div>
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
                className="min-w-[16rem] flex-1 rounded-full bg-[var(--canvas-wash)] text-xs"
              />
              <Input
                type="text"
                aria-label="订阅源名称（可选）"
                placeholder="备注名称（可选）"
                value={subNameInput}
                onChange={(e) => setSubNameInput(e.target.value)}
                className="w-44 rounded-full bg-[var(--canvas-wash)] text-xs"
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
                className="rounded-2xl border border-[var(--aria-accent)]/35 bg-[var(--canvas-wash-strong)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      确认安装社区脚本：{pendingScriptConfirm.preview.preview.name}
                    </p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      协议识别：{pendingScriptConfirm.preview.preview.protocol === "lx" ? "LX 换源解析" : "MusicFree 独立音源"} · 版本 {pendingScriptConfirm.preview.preview.version}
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
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                    仅放行以下外网域名（自动拦截内网/本机 SSRF，逗号分隔；留空则禁止所有网络请求）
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
                      授权并安装至沙箱
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {subscriptions.length === 0 ? (
              <div className="rounded-2xl bg-[var(--canvas-wash)] px-4 py-6 text-center text-xs text-[var(--text-secondary)]">
                暂无已添加的社区订阅源。可在上方粘贴合法公开 JSON 订阅链接，或直接导入本地 `.js` 脚本。
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {subscriptions.map((sub) => {
                    const active = sub.id === selectedSubId;
                    return (
                      <div
                        key={sub.id}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border pl-3 pr-1.5 py-1 text-xs transition",
                          active
                            ? "border-[var(--aria-accent)]/45 bg-[var(--canvas-wash-strong)] text-[var(--text-primary)]"
                            : "border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] text-[var(--text-secondary)]",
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
                          className="rounded-full p-1 hover:bg-black/8 dark:hover:bg-white/10"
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
                          className="rounded-full p-1 text-rose-500 hover:bg-rose-500/12"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {subPlugins.length > 0 && (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {subPlugins.map((item) => (
                      <div
                        key={`${item.name}:${item.url}`}
                        className="flex flex-col justify-between rounded-2xl bg-[var(--canvas-wash)] p-3.5"
                      >
                        <div className="flex items-start gap-3">
                          <PluginDomainGlyph iconKey="community" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                {item.name}
                              </p>
                              <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                                v{item.version}
                              </span>
                            </div>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              by {item.author}
                            </p>
                            {item.description && (
                              <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 flex justify-end">
                          <Button
                            size="sm"
                            variant={item.installed ? "subtle" : "default"}
                            disabled={installingId === item.url}
                            onClick={() => void handlePrepareSubscriptionScript(item)}
                          >
                            {installingId === item.url
                              ? "读取中…"
                              : item.installed
                                ? "重新安装 / 覆盖"
                                : "查看权限并安装"}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Local Community Script Sandbox Manager */}
          <div className="aria-plugin-card rounded-[1.5rem] p-5">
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
