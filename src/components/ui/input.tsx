import * as React from "react";
import { Eye, EyeOff, Search, X } from "@/components/icons/controls";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "h-10 w-full rounded-xl border border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-neutral-400 outline-none transition-[background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[var(--canvas-wash-hover)] focus:border-transparent focus:bg-[var(--canvas-wash-hover)] focus:ring-2 focus:ring-[var(--aria-accent)]/35 disabled:cursor-not-allowed disabled:opacity-45",
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export interface PasswordInputProps extends Omit<InputProps, "type"> {
  toggleAriaLabelShow?: string;
  toggleAriaLabelHide?: string;
}

export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  (
    {
      className,
      toggleAriaLabelShow = "显示密码",
      toggleAriaLabelHide = "隐藏密码",
      ...props
    },
    ref,
  ) => {
    const [visible, setVisible] = React.useState(false);
    return (
      <div className="relative flex items-center">
        <Input
          ref={ref}
          type={visible ? "text" : "password"}
          className={cn("pr-10", className)}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? toggleAriaLabelHide : toggleAriaLabelShow}
          className="absolute right-2 flex size-7 items-center justify-center rounded-lg text-neutral-400 transition-[background-color,color] duration-150 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.1]"
        >
          {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={cn(
          "min-h-[88px] w-full rounded-xl border border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-neutral-400 outline-none transition-[background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[var(--canvas-wash-hover)] focus:border-transparent focus:bg-[var(--canvas-wash-hover)] focus:ring-2 focus:ring-[var(--aria-accent)]/35 disabled:cursor-not-allowed disabled:opacity-45",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export function SearchInput({
  value,
  onChange,
  onClear,
  placeholder = "搜索…",
  ariaLabel,
  clearAriaLabel = "清空搜索",
  pill = true,
  size = "md",
  maxLength,
  className,
  inputClassName,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
  ariaLabel?: string;
  clearAriaLabel?: string;
  pill?: boolean;
  size?: "sm" | "md";
  maxLength?: number;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "aria-flat-input flex items-center gap-2 border border-[var(--canvas-border-subtle)] bg-[var(--canvas-wash)] text-[var(--text-primary)] transition-[background-color,border-color,box-shadow] duration-150 focus-within:border-transparent focus-within:bg-[var(--canvas-wash-hover)] focus-within:ring-2 focus-within:ring-[var(--aria-accent)]/30",
        pill ? "rounded-full" : "rounded-xl",
        size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-3.5 text-sm",
        disabled && "opacity-45",
        className,
      )}
    >
      <Search className={cn("shrink-0 text-neutral-400", size === "sm" ? "size-3.5" : "size-4")} />
      <input
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className={cn(
          "min-w-0 flex-1 bg-transparent text-inherit outline-none placeholder:text-neutral-400",
          size === "sm" ? "text-xs" : "text-sm",
          inputClassName,
        )}
      />
      {value && !disabled && (
        <button
          type="button"
          onClick={() => {
            if (onClear) onClear();
            else onChange("");
          }}
          aria-label={clearAriaLabel}
          className="flex size-5 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-[background-color,color] duration-150 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.1]"
        >
          <X className="size-3" />
        </button>
      )}
    </label>
  );
}

export function FormField({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
        {hint && <span className="text-[11px] text-neutral-400">{hint}</span>}
      </div>
      {children}
      {error && <p className="text-[11px] font-medium text-rose-500">{error}</p>}
    </label>
  );
}
