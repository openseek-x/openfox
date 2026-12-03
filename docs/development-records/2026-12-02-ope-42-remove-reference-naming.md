# OPE-42 清理仓库中的参考产品名称

- 任务：OPE-42
- 分支：`feat/ope-42-remove-reference-naming`（本地 master 快进到 origin/develop `2a67d39` 后切出）
- 日期：2026-12-02

## 1. 任务与方案

开发早期，许多注释、文档、测试名和图标别名写了参考产品的名字（例如「参照 / 对齐 ×××」、`×××-*` 图标、`OPENFOX_×××_*_E2E`）。本任务要求仓库里不再出现这个名字，文件内容和文件名都包括在内。

已确认的决策（1A 2A 3A 4A）：

1. ~~历史迁移照改：7 个迁移只改注释，000105 改文件名。~~ 已在第 9 节撤回：已发布的历史迁移按 `v0.1.22` 逐字节保留，不改文件名，也不需要执行修复 SQL（见第 6 节）。
2. 市场导入的来源默认值改为 `import`。
3. 文档保留原意，改成中性说法（「参考产品」、直接描述行为）。迁移 README 的小节标题只保留条目编号。
4. 删除没有任何引用的迁移重编号映射表 JSON。

非目标：不改写 Git 历史，不处理其他分支、worktree 和未跟踪文件。

## 2. 实施与验证

| 改动 | 结果 |
|---|---|
| 图标 | 删除 56 个带名字前缀的别名，27 个在用的改为通用键；新增 11 个通用键：ban、circle-stop、clipboard-check、file-down、file-input、file-plus、hand、library、list-restart、scan-eye、square-pen。每个通用键指向的 lucide 图形与原别名相同，界面上看不出变化。另外删除了 4 个只被已删除别名引用的 lucide 原始图形：circle-play、list-tree、panels-top-left、triangle-right |
| 测试 | 42 个 e2e 用例和 7 个 SQL 夹具去掉前缀；2 个 Go 测试文件和 4 个测试函数改名；环境变量改为 `OPENFOX_<X>_E2E`，例如 `OPENFOX_BATCH6_E2E` |
| 市场导入 | `ImportOptions.Source` 的默认值从旧名改为 `import`；CLI 不再显式传入 Source；契约描述同步修改，并执行 `pnpm gen:api` |
| 注释与文档 | 约 150 行改为直接描述行为或使用中性说法 |
| 迁移 | 第 9 节已撤回：000021、024、033、034、043、044、087 及 000105（原名 `000105_hifox_reasoning_and_git_defaults.sql`）与 `v0.1.22` 逐字节一致 |

验收：`git grep -Iic 'hi.\?fox'` 与 `git ls-files | grep -ic 'hi.\?fox'` 的结果都是 0，与改动前的 306 行、53 个文件名相比已清零。第 9 节撤回迁移改动后，例外是已发布迁移本身：7 个迁移文件共 9 行注释、000105 的文件名，以及迁移 README 中引用该文件名的 2 行（本记录除外）。

| 命令 | 结果 |
|---|---|
| `make check` 中的 fmt、test、vet、check-contracts | 通过（manifest valid: 176 files） |
| `LC_ALL=en_US.UTF-8 python3 tests/integration/run_all.py` | 通过，全部包 fail=0；stage3 共 458 项通过，包括改名后的 `TestThemeResetAcrossSessions`、`TestTaskTypeIcon`、`TestEstimationZero*` 和 `TestMarket*` |
| `pnpm lint`（prettier、eslint、typecheck） | 通过 |
| `pnpm test` | 248 个文件、2453 项全部通过 |
| `pnpm build` | 通过 |
| `pnpm exec playwright test --list` | 64 个文件、158 个用例，改名后的用例都能加载 |
| 一次性 PostgreSQL 上验证修复 SQL | 先用旧迁移建库，新代码执行 apply 时报 checksum mismatch；执行修复 SQL 后 apply 通过（applied=0）；重复执行结果不变；篡改一行 checksum 后再执行，报错并回滚 |

## 3. 问题与处理

- 直接执行 `make check` 时，集成测试中的 PostgreSQL 启动失败，报错 `postmaster became multithreaded during startup`，原因是本机 shell 没有设置 LC_ALL。改为显式设置 `LC_ALL=en_US.UTF-8` 后重跑通过。这是环境问题，与本次改动无关。
- 环境变量和文件名变短后，prettier 要求重新折行 9 个文件。已对这 9 个文件执行格式化。

## 4. 偏差与决策

- 分支先从本地 master 切出，再快进到 origin/develop。原因是 PR 的目标是 develop，而 develop 上新增了 38 行需要清理的内容。
- 修复 SQL 按迁移编号和 checksum 匹配，不依赖旧文件名，因此本仓库内不会再出现旧名字。

## 5. 配置变更

- e2e 开关环境变量改名（只影响需要手动开启的浏览器用例）：`OPENFOX_<旧前缀>_<X>_E2E` → `OPENFOX_<X>_E2E`。仓库内没有任何脚本设置这些变量。如果本机或 CI 外部设置过旧名，需要同步改名。
- 市场导入默认来源：`market_catalog.source` 的新写入值为 `import`。测试服务器上已有的记录不改，下次导入时会被覆盖。前端不显示这个字段。

## 6. SQL 与迁移

无新增迁移、无 SQL 语句改动，**不需要执行任何修复 SQL**。

本分支最初改过 7 个迁移的注释和 000105 的文件名，并为已部署数据库准备了一段 `schema_migrations` 修复 SQL。第 9 节已把这 8 个文件恢复为 `v0.1.22` 的原名和原内容，已部署数据库的台账（176 条）无需任何改动即可通过 `ValidateHistory`，那段修复 SQL 作废，**不得执行**。

## 7. 剩余风险与后续

- 仍在进行中的分支如果引用了旧的图标别名、e2e 文件名或环境变量，基于本次改动合并时会编译失败或产生冲突，需要按第 2 节的对应关系改名。
- 改成中性说法后，素材来源审查文档和开发记录中删除了原有的外部链接，追溯来源时需要依赖任务记录。
- Git 历史和远端其他分支中仍有旧名字，不在本次范围内。

## 8. 返修（测试退回 W01–W04）

- 退回依据：Web 验收报告（任务评论 84236405）。被测提交 1748c43，外观对照基线 2a67d39。
- 本轮范围：W01–W04 图标外观；W06 五条失败的归因与复跑；A02 交付缺口补列。D01/D02 的 macOS 安装包补验仍由测试侧执行，本轮未做。

### 8.1 根因与修复

根因：删除 56 个别名时，基线自绘的机器人别名（圆角浅填充、天线向右折、两条竖眼线）被改成通用键 `bot`（lucide 方脸、天线向左折、两侧短横），与「界面不应有变化」不符。其余别名原本就指向 lucide 图形，没有变化。

修复：

- `packages/ui/src/icons/data.ts` 新增通用键 `robot-head`，图形定义与基线逐字相同（用脚本逐字比对，结果一致）。
- `AgentAvatar.tsx` 的默认头像和头像选择器默认按钮、`assistantActions.ts` 的 `create_agent` 三处改用 `robot-head`。
- 小助手「创建 Agent」按钮、发送后和刷新后的消息徽标都读 `assistantActions`，随之恢复。
- 头像选择器写入的值仍是 `bot`：`readAvatar` 会把图标类头像统一规整为该值，渲染也不读取它，所以已存数据不受影响。
- 空状态等处的 `bot` 等价于基线指向的 lucide 图形，保持不变。
- 新增回归用例（`packages/app/src/icons/icons.test.tsx`），断言默认头像、选择器默认按钮使用圆角浅填充机器人，并断言 `create_agent` 的图标键。

### 8.2 W01–W04 同状态对照

| 用例 | 位置 | 基线 | 提测版（被退回） | 本次修复后 |
|---|---|---|---|---|
| W01 | Agent 目录默认头像 | 圆角浅填充机器人 | 方脸加两侧短横 | 恢复为基线图形 |
| W02 | 头像选择器默认按钮与顶部预览 | 同上 | 同上 | 恢复为基线图形 |
| W03 | 小助手「创建 Agent」按钮 | 同上 | 同上 | 恢复为基线图形 |
| W04 | 发送后、刷新后的消息徽标 | 同上 | 同上 | 恢复为基线图形 |

说明：以上「修复后」依据是图形定义逐字一致、单测断言和 prettier、eslint、类型检查通过，没有重新做浏览器截图的像素对比，需要测试侧复测确认。

### 8.3 W06 五条失败归因与复跑

复跑方式：在一次性 PostgreSQL 16.15 上，基线（旧文件名、旧开关）和提测版（新文件名、新开关）各跑这五个用例文件，单 worker、零重试。临时服务把按邮箱的每日验证码上限调到 500，否则五个文件连跑会用完额度、停在登录页。结果：两端都是 8 通过、5 失败，失败位置一致。

| 用例 | 失败位置 | 基线 | 提测版 | 归因 |
|---|---|---|---|---|
| W06-07 通知 | 开关数断言 | 实际 52 个，用例写定 51 | 相同 | 用例的数量断言与页面不一致，非改名引入 |
| W06-10 分享 | 等独立「分享这条消息」按钮 | 超时 | 超时 | 基线里分享在「消息操作」菜单内，用例与界面不同步 |
| W06-23 草稿退出 | 点「退出登录」菜单项 | 超时 | 超时 | 基线同样超时，未定位到具体根因，非改名引入 |
| W06-26 分支 | 等独立「从此处分支」按钮 | 超时 | 超时 | 同分享，入口在「消息操作」菜单内 |
| W06-30 Runtime | 等「默认模型」按钮 | 超时 | 超时 | 按报告的代码阅读，链接已展开该分区，用例再点标题会收起 |

结论：这五条在基线上就失败，两端 spec 之间只差 e2e 开关变量名，不是本次改动引入，因此不在本 PR 修改用例逻辑，留作后续单独处理。复跑只覆盖这五个文件的 13 条用例，没有重跑全部 31 条。

### 8.4 A02 交付缺口补列

市场前端调用链：

- `packages/api/src/market.ts#createMarketApi` 的 `market.catalog`
- `packages/app/src/market/queries.ts:24` 的 `useMarketCatalog`
- `packages/app/src/market/MarketBrowser.tsx:62` 和 `packages/app/src/market/MarketSkillDialog.tsx:55` 使用该查询

注释对应的函数或配置项（路径相对 `packages/app/src/`，行号为原盘点基线位置）：

- `agents/settings/AgentSettingsDrawer.tsx:156` 对应 `useMainLeft`
- `computers/ComputersRail.tsx:50` 对应 `HOVER_OPEN_MS` 和 `HOVER_CLOSE_MS`
- `tasks/detail/CommentBox.tsx:208` 对应 `CommentBox` 的 `send`

### 8.5 返修验证

| 命令 | 结果 |
|---|---|
| 图标、头像、小助手相关单测 | 通过（含新增回归用例） |
| 全量 `vitest run` | 248 个文件、2454 项通过 |
| `pnpm lint`（prettier、eslint、typecheck） | 通过 |
| `pnpm build` | 通过 |
| 旧名称内容与路径扫描 | 均为 0 |

本轮没有 Go 代码、配置、SQL 或迁移变更，未重跑 `make check`。

### 8.6 剩余风险

- W01–W04 的浏览器像素对比和 D01/D02 的 macOS 安装包补验需要测试侧执行。
- W06 五条用例与界面的不同步是已有问题，需另开任务修用例。

## 9. 返修：恢复已发布的历史迁移（任务评论 657bd945）

- 退回依据：线上版本 `v0.1.22`，台账 176 条。PR #51（被测 `3958b3e`）只有 168/176 个历史文件按原路径匹配：000021、000024、000033、000034、000043、000044、000087 因注释改动导致 SHA-256 不符，000105 因改名无法按原名校验。
- 修复：用 `git checkout v0.1.22 -- <path>` 恢复上述 7 个文件；把 `000105_reasoning_and_git_defaults.sql` 用 `git mv` 改回 `000105_hifox_reasoning_and_git_defaults.sql`，并从 `v0.1.22` 检出原内容，仓库里只保留原名这一份。迁移 README 中引用 000105 的 2 行（索引链接、发布说明）同步改回原名，避免链接失效。README 其余中性化改动保留。
- 未做：未改任何台账，未执行线上或测试库 SQL。第 6 节的修复 SQL 作废。
- 决策：已发布的迁移是不可变历史，按原文保留；这些文件中残留的参考产品名称作为第 2 节验收的例外。

### 9.1 验证

| 命令 | 结果 |
|---|---|
| 按 `v0.1.22` 全部 176 个 `db/migrations/*.sql` 的原路径，逐个比较 `git show v0.1.22:<path>` 与工作区文件的 SHA-256 | 176/176 匹配，0 不匹配，0 缺失 |
| 同一脚本比较修复提交中的 blob（`git show <修复提交>:<path>`） | 176/176 匹配，结果见任务评论与 PR |
| `ls db/migrations/000105*` | 只有 `000105_hifox_reasoning_and_git_defaults.sql` 一份 |
| `make check-contracts` | `migration manifest valid: 176 files` |
| `go test -count=1 ./internal/platform/migrations/... ./internal/invitations/...` | 通过 |

本轮只改迁移文件、迁移 README 两行和本记录，没有 Go 代码、配置或前端改动，未重跑全量 `make check` 与前端校验。

## 10. 合入最新 develop（OPE-40 已发布 v0.1.23）

- 背景：PR #50（OPE-40）合入 develop 后，develop 为 `b38afce9c069dd7e8b5ba08104e8d65e5def683b`，PR #51 分支停在 `0182eca`，GitHub 显示 `CONFLICTING`。
- 做法：在分支上执行 `git merge --no-ff origin/develop`，没有 rebase，也没有 force push。共同祖先为 `2a67d39`。
- 冲突：只有 `internal/conversations/assistant.go`（1 处）和 `internal/dispatch/finalize.go`（2 处），都是 OPE-42 的注释清理与 OPE-40 的实质改动重叠。处理原则是每处取 develop 一侧，完整保留 OPE-40 的代码，再去掉其中的参考产品名称：
  - `assistant.go`：保留 OPE-40 的高风险确认条与执行结果卡说明，删掉「对齐 … 的」字样。
  - `finalize.go` 第 1 处：保留 OPE-40 新增的服务端操作回执逻辑（`LoadRunActionReceipts`、`BuildExecutedPayloadFromReceipts`、追加 `ACTION_EXECUTED` 摘要卡），指派验收注释删掉「参照 …」。
  - `finalize.go` 第 2 处：`proposalSummary` 的注释取 OPE-40 版本（「高风险确认条消息的正文」）。
- 同口径清理 OPE-40 新带入的旧名称：`internal/daemon/supervisor/cli_env.go` 的 `buildCLISection` 注释，以及 OPE-40 开发记录中的私有证据目录路径。两处都只改注释或文档文字。
- 与 develop 的差异：三个 Go 文件相对 `origin/develop` 只有注释差异。Run 级 CLI、Run 令牌认证、操作回执、助手卡片相关代码与 develop 一致。
- 迁移：`db/migrations/*.sql` 共 178 个文件，按原路径与 `origin/develop` 逐字一致（`git diff origin/develop -- 'db/migrations/*.sql'` 为空），000177、000178 未改动。迁移 README 保留 OPE-42 原有的中性化改动。

### 10.1 验证

| 命令 | 结果 |
|---|---|
| `go build ./...` | 通过 |
| `go vet ./...` | 通过 |
| `make check-contracts` | `migration manifest valid: 178 files` |
| `go test ./internal/conversations/... ./internal/dispatch/... ./internal/daemon/supervisor/... ./internal/identity/... ./internal/api/... ./internal/agents/...` | 全部通过 |
| `go test ./cmd/... ./internal/runtime/...` | 全部通过 |
| `pnpm lint`（prettier、eslint、typecheck） | 通过 |
| `vitest run packages/app/src/conversations packages/app/src/agents packages/ui` | 84 个文件、684 项通过 |
| `pnpm test` | 通过 |
| `pnpm build` | 通过 |
| `git diff --check origin/develop` | 无输出 |
| 旧名称扫描 `git grep -Iic 'hi.\?fox'`、`git ls-files \| grep -i 'hi.\?fox'` | 剩余命中都是第 9 节登记的例外（已发布迁移 7 个文件的注释、000105 文件名、README 中引用它的 2 行）和本记录 |

本轮没有配置、SQL 或迁移变更。需要 PostgreSQL 的集成测试（含 `tests/integration/wp19/ope40_run_cli_test.go`）未在本地运行，以 PR CI 结果为准。
