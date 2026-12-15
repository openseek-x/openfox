import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon, IconButton, cn } from "@openfox/ui";
import type { OrganizationBot } from "@openfox/api";
import {
  botError,
  botPath,
  useBots,
  useBotChats,
  useBotSettings,
  useOpenChat,
} from "./queries";
export function BotAvatar({
  bot,
  size = 24,
}: {
  bot: Pick<OrganizationBot, "avatar">;
  size?: number;
}) {
  return (
    <span
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-active text-fg-secondary"
    >
      {bot.avatar?.startsWith("https://") ? (
        <img src={bot.avatar} alt="" className="size-full object-cover" />
      ) : (
        <Icon name="robot-head" size={Math.round(size * 0.67)} />
      )}
    </span>
  );
}
const row =
  "flex min-h-9 items-center gap-2 rounded-lg px-2 text-body-sm hover:bg-surface-sidebar-hover";
function Node({
  org,
  bot,
  selected,
  chatId,
}: {
  org: string;
  bot: OrganizationBot;
  selected: boolean;
  chatId?: string;
}) {
  const [expanded, setExpanded] = useState(selected);
  const chats = useBotChats(org, bot.id, expanded),
    create = useOpenChat(org, bot.id);
  return (
    <div>
      <div
        className={cn(
          row,
          "group",
          selected && !chatId && "bg-surface-sidebar-active",
          bot.status === "disabled" && "text-fg-muted",
        )}
      >
        <button
          aria-label={(expanded ? "收起 " : "展开 ") + bot.name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-right"} size={14} />
        </button>
        <Link
          className="flex min-w-0 flex-1 items-center gap-2"
          to={botPath(org, bot.id)}
        >
          <BotAvatar bot={bot} size={22} />
          <span className="truncate">{bot.name}</span>
          {bot.running && (
            <span
              aria-label="运行中"
              className="size-2 shrink-0 rounded-full bg-info"
            />
          )}
        </Link>
        {bot.status === "active" && (
          <IconButton
            className="[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
            size="28"
            label={"新建对话 · " + bot.name}
            disabled={create.isPending}
            onClick={() => create.mutate(false)}
            icon={<Icon name="plus" size={14} />}
          />
        )}
      </div>
      {expanded && (
        <div className="ml-7 border-l border-line-subtle pl-2">
          {chats.data?.map((chat) => (
            <Link
              key={chat.id}
              to={botPath(org, bot.id, chat.id)}
              aria-current={chatId === chat.id ? "page" : undefined}
              className={cn(
                row,
                chatId === chat.id && "bg-surface-sidebar-active",
              )}
            >
              <Icon name="message" size={14} />
              {chat.title || "新对话"}
            </Link>
          ))}
          {chats.isSuccess &&
            !chats.data?.length &&
            bot.status === "active" && (
              <button
                className={row}
                disabled={create.isPending}
                onClick={() => create.mutate(true)}
              >
                打开主对话
              </button>
            )}
        </div>
      )}
      {create.isError && <p role="alert">{botError(create.error)}</p>}
    </div>
  );
}
export function BotsPanel({ org }: { org: string }) {
  const { botId, chatId } = useParams();
  const settings = useBotSettings(org),
    bots = useBots(org, undefined, false, !!settings.data?.enabled);
  return (
    <nav
      aria-label="Bots 面板"
      className="min-w-0 flex-1 overflow-y-auto p-2.5"
    >
      <div className="mb-3 flex items-center justify-between px-2">
        <strong>Bots</strong>
        {settings.data?.can_manage && settings.data.enabled && (
          <Link
            to={botPath(org) + "?create=1"}
            aria-label="新建 Bot"
            className="rounded-lg border border-line-default p-1"
          >
            <Icon name="plus" size={16} />
          </Link>
        )}
      </div>
      <Link
        className={cn(row, !botId && "bg-surface-sidebar-active")}
        to={botPath(org)}
      >
        <Icon name="layout-grid" size={17} />
        全部 Bots
        <span className="ml-auto text-caption tabular-nums text-fg-muted">
          {bots.data?.length}
        </span>
      </Link>
      {(["active", "disabled"] as const).map((status) => {
        const items = bots.data?.filter((bot) => bot.status === status) ?? [];
        if (!items.length) return null;
        return (
          <section key={status}>
            <h3 className="mb-1 mt-5 px-2 text-caption text-fg-muted">
              {status === "active" ? "我的 Bots" : "已停用"}
            </h3>
            {items.map((bot) => (
              <Node
                key={bot.id + String(bot.id === botId)}
                org={org}
                bot={bot}
                selected={bot.id === botId}
                chatId={chatId}
              />
            ))}
          </section>
        );
      })}
    </nav>
  );
}
