import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DocxPageRegions } from "./DocxPageRegions";
import type {
  ArtifactAnnotation,
  ArtifactReviewAnchor,
  OfficeView,
} from "@openfox/api";
import { useT } from "@openfox/i18n";
import { Icon, IconButton, Skeleton } from "@openfox/ui";
import { PreviewNavigation, PreviewZoom } from "../PreviewNavigation";
import type { SelectionRect } from "../selection";
import { useViewState } from "../viewState";
import {
  alignDocxBodyUnits,
  findDocxUnitElement,
  resolveDocxSelectionAnchor,
} from "./docxSelection";

/**
 * 基于 docx-preview（Apache 2.0）的 Word (.docx) 连续分页预览器：
 * - 连续纵向滚动多页渲染，对齐 ChatGPT 侧边栏阅读体验；
 * - 常规浏览态支持直接划选复制文本；
 * - 开启「提出修改要求」（editable=true）后，将划选文字映射回 OfficeView.units 生成精确 office 批注锚点。
 */
export function DocxPreviewViewer({
  blob,
  view,
  name,
  editable = false,
  onSelect,
  onFailure,
  located,
  annotations = [],
}: {
  blob: Blob;
  view?: OfficeView;
  name: string;
  editable?: boolean;
  onSelect?: (anchor: ArtifactReviewAnchor, rect: SelectionRect) => void;
  onFailure?: () => void;
  located?: ArtifactReviewAnchor | null;
  annotations?: ArtifactAnnotation[];
}) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const styleHostRef = useRef<HTMLDivElement>(null);
  const bodyHostRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [pages, setPages] = useState<HTMLElement[]>([]);
  const pageCount = pages.length;
  const [regionMode, setRegionMode] = useState(false);
  const regionsActive = editable && regionMode;
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useViewState<number | "fit">("word.zoom", "fit");
  const [availableWidth, setAvailableWidth] = useState(720);
  const [pageWidth, setPageWidth] = useState(794);
  const zoomAnchor = useRef<{ section: HTMLElement; fraction: number } | null>(
    null,
  );
  const [error, setError] = useState("");
  const failureRef = useRef(onFailure);
  failureRef.current = onFailure;

  const units = useMemo(() => view?.units ?? [], [view]);
  const unitsById = useMemo(
    () => new Map(units.map((u) => [u.id, u])),
    [units],
  );

  // 监测滚动容器宽度，用于「适应宽度」缩放计算
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setAvailableWidth(Math.max(320, el.clientWidth - 48));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 使用 docx-preview 将 .docx 渲染为连续分页 DOM
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setPages([]);
    setCurrentPage(1);
    setError("");

    const bodyHost = bodyHostRef.current;
    const styleHost = styleHostRef.current;
    if (!bodyHost || !styleHost) return;
    bodyHost.innerHTML = "";
    styleHost.innerHTML = "";

    void (async () => {
      try {
        const [{ renderAsync }, buffer] = await Promise.all([
          import("docx-preview"),
          blob.arrayBuffer(),
        ]);
        if (cancelled || !bodyHostRef.current || !styleHostRef.current) return;
        await renderAsync(buffer, bodyHostRef.current, styleHostRef.current, {
          className: "openfox-docx",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          useBase64URL: true,
          trimXmlDeclaration: true,
        });
        if (cancelled || !bodyHostRef.current) return;
        const sections = [
          ...bodyHostRef.current.querySelectorAll<HTMLElement>(
            "section.openfox-docx",
          ),
        ];
        setPages(sections);
        const firstSection = sections[0];
        if (firstSection) {
          const measured =
            firstSection.offsetWidth ||
            firstSection.getBoundingClientRect().width ||
            794;
          if (measured > 200) setPageWidth(measured);
        }
        setReady(true);
      } catch {
        if (!cancelled) {
          failureRef.current?.();
        }
      }
    })();

    return () => {
      cancelled = true;
      if (bodyHost) bodyHost.innerHTML = "";
      if (styleHost) styleHost.innerHTML = "";
    };
  }, [blob]);

  // 监测当前可见页码（连续滚动自动更新）
  useEffect(() => {
    if (!ready || !bodyHostRef.current || !scrollRef.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    const sections = [
      ...bodyHostRef.current.querySelectorAll<HTMLElement>(
        "section.openfox-docx",
      ),
    ];
    if (sections.length <= 1) return;
    const visible = new Set<HTMLElement>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target as HTMLElement);
          else visible.delete(entry.target as HTMLElement);
        }
        const viewport = scrollRef.current?.getBoundingClientRect();
        if (!viewport) return;
        let largest = 0;
        let current = 0;
        for (const section of visible) {
          const bounds = section.getBoundingClientRect();
          const height =
            Math.min(viewport.bottom, bounds.bottom) -
            Math.max(viewport.top, bounds.top);
          if (height > largest) {
            largest = height;
            current = sections.indexOf(section) + 1;
          }
        }
        if (current) setCurrentPage(current);
      },
      { root: scrollRef.current, threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const sec of sections) observer.observe(sec);
    return () => observer.disconnect();
  }, [ready, pageCount]);

  // 批注定位：优先按源单元 ID 精准滚动到对应段落，避免同文重复时误跳第一页
  useEffect(() => {
    if (!ready || !located || !bodyHostRef.current) return;
    if (located.kind === "office") {
      if (located.target) {
        const matchedEl = findDocxUnitElement(
          bodyHostRef.current,
          units,
          located.target,
        );
        if (matchedEl) {
          matchedEl.scrollIntoView?.({
            behavior: "smooth",
            block: "center",
          });
          return;
        }
      }
      const targetText =
        located.quote || unitsById.get(located.target ?? "")?.text || "";
      if (!targetText) return;
      const walker = document.createTreeWalker(
        bodyHostRef.current,
        NodeFilter.SHOW_TEXT,
      );
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (node.textContent?.includes(targetText)) {
          node.parentElement?.scrollIntoView?.({
            behavior: "smooth",
            block: "center",
          });
          break;
        }
      }
    }
  }, [located, ready, units, unitsById]);

  // 让阅读区成为一个键盘停靠点，保留正文原生的鼠标划选行为。
  const keyboardRanges = useMemo(() => {
    const body = bodyHostRef.current;
    if (!editable || regionsActive || !ready || !body) return [];
    const { alignedUnits, segments } = alignDocxBodyUnits(body, units);
    const ranges: { range: Range; page: Element | null }[] = [];
    let index = 0;
    for (const { unit, start, end } of alignedUnits) {
      if (!unit.editable) continue;
      while (index < segments.length && segments[index]!.end <= start) index++;
      const first = segments[index];
      while (index < segments.length - 1 && segments[index]!.end < end) index++;
      const last = segments[index];
      if (!first || !last) continue;
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      ranges.push({
        range,
        page: first.node.parentElement?.closest("section.openfox-docx") ?? null,
      });
    }
    return ranges;
  }, [editable, regionsActive, ready, units]);

  const scale =
    zoom === "fit"
      ? Math.min(1, Math.max(0.4, availableWidth / pageWidth))
      : zoom;

  // 改变缩放时保持当前页在阅读窗口中的位置。
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const scroller = scrollRef.current;
    if (!anchor || !scroller) return;
    const bounds = anchor.section.getBoundingClientRect();
    scroller.scrollTop +=
      bounds.top +
      anchor.fraction * bounds.height -
      (scroller.getBoundingClientRect().top + scroller.clientHeight / 2);
    zoomAnchor.current = null;
  }, [scale]);

  // 批注模式下捕获文字选区，按正文 DOM 精确位置映射回后端 OfficeView 源单元
  const handleMouseUp = () => {
    if (
      !editable ||
      regionsActive ||
      !ready ||
      !onSelect ||
      !bodyHostRef.current
    )
      return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1)
      return;
    const range = selection.getRangeAt(0);
    if (!bodyHostRef.current.contains(range.commonAncestorContainer)) return;
    if (!range.toString().trim()) return;

    const resolved = resolveDocxSelectionAnchor(
      bodyHostRef.current,
      range,
      units,
    );
    if (resolved.kind === "unmapped") {
      setError(t("artifacts.review.officeSelectionUnmapped"));
      return;
    }
    if (resolved.kind === "limit") {
      setError(t("artifacts.review.selectionLimit"));
      return;
    }
    setError("");
    const rect = range.getBoundingClientRect();
    onSelect(resolved.anchor, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
  };

  return (
    <div
      data-testid="docx-preview-viewer"
      className="flex min-h-0 flex-1 flex-col bg-surface-muted/50"
    >
      {pageCount > 0 && (
        <PreviewNavigation>
          {editable && onSelect && (
            <IconButton
              label={t("artifacts.browser.region")}
              icon={<Icon name="hifox-scan-eye" size={14} />}
              active={regionsActive}
              aria-pressed={regionsActive}
              size="28"
              onClick={() => setRegionMode((value) => !value)}
            />
          )}
          <span className="px-2 tabular-nums">
            {currentPage} / {pageCount}
          </span>
        </PreviewNavigation>
      )}
      <PreviewZoom
        label={t("artifacts.review.zoom")}
        fitLabel={t("artifacts.review.fitWidth")}
        value={zoom}
        onChange={(next) => {
          const section = pages[currentPage - 1];
          if (section && scrollRef.current && next !== zoom) {
            const bounds = section.getBoundingClientRect();
            zoomAnchor.current = {
              section,
              fraction:
                (scrollRef.current.getBoundingClientRect().top +
                  scrollRef.current.clientHeight / 2 -
                  bounds.top) /
                bounds.height,
            };
          }
          setZoom(next);
        }}
      />

      {error && (
        <p
          role="alert"
          className="border-b border-line-default bg-danger-soft px-3 py-1.5 text-caption text-danger"
        >
          {error}
        </p>
      )}

      {!ready && (
        <div aria-busy="true" className="flex flex-col gap-3 p-6">
          <Skeleton className="mx-auto h-6 w-2/3" />
          <Skeleton className="mx-auto h-80 w-full max-w-[760px]" />
        </div>
      )}

      <div
        ref={scrollRef}
        aria-label={name}
        onMouseUp={handleMouseUp}
        tabIndex={editable ? 0 : undefined}
        aria-description={
          editable ? t("artifacts.review.wordKeyboardHint") : undefined
        }
        onKeyDown={(event) => {
          if (!editable || regionsActive || !onSelect) return;
          const selection = window.getSelection();
          if (!selection) return;
          if (event.key === "Enter" && !selection.isCollapsed) {
            event.preventDefault();
            handleMouseUp();
            return;
          }
          if (
            event.shiftKey ||
            (event.key !== "ArrowDown" && event.key !== "ArrowUp")
          )
            return;
          const step = event.key === "ArrowDown" ? 1 : -1;
          const current = selection.rangeCount ? selection.getRangeAt(0) : null;
          const previous = keyboardRanges.findIndex(
            (item) =>
              current &&
              item.range.compareBoundaryPoints(
                Range.START_TO_START,
                current,
              ) === 0 &&
              item.range.compareBoundaryPoints(Range.END_TO_END, current) === 0,
          );
          const first = keyboardRanges.findIndex(
            (item) => item.page === pages[currentPage - 1],
          );
          const next =
            keyboardRanges[
              previous < 0
                ? Math.max(0, first)
                : Math.max(
                    0,
                    Math.min(keyboardRanges.length - 1, previous + step),
                  )
            ];
          if (!next) return;
          event.preventDefault();
          selection.removeAllRanges();
          selection.addRange(next.range.cloneRange());
          next.range.startContainer.parentElement?.scrollIntoView({
            block: "nearest",
          });
        }}
        className="min-h-0 flex-1 overflow-auto p-6"
      >
        <div ref={styleHostRef} />
        <div
          className="mx-auto origin-top"
          style={{
            width: pageWidth * scale,
          }}
        >
          <div
            ref={bodyHostRef}
            data-annotated-count={annotations.length}
            style={{
              width: pageWidth,
              transform: scale !== 1 ? `scale(${scale})` : undefined,
              transformOrigin: "top left",
            }}
            className="openfox-docx-container [&_.openfox-docx-wrapper]:!bg-transparent [&_.openfox-docx-wrapper]:!p-0 [&_.openfox-docx-wrapper>section.openfox-docx]:relative [&_.openfox-docx-wrapper>section.openfox-docx]:!mx-auto [&_.openfox-docx-wrapper>section.openfox-docx]:!mb-5 [&_.openfox-docx-wrapper>section.openfox-docx]:!rounded-sm [&_.openfox-docx-wrapper>section.openfox-docx]:!shadow-md"
          />
        </div>
      </div>
      {pages.map((section, index) => {
        const anchors = [
          ...annotations.map((note) => note.anchor),
          ...(located ? [located] : []),
        ].filter(
          (anchor) => anchor.kind === "region" && anchor.page === index + 1,
        );
        return (
          (regionsActive || anchors.length > 0) &&
          createPortal(
            <DocxPageRegions
              active={regionsActive}
              page={index + 1}
              anchors={anchors}
              onSelect={onSelect}
            />,
            section,
          )
        );
      })}
    </div>
  );
}
