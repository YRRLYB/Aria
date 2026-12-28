import { SettingSwitch } from "@/components/ui/setting-switch";
import { useState } from "react";
import { Check, RefreshCw, X } from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { CanvasDialog } from "@/components/ui/dialog";
import type { HistorySync } from "@/hooks/useListeningHistory";
import { historySources } from "@/lib/listeningHistory";
import { SourceLogo } from "./SourceLogos";

const labels = { netease: "网易云音乐", bilibili: "哔哩哔哩", youtube: "YouTube Music", subsonic: "OpenSubsonic" };
const messages = { sending: "提交中", submitted: "已提交", failed: "提交失败", "sign-in": "需要重新登录", waiting: "已提交，待确认", verified: "云端已记录" };

export function HistorySyncControl({ sync }: { sync: HistorySync }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="glass" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <RefreshCw /> 记录同步
      </Button>
      <CanvasDialog open={open} onClose={() => setOpen(false)} labelledBy="history-sync-title" sheetClassName="history-sync">
        <header className="flex items-center justify-between">
          <h2 id="history-sync-title" className="text-xl font-semibold">播放记录同步</h2>
          <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="关闭同步设置"><X /></Button>
        </header>
        <div className="flex items-center justify-between gap-4 pt-4">
          <strong className="text-base">记录到对应音源账号</strong>
          <SettingSwitch checked={sync.enabled} ariaLabel="记录到对应音源账号" onToggle={() => sync.toggle(!sync.enabled)} />
        </div>
        <p>完整歌曲实际听满 30 秒后提交，30 到 60 秒的短曲听满一半即可。跳过的进度和试听片段不计入。</p>
        <ul className="history-sync-sources" aria-live="polite">
          {historySources.map(id => {
            const state = sync.states[id];
            return (
              <li key={id}>
                <SourceLogo source={id} className="size-5" />
                <span>{labels[id]}</span>
                <span className="ml-auto inline-flex items-center gap-1 text-sm text-[var(--text-secondary)]">
                  {!sync.enabled ? "已关闭" : !sync.connections[id] ? id === "subsonic" ? "未连接曲库" : "未登录或未启用"
                    : state ? <>{(state === "submitted" || state === "verified") && <Check className="size-4 text-emerald-600" />}{messages[state]}
                      {state === "failed" && <Button variant="subtle" size="sm" onClick={() => sync.retry(id)}>重试</Button>}</>
                      : "已连接"}
                </span>
              </li>
            );
          })}
        </ul>
        {sync.enabled && sync.connections.netease && (
          <section className="recent-account">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">网易云最近播放</h3>
              <Button variant="ghost" size="sm" disabled={sync.recentStatus === "loading"} onClick={sync.checkRecent}>
                <RefreshCw className={sync.recentStatus === "loading" ? "animate-spin" : ""} />
                {sync.recentStatus === "loading" ? "查询中" : sync.recent ? "刷新" : "从云端读取"}
              </Button>
            </div>
            {sync.recentStatus === "error" && <p role="status">暂时无法读取，请检查登录状态和音源版本。</p>}
            {sync.recent && !sync.recent.length && <p>网易云还没有返回最近播放。</p>}
            {sync.recent?.slice(0, 5).map(item => (
              <div className="recent-entry" key={item.id + ":" + item.playedAt}>
                <span className="truncate">{item.title} · {item.artist}</span>
                <time>{new Date(item.playedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>
              </div>
            ))}
          </section>
        )}
        <p>QQ 音乐、WebDAV 和本地文件暂仅保留在本机。此开关不影响单独授权的 Last.fm 等插件。</p>
      </CanvasDialog>
    </>
  );
}
