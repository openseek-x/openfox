import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ArtifactAnnotation,
  ArtifactReviewAnchor,
  OfficeView,
} from "@openfox/api";
import { useI18n, useT } from "@openfox/i18n";
import { Icon, IconButton, cn, useToast } from "@openfox/ui";
import { utf8Length } from "../anchors";
import { PreviewZoom } from "../PreviewNavigation";
import type { SelectionRect } from "../selection";
import { useViewState } from "../viewState";
import {
  cellAddress,
  columnLabel,
  formatRangeAddress,
  type ParsedWorkbookModel,
} from "./workbookAdapter";

import { SheetDrawings, type DrawingViewport } from "./SheetDrawings";

export interface SelectedGridRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

/** 只读预览态允许执行的 Univer 电子表格命令白名单（仅导航、选区、切表、滚动、缩放与复制）。 */
const ALLOWED_READONLY_SHEET_COMMANDS = new Set<string>([
  "sheet.command.select-range",
  "sheet.command.select-all",
  "sheet.command.move-selection",
  "sheet.command.move-selection-enter-tab",
  "sheet.command.expand-selection",
  "sheet.command.set-worksheet-activate",
  "sheet.command.scroll-to-cell",
  "sheet.command.scroll-view",
  "sheet.command.scroll-view-reset",
  "sheet.command.set-scroll-relative",
  "sheet.command.set-zoom-ratio",
  "sheet.command.set-zoom-ratio-from-toolbar",
  "sheet.command.change-zoom-ratio",
  "sheet.command.copy",
]);

/** 只读预览态必须拦截的通用剪贴板/撤销/编辑类命令。 */
const BLOCKED_READONLY_COMMANDS = new Set<string>([
  "univer.command.cut",
  "univer.command.paste",
  "univer.command.undo",
  "univer.command.redo",
  "sheet.operation.rename-sheet",
  "sheet.operation.set-activate-cell-edit",
  "sheet.operation.set-cell-edit-visible-arrow",
  "sheet.operation.set-cell-edit-visible-f2",
]);

/** 判断某条 Univer 命令是否会修改只读工作簿数据或进入单元格编辑态。 */
export function isBlockedReadOnlyUniverCommand(
  id: string,
  params?: unknown,
): boolean {
  if (BLOCKED_READONLY_COMMANDS.has(id)) return true;
  if (id === "sheet.operation.set-cell-edit-visible") {
    return (params as { visible?: boolean } | undefined)?.visible !== false;
  }
  if (id.startsWith("sheet.mutation.") || id.startsWith("sheet.confirm.")) {
    return true;
  }
  if (
    id.startsWith("sheet.command.") &&
    !ALLOWED_READONLY_SHEET_COMMANDS.has(id)
  ) {
    return true;
  }
  return false;
}

/** 检测当前运行环境是否具备真实浏览器 Canvas 2D 渲染能力（jsdom 测试环境走语义化表格降级）。 */
function canMountUniverCanvas(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  if (/jsdom/i.test(navigator.userAgent)) return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("2d"));
  } catch {
    return false;
  }
}

/**
 * 统一电子表格预览器（支持 .xlsx / .xls / .csv / .tsv）：
 * - 真实浏览器通过 Univer Sheets 渲染高保真网格，搭配对齐 ChatGPT 的坐标框 + fx 公式栏、顶栏缩放下拉与底部 Sheet 标签；
 * - 浏览态支持自由点选、方向键导航、查看 fx 完整内容/公式与复制；
 * - 开启「提出修改要求」（editable=true）时将单元格/范围映射为 OpenFox 批注锚点。
 */
export function UniverSheetViewer({
  model,
  blob,
  loadWorkbook,
  name,
  officeView,
  editable = false,
  onSelect,
  located,
  annotations = [],
}: {
  model: ParsedWorkbookModel;
  blob?: Blob;
  loadWorkbook?: (signal: AbortSignal) => Promise<Blob>;
  name: string;
  officeView?: OfficeView;
  editable?: boolean;
  onSelect?: (anchor: ArtifactReviewAnchor, rect: SelectionRect) => void;
  located?: ArtifactReviewAnchor | null;
  annotations?: ArtifactAnnotation[];
}) {
  const t = useT();
  const { locale } = useI18n();
  const toast = useToast();
  const visibleSheets = useMemo(
    () => model.sheets.filter((s) => !s.hidden),
    [model.sheets],
  );
  const initialSheetIndex = visibleSheets[0]?.index ?? 0;
  const [sheetIndex, setSheetIndex] = useViewState<number>(
    "sheet",
    initialSheetIndex,
  );
  const activeSheet =
    model.sheets.find((s) => s.index === sheetIndex && !s.hidden) ??
    visibleSheets[0] ??
    model.sheets[0]!;
  const [zoom, setZoom] = useViewState<number | "fit">("sheet.zoom", 1);
  const scale = zoom === "fit" ? 1 : zoom;
  const [selection, setSelection] = useState<SelectedGridRange>({
    startRow: 0,
    startCol: 0,
    endRow: 0,
    endCol: 0,
  });
  const [error, setError] = useState("");
  const [univerReady, setUniverReady] = useState(false);
  const [useFallbackGrid, setUseFallbackGrid] = useState(
    () => !canMountUniverCanvas(),
  );

  const drawingViewport = useRef<DrawingViewport | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<{
    setActiveSheet: (sheetId: string) => SelectedGridRange | null;
    setZoom: (ratio: number) => void;
    selectRange: (range: SelectedGridRange) => void;
    dispose: () => void;
  } | null>(null);

  const editableRef = useRef(editable);
  editableRef.current = editable;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const activeSheetRef = useRef(activeSheet);
  activeSheetRef.current = activeSheet;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  // 全工作簿 Run 产物 OOXML 单元格索引（sheet:row:col），切表瞬间也能精准命中无陈旧状态
  const allOfficeCells = useMemo(() => {
    const map = new Map<string, OfficeView["units"][number]>();
    for (const unit of officeView?.units ?? []) {
      if (unit.cell_source) {
        map.set(
          `${unit.cell_source.sheet}:${unit.cell_source.row}:${unit.cell_source.column}`,
          unit,
        );
      }
    }
    return map;
  }, [officeView]);
  const allOfficeCellsRef = useRef(allOfficeCells);
  allOfficeCellsRef.current = allOfficeCells;

  const officeById = useMemo(
    () => new Map((officeView?.units ?? []).map((u) => [u.id, u])),
    [officeView],
  );

  // 当前活动单元格的坐标与 fx 公式/文本值
  const activeRow = selection.startRow;
  const activeCol = selection.startCol;
  const coordinateLabel = formatRangeAddress(
    selection.startRow,
    selection.startCol,
    selection.endRow,
    selection.endCol,
  );
  const activeCellInfo = activeSheet.cells.get(`${activeRow}:${activeCol}`);
  const activeOfficeUnit = allOfficeCells.get(
    `${activeSheet.index}:${activeRow}:${activeCol}`,
  );
  const formulaBarValue =
    activeCellInfo?.formula ??
    (activeOfficeUnit?.type === "formula"
      ? activeOfficeUnit.text
      : undefined) ??
    activeCellInfo?.display ??
    activeOfficeUnit?.text ??
    "";

  const emitAnnotationForRange = (
    range: SelectedGridRange,
    rect: SelectionRect,
  ) => {
    if (!editableRef.current || !onSelectRef.current) return;
    const r1 = Math.min(range.startRow, range.endRow);
    const r2 = Math.max(range.startRow, range.endRow);
    const c1 = Math.min(range.startCol, range.endCol);
    const c2 = Math.max(range.startCol, range.endCol);

    // CSV / TSV：映射到精确源字节偏移的 cell 锚点
    if (model.csvRows) {
      const cell = model.csvRows[r1]?.[c1];
      if (!cell) return;
      if (utf8Length(cell.anchor.quote) > 8192) {
        setError(t("artifacts.review.selectionLimit"));
        return;
      }
      setError("");
      onSelectRef.current(cell.anchor, rect);
      return;
    }

    // OOXML .xlsx Run 产物：单可编辑单元格走 office 锚点，多选或只读单元格走 office_range
    if (officeView) {
      const sheetIdx = activeSheetRef.current.index;
      const count = (r2 - r1 + 1) * (c2 - c1 + 1);
      if (count > 256) {
        setError(t("artifacts.review.selectionLimit"));
        return;
      }
      const rows: string[] = [];
      for (let r = r1; r <= r2; r++) {
        const vals: string[] = [];
        for (let c = c1; c <= c2; c++) {
          vals.push(
            allOfficeCellsRef.current.get(`${sheetIdx}:${r}:${c}`)?.text ??
              activeSheetRef.current.cells.get(`${r}:${c}`)?.display ??
              "",
          );
        }
        rows.push(vals.join("\t"));
      }
      const quote = rows.join("\n");
      if (utf8Length(quote) > 8192) {
        setError(t("artifacts.review.selectionLimit"));
        return;
      }
      const unit =
        count === 1
          ? allOfficeCellsRef.current.get(`${sheetIdx}:${r1}:${c1}`)
          : undefined;
      const sheetPart =
        activeSheetRef.current.part ??
        officeView.spreadsheet?.sheets[sheetIdx]?.part;
      const anchor: ArtifactReviewAnchor = unit?.editable
        ? { kind: "office", target: unit.id, start: 0, end: 0, quote }
        : {
            kind: "office_range",
            target: sheetPart ?? activeSheetRef.current.name,
            range: formatRangeAddress(r1, c1, r2, c2),
            start: 0,
            end: 0,
            quote,
          };
      setError("");
      onSelectRef.current(anchor, rect);
    }
  };
  const emitAnnotationRef = useRef(emitAnnotationForRange);
  emitAnnotationRef.current = emitAnnotationForRange;
  const setSheetIndexRef = useRef(setSheetIndex);
  setSheetIndexRef.current = setSheetIndex;

  // 在真实浏览器环境中异步加载并挂载 Univer Sheets
  useEffect(() => {
    if (useFallbackGrid || !hostRef.current) return;
    let cancelled = false;
    let disposeInstance: (() => void) | null = null;
    const container = hostRef.current;

    void (async () => {
      try {
        const {
          createUniver,
          RANGE_TYPE,
          LocaleType,
          mergeLocales,
          UniverSheetsCorePreset,
          zhCN,
          enUS,
        } = await import("./univerRuntime");
        if (cancelled || !container) return;

        const isZh = locale.toLowerCase().startsWith("zh");
        const univerLocale = isZh ? LocaleType.ZH_CN : LocaleType.EN_US;

        const { univer, univerAPI } = createUniver({
          locale: univerLocale,
          locales: {
            [LocaleType.ZH_CN]: mergeLocales(zhCN),
            [LocaleType.EN_US]: mergeLocales(enUS),
          },
          presets: [
            UniverSheetsCorePreset({
              container,
              header: false,
              toolbar: false,
              formulaBar: false,
              footer: false,
              contextMenu: true,
              disableAutoFocus: true,
            }),
          ],
        });

        const workbook = univerAPI.createWorkbook({
          ...model.workbookData,
          locale: univerLocale,
        });

        // 严格只读保护：在命令执行前拦截清除（Delete/Backspace）、剪切、粘贴、编辑、撤销及所有工作表写变更，
        // 仅放行点选、框选、方向键导航、切表、滚动、缩放与复制。
        const beforeCommandSub = univerAPI.addEvent(
          univerAPI.Event.BeforeCommandExecute,
          (event) => {
            if (isBlockedReadOnlyUniverCommand(event.id, event.params)) {
              event.cancel = true;
            }
          },
        );
        const editGuardSub = univerAPI.addEvent(
          univerAPI.Event.BeforeSheetEditStart,
          (params) => {
            params.cancel = true;
          },
        );
        const beforeUndoSub = univerAPI.addEvent(
          univerAPI.Event.BeforeUndo,
          (params) => {
            params.cancel = true;
          },
        );
        const beforeRedoSub = univerAPI.addEvent(
          univerAPI.Event.BeforeRedo,
          (params) => {
            params.cancel = true;
          },
        );

        let isSteady = false;
        const applyZoomSafe = (ratio: number) => {
          if (!isSteady) return;
          try {
            const current = workbook.getActiveSheet();
            if (current && typeof current.zoom === "function") {
              current.zoom(ratio);
            }
          } catch {
            // 渲染单元尚未就绪或已销毁时安全忽略
          }
        };

        const readActiveSheetSelection = (): SelectedGridRange | null => {
          try {
            const current = workbook.getActiveSheet();
            const raw = current
              ?.getSelection?.()
              ?.getActiveRange?.()
              ?.getRange?.();
            if (
              raw &&
              typeof raw.startRow === "number" &&
              typeof raw.startColumn === "number"
            ) {
              return {
                startRow: raw.startRow,
                startCol: raw.startColumn,
                endRow: raw.endRow,
                endCol: raw.endColumn,
              };
            }
          } catch {
            // 工作表尚未建立选区时安全回退
          }
          return null;
        };

        const lifecycleSub = univerAPI.addEvent(
          univerAPI.Event.LifeCycleChanged,
          ({ stage }) => {
            if (stage === univerAPI.Enum.LifecycleStages.Steady) {
              isSteady = true;
              setUniverReady(true);
              if (scaleRef.current !== 1) {
                applyZoomSafe(scaleRef.current);
              }
            }
          },
        );

        // 直接监听核心 CommandExecuted（初始化即同步就绪，不依赖延迟挂载的 SelectionChanged 生命周期）：
        // - 任何点选、拖选与方向键导航都会触发 sheet.operation.set-selections，立即同步坐标框与 fx 栏；
        // - 仅在指针点击或拖选结束（SelectionMoveType.MOVE_END === 2）且处于审阅态时弹出批注输入框。
        const commandExecSub = univerAPI.addEvent(
          univerAPI.Event.CommandExecuted,
          (event) => {
            if (event.id === "sheet.operation.set-selections") {
              const params = event.params as
                | {
                    unitId?: string;
                    subUnitId?: string;
                    type?: number;
                    selections?: Array<{
                      range?: {
                        rangeType?: number;
                        startRow: number;
                        startColumn: number;
                        endRow: number;
                        endColumn: number;
                      };
                    }>;
                  }
                | undefined;
              if (params?.unitId && params.unitId !== workbook.getId()) return;
              const list = params?.selections;
              const last =
                list && list.length > 0 ? list[list.length - 1] : undefined;
              const r = last?.range;
              if (!r) return;
              if (params?.subUnitId) {
                const matchedSheet = model.sheets.find(
                  (s) => s.id === params.subUnitId,
                );
                if (
                  matchedSheet &&
                  matchedSheet.index !== activeSheetRef.current.index
                ) {
                  activeSheetRef.current = matchedSheet;
                  setSheetIndexRef.current(matchedSheet.index);
                }
              }
              const nextRange: SelectedGridRange = {
                startRow: r.startRow,
                startCol: r.startColumn,
                endRow: r.endRow,
                endCol: r.endColumn,
              };
              // 行列标头可以选中整张虚拟网格，源批注限定于原表的实际使用范围。
              if (
                r.rangeType === RANGE_TYPE.ROW ||
                r.rangeType === RANGE_TYPE.ALL
              ) {
                nextRange.startCol = 0;
                nextRange.endCol = activeSheetRef.current.columnCount - 1;
              }
              if (
                r.rangeType === RANGE_TYPE.COLUMN ||
                r.rangeType === RANGE_TYPE.ALL
              ) {
                nextRange.startRow = 0;
                nextRange.endRow = activeSheetRef.current.rowCount - 1;
              }
              if (r.rangeType && r.rangeType !== RANGE_TYPE.ALL) {
                const merges =
                  model.workbookData.sheets?.[activeSheetRef.current.id]
                    ?.mergeData ?? [];
                for (const merge of merges) {
                  if (
                    merge.startRow <= nextRange.endRow &&
                    merge.endRow >= nextRange.startRow &&
                    merge.startColumn <= nextRange.endCol &&
                    merge.endColumn >= nextRange.startCol
                  ) {
                    nextRange.startRow = Math.min(
                      nextRange.startRow,
                      merge.startRow,
                    );
                    nextRange.startCol = Math.min(
                      nextRange.startCol,
                      merge.startColumn,
                    );
                    nextRange.endRow = Math.max(nextRange.endRow, merge.endRow);
                    nextRange.endCol = Math.max(
                      nextRange.endCol,
                      merge.endColumn,
                    );
                  }
                }
              }
              setSelection(nextRange);
              if (params?.type === 2 && editableRef.current && container) {
                const box = container.getBoundingClientRect();
                emitAnnotationRef.current(nextRange, {
                  left: box.left + Math.min(260, box.width / 2),
                  top: box.top + 80,
                  width: 120,
                  height: 28,
                });
              }
            }
          },
        );

        const sheetSub = univerAPI.addEvent(
          univerAPI.Event.ActiveSheetChanged,
          (params) => {
            const sheetId = params.activeSheet?.getSheetId?.();
            const found = model.sheets.find((s) => s.id === sheetId);
            if (found) {
              activeSheetRef.current = found;
              setSheetIndexRef.current(found.index);
              setSelection(
                readActiveSheetSelection() ?? {
                  startRow: 0,
                  startCol: 0,
                  endRow: 0,
                  endCol: 0,
                },
              );
            }
          },
        );

        drawingViewport.current = {
          rect: (drawing, sheet, zoom) => {
            const ws = workbook.getActiveSheet();
            const cell = (r: number, c: number) =>
              ws.getRange(r, c).getCellRect();
            const origin = cell(0, 0),
              freeze = cell(sheet.frozen_rows, sheet.frozen_columns);
            const scroll = ws.getScrollState();
            const start = cell(
              scroll.sheetViewStartRow ?? 0,
              scroll.sheetViewStartColumn ?? 0,
            );
            const deltaX = start.left - origin.left + (scroll.offsetX ?? 0);
            const deltaY = start.top - origin.top + (scroll.offsetY ?? 0);
            const from = cell(drawing.from.row, drawing.from.column);
            const to = drawing.to && cell(drawing.to.row, drawing.to.column);
            const frozenX = drawing.from.column < sheet.frozen_columns;
            const frozenY = drawing.from.row < sheet.frozen_rows;
            const left =
              (from.left + drawing.from.x - (frozenX ? 0 : deltaX)) * zoom;
            const top =
              (from.top + drawing.from.y - (frozenY ? 0 : deltaY)) * zoom;
            const width =
              (to && drawing.to
                ? to.left + drawing.to.x - from.left - drawing.from.x
                : drawing.width) * zoom;
            const height =
              (to && drawing.to
                ? to.top + drawing.to.y - from.top - drawing.from.y
                : drawing.height) * zoom;
            const clipX = Math.max(
              0,
              (frozenX ? origin.left : freeze.left) * zoom - left,
            );
            const clipY = Math.max(
              0,
              (frozenY ? origin.top : freeze.top) * zoom - top,
            );
            return {
              left,
              top,
              width,
              height,
              clipPath: `inset(${clipY}px 0 0 ${clipX}px)`,
            };
          },
          subscribe: (update) => {
            const sub = univerAPI.addEvent(univerAPI.Event.Scroll, update);
            const zoomSub = univerAPI.addEvent(
              univerAPI.Event.SheetZoomChanged,
              update,
            );
            return () => {
              sub.dispose();
              zoomSub.dispose();
            };
          },
        };
        univerApiRef.current = {
          setActiveSheet: (sheetId: string) => {
            const targetSheet = workbook.getSheetBySheetId(sheetId);
            if (targetSheet) workbook.setActiveSheet(targetSheet);
            return readActiveSheetSelection();
          },
          setZoom: (ratio: number) => {
            applyZoomSafe(ratio);
          },
          selectRange: (range: SelectedGridRange) => {
            const current = workbook.getActiveSheet();
            if (!current) return;
            try {
              const r = current.getRange(
                range.startRow,
                range.startCol,
                Math.max(1, range.endRow - range.startRow + 1),
                Math.max(1, range.endCol - range.startCol + 1),
              );
              r?.activate();
            } catch {
              // 忽略超界选区
            }
          },
          dispose: () => {
            isSteady = false;
            lifecycleSub?.dispose?.();
            beforeCommandSub?.dispose?.();
            editGuardSub?.dispose?.();
            beforeUndoSub?.dispose?.();
            beforeRedoSub?.dispose?.();
            commandExecSub?.dispose?.();
            sheetSub?.dispose?.();
            univer.dispose();
          },
        };
        disposeInstance = univerApiRef.current.dispose;
      } catch {
        if (!cancelled) {
          setUseFallbackGrid(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      univerApiRef.current = null;
      drawingViewport.current = null;
      setUniverReady(false);
      disposeInstance?.();
    };
  }, [model, locale, useFallbackGrid]);

  // 同步顶栏缩放比例到 Univer 活动工作表
  useEffect(() => {
    if (univerReady) {
      univerApiRef.current?.setZoom(scale);
    }
  }, [scale, univerReady]);

  // 同步外部定位锚点（批注「定位到原文」）
  useEffect(() => {
    if (!located) return;
    if (located.kind === "cell") {
      const row = located.row ?? 0;
      const col = located.column ?? 0;
      const next = { startRow: row, startCol: col, endRow: row, endCol: col };
      setSelection(next);
      univerApiRef.current?.selectRange(next);
      return;
    }
    if (located.kind === "office") {
      const unit = officeById.get(located.target ?? "");
      if (unit?.cell_source) {
        const targetSheet = model.sheets.find(
          (s) => s.index === unit.cell_source!.sheet,
        );
        if (targetSheet && targetSheet.index !== activeSheet.index) {
          setSheetIndex(targetSheet.index);
          univerApiRef.current?.setActiveSheet(targetSheet.id);
        }
        const next = {
          startRow: unit.cell_source.row,
          startCol: unit.cell_source.column,
          endRow: unit.cell_source.row,
          endCol: unit.cell_source.column,
        };
        setSelection(next);
        univerApiRef.current?.selectRange(next);
      }
      return;
    }
    if (located.kind === "office_range") {
      const targetSheet = model.sheets.find((s) => s.part === located.target);
      if (targetSheet && targetSheet.index !== activeSheet.index) {
        setSheetIndex(targetSheet.index);
        univerApiRef.current?.setActiveSheet(targetSheet.id);
      }
      const match = /^([A-Z]+)([1-9][0-9]*)(?::([A-Z]+)([1-9][0-9]*))?$/.exec(
        located.range ?? "",
      );
      if (match) {
        const col = (s: string) =>
          [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
        const next = {
          startRow: Number(match[2]) - 1,
          startCol: col(match[1]!),
          endRow: Number(match[4] ?? match[2]) - 1,
          endCol: col(match[3] ?? match[1]!),
        };
        setSelection(next);
        univerApiRef.current?.selectRange(next);
      }
    }
  }, [located, officeById, model.sheets, activeSheet.index, setSheetIndex]);

  const switchSheet = (targetIndex: number) => {
    const target = model.sheets.find(
      (s) => s.index === targetIndex && !s.hidden,
    );
    if (!target || target.index === activeSheet.index) return;
    activeSheetRef.current = target;
    setSheetIndex(target.index);
    setError("");
    const restored = univerApiRef.current?.setActiveSheet(target.id);
    setSelection(
      restored ?? { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
    );
  };

  const copyFormulaValue = () => {
    if (!formulaBarValue) return;
    const write = navigator.clipboard?.writeText(formulaBarValue);
    if (!write) return;
    write
      .then(() => toast(t("market.preview.copied")))
      .catch(() => toast(t("market.preview.copyFailed"), { tone: "error" }));
  };

  const annotatedCoords = useMemo(() => {
    const set = new Set<string>();
    for (const item of annotations) {
      const a = item.anchor;
      if (a.kind === "cell") {
        set.add(`${a.row ?? 0}:${a.column ?? 0}`);
      } else if (a.kind === "office") {
        const u = officeById.get(a.target ?? "")?.cell_source;
        if (u && u.sheet === activeSheet.index) {
          set.add(`${u.row}:${u.column}`);
        }
      }
    }
    return set;
  }, [annotations, officeById, activeSheet.index]);

  const worksheet = model.workbookData.sheets?.[activeSheet.id];
  const fallbackCols = Math.max(10, Math.min(40, activeSheet.columnCount));
  const fallbackRows = Math.max(30, Math.min(200, activeSheet.rowCount));

  return (
    <div
      data-testid="univer-spreadsheet-viewer"
      className="flex min-h-0 flex-1 flex-col bg-surface-card"
    >
      <PreviewZoom
        label={t("artifacts.review.zoom")}
        fitLabel={t("artifacts.review.fitWidth")}
        value={zoom}
        onChange={setZoom}
        allowFit={false}
      />

      {/* 对齐 ChatGPT 的单元格坐标框 + fx 内容/公式栏 */}
      <div
        data-testid="spreadsheet-formula-bar"
        className="flex h-9 shrink-0 items-center border-b border-line-default bg-surface-card text-body-sm"
      >
        <div
          data-testid="spreadsheet-cell-coordinate"
          className="flex h-full w-16 shrink-0 items-center justify-center border-r border-line-default font-mono text-caption font-medium text-fg-secondary select-all"
        >
          {coordinateLabel}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3">
          <span
            aria-hidden="true"
            className="shrink-0 font-serif text-body-sm italic text-fg-muted select-none"
          >
            fx
          </span>
          <input
            type="text"
            readOnly
            aria-label={t("artifacts.review.formulaBar")}
            value={formulaBarValue}
            placeholder={t("artifacts.review.emptyCell")}
            className="min-w-0 flex-1 bg-transparent font-mono text-body-sm text-fg-default outline-none placeholder:text-fg-subtle"
          />
          {formulaBarValue && (
            <IconButton
              label={t("market.preview.copy")}
              icon={<Icon name="copy" size={14} />}
              size="28"
              variant="ghost"
              onClick={copyFormulaValue}
            />
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="border-b border-line-default bg-danger-soft px-3 py-1.5 text-caption text-danger"
        >
          {error}
        </p>
      )}

      {/* 主电子表格画布区：真实浏览器使用 Univer Sheets Canvas 2D，非 Canvas 环境降级为语义化可交互电子表格 */}
      {!useFallbackGrid ? (
        <div
          className="relative isolate min-h-0 flex-1 overflow-clip"
          onKeyDownCapture={(event) => {
            if (
              !editable ||
              event.key !== "Enter" ||
              !hostRef.current?.contains(event.target as Node)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            emitAnnotationForRange(
              selection,
              hostRef.current.getBoundingClientRect(),
            );
          }}
        >
          <div
            ref={hostRef}
            data-testid="univer-sheet-host"
            data-univer-sheet=""
            aria-label={`${name} · ${activeSheet.name}`}
            className="openfox-univer-host absolute inset-0 isolate overflow-hidden bg-white"
          />
          {univerReady &&
          blob &&
          officeView?.spreadsheet?.sheets[activeSheet.index]?.drawings
            .length ? (
            <SheetDrawings
              key={activeSheet.id}
              blob={blob}
              view={officeView}
              index={activeSheet.index}
              zoom={scale}
              viewport={drawingViewport}
              editable={editable}
              onSelect={onSelect}
              loadWorkbook={loadWorkbook}
            />
          ) : null}
        </div>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-auto bg-white"
          role="grid"
          aria-label={`${name} · ${activeSheet.name}`}
        >
          <table
            className="w-max min-w-full border-collapse text-body-sm"
            style={{
              transform: scale !== 1 ? `scale(${scale})` : undefined,
              transformOrigin: "top left",
            }}
          >
            <thead>
              <tr>
                <th
                  aria-hidden="true"
                  className="sticky top-0 left-0 z-20 h-7 w-11 border-r border-b border-line-default bg-surface-muted"
                />
                {Array.from({ length: fallbackCols }, (_, col) => {
                  if (worksheet?.columnData?.[col]?.hd) return null;
                  const colActive =
                    col >= Math.min(selection.startCol, selection.endCol) &&
                    col <= Math.max(selection.startCol, selection.endCol);
                  return (
                    <th
                      key={col}
                      scope="col"
                      data-col-active={colActive || undefined}
                      className={cn(
                        "sticky top-0 z-10 h-7 min-w-[104px] border-r border-b border-line-default px-2 text-center text-caption font-medium select-none",
                        colActive
                          ? "border-b-2 border-b-accent bg-accent-soft/60 text-accent"
                          : "bg-surface-muted text-fg-muted",
                      )}
                    >
                      {columnLabel(col)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: fallbackRows }, (_, row) => {
                if (worksheet?.rowData?.[row]?.hd) return null;
                const rowActive =
                  row >= Math.min(selection.startRow, selection.endRow) &&
                  row <= Math.max(selection.startRow, selection.endRow);
                return (
                  <tr key={row}>
                    <th
                      scope="row"
                      data-row-active={rowActive || undefined}
                      className={cn(
                        "sticky left-0 z-10 h-7 w-11 border-r border-b border-line-default px-2 text-right font-mono text-caption font-normal select-none",
                        rowActive
                          ? "bg-accent-soft/60 font-medium text-accent"
                          : "bg-surface-muted text-fg-muted",
                      )}
                    >
                      {row + 1}
                    </th>
                    {Array.from({ length: fallbackCols }, (_, col) => {
                      if (worksheet?.columnData?.[col]?.hd) return null;
                      const info = activeSheet.cells.get(`${row}:${col}`);
                      const isSelected =
                        row >= Math.min(selection.startRow, selection.endRow) &&
                        row <= Math.max(selection.startRow, selection.endRow) &&
                        col >= Math.min(selection.startCol, selection.endCol) &&
                        col <= Math.max(selection.startCol, selection.endCol);
                      const hasNote = annotatedCoords.has(`${row}:${col}`);
                      return (
                        <td
                          key={col}
                          className={cn(
                            "h-7 max-w-[260px] border-r border-b border-line-default p-0",
                            isSelected &&
                              "bg-accent-soft/30 ring-2 ring-inset ring-accent",
                            hasNote && !isSelected && "bg-warning-soft/50",
                          )}
                        >
                          <button
                            type="button"
                            data-cell={`${row}:${col}`}
                            data-cell-address={cellAddress(row, col)}
                            aria-label={t("artifacts.review.cell", {
                              row: row + 1,
                              column: col + 1,
                            })}
                            onClick={(event) => {
                              const next = {
                                startRow: row,
                                startCol: col,
                                endRow: row,
                                endCol: col,
                              };
                              setSelection(next);
                              if (editable) {
                                emitAnnotationForRange(
                                  next,
                                  event.currentTarget.getBoundingClientRect(),
                                );
                              }
                            }}
                            className="block h-full w-full truncate px-2 text-left text-body-sm text-fg-default outline-none"
                          >
                            {info?.display ?? ""}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 底部工作表标签栏（对齐 ChatGPT 底部左下角药丸风格 Sheet 切换） */}
      <div
        role="tablist"
        aria-label={t("artifacts.review.sheetTabs")}
        className="flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-line-default bg-surface-card px-2.5"
      >
        {visibleSheets.map((sheet) => {
          const isCurrent = sheet.index === activeSheet.index;
          return (
            <button
              key={sheet.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={() => switchSheet(sheet.index)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-caption font-medium transition-colors",
                isCurrent
                  ? "border border-line-default bg-surface-muted text-fg-default shadow-xs"
                  : "text-fg-secondary hover:bg-surface-hover hover:text-fg-default",
              )}
            >
              {sheet.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
