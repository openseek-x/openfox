import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { entry } from "../../../packages/app/src/agents/fixtures";

const org = "/api/v1/organizations/o1";
const captureDir = process.env.OPE30_CAPTURE_DIR;

const space = {
  id: "s1",
  name: "CloseFox",
  prefix: "OPEN",
  visibility: "shared",
  my_role: "OWNER",
  can_manage: true,
  status: "active",
  version: 1,
  default_view_id: null,
  created_at: "2026-10-01T00:00:00Z",
  features: {
    views: true,
    projects: true,
    iterations: true,
    triage: true,
  },
};

const statuses = [
  {
    id: "st1",
    name: "Todo",
    description: "",
    category: "TODO",
    position: 0,
    version: 1,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    is_default: true,
    collapsed_by_default: false,
    task_count: 1,
    type_usage: [],
  },
  {
    id: "st2",
    name: "Done",
    description: "",
    category: "DONE",
    position: 1,
    version: 1,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    is_default: false,
    collapsed_by_default: false,
    task_count: 1,
    type_usage: [],
  },
];

const task8 = {
  organization_id: "o1",
  space_id: "s1",
  id: "task-8",
  display_id: "OPEN-8",
  sequence: 8,
  type_id: "t1",
  type_name: "任务",
  status_id: "st2",
  status_name: "Done",
  status_category: "DONE",
  title: "查看英伟达最新动态",
  description: "",
  acceptance: "",
  priority: "NONE",
  version: 2,
  created_at: "2026-11-23T08:00:00Z",
  updated_at: "2026-11-29T08:00:00Z",
  labels: [],
  start_date: null,
  due_date: null,
  parent_task_id: null,
  parent: null,
  rank: "h1",
  assignees: [{ id: "a1", kind: "AGENT", name: "产品大王" }],
  label_items: [],
  subtask_count: 0,
  subtask_done_count: 0,
  created_by: "u1",
  type_icon: null,
  status_color: null,
  deleted: false,
  iteration_id: null,
  project_id: null,
  triage: null,
  duplicate_of: null,
};

const inboxGroup = {
  id: "grp-8",
  kind: "TASK_UPDATED",
  inbox_event: "task_status_changed",
  importance: "primary",
  unread: false,
  count: 1,
  latest_at: "2026-11-29T08:00:00Z",
  snoozed_until: null,
  space_id: "s1",
  task_id: "task-8",
  task_display_id: "OPEN-8",
  task_title: "查看英伟达最新动态",
  task_status_category: "DONE",
  task_type_icon: null,
  actor_name: "产品大王",
  actor_kind: "AGENT",
  actor_agent_id: "a1",
  safe_summary: "已完成调研并汇报摘要",
  conversation_id: null,
  direct_chat_id: null,
  direct_message_id: null,
  automation_id: null,
  task_creation_draft: null,
};

const taskConversation = {
  organization_id: "o1",
  id: "conv-8",
  space_id: "s1",
  agent_id: "a1",
  owner_user_id: "u1",
  visibility: "SHARED",
  lifecycle: "COMPLETED",
  handoff: "NONE",
  origin: "USER",
  version: 1,
  created_at: "2026-11-28T09:00:00Z",
  updated_at: "2026-11-29T09:00:00Z",
  title: "查看英伟达最新动态",
  archived_at: null,
  pinned: false,
  last_read_seq: 2,
  unread: false,
  last_message: {
    seq: 2,
    author_kind: "AGENT",
    author_name: "产品大王",
    preview: "已整理财报、产品与产能及管理层动态。",
    created_at: "2026-11-29T09:00:00Z",
  },
  recent_messages: [
    {
      seq: 1,
      author_kind: "HUMAN",
      author_name: "lumenx.pu@gmail.com",
      preview: "你好，请帮忙整理近期动态",
      created_at: "2026-11-29T08:55:00Z",
    },
    {
      seq: 2,
      author_kind: "AGENT",
      author_name: "产品大王",
      preview: "已整理财报、产品与产能及管理层动态。",
      created_at: "2026-11-29T09:00:00Z",
    },
  ],
  agent: {
    id: "a1",
    name: "产品大王",
    title: "产品分析",
    avatar: null,
    online: true,
  },
  task_id: "task-8",
  task: {
    id: "task-8",
    display_id: "OPEN-8",
    title: "查看英伟达最新动态",
  },
  run: {
    id: "run-8",
    state: "SUCCEEDED",
    wait_reason: "",
    started_at: "2026-11-29T08:55:00Z",
    finished_at: "2026-11-29T09:00:00Z",
  },
  status: "COMPLETED",
};

const timelineItems = [
  {
    id: "tl-1",
    type: "activity",
    created_at: "2026-11-23T08:00:00Z",
    activity: {
      id: "act-1",
      kind: "task.created",
      actor_name: "lumenx.pu@gmail.com",
      actor_kind: "HUMAN",
      created_at: "2026-11-23T08:00:00Z",
      safe_diff: {},
    },
  },
  {
    id: "tl-2",
    type: "comment",
    created_at: "2026-11-24T09:00:00Z",
    comment: {
      id: "cmt-1",
      task_id: "task-8",
      author_id: "a1",
      author_name: "产品大王",
      author_kind: "AGENT",
      body: "截至 2026 年 11 月 19 日，英伟达近期主要动态如下：\n\n- **财报**：第三季度营收 1,158 亿美元，同比增长 103%，数据中心营收占比约 93%。\n- **产品与产能**：Vera Rubin NVL72 开始批量出货，扩大先进封装产能。\n- **市场反应**：财报后股价小幅波动，机构维持关注。",
      created_at: "2026-11-24T09:00:00Z",
      updated_at: "2026-11-24T09:00:00Z",
      reactions: [],
      reply_count: 0,
      attachments: [],
    },
  },
];

async function snap(page: Page, name: string) {
  if (!captureDir) return;
  fs.mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: path.join(captureDir, `${name}.png`) });
}

/** 等待抽屉 300ms 滑入动画结束并稳定停靠在视口右侧 9px 处。 */
async function waitForDrawerSettled(page: Page, viewportWidth: number) {
  const drawer = page.locator("[data-openfox-drawer]");
  await expect(drawer).toBeVisible();
  await expect
    .poll(async () => {
      const box = await drawer.boundingBox();
      if (!box) return Number.POSITIVE_INFINITY;
      return Math.abs(box.x + box.width - (viewportWidth - 9));
    })
    .toBeLessThanOrEqual(2);
  return drawer;
}

async function expectNoRootOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return [
      root.scrollWidth - root.clientWidth,
      root.scrollHeight - root.clientHeight,
    ];
  });
  expect(overflow).toEqual([0, 0]);
}

async function mockInboxApp(
  page: Page,
  options: {
    theme?: "light" | "dark";
    staleCollapsedPref?: boolean;
  } = {},
) {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => {
    pageErrors.push(err.stack ?? err.message);
  });
  const theme = options.theme ?? "light";
  const staleCollapsedPref = options.staleCollapsedPref ?? false;
  await page.addInitScript(
    ({ stale, currentTheme }) => {
      localStorage.setItem("openfox:onboarding:o1", JSON.stringify({}));
      localStorage.setItem("openfox:theme", currentTheme);
      if (stale) {
        localStorage.setItem("openfox:task-properties-collapsed", "1");
      } else {
        localStorage.removeItem("openfox:task-properties-collapsed");
      }
    },
    { stale: staleCollapsedPref, currentTheme: theme },
  );

  const counts = {
    inbox: 1,
    inbox_unread: 0,
    inbox_important_unread: 0,
    inbox_other_unread: 0,
    later: 0,
    cleared: 16,
  };

  const data: Record<string, unknown> = {
    "/api/v1/me": {
      id: "u1",
      email: "lumenx.pu@gmail.com",
      full_name: "Lumen",
    },
    "/api/v1/me/organizations": {
      organizations: [
        { id: "o1", name: "测试组织", slug: "test-org", role: "OWNER" },
      ],
    },
    "/api/v1/me/preferences": { locale: "zh-CN", theme },
    [org + "/spaces"]: { spaces: [space] },
    [org + "/spaces/s1"]: space,
    [org + "/spaces/s1/statuses"]: { statuses },
    [org + "/task-statuses"]: { statuses },
    [org + "/statuses"]: { statuses },
    [org + "/spaces/s1/task-types"]: {
      task_types: [
        {
          id: "t1",
          name: "任务",
          enabled: true,
          is_default: true,
          statuses: statuses.map((s, i) => ({
            status_id: s.id,
            name: s.name,
            category: s.category,
            position: i,
            default: i === 0,
          })),
        },
      ],
    },
    [org + "/task-types"]: {
      spaces: [
        {
          space_id: "s1",
          space_name: space.name,
          space_prefix: space.prefix,
          task_types: [{ id: "t1", name: "任务", field_ids: [] }],
        },
      ],
    },
    [org + "/spaces/s1/labels"]: { labels: [] },
    [org + "/labels"]: { labels: [] },
    [org + "/spaces/s1/views"]: { views: [] },
    [org + "/spaces/s1/projects"]: { projects: [] },
    [org + "/spaces/s1/agents"]: {
      agents: [
        {
          id: "a1",
          name: "产品大王",
          title: "产品分析",
          avatar: null,
          online: true,
          archived_at: null,
          allow_assign: true,
        },
      ],
    },
    [org + "/agent-directory"]: {
      entries: [
        entry("a1", {
          name: "产品大王",
          title: "产品分析",
          space_id: "s1",
          space_name: space.name,
          online: true,
        }),
      ],
      archived_count: 0,
      truncated: false,
    },
    [org + "/members"]: {
      members: [
        {
          user_id: "u1",
          email: "lumenx.pu@gmail.com",
          role: "OWNER",
          status: "ACTIVE",
        },
      ],
      next_cursor: "",
    },
    [org + "/devices"]: { devices: [], next_cursor: null },
    [org + "/direct-chats"]: { chats: [], next_before: "" },
    [org + "/inbox/stats"]: { counts },
    [org + "/inbox"]: { groups: [inboxGroup], counts, next_cursor: null },
    [org + "/conversations/offers"]: { offers: [] },
    [org + "/tasks/by-display-id/OPEN-8"]: {
      ...task8,
      description_reactions: [],
    },
    [org + "/spaces/s1/tasks/task-8/timeline"]: {
      items: timelineItems,
      total: 9,
      next_cursor: null,
    },
    [org + "/spaces/s1/tasks/task-8/followers"]: {
      followers: [{ id: "u1", kind: "HUMAN", name: "lumenx.pu@gmail.com" }],
      following: true,
    },
    [org + "/spaces/s1/tasks/task-8/relations"]: { relations: [] },
    [org + "/spaces/s1/tasks/task-8/links"]: { links: [] },
    [org + "/spaces/s1/tasks/task-8/fields"]: { fields: [] },
    [org + "/spaces/s1/tasks/task-8/attachments"]: { attachments: [] },
    [org + "/spaces/s1/tasks/task-8/subtasks"]: { subtasks: [] },
    [org + "/spaces/s1/tasks/task-8/git-links"]: { links: [] },
    [org + "/task-relation-types"]: { relation_types: [] },
    [org + "/get-started"]: { score: 0, total: 60, categories: [] },
  };

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === org + "/conversations") {
      if (url.searchParams.get("task_id") === "task-8") {
        await route.fulfill({
          json: {
            conversations: [taskConversation],
            next_cursor: null,
            task_stats: {
              conversation_count: 1,
              run_count: 4,
              reported_runs: 3,
              input: 126600,
              output: 3600,
              cache_read: 438300,
              cache_write: 0,
            },
          },
        });
        return;
      }
      await route.fulfill({
        json: { conversations: [taskConversation], next_cursor: null },
      });
      return;
    }
    if (pathname in data) {
      await route.fulfill({ json: data[pathname] });
      return;
    }
    await route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND", message: "fixture" } },
    });
  });
  return pageErrors;
}

test("OPE-30 浅色桌面（1728px 与 1440px）：收件箱任务详情抽屉变宽且右侧属性栏常驻不可收起", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1728, height: 1084 });
  const pageErrors = await mockInboxApp(page, {
    theme: "light",
    staleCollapsedPref: true,
  });

  await page.goto("/o/o1/inbox");
  await expect(
    page.getByRole("heading", { level: 1, name: "收件箱" }),
  ).toBeVisible();

  await page.getByRole("button", { name: /OPEN-8 查看英伟达最新动态/ }).click();

  const drawer = await waitForDrawerSettled(page, 1728);
  const aside = drawer.getByRole("complementary", { name: "属性" });
  await expect(aside).toBeVisible();

  // 右侧信息栏包含完整信息且不存在展开/收起按钮
  await expect(aside.getByRole("button", { name: "召唤 Agent" })).toBeVisible();
  await expect(aside.getByText("属性", { exact: true })).toBeVisible();
  await expect(aside.getByText("专项", { exact: true })).toBeVisible();
  await expect(aside.getByText("Token 用量", { exact: true })).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "收起属性侧栏" }),
  ).toHaveCount(0);
  await expect(
    drawer.getByRole("button", { name: "展开属性侧栏" }),
  ).toHaveCount(0);

  // 1728px 视口下抽屉宽度约 1084px（远大于旧上限 860px），且右栏约 300px
  const drawerBox1728 = await drawer.boundingBox();
  const asideBox1728 = await aside.boundingBox();
  expect(drawerBox1728).not.toBeNull();
  expect(asideBox1728).not.toBeNull();
  expect(drawerBox1728!.width).toBeGreaterThanOrEqual(1070);
  expect(drawerBox1728!.width).toBeLessThanOrEqual(1095);
  expect(asideBox1728!.width).toBeGreaterThanOrEqual(290);
  await expectNoRootOverflow(page);
  await snap(page, "light-1728-inbox-detail");

  // 切换到 1440×900 视口：抽屉宽度约 940px（比旧 860px 增宽 +80px），右栏仍常驻
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForDrawerSettled(page, 1440);
  await expect(aside).toBeVisible();
  const drawerBox1440 = await drawer.boundingBox();
  expect(drawerBox1440).not.toBeNull();
  expect(drawerBox1440!.width).toBeGreaterThanOrEqual(930);
  expect(drawerBox1440!.width).toBeLessThanOrEqual(950);
  await expectNoRootOverflow(page);
  await snap(page, "light-1440-inbox-detail");
  for (const width of [1196, 1200, 1238, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await waitForDrawerSettled(page, width);
    await expect(drawer).toHaveCSS("width", `${Math.min(860, width - 378)}px`);
    await snap(page, `light-${width}-inbox-detail`);
  }
  expect(pageErrors).toEqual([]);
});

test("OPE-30 深色桌面（1728px）：抽屉宽度占比与右侧常驻栏视觉正常", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1728, height: 1084 });
  const pageErrors = await mockInboxApp(page, { theme: "dark" });

  await page.goto("/o/o1/inbox?task=OPEN-8");
  const drawer = await waitForDrawerSettled(page, 1728);
  const aside = drawer.getByRole("complementary", { name: "属性" });
  await expect(aside).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "收起属性侧栏" }),
  ).toHaveCount(0);
  await expect(
    drawer.getByRole("button", { name: "展开属性侧栏" }),
  ).toHaveCount(0);
  await expectNoRootOverflow(page);
  await snap(page, "dark-1728-inbox-detail");
  expect(pageErrors).toEqual([]);
});

test("OPE-30 窄屏与临界宽度：1024px 保持右侧栏常驻，640px 自动回退窄布局且 Esc 可关闭", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const pageErrors = await mockInboxApp(page, { theme: "light" });

  await page.goto("/o/o1/inbox?task=OPEN-8");
  const drawer = await waitForDrawerSettled(page, 1024);
  const aside = drawer.getByRole("complementary", { name: "属性" });
  await expect(aside).toBeVisible();
  const box1024 = await drawer.boundingBox();
  expect(box1024).not.toBeNull();
  expect(box1024!.width).toBeGreaterThanOrEqual(720);
  await expectNoRootOverflow(page);
  await snap(page, "narrow-1024-inbox-detail");

  // 极窄视口 640×800：抽屉宽度为 100vw - 18px = 622px，自动切换窄布局避免溢出
  await page.setViewportSize({ width: 640, height: 800 });
  await waitForDrawerSettled(page, 640);
  await expect(drawer.getByRole("complementary", { name: "属性" })).toHaveCount(
    0,
  );
  await expect(
    drawer.getByRole("button", { name: "状态: Done" }),
  ).toBeVisible();
  await expect(drawer.getByText("Token 用量", { exact: true })).toBeHidden();
  const box640 = await drawer.boundingBox();
  expect(box640).not.toBeNull();
  expect(box640!.width).toBeLessThanOrEqual(624);
  await expectNoRootOverflow(page);
  await snap(page, "narrow-640-inbox-detail");

  // 键盘 Esc 关闭抽屉
  await drawer.focus();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("280px 详情抽屉中的召唤菜单和会话标签可用", async ({ page }) => {
  await page.setViewportSize({ width: 298, height: 800 });
  await mockInboxApp(page);
  await page.goto("/o/o1/inbox?task=OPEN-8");
  const drawer = await waitForDrawerSettled(page, 298);
  await expect(drawer).toHaveCSS("width", "280px");
  const invoke = drawer.getByRole("button", { name: "召唤 Agent" });
  const conversation = drawer
    .getByRole("group", { name: "本任务会话" })
    .getByRole("button", { name: /查看英伟达最新动态/ });
  await expect(invoke).toBeInViewport({ ratio: 1 });
  await expect(conversation).toBeInViewport({ ratio: 1 });
  await expectNoRootOverflow(page);
  await snap(page, "light-298-narrow-toolbar");

  await drawer.getByRole("button", { name: "更多操作", exact: true }).click();
  const actions = page.getByRole("menu", { name: "更多操作" });
  await expect(actions).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeHidden();

  // 在正文滚出标题后，吸顶工具栏的两个入口仍应完整可操作。
  const title = drawer.getByRole("textbox", { name: "任务标题" });
  await title.hover();
  await page.mouse.wheel(0, 420);
  await expect(title).not.toBeInViewport();
  await expect(invoke).toBeInViewport({ ratio: 1 });
  await expect(conversation).toBeInViewport({ ratio: 1 });
  await invoke.click();
  const menu = page.getByRole("menu", { name: "召唤 Agent" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(invoke).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(conversation).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(
    /\/tasks\/OPEN-8\?view=chat&conversationId=conv-8/,
  );
});
