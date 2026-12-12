import { expect, test, type Locator, type Page } from "@playwright/test";

// 阶段 1 端到端：验证码登录 → 新建任务（指派 carol）→ 看板拖动改状态 → 评论 @carol → carol 的收件箱。
// 只在 tests/frontend/run-live.sh 启动的真实后端上运行（它设置万能验证码与种子账号）。
const org = "00000000-0000-0000-0000-0000000000a1";
const space = "00000000-0000-0000-0000-0000000000aa";
const otherOrg = "00000000-0000-0000-0000-0000000000b1";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱", { exact: true }).pressSequentially(email);
  await page.getByRole("button", { name: "继续" }).click();
  await page.getByLabel("第 1 位").waitFor();
  await page
    .getByLabel("第 1 位")
    .pressSequentially(process.env.OPENFOX_LIVE_OTP_CODE!);
  await page.waitForURL(/\/o\//);
  // 种子组织不是通过首登流程创建的，跳过首登向导
  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify({ step: "done" })),
    `openfox:onboarding:${org}`,
  );
}

test("组织 Bot 模板、自动化及偏好持久化", async ({ page }, info) => {
  test.skip(!process.env.OPENFOX_LIVE_OTP_CODE, "需要临时数据库和本地服务端");
  await login(page, process.env.OPENFOX_LIVE_EMAIL ?? "alice@example.test");
  await page.goto(`/o/${org}/bots?create=1`);
  const form = page.getByRole("dialog");
  await form.getByRole("combobox", { name: "创建模板" }).click();
  await page.getByRole("option", { name: "日报播报" }).click();
  const botName = "验收日报 " + Date.now();
  await form.getByLabel("名称", { exact: true }).fill(botName);
  await expect(
    form.getByRole("switch", { name: "写操作需确认" }),
  ).toBeChecked();
  await form.getByLabel("提示词").fill("整理团队进展");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/bots"),
  );
  await form.getByRole("button", { name: "创建", exact: true }).click();
  expect((await created).status()).toBe(201);
  await page.getByRole("tab", { name: "自动化", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: /日报播报/ }),
  ).not.toBeChecked();
  await page.getByRole("tab", { name: "设置", exact: true }).click();
  const language = page.getByRole("combobox", { name: "回复语言" });
  await language.click();
  await page.getByRole("option", { name: "英文" }).click();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/memory"),
  );
  await page.getByRole("button", { name: "保存", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(language).toHaveText("英文");
  await page.screenshot({
    path: info.outputPath("bot-live-preferences.png"),
    scale: "css",
  });
  await page.getByRole("tab", { name: /空间授权/ }).click();
  const grant = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/space-grants/" + space),
  );
  await page
    .getByRole("combobox", { name: "A private space 的权限" })
    .selectOption("write");
  expect((await grant).ok()).toBe(true);
  await page.goto(`/o/${org}/spaces/${space}/tasks`);
  await page
    .getByRole("heading", { name: "任务", exact: true, level: 1 })
    .waitFor();
  await page.keyboard.press("c");
  const taskForm = page.getByRole("dialog");
  await taskForm.getByRole("textbox", { name: "标题" }).fill("Bot 召唤验收");
  const taskResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/tasks"),
  );
  await taskForm.getByRole("button", { name: "创 建" }).click();
  const task = await (await taskResponse).json();
  await page.goto(`/o/${org}/tasks/${task.display_id}`);
  await page
    .getByRole("button", { name: "召唤 Agent", exact: true })
    .first()
    .click();
  await page
    .getByRole("menuitem", { name: "选择 Agent 或 Bot 新开对话" })
    .click();
  const summoned = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/summon"),
  );
  await page.getByRole("menuitem", { name: botName, exact: true }).click();
  const chatResponse = await summoned;
  expect(chatResponse.status()).toBe(201);
  const chat = await chatResponse.json();
  expect(chat.task_id).toBe(task.id);
  await expect(page).toHaveURL(new RegExp("/chats/" + chat.id + "$"));
  await expect(page.getByRole("main")).toContainText(
    "请协助处理任务 " + task.display_id,
  );
  await page.screenshot({
    path: info.outputPath("bot-live-summoned.png"),
    scale: "css",
  });
});

test("验证码登录、建任务、看板拖动、评论 @、收件箱与租户隔离", async ({
  page,
  browser,
}) => {
  test.skip(
    !process.env.OPENFOX_LIVE_OTP_CODE,
    "Run tests/frontend/run-live.sh against a disposable test database",
  );
  const title = `Live task ${Date.now()}`;
  await login(page, process.env.OPENFOX_LIVE_EMAIL ?? "alice@example.test");

  // 新建任务：快捷键 C，指派给 carol，优先级高
  await page.goto(`/o/${org}/spaces/${space}/tasks`);
  await expect(
    page.getByRole("heading", { name: "任务", exact: true, level: 1 }),
  ).toBeVisible();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "标题" }).pressSequentially(title);
  await dialog.getByRole("button", { name: /^处理人/ }).click();
  await page.keyboard.type("carol");
  await page.getByRole("option", { name: /carol@example\.test/ }).click();
  await dialog.getByRole("button", { name: /^优先级/ }).click();
  await page.getByRole("option", { name: "高" }).click();
  const created = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/tasks"),
  );
  await dialog.getByRole("button", { name: "创 建" }).click();
  expect((await created).status()).toBe(201);

  // 在本次创建的任务类型内验证看板拖动。
  const typeTab = page.getByRole("tab", {
    name: "WP11 task type",
    exact: true,
  });
  if (await typeTab.isVisible()) await typeTab.click();
  // 从原状态的卡片拖到目标列正文，列标题位于拖放区域之外。
  const card = page
    .getByRole("region", { name: /^Ready for work / })
    .getByRole("button", { name: new RegExp(title) });
  await expect(card).toBeVisible();
  const target = page
    .getByRole("region", { name: /^Building / })
    .locator("header + div");
  await target.scrollIntoViewIfNeeded();
  const from = (await card.boundingBox())!;
  const moved = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/tasks/"),
  );
  await page.mouse.move(from.x + from.width / 2, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + 30, {
    steps: 5,
  });
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 20,
  });
  await page.mouse.up();
  const patch = await moved;
  expect(patch.status()).toBe(200);
  expect(patch.request().postDataJSON()).toMatchObject({
    status_id: "00000000-0000-0000-0000-000000000113",
  });
  await page.reload();
  await expect(
    page.getByRole("region", { name: /^Building [1-9]\d*$/ }).getByText(title),
  ).toBeVisible();

  // 详情抽屉：评论并 @carol
  await page
    .getByRole("button", { name: new RegExp(title) })
    .first()
    .click();
  const drawer = page.getByRole("dialog");
  const box = drawer.getByRole("textbox", { name: "评论..." });
  await box.click();
  await box.pressSequentially("请看一下 @car");
  await page.getByRole("option", { name: /carol@example\.test/ }).click();
  await box.pressSequentially("谢谢");
  const commented = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/comments"),
  );
  await drawer.getByRole("button", { name: "发送评论" }).click();
  const comment = await commented;
  expect(comment.status()).toBe(201);
  expect(comment.request().postDataJSON()).toMatchObject({
    body: "请看一下 @[carol@example.test](openfox://mention/user/00000000-0000-0000-0000-0000000000c3) 谢谢",
    mentions: [{ user_id: "00000000-0000-0000-0000-0000000000c3" }],
  });
  await expect(
    drawer.getByText("请看一下 @carol@example.test 谢谢"),
  ).toBeVisible();

  // 跨租户：界面不进入别的组织；直接请求别的组织的接口返回 404
  await page.goto(`/o/${otherOrg}/spaces/${space}/tasks`);
  await page.waitForURL(new RegExp(`/o/${org}`));
  const denied = await page.request.get(
    `/api/v1/organizations/${otherOrg}/spaces/${space}/tasks`,
  );
  expect(denied.status()).toBe(404);

  // carol 的收件箱：@ 归「重要」，点开进入任务详情
  const context = await browser.newContext();
  const carol = await context.newPage();
  await login(carol, "carol@example.test");
  await carol.goto(`/o/${org}/inbox`);
  const row = carol.getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("@了你");
  await carol.getByRole("radio", { name: /^重要/ }).click();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: new RegExp(title) }).click();
  await expect(carol).toHaveURL(/\?task=/);
  await expect(carol.getByRole("dialog")).toContainText(title);
  await context.close();
});

test("桌面验收空间可开启分拣，创建时可以保留或改选默认状态", async ({
  page,
}) => {
  test.skip(
    !process.env.OPENFOX_LIVE_OTP_CODE,
    "Requires a disposable fixture database",
  );
  await login(page, "alice@example.test");
  await page.goto(`/o/${org}/settings/spaces/${space}/triage`);
  const toggle = page.getByRole("switch", { name: "启用分拣台" });
  await toggle.click();
  await expect(toggle).toBeChecked();

  let queuedID = "";
  for (const changeStatus of [false, true]) {
    await page.goto(`/o/${org}/spaces/${space}/triage`);
    await page
      .getByRole("button", { name: "创建待分拣任务", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const chip = dialog.getByRole("button", { name: "状态: 待分拣" });
    await expect(chip).toBeVisible();
    if (changeStatus) {
      await chip.click();
      await page.getByRole("option", { name: "Building", exact: true }).click();
    }
    await dialog
      .getByRole("textbox", { name: "标题" })
      .fill(`Triage default ${Date.now()}`);
    const created = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/tasks"),
    );
    await dialog.getByRole("button", { name: /^创\s*建$/ }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const task = await response.json();
    if (changeStatus) {
      expect(task.status_name).toBe("Building");
      expect(task.triage ?? null).toBeNull();
    } else {
      expect(task).toMatchObject({
        status_category: "TRIAGE",
        triage: { source: "member" },
      });
      queuedID = task.id;
    }
  }
  await page.goto(`/o/${org}/settings/spaces/${space}/triage`);
  await toggle.click();
  await page.getByRole("button", { name: "继续" }).click();
  await expect(toggle).not.toBeChecked();
  const after = await page.request.get(
    `/api/v1/organizations/${org}/spaces/${space}/tasks/${queuedID}`,
  );
  expect(await after.json()).toMatchObject({
    status_category: "BACKLOG",
    status_name: "待规划",
  });
});

test("分拣台从表单提交接受、拒绝、重复，待处理数更新且决定可重新读取", async ({
  page,
}) => {
  test.skip(
    !process.env.OPENFOX_LIVE_OTP_CODE,
    "Requires a disposable fixture database",
  );
  await login(page, "alice@example.test");
  const url = `/o/${org}/spaces/${space}/triage`;
  await page.goto(`/o/${org}/settings/spaces/${space}/triage`);
  const enabled = page.getByRole("switch", { name: "启用分拣台" });
  await expect(enabled).toBeVisible();
  if (!(await enabled.isChecked())) await enabled.click();
  await expect(enabled).toBeChecked();
  let target = { id: "", display_id: "" };
  for (const [action, label] of [
    ["accept", "接受"],
    ["decline", "拒绝"],
    ["duplicate", "标记重复"],
  ] as const) {
    await page.goto(url);
    await page
      .getByRole("button", { name: "创建待分拣任务", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const title = `决定验收 ${action} ${Date.now()}`;
    await dialog.getByRole("textbox", { name: "标题" }).fill(title);
    const created = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/tasks"),
    );
    await dialog.getByRole("button", { name: /^创\s*建$/ }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const task = await response.json();
    await page.goto(url + "?task=" + task.display_id);
    await page.getByRole("button", { name: label, exact: true }).click();
    const decided = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/triage/" + action),
    );
    if (action === "duplicate") {
      const search = dialog.getByRole("combobox");
      // 上一次打开过的目标在刷新后的「最近」中仍可选。
      await expect(
        dialog
          .getByRole("option")
          .filter({ hasText: target.display_id.toUpperCase() }),
      ).toBeVisible();
      await search.fill(target.display_id);
      await expect(dialog.getByRole("option")).toHaveCount(1);
      await expect(dialog.getByRole("option")).toContainText(
        target.display_id.toUpperCase(),
      );
      await search.press("Enter");
    } else {
      await dialog.getByRole("textbox", { name: "评论" }).fill("分拣验收");
      if (action === "decline")
        await dialog.getByRole("switch", { name: "订阅更新" }).click();
      else
        await expect(
          dialog.getByRole("button", { name: "状态: 待规划" }),
        ).toBeVisible();
      await dialog.getByRole("button", { name: label, exact: true }).click();
    }
    expect((await decided).status()).toBe(200);
    await expect(dialog).not.toBeVisible();
    await expect(page.getByLabel("0 个待分拣任务")).toBeVisible();
    await expect(
      page.getByRole("button", { name: new RegExp(title) }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: label, exact: true }),
    ).toHaveCount(0);
    await page.goto(url);
    await expect(
      page.getByRole("heading", { name: "暂无待分拣任务" }),
    ).toBeVisible();
    const persisted = await page.request.get(
      `/api/v1/organizations/${org}/spaces/${space}/tasks/${task.id}`,
    );
    expect(persisted.status()).toBe(200);
    const result = await persisted.json();
    expect(result.triage ?? null).toBeNull();
    expect(result.status_category).toBe(
      { accept: "BACKLOG", decline: "CANCELLED", duplicate: "DUPLICATE" }[
        action
      ],
    );
    if (action === "accept") target = task;
    if (action === "duplicate") expect(result.duplicate_of.id).toBe(target.id);
  }
});

test("浏览器拒绝保存创建方式时仍能打开和切换新建任务", async ({
  page,
}, testInfo) => {
  test.skip(!process.env.OPENFOX_LIVE_OTP_CODE, "需要隔离数据库与登录验证码");
  await login(page, process.env.OPENFOX_LIVE_EMAIL ?? "alice@example.test");
  await page.addInitScript((key) => {
    const read = Storage.prototype.getItem;
    const write = Storage.prototype.setItem;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException("存储不可用", "SecurityError");
      return read.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("存储不可用", "SecurityError");
      return write.call(this, name, value);
    };
  }, `openfox:task-create-mode:${org}`);
  await page.goto(`/o/${org}/spaces/${space}/tasks`);
  await expect(
    page.getByRole("heading", { name: "任务", exact: true, level: 1 }),
  ).toBeVisible();
  await page.keyboard.press("c");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "切换到智能体" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "通过智能体创建" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("task-create-storage.png"),
  });
  await page.getByRole("button", { name: "切换到手动" }).click();
  const dialog = page.getByRole("dialog");
  const title = `受限存储下创建的任务 ${Date.now()}`;
  await dialog.getByRole("textbox", { name: "标题" }).fill(title);
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/tasks"),
    ),
    dialog.getByRole("button", { name: /^创\s*建$/ }).click(),
  ]);
  expect(created.status()).toBe(201);
  await page.reload();
  await expect(
    page.getByRole("button", { name: new RegExp(title) }).first(),
  ).toBeVisible();
});

async function expectTitleBesideType(chip: Locator, title: Locator) {
  await expect(title).toBeVisible();
  await expect(chip).toBeVisible();
  // 居中弹窗可能随属性加载而整体移动，在同一次布局中比较两者。
  const layout = await chip.or(title).evaluateAll(([label, field]) => {
    if (!(
      label instanceof HTMLButtonElement && field instanceof HTMLTextAreaElement
    ))
      throw new Error("标题行应依次包含类型按钮和标题文本框");
    const chipBox = label.getBoundingClientRect();
    const titleBox = field.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(field).lineHeight);
    return {
      gap: titleBox.left - chipBox.right,
      centerOffset: Math.abs(
        chipBox.top + chipBox.height / 2 - titleBox.top - lineHeight / 2,
      ),
      titleWidth: titleBox.width,
    };
  });
  expect(layout.gap).toBeGreaterThanOrEqual(0);
  expect(layout.centerOffset).toBeLessThanOrEqual(1);
  expect(layout.titleWidth).toBeGreaterThan(0);
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
}

async function measureWrappedTitle(title: Locator) {
  return title.evaluate((node: HTMLTextAreaElement | HTMLInputElement) => {
    const box = node.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(node).lineHeight);
    const lines = Math.round(node.clientHeight / lineHeight);
    const x = box.x + box.width / 2;
    // 同时检查上下边缘和每行中心，吸顶工具条可能只遮住中间一行。
    const samples = [
      box.top + 1,
      ...Array.from(
        { length: lines },
        (_, i) => box.top + (i + 0.5) * lineHeight,
      ),
      box.bottom - 1,
    ];
    return {
      lines,
      fullyVisible: samples.every(
        (y) => document.elementFromPoint(x, y) === node,
      ),
      scrollLeft: node.scrollLeft,
      scrollTop: node.scrollTop,
      widthOverflow: node.scrollWidth - node.clientWidth,
      heightOverflow: node.scrollHeight - node.clientHeight,
      caretAtEnd:
        node.selectionStart === node.value.length &&
        node.selectionEnd === node.value.length,
      bodyScrollTop: node.closest(".overflow-y-auto")?.scrollTop,
    };
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`任务标题行支持创建、编辑与窄抽屉 ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(!process.env.OPENFOX_LIVE_OTP_CODE, "需要独立的端到端测试数据库");
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await login(page, "alice@example.test");
    const board = `/o/${org}/spaces/${space}/tasks`;
    await page.goto(board);
    await expect(
      page.getByRole("heading", { name: "任务", exact: true, level: 1 }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog");
    const editor = dialog.getByRole("textbox", { name: "标题", exact: true });
    const type = dialog.getByRole("button", { name: /^任务类型: .+/ });
    await expect(editor).toBeFocused();
    await expectTitleBesideType(type, editor);
    await expect(dialog.getByRole("textbox")).toHaveCount(2);
    await page.screenshot({
      path: testInfo.outputPath("create.png"),
      scale: "css",
    });
    const title = "查看英伟达最新动态";
    await editor.fill(title);
    let createRequests = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/tasks")) createRequests++;
    });
    const submitted = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/tasks"),
    );
    await editor.press(theme === "light" ? "Control+Enter" : "Meta+Enter");
    const created = await submitted;
    expect(created.status()).toBe(201);
    expect(created.request().postDataJSON().title).toBe(title);
    expect(created.request().postDataJSON()).not.toHaveProperty("acceptance");
    const task = await created.json();
    await page.goto(board + "?task=" + task.display_id);
    const drawer = page.getByRole("dialog");
    const detailTitle = drawer.getByRole("textbox", { name: "任务标题" });
    const chip = drawer.getByRole("button", { name: /^修改任务类型:/ });
    await expect(detailTitle).toHaveValue(title);
    await expectTitleBesideType(chip, detailTitle);
    await chip.hover();
    await expect(chip).toHaveCSS("box-shadow", "none");
    await page.screenshot({
      path: testInfo.outputPath("detail.png"),
      scale: "css",
    });
    await chip.press("Enter");
    await expect(
      page.getByRole("menuitemradio", { checked: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chip).toBeFocused();
    await expect(chip).toHaveCSS("box-shadow", "none");
    await expect(chip).toHaveCSS("text-decoration-line", "underline");
    const longTitle = "查看英伟达最新动态并整理本周研发进度";
    await detailTitle.fill(longTitle);
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" &&
        r.url().endsWith("/tasks/" + task.id),
    );
    await detailTitle.press("Enter");
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(detailTitle).toHaveValue(longTitle);
    await drawer.getByRole("button", { name: "展开", exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "任务标题" })).toHaveValue(
      longTitle,
    );

    await page.setViewportSize({ width: 328, height: 800 });
    await page.goto(board + "?view=list");
    await expect(
      page.getByRole("heading", { name: "任务", exact: true, level: 1 }),
    ).toBeVisible();
    await page.keyboard.press("c");
    await expect(dialog).toHaveCSS("width", "280px");
    await expect(editor).toBeFocused();
    await editor.fill(longTitle);
    await editor.press("End");
    // 空间详情返回后，专项属性会撑开窄弹窗的最后一行。
    await expect(dialog.getByRole("button", { name: /^专项:/ })).toBeVisible();
    await expectTitleBesideType(type, editor);
    await expectNoHorizontalOverflow(page);
    await expect(
      dialog.getByRole("button", { name: "关闭", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    const expected = {
      fullyVisible: true,
      caretAtEnd: true,
      scrollLeft: 0,
      scrollTop: 0,
      widthOverflow: 0,
      heightOverflow: 0,
      bodyScrollTop: 0,
    };
    const createLayout = await measureWrappedTitle(editor);
    expect(createLayout.lines).toBeGreaterThanOrEqual(2);
    expect(createLayout).toMatchObject(expected);
    await page.screenshot({
      path: testInfo.outputPath("create-narrow.png"),
      scale: "css",
      caret: "initial",
    });
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByRole("button", { name: "放弃", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(createRequests).toBe(1);

    // 详情抽屉在窄视口两侧各留 9px，298px 视口对应 280px 抽屉。
    await page.setViewportSize({ width: 298, height: 800 });
    await page
      .getByRole("button", {
        name: new RegExp("^" + task.display_id + " ", "i"),
      })
      .press("Enter");
    for (const focus of ["mouse", "tab"] as const) {
      await expect(drawer).toHaveCSS("width", "280px");
      await expect(detailTitle).toHaveValue(longTitle);
      if (focus === "mouse") {
        const box = (await detailTitle.boundingBox())!;
        await detailTitle.click({
          position: { x: box.width - 6, y: box.height - 10 },
        });
      } else {
        await chip.press("Tab");
      }
      await expect(detailTitle).toBeFocused();
      await page.keyboard.press("End");
      await expectTitleBesideType(chip, detailTitle);
      await expectNoHorizontalOverflow(page);
      await expect(
        drawer.getByRole("button", { name: "关闭", exact: true }),
      ).toBeInViewport({ ratio: 1 });
      const detailLayout = await measureWrappedTitle(detailTitle);
      expect(detailLayout.lines).toBeGreaterThanOrEqual(2);
      expect(detailLayout).toMatchObject(expected);
      await page.screenshot({
        path: testInfo.outputPath(`detail-narrow-${focus}.png`),
        scale: "css",
        caret: "initial",
      });
      if (focus === "mouse") await page.reload();
    }
  });
}
