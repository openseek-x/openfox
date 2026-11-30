import { useEffect, useState } from "react";
import { useT } from "@openfox/i18n";
import { Icon, Skeleton } from "@openfox/ui";
import { formatBytes } from "../../steps/cards";
import { VisualReview } from "../VisualReview";

/**
 * 旧版 Word (.doc) 预览器（决策 2A）：
 * - 优先调用服务端隔离 LibreOffice/Gotenberg 接口转为 PDF 高保真预览；
 * - 未配置转换服务或本地未上传草稿文件时，展示清晰格式提示与下载入口。
 */
export function LegacyDocViewer({
  name,
  sizeBytes,
  downloadUrl,
  loadPdfPreview,
}: {
  name: string;
  sizeBytes: number;
  downloadUrl?: string;
  loadPdfPreview?: (signal: AbortSignal) => Promise<Blob>;
}) {
  const t = useT();
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">(
    loadPdfPreview ? "loading" : "fallback",
  );

  useEffect(() => {
    if (!loadPdfPreview) {
      setStatus("fallback");
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    setPdfBlob(null);
    void loadPdfPreview(controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        setPdfBlob(blob);
        setStatus("ready");
      },
      () => {
        if (controller.signal.aborted) return;
        setStatus("fallback");
      },
    );
    return () => controller.abort();
  }, [loadPdfPreview, name]);

  if (status === "loading") {
    return (
      <div aria-busy="true" className="flex flex-col gap-3 p-6">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (status === "ready" && pdfBlob) {
    return <VisualReview blob={pdfBlob} name={name} pdf />;
  }

  return (
    <div
      data-testid="legacy-doc-fallback"
      className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <span
        aria-hidden="true"
        className="flex size-14 items-center justify-center rounded-xl bg-[#2b579a] text-xl font-bold text-white shadow-sm"
      >
        W
      </span>
      <div className="max-w-sm space-y-1.5">
        <p className="break-words text-body font-medium text-fg-default">
          {name}
        </p>
        <p className="text-caption text-fg-muted">
          Word 97-2003 (.doc) · {formatBytes(sizeBytes)}
        </p>
        <p className="pt-1 text-body-sm text-fg-secondary">
          {t("artifacts.preview.legacyDocHint")}
        </p>
      </div>
      {downloadUrl && (
        <a
          href={downloadUrl}
          download={name}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-line-default bg-surface-card px-4 text-body-sm font-medium text-fg-default hover:bg-surface-hover"
        >
          <Icon name="download" size={16} />
          {t("artifacts.preview.download")}
        </a>
      )}
    </div>
  );
}
