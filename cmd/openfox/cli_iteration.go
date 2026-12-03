package main

// 协作 CLI：iteration（list / get / create / update / start / complete / delete / tasks / config）。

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

func (c *cli) runIteration(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return usageError("usage: openfox iteration <list|get|create|update|start|complete|delete|tasks|config>")
	}
	switch args[0] {
	case "list":
		return ignoreHelp(c.iterationList(ctx, args[1:]))
	case "get":
		return ignoreHelp(c.iterationGet(ctx, args[1:]))
	case "create":
		return ignoreHelp(c.iterationCreate(ctx, args[1:]))
	case "update":
		return ignoreHelp(c.iterationUpdate(ctx, args[1:]))
	case "start":
		return ignoreHelp(c.iterationStart(ctx, args[1:]))
	case "complete":
		return ignoreHelp(c.iterationComplete(ctx, args[1:]))
	case "delete":
		return ignoreHelp(c.iterationDelete(ctx, args[1:]))
	case "tasks":
		return ignoreHelp(c.iterationTasks(ctx, args[1:]))
	case "config":
		return ignoreHelp(c.iterationConfig(ctx, args[1:]))
	}
	return usageError("unknown iteration command %q", args[0])
}

func (c *cli) printIteration(item map[string]any) {
	c.printPairs([][2]string{
		{"id", field(item, "id")},
		{"number", field(item, "number")},
		{"name", field(item, "name")},
		{"status", field(item, "status")},
		{"start", field(item, "start_date")},
		{"end", field(item, "end_date")},
		{"version", field(item, "version")},
		{"description", field(item, "description")},
	})
}

func (c *cli) iterationList(ctx context.Context, args []string) error {
	cf, pf := &commonFlags{}, &pageFlags{}
	fs := flag.NewFlagSet("iteration list", flag.ContinueOnError)
	cf.register(fs, true)
	pf.register(fs)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	status := fs.String("status", "", "planned|active|completed|canceled")
	usage := "openfox iteration list [--space <prefix|id>] [--status planned|active|completed] [--limit n] [--cursor c] [--all]"
	positional, err := c.parsePaged(fs, cf, pf, usage, args)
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
	if *status != "" {
		query.Set("status", strings.ToLower(strings.TrimSpace(*status)))
	}
	body, err := session.listPage(ctx, session.orgPath("spaces/"+spaceID+"/iterations"), query, "iterations", "cursor", pf)
	if err != nil {
		return err
	}
	return session.render(body, func(value map[string]any) {
		var rows [][]string
		for _, item := range objectsAt(value, "iterations") {
			rows = append(rows, []string{
				field(item, "id"), field(item, "number"), field(item, "name"),
				field(item, "status"), field(item, "start_date"), field(item, "end_date"),
			})
		}
		c.printTable([]string{"ID", "NO", "NAME", "STATUS", "START", "END"}, rows)
	})
}

func (c *cli) iterationGet(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration get", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox iteration get <id|number|name> [--space <prefix|id>]"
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
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body, err := session.get(ctx, session.orgPath("spaces/"+spaceID+"/iterations/"+field(iter, "id")), nil)
	if err != nil {
		return err
	}
	return session.render(body, c.printIteration)
}

func (c *cli) iterationCreate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration create", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "iteration name (required)")
	description := fs.String("description", "", "description")
	startDate := fs.String("start-date", "", "start date YYYY-MM-DD (required)")
	endDate := fs.String("end-date", "", "end date YYYY-MM-DD (required)")
	usage := "openfox iteration create [--space <prefix|id>] --name <name> --start-date YYYY-MM-DD --end-date YYYY-MM-DD [--description text]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 0 || space == "" || strings.TrimSpace(*name) == "" || *startDate == "" || *endDate == "" {
		return usageError("usage: %s", usage)
	}
	if err := checkDate("start-date", *startDate); err != nil {
		return err
	}
	if err := checkDate("end-date", *endDate); err != nil {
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
	body := map[string]any{
		"name":        strings.TrimSpace(*name),
		"description": *description,
		"start_date":  *startDate,
		"end_date":    *endDate,
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/iterations"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printIteration)
}

func (c *cli) iterationUpdate(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration update", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	name := fs.String("name", "", "new iteration name")
	description := fs.String("description", "", "new description")
	startDate := fs.String("start-date", "", "new start date YYYY-MM-DD")
	endDate := fs.String("end-date", "", "new end date YYYY-MM-DD")
	usage := "openfox iteration update <id|number|name> [--space <prefix|id>] [--name n] [--description d] [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD]"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	set := visited(fs)
	metaChanged := set["name"] || set["description"]
	dateChanged := set["start-date"] || set["end-date"]
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" || (!metaChanged && !dateChanged) {
		return usageError("usage: %s", usage)
	}
	if set["start-date"] {
		if err := checkDate("start-date", *startDate); err != nil {
			return err
		}
	}
	if set["end-date"] {
		if err := checkDate("end-date", *endDate); err != nil {
			return err
		}
	}
	session, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	spaceID, err := session.resolveSpace(ctx, space)
	if err != nil {
		return err
	}
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	iterURL := session.orgPath("spaces/" + spaceID + "/iterations/" + field(iter, "id"))
	var latestRaw []byte
	if metaChanged {
		patch := map[string]any{"version": json.Number(field(iter, "version"))}
		if set["name"] {
			patch["name"] = strings.TrimSpace(*name)
		}
		if set["description"] {
			patch["description"] = *description
		}
		latestRaw, err = session.write(ctx, http.MethodPatch, iterURL, patch, "", false)
		if err != nil {
			return err
		}
		iter, err = decodeObject(latestRaw)
		if err != nil {
			return err
		}
	}
	if dateChanged {
		patch := map[string]any{"version": json.Number(field(iter, "version"))}
		if set["start-date"] {
			patch["start_date"] = *startDate
		}
		if set["end-date"] {
			patch["end_date"] = *endDate
		}
		latestRaw, err = session.write(ctx, http.MethodPost, iterURL+"/dates", patch, "", false)
		if err != nil {
			return err
		}
	}
	return session.render(latestRaw, c.printIteration)
}

func (c *cli) iterationStart(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration start", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox iteration start <id|number|name> [--space <prefix|id>]"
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
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body := map[string]any{"version": json.Number(field(iter, "version"))}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/iterations/"+field(iter, "id")+"/start"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printIteration)
}

func (c *cli) iterationComplete(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration complete", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	moveTo := fs.String("move-unfinished", "backlog", "backlog|next|target")
	targetIter := fs.String("target-iteration", "", "target iteration id, number or name (when --move-unfinished target)")
	usage := "openfox iteration complete <id|number|name> [--space <prefix|id>] [--move-unfinished backlog|next|target] [--target-iteration ref]"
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
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	body := map[string]any{
		"version":            json.Number(field(iter, "version")),
		"move_unfinished_to": strings.ToLower(strings.TrimSpace(*moveTo)),
	}
	if *targetIter != "" {
		target, err := session.resolveIteration(ctx, spaceID, *targetIter)
		if err != nil {
			return err
		}
		body["target_iteration_id"] = field(target, "id")
	}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/iterations/"+field(iter, "id")+"/complete"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, c.printIteration)
}

func (c *cli) iterationDelete(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration delete", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	usage := "openfox iteration delete <id|number|name> [--space <prefix|id>]"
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
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	_, err = session.call(ctx, cliclient.Request{
		Method: http.MethodDelete,
		Path:   session.orgPath("spaces/" + spaceID + "/iterations/" + field(iter, "id")),
		Query:  url.Values{"version": {field(iter, "version")}},
	})
	if err != nil {
		return err
	}
	payload, _ := json.Marshal(map[string]any{"deleted": true, "id": field(iter, "id"), "name": field(iter, "name")})
	return session.render(payload, func(map[string]any) {
		fmt.Fprintf(c.stdout, "Iteration %s deleted.\n", field(iter, "name"))
	})
}

func (c *cli) iterationTasks(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration tasks", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	var addList, removeList stringList
	fs.Var(&addList, "add", "task display id or UUID to add; repeatable")
	fs.Var(&removeList, "remove", "task display id or UUID to remove; repeatable")
	usage := "openfox iteration tasks <id|number|name> [--space <prefix|id>] (--add <OPEN-1> | --remove <OPEN-1>)"
	positional, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	space := c.defaultSpace(*spaceRef)
	if len(positional) != 1 || space == "" || (len(addList) == 0 && len(removeList) == 0) || (len(addList) > 0 && len(removeList) > 0) {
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
	iter, err := session.resolveIteration(ctx, spaceID, positional[0])
	if err != nil {
		return err
	}
	action := "add"
	refs := addList
	if len(removeList) > 0 {
		action = "remove"
		refs = removeList
	}
	var ids []string
	for _, ref := range refs {
		for _, part := range strings.Split(ref, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			t, err := session.loadTask(ctx, part, space)
			if err != nil {
				return err
			}
			ids = append(ids, t.id)
		}
	}
	body := map[string]any{"action": action, "task_ids": ids}
	response, err := session.write(ctx, http.MethodPost, session.orgPath("spaces/"+spaceID+"/iterations/"+field(iter, "id")+"/tasks"), body, "", false)
	if err != nil {
		return err
	}
	return session.render(response, func(map[string]any) {
		fmt.Fprintf(c.stdout, "Updated %d task(s) on iteration %s (%s).\n", len(ids), field(iter, "name"), action)
	})
}

func (c *cli) iterationConfig(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("iteration config", flag.ContinueOnError)
	cf.register(fs, true)
	spaceRef := fs.String("space", "", "space prefix or id (default: OPENFOX_SPACE)")
	enabled := fs.Bool("enabled", false, "enable or disable iterations")
	mode := fs.String("mode", "", "automatic or manual")
	durationWeeks := fs.Int("duration-weeks", 0, "duration in weeks (1..8)")
	cooldownWeeks := fs.Int("cooldown-weeks", 0, "cooldown in weeks (0..3)")
	startWeekday := fs.Int("start-weekday", 0, "start weekday (0=Sunday..6=Saturday)")
	timezone := fs.String("timezone", "", "IANA timezone")
	upcomingCount := fs.Int("upcoming-count", 0, "upcoming iterations count (1..15)")
	autoAddStarted := fs.Bool("auto-add-started", false, "auto-add started tasks")
	autoAddCompleted := fs.Bool("auto-add-completed", false, "auto-add completed tasks")
	nextStartDate := fs.String("next-start-date", "", "next start date YYYY-MM-DD")
	usage := "openfox iteration config [--space <prefix|id>] [--enabled true|false] [--mode automatic|manual] [--duration-weeks n] [--cooldown-weeks n] [--start-weekday 0..6] [--timezone tz] [--upcoming-count n] [--auto-add-started true|false] [--auto-add-completed true|false] [--next-start-date YYYY-MM-DD]"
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
	settingsURL := session.orgPath("spaces/" + spaceID + "/iteration-settings")
	currentRaw, err := session.get(ctx, settingsURL, nil)
	if err != nil {
		return err
	}
	set := visited(fs)
	mutated := false
	for _, k := range []string{"enabled", "mode", "duration-weeks", "cooldown-weeks", "start-weekday", "timezone", "upcoming-count", "auto-add-started", "auto-add-completed", "next-start-date"} {
		mutated = mutated || set[k]
	}
	if !mutated {
		return session.render(currentRaw, func(v map[string]any) {
			c.printPairs([][2]string{
				{"enabled", field(v, "enabled")}, {"mode", field(v, "mode")},
				{"duration_weeks", field(v, "duration_weeks")}, {"cooldown_weeks", field(v, "cooldown_weeks")},
				{"start_weekday", field(v, "start_weekday")}, {"timezone", field(v, "timezone")},
				{"upcoming_count", field(v, "upcoming_count")}, {"version", field(v, "version")},
			})
		})
	}
	current, err := decodeObject(currentRaw)
	if err != nil {
		return err
	}
	patch := map[string]any{"version": json.Number(field(current, "version"))}
	if set["enabled"] {
		patch["enabled"] = *enabled
	}
	if set["mode"] {
		patch["mode"] = strings.ToLower(strings.TrimSpace(*mode))
	}
	if set["duration-weeks"] {
		patch["duration_weeks"] = *durationWeeks
	}
	if set["cooldown-weeks"] {
		patch["cooldown_weeks"] = *cooldownWeeks
	}
	if set["start-weekday"] {
		patch["start_weekday"] = *startWeekday
	}
	if set["timezone"] {
		patch["timezone"] = strings.TrimSpace(*timezone)
	}
	if set["upcoming-count"] {
		patch["upcoming_count"] = *upcomingCount
	}
	if set["auto-add-started"] {
		patch["auto_add_started"] = *autoAddStarted
	}
	if set["auto-add-completed"] {
		patch["auto_add_completed"] = *autoAddCompleted
	}
	if set["next-start-date"] {
		if err := checkDate("next-start-date", *nextStartDate); err != nil {
			return err
		}
		patch["next_start_date"] = *nextStartDate
	}
	response, err := session.write(ctx, http.MethodPatch, settingsURL, patch, "", false)
	if err != nil {
		return err
	}
	return session.render(response, func(v map[string]any) {
		c.printPairs([][2]string{
			{"enabled", field(v, "enabled")}, {"mode", field(v, "mode")},
			{"duration_weeks", field(v, "duration_weeks")}, {"timezone", field(v, "timezone")},
			{"version", field(v, "version")},
		})
	})
}
