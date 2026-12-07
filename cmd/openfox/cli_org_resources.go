package main

// 协作 CLI：member / project / crew。

import (
	"context"
	"encoding/json"
	"flag"
	"net/http"
	"net/url"
	"strings"
)

func (c *cli) runMember(ctx context.Context, args []string) error {
	if len(args) == 0 || args[0] != "list" {
		return usageError("usage: openfox member list [--limit n] [--cursor c] [--all]")
	}
	cf, pf := &commonFlags{}, &pageFlags{}
	fs := flag.NewFlagSet("member list", flag.ContinueOnError)
	cf.register(fs, true)
	pf.register(fs)
	usage := "openfox member list [--limit n] [--cursor c] [--all]"
	positional, err := c.parsePaged(fs, cf, pf, usage, args[1:])
	if err != nil {
		return ignoreHelp(err)
	}
	if len(positional) != 0 {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	body, err := session.listPage(ctx, session.orgPath("members"), nil, "members", "cursor", pf)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, m := range objectsAt(value, "members") {
			rows = append(rows, []string{field(m, "user_id"), field(m, "full_name"), field(m, "email"), field(m, "role"), field(m, "status")})
		}
		c.printTable([]string{"USER_ID", "NAME", "EMAIL", "ROLE", "STATUS"}, rows)
	})
}

func (c *cli) runProject(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return usageError("usage: openfox project <list|get|create|update>")
	}
	switch args[0] {
	case "list":
		return ignoreHelp(c.projectList(ctx, args[1:]))
	case "get":
		return ignoreHelp(c.projectGet(ctx, args[1:]))
	case "create":
		return ignoreHelp(c.projectCreate(ctx, args[1:]))
	case "update":
		return ignoreHelp(c.projectUpdate(ctx, args[1:]))
	}
	return usageError("unknown project command %q", args[0])
}

func (c *cli) printProject(item map[string]any) {
	c.printPairs([][2]string{
		{"id", field(item, "id")},
		{"name", field(item, "name")},
		{"status", field(item, "status")},
		{"priority", field(item, "priority")},
		{"version", field(item, "version")},
		{"description", field(item, "description")},
	})
}

func (c *cli) projectList(ctx context.Context, args []string) error {
	cf, pf := &commonFlags{}, &pageFlags{}
	fs := flag.NewFlagSet("project list", flag.ContinueOnError)
	cf.register(fs, true)
	pf.register(fs)
	spaceRef := fs.String("space", "", "optional space filter")
	usage := "openfox project list [--space <prefix|id>] [--limit n] [--cursor c] [--all]"
	positional, err := c.parsePaged(fs, cf, pf, usage, args)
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
	query := url.Values{}
	if *spaceRef != "" {
		spaceID, err := session.resolveSpace(ctx, *spaceRef)
		if err != nil {
			return err
		}
		query.Set("space_id", spaceID)
	}
	body, err := session.listPage(ctx, session.orgPath("projects"), query, "projects", "cursor", pf)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, p := range objectsAt(value, "projects") {
			rows = append(rows, []string{field(p, "id"), field(p, "name"), field(p, "status"), field(p, "priority")})
		}
		c.printTable([]string{"ID", "NAME", "STATUS", "PRIORITY"}, rows)
	})
}

func (c *cli) projectGet(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("project get", flag.ContinueOnError)
	cf.register(fs, true)
	usage := "openfox project get <id|name>"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	if len(positional) != 1 {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	proj, err := session.resolveProject(ctx, positional[0])
	if err != nil {
		return err
	}
	body, err := session.get(ctx, session.orgPath("projects/"+field(proj, "id")), nil)
	if err != nil {
		return err
	}
	return session.render(body, c.printProject)
}

func (c *cli) projectCreate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("project create", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "primary space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "project name (required)")
	description := fs.String("description", "", "description")
	status := fs.String("status", "", "project status")
	priority := fs.String("priority", "", "priority")
	usage := "openfox project create [--space <prefix|id>] --name <name> [--description text] [--status s] [--priority p]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 0 || space == "" || strings.TrimSpace(*name) == "" {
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
	body := map[string]any{
		"space_id":    spaceID,
		"name":        strings.TrimSpace(*name),
		"description": *description,
	}
	if *status != "" {
		body["status"] = strings.ToUpper(strings.TrimSpace(*status))
	}
	if *priority != "" {
		body["priority"] = strings.ToUpper(strings.TrimSpace(*priority))
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("projects"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printProject)
}

func (c *cli) projectUpdate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("project update", flag.ContinueOnError)
	cf.register(fs, true)
	name := fs.String("name", "", "new project name")
	description := fs.String("description", "", "new description")
	status := fs.String("status", "", "new status")
	priority := fs.String("priority", "", "new priority")
	usage := "openfox project update <id|name> [--name n] [--description d] [--status s] [--priority p]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	set := visited(fs)
	if len(positional) != 1 || !(set["name"] || set["description"] || set["status"] || set["priority"]) {
		return usageError("usage: %s", usage)
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	proj, err := session.resolveProject(ctx, positional[0])
	if err != nil {
		return err
	}
	patch := map[string]any{"version": json.Number(field(proj, "version"))}
	if set["name"] {
		patch["name"] = strings.TrimSpace(*name)
	}
	if set["description"] {
		patch["description"] = *description
	}
	if set["status"] {
		patch["status"] = strings.ToUpper(strings.TrimSpace(*status))
	}
	if set["priority"] {
		patch["priority"] = strings.ToUpper(strings.TrimSpace(*priority))
	}
	response, err := session.write(ctx, http.MethodPatch, session.orgPath("projects/"+field(proj, "id")), patch, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printProject)
}

func (c *cli) runCrew(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return usageError("usage: openfox crew <list|get|create|update>")
	}
	switch args[0] {
	case "list":
		return ignoreHelp(c.crewList(ctx, args[1:]))
	case "get":
		return ignoreHelp(c.crewGet(ctx, args[1:]))
	case "create":
		return ignoreHelp(c.crewCreate(ctx, args[1:]))
	case "update":
		return ignoreHelp(c.crewUpdate(ctx, args[1:]))
	}
	return usageError("unknown crew command %q", args[0])
}

func (c *cli) printCrew(item map[string]any) {
	c.printPairs([][2]string{
		{"id", field(item, "id")},
		{"name", field(item, "name")},
		{"visibility", field(item, "visibility")},
		{"leader", field(item, "leader_agent_id")},
		{"version", field(item, "version")},
		{"description", field(item, "description")},
	})
}

func (c *cli) crewList(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("crew list", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "optional space filter")
	usage := "openfox crew list [--space <prefix|id>]"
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
	body, err := session.get(ctx, session.orgPath("agent-directory"), nil)
	if err != nil {
		return err
	}
	var filterSpace string
	if *spaceRef != "" {
		filterSpace, err = session.resolveSpace(ctx, *spaceRef)
		if err != nil {
			return err
		}
	}
	value, err := decodeObject(body)
	if err != nil {
		return err
	}
	var crews []map[string]any
	for _, entry := range objectsAt(value, "entries") {
		if field(entry, "type") != "crew" {
			continue
		}
		if filterSpace != "" && field(entry, "space_id") != filterSpace {
			continue
		}
		crews = append(crews, entry)
	}
	encoded, _ := json.Marshal(map[string]any{"crews": crews})
	return session.render(encoded, func(v map[string]any) {
		var rows [][]string
		for _, item := range objectsAt(v, "crews") {
			rows = append(rows, []string{field(item, "id"), field(item, "name"), field(item, "space_id"), field(item, "visibility")})
		}
		c.printTable([]string{"ID", "NAME", "SPACE", "VISIBILITY"}, rows)
	})
}

func (c *cli) crewGet(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("crew get", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox crew get <id> [--space <prefix|id>]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" {
		return usageError("usage: %s", usage)
	}
	if err := requireUUID("crew id", positional[0]); err != nil {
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
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/crews/"+positional[0]), nil)
	if err != nil {
		return err
	}
	return session.render(body, c.printCrew)
}

func (c *cli) crewCreate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("crew create", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "crew name (required)")
	description := fs.String("description", "", "description")
	leader := fs.String("leader", "", "leader agent id or name (required)")
	visibility := fs.String("visibility", "SHARED", "PRIVATE or SHARED")
	var memberAgents stringList
	fs.Var(&memberAgents, "agent", "member agent id or name; repeatable")
	usage := "openfox crew create [--space <prefix|id>] --name <name> --leader <agent> [--agent <agent>] [--description text] [--visibility PRIVATE|SHARED]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 0 || space == "" || strings.TrimSpace(*name) == "" || strings.TrimSpace(*leader) == "" {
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
	leaderID, err := session.resolveAgent(ctx, spaceID, *leader)
	if err != nil {
		return err
	}
	agentIDs := []string{leaderID}
	seen := map[string]bool{leaderID: true}
	for _, ref := range memberAgents {
		id, err := session.resolveAgent(ctx, spaceID, ref)
		if err != nil {
			return err
		}
		if !seen[id] {
			seen[id] = true
			agentIDs = append(agentIDs, id)
		}
	}
	body := map[string]any{
		"name":            strings.TrimSpace(*name),
		"description":     *description,
		"visibility":      strings.ToUpper(strings.TrimSpace(*visibility)),
		"leader_agent_id": leaderID,
		"agent_ids":       agentIDs,
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/crews"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printCrew)
}

func (c *cli) crewUpdate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("crew update", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "new crew name")
	description := fs.String("description", "", "new description")
	instructions := fs.String("instructions", "", "new crew instructions")
	instructionsFile := fs.String("instructions-file", "", "read new crew instructions from file")
	usage := "openfox crew update <id> [--space <prefix|id>] [--name n] [--description d] [--instructions text | --instructions-file file]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	set := visited(fs)
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" || !(set["name"] || set["description"] || set["instructions"] || set["instructions-file"]) {
		return usageError("usage: %s", usage)
	}
	if err := requireUUID("crew id", positional[0]); err != nil {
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
	crewURL := session.orgPath("spaces/" + spaceID + "/crews/" + positional[0])
	currentRaw, err := session.get(ctx, crewURL, nil)
	if err != nil {
		return err
	}
	current, err := decodeObject(currentRaw)
	if err != nil {
		return err
	}
	patch := map[string]any{"version": json.Number(field(current, "version"))}
	if set["name"] {
		patch["name"] = strings.TrimSpace(*name)
	}
	if set["description"] {
		patch["description"] = *description
	}
	if set["instructions"] || set["instructions-file"] {
		text, err := c.readTextOrFile(*instructions, *instructionsFile)
		if err != nil {
			return err
		}
		patch["instructions"] = text
	}
	response, err := session.write(ctx, http.MethodPatch, crewURL, patch, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printCrew)
}
