import { useEffect, useRef } from "react";
import { AriaIcon, type AriaIconName } from "@/components/icons/aria";
import { navItems, type ViewId } from "@/data/music";
import { cn } from "@/lib/utils";

// 浮球里的每个图标都是独立 SVG（aria-icons/nav-*.svg），不再复用
// lucide 的通用图标，避免“探索/每日推荐”这种入口撞图。
const navIconNames: Partial<Record<ViewId, AriaIconName>> = {
  player: "nav-player",
  cloud: "nav-cloud",
  artists: "nav-artists",
  explore: "nav-explore",
  daily: "nav-daily",
  radar: "nav-radar",
  stats: "nav-stats",
};
export function FloatingNav({
  activeView,
  open,
  raised,
  visibleIds,
  onOpenChange,
  onRequestClose,
  onPick,
}: {
  activeView: ViewId;
  open: boolean;
  raised?: boolean;
  visibleIds?: ViewId[];
  onOpenChange: (open: boolean) => void;
  onRequestClose: () => void;
  onPick: (id: ViewId) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const openedByHoverAtRef = useRef<number>(0);
  const pinnedRef = useRef(false);

  function cancelClose() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }

  useEffect(() => {
    if (!open) {
      pinnedRef.current = false;
      openedByHoverAtRef.current = 0;
      return;
    }
    const dismiss = () => onOpenChange(false);
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
      dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("blur", dismiss);
    return () => {
      cancelClose();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", dismiss);
    };
  }, [open, onOpenChange]);

  const targetIds = visibleIds ?? (["player", "cloud", "artists", "explore", "daily", "radar", "stats"] as ViewId[]);
  const nodes = targetIds
    .map((id) => navItems.find((item) => item.id === id))
    .filter((item): item is (typeof navItems)[number] => Boolean(item));
  const nodePositions = nodes.map((_, index) => ({
    x: 120,
    y: 364 - (nodes.length - 1 - index) * 56,
  }));
  const center = { x: 42, y: 428 };
  const waveDelays = [0, 32, 58, 78, 94, 106, 114];

  return (
    <div
      ref={root}
      className={cn(
        "floating-nav-dock absolute bottom-8 left-7 z-40 h-[468px] w-[188px]",
        open ? "pointer-events-auto" : "pointer-events-none",
        raised && "bottom-24",
      )}
      onMouseEnter={cancelClose}
      onMouseLeave={() => {
        if (pinnedRef.current) return;
        cancelClose();
        closeTimer.current = window.setTimeout(onRequestClose, 180);
      }}
      onKeyDown={event => {
        // Keep Space on the focused navigation button, not the player shortcut.
        if (event.key === " ") event.stopPropagation();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="floating-nav-orb pointer-events-auto absolute z-30 flex size-[4.5rem] items-center justify-center rounded-full border shadow-[0_18px_50px_rgba(47,55,76,0.16)] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.92] [&_*]:pointer-events-none"
        style={{ left: center.x - 36, top: center.y - 36 }}
        aria-label="副导航"
        aria-expanded={open}
        aria-controls="floating-nav-nodes"
        onMouseEnter={() => {
          if (!open) {
            openedByHoverAtRef.current = Date.now();
            onOpenChange(true);
          }
        }}
        onClick={() => {
          cancelClose();
          if (open && !pinnedRef.current && Date.now() - openedByHoverAtRef.current < 450) {
            pinnedRef.current = true;
            openedByHoverAtRef.current = 0;
            onOpenChange(true);
            return;
          }
          const nextOpen = !open;
          pinnedRef.current = nextOpen;
          openedByHoverAtRef.current = 0;
          onOpenChange(nextOpen);
        }}
      >
        <AriaIcon
          name="nav-orb"
          className={cn(
            "size-9 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
            open && "rotate-45 scale-[0.9]",
          )}
        />
      </button>

      <svg
        className={cn(
          "pointer-events-none absolute inset-0 h-full w-full overflow-visible transition-opacity duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
          open ? "opacity-100" : "opacity-0",
        )}
        aria-hidden="true"
      >
        {nodePositions.map((pos, index) => {
          const midX = center.x + (pos.x - center.x) * 0.48;
          const midY = center.y + (pos.y - center.y) * 0.58;
          const wave = index % 2 === 0 ? 10 : -10;
          const path = `M ${center.x} ${center.y} C ${midX - 8} ${midY + 10}, ${midX + wave} ${midY - 10}, ${pos.x} ${pos.y}`;
          const delayMs = waveDelays[index] ?? 114;

          return (
            <g key={`${pos.x}-${pos.y}`}>
              <path
                d={path}
                className="nav-wave-base"
                style={{ transitionDelay: open ? `${delayMs}ms` : "0ms" }}
              />
              {open && (
                <path
                  d={path}
                  className="nav-wave-flow"
                  style={{ animationDelay: `${index * 90}ms` }}
                />
              )}
            </g>
          );
        })}
      </svg>

      <div id="floating-nav-nodes" inert={!open} className="pointer-events-none absolute inset-0" aria-hidden={!open}>
        {nodes.map((item, index) => {
          const pos = nodePositions[index];
          const iconName = navIconNames[item.id] ?? "nav-player";
          const active = activeView === item.id;
          const delayMs = waveDelays[index] ?? 114;

          return (
            <button
              key={item.id}
              type="button"
              className={cn(
                "floating-nav-node group absolute z-20 flex size-12 items-center justify-center rounded-full border shadow-[0_14px_34px_rgba(47,55,76,0.13)] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.92] [&_*]:pointer-events-none",
                open ? "pointer-events-auto scale-100 opacity-100" : "pointer-events-none scale-[0.86] opacity-0",
                active && "is-active",
              )}
              style={{
                left: pos.x - 24,
                top: pos.y - 24,
                transitionDelay: open ? `${delayMs}ms` : "0ms",
              }}
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                cancelClose();
                pinnedRef.current = false;
                onPick(item.id);
              }}
            >
              <AriaIcon name={iconName} className={cn("size-6", active && "size-[1.65rem]")} />
              <span className="floating-nav-tooltip pointer-events-none absolute left-full ml-2 whitespace-nowrap rounded-full bg-neutral-950 px-3 py-1.5 text-xs font-medium text-white opacity-0 shadow-sm transition group-hover:opacity-100 group-focus-visible:opacity-100">
                {item.label}
                {item.id === "artists" ? (
                  <span className="ml-1.5 text-white/55">多源</span>
                ) : item.id === "cloud" ? (
                  <span className="ml-1.5 text-white/55">云盘</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

