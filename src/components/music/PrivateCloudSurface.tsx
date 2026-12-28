import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronDown,
  Cloud,
  Disc3,
  FolderSync,
  HardDrive,
  Info,
  ListEnd,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Trash2,
  Wifi,
  X,
} from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { CanvasDialog } from "@/components/ui/dialog";
import { FormField, Input, PasswordInput, SearchInput } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { Track } from "@/data/music";
import { api, type PrivateCloudInstancePublic, type PrivateCloudUpsertPayload } from "@/lib/api";
import { formatAudioDetail } from "@/lib/playerPresentation";
import { useVirtualRows } from "@/lib/virtualRows";
import { cn } from "@/lib/utils";
import { SourceBadge } from "./SourceLogos";
import { AddToPlaylistButton } from "./PlaylistActions";
import { CopyableTrackText, CoverArt, EmptyState } from "./shared";
import { useTrackContextMenu } from "./TrackContextMenu";

type QualityFilter = "all" | "hires" | "lossless" | "high";

type QuickPreset = {
  id: "alist" | "navidrome" | "nas" | "jianguoyun";
  kind: "subsonic" | "webdav";
  title: string;
  shortTitle: string;
  subtitle: string;
  defaultName: string;
  defaultUrl: string;
  placeholderUrl: string;
  defaultRootPath: string;
  helperTip: string;
};

const QUICK_PRESETS: QuickPreset[] = [
  {
    id: "alist",
    kind: "webdav",
    title: "Alist 网盘",
    shortTitle: "Alist 网盘",
    subtitle: "WebDAV 挂载网盘直连",
    defaultName: "Alist 网盘",
    defaultUrl: "http://127.0.0.1:5244/dav",
    placeholderUrl: "http://你的IP:5244/dav",
    defaultRootPath: "/",
    helperTip: "Alist 地址末尾通常需要保留 /dav，用户名与密码请在 Alist 后台用户管理中查看。",
  },
  {
    id: "navidrome",
    kind: "subsonic",
    title: "Navidrome / OpenSubsonic",
    shortTitle: "Navidrome",
    subtitle: "OpenSubsonic / Gonic 曲库",
    defaultName: "家庭 Navidrome",
    defaultUrl: "http://192.168.1.100:4533",
    placeholderUrl: "http://192.168.1.100:4533",
    defaultRootPath: "/",
    helperTip: "直接粘贴网页登录地址（无需去掉 #/app 后缀，Aria 会自动识别）并填写你的登录账号密码。",
  },
  {
    id: "nas",
    kind: "webdav",
    title: "家用 NAS (WebDAV)",
    shortTitle: "家用 NAS",
    subtitle: "群晖 / 飞牛 / 极空间",
    defaultName: "家庭 NAS 音乐库",
    defaultUrl: "http://192.168.1.100:5005",
    placeholderUrl: "http://192.168.1.100:5005",
    defaultRootPath: "/Music",
    helperTip: "先在 NAS 套件中心启用 WebDAV Server，再填写局域网地址及音乐所在文件夹路径（如 /Music）。",
  },
  {
    id: "jianguoyun",
    kind: "webdav",
    title: "坚果云 WebDAV",
    shortTitle: "坚果云",
    subtitle: "云端曲库与配置漫游",
    defaultName: "坚果云 WebDAV",
    defaultUrl: "https://dav.jianguoyun.com/dav",
    placeholderUrl: "https://dav.jianguoyun.com/dav",
    defaultRootPath: "/Aria",
    helperTip: "请在坚果云网页版「账户信息 → 安全选项 → 第三方应用管理」中生成专用应用密码，不可用登录密码。",
  },
];

function cleanPastedUrl(raw: string, kind: "subsonic" | "webdav"): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withScheme);
    parsed.hash = "";
    parsed.search = "";
    if (kind === "subsonic") {
      parsed.pathname = parsed.pathname.replace(/\/+(?:app|rest|login)(?:\/.*)?$/i, "") || "/";
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed;
  }
}

function detectPresetForInstance(item: PrivateCloudInstancePublic): QuickPreset["id"] {
  if (item.kind === "subsonic") return "navidrome";
  const lower = item.baseUrl.toLowerCase();
  if (lower.includes("jianguoyun")) return "jianguoyun";
  if (lower.includes(":5244") || lower.endsWith("/dav") || lower.includes("/dav/")) return "alist";
  return "nas";
}

export function filterPrivateCloudTracks(
  tracks: Track[],
  instances: PrivateCloudInstancePublic[],
  selectedInstanceId: string,
  qualityFilter: QualityFilter,
  searchFilter: string,
): Track[] {
  const q = searchFilter.trim().toLowerCase();
  const selectedInstance =
    selectedInstanceId !== "all"
      ? instances.find((item) => item.id === selectedInstanceId) ?? null
      : null;

  return tracks.filter((track) => {
    if (selectedInstance) {
      if (selectedInstance.kind === "subsonic") {
        if (!track.providerId?.startsWith(`${selectedInstance.id}:`)) return false;
      } else {
        if (track.source !== "webdav") return false;
        if (track.privateCloudInstanceId && track.privateCloudInstanceId !== selectedInstance.id) {
          return false;
        }
      }
    }
    if (qualityFilter === "hires" && track.quality !== "Hi-Res" && track.quality !== "臻品") {
      return false;
    }
    if (
      qualityFilter === "lossless" &&
      track.quality !== "Hi-Res" &&
      track.quality !== "臻品" &&
      track.quality !== "FLAC" &&
      track.quality !== "Lossless"
    ) {
      return false;
    }
    if (qualityFilter === "high" && track.quality === "128K") {
      return false;
    }
    if (!q) return true;
    return `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(q);
  });
}

export function PrivateCloudSurface({
  instances,
  tracks,
  loading,
  error,
  activeTrackId,
  onRefreshInstances,
  onRefreshTracks,
  onPickTrack,
  onPlayNext,
  onNotice,
  headerTabs,
}: {
  instances: PrivateCloudInstancePublic[];
  tracks: Track[];
  loading: boolean;
  error: string | null;
  activeTrackId?: string;
  onRefreshInstances: () => Promise<void>;
  onRefreshTracks: (instanceId?: string) => Promise<void>;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onPlayNext: (id: string) => void;
  onNotice: (message: string) => void;
  headerTabs?: ReactNode;
}) {
  const confirm = useConfirm();
  const trackMenu = useTrackContextMenu();

  const [selectedInstanceId, setSelectedInstanceId] = useState<string>("all");
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>("all");
  const [searchFilter, setSearchFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activePresetId, setActivePresetId] = useState<QuickPreset["id"]>("navidrome");
  const [kind, setKind] = useState<"subsonic" | "webdav">("subsonic");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [rootPath, setRootPath] = useState("/");
  const [mobileTranscodeBitrate, setMobileTranscodeBitrate] = useState(192);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [draftTesting, setDraftTesting] = useState(false);
  const [draftStatus, setDraftStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [testBadges, setTestBadges] = useState<Record<string, { ok: boolean; label: string }>>({});

  function applyPreset(preset: QuickPreset) {
    setActivePresetId(preset.id);
    setKind(preset.kind);
    if (!editingId) {
      setName(preset.defaultName);
      setBaseUrl(preset.defaultUrl);
      setRootPath(preset.defaultRootPath);
    }
    setDraftStatus(null);
  }

  function openCreateWithPreset(preset: QuickPreset = QUICK_PRESETS[0]) {
    setEditingId(null);
    setActivePresetId(preset.id);
    setKind(preset.kind);
    setName(preset.defaultName);
    setBaseUrl(preset.defaultUrl);
    setUsername("");
    setPassword("");
    setRootPath(preset.defaultRootPath);
    setMobileTranscodeBitrate(192);
    setShowAdvanced(false);
    setDraftStatus(null);
    setFormOpen(true);
  }

  function openEdit(item: PrivateCloudInstancePublic) {
    setEditingId(item.id);
    setActivePresetId(detectPresetForInstance(item));
    setKind(item.kind);
    setName(item.name);
    setBaseUrl(item.baseUrl);
    setUsername(item.username);
    setPassword("");
    setRootPath(item.rootPath || "/");
    setMobileTranscodeBitrate(item.mobileTranscodeBitrate ?? 192);
    setShowAdvanced(false);
    setDraftStatus(null);
    setFormOpen(true);
  }

  async function handleDraftTest() {
    if (!baseUrl.trim()) {
      setDraftStatus({ ok: false, text: "请先填写服务器地址（例如 http://192.168.1.100:4533 或 5244/dav）。" });
      return;
    }
    const cleaned = cleanPastedUrl(baseUrl, kind);
    if (cleaned) setBaseUrl(cleaned);
    setDraftTesting(true);
    setDraftStatus(null);
    try {
      const res = await api.testPrivateCloudDraft({
        ...(editingId ? { instanceId: editingId } : {}),
        kind,
        name: name.trim() || "测试实例",
        baseUrl: cleaned || baseUrl.trim(),
        username: username.trim(),
        ...(password ? { password } : {}),
        ...(kind === "webdav" ? { rootPath: rootPath.trim() || "/" } : { mobileTranscodeBitrate }),
      });
      if (res.normalizedUrl) setBaseUrl(res.normalizedUrl);
      if (res.ok) {
        const version = res.serverVersion ? `（${res.serverVersion}）` : "";
        setDraftStatus({ ok: true, text: `连接成功，延迟 ${res.latencyMs ?? 0}ms${version}` });
      } else {
        setDraftStatus({ ok: false, text: res.reason || "连接失败，请核对地址与账号密码。" });
      }
    } catch (err) {
      setDraftStatus({ ok: false, text: err instanceof Error ? err.message : "连接测试失败" });
    } finally {
      setDraftTesting(false);
    }
  }

  async function handleSave() {
    if (!baseUrl.trim()) {
      setDraftStatus({ ok: false, text: "请填写服务器地址" });
      return;
    }
    const cleaned = cleanPastedUrl(baseUrl, kind);
    setSaving(true);
    setDraftStatus(null);
    let saved: PrivateCloudInstancePublic;
    try {
      const payload: PrivateCloudUpsertPayload = {
        kind,
        name: name.trim() || (kind === "subsonic" ? "OpenSubsonic 服务器" : "WebDAV 网盘"),
        baseUrl: cleaned || baseUrl.trim(),
        username: username.trim(),
        ...(password ? { password } : {}),
        ...(kind === "webdav" ? { rootPath: rootPath.trim() || "/" } : { mobileTranscodeBitrate }),
      };
      saved = editingId
        ? (await api.updatePrivateCloudInstance(editingId, payload)).instance
        : (await api.createPrivateCloudInstance(payload)).instance;
    } catch (err) {
      setDraftStatus({ ok: false, text: err instanceof Error ? err.message : "保存实例失败" });
      setSaving(false);
      return;
    }

    setFormOpen(false);
    setSaving(false);
    setScanningId(saved.id);
    await onRefreshInstances();
    try {
      const scanRes = await api.scanPrivateCloudInstance(saved.id);
      onNotice(`${saved.name} 已连接并同步（发现 ${scanRes.progress.discovered} 首曲目）`);
    } catch {
      onNotice(`${saved.name} 配置已保存，点击「${saved.kind === "webdav" ? "增量扫库" : "同步曲库"}」即可拉取音乐`);
    } finally {
      setScanningId(null);
    }
    await onRefreshInstances();
    await onRefreshTracks();
    window.dispatchEvent(new Event("aria-sources-changed"));
  }

  async function handleTest(item: PrivateCloudInstancePublic) {
    setTestingId(item.id);
    try {
      const res = await api.testPrivateCloudInstance(item.id);
      if (res.ok) {
        const version = res.serverVersion ? ` · ${res.serverVersion}` : "";
        setTestBadges((prev) => ({
          ...prev,
          [item.id]: { ok: true, label: `${res.latencyMs ?? 0}ms${version}` },
        }));
      } else {
        setTestBadges((prev) => ({
          ...prev,
          [item.id]: { ok: false, label: res.reason || "连接失败" },
        }));
      }
    } catch (err) {
      setTestBadges((prev) => ({
        ...prev,
        [item.id]: { ok: false, label: err instanceof Error ? err.message : "连接失败" },
      }));
    } finally {
      setTestingId(null);
    }
  }

  async function handleScan(item: PrivateCloudInstancePublic) {
    setScanningId(item.id);
    try {
      const res = await api.scanPrivateCloudInstance(item.id);
      await onRefreshInstances();
      await onRefreshTracks();
      onNotice(
        `${item.name} 同步完成：发现 ${res.progress.discovered} 首（新增解析 ${res.progress.scanned}，跳过未变更 ${res.progress.skipped}）`,
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "扫描私有云曲库失败");
    } finally {
      setScanningId(null);
    }
  }

  async function handleDelete(item: PrivateCloudInstancePublic) {
    const ok = await confirm({
      title: `移除私有云实例“${item.name}”？`,
      description: "仅清除 Aria 内的实例配置与本地增量索引，不会删除远端 NAS 或服务器上的文件。",
      confirmLabel: "确认移除",
      tone: "danger",
    });
    if (!ok) return;
    await api.deletePrivateCloudInstance(item.id);
    if (selectedInstanceId === item.id) {
      setSelectedInstanceId("all");
    }
    await onRefreshInstances();
    await onRefreshTracks();
    window.dispatchEvent(new Event("aria-sources-changed"));
    onNotice(`已移除“${item.name}”`);
  }

  const filteredTracks = useMemo(
    () => filterPrivateCloudTracks(tracks, instances, selectedInstanceId, qualityFilter, searchFilter),
    [tracks, instances, selectedInstanceId, qualityFilter, searchFilter],
  );
  const virtual = useVirtualRows({ count: filteredTracks.length, rowHeight: 80, overscan: 8 });
  const currentPreset = QUICK_PRESETS.find((p) => p.id === activePresetId) ?? QUICK_PRESETS[0];
  const selectedInstance =
    selectedInstanceId !== "all" ? instances.find((item) => item.id === selectedInstanceId) ?? null : null;

  return (
    <section className="aria-page-shell cloud-library flex h-full min-h-0 flex-col overflow-hidden" aria-label="私有云曲库">
      <header className="aria-page-header flex shrink-0 flex-wrap items-center justify-between gap-4 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">私有云曲库</h1>
            <p className="mt-1 text-xs text-neutral-500 tabular-nums">
              {instances.length > 0 ? `${instances.length} 个实例 · ${tracks.length} 首曲目` : "WebDAV / OpenSubsonic"}
            </p>
          </div>
          {headerTabs}
        </div>
        <div className="cloud-toolbar">
          <Button variant="glass" size="sm" onClick={() => void onRefreshTracks()} disabled={loading} aria-busy={loading}>
            <RefreshCw className={cn(loading && "animate-spin")} />
            刷新
          </Button>
          <Button variant="default" size="sm" onClick={() => openCreateWithPreset(QUICK_PRESETS[0])}>
            <Plus />
            添加实例
          </Button>
        </div>
      </header>

      {instances.length === 0 ? (
        <div className="cloud-setup scrollbar-thin">
          <h2>选择要连接的服务</h2>
          <div className="cloud-preset-grid">
          {QUICK_PRESETS.map((preset) => {
            const Icon = { alist: Cloud, navidrome: Disc3, nas: Server, jianguoyun: HardDrive }[preset.id];
            return (
            <button
              key={preset.id}
              type="button"
              onClick={() => openCreateWithPreset(preset)}
              className="cloud-preset"
              data-preset={preset.id}
            >
              <span className="cloud-preset-header">
                <span className="cloud-preset-icon"><Icon className="size-6" /></span>
                <ArrowRight className="size-5" />
              </span>
              <strong>{preset.title}</strong>
              <span className="cloud-preset-description">{preset.subtitle}</span>
            </button>
            );
          })}
          </div>
          <p>连接后可以在这里浏览和播放曲库。账号凭据只保存在本机。</p>
        </div>
      ) : (
        <div className="cloud-instances mt-4 flex shrink-0 flex-col gap-2.5">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedInstanceId("all")}
              className={cn(
                "aria-chip shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium tabular-nums",
                selectedInstanceId === "all" && "is-active",
              )}
            >
              全部实例 · {tracks.length}
            </button>
            {instances.map((item) => {
              const badge = testBadges[item.id];
              const isSelected = selectedInstanceId === item.id;
              return (
                <div
                  key={item.id}
                  className={cn(
                    "cloud-instance",
                    isSelected && "is-active",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedInstanceId((prev) => (prev === item.id ? "all" : item.id))}
                    className="cloud-instance-name"
                    aria-pressed={isSelected}
                    title={item.baseUrl}
                  >
                    {item.kind === "subsonic" ? (
                      <Cloud className="size-3.5 text-[var(--accent)]" />
                    ) : (
                      <HardDrive className="size-3.5 text-[var(--accent)]" />
                    )}
                    <span className="max-w-[10rem] truncate text-xs font-semibold">{item.name}</span>
                    <span className="text-[10px] font-medium text-neutral-400">
                      {item.kind === "subsonic" ? "OpenSubsonic" : "WebDAV"}
                    </span>
                    <span className="text-[11px] text-neutral-400 tabular-nums">{item.trackCount ?? 0}</span>
                    {badge && (
                      <span
                        className={cn(
                          "text-[10px] font-medium tabular-nums",
                          badge.ok ? "text-emerald-600 dark:text-emerald-300" : "text-rose-500",
                        )}
                      >
                        {badge.label}
                      </span>
                    )}
                  </button>
                  <div className="cloud-instance-actions">
                    <button
                      type="button"
                      onClick={() => void handleScan(item)}
                      disabled={scanningId === item.id || item.scanning}
                      title={item.kind === "webdav" ? "增量扫库" : "同步曲库"}
                      aria-label={`${item.kind === "webdav" ? "增量扫库" : "同步曲库"} ${item.name}`}
                      className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition hover:bg-black/[0.06] hover:text-neutral-900 dark:hover:bg-white/[0.1] dark:hover:text-white"
                    >
                      {scanningId === item.id || item.scanning ? (
                        <LoaderCircle className="size-3 animate-spin" />
                      ) : (
                        <FolderSync className="size-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTest(item)}
                      disabled={testingId === item.id}
                      title="测速"
                      aria-label={`测速 ${item.name}`}
                      className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition hover:bg-black/[0.06] hover:text-neutral-900 dark:hover:bg-white/[0.1] dark:hover:text-white"
                    >
                      {testingId === item.id ? (
                        <LoaderCircle className="size-3 animate-spin" />
                      ) : (
                        <Wifi className="size-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      title="配置"
                      aria-label={`配置 ${item.name}`}
                      className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition hover:bg-black/[0.06] hover:text-neutral-900 dark:hover:bg-white/[0.1] dark:hover:text-white"
                    >
                      <Settings2 className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      title="移除"
                      aria-label={`删除 ${item.name}`}
                      className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition hover:bg-rose-500/12 hover:text-rose-500"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedInstance && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-neutral-400">
              <span className="truncate">
                {selectedInstance.name} · {selectedInstance.baseUrl}
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleScan(selectedInstance)}
                  className="font-medium text-[var(--accent)] hover:underline"
                >
                  {selectedInstance.kind === "webdav" ? "增量扫库" : "同步曲库"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedInstanceId("all")}
                  className="hover:text-neutral-700 dark:hover:text-neutral-200"
                >
                  显示全部
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2.5" hidden={!instances.length && !tracks.length}>
        <div className="aria-segment inline-flex flex-wrap items-center gap-1 rounded-full p-1">
          {(
            [
              ["all", "全部"],
              ["hires", "Hi-Res"],
              ["lossless", "无损"],
              ["high", "高码率"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setQualityFilter(value)}
              className={cn(
                "aria-segment-item rounded-full px-3 py-1 text-xs font-medium",
                qualityFilter === value && "is-active",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          <SearchInput
            value={searchFilter}
            onChange={setSearchFilter}
            placeholder={`筛选曲库（${filteredTracks.length} 首）`}
            ariaLabel="筛选私有云曲库"
            clearAriaLabel="清空筛选"
            size="sm"
            className="w-full max-w-xs"
          />
          {filteredTracks.length > 0 && (
            <Button
              size="sm"
              variant="subtle"
              onClick={() => filteredTracks[0] && onPickTrack(filteredTracks[0].id, filteredTracks)}
            >
              <Play className="size-3.5 fill-current" />
              播放全部
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-3 shrink-0 rounded-xl bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      <div ref={virtual.containerRef} className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto pr-1" hidden={!instances.length && !tracks.length && !loading}>
        {filteredTracks.length === 0 ? (
          <EmptyState
            text={
              loading
                ? "正在加载私有云曲库…"
                : instances.length === 0
                  ? "选择上方任意一种服务模板快速接入，保存后会自动同步无损曲目。"
                  : "当前筛选条件下暂无曲目；可尝试同步曲库或切换筛选条件。"
            }
          />
        ) : (
          <div className="relative" style={{ height: virtual.totalHeight }}>
            {virtual.rows.map(({ index, offsetTop }) => {
              const track = filteredTracks[index];
              if (!track) return null;
              const active = track.id === activeTrackId;
              return (
                <div
                  key={track.id}
                  role="button"
                  tabIndex={0}
                  data-track-context-row="true"
                  aria-label={`播放 ${track.title}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    trackMenu?.open(event, track, filteredTracks);
                  }}
                  onClick={() => onPickTrack(track.id, filteredTracks)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onPickTrack(track.id, filteredTracks);
                    }
                  }}
                  style={{ top: offsetTop }}
                  className={cn(
                    "aria-flat-row absolute left-0 right-0 grid h-[76px] cursor-pointer grid-cols-[1.75rem_3.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 text-left",
                    active && "is-current",
                  )}
                >
                  <span className="text-center text-xs text-neutral-400 tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <CoverArt track={track} className="size-14 shrink-0 rounded-xl" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <CopyableTrackText track={track} field="title" className="min-w-0 flex-1 text-base font-semibold">
                        {track.title}
                      </CopyableTrackText>
                      <SourceBadge source={track.source} compact />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-neutral-500">
                      <CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText>
                      {" · "}
                      {track.album}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-xs text-neutral-500" onClick={(e) => e.stopPropagation()}>
                    <span className="mr-1 hidden shrink-0 whitespace-nowrap text-neutral-400 tabular-nums sm:inline">{formatAudioDetail(track)}</span>
                    <span className="w-11 text-right tabular-nums">{track.duration}</span>
                    <button
                      type="button"
                      className="flex size-8 items-center justify-center rounded-full text-neutral-400 transition hover:bg-black/[0.05] hover:text-neutral-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
                      title="下一首播放"
                      aria-label={`下一首播放：${track.title}`}
                      onClick={() => onPlayNext(track.id)}
                    >
                      <ListEnd className="size-4" />
                    </button>
                    <AddToPlaylistButton track={track} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <CanvasDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        busy={saving}
        labelledBy="private-cloud-dialog-title"
        maxWidthClassName="max-w-xl"
        sheetClassName="cloud-connect scrollbar-thin"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
          <h2 id="private-cloud-dialog-title" className="text-xl font-semibold tracking-tight">
              {editingId ? "配置私有云实例" : "连接私有云"}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              直连本地 NAS、Alist 或 OpenSubsonic 曲库，凭据仅在本地加密保存
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            disabled={saving}
            onClick={() => setFormOpen(false)}
            aria-label="关闭"
            className="size-8 shrink-0"
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="mt-5 space-y-3.5 text-sm">
          {!editingId && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">服务类型</p>
              <div className="aria-segment grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4">
                {QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={cn(
                      "aria-segment-item rounded-lg px-2 py-1.5 text-center text-xs font-medium",
                      activePresetId === preset.id && "is-active",
                    )}
                  >
                    {preset.shortTitle}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="aria-flat-well flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--accent)]" />
            <span>{currentPreset.helperTip}</span>
          </div>

          <FormField label="显示名称">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：家里的 Alist"
            />
          </FormField>

          <FormField label="服务器地址">
            <Input
              value={baseUrl}
              onChange={(e) => {
                setBaseUrl(e.target.value);
                if (draftStatus) setDraftStatus(null);
              }}
              onBlur={() => {
                const cleaned = cleanPastedUrl(baseUrl, kind);
                if (cleaned) setBaseUrl(cleaned);
              }}
              placeholder={currentPreset.placeholderUrl}
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="账号（用户名）">
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
              />
            </FormField>
            <FormField label={`密码${editingId ? "（留空不变）" : ""}`}>
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="本地加密保存"
              />
            </FormField>
          </div>

          {kind === "webdav" && (
            <FormField label="音乐文件夹路径" hint="默认根目录 /">
              <Input
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="/Music"
              />
            </FormField>
          )}

          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <ChevronDown className={cn("size-3.5 transition-transform", showAdvanced && "rotate-180")} />
              {kind === "subsonic" ? "高级选项（协议切换与移动端省流量转码）" : "高级选项（协议类型切换）"}
            </button>
            {showAdvanced && (
              <div className="mt-2 space-y-2.5 rounded-xl border border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">底层协议</span>
                  <div className="aria-segment flex gap-1 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => setKind("subsonic")}
                      className={cn(
                        "aria-segment-item rounded-md px-2.5 py-1 text-xs",
                        kind === "subsonic" && "is-active",
                      )}
                    >
                      OpenSubsonic
                    </button>
                    <button
                      type="button"
                      onClick={() => setKind("webdav")}
                      className={cn(
                        "aria-segment-item rounded-md px-2.5 py-1 text-xs",
                        kind === "webdav" && "is-active",
                      )}
                    >
                      WebDAV
                    </button>
                  </div>
                </div>
                {kind === "subsonic" && (
                  <FormField label="移动端标准档转码上限" hint="kbps">
                    <Input
                      type="number"
                      min={64}
                      max={320}
                      step={32}
                      value={mobileTranscodeBitrate}
                      onChange={(e) => setMobileTranscodeBitrate(Number(e.target.value) || 192)}
                    />
                  </FormField>
                )}
              </div>
            )}
          </div>

          {draftStatus && (
            <p
              role="status"
              className={cn(
                "rounded-xl px-3.5 py-2.5 text-xs",
                draftStatus.ok
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/12 text-rose-600 dark:text-rose-300",
              )}
            >
              {draftStatus.text}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          <Button variant="subtle" size="sm" onClick={() => void handleDraftTest()} disabled={draftTesting || saving}>
            {draftTesting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Wifi className="size-3.5" />}
            {draftTesting ? "测试中…" : "测试连接"}
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button variant="default" size="sm" onClick={() => void handleSave()} disabled={saving}>
              {saving && <LoaderCircle className="size-3.5 animate-spin" />}
              {saving ? "保存中…" : "保存并同步曲库"}
            </Button>
          </div>
        </div>
      </CanvasDialog>
    </section>
  );
}
