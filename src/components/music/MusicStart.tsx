import { useId } from "react";
import { ArrowUpRight, ChevronRight, Cloud, FolderOpen, Headphones } from "@/components/icons/controls";
import type { ViewId } from "@/data/music";

/** A static sleeve and record for the first run, before there's any cover art. */
export function RecordSleeve() {
  const id = useId();
  return (
    <div className="music-record" aria-hidden="true">
      <span className="music-record-disc" />
      <svg viewBox="0 0 240 240" fill="none" className="music-record-sleeve">
        <defs>
          <linearGradient id={id} x1="0" x2="80" y1="0" y2="208" gradientUnits="userSpaceOnUse">
            <stop stopColor="#54499c" />
            <stop offset=".48" stopColor="#b6a0eb" />
            <stop offset=".84" stopColor="#f5bbbc" />
            <stop offset="1" stopColor="#ffe0b2" />
          </linearGradient>
        </defs>
        <path d="M0 0h240v240H0z" fill={`url(#${id})`} />
        <circle cx="168" cy="107" r="37" fill="#fff3d8" />
        <path d="M0 156C50 143 91 113 134 125S219 149 240 141V240H0Z" fill="#9d78b6" />
        <path d="M0 118C45 116 67 158 124 155S193 123 240 124V240H0Z" fill="#705da5" />
        <path d="M0 147C65 140 101 181 156 176S220 152 240 158V240H0Z" fill="#504483" />
        <path d="M0 196C60 190 74 166 116 170S183 203 240 193V240H0Z" fill="#302858" />
        <g stroke="#fff" opacity=".56" strokeWidth=".75">
          <path d="M18 210h204M18 217h64" />
          <path d="M206 30h12m-6-6v12M134 54h6m-3-3v6" />
        </g>
        <text x="17" y="51" fontSize="41" fontWeight="600" letterSpacing="-2" fontFamily="Georgia, serif" fill="white">Aria</text>
      </svg>
    </div>
  );
}

export function MusicSources({ onLocal, onOnline, onCloud, hasAccounts = false }: {
  onLocal: () => void;
  onOnline: () => void;
  onCloud: () => void;
  hasAccounts?: boolean;
}) {
  return (
    <div className="music-sources" role="group" aria-label="选择音乐来源">
      <button type="button" onClick={onLocal}>
        <FolderOpen />
        <span><strong>本地音乐</strong><small>添加音乐文件夹</small></span>
        <ChevronRight />
      </button>
      <button type="button" onClick={onOnline}>
        <Headphones />
        <span><strong>在线音源</strong><small>{hasAccounts ? "登录已安装的音源" : "去插件中心添加音源"}</small></span>
        <ChevronRight />
      </button>
      <button type="button" onClick={onCloud}>
        <Cloud />
        <span><strong>私有云</strong><small>连接 Subsonic 或 WebDAV</small></span>
        <ChevronRight />
      </button>
    </div>
  );
}

export function MusicStart({ onNavigate, hasHistory = false }: {
  onNavigate: (view: ViewId) => void;
  hasHistory?: boolean;
}) {
  return (
    <section className="music-start" aria-labelledby="music-start-title">
      <div className="music-start-intro">
        <RecordSleeve />
        <h1 id="music-start-title">音乐从这里开始。</h1>
        {hasHistory && (
          <button className="home-more" type="button" onClick={() => onNavigate("history")}>
            查看播放历史 <ArrowUpRight />
          </button>
        )}
      </div>
      <MusicSources
        onLocal={() => onNavigate("local")}
        onOnline={() => onNavigate("plugins")}
        onCloud={() => onNavigate("privateCloud")}
      />
    </section>
  );
}
