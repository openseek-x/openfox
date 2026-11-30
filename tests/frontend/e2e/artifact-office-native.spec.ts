import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { extname, resolve, sep } from "node:path";
import { expect, test, type Page, type Locator } from "@playwright/test";
import type { OfficeView, RunArtifact } from "../../../packages/api/src";
import { mockArtifactReview } from "./artifactReviewFixture";

// Use the built app and the actual deployment CSP: dev mode would hide worker,
// chunk URL, font asset, and WASM policy failures.
let server: Server;
let origin: string;
let candidates: string;
let downloadBytes: Buffer;
test.beforeAll(async () => {
  candidates = mkdtempSync(resolve(tmpdir(), "openfox-office-roundtrip-"));
  execFileSync(
    "go",
    ["run", "./tests/frontend/office-fidelity/roundtrip", candidates],
    { timeout: 30000 },
  );
  const root = resolve("apps/web/dist");
  const csp = readFileSync("deploy/nginx-web.example.conf", "utf8").match(
    /Content-Security-Policy "([^"]+)"/,
  )![1]!;
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(
        new URL(req.url!, "http://test").pathname,
      );
      // Chromium downloads bypass page.route; serve the fixture at the real API path.
      if (pathname === "/api/v1/organizations/o1/runs/r1/artifacts/a1") {
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment");
        res.end(downloadBytes);
        return;
      }
      const file = resolve(root, pathname.replace(/^\//, ""));
      if (!file.startsWith(root + sep)) throw Error("Not a static asset");
      const target = extname(file) ? file : resolve(root, "index.html");
      const mime: Record<string, string> = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".wasm": "application/wasm",
        ".otf": "font/otf",
        ".ttf": "font/ttf",
        ".svg": "image/svg+xml",
      };
      res.setHeader(
        "Content-Type",
        mime[extname(target)] ?? "application/octet-stream",
      );
      res.setHeader("Content-Security-Policy", csp);
      res.end(await readFile(target));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => {
  if (candidates) rmSync(candidates, { recursive: true, force: true });
  await new Promise<void>((resolve, reject) =>
    server.close((e) => (e ? reject(e) : resolve())),
  );
});

async function setup(
  page: Page,
  corrupt = false,
  kind: "docx" | "pptx" | "xlsx" = "docx",
  fixture?: string,
) {
  if (kind === "xlsx")
    await page.addInitScript(() => {
      const Original = window.Worker;
      window.Worker = class extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          this.addEventListener("message", (event) => {
            if (event.data.kind === "sheet") {
              const { bitmap, ...frame } = event.data;
              (window as unknown as { sheetFrame: unknown }).sheetFrame = frame;
            }
          });
        }
      };
    });
  const raw = readFileSync(
    fixture ??
      `tests/frontend/e2e/fixtures/office-preview/${kind === "pptx" ? "styled.pptx" : `complex.${kind}`}`,
  );
  downloadBytes = raw;
  const view: OfficeView = JSON.parse(
    readFileSync(
      fixture
        ? `${fixture}.json`
        : `tests/frontend/e2e/fixtures/office-preview/${kind === "pptx" ? "styled.pptx" : `complex.${kind}`}.json`,
      "utf8",
    ),
  );
  const file: RunArtifact = {
    organization_id: "o1",
    id: "a1",
    content_id: "content-a1",
    content_revision: 1,
    head_artifact_id: "a1",
    run_id: "r1",
    name: `复杂中文报告.${kind}`,
    mime_type:
      kind === "docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : kind === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    size_bytes: raw.length,
    sha256: view.sha256,
    state: "AVAILABLE",
    pinned: false,
    version: 1,
    created_at: "2026-11-17T00:00:00Z",
    retention_until: "2099-01-01T00:00:00Z",
  };
  const state = await mockArtifactReview(
    page,
    file,
    corrupt ? Buffer.from("wrong file") : raw,
  );
  let conversions = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/office")) await route.fulfill({ json: view });
    else if (
      path.endsWith("/office-preview") &&
      new URL(route.request().url()).searchParams.get("format") === "xlsx"
    ) {
      await route.fulfill({
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: corrupt
          ? Buffer.from("bad")
          : readFileSync(
              fixture
                ? `${fixture}.render.xlsx`
                : "tests/frontend/e2e/fixtures/office-preview/complex.xlsx.render.xlsx",
            ),
      });
    } else if (path.endsWith("/office-preview")) {
      conversions++;
      await route.fulfill({
        contentType: "application/pdf",
        body: readFileSync(
          "tests/frontend/e2e/fixtures/office-preview/sample.docx.pdf",
        ),
      });
    } else await route.fallback();
  });
  await page.goto(`${origin}/o/o1/chat/c1?artifact=a1`);
  const previewCanvas = page
    .getByRole("region", { name: file.name, exact: true })
    .locator("canvas");
  if (!corrupt && kind === "docx") {
    await expect(page.locator("section.openfox-docx > article")).toHaveCount(2);
  } else if (!corrupt && kind === "xlsx") {
    await expect(
      page.getByTestId("univer-sheet-host").locator("canvas:visible").first(),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "第二张表", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByTestId("spreadsheet-formula-bar").getByRole("textbox"),
    ).not.toHaveValue("");
  } else {
    await expect(previewCanvas).toHaveCount(1);
    await expect
      .poll(() => previewCanvas.evaluate((c: HTMLCanvasElement) => c.width))
      .toBeGreaterThan(800);
  }
  return { view, state, conversions: () => conversions };
}

async function drag(page: Page, target: string, start = 0, end?: number) {
  const spans = page.locator(`[data-office-target="${target}"]`);
  const first = await spans.nth(start).boundingBox();
  const last = await spans
    .nth((end ?? (await spans.count())) - 1)
    .boundingBox();
  expect(first).not.toBeNull();
  expect(last).not.toBeNull();
  await page.mouse.move(first!.x + 0.5, first!.y + first!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    last!.x + last!.width - 0.5,
    last!.y + last!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
}

async function selectWordText(page: Page, text: Locator, characters?: number) {
  await text.scrollIntoViewIfNeeded();
  const rect = await text.evaluate((el, length) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode()!;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, length ?? node.textContent!.length);
    const r = range.getBoundingClientRect();
    return { x: r.x, y: r.y + r.height / 2, width: r.width };
  }, characters);
  await page.mouse.move(rect.x + 0.3, rect.y);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 0.3, rect.y, { steps: 12 });
  await page.mouse.up();
}

test("Word: native source selection preserves page layout and sends distinct duplicate-text anchors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { view, state, conversions } = await setup(page);
  const toggle = page.getByRole("button", {
    name: "提出修改要求",
    exact: true,
  });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const paper = page.locator("section.openfox-docx").first();
  const body = paper.locator("article");
  const before = await body.innerText(),
    box = await paper.boundingBox();
  await toggle.click();
  const duplicates = view.units.filter((u) => u.text === "重复文本");
  expect(duplicates).toHaveLength(3);
  expect(await body.innerText()).toBe(before);
  expect(await paper.boundingBox()).toEqual(box);
  await selectWordText(
    page,
    body.getByText("重复文本", { exact: true }).first(),
  );
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("改第一处，保留斜体");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await selectWordText(
    page,
    body.locator("table").getByText("重复文本", { exact: true }),
  );
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("改表格里的同名文字");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  const title = view.units.find((u) => u.text === "中文报告 · 协作进展")!;
  await selectWordText(page, body.getByText(title.text, { exact: true }), 2);
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("只改这两个字");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await toggle.click();
  await expect(
    page.getByTestId("docx-preview-viewer").locator("[aria-description]"),
  ).toHaveCount(0);
  expect(await body.innerText()).toBe(before);
  expect((await paper.boundingBox())!.width).toBe(box!.width);
  await page.screenshot({ path: test.info().outputPath("word-native.png") });
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  const comments = state.sent[0]!.file_contexts![0]!.comments;
  expect(comments.map((c) => c.anchor)).toEqual([
    {
      kind: "office",
      target: duplicates[0]!.id,
      start: 0,
      end: 12,
      quote: "重复文本",
    },
    {
      kind: "office",
      target: duplicates[1]!.id,
      start: 0,
      end: 12,
      quote: "重复文本",
    },
    { kind: "office", target: title.id, start: 0, end: 6, quote: "中文" },
  ]);
  expect(conversions()).toBe(0);
  expect(errors).toEqual([]);
});

test("Word: source mismatch falls back to PDF and cannot offer exact text anchors", async ({
  page,
}) => {
  const { conversions } = await setup(page, true);
  await expect.poll(conversions).toBe(1);
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "选择整页", exact: true }),
  ).toBeEnabled();
  await expect(page.locator("[data-office-target]")).toHaveCount(0);
});

test("Word: page two, keyboard selection, zoom, region feedback and worker cleanup", async ({
  page,
}) => {
  const active = new Set();
  page.on("worker", (worker) => {
    active.add(worker);
    worker.on("close", () => active.delete(worker));
  });
  const { view, state } = await setup(page);
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  const paper = page.locator("section.openfox-docx").nth(1);
  const duplicate = paper.getByText("重复文本", { exact: true }).last();
  await duplicate.scrollIntoViewIfNeeded();
  await expect(page.getByText("2 / 2", { exact: true })).toBeVisible();
  const target = view.units.filter((u) => u.text === "重复文本")[2]!;
  const fitWidth = (await paper.boundingBox())!.width;
  const before = await paper.locator("article").innerText();
  await page.getByRole("combobox", { name: "缩放" }).selectOption("1");
  await expect
    .poll(async () => (await paper.boundingBox())!.width)
    .toBeGreaterThanOrEqual(fitWidth);
  expect(await paper.locator("article").innerText()).toBe(before);
  await expect(page.getByText("2 / 2", { exact: true })).toBeVisible();
  const readingArea = page
    .getByTestId("docx-preview-viewer")
    .locator("[tabindex='0']");
  await readingArea.evaluate((el: HTMLElement) =>
    el.focus({ preventScroll: true }),
  );
  for (let i = 0; i < view.units.length; i++) {
    await page.keyboard.press("ArrowDown");
    if (
      (await page.evaluate(() => window.getSelection()?.toString())) ===
      "重复文本"
    )
      break;
  }
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
    "重复文本",
  );
  await page.keyboard.press("Enter");
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("修改第二页");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("combobox", { name: "缩放" }).selectOption("fit");
  await page.getByRole("button", { name: "区域", exact: true }).click();
  await paper.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const box = (await paper.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.25, {
    steps: 10,
  });
  await page.mouse.up();
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("调整这个区域");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  const comments = state.sent[0]!.file_contexts![0]!.comments;
  expect(comments[0]!.anchor).toEqual({
    kind: "office",
    target: target.id,
    start: 0,
    end: 12,
    quote: "重复文本",
  });
  expect(comments[1]!.anchor).toMatchObject({
    kind: "region",
    page: 2,
    quote: "",
    start: 0,
    end: 0,
  });
  expect(comments[1]!.anchor.width).toBeCloseTo(0.4, 2);
  expect(comments[1]!.anchor.height).toBeCloseTo(0.1, 2);
  await expect(paper).toBeVisible();
  const panel = page.getByRole("complementary", { name: "会话产物" });
  const handle = page.getByRole("separator", { name: "调整产物面板宽度" });
  const grip = (await handle.boundingBox())!;
  const panelWidth = (await panel.boundingBox())!.width;
  const x = grip.x + grip.width / 2;
  await page.mouse.move(x, grip.y + 40);
  await page.mouse.down();
  await page.mouse.move(x + panelWidth - 280, grip.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "280");
  await expect
    .poll(async () => {
      const sheet = (await paper.boundingBox())!;
      const viewport = (await panel.boundingBox())!;
      return (
        sheet.x >= viewport.x &&
        sheet.x + sheet.width <= viewport.x + viewport.width
      );
    })
    .toBe(true);
  await page.goto("about:blank");
  await expect.poll(() => active.size).toBe(0);
});

test("PPT: native slide keeps layout while selecting source text and chart objects", async ({
  page,
}) => {
  const { view, state, conversions } = await setup(page, false, "pptx");
  const canvas = page.locator("canvas");
  const toggle = page.getByRole("button", {
    name: "提出修改要求",
    exact: true,
  });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-office-target]")).toHaveCount(0);
  const before = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const box = await canvas.boundingBox();
  expect(
    await canvas.evaluate((c: HTMLCanvasElement) => [
      ...c.getContext("2d")!.getImageData(2, 2, 1, 1).data,
    ]),
  ).toEqual([19, 36, 58, 255]);
  await toggle.click();
  const title = view.units[0]!;
  await expect(page.locator(`[data-office-target="${title.id}"]`)).toHaveCount(
    [...title.text].length,
  );
  expect(await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(
    before,
  );
  expect(await canvas.boundingBox()).toEqual(box);
  await drag(page, title.id, 0, 2);
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("调整标题");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "选择对象", exact: true }).click();
  await expect(page.locator("[data-office-object]")).toHaveCount(3);
  await page.locator("[data-office-object]").last().click();
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("突出这个图表");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await toggle.click();
  await expect(page.locator("[data-office-object]")).toHaveCount(0);
  expect(await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(
    before,
  );
  await page.screenshot({ path: test.info().outputPath("ppt-native.png") });
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  const comments = state.sent[0]!.file_contexts![0]!.comments;
  expect(comments[0]!.anchor).toEqual({
    kind: "office",
    target: title.id,
    start: 0,
    end: Buffer.byteLength(title.text.slice(0, 2)),
    quote: title.text.slice(0, 2),
  });
  expect(comments[1]!.anchor).toMatchObject({ kind: "region", page: 1 });
  expect(comments[1]!.anchor.width).toBeGreaterThan(0.4);
  expect(conversions()).toBe(0);
});

if (process.env.OPENFOX_TEST_PPT_FIXTURE)
  test("PPT: original 11-slide deck source selection and rendering", async ({
    page,
  }) => {
    const { view, state, conversions } = await setup(
      page,
      false,
      "pptx",
      process.env.OPENFOX_TEST_PPT_FIXTURE,
    );
    const canvas = page.locator("canvas");
    const toggle = page.getByRole("button", {
      name: "提出修改要求",
      exact: true,
    });
    for (let index = 0; index < 11; index++) {
      await expect(
        page.getByText(`${index + 1} / 11`, { exact: true }),
      ).toBeVisible();
      const before = await canvas.evaluate((c: HTMLCanvasElement) =>
        c.toDataURL(),
      );
      await toggle.click();
      const available = page.locator("[data-office-target]");
      await expect(available.first()).toBeVisible();
      expect(
        await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL()),
      ).toBe(before);
      const targetIDs = await available.evaluateAll((nodes) =>
        [
          ...new Set(nodes.map((n) => n.getAttribute("data-office-target"))),
        ].sort(),
      );
      expect(targetIDs).toEqual(
        view.units
          .filter(
            (u) =>
              u.section === `Slide ${index + 1}` &&
              u.editable &&
              u.slide_source &&
              u.text.trim(),
          )
          .map((u) => u.id)
          .sort(),
      );
      const id = await available.first().getAttribute("data-office-target");
      const unit = view.units.find((u) => u.id === id)!;
      expect(unit.section).toBe(`Slide ${index + 1}`);
      if (index === 10) {
        await available.first().focus();
        await page.keyboard.press("Enter");
        await page
          .getByRole("textbox", { name: "针对选区的修改意见" })
          .fill("调整最后一页的文字");
        await page
          .getByRole("button", { name: "添加到聊天", exact: true })
          .click();
      }
      await toggle.click();
      await page.screenshot({
        path: test.info().outputPath(`user-slide-${index + 1}.png`),
      });
      if (index < 10) {
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "上一页", exact: true }),
        ).toBeEnabled();
      }
    }
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect.poll(() => state.sent.length).toBe(1);
    expect(
      state.sent[0]!.file_contexts![0]!.comments[0]!.anchor.target,
    ).toMatch(/^s11\./);
    expect(conversions()).toBe(0);
  });

test("Excel: source grid renders merge, image and chart with stable annotation mode", async ({
  page,
}) => {
  const { view, state, conversions } = await setup(page, false, "xlsx");
  const grid = page.getByTestId("univer-sheet-host");
  const chart = page.getByRole("img", { name: "Chart 1", exact: true });
  const image = page.getByRole("img", { name: "Image 2", exact: true });
  for (const drawing of [chart, image]) {
    const pixels = drawing.locator("canvas");
    await expect(pixels).toBeAttached();
    const colors = await pixels.evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      const palette = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 31) {
        palette.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
        if (palette.size > 3) break;
      }
      return palette.size;
    });
    expect(colors).toBeGreaterThan(3);
  }
  await page.screenshot({ path: test.info().outputPath("excel-native.png") });
  const box = await grid.boundingBox();
  const toggle = page.getByRole("button", {
    name: "提出修改要求",
    exact: true,
  });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  expect(await grid.boundingBox()).toEqual(box);
  await grid.click({ position: { x: 100, y: 38 } });
  await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
    "A1:D1",
  );
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("改工作表标题");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("tab", { name: "第二张表", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "第二张表", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await grid.click({ position: { x: 90, y: 32 } });
  await page
    .getByRole("textbox", { name: "针对选区的修改意见" })
    .fill("只改第二张表的同名文字");
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  const comments = state.sent[0]!.file_contexts![0]!.comments;
  expect(comments[0]!.anchor).toEqual({
    kind: "office_range",
    target: "xl/worksheets/sheet1.xml",
    range: "A1:D1",
    start: 0,
    end: 0,
    quote: "中文工作表 · 项目进展\t\t\t",
  });
  expect(comments[1]!.anchor).toEqual({
    kind: "office",
    target: view.units.find(
      (u) => u.cell_source?.sheet === 1 && u.label === "A1",
    )!.id,
    start: 0,
    end: 0,
    quote: "重复文本",
  });
  expect(conversions()).toBe(0);
});

// 根据测试原件的列宽、标题行高和隐藏行，计算 100% 缩放下各可见单元格的中心。
async function sheetCell(page: Page, row: number, col: number) {
  const box = (await page.getByTestId("univer-sheet-host").boundingBox())!;
  return {
    x: box.x + 46 + 114 * (col + 0.5),
    y:
      box.y + 20 + (row === 0 ? 19 : 38 + 26 * (row - 0.5 - (row > 7 ? 1 : 0))),
  };
}
async function addSheetComment(page: Page, text: string) {
  await page.getByRole("textbox", { name: "针对选区的修改意见" }).fill(text);
  await page.getByRole("button", { name: "添加到聊天", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "输入消息", exact: true }),
  ).toBeFocused();
}

test("Excel: frozen panes, source ranges, hidden rows, keyboard and object feedback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 540 });
  const workers = new Set();
  page.on("worker", (w) => {
    workers.add(w);
    w.on("close", () => workers.delete(w));
  });
  const { view, state } = await setup(page, false, "xlsx");
  const canvas = page.getByTestId("univer-sheet-host");
  const coordinate = page.getByTestId("spreadsheet-cell-coordinate");
  const chartImage = page.getByRole("img", { name: "Chart 1", exact: true });
  await expect(chartImage).toBeAttached();
  const origin = (await canvas.boundingBox())!;
  const clip = {
    x: Math.ceil(origin.x + 48),
    y: Math.ceil(origin.y + 24),
    width: 80,
    height: 26,
  };
  const frozen = await page.screenshot({ clip });
  const originalChartX = (await chartImage.boundingBox())!.x;
  await canvas.hover();
  await page.mouse.wheel(180, 75);
  await expect
    .poll(async () => (await chartImage.boundingBox())!.x)
    .toBeLessThan(originalChartX - 10);
  expect(await page.screenshot({ clip })).toEqual(frozen);
  await page.mouse.wheel(-1200, -1200);
  await expect
    .poll(async () => (await chartImage.boundingBox())!.x)
    .toBeCloseTo(originalChartX, 0);
  await page.getByRole("combobox", { name: "缩放" }).selectOption("0.5");
  await expect
    .poll(async () => (await chartImage.boundingBox())!.width)
    .toBeLessThan(400);
  await page.getByRole("combobox", { name: "缩放" }).selectOption("1");
  await expect
    .poll(async () => (await chartImage.boundingBox())!.width)
    .toBeGreaterThan(600);
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  let a = await sheetCell(page, 2, 1),
    b = await sheetCell(page, 3, 3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await expect(coordinate).toHaveText("B3:D4");
  await addSheetComment(page, "检查范围里的公式，保留格式");
  // The same source text in separate cells must retain distinct edit IDs.
  a = await sheetCell(page, 6, 0);
  await page.mouse.click(a.x, a.y);
  await addSheetComment(page, "第一处重复文本");
  b = await sheetCell(page, 6, 1);
  await page.mouse.click(b.x, b.y);
  await addSheetComment(page, "第二处重复文本");
  await canvas.click({ position: { x: b.x - origin.x, y: b.y - origin.y } });
  await page.keyboard.press("ArrowDown");
  await expect(coordinate).toHaveText("B9"); // row 8 is hidden
  await page.keyboard.press("Shift+ArrowRight");
  await expect(coordinate).toHaveText("B9:C9");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(coordinate).toHaveText("B9");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(coordinate).toHaveText("A9:B9");
  await page.keyboard.press("Enter");
  await addSheetComment(page, "空白范围也可以反馈");
  a = await sheetCell(page, 0, 0);
  await page.mouse.click(a.x, a.y);
  await addSheetComment(page, "合并标题");
  await canvas.click({ position: { x: a.x - origin.x, y: a.y - origin.y } });
  await page.keyboard.press("ArrowRight");
  await expect(coordinate).toHaveText("E1");
  await page.keyboard.press("ArrowLeft");
  await expect(coordinate).toHaveText("A1:D1");
  // A row header selects the source used columns, including formula cells.
  a = await sheetCell(page, 2, 0);
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + 15, a.y);
  await expect(coordinate).toHaveText("A3:D3");
  await addSheetComment(page, "第三行");
  // Column selection includes source hidden/blank cells but is not submitted twice.
  a = await sheetCell(page, 2, 2);
  await page.mouse.click(a.x, box.y + 12);
  await expect(coordinate).toHaveText("A1:D8"); // intersects the merged title
  await page
    .getByRole("button", { name: "收起并保留批注草稿", exact: true })
    .click();
  const chart = page.getByRole("button", { name: "Chart 1", exact: true });
  await canvas.hover();
  await page.mouse.wheel(430, 0);
  await expect
    .poll(async () => (await chart.boundingBox())!.x)
    .toBeLessThan(origin.x + 350);
  const expectedChart = await page.evaluate(() => {
    const f = (
      window as unknown as {
        sheetFrame: import("../../../packages/app/src/conversations/artifacts/sheet/protocol").SheetFrame;
      }
    ).sheetFrame;
    const o = f.objects[0]!;
    return {
      x: o.x / f.width,
      y: o.y / f.height,
      width: o.w / f.width,
      height: o.h / f.height,
    };
  });
  await chart.click({ position: { x: 80, y: 70 } });
  await addSheetComment(page, "调整柱状图");
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  await page.screenshot({
    path: test.info().outputPath("excel-frozen-scroll.png"),
  });
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  const anchors = state.sent[0]!.file_contexts![0]!.comments.map(
    (c) => c.anchor,
  );
  expect(anchors[0]).toEqual({
    kind: "office_range",
    target: "xl/worksheets/sheet1.xml",
    range: "B3:D4",
    start: 0,
    end: 0,
    quote: "10\t8\t=C3/B3\n20\t12\t=C4/B4",
  });
  for (const [i, label] of [
    [1, "A7"],
    [2, "B7"],
  ] as const)
    expect(anchors[i]).toMatchObject({
      kind: "office",
      target: view.units.find(
        (u) => u.label === label && u.cell_source?.sheet === 0,
      )!.id,
      quote: "重复文本",
    });
  expect(anchors[3]).toMatchObject({
    kind: "office_range",
    range: "A9:B9",
    quote: "\t",
  });
  expect(anchors[5]).toMatchObject({
    kind: "office_range",
    range: "A3:D3",
    quote: "第一阶段\t10\t8\t=C3/B3",
  });
  expect(anchors[6]).toMatchObject({ kind: "region", page: 1 });
  for (const key of ["x", "y", "width", "height"] as const)
    expect(anchors[6]![key]).toBeCloseTo(expectedChart[key], 5);
  await page.goto("about:blank");
  await expect.poll(() => workers.size).toBe(0);
});

test("Excel: render copy mismatch falls back to region-only PDF", async ({
  page,
}) => {
  const { conversions } = await setup(page, true, "xlsx");
  await expect.poll(conversions).toBe(1);
  await expect(page.getByRole("grid")).toHaveCount(0);
  await page.getByRole("button", { name: "提出修改要求", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "选择整页", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "选择单元格", exact: true }),
  ).toHaveCount(0);
});

for (const kind of ["docx", "xlsx", "pptx"] as const) {
  test(`${kind}: edited candidate renders, retains annotation layout and downloads exact OOXML bytes`, async ({
    page,
  }) => {
    const path = resolve(
      candidates,
      kind === "pptx" ? "styled.pptx" : `complex.${kind}`,
    );
    const { view, conversions } = await setup(page, false, kind, path);
    const preview =
      kind === "xlsx"
        ? page.getByTestId("univer-sheet-host")
        : kind === "docx"
          ? page.locator("section.openfox-docx").first()
          : page.locator("canvas");
    const region = page.getByRole("region", {
      name: new RegExp("复杂中文报告"),
    });
    const clip = await region.boundingBox();
    if (kind === "xlsx")
      await expect(page.getByRole("img", { name: "Chart 1" })).toBeAttached();
    const geometry = await preview.boundingBox();
    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    expect(await preview.boundingBox()).toEqual(geometry);
    const screen = await preview.boundingBox();
    const x = Math.max(screen!.x, clip!.x),
      y = Math.max(screen!.y, clip!.y + 60);
    const area = {
      x,
      y,
      width: Math.min(screen!.x + screen!.width, clip!.x + clip!.width) - x,
      height: Math.min(screen!.y + screen!.height, clip!.y + clip!.height) - y,
    };
    const annotated = await page.screenshot({ clip: area });
    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    expect(await page.screenshot({ clip: area })).toEqual(annotated);
    await page
      .getByRole("button", { name: "提出修改要求", exact: true })
      .click();
    if (kind === "xlsx") {
      const point = await sheetCell(page, 2, 1);
      await page.mouse.click(point.x, point.y);
      await expect(page.getByTestId("spreadsheet-cell-coordinate")).toHaveText(
        "B3",
      );
      await expect(
        page.getByTestId("spreadsheet-formula-bar").getByRole("textbox"),
      ).toHaveValue("42");
      await expect(
        page.getByRole("textbox", { name: "针对选区的修改意见" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    } else if (kind === "docx") {
      await expect(
        preview.getByText("中文报告 · 已核验", { exact: true }),
      ).toBeVisible();
    } else {
      const unit = view.units.find((u) => u.text === "中文报告 · 已核验")!;
      await expect(
        page.locator(`[data-office-target="${unit.id}"]`),
      ).toHaveCount([...unit.text].length);
    }
    expect(conversions()).toBe(0);
    if (process.env.OPENFOX_STAGE14_EVIDENCE) {
      mkdirSync(process.env.OPENFOX_STAGE14_EVIDENCE, { recursive: true });
      await page.screenshot({
        path: resolve(
          process.env.OPENFOX_STAGE14_EVIDENCE,
          `candidate-${kind}.jpg`,
        ),
      });
    }
    const promise = page.waitForEvent("download");
    await page.getByRole("link", { name: "下载", exact: true }).click();
    const download = await promise;
    const downloaded = readFileSync((await download.path())!);
    expect(createHash("sha256").update(downloaded).digest("hex")).toBe(
      view.sha256,
    );
    expect(downloaded).toEqual(readFileSync(path));
  });
}
