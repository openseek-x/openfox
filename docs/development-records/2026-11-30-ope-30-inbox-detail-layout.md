# OPE-30 开发记录：优化收件箱任务详情布局与右侧信息栏常驻

- **日期**：2026-11-30
- **任务**：`OPE-30`（`aa84a176-6059-4750-9cec-e3e2c7112bac`）
- **分支**：`feat/ope-30-inbox-detail-layout`（合并最新 `origin/develop` 基线）

## 背景与目标

1. 在收件箱打开任务详情抽屉时，此前 `<TaskDetailDrawer>` 未显式传入 `width`，回退到基础 `<Drawer>` 默认值 `min(860px, calc(100vw - 378px))`。在 `1728px` / `1440px` 等桌面视口下抽屉被锁死在 `860px`，中间收件箱列表留白过大而详情正文偏窄；在 `1024px` 视口下甚至跌破 `720px` 退化为窄布局。
2. 此前 OPE-17 引入了任务详情右侧属性栏的展开/收起切换按钮及本地偏好 `openfox:task-properties-collapsed`，本次按产品需求改为右侧信息栏（召唤 Agent、Agent 会话状态、属性、专项、Token 用量）常驻展开，移除手动收起能力。

## 核心改动

1. **`packages/app/src/tasks/detail/TaskDetailDrawer.tsx`**：
   - 新增并导出 `TASK_DETAIL_DRAWER_WIDTH = "min(calc(100vw - 18px), clamp(720px, calc(50vw + 220px), 1200px))"`，在 `TaskDetailDrawer` 中显式传给 `<Drawer>`（不修改 `<Drawer>` 默认宽度，避免影响电脑详情等其他抽屉）。
   - 移除 `usePropertiesCollapsed()`、`collapsed` 状态、右侧信息栏顶部的「收起属性侧栏」按钮与正文区顶部的「展开属性侧栏」按钮，使宽布局下右侧信息栏常驻展开。
   - 保留 `< 720px` 容器自动响应式窄布局回退，保证任务全页并排 AI 面板与极窄窗口不挤压溢出。
2. **`packages/app/src/storage.ts`**：
   - 清理不再使用的 `localKeys.taskPropertiesCollapsed`。
3. **`packages/i18n/src/messages/zh-CN.ts` / `en-US.ts`**：
   - 同步移除不再使用的 `tasks.detail.collapseProperties` 与 `tasks.detail.expandProperties`。
4. **测试覆盖**：
   - 更新 `packages/app/src/tasks/duplicate17.test.tsx`，验证右侧属性栏常驻展开、不存在展开/收起按钮、旧本地缓存残留不生效，以及收件箱与空间任务页抽屉宽度一致。
   - 新增 `tests/frontend/e2e/ope30-inbox-detail-layout.spec.ts`，验证浅色（`1728px` / `1440px`）、深色（`1728px`）、`1024px` 临界宽度与 `640px` 极窄屏的真实渲染尺寸、常驻信息栏、无根级横向溢出与键盘 `Esc` 关闭。

## 验证摘要

- **组件与单元测试**：`pnpm exec vitest run packages/app/src/tasks/duplicate17.test.tsx packages/app/src/tasks/narrowDetail9g.test.tsx packages/app/src/tasks/taskPage.test.tsx packages/app/src/inbox/inbox.test.tsx packages/app/src/triage/triage.test.tsx packages/ui/src/components/dialog.test.tsx` — 6 个文件 94/94 项通过。
- **格式与类型检查**：`pnpm lint`（prettier + eslint + 全仓 typecheck + `tests/frontend/tsconfig.json`）通过。
- **生产构建**：`pnpm build` 通过。
- **真实浏览器 Playwright E2E（模拟 API）**：
  - `tests/frontend/e2e/ope30-inbox-detail-layout.spec.ts` 3/3 项通过（零 `pageerror`），实测 `1728×1084` 抽屉宽约 `1084px`（右栏 `300px` 常驻）、`1440×900` 抽屉宽约 `940px`、`1024×768` 抽屉宽约 `732px` 保持右栏常驻、`640×800` 自动回退窄布局且 `Esc` 可关闭。
  - 全量既有 Playwright 非 live 用例（含 `ope24-ui-optimization.spec.ts`）85/85 通过。
- **视觉验收**：对比附件 1/2 参考图与浅色（`1728×1084`、`1440×900`）、深色（`1728×1084`）、窄屏（`1024×768`、`640×800`）真实浏览器截图（DPR 1，CSS 像素归一化），字体、布局间距、深浅 token、图标资产、文案五项均通过，未解决 P0/P1/P2 为 0。

### WEB-01 返修

任务详情抽屉的宽度下限覆盖原面板的响应式宽度。浏览器使用模拟接口打开收件箱任务，在 1200px 和 1238px 视口分别验证到 822px 和 860px，并覆盖 1196px、1280px 两端。按产品确认，640px 视口隐藏任务级 Token 总用量。专项 Playwright 3/3 通过，pnpm check 通过。
