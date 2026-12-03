import type { CSSProperties } from "react";
import type { UiCatalogIconKey } from "@/lib/pluginsApi";
import { cn } from "@/lib/utils";

/**
 * Hand-crafted modular SVG icon for the Aria Plugin Marketplace.
 * Mirrors Lucide 1.75px rounded strokes while depicting three anchored blocks
 * and a luminous top-right module docking into place.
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
      <rect x="3.5" y="4.5" width="7" height="7" rx="2.1" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2.1" />
      <rect x="12.5" y="13.5" width="7" height="7" rx="2.1" />
      <rect
        x="14.1"
        y="3.4"
        width="6.4"
        height="6.4"
        rx="1.9"
        transform="rotate(11 17.3 6.6)"
        fill="currentColor"
        fillOpacity="0.14"
      />
      <path d="M17.3 5.5v2.2M16.2 6.6h2.2" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Bespoke crisp vector emblems for official and community plugin cards.
 */
export function PluginDomainGlyph({
  iconKey,
  accentColor,
  className,
}: {
  iconKey: UiCatalogIconKey | "community";
  accentColor?: string;
  className?: string;
}) {
  const accent = accentColor || "#9b83e8";
  const boxStyle: CSSProperties = {
    background: `color-mix(in srgb, ${accent} 13%, var(--canvas-wash, rgba(255,255,255,0.85)))`,
    color: accent,
    borderColor: `color-mix(in srgb, ${accent} 22%, transparent)`,
  };

  return (
    <span
      style={boxStyle}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-2xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]",
        className,
      )}
    >
      {iconKey === "netease" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M14.5 4v9.2a3.3 3.3 0 1 1-2.2-3.1" />
          <path d="M14.5 6.8a5.6 5.6 0 1 1-7.8 5.1c0-3.2 2.4-5.9 5.6-6.3" />
        </svg>
      ) : iconKey === "qq" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M9 17.2a2.2 2.2 0 1 1-3-2.05V7.6a1.5 1.5 0 0 1 1.15-1.46l8.5-2.1A1.4 1.4 0 0 1 17.4 5.4v8.2a2.2 2.2 0 1 1-1.8-2.16" />
          <path d="M6 10.2l11.4-2.7" />
        </svg>
      ) : iconKey === "bilibili" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M8 4l2.4 2.5M16 4l-2.4 2.5" />
          <rect x="4" y="6.8" width="16" height="12.2" rx="3.2" />
          <path d="M9 11.8v2.2M15 11.8v2.2" />
        </svg>
      ) : iconKey === "youtube" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <rect x="3.5" y="6" width="17" height="12" rx="3.6" />
          <path d="M10.4 9.5l4.8 2.5-4.8 2.5v-5z" fill="currentColor" fillOpacity="0.18" />
        </svg>
      ) : iconKey === "lrclib" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M5 7h11M5 11.5h14M5 16h8" />
          <circle cx="17.5" cy="16" r="2.2" fill="currentColor" fillOpacity="0.2" />
        </svg>
      ) : iconKey === "lastfm" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M4.5 14.5c2.2 0 3.2-6 5-6s2.8 7 4.8 7 2.4-4.5 5.2-4.5" />
          <circle cx="19.5" cy="11" r="1.3" fill="currentColor" />
        </svg>
      ) : iconKey === "community" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
          <path d="M8.5 8.5L5 12l3.5 3.5M15.5 8.5L19 12l-3.5 3.5" />
          <path d="M13 6.5l-2 11" />
        </svg>
      ) : (
        <PluginStoreIcon className="size-5" />
      )}
    </span>
  );
}
