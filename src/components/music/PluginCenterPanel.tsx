import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Globe,
  FolderOpen,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "@/components/icons/controls";
import { AriaSelect } from "@/components/ui/aria-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  pluginsApi,
  type UiCommunityScript,
  type UiKillSwitchState,
  type UiPluginConfigField,
  type UiPluginHealth,
  type UiPluginSummary,
} from "@/lib/pluginsApi";
import { cn } from "@/lib/utils";
import { isSecretField, savedSecret } from "@/lib/pluginConfig";
import { PluginDomainGlyph, resolveInstalledPluginIconKey } from "./PluginStoreIcon";

export type PendingPermissionExpansion = {
  file: Blob;
  fileName: string;
  message: string;
  addedPermissions: string[];
};

export function buildConfigDraft(
  schema: UiPluginConfigField[] = [],
  savedConfig: Record<string, unknown> = {},
): Record<string, unknown> {
  const draft: Record<string, unknown> = {};
  for (const field of schema) {
    const existing = savedConfig[field.key];
    if (existing !== undefined) {
      draft[field.key] = existing;
    } else if (field.default !== undefined) {
      draft[field.key] = field.default;
    } else if (field.type === "boolean") {
      draft[field.key] = false;
    } else if (field.type === "number") {
      draft[field.key] = "";
    } else if (field.type === "select") {
      draft[field.key] = field.options?.[0]?.value ?? "";
    } else {
      draft[field.key] = "";
    }
  }
  return draft;
}

export function coerceConfigDraftForSubmit(
  schema: UiPluginConfigField[] = [],
  draft: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const field of schema) {
    const raw = draft[field.key];
    if (field.type === "number") {
      if (raw === "" || raw === undefined || raw === null) {
        patch[field.key] = null;
      } else {
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          throw new Error(`配置项「${field.label}」必须为有效数字`);
        }
        patch[field.key] = num;
      }
      continue;
    }
    if (field.type === "boolean") {
      patch[field.key] = Boolean(raw);
      continue;
    }
    if (raw === undefined || raw === "") {
      patch[field.key] = field.default !== undefined ? field.default : null;
    } else {
      patch[field.key] = String(raw);
    }
  }
  return patch;
}

function statusBadgeProps(plugin: UiPluginSummary): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  if (plugin.state === "revoked") {
    return { label: "已安全吊销", dotClass: "bg-rose-500", textClass: "text-rose-600 dark:text-rose-300" };
  }
  if (plugin.state === "failed") {
    return { label: "启动异常", dotClass: "bg-amber-500", textClass: "text-amber-700 dark:text-amber-300" };
  }
  if (!plugin.enabled || plugin.state === "disabled") {
    return { label: "已停用", dotClass: "bg-neutral-400 dark:bg-neutral-500", textClass: "text-[var(--text-secondary)]" };
  }
  return { label: "已启用", dotClass: "bg-emerald-500", textClass: "text-[var(--text-primary)]" };
}

function PluginConfigForm({
  plugin,
  busy,
  onSave,
}: {
  plugin: UiPluginSummary;
  busy: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const schema = plugin.manifest.configSchema ?? [];
  const [draft, setDraft] = useState<Record<string, unknown>>(() =>
    buildConfigDraft(schema, plugin.config),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(buildConfigDraft(schema, plugin.config));
  }, [plugin.id, plugin.currentVersion, plugin.updatedAt, plugin.config]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    setSavedNotice(false);
    try {
      const patch = coerceConfigDraftForSubmit(schema, draft);
      await onSave(patch);
      setSavedNotice(true);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="mt-3 space-y-3 rounded-xl border border-black/[0.06] bg-black/[0.02] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-[var(--text-primary)]">插件参数配置</p>
        {savedNotice && <span className="text-xs text-emerald-600 dark:text-emerald-300">已保存</span>}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {schema.map((field) => {
          const val = draft[field.key];
          return (
            <div key={field.key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-black/[0.025] px-3 py-2 dark:bg-white/[0.04]">
              <div className="min-w-0 flex-1">
                <label className="block text-xs font-medium text-neutral-800 dark:text-neutral-100">
                  {field.label}
                  {field.required && <span className="ml-0.5 text-rose-500">*</span>}
                </label>
                {field.description && (
                  <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{field.description}</p>
                )}
              </div>
              <div className="w-60 shrink-0 sm:w-64">
                {field.type === "boolean" ? (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(val)}
                      aria-label={field.label}
                      onClick={() => {
                        setSavedNotice(false);
                        setDraft((prev) => ({ ...prev, [field.key]: !prev[field.key] }));
                      }}
                      className={cn(
                        "relative flex h-6 w-11 items-center rounded-full p-0.5 transition",
                        val ? "bg-neutral-950" : "bg-neutral-200",
                      )}
                    >
                      <span
                        className={cn(
                          "size-5 rounded-full bg-white shadow-sm transition",
                          Boolean(val) && "translate-x-5",
                        )}
                      />
                    </button>
                  </div>
                ) : field.type === "select" ? (
                  <AriaSelect
                    ariaLabel={field.label}
                    value={String(val ?? "")}
                    options={(field.options ?? []).map((opt) => ({
                      value: opt.value,
                      label: opt.label,
                    }))}
                    onChange={(nextValue: string) => {
                      setSavedNotice(false);
                      setDraft((prev) => ({ ...prev, [field.key]: nextValue }));
                    }}
                  />
                ) : field.type === "number" ? (
                  <Input
                    type="number"
                    aria-label={field.label}
                    value={val === null || val === undefined ? "" : String(val)}
                    onChange={(e) => {
                      setSavedNotice(false);
                      setDraft((prev) => ({ ...prev, [field.key]: e.target.value }));
                    }}
                  />
                ) : (
                  <Input
                    type={isSecretField(field.key) ? "password" : "text"}
                    autoComplete={isSecretField(field.key) ? "new-password" : undefined}
                    onFocus={event => { if (val === savedSecret) event.currentTarget.select(); }}
                    aria-label={field.label}
                    value={val === null || val === undefined ? "" : String(val)}
                    placeholder={field.description ?? ""}
                    onChange={(e) => {
                      setSavedNotice(false);
                      setDraft((prev) => ({ ...prev, [field.key]: e.target.value }));
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {formError && <p className="text-xs text-rose-600">{formError}</p>}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={busy}>
          保存配置
        </Button>
      </div>
    </form>
  );
}

export type PluginCenterPanelProps = {
  section?: "all" | "official" | "community";
  embedded?: boolean;
  refreshTrigger?: number;
  onOpenMarketplace?: () => void;
  onPluginsChanged?: () => void;
  initialPlugins?: UiPluginSummary[];
  initialCommunityScripts?: UiCommunityScript[];
  initialKillSwitch?: UiKillSwitchState | null;
  initialPendingExpansion?: PendingPermissionExpansion | null;
  initialExpandedConfigId?: string | null;
};

export function PluginCenterPanel({
  section = "all",
  embedded = false,
  refreshTrigger = 0,
  onOpenMarketplace,
  onPluginsChanged,
  initialPlugins,
  initialCommunityScripts,
  initialKillSwitch = null,
  initialPendingExpansion = null,
  initialExpandedConfigId = null,
}: PluginCenterPanelProps = {}) {
  const [plugins, setPlugins] = useState<UiPluginSummary[]>(initialPlugins ?? []);
  const [communityScripts, setCommunityScripts] = useState<UiCommunityScript[]>(
    initialCommunityScripts ?? [],
  );
  const [killSwitch, setKillSwitch] = useState<UiKillSwitchState | null>(initialKillSwitch);
  const [loading, setLoading] = useState(initialPlugins === undefined);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedConfigId, setExpandedConfigId] = useState<string | null>(initialExpandedConfigId);
  const [expandedDetailId, setExpandedDetailId] = useState<string | null>(null);
  const [expandedHostScriptId, setExpandedHostScriptId] = useState<string | null>(null);
  const [originFilter, setOriginFilter] = useState<"all" | "official" | "thirdparty" | "enabled">("all");
  const [filterQuery, setFilterQuery] = useState("");
  const [healthMap, setHealthMap] = useState<Record<string, UiPluginHealth>>({});
  const [pendingExpansion, setPendingExpansion] = useState<PendingPermissionExpansion | null>(
    initialPendingExpansion,
  );
  const [dragActive, setDragActive] = useState(false);
  const [hostDrafts, setHostDrafts] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scriptInputRef = useRef<HTMLInputElement | null>(null);
  const confirm = useConfirm();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, comm] = await Promise.all([
        pluginsApi.list(),
        pluginsApi.listCommunityScripts().catch(() => ({ scripts: [] as UiCommunityScript[] })),
      ]);
      setPlugins(data.plugins);
      setKillSwitch(data.killSwitch);
      setCommunityScripts(comm.scripts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法读取插件列表");
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleInstallCommunityScriptFile(file: File) {
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const code = await file.text();
      const res = await pluginsApi.installCommunityScript({
        filename: file.name,
        code,
      });
      setCommunityScripts((prev) => [
        ...prev.filter((item) => item.id !== res.script.id),
        res.script,
      ]);
      setNotice(res.script.capabilities?.includes("local-media")
        ? `已导入本地插件 ${res.script.name}。点击「选择文件夹」开始。`
        : `已导入社区脚本 ${res.script.name}（请在下方确认允许访问的外网域名）`);
      window.dispatchEvent(new Event("aria-sources-changed"));
      onPluginsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入社区脚本失败");
    } finally {
      setInstalling(false);
    }
  }

  useEffect(() => {
    if (initialPlugins !== undefined) return;
    void refresh();
  }, [initialPlugins, refresh, refreshTrigger]);

  useEffect(() => {
    if (initialExpandedConfigId) {
      setExpandedConfigId(initialExpandedConfigId);
    }
  }, [initialExpandedConfigId]);

  async function handleInstallFile(file: Blob, fileName: string, allowPermissionExpansion = false) {
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const result = await pluginsApi.installZip(file, { allowPermissionExpansion });
      if (!result.ok && result.kind === "permission_expansion") {
        setPendingExpansion({
          file,
          fileName,
          message: result.message,
          addedPermissions: result.addedPermissions,
        });
        return;
      }
      if (result.ok) {
        setPendingExpansion(null);
        setNotice(`已安装 ${result.plugin.manifest.name} v${result.plugin.currentVersion}`);
        await refresh();
        window.dispatchEvent(new Event("aria-sources-changed"));
        onPluginsChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "安装插件失败");
    } finally {
      setInstalling(false);
    }
  }

  async function runPluginAction(
    pluginId: string,
    action: () => Promise<boolean | void>,
    options: { emitChanged?: boolean } = {},
  ) {
    const emitChanged = options.emitChanged !== false;
    setBusyPluginId(pluginId);
    setError(null);
    setNotice(null);
    try {
      const outcome = await action();
      if (outcome !== false && emitChanged) {
        window.dispatchEvent(new Event("aria-sources-changed"));
        onPluginsChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyPluginId(null);
    }
  }

  const officialPlugins = useMemo(
    () => plugins.filter((plugin) => plugin.id.startsWith("aria.") && !plugin.unsignedDev),
    [plugins],
  );
  const thirdPartyAriaPlugins = useMemo(
    () => plugins.filter((plugin) => !plugin.id.startsWith("aria.") || Boolean(plugin.unsignedDev)),
    [plugins],
  );
  const filteredOfficialPlugins = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return officialPlugins.filter((plugin) => {
      if (originFilter === "thirdparty") return false;
      if (originFilter === "enabled" && !plugin.enabled) return false;
      if (!q) return true;
      return `${plugin.manifest.name} ${plugin.id} ${plugin.manifest.description ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [filterQuery, officialPlugins, originFilter]);
  const filteredThirdPartyAriaPlugins = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return thirdPartyAriaPlugins.filter((plugin) => {
      if (originFilter === "official") return false;
      if (originFilter === "enabled" && !plugin.enabled) return false;
      if (!q) return true;
      return `${plugin.manifest.name} ${plugin.id} ${plugin.manifest.description ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [filterQuery, originFilter, thirdPartyAriaPlugins]);
  const filteredCommunityScripts = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return communityScripts.filter((script) => {
      if (originFilter === "official") return false;
      if (originFilter === "enabled" && !script.enabled) return false;
      if (!q) return true;
      return `${script.name} ${script.id} ${script.description} ${script.sourceId ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [communityScripts, filterQuery, originFilter]);

  function renderPackagePluginCard(plugin: UiPluginSummary, isOfficial: boolean) {
    const badge = statusBadgeProps(plugin);
    const busy = busyPluginId === plugin.id;
    const health = healthMap[plugin.id];
    const configOpen = expandedConfigId === plugin.id;
    const detailOpen = expandedDetailId === plugin.id;
    const hasConfig = Boolean(plugin.manifest.configSchema?.length);
    const iconKey = resolveInstalledPluginIconKey(plugin.id, {
      sourceId: plugin.manifest.sourceMeta?.sourceId,
    });

    return (
      <div
        key={plugin.id}
        className={cn(
          "aria-plugin-card flex flex-col justify-between rounded-2xl p-4",
          configOpen && "md:col-span-2",
        )}
      >
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <PluginDomainGlyph iconKey={iconKey} className="size-10 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {plugin.manifest.name}
                  </p>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                    v{plugin.currentVersion}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)] opacity-75">
                    · {isOfficial ? "官方源" : "第三方"}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-secondary)] opacity-65">
                  {plugin.id}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={plugin.enabled}
              aria-label={`切换启用 ${plugin.manifest.name}`}
              disabled={busy || plugin.state === "revoked"}
              onClick={() =>
                void runPluginAction(plugin.id, async () => {
                  const res = await pluginsApi.setEnabled(plugin.id, !plugin.enabled);
                  setPlugins((prev) =>
                    prev.map((item) => (item.id === plugin.id ? res.plugin : item)),
                  );
                  if (!res.plugin.enabled) {
                    setHealthMap((prev) => {
                      if (!(plugin.id in prev)) return prev;
                      const next = { ...prev };
                      delete next[plugin.id];
                      return next;
                    });
                  }
                })
              }
              className={cn(
                "relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition disabled:cursor-not-allowed disabled:opacity-45",
                plugin.enabled ? "bg-neutral-950 dark:bg-white" : "bg-neutral-200 dark:bg-white/15",
              )}
            >
              <span
                className={cn(
                  "size-5 rounded-full bg-white shadow-sm transition dark:bg-neutral-900",
                  plugin.enabled && "translate-x-5",
                )}
              />
            </button>
          </div>

          {plugin.manifest.description && (
            <p className="mt-2.5 line-clamp-2 text-xs leading-5 text-[var(--text-secondary)]">
              {plugin.manifest.description}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-secondary)]">
            <span className={cn("inline-flex items-center gap-1.5 font-medium", badge.textClass)}>
              <span className={cn("size-1.5 rounded-full", badge.dotClass)} />
              {badge.label}
            </span>
            <span className="opacity-45">·</span>
            <span>{plugin.manifest.runtime === "official-worker" ? "官方 Worker" : "沙箱运行"}</span>
            <span className="opacity-45">·</span>
            <span className="inline-flex items-center gap-1">
              <Globe className="size-2.5 opacity-75" />
              {plugin.manifest.permissions.network.length} 域名
            </span>
          </div>

          {plugin.lastError && (
            <p className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="size-3.5 shrink-0" />
              {plugin.lastError}
            </p>
          )}

          {health && plugin.enabled && (
            <p
              className={cn(
                "mt-2 text-xs",
                health.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300",
              )}
            >
              健康检测：{health.ok ? "正常" : "异常"} · {health.latencyMs}ms · Worker{" "}
              {health.workerActive ? "运行中" : "已休眠"}
              {health.reason ? ` (${health.reason})` : ""}
            </p>
          )}
        </div>

        <div className="mt-3 space-y-2.5 border-t border-black/[0.055] pt-2.5 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {hasConfig && (
                <Button
                  size="sm"
                  variant={configOpen ? "default" : "subtle"}
                  disabled={busy}
                  onClick={() =>
                    setExpandedConfigId((cur) => (cur === plugin.id ? null : plugin.id))
                  }
                >
                  <Settings2 className="size-3.5" />
                  配置
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  setExpandedDetailId((cur) => (cur === plugin.id ? null : plugin.id))
                }
              >
                <ChevronDown className={cn("size-3.5 transition-transform", detailOpen && "rotate-180")} />
                详情
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void runPluginAction(
                    plugin.id,
                    async () => {
                      const res = await pluginsApi.healthCheck(plugin.id);
                      setHealthMap((prev) => ({ ...prev, [plugin.id]: res }));
                    },
                    { emitChanged: false },
                  )
                }
              >
                <Activity className="size-3.5" />
                检测
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void runPluginAction(plugin.id, async () => {
                    const res = await pluginsApi.reload(plugin.id);
                    setPlugins((prev) =>
                      prev.map((item) => (item.id === plugin.id ? res.plugin : item)),
                    );
                    setHealthMap((prev) => {
                      if (!(plugin.id in prev)) return prev;
                      const next = { ...prev };
                      delete next[plugin.id];
                      return next;
                    });
                    setNotice(`${plugin.manifest.name} 已热重载`);
                  })
                }
              >
                <RefreshCw className="size-3.5" />
                重载
              </Button>
              {plugin.canRollback && plugin.previousVersion && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void runPluginAction(plugin.id, async () => {
                      const res = await pluginsApi.rollback(plugin.id, "用户在插件中心回滚");
                      setPlugins((prev) =>
                        prev.map((item) => (item.id === plugin.id ? res.plugin : item)),
                      );
                      setHealthMap((prev) => {
                        if (!(plugin.id in prev)) return prev;
                        const next = { ...prev };
                        delete next[plugin.id];
                        return next;
                      });
                      setNotice(
                        `${plugin.manifest.name} 已回滚至 v${res.plugin.currentVersion}`,
                      );
                    })
                  }
                >
                  <RotateCcw className="size-3.5" />
                  回滚至 v{plugin.previousVersion}
                </Button>
              )}
            </div>

            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
              onClick={() =>
                void runPluginAction(plugin.id, async () => {
                  const ok = await confirm({
                    title: `卸载插件「${plugin.manifest.name}」？`,
                    description: "卸载后将删除插件文件、私有数据与加密凭据，老歌单曲目将保留元数据快照。",
                    confirmLabel: "确认卸载",
                    tone: "danger",
                  });
                  if (!ok) return false;
                  await pluginsApi.uninstall(plugin.id);
                  setPlugins((prev) => prev.filter((item) => item.id !== plugin.id));
                  setExpandedConfigId((cur) => (cur === plugin.id ? null : cur));
                  setExpandedDetailId((cur) => (cur === plugin.id ? null : cur));
                  setHealthMap((prev) => {
                    if (!(plugin.id in prev)) return prev;
                    const next = { ...prev };
                    delete next[plugin.id];
                    return next;
                  });
                  setNotice(`已卸载 ${plugin.manifest.name}`);
                })
              }
            >
              <Trash2 className="size-3.5" />
              卸载
            </Button>
          </div>

          <p className="text-[11px] text-[var(--text-secondary)]">
            网络白名单：
            {plugin.manifest.permissions.network.length
              ? plugin.manifest.permissions.network.join(", ")
              : "无"}
            {" · "}配额 {plugin.manifest.permissions.storageQuotaMb} MB
            {plugin.manifest.permissions.secrets ? " · 密钥隔离" : ""}
          </p>

          {(detailOpen || configOpen) && plugin.manifest.traits && plugin.manifest.traits.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {plugin.manifest.traits.map((trait) => (
                <span
                  key={trait}
                  className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] dark:bg-white/[0.08]"
                >
                  {trait}
                </span>
              ))}
            </div>
          )}

          {configOpen && hasConfig && (
            <PluginConfigForm
              plugin={plugin}
              busy={busy}
              onSave={async (patch) => {
                await runPluginAction(plugin.id, async () => {
                  const res = await pluginsApi.updateConfig(plugin.id, patch);
                  setPlugins((prev) =>
                    prev.map((item) => (item.id === plugin.id ? res.plugin : item)),
                  );
                });
              }}
            />
          )}
        </div>
      </div>
    );
  }

  function renderCommunityScriptCard(script: UiCommunityScript) {
    const hostInputValue = hostDrafts[script.id] ?? script.allowedHosts.join(", ");
    const busy = busyPluginId === script.id;
    const hostEditorOpen = !script.capabilities?.includes("local-media") && (
      expandedHostScriptId === script.id ||
      (script.allowedHosts.length === 0 && script.detectedHosts.length > 0));
    const iconKey = resolveInstalledPluginIconKey(script.name, {
      sourceId: script.sourceId,
      protocol: script.protocol,
    });
    const originText =
      script.origin === "example"
        ? "第三方示例"
        : script.origin === "subscription"
          ? "订阅源脚本"
          : "本地导入";

    return (
      <div
        key={script.id}
        className="aria-plugin-card flex flex-col justify-between rounded-2xl p-4"
      >
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <PluginDomainGlyph iconKey={iconKey} className="size-10 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {script.name}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)] opacity-75">
                    v{script.version}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)] opacity-75">
                    · {script.capabilities?.includes("local-media") ? "本地导入" : script.protocol === "lx" ? "LX 换源" : "MusicFree"}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-secondary)] opacity-65">
                  {script.id}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={script.enabled}
              aria-label={`切换启用社区脚本 ${script.name}`}
              disabled={busy}
              onClick={() =>
                void runPluginAction(script.id, async () => {
                  const res = await pluginsApi.setCommunityScriptEnabled(
                    script.id,
                    !script.enabled,
                  );
                  setCommunityScripts((prev) =>
                    prev.map((item) => (item.id === script.id ? res.script : item)),
                  );
                })
              }
              className={cn(
                "relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition disabled:opacity-45",
                script.enabled ? "bg-neutral-950 dark:bg-white" : "bg-neutral-200 dark:bg-white/15",
              )}
            >
              <span
                className={cn(
                  "size-5 rounded-full bg-white shadow-sm transition dark:bg-neutral-900",
                  script.enabled && "translate-x-5",
                )}
              />
            </button>
          </div>

          {script.description && (
            <p className="mt-2.5 line-clamp-2 text-xs leading-5 text-[var(--text-secondary)]">
              {script.description}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  script.allowedHosts.length > 0 ? "bg-emerald-500" : "bg-amber-500",
                )}
              />
              {script.capabilities?.includes("local-media") ? "仅本次选择 · 离线解析" : script.allowedHosts.length > 0
                ? `已授权 ${script.allowedHosts.length} 个域名`
                : "待授权外网域名"}
            </span>
            <span className="opacity-45">·</span>
            <span>{originText}</span>
          </div>

          {!script.capabilities?.includes("local-media") && script.detectedHosts.length > 0 && (
            <p className="mt-2 text-[11px] text-[var(--text-secondary)]">
              脚本声明域名：{script.detectedHosts.join(", ")}
            </p>
          )}
        </div>

        <div className="mt-3 space-y-2.5 border-t border-black/[0.055] pt-2.5 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {script.capabilities?.includes("local-media") ? (
              <Button size="sm" variant="subtle" disabled={busy || !script.enabled}
                title="只读取所选目录内的媒体名称和描述文件，不复制原文件"
                onClick={() => void runPluginAction(script.id, async () => {
                  const choose = window.ariaDesktop?.importLocalMedia;
                  if (!choose) throw new Error("请在桌面客户端导入本地媒体。");
                  const result = await choose(script.id);
                  if (!result) return false;
                  if (result.count) window.dispatchEvent(new Event("aria-library-imported"));
                  setNotice(result.count ? `已识别 ${result.count} 首歌曲，可在「本地音乐」播放。` : "未找到符合插件规则的歌曲。");
                }, { emitChanged: false })}>
                <FolderOpen />{busy ? "正在导入…" : "选择文件夹"}
              </Button>
            ) : (
              <Button size="sm" variant="subtle" disabled={busy}
                onClick={() => setExpandedHostScriptId(cur => cur === script.id ? null : script.id)}>
                <Globe className="size-3.5" />域名白名单
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="text-rose-600 hover:bg-rose-500/10"
              onClick={() =>
                void runPluginAction(script.id, async () => {
                  const ok = await confirm({
                    title: `卸载第三方插件「${script.name}」？`,
                    description: "卸载后将删除本地脚本文件并移除该音源与外网域名授权。",
                    confirmLabel: "确认卸载",
                    tone: "danger",
                  });
                  if (!ok) return false;
                  await pluginsApi.removeCommunityScript(script.id);
                  setCommunityScripts((prev) =>
                    prev.filter((item) => item.id !== script.id),
                  );
                  setHostDrafts((prev) => {
                    if (!(script.id in prev)) return prev;
                    const next = { ...prev };
                    delete next[script.id];
                    return next;
                  });
                  setExpandedHostScriptId((cur) => (cur === script.id ? null : cur));
                  setNotice(`已卸载 ${script.name}`);
                })
              }
            >
              <Trash2 className="size-3.5" />
              卸载
            </Button>
          </div>

          {hostEditorOpen && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="text"
                aria-label={`${script.name} 授权域名白名单`}
                placeholder="授权外网域名，逗号分隔（例如 itunes.apple.com）"
                value={hostInputValue}
                onChange={(e) =>
                  setHostDrafts((prev) => ({
                    ...prev,
                    [script.id]: e.target.value,
                  }))
                }
                className="min-w-[12rem] flex-1"
              />
              <Button
                size="sm"
                variant="subtle"
                disabled={busy}
                onClick={() =>
                  void runPluginAction(script.id, async () => {
                    const hosts = hostInputValue
                      .split(/[,\s]+/)
                      .map((h) => h.trim())
                      .filter(Boolean);
                    const res = await pluginsApi.updateCommunityScriptHosts(
                      script.id,
                      hosts,
                    );
                    setCommunityScripts((prev) =>
                      prev.map((item) => (item.id === script.id ? res.script : item)),
                    );
                    setNotice(`已更新 ${script.name} 的外网白名单`);
                  })
                }
              >
                保存白名单
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="space-y-5"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) void handleInstallFile(dropped, dropped.name);
      }}
    >
      {section !== "community" && !embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                插件中心
              </h2>
              {killSwitch && (
                <Badge className="h-6 px-2.5 text-[11px] font-normal">
                  <ShieldCheck className="mr-1 size-3 text-emerald-600" />
                  安全吊销表 rev.{killSwitch.revision}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              管理已安装的官方扩展与第三方脚本，支持即装即用与独立配置。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".aria,.ariaplugin,.zip"
              aria-label="选择 .aria 插件包"
              className="hidden"
              onChange={(e) => {
                const selected = e.target.files?.[0];
                e.target.value = "";
                if (selected) void handleInstallFile(selected, selected.name);
              }}
            />
            {onOpenMarketplace && (
              <Button
                size="sm"
                variant="glass"
                onClick={onOpenMarketplace}
              >
                打开插件中心
              </Button>
            )}
            <Button
              size="sm"
              variant="subtle"
              disabled={loading}
              onClick={() => void refresh()}
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
              刷新
            </Button>
            <Button
              size="sm"
              disabled={installing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" />
              {installing ? "安装中…" : "安装 .aria"}
            </Button>
          </div>
        </div>
      )}

      {section !== "community" && embedded && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".aria,.ariaplugin,.zip"
          aria-label="选择 .aria 插件包"
          className="hidden"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = "";
            if (selected) void handleInstallFile(selected, selected.name);
          }}
        />
      )}

      {(section === "all" && (plugins.length > 0 || communityScripts.length > 0 || embedded)) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", `全部 (${officialPlugins.length + thirdPartyAriaPlugins.length + communityScripts.length})`],
                ["official", `官方源 (${officialPlugins.length})`],
                ["thirdparty", `第三方源 (${thirdPartyAriaPlugins.length + communityScripts.length})`],
                ["enabled", "仅已启用"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setOriginFilter(value)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition",
                  originFilter === value
                    ? "bg-[var(--text-primary)] text-[var(--page)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--canvas-wash)] hover:text-[var(--text-primary)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {embedded && killSwitch && (
              <Badge className="h-7 px-2.5 text-[11px] font-normal">
                <ShieldCheck className="mr-1 size-3 text-emerald-600" />
                安全吊销表 rev.{killSwitch.revision}
              </Badge>
            )}
            {(plugins.length > 0 || communityScripts.length > 0) && (
              <div className="relative w-full sm:w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--text-secondary)]" />
                <Input
                  type="search"
                  aria-label="筛选已安装插件"
                  placeholder="筛选已安装…"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  className="h-8 rounded-full border-transparent bg-[var(--canvas-wash)] pl-8 text-xs"
                />
              </div>
            )}
            {embedded && (
              <Button
                size="sm"
                disabled={installing}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                {installing ? "安装中…" : "安装 .aria"}
              </Button>
            )}
          </div>
        </div>
      )}

      {dragActive && (
        <div className="rounded-xl border-2 border-dashed border-[var(--aria-accent)]/50 bg-[var(--aria-accent)]/10 px-4 py-3 text-center text-xs font-medium text-[var(--text-primary)]">
          松开鼠标即可安装 .aria 插件包
        </div>
      )}

      {pendingExpansion && (
        <div
          role="alertdialog"
          aria-label="插件权限升级确认"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-semibold">
                {pendingExpansion.fileName} 请求新增权限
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
                  disabled={installing}
                  onClick={() =>
                    void handleInstallFile(
                      pendingExpansion.file,
                      pendingExpansion.fileName,
                      true,
                    )
                  }
                >
                  确认授权并升级
                </Button>
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={installing}
                  onClick={() => setPendingExpansion(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-200"
        >
          <span>{error}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refresh()}
              className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium hover:bg-rose-500/25"
            >
              重试
            </button>
            <button type="button" onClick={() => setError(null)} aria-label="关闭提示">
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-200">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} aria-label="关闭通知">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {section !== "community" && (
        <div className="space-y-6">
          {filteredOfficialPlugins.length > 0 && (
            <section className="space-y-3" aria-label="官方源插件列表">
              <div className="flex items-baseline gap-2 px-1">
                <h3 className="text-[13px] font-medium text-[var(--text-secondary)]">
                  官方扩展
                </h3>
                <span className="text-[11px] tabular-nums text-[var(--text-secondary)] opacity-65">
                  {filteredOfficialPlugins.length}
                </span>
              </div>
              <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
                {filteredOfficialPlugins.map((plugin) => renderPackagePluginCard(plugin, true))}
              </div>
            </section>
          )}

          {section === "official" && !error && filteredOfficialPlugins.length === 0 && filteredThirdPartyAriaPlugins.length === 0 && (
            <div className="settings-inline-well flex flex-col items-center justify-center gap-2 rounded-2xl px-5 py-8 text-center">
              <Package className="size-7 text-[var(--text-secondary)] opacity-60" />
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {loading ? "正在读取已安装插件…" : "尚未安装 .aria 插件包"}
              </p>
              <p className="max-w-md text-xs leading-5 text-[var(--text-secondary)]">
                可将 .aria 插件包拖入此处，或点击右上角「安装 .aria」导入。
              </p>
            </div>
          )}

          {section === "all" &&
            !error &&
            filteredOfficialPlugins.length === 0 &&
            filteredThirdPartyAriaPlugins.length === 0 &&
            filteredCommunityScripts.length === 0 && (
              <div className="settings-inline-well flex flex-col items-center justify-center gap-2 rounded-2xl px-5 py-8 text-center">
                <Package className="size-7 text-[var(--text-secondary)] opacity-60" />
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  {loading ? "正在读取已安装插件…" : "尚未安装任何插件"}
                </p>
                <p className="max-w-md text-xs leading-5 text-[var(--text-secondary)]">
                  前往「官方商城」或「第三方插件」获取扩展，或直接拖入本地 .aria 插件包。
                </p>
              </div>
            )}
        </div>
      )}

      {section !== "official" && (filteredThirdPartyAriaPlugins.length > 0 || filteredCommunityScripts.length > 0 || section === "community") && (
        <div className={cn(section === "all" && "space-y-3 border-t border-black/[0.06] pt-5 dark:border-white/[0.08]")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2 px-1">
              <h3 className="text-[13px] font-medium text-[var(--text-secondary)]">
                第三方扩展与脚本
              </h3>
              <span className="text-[11px] tabular-nums text-[var(--text-secondary)] opacity-65">
                {filteredThirdPartyAriaPlugins.length + filteredCommunityScripts.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={scriptInputRef}
                type="file"
                accept=".js"
                aria-label="选择社区 .js 脚本"
                className="hidden"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  e.target.value = "";
                  if (selected) void handleInstallCommunityScriptFile(selected);
                }}
              />
              <Button
                size="sm"
                variant="subtle"
                disabled={installing}
                onClick={() => scriptInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                导入 .js 脚本
              </Button>
            </div>
          </div>

          {filteredThirdPartyAriaPlugins.length === 0 && filteredCommunityScripts.length === 0 ? (
            <p className="settings-inline-well mt-2 rounded-xl px-3.5 py-3 text-xs text-[var(--text-secondary)]">
              尚未安装第三方脚本，可从上方示例、订阅源安装或导入本地 .js 脚本。
            </p>
          ) : (
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
              {filteredThirdPartyAriaPlugins.map((plugin) => renderPackagePluginCard(plugin, false))}
              {filteredCommunityScripts.map((script) => renderCommunityScriptCard(script))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
