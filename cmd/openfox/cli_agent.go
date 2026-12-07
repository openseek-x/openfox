package main

// 协作 CLI：agent（list / get / targets / create / update / archive）。

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

func (c *cli) runAgent(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return usageError("usage: openfox agent <list|get|targets|create|update|archive>")
	}
	switch args[0] {
	case "list":
		return ignoreHelp(c.agentList(ctx, args[1:]))
	case "get":
		return ignoreHelp(c.agentGet(ctx, args[1:]))
	case "targets":
		return ignoreHelp(c.agentTargets(ctx, args[1:]))
	case "create":
		return ignoreHelp(c.agentCreate(ctx, args[1:]))
	case "update":
		return ignoreHelp(c.agentUpdate(ctx, args[1:]))
	case "archive":
		return ignoreHelp(c.agentArchive(ctx, args[1:]))
	}
	return usageError("unknown agent command %q", args[0])
}

func (c *cli) printAgent(a map[string]any) {
	c.printPairs([][2]string{
		{"id", field(a, "id")},
		{"name", field(a, "name")},
		{"kind", field(a, "kind")},
		{"visibility", field(a, "visibility")},
		{"online", field(a, "online")},
		{"runtime", field(a, "config.runtime")},
		{"model", field(a, "config.model")},
		{"computer", field(a, "config.computer_id")},
		{"version", field(a, "version")},
		{"description", field(a, "description")},
	})
}

func (c *cli) agentList(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent list", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	archived := fs.Bool("include-archived", false, "include archived agents")
	usage := "openfox agent list [--space <prefix|id>] [--include-archived]"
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
	query := url.Values{}
	if *archived {
		query.Set("include_archived", "true")
	}
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/agents"), query)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, a := range objectsAt(value, "agents") {
			rows = append(rows, []string{
				field(a, "id"), field(a, "name"), field(a, "kind"),
				field(a, "visibility"), field(a, "config.runtime"), field(a, "online"),
			})
		}
		c.printTable([]string{"ID", "NAME", "KIND", "VISIBILITY", "RUNTIME", "ONLINE"}, rows)
	})
}

func (c *cli) agentGet(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent get", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox agent get <id|name> [--space <prefix|id>]"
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
	agentID, err := session.resolveAgent(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/agents/"+agentID), nil)
	if err != nil {
		return err
	}
	return session.render(body, c.printAgent)
}

type agentTarget struct {
	ComputerID   string
	ComputerName string
	GrantID      string
	GrantScope   string
	Online       bool
	Runtime      string
	Runnable     bool
}

func (s *cliSession) loadAgentTargets(ctx context.Context) ([]byte, []agentTarget, error) {
	body, err := s.get(ctx, s.orgPath("devices"), nil)
	if err != nil {
		return nil, nil, err
	}
	value, err := decodeObject(body)
	if err != nil {
		return nil, nil, err
	}
	var targets []agentTarget
	for _, d := range objectsAt(value, "devices") {
		if field(d, "status") != "ACTIVE" || field(d, "grant_status") != "ACTIVE" {
			continue
		}
		online := field(d, "online") == "true"
		for _, r := range objectsAt(d, "runtimes") {
			provider := field(r, "provider")
			if provider == "" {
				continue
			}
			targets = append(targets, agentTarget{
				ComputerID:   field(d, "id"),
				ComputerName: firstNonEmpty(field(d, "name"), field(d, "hostname"), field(d, "id")),
				GrantID:      field(d, "grant_id"),
				GrantScope:   field(d, "grant_scope"),
				Online:       online,
				Runtime:      provider,
				Runnable:     field(r, "runnable") == "true",
			})
		}
	}
	return body, targets, nil
}

func (s *cliSession) resolveAgentTarget(ctx context.Context, computerRef, runtimeRef string) (agentTarget, error) {
	_, targets, err := s.loadAgentTargets(ctx)
	if err != nil {
		return agentTarget{}, err
	}
	var filtered []agentTarget
	for _, item := range targets {
		if computerRef != "" && !strings.EqualFold(item.ComputerID, computerRef) && !strings.EqualFold(item.ComputerName, computerRef) {
			continue
		}
		if runtimeRef != "" && !strings.EqualFold(item.Runtime, runtimeRef) {
			continue
		}
		filtered = append(filtered, item)
	}
	if len(filtered) == 0 {
		return agentTarget{}, failure(cliExitNotFound, "TARGET_NOT_FOUND", "no matching computer/runtime target found; run `openfox agent targets --output json`")
	}
	// 优先选择在线且可运行的组合。
	for _, item := range filtered {
		if item.Online && item.Runnable {
			return item, nil
		}
	}
	for _, item := range filtered {
		if item.Online {
			return item, nil
		}
	}
	return filtered[0], nil
}

func (c *cli) agentTargets(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent targets", flag.ContinueOnError)
	cf.register(fs, true)
	usage := "openfox agent targets"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	if len(positional) != 0 {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	body, targets, err := session.loadAgentTargets(ctx)
	if err != nil {
		return err
	}
	return session.render(body, func(map[string]any) {
		var rows [][]string
		for _, item := range targets {
			rows = append(rows, []string{
				item.ComputerID, item.ComputerName, item.GrantID, item.GrantScope,
				fmt.Sprint(item.Online), item.Runtime, fmt.Sprint(item.Runnable),
			})
		}
		c.printTable([]string{"COMPUTER_ID", "NAME", "GRANT_ID", "SCOPE", "ONLINE", "RUNTIME", "RUNNABLE"}, rows)
	})
}

func (c *cli) agentCreate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent create", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "agent name (required)")
	description := fs.String("description", "", "short description")
	instructions := fs.String("instructions", "", "agent instructions")
	instructionsFile := fs.String("instructions-file", "", "read agent instructions from file")
	visibility := fs.String("visibility", "PRIVATE", "PRIVATE or SHARED")
	computerRef := fs.String("computer", "", "computer id or name (default: first online target)")
	grantID := fs.String("grant", "", "device grant id (optional when computer is resolved from targets)")
	runtimeRef := fs.String("runtime", "", "runtime provider e.g. codex, claude-code (default: first runnable runtime)")
	model := fs.String("model", "default", "model id (default: default)")
	usage := "openfox agent create [--space <prefix|id>] --name <name> [--description text] [--instructions text | --instructions-file file] [--computer id|name] [--runtime provider] [--model id] [--visibility PRIVATE|SHARED]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 0 || space == "" || strings.TrimSpace(*name) == "" {
		return usageError("usage: %s", usage)
	}
	vis := strings.ToUpper(strings.TrimSpace(*visibility))
	if vis != "PRIVATE" && vis != "SHARED" {
		return usageError("--visibility must be PRIVATE or SHARED")
	}
	instrText, err := c.readTextOrFile(*instructions, *instructionsFile)
	if err != nil {
		return err
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	targetComputer := strings.TrimSpace(*computerRef)
	targetGrant := strings.TrimSpace(*grantID)
	targetRuntime := strings.TrimSpace(*runtimeRef)
	if !uuidPattern.MatchString(targetComputer) || !uuidPattern.MatchString(targetGrant) || targetRuntime == "" {
		target, err := session.resolveAgentTarget(ctx, targetComputer, targetRuntime)
		if err != nil {
			return err
		}
		targetComputer = target.ComputerID
		if targetGrant == "" {
			targetGrant = target.GrantID
		}
		if targetRuntime == "" {
			targetRuntime = target.Runtime
		}
	}
	body := map[string]any{
		"name":        strings.TrimSpace(*name),
		"description": *description,
		"kind":        "CODE",
		"visibility":  vis,
		"config": map[string]any{
			"instructions": instrText,
			"computer_id":  targetComputer,
			"grant_id":     targetGrant,
			"runtime":      targetRuntime,
			"model":        firstNonEmpty(*model, "default"),
		},
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/agents"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printAgent)
}

func (c *cli) agentUpdate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent update", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "new agent name")
	description := fs.String("description", "", "new description")
	visibility := fs.String("visibility", "", "PRIVATE or SHARED")
	instructions := fs.String("instructions", "", "new instructions")
	instructionsFile := fs.String("instructions-file", "", "read new instructions from file")
	computerRef := fs.String("computer", "", "new computer id or name")
	runtimeRef := fs.String("runtime", "", "new runtime provider")
	model := fs.String("model", "", "new model id")
	usage := "openfox agent update <id|name> [--space <prefix|id>] [--name n] [--description d] [--visibility PRIVATE|SHARED] [--instructions text | --instructions-file file] [--computer id|name] [--runtime provider] [--model id]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	set := visited(fs)
	metaChanged := set["name"] || set["description"] || set["visibility"]
	cfgChanged := set["instructions"] || set["instructions-file"] || set["computer"] || set["runtime"] || set["model"]
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" || (!metaChanged && !cfgChanged) {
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
	agentID, err := session.resolveAgent(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	agentURL := session.orgPath("spaces/" + spaceID + "/agents/" + agentID)
	currentRaw, err := session.get(ctx, agentURL, nil)
	if err != nil {
		return err
	}
	current, err := decodeObject(currentRaw)
	if err != nil {
		return err
	}
	latestRaw := currentRaw
	if metaChanged {
		patch := map[string]any{"version": json.Number(field(current, "version"))}
		if set["name"] {
			patch["name"] = strings.TrimSpace(*name)
		}
		if set["description"] {
			patch["description"] = *description
		}
		if set["visibility"] {
			vis := strings.ToUpper(strings.TrimSpace(*visibility))
			if vis != "PRIVATE" && vis != "SHARED" {
				return usageError("--visibility must be PRIVATE or SHARED")
			}
			patch["visibility"] = vis
		}
		latestRaw, err = session.write(ctx, http.MethodPatch, agentURL, patch, "", false)
		if err != nil {
			return err
		}
		current, err = decodeObject(latestRaw)
		if err != nil {
			return err
		}
	}
	if cfgChanged {
		instrText := field(current, "config.instructions")
		if set["instructions"] || set["instructions-file"] {
			instrText, err = c.readTextOrFile(*instructions, *instructionsFile)
			if err != nil {
				return err
			}
		}
		computerID := field(current, "config.computer_id")
		grantID := field(current, "config.grant_id")
		rt := field(current, "config.runtime")
		if set["computer"] || set["runtime"] {
			target, err := session.resolveAgentTarget(ctx, firstNonEmpty(*computerRef, computerID), firstNonEmpty(*runtimeRef, rt))
			if err != nil {
				return err
			}
			computerID, grantID, rt = target.ComputerID, target.GrantID, target.Runtime
		}
		mod := firstNonEmpty(*model, field(current, "config.model"), "default")
		cfgBody := map[string]any{
			"expected_agent_version": json.Number(field(current, "version")),
			"instructions":           instrText,
			"computer_id":            computerID,
			"grant_id":               grantID,
			"runtime":                rt,
			"model":                  mod,
		}
		if dm := field(current, "config.directory_mode"); dm != "" {
			cfgBody["directory_mode"] = dm
		}
		if iso := field(current, "config.workdir_isolation"); iso != "" {
			cfgBody["workdir_isolation"] = iso
		}
		if cfg, ok := current["config"].(map[string]any); ok {
			if roots, ok := cfg["directory_roots"]; ok && roots != nil {
				cfgBody["directory_roots"] = roots
			}
		}
		latestRaw, err = session.write(ctx, http.MethodPost, agentURL+"/config-versions", cfgBody, "", false)
		if err != nil {
			return err
		}
	}
	return session.render(latestRaw, c.printAgent)
}

func (c *cli) agentArchive(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("agent archive", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	restore := fs.Bool("restore", false, "restore an archived agent instead of archiving")
	usage := "openfox agent archive <id|name> [--space <prefix|id>] [--restore]"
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
	agentID, err := session.resolveAgent(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	agentURL := session.orgPath("spaces/" + spaceID + "/agents/" + agentID)
	currentRaw, err := session.get(ctx, agentURL, nil)
	if err != nil {
		return err
	}
	current, err := decodeObject(currentRaw)
	if err != nil {
		return err
	}
	archived := !*restore
	patch := map[string]any{
		"version":  json.Number(field(current, "version")),
		"archived": archived,
	}
	response, err := session.write(ctx, http.MethodPatch, agentURL, patch, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printAgent)
}
