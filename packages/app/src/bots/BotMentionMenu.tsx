import { useT } from "@openfox/i18n";
import { Badge } from "@openfox/ui";
import { BotAvatar } from "./BotsPanel";
import type { OrganizationBot } from "@openfox/api";
export function BotMentionMenu({
  bots,
  body,
  select,
}: {
  bots: OrganizationBot[];
  body: string;
  select: (bot: OrganizationBot, next: string) => void;
}) {
  const t = useT();
  const query = body.match(/(?:^|\s)@([^\s@]*)$/)?.[1];
  if (query === undefined) return null;
  const options = bots.filter(
    (bot) =>
      bot.status === "active" &&
      bot.name.toLowerCase().includes(query.toLowerCase()),
  );
  if (!options.length) return null;
  return (
    <section
      aria-label={t("bots.groupBots")}
      className="mb-2 max-h-40 overflow-auto rounded-lg border border-line-subtle p-2"
    >
      <h3 className="text-caption text-fg-muted">{t("bots.groupBots")}</h3>
      {options.map((bot) => (
        <button
          type="button"
          key={bot.id}
          className="flex items-center gap-2 w-full rounded-md px-2 py-1 text-left hover:bg-surface-muted"
          onClick={() =>
            select(
              bot,
              body.slice(0, body.length - query.length - 1) +
                "@" +
                bot.name +
                " ",
            )
          }
        >
          <BotAvatar bot={bot} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate">{bot.name}</span>
              <Badge tone="info">{t("bots.orgBadge")}</Badge>
            </span>
            {bot.description && (
              <span className="block truncate text-caption text-fg-muted">
                {bot.description}
              </span>
            )}
          </span>
        </button>
      ))}
    </section>
  );
}
