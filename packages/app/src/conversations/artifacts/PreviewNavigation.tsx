import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@openfox/ui";

// 文件预览将分页与缩放控件放进共同顶栏；独立文档窗口仍可就地显示。
export const PreviewNavigationTarget = createContext<HTMLElement | null>(null);
export const PreviewZoomTarget = createContext<HTMLElement | null>(null);

export function PreviewNavigation({ children }: { children: ReactNode }) {
  const target = useContext(PreviewNavigationTarget);
  const controls = (
    <div className="flex h-7 shrink-0 items-center gap-0.5 rounded-lg border border-line-subtle bg-surface-card px-0.5 text-caption text-fg-secondary">
      {children}
    </div>
  );
  return target ? createPortal(controls, target) : controls;
}

export const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function PreviewZoom({
  value,
  onChange,
  label,
  fitLabel,
  allowFit = true,
}: {
  value: number | "fit";
  onChange: (next: number | "fit") => void;
  label: string;
  fitLabel?: string;
  allowFit?: boolean;
}) {
  const target = useContext(PreviewZoomTarget);
  const control = (
    <label className="relative inline-flex h-7 shrink-0 items-center rounded-lg border border-line-default bg-surface-card text-body-sm text-fg-default hover:bg-surface-hover">
      <select
        aria-label={label}
        value={value}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === "fit" ? "fit" : Number(raw));
        }}
        className="h-full cursor-pointer appearance-none bg-transparent pr-7 pl-2.5 text-caption font-medium text-fg-default outline-none"
      >
        {allowFit && fitLabel && <option value="fit">{fitLabel}</option>}
        {ZOOM_PRESETS.map((preset) => (
          <option key={preset} value={preset}>
            {Math.round(preset * 100)}%
          </option>
        ))}
      </select>
      <Icon
        name="chevron-down"
        size={13}
        className="pointer-events-none absolute right-2 text-fg-muted"
      />
    </label>
  );
  return target ? createPortal(control, target) : control;
}

/** 宽侧栏单行顶栏插槽：将文件预览与画布动作收入 44px 工作区顶栏，消除双层工具栏与重复文件名。 */
export const WorkspaceToolbarTarget = createContext<HTMLElement | null>(null);
export const useWorkspaceToolbarTarget = () =>
  useContext(WorkspaceToolbarTarget);

/** 统一的文件来源路径面包屑（用于 Run 产物、对话附件与本地待发送文件头）。 */
export function FileBreadcrumb({ segments }: { segments: readonly string[] }) {
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex min-w-0 items-center gap-1 overflow-hidden rounded-full bg-surface-muted/70 px-3 py-1 text-caption"
    >
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        return (
          <span
            key={`${segment}-${index}`}
            className="flex min-w-0 items-center gap-1"
          >
            {index > 0 && (
              <span aria-hidden="true" className="shrink-0 text-fg-subtle">
                /
              </span>
            )}
            <span
              className={
                isLast
                  ? "truncate font-medium text-fg-default"
                  : "truncate text-fg-muted"
              }
            >
              {segment}
            </span>
          </span>
        );
      })}
    </nav>
  );
}
