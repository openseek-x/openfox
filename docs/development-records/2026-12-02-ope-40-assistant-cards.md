# OPE-40 助手对话卡片重构与 Agent 通过 CLI 自主完成操作

- 任务：OPE-40「优化助手对话内容区域的卡片样式，并让 Agent 通过 CLI 自主完成操作」
- 分支：`feat/ope-40-assistant-cards-cli`（基于 `17080e2`），PR 目标 `develop`
- 分工：队长狄仁杰负责后端、迁移、Daemon/Runtime 注入、CLI、契约、联调与 Git；前小端负责对话卡片前端与三态截图

## 1. 任务范围与实施方案

已确认的决策：1A 双层防线、2A 全部 Agent 统一具备 Run 级 CLI、3A 常规操作 CLI 直接执行。实施中用户追加两项决策：一是「不需要弹出选择框」，彻底删除 `create_agent` / `create_task` 内联表单；二是高风险操作采用**方案 A 极简确认条**，卡内不放任何输入框或选择框。

**后端与执行链路**

- **Run 级短令牌**：Start 授予 RUNNING 租约时签发 `ofx_run_` 令牌，库里只存 SHA-256。令牌绑定单次 Run、组织和发起人，发起人权限按最小范围计算。Run 进入终态、被取消或租约过期后，令牌立即失效。
- **服务端护栏** `internal/api/run_guard.go`：
  - 极高危控制面对 Run 令牌一律返回 `403 RUN_TOKEN_FORBIDDEN`，包括个人 PAT、成员与角色、邀请、删除或停用空间、电脑管理、Webhook 密钥；
  - 删除任务、归档 Agent、完成或删除迭代、删除自动化这几项返回 `403 CONFIRMATION_REQUIRED`，必须由用户在确认条上确认；
  - 人类 Session 和 PAT 不受影响。
- **可信回执**：Run 令牌调用写接口成功时，在同一事务内写入 `run_action_receipts`。Run 成功结束后，`finalize` 据此生成 `ACTION_EXECUTED` 结果卡（`actions[]`）。结果卡不依赖模型输出的 JSON，避免出现编造的 ID 或链接。
- **Daemon 注入**：令牌写入权限为 `0600` 的临时文件，路径通过 `OPENFOX_TOKEN_FILE` 传给子进程，同时注入 `OPENFOX_SERVER`、`OPENFOX_ORG`、`OPENFOX_SPACE`，并把 CLI 所在目录加入 `PATH`。令牌纳入日志脱敏，兼容 Codex 进程池复用。Prompt 中注入精简的 CLI 参考，小助手拿到管理类命令，普通 Agent 拿到空间协作类命令。
- **小助手指令**：改为动态读取 `agents.AssistantInstructions()`，存量账号不再被库里的旧指令锁住。
- **确认接口**：`AssistantProposalConfirmRequest` 收口为空对象 `{}`。`ACTION_PROPOSAL` 只用于 5 类高风险确认条，`complete_iteration` 的未完成任务去向由服务端在确认条生成时锁定。

**CLI 化功能清单**（`cmd/openfox`）

- `member list`、`agent targets`
- `agent create|update|archive [--restore]`
- `task create|update` 新增 `--iteration`、`--project`、按名称指定的 `--type`、`--description-file`，另加 `task meta`、`task delete`，默认使用 `OPENFOX_SPACE`
- `iteration list|get|create|update|start|complete|delete|tasks|config`
- `automation list|get|create|update|delete|run|runs`
- `project list|get|create|update`、`crew list|get|create|update`

**前端**（`packages/app/src/conversations`）

- `groupAgentTurns.ts`：同一轮的正文和卡片归并到一个 `AgentTurn`，只显示一个头像。时间与操作栏放在卡片下方，每条消息仍保留 `data-message-id` 和 `data-seq` 锚点。
- `ActionResultCard.tsx`：结果卡做成轻量资源列表，每项占一行，依次是单色图标、编号、名称、一项补充信息，最右侧是「已创建」「已更新」等动作文字。可跳转的行整行可点；删除项不带链接，名称加删除线。
- `ProposalCard.tsx`：确认条为单块结构，依次是警示图标和「操作 · 目标」标题、一段说明、取消和确认按钮。完成迭代用 `primary` 按钮，删除和归档用 `danger-outline`。处理完后收起为一行状态文字。
- `ReferenceCard.tsx`：无效类名 `border-border` 改为 `border-line-soft`。
- 卡片外框统一为 `rounded-lg border border-line-soft bg-surface-card`，最大宽度 440px，窄栏下铺满。卡内只用 `text-body-sm` 和 `text-caption` 两种字号。

## 2. 实施步骤与验证

1. 后端、迁移、CLI、契约完成后，运行 `pnpm gen:api` 并提交生成结果。
2. 前小端第 1 轮做卡片重构。用户反馈不需要选择框，确认改用方案 A 后，前后端删除了表单流程。
3. 视觉共做了 3 轮。第 1、2 轮图标块、标签、底栏等装饰过多，用户两次反馈不好看。第 3 轮改为减法设计，用户回复「就这样吧」，视为认可。
4. 队长收尾时跑了全量校验，结果如下（日志在 `.hifox-task/evidence/final/` 与 `.hifox-task/evidence/final-check/`，未提交）：

| 命令 | 结果 |
|---|---|
| `make fmt test vet check-contracts`（`LC_ALL=en_US.UTF-8`） | 通过 |
| `make test-integration`（`LC_ALL=en_US.UTF-8`） | 50 个包全部 `exit_code 0` |
| `node tests/contracts/check-api.mjs` | 776 项 HTTP 操作与生成类型核对通过 |
| `pnpm lint` / `pnpm build` | 通过 |
| `pnpm test` | 249 个文件、2466 项通过 |
| Playwright 卡片验收（模拟 API，前小端执行） | 4 个场景通过：浅色、深色、380px 中文窄栏、320px 英文窄栏；页面和卡片横向溢出均为 0 |

## 3. 问题、根因与处理

- **`make check` 集成测试起库失败**（`postmaster became multithreaded during startup`）：本机环境缺少有效的 `LC_ALL`，与代码无关。设置 `LC_ALL=en_US.UTF-8` 后通过。
- **`TestDevelopmentToolFailureBounds/control` 偶发超时**：`make check` 并发跑时，`node` 探测达到 2 秒超时上限。本分支没有改动该文件，单独重跑 3 次全部通过，判定为既有的时间敏感用例，本次不处理。
- **`TestConversationForkSnapshotAndIndependentPermissions` 返回 400**：这是本分支引入的回归。确认接口的请求体已收口为 `{}`，测试仍发送旧的 `space_id/title`，在走到分支只读检查前就被请求体校验拦下。已改为发送 `{}`，现在按预期返回 `409 FORK_HISTORY_READ_ONLY`。
- **`TestAvatarUploadAndAccess` 唯一约束冲突**：只出现过一次，属于测试数据冲突，与本分支无关，重跑后通过。
- **视觉返工**：前两轮由队长提供的视觉规格装饰过重。第 3 轮按「卡片是回复的一部分」重新定方向后通过。

## 4. 偏离原方案的调整

| 原方案 | 实际 | 原因 |
|---|---|---|
| 3A 保留重构后的表单卡，按需使用 | 前后端全部删除 `create_agent` / `create_task` 表单流程 | 用户明确说不要选择框，项目无历史兼容负担 |
| 高风险确认卡可调整未完成任务去向（下拉框） | 去向由服务端锁定，卡上只以文字展示 | 用户选择方案 A |
| 确认卡使用柔和危险顶栏 + 实心危险按钮 | 单块结构；完成迭代用 `primary`，删除和归档用 `danger-outline` | 用户认为原样式不好看 |
| 单条任务结果显示状态、负责人等详情行 | 去掉，只保留一行 | 降低信息密度，与对话流保持一致 |

## 5. 配置变更

- 没有修改配置文件。
- 子进程新增环境变量，均由 Daemon 在每次 Run 时自动注入，不需要人工配置：
  - `OPENFOX_TOKEN_FILE`：`0600` 令牌文件路径，Run 结束时删除；
  - `OPENFOX_SERVER`、`OPENFOX_ORG`、`OPENFOX_SPACE`：CLI 的默认目标。
- CLI 新增读取 `OPENFOX_TOKEN_FILE` 和 `OPENFOX_SPACE`，原有参数优先级不变。

## 6. SQL 与迁移

`db/migrations/000177_run_execution_cli.sql` 只做扩展，不改写已有数据：

1. `ALTER TABLE openfox.runs ADD COLUMN execution_token_hash bytea`，加 32 字节长度 CHECK，并建部分唯一索引 `runs_execution_token_hash_unique`；
2. `CREATE TABLE openfox.run_action_receipts`，主键为 `(organization_id, run_id, seq)`，外键指向 runs，开启 `FORCE ROW LEVEL SECURITY` 和租户隔离策略；
3. `CREATE FUNCTION openfox_private.authenticate_run_execution_token(bytea)`，`SECURITY DEFINER`。只有 Run 处于 RUNNING 且租约有效、发起人凭据和组织成员状态都为 ACTIVE 时才返回结果。执行权限只授予 `openfox_app`；
4. `GRANT SELECT, INSERT ON openfox.run_action_receipts TO openfox_app`。

- **执行顺序**：先执行迁移，再升级中心服务、执行端和 CLI。`db/migrations/README.md` 已登记。
- **锁影响**：runs 上只加可空列，CHECK 只针对 NULL 和新值，索引为部分索引，数据量小时影响很小。
- **回滚**：回退应用版本即可，新列、新表和函数会闲置，不影响旧版本运行。如需物理清理，依次执行 `DROP FUNCTION openfox_private.authenticate_run_execution_token(bytea); DROP TABLE openfox.run_action_receipts; DROP INDEX openfox.runs_execution_token_hash_unique; ALTER TABLE openfox.runs DROP CONSTRAINT runs_execution_token_hash_length, DROP COLUMN execution_token_hash;`。

## 7. 剩余风险与后续

- 前端截图使用模拟 API，还没有在测试服务器上实际点过。
- ~~Run 令牌链路尚未在真实数据库上验证~~：首轮提测正因为没有补这项测试，漏掉了 401 缺陷。返修第 1 轮已在 `tests/integration/wp19/ope40_run_cli_test.go` 补上真库回归，见第 8 节。
- Agent/Crew 的回执在独立事务中写入，并忽略写入错误（`internal/api/run_guard.go#recordRunReceipt`），不能保证业务操作和回执原子提交。如果回执写入失败，结果卡会少一行。白盒已指出这一点，本轮返修范围只限认证，暂不改动。
- 重复调用 Start 会换发新令牌、旧令牌失效。Daemon 每次 Run 只调用一次 Start，重试时以成功响应中的令牌为准，因此不改。
- 模型是否按指令优先使用 CLI、高风险操作是否出确认条，取决于提示词遵从度。服务端护栏保证了它无法绕过确认，最多表现为执行失败后再出确认条。
- `TestDevelopmentToolFailureBounds` 存在偶发超时，建议另开任务放宽超时时间。
- 本机跑集成测试需要设置 `LC_ALL`，建议在 `tests/integration/run_all.py` 里显式设置。

## 8. 返修第 1 轮（测试退回：CLI-01 返回 401）

### 退回内容

测试执行报告（评论 `cb6c42db-8474-4d01-8701-dbcc97a0100b`，被测 SHA `83116c2`）：四个真实 Run 都处于 RUNNING 且租约有效，小助手调用提测版 CLI 时全部收到 `401 UNAUTHENTICATED`（退出码 4），没有产生资源、回执或结果卡。CLI-02、CLI-03 因缺少成功写入作对照，无法验证。白盒预检（评论 `1398b1c2`）在隔离真库上用同样方式复现，数据库认证函数返回 0 行。

### 根因

`openfox_private.authenticate_run_execution_token` 是 `SECURITY DEFINER` 函数，属主为 `openfox_migrator`（`NOBYPASSRLS`）。它关联的三张表情况如下：

| 表 | 对 migrator 的可见性 | 认证时结果 |
|---|---|---|
| `openfox.runs` | 000019 已加 `runs_dispatch_scan` 只读策略 | 可见 |
| `openfox.password_credentials` | 未开启 RLS | 可见 |
| `openfox.organization_members` | `FORCE RLS`，只按 `current_organization_id()` 放行 | **0 行** |

认证发生在租户上下文建立之前（要先通过认证才知道属于哪个组织），所以成员表在这一步总被过滤成空，任何有效令牌都会返回 401。单元测试用的是替身存储，覆盖不到数据库函数，因此首轮没有发现。

### 修复

1. **迁移 `000178_run_execution_token_tenant_context.sql`**：只替换函数体。先按令牌哈希定位 `RUNNING` 且租约有效的 Run，在函数内为该 Run 的组织安装 `organization_worker` 上下文，校验发起人凭据（`ACTIVE`）和组织成员资格（`ACTIVE`），之后立即 `TRUNCATE pg_temp.openfox_tenant_context`。写法沿用 000037 `preview_invite_link`，返回列和授权都不变。
   - 放弃的方案：给 `organization_members` 加 `FOR SELECT TO openfox_migrator USING (true)` 策略。这样改动更小，但会让所有以 migrator 身份运行的 `SECURITY DEFINER` 函数都能跨组织读取成员表，扩大了可见范围。
2. **顺带修复：`openfox automation create` 的请求服务端不接受**。CLI 发出的触发器字段是大写（`SCHEDULE` / `WEBHOOK` / `CUSTOM`），而且没有 `--trigger-kind` 时会发送空的触发器列表；服务端要求小写取值且至少 1 个触发器，两种情况都会返回 400。首轮单测用的是替身 HTTP 服务，没有校验这些字段，测试员又被 401 挡在前面，所以没有暴露。现在改为发送小写取值，`--trigger-kind` 改为必填（缺少时本地直接报用法错误，退出码 2）。单测已补充触发器字段断言和缺少参数时的断言。

### 验证（返修）

| 命令 / 用例 | 结果 |
|---|---|
| 白盒原脚本 `verify-ope40-postgres.py`（隔离 PG 16.15） | 4 个用例全部 `exit=0`。`TestOPE40RunReceipts`：认证函数返回 1 行；CLI 创建并改名迭代；生成 2 条有序回执；租约过期后令牌被拒；SUCCEEDED 后令牌被拒；结果卡 1 张 |
| 新增 `TestOPE40RunExecutionCLIAgainstPostgreSQL`（`tests/integration/wp19/run.sh`） | 通过 |
| 同一用例去掉 000178 作反向对照 | 失败：`running Run token authentication failed: identity: session not found` |
| `make fmt vet check-contracts test` | 通过，迁移清单 178 个文件有效 |
| `go test ./cmd/openfox/` | 通过 |
| `python3 tests/integration/run_all.py`（`LC_ALL=en_US.UTF-8`） | 50 个包，1949 项通过，0 失败，0 个非预期跳过 |

新增真库回归使用真实派发（claim/Start 签发令牌）、真实 API 和真实编译的 `openfox` 二进制。用例自带独立的组织、成员、空间、电脑和 Agent，不复用 `seed()`：`run_all.py` 会让 wp19 包内的用例共用同一个库，首次全量运行时就因重复 `seed()` 撞上 `agent_config_versions_pkey`，因此改为独占夹具。覆盖内容如下：

- **CLI-01**：迭代、任务、自动化、Agent 各创建一次再改名，并先执行 `agent targets`。资源均已持久化；同一 Run 的 8 条回执的顺序和资源 ID 都与操作一致；Run 成功结束后原对话出现 1 张 `ACTION_EXECUTED` 结果卡，动作顺序与回执相同。
- **CLI-02**：删除任务、归档 Agent、完成迭代、删除迭代、删除自动化，均返回 `403 CONFIRMATION_REQUIRED`；修改成员角色、创建 PAT、删除电脑、删除空间、跨组织读取，均返回 `403 RUN_TOKEN_FORBIDDEN`。之后回读确认：任务未删除、Agent 未归档、迭代仍为 planned、自动化仍存在、角色仍为 OWNER、PAT 数为 0、空间仍存在，回执数保持 8。
- **CLI-03**：成功、失败、取消请求、租约过期四种情况，各用一个独立 Run。每轮先在 RUNNING 状态下成功更新一次，得到 1 条回执；状态变化后用同一令牌，认证返回拒绝，CLI 返回 401（退出码 4）；资源保留首次更新的值，回执数仍为 1。

### SQL（返修）

- `CREATE OR REPLACE FUNCTION openfox_private.authenticate_run_execution_token(bytea)`：改为 plpgsql 实现，签名和返回列不变。随后重新执行 `REVOKE ALL ... FROM PUBLIC; GRANT EXECUTE ... TO openfox_app;`。
- 不新增表、列、索引或策略，不改写数据，不产生表锁，只替换函数定义。
- **执行顺序**：在 000177 之后执行。已部署 000177 的环境只需追加执行 000178，应用无需重启。
- **回滚**：重新执行 000177 中的函数定义即可，但会恢复 401 缺陷，不建议这样做。

### 配置

无变更。

