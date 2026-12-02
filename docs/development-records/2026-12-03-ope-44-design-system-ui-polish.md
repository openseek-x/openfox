# 2026-12-03 OPE-44：设计语言与组件库收口及核心视图观感优化

## 背景

对比 OpenFox 与 HiFox 的 7 张参考截图并全仓审计 `packages/ui` 与 60+ 业务页面后，定位到 OpenFox 整体观感偏重、偏硬的根因包括：设计语言底座（图标线宽 `2.5/2.25` 过粗、描边与 `--shadow-card` 1px 外环三重叠加、浅色主字色死黑 `#09090b` 与密集控件默认 `14px`、高饱和头像/紧急方块、侧栏底栏被滚动容器裁切）以及组件库缺失容器级标准组件（`PageHeader`、`Card`、`Chip`、`EmptyState`），叠加看板双层顶栏、任务+AI 分栏未自动折叠右栏、对话顶部暴露调试态 Token 条等结构问题。

## 主要改动

1. **设计语言与 Token 收口**（`docs/ui-design-language.md`、`packages/ui/src/tokens.css`）：
   - 优化系统原生无衬线字体栈顺序，浅色表面底色阶梯提亮（`surface-app #f4f4f6`、`surface-sidebar #f8f8fa`），主字色柔化为深炭 `#18181b`，柔化描边令牌。
   - 去除 `--shadow-card` 内建 1px 外环实现描边与投影分离，新增浅/深色 `--shadow-drawer` 克制侧阴影。
2. **`packages/ui` 组件库升级与补齐**：
   - 升级 `Icon`（线宽收敛为 `1.85 / 1.75 / 1.6`）、`Button`、`IconButton`（新增 `variant="primary"`）、`TextInput`、`Textarea`、`Select`、`Table`、`Menu`、`SearchMenu`、`Badge`、`Avatar`（柔化 8 色板并新增 `subtle` 低饱和动态流模式）、`Drawer`、`PromptInput`、`Message`。
   - 新增并导出 4 个高频容器/页面标准组件：`PageHeader`、`Card`、`Chip`、`EmptyState`，配齐组件单测 `packages/ui/src/components/convergence.test.tsx`。
3. **外壳与四大高频核心视图精修**：
   - **外壳与侧栏**：`OrgLayout.tsx` 拆出固定底栏修复全站左下角「进阶指引」裁切并弱化顶栏折叠按钮；`CreateTaskProvider.tsx` 侧栏 `+` 改为 `IconButton variant="primary"`；`ConversationItem.tsx` 重排为左侧 16px 头像 + 右侧淡彩状态胶囊；`SpaceTaskNav.tsx` 子级改为干净左竖引导线纯文字缩进。
   - **「我的任务」与看板**：`MyTasksPage.tsx` 合并为单行极简工具栏（保留 `sr-only` `<h1>`）并接入 `Chip` 空间筛选；`TaskWorkspace.tsx` 将 4 布局切换收敛为单图标菜单并统一工具栏 28px 按钮高度；`board/Card.tsx` 轻量化卡片微排版；`PriorityIcon.tsx` 重绘柔和告警紧急图标。
   - **任务详情与分屏**：`TaskDetailView` 新增 `forceCompact`，在 `TaskPage.tsx` 打开 AI 对话分栏时自动折叠 300px 属性右栏消除四栏挤压（不影响抽屉与分拣台）；柔化类型胶囊与 22px 标题；`WideProperties.tsx` / `TaskConversations.tsx` 消除右栏与时间线“框套框”；`Timeline.tsx` 改用 `Avatar subtle`；`NarrowDetail.tsx` 收紧至 24px 轻胶囊。
   - **对话面板**：`ContextUsage.tsx` 新增 `compact` 模式并移入 `Composer` 底栏右侧紧凑环形指示器（悬停保留完整 Token、缓存命中率与上下文占比）；移除 `AgentTurn.tsx` 冗余 `[Agent]` 边框徽章。
4. **代表性二级页迁入标准组件**：将 `MarketPage`、`AutomationsPage`、`SkillsPage`、`ViewsPage`、`ProjectsPage`、`InboxPage` 页头与核心卡片对齐 `PageHeader` / 轻描边范式。

## 验证

- `pnpm lint`：通过（退出码 0）。
- `pnpm exec vitest run packages/ui packages/app/src/shell packages/app/src/my-tasks packages/app/src/tasks packages/app/src/conversations packages/app/src/inbox packages/app/src/market packages/app/src/views packages/app/src/projects packages/app/src/automations packages/app/src/skills`：115 文件、1,110/1,110 用例通过。
- `pnpm build`：通过（退出码 0）。
- `OPENFOX_WEB_PORT=4244 pnpm exec playwright test tests/frontend/e2e/ope24-ui-optimization.spec.ts`（模拟 API）：6/6 用例通过，浅色/深色 1440×900 与窄屏 700×800 截图目视核验无阻断项。
