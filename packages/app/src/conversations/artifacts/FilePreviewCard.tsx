import { useEffect, useState } from "react";
import { Icon, cn } from "@openfox/ui";
import { fileTypeVisual } from "./localFiles";
import {
  buildWorkbookFromBinary,
  buildWorkbookFromDelimitedText,
  extractSpreadsheetThumbnailRows,
} from "./sheet/workbookAdapter";

/** 为本地 File 异步提取微型缩略图数据（图片 URL 或表格前几行单元格）。 */
function useLocalFileThumb(file?: File) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [tableRows, setTableRows] = useState<string[][] | null>(null);

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      setTableRows(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|gif|webp)$/i.test(lower)
    ) {
      const url = URL.createObjectURL(file);
      setImageUrl(url);
      setTableRows(null);
      return () => URL.revokeObjectURL(url);
    }

    let cancelled = false;
    setImageUrl(null);
    if (/\.(csv|tsv)$/i.test(lower) && file.size <= 512 * 1024) {
      void file
        .slice(0, 16 * 1024)
        .text()
        .then((text) => {
          if (cancelled) return;
          const model = buildWorkbookFromDelimitedText(
            text,
            file.name,
            lower.endsWith(".tsv") ? "\t" : ",",
          );
          setTableRows(extractSpreadsheetThumbnailRows(model, 5, 4));
        })
        .catch(() => {});
    } else if (/\.(xlsx|xls)$/i.test(lower) && file.size <= 2 * 1024 * 1024) {
      void file
        .arrayBuffer()
        .then((buffer) => {
          if (cancelled) return;
          const model = buildWorkbookFromBinary(buffer, file.name);
          setTableRows(extractSpreadsheetThumbnailRows(model, 5, 4));
        })
        .catch(() => {});
    } else {
      setTableRows(null);
    }
    return () => {
      cancelled = true;
    };
  }, [file]);

  return { imageUrl, tableRows };
}

/** 渲染微型文件缩略图表面（对齐 ChatGPT 对话区文件卡片缩略图视觉）。 */
export function FileThumbnailSurface({
  name,
  imageSrc,
  tableRows,
  className,
}: {
  name: string;
  imageSrc?: string | null;
  tableRows?: string[][] | null;
  className?: string;
}) {
  const visual = fileTypeVisual(name);

  if (imageSrc) {
    return (
      <div
        className={cn(
          "relative overflow-hidden rounded-md border border-line-soft bg-surface-muted",
          className,
        )}
      >
        <img src={imageSrc} alt="" className="h-full w-full object-cover" />
      </div>
    );
  }

  if (visual.kind === "excel") {
    const previewRows =
      tableRows && tableRows.length > 0
        ? tableRows
        : [
            ["", "", ""],
            ["", "", ""],
            ["", "", ""],
            ["", "", ""],
          ];
    return (
      <div
        aria-hidden="true"
        className={cn(
          "relative overflow-hidden rounded-md border border-line-soft bg-white p-1.5 text-[7px] leading-[10px] text-fg-secondary",
          className,
        )}
      >
        <div className="grid grid-cols-3 gap-px bg-line-soft/80">
          {previewRows.slice(0, 4).flatMap((row, r) =>
            [0, 1, 2].map((c) => (
              <div
                key={`${r}-${c}`}
                className={cn(
                  "h-3 truncate px-0.5",
                  r === 0
                    ? "bg-[#eef6f1] font-medium text-[#1d6f42]"
                    : "bg-white",
                )}
              >
                {row[c] ?? ""}
              </div>
            )),
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex flex-col gap-1 overflow-hidden rounded-md border border-line-soft bg-white p-2",
        className,
      )}
    >
      <div className="flex items-center gap-1">
        <span
          className={cn(
            "inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-[3px] px-1 text-[8px] font-semibold",
            visual.badgeClassName,
          )}
        >
          {visual.badgeText || "DOC"}
        </span>
        <span className="h-1.5 flex-1 rounded-full bg-surface-muted" />
      </div>
      <span className="h-1 w-full rounded-full bg-surface-muted" />
      <span className="h-1 w-5/6 rounded-full bg-surface-muted" />
      <span className="h-1 w-2/3 rounded-full bg-surface-muted" />
    </div>
  );
}

/**
 * 对话区带缩略图预览的紧凑文件卡片（用于输入框待发送文件、Run 产物等）：
 * 点击卡片主体可直接在右侧侧边栏打开预览。
 */
export function CompactThumbnailFileCard({
  name,
  subtitle,
  ariaLabel,
  file,
  imageSrc,
  expired = false,
  onOpen,
  onRemove,
  removeLabel,
  removeDisabled,
}: {
  name: string;
  subtitle?: string;
  ariaLabel?: string;
  file?: File;
  imageSrc?: string | null;
  expired?: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  removeDisabled?: boolean;
}) {
  const visual = fileTypeVisual(name);
  const localThumb = useLocalFileThumb(file);
  const resolvedImage = imageSrc ?? localThumb.imageUrl;

  return (
    <div className="group/card relative flex w-[132px] shrink-0 flex-col overflow-hidden rounded-xl border border-line-default bg-surface-card shadow-xs transition-colors hover:border-line-strong">
      <button
        type="button"
        aria-label={ariaLabel ?? name}
        title={name}
        onClick={onOpen}
        disabled={!onOpen}
        className="flex flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default"
      >
        <div className="bg-surface-muted/40 p-1.5 pb-1">
          <FileThumbnailSurface
            name={name}
            imageSrc={resolvedImage}
            tableRows={localThumb.tableRows}
            className="h-[62px] w-full"
          />
        </div>
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <span className={cn("inline-flex shrink-0", visual.iconClassName)}>
            <Icon name={visual.icon} size={13} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={cn(
                "truncate text-caption font-medium text-fg-default",
                expired && "text-fg-muted line-through",
              )}
            >
              {name}
            </span>
            {subtitle && (
              <span className="truncate text-[10px] text-fg-muted">
                {subtitle}
              </span>
            )}
          </span>
        </div>
      </button>
      {onRemove && removeLabel && (
        <button
          type="button"
          aria-label={removeLabel}
          title={removeLabel}
          disabled={removeDisabled}
          onClick={onRemove}
          className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full border border-line-default bg-surface-card/90 text-fg-muted opacity-90 shadow-xs hover:bg-surface-hover hover:text-fg-default disabled:opacity-40"
        >
          <Icon name="x" size={11} />
        </button>
      )}
    </div>
  );
}
