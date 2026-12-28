import { cn } from "@/lib/utils";
// aria-icons:用户的自制按钮套件(repo 根目录 aria-icons/*.svg)。
// 通过 Vite ?raw 在构建期内联进 bundle,运行时零请求;SVG 全部基于
// currentColor,主题/深浅色自动适配。`--aria-dot` / `--aria-glint` 变量
// 保留套件默认(currentColor / 白),供后续主题定制。
import playSvg from "../../../aria-icons/play.svg?raw";
import pauseSvg from "../../../aria-icons/pause.svg?raw";
import prevSvg from "../../../aria-icons/prev.svg?raw";
import nextSvg from "../../../aria-icons/next.svg?raw";
import heartSvg from "../../../aria-icons/heart.svg?raw";
import heartFillSvg from "../../../aria-icons/heart-fill.svg?raw";
import volumeSvg from "../../../aria-icons/volume.svg?raw";
import volumeLowSvg from "../../../aria-icons/volume-low.svg?raw";
import volumeMuteSvg from "../../../aria-icons/volume-mute.svg?raw";
import shuffleSvg from "../../../aria-icons/shuffle.svg?raw";
import repeatSvg from "../../../aria-icons/repeat.svg?raw";
import repeatOneSvg from "../../../aria-icons/repeat-one.svg?raw";
import queueSvg from "../../../aria-icons/queue.svg?raw";
import lyricsSvg from "../../../aria-icons/lyrics.svg?raw";
import immersiveSvg from "../../../aria-icons/immersive.svg?raw";
import slidersSvg from "../../../aria-icons/sliders.svg?raw";
import playingSvg from "../../../aria-icons/playing.svg?raw";
import closeSvg from "../../../aria-icons/close.svg?raw";
// 左下角浮球：每个入口一套独立绘制的导航图标，不再和播放器按钮复用。
import navPlayerSvg from "../../../aria-icons/nav-player.svg?raw";
import navCloudSvg from "../../../aria-icons/nav-cloud.svg?raw";
import navArtistsSvg from "../../../aria-icons/nav-artists.svg?raw";
import navExploreSvg from "../../../aria-icons/nav-explore.svg?raw";
import navDailySvg from "../../../aria-icons/nav-daily.svg?raw";
import navRadarSvg from "../../../aria-icons/nav-radar.svg?raw";
import navStatsSvg from "../../../aria-icons/nav-stats.svg?raw";
import navOrbSvg from "../../../aria-icons/nav-orb.svg?raw";

export type AriaIconName =
  | "play"
  | "pause"
  | "prev"
  | "next"
  | "heart"
  | "heart-fill"
  | "volume"
  | "volume-low"
  | "volume-mute"
  | "shuffle"
  | "repeat"
  | "repeat-one"
  | "queue"
  | "lyrics"
  | "immersive"
  | "sliders"
  | "playing"
  | "close"
  | "nav-player"
  | "nav-cloud"
  | "nav-artists"
  | "nav-explore"
  | "nav-daily"
  | "nav-radar"
  | "nav-stats"
  | "nav-orb";

const ICONS: Record<AriaIconName, string> = {
  play: playSvg,
  pause: pauseSvg,
  prev: prevSvg,
  next: nextSvg,
  heart: heartSvg,
  "heart-fill": heartFillSvg,
  volume: volumeSvg,
  "volume-low": volumeLowSvg,
  "volume-mute": volumeMuteSvg,
  shuffle: shuffleSvg,
  repeat: repeatSvg,
  "repeat-one": repeatOneSvg,
  queue: queueSvg,
  lyrics: lyricsSvg,
  immersive: immersiveSvg,
  sliders: slidersSvg,
  playing: playingSvg,
  close: closeSvg,
  "nav-player": navPlayerSvg,
  "nav-cloud": navCloudSvg,
  "nav-artists": navArtistsSvg,
  "nav-explore": navExploreSvg,
  "nav-daily": navDailySvg,
  "nav-radar": navRadarSvg,
  "nav-stats": navStatsSvg,
  "nav-orb": navOrbSvg,
};

// React writes innerHTML again when the object identity changes. Keep each
// SVG stable across status refreshes and leave pointer targeting to the
// owning button, even if the icon changes while a mouse button is down.
const iconMarkup = Object.fromEntries(Object.entries(ICONS).map(([name, svg]) =>
  [name, { __html: svg.replace(/width="\d+" height="\d+" /, "") }],
));

export function AriaIcon({ name, className }: { name: AriaIconName; className?: string }) {
  const classes = cn("pointer-events-none inline-flex items-center justify-center [&>svg]:size-full", className);
  // 播放态音柱直接用 React SVG + 全局 CSS @keyframes，避免部分 Windows / Chromium 环境下
  // dangerouslySetInnerHTML 注入 SMIL 或内联 <style> 时时间轴延迟冻结。
  if (name === "playing") {
    return (
      <span
        aria-hidden="true"
        className={classes}
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
          <rect className="aria-eq aria-eq-1" x="4.5" y="4.5" width="3" height="15" rx="1.5" />
          <rect className="aria-eq aria-eq-2" x="10.5" y="4.5" width="3" height="15" rx="1.5" />
          <rect className="aria-eq aria-eq-3" x="16.5" y="4.5" width="3" height="15" rx="1.5" />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-aria-icon={name}
      className={classes}
      dangerouslySetInnerHTML={iconMarkup[name]}
    />
  );
}

/** 音量档位选择:静音/低/正常 三态。 */
export function ariaVolumeIcon(volume: number, muted: boolean): AriaIconName {
  if (muted || volume <= 0) return "volume-mute";
  if (volume < 40) return "volume-low";
  return "volume";
}
