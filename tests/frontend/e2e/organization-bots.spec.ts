import { summary } from "../../../packages/app/src/conversations/messageFixtures";
import { expect, test, type Page } from "@playwright/test";
import { detail, mockProfile } from "./fixtures/agentProfile";
import type {
  BotAutomation,
  BotMemory,
  OrganizationBot,
} from "../../../packages/api/src";

const weekly: OrganizationBot = {
  id: "weekly",
  name: "研发周报",
  avatar: "",
  description: "汇总进展",
  instructions: "本周里程碑",
  owner_id: "u1",
  status: "active",
  runtime: "",
  ask_policy: "all",
  write_confirm: true,
  grant_count: 0,
  has_space_grant: false,
  updated_at: "2026-12-03T00:00:00Z",
};

test.beforeEach(async ({ page }) => {
  await mockProfile(page);
  await page.route("**/bots/weekly/automations", (route) =>
    route.fulfill({ json: { automations: [] } }),
  );
  await page.route("**/bots/weekly/confirmations", (route) =>
    route.fulfill({ json: { confirmations: [] } }),
  );
  await page.route("**/bots/settings", (route) =>
    route.fulfill({ json: { enabled: true, can_manage: false } }),
  );
  await page.route(/\/api\/v1\/organizations\/o1\/bots(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { bots: [weekly] } }),
  );
});

test("390px 目录可按使命搜索并清除，普通成员沿卡片进入主页", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/bots/weekly/chats", (route) =>
    route.fulfill({ json: { chats: [] } }),
  );
  await page.route("**/bots/weekly/runs", (route) =>
    route.fulfill({ json: { runs: [] } }),
  );
  await page.goto("/o/o1/bots");
  const main = page.getByRole("main");
  const search = main.getByRole("textbox", { name: "搜索 Bots" });
  await search.fill("无匹配项");
  await expect(main.getByText("没有匹配的 Bots")).toBeVisible();
  await main.getByRole("button", { name: "清除搜索" }).click();
  await search.fill("里程碑");
  await main.getByRole("link", { name: weekly.name, exact: true }).click();
  await expect(
    main.getByRole("heading", { name: "基本配置与权限范围" }),
  ).toBeVisible();
  await expect(main.getByRole("tab", { name: "自动化" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("受限成员只能看到 403 BOT_FORBIDDEN 明确给出的联系人", async ({
  page,
}) => {
  for (const scenario of [
    {
      id: "limited",
      status: 403,
      code: "BOT_FORBIDDEN",
      owner: "青禾",
      expected: "你没有使用此 Bot 的权限，请联系负责人 青禾。",
    },
    {
      id: "missing",
      status: 404,
      code: "NOT_FOUND",
      owner: "保密",
      expected: "你没有使用此 Bot 的权限，请联系负责人。",
    },
    {
      id: "anonymous",
      status: 403,
      code: "BOT_FORBIDDEN",
      owner: "",
      expected: "你没有使用此 Bot 的权限，请联系负责人。",
    },
  ]) {
    await page.route(
      "**/api/v1/organizations/o1/bots/" + scenario.id,
      (route) =>
        route.fulfill({
          status: scenario.status,
          json: {
            error: {
              code: scenario.code,
              message: "internal",
              details: { owner_name: scenario.owner },
            },
          },
        }),
    );
    await page.goto("/o/o1/bots/" + scenario.id);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      scenario.expected,
    );
  }
});

test("空间提及按身份分组，键盘可选零授权 Bot", async ({ page }) => {
  await page.route(
    "**/api/v1/organizations/o1/conversations/c1",
    async (route) => {
      await route.fulfill({
        json: summary("c1", { visibility: "SHARED", space_id: "s1" }),
      });
    },
  );
  await page.goto("/o/o1/chat/c1");
  const composer = page.getByRole("main").locator("textarea").last();
  await composer.fill("@");
  const menu = page.getByRole("listbox"),
    bots = menu.getByRole("group", { name: "Bots（组织级）" });
  await expect(
    bots.getByRole("option", { name: weekly.name }),
  ).toHaveAccessibleDescription("未授权此空间");
  await expect(
    menu.getByRole("group", { name: "当前空间 Agents" }),
  ).toBeVisible();
  await expect(menu.getByRole("group", { name: "成员" })).toBeVisible();
  await composer.press("Enter");
  await expect(composer).toHaveValue("@研发周报 ");
});

const home = "/o/o1/bots/weekly";
async function choose(page: Page, label: string, value: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function admin(page: Page) {
  await page.route(/\/organizations\/o1\/members(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        members: [
          {
            user_id: "u1",
            email: "test@example.test",
            full_name: "测试管理员",
            status: "ACTIVE",
            role: "ADMIN",
          },
        ],
      },
    }),
  );
  await page.route("**/bots/settings", (route) =>
    route.fulfill({ json: { enabled: true, can_manage: true } }),
  );
}
test("任务召唤标示缺失授权，成功后打开返回的 Bot 会话", async ({
  page,
}, info) => {
  const associated = {
    id: "task-chat",
    task_id: "task-1",
    title: "OPEN-1",
    main: false,
    updated_at: weekly.updated_at,
  };
  let body: unknown;
  await page.route("**/bots?space_id=s1&usable=true", (route) =>
    route.fulfill({
      json: {
        bots: [
          { ...weekly, has_space_grant: true },
          { ...weekly, id: "locked", name: "知识问答" },
        ],
      },
    }),
  );
  await page.route("**/bots/weekly/tasks/task-1/summon", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: associated });
  });
  await page.route("**/bots/weekly/chats", (route) =>
    route.fulfill({ json: { chats: [associated] } }),
  );
  await page.route("**/chats/task-chat/messages?**", (route) =>
    route.fulfill({ json: { messages: [] } }),
  );
  await page.goto(detail);
  await page
    .getByRole("button", { name: "召唤 Agent", exact: true })
    .first()
    .click();
  await page
    .getByRole("menuitem", { name: "选择 Agent 或 Bot 新开对话" })
    .click();
  await expect(
    page.getByRole("menuitem", { name: /知识问答.*联系管理员/ }),
  ).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("bot-summon.png"),
    scale: "css",
  });
  await page.getByRole("menuitem", { name: weekly.name }).press("Enter");
  await expect(page).toHaveURL(/weekly\/chats\/task-chat$/);
  expect(body).toEqual({ space_id: "s1" });
});

for (const [theme, width] of [
  ["light", 1440],
  ["dark", 1440],
  ["light", 390],
] as const) {
  test(`需要你 · ${theme} · ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.route("**/me/preferences", (route) =>
      route.fulfill({
        json: {
          locale: "zh-CN",
          theme,
          density: "comfortable",
          command_shortcuts: {},
        },
      }),
    );
    let pending = true;
    const votes: boolean[] = [];
    const confirm = theme === "light";
    await page.route("**/bots/weekly/chats", (route) =>
      route.fulfill({ json: { chats: [] } }),
    );
    await page.route("**/bots/weekly/runs", (route) =>
      route.fulfill({ json: { runs: [] } }),
    );
    await page.route("**/bots/weekly/confirmations", (route) =>
      route.fulfill({
        json: {
          confirmations: pending
            ? [
                {
                  id: "c1",
                  run_id: "r1",
                  kind: "task.comment",
                  task_id: "OPEN-1",
                  space_id: "s1",
                  state: "pending",
                  payload: { body: "请在发布前复核本周里程碑。" },
                },
              ]
            : [],
        },
      }),
    );
    await page.route("**/confirmations/c1", async (route) => {
      votes.push(route.request().postDataJSON().confirm);
      pending = false;
      await route.fulfill({
        json: { state: confirm ? "confirmed" : "rejected", result_id: "" },
      });
    });
    await page.goto(home);
    const card = page
      .getByRole("article")
      .filter({ hasText: "请在发布前复核本周里程碑。" });
    await expect(card).toContainText("测试空间");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
    await page.screenshot({
      path: info.outputPath(`bot-${theme}-${width}.png`),
      scale: "css",
    });
    await card
      .getByRole("button", { name: confirm ? "确认" : "拒绝" })
      .dblclick();
    await expect(page.getByText("暂时没有需要你处理的事项")).toBeVisible();
    expect(votes).toEqual([confirm]);
  });
}

test("管理员编辑和清空偏好，保存写前确认", async ({ page }) => {
  await admin(page);
  let memory: BotMemory = { 回复语言: "中文" };
  let cleared = false,
    updated: unknown;
  await page.route("**/bots/weekly/memory", (route) => {
    if (route.request().method() === "PUT")
      memory = route.request().postDataJSON();
    if (route.request().method() === "DELETE") {
      memory = {};
      cleared = true;
    }
    return route.fulfill({ json: memory });
  });
  await page.route("**/api/v1/organizations/o1/bots/weekly", (route) => {
    updated = route.request().postDataJSON();
    return route.fulfill({ json: {} });
  });
  await page.goto(home + "?tab=settings");
  await choose(page, "回复语言", "英文");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => memory).toEqual({ 回复语言: "英文" });
  await page.getByRole("button", { name: "清空偏好" }).click();
  await expect.poll(() => cleared).toBe(true);
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("switch", { name: "写操作需确认" }).click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => updated).toMatchObject({ write_confirm: false });
});

test("三套模板可预填、修改及取消，推荐规则保持暂停", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await admin(page);
  const names = ["组织助手", "知识问答", "日报播报"];
  const rule: BotAutomation = {
    title: "每日提醒",
    prompt: "汇总待办",
    kind: "schedule",
    enabled: false,
    result_target: "main",
    config: {
      schedule: { frequency: "daily", timezone: "UTC", time: "17:00" },
    },
  };
  await page.route("**/bots/templates", (route) =>
    route.fulfill({
      json: {
        templates: names.map((name) => ({
          name,
          instructions: name + "使命",
          recommended_automation: rule,
        })),
      },
    }),
  );
  const creates: unknown[] = [];
  await page.route(/\/api\/v1\/organizations\/o1\/bots$/, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    creates.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: "weekly" } });
  });
  await page.goto("/o/o1/bots?create=1");
  for (const name of names) {
    await choose(page, "创建模板", name);
    await expect(page.getByLabel("使命 / 指令")).toHaveValue(name + "使命");
  }
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  expect(creates).toEqual([]);
  await page.goto("/o/o1/bots?create=1");
  await choose(page, "创建模板", "日报播报");
  await page.getByLabel("名称", { exact: true }).fill("产品日报");
  await page.getByLabel("提示词", { exact: true }).fill("整理当日产品进展");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.screenshot({
    path: info.outputPath("bot-template-390.png"),
    scale: "css",
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "创建", exact: true })
    .click();
  await expect
    .poll(() => creates)
    .toEqual([
      expect.objectContaining({
        name: "产品日报",
        write_confirm: true,
        recommended_automation: { ...rule, prompt: "整理当日产品进展" },
      }),
    ]);
});

test("四类触发、三种投递、暂停恢复及一次性运行记录", async ({ page }) => {
  const rules: BotAutomation[] = [];
  await page.route("**/bots/weekly/automations", (route) => {
    if (route.request().method() === "POST") {
      const id = String(rules.length + 1);
      rules.push({ ...route.request().postDataJSON(), id });
      return route.fulfill({ json: { id } });
    }
    return route.fulfill({ json: { automations: rules } });
  });
  await page.route("**/bots/weekly/chats", (route) =>
    route.fulfill({
      json: {
        chats: [
          {
            id: "dest",
            title: "产品周报对话",
            main: false,
            updated_at: weekly.updated_at,
          },
        ],
      },
    }),
  );
  await page.route("**/automations/2", (route) => {
    rules[1]!.enabled = route.request().postDataJSON().enabled;
    return route.fulfill({ json: {} });
  });
  await page.route("**/automations/2/runs", (route) =>
    route.fulfill({
      json: {
        runs: [
          {
            id: "r2",
            trigger_kind: "once",
            trigger_title: "一次性提醒已执行",
            status: "completed",
            created_at: weekly.updated_at,
            conversation_id: "dest",
          },
        ],
      },
    }),
  );
  await page.goto(home + "?tab=automations");
  const expected = [
    ["schedule", "定时运行", "主对话", "main"],
    ["once", "一次性提醒", "新建对话", "new"],
    ["task_status", "任务状态变更", "指定对话", "conversation"],
    ["comment", "任务有新的评论", "主对话", "main"],
  ] as const;
  for (const [kind, label, destination, target] of expected) {
    await page.getByRole("button", { name: "新建自动化" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("标题", { exact: true }).fill(label);
    await dialog.getByLabel("提示词").fill("整理进展");
    await choose(page, "触发方式", label);
    if (kind === "once") {
      await expect(
        dialog.getByRole("button", { name: "创建自动化" }),
      ).toBeDisabled();
      await dialog.getByLabel("截止时间（本地时间）").fill("2099-12-01T09:00");
    }
    if (kind === "task_status") {
      await choose(page, "限定空间", "测试空间");
      await dialog.getByRole("checkbox").first().check();
    }
    if (kind === "comment") await dialog.getByLabel("评论关键字").fill("发布");
    await choose(page, "结果投递到", destination);
    if (target === "conversation")
      await choose(page, "指定对话", "产品周报对话");
    await dialog.getByRole("button", { name: "创建自动化" }).click();
    await expect(dialog).toHaveCount(0);
    expect(rules.at(-1)).toMatchObject({
      kind,
      result_target: target,
      prompt: "整理进展",
      enabled: true,
    });
  }
  expect(rules[0]!.config.schedule?.frequency).toBe("daily");
  expect(rules[1]!.deadline).toMatch(/^2099-12-/);
  expect(rules[2]).toMatchObject({
    space_id: "s1",
    conversation_id: "dest",
    config: { status_ids: [expect.any(String)] },
  });
  expect(rules[3]!.config).toEqual({ contains: "发布" });
  expect(rules[3]!.space_id).toBeUndefined();
  const row = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "一次性提醒" }) });
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).not.toBeChecked();
  await row.getByRole("switch").click();
  await expect(row.getByRole("switch")).toBeChecked();
  await row.getByRole("button", { name: "运行记录" }).click();
  await expect(page.getByRole("dialog")).toContainText("一次性提醒已执行");
});

test("从空间自动化选择 Bot 并保留标题、提示词及已授权空间", async ({
  page,
}) => {
  await page.route("**/api/v1/organizations/o1/spaces/s1", (route) =>
    route.fulfill({
      json: {
        id: "s1",
        name: "测试空间",
        prefix: "OPEN",
        visibility: "shared",
        status: "active",
        features: {},
        my_role: "ADMIN",
        can_manage: true,
        version: 1,
      },
    }),
  );
  await page.route(
    "**/api/v1/organizations/o1/spaces/s1/automations",
    (route) => route.fulfill({ json: { automations: [] } }),
  );
  await page.route("**/bots?space_id=s1&usable=true", (route) =>
    route.fulfill({ json: { bots: [{ ...weekly, has_space_grant: true }] } }),
  );
  let saved: unknown;
  await page.route("**/bots/weekly/automations", (route) => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { id: "rule-1" } });
    }
    return route.fulfill({ json: { automations: [] } });
  });
  await page.goto("/o/o1/spaces/s1/automations");
  await page.getByRole("button", { name: "新建自动化" }).click();
  await page.getByPlaceholder("例如：每天整理待办").fill("任务提醒");
  await page.getByPlaceholder("告诉 Agent 要做什么").fill("请整理进展");
  await page.getByRole("button", { name: "选择 Agent 或小队" }).click();
  await page.getByRole("option", { name: weekly.name }).click();
  await page.getByRole("button", { name: "创建自动化", exact: true }).click();
  await expect(page).toHaveURL(/weekly\?tab=automations$/);
  expect(saved).toMatchObject({
    title: "任务提醒",
    prompt: "请整理进展",
    space_id: "s1",
    kind: "schedule",
  });
});
