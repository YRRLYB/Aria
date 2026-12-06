import type { UiCatalogIconKey } from "@/lib/pluginsApi";
import { cn } from "@/lib/utils";
import {
  BilibiliLogo,
  NeteaseLogo,
  PluginSourceLogo,
  QqLogo,
  YoutubeLogo,
} from "./SourceLogos";

/**
 * Clean modular SVG icon for the top-right header bar (next to Dark Mode).
 * Three anchored rounded tiles and a fourth module floating gently into place,
 * calibrated to match Lucide 1.75px strokes cleanly at 16-18px.
 */
export function PluginStoreIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("size-4", className)}
    >
      <rect x="3.75" y="4.25" width="6.75" height="6.75" rx="2" />
      <rect x="3.75" y="13.5" width="6.75" height="6.75" rx="2" />
      <rect x="13" y="13.5" width="6.75" height="6.75" rx="2" />
      <rect
        x="13.9"
        y="3.6"
        width="6.25"
        height="6.25"
        rx="1.8"
        transform="rotate(12 17.025 6.725)"
        fill="currentColor"
        fillOpacity="0.16"
      />
    </svg>
  );
}

/**
 * Official brand SVGs for plugin cards—reusing Aria's native SourceLogos for
 * NetEase, QQ Music, Bilibili, and YouTube Music, alongside crisp rounded-square
 * vector emblems for LRCLIB, Last.fm, and community sandbox scripts.
 */
export function PluginDomainGlyph({
  iconKey,
  className,
}: {
  iconKey: UiCatalogIconKey | "community";
  accentColor?: string;
  className?: string;
}) {
  const sizeCls = cn("size-10 shrink-0", className);

  if (iconKey === "netease") {
    return <NeteaseLogo className={sizeCls} />;
  }
  if (iconKey === "qq") {
    return <QqLogo className={sizeCls} />;
  }
  if (iconKey === "bilibili") {
    return <BilibiliLogo className={sizeCls} />;
  }
  if (iconKey === "youtube") {
    return <YoutubeLogo className={sizeCls} />;
  }
  if (iconKey === "lrclib") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="#5B5CE6" />
        <path
          d="M6.5 8.5h11M6.5 12h11M6.5 15.5h6.5"
          stroke="#fff"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <circle cx="16.75" cy="15.5" r="1.4" fill="#fff" />
      </svg>
    );
  }
  if (iconKey === "lastfm") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="#D51007" />
        <path
          d="M10.4 14.3a2.7 2.7 0 1 1-4.6-1.9c.52-.54 1.24-.85 2.02-.85 1.38 0 2.1.86 2.86 2.15l.74 1.22c.68 1.13 1.4 1.88 2.82 1.88 1.26 0 2.18-.72 2.18-1.67 0-.87-.62-1.35-1.73-1.64l-1.08-.29c-.74-.19-1.09-.48-1.09-.98 0-.56.51-.95 1.25-.95.67 0 1.15.27 1.37.76"
          fill="none"
          stroke="#fff"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (iconKey === "itunes") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="#FA233B" />
        <path
          d="M15.6 7.1v7.45a2.15 2.15 0 1 1-1.5-2.05V9.35l-4.6 1.05v4.95a2.15 2.15 0 1 1-1.5-2.05V8.65c0-.46.32-.86.77-.96l5.85-1.34c.54-.12.98.28.98.75Z"
          fill="#fff"
        />
      </svg>
    );
  }
  if (iconKey === "radio") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="#0EA5E9" />
        <circle cx="12" cy="12.5" r="1.75" fill="#fff" />
        <path
          d="M8.8 15.7a4.5 4.5 0 0 1 0-6.4M15.2 9.3a4.5 4.5 0 0 1 0 6.4M6.4 18.1a7.9 7.9 0 0 1 0-11.2M17.6 6.9a7.9 7.9 0 0 1 0 11.2"
          fill="none"
          stroke="#fff"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (iconKey === "lx") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="#7C3AED" />
        <path
          d="M7.2 8.2v7.6h3.4M13.2 8.2l3.6 7.6M16.8 8.2l-3.6 7.6"
          fill="none"
          stroke="#fff"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (iconKey === "aurora") {
    return (
      <svg viewBox="0 0 24 24" className={sizeCls} aria-hidden="true">
        <defs>
          <linearGradient id="aria-aurora-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6366F1" />
            <stop offset="52%" stopColor="#EC4899" />
            <stop offset="100%" stopColor="#06B6D4" />
          </linearGradient>
        </defs>
        <rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="url(#aria-aurora-grad)" />
        <path
          d="M5.5 14.5c2.2-4.2 4.5-6.2 6.8-4.5 2.1 1.5 3.9-.3 6.2-3.5"
          fill="none"
          stroke="#fff"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <path
          d="M6.2 17.5c2.4-2.1 4.2-2.6 6.1-1.3 1.7 1.1 3.4.3 5.5-2.1"
          fill="none"
          stroke="#fff"
          strokeOpacity="0.72"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M16.2 6.2l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45Z"
          fill="#fff"
        />
      </svg>
    );
  }
  if (iconKey === "community") {
    return <PluginSourceLogo className={sizeCls} />;
  }
  return <PluginSourceLogo className={sizeCls} />;
}

export function resolveInstalledPluginIconKey(
  idOrName: string,
  opts?: { sourceId?: string | null; protocol?: "lx" | "musicfree" | null },
): UiCatalogIconKey | "community" {
  const key = idOrName.toLowerCase();
  const src = (opts?.sourceId ?? "").toLowerCase();
  if (key.includes("netease") || src === "netease") return "netease";
  if (key.includes("qq") || src === "qq") return "qq";
  if (key.includes("bilibili") || src === "bilibili") return "bilibili";
  if (key.includes("youtube") || src === "youtube") return "youtube";
  if (key.includes("lrclib")) return "lrclib";
  if (key.includes("lastfm")) return "lastfm";
  if (key.includes("itunes")) return "itunes";
  if (key.includes("radio")) return "radio";
  if (key.includes("aurora") || key.includes("theme")) return "aurora";
  if (opts?.protocol === "lx" || key.includes("lx")) return "lx";
  return "community";
}
