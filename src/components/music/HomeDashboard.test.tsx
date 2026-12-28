import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tracks } from "@/data/music";
import { idleTrack } from "@/lib/trackMappers";
import { HomeSurface } from "./HomeDashboard";

const actions = { onPickTrack: vi.fn(), onOpenPlayer: vi.fn(), onNavigate: vi.fn(), onTogglePlay: vi.fn() };

afterEach(() => vi.useRealTimers());

describe("home listening dashboard", () => {
  it("shows the original poster, both neighbours in queue order and two ways to revisit real listens", () => {
    const queue = tracks.slice(0, 3);
    const html = renderToStaticMarkup(
      <HomeSurface activeTrack={queue[0]} queue={queue} playing={false} dailyActivity={{}}
        playHistory={queue.map((track, i) => ({ track, count: i + 1, playedAt: Date.now() - i * 1000 }))}
        onPrevious={vi.fn()} onNext={vi.fn()} {...actions} />,
    );
    expect(html).toContain("音乐从这里开始");
    expect(html).toContain("home-song-card");
    expect(html).toContain(`上一首 · ${queue[2].title}`);
    expect(html).toContain(`下一首 · ${queue[1].title}`);
    expect(html).toContain("经常听");
    expect(html).not.toContain("home-record-sleeve");
    expect(html).not.toContain('class="home-today"');
  });
  it("does not display non-functional neighbours for a one-song queue", () => {
    const html = renderToStaticMarkup(
      <HomeSurface activeTrack={tracks[0]} queue={[tracks[0]]} playing={true} dailyActivity={{}} playHistory={[]}
        onPrevious={vi.fn()} onNext={vi.fn()} {...actions} />,
    );
    expect(html).toContain('aria-label="暂停播放"');
    expect(html).not.toContain('aria-label="下一首"');
    expect(html).not.toContain("播放第一首");
  });
  it("keeps counts but omits durations missing from legacy activity history", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 29, 0, 45));
    const html = renderToStaticMarkup(
      <HomeSurface activeTrack={tracks[0]} playHistory={[]} playing={false}
        dailyActivity={{ "2026-12-29": { plays: 17, seconds: 0 } }} {...actions} />,
    );
    expect(html).toContain("夜深了");
    expect(html).toContain("今日播放 17 次");
    expect(html).not.toContain("0 分钟");
  });
  it("uses daily plays instead of counting each repeat as one track, including across New Year", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 2, 12, 0));
    const html = renderToStaticMarkup(
      <HomeSurface
        activeTrack={tracks[0]}
        playHistory={[{ track: tracks[0], playedAt: Date.now(), count: 9 }]}
        dailyActivity={{
          "2026-12-26": { plays: 50, seconds: 6000 },
          "2026-12-27": { plays: 3, seconds: 300 },
          "2027-01-02": { plays: 4, seconds: 600 },
        }}
        playing={false} {...actions}
      />,
    );
    expect(html).toContain("今日播放 4 次");
    expect(html).toContain("近 7 天");
    expect(html).toContain("7 次 · 15 分钟");
    expect(html).toContain("12–1月");
    expect(html).toContain("近两月 57 次播放");
  });

  it("offers all three music sources before a track is available", () => {
    const html = renderToStaticMarkup(
      <HomeSurface activeTrack={idleTrack} playHistory={[]} dailyActivity={{}} playing={false} {...actions} />,
    );
    expect(html).toContain("本地音乐");
    expect(html).toContain("在线音源");
    expect(html).toContain("私有云");
    expect(html).not.toContain("继续播放");
    expect(html).not.toContain("全部记录");
  });
});
