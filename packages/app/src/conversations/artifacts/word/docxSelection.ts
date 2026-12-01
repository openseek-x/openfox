import type { ArtifactReviewAnchor, OfficeView } from "@openfox/api";
import { textAnchor } from "../anchors";

export type OfficeTextUnit = OfficeView["units"][number];

export interface DocxTextSegment {
  node: Text;
  start: number;
  end: number;
}

export interface AlignedDocxUnit {
  unit: OfficeTextUnit;
  start: number;
  end: number;
}

export interface DocxBodyAlignment {
  bodyText: string;
  segments: DocxTextSegment[];
  alignedUnits: AlignedDocxUnit[];
}

/** 收集 docx-preview 渲染结果中的正文容器（优先取分页内的 article，自动排除每页重复的 header/footer）。 */
function collectBodyRoots(root: HTMLElement): HTMLElement[] {
  const sections = [
    ...root.querySelectorAll<HTMLElement>("section.openfox-docx"),
  ];
  if (sections.length === 0) return [root];
  const containers: HTMLElement[] = [];
  for (const section of sections) {
    const articles = [
      ...section.querySelectorAll<HTMLElement>(":scope > article"),
    ];
    if (articles.length > 0) {
      containers.push(...articles);
    } else {
      containers.push(section);
    }
  }
  return containers;
}

function isExcludedBodyNode(node: Node, stopAt: Node): boolean {
  let current: Node | null = node.parentNode;
  while (current && current !== stopAt) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const tag = (current as Element).tagName.toLowerCase();
      if (
        tag === "header" ||
        tag === "footer" ||
        tag === "style" ||
        tag === "script"
      ) {
        return true;
      }
    }
    current = current.parentNode;
  }
  return false;
}

/** 按文档顺序采集正文文本节点，并将 OfficeView 的 word/document.xml 单元顺序对齐到正文字符区间。 */
export function alignDocxBodyUnits(
  root: HTMLElement,
  units: readonly OfficeTextUnit[],
): DocxBodyAlignment {
  const bodyRoots = collectBodyRoots(root);
  const segments: DocxTextSegment[] = [];
  let bodyText = "";

  for (const container of bodyRoots) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (isExcludedBodyNode(node, container)) continue;
      const textNode = node as Text;
      const value = textNode.data;
      if (!value) continue;
      const start = bodyText.length;
      bodyText += value;
      segments.push({ node: textNode, start, end: bodyText.length });
    }
  }

  const normalizedBody = bodyText.replace(/\u00a0/g, " ");
  const bodyUnits = units.filter(
    (unit) => !unit.source?.part || unit.source.part === "word/document.xml",
  );
  const alignedUnits: AlignedDocxUnit[] = [];
  let cursor = 0;

  for (const unit of bodyUnits) {
    if (!unit.text) continue;
    let index = bodyText.indexOf(unit.text, cursor);
    if (index < 0) {
      const normalizedUnit = unit.text.replace(/\u00a0/g, " ");
      index = normalizedBody.indexOf(normalizedUnit, cursor);
    }
    if (index < 0) continue;
    const end = index + unit.text.length;
    alignedUnits.push({ unit, start: index, end });
    cursor = end;
  }

  return { bodyText, segments, alignedUnits };
}

/** 将 DOM Range 映射为正文拼接字符串中的半开字符区间，忽略首尾空边界节点。 */
function resolveRangeOffsetsInBody(
  range: Range,
  segments: readonly DocxTextSegment[],
): { start: number; end: number } | null {
  let selStart = Number.POSITIVE_INFINITY;
  let selEnd = -1;

  for (const segment of segments) {
    const len = segment.node.data.length;
    if (len === 0) continue;
    if (
      typeof range.intersectsNode === "function" &&
      !range.intersectsNode(segment.node)
    ) {
      continue;
    }

    let localStart = 0;
    if (range.startContainer === segment.node) {
      localStart = range.startOffset;
    } else if (typeof range.comparePoint === "function") {
      if (range.comparePoint(segment.node, 0) < 0) {
        if (range.comparePoint(segment.node, len) <= 0) continue;
        localStart = 0;
      } else {
        localStart = 0;
      }
    }

    let localEnd = len;
    if (range.endContainer === segment.node) {
      localEnd = range.endOffset;
    } else if (typeof range.comparePoint === "function") {
      if (range.comparePoint(segment.node, len) > 0) {
        if (range.comparePoint(segment.node, 0) >= 0) continue;
        localEnd = len;
      } else {
        localEnd = len;
      }
    }

    // 兼容 jsdom 中缺少 intersectsNode/comparePoint 的简单单节点选区
    if (
      typeof range.comparePoint !== "function" &&
      range.startContainer !== segment.node &&
      range.endContainer !== segment.node
    ) {
      continue;
    }

    if (localEnd <= localStart) continue;
    selStart = Math.min(selStart, segment.start + localStart);
    selEnd = Math.max(selEnd, segment.start + localEnd);
  }

  if (!Number.isFinite(selStart) || selEnd <= selStart) return null;
  return { start: selStart, end: selEnd };
}

export type DocxSelectionResolution =
  | { kind: "ok"; anchor: ArtifactReviewAnchor }
  | { kind: "unmapped" }
  | { kind: "limit" };

/**
 * 将 docx-preview 中的 DOM 文本选区映射到唯一的后端 OfficeView 源单元：
 * - 按正文 DOM 精确字符区间定位，彻底区分多页/表格中完全相同的重复文本；
 * - 跨多个源单元或落入只读单元的选区返回 unmapped，不误猜首处同名文本。
 */
export function resolveDocxSelectionAnchor(
  root: HTMLElement,
  range: Range,
  units: readonly OfficeTextUnit[],
): DocxSelectionResolution {
  if (isExcludedBodyNode(range.commonAncestorContainer, root)) {
    return { kind: "unmapped" };
  }
  const { segments, alignedUnits } = alignDocxBodyUnits(root, units);
  const offsets = resolveRangeOffsetsInBody(range, segments);
  if (!offsets) return { kind: "unmapped" };

  const matched = alignedUnits.find(
    (item) => item.start <= offsets.start && offsets.end <= item.end,
  );
  if (!matched || !matched.unit.editable) {
    return { kind: "unmapped" };
  }

  const localStart = offsets.start - matched.start;
  const localEnd = offsets.end - matched.start;
  const anchor = textAnchor(matched.unit.text, localStart, localEnd);
  if (!anchor) return { kind: "limit" };

  return {
    kind: "ok",
    anchor: { ...anchor, kind: "office", target: matched.unit.id },
  };
}

/** 查找指定 office unit ID 在 docx-preview 正文 DOM 中对应的真实文本节点，供精准定位滚动。 */
export function findDocxUnitElement(
  root: HTMLElement,
  units: readonly OfficeTextUnit[],
  targetId: string,
): HTMLElement | null {
  const { segments, alignedUnits } = alignDocxBodyUnits(root, units);
  const matched = alignedUnits.find((item) => item.unit.id === targetId);
  if (!matched) return null;
  const segment = segments.find(
    (seg) => seg.end > matched.start && seg.start < matched.end,
  );
  return segment?.node.parentElement ?? null;
}
