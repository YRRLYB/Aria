import { useEffect, useRef } from "react";
import { Trash2, X } from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { QueueList } from "@/components/music/PlayerSidePanels";
import type { Track } from "@/data/music";

export function PlaybackQueue({ tracks, activeTrackId, onPickTrack, onClose, onPlayNext, onRemove, onMove, onReorder, onClear }: {
  tracks: Track[];
  activeTrackId: string;
  onPickTrack: (id: string) => void;
  onClose: () => void;
  onPlayNext?: (id: string) => void;
  onRemove?: (id: string) => void;
  onMove?: (id: string, direction: "up" | "down") => void;
  onReorder?: (sourceId: string, targetId: string, position: "before" | "after") => void;
  onClear?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="playback-queue-dialog"
      aria-labelledby="playback-queue-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}
    >
      <div className="playback-queue-content">
        <div className="home-section-heading">
          <div><p className="section-eyebrow">UP NEXT · {tracks.length}</p><h2 id="playback-queue-title">播放队列</h2></div>
          <div className="flex items-center gap-2">
            {onClear && tracks.some((track) => track.id !== activeTrackId) && (
              <Button variant="ghost" size="sm" onClick={onClear} title="清空队列中未播放的歌曲">
                <Trash2 />清空
              </Button>
            )}
            <Button autoFocus variant="ghost" size="icon" aria-label="关闭播放队列" onClick={onClose}><X /></Button>
          </div>
        </div>
        <QueueList
          tracks={tracks}
          activeTrackId={activeTrackId}
          onPickTrack={onPickTrack}
          onPlayNext={onPlayNext}
          onRemove={onRemove}
          onMove={onMove}
          onReorder={onReorder}
        />
      </div>
    </dialog>
  );
}
