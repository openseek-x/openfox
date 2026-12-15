package main

// 协作 CLI：automation（list / get / create / update / delete / run / runs）。

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"openfox/internal/cliclient"
)

func (c *cli) runAutomation(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return usageError("usage: openfox automation <list|get|create|update|delete|run|runs>")
	}
	switch args[0] {
	case "list":
		return ignoreHelp(c.automationList(ctx, args[1:]))
	case "get":
		return ignoreHelp(c.automationGet(ctx, args[1:]))
	case "create":
		return ignoreHelp(c.automationCreate(ctx, args[1:]))
	case "update":
		return ignoreHelp(c.automationUpdate(ctx, args[1:]))
	case "delete":
		return ignoreHelp(c.automationDelete(ctx, args[1:]))
	case "run":
		return ignoreHelp(c.automationRun(ctx, args[1:]))
	case "runs":
		return ignoreHelp(c.automationRuns(ctx, args[1:]))
	}
	return usageError("unknown automation command %q", args[0])
}

func (c *cli) printAutomation(item map[string]any) {
	// SaveResult 返回 {"automation": {...}}，单查直接返回自动化对象。
	if inner, ok := item["automation"].(map[string]any); ok {
		item = inner
	}
	c.printPairs([][2]string{
		{"id", field(item, "id")},
		{"title", field(item, "title")},
		{"enabled", field(item, "enabled")},
		{"assignee", field(item, "assignee.kind") + ":" + firstNonEmpty(field(item, "assignee.name"), field(item, "assignee.id"))},
		{"version", field(item, "version")},
		{"prompt", field(item, "prompt")},
	})
}

func (c *cli) automationList(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation list", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox automation list [--space <prefix|id>]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 0 || space == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/automations"), nil)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, item := range objectsAt(value, "automations") {
			rows = append(rows, []string{
				field(item, "id"), field(item, "title"), field(item, "enabled"),
				firstNonEmpty(field(item, "assignee.name"), field(item, "assignee.id")),
			})
		}
		c.printTable([]string{"ID", "TITLE", "ENABLED", "ASSIGNEE"}, rows)
	})
}

func (c *cli) automationGet(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation get", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox automation get <id|title> [--space <prefix|id>]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	item, err := session.resolveAutomation(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/automations/"+field(item, "id")), nil)
	if err != nil {
		return err
	}
	return session.render(body, c.printAutomation)
}

func (c *cli) automationCreate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation create", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	title := fs.String("title", "", "automation title (required)")
	agentRef := fs.String("agent", "", "agent id or name (required)")
	prompt := fs.String("prompt", "", "instruction prompt")
	promptFile := fs.String("prompt-file", "", "read instruction prompt from file")
	botRef := fs.String("bot", "", "organization bot id")
	target := fs.String("results-to", "main", "main, new or a Bot conversation UUID")
	deadline := fs.String("deadline", "", "once deadline (RFC3339)")
	keyword := fs.String("contains", "", "comment keyword")
	statusID := fs.String("status-id", "", "task status UUID")
	triggerKind := fs.String("trigger-kind", "", "schedule, webhook, or Bot once, task_status, comment")
	cronExpr := fs.String("cron", "", "cron expression when --trigger-kind schedule")
	tz := fs.String("timezone", "Asia/Shanghai", "IANA timezone for schedule trigger")
	usage := "openfox automation create [--space <prefix|id>] --title <title> --agent <id|name> (--prompt text | --prompt-file file) --trigger-kind schedule|webhook [--cron expr] [--timezone tz]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	promptText, err := c.readTextOrFile(*prompt, *promptFile)
	if err != nil {
		return err
	}
	if *botRef != "" {
		if len(positional) != 0 || *agentRef != "" || !uuidPattern.MatchString(*botRef) {
			return usageError("invalid Bot automation arguments")
		}
		session, err := c.open(ctx, cf, true)
		if err != nil {
			return err
		}
		body := map[string]any{"title": *title, "prompt": promptText, "kind": *triggerKind, "enabled": true, "result_target": *target}
		if space != "" {
			id, err := session.resolveSpace(ctx, space)
			if err != nil {
				return err
			}
			body["space_id"] = id
		}
		if uuidPattern.MatchString(*target) {
			body["result_target"] = "conversation"
			body["conversation_id"] = *target
		}
		switch *triggerKind {
		case "schedule":
			body["config"] = map[string]any{"schedule": map[string]string{"frequency": "custom", "cron": *cronExpr, "timezone": *tz}}
		case "once":
			body["config"] = map[string]any{}
			body["deadline"] = *deadline
		case "comment":
			body["config"] = map[string]string{"contains": *keyword}
		case "task_status":
			body["config"] = map[string]any{"status_ids": []string{*statusID}}
		default:
			return usageError("invalid Bot trigger kind")
		}
		result, err := session.write(ctx, http.MethodPost, session.orgPath("bots/"+*botRef+"/automations"), body, "", false)
		if err != nil {
			return err
		}
		return session.render(result, func(v map[string]any) { fmt.Fprintln(c.stdout, field(v, "id")) })
	}
	if len(positional) != 0 || space == "" || strings.TrimSpace(*title) == "" || strings.TrimSpace(*agentRef) == "" || strings.TrimSpace(promptText) == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	agentID, err := session.resolveAgent(ctx, spaceID, *agentRef)
	if err != nil {
		return err
	}
	triggers := []map[string]any{}
	// 服务端要求自动化至少有 1 个触发器，CLI 在发请求前就给出明确的用法提示。
	switch strings.ToLower(strings.TrimSpace(*triggerKind)) {
	case "":
		return usageError("--trigger-kind is required: schedule (with --cron) or webhook")
	case "schedule":
		if strings.TrimSpace(*cronExpr) == "" {
			return usageError("--cron is required when --trigger-kind schedule")
		}
		triggers = append(triggers, map[string]any{
			"kind":    "schedule",
			"enabled": true,
			"config": map[string]any{
				"schedule": map[string]any{
					"frequency": "custom",
					"cron":      strings.TrimSpace(*cronExpr),
					"timezone":  firstNonEmpty(*tz, "Asia/Shanghai"),
				},
			},
		})
	case "webhook":
		triggers = append(triggers, map[string]any{
			"kind":    "webhook",
			"enabled": true,
			"config":  map[string]any{},
		})
	default:
		return usageError("--trigger-kind must be schedule or webhook")
	}
	body := map[string]any{
		"title":           strings.TrimSpace(*title),
		"prompt":          promptText,
		"assignee":        map[string]any{"kind": "AGENT", "id": agentID},
		"notify_user_ids": []string{},
		"triggers":        triggers,
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/automations"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printAutomation)
}

func (c *cli) automationUpdate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation update", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	title := fs.String("title", "", "new title")
	prompt := fs.String("prompt", "", "new prompt")
	promptFile := fs.String("prompt-file", "", "read new prompt from file")
	agentRef := fs.String("agent", "", "new agent id or name")
	enabled := fs.Bool("enabled", true, "enable or disable automation")
	usage := "openfox automation update <id|title> [--space <prefix|id>] [--title t] [--prompt text | --prompt-file file] [--agent id|name] [--enabled true|false]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	set := visited(fs)
	changed := set["title"] || set["prompt"] || set["prompt-file"] || set["agent"] || set["enabled"]
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" || !changed {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	current, err := session.resolveAutomation(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	patch := map[string]any{"version": json.Number(field(current, "version"))}
	if set["title"] {
		patch["title"] = strings.TrimSpace(*title)
	}
	if set["prompt"] || set["prompt-file"] {
		text, err := c.readTextOrFile(*prompt, *promptFile)
		if err != nil {
			return err
		}
		patch["prompt"] = text
	}
	if set["agent"] {
		agentID, err := session.resolveAgent(ctx, spaceID, *agentRef)
		if err != nil {
			return err
		}
		patch["assignee"] = map[string]any{"kind": "AGENT", "id": agentID}
	}
	if set["enabled"] {
		patch["enabled"] = *enabled
	}
	response, err := session.write(ctx, http.MethodPatch, session.orgPath("spaces/"+spaceID+"/automations/"+field(current, "id")), patch, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printAutomation)
}

func (c *cli) automationDelete(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation delete", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox automation delete <id|title> [--space <prefix|id>]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	current, err := session.resolveAutomation(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	_, err = session.call(ctx, cliclient.Request{
		Method: http.MethodDelete,
		Path:   session.orgPath("spaces/" + spaceID + "/automations/" + field(current, "id")),
		Query:  url.Values{"version": {field(current, "version")}},
	})
	if err != nil {
		return err
	}
	payload, _ := json.Marshal(map[string]any{"deleted": true, "id": field(current, "id"), "title": field(current, "title")})
	return session.render(payload, func(map[string]any) {
		fmt.Fprintf(c.stdout, "Automation %s deleted.\n", field(current, "title"))
	})
}

func (c *cli) automationRun(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("automation run", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox automation run <id|title> [--space <prefix|id>]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	current, err := session.resolveAutomation(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/automations/"+field(current, "id")+"/run"), nil, "", false)
	if err != nil {
		return err
	}
	return session.render(response, func(r map[string]any) {
		fmt.Fprintf(c.stdout, "Automation run %s started (status: %s).\n", field(r, "id"), field(r, "status"))
	})
}

func (c *cli) automationRuns(ctx context.Context, args []string) error {
	cf, pf := &commonFlags{}, &pageFlags{}
	fs := flag.NewFlagSet("automation runs", flag.ContinueOnError)
	cf.register(fs, true)
	pf.register(fs)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox automation runs <id|title> [--space <prefix|id>] [--limit n] [--cursor c] [--all]"
	positional, err := c.parsePaged(fs, cf, pf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	current, err := session.resolveAutomation(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body, err := session.listPage(ctx, session.orgPath("spaces/"+spaceID+"/automations/"+field(current, "id")+"/runs"), nil, "runs", "cursor", pf)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, r := range objectsAt(value, "runs") {
			rows = append(rows, []string{field(r, "id"), field(r, "status"), field(r, "trigger_kind"), field(r, "created_at")})
		}
		c.printTable([]string{"ID", "STATUS", "TRIGGER", "CREATED_AT"}, rows)
	})
}
