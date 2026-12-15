import { summary } from "../../../packages/app/src/conversations/messageFixtures";
import { expect, test } from "@playwright/test";
import { mockProfile } from "./fixtures/agentProfile";
import type { OrganizationBot } from "../../../packages/api/src";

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
  grant_count: 0,
  has_space_grant: false,
  updated_at: "2026-12-03T00:00:00Z",
};

test.beforeEach(async ({ page }) => {
  await mockProfile(page);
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
  await expect(main.getByRole("tab")).toHaveCount(2);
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
