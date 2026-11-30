import { useEffect, useRef, useState } from "react";
import type {
  ArtifactAnnotation,
  ArtifactReviewAnchor,
  OfficeView,
} from "@openfox/api";
import { useT } from "@openfox/i18n";
import { Skeleton } from "@openfox/ui";
import type { SelectionRect } from "../selection";
import { UniverSheetViewer } from "./UniverSheetViewer";
import {
  buildWorkbookFromBinary,
  type ParsedWorkbookModel,
} from "./workbookAdapter";

/**
 * Excel（.xlsx / .xls）预览与审阅容器：
 * 将二进制工作簿解析为 Univer 数据模型并交由 UniverSheetViewer 渲染，
 * 失败时通知上层回退服务端 PDF 预览或下载提示。
 */
export function SpreadsheetReview({
  blob,
  view,
  name,
  editable = false,
  onSelect,
  onFailure,
  loadWorkbook,
  located,
  annotations = [],
}: {
  blob: Blob;
  view?: OfficeView;
  name: string;
  editable?: boolean;
  onSelect?: (a: ArtifactReviewAnchor, r: SelectionRect) => void;
  loadWorkbook?: (signal: AbortSignal) => Promise<Blob>;
  onFailure?: () => void;
  located?: ArtifactReviewAnchor | null;
  annotations?: ArtifactAnnotation[];
}) {
  const t = useT();
  const [model, setModel] = useState<ParsedWorkbookModel | null>(null);
  const [failed, setFailed] = useState(false);
  const onFailureRef = useRef(onFailure);
  onFailureRef.current = onFailure;

  useEffect(() => {
    let cancelled = false;
    setModel(null);
    setFailed(false);
    void blob
      .arrayBuffer()
      .then((bytes) => {
        if (cancelled) return;
        const parsed = buildWorkbookFromBinary(bytes, name, view);
        setModel(parsed);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        onFailureRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [blob, name, view]);

  if (failed) {
    return (
      <p role="alert" className="p-4 text-body-sm text-fg-muted">
        {t("artifacts.review.officePreviewFailed")}
      </p>
    );
  }

  if (!model) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2 p-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <UniverSheetViewer
      model={model}
      blob={blob}
      loadWorkbook={loadWorkbook}
      name={name}
      officeView={view}
      editable={editable}
      onSelect={onSelect}
      located={located}
      annotations={annotations}
    />
  );
}
