# 2026-12-03 OPE-44：设计语言与组件库收口及全站观感优化

## 背景

对比 OpenFox 与 HiFox 的 7 张参考截图并全仓审计 `packages/ui` 与全应用业务页面后，定位到 OpenFox 整体观感偏重、偏硬的根因包括：设计语言底座（图标线宽 `2.5/2.25` 过粗、描边与 `--shadow-card` 1px 外环三重叠加、浅色主字色死黑 `#09090b` 与密集控件默认 `14px`、高饱和头像/紧急方块、侧栏底栏被滚动容器裁切）以及组件库缺失容器级标准组件（`PageHeader`、`Card`、`Chip`、`EmptyState`），叠加看板双层顶栏、任务+AI 分栏未自动折叠右栏、对话顶部暴露调试态 Token 条，以及大量业务页散写旧顶栏与重边框阴影卡片。

## 主要改动

1. **设计语言与 Token 收口**（`docs/ui-design-language.md`、`packages/ui/src/tokens.css`）：
   - 优化系统原生无衬线字体栈顺序，浅色表面底色阶梯提亮（`surface-app #f4f4f6`、`surface-sidebar #f8f8fa`），主字色柔化为深炭 `#18181b`，柔化描边令牌。
   - 去除 `--shadow-card` 内建 1px 外环实现描边与投影分离，新增浅/深色 `--shadow-drawer` 克制侧阴影。
2. **`packages/ui` 组件库升级与补齐**：
   - 升级 `Icon`（线宽收敛为 `1.85 / 1.75 / 1.6`）、`Button`、`IconButton`（新增 `variant="primary"`）、`TextInput`、`Textarea`、`Select`、`Table`、`Menu`、`SearchMenu`、`Badge`、`Avatar`（柔化 8 色板并新增 `subtle` 低饱和动态流模式）、`Drawer`、`PromptInput`、`Message`。
   - 新增并导出 4 个高频容器/页面标准组件：`PageHeader`（支持 `wrap` / `flush` / `compact`，避免纯拼接 `cn()` 下 Tailwind v4 类名层叠冲突）、`Card`、`Chip`、`EmptyState`，配齐组件单测 `packages/ui/src/components/convergence.test.tsx`。
3. **外壳与四大高频核心视图精修**：
   - **外壳与侧栏**：`OrgLayout.tsx` 拆出固定底栏修复全站左下角「进阶指引」裁切并弱化顶栏折叠按钮；`CreateTaskProvider.tsx` 侧栏 `+` 改为 `IconButton variant="primary"`；`ConversationItem.tsx` 重排为左侧 16px 头像 + 右侧淡彩状态胶囊；`SpaceTaskNav.tsx` 子级改为干净左竖引导线纯文字缩进。
   - **「我的任务」与看板**：`MyTasksPage.tsx` 合并为单行极简工具栏（保留 `sr-only` `<h1>`）并接入 `Chip` 空间筛选；`TaskWorkspace.tsx` 将 4 布局切换收敛为单图标菜单并统一工具栏 28px 按钮高度；`board/Card.tsx` 轻量化卡片微排版；`PriorityIcon.tsx` 重绘柔和告警紧急图标。
   - **任务详情与可折叠分屏**：`TaskPage.tsx` 升级为参考 Codex 的顶部单行「任务 › 会话」页签切换栏（默认全宽展示，点击顶部任务/会话页签秒切且保留完整属性右栏，`+` 可直接复用 `NewTaskConversation` 发起任务新会话），宽屏（≥920px）支持右上角一键切换「分栏视图 ↔ 全屏视图」并持久化至 `localKeys.taskAiPanelLayout`（`openfox:task-ai-panel-layout`）；仅在左右分栏时通过 `TaskDetailView` 的 `forceCompact` 自动折叠 300px 属性右栏消除四栏挤压（不影响抽屉与分拣台）；柔化类型胶囊与 22px 标题；`WideProperties.tsx` / `TaskConversations.tsx` 消除右栏与时间线“框套框”；`Timeline.tsx` 改用 `Avatar subtle`；`NarrowDetail.tsx` 收紧至 24px 轻胶囊。
   - **对话面板**：`ContextUsage.tsx` 新增 `compact` 模式并移入 `Composer` 底栏右侧紧凑环形指示器（悬停保留完整 Token、缓存命中率与上下文占比）；移除 `AgentTurn.tsx` 冗余 `[Agent]` 边框徽章。
4. **全仓剩余页面与组件彻底收口（106 个 `packages/app/src` 文件）**：
   - 将全仓剩余业务页顶栏 `<header>`（含 `AutomationDetailPage`、`InboxPage`、`IterationDetailPage`、`IterationsPage`、`ProjectDetailPage`、`TrashPage`、`SpaceTasksPage`、`TaskPage`、`TriagePage`、`ViewEditorPage`、`ViewPage`、`DocsPage`、`AssistantPage`、`ConversationHeader`、`DirectChat` 等）统一迁入 `PageHeader`。
   - 将全仓剩余静态 `rounded-xl border border-line-default` / `shadow-card` 卡片与虚线拖放区（覆盖设置体系 `SettingsCard`、外部集成、导入导出、电脑管理、个人设置、新手引导、命令面板、公开快照、技能导入、空间设置、任务批量操作与统计等模块）统一收敛为 `<Card>` 或 `rounded-[10px] border-line-subtle bg-surface-card`；仅保留合理浮层、抽屉、看板列、分段激活态、行内提及与拖拽态投影。

## 验证

- `pnpm lint`：通过（退出码 0，Prettier + ESLint + 7 个工作区项目与 `tests/frontend` 类型检查）。
- `pnpm exec vitest run packages/i18n packages/ui packages/app`：238/238 测试文件、2,408/2,408 用例全部通过（含新增顶部任务/会话页签切换、多会话切换、新建会话、分栏/全屏切换持久化与宽右栏恢复单测）。
- `pnpm build`：通过（退出码 0）。
- `OPENFOX_WEB_PORT=4245 OPE24_CAPTURE_DIR=.hifox-task/evidence pnpm exec playwright test tests/frontend/e2e/ope24-ui-optimization.spec.ts`（模拟 API）：7/7 用例全过，浅/深色 1440×900 与窄屏 680/700/900/960px 多页截图（含默认顶部「任务 › 会话」全宽对话视图、全宽任务视图、左右分栏视图、我的任务、收件箱、迭代、分拣台、空间设置、外部应用集成）逐张目视核验无阻断项。

## 追加验收 · 左右栏同色

侧栏与主内容区共用 surface-card，覆盖工作台导航、文档目录、窄屏抽屉；主题预览同步。四套固定色板均已通过桌面与抽屉的背景色比对。50 项相关单测和 11 项 Playwright 用例（模拟 API）、pnpm lint 及 pnpm build 均通过。

## 返修 O44-01、O44-08 · 长标题分栏

主面板从 919px 扩到 920px 时，会话列可用宽度仅 359px。运行状态计时、工作区入口和退出按钮同时占用固定宽度，标题缩至零仍会溢出。分栏顶栏现按会话列宽收紧间距，将窄列的状态徽标显示为图标，悬停提示和读屏文本保留完整状态及计时。「全屏视图」保留文字和完整点击区域。

使用上轮 c2 模拟数据，在 Chromium 浅色、深色（DPR 1）和 macOS Electron 浅色（DPR 2）双向经过 919、920、921px。919px 自动回到当前会话页签。920/921px 时两端均无横向溢出，退出按钮右端距主面板右缘 8px，点击按钮右缘可退出。另核对刷新恢复分栏、任务／会话切换以及收件箱前进后退。代码检查、生产构建、505 项相关单测和 12 项浏览器回归通过。O44-07 真实后端流程缺测试账号，保留环境阻塞。
