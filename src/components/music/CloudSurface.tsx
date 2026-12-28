import { useMemo, useState, type ReactNode } from "react";
import { Cloud, HardDrive, ListEnd, LoaderCircle, Play, RefreshCw } from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import type { Track } from "@/data/music";
import type { CloudLibraryState } from "@/hooks/useCloudLibrary";
import { formatAudioDetail } from "@/lib/playerPresentation";
import { useVirtualRows } from "@/lib/virtualRows";
import { cn } from "@/lib/utils";
import { AddToPlaylistButton } from "./PlaylistActions";
import { CopyableTrackText, CoverArt, EmptyState } from "./shared";
import { useTrackContextMenu } from "./TrackContextMenu";

export function CloudSurface({
  cloudTracks, visibleTracks, items, count, size, maxSize, more, loaded,
  loading, error, accessExpired, query, setQuery, refreshCloud, loadMoreCloud, retryCloud,
  resolveCloudTrack, connected, activeTrackId, onPickTrack, onPlayNext, onRequireLogin, onOpenPrivateCloud, headerTabs,
}: CloudLibraryState & {
  connected: boolean;
  activeTrackId: string;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onPlayNext?: (id: string) => void;
  onRequireLogin: () => void;
  onOpenPrivateCloud?: () => void;
  headerTabs?: ReactNode;
}) {
  const trackMenu = useTrackContextMenu();
  const [pendingTrackId, setPendingTrackId] = useState<string | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const [failedTrack, setFailedTrack] = useState<Track | null>(null);
  const virtual = useVirtualRows({ count: visibleTracks.length, rowHeight: 80, overscan: 8 });
  const metadata = useMemo(() => new Map(items.map((item) => [`netease:${item.track.id}`, item])), [items]);
  const searching = Boolean(query.trim());
  const progress = maxSize && size != null ? Math.min(100, Math.max(0, size / maxSize * 100)) : null;

  async function playTrack(track: Track) {
    if (pendingTrackId) return;
    setPendingTrackId(track.id);
    setPlayError(null);
    setFailedTrack(null);
    try {
      const resolved = await resolveCloudTrack(track.id);
      onPickTrack(resolved.id, visibleTracks.map((item) => item.id === resolved.id ? resolved : item));
    } catch (cause) {
      setPlayError(cause instanceof Error ? cause.message : "这首云盘歌曲暂时无法读取，请刷新后重试");
      setFailedTrack(track);
    } finally {
      setPendingTrackId(null);
    }
  }

  return (
    <section className="aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7" aria-label="音乐云盘">
      <header className="aria-page-header flex shrink-0 flex-wrap items-center justify-between gap-4 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">音乐云盘</h1>
            <p className="mt-1 flex items-center gap-2.5 text-xs text-neutral-500 tabular-nums">
              {connected ? (
                <>
                  <span>{loaded ? `${count.toLocaleString()} 首歌曲` : "读取中…"}</span>
                  {size != null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatBytes(size)}
                        {maxSize != null && ` / ${formatBytes(maxSize)}`}
                      </span>
                    </>
                  )}
                  {progress != null && (
                    <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-black/[0.06] sm:inline-block dark:bg-white/[0.08]" title={`已使用 ${Math.round(progress)}%`}>
                      <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${progress}%` }} />
                    </span>
                  )}
                </>
              ) : (
                <span>未连接网易云</span>
              )}
            </p>
          </div>
          {headerTabs}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {connected && (
            <Button variant="glass" size="sm" disabled={loading} onClick={() => { setPlayError(null); void refreshCloud(); }} aria-label="刷新云盘">
              <RefreshCw className={cn(loading && "animate-spin")} />
              刷新
            </Button>
          )}
        </div>
      </header>

      {!connected ? (
        <div className="aria-flat-well mt-6 flex min-h-0 flex-1 flex-col items-center justify-center gap-4 rounded-2xl p-8 text-center">
          <Cloud className="size-10 text-neutral-400" />
          <p className="text-sm text-neutral-500">未登录网易云，可直接前往私有云或登录网易云账号</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {onOpenPrivateCloud && (
              <Button variant="glass" size="sm" onClick={onOpenPrivateCloud}>
                <HardDrive className="size-3.5" />
                前往私有云
              </Button>
            )}
            <Button size="sm" onClick={onRequireLogin}>登录网易云</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4 flex shrink-0 flex-wrap items-center gap-3">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索云盘歌曲、歌手或文件名"
              ariaLabel="搜索云盘歌曲"
              clearAriaLabel="清空云盘搜索"
              maxLength={120}
              pill={false}
              className="min-w-0 flex-1"
            />
            <span className="hidden text-xs text-neutral-400 tabular-nums md:inline" aria-live="polite">
              {searching
                ? `${visibleTracks.length} 首匹配 / ${cloudTracks.length.toLocaleString()}`
                : `已载入 ${cloudTracks.length.toLocaleString()} 首`}
            </span>
            <Button size="sm" disabled={!visibleTracks.length || Boolean(pendingTrackId)} onClick={() => { const first = visibleTracks[0]; if (first) void playTrack(first); }}>
              <Play className="fill-current" /> 播放{searching ? "结果" : "全部"}
            </Button>
          </div>

          {(error || playError) && (
            <div role="alert" className="mt-3 flex shrink-0 items-center justify-between gap-3 rounded-xl bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              <span>{error || playError}</span>
              <Button variant="ghost" size="sm" onClick={() => { if (accessExpired) onRequireLogin(); else if (error) void retryCloud(); else if (failedTrack) void playTrack(failedTrack); }}>
                {accessExpired ? "重新登录" : "重试"}
              </Button>
            </div>
          )}

          <div ref={virtual.containerRef} className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
            <div className="relative" style={{ height: virtual.totalHeight }}>
              {virtual.rows.map(({ index, offsetTop }) => {
                const track = visibleTracks[index];
                if (!track) return null;
                const file = metadata.get(track.id);
                const pending = pendingTrackId === track.id;
                return (
                  <div
                    key={track.id}
                    role="button"
                    tabIndex={0}
                    data-track-context-row="true"
                    aria-label={`播放 ${track.title}`}
                    aria-busy={pending}
                    onClick={() => void playTrack(track)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      trackMenu?.open(event, track, visibleTracks);
                    }}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void playTrack(track);
                      }
                    }}
                    className={cn(
                      "aria-flat-row absolute left-0 right-0 grid h-[76px] grid-cols-[1.75rem_3.5rem_minmax(0,1fr)_minmax(7rem,0.45fr)_auto] items-center gap-3 rounded-xl px-3 text-left",
                      activeTrackId === track.id && "is-current",
                    )}
                    style={{ top: offsetTop }}
                  >
                    <span className="flex justify-center text-xs text-neutral-400 tabular-nums">
                      {pending ? <LoaderCircle className="size-4 animate-spin" /> : String(index + 1).padStart(2, "0")}
                    </span>
                    <CoverArt track={track} className="size-14 rounded-xl" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        <CopyableTrackText track={track} field="title">{track.title}</CopyableTrackText>
                      </p>
                      <p className="mt-0.5 truncate text-xs text-neutral-500">
                        <CopyableTrackText track={track} field="artist">{track.artist}</CopyableTrackText>
                      </p>
                    </div>
                    <div className="min-w-0 text-xs text-neutral-400">
                      <p className="truncate" title={file?.fileName}>{file?.fileName || track.album}</p>
                      <p className="mt-0.5 truncate tabular-nums">
                        {formatBytes(file?.fileSize)}
                        {file?.uploadedAt ? ` · ${new Date(file.uploadedAt).toLocaleDateString("zh-CN")}` : ""}
                      </p>
                    </div>
                    <span className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
                      <span className="mr-2 hidden shrink-0 whitespace-nowrap text-xs text-neutral-400 tabular-nums sm:inline">{formatAudioDetail(track)}</span>
                      {onPlayNext && (
                        <button
                          type="button"
                          className="flex size-8 items-center justify-center rounded-full text-neutral-400 transition hover:bg-black/[0.05] hover:text-neutral-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
                          title="下一首播放"
                          aria-label={`下一首播放：${track.title}`}
                          onClick={() => onPlayNext(track.id)}
                        >
                          <ListEnd className="size-4" />
                        </button>
                      )}
                      <AddToPlaylistButton track={track} />
                    </span>
                  </div>
                );
              })}
            </div>
            {loaded && !loading && !visibleTracks.length && !error && (
              <EmptyState text={searching ? "没有找到匹配的云盘歌曲，试试其他歌曲名、歌手或文件名。" : "云盘里还没有音乐。上传到网易云音乐云盘后，在这里刷新即可播放。"} />
            )}
          </div>
          {more && !searching && (
            <div className="flex shrink-0 justify-center pt-3">
              <Button variant="glass" size="sm" disabled={loading} onClick={() => void loadMoreCloud()}>
                {loading && <LoaderCircle className="animate-spin" />}
                加载更多 · {cloudTracks.length} / {count}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function formatBytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "大小未知";
  if (value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index > 0 ? 1 : 0)} ${units[index]}`;
}
