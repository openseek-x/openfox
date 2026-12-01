# OPE-31：修复 PrepareFailed 诊断详情漏读 `run.reason` 与复制仅剩错误码

2026-11-30，在本地 `master`（`1f4d3db`）切出 `fix/ope-31-run-reason` 分支，于独立 worktree `OPE-31-dev` 完成修复与验证。

## 背景与根因

- 服务端 `dispatch.Store.PrepareFailed` 在启动前失败时将错误明细写入 `openfox.runs.reason`（`RunResponse.reason`），此时既没有 `failed` 事件，也没有 `RunResult`（`GET /runs/{id}/result` 返回 404）。
- 前端 `RunTimelineView`（`packages/app/src/conversations/steps/RunTimeline.tsx`）仅从 `turn.error.detail`、`turn.error.text`、`result.summary` 取错误详情，漏读 `run.reason`，导致展开「诊断详情」为空白，点击「复制错误信息」仅复制到错误码 `WORKTREE_PREP_FAILED`。
- 同步排查发现：
  1. `RunTranscriptDialog`（`packages/app/src/agents/settings/RunTranscriptDialog.tsx`）同样漏读 `run.data.reason`，且无事件的 `PrepareFailed` 运行会被误判为空记录，禁用「复制全部」；
  2. `ModelErrorCard`（`packages/app/src/conversations/steps/cards.tsx`）在无详情文本时展开诊断详情为空白，且复制未对已带错误码前缀的文本去重；
  3. 准备期取消的 `CANCELED` 运行同样在服务端写入 `runs.reason`（如 `canceled before start`），因此必须限定仅在失败态读取 `run.reason`。

## 实现

1. `packages/app/src/conversations/steps/format.ts`：
   - 新增 `isFailedRun(turn, run)`，区分失败态与取消态；
   - 新增 `resolveRunErrorDetail(turn, result, run)`，按 `turn.error.detail` → `turn.error.text` → `result.summary` → 失败态 `run.reason` 顺序返回首条非空文本（忽略纯空白）；
   - 新增 `formatErrorCopyText(failureCode, detail, fallback)`，组合错误码与详情并对已有相同错误码前缀去重。
2. `packages/app/src/conversations/steps/RunTimeline.tsx` 与 `packages/app/src/conversations/steps/index.ts`：
   - 接入 `isFailedRun` 与 `resolveRunErrorDetail`，并导出工具函数供运行记录弹窗复用。
3. `packages/app/src/conversations/steps/cards.tsx`：
   - 归一化 `failureCode` / `detail`；有详情时优先展示详情，无详情但有错误码时兜底展示错误码，消除空白诊断区；复制改用 `formatErrorCopyText`。
4. `packages/app/src/agents/settings/RunTranscriptDialog.tsx`：
   - 接入 `isFailedRun`、`resolveRunErrorDetail`、`formatErrorCopyText`；修正无事件失败运行的 `empty` 判定；「复制全部」输出完整错误码与 `run.reason`，且 `CANCELED` 运行不把取消原因作为错误详情输出。
5. 测试覆盖：
   - `packages/app/src/conversations/steps/steps.test.tsx`：覆盖 `PrepareFailed`（`RunTimelineView` 与 `RunTimeline` 全链路）、空白回退、`CANCELED` 过滤、无详情兜底错误码、复制前缀去重；
   - `packages/app/src/agents/settings/runMetaInfo.test.tsx`：覆盖 `RunTranscriptDialog` 无事件 `PrepareFailed` 展示与「复制全部」、以及 `CANCELED` 过滤；
   - `tests/frontend/e2e/run-error-diagnostics.spec.ts`：覆盖真实 Web 应用（模拟 API）在深色、浅色与 280px 窄屏下的展示、复制剪贴板断言与无横向溢出校验。

## 本机原运行目录异常核实（需后端）

- 本机只读核查 `runs.db` 命中 2026-11-30 15:31 两次 `WORKTREE_PREP_FAILED`（`9c367814-7180-49f1-80e1-70eb4812e787`、`fdbfdcec-0d3e-4f61-bc84-279a3bf57e61`），磁盘可用 611 GiB（33% 已用），目录权限正常。
- 15:31:06 创建的空目录 `repository-cache/291f7e2c89b70db2fdb89e8269af3725fbe937058f5a8ebedb132884d93390ad`（原组织 ID 哈希）证明运行进入 `Workdir.PrepareRepositories`。
- 本机 DNS 将 Git 域名解析至代理 Fake-IP 网段 `198.18.0.0/15`，被 `internal/platform/safehttp/safehttp.go` 拒绝并返回 `ErrPathOutsideAllowed`，而 `internal/daemon/supervisor/supervisor.go` 未单独归类该错误，落入兜底分支报出笼统的 `WORKTREE_PREP_FAILED`（`working directory could not be prepared`）且未记录本地日志。该部分属需后端事项，不在此前端 PR 中修改。

## 验证

2026-11-30 在 worktree 内实测，完整矩阵见 `.hifox-task/verification.md`：

- `pnpm exec vitest run` 相关 2 个文件：63 项全部通过。
- `pnpm lint`：exit=0；`pnpm build`：exit=0。
- E2E `tests/frontend/e2e/run-error-diagnostics.spec.ts`（端口 4373，API 由 `page.route` 模拟）：1 项通过；把 5 个业务源文件还原为 master 后，同一用例失败（找不到 `working directory could not be prepared`），证明该用例能抓到本缺陷。
- 全量 `pnpm test`：2322 项中 2321 通过，1 项失败（`navMemory.test.tsx` 的「切换组织后记录不串」）；带修复复跑 2 次、master 基线复跑 1 次，结果相同，属 master 已有失败，与本任务无关，未修改。
- 截图（模拟 API，DPR=1）：浅色、深色 1280×800，窄屏 280×800；均确认展开诊断详情可见 `run.reason`、出现「已复制错误信息」提示、无横向溢出，280px 下复制按钮未被裁切。

### 验证中的发现

- E2E 首次运行因 spec 的模拟 API 缺少 `contacts` 与 `notification-channels`，`NewChatPopover` 对 `undefined` 调用 `flatMap`，页面进入错误边界。属 spec 数据缺口，已补空数据路由，业务代码未改。

### 未验证项

- 未连接真实后端，也未用真实失败运行复现。
- `RunTranscriptDialog` 仅有组件测试，没有真实页面截图。
- 未做键盘操作录屏与英文界面截图。
- 280px 下输入框模型名被发送按钮遮挡（只露出「g」）、顶栏右侧图标截断：已将 5 个业务源文件还原为 master（`1f4d3db`）后在同样的模拟数据与视口下截图对照，两处现象与带修复版本完全一致，判定为 master 已有问题，与本任务无关，本次不修（对照图 `.hifox-task/evidence/master-narrow-280x800.png`，仅对比这两处布局，该图诊断详情为折叠态）。

## 配置、数据与回退

- 无配置文件、依赖、API 契约、SQL 或数据变更；回退只需还原本次前端提交。
