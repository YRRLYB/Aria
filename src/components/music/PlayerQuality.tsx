import { AudioLines } from "@/components/icons/controls";
import type { Track } from "@/data/music";
import { formatAudioDetail, qualityOptions, type QualityLevel } from "@/lib/playerPresentation";
import { cn } from "@/lib/utils";

export function PlayerQuality({ track, level, selectable, hifi, onChange, auditOpen, onAudit }: {
  track: Track;
  level: QualityLevel;
  selectable: boolean;
  hifi: boolean;
  onChange: (level: QualityLevel) => void;
  auditOpen: boolean;
  onAudit: () => void;
}) {
  const available = track.availableLevels ?? [];
  const local = track.source === "local";
  const original = track.mediaKind === "audio-cd" ? "CD 原盘" :
    (local ? "本地原音" : "云端原音") + " · " + track.quality;
  const rate = [track.sampleRate && track.sampleRate > 0 ? Number((track.sampleRate / 1000).toFixed(1)) + " kHz" : "",
    track.bitrate && track.bitrate > 0 ? Math.round(track.bitrate / 1000) + " kbps" : ""].filter(Boolean).join(" · ");
  const idle = track.id === "idle";
  const detail = selectable ? formatAudioDetail(track, level) : rate;
  const label = idle ? "等待播放" : selectable ? "音质" : original;
  return (
    <section className="player-quality" aria-label="音质与信号链">
      <div className="player-quality-heading">
        <strong>{label}</strong>
        {selectable && hifi && <span className="player-hifi">HiFi 优先</span>}
        {!idle && <span className="player-format" title={detail || original}>{detail}</span>}
        {!idle && (
          <button
            type="button"
            className="player-signal"
            aria-expanded={auditOpen}
            aria-controls={auditOpen ? "hifi-audit" : undefined}
            aria-haspopup="dialog"
            aria-label={`HiFi 检测，当前音质：${detail || original}`}
            title={`${detail || original} · 查看音频信号链与频谱鉴伪`}
            onPointerDown={event => event.stopPropagation()}
            onClick={onAudit}
          >
            <AudioLines />HiFi 检测
          </button>
        )}
      </div>
      {selectable && (
        <div className="player-quality-group" role="group" aria-label="播放音质">
          {qualityOptions.map(option => {
            const disabled = available.length > 0 && !available.includes(option.value);
            const selected = !disabled && level === option.value;
            return (
              <button
                type="button" key={option.value}
                className={cn("player-quality-option", selected && "is-active", disabled && "is-empty-slot")}
                aria-pressed={selected}
                disabled={disabled}
                title={disabled ? track.source === "bilibili" ? "此档位不可用，部分音质需要大会员" : "本曲暂不支持此音质" : undefined}
                onClick={() => onChange(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
