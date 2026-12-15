import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BotMentionMenu } from "./BotMentionMenu";
import { Link } from "react-router-dom";
import { Button, Icon } from "@openfox/ui";
import type { OrganizationBot, components } from "@openfox/api";
import { useApi } from "../context";
import { Markdown } from "../conversations/Markdown";
import {
  botError,
  botKey,
  botPath,
  useBotAction,
  useBotChats,
  useBots,
} from "./queries";
import { BotAvatar } from "./BotsPanel";
export function BotChatPage({
  org,
  bot,
  chat,
}: {
  org: string;
  bot: Pick<OrganizationBot, "avatar" | "id" | "name" | "status">;
  chat: string;
}) {
  const api = useApi(),
    chats = useBotChats(org, bot.id);
  const directory = useBots(org, undefined, true);
  const [picked, setPicked] = useState<OrganizationBot>();
  const cache = useQueryClient();
  const messageKey = [...botKey(org), bot.id, "messages", chat];
  const [body, setBody] = useState(""),
    key = useRef(""),
    scroll = useRef<HTMLDivElement>(null),
    stick = useRef(true);
  const messages = useQuery({
    queryKey: messageKey,
    queryFn: async () => {
      const previous =
        cache.getQueryData<components["schemas"]["BotMessage"][]>(messageKey) ??
        [];
      const items: components["schemas"]["BotMessage"][] = [];
      let page;
      do {
        page = await api.bots.messages(
          org,
          bot.id,
          chat,
          items.at(-1)?.seq ?? previous.at(-1)?.seq ?? 0,
        );
        items.push(...page);
      } while (page.length === 100);
      return items.length ? [...previous, ...items] : previous;
    },
    refetchInterval: 3500,
    retry: false,
  });
  const send = useBotAction(
    org,
    () =>
      api.bots.send(
        org,
        bot.id,
        chat,
        body.trim(),
        key.current || (key.current = crypto.randomUUID()),
        picked && body.includes("@" + picked.name) ? picked.id : undefined,
      ),
    () => {
      setBody("");
      setPicked(undefined);
      key.current = "";
      stick.current = true;
    },
  );
  useEffect(() => {
    if (stick.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages.data?.length]);
  const submit = () => {
    if (body.trim() && !send.isPending && bot.status === "active")
      send.mutate(undefined);
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-subtle px-5 py-3">
        <BotAvatar bot={bot} />
        <Link to={botPath(org, bot.id)} className="font-semibold">
          {bot.name}
        </Link>
        <span className="truncate text-fg-muted">
          / {chats.data?.find((item) => item.id === chat)?.title || "对话"}
        </span>
      </header>
      <div
        ref={scroll}
        onScroll={(event) => {
          const node = event.currentTarget;
          stick.current =
            node.scrollHeight - node.clientHeight - node.scrollTop < 80;
        }}
        className="flex-1 overflow-auto px-4 py-6"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {messages.isError ? (
            <p role="alert">{botError(messages.error)}</p>
          ) : messages.data?.length === 0 ? (
            <p className="py-12 text-center text-fg-muted">
              开始与 {bot.name} 的对话
            </p>
          ) : (
            messages.data?.map((message) => (
              <article
                key={message.id}
                className={
                  "max-w-[88%] " +
                  (message.author_kind === "USER" ? "self-end" : "self-start")
                }
              >
                <div className="mb-1 text-caption text-fg-muted">
                  {message.author_kind === "USER"
                    ? "你"
                    : message.author_kind === "SYSTEM"
                      ? "系统"
                      : (message.author_bot_id === bot.id
                          ? bot.name
                          : (directory.data?.find(
                              (item) => item.id === message.author_bot_id,
                            )?.name ?? "Bot")) + " · 组织级"}{" "}
                  · {new Date(message.created_at).toLocaleTimeString()}
                </div>
                <div className="rounded-xl bg-surface-muted px-4 py-2">
                  <Markdown source={message.body} />
                  {message.author_kind !== "USER" &&
                    message.body.includes("我无法访问这部分信息") && (
                      <p className="mt-2 text-body-sm text-fg-muted">
                        该内容可能不存在，或你与当前助手没有查看对应空间的权限。
                      </p>
                    )}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
      <form
        className="mx-auto mb-4 w-[calc(100%-2rem)] max-w-3xl rounded-xl border border-line-default p-3 shadow-card"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {bot.status === "active" && (
          <BotMentionMenu
            bots={directory.data ?? []}
            body={body}
            select={(item, value) => {
              setPicked(item);
              setBody(value);
              key.current = "";
            }}
          />
        )}
        <textarea
          aria-label={"给 " + bot.name + " 发消息"}
          placeholder={"给 " + bot.name + " 发消息…"}
          rows={2}
          disabled={
            send.isPending || bot.status === "disabled" || messages.isError
          }
          value={body}
          maxLength={65536}
          className="w-full resize-none bg-transparent outline-none"
          onChange={(event) => {
            key.current = "";
            setBody(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={
              !body.trim() ||
              send.isPending ||
              bot.status === "disabled" ||
              messages.isError
            }
          >
            <Icon name="arrow-up" size={14} />
            发送
          </Button>
        </div>
        {send.isError && <p role="alert">{botError(send.error)}</p>}
      </form>
    </div>
  );
}
