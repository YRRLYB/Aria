import { useEffect } from "react";
import { createDebouncedTask } from "@/lib/debouncedTask";

/** Coalesce frequent changes, but keep the last edit when the renderer closes. */
export function useDelayedSave<T>(value: T, save: (value: T) => void, delayMs: number) {
  useEffect(() => {
    const task = createDebouncedTask(() => {
      try {
        save(value);
      } catch {
        // Full or unavailable local storage must never interrupt playback.
      }
    }, delayMs);
    task.schedule();
    window.addEventListener("pagehide", task.flush);
    return () => {
      window.removeEventListener("pagehide", task.flush);
      task.cancel();
    };
  }, [value, save, delayMs]);
}
