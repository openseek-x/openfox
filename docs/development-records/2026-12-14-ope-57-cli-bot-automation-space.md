# OPE-57 · CLI 创建 Bot 自动化时遵循默认空间

OPE-54 的原提测提交 `0dd4f2cd` 已通过 `defaultSpace` 计算目标空间，但 Bot 分支组装请求时只读取了 `--space`。仅设 `OPENFOX_SPACE` 时，创建请求缺少 `space_id`，创建者和 Bot 都能访问的其他空间也会触发规则。

`openfox automation create --bot` 现在使用同一个解析结果。显式参数优先，其次取环境变量，两者都没有时省略 `space_id`。找不到空间前缀时返回错误，不创建规则。改动仅影响 CLI 新建规则，服务端权限、事件去重和既有规则不变。

## 双空间回归

使用同一组集成测试对照原版和修复版。创建者和 Bot 均可读 A、B，每个空间各发布一条匹配「周报」的评论。调度器扫描两轮后，核对保存的规则空间、运行总数和按来源空间关联的会话输入。

| 创建时的配置 | 原版运行数 | 修复后运行数 | A 输入 | B 输入 |
| --- | ---: | ---: | ---: | ---: |
| `--space A` 覆盖 `OPENFOX_SPACE=B` | 1 | 1 | 1 | 0 |
| 仅 `OPENFOX_SPACE=A` | 2 | 1 | 1 | 0 |
| 两者都未设置 | 2 | 2 | 1 | 1 |

另外在隔离库逐条启用规则，用模拟设备回投，再重放已入队的评论事件。三组分别收到 1、1、2 条回复，重放后没有新增运行、输入或回复。只启用 A 规则时，B 的评论已保存，但没有订阅 B 的触发器，迁移 190 定义的 `enqueue_automation_comment` 不会为 B 入队。此时用 B 评论 ID 核对零命中。另加一条关键词不同的 B 规则使 B 入队后，A 规则仍只匹配 A。

## 复测方法

- `go test -count=1 -v ./cmd/openfox -run '^TestCLIBotAutomationSpace$'` 覆盖参数优先、环境前缀、无空间、无效默认前缀和无效显式前缀。5 项通过。
- `python3 tests/integration/run_all.py` 自动创建临时 PostgreSQL 集群。也可在已迁移并装载 `tests/integration/db/fixture.sql` 的隔离测试库设置 `OPENFOX_TEST_DATABASE_URL`，运行 `go test -count=1 -v ./tests/integration/stage12e -run '^TestOrganizationBotCLIAutomationSpace$'`。未设置连接时该用例会跳过。
- 白盒附件中的 `TestWB54CLIScope` 和 `TestWB54Targets` 通过。另用临时变体将 4 种触发与 3 个投递目标全部改为仅设置环境空间，12 组的规则与触发器均保存 A，每组只有一次运行、一条 Bot 回复。CLI、服务端逻辑和数据库为实测，定时和一次性触发通过推进到期时间验证，设备回执为模拟。

## 其他验证

- `make check` 通过。隔离库集成测试共 50 组，1,958 项通过，24 项按配置跳过，无意外跳过。CLI、自动化和 Bot 三个 Go 包的 `go test -race` 通过。
- `pnpm check` 通过，含 2,474 项 Vitest、129 项桌面端测试。Playwright 的 `organization-bots.spec.ts` 模拟接口回归 11 项通过。
- 补测默认空间撤权、默认前缀不存在、显式空间失权，三者都没有保存规则。显式指定仍可访问的 B 能覆盖已撤权的环境 A，只保存一条 B 规则。
