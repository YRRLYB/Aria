import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] px-3 text-xs font-medium text-[var(--text-secondary)]",
        className,
      )}
      {...props}
    />
  );
}
