package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"strings"
)

func (c *cli) runBot(ctx context.Context, args []string) error {
	const usage = "openfox bot <list|view|create|edit|delete|grant|revoke|members|settings> [id] [flags]"
	if len(args) == 0 {
		return usageError("usage: %s", usage)
	}
	sub := args[0]
	flags := flag.NewFlagSet("bot "+sub, flag.ContinueOnError)
	common := &commonFlags{}
	common.register(flags, true)
	values := map[string]*string{}
	fields := []string{}
	switch sub {
	case "create", "edit":
		fields = []string{"name", "description", "instructions", "avatar", "owner-id", "runtime", "device-id", "status", "model-config"}
	case "delete":
		fields = []string{"confirm-name"}
	case "grant":
		fields = []string{"space", "permission"}
	case "revoke":
		fields = []string{"space"}
	case "members":
		fields = []string{"ask-policy", "member-ids"}
	case "settings":
		fields = []string{"enabled"}
	case "list", "view":
	default:
		return usageError("usage: %s", usage)
	}
	for _, key := range fields {
		values[key] = flags.String(key, "", strings.ReplaceAll(key, "-", " "))
	}
	positional, err := c.parse(flags, common, usage, args[1:])
	if err != nil {
		return ignoreHelp(err)
	}
	path := "bots"
	if sub == "settings" {
		path += "/settings"
	}
	needsID := sub != "list" && sub != "create" && sub != "settings"
	if needsID {
		if len(positional) != 1 {
			return usageError("bot %s requires one bot id", sub)
		}
		if err := requireUUID("bot id", positional[0]); err != nil {
			return err
		}
		path += "/" + positional[0]
	} else if len(positional) != 0 {
		return usageError("unexpected positional arguments")
	}
	var payload any
	method := http.MethodGet
	switch sub {
	case "create", "edit":
		input := map[string]any{}
		flags.Visit(func(option *flag.Flag) {
			if value, ok := values[option.Name]; ok {
				input[strings.ReplaceAll(option.Name, "-", "_")] = *value
			}
		})
		if raw, exists := input["model_config"]; exists {
			var model map[string]any
			if json.Unmarshal([]byte(raw.(string)), &model) != nil || model == nil {
				return usageError("--model-config requires a JSON object")
			}
			input["model_config"] = model
		}
		method = http.MethodPatch
		if sub == "create" {
			if strings.TrimSpace(*values["name"]) == "" {
				return usageError("bot create requires --name")
			}
			method = http.MethodPost
		}
		if len(input) == 0 {
			return usageError("bot edit requires a changed field")
		}
		payload = input
	case "delete":
		if *values["confirm-name"] == "" {
			return usageError("--confirm-name is required")
		}
		method = http.MethodDelete
		payload = map[string]string{"confirm_name": *values["confirm-name"]}
	case "grant", "revoke":
		space := *values["space"]
		if err := requireUUID("--space", space); err != nil {
			return err
		}
		path += "/space-grants/" + space
		method = http.MethodDelete
		if sub == "grant" {
			permission := *values["permission"]
			if permission != "read" && permission != "write" {
				return usageError("--permission must be read or write")
			}
			method = http.MethodPut
			payload = map[string]string{"permission": permission}
		}
	case "members":
		path += "/members"
		if policy := *values["ask-policy"]; policy != "" {
			if policy != "all" && policy != "members" {
				return usageError("--ask-policy must be all or members")
			}
			ids := []string{}
			if raw := *values["member-ids"]; raw != "" {
				ids = strings.Split(raw, ",")
				for _, id := range ids {
					if err := requireUUID("member id", id); err != nil {
						return err
					}
				}
			}
			method = http.MethodPut
			payload = map[string]any{"ask_policy": policy, "member_ids": ids}
		} else if *values["member-ids"] != "" {
			return usageError("--member-ids requires --ask-policy")
		}
	case "settings":
		if val := *values["enabled"]; val != "" {
			if val != "true" && val != "false" {
				return usageError("--enabled must be true or false")
			}
			method = http.MethodPut
			payload = map[string]bool{"enabled": val == "true"}
		}
	}
	session, err := c.open(ctx, common, true)
	if err != nil {
		return err
	}
	var body []byte
	if method == http.MethodGet {
		body, err = session.get(ctx, session.orgPath(path), nil)
	} else {
		body, err = session.write(ctx, method, session.orgPath(path), payload, "", false)
	}
	if err != nil {
		return err
	}
	if len(body) == 0 {
		return nil
	}
	return session.render(body, func(value map[string]any) {
		switch sub {
		case "list":
			var rows [][]string
			for _, bot := range objectsAt(value, "bots") {
				rows = append(rows, []string{field(bot, "id"), field(bot, "name"), field(bot, "status")})
			}
			c.printTable([]string{"ID", "NAME", "STATUS"}, rows)
		case "settings":
			c.printPairs([][2]string{{"enabled", fmt.Sprint(value["enabled"])}, {"can manage", fmt.Sprint(value["can_manage"])}})
		case "members":
			c.printPairs([][2]string{{"policy", field(value, "ask_policy")}, {"members", fmt.Sprint(value["member_ids"])}})
		case "create":
			c.printPairs([][2]string{{"id", field(value, "id")}})
		default:
			c.printPairs([][2]string{{"id", field(value, "id")}, {"name", field(value, "name")}, {"status", field(value, "status")}, {"owner", field(value, "owner_id")}})
		}
	})
}
