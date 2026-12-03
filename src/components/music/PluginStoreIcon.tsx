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
  if (iconKey === "community") {
    return <PluginSourceLogo className={sizeCls} />;
  }
  return <PluginSourceLogo className={sizeCls} />;
}
