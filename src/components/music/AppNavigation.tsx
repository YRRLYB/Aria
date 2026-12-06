import { motion } from "framer-motion";
import { navItems, type ViewId } from "@/data/music";
import { cn } from "@/lib/utils";

// These are the six places a listener visits most often. Advanced tools live
// in the floating secondary navigation so the header remains a single row.
const primaryIds: ViewId[] = ["home", "player", "local", "liked", "history", "playlists"];

export function AppNavigation({
  activeView,
  onPick,
  orientation = "horizontal",
}: {
  activeView: ViewId;
  onPick: (id: ViewId) => void;
  orientation?: "horizontal" | "vertical";
}) {
  const links = primaryIds
    .map((id) => navItems.find((item) => item.id === id))
    .filter((item): item is (typeof navItems)[number] => Boolean(item));

  if (orientation === "vertical") {
    return (
      <nav className="app-navigation app-navigation-vertical flex w-full flex-col" aria-label="主导航">
        <div className="app-nav-group-vertical flex w-full flex-col gap-1">
          {links.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={cn(
                  "app-nav-link app-nav-link-vertical w-full !justify-start px-3 py-2 text-[13px]",
                  active && "is-active",
                )}
                aria-current={active ? "page" : undefined}
                onClick={() => onPick(item.id)}
              >
                {active && (
                  <motion.span
                    layoutId="aria-sidebar-nav-pill"
                    aria-hidden="true"
                    className="app-nav-pill"
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  />
                )}
                <Icon className="relative z-10 size-4 shrink-0" aria-hidden="true" />
                <span className="relative z-10 truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    );
  }

  return (
    <nav className="app-navigation" aria-label="主导航">
      <div className="app-nav-scroll no-scrollbar">
        <div className="app-nav-group">
          {links.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={cn("app-nav-link", active && "is-active")}
                aria-current={active ? "page" : undefined}
                onClick={() => onPick(item.id)}
              >
                {active && (
                  <motion.span
                    layoutId="aria-primary-nav-pill"
                    aria-hidden="true"
                    className="app-nav-pill"
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  />
                )}
                <Icon className="relative z-10" aria-hidden="true" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
