import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment } from "@openfox/api";
import { useI18n, useT } from "@openfox/i18n";
import { Icon, IconButton, Popover, Skeleton } from "@openfox/ui";
import { useApi } from "../../context";
import {
  BinaryInfo,
  CopyButton,
  LoadFailed,
  MarkdownView,
  TextView,
} from "../../preview/FileViews";
import { ChatMarkdown } from "../ChatMarkdown";
import { fileKindOf, formatBytes } from "../steps/cards";
import { HtmlPreview } from "./HtmlPreview";
import {
  ARTIFACT_IMAGE_MAX_BYTES,
  ARTIFACT_LARGE_TEXT_BYTES,
  ARTIFACT_TEXT_MAX_BYTES,
  localFilePreviewKind,
} from "./model";
import {
  PreviewNavigationTarget,
  PreviewZoomTarget,
} from "./PreviewNavigation";
import { UniverSheetViewer } from "./sheet/UniverSheetViewer";
import { SpreadsheetReview } from "./sheet/SpreadsheetReview";
import { buildWorkbookFromDelimitedText } from "./sheet/workbookAdapter";
import { VisualReview } from "./VisualReview";
import { LegacyDocViewer } from "./word/LegacyDocViewer";
import type { DraftLocalFile } from "./localFiles";

const DocxPreviewViewer = lazy(() =>
  import("./word/DocxPreviewViewer").then((m) => ({
    default: m.DocxPreviewViewer,
  })),
);

function renderBreadcrumb(segments: string[]) {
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

/**
 * 对话附件（att:<id>）与本地待发送草稿文件（draft:<id>）的统一侧边栏只读预览视图。
 * 复用与 Run 产物一致的文件头（面包屑、缩放下拉、更多、下载）及 Univer Sheets / docx-preview 引擎。
 */
export function LocalFilePreview({
  orgId,
  attachment,
  draftFile,
}: {
  orgId: string;
  attachment?: Attachment;
  draftFile?: DraftLocalFile;
}) {
  const t = useT();
  const { formatDate } = useI18n();
  const api = useApi();
  const name = attachment?.name ?? draftFile?.file.name ?? "";
  const sizeBytes = attachment?.size_bytes ?? draftFile?.file.size ?? 0;
  const contentType = attachment?.content_type ?? draftFile?.file.type ?? "";
  const kind = localFilePreviewKind(name, contentType);
  const large = sizeBytes > ARTIFACT_LARGE_TEXT_BYTES;
  const isTextLike =
    kind === "table" ||
    kind === "markdown" ||
    kind === "html" ||
    kind === "code";
  const maxBytes = isTextLike
    ? ARTIFACT_TEXT_MAX_BYTES
    : ARTIFACT_IMAGE_MAX_BYTES;
  const tooLarge = kind !== "binary" && sizeBytes > maxBytes;

  const [source, setSource] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const [zoomSlot, setZoomSlot] = useState<HTMLDivElement | null>(null);
  const [docxFallbackPdf, setDocxFallbackPdf] = useState<Blob | null>(null);
  const [docxFallbackFailed, setDocxFallbackFailed] = useState(false);
  const infoRef = useRef<HTMLButtonElement>(null);

  // 为草稿本地文件提供临时下载链接
  const [draftDownloadUrl, setDraftDownloadUrl] = useState<string>("");
  useEffect(() => {
    if (!draftFile) {
      setDraftDownloadUrl("");
      return;
    }
    const url = URL.createObjectURL(draftFile.file);
    setDraftDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [draftFile]);

  const downloadUrl = attachment
    ? api.attachments.url(orgId, attachment.id)
    : draftDownloadUrl;

  const contentQuery = useQuery({
    queryKey: [
      "local-file-preview",
      orgId,
      attachment ? `att:${attachment.id}` : `draft:${draftFile?.id ?? ""}`,
    ],
    enabled: Boolean(name) && !tooLarge && kind !== "binary" && kind !== "doc",
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<{ blob: Blob; text: string }> => {
      const blob = attachment
        ? await api.attachments.blob(orgId, attachment.id, maxBytes, signal)
        : draftFile!.file;
      if (!isTextLike) return { blob, text: "" };
      const buffer = await blob.arrayBuffer();
      const text = new TextDecoder("utf-8", {
        fatal: false,
        ignoreBOM: true,
      }).decode(buffer);
      return { blob, text };
    },
  });

  const delimitedWorkbook = useMemo(() => {
    if (kind !== "table" || !contentQuery.data) return null;
    const isTsv = name.toLowerCase().endsWith(".tsv");
    return buildWorkbookFromDelimitedText(
      contentQuery.data.text,
      name,
      isTsv ? "\t" : ",",
    );
  }, [kind, contentQuery.data, name]);

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== "image" || !contentQuery.data?.blob) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(contentQuery.data.blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [kind, contentQuery.data?.blob]);

  const breadcrumbSegments = useMemo(() => {
    if (draftFile) {
      const parts = draftFile.displayPath
        .split(/[\\/]/)
        .map((s) => s.trim())
        .filter(Boolean);
      return parts.length > 1
        ? parts
        : [t("artifacts.preview.sourceDraft"), name];
    }
    return [t("artifacts.preview.sourceAttachment"), name];
  }, [draftFile, name, t]);

  const canSwitchSource =
    (kind === "table" || kind === "markdown" || kind === "html") &&
    !large &&
    Boolean(contentQuery.data);
  const fileType =
    kind === "html"
      ? "HTML"
      : t(`steps.attachment.types.${fileKindOf(name, contentType)}`);

  return (
    <PreviewNavigationTarget.Provider value={navigation}>
      <PreviewZoomTarget.Provider value={zoomSlot}>
        <section
          aria-label={name}
          className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-card"
        >
          {/* 对齐 ChatGPT 文件头：左侧路径面包屑，右侧缩放、更多菜单、下载 */}
          <div
            aria-label={t("artifacts.preview.toolbar")}
            className="flex h-[52px] min-w-0 shrink-0 items-center gap-2 border-b border-line-default px-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {renderBreadcrumb(breadcrumbSegments)}
              <div ref={setNavigation} className="shrink-0 empty:hidden" />
              {canSwitchSource && (
                <div
                  role="group"
                  aria-label={t("artifacts.preview.mode")}
                  className="flex shrink-0 items-center rounded-full border border-line-default bg-surface-muted p-0.5"
                >
                  {([false, true] as const).map((showSource) => (
                    <IconButton
                      key={String(showSource)}
                      label={t(
                        showSource
                          ? "artifacts.preview.source"
                          : "artifacts.preview.rendered",
                      )}
                      icon={
                        <Icon name={showSource ? "code" : "eye"} size={15} />
                      }
                      size="28"
                      active={source === showSource}
                      aria-pressed={source === showSource}
                      className="rounded-full!"
                      onClick={() => setSource(showSource)}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <div ref={setZoomSlot} className="shrink-0 empty:hidden" />
              <IconButton
                ref={infoRef}
                label={t("artifacts.preview.more")}
                icon={<Icon name="more" size={18} />}
                size="32"
                variant="round"
                className="bg-surface-muted"
                aria-expanded={infoOpen}
                aria-haspopup="dialog"
                onClick={() => setInfoOpen((open) => !open)}
              />
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  download={name}
                  aria-label={t("artifacts.preview.download")}
                  title={t("artifacts.preview.download")}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border border-line-default bg-surface-muted text-fg-muted hover:bg-surface-hover hover:text-fg-default"
                >
                  <Icon name="download" size={16} />
                </a>
              )}
            </div>

            <Popover
              open={infoOpen}
              onOpenChange={setInfoOpen}
              anchorRef={infoRef}
              placement="bottom-end"
              role="dialog"
              aria-label={t("artifacts.preview.info")}
              className="w-64 space-y-2 p-3 text-body-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption text-fg-muted">
                  {t("artifacts.preview.info")}
                </span>
                {isTextLike && contentQuery.data?.text && (
                  <CopyButton text={contentQuery.data.text} />
                )}
              </div>
              <p className="break-words font-medium text-fg-default">{name}</p>
              <p className="text-fg-secondary">
                {fileType} · {formatBytes(sizeBytes)}
              </p>
              {attachment?.created_at && (
                <time
                  className="block text-caption text-fg-muted"
                  dateTime={attachment.created_at}
                >
                  {formatDate(attachment.created_at, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
              )}
            </Popover>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            {tooLarge ? (
              <div className="flex flex-col items-start gap-3 p-6">
                <p className="text-body-sm text-fg-muted">
                  {t("artifacts.preview.tooLarge")}
                </p>
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={name}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-default px-3 text-body font-medium hover:bg-surface-hover"
                  >
                    <Icon name="download" />
                    {t("artifacts.preview.download")}
                  </a>
                )}
              </div>
            ) : kind === "binary" ? (
              <BinaryInfo
                name={name}
                mime={contentType || "application/octet-stream"}
                size={sizeBytes}
                downloadUrl={downloadUrl}
              />
            ) : kind === "doc" ? (
              <LegacyDocViewer
                name={name}
                sizeBytes={sizeBytes}
                downloadUrl={downloadUrl}
                loadPdfPreview={
                  attachment
                    ? (signal) =>
                        api.attachments.officePreview(
                          orgId,
                          attachment.id,
                          signal,
                        )
                    : undefined
                }
              />
            ) : contentQuery.isError ? (
              <LoadFailed onReload={() => void contentQuery.refetch()} />
            ) : !contentQuery.data ? (
              <div aria-busy="true" className="flex flex-col gap-2 p-4">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : kind === "xlsx" || kind === "xls" ? (
              <SpreadsheetReview blob={contentQuery.data.blob} name={name} />
            ) : kind === "docx" ? (
              docxFallbackPdf ? (
                <VisualReview blob={docxFallbackPdf} name={name} pdf />
              ) : docxFallbackFailed ? (
                <BinaryInfo
                  name={name}
                  mime={contentType}
                  size={sizeBytes}
                  downloadUrl={downloadUrl}
                />
              ) : (
                <Suspense
                  fallback={
                    <div aria-busy="true" className="flex flex-col gap-2 p-4">
                      <Skeleton className="h-6 w-1/2" />
                      <Skeleton className="h-64 w-full" />
                    </div>
                  }
                >
                  <DocxPreviewViewer
                    blob={contentQuery.data.blob}
                    name={name}
                    onFailure={() => {
                      if (!attachment) {
                        setDocxFallbackFailed(true);
                        return;
                      }
                      void api.attachments
                        .officePreview(orgId, attachment.id)
                        .then(
                          (pdf) => setDocxFallbackPdf(pdf),
                          () => setDocxFallbackFailed(true),
                        );
                    }}
                  />
                </Suspense>
              )
            ) : kind === "pptx" ? (
              <LegacyDocViewer
                name={name}
                sizeBytes={sizeBytes}
                downloadUrl={downloadUrl}
                loadPdfPreview={
                  attachment
                    ? (signal) =>
                        api.attachments.officePreview(
                          orgId,
                          attachment.id,
                          signal,
                        )
                    : undefined
                }
              />
            ) : kind === "pdf" ? (
              <VisualReview blob={contentQuery.data.blob} name={name} pdf />
            ) : kind === "image" ? (
              imageUrl ? (
                <div className="p-4">
                  <img
                    src={imageUrl}
                    alt={name}
                    referrerPolicy="no-referrer"
                    className="max-w-full rounded-md border border-line-default bg-surface-muted object-contain"
                  />
                </div>
              ) : (
                <Skeleton className="m-4 h-40 w-full" />
              )
            ) : kind === "table" && !source && !large && delimitedWorkbook ? (
              <UniverSheetViewer model={delimitedWorkbook} name={name} />
            ) : kind === "html" && !source && !large ? (
              <HtmlPreview text={contentQuery.data.text} name={name} />
            ) : kind === "markdown" && !source && !large ? (
              <MarkdownView
                text={contentQuery.data.text}
                renderBody={(body) => <ChatMarkdown source={body} />}
              />
            ) : (
              <TextView
                path={name}
                content={contentQuery.data.text}
                large={large}
                kind={kind === "markdown" ? "markdown" : "code"}
                source={source || kind === "html" || kind === "table"}
                downloadUrl={downloadUrl}
              />
            )}
          </div>
        </section>
      </PreviewZoomTarget.Provider>
    </PreviewNavigationTarget.Provider>
  );
}
