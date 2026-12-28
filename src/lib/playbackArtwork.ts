import { cachedArtworkUrl, directArtworkUrl, sizedCoverUrl } from "./coverUrl";

/** One decoded thumbnail feeds the stage, the OS media card and the taskbar.
 * The caller owns the bitmap and must close it after drawing. */
export async function loadPlaybackArtwork(url: string, fallback: string | undefined, signal: AbortSignal) {
  const origins = fallback && fallback !== url ? [url, fallback] : [url];
  const tried = new Set<string>();
  for (const resolve of [cachedArtworkUrl, directArtworkUrl]) {
    for (const source of origins) {
      if (signal.aborted) return null;
      const candidate = sizedCoverUrl(resolve(source, 320), 320);
      if (!candidate || tried.has(candidate)) continue;
      tried.add(candidate);
      try {
        const response = await fetch(candidate, { mode: "cors", signal });
        if (!response.ok) {
          await response.body?.cancel();
          continue;
        }
        const blob = await response.blob();
        if (signal.aborted) return null;
        const bitmap = await createImageBitmap(blob);
        if (!signal.aborted) return { bitmap, source };
        bitmap.close();
        return null;
      } catch {
        // A broken cache entry or unsupported format can still have a fallback.
      }
    }
  }
  return null;
}

function drawSquare(context: OffscreenCanvasRenderingContext2D, image: ImageBitmap, side: number) {
  const crop = Math.min(image.width, image.height);
  context.drawImage(image, (image.width - crop) / 2, (image.height - crop) / 2, crop, crop, 0, 0, side, side);
}

export async function mediaCardArtwork(bitmap: ImageBitmap, signal: AbortSignal): Promise<string | null> {
  try {
    const canvas = new OffscreenCanvas(256, 256);
    const context = canvas.getContext("2d");
    if (!context || signal.aborted) return null;
    drawSquare(context, bitmap, canvas.width);
    const encoded = await canvas.convertToBlob({ type: "image/png" });
    if (signal.aborted) return null;
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(encoded);
    });
  } catch {
    return null;
  }
}

export function paintTaskbarArtwork(accent: string, bitmap?: ImageBitmap) {
  const send = window.ariaDesktop?.setTaskbarIconicThumb;
  if (!send) return;
  try {
    const side = 220;
    const context = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true });
    if (!context) return;
    const background = context.createLinearGradient(0, 0, side, side);
    background.addColorStop(0, accent || "#343844");
    background.addColorStop(1, "#171717");
    context.fillStyle = background;
    context.fillRect(0, 0, side, side);
    if (bitmap) drawSquare(context, bitmap, side);
    void send(context.getImageData(0, 0, side, side).data, side, side).catch(() => undefined);
  } catch {
    // The native thumbnail is optional. Playback and the palette stay usable.
  }
}
