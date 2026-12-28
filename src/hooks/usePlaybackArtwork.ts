import { useEffect, useState } from "react";
import type { Track } from "@/data/music";
import { loadPlaybackArtwork, mediaCardArtwork, paintTaskbarArtwork } from "@/lib/playbackArtwork";
import { extractDominantColors, readCachedCoverPalette, writeCachedCoverPalette, type CoverPalette } from "@/lib/playerPresentation";

export function usePlaybackArtwork(track: Track, active: boolean, setPalette: (palette: CoverPalette) => void) {
  const { id, accent, coverUrl, coverFallbackUrl } = track;
  const cover = active ? coverUrl || coverFallbackUrl : undefined;
  const [artwork, setArtwork] = useState<{ id: string; cover: string; data: string } | null>(null);

  useEffect(() => {
    setArtwork(null);
    const useAccent = () => setPalette({ primary: accent, secondary: accent });
    if (!cover) {
      useAccent();
      if (active) paintTaskbarArtwork(accent);
      else void window.ariaDesktop?.clearTaskbarIconicThumb?.().catch(() => undefined);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const cached = readCachedCoverPalette([cover]);
    if (cached) setPalette(cached);
    // Skip placeholder IPC and a color flash if a cached thumbnail is ready.
    const placeholder = window.setTimeout(() => {
      if (!cached) useAccent();
      paintTaskbarArtwork(accent);
    }, 180);
    let retry: number | undefined;
    const prepare = async () => {
      const result = await loadPlaybackArtwork(cover, coverFallbackUrl, signal);
      if (!result) {
        // The local API can still be starting when the renderer first mounts.
        if (!signal.aborted && retry === undefined) retry = window.setTimeout(prepare, 900);
        return;
      }
      const { bitmap, source } = result;
      try {
        if (signal.aborted) return;
        window.clearTimeout(placeholder);
        try {
          const palette = extractDominantColors(bitmap);
          setPalette(palette);
          writeCachedCoverPalette([source, id], palette);
        } catch {
          if (!cached) useAccent();
        }
        paintTaskbarArtwork(accent, bitmap);
        // The canvas copies the bitmap synchronously, before PNG encoding.
        void mediaCardArtwork(bitmap, signal).then(data => {
          if (!signal.aborted && data) setArtwork({ id, cover, data });
        });
      } finally {
        bitmap.close();
      }
    };
    void prepare();
    return () => {
      controller.abort();
      window.clearTimeout(placeholder);
      window.clearTimeout(retry);
    };
  }, [active, id, accent, cover, coverFallbackUrl, setPalette]);

  return artwork?.id === id && artwork.cover === cover ? artwork.data : null;
}
