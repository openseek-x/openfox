import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { utils, write } from "xlsx";

import type { Attachment, RunArtifact } from "@openfox/api";
import { json, renderSettings, type Call } from "../../settings/testing";
import { ORG, chatBase, message, run, summary } from "../fixtures";
import { resetLocalFileRegistry } from "./localFiles";
import { artifactPreviewKind, localFilePreviewKind } from "./model";
import {
  buildWorkbookFromBinary,
  buildWorkbookFromDelimitedText,
  extractSpreadsheetThumbnailRows,
} from "./sheet/workbookAdapter";
import { isBlockedReadOnlyUniverCommand } from "./sheet/UniverSheetViewer";
import {
  findDocxUnitElement,
  resolveDocxSelectionAnchor,
  type OfficeTextUnit,
} from "./word/docxSelection";

vi.mock("docx-preview", () => ({
  renderAsync: vi.fn(async (_buf: ArrayBuffer, container: HTMLElement) => {
    const wrapper = document.createElement("div");
    wrapper.className = "openfox-docx-wrapper";
    const section = document.createElement("section");
    section.className = "openfox-docx";
    section.textContent = "合同条款正文示例";
    wrapper.appendChild(section);
    container.appendChild(wrapper);
  }),
}));

function makeXlsxBytes(): ArrayBuffer {
  const wb = utils.book_new();
  const ws1 = utils.aoa_to_sheet([
    ["项目", "金额", "合计"],
    ["研发", 100, { f: "B2*2", v: 200 }],
  ]);
  const ws2 = utils.aoa_to_sheet([["说明"], ["第二张工作表"]]);
  utils.book_append_sheet(wb, ws1, "预算表");
  utils.book_append_sheet(wb, ws2, "备注");
  const out = write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return out;
}

const makeArtifact = (
  id: string,
  name: string,
  mime: string,
  extra: Partial<RunArtifact> = {},
): RunArtifact => ({
  content_id: `content-${id}`,
  content_revision: 1,
  head_artifact_id: id,
  organization_id: "o1",
  id,
  run_id: "r1",
  name,
  size_bytes: 128,
  sha256: "b".repeat(64),
  mime_type: mime,
  state: "AVAILABLE",
  retention_until: "2099-01-01T00:00:00Z",
  pinned: false,
  version: 1,
  created_at: "2026-11-30T08:00:00Z",
  ...extra,
});

beforeEach(() => {
  localStorage.clear();
  resetLocalFileRegistry();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  localStorage.clear();
  resetLocalFileRegistry();
});

describe("OPE-29 · 工作簿适配器与类型识别", () => {
  it("识别 .xlsx / .xls / .csv / .tsv / .docx / .doc 预览类型", () => {
    expect(artifactPreviewKind({ name: "a.csv", mime_type: "text/csv" })).toBe(
      "table",
    );
    expect(
      artifactPreviewKind({
        name: "a.tsv",
        mime_type: "text/tab-separated-values",
      }),
    ).toBe("table");
    expect(
      artifactPreviewKind({
        name: "legacy.xls",
        mime_type: "application/vnd.ms-excel",
      }),
    ).toBe("xls");
    expect(
      artifactPreviewKind({
        name: "legacy.doc",
        mime_type: "application/msword",
      }),
    ).toBe("doc");
    expect(localFilePreviewKind("AccessKey (1).csv", "text/plain")).toBe(
      "table",
    );
    expect(localFilePreviewKind("budget.xlsx", "application/zip")).toBe("xlsx");
    expect(localFilePreviewKind("old.xls", "application/octet-stream")).toBe(
      "xls",
    );
    expect(localFilePreviewKind("spec.docx", "application/zip")).toBe("docx");
    expect(localFilePreviewKind("old.doc", "application/octet-stream")).toBe(
      "doc",
    );
  });

  it("将 CSV 转为默认工作表名为 CSV import 的工作簿并保留精确字节锚点", () => {
    const model = buildWorkbookFromDelimitedText(
      "KeyId,Secret\nAK001,yfsiCFI4I0ikrNVvS9YodUMfwQqxEQ\n",
      "AccessKey (1).csv",
    );
    expect(model.sheets).toHaveLength(1);
    expect(model.sheets[0]!.name).toBe("CSV import");
    expect(model.sheets[0]!.cells.get("1:1")?.display).toBe(
      "yfsiCFI4I0ikrNVvS9YodUMfwQqxEQ",
    );
    expect(model.csvRows?.[1]?.[1]?.anchor).toMatchObject({
      kind: "cell",
      row: 1,
      column: 1,
    });
    expect(extractSpreadsheetThumbnailRows(model, 2, 2)).toEqual([
      ["KeyId", "Secret"],
      ["AK001", "yfsiCFI4I0ikrNVvS9YodUMfwQqxEQ"],
    ]);
  });

  it("解析多工作表 .xlsx 二进制文件并保留公式与工作表名称", () => {
    const model = buildWorkbookFromBinary(makeXlsxBytes(), "预算.xlsx");
    expect(model.sheets.map((s) => s.name)).toEqual(["预算表", "备注"]);
    expect(model.sheets[0]!.cells.get("1:2")?.formula).toBe("=B2*2");
  });

  it("隐藏的行列保留源坐标，预览缩略图只展示可见单元格", () => {
    const book = utils.book_new();
    const sheet = utils.aoa_to_sheet([
      ["A", "隐藏列", "C"],
      ["隐藏行"],
      ["D", "隐藏列", "F"],
    ]);
    sheet["!rows"] = [{}, { hidden: true }];
    sheet["!cols"] = [{}, { hidden: true }];
    utils.book_append_sheet(book, sheet, "工作表");
    const model = buildWorkbookFromBinary(
      write(book, { type: "array", bookType: "xlsx" }),
      "样本.xlsx",
    );
    const ws = model.workbookData.sheets![model.sheets[0]!.id]!;
    expect(ws.rowData?.[1]?.hd).toBe(1);
    expect(ws.columnData?.[1]?.hd).toBe(1);
    expect(model.sheets[0]!.cells.get("2:2")?.display).toBe("F");
    expect(extractSpreadsheetThumbnailRows(model, 2, 2)).toEqual([
      ["A", "C"],
      ["D", "F"],
    ]);
  });

  it("拒绝损坏或伪装为 .xlsx 的纯文本内容以触发兜底回退", () => {
    const badBytes = new TextEncoder().encode("not a real xlsx").buffer;
    expect(() => buildWorkbookFromBinary(badBytes, "broken.xlsx")).toThrow();
  });
});

describe("OPE-29 · 侧边栏电子表格、Word 与对话卡片全链路", () => {
  it("CSV 在侧边栏展示坐标框、fx 内容栏、行列高亮、缩放下拉、提出修改要求与 CSV import 标签", async () => {
    const csvArtifact = makeArtifact("a-csv", "AccessKey (1).csv", "text/csv");
    renderSettings(
      "/o/o1/chat/c1?artifact=a-csv",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations/c1`)
          return json(200, summary("c1"));
        if (call.path === `${ORG}/conversations`)
          return json(200, {
            conversations: [summary("c1")],
            next_cursor: null,
          });
        if (call.path === `${ORG}/conversations/c1/messages`)
          return json(200, { messages: [], next_cursor: 0 });
        if (call.path === `${ORG}/conversations/c1/artifacts`)
          return json(200, { artifacts: [csvArtifact] });
        if (call.path === `${ORG}/runs/r1/artifacts/a-csv`)
          return new Response(
            "AccessKeyId,AccessKeySecret\nLTAI5t,yfsiCFI4I0ikrNVvS9YodUMfwQqxEQ\n",
          );
        return undefined;
      }),
    );

    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    expect(
      await within(aside).findByRole("tab", { name: "CSV import" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      within(aside).getByRole("button", { name: "提出修改要求" }),
    ).toBeInTheDocument();
    expect(within(aside).getByRole("combobox", { name: "缩放" })).toHaveValue(
      "1",
    );

    // 浏览态即可点选 B2 单元格并在 fx 栏查看完整值
    const cellB2 = within(aside).getByRole("button", {
      name: "第 2 行，第 2 列",
    });
    await userEvent.click(cellB2);
    expect(
      within(aside).getByTestId("spreadsheet-cell-coordinate"),
    ).toHaveTextContent("B2");
    expect(
      within(aside).getByRole("textbox", { name: "单元格内容与公式栏" }),
    ).toHaveValue("yfsiCFI4I0ikrNVvS9YodUMfwQqxEQ");

    // 缩放比例切换
    fireEvent.change(within(aside).getByRole("combobox", { name: "缩放" }), {
      target: { value: "1.25" },
    });
    expect(within(aside).getByRole("combobox", { name: "缩放" })).toHaveValue(
      "1.25",
    );
  });

  it("新对话输入框添加本地 CSV 文件后，点击缩略图卡片可在右侧侧边栏直接预览", async () => {
    renderSettings(
      "/o/o1/chat?agent=a1",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations`)
          return json(200, { conversations: [], next_cursor: null });
        return undefined;
      }),
    );

    const fileInput = await screen.findByTestId("composer-file-input");
    const csvFile = new File(
      ["ColA,ColB\nval1,secret_val_2\n"],
      "AccessKey (1).csv",
      { type: "text/csv" },
    );
    await userEvent.upload(fileInput, csvFile);

    const cardButton = await screen.findByRole("button", {
      name: "在侧边栏预览 AccessKey (1).csv",
    });
    await userEvent.click(cardButton);

    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    expect(
      await within(aside).findByRole("tab", { name: "AccessKey (1).csv" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await within(aside).findByRole("tab", { name: "CSV import" }),
    ).toBeInTheDocument();
  });

  it("消息附件中的 .docx 与 .doc 点击后在右侧侧边栏打开（.docx 走 docx-preview，.doc 未配转换服务时降级提示下载）", async () => {
    const docxAttachment: Attachment = {
      id: "att-docx",
      owner_kind: "CONVERSATION",
      conversation_id: "c1",
      message_id: "m1",
      name: "合作方案.docx",
      content_type: "application/zip",
      size_bytes: 1024,
      uploader_kind: "USER",
      uploaded_by: "u1",
      uploader_name: "林",
      created_at: "2026-11-30T08:00:00Z",
      previewable: false,
      preview_kind: "none",
      can_delete: false,
    };
    const docAttachment: Attachment = {
      id: "att-doc",
      owner_kind: "CONVERSATION",
      conversation_id: "c1",
      message_id: "m1",
      name: "旧版合同.doc",
      content_type: "application/octet-stream",
      size_bytes: 2048,
      uploader_kind: "USER",
      uploaded_by: "u1",
      uploader_name: "林",
      created_at: "2026-11-30T08:00:00Z",
      previewable: false,
      preview_kind: "none",
      can_delete: false,
    };

    renderSettings(
      "/o/o1/chat/c1",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations/c1`)
          return json(200, summary("c1"));
        if (call.path === `${ORG}/conversations`)
          return json(200, {
            conversations: [summary("c1")],
            next_cursor: null,
          });
        if (call.path === `${ORG}/conversations/c1/artifacts`)
          return json(200, { artifacts: [] });
        if (call.path === `${ORG}/conversations/c1/messages`)
          return json(200, {
            messages: [
              message(1, {
                body: "请查看两份 Word 文件",
                attachments: [docxAttachment, docAttachment],
              }),
            ],
            next_cursor: 0,
          });
        if (call.path === `${ORG}/attachments/att-docx`)
          return new Response(new Uint8Array([80, 75, 3, 4]));
        if (call.path === `${ORG}/attachments/att-doc/office-preview`)
          return json(503, {
            error: {
              code: "OFFICE_PREVIEW_UNAVAILABLE",
              message: "unavailable",
            },
          });
        return undefined;
      }),
    );

    // 打开 .docx 附件
    await userEvent.click(
      await screen.findByRole("button", { name: "打开 合作方案.docx" }),
    );
    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    expect(
      await within(aside).findByText("合同条款正文示例"),
    ).toBeInTheDocument();

    // 打开旧版 .doc 附件 -> 503 降级提示与下载
    await userEvent.click(
      screen.getByRole("button", { name: "打开 旧版合同.doc" }),
    );
    await waitFor(() =>
      expect(
        within(aside).getByTestId("legacy-doc-fallback"),
      ).toBeInTheDocument(),
    );
    expect(
      within(aside).getByText(/当前服务未启用旧版 Word/),
    ).toBeInTheDocument();
  });

  it("Run 产物中的 .xlsx 多工作表可在侧边栏切换工作表并在 fx 栏查看公式", async () => {
    const xlsxArtifact = makeArtifact(
      "a-xlsx",
      "Q4预算.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    const bytes = makeXlsxBytes();
    renderSettings(
      "/o/o1/chat/c1?artifact=a-xlsx",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations/c1`)
          return json(200, summary("c1"));
        if (call.path === `${ORG}/conversations`)
          return json(200, {
            conversations: [summary("c1")],
            next_cursor: null,
          });
        if (call.path === `${ORG}/conversations/c1/messages`)
          return json(200, { messages: [], next_cursor: 0 });
        if (call.path === `${ORG}/conversations/c1/artifacts`)
          return json(200, { artifacts: [xlsxArtifact] });
        if (call.path === `${ORG}/runs/r1/artifacts/a-xlsx/office`)
          return json(200, {
            kind: "xlsx",
            sha256: xlsxArtifact.sha256,
            units: [
              {
                id: "s1.n1",
                section: "预算表",
                label: "C2",
                text: "=B2*2",
                type: "formula",
                editable: false,
                cell_source: {
                  part: "xl/worksheets/sheet1.xml",
                  sheet: 0,
                  row: 1,
                  column: 2,
                },
              },
            ],
            spreadsheet: {
              sha256: xlsxArtifact.sha256,
              sheets: [
                {
                  part: "xl/worksheets/sheet1.xml",
                  name: "预算表",
                  index: 0,
                  hidden: false,
                  frozen_rows: 0,
                  frozen_columns: 0,
                  drawings: [],
                },
                {
                  part: "xl/worksheets/sheet2.xml",
                  name: "备注",
                  index: 1,
                  hidden: false,
                  frozen_rows: 0,
                  frozen_columns: 0,
                  drawings: [],
                },
              ],
            },
          });
        if (call.path === `${ORG}/runs/r1/artifacts/a-xlsx`)
          return new Response(bytes);
        if (call.path === `${ORG}/runs/r1`)
          return json(200, run("r1", { state: "SUCCEEDED" }));
        return undefined;
      }),
    );

    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    expect(
      await within(aside).findByRole("tab", { name: "预算表" }),
    ).toHaveAttribute("aria-selected", "true");
    // 点击 C2 单元格，查看公式栏
    await userEvent.click(
      within(aside).getByRole("button", { name: "第 2 行，第 3 列" }),
    );
    expect(
      within(aside).getByTestId("spreadsheet-cell-coordinate"),
    ).toHaveTextContent("C2");
    expect(
      within(aside).getByRole("textbox", { name: "单元格内容与公式栏" }),
    ).toHaveValue("=B2*2");

    // 切换到「备注」工作表
    await userEvent.click(within(aside).getByRole("tab", { name: "备注" }));
    expect(await within(aside).findByText("第二张工作表")).toBeInTheDocument();
  });

  it("Run 产物文件头展示「会话产物 / 文件名」来源面包屑", async () => {
    const csvArtifact = makeArtifact("a-run-bc", "cells.csv", "text/csv");
    renderSettings(
      "/o/o1/chat/c1?artifact=a-run-bc",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations/c1`)
          return json(200, summary("c1"));
        if (call.path === `${ORG}/conversations`)
          return json(200, {
            conversations: [summary("c1")],
            next_cursor: null,
          });
        if (call.path === `${ORG}/conversations/c1/messages`)
          return json(200, { messages: [], next_cursor: 0 });
        if (call.path === `${ORG}/conversations/c1/artifacts`)
          return json(200, { artifacts: [csvArtifact] });
        if (call.path === `${ORG}/runs/r1/artifacts/a-run-bc`)
          return new Response("key,value\nA,17\n");
        return undefined;
      }),
    );

    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    const nav = await within(aside).findByRole("navigation", {
      name: "Breadcrumb",
    });
    expect(nav.textContent?.replace(/\s+/g, "")).toBe("会话产物/cells.csv");
  });

  it("已发消息中的 MP4 视频附件点击后在侧边栏渲染播放器而非空白文本视图", async () => {
    const videoAttachment: Attachment = {
      id: "att-mp4",
      owner_kind: "CONVERSATION",
      conversation_id: "c1",
      message_id: "m1",
      name: "movie.mp4",
      content_type: "video/mp4",
      size_bytes: 4096,
      uploader_kind: "USER",
      uploaded_by: "u1",
      uploader_name: "林",
      created_at: "2026-11-30T08:00:00Z",
      previewable: true,
      preview_kind: "video",
      can_delete: false,
    };

    renderSettings(
      "/o/o1/chat/c1",
      chatBase((call: Call) => {
        if (call.path === `${ORG}/conversations/c1`)
          return json(200, summary("c1"));
        if (call.path === `${ORG}/conversations`)
          return json(200, {
            conversations: [summary("c1")],
            next_cursor: null,
          });
        if (call.path === `${ORG}/conversations/c1/artifacts`)
          return json(200, { artifacts: [] });
        if (call.path === `${ORG}/conversations/c1/messages`)
          return json(200, {
            messages: [
              message(1, {
                body: "请查看视频附件",
                attachments: [videoAttachment],
              }),
            ],
            next_cursor: 0,
          });
        return undefined;
      }),
    );

    await userEvent.click(
      await screen.findByRole("button", { name: "打开 movie.mp4" }),
    );
    const aside = await screen.findByRole("complementary", {
      name: "会话产物",
    });
    const video = await within(aside).findByLabelText("视频：movie.mp4");
    expect(video.tagName).toBe("VIDEO");
    expect(video.getAttribute("src")).toContain("/attachments/att-mp4");
  });
});

describe("OPE-29 · 只读电子表格拦截与 Word 重复文本精确定位", () => {
  it("只读拦截器阻止 Delete/清空/剪切/粘贴/编辑，同时放行选区、导航与复制", () => {
    expect(
      isBlockedReadOnlyUniverCommand("sheet.command.clear-selection-content"),
    ).toBe(true);
    expect(
      isBlockedReadOnlyUniverCommand("sheet.command.clear-selection-all"),
    ).toBe(true);
    expect(
      isBlockedReadOnlyUniverCommand("sheet.mutation.set-range-values"),
    ).toBe(true);
    expect(isBlockedReadOnlyUniverCommand("univer.command.cut")).toBe(true);
    expect(isBlockedReadOnlyUniverCommand("univer.command.paste")).toBe(true);
    expect(
      isBlockedReadOnlyUniverCommand("sheet.operation.set-cell-edit-visible", {
        visible: true,
      }),
    ).toBe(true);

    expect(isBlockedReadOnlyUniverCommand("sheet.command.copy")).toBe(false);
    expect(isBlockedReadOnlyUniverCommand("univer.command.copy")).toBe(false);
    expect(
      isBlockedReadOnlyUniverCommand("sheet.operation.set-selections"),
    ).toBe(false);
    expect(isBlockedReadOnlyUniverCommand("sheet.command.move-selection")).toBe(
      false,
    );
    expect(
      isBlockedReadOnlyUniverCommand("sheet.command.set-worksheet-activate"),
    ).toBe(false);
    expect(
      isBlockedReadOnlyUniverCommand("sheet.operation.set-cell-edit-visible", {
        visible: false,
      }),
    ).toBe(false);
  });

  it("两页 Word 存在多处完全相同的「重复文本」时，按 DOM 正文精确命中对应源单元并忽略重复页眉", () => {
    const units: OfficeTextUnit[] = [
      {
        id: "s1.n17",
        section: "Document",
        label: "P3 · 1",
        text: "前半段 ",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 2, offset: 0 },
      },
      {
        id: "s1.n21",
        section: "Document",
        label: "P3 · 2",
        text: "重复文本",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 2, offset: 4 },
      },
      {
        id: "s1.n23",
        section: "Document",
        label: "P3 · 3",
        text: " 后半段",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 2, offset: 8 },
      },
      {
        id: "s1.n93",
        section: "Document",
        label: "P10 · 1",
        text: "重复文本",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 9, offset: 0 },
      },
      {
        id: "s1.n113",
        section: "Document",
        label: "P14 · 1",
        text: "第二页 · 独立分页",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 13, offset: 0 },
      },
      {
        id: "s1.n116",
        section: "Document",
        label: "P15 · 1",
        text: "重复文本",
        type: "text",
        editable: true,
        source: { part: "word/document.xml", paragraph: 14, offset: 0 },
      },
    ];

    const root = document.createElement("div");
    root.innerHTML = `
      <div class="openfox-docx-wrapper">
        <section class="openfox-docx">
          <header><p><span>页眉 重复文本</span></p></header>
          <article>
            <p><span>前半段 </span><span data-id="p1-dup">重复文本</span><span> 后半段</span></p>
            <table><tr><td><p><span data-id="tbl-dup">重复文本</span></p></td></tr></table>
          </article>
        </section>
        <section class="openfox-docx">
          <header><p><span>页眉 重复文本</span></p></header>
          <article>
            <p><span>第二页 · 独立分页</span></p>
            <p><span data-id="p2-dup">重复文本</span></p>
          </article>
        </section>
      </div>
    `;

    const p2Text = root.querySelector('[data-id="p2-dup"]')!.firstChild as Text;
    const rangeP2 = document.createRange();
    rangeP2.setStart(p2Text, 0);
    rangeP2.setEnd(p2Text, p2Text.data.length);
    expect(resolveDocxSelectionAnchor(root, rangeP2, units)).toEqual({
      kind: "ok",
      anchor: {
        kind: "office",
        target: "s1.n116",
        start: 0,
        end: 12,
        quote: "重复文本",
      },
    });

    const tblText = root.querySelector('[data-id="tbl-dup"]')!
      .firstChild as Text;
    const rangeTbl = document.createRange();
    rangeTbl.setStart(tblText, 0);
    rangeTbl.setEnd(tblText, 2);
    expect(resolveDocxSelectionAnchor(root, rangeTbl, units)).toEqual({
      kind: "ok",
      anchor: {
        kind: "office",
        target: "s1.n93",
        start: 0,
        end: 6,
        quote: "重复",
      },
    });

    const headerText = root.querySelector("header span")!.firstChild as Text;
    const rangeHeader = document.createRange();
    rangeHeader.setStart(headerText, 0);
    rangeHeader.setEnd(headerText, 2);
    expect(resolveDocxSelectionAnchor(root, rangeHeader, units)).toEqual({
      kind: "unmapped",
    });

    expect(
      findDocxUnitElement(root, units, "s1.n116")?.getAttribute("data-id"),
    ).toBe("p2-dup");
  });
});
