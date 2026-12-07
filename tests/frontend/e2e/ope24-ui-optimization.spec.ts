import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { entry } from "../../../packages/app/src/agents/fixtures";
import type { ThemeChoice } from "../../../packages/app/src/me/theme";

const org = "/api/v1/organizations/o1";
const captureDir = process.env.OPE24_CAPTURE_DIR;

const space = {
  id: "s1",
  name: "OpenFox 研发",
  prefix: "OPENFOX",
  visibility: "shared",
  my_role: "OWNER",
  can_manage: true,
  status: "active",
  retired_at: null,
  position: null,
  icon: null,
  purpose: "software_development",
  multi_assignee: false,
  estimation: {
    scale: "notUsed",
    extended: false,
    allow_zero: false,
    count_unestimated: false,
  },
  member_count: 1,
  task_type_count: 1,
  label_count: 0,
  task_count: 2,
  version: 1,
  default_view_id: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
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
    name: "待处理",
    description: "",
    category: "TODO",
    position: 0,
    version: 1,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    is_default: true,
    collapsed_by_default: false,
    task_count: 2,
    type_usage: [],
  },
  {
    id: "st2",
    name: "进行中",
    description: "",
    category: "IN_PROGRESS",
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

const tasks = [
  {
    organization_id: "o1",
    space_id: "s1",
    id: "task-1",
    display_id: "OPENFOX-1234",
    sequence: 1234,
    type_id: "t1",
    type_name: "任务",
    status_id: "st1",
    status_name: "待处理",
    status_category: "TODO",
    title: "无优先级任务行与日期列对齐验证",
    description: "",
    acceptance: "",
    priority: "NONE",
    version: 1,
    created_at: "2026-11-24T00:00:00Z",
    updated_at: "2026-11-27T08:00:00Z",
    labels: [],
    start_date: null,
    due_date: "2026-12-03",
    parent_task_id: null,
    parent: null,
    rank: "h1",
    assignees: [],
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
  },
  {
    organization_id: "o1",
    space_id: "s1",
    id: "task-2",
    display_id: "OPENFOX-1235",
    sequence: 1235,
    type_id: "t1",
    type_name: "任务",
    status_id: "st1",
    status_name: "待处理",
    status_category: "TODO",
    title: "高优先级任务与长前缀 ID 完整展示",
    description: "",
    acceptance: "",
    priority: "HIGH",
    version: 1,
    created_at: "2026-11-25T00:00:00Z",
    updated_at: "2026-11-28T08:00:00Z",
    labels: [],
    start_date: null,
    due_date: null,
    parent_task_id: null,
    parent: null,
    rank: "h2",
    assignees: [],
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
  },
];

const directoryEntries = [
  entry("a-online", {
    name: "前小端",
    title: "前端开发",
    space_id: "s1",
    space_name: "OpenFox 研发",
    online: true,
    computer_name: "MacBook-Pro",
    runtime: "codex",
    model: "default",
    pinned: true,
  }),
  entry("a-offline", {
    name: "后小端",
    title: "后端研发",
    space_id: "s1",
    space_name: "OpenFox 研发",
    online: false,
    computer_name: "Build-Mac",
    runtime: "claude",
    model: "claude-sonnet-4",
  }),
  entry("a-unbound", {
    name: "测试小助手",
    title: "QA",
    space_id: "s1",
    space_name: "OpenFox 研发",
    online: false,
    computer_name: "",
    runtime: "",
    model: "default",
  }),
  entry("c1", {
    type: "crew",
    name: "OpenFox 核心小队",
    space_id: "s1",
    space_name: "OpenFox 研发",
    member_count: 3,
    members: [{ id: "m1", name: "前小端", kind: "CODE", title: null }],
  }),
];

const unboundAgentDetail = {
  organization_id: "o1",
  space_id: "s1",
  id: "a-unbound",
  owner_user_id: "u1",
  name: "测试小助手",
  title: "QA",
  description: "",
  avatar: null,
  kind: "CODE",
  visibility: "SHARED",
  allow_assign: true,
  allow_direct_chat: true,
  trigger_crew: true,
  trigger_mention: true,
  trigger_workflow: false,
  profile_version: 1,
  online: false,
  computer_name: "",
  favorite: false,
  current_config_version: 0,
  version: 1,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
  config: null,
};

const conversation = {
  organization_id: "o1",
  id: "c1",
  space_id: "s1",
  agent_id: "a-unbound",
  owner_user_id: "u1",
  visibility: "PRIVATE",
  lifecycle: "OPEN",
  handoff: "NONE",
  origin: "USER",
  version: 1,
  created_at: "2026-11-28T00:00:00Z",
  updated_at: "2026-11-28T00:00:00Z",
  title: "窄屏顶栏折行与本地保存提示回归会话",
  archived_at: null,
  pinned: false,
  last_read_seq: 0,
  unread: false,
  last_message: null,
  agent: {
    id: "a-unbound",
    name: "测试小助手超长名称验证截断与悬停",
    title: "QA",
    avatar: null,
    online: false,
  },
  task: null,
  run: {
    id: "r1",
    state: "RUNNING",
    wait_reason: "",
    started_at: new Date().toISOString(),
    finished_at: null,
  },
  status: "WORKING",
  overrides: { runtime: null, model: null, approval_mode: null, version: 0 },
  effective: {
    runtime: "codex",
    model: "default",
    approval_mode: "FOLLOW_RUNTIME",
  },
  agent_defaults: {
    runtime: "codex",
    model: "default",
    approval_mode: "FOLLOW_RUNTIME",
  },
};

// UI-02：关联任务 task-1 的会话，Agent 名称与会话标题都很长，用于验证 AI 面板页头截断后的悬停全称
const linkedConversation = {
  ...conversation,
  id: "c2",
  title: "关联任务的超长会话标题用于验证 AI 面板页头截断后仍可悬停读全",
  task_id: "task-1",
  task: {
    id: "task-1",
    display_id: "OPENFOX-1234",
    title: "无优先级任务行与日期列对齐验证",
  },
};

async function snap(page: Page, name: string) {
  if (!captureDir) return;
  fs.mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: path.join(captureDir, `${name}.png`) });
}

async function expectWindowFits(page: Page) {
  const overflow = await page.locator("[data-org-main]").evaluate((main) => {
    const root = document.documentElement;
    return [
      root.scrollWidth - root.clientWidth,
      root.scrollHeight - root.clientHeight,
      main.scrollWidth - main.clientWidth,
    ];
  });
  expect(overflow).toEqual([0, 0, 0]);
}

async function mockApp(
  page: Page,
  options: { locale?: "zh-CN" | "en-US"; theme?: ThemeChoice } = {},
) {
  const locale = options.locale ?? "zh-CN";
  const theme = options.theme ?? "light";
  await page.addInitScript(() => {
    localStorage.setItem("openfox:onboarding:o1", JSON.stringify({}));
  });
  const data: Record<string, unknown> = {
    "/api/v1/me": { id: "u1", email: "alice@openfox.dev", full_name: "Alice" },
    "/api/v1/me/organizations": {
      organizations: [
        { id: "o1", name: "OpenFox", slug: "openfox", role: "OWNER" },
      ],
    },
    "/api/v1/me/preferences": { locale, theme },
    [org + "/spaces"]: { spaces: [space] },
    [org + "/spaces/s1"]: space,
    [org + "/spaces/s1/doc-sets"]: { doc_sets: [] },
    [org + "/spaces/s1/docs"]: { nodes: [] },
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
    [org + "/spaces/s1/tasks/counts"]: {
      total: tasks.length,
      by_status: [{ status_id: "st1", count: tasks.length }],
    },
    [org + "/spaces/s1/tasks"]: { tasks, next_cursor: null },
    [org + "/my-tasks/counts"]: {
      total: tasks.length,
      by_status: [{ status_id: "st1", count: tasks.length }],
    },
    [org + "/my-tasks"]: { tasks, next_cursor: null },
    [org + "/members"]: {
      members: [
        {
          user_id: "u1",
          email: "alice@openfox.dev",
          role: "OWNER",
          status: "ACTIVE",
        },
      ],
      next_cursor: "",
    },
    [org + "/devices"]: { devices: [], next_cursor: null },
    [org + "/agent-directory"]: {
      entries: directoryEntries,
      archived_count: 0,
      truncated: false,
    },
    [org + "/spaces/s1/agents/a-unbound"]: unboundAgentDetail,
    [org + "/spaces/s1/agents/a-unbound/stats"]: {
      task_count: 0,
      run_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      last_run_at: null,
    },
    [org + "/spaces/s1/agents/a-unbound/repos"]: { repos: [] },
    [org + "/spaces/s1/agents/a-unbound/env-vars"]: {
      env_vars: [],
      can_view_values: true,
      secrets_available: true,
    },
    [org + "/conversations"]: { conversations: [], next_cursor: null },
    [org + "/conversations/c1"]: conversation,
    [org + "/conversations/c1/messages"]: { messages: [], next_cursor: 0 },
    [org + "/conversations/c1/artifacts"]: { artifacts: [] },
    [org + "/conversations/c2"]: linkedConversation,
    [org + "/conversations/c2/messages"]: { messages: [], next_cursor: 0 },
    [org + "/conversations/c2/artifacts"]: { artifacts: [] },
    [org + "/tasks/by-display-id/OPENFOX-1234"]: {
      ...tasks[0],
      description_reactions: [],
    },
    [org + "/spaces/s1/tasks/task-1/timeline"]: {
      items: [],
      next_cursor: null,
    },
    [org + "/spaces/s1/tasks/task-1/followers"]: {
      followers: [],
      following: false,
    },
    [org + "/spaces/s1/tasks/task-1/relations"]: { relations: [] },
    [org + "/spaces/s1/tasks/task-1/links"]: { links: [] },
    [org + "/spaces/s1/tasks/task-1/fields"]: { fields: [] },
    [org + "/task-relation-types"]: { relation_types: [] },
    [org + "/direct-chats"]: { chats: [], next_before: "" },
    [org + "/inbox/stats"]: {
      counts: {
        inbox: 0,
        inbox_unread: 0,
        inbox_important_unread: 0,
        inbox_other_unread: 0,
        later: 0,
        cleared: 0,
      },
    },
    [org + "/inbox"]: {
      groups: [],
      counts: {
        inbox: 0,
        inbox_unread: 0,
        inbox_important_unread: 0,
        inbox_other_unread: 0,
        later: 0,
        cleared: 0,
      },
    },
    [org + "/market/catalog"]: {
      source: "import",
      catalog_version: "1",
      imported_at: "2026-10-01T00:00:00Z",
      categories: [],
      packs: [],
      counts: { skills: 0, templates: 0 },
    },
    [org + "/market/skills"]: { items: [], total: 0, next_cursor: null },
    [org + "/get-started"]: { score: 0, total: 60, categories: [] },
    [org + "/spaces/s1/iteration-settings"]: {
      enabled: true,
      mode: "manual",
      duration_weeks: 2,
      start_day: 1,
      cooldown_weeks: 0,
      upcoming_count: 1,
      auto_archive: false,
      auto_rollover: false,
      version: 1,
      can_manage: true,
    },
    [org + "/spaces/s1/iterations"]: {
      iterations: [
        {
          id: "it1",
          space_id: "s1",
          number: 12,
          name: "迭代 12 · UI 体验收口",
          display_name: "迭代 12 · UI 体验收口",
          description: "全仓页面统一设计语言与轻量化视觉体系",
          status: "active",
          starts_at: "2026-12-01T00:01:00+08:00",
          ends_at: "2026-12-14T23:59:00+08:00",
          start_date: "2026-12-01",
          end_date: "2026-12-14",
          started_at: "2026-12-01T00:01:00+08:00",
          completed_at: null,
          scope_count: null,
          completed_count: null,
          scope_points: null,
          completed_points: null,
          live: {
            scope_count: 8,
            completed_count: 5,
            scope_points: 13,
            completed_points: 8,
          },
          capacity_percent: null,
          links: [],
          version: 1,
        },
        {
          id: "it2",
          space_id: "s1",
          number: 13,
          name: "迭代 13 · 自动化与同步增强",
          display_name: "迭代 13 · 自动化与同步增强",
          description: "完善规则引擎与外部集成同步",
          status: "planned",
          starts_at: "2026-12-15T00:01:00+08:00",
          ends_at: "2026-12-28T23:59:00+08:00",
          start_date: "2026-12-15",
          end_date: "2026-12-28",
          started_at: null,
          completed_at: null,
          scope_count: null,
          completed_count: null,
          scope_points: null,
          completed_points: null,
          live: {
            scope_count: 4,
            completed_count: 0,
            scope_points: 6,
            completed_points: 0,
          },
          capacity_percent: null,
          links: [],
          version: 1,
        },
      ],
      next_cursor: "",
    },
    [org + "/projects"]: {
      projects: [
        {
          id: "p1",
          name: "设计系统与全站观感收口",
          icon: "🚀",
          description:
            "统一 PageHeader / Card / Chip / EmptyState 与轻描边层级",
          status: "in_progress",
          priority: "HIGH",
          lead: { id: "u1", email: "alice@openfox.dev" },
          progress: { done: 9, total: 12 },
          spaces: [
            {
              id: "s1",
              name: "OpenFox 研发",
              prefix: "OPENFOX",
              is_primary: true,
            },
          ],
          labels: [],
          created_at: "2026-11-20T00:00:00Z",
          updated_at: "2026-12-03T00:00:00Z",
          version: 1,
        },
      ],
      next_cursor: "",
    },
    [org + "/spaces/s1/triage/settings"]: {
      enabled: true,
      require_priority: false,
      action: "none",
      members: [],
      rules: [],
      version: 1,
      can_manage: true,
    },
    [org + "/spaces/s1/triage/count"]: { total: 0, snoozed: 0 },
    [org + "/spaces/s1/triage"]: {
      tasks: [],
      next_cursor: "",
      total: 0,
      snoozed: 0,
      favorited: false,
    },
    [org + "/spaces/s1/automations"]: {
      automations: [],
      next_cursor: "",
      can_write: true,
    },
    [org + "/spaces/s1/skills"]: {
      skills: [],
      can_manage: true,
    },
    [org + "/spaces/s1/deleted-tasks"]: {
      tasks: [],
      next_cursor: "",
      scope: "all",
    },
    [org + "/spaces/s1/repos"]: { repos: [] },
    [org + "/spaces/s1/members"]: { members: [] },
    [org + "/spaces/s1/custom-fields"]: { fields: [] },
    [org + "/integrations"]: {
      can_manage: true,
      providers: [
        {
          id: "jira",
          name: "Jira",
          category: "task",
          availability: "available",
          template: "A",
          capabilities: ["sync", "import", "personal_account"],
          configured: true,
          bindable: false,
          summary: { connections: 0, status: "none" },
        },
        {
          id: "github",
          name: "GitHub",
          category: "git",
          availability: "available",
          template: "B",
          capabilities: ["sync", "pr_link", "personal_account"],
          configured: true,
          bindable: false,
          summary: { connections: 1, status: "active" },
        },
        {
          id: "feishu",
          name: "飞书",
          category: "collaboration",
          availability: "available",
          template: "C1",
          capabilities: ["im_notify", "task_assistant", "agent_binding"],
          configured: true,
          bindable: false,
          summary: { connections: 1, status: "active" },
        },
        {
          id: "slack",
          name: "Slack",
          category: "collaboration",
          availability: "available",
          template: "C2",
          capabilities: ["im_notify", "agent_binding"],
          configured: true,
          bindable: false,
          summary: { connections: 0, status: "none" },
        },
      ],
    },
  };
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill(
      pathname in data
        ? { json: data[pathname] }
        : {
            status: 404,
            json: { error: { code: "NOT_FOUND", message: "fixture" } },
          },
    );
  });
}

for (const theme of ["light", "dark", "magic-blue", "classic-dark"] as const) {
  test(`OPE-44 sidebar surfaces match content in ${theme}`, async ({
    page,
  }) => {
    await mockApp(page, { theme });
    await page.goto("/o/o1/spaces/s1/docs");
    await expect(page.locator("html")).toHaveAttribute("data-palette", theme);
    const main = page.locator("[data-org-main]");
    const background = await main.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    const sidebar = page.getByRole("complementary", { name: "侧边栏" });
    const directory = page.getByRole("complementary", { name: "文档库" });
    await expect(sidebar).toHaveCSS("background-color", background);
    await expect(directory).toHaveCSS("background-color", background);
    await snap(page, `sidebar-${theme}-desktop`);

    await page.setViewportSize({ width: 680, height: 800 });
    await page.getByRole("button", { name: "展开侧边栏" }).click();
    const drawer = page.getByRole("dialog", { name: "侧边栏" });
    await expect(drawer).toBeInViewport({ ratio: 1 });
    const surface = drawer
      .getByRole("navigation", { name: "主导航" })
      .locator("..");
    await expect(surface).toHaveCSS("background-color", background);
    await expectWindowFits(page);
    await snap(page, `sidebar-${theme}-drawer`);
  });
}

test("OPE-24 light desktop: inbox, tasks, agents, market, and unbound chat", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApp(page, { locale: "zh-CN", theme: "light" });

  // 1. 收件箱 + 首页侧栏整理
  await page.goto("/o/o1/inbox");
  await expect(
    page.getByRole("heading", { level: 1, name: "收件箱" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "前往我的任务" }),
  ).toBeVisible();
  const nav = page.getByRole("navigation", { name: "页面导航" });
  await expect(nav.getByRole("link", { name: "组织 Agent" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "更多设置" })).toHaveCount(0);
  await expect(nav.getByText("AI 队友")).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "查看全部对话" })).toHaveCount(0);
  const chatLabel = nav.getByText("对话", { exact: true });
  const newChatBtn = nav.getByRole("button", { name: "新建对话" });
  await expect(newChatBtn).toHaveCount(1);
  // 平时隐藏（opacity: 0），悬停「对话」分组行时显现并与标题同一行
  const newChatActionWrap = newChatBtn.locator("..");
  await expect(newChatActionWrap).toHaveCSS("opacity", "0");
  await chatLabel.hover();
  await expect(newChatActionWrap).toHaveCSS("opacity", "1");
  const chatLabelBox = await chatLabel.boundingBox();
  const newChatBox = await newChatBtn.boundingBox();
  expect(chatLabelBox).not.toBeNull();
  expect(newChatBox).not.toBeNull();
  expect(Math.abs(newChatBox!.y - chatLabelBox!.y)).toBeLessThanOrEqual(8);
  await page.mouse.move(0, 0);
  await expect(newChatActionWrap).toHaveCSS("opacity", "0");
  await expect(nav.getByText("暂无 Agent 会话")).toBeVisible();
  await expect(nav.getByRole("button", { name: "更多任务项…" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "空间设置" })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "light-inbox-sidebar");

  // 2. 空间任务页：视图来源稳定 + 外露布局分段切换 + 工具栏 Tooltip + 列表日期列头/对齐
  await page.goto("/o/o1/spaces/s1/tasks");
  await expect(
    page.getByRole("button", { name: "空间默认", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "新建任务" }).first(),
  ).toBeVisible();
  await expect(page.getByText("OPENFOX-1234")).toBeVisible();
  await snap(page, "light-space-tasks-board");

  await page.getByRole("button", { name: "布局" }).click();
  await page
    .getByRole("menu", { name: "布局" })
    .getByRole("menuitemradio", { name: "列表" })
    .click();
  await expect(
    page.getByRole("button", { name: "空间默认", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const listRegion = page.getByRole("region", { name: "任务列表" });
  await expect(listRegion.getByText("截止日期")).toBeVisible();
  await expect(listRegion.getByText("创建日期")).toBeVisible();
  await expect(listRegion.getByText("OPENFOX-1234")).toBeVisible();
  await expect(listRegion.getByRole("img", { name: "无优先级" })).toBeVisible();

  // 工具栏筛选图标悬停显示 Tooltip
  await page.getByRole("button", { name: "筛选" }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("筛选");
  await expectWindowFits(page);
  await snap(page, "light-space-tasks-list");

  // 3. 我的任务页单行极简工具栏 + 无障碍标题
  await page.goto("/o/o1/my-tasks");
  await expect(
    page.getByRole("heading", { level: 1, name: "我的任务" }),
  ).toBeAttached();
  await expect(page.getByRole("toolbar", { name: "任务工具栏" })).toBeVisible();
  await expectWindowFits(page);

  // 4. 组织 Agent 页：统一页头 + 在线/离线/未绑定电脑状态 + 绑定电脑按钮
  await page.goto("/o/o1/agents");
  await expect(
    page.getByRole("heading", { level: 1, name: "组织 Agent 和小队" }),
  ).toBeVisible();
  await expect(page.getByText("在线 · MacBook-Pro")).toBeVisible();
  await expect(page.getByText("离线 · Build-Mac")).toBeVisible();
  await expect(page.getByText("未绑定电脑")).toBeVisible();
  await expect(page.getByText("默认 · 你")).toHaveCount(0);
  await expectWindowFits(page);
  await snap(page, "light-agents");

  await page.getByRole("button", { name: "绑定电脑" }).click();
  await expect(
    page.getByRole("complementary", { name: "测试小助手 的设置" }),
  ).toBeVisible();

  // 5. 市场空目录：统一页头 + 下一步指引
  await page.goto("/o/o1/market");
  await expect(
    page.getByRole("heading", { level: 1, name: "市场" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "前往组织 Agent" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "light-market-empty");

  // 6. 未绑定 Agent 对话：P0-1 复验「绑定电脑」，P0-4 无空挂载保存提示
  await page.goto("/o/o1/chat/c1");
  await expect(page.getByRole("button", { name: "绑定电脑" })).toBeVisible();
  await expect(page.getByText("正在保存到本机…")).toHaveCount(0);
  await expectWindowFits(page);
  await snap(page, "light-chat-unbound");
});

test("OPE-24 dark desktop: tasks list, agents, and inbox", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApp(page, { locale: "zh-CN", theme: "dark" });

  await page.goto("/o/o1/spaces/s1/tasks");
  await page.getByRole("button", { name: "布局" }).click();
  await page
    .getByRole("menu", { name: "布局" })
    .getByRole("menuitemradio", { name: "列表" })
    .click();
  await expect(page.getByText("OPENFOX-1234")).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "dark-space-tasks-list");

  await page.goto("/o/o1/agents");
  await expect(page.getByText("未绑定电脑")).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "dark-agents");

  await page.goto("/o/o1/inbox");
  await expect(
    page.getByRole("heading", { level: 1, name: "收件箱" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "dark-inbox");
});

test("OPE-24 narrow viewports (<700px & 960x640 wide sidebar): zero vertical wrap & zero overflow", async ({
  page,
}) => {
  await mockApp(page, { locale: "zh-CN", theme: "light" });

  // <700px 窄屏检查对话顶栏与任务工作区
  await page.setViewportSize({ width: 680, height: 800 });
  await page.goto("/o/o1/chat/c1");
  const settingsBtn = page.getByRole("button", { name: "设置" });
  await expect(settingsBtn).toBeVisible();
  const btnBox = await settingsBtn.boundingBox();
  expect(btnBox).not.toBeNull();
  // 单行按钮或图标按钮高度不超过 34px，绝不出现双行竖排
  expect(btnBox!.height).toBeLessThanOrEqual(34);
  const statusBadge = page.getByText(/工作中/);
  const statusBox = await statusBadge.boundingBox();
  expect(statusBox!.height).toBeLessThanOrEqual(32);
  // 对话顶栏必须保持单行 44px，绝不因 flex-wrap 折行溢出遮挡正文
  const chatHeader = page.locator("main header").first();
  expect(
    await chatHeader.evaluate((el) => el.scrollHeight),
  ).toBeLessThanOrEqual(46);
  await expectWindowFits(page);
  await snap(page, "narrow-680-chat-header");

  await page.goto("/o/o1/spaces/s1/tasks");
  await expect(
    page.getByRole("button", { name: "空间默认", exact: true }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "narrow-680-space-tasks");

  // 960x640 + 480px 最宽侧栏
  await page.setViewportSize({ width: 960, height: 640 });
  await page.goto("/o/o1/chat/c1");
  const handle = page.locator(
    '[role="separator"][aria-controls="org-sidebar-panel"]',
  );
  await handle.press("End");
  await expect(page.locator("#org-sidebar-panel")).toHaveCSS("width", "480px");
  const wideSidebarBtnBox = await page
    .getByRole("button", { name: "设置" })
    .boundingBox();
  expect(wideSidebarBtnBox!.height).toBeLessThanOrEqual(34);
  await expectWindowFits(page);
  await snap(page, "narrow-960-wide-sidebar-chat");
});

test("OPE-24 en-US narrow desktop (960x640): i18n parity and zero overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await mockApp(page, { locale: "en-US", theme: "light" });

  await page.goto("/o/o1/agents");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Organization agents and crews",
    }),
  ).toBeVisible();
  await expect(page.getByText("No computer")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Bind computer" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "en-agents");

  await page.goto("/o/o1/spaces/s1/tasks");
  await expect(
    page.getByRole("button", { name: "Space default", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Personal view", exact: true }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "en-space-tasks");
});

test("OPE-24 UI-02: linked-task AI panel header exposes the full title at 700px and 900px", async ({
  page,
}) => {
  await mockApp(page, { locale: "zh-CN", theme: "light" });
  const fullTitle = `${linkedConversation.agent.name} · ${linkedConversation.title}`;

  for (const width of [700, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/o/o1/tasks/OPENFOX-1234?view=chat&conversationId=c2");
    const panel = page.getByRole("complementary", { name: "AI 面板" });
    await expect(panel).toBeVisible();
    // 标题被 truncate 截断后，悬停提示必须带「名称 · 会话标题」全文
    await expect(
      panel.locator("header").first().getByTitle(fullTitle, { exact: true }),
    ).toBeVisible();
    await expectWindowFits(page);
    await snap(page, `ui02-linked-panel-${width}`);
  }
});

test("OPE-44 长会话标题双向跨过分栏断点时可完整点击全屏视图", async ({
  page,
}) => {
  await mockApp(page);
  await page.goto("/o/o1/tasks/OPENFOX-1234?view=chat&conversationId=c2");
  const panel = page.getByRole("complementary", { name: "AI 面板" });
  const enter = panel.getByRole("button", { name: "分栏视图" });
  const exit = panel.getByRole("button", { name: "全屏视图" });
  const chat = panel.getByRole("tab", { name: /超长会话标题/ });
  const main = page.locator("[data-org-main]");
  await expect(chat).toHaveAttribute("aria-selected", "true");
  const outside = await main.evaluate((el) => innerWidth - el.clientWidth);
  for (const [step, width] of [919, 920, 921, 920, 919, 920, 921].entries()) {
    await page.setViewportSize({ width: outside + width, height: 900 });
    await expect.poll(() => main.evaluate((el) => el.clientWidth)).toBe(width);
    if (width === 919) {
      await expect(chat).toHaveAttribute("aria-selected", "true");
      await expect(enter).toBeHidden();
      await expect(exit).toBeHidden();
      continue;
    }
    if (step === 1) await enter.click();
    await expect(exit).toBeVisible();
    await expectWindowFits(page);
    const rect = (await exit.boundingBox())!;
    const bounds = (await main.boundingBox())!;
    expect(await main.evaluate((el) => el.scrollLeft)).toBe(0);
    expect(rect.x).toBeGreaterThanOrEqual(bounds.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    await page.mouse.click(rect.x + rect.width - 2, rect.y + rect.height / 2);
    await expect(chat).toHaveAttribute("aria-selected", "true");
    await enter.click();
  }
});

test("OPE-44 design system & split layout: light/dark MyTasks, auto-compact task+chat split, and narrow 700px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApp(page, { locale: "zh-CN", theme: "light" });

  // 1. 浅色 1440x900：我的任务单行工具栏 + 侧栏实心主色 + 固定底栏
  await page.goto("/o/o1/my-tasks");
  await expect(page.getByRole("toolbar", { name: "任务工具栏" })).toBeVisible();
  await expect(page.getByText("OPENFOX-1234")).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-light-mytasks-1440x900");

  // 2. 浅色 1440x900：默认顶部「任务 › 会话」全宽切换视图 + 一键切换左右分栏
  await page.goto("/o/o1/tasks/OPENFOX-1234?view=chat&conversationId=c2");
  const aiPanel = page.getByRole("complementary", { name: "AI 面板" });
  await expect(aiPanel).toBeVisible();
  expect(
    await aiPanel
      .locator("header")
      .first()
      .evaluate((el) => el.scrollHeight),
  ).toBeLessThanOrEqual(46);
  await expect(
    aiPanel.getByRole("tablist", { name: "切换任务与会话" }),
  ).toBeVisible();
  await expect(aiPanel.getByRole("button", { name: "分栏视图" })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-light-task-chat-tabs-1440x900");

  // 2b. 点击顶部任务页签：切回全宽任务详情并保留完整属性右栏
  await aiPanel.getByRole("tab", { name: /OPENFOX-1234/ }).click();
  await expect(page.getByRole("complementary", { name: "属性" })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-light-task-tabs-taskview-1440x900");

  // 2c. 点击「分栏视图」：进入左右分栏，自动收起属性右栏为顶部紧凑胶囊 + 底栏紧凑上下文环
  await page.getByRole("button", { name: "分栏视图" }).click();
  await expect(aiPanel).toBeVisible();
  expect(
    await aiPanel
      .locator("header")
      .first()
      .evaluate((el) => el.scrollHeight),
  ).toBeLessThanOrEqual(46);
  await expect(aiPanel.getByRole("button", { name: "全屏视图" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "属性" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("group", { name: "属性" })).toBeVisible();
  await expect(page.locator('[data-context-usage="compact"]')).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-light-task-chat-split-1440x900");

  // 2d. 点击「全屏视图」：收起分栏回到顶部页签模式
  await aiPanel.getByRole("button", { name: "全屏视图" }).click();
  await expect(
    aiPanel.getByRole("tablist", { name: "切换任务与会话" }),
  ).toBeVisible();
  await expectWindowFits(page);

  // 3. 窄屏 700x800：零横向溢出
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/o/o1/my-tasks");
  await expect(page.getByRole("toolbar", { name: "任务工具栏" })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-narrow-700x800");

  // 4. 深色 1440x900：我的任务单行工具栏与侧栏主按钮对比度
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApp(page, { locale: "zh-CN", theme: "dark" });
  await page.goto("/o/o1/my-tasks");
  await expect(page.getByRole("toolbar", { name: "任务工具栏" })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-dark-mytasks-1440x900");
});

test("OPE-44 full-repo sweep: iterations, projects, triage, trash, space settings, integrations, and computers", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApp(page, { locale: "zh-CN", theme: "light" });

  // 1. 迭代列表（PageHeader + 轻描边卡片）
  await page.goto("/o/o1/spaces/s1/iterations");
  await expect(page.getByText("迭代 12 · UI 体验收口")).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-light-iterations-1440x900");

  // 2. 专项列表
  await page.goto("/o/o1/spaces/s1/projects");
  await expect(page.getByText("设计系统与全站观感收口")).toBeVisible();
  await expectWindowFits(page);

  // 3. 分拣台（PageHeader + 空态）
  await page.goto("/o/o1/spaces/s1/triage");
  await expect(
    page.getByRole("heading", { level: 1, name: "分拣台" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-light-triage-1440x900");

  // 4. 视图 / 自动化 / 技能 / 回收站（PageHeader + EmptyState）
  for (const route of [
    "/o/o1/spaces/s1/views",
    "/o/o1/spaces/s1/automations",
    "/o/o1/spaces/s1/skills",
    "/o/o1/spaces/s1/trash",
  ]) {
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectWindowFits(page);
  }

  // 5. 空间设置页（SettingsCard 扁平轻描边）
  await page.goto("/o/o1/settings/spaces/s1/general");
  await expect(
    page.getByRole("heading", { level: 2, name: "通用" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-light-space-settings-1440x900");

  // 6. 组织集成与电脑管理
  await page.goto("/o/o1/settings/integrations");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-light-integrations-1440x900");

  await page.goto("/o/o1/settings/computers");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectWindowFits(page);

  // 7. 深色模式复验迭代与空间设置
  await mockApp(page, { locale: "zh-CN", theme: "dark" });
  await page.goto("/o/o1/spaces/s1/iterations");
  await expect(page.getByText("迭代 12 · UI 体验收口")).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-dark-iterations-1440x900");

  await page.goto("/o/o1/settings/spaces/s1/general");
  await expect(
    page.getByRole("heading", { level: 2, name: "通用" }),
  ).toBeVisible();
  await expectWindowFits(page);
  await snap(page, "ope44-sweep-dark-space-settings-1440x900");
});

test("O44-07: 任务会话顶部页签快速切换后立即输入草稿归属目标会话且发送刷新隔离", async ({
  page,
}) => {
  await mockApp(page, { locale: "zh-CN", theme: "light" });
  const convA = {
    ...linkedConversation,
    id: "cA",
    title: "会话A",
    run: null,
    status: "IDLE",
  };
  const convB = {
    ...linkedConversation,
    id: "cB",
    title: "会话B",
    run: null,
    status: "IDLE",
  };
  const stored: Record<string, Array<Record<string, unknown>>> = {
    cA: [],
    cB: [],
  };
  let postCount = 0;

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();
    if (pathname === `${org}/conversations` && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          conversations: [convA, convB],
          next_cursor: null,
        }),
      });
      return;
    }
    if (pathname === `${org}/conversations/cA` && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(convA),
      });
      return;
    }
    if (pathname === `${org}/conversations/cB` && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(convB),
      });
      return;
    }
    const msgMatch =
      /^\/api\/v1\/organizations\/o1\/conversations\/(cA|cB)\/messages$/.exec(
        pathname,
      );
    if (msgMatch) {
      const cid = msgMatch[1]!;
      if (method === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ messages: stored[cid], next_cursor: 0 }),
        });
        return;
      }
      if (method === "POST") {
        postCount += 1;
        const payload = route.request().postDataJSON() as { body: string };
        const msg = {
          id: `m-${cid}-${stored[cid]!.length + 1}`,
          conversation_id: cid,
          seq: stored[cid]!.length + 1,
          author_kind: "USER",
          author_id: "u1",
          kind: "TEXT",
          body: payload.body,
          created_at: "2026-12-07T10:00:00Z",
        };
        stored[cid]!.push(msg);
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify(msg),
        });
        return;
      }
    }
    await route.fallback();
  });

  await page.goto("/o/o1/tasks/OPENFOX-1234?view=chat&conversationId=cA");
  const aside = page.getByRole("complementary", { name: "AI 面板" });
  const tabA = aside.getByRole("tab", { name: /会话A/ });
  const tabB = aside.getByRole("tab", { name: /会话B/ });
  const box = aside.getByRole("textbox", { name: "输入消息" });
  const send = aside.getByRole("button", { name: "发送" });
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await expect(tabB).toBeVisible();
  await expect(box).toBeEnabled();

  // 1. 立即输入：A→B（B 首次未缓存）
  await tabB.click();
  await box.fill("立即草稿 A→B");
  await page.waitForTimeout(450);
  await expect(tabB).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("立即草稿 A→B");
  await tabA.click();
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("");

  // 2. 立即输入：A→B（已缓存）与 B→A
  await tabB.click();
  await box.fill("立即草稿 A→B 二次");
  await page.waitForTimeout(450);
  await expect(box).toHaveValue("立即草稿 A→B 二次");
  await tabA.click();
  await box.fill("立即草稿 B→A");
  await page.waitForTimeout(450);
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("立即草稿 B→A");
  await tabB.click();
  await expect(tabB).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("立即草稿 A→B 二次");
  expect(postCount).toBe(0);

  // 3. 对照：等目标选中后再输入（A→B 与 B→A）
  await box.fill("");
  await tabA.click();
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await box.fill("");
  await tabB.click();
  await expect(tabB).toHaveAttribute("aria-selected", "true");
  await box.fill("等选中草稿 A→B");
  await tabA.click();
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("");
  await box.fill("等选中草稿 B→A");
  await tabB.click();
  await expect(tabB).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("等选中草稿 A→B");
  expect(postCount).toBe(0);

  // 4. 回归发送与刷新
  await box.fill("正式留言 B");
  await send.click();
  await expect.poll(() => postCount).toBe(1);
  await expect(aside.getByText("正式留言 B")).toBeVisible();
  await tabA.click();
  await expect(tabA).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("等选中草稿 B→A");
  await box.fill("正式留言 A");
  await send.click();
  await expect.poll(() => postCount).toBe(2);
  await expect(aside.getByText("正式留言 A")).toBeVisible();

  await page.reload();
  await expect(aside.getByText("正式留言 A")).toBeVisible();
  await expect(aside.getByText("正式留言 B")).toHaveCount(0);
  await tabB.click();
  await expect(aside.getByText("正式留言 B")).toBeVisible();
  await expect(aside.getByText("正式留言 A")).toHaveCount(0);
});
