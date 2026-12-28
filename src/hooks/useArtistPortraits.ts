import { createContext, useMemo } from "react";
import type { createArtistAvatarCache } from "@/lib/artistAvatarCache";

type Watch = (node: HTMLElement, name: string) => () => void;
export const ArtistPortraitContext = createContext<Watch | null>(null);

// An artist may appear in several lists at once. Observe only the portraits
// on screen (plus the next row), including results beyond the first page.
export function useArtistPortraits(
  enabled: boolean,
  cache: ReturnType<typeof createArtistAvatarCache>,
  update: (urls: Record<string, string | null>) => void,
) {
  return useMemo<Watch | null>(() => {
    if (!enabled) return null;
    const nodes = new Map<Element, string>();
    const visible = new Set<Element>();
    let observer: IntersectionObserver | undefined;
    let scheduled: number | undefined;
    let running = false;

    function schedule() {
      if (running || scheduled !== undefined || !visible.size) return;
      scheduled = window.setTimeout(run, 80);
    }

    async function run() {
      scheduled = undefined;
      const names = new Set<string>();
      for (const node of visible) {
        visible.delete(node);
        const name = nodes.get(node);
        if (name && cache.needsLookup(name)) names.add(name);
        if (names.size === 6) break;
      }
      if (!names.size) return;
      running = true;
      await Promise.allSettled([...names].map(name => cache.lookup(name)));
      cache.flush();
      update(cache.snapshot());
      running = false;
      schedule();
    }

    return (node, name) => {
      if (!cache.needsLookup(name)) return () => {};
      nodes.set(node, name);
      if (typeof IntersectionObserver === "undefined") {
        visible.add(node);
        schedule();
      } else {
        observer ??= new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (entry.isIntersecting && nodes.has(entry.target)) visible.add(entry.target);
            else visible.delete(entry.target);
          }
          schedule();
        }, { root: node.closest(".overflow-y-auto"), rootMargin: "220px 0px" });
        observer.observe(node);
      }
      return () => {
        nodes.delete(node);
        visible.delete(node);
        observer?.unobserve(node);
        if (!nodes.size) {
          observer?.disconnect();
          observer = undefined;
          window.clearTimeout(scheduled);
          scheduled = undefined;
        }
      };
    };
  }, [enabled, cache, update]);
}
