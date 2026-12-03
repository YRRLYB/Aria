import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Canvas dialog wrapper: mounts the native <dialog> ONLY while `open` is true,
 * preventing browser `display: flex` overrides from trapping a closed modal
 * over the viewport, and avoids full-screen backdrop blur curtains.
 */
export function CanvasDialog({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  busy = false,
  maxWidthClassName = "max-w-lg",
  sheetClassName,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  busy?: boolean;
  maxWidthClassName?: string;
  sheetClassName?: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal?.();
    } else if (dialog.open) {
      dialog.close?.();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      aria-label={ariaLabel}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 m-auto hidden h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-black/28 p-4 backdrop:bg-transparent open:flex sm:p-6 dark:bg-black/52"
    >
      <section
        onMouseDown={(event) => event.stopPropagation()}
        className={cn(
          "aria-canvas-sheet w-full rounded-[1.5rem] border border-[var(--canvas-border-subtle)] bg-[var(--canvas-popover-bg)] p-6 text-[var(--text-primary)] shadow-[0_24px_70px_rgba(15,18,32,0.22)] dark:shadow-[0_28px_80px_rgba(0,0,0,0.52)]",
          maxWidthClassName,
          sheetClassName,
        )}
      >
        {children}
      </section>
    </dialog>
  );
}
