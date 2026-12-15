package main

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"strings"
)

func (c *cli) taskSummon(ctx context.Context, args []string) error {
	cf := &commonFlags{}
	fs := flag.NewFlagSet("task summon", flag.ContinueOnError)
	cf.register(fs, true)
	space := fs.String("space", "", "space prefix or id for a task UUID")
	agent := fs.String("agent", "", "bot:<id>")
	body := fs.String("body", "", "message for the bot")
	usage := "openfox task summon <task> --agent bot:<id> [--body text]"
	pos, err := c.parse(fs, cf, usage, args)
	if err != nil {
		return err
	}
	bot, ok := strings.CutPrefix(*agent, "bot:")
	if len(pos) != 1 || !ok || !uuidPattern.MatchString(bot) {
		return usageError("usage: %s", usage)
	}
	s, err := c.open(ctx, cf, true)
	if err != nil {
		return err
	}
	t, err := s.loadTask(ctx, pos[0], c.defaultSpace(*space))
	if err != nil {
		return err
	}
	result, err := s.write(ctx, http.MethodPost, s.orgPath("bots/"+bot+"/tasks/"+t.id+"/summon"), map[string]string{"space_id": t.space, "body": *body}, "", false)
	if err != nil {
		return err
	}
	return s.render(result, func(v map[string]any) { fmt.Fprintln(c.stdout, field(v, "id")) })
}
