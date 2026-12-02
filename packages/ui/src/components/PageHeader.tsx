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
}

/** 标准页面顶栏：统一高度 44px、极淡底线与标题排版，替代各业务页手写 header。 */
export function PageHeader({
  title,
  leading,
  actions,
  bordered = true,
  className,
  children,
  ...rest
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex min-h-11 shrink-0 flex-wrap items-center gap-2 px-4 py-1",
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
