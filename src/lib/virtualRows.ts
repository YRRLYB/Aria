import { useLayoutEffect, useMemo, useState } from "react";

export type VirtualRow = {
  index: number;
  offsetTop: number;
};

export function calculateVirtualRange({
  count,
  rowHeight,
  scrollTop,
  viewportHeight,
  overscan = 6,
}: {
  count: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
}) {
  if (count <= 0 || rowHeight <= 0) {
    return { startIndex: 0, endIndex: 0, totalHeight: 0 };
  }

  const safeViewportHeight = Math.max(0, viewportHeight);
  // A search can shrink the list while the browser still reports its old
  // scroll position. Clamp to the new extent so results remain visible.
  const safeScrollTop = Math.min(Math.max(0, scrollTop), Math.max(0, count * rowHeight - safeViewportHeight));
  const startIndex = Math.max(0, Math.floor(safeScrollTop / rowHeight) - overscan);
  const endIndex = Math.min(count, Math.ceil((safeScrollTop + safeViewportHeight) / rowHeight) + overscan);

  return {
    startIndex,
    endIndex: Math.max(startIndex, endIndex),
    totalHeight: count * rowHeight,
  };
}

export function useVirtualRows({
  count,
  rowHeight,
  overscan = 6,
}: {
  count: number;
  rowHeight: number;
  overscan?: number;
}) {
  // A filter, tab or loading state can unmount the scrolling element while
  // the list component remains mounted. Follow the element itself.
  const [container, containerRef] = useState<HTMLDivElement | null>(null);
  const [range, setRange] = useState(() =>
    calculateVirtualRange({ count, rowHeight, overscan, scrollTop: 0, viewportHeight: 0 }),
  );

  useLayoutEffect(() => {
    if (!container) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const next = calculateVirtualRange({
        count, rowHeight, overscan,
        scrollTop: container.scrollTop,
        viewportHeight: container.clientHeight,
      });
      setRange((current) =>
        current.startIndex === next.startIndex && current.endIndex === next.endIndex
          ? current
          : next,
      );
    };
    const requestUpdate = () => {
      if (frame === null) frame = window.requestAnimationFrame(update);
    };
    update();
    container.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(requestUpdate);
    observer?.observe(container);
    return () => {
      observer?.disconnect();
      container.removeEventListener("scroll", requestUpdate);
      window.removeEventListener("resize", requestUpdate);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [container, count, rowHeight, overscan]);

  const rows = useMemo<VirtualRow[]>(
    () =>
      Array.from({ length: Math.max(0, range.endIndex - range.startIndex) }, (_, offset) => {
        const index = range.startIndex + offset;
        return { index, offsetTop: index * rowHeight };
      }),
    [range.endIndex, range.startIndex, rowHeight],
  );

  return {
    container,
    containerRef,
    rows,
    totalHeight: count > 0 && rowHeight > 0 ? count * rowHeight : 0,
  };
}
