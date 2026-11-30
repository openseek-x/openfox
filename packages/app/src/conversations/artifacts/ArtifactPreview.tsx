import { RestoreProposal } from "../proposals/RestoreProposal";
import { previewCapabilities } from "./previewProtocol";
import { useViewState, usePreviewScroll } from "./viewState";
import { ArtifactReview } from "./ArtifactReview";
import {
  PreviewNavigationTarget,
  PreviewZoomTarget,
} from "./PreviewNavigation";
import { OfficeReview } from "./OfficeReview";
import { VisualReview } from "./VisualReview";
import { useEffect, useMemo, useRef, useState } from "react";

import { isApiError, type RunArtifact } from "@openfox/api";
import { useI18n, useT } from "@openfox/i18n";
import { Icon, IconButton, Popover, Skeleton, cn } from "@openfox/ui";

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
  ARTIFACT_LARGE_TEXT_BYTES,
  artifactExpired,
  artifactPreviewKind,
  artifactPreviewable,
} from "./model";
import { useArtifactContent } from "./queries";
import { UniverSheetViewer } from "./sheet/UniverSheetViewer";
import { SpreadsheetReview } from "./sheet/SpreadsheetReview";
import { buildWorkbookFromDelimitedText } from "./sheet/workbookAdapter";
import { LegacyDocViewer } from "./word/LegacyDocViewer";

// Reuse the authenticated attachment download. HTML is static and sandboxed;
// source and copy always retain the original file, including omitted scripts.

export function ArtifactPreview({
  orgId,
  artifact,
  conversationId,
  versionMode = "fixed",
  onOpenVersion,
}: {
  orgId: string;
  artifact: RunArtifact;
  conversationId?: string;
  versionMode?: "fixed" | "current";
  onOpenVersion?: () => void;
}) {
  const t = useT();
  const { formatDate } = useI18n();
  const api = useApi();
  const expired = artifactExpired(artifact);
  const kind = artifactPreviewKind(artifact);
  const capabilities = previewCapabilities(artifact);
  const historical = artifact.id !== artifact.head_artifact_id;
  const previewable = !expired && artifactPreviewable(artifact);
  const content = useArtifactContent(orgId, artifact, previewable);
  const downloadUrl = api.runs.artifactUrl(orgId, artifact.run_id, artifact.id);
  // 下载时中心返回 404（已被清理但列表还没刷新）也按失效显示
  const gone =
    expired ||
    (content.isError &&
      isApiError(content.error) &&
      content.error.status === 404);
  const text = content.data?.text ?? "";
  const hasText =
    previewable &&
    !["image", "pdf", "office", "xls", "doc"].includes(kind) &&
    Boolean(content.data);
  const [source, setSource] = useViewState("source", false);
  const [annotate, setAnnotate] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const [zoomSlot, setZoomSlot] = useState<HTMLDivElement | null>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  usePreviewScroll(
    scrollRef,
    Boolean(content.data),
    source ? "source" : "preview",
  );
  const large = artifact.size_bytes > ARTIFACT_LARGE_TEXT_BYTES;
  const canSwitch = hasText && !large && capabilities.sourceToggle;
  const fileType =
    kind === "html"
      ? "HTML"
      : t(
          `steps.attachment.types.${fileKindOf(artifact.name, artifact.mime_type)}`,
        );

  const standaloneTableWorkbook = useMemo(() => {
    if (conversationId || kind !== "table" || !content.data) return null;
    const isTsv =
      artifact.mime_type.toLowerCase().includes("tab-separated-values") ||
      artifact.name.toLowerCase().endsWith(".tsv");
    return buildWorkbookFromDelimitedText(
      text,
      artifact.name,
      isTsv ? "\t" : ",",
    );
  }, [
    conversationId,
    kind,
    content.data,
    artifact.mime_type,
    artifact.name,
    text,
  ]);

  const breadcrumbSegments = useMemo(
    () => [t("artifacts.preview.sourceArtifact"), artifact.name],
    [t, artifact.name],
  );

  return (
    <PreviewNavigationTarget.Provider value={navigation}>
      <PreviewZoomTarget.Provider value={zoomSlot}>
        <section
          aria-label={artifact.name}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {/* 对齐 ChatGPT 文件头：左侧路径面包屑与模式切换，右侧「提出修改要求」、缩放比例、更多与下载 */}
          <div
            aria-label={t("artifacts.preview.toolbar")}
            className="flex h-[52px] min-w-0 shrink-0 items-center gap-2 border-b border-line-default px-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <nav
                aria-label="Breadcrumb"
                title={artifact.name}
                className="flex min-w-0 items-center gap-1 overflow-hidden rounded-full bg-surface-muted/70 px-3 py-1 text-caption"
              >
                {breadcrumbSegments.map((segment, index) => (
                  <span
                    key={`${segment}-${index}`}
                    className="flex min-w-0 items-center gap-1"
                  >
                    {index > 0 && (
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-fg-subtle"
                      >
                        /
                      </span>
                    )}
                    <span
                      className={
                        index === breadcrumbSegments.length - 1
                          ? "truncate font-medium text-fg-default"
                          : "truncate text-fg-muted"
                      }
                    >
                      {segment}
                    </span>
                  </span>
                ))}
              </nav>
              <div ref={setNavigation} className="shrink-0 empty:hidden" />
              {canSwitch && (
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
              {conversationId &&
                capabilities.selection.length > 0 &&
                !historical &&
                previewable &&
                !gone &&
                content.data && (
                  <button
                    type="button"
                    aria-pressed={annotate}
                    onClick={() => setAnnotate((value) => !value)}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-body-sm font-medium transition-colors",
                      annotate
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line-default bg-surface-card text-fg-default hover:bg-surface-hover",
                    )}
                  >
                    <Icon name="hifox-scan-eye" size={15} />
                    <span>{t("artifacts.review.annotate")}</span>
                  </button>
                )}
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
              {!gone && (
                <a
                  href={downloadUrl}
                  download={artifact.name}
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
                {hasText && <CopyButton text={text} />}
              </div>
              <p className="break-words font-medium text-fg-default">
                {artifact.name}
              </p>
              <p className="text-fg-secondary">
                {fileType} · {formatBytes(artifact.size_bytes)}
              </p>
              <time
                className="block text-caption text-fg-muted"
                dateTime={artifact.created_at}
              >
                {formatDate(artifact.created_at, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              <p className="text-caption text-fg-muted">
                {t(
                  versionMode === "current"
                    ? "artifacts.version.following"
                    : "artifacts.version.fixed",
                  { version: artifact.content_revision },
                )}
              </p>
              {onOpenVersion && (
                <button
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    onOpenVersion();
                  }}
                  className="text-accent hover:underline"
                >
                  {t(
                    versionMode === "current"
                      ? "artifacts.version.openFixed"
                      : "artifacts.version.openCurrent",
                  )}
                </button>
              )}
              {historical && conversationId && !gone && (
                <RestoreProposal
                  orgId={orgId}
                  conversationId={conversationId}
                  artifact={artifact}
                />
              )}
              {kind === "office" && (
                <p className="text-caption text-fg-muted">
                  {t("artifacts.review.officeHint")}
                </p>
              )}
              {kind === "html" && (
                <p className="border-t border-line-default pt-2 text-caption text-fg-muted">
                  {t("artifacts.preview.htmlHint")}
                </p>
              )}
            </Popover>
          </div>
          <div
            ref={scrollRef}
            className="flex min-h-0 flex-1 flex-col overflow-auto"
          >
            {gone ? (
              <div
                role="status"
                className="flex flex-col items-start gap-1 p-6"
              >
                <p className="text-body font-medium text-fg-default">
                  {t("artifacts.preview.expired")}
                </p>
                <p className="text-body-sm text-fg-muted">
                  {t("artifacts.preview.expiredHint")}
                </p>
              </div>
            ) : !previewable ? (
              kind === "binary" ? (
                <BinaryInfo
                  name={artifact.name}
                  mime={artifact.mime_type}
                  size={artifact.size_bytes}
                  downloadUrl={downloadUrl}
                />
              ) : (
                <div className="flex flex-col items-start gap-3 p-6">
                  <p className="text-body-sm text-fg-muted">
                    {t("artifacts.preview.tooLarge")}
                  </p>
                  <a
                    href={downloadUrl}
                    download={artifact.name}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-default px-3 text-body font-medium hover:bg-surface-hover"
                  >
                    <Icon name="download" />
                    {t("artifacts.preview.download")}
                  </a>
                </div>
              )
            ) : content.isError ? (
              <div>
                {kind === "office" && (
                  <p role="status" className="p-3 text-body-sm text-fg-muted">
                    {t("artifacts.review.officePreviewFailed")}
                  </p>
                )}
                <LoadFailed onReload={() => void content.refetch()} />
              </div>
            ) : !content.data ? (
              <div aria-busy="true" className="flex flex-col gap-2 p-4">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : conversationId ? (
              <ArtifactReview
                key={artifact.id}
                orgId={orgId}
                conversationId={conversationId}
                artifact={artifact}
                embedded
                sourceMode={source}
                annotate={!historical && annotate}
              />
            ) : kind === "office" ? (
              <OfficeReview
                key={artifact.id}
                view={content.data.office!}
                blob={content.data.blob!}
                name={artifact.name}
                loadFallback={(signal) =>
                  api.artifactReviews.officePreview(
                    orgId,
                    artifact.run_id,
                    artifact.id,
                    signal,
                  )
                }
              />
            ) : kind === "xls" && content.data.blob ? (
              <SpreadsheetReview
                key={artifact.id}
                blob={content.data.blob}
                name={artifact.name}
              />
            ) : kind === "doc" ? (
              <LegacyDocViewer
                name={artifact.name}
                sizeBytes={artifact.size_bytes}
                downloadUrl={downloadUrl}
                loadPdfPreview={(signal) =>
                  api.artifactReviews.officePreview(
                    orgId,
                    artifact.run_id,
                    artifact.id,
                    signal,
                  )
                }
              />
            ) : kind === "pdf" ? (
              <VisualReview
                blob={content.data.blob!}
                name={artifact.name}
                pdf
              />
            ) : kind === "image" ? (
              <ImageBlob blob={content.data.blob!} name={artifact.name} />
            ) : kind === "table" &&
              !source &&
              !large &&
              standaloneTableWorkbook ? (
              <UniverSheetViewer
                model={standaloneTableWorkbook}
                name={artifact.name}
              />
            ) : kind === "html" && !source && !large ? (
              <HtmlPreview text={text} name={artifact.name} />
            ) : kind === "markdown" && !source && !large ? (
              <MarkdownView
                text={text}
                renderBody={(body) => <ChatMarkdown source={body} />}
              />
            ) : (
              <TextView
                path={artifact.name}
                content={text}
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

function ImageBlob({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [blob]);
  if (!url)
    return (
      <div aria-busy="true" className="p-4">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  return (
    <div className="p-4">
      <img
        src={url}
        alt={name}
        referrerPolicy="no-referrer"
        className="max-w-full rounded-md border border-line-default bg-surface-muted object-contain"
      />
    </div>
  );
}
