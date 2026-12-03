package supervisor

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// prepareRunCLITokenFile 将本次 Run 的一次性执行令牌写入权限 0600 的临时文件。
// 当存在 ProcessScope（如 Codex 进程池复用）时，按 scope 哈希复用固定路径，每轮开始前刷新、结束后立即清空并删除。
func prepareRunCLITokenFile(stateDir, scope, runID, token string) (string, func(), error) {
	if strings.TrimSpace(token) == "" || strings.TrimSpace(stateDir) == "" {
		return "", func() {}, nil
	}
	dir := filepath.Join(stateDir, "run-tokens")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", func() {}, err
	}
	keySource := runID
	if strings.TrimSpace(scope) != "" {
		keySource = scope
	}
	sum := sha256.Sum256([]byte(keySource))
	path := filepath.Join(dir, hex.EncodeToString(sum[:16])+".tok")
	if err := os.WriteFile(path, []byte(token+"\n"), 0o600); err != nil {
		return "", func() {}, err
	}
	cleanup := func() {
		// 先覆盖再删除，减少残留窗口。
		_ = os.WriteFile(path, nil, 0o600)
		_ = os.Remove(path)
	}
	return path, cleanup, nil
}

// buildCLISection 生成注入给 Agent 的精简 OpenFox CLI 使用说明（对齐 HiFox 体验）。
func buildCLISection(runContext RunContext, cliReady bool) string {
	if !cliReady {
		return ""
	}
	var b strings.Builder
	b.WriteString("## OpenFox CLI\n")
	b.WriteString("The `openfox` CLI is pre-authenticated for this run via environment variables (`OPENFOX_SERVER`, `OPENFOX_ORG`, `OPENFOX_SPACE`, `OPENFOX_TOKEN_FILE`). Pass `--output json` on query commands so outputs include full IDs.\n")
	if runContext.SpaceName != "" || runContext.SpacePrefix != "" {
		fmt.Fprintf(&b, "Default space: %s [%s] (`%s`).\n", boundUTF8(runContext.SpaceName, 120), boundUTF8(runContext.SpacePrefix, 32), boundUTF8(runContext.SpaceID, 64))
	}
	if runContext.IsAssistant {
		b.WriteString(`
### Available CLI commands (Assistant)
- Discovery: ` + "`openfox space list`" + `, ` + "`openfox member list`" + `, ` + "`openfox agent targets`" + `, ` + "`openfox task meta [--space <ref>]`" + `, ` + "`openfox search <text>`" + `
- Agents: ` + "`openfox agent <list|get|create|update>`" + ` (run ` + "`openfox agent targets --output json`" + ` first when creating an Agent to pick computer/runtime)
- Tasks: ` + "`openfox task <list|get|create|update|comment|run>`" + ` (supports ` + "`--iteration`" + `, ` + "`--project`" + `, ` + "`--type`" + `, ` + "`--assignee`" + `, ` + "`--priority`" + `)
- Iterations: ` + "`openfox iteration <list|get|create|update|start|tasks|config>`" + `
- Automations: ` + "`openfox automation <list|get|create|update|run|runs>`" + `
- Projects & Crews: ` + "`openfox project <list|get|create|update>`" + `, ` + "`openfox crew <list|get|create|update>`" + `
- High-risk actions (delete task/iteration/automation, archive agent, complete iteration) require an ` + "`openfox-action`" + ` confirmation card and are blocked for direct run-token execution.
- Control-plane actions (delete/retire space, remove computer, change member roles, personal tokens, webhook secrets) are strictly forbidden for autonomous execution.

`)
	} else {
		b.WriteString(`
### Available CLI commands
- Queries: ` + "`openfox space list`" + `, ` + "`openfox member list`" + `, ` + "`openfox task list`" + `, ` + "`openfox task get <ID>`" + `, ` + "`openfox task meta`" + `, ` + "`openfox iteration list`" + `, ` + "`openfox agent list`" + `, ` + "`openfox search <text>`" + `
- Collaboration: ` + "`openfox task create/update/comment`" + `, ` + "`openfox iteration get/tasks`" + `, ` + "`openfox project list/get`" + `
- High-risk destructive operations (deleting tasks/iterations/automations, archiving agents, completing iterations) and control-plane mutations are blocked for run tokens.

`)
	}
	return b.String()
}
