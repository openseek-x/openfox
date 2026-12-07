import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { cn } from "../cn";

export type ChipVariant = "subtle" | "outline" | "soft";
export type ChipSize = "24" | "28";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ChipVariant;
  size?: ChipSize;
  /** 选中或激活态 */
  active?: boolean;
  /** 空值/占位态，文字弱化 */
  muted?: boolean;
  /** 胶囊形状：rounded-full 或 rounded-md，默认 rounded-md */
  pill?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}

const sizeClass: Record<ChipSize, string> = {
  "24": "h-6 px-2 text-caption gap-1.5",
  "28": "h-7 px-2.5 text-body-sm gap-1.5",
};

const variantClass: Record<ChipVariant, string> = {
  subtle:
    "border border-line-subtle bg-surface-muted/60 hover:border-line-default hover:bg-surface-hover",
  outline:
    "border border-line-soft bg-surface-card hover:border-line-default hover:bg-surface-hover",
  soft: "border border-transparent bg-surface-muted/70 hover:bg-surface-active/80",
};

/** 紧凑交互胶囊：统一筛选按钮、任务属性行与会话标签的高度、轻描边与交互反馈。 */
export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  {
    variant = "subtle",
    size = "24",
    active = false,
    muted = false,
    pill = false,
    leading,
    trailing,
    className,
    type = "button",
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex min-w-0 shrink-0 items-center transition-colors duration-100 select-none motion-reduce:transition-none",
        "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
        sizeClass[size],
        pill ? "rounded-full" : "rounded-md",
        active
          ? "border border-line-strong bg-surface-active font-medium text-fg-default"
          : cn(
              variantClass[variant],
              muted ? "text-fg-muted" : "text-fg-default",
            ),
        className,
      )}
      {...rest}
    >
      {leading && <span className="flex shrink-0">{leading}</span>}
      <span className="min-w-0 truncate">{children}</span>
      {trailing && <span className="flex shrink-0">{trailing}</span>}
    </button>
  );
});
