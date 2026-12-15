import { Button } from "@openfox/ui";
import { useQueryClient } from "@tanstack/react-query";
import { keys, useApi } from "../context";
import { botError, useBotAction, useBotSettings } from "./queries";
export function BotSwitch({ org }: { org: string }) {
  const api = useApi(),
    settings = useBotSettings(org);
  const cache = useQueryClient();
  const change = useBotAction(org, async (enabled: boolean) => {
    await api.bots.toggle(org, enabled);
    await cache.invalidateQueries({ queryKey: keys.organizations });
  });
  if (!settings.data?.can_manage) return null;
  return (
    <section className="my-6 flex flex-wrap items-center justify-between gap-3 border-y border-line-subtle py-4">
      <div>
        <h3 className="font-semibold">组织 Bots</h3>
        <p className="text-body-sm text-fg-muted">
          成员可以私聊 Bot，或在对话中提及它。
        </p>
      </div>
      <Button
        role="switch"
        aria-checked={settings.data.enabled}
        disabled={change.isPending}
        onClick={() => change.mutate(!settings.data.enabled)}
      >
        {settings.data.enabled ? "已开启" : "已关闭"}
      </Button>
      {change.isError && <p role="alert">{botError(change.error)}</p>}
    </section>
  );
}
