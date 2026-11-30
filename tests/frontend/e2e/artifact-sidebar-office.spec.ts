import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type {
  Attachment,
  OfficeView,
  RunArtifact,
} from "../../../packages/api/src";
import { mockArtifactReview } from "./artifactReviewFixture";

test.setTimeout(60000);

const EVIDENCE_DIR = process.env.OPENFOX_OPE29_EVIDENCE || "";
const maybeScreenshot = async (page: Page, filename: string) => {
  if (!EVIDENCE_DIR) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE_DIR, filename) });
};

/** 测量 Univer Canvas A2 / B2 / C3 实际屏幕坐标（列头宽 46px，行头高 20px；默认列宽 108px，默认行高 26px）。 */
async function openRunArtifact(
  page: Page,
  ext: "csv" | "tsv" | "docx" | "xlsx",
) {
  const isBinary = ext === "docx" || ext === "xlsx";
  const fixturePath = `tests/frontend/e2e/fixtures/office-preview/complex.${ext}`;
  const view: OfficeView | undefined = isBinary
    ? JSON.parse(readFileSync(`${fixturePath}.json`, "utf8"))
    : undefined;
  const raw = isBinary
    ? readFileSync(fixturePath)
    : ext === "csv"
      ? Buffer.from("key,value\nA,17\n")
      : Buffer.from("key\tvalue\nA\t17\n");
  const mime =
    ext === "csv"
      ? "text/csv"
      : ext === "tsv"
        ? "text/tab-separated-values"
        : ext === "docx"
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const file: RunArtifact = {
    organization_id: "o1",
    id: "a1",
    content_id: "content-a1",
    content_revision: 1,
    head_artifact_id: "a1",
    run_id: "r1",
    name:
      ext === "csv"
        ? "cells.csv"
        : ext === "tsv"
          ? "cells.tsv"
          : `complex.${ext}`,
    mime_type: mime,
    size_bytes: raw.length,
    sha256: view?.sha256 ?? "a".repeat(64),
    state: "AVAILABLE",
    pinned: false,
    version: 1,
    created_at: "2026-11-30T08:00:00Z",
    retention_until: "2099-01-01T00:00:00Z",
  };
  const state = await mockArtifactReview(page, file, raw);
  if (view) {
    await page.route("**/artifacts/a1/office", (route) =>
      route.fulfill({ json: view }),
    );
  }
  await page.goto("/o/o1/chat/c1?artifact=a1");
  return { state, view, file, raw };
}

async function copyCanvasValue(page: Page): Promise<string> {
  const sentinel = `sentinel-${Date.now()}-${Math.random()}`;
  await page.evaluate((s) => navigator.clipboard.writeText(s), sentinel);
  await page.keyboard.press("ControlOrMeta+c");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .not.toBe(sentinel);
  return (await page.evaluate(() => navigator.clipboard.readText())).trim();
}

async function copyFxValue(page: Page): Promise<string> {
  const sentinel = `fx-sentinel-${Date.now()}-${Math.random()}`;
  await page.evaluate((s) => navigator.clipboard.writeText(s), sentinel);
  const formulaBar = page.getByTestId("spreadsheet-formula-bar");
  await formulaBar.getByRole("button", { name: "复制" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .not.toBe(sentinel);
  return (await page.evaluate(() => navigator.clipboard.readText())).trim();
}

test("OPE29-01: CSV and XLSX A2 selection syncs coordinate, fx, clipboard and annotation anchor", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 1) CSV
  {
    const { state, raw } = await openRunArtifact(page, "csv");
    const host = page.getByTestId("univer-sheet-host");
    await expect(host.locator("canvas:visible").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(800);

    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    await host.click({ position: { x: 82, y: 60 } });
    await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
      "A2",
    );
    await expect(
      page.getByRole("textbox", { name: "单元格内容与公式栏" }),
    ).toHaveValue("A");
    await expect(
      page.getByRole("textbox", { name: "针对选区的修改意见" }),
    ).toBeVisible();

    expect(await copyCanvasValue(page)).toBe("A");
    await maybeScreenshot(page, "review-csv-a2.png");
    const fxCopied = await copyFxValue(page);
    expect(fxCopied).toBe("A");

    // 点击 fx 复制按钮会收起气泡，按用例步骤重新点 A2 打开意见框并发送
    await host.click({ position: { x: 82, y: 60 } });
    await page
      .getByRole("textbox", { name: "针对选区的修改意见" })
      .fill("OPE29-01 CSV A2 核对");
    await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect.poll(() => state.sent.length).toBe(1);

    const anchor = state.sent[0]!.file_contexts![0]!.comments[0]!.anchor;
    expect(anchor).toEqual({
      kind: "cell",
      row: 1,
      column: 0,
      start: 10,
      end: 11,
      quote: "A",
    });
    expect(raw.subarray(anchor.start, anchor.end).toString("utf8")).toBe("A");

    // 浏览态画布复制值核对
    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    await host.click({ position: { x: 82, y: 60 } });
    expect(await copyCanvasValue(page)).toBe("A");
    await maybeScreenshot(page, "r2-01-csv-a2.png");
  }

  // 2) XLSX（complex.xlsx 首行为合并标题行，A2 在 y≈74）
  {
    const { state, view } = await openRunArtifact(page, "xlsx");
    const host = page.getByTestId("univer-sheet-host");
    await expect(host.locator("canvas:visible").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(800);

    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    await host.click({ position: { x: 100, y: 74 } });
    await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
      "A2",
    );
    await expect(
      page.getByRole("textbox", { name: "单元格内容与公式栏" }),
    ).toHaveValue("阶段");
    await expect(
      page.getByRole("textbox", { name: "针对选区的修改意见" }),
    ).toBeVisible();

    expect(await copyCanvasValue(page)).toBe("阶段");
    await maybeScreenshot(page, "review-xlsx-a2.png");
    expect(await copyFxValue(page)).toBe("阶段");

    await host.click({ position: { x: 100, y: 74 } });
    await page
      .getByRole("textbox", { name: "针对选区的修改意见" })
      .fill("OPE29-01 XLSX A2 核对");
    await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect.poll(() => state.sent.length).toBe(1);

    const expectedTarget = view!.units.find(
      (u) =>
        u.cell_source?.sheet === 0 &&
        u.cell_source.row === 1 &&
        u.cell_source.column === 0,
    )!.id;
    expect(expectedTarget).toBe("s1.n24");
    const anchor = state.sent[0]!.file_contexts![0]!.comments[0]!.anchor;
    expect(anchor).toEqual({
      kind: "office",
      target: "s1.n24",
      start: 0,
      end: 0,
      quote: "阶段",
    });

    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    await host.click({ position: { x: 100, y: 74 } });
    expect(await copyCanvasValue(page)).toBe("阶段");
    await maybeScreenshot(page, "r2-01-xlsx-a2.png");
  }

  expect(errors).toEqual([]);
});

test("OPE29-02: read-only CSV preserves A2 immediately after Delete, Backspace and Cut", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await openRunArtifact(page, "csv");
  const host = page.getByTestId("univer-sheet-host");
  await expect(host.locator("canvas:visible").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(800);

  await host.click({ position: { x: 82, y: 60 } });
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "A2",
  );
  expect(await copyCanvasValue(page)).toBe("A");

  // 依次触发 Delete、Backspace、Cut 与键盘输入，均不得修改只读工作表
  await page.keyboard.press("Delete");
  expect(await copyCanvasValue(page)).toBe("A");
  await expect(
    page.getByRole("textbox", { name: "单元格内容与公式栏" }),
  ).toHaveValue("A");

  await page.keyboard.press("Backspace");
  expect(await copyCanvasValue(page)).toBe("A");

  await page.keyboard.press("ControlOrMeta+x");
  expect(await copyCanvasValue(page)).toBe("A");

  await maybeScreenshot(page, "r2-02-readonly-delete.png");
  expect(errors).toEqual([]);
});

test("OPE29-03: Word two-page duplicate text sends exact page-2 anchor s1.n116", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const { state } = await openRunArtifact(page, "docx");
  const pages = page.locator("section.openfox-docx");
  await expect(pages).toHaveCount(2);

  const page2Dup = pages.nth(1).getByText("重复文本", { exact: true }).last();
  await page2Dup.scrollIntoViewIfNeeded();
  await expect(page.getByText("2 / 2", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  await page2Dup.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });

  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("OPE29-03 只改第二页这段");
  await maybeScreenshot(page, "r2-03-docx-page2.png");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);

  const anchor = state.sent[0]!.file_contexts![0]!.comments[0]!.anchor;
  expect(anchor).toEqual({
    kind: "office",
    target: "s1.n116",
    start: 0,
    end: 12,
    quote: "重复文本",
  });
  expect(errors).toEqual([]);
});

test("OPE29-06 & OPE29-07: first-open XLSX formula bar on D3 and drag-select A2:B2 range annotation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const { state } = await openRunArtifact(page, "xlsx");
  const host = page.getByTestId("univer-sheet-host");
  await expect(host.locator("canvas:visible").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(800);

  // OPE29-06：首次打开不切表，先点 C3 再按右方向键到 D3，坐标与 fx 立即显示 =C3/B3
  await host.click({ position: { x: 295, y: 86 } });
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "C3",
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "D3",
  );
  await expect(
    page.getByRole("textbox", { name: "单元格内容与公式栏" }),
  ).toHaveValue("=C3/B3");
  expect(await copyFxValue(page)).toBe("=C3/B3");
  await maybeScreenshot(page, "r2-06-xlsx-formula-d3.png");

  // 切到第二张表再切回第一张表，确认两者各自状态准确
  await page.getByRole("tab", { name: "第二张表", exact: true }).click();
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "A1",
  );
  await expect(
    page.getByRole("textbox", { name: "单元格内容与公式栏" }),
  ).toHaveValue("重复文本");
  await page.getByRole("tab", { name: "项目进展", exact: true }).click();
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "D3",
  );
  await expect(
    page.getByRole("textbox", { name: "单元格内容与公式栏" }),
  ).toHaveValue("=C3/B3");

  // OPE29-07：开启提出修改要求，拖选 A2:B2（y≈74 为第 2 行，A 列 x≈100，B 列 x≈208），创建并发送 office_range 批注
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  const box = (await host.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 74);
  await page.mouse.down();
  await page.mouse.move(box.x + 208, box.y + 74, { steps: 10 });
  await page.mouse.up();

  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "A2:B2",
  );
  await expect(
    page.getByRole("textbox", { name: "针对选区的修改意见" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("OPE29-07 核对 A2:B2 范围");
  await maybeScreenshot(page, "r2-07-xlsx-range-a2b2.png");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);

  const anchor = state.sent[0]!.file_contexts![0]!.comments[0]!.anchor;
  expect(anchor).toEqual({
    kind: "office_range",
    target: "xl/worksheets/sheet1.xml",
    range: "A2:B2",
    start: 0,
    end: 0,
    quote: "阶段\t计划",
  });
  expect(errors).toEqual([]);
});

test("OPE29-08: TSV A2 annotation points to exact source byte offsets", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const { state, raw } = await openRunArtifact(page, "tsv");
  const host = page.getByTestId("univer-sheet-host");
  await expect(host.locator("canvas:visible").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByRole("tab", { name: "TSV import" })).toBeVisible();
  await page.waitForTimeout(800);

  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  await host.click({ position: { x: 82, y: 60 } });
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "A2",
  );
  await expect(
    page.getByRole("textbox", { name: "单元格内容与公式栏" }),
  ).toHaveValue("A");
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("OPE29-08 TSV A2 核对");
  await maybeScreenshot(page, "r2-08-tsv-a2.png");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);

  const anchor = state.sent[0]!.file_contexts![0]!.comments[0]!.anchor;
  expect(anchor).toEqual({
    kind: "cell",
    row: 1,
    column: 0,
    start: 10,
    end: 11,
    quote: "A",
  });
  expect(raw.subarray(anchor.start, anchor.end).toString("utf8")).toBe("A");
  expect(errors).toEqual([]);
});

test("OPE29-05 & OPE29-13: Run breadcrumb matches attachment header and MP4 plays from both sent attachment and Run card", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 使用 Playwright 真实录制有效可播放视频字节（与 artifact-preview.spec.ts 一致，全平台免外部依赖）
  const tempDir = join(tmpdir(), `ope29-video-${Date.now()}`);
  mkdirSync(tempDir, { recursive: true });
  let videoBytes: Buffer;
  const videoMime = "video/webm";
  const videoName = "movie.webm";
  try {
    const recCtx = await browser.newContext({
      recordVideo: { dir: tempDir, size: { width: 360, height: 180 } },
    });
    const recPage = await recCtx.newPage();
    await recPage.setContent(
      "<div style='width:360px;height:180px;background:#1d6f42;color:#fff;font:24px sans-serif;display:flex;align-items:center;justify-content:center'>OPE29 VIDEO</div>",
    );
    await recPage.waitForTimeout(1200);
    const vidPath = await recPage.video()!.path();
    await recCtx.close();
    videoBytes = readFileSync(vidPath);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  const xlsxBytes = readFileSync(
    "tests/frontend/e2e/fixtures/office-preview/complex.xlsx",
  );
  const xlsxView: OfficeView = JSON.parse(
    readFileSync(
      "tests/frontend/e2e/fixtures/office-preview/complex.xlsx.json",
      "utf8",
    ),
  );
  const docxBytes = readFileSync(
    "tests/frontend/e2e/fixtures/office-preview/complex.docx",
  );

  const runXlsx: RunArtifact = {
    organization_id: "o1",
    id: "a-xlsx",
    content_id: "c-xlsx",
    content_revision: 1,
    head_artifact_id: "a-xlsx",
    run_id: "r1",
    name: "complex.xlsx",
    mime_type:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size_bytes: xlsxBytes.length,
    sha256: xlsxView.sha256,
    state: "AVAILABLE",
    pinned: false,
    version: 1,
    created_at: "2026-11-30T08:00:00Z",
    retention_until: "2099-01-01T00:00:00Z",
  };
  const runVideo: RunArtifact = {
    organization_id: "o1",
    id: "a-video",
    content_id: "c-video",
    content_revision: 1,
    head_artifact_id: "a-video",
    run_id: "r1",
    name: videoName,
    mime_type: videoMime,
    size_bytes: videoBytes.length,
    sha256: "b".repeat(64),
    state: "AVAILABLE",
    pinned: false,
    version: 1,
    created_at: "2026-11-30T08:00:01Z",
    retention_until: "2099-01-01T00:00:00Z",
  };
  const sentDocx: Attachment = {
    id: "att-docx",
    owner_kind: "CONVERSATION",
    conversation_id: "c1",
    message_id: "m1",
    name: "sent.docx",
    content_type:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size_bytes: docxBytes.length,
    uploader_kind: "USER",
    uploaded_by: "u1",
    uploader_name: "QA",
    created_at: "2026-11-30T08:00:00Z",
    previewable: false,
    preview_kind: "none",
    can_delete: false,
  };
  const sentVideo: Attachment = {
    id: "att-video",
    owner_kind: "CONVERSATION",
    conversation_id: "c1",
    message_id: "m1",
    name: videoName,
    content_type: videoMime,
    size_bytes: videoBytes.length,
    uploader_kind: "USER",
    uploaded_by: "u1",
    uploader_name: "QA",
    created_at: "2026-11-30T08:00:00Z",
    previewable: true,
    preview_kind: "video",
    can_delete: false,
  };

  const state = await mockArtifactReview(page, runXlsx, xlsxBytes);
  state.artifacts = [runXlsx, runVideo];

  const fulfillRange = async (
    route: Parameters<Parameters<Page["route"]>[1]>[0],
    bytes: Buffer,
    contentType: string,
  ) => {
    const rangeHeader = route.request().headers()["range"];
    if (rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      const start = match ? Number(match[1]) : 0;
      const end =
        match && match[2]
          ? Math.min(bytes.length - 1, Number(match[2]))
          : bytes.length - 1;
      const chunk = bytes.subarray(start, end + 1);
      await route.fulfill({
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${bytes.length}`,
          "Content-Length": String(chunk.length),
        },
        body: chunk,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Content-Length": String(bytes.length),
      },
      body: bytes,
    });
  };

  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/conversations/c1/messages")) {
      await route.fulfill({
        json: {
          messages: [
            {
              id: "m1",
              seq: 1,
              kind: "TEXT",
              author_kind: "USER",
              author_user_id: "u1",
              conversation_id: "c1",
              body: "附件与视频",
              attachments: [sentDocx, sentVideo],
              created_at: "2026-11-30T08:00:00Z",
              run_id: null,
            },
            {
              id: "m2",
              seq: 2,
              kind: "TEXT",
              author_kind: "AGENT",
              author_user_id: null,
              conversation_id: "c1",
              body: "运行产物",
              attachments: [],
              created_at: "2026-11-30T08:00:02Z",
              run_id: "r1",
            },
          ],
          next_cursor: 0,
        },
      });
    } else if (path.endsWith("/runs/r1/artifacts")) {
      await route.fulfill({ json: { artifacts: [runXlsx, runVideo] } });
    } else if (path.endsWith("/runs/r1/artifacts/a-xlsx")) {
      await route.fulfill({
        contentType: runXlsx.mime_type,
        body: xlsxBytes,
      });
    } else if (path.endsWith("/runs/r1/artifacts/a-xlsx/office")) {
      await route.fulfill({ json: xlsxView });
    } else if (path.endsWith("/runs/r1/artifacts/a-video")) {
      await fulfillRange(route, videoBytes, videoMime);
    } else if (path.endsWith("/attachments/att-docx")) {
      await route.fulfill({
        contentType: sentDocx.content_type,
        body: docxBytes,
      });
    } else if (path.endsWith("/attachments/att-video")) {
      await fulfillRange(route, videoBytes, videoMime);
    } else {
      await route.fallback();
    }
  });

  await page.goto("/o/o1/chat/c1");
  // OPE29-05：打开已发 Word 附件与 Run XLSX，两边都展示来源路径面包屑
  await page.getByRole("button", { name: "打开 sent.docx" }).click();
  const aside = page.getByRole("complementary", { name: "会话产物" });
  const attBreadcrumb = aside.getByRole("navigation", { name: "Breadcrumb" });
  await expect(attBreadcrumb).toBeVisible();
  expect((await attBreadcrumb.innerText()).replace(/\s+/g, "")).toBe(
    "对话附件/sent.docx",
  );

  await page
    .getByRole("button", { name: "产物：complex.xlsx" })
    .first()
    .click();
  const runBreadcrumb = aside.getByRole("navigation", { name: "Breadcrumb" });
  await expect(runBreadcrumb).toBeVisible();
  expect((await runBreadcrumb.innerText()).replace(/\s+/g, "")).toBe(
    "会话产物/complex.xlsx",
  );
  await maybeScreenshot(page, "r2-05-run-breadcrumb.png");

  // OPE29-13：从已发附件打开视频 -> 播放 -> 暂停 -> 切到 Excel -> 切回再播放
  await page.getByRole("button", { name: `打开 ${videoName}` }).click();
  const attVideo = aside.locator("video");
  await expect(attVideo).toBeVisible({ timeout: 10000 });
  await expect
    .poll(() =>
      attVideo.evaluate(
        (v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0,
      ),
    )
    .toBe(true);
  await attVideo.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await page.waitForTimeout(350);
  const playingTime = await attVideo.evaluate((v: HTMLVideoElement) => ({
    t: v.currentTime,
    paused: v.paused,
    w: v.videoWidth,
    h: v.videoHeight,
  }));
  expect(playingTime.paused).toBe(false);
  expect(playingTime.t).toBeGreaterThan(0);
  expect(playingTime.w).toBeGreaterThan(0);
  await maybeScreenshot(page, "r2-13-attachment-video.png");

  await attVideo.evaluate((v: HTMLVideoElement) => v.pause());
  const pausedAt = await attVideo.evaluate(
    (v: HTMLVideoElement) => v.currentTime,
  );
  await page.waitForTimeout(200);
  expect(await attVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(
    await attVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
  ).toBeCloseTo(pausedAt, 2);

  // 切到 Excel 标签再切回视频附件标签并再次播放
  await aside.getByRole("tab", { name: /complex\.xlsx/ }).click();
  await expect(aside.getByTestId("univer-sheet-host")).toBeVisible();
  await aside.getByRole("tab", { name: videoName, exact: true }).click();
  await expect(attVideo).toBeVisible();
  await attVideo.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await page.waitForTimeout(300);
  expect(await attVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(
    false,
  );
  expect(
    await attVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
  ).toBeGreaterThan(0);

  // 同时回归 Run 视频卡片入口
  await page
    .getByRole("button", { name: `产物：${videoName}` })
    .first()
    .click();
  const runVideoEl = aside.locator("video");
  await expect(runVideoEl).toBeVisible();
  await expect
    .poll(() =>
      runVideoEl.evaluate(
        (v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0,
      ),
    )
    .toBe(true);
  await runVideoEl.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await page.waitForTimeout(300);
  expect(await runVideoEl.evaluate((v: HTMLVideoElement) => v.paused)).toBe(
    false,
  );
  expect(
    await runVideoEl.evaluate((v: HTMLVideoElement) => v.currentTime),
  ).toBeGreaterThan(0);

  expect(errors).toEqual([]);
});
