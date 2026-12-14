# OPE-54 组织级 Bot 提测返修

2026 年 12 月 14 日 · [PR #57](https://github.com/openseek-x/openfox/pull/57) · 被测提交 `d0fb874f559b16b2b9475e243adb6fbc2c9f2e59`

退回报告 `5529ad2a-01ce-4912-965b-826e7cee67c0`，取证更正 `e1c5bcd0-d88a-4560-a114-97d592f0b400`。

## 修复与回归

| 项目 | 原因及改动 | 验证 |
| --- | --- | --- |
| C01 · FR-13、FR-14 | 一次性提醒只设置 deadline，服务端接收了缺少必填字段的请求。CLI 现按契约发送空对象 config，保持默认空间解析不变。 | 请求体三目标均通过。以编译后的 CLI 创建，重扫后主对话、新对话和指定对话各一条回复。 |
| D02 · FR-12 | 召唤子事务回滚后，原外层审计统一写入允许。提取通用审计决定写入函数，将实际拒绝写为 deny。 | 3 次 403 记 action_forbidden，2 次 409 记 bot_disabled。允许对照仍为 allow/allowed。 |
| D04 · FR-13、FR-14 | 原先多种失败合并为创建者失去空间权限，运行中失去 Bot 资格时提前返回。按检查点提示实际主体，回投拒绝沿用 RecordAccess 关联来源空间。 | 匹配前 4 项未发指令，排队中 4 项未启动，运行中 5 项重放回调后各一条拒投审计和一条安全答复，均未发出受限结果。另测停用、空来源。 |

按现有规则仅在来源空间交集失败时复用 checkNotifyUsers 定位创建者读权，权限判断本身不变。提示不暴露成员身份。复用 policy.Decision、audit.Record、CLI 和 stage12e 夹具。未修改接口定义、数据库或前端，未引入新依赖。

## 开发自测

后端 `make check` 通过。迁移清单 190 个文件，50 组集成测试共 1,975 项通过、24 项预期跳过，无失败或意外跳过。前端 `pnpm check` 通过，含契约检查、格式与类型检查、2,474 项 Vitest、129 项桌面端测试和 Web 构建。

- `go test -race -count=1 ./cmd/openfox ./internal/automations ./internal/bots ./internal/dispatch ./internal/api` 全部通过。
- 隔离 PostgreSQL 17.11 运行 11 项 Bot 顶层测试，迁移 190～187 回滚并重放成功。沿用原交付两套投递用例共 24 组。显式空间、默认空间、不限空间的运行数在重放后仍为 1、1、2。
- `pnpm exec playwright test tests/frontend/e2e/organization-bots.spec.ts` 通过 11 项，使用模拟接口。
- **SIMULATED** 设备领取、启动、结果回调、到期推进及部分失权条件由夹具构造。CLI、HTTP 处理、调度和数据库均实际执行。新版本的真机结果由本轮 QA 复测确认。
- D03/D10 暂停补发、D06 自然语言与冲突卡、D08/D11 模型呈现另列观察。本次未操作原 QA 库、设备和两张保留卡。
