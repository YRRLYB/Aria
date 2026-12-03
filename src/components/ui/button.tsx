import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[transform,color,background-color,border-color,box-shadow,filter] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&>svg]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--accent)] text-white shadow-[0_6px_18px_-6px_color-mix(in_srgb,var(--aria-accent)_48%,transparent)] hover:brightness-95 active:brightness-90",
        ghost:
          "text-[var(--text-secondary)] hover:bg-[var(--canvas-wash)] hover:text-[var(--text-primary)]",
        glass:
          "border border-transparent bg-transparent text-[var(--text-secondary)] hover:border-[var(--canvas-border-subtle)] hover:bg-[var(--canvas-wash)] hover:text-[var(--text-primary)]",
        subtle:
          "bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--canvas-wash-hover)]",
        danger:
          "bg-rose-500/12 text-rose-600 hover:bg-rose-500/18 dark:text-rose-300 dark:hover:bg-rose-500/24",
      },
      size: {
        default: "h-10 px-5",
        sm: "h-8 px-3 text-xs",
        icon: "size-10 p-0",
        iconLg: "size-14 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size }), className)}
        ref={ref}
        type={type ?? (asChild ? undefined : "button")}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
