import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

import {
  agent,
  device,
  entry,
} from "../../../packages/app/src/agents/fixtures";

const TS = "2026-11-30T07:31:05Z";
const ORG = "/api/v1/organizations/o1";
const REASON = "working directory could not be prepared";

async function setupPrepareFailedChat(page: Page, theme: "light" | "dark") {
  await page.addInitScript(() => {
    localStorage.setItem("openfox:onboarding:o1", "{}");
    const store = { text: "" };
    (window as unknown as { __copiedText?: { text: string } }).__copiedText =
      store;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          store.text = text;
        },
      },
      configurable: true,
    });
  });

  const conversation = {
    id: "c1",
    organization_id: "o1",
    space_id: "s1",
    agent_id: "a1",
    owner_user_id: "u1",
    visibility: "PRIVATE",
    lifecycle: "OPEN",
    handoff: "NONE",
    origin: "USER",
    version: 3,
    created_at: TS,
    updated_at: TS,
    title: "无标题",
    archived_at: null,
    pinned: false,
    last_read_seq: 2,
    unread: false,
    last_message: null,
    task: null,
    run: null,
    status: "ERROR",
    agent: {
      id: "a1",
      name: "小助手",
      title: "",
      avatar: null,
      online: true,
    },
    overrides: {
      runtime: null,
      model: null,
      approval_mode: null,
      version: 0,
    },
    effective: {
      runtime: "codex",
      model: "gpt-5.4",
      approval_mode: "FOLLOW_RUNTIME",
    },
    agent_defaults: {
      runtime: "codex",
      model: "gpt-5.4",
      approval_mode: "FOLLOW_RUNTIME",
    },
  };

  const messages = [
    {
      id: "m1",
      organization_id: "o1",
      conversation_id: "c1",
      seq: 1,
      author_kind: "USER",
      kind: "TEXT",
      body: "打开一下淘宝",
      run_id: null,
      created_at: TS,
    },
    {
      id: "m2",
      organization_id: "o1",
      conversation_id: "c1",
      seq: 2,
      author_kind: "SYSTEM",
      kind: "TEXT",
      body: "The Agent could not prepare its working environment.",
      run_id: "r1",
      created_at: TS,
    },
  ];

  const failedRun = {
    id: "r1",
    organization_id: "o1",
    space_id: "s1",
    conversation_id: "c1",
    agent_id: "a1",
    computer_id: "d1",
    grant_id: "g1",
    config_version: 1,
    grant_version: 1,
    actor_id: "u1",
    state: "FAILED",
    generation: 1,
    reconciliation_required: false,
    reason: REASON,
    version: 2,
    created_at: TS,
    updated_at: TS,
    finished_at: TS,
    failure_code: "WORKTREE_PREP_FAILED",
    started_at: null,
    usage: null,
    duration_ms: 600,
  };

  const events = [
    {
      id: "ev-1",
      organization_id: "o1",
      run_id: "r1",
      generation: 1,
      sequence: 1,
      stream_seq: 1,
      type: "step",
      safe_payload: {
        data: {
          schema: 1,
          step: {
            id: "prep",
            kind: "prep_env",
            state: "failed",
            duration_ms: 600,
            substeps: [{ kind: "workdir", state: "failed" }],
          },
        },
      },
      occurred_at: TS,
      received_at: TS,
    },
  ];

  await page.route("**/api/**", async (route) => {
    const reqPath = new URL(route.request().url()).pathname;
    if (reqPath === "/api/v1/me")
      return route.fulfill({ json: { id: "u1", email: "qa@example.test" } });
    if (reqPath === "/api/v1/me/organizations")
      return route.fulfill({
        json: {
          organizations: [
            {
              id: "o1",
              name: "测试组织",
              slug: "test-org",
              role: "OWNER",
              created_at: TS,
            },
          ],
        },
      });
    if (reqPath === "/api/v1/me/preferences")
      return route.fulfill({
        json: {
          theme,
          locale: "zh-CN",
          outline_color: 0,
          send_shortcut: "enter",
          command_shortcuts: {},
          version: 1,
        },
      });
    if (reqPath === `${ORG}/spaces`)
      return route.fulfill({
        json: {
          spaces: [
            {
              id: "s1",
              name: "默认空间",
              prefix: "OPE",
              visibility: "shared",
              created_at: TS,
            },
          ],
        },
      });
    if (reqPath === `${ORG}/agent-directory`)
      return route.fulfill({
        json: {
          entries: [entry("a1", { name: "小助手", model: "gpt-5.4" })],
          archived_count: 0,
          truncated: false,
        },
      });
    if (reqPath === `${ORG}/spaces/s1/agents/a1`)
      return route.fulfill({ json: agent("a1", { name: "小助手" }) });
    if (reqPath === `${ORG}/devices`)
      return route.fulfill({
        json: { devices: [device("d1")], next_cursor: null },
      });
    if (reqPath === `${ORG}/conversations`)
      return route.fulfill({
        json: { conversations: [conversation], next_cursor: null },
      });
    if (reqPath === `${ORG}/conversations/c1`)
      return route.fulfill({ json: conversation });
    if (reqPath === `${ORG}/conversations/c1/messages`)
      return route.fulfill({ json: { messages, next_cursor: 0 } });
    if (reqPath === `${ORG}/conversations/c1/artifacts`)
      return route.fulfill({ json: { artifacts: [] } });
    if (reqPath === `${ORG}/contacts`)
      return route.fulfill({ json: { groups: [], truncated: false } });
    if (reqPath === "/api/v1/me/notification-channels")
      return route.fulfill({ json: { channels: [] } });
    if (reqPath === `${ORG}/runs/r1`) return route.fulfill({ json: failedRun });
    if (reqPath === `${ORG}/runs/r1/events`)
      return route.fulfill({ json: { events, next_cursor: "0" } });
    if (reqPath === `${ORG}/runs/r1/result`)
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "no result" } },
      });
    if (reqPath === `${ORG}/runs/r1/artifacts`)
      return route.fulfill({ json: { artifacts: [] } });
    if (reqPath.endsWith("/override-options"))
      return route.fulfill({
        json: {
          computer_id: "d1",
          computer_online: true,
          runtimes: device("d1").runtimes,
        },
      });
    if (reqPath.endsWith("/read")) return route.fulfill({ status: 204 });
    if (reqPath.endsWith("/direct-chats"))
      return route.fulfill({ json: { chats: [], next_before: "" } });
    if (reqPath.endsWith("/inbox/stats"))
      return route.fulfill({
        json: {
          counts: {
            inbox: 0,
            inbox_unread: 0,
            inbox_important_unread: 0,
            inbox_other_unread: 0,
            later: 0,
            cleared: 0,
          },
        },
      });
    if (reqPath.endsWith("/events"))
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: ": keepalive\n\n",
      });
    return route.fulfill({ json: {} });
  });

  await page.goto("/o/o1/chat/c1");
}

test("PrepareFailed 展示 run.reason 并在深色、浅色与窄屏下正确复制与排版", async ({
  page,
}) => {
  const evidenceDir = process.env.OPE31_EVIDENCE_DIR;

  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPrepareFailedChat(page, theme);

    const card = page.getByRole("alert");
    await expect(card.getByText("准备工作目录失败")).toBeVisible();
    await card.getByText("诊断详情").click();
    await expect(card.getByText(REASON)).toBeVisible();

    await card.getByRole("button", { name: "复制错误信息" }).click();
    await expect(page.getByText("已复制错误信息")).toBeVisible();
    const copied = await page.evaluate(
      () =>
        (window as unknown as { __copiedText?: { text: string } }).__copiedText
          ?.text ?? "",
    );
    expect(copied).toBe(`WORKTREE_PREP_FAILED: ${REASON}`);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    if (evidenceDir) {
      await page.screenshot({
        path: path.join(evidenceDir, `ope-31-${theme}-1280x800.png`),
      });
    }
  }

  // 280px 窄屏核查（含诊断卡片不溢出、按钮不被裁切）
  await page.setViewportSize({ width: 280, height: 800 });
  await setupPrepareFailedChat(page, "light");
  const narrowCard = page.getByRole("alert");
  await expect(narrowCard.getByText("准备工作目录失败")).toBeVisible();
  await narrowCard.getByText("诊断详情").click();
  await expect(narrowCard.getByText(REASON)).toBeVisible();
  const narrowOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(narrowOverflow).toBe(false);
  const copyBox = await narrowCard
    .getByRole("button", { name: "复制错误信息" })
    .boundingBox();
  expect(copyBox).not.toBeNull();
  expect(copyBox!.x).toBeGreaterThanOrEqual(0);
  expect(copyBox!.x + copyBox!.width).toBeLessThanOrEqual(280);

  if (evidenceDir) {
    await page.screenshot({
      path: path.join(evidenceDir, "ope-31-narrow-280x800.png"),
    });
  }
});
