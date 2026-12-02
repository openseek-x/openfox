import type { ReactNode } from "react";

import { cn } from "../cn";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
  className?: string;
}

/** 统一空态 / 加载态 / 失败态居中占位，收口图标容器、标题与操作区间距。 */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  busy = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      role={busy ? "status" : undefined}
      aria-busy={busy || undefined}
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-2.5 p-10 text-center",
        className,
      )}
    >
      {icon}
      <h2 className="text-body font-semibold tracking-[-0.01em] text-fg-default">
        {title}
      </h2>
      {description && (
        <p className="max-w-md text-body-sm text-fg-muted">{description}</p>
      )}
      {actions && (
        <div className="mt-1.5 flex items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
