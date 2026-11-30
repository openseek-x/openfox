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

export interface SelectedGridRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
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
  name,
  officeView,
  editable = false,
  onSelect,
  located,
  annotations = [],
}: {
  model: ParsedWorkbookModel;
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

  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<{
    setActiveSheet: (sheetId: string) => void;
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

  // Run 产物 OOXML 单元格索引，便于精确生成 office 锚点与公式显示
  const officeCells = useMemo(() => {
    const map = new Map<string, OfficeView["units"][number]>();
    for (const unit of officeView?.units ?? []) {
      if (unit.cell_source && unit.cell_source.sheet === activeSheet.index) {
        map.set(`${unit.cell_source.row}:${unit.cell_source.column}`, unit);
      }
    }
    return map;
  }, [officeView, activeSheet.index]);
  const officeCellsRef = useRef(officeCells);
  officeCellsRef.current = officeCells;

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
  const activeOfficeUnit = officeCells.get(`${activeRow}:${activeCol}`);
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
            officeCellsRef.current.get(`${r}:${c}`)?.text ??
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
        count === 1 ? officeCellsRef.current.get(`${r1}:${c1}`) : undefined;
      const sheetPart =
        activeSheetRef.current.part ??
        officeView.spreadsheet?.sheets[activeSheetRef.current.index]?.part;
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

        // 锁定只读浏览模式：阻止进入单元格编辑态，但保留点选、框选、方向键、滚动与复制
        const editGuardSub = univerAPI.addEvent(
          univerAPI.Event.BeforeSheetEditStart,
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

        const lifecycleSub = univerAPI.addEvent(
          univerAPI.Event.LifeCycleChanged,
          ({ stage }) => {
            if (stage === univerAPI.Enum.LifecycleStages.Steady) {
              isSteady = true;
              if (scaleRef.current !== 1) {
                applyZoomSafe(scaleRef.current);
              }
            }
          },
        );

        const selectionSub = univerAPI.addEvent(
          univerAPI.Event.SelectionChanged,
          (params) => {
            const first = params.selections?.[0];
            if (!first) return;
            const nextRange: SelectedGridRange = {
              startRow: first.startRow,
              startCol: first.startColumn,
              endRow: first.endRow,
              endCol: first.endColumn,
            };
            setSelection(nextRange);
            if (editableRef.current && container) {
              const box = container.getBoundingClientRect();
              emitAnnotationRef.current(nextRange, {
                left: box.left + Math.min(260, box.width / 2),
                top: box.top + 80,
                width: 120,
                height: 28,
              });
            }
          },
        );

        const sheetSub = univerAPI.addEvent(
          univerAPI.Event.ActiveSheetChanged,
          (params) => {
            const sheetId = params.activeSheet?.getSheetId?.();
            const found = model.sheets.find((s) => s.id === sheetId);
            if (found) {
              setSheetIndexRef.current(found.index);
              setSelection({ startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
            }
          },
        );

        univerApiRef.current = {
          setActiveSheet: (sheetId: string) => {
            const targetSheet = workbook.getSheetBySheetId(sheetId);
            if (targetSheet) workbook.setActiveSheet(targetSheet);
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
            editGuardSub?.dispose?.();
            selectionSub?.dispose?.();
            sheetSub?.dispose?.();
            univer.dispose();
          },
        };
        disposeInstance = univerApiRef.current.dispose;
        setUniverReady(true);
      } catch {
        if (!cancelled) {
          setUseFallbackGrid(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      univerApiRef.current = null;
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
    setSheetIndex(target.index);
    setSelection({ startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
    setError("");
    univerApiRef.current?.setActiveSheet(target.id);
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
          ref={hostRef}
          data-testid="univer-sheet-host"
          aria-label={`${name} · ${activeSheet.name}`}
          className="openfox-univer-host relative min-h-0 flex-1 overflow-hidden bg-white"
        />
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
