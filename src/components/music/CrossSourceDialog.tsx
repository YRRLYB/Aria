import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Check, LoaderCircle, RotateCcw, Search, X } from "@/components/icons/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import type { Track } from "@/data/music";
import {
  buildCrossSourceSearchQuery,
  crossSourceNameLabel,
  type CrossSourceBinding,
  type CrossSourceCandidate,
} from "@/lib/crossSource";
import { searchCrossSourceCandidates } from "@/lib/crossSourceSearch";
import { formatAudioDetail } from "@/lib/playerPresentation";
import { cn } from "@/lib/utils";
import { CopyableTrackText, CoverArt, EmptyState } from "./shared";
import { SourceBadge, SourceLogo } from "./SourceLogos";

export function CrossSourceDialog({
  originTrack,
  currentBinding,
  localTracks,
  privateCloudTracks,
  onPickCandidate,
  onClearBinding,
  onClose,
}: {
  originTrack: Track;
  currentBinding?: CrossSourceBinding | null;
  localTracks: Track[];
  privateCloudTracks: Track[];
  onPickCandidate: (candidate: Track, remember: boolean) => void;
  onClearBinding?: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(() =>
    buildCrossSourceSearchQuery(originTrack.title, originTrack.artist),
  );
  const [remember, setRemember] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [candidates, setCandidates] = useState<CrossSourceCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  function runSearch(searchQuery: string, includeSameSource: boolean) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setCandidates([]);
    void searchCrossSourceCandidates({
      originTrack,
      query: searchQuery,
      includeSameSource,
      localTracks,
      privateCloudTracks,
      signal: controller.signal,
      onPartial: (partial) => {
        if (!controller.signal.aborted) setCandidates(partial);
      },
    })
      .then((finalList) => {
        if (!controller.signal.aborted) setCandidates(finalList);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }

  useEffect(() => {
    const defaultQuery = buildCrossSourceSearchQuery(originTrack.title, originTrack.artist);
    setQuery(defaultQuery);
    setSourceFilter("all");
    runSearch(defaultQuery, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [originTrack.id]);

  const sourceTabs = useMemo(() => {
    const counts = new Map<Track["source"], number>();
    for (const item of candidates) {
      counts.set(item.track.source, (counts.get(item.track.source) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [candidates]);

  const visibleCandidates = useMemo(
    () =>
      sourceFilter === "all"
        ? candidates
        : candidates.filter((item) => item.track.source === sourceFilter),
    [candidates, sourceFilter],
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cross-source-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 m-auto hidden h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-black/28 p-4 backdrop:bg-transparent open:flex sm:p-6 dark:bg-black/52"
    >
      <section className="aria-canvas-sheet flex h-[min(84vh,720px)] w-full max-w-2xl flex-col overflow-hidden rounded-[1.5rem] border border-[var(--canvas-border-subtle)] bg-[var(--canvas-popover-bg)] p-5 text-[var(--text-primary)] shadow-[0_24px_70px_rgba(15,18,32,0.22)] sm:p-6">
        <div className="flex shrink-0 items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3.5">
            <CoverArt track={originTrack} className="size-12 shrink-0 rounded-xl" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 id="cross-source-title" className="text-lg font-semibold">
                  跨源无缝换源
                </h2>
                <SourceBadge source={originTrack.source} compact />
              </div>
              <p className="mt-0.5 truncate text-xs text-neutral-500">
                {originTrack.title} · {originTrack.artist} · {originTrack.duration}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭跨源换源"
            className="rounded-full p-1.5 text-neutral-400 transition hover:bg-black/[0.06] hover:text-neutral-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        {currentBinding && (
          <div className="mt-3.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ArrowLeftRight className="size-3.5 shrink-0 text-[var(--accent)]" />
              <SourceBadge source={currentBinding.target.source} compact className="shrink-0" />
              <span className="truncate font-medium text-[var(--accent)]">
                当前已换源：{currentBinding.target.quality} · {currentBinding.target.title}
              </span>
            </div>
            {onClearBinding && (
              <Button
                size="sm"
                variant="glass"
                onClick={() => {
                  onClearBinding();
                  onClose();
                }}
              >
                <RotateCcw className="size-3.5" />
                恢复原音源
              </Button>
            )}
          </div>
        )}

        <form
          className="mt-3.5 flex shrink-0 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch(query, true);
          }}
        >
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="输入歌名或歌手关键词以搜索更多可用音源"
            ariaLabel="跨源搜索关键词"
            clearAriaLabel="清空关键词"
            pill={false}
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="sm" variant="subtle" disabled={!query.trim()} className="h-10 shrink-0 px-4">
            {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
            搜索
          </Button>
        </form>

        <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="aria-segment inline-flex flex-wrap items-center gap-1 rounded-full p-1">
            <button
              type="button"
              onClick={() => setSourceFilter("all")}
              className={cn(
                "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium tabular-nums",
                sourceFilter === "all" && "is-active",
              )}
            >
              <span>全部</span>
              <span className="opacity-65">{candidates.length}</span>
            </button>
            {sourceTabs.map(([source, count]) => (
              <button
                key={source}
                type="button"
                onClick={() => setSourceFilter(source)}
                className={cn(
                  "aria-segment-item inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium tabular-nums",
                  sourceFilter === source && "is-active",
                )}
              >
                <SourceLogo source={source} className="size-3.5 shrink-0" />
                <span>{crossSourceNameLabel(source)}</span>
                <span className="opacity-65">{count}</span>
              </button>
            ))}
          </div>
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-neutral-400">
              <LoaderCircle className="size-3.5 animate-spin" />
              正在检索多源曲库…
            </span>
          )}
        </div>

        <div className="no-scrollbar mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {visibleCandidates.map((item) => {
            const isBoundTarget = currentBinding?.target.id === item.track.id;
            const deltaText =
              item.durationDiffSec === null
                ? ""
                : item.durationDiffSec === 0
                  ? "±0s"
                  : `±${item.durationDiffSec}s`;
            return (
              <div
                key={item.track.id}
                className={cn(
                  "aria-flat-tile flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5",
                  isBoundTarget && "border-[var(--accent)]/50 bg-[var(--accent-soft)]/35",
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <CoverArt track={item.track} className="size-11 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CopyableTrackText track={item.track} field="title" className="min-w-0 flex-1 text-sm font-semibold">
                        {item.track.title}
                      </CopyableTrackText>
                      {item.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className={cn(
                            "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium",
                            tag === "高度匹配" || tag === "无损优先"
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : tag === "VIP 受限"
                                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                                : "bg-black/[0.05] text-neutral-500 dark:bg-white/[0.08] dark:text-neutral-300",
                          )}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-neutral-500 tabular-nums">
                      <SourceBadge source={item.track.source} compact className="shrink-0" />
                      <span className="min-w-0 truncate">
                        {item.track.artist} · {item.track.album} · {item.track.duration}
                        {deltaText && (
                          <span
                            className={cn(
                              "ml-1.5",
                              (item.durationDiffSec ?? 99) <= 3 ? "text-emerald-600 dark:text-emerald-300" : "text-amber-600",
                            )}
                          >
                            ({deltaText})
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <Badge className="hidden whitespace-nowrap sm:inline-flex">
                    {formatAudioDetail(item.track)}
                  </Badge>
                  <Button
                    size="sm"
                    variant={isBoundTarget ? "glass" : "default"}
                    className="min-w-[92px] justify-center"
                    onClick={() => {
                      onPickCandidate(item.track, remember);
                      onClose();
                    }}
                  >
                    {isBoundTarget ? <Check className="size-3.5" /> : <ArrowLeftRight className="size-3.5" />}
                    {isBoundTarget ? "当前使用" : "切换播放"}
                  </Button>
                </div>
              </div>
            );
          })}
          {!visibleCandidates.length && !loading && (
            <EmptyState text="暂未检索到匹配的跨源曲目，可以精简上方关键词再试一次。" />
          )}
        </div>

        <footer className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-xs text-neutral-500">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
              className="size-3.5 accent-[var(--accent)]"
            />
            <span>记住此换源绑定（保留原歌单封面、歌词与播放进度）</span>
          </label>
          <span className="text-[11px] text-neutral-400">按 Esc 关闭</span>
        </footer>
      </section>
    </dialog>
  );
}
