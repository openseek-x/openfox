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
  const query = body.match(/(?:^|\s)@([^\s@]*)$/)?.[1];
  if (query === undefined) return null;
  const options = bots.filter((bot) =>
    bot.name.toLowerCase().includes(query.toLowerCase()),
  );
  if (!options.length) return null;
  return (
    <section
      aria-label="Bots（组织级）"
      className="mb-2 max-h-40 overflow-auto rounded-lg border border-line-subtle p-2"
    >
      <h3 className="text-caption text-fg-muted">Bots（组织级）</h3>
      {options.map((bot) => (
        <button
          type="button"
          key={bot.id}
          className="block w-full rounded-md px-2 py-1 text-left hover:bg-surface-muted"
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
          {bot.name} · 组织级
        </button>
      ))}
    </section>
  );
}
