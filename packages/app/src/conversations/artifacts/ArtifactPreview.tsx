import { RestoreProposal } from "../proposals/RestoreProposal";
import { peekFileLocation } from "./fileLocation";
import { previewCapabilities } from "./previewProtocol";
import { useViewState, usePreviewScroll } from "./viewState";
import { ArtifactReview } from "./ArtifactReview";
import {
  FileBreadcrumb,
  PreviewNavigationTarget,
  PreviewZoomTarget,
  useWorkspaceToolbarTarget,
} from "./PreviewNavigation";
import { OfficeReview } from "./OfficeReview";
import { VisualReview } from "./VisualReview";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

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
import { VideoPlayer } from "./VideoPreview";
import {
  ARTIFACT_LARGE_TEXT_BYTES,
  artifactAnnotatable,
  artifactExpired,
  artifactPreviewKind,
  artifactPreviewable,
} from "./model";
import { useArtifactContent } from "./queries";
import { UniverSheetViewer } from "./sheet/UniverSheetViewer";
import { SpreadsheetReview } from "./sheet/SpreadsheetReview";
import { buildWorkbookFromDelimitedText } from "./sheet/workbookAdapter";
import { LegacyDocViewer } from "./word/LegacyDocViewer";
import { useDraftFileContexts } from "../drafts";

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
  // 视频直接用下载地址分段播放，不取回内容。
  const content = useArtifactContent(
    orgId,
    artifact,
    previewable && kind !== "video",
  );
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
    !["image", "pdf", "office", "xls", "doc", "video"].includes(kind) &&
    Boolean(content.data);
  const [source, setSource] = useViewState("source", false);
  const [annotate, setAnnotate] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const [zoomSlot, setZoomSlot] = useState<HTMLDivElement | null>(null);
  const draftFiles = useDraftFileContexts(conversationId ?? "");
  const pendingCount = draftFiles
    .filter(
      (item) =>
        item.artifact_id === artifact.id && item.sha256 === artifact.sha256,
    )
    .reduce((sum, item) => sum + item.comments.length, 0);
  const infoRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasPendingLocation = Boolean(
    conversationId &&
    peekFileLocation(conversationId, artifact.id, artifact.sha256),
  );
  usePreviewScroll(
    scrollRef,
    Boolean(content.data),
    source ? "source" : "preview",
    hasPendingLocation,
  );
  const large = artifact.size_bytes > ARTIFACT_LARGE_TEXT_BYTES;
  // HTML 报告超过大文件阈值仍渲染（只有源码视图按大文件模式显示前 500 行），因此保留源码切换。
  const canSwitch =
    hasText && (!large || kind === "html") && capabilities.sourceToggle;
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

  const breadcrumbSegments = useMemo(() => {
    const parts = artifact.name
      .split(/[\\/]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return [
      t("artifacts.preview.sourceArtifact"),
      ...(parts.length > 0 ? parts : [artifact.name]),
    ];
  }, [artifact.name, t]);

  const toolbarTarget = useWorkspaceToolbarTarget();
  const toolbarControls = (
    <>
      <div ref={setNavigation} className="shrink-0 empty:hidden" />
      {canSwitch && (
        <div
          role="group"
          aria-label={t("artifacts.preview.mode")}
          className="flex h-7 shrink-0 items-center rounded-lg border border-line-subtle bg-surface-muted p-0.5"
        >
          {([false, true] as const).map((showSource) => (
            <IconButton
              key={String(showSource)}
              label={t(
                showSource
                  ? "artifacts.preview.source"
                  : "artifacts.preview.rendered",
              )}
              icon={<Icon name={showSource ? "code" : "eye"} size={14} />}
              size="28"
              active={source === showSource}
              aria-pressed={source === showSource}
              className={cn(
                "size-6 rounded-md!",
                source === showSource && "bg-surface-card! shadow-card",
              )}
              onClick={() => setSource(showSource)}
            />
          ))}
        </div>
      )}
      {conversationId &&
        capabilities.selection.length > 0 &&
        artifactAnnotatable(artifact) &&
        !historical &&
        previewable &&
        !gone &&
        content.data && (
          <div className="relative shrink-0">
            <button
              type="button"
              aria-pressed={annotate}
              onClick={() => setAnnotate((value) => !value)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-caption font-medium transition-colors",
                annotate
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line-default bg-surface-card text-fg-default hover:bg-surface-hover",
              )}
            >
              <Icon name="hifox-scan-eye" size={14} />
              <span>{t("artifacts.review.annotate")}</span>
            </button>
            {pendingCount > 0 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-medium leading-none text-fg-inverse"
              >
                {pendingCount > 99 ? "99+" : pendingCount}
              </span>
            )}
          </div>
        )}
      <div ref={setZoomSlot} className="shrink-0 empty:hidden" />
      {!toolbarTarget && (
        <div
          className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-caption text-fg-muted"
          title={artifact.name}
        >
          {kind === "video" && (
            <Icon name="play" size={15} className="shrink-0" />
          )}
          <FileBreadcrumb segments={breadcrumbSegments} />
        </div>
      )}
      {!gone && (
        <a
          href={downloadUrl}
          download={artifact.name}
          aria-label={t("artifacts.preview.download")}
          title={t("artifacts.preview.download")}
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-control-hover hover:text-fg-default"
        >
          <Icon name="download" size={15} />
        </a>
      )}
      <IconButton
        ref={infoRef}
        label={t("artifacts.preview.more")}
        icon={<Icon name="more" size={16} />}
        size="28"
        variant="ghost"
        aria-expanded={infoOpen}
        aria-haspopup="dialog"
        onClick={() => setInfoOpen((open) => !open)}
      />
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
    </>
  );

  return (
    <PreviewNavigationTarget.Provider value={navigation}>
      <PreviewZoomTarget.Provider value={zoomSlot}>
        <section
          aria-label={artifact.name}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {toolbarTarget ? (
            <>
              {createPortal(
                <div
                  aria-label={t("artifacts.preview.toolbar")}
                  className="flex shrink-0 items-center gap-1"
                >
                  {toolbarControls}
                </div>,
                toolbarTarget,
              )}
              <div
                data-testid="artifact-source-header"
                className="flex h-9 min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-card px-3"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {kind === "video" && (
                    <Icon
                      name="play"
                      size={14}
                      className="shrink-0 text-fg-muted"
                    />
                  )}
                  <FileBreadcrumb segments={breadcrumbSegments} />
                  <span className="shrink-0 rounded-full border border-line-subtle bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-fg-muted">
                    {versionMode === "current"
                      ? t("artifacts.version.current")
                      : `v${artifact.content_revision}`}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div
              aria-label={t("artifacts.preview.toolbar")}
              className="flex h-10 min-w-0 shrink-0 items-center gap-1 border-b border-line-subtle bg-surface-canvas/70 px-2"
            >
              {toolbarControls}
            </div>
          )}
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
            ) : kind === "video" ? (
              <VideoPlayer src={downloadUrl} name={artifact.name} />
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
                onSourceChange={setSource}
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
            ) : kind === "html" && !source ? (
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
    };
  }, [blob]);
  if (!url) return null;
  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <img
        src={url}
        alt={name}
        className="max-h-full max-w-full rounded-md object-contain"
      />
    </div>
  );
}
