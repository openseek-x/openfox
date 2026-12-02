import { forwardRef, type HTMLAttributes } from "react";

import { cn } from "../cn";

export type CardVariant = "flat" | "elevated" | "interactive" | "subtle";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * flat：常规静态卡片（轻描边、无阴影）
   * elevated：需要轻微抬升的卡片（轻描边 + 单层柔影，如看板卡片）
   * interactive：可点击卡片（带悬停底色与描边过渡）
   * subtle：嵌套在白底内部的轻灰卡片（如时间线对话摘要，避免框套框）
   */
  variant?: CardVariant;
}

const variantClass: Record<CardVariant, string> = {
  flat: "border border-line-subtle bg-surface-card",
  elevated: "border border-line-subtle bg-surface-card shadow-card",
  interactive:
    "border border-line-subtle bg-surface-card transition-[border-color,background-color] duration-150 hover:border-line-default hover:bg-surface-hover/60 motion-reduce:transition-none",
  subtle: "border border-line-subtle/80 bg-surface-muted/45",
};

/** 统一卡片容器：收口圆角、轻描边与悬停反馈，避免各业务页散落硬边框与多重阴影。 */
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { variant = "flat", className, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cn("rounded-[10px]", variantClass[variant], className)}
      {...rest}
    />
  );
});
