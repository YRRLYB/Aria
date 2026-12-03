import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { ArtworkImage } from "./ArtworkImage";
import type { Track } from "@/data/music";
import { copyArtworkToClipboard, copyTrackTextToClipboard, type TrackCopyField } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { cachedArtworkUrl, sizedCoverUrl } from "@/lib/coverUrl";

type CoverLoadState = "loading" | "ready" | "error";

// Keep a small session-level decode index. Browser image caches are opaque to
// React, and without this index every surface briefly paints its generated
// poster before discovering that the same cover was already loaded elsewhere.
const coverLoadStates = new Map<string, CoverLoadState>();
const maxCoverLoadStates = 96;

// Player-size artwork decodes through an offscreen bitmap so oversized covers
// (embedded FLAC artwork can exceed 3000px) shrink before they reach
// Chromium's decoded image cache. Only a few object URLs are retained; the
// rest are revoked after a grace period so exiting panels keep painting.
const maxBoundedCoverPixels = 768;
const maxBoundedCoverEntries = 4;
const boundedCoverUrlGraceMs = 60_000;
const boundedCoverUrls = new Map<string, string>();
const pendingBoundedCoverUrls = new Map<string, Promise<string | null>>();

export function getBoundedCoverUrl(url?: string | null, size = 768): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  const requestedSize = Math.max(128, Math.min(maxBoundedCoverPixels, Math.round(size)));
  // NetEase CDN thumbnails top out at 512 for player surfaces; local covers
  // can use the full bounded size so embedded artwork keeps its detail.
  url = sizedCoverUrl(cachedArtworkUrl(url, Math.min(512, requestedSize)), requestedSize)!;
  const cached = boundedCoverUrls.get(url);
  if (cached) {
    boundedCoverUrls.delete(url);
    boundedCoverUrls.set(url, cached);
    return Promise.resolve(cached);
  }

  const pending = pendingBoundedCoverUrls.get(url);
  if (pending) return pending;

  const request = (async () => {
    try {
      const response = await fetch(url, { mode: "cors" });
      if (!response.ok) return url;
      const bitmap = await createImageBitmap(await response.blob());
      try {
        if (bitmap.width <= maxBoundedCoverPixels && bitmap.height <= maxBoundedCoverPixels) return url;

        const scale = Math.min(1, maxBoundedCoverPixels / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d");
        if (!context) return url;
        context.drawImage(bitmap, 0, 0, width, height);
        const encoded = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
        const boundedUrl = URL.createObjectURL(encoded);
        boundedCoverUrls.set(url, boundedUrl);
        while (boundedCoverUrls.size > maxBoundedCoverEntries) {
          const oldest = boundedCoverUrls.keys().next().value;
          if (oldest === undefined) break;
          const staleUrl = boundedCoverUrls.get(oldest);
          boundedCoverUrls.delete(oldest);
          if (staleUrl) window.setTimeout(() => URL.revokeObjectURL(staleUrl), boundedCoverUrlGraceMs);
        }
        return boundedUrl;
      } finally {
        bitmap.close();
      }
    } catch {
      return url;
    }
  })();

  pendingBoundedCoverUrls.set(url, request);
  void request.finally(() => {
    if (pendingBoundedCoverUrls.get(url) === request) pendingBoundedCoverUrls.delete(url);
  });
  return request;
}

function markCoverReady(url?: string | null) {
  if (!url) return;
  coverLoadStates.delete(url);
  coverLoadStates.set(url, "ready");
  trimCoverLoadStates();
}

function trimCoverLoadStates() {
  while (coverLoadStates.size > maxCoverLoadStates) {
    const oldest = coverLoadStates.keys().next().value;
    if (oldest === undefined) break;
    coverLoadStates.delete(oldest);
  }
}

export function StatTile({ label, value, compact = false }: { label: string; value: string; compact?: boolean }) {
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[0_2px_6px_rgba(37,42,37,0.025)]">
      <p className="text-xs font-medium text-[var(--text-secondary)]">{label}</p>
      <p className={cn("mt-2 truncate font-semibold tracking-tight text-[var(--text-primary)]", compact ? "text-xl" : "text-3xl")}>{value}</p>
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface-muted)] p-5 text-sm leading-6 text-[var(--text-secondary)]">
      {text}
    </div>
  );
}

const ARTIST_FALLBACK_GRADIENTS = [
  "from-violet-500/85 via-fuchsia-500/75 to-indigo-700/90",
  "from-sky-500/85 via-cyan-500/75 to-blue-700/90",
  "from-emerald-500/85 via-teal-500/75 to-cyan-700/90",
  "from-amber-500/85 via-orange-500/75 to-rose-700/90",
  "from-rose-500/85 via-pink-500/75 to-purple-700/90",
  "from-indigo-500/85 via-blue-500/75 to-slate-700/90",
  "from-fuchsia-500/85 via-purple-500/75 to-violet-700/90",
  "from-teal-500/85 via-emerald-500/75 to-sky-700/90",
] as const;

function pickArtistGradient(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return ARTIST_FALLBACK_GRADIENTS[Math.abs(hash) % ARTIST_FALLBACK_GRADIENTS.length];
}

export function ArtistAvatar({
  name,
  avatarUrl,
  fallbackUrl = null,
  className,
}: {
  name: string;
  avatarUrl: string | null;
  fallbackUrl?: string | null;
  className?: string;
}) {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const primarySrc = cachedArtworkUrl(avatarUrl);
  const secondarySrc = cachedArtworkUrl(fallbackUrl);

  useEffect(() => {
    setPrimaryFailed(false);
  }, [avatarUrl]);

  useEffect(() => {
    setFallbackFailed(false);
  }, [fallbackUrl]);

  const activeSrc =
    primarySrc && !primaryFailed
      ? { src: primarySrc, raw: avatarUrl, onFail: () => setPrimaryFailed(true) }
      : secondarySrc && !fallbackFailed
        ? { src: secondarySrc, raw: fallbackUrl, onFail: () => setFallbackFailed(true) }
        : null;

  const monogram = (name.trim().slice(0, 1) || "♪").toUpperCase();

  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br text-white shadow-sm",
        activeSrc ? "from-neutral-200 via-white to-neutral-300 text-neutral-500" : pickArtistGradient(name),
        className,
      )}
    >
      {activeSrc ? (
        <ArtworkImage
          src={activeSrc.src}
          fallbackSrc={activeSrc.raw}
          alt=""
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          onDragStart={(event) => event.preventDefault()}
          onError={activeSrc.onFail}
        />
      ) : (
        <div className="relative flex size-full items-center justify-center select-none">
          <div className="absolute inset-[18%] rounded-full border border-white/25 bg-white/10" aria-hidden="true" />
          <span className="relative text-lg font-semibold tracking-tight text-white drop-shadow-sm">
            {monogram}
          </span>
        </div>
      )}
    </div>
  );
}

export function Metric({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-3">
      <p className="text-base font-semibold tracking-tight text-[var(--text-primary)]">{value}</p>
      <p className="mt-1 text-xs text-[var(--text-secondary)]">{label}</p>
    </div>
  );
}

function useLargeCoverSrc(url: string | undefined, large: boolean) {
  return large ? sizedCoverUrl(cachedArtworkUrl(url, 512), 768) : undefined;
}

export function CoverArt({
  track,
  className,
  large = false,
  fit = "cover",
  onArtworkContextMenu,
}: {
  track: Track;
  className?: string;
  large?: boolean;
  fit?: "cover" | "contain";
  onArtworkContextMenu?: (event: MouseEvent<HTMLElement>, track: Track) => void;
}) {
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  // List rows render at ~56px; ask the NetEase/QQ proxy for a 160px thumbnail so
  // full-resolution artwork is only decoded for the player surfaces.
  const largeCoverSrc = useLargeCoverSrc(track.coverUrl, large);
  const thumbnailSrc = cachedArtworkUrl(track.coverUrl, 160);
  const imageSrc = large ? largeCoverSrc : sizedCoverUrl(thumbnailSrc, 320);
  const previewSrc = null;
  const hasImage = Boolean(imageSrc) && failedImageSrc !== imageSrc;
  const [imageReady, setImageReady] = useState(() => imageSrc ? coverLoadStates.get(imageSrc) === "ready" : false);

  useEffect(() => {
    setFailedImageSrc(null);
    if (!imageSrc) {
      setImageReady(false);
      return;
    }
    if (imageSrc.startsWith("data:") || coverLoadStates.get(imageSrc) === "ready") {
      setImageReady(true);
      return;
    }
    // Let the visible <ArtworkImage> own the only decoder for this cover. A separate
    // preload Image followed by the visible element doubled decoded memory.
  }, [imageSrc, large]);

  const copyArtwork = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (onArtworkContextMenu) {
      onArtworkContextMenu(event, track);
      return;
    }
    void copyArtworkToClipboard(track);
  };

  return (
    <div
      className={cn("relative shrink-0 overflow-hidden bg-neutral-950", className)}
      style={{ background: track.cover }}
      aria-hidden="true"
      data-cover-ready={!hasImage || imageReady ? "true" : "false"}
      onContextMenu={copyArtwork}
      onDragStart={(event) => event.preventDefault()}
    >
      {hasImage ? (
        <>
          {previewSrc && (
            <ArtworkImage
              src={previewSrc}
              alt=""
              loading="eager"
              decoding="async"
              fetchPriority="high"
              draggable={false}
              className="absolute inset-0 size-full object-cover"
              onDragStart={(event) => event.preventDefault()}
            />
          )}
          {fit === "contain" && (
            <ArtworkImage
              src={imageSrc}
              fallbackSrc={track.coverFallbackUrl ?? track.coverUrl}
              cacheSize={large ? 512 : 300}
              alt=""
              loading={large ? "eager" : "lazy"}
              decoding={large ? "sync" : "async"}
              fetchPriority={large ? "high" : "auto"}
              draggable={false}
              className="absolute inset-0 size-full scale-110 object-cover opacity-55 blur-2xl"
              onDragStart={(event) => event.preventDefault()}
            />
          )}
          <ArtworkImage
            src={imageSrc}
              fallbackSrc={track.coverFallbackUrl ?? track.coverUrl}
              cacheSize={large ? 512 : 300}
            alt=""
            loading={large ? "eager" : "lazy"}
            decoding={large ? "sync" : "async"}
            fetchPriority={large ? "high" : "auto"}
            draggable={false}
            className={cn("absolute inset-0 size-full", fit === "contain" ? "object-contain" : "object-cover")}
            onDragStart={(event) => event.preventDefault()}
            onLoad={() => {
              markCoverReady(imageSrc);
              setImageReady(true);
            }}
            onError={() => {
              setFailedImageSrc(imageSrc ?? null);
              setImageReady(false);
            }}
            />
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-white/8" />
        </>
      ) : (
        <>
          <div className="absolute inset-0 opacity-95" style={{ background: track.cover }} />
          <div className="absolute inset-0 bg-gradient-to-br from-white/22 via-transparent to-black/32" />
          <div className="absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.12),transparent_42%,rgba(0,0,0,0.18))]" />
          {large && track.id !== "idle" && (
            <div className="absolute inset-x-7 bottom-7 z-10 text-white">
              <p className="line-clamp-3 text-3xl font-semibold leading-tight drop-shadow">{track.title}</p>
              <p className="mt-2 truncate text-sm font-medium text-white/74">{track.artist}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export const ArtistNavigationContext = createContext<((track: Track) => void) | null>(null);

export function CopyableTrackText({
  track,
  field = "summary",
  marquee,
  className,
  children,
}: {
  track: Track;
  field?: TrackCopyField;
  marquee?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const openArtist = useContext(ArtistNavigationContext);
  const canOpenArtist = field === "artist" && Boolean(openArtist);
  const marqueeEnabled = marquee ?? field === "title";
  const content =
    children ??
    (field === "artist"
      ? track.artist
      : field === "album"
        ? track.album
        : field === "title"
          ? track.title
          : `${track.title} - ${track.artist}`);
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [scrollDuration, setScrollDuration] = useState<number | null>(null);

  useEffect(() => {
    if (!marqueeEnabled) {
      setScrollDuration(null);
      return;
    }
    const container = containerRef.current;
    if (!container) {
      setScrollDuration(null);
      return;
    }

    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const available = container.clientWidth;
      const measured = measureRef.current
        ? Math.ceil(measureRef.current.getBoundingClientRect().width)
        : 0;
      const textWidth = Math.max(container.scrollWidth, measured);
      if (available > 12 && textWidth > available + 2) {
        const travel = textWidth + 44;
        setScrollDuration(Math.max(12, Math.round(travel / 26)));
      } else {
        setScrollDuration(null);
      }
    };

    update();
    const rafId = window.requestAnimationFrame(update);
    const timer1 = window.setTimeout(update, 180);
    const timer2 = window.setTimeout(update, 480);
    void document.fonts?.ready?.then(update).catch(() => {});
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(update);
      observer.observe(container);
      if (measureRef.current) observer.observe(measureRef.current);
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(timer1);
        window.clearTimeout(timer2);
        observer.disconnect();
      };
    }
    window.addEventListener("resize", update);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      window.removeEventListener("resize", update);
    };
  }, [marqueeEnabled, track.id, track.title, scrollDuration !== null]);

  return (
    <span
      ref={containerRef}
      className={cn(
        marqueeEnabled && "aria-slow-marquee",
        marqueeEnabled && scrollDuration !== null && "is-scrolling",
        canOpenArtist ? "cursor-pointer" : "cursor-copy",
        className,
      )}
      title={canOpenArtist ? "左键打开歌手，右键复制" : undefined}
      role={canOpenArtist ? "button" : undefined}
      tabIndex={canOpenArtist ? 0 : undefined}
      onClick={
        canOpenArtist
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              openArtist?.(track);
            }
          : undefined
      }
      onKeyDown={
        canOpenArtist
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              openArtist?.(track);
            }
          : undefined
      }
      onContextMenu={(event) => {
        if (event.currentTarget.closest("[data-track-context-row]")) return;
        event.preventDefault();
        event.stopPropagation();
        void copyTrackTextToClipboard(track, field);
      }}
    >
      {marqueeEnabled && scrollDuration !== null ? (
        <span
          className="aria-slow-marquee-track"
          style={{ "--marquee-duration": `${scrollDuration}s` } as CSSProperties}
        >
          <span ref={measureRef} className="aria-slow-marquee-copy">
            {content}
          </span>
          <span className="aria-slow-marquee-copy" aria-hidden="true">
            {content}
          </span>
        </span>
      ) : marqueeEnabled ? (
        <span ref={measureRef} className="inline whitespace-nowrap">
          {content}
        </span>
      ) : (
        content
      )}
    </span>
  );
}
