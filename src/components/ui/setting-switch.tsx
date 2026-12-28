import { cn } from "@/lib/utils";

export function SettingSwitch({
  checked,
  onToggle,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onToggle: () => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "relative flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition disabled:cursor-not-allowed disabled:opacity-45",
        checked ? "bg-neutral-950" : "bg-neutral-200",
      )}
    >
      <span className={cn("size-5 rounded-full bg-white shadow-sm transition", checked && "translate-x-5")} />
    </button>
  );
}
