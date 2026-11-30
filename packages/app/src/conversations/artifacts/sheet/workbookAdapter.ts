import { read, utils, type WorkSheet } from "xlsx";
import type {
  IWorkbookData,
  IWorksheetData,
  ICellData,
} from "@univerjs/presets";
import { LocaleType } from "@univerjs/presets";
import type { OfficeView } from "@openfox/api";
import { reviewCSV, type ReviewCell } from "../anchors";

// 将 .xlsx / .xls / .csv / .tsv 统一转换为 Univer IWorkbookData，同时保留单元格文本/公式与 CSV 批注锚点。

export interface ParsedSheetCell {
  display: string;
  formula?: string;
}

export interface ParsedSheetMeta {
  id: string;
  name: string;
  index: number;
  part?: string;
  hidden?: boolean;
  rowCount: number;
  columnCount: number;
  cells: Map<string, ParsedSheetCell>;
  rows: string[][];
}

export interface ParsedWorkbookModel {
  workbookData: Partial<IWorkbookData>;
  sheets: ParsedSheetMeta[];
  csvRows?: ReviewCell[][];
}

/** 计算字符串显示宽度（中文/全角字符按 2 个半角宽度估算，避免列宽截断）。 */
function displayCharWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
  }
  return width;
}

function estimateColumnWidth(text: string): number {
  return Math.min(360, Math.max(108, displayCharWidth(text) * 8 + 30));
}
const DEFAULT_MIN_ROWS = 100;
const DEFAULT_MIN_COLS = 26;
const MAX_RENDER_ROWS = 5000;
const MAX_RENDER_COLS = 200;

export function columnLabel(col: number): string {
  let label = "";
  for (let v = col + 1; v > 0; v = Math.floor((v - 1) / 26)) {
    label = String.fromCharCode(65 + ((v - 1) % 26)) + label;
  }
  return label || "A";
}

export function cellAddress(row: number, col: number): string {
  return `${columnLabel(col)}${row + 1}`;
}

export function formatRangeAddress(
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
): string {
  const r1 = Math.min(startRow, endRow);
  const r2 = Math.max(startRow, endRow);
  const c1 = Math.min(startCol, endCol);
  const c2 = Math.max(startCol, endCol);
  const start = cellAddress(r1, c1);
  const end = cellAddress(r2, c2);
  return start === end ? start : `${start}:${end}`;
}

/** 轻量解析 CSV/TSV，兼容无法通过严格 RFC4180 校验但仍可预览的常见文件。 */
function fallbackSplitDelimited(text: string, separator: string): string[][] {
  const clean = text.replace(/^\ufeff/, "");
  if (!clean.trim()) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      continue;
    }
    if (ch === separator) {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** 将 CSV 或 TSV 转为与 ChatGPT 对齐的单工作表（默认名 CSV import）Univer 工作簿数据。 */
export function buildWorkbookFromDelimitedText(
  text: string,
  name: string,
  separator: "," | "\t" = ",",
): ParsedWorkbookModel {
  let csvRows: ReviewCell[][] | undefined;
  let plainRows: string[][];
  try {
    csvRows = reviewCSV(text, separator);
    plainRows = csvRows.map((row) => row.map((cell) => cell.value));
  } catch {
    plainRows = fallbackSplitDelimited(text, separator);
  }

  const sheetId = "sheet-0";
  const sheetName = separator === "\t" ? "TSV import" : "CSV import";
  const rowLimit = Math.min(plainRows.length, MAX_RENDER_ROWS);
  let maxCol = 0;
  const cellData: Record<number, Record<number, ICellData>> = {};
  const cellMap = new Map<string, ParsedSheetCell>();
  const colWidths = new Map<number, number>();

  for (let r = 0; r < rowLimit; r++) {
    const row = plainRows[r] ?? [];
    const colLimit = Math.min(row.length, MAX_RENDER_COLS);
    if (colLimit > maxCol) maxCol = colLimit;
    const rowBucket: Record<number, ICellData> = {};
    for (let c = 0; c < colLimit; c++) {
      const val = row[c] ?? "";
      if (val !== "") {
        const numeric =
          /^-?\d+(?:\.\d+)?$/.test(val.trim()) && val.trim().length <= 15;
        rowBucket[c] = numeric
          ? { v: Number(val.trim()), t: 2 }
          : { v: val, t: 1 };
        cellMap.set(`${r}:${c}`, { display: val });
        const approxWidth = estimateColumnWidth(val);
        if (approxWidth > (colWidths.get(c) ?? 0)) {
          colWidths.set(c, approxWidth);
        }
      }
    }
    if (Object.keys(rowBucket).length > 0) {
      cellData[r] = rowBucket;
    }
  }

  const rowCount = Math.max(DEFAULT_MIN_ROWS, rowLimit + 20);
  const columnCount = Math.max(DEFAULT_MIN_COLS, maxCol + 6);
  const columnData: Record<number, { w: number }> = {};
  for (const [colIndex, width] of colWidths.entries()) {
    columnData[colIndex] = { w: width };
  }

  const worksheet: Partial<IWorksheetData> = {
    id: sheetId,
    name: sheetName,
    rowCount,
    columnCount,
    defaultColumnWidth: 108,
    defaultRowHeight: 26,
    cellData,
    columnData,
    showGridlines: 1,
  };

  return {
    workbookData: {
      id: `wb-${name}`,
      name,
      appVersion: "1.0.0",
      locale: LocaleType.ZH_CN,
      sheetOrder: [sheetId],
      sheets: { [sheetId]: worksheet },
    },
    sheets: [
      {
        id: sheetId,
        name: sheetName,
        index: 0,
        rowCount: Math.max(rowLimit, 1),
        columnCount: Math.max(maxCol, 1),
        cells: cellMap,
        rows: plainRows.slice(0, rowLimit),
      },
    ],
    csvRows,
  };
}

function sheetToUniverWorksheet(
  ws: WorkSheet,
  sheetId: string,
  sheetName: string,
  index: number,
  officeSheet?: {
    part?: string;
    hidden?: boolean;
    frozen_rows?: number;
    frozen_columns?: number;
  },
): { worksheet: Partial<IWorksheetData>; meta: ParsedSheetMeta } {
  const ref = ws["!ref"];
  const decoded = ref
    ? utils.decode_range(ref)
    : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const usedRows = Math.min(decoded.e.r + 1, MAX_RENDER_ROWS);
  const usedCols = Math.min(decoded.e.c + 1, MAX_RENDER_COLS);

  const cellData: Record<number, Record<number, ICellData>> = {};
  const cellMap = new Map<string, ParsedSheetCell>();
  const rows: string[][] = [];
  const colWidths = new Map<number, number>();

  for (let r = 0; r < usedRows; r++) {
    const rowBucket: Record<number, ICellData> = {};
    const rowStrings: string[] = [];
    for (let c = 0; c < usedCols; c++) {
      const addr = utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!cell) {
        rowStrings.push("");
        continue;
      }
      const formatted =
        cell.w !== undefined
          ? String(cell.w)
          : cell.v !== undefined && cell.v !== null
            ? String(cell.v)
            : "";
      const formula = cell.f
        ? `=${String(cell.f).replace(/^=/, "")}`
        : undefined;
      const univerCell: ICellData = {};
      if (formula) {
        univerCell.f = formula;
      }
      if (typeof cell.v === "number") {
        univerCell.v = cell.v;
        univerCell.t = 2;
      } else if (typeof cell.v === "boolean") {
        univerCell.v = cell.v ? 1 : 0;
        univerCell.t = 3;
      } else if (formatted !== "") {
        univerCell.v = formatted;
        univerCell.t = 1;
      }
      if (univerCell.v !== undefined || univerCell.f !== undefined) {
        rowBucket[c] = univerCell;
      }
      const display = formatted || formula || "";
      rowStrings.push(display);
      if (display !== "" || formula) {
        cellMap.set(`${r}:${c}`, { display, formula });
        const approxWidth = estimateColumnWidth(display);
        if (approxWidth > (colWidths.get(c) ?? 0)) {
          colWidths.set(c, approxWidth);
        }
      }
    }
    if (Object.keys(rowBucket).length > 0) {
      cellData[r] = rowBucket;
    }
    rows.push(rowStrings);
  }

  const columnData: NonNullable<IWorksheetData["columnData"]> = {};
  const sheetCols = ws["!cols"] ?? [];
  for (let c = 0; c < Math.max(usedCols, sheetCols.length); c++) {
    const spec = sheetCols[c];
    if (spec?.wpx && spec.wpx > 0) {
      columnData[c] = { w: Math.min(480, Math.max(48, Math.round(spec.wpx))) };
    } else if (spec?.wch && spec.wch > 0) {
      columnData[c] = {
        w: Math.min(480, Math.max(56, Math.round(spec.wch * 8 + 16))),
      };
    } else if (colWidths.has(c)) {
      columnData[c] = { w: colWidths.get(c)! };
    }
    if (spec?.hidden) columnData[c] = { ...columnData[c], hd: 1 };
  }

  const rowData: NonNullable<IWorksheetData["rowData"]> = {};
  const sheetRows = ws["!rows"] ?? [];
  for (let r = 0; r < Math.min(sheetRows.length, MAX_RENDER_ROWS); r++) {
    const spec = sheetRows[r];
    if (spec?.hpx && spec.hpx > 0) {
      rowData[r] = { h: Math.min(240, Math.max(20, Math.round(spec.hpx))) };
    } else if (spec?.hpt && spec.hpt > 0) {
      rowData[r] = {
        h: Math.min(240, Math.max(20, Math.round(spec.hpt * 1.33))),
      };
    }
    if (spec?.hidden) rowData[r] = { ...rowData[r], hd: 1 };
  }

  const mergeData = (ws["!merges"] ?? [])
    .filter((m) => m.e.r < MAX_RENDER_ROWS && m.e.c < MAX_RENDER_COLS)
    .map((m) => ({
      startRow: m.s.r,
      endRow: m.e.r,
      startColumn: m.s.c,
      endColumn: m.e.c,
    }));

  const frozenRows = officeSheet?.frozen_rows ?? 0;
  const frozenCols = officeSheet?.frozen_columns ?? 0;

  const worksheet: Partial<IWorksheetData> = {
    id: sheetId,
    name: sheetName,
    rowCount: Math.max(DEFAULT_MIN_ROWS, usedRows + 20),
    columnCount: Math.max(DEFAULT_MIN_COLS, usedCols + 6),
    defaultColumnWidth: 108,
    defaultRowHeight: 26,
    cellData,
    columnData,
    rowData,
    mergeData,
    showGridlines: 1,
    ...(officeSheet?.hidden ? { hidden: 1 } : {}),
    ...(frozenRows > 0 || frozenCols > 0
      ? {
          freeze: {
            xSplit: frozenCols,
            ySplit: frozenRows,
            startRow: frozenRows,
            startColumn: frozenCols,
          },
        }
      : {}),
  };

  return {
    worksheet,
    meta: {
      id: sheetId,
      name: sheetName,
      index,
      part: officeSheet?.part,
      hidden: officeSheet?.hidden,
      rowCount: Math.max(usedRows, 1),
      columnCount: Math.max(usedCols, 1),
      cells: cellMap,
      rows,
    },
  };
}

/** 校验二进制表格文件头（ZIP/.xlsx、OLE2/.xls 或旧版 BIFF），防止损坏内容被 SheetJS 误按文本解析。 */
function isLikelyBinaryWorkbook(data: Uint8Array): boolean {
  if (data.length < 4) return false;
  if (data[0] === 0x50 && data[1] === 0x4b) return true;
  if (
    data.length >= 8 &&
    data[0] === 0xd0 &&
    data[1] === 0xcf &&
    data[2] === 0x11 &&
    data[3] === 0xe0 &&
    data[4] === 0xa1 &&
    data[5] === 0xb1 &&
    data[6] === 0x1a &&
    data[7] === 0xe1
  ) {
    return true;
  }
  if (
    data[0] === 0x09 &&
    (data[1] === 0x00 || data[1] === 0x02 || data[1] === 0x04)
  ) {
    return true;
  }
  return false;
}

/** 将 .xlsx 或 .xls 二进制工作簿解析为 Univer IWorkbookData，并合并后端 OfficeView 元数据。 */
export function buildWorkbookFromBinary(
  bytes: ArrayBuffer,
  name: string,
  officeView?: OfficeView,
): ParsedWorkbookModel {
  const data = new Uint8Array(bytes);
  if (!isLikelyBinaryWorkbook(data)) {
    throw new Error("invalid binary spreadsheet header");
  }
  const book = read(data, {
    type: "array",
    cellFormula: true,
    cellNF: true,
    cellStyles: true,
  });
  const sheetOrder: string[] = [];
  const sheetsMap: Record<string, Partial<IWorksheetData>> = {};
  const sheetsMeta: ParsedSheetMeta[] = [];
  const officeSheets = officeView?.spreadsheet?.sheets ?? [];
  const workbookSheetsMeta = book.Workbook?.Sheets ?? [];

  book.SheetNames.forEach((sheetName, index) => {
    const ws = book.Sheets[sheetName];
    if (!ws) return;
    const sheetId = `sheet-${index}`;
    const officeSheet = officeSheets[index];
    const hidden =
      officeSheet?.hidden ?? Boolean(workbookSheetsMeta[index]?.Hidden);
    const { worksheet, meta } = sheetToUniverWorksheet(
      ws,
      sheetId,
      sheetName,
      index,
      {
        part: officeSheet?.part,
        hidden,
        frozen_rows: officeSheet?.frozen_rows,
        frozen_columns: officeSheet?.frozen_columns,
      },
    );
    sheetOrder.push(sheetId);
    sheetsMap[sheetId] = worksheet;
    sheetsMeta.push(meta);
  });

  if (sheetOrder.length === 0) {
    const fallbackId = "sheet-0";
    sheetOrder.push(fallbackId);
    sheetsMap[fallbackId] = {
      id: fallbackId,
      name: "Sheet1",
      rowCount: DEFAULT_MIN_ROWS,
      columnCount: DEFAULT_MIN_COLS,
      defaultColumnWidth: 108,
      defaultRowHeight: 26,
      cellData: {},
      showGridlines: 1,
    };
    sheetsMeta.push({
      id: fallbackId,
      name: "Sheet1",
      index: 0,
      rowCount: 1,
      columnCount: 1,
      cells: new Map(),
      rows: [],
    });
  }

  return {
    workbookData: {
      id: `wb-${name}`,
      name,
      appVersion: "1.0.0",
      locale: LocaleType.ZH_CN,
      sheetOrder,
      sheets: sheetsMap,
    },
    sheets: sheetsMeta,
  };
}

/** 提取前几行几列用于对话文件卡片缩略图展示。 */
export function extractSpreadsheetThumbnailRows(
  model: ParsedWorkbookModel,
  maxRows = 7,
  maxCols = 5,
): string[][] {
  const firstVisible =
    model.sheets.find((sheet) => !sheet.hidden) ?? model.sheets[0];
  if (!firstVisible) return [];
  const sheet = model.workbookData.sheets?.[firstVisible.id];
  const result: string[][] = [];
  for (const [index, row] of firstVisible.rows.entries()) {
    if (result.length >= maxRows) break;
    if (sheet?.rowData?.[index]?.hd) continue;
    result.push(
      row.filter((_, col) => !sheet?.columnData?.[col]?.hd).slice(0, maxCols),
    );
  }
  return result;
}
