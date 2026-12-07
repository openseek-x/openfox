import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "../cn";

export interface PageHeaderProps extends Omit<
  HTMLAttributes<HTMLElement>,
  "title"
> {
  /** 页面主标题；传入时自动渲染统一样式的标题槽位 */
  title?: ReactNode;
  /** 标题左侧前置元素（返回按钮、图标等） */
  leading?: ReactNode;
  /** 标题右侧操作区 */
  actions?: ReactNode;
  /** 是否显示底部柔和分割线，默认显示 */
  bordered?: boolean;
  /** 是否允许窄屏换行；默认 true，固定单行 44px 顶栏设为 false */
  wrap?: boolean;
  /** 是否贴底无垂直内边距（用于内嵌全高 tab 下划线的顶栏，如收件箱） */
  flush?: boolean;
  /** 是否使用紧凑内边距与间距（px-3 gap-1），适合分栏或窄顶栏 */
  compact?: boolean;
}

/** 标准页面顶栏：统一高度 44px、极淡底线与标题排版，替代各业务页手写 header。 */
export function PageHeader({
  title,
  leading,
  actions,
  bordered = true,
  wrap = true,
  flush = false,
  compact = false,
  className,
  children,
  ...rest
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex shrink-0 items-center",
        compact ? "gap-1 px-3" : "gap-2 px-4",
        wrap
          ? flush
            ? "min-h-11 flex-wrap"
            : "min-h-11 flex-wrap py-1"
          : "h-11 flex-nowrap",
        bordered && "border-b border-line-subtle",
        className,
      )}
      {...rest}
    >
      {leading}
      {title !== undefined && (
        <h1 className="min-w-0 flex-1 truncate text-body font-medium tracking-[-0.01em] text-fg-default">
          {title}
        </h1>
      )}
      {children}
      {actions && (
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {actions}
        </div>
      )}
    </header>
  );
}
