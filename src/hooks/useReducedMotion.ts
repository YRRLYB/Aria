import { useSyncExternalStore } from "react";

const query = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");

function subscribe(listener: () => void) {
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

/** Keep imperative scroll, pointer and canvas effects in sync with system preferences. */
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, () => query?.matches ?? false, () => false);
}
