import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Disc3, Maximize2, X } from "@/components/icons/controls";
import { AriaIcon } from "@/components/icons/aria";
import { CopyableTrackText, CoverArt } from "@/components/music/shared";
import { SourceLogo } from "@/components/music/SourceLogos";
import { MusicStart } from "./MusicStart";
import { earliestActivityYear, localDateKey, type DailyActivityLog } from "@/lib/dailyActivity";
import type { PlayHistoryEntry } from "@/lib/playHistory";
import { formatBitrate, parseDuration, qualityOptions } from "@/lib/playerPresentation";
import type { Track, ViewId } from "@/data/music";
import { cn } from "@/lib/utils";
import meowArtwork from "../../../meow.png";

function startOfDay(value: Date | number = new Date()) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function playedAtLabel(timestamp: number) {
  const date = new Date(timestamp);
  const today = startOfDay();
  const clock = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (timestamp >= today) return `今天 ${clock}`;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (timestamp >= yesterday.getTime()) return `昨天 ${clock}`;
  return date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
}

function formatListeningTime(seconds: number) {
  const minutes = Math.max(seconds > 0 ? 1 : 0, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}小时${remainder}分` : `${hours}小时`;
}

export type HeatmapDay = {
  /** 本地零点时间戳，仅用于 React key 与标题展示。 */
  date: number;
  /** 本地日期键 YYYY-MM-DD，聚合与切片都按它对齐（DST 安全）。 */
  key: string;
  count: number;
  seconds: number;
  future: boolean;
  /** 不属于当前展示范围（往年前后的补位格 / 月切片里邻月的补位格），渲染为空格。 */
  outside: boolean;
};

function buildListeningSnapshot(history: PlayHistoryEntry[], log: DailyActivityLog, now: number) {
  const today = new Date(now);
  const cursor = new Date(today);
  const days = new Map<string, { plays: number; seconds: number }>();
  for (let offset = 0; offset < 7; offset++) {
    cursor.setFullYear(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = localDateKey(cursor);
    days.set(key, log[key] ?? { plays: 0, seconds: 0 });
  }
  const todayKey = localDateKey(today);
  const activity = Array.from({ length: 6 }, () => 0);
  let latest = 0;
  for (const entry of history) {
    if (entry.playedAt > now) continue;
    const date = new Date(entry.playedAt);
    const key = localDateKey(date);
    const day = days.get(key);
    if (!day) continue;
    if (!log[key]) {
      day.plays += 1;
      day.seconds += parseDuration(entry.track.duration);
    }
    if (key === todayKey) {
      activity[Math.floor(date.getHours() / 4)] += 1;
      latest = Math.max(latest, entry.playedAt);
    }
  }
  const week = [...days.values()].reduce((sum, day) => ({
    plays: sum.plays + day.plays,
    seconds: sum.seconds + day.seconds,
  }), { plays: 0, seconds: 0 });
  return { today: days.get(todayKey)!, week, latest, activity };
}

type ListeningSnapshot = ReturnType<typeof buildListeningSnapshot>;

// Old activity logs store counts without durations.
function weeklySummary(snapshot: ListeningSnapshot) {
  const { plays, seconds } = snapshot.week;
  return `近 7 天 ${plays} 次` + (seconds ? ` · ${formatListeningTime(seconds)}` : "");
}

/** Refresh the greeting and date boundaries even when playback is paused overnight. */
function useHomeClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const date = new Date();
      setNow(date.getTime());
      date.setHours(date.getHours() + 1, 0, 0, 0);
      timer = window.setTimeout(update, Math.max(1, date.getTime() - Date.now()));
    }
    update();
    window.addEventListener("focus", update);
    return () => {
      window.removeEventListener("focus", update);
      window.clearTimeout(timer);
    };
  }, []);
  return now;
}

/**
 * 构建某一年的 GitHub 风格聆听热力图：严格覆盖 1 月 1 日 — 12 月 31 日。
 * 网格从「1 月 1 日之前最近的周日」开始、到「12 月 31 日之后最近的周六」结束，
 * 首尾不满一周的部分用空白补位格（outside）填充，保证周列对齐。
 * 数据优先取每日聆听日志（dailyActivity）；日志为空时回退旧「最近播放」历史，
 * 这样升级当天也不会整年空白。
 */
export function buildYearHeatmap(
  year: number,
  dailyActivity: DailyActivityLog,
  history: PlayHistoryEntry[] = [],
  now: number = Date.now(),
): { days: HeatmapDay[]; total: number } {
  const todayStart = startOfDay(now);
  const logKeys = Object.keys(dailyActivity).filter((key) => key.startsWith(`${year}-`));
  const useLog = logKeys.length > 0;

  const buckets = new Map<string, { count: number; seconds: number }>();
  if (useLog) {
    for (const key of logKeys) {
      const entry = dailyActivity[key];
      buckets.set(key, { count: Math.max(1, entry.plays), seconds: Math.max(0, entry.seconds) });
    }
  } else {
    for (const entry of history) {
      if (!Number.isFinite(entry.playedAt) || entry.playedAt <= 0) continue;
      const date = new Date(entry.playedAt);
      if (date.getFullYear() !== year) continue;
      const key = localDateKey(date);
      const bucket = buckets.get(key) ?? { count: 0, seconds: 0 };
      bucket.count += 1;
      bucket.seconds += parseDuration(entry.track.duration);
      buckets.set(key, bucket);
    }
  }

  const firstDay = new Date(year, 0, 1);
  const lastDay = new Date(year, 11, 31);
  const gridStart = new Date(year, 0, 1 - firstDay.getDay());
  const gridEnd = new Date(year, 11, 31 + (6 - lastDay.getDay()));

  const days: HeatmapDay[] = [];
  let total = 0;
  const cursor = new Date(gridStart);
  while (cursor.getTime() <= gridEnd.getTime()) {
    const key = localDateKey(cursor);
    const outside = cursor.getFullYear() !== year;
    const bucket = buckets.get(key);
    const count = outside ? 0 : bucket?.count ?? 0;
    if (!outside && bucket) total += bucket.count;
    days.push({
      date: cursor.getTime(),
      key,
      count,
      seconds: outside ? 0 : bucket?.seconds ?? 0,
      future: !outside && cursor.getTime() > todayStart,
      outside,
    });
    // 按日历日 +1，DST 切换不会把格子错位到别的日期。
    cursor.setDate(cursor.getDate() + 1);
  }
  return { days, total };
}

type HeatmapPreviewSlice = {
  days: HeatmapDay[];
  total: number;
  columns: number;
  month: number;
  startMonth: number;
  endMonth: number;
  label: string;
};

/** 从年网格里切出当前 1~2 个月份（含首尾整周对齐的补位格），用于首页未展开时的预览。 */
export function buildMonthSlice(
  yearDays: HeatmapDay[],
  now: number = Date.now(),
  monthCount: 1 | 2 = 1,
): HeatmapPreviewSlice | null {
  const today = new Date(now);
  const year = today.getFullYear();
  const currentMonth = today.getMonth();
  const startMonth = monthCount === 2 ? (currentMonth >= 1 ? currentMonth - 1 : 0) : currentMonth;
  const endMonth = monthCount === 2 ? (currentMonth >= 1 ? currentMonth : 1) : currentMonth;
  const prefixes: string[] = [];
  for (let m = startMonth; m <= endMonth; m += 1) {
    prefixes.push(`${year}-${String(m + 1).padStart(2, "0")}-`);
  }
  const inSlice = (day: HeatmapDay) => !day.outside && prefixes.some((prefix) => day.key.startsWith(prefix));
  const firstIndex = yearDays.findIndex(inSlice);
  if (firstIndex < 0) return null;
  let lastIndex = firstIndex;
  for (let index = firstIndex; index < yearDays.length; index += 1) {
    if (inSlice(yearDays[index])) lastIndex = index;
  }
  const firstWeekStart = firstIndex - (firstIndex % 7);
  const lastWeekEnd = lastIndex - (lastIndex % 7) + 6;
  const days = yearDays.slice(firstWeekStart, lastWeekEnd + 1).map((day) => ({
    ...day,
    outside: !inSlice(day),
  }));
  let total = 0;
  for (const day of days) {
    if (!day.outside) total += day.count;
  }
  const label = startMonth === endMonth ? `${endMonth + 1}月` : `${startMonth + 1}–${endMonth + 1}月`;
  return { days, total, columns: days.length / 7, month: endMonth, startMonth, endMonth, label };
}

/** 拿不到每日日志时用「最近播放」历史兜底估算最早年份（年份切换下限）。 */
function earliestHistoryYear(history: PlayHistoryEntry[]): number | null {
  let earliest: number | null = null;
  for (const entry of history) {
    if (!Number.isFinite(entry.playedAt) || entry.playedAt <= 0) continue;
    const year = new Date(entry.playedAt).getFullYear();
    if (earliest === null || year < earliest) earliest = year;
  }
  return earliest;
}

function heatmapLevel(count: number) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

function ListeningHeatmapGrid({
  days,
  columns,
  ariaLabel,
  compact = false,
}: {
  days: HeatmapDay[];
  columns: number;
  ariaLabel: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn("home-heatmap-grid", compact && "is-compact")}
      // 紧凑预览与整年网格统一按卡片宽度等分铺满，避免近两月切片左右留出大块空白。
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      aria-label={ariaLabel}
    >
      {days.map((day) => {
        const level = heatmapLevel(day.count);
        return (
          <span
            key={day.key}
            data-level={level}
            data-future={day.future ? "true" : undefined}
            data-outside={day.outside ? "true" : undefined}
            title={day.outside ? undefined : `${new Date(day.date).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" })} · ${day.count} 次播放${day.seconds ? ` · ${formatListeningTime(day.seconds)}` : ""}`}
            className="home-heatmap-cell"
          />
        );
      })}
    </div>
  );
}

function ListeningHeatmapPreview({
  month,
  snapshot,
  onOpenHeatmap,
}: {
  month: HeatmapPreviewSlice | null;
  snapshot: ListeningSnapshot;
  onOpenHeatmap: () => void;
}) {
  const compactDays = useMemo(
    () => (month ? month.days.filter((day) => !day.outside) : []),
    [month],
  );
  const compactColumns = Math.max(14, Math.ceil(compactDays.length / 4));
  return (
    <button
      type="button"
      className="home-journal"
      onClick={onOpenHeatmap}
      aria-label="展开年度声迹"
      title={`${weeklySummary(snapshot)}\n${month?.label ?? "近期"} · 放大`}
    >
      {compactDays.length > 0 ? (
        <ListeningHeatmapGrid
          days={compactDays}
          columns={compactColumns}
          ariaLabel={`近期聆听声迹（${month?.label ?? "近期"}）`}
          compact
        />
      ) : null}
      <span>
        <strong>年度声迹 <Maximize2 aria-hidden="true" /></strong>
        <small>近两月 {month?.total ?? 0} 次播放</small>
      </span>
    </button>
  );
}

export type HeatmapMonthSpan = {
  key: string;
  label: string;
  startCol: number;
  span: number;
};

export function buildHeatmapMonthSpans(weeks: HeatmapDay[][]): HeatmapMonthSpan[] {
  const spans: HeatmapMonthSpan[] = [];
  weeks.forEach((daysInWeek, index) => {
    const firstInYear = daysInWeek.find((day) => !day.outside);
    const anchor = new Date(firstInYear?.date ?? daysInWeek[0]?.date ?? Date.now());
    const month = anchor.getMonth();
    const label = `${month + 1}月`;
    const prev = spans[spans.length - 1];
    if (prev && prev.label === label) {
      prev.span += 1;
    } else {
      spans.push({
        key: `${anchor.getFullYear()}-${month + 1}-${index}`,
        label,
        startCol: index + 1,
        span: 1,
      });
    }
  });
  return spans;
}

function ListeningHeatmapDialog({
  dailyActivity,
  history,
  snapshot,
  onClose,
}: {
  dailyActivity: DailyActivityLog;
  history: PlayHistoryEntry[];
  snapshot: ListeningSnapshot;
  onClose: () => void;
}) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const minYear = useMemo(() => {
    const fromLog = earliestActivityYear(dailyActivity);
    const fromHistory = earliestHistoryYear(history);
    if (fromLog === null && fromHistory === null) return currentYear;
    if (fromLog === null) return Math.min(fromHistory ?? currentYear, currentYear);
    if (fromHistory === null) return Math.min(fromLog, currentYear);
    return Math.min(fromLog, fromHistory, currentYear);
  }, [dailyActivity, history, currentYear]);
  const { days, total } = useMemo(
    () => buildYearHeatmap(year, dailyActivity, history),
    [year, dailyActivity, history],
  );
  const weeks = useMemo(() => {
    const columns: HeatmapDay[][] = [];
    for (let index = 0; index < days.length; index += 7) {
      columns.push(days.slice(index, index + 7));
    }
    return columns;
  }, [days]);
  const monthSpans = useMemo(() => buildHeatmapMonthSpans(weeks), [weeks]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog?.open) dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="full-heatmap-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 m-auto hidden h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-black/28 p-4 backdrop:bg-transparent open:flex sm:p-8 dark:bg-black/52"
    >
      <section className="home-heatmap-dialog-panel aria-canvas-sheet w-full max-w-[980px] overflow-hidden rounded-[1.75rem] border border-[var(--canvas-border-subtle)] bg-[var(--canvas-popover-bg)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="full-heatmap-title" className="flex items-center gap-2 text-2xl font-semibold text-neutral-900">
              年度聆听声迹
              <span className="home-heatmap-year-nav">
                <button
                  type="button"
                  aria-label="上一年"
                  disabled={year <= minYear}
                  onClick={() => setYear((current) => Math.max(minYear, current - 1))}
                >
                  <ChevronLeft className="size-3.5" />
                </button>
                <span className="tabular-nums">{year}</span>
                <button
                  type="button"
                  aria-label="下一年"
                  disabled={year >= currentYear}
                  onClick={() => setYear((current) => Math.min(currentYear, current + 1))}
                >
                  <ChevronRight className="size-3.5" />
                </button>
              </span>
            </h2>
            <p className="mt-1 text-xs text-neutral-500">
              {year}年1月1日 — {year}年12月31日 · {total > 0 ? `${total} 次播放` : "这一年还没有聆听记录"}
            </p>
          </div>
          <button
            type="button"
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-500 transition hover:bg-neutral-50 hover:text-neutral-900"
            aria-label="关闭年度声迹"
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-5 overflow-hidden">
          <div
            className="home-heatmap-months mb-1.5 grid gap-[3px] pl-6"
            style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}
          >
            {monthSpans.map((item) => (
              <span
                key={item.key}
                style={{ gridColumn: `${item.startCol} / span ${item.span}` }}
                className="overflow-visible whitespace-nowrap text-[11px] font-medium text-neutral-400"
              >
                {item.label}
              </span>
            ))}
          </div>
          <div className="flex items-stretch gap-1.5">
            <div className="grid shrink-0 grid-rows-7 gap-[3px] pr-1 text-[11px] text-neutral-400">
              {["日", "一", "二", "三", "四", "五", "六"].map((label, index) => (
                <span key={label} className="flex items-center justify-end">{index % 2 === 1 ? label : ""}</span>
              ))}
            </div>
            <div className="min-w-0 flex-1 overflow-hidden">
              <ListeningHeatmapGrid
                days={days}
                columns={weeks.length}
                ariaLabel={`${year}年度聆听声迹`}
              />
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200/70 pt-3 text-[11px] text-neutral-400">
          <span>{year === currentYear ? weeklySummary(snapshot) : `共 ${weeks.length} 周`}</span>
          <span className="home-heatmap-legend">
            少
            {[0, 1, 2, 3, 4].map((level) => (
              <i key={level} className="home-heatmap-cell" data-level={level} />
            ))}
            多
          </span>
        </div>
        {year === currentYear && <TodayListening snapshot={snapshot} />}
      </section>
    </dialog>
  );
}

function TodayListening({ snapshot, compact = false }: { snapshot: ListeningSnapshot; compact?: boolean }) {
  const maxActivity = Math.max(1, ...snapshot.activity);
  const labels = ["00", "04", "08", "12", "16", "20"];
  const latest = snapshot.latest;
  return (
    <div className={`home-journal-today${compact ? " home-inline-today" : ""}`}>
      <div className="home-today-activity">
        <div className="home-today-activity-heading"><span>歌曲分布</span><span>{latest ? `最近 ${playedAtLabel(latest).replace("今天 ", "")}` : "等待第一首歌"}</span></div>
        <div className="home-activity-bars" aria-label="今天的聆听时间分布">
          {snapshot.activity.map((value, index) => (
            <span key={labels[index]} className="home-activity-bar-wrap">
              <span
                className="home-activity-bar"
                style={{ height: `${Math.max(value ? 18 : 7, (value / maxActivity) * 100)}%` }}
                title={`${labels[index]} 点时段 · ${value} 首`}
              />
            </span>
          ))}
        </div>
        <div className="home-activity-labels" aria-hidden="true">
          {labels.map((label) => <span key={label}>{label}</span>)}
        </div>
      </div>
      <span className="home-journal-portrait" aria-hidden="true" style={{ maskImage: `url("${meowArtwork}")` }} />
    </div>
  );
}

const emptyQueue: Track[] = [];
const pageSize = 6;

function HomeHistory({ entries, activeTrack, playing, onPickTrack, onNavigate, onTogglePlay }: {
  entries: PlayHistoryEntry[];
  activeTrack: Track;
  playing: boolean;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onNavigate: (id: ViewId) => void;
  onTogglePlay: () => void;
}) {
  const [frequent, setFrequent] = useState(false);
  const [page, setPage] = useState(0);
  const rows = useMemo(() => frequent
    ? [...entries].sort((a, b) => b.count - a.count || b.playedAt - a.playedAt)
    : entries, [entries, frequent]);
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const shown = Math.min(page, lastPage);
  const start = shown * pageSize;
  return (
    <section className="home-recent-section" aria-label="聆听记录">
      <div className="collection-recent-heading">
        <div className="home-list-tabs" role="group" aria-label="播放记录排序">
          {[false, true].map(byCount => (
            <button type="button" key={String(byCount)} aria-pressed={frequent === byCount}
              onClick={() => { setFrequent(byCount); setPage(0); }}>
              {byCount ? "经常听" : "最近播放"}
            </button>
          ))}
        </div>
        {rows.length > 0 && (
          <div className="home-recent-actions">
            {lastPage > 0 && <>
              <button type="button" disabled={!shown} aria-label="上一组歌曲" onClick={() => setPage(shown - 1)}><ChevronLeft /></button>
              <button type="button" disabled={shown === lastPage} aria-label="下一组歌曲" onClick={() => setPage(shown + 1)}><ChevronRight /></button>
            </>}
            <button type="button" onClick={() => onNavigate("history")}>全部记录 <ArrowRight /></button>
          </div>
        )}
      </div>
      {rows.length ? (
        <div className="home-recent-grid">
          {rows.slice(start, start + pageSize).map(({ track, playedAt, count }) => {
            const current = activeTrack.id === track.id;
            return (
              <button key={track.id} type="button" className="home-recent-track" data-playing={current && playing}
                onClick={() => current ? onTogglePlay() : onPickTrack(track.id, rows.map(entry => entry.track))}
                aria-label={`${current && playing ? "暂停" : "播放"} ${track.title}`} title={`${track.title} · ${track.artist}`}>
                <span className="home-recent-thumb">
                  <CoverArt track={track} unshaded className="size-full" />
                  <span><AriaIcon name={current && playing ? "playing" : "play"} className="size-6" /></span>
                </span>
                <span className="home-recent-copy">
                  <strong><CopyableTrackText track={track} field="title" marquee={false} /></strong>
                  <span><SourceLogo source={track.source} className="size-3.5 shrink-0" />
                    <span className="min-w-0 truncate"><CopyableTrackText track={track} field="artist" marquee={false} /></span>
                  </span>
                </span>
                {frequent ? <span className="home-recent-count">{count} 次</span> :
                  <time dateTime={new Date(playedAt).toISOString()}>{playedAtLabel(playedAt)}</time>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="home-recent-empty">
          <span className="home-empty-disc"><Disc3 aria-hidden="true" /></span>
          <span><strong>还没有播放记录</strong><small>听过的歌曲会出现在这里。</small></span>
          <button type="button" onClick={() => onNavigate("local")}>浏览曲库 <ArrowRight aria-hidden="true" /></button>
        </div>
      )}
    </section>
  );
}

export function HomeSurface({
  activeTrack, queue = emptyQueue, unmaterializedShuffle, playHistory, dailyActivity, playing,
  onTogglePlay, onNext, onPrevious, onPickTrack, onOpenPlayer, onNavigate,
}: {
  activeTrack: Track;
  queue?: Track[];
  unmaterializedShuffle?: boolean;
  playHistory: PlayHistoryEntry[];
  dailyActivity: DailyActivityLog;
  playing: boolean;
  onTogglePlay: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onPickTrack: (id: string, queue?: Track[]) => void;
  onOpenPlayer: () => void;
  onNavigate: (id: ViewId) => void;
}) {
  const recentTracks = useMemo(() => {
    const seen = new Set<string>();
    return [...playHistory].sort((a, b) => b.playedAt - a.playedAt).filter(({ track }) => {
      if (seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
  }, [playHistory]);
  const now = useHomeClock();
  const snapshot = useMemo(() => buildListeningSnapshot(playHistory, dailyActivity, now), [playHistory, dailyActivity, now]);
  const month = useMemo(() => {
    const date = new Date(now);
    const year = date.getFullYear();
    const days = buildYearHeatmap(year, dailyActivity, playHistory, now).days;
    if (date.getMonth() !== 0) return buildMonthSlice(days, now, 2);
    const december = buildYearHeatmap(year - 1, dailyActivity, playHistory, now).days
      .filter((day) => day.key.startsWith(`${year - 1}-12`));
    const january = days.filter((day) => day.key.startsWith(`${year}-01`));
    const recent = [...december, ...january];
    return {
      days: recent, startMonth: 11, endMonth: 0, month: 0, label: "12–1月",
      total: recent.reduce((sum, day) => sum + day.count, 0),
      columns: Math.ceil(recent.length / 7),
    };
  }, [dailyActivity, playHistory, now]);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const hour = new Date(now).getHours();
  const greeting = hour < 5 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const hasTrack = activeTrack.id !== "idle";
  const featured = hasTrack ? activeTrack : recentTracks[0]?.track;
  const qualityLabel = qualityOptions.find((option) => option.value === featured?.currentLevel)?.label ?? featured?.quality;
  const bitrateLabel = formatBitrate(featured?.bitrate, false);
  const cursor = useMemo(() => queue.findIndex(track => track.id === activeTrack.id), [queue, activeTrack.id]);
  const hasNeighbours = hasTrack && queue.length > 1 && cursor >= 0;
  const play = () => {
    if (hasTrack) onTogglePlay();
    else if (featured) onPickTrack(featured.id, recentTracks.map(entry => entry.track));
  };

  return (
    <div className="home-dashboard">
      <div className="home-ambient" aria-hidden="true" />
      <div className="home-content">
        {!featured ? <MusicStart onNavigate={onNavigate} /> : (
          <div className="home-collection">
            <section className="home-featured" aria-label="现在播放">
              <div className="home-intro">
                <p className="home-salute"><span aria-hidden="true" />{greeting}</p>
                <h1>音乐从这里开始<span>。</span></h1>
                <p className="home-daily-total">{snapshot.today.plays > 0
                  ? `今日播放 ${snapshot.today.plays} 次` + (snapshot.today.seconds ? ` · 曲目总时长 ${formatListeningTime(snapshot.today.seconds)}` : "")
                  : "挑一首歌，开始今天"}</p>
                <ListeningHeatmapPreview month={month} snapshot={snapshot} onOpenHeatmap={() => setHeatmapOpen(true)} />
                <TodayListening snapshot={snapshot} compact />
              </div>
              <div className="home-deck" role="group" aria-label="首页播放控制">
                {hasNeighbours && ([-1, 1] as const).map(direction => {
                  const handler = direction < 0 ? onPrevious : onNext;
                  if (!handler) return null;
                  const neighbour = queue[(cursor + direction + queue.length) % queue.length];
                  const label = direction < 0 ? "上一首" : "下一首";
                  return (
                    <button type="button" className="home-neighbour" key={direction} data-side={direction < 0 ? "left" : "right"}
                      onClick={handler} aria-label={label} title={unmaterializedShuffle ? label : `${label} · ${neighbour.title}`}>
                      {!unmaterializedShuffle && <CoverArt track={neighbour} className="size-full" unshaded />}
                      <span><AriaIcon name={direction < 0 ? "prev" : "next"} className="size-6" /></span>
                    </button>
                  );
                })}
                <div className="home-song-card">
                  <CoverArt key={featured.id} track={featured} className="home-song-poster size-full" large unshaded />
                  <button type="button" className="home-song-info"
                    onClick={hasTrack ? onOpenPlayer : play}
                    aria-label={hasTrack ? "打开正在播放" : "播放最近一首"} title={`${featured.title} · ${featured.artist}`}>
                    <strong data-long={featured.title.length > 14}>{featured.title}</strong>
                    <span>{featured.artist}</span>
                    <small>{[qualityLabel, bitrateLabel].filter(Boolean).join(" · ")}</small>
                  </button>
                  <button type="button" className="home-song-play" onClick={play}
                    aria-label={playing && hasTrack ? "暂停播放" : "继续播放"}>
                    <AriaIcon name={playing && hasTrack ? "pause" : "play"} className="size-7" />
                  </button>
                </div>
              </div>
            </section>
            <HomeHistory entries={recentTracks} activeTrack={activeTrack} playing={playing}
              onPickTrack={onPickTrack} onNavigate={onNavigate} onTogglePlay={onTogglePlay} />
          </div>
        )}
      </div>
      {heatmapOpen && <ListeningHeatmapDialog dailyActivity={dailyActivity} history={playHistory} snapshot={snapshot} onClose={() => setHeatmapOpen(false)} />}
    </div>
  );
}
