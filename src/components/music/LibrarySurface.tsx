import { useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Album, ArrowLeft, Disc3, FolderInput, FolderOpen, Languages, ListEnd, ListMusic, ListPlus, Play, RefreshCw, X } from "lucide-react";
import type { LyricCandidate, Track } from "@/data/music";
import { api } from "@/lib/api";
import { formatAudioDetail } from "@/lib/playerPresentation";
import { useVirtualRows } from "@/lib/virtualRows";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CoverArt, CopyableTrackText, EmptyState } from "./shared";
import { LocalMetadataPanel, type LocalMetadataUpdated } from "./LocalMetadataPanel";
import { usePlaylistActions } from "./PlaylistActions";
import { useTrackContextMenu } from "./TrackContextMenu";

type LibrarySurfaceProps = {
  folderName: string;
  onChooseFolder: () => void;
  scanProgress?: { phase: string; processed: number; total: number; status: string; error?: string | null } | null;
  tracks: Track[];
  libraryMeta: { roots: string[]; updatedAt: string | null };
  activeTrackId: string;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onEnqueueTracks?: (tracks: Track[]) => void;
  onScanPath: (folderPath: string) => Promise<unknown>;
  onScanCd: (qualityMode: "high" | "low") => Promise<void>;
  onLyricsBound: (trackId: string, lyrics: Track["lyrics"], candidateId?: string) => void;
  onArtworkBound: (trackId: string, coverUrl?: string | null) => void;
  onMetadataUpdated: LocalMetadataUpdated;
};

type LocalAlbumGroup = {
  key: string;
  title: string;
  artist: string;
  coverTrack: Track;
  tracks: Track[];
  totalDuration: string;
  mediaKind: Track["mediaKind"];
};

export function LibrarySurface({
  folderName,
  onChooseFolder,
  scanProgress,
  tracks: libraryTracks,
  libraryMeta,
  activeTrackId,
  onPickTrack,
  onEnqueueTracks,
  onScanPath,
  onScanCd,
  onLyricsBound,
  onArtworkBound,
  onMetadataUpdated,
}: LibrarySurfaceProps) {
  const [lookupOpen, setLookupOpen] = useState(false);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [pathInputOpen, setPathInputOpen] = useState(false);
  const [boundCandidateId, setBoundCandidateId] = useState<string | null>(null);
  const [scanPath, setScanPath] = useState("");
  const [scanState, setScanState] = useState<"idle" | "scanning" | "error">("idle");
  const [cdScanState, setCdScanState] = useState<"idle" | "scanning" | "error">("idle");
  const [cdReadQuality, setCdReadQuality] = useState<"high" | "low">("high");
  const [mode, setMode] = useState<"tracks" | "albums" | "cds">("albums");
  const fileTracks = useMemo(() => libraryTracks.filter((track) => track.mediaKind !== "audio-cd"), [libraryTracks]);
  const cdTracks = useMemo(() => libraryTracks.filter((track) => track.mediaKind === "audio-cd"), [libraryTracks]);
  const albums = useMemo(() => createAlbumGroups(fileTracks), [fileTracks]);
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const selectedAlbum = useMemo(
    () => (selectedAlbumKey ? albums.find((album) => album.key === selectedAlbumKey) ?? null : null),
    [albums, selectedAlbumKey],
  );
  const candidateTarget = fileTracks.find((track) => track.lyricStatus !== "linked") ?? fileTracks[0];
  const showPathPanel = pathInputOpen || (fileTracks.length === 0 && libraryMeta.roots.length === 0);

  async function submitScanPath() {
    if (!scanPath.trim()) return;
    setScanState("scanning");
    try {
      await onScanPath(scanPath.trim());
      setScanState("idle");
      setPathInputOpen(false);
      setMode("albums");
    } catch {
      setScanState("error");
    }
  }

  async function submitCdScan() {
    setCdScanState("scanning");
    try {
      await onScanCd(cdReadQuality);
      setCdScanState("idle");
      setMode("cds");
    } catch {
      setCdScanState("error");
    }
  }

  return (
    <div className="aria-page-shell flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-5 sm:p-7">
      <header className="aria-page-header flex shrink-0 flex-wrap items-end justify-between gap-4 pb-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">本地音乐</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-neutral-500 tabular-nums" title={folderName}>
            <span>{albums.length} 张专辑</span>
            <span aria-hidden="true">·</span>
            <span>{fileTracks.length} 首曲目</span>
            {cdTracks.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{cdTracks.length} 首光盘</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{libraryMeta.roots.length} 个目录</span>
            {folderName && (
              <>
                <span aria-hidden="true">·</span>
                <span className="max-w-[18rem] truncate text-neutral-400">{folderName}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={() => setPathInputOpen((value) => !value)}>
            {pathInputOpen ? <X /> : <FolderInput />}
            {pathInputOpen ? "收起路径" : "手动路径"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMetadataOpen((value) => !value)}>
            {metadataOpen ? <X /> : <RefreshCw />}
            {metadataOpen ? "收起补全" : "批量补全"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setLookupOpen((value) => !value)}>
            {lookupOpen ? <X /> : <Languages />}
            {lookupOpen ? "收起搜词" : "联网搜词"}
          </Button>
          <Button size="sm" onClick={onChooseFolder}>
            <FolderOpen />
            选择文件夹
          </Button>
        </div>
      </header>

      {(scanProgress?.status === "running" || showPathPanel || scanState === "error" || cdScanState === "error") && (
        <div className="aria-flat-well mt-3 shrink-0 rounded-2xl p-3">
          {scanProgress?.status === "running" && (
            <div className={cn(showPathPanel && "mb-3")}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-neutral-700 dark:text-neutral-200">
                  {scanProgress.phase === "metadata"
                    ? "正在读取歌曲信息"
                    : scanProgress.phase === "saving"
                      ? "正在写入音乐库"
                      : "正在查找音频文件"}
                </span>
                <span className="text-[var(--accent)] tabular-nums">
                  {scanProgress.total > 0 ? `${scanProgress.processed}/${scanProgress.total}` : "准备中"}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                  style={{ width: `${scanProgress.total ? Math.min(100, (scanProgress.processed / scanProgress.total) * 100) : 8}%` }}
                />
              </div>
            </div>
          )}
          {showPathPanel && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <Input
                  value={scanPath}
                  onChange={(event) => setScanPath(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitScanPath();
                    }
                  }}
                  placeholder="输入本机音乐目录路径，例如 E:\\Music"
                  aria-label="本地音乐目录路径"
                />
              </div>
              <Button size="sm" onClick={submitScanPath} disabled={scanState === "scanning" || !scanPath.trim()}>
                <RefreshCw className={cn(scanState === "scanning" && "animate-spin")} />
                {scanState === "scanning" ? "扫描中" : "扫描目录"}
              </Button>
            </div>
          )}
          {scanState === "error" && (
            <p className="mt-2 text-xs text-rose-500">扫描失败，请确认路径存在且后端服务正在运行。</p>
          )}
          {cdScanState === "error" && (
            <p className="mt-2 text-xs text-rose-500">没有读取到音频光盘曲目，或当前光驱不支持枚举。</p>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {lookupOpen && candidateTarget && (
          <div className="shrink-0">
            <LyricLookupPanel
              track={candidateTarget}
              boundCandidateId={boundCandidateId}
              onBind={setBoundCandidateId}
              onLyricsBound={onLyricsBound}
              onArtworkBound={onArtworkBound}
            />
          </div>
        )}
      </AnimatePresence>

      {metadataOpen && (
        <div className="shrink-0">
          <LocalMetadataPanel tracks={fileTracks} onMetadataUpdated={onMetadataUpdated} />
        </div>
      )}

      <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="aria-segment inline-flex items-center gap-1 rounded-full p-1">
          <button
            type="button"
            className={cn(
              "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium tabular-nums",
              mode === "albums" && "is-active",
            )}
            onClick={() => setMode("albums")}
          >
            <Album className="size-3.5" />
            专辑 {albums.length}
          </button>
          <button
            type="button"
            className={cn(
              "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium tabular-nums",
              mode === "tracks" && "is-active",
            )}
            onClick={() => {
              setSelectedAlbumKey(null);
              setMode("tracks");
            }}
          >
            <ListMusic className="size-3.5" />
            曲目 {fileTracks.length}
          </button>
          <button
            type="button"
            className={cn(
              "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium tabular-nums",
              mode === "cds" && "is-active",
            )}
            onClick={() => {
              setSelectedAlbumKey(null);
              setMode("cds");
            }}
          >
            <Disc3 className="size-3.5" />
            光盘 {cdTracks.length}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mode !== "cds" && fileTracks.length > 0 && (
            <Button
              size="sm"
              variant="subtle"
              onClick={() => {
                const queue = selectedAlbum ? selectedAlbum.tracks : fileTracks;
                if (queue[0]) onPickTrack(queue[0].id, queue);
              }}
            >
              <Play className="size-3.5 fill-current" />
              {selectedAlbum ? "播放专辑" : "播放全部"}
            </Button>
          )}
        </div>
      </div>

      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        {mode === "albums" ? (
          <AlbumLibraryView
            albums={albums}
            selectedAlbum={selectedAlbum}
            activeTrackId={activeTrackId}
            onSelectAlbum={setSelectedAlbumKey}
            onBack={() => setSelectedAlbumKey(null)}
            onPickTrack={onPickTrack}
          />
        ) : mode === "cds" ? (
          <CdLibraryView
            tracks={cdTracks}
            activeTrackId={activeTrackId}
            scanState={cdScanState}
            readQuality={cdReadQuality}
            onReadQualityChange={setCdReadQuality}
            onScanCd={submitCdScan}
            onPickTrack={onPickTrack}
          />
        ) : (
          <TrackListView
            tracks={fileTracks}
            activeTrackId={activeTrackId}
            onPickTrack={onPickTrack}
            onEnqueueTracks={onEnqueueTracks}
          />
        )}
      </div>
    </div>
  );
}

function AlbumLibraryView({
  albums,
  selectedAlbum,
  activeTrackId,
  onSelectAlbum,
  onBack,
  onPickTrack,
}: {
  albums: LocalAlbumGroup[];
  selectedAlbum: LocalAlbumGroup | null;
  activeTrackId: string;
  onSelectAlbum: (key: string) => void;
  onBack: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  if (!albums.length) return <EmptyState text="还没有本地专辑。选择文件夹或扫描光盘后，这里会按专辑自动整理。" />;
  if (selectedAlbum) {
    return (
      <AlbumDetailView
        album={selectedAlbum}
        activeTrackId={activeTrackId}
        onBack={onBack}
        onPickTrack={onPickTrack}
      />
    );
  }

  return (
    <div className="no-scrollbar grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-5 overflow-y-auto pr-1 pt-1 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {albums.map((album) => (
        <button
          key={album.key}
          type="button"
          className="canvas-art-card group flex flex-col text-left"
          onClick={() => onSelectAlbum(album.key)}
        >
          <div className="canvas-art-card-cover relative aspect-square w-full overflow-hidden rounded-2xl">
            <CoverArt track={album.coverTrack} className="size-full rounded-2xl" />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-2.5 right-2.5 flex size-9 translate-y-1 items-center justify-center rounded-full bg-neutral-950/85 text-white opacity-0 shadow-lg backdrop-blur-md transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100"
            >
              <Play className="size-4 translate-x-[1px] fill-current" />
            </span>
          </div>
          <div className="mt-2.5 min-w-0 px-0.5">
            <p className="truncate text-sm font-semibold group-hover:text-[var(--accent)]">{album.title}</p>
            <p className="mt-0.5 truncate text-xs text-neutral-500">
              {album.artist} · <span className="tabular-nums">{album.tracks.length} 首</span>
            </p>
          </div>
        </button>
      ))}
    </div>
  );
}

function AlbumDetailView({
  album,
  activeTrackId,
  onBack,
  onPickTrack,
}: {
  album: LocalAlbumGroup;
  activeTrackId: string;
  onBack: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  const virtual = useVirtualRows({ count: album.tracks.length, rowHeight: 88, overscan: 10 });

  return (
    <div className="grid min-h-0 flex-1 gap-6 xl:grid-cols-[minmax(260px,0.32fr)_minmax(0,1fr)]">
      <section className="relative flex min-h-0 flex-col py-2">
        <Button className="w-fit" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          返回专辑
        </Button>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center py-4 text-center">
          <CoverArt
            track={album.coverTrack}
            className="canvas-art-card-cover size-48 rounded-2xl 2xl:size-60"
          />
          <h2 className="mt-5 max-w-[25rem] break-words text-2xl font-semibold tracking-tight leading-tight 2xl:text-3xl">
            {album.title}
          </h2>
          <p className="mt-1.5 max-w-[24rem] truncate text-sm text-neutral-500">{album.artist}</p>
          <p className="mt-2 text-xs text-neutral-400 tabular-nums">
            {album.tracks.length} 首曲目 · {album.totalDuration}
          </p>
        </div>
      </section>

      <section className="flex min-h-0 flex-col overflow-hidden">
        <div className="aria-section-divider flex shrink-0 items-center justify-between gap-3 border-b pb-2.5">
          <h3 className="text-base font-semibold">歌曲</h3>
          <span className="text-xs text-neutral-400 tabular-nums">{album.tracks.length} 首</span>
        </div>
        <div
          ref={virtual.containerRef}
          className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto pr-1"
        >
          <div className="relative" style={{ height: virtual.totalHeight }}>
            {virtual.rows.map(({ index, offsetTop }) => {
              const track = album.tracks[index];
              if (!track) return null;
              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={index}
                  active={activeTrackId === track.id}
                  queue={album.tracks}
                  onPickTrack={onPickTrack}
                  style={{ top: offsetTop }}
                />
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

type QualityFilter = "all" | "hires" | "lossless" | "lossy";

function matchesQualityFilter(track: Track, filter: QualityFilter) {
  if (filter === "all") return true;
  if (filter === "hires") return track.quality === "Hi-Res" || track.quality === "臻品";
  if (filter === "lossless") {
    return track.quality === "Hi-Res" || track.quality === "臻品" || track.quality === "FLAC" || track.quality === "Lossless";
  }
  return track.quality === "320K" || track.quality === "128K" || track.quality === "AAC";
}

function TrackListView({
  tracks,
  activeTrackId,
  onPickTrack,
  onEnqueueTracks,
}: {
  tracks: Track[];
  activeTrackId: string;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onEnqueueTracks?: (tracks: Track[]) => void;
}) {
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const anchorIndexRef = useRef<number | null>(null);
  const playlistActions = usePlaylistActions();

  const qualityCounts = useMemo(() => {
    let hires = 0;
    let lossless = 0;
    let lossy = 0;
    for (const track of tracks) {
      if (matchesQualityFilter(track, "hires")) hires += 1;
      if (matchesQualityFilter(track, "lossless")) lossless += 1;
      if (matchesQualityFilter(track, "lossy")) lossy += 1;
    }
    return { all: tracks.length, hires, lossless, lossy };
  }, [tracks]);

  const filteredTracks = useMemo(
    () => (qualityFilter === "all" ? tracks : tracks.filter((track) => matchesQualityFilter(track, qualityFilter))),
    [qualityFilter, tracks],
  );
  const selectedTracks = useMemo(
    () => filteredTracks.filter((track) => selectedIds.has(track.id)),
    [filteredTracks, selectedIds],
  );
  const virtual = useVirtualRows({ count: filteredTracks.length, rowHeight: 88, overscan: 10 });

  function handleRowClick(event: MouseEvent<HTMLButtonElement>, track: Track, index: number) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      anchorIndexRef.current = index;
      setSelectedIds((current) => {
        const next = new Set(current);
        if (next.has(track.id)) next.delete(track.id);
        else next.add(track.id);
        return next;
      });
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      const anchor = anchorIndexRef.current ?? index;
      const start = Math.min(anchor, index);
      const end = Math.max(anchor, index);
      setSelectedIds((current) => {
        const next = new Set(current);
        for (let i = start; i <= end; i += 1) {
          const item = filteredTracks[i];
          if (item) next.add(item.id);
        }
        return next;
      });
      return;
    }
    if (selectedIds.size > 0) setSelectedIds(new Set());
    anchorIndexRef.current = index;
    onPickTrack(track.id, filteredTracks);
  }

  if (!tracks.length) return <EmptyState text="还没有扫描到本地音乐。你可以选择文件夹，或点击「手动路径」输入目录扫描。" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="aria-segment inline-flex flex-wrap items-center gap-1 rounded-full p-1">
          {(
            [
              { id: "all", label: "全部", count: qualityCounts.all },
              { id: "hires", label: "Hi-Res", count: qualityCounts.hires },
              { id: "lossless", label: "无损", count: qualityCounts.lossless },
              { id: "lossy", label: "有损", count: qualityCounts.lossy },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setQualityFilter(item.id);
                setSelectedIds(new Set());
                anchorIndexRef.current = null;
              }}
              className={cn(
                "aria-segment-item rounded-full px-3 py-1 text-xs font-medium tabular-nums",
                qualityFilter === item.id && "is-active",
              )}
            >
              {item.label} · {item.count}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-neutral-400">按住 Ctrl / Shift 可多选</span>
      </div>

      <AnimatePresence initial={false}>
        {selectedTracks.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-200/70 bg-violet-50/75 px-3.5 py-2 text-xs shadow-sm backdrop-blur-md"
          >
            <span className="font-semibold text-violet-900 tabular-nums">已选 {selectedTracks.length} 首曲目</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {onEnqueueTracks && (
                <Button
                  size="sm"
                  variant="glass"
                  onClick={() => {
                    onEnqueueTracks(selectedTracks);
                    setSelectedIds(new Set());
                  }}
                >
                  <ListEnd />
                  加入队列
                </Button>
              )}
              {playlistActions && (
                <Button
                  size="sm"
                  onClick={() => {
                    playlistActions.openAdd(selectedTracks);
                    setSelectedIds(new Set());
                  }}
                >
                  <ListPlus />
                  加入歌单
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelectedIds(new Set())}
              >
                <X />
                取消
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {!filteredTracks.length ? (
        <EmptyState text="当前音质筛选条件下没有匹配的本地曲目。" />
      ) : (
        <div
          ref={virtual.containerRef}
          className="no-scrollbar min-h-0 flex-1 overflow-y-auto pr-1"
        >
          <div className="relative" style={{ height: virtual.totalHeight }}>
            {virtual.rows.map(({ index, offsetTop }) => {
              const track = filteredTracks[index];
              if (!track) return null;
              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={index}
                  active={activeTrackId === track.id}
                  selected={selectedIds.has(track.id)}
                  queue={filteredTracks}
                  onPickTrack={onPickTrack}
                  onClickRow={(event) => handleRowClick(event, track, index)}
                  style={{ top: offsetTop }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function CdLibraryView({
  tracks,
  activeTrackId,
  scanState,
  readQuality,
  onReadQualityChange,
  onScanCd,
  onPickTrack,
}: {
  tracks: Track[];
  activeTrackId: string;
  scanState: "idle" | "scanning" | "error";
  readQuality: "high" | "low";
  onReadQualityChange: (quality: "high" | "low") => void;
  onScanCd: () => Promise<void>;
  onPickTrack: (id: string, queue?: Track[]) => void;
}) {
  const virtual = useVirtualRows({ count: tracks.length, rowHeight: 88, overscan: 10 });
  const albums = useMemo(() => createAlbumGroups(tracks), [tracks]);

  return (
    <section className="aria-flat-well flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl p-4">
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">光盘音乐</h2>
          <p className="mt-1 text-xs text-neutral-500">扫描光盘只会更新 CD 曲目，不会清空已有本地音乐。</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-neutral-400">读取质量</span>
            <div className="aria-segment flex items-center gap-1 rounded-full p-1">
              {[
                { value: "high" as const, label: "高音质" },
                { value: "low" as const, label: "低音质" },
              ].map((option) => (
                <button
                  key={option.value}
                  className={cn(
                    "aria-segment-item rounded-full px-3 py-1 text-xs font-medium",
                    readQuality === option.value && "is-active",
                  )}
                  onClick={() => onReadQualityChange(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <Button variant="glass" size="sm" onClick={onScanCd} disabled={scanState === "scanning"}>
          <Disc3 className={cn(scanState === "scanning" && "animate-spin")} />
          {scanState === "scanning" ? "扫描光盘中" : "扫描光盘"}
        </Button>
      </div>

      {scanState === "error" && (
        <p className="mt-3 text-sm text-neutral-500">没有读取到音频光盘曲目，或当前光驱不支持枚举。</p>
      )}

      <div className="mt-4 grid min-h-0 flex-1 gap-5 xl:grid-cols-[minmax(260px,0.44fr)_minmax(0,1fr)]">
        <div className="no-scrollbar grid auto-rows-min gap-3 overflow-y-auto">
          {albums.map((album) => (
            <div key={album.key} className="aria-flat-tile grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 rounded-2xl p-3">
              <CoverArt track={album.coverTrack} className="size-16 rounded-2xl" />
              <div className="min-w-0">
                <p className="truncate font-semibold">{album.title}</p>
                <p className="mt-1 truncate text-sm text-neutral-500">{album.artist}</p>
                <p className="mt-1 truncate text-xs text-neutral-400">{album.tracks.length} 首 CDDA</p>
              </div>
            </div>
          ))}
          {!albums.length && <EmptyState text="还没有光盘曲目。放入音频 CD 后点击扫描光盘。" />}
        </div>

        <div
          ref={virtual.containerRef}
          className="no-scrollbar min-h-0 flex-1 overflow-y-auto pr-1"
        >
          <div className="relative" style={{ height: virtual.totalHeight }}>
            {virtual.rows.map(({ index, offsetTop }) => {
              const track = tracks[index];
              if (!track) return null;
              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={index}
                  active={activeTrackId === track.id}
                  queue={tracks}
                  onPickTrack={onPickTrack}
                  style={{ top: offsetTop }}
                />
              );
            })}
          </div>
          {!tracks.length && <EmptyState text="光盘曲目会单独显示在这里，不会和本地文件列表混在一起。" />}
        </div>
      </div>
    </section>
  );
}

function TrackRow({
  track,
  index,
  active,
  selected = false,
  queue,
  onPickTrack,
  onClickRow,
  style,
}: {
  track: Track;
  index: number;
  active: boolean;
  selected?: boolean;
  queue: Track[];
  onPickTrack: (id: string, queue?: Track[]) => void;
  onClickRow?: (event: MouseEvent<HTMLButtonElement>) => void;
  style?: CSSProperties;
}) {
  const trackMenu = useTrackContextMenu();
  return (
    <button
      data-track-context-row="true"
      className={cn(
        "aria-flat-row absolute left-0 right-0 grid h-20 grid-cols-[2.5rem_3.5rem_minmax(0,1fr)_auto] items-center gap-4 rounded-xl px-3 text-left",
        active && "is-current",
        selected && "bg-violet-500/10 ring-1 ring-violet-500/30",
      )}
      style={style}
      onClick={(event) => (onClickRow ? onClickRow(event) : onPickTrack(track.id, queue))}
      onContextMenu={(event) => trackMenu?.open(event, track, queue)}
    >
      <span className="text-center text-sm font-medium text-neutral-400">{String(index + 1).padStart(2, "0")}</span>
      <CoverArt track={track} className="size-14 rounded-2xl" />
      <div className="min-w-0">
        <p className="truncate font-semibold">
          <CopyableTrackText track={track} field="title">
            {track.title}
          </CopyableTrackText>
        </p>
        <p className="truncate text-sm text-neutral-500">
          <CopyableTrackText track={track} field="artist">
            {track.artist}
          </CopyableTrackText>
          <span className="mx-1">·</span>
          <CopyableTrackText track={track} field="album">
            {track.album}
          </CopyableTrackText>
        </p>
      </div>
      <div className="hidden items-center gap-2 sm:flex">
        <Badge>{track.lyricStatus === "linked" ? "有歌词" : "待匹配"}</Badge>
        <Badge>{formatAudioDetail(track)}</Badge>
        <span className="w-12 text-right text-sm text-neutral-500">{track.duration}</span>
      </div>
    </button>
  );
}

function LyricLookupPanel({
  track,
  boundCandidateId,
  onBind,
  onLyricsBound,
  onArtworkBound,
}: {
  track: Track;
  boundCandidateId: string | null;
  onBind: (id: string) => void;
  onLyricsBound: (trackId: string, lyrics: Track["lyrics"], candidateId?: string) => void;
  onArtworkBound: (trackId: string, coverUrl?: string | null) => void;
}) {
  const [candidates, setCandidates] = useState<LyricCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function searchLyrics() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.searchLyrics({
        title: track.title,
        artist: track.artist,
        album: track.album,
      });
      setCandidates(result.candidates);
    } catch {
      setCandidates([]);
      setError("歌词搜索失败，请确认后端服务正在运行。");
    } finally {
      setLoading(false);
    }
  }

  async function bindLyric(candidateId: string) {
    onBind(candidateId);
    onArtworkBound(track.id, candidates.find((candidate) => candidate.id === candidateId)?.coverUrl);
    try {
      const result = await api.bindLyric(track.id, candidateId);
      onLyricsBound(track.id, result.lyrics, candidateId);
    } catch {
      setError("后端保存失败，歌词绑定未写入本地索引。");
    }
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.26 }}
      className="mt-5 rounded-[1.35rem] border border-white/70 bg-white/50 p-4 shadow-sm"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold">
            <CopyableTrackText track={track} field="title">
              {track.title}
            </CopyableTrackText>
          </h2>
          <p className="truncate text-sm text-neutral-500">
            <CopyableTrackText track={track} field="artist">
              {track.artist}
            </CopyableTrackText>
            <span className="mx-1">·</span>
            {track.album}
          </p>
        </div>
        <Button variant="subtle" size="sm" onClick={searchLyrics} disabled={loading}>
          <RefreshCw className={cn(loading && "animate-spin")} />
          {loading ? "搜索中" : "重新搜索"}
        </Button>
      </div>
      {error && <p className="mt-3 text-xs text-neutral-500">{error}</p>}

      <div className="mt-4 grid gap-3 xl:grid-cols-3">
        {candidates.map((candidate) => (
          <LyricCandidateCard
            key={candidate.id}
            candidate={candidate}
            selected={boundCandidateId === candidate.id}
            onBind={() => bindLyric(candidate.id)}
          />
        ))}
      </div>
      {!candidates.length && !loading && <EmptyState text="暂无歌词候选，点击重新搜索获取网易云结果。" />}
    </motion.section>
  );
}

function LyricCandidateCard({
  candidate,
  selected,
  onBind,
}: {
  candidate: LyricCandidate;
  selected: boolean;
  onBind: () => void;
}) {
  return (
    <article
      className={cn("rounded-[1.15rem] bg-white/62 p-4 shadow-sm transition", selected && "bg-neutral-950 text-white")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Badge className={cn(selected && "border-white/20 bg-white/12 text-white")}>{candidate.source}</Badge>
          <h3 className="mt-3 truncate font-semibold">{candidate.title}</h3>
          <p className={cn("truncate text-xs", selected ? "text-white/64" : "text-neutral-500")}>
            {candidate.artist} · {candidate.album}
          </p>
        </div>
        <span className={cn("text-2xl font-semibold", selected ? "text-white" : "text-neutral-950")}>
          {candidate.score}
        </span>
      </div>
      <div className="mt-4 space-y-2">
        {candidate.preview.map((line) => (
          <p key={line} className={cn("truncate text-sm", selected ? "text-white/72" : "text-neutral-600")}>
            {line}
          </p>
        ))}
      </div>
      <Button className="mt-4 w-full" variant={selected ? "subtle" : "default"} size="sm" onClick={onBind}>
        <Languages />
        {selected ? "已绑定" : "绑定歌词"}
      </Button>
    </article>
  );
}

function createAlbumGroups(tracks: Track[]): LocalAlbumGroup[] {
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const key = [
      track.libraryRoot ?? track.source,
      track.albumArtist || track.artist || "Unknown Artist",
      track.album || "Unknown Album",
    ].join("\u0000");
    const group = groups.get(key) ?? [];
    group.push(track);
    groups.set(key, group);
  }

  return Array.from(groups.entries())
    .map(([key, group]) => {
      const orderedTracks = [...group].sort(compareAlbumTracks);
      const fallbackTrack = orderedTracks[0]!;
      const coverTrack = orderedTracks.find((track) => Boolean(track.coverUrl)) ?? fallbackTrack;
      return {
        key,
        title: fallbackTrack.album || "Unknown Album",
        artist: fallbackTrack.albumArtist || fallbackTrack.artist || "Unknown Artist",
        coverTrack,
        tracks: orderedTracks,
        totalDuration: formatAlbumDuration(orderedTracks),
        mediaKind: (orderedTracks.some((track) => track.mediaKind === "audio-cd") ? "audio-cd" : "file") as Track["mediaKind"],
      };
    })
    .sort((a, b) => `${a.artist} ${a.title}`.localeCompare(`${b.artist} ${b.title}`, "zh-CN"));
}

function compareAlbumTracks(a: Track, b: Track) {
  const discCompare = (a.discNumber ?? 0) - (b.discNumber ?? 0);
  if (discCompare !== 0) return discCompare;
  const trackCompare = (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999);
  if (trackCompare !== 0) return trackCompare;
  return a.title.localeCompare(b.title, "zh-CN");
}

function formatAlbumDuration(tracks: Track[]) {
  const total = tracks.reduce((sum, track) => sum + parseDisplayDuration(track.duration), 0);
  if (!total) return `${tracks.length} 首`;
  const minutes = Math.floor(total / 60);
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} 分钟`;
  return `${hours} 小时 ${minutes % 60} 分钟`;
}

function parseDisplayDuration(value: string) {
  const parts = value.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}


