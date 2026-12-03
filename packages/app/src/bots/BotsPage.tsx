import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Button, Dialog, Icon, TextInput, cn } from "@openfox/ui";
import type { OrganizationBot } from "@openfox/api";
import { useApi } from "../context";
import { personName, useOrgPeople } from "../tasks/queries";
import {
  botError,
  botKey,
  botPath,
  useBotAction,
  useBotChats,
  useBotSettings,
  useBots,
  useOpenChat,
} from "./queries";
import { BotAvatar } from "./BotsPanel";
import { BotForm, control } from "./BotForm";
import { BotChatPage } from "./BotChatPage";
import { BotPeople, BotGrants, BotRuns, runLabel } from "./BotManagement";

const tabsClass =
  "flex max-w-full items-center gap-4 overflow-x-auto border-b border-line-subtle";
const tabClass = (active: boolean) =>
  cn(
    "shrink-0 border-b-2 border-transparent py-2 text-body-sm text-fg-muted",
    active && "border-fg-default font-semibold text-fg-default",
  );
export function BotsPage() {
  const { orgId: org = "", botId, chatId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const settings = useBotSettings(org),
    bots = useBots(org, undefined, false, !!settings.data?.enabled);
  if (settings.isError || bots.isError)
    return (
      <p role="alert" className="p-5">
        {botError(settings.error ?? bots.error)}
      </p>
    );
  if (settings.data && !settings.data.enabled)
    return <p className="p-5">组织 Bots 已关闭。</p>;
  if (!bots.data || !settings.data)
    return (
      <p className="p-5" aria-busy="true">
        正在加载 Bots…
      </p>
    );
  const selected = bots.data.find((bot) => bot.id === botId),
    admin = settings.data.can_manage;
  if (botId && !selected && chatId)
    return <HistoricalBotChat org={org} id={botId} chatId={chatId} />;
  if (botId && !selected)
    return (
      <div className="p-6">
        <p>你没有使用此 Bot 的权限，请联系负责人。</p>
        <Link to={botPath(org)}>返回全部 Bots</Link>
      </div>
    );
  return (
    <>
      {selected ? (
        chatId ? (
          <BotChatPage key={chatId} bot={selected} org={org} chat={chatId} />
        ) : (
          <BotDetail key={selected.id} org={org} bot={selected} admin={admin} />
        )
      ) : (
        <BotList org={org} bots={bots.data} admin={admin} />
      )}
      {admin &&
        (params.get("create") === "1" ||
          (params.get("edit") === "1" && selected)) && (
          <BotForm
            org={org}
            bots={bots.data}
            bot={params.get("edit") === "1" ? selected : undefined}
            close={() =>
              setParams((previous) => {
                previous.delete("create");
                previous.delete("edit");
                return previous;
              })
            }
            saved={(id) => navigate(botPath(org, id))}
          />
        )}
    </>
  );
}
function HistoricalBotChat({
  org,
  id,
  chatId,
}: {
  org: string;
  id: string;
  chatId: string;
}) {
  const history = useBotChats(org, id);
  if (history.isLoading)
    return (
      <p aria-busy="true" className="p-5">
        正在加载历史对话…
      </p>
    );
  const chat = history.data?.find((item) => item.id === chatId);
  if (!chat)
    return <p className="p-5">你没有使用此 Bot 的权限，请联系负责人。</p>;
  return (
    <BotChatPage
      key={chatId}
      org={org}
      chat={chatId}
      bot={{
        id,
        name: chat.bot_deleted ? "已删除的 Bot" : "已停用的 Bot",
        avatar: "",
        status: "disabled",
      }}
    />
  );
}
function BotList({
  org,
  bots,
  admin,
}: {
  org: string;
  bots: OrganizationBot[];
  admin: boolean;
}) {
  const [status, setStatus] = useState("all"),
    [scope, setScope] = useState(""),
    [granted, setGranted] = useState(""),
    [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const people = useOrgPeople(org);
  const filtered = bots.filter(
    (bot) =>
      (status === "all" || bot.status === status) &&
      (!scope || bot.ask_policy === scope) &&
      (!granted || bot.grant_count > 0 === (granted === "yes")) &&
      (bot.name + " " + bot.description)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <div className="text-body-sm">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line-subtle px-4 py-2">
        <h1 className="text-lg font-bold">Bots</h1>
        <div className="flex flex-1 gap-4">
          {[
            ["all", "全部"],
            ["active", "启用中"],
            ...(admin ? [["disabled", "已停用"]] : []),
          ].map(([key, label]) => (
            <button
              key={key}
              className={tabClass(status === key)}
              onClick={() => setStatus(key!)}
            >
              {label}{" "}
              <small>
                {
                  bots.filter((bot) => key === "all" || bot.status === key)
                    .length
                }
              </small>
            </button>
          ))}
        </div>
        {admin && (
          <Link
            className="rounded-lg bg-fg-default px-3 py-1.5 text-fg-inverse"
            to="?create=1"
          >
            ＋ 新建 Bot
          </Link>
        )}
      </header>
      <div className="relative flex flex-wrap items-center gap-2 px-4 py-3">
        <Button
          variant="outline"
          size="28"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="funnel" size={14} />
          筛选
        </Button>
        {scope && (
          <button onClick={() => setScope("")}>
            {scope === "all" ? "全组织" : "指定成员"} ×
          </button>
        )}
        {granted && (
          <button onClick={() => setGranted("")}>
            {granted === "yes" ? "已授权空间" : "未授权空间"} ×
          </button>
        )}
        <div className="ml-auto max-w-full">
          <TextInput
            placeholder="搜索 Bot 名称或使命…"
            aria-label="搜索 Bots"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {open && (
          <div className="absolute left-4 top-full z-10 grid w-56 gap-3 rounded-lg border border-line-default bg-surface-card p-3 shadow-card">
            <label>
              可使用范围
              <select
                className={control}
                value={scope}
                onChange={(event) => setScope(event.target.value)}
              >
                <option value="">全部</option>
                <option value="all">全组织</option>
                <option value="members">指定成员</option>
              </select>
            </label>
            <label>
              空间授权
              <select
                className={control}
                value={granted}
                onChange={(event) => setGranted(event.target.value)}
              >
                <option value="">全部</option>
                <option value="yes">已授权空间</option>
                <option value="no">未授权空间</option>
              </select>
            </label>
            <Button onClick={() => setOpen(false)}>完成</Button>
          </div>
        )}
      </div>
      <div className="hidden grid-cols-[1.2fr_1.4fr_1fr_.9fr_.7fr_.7fr_.9fr_.7fr] gap-3 bg-surface-muted px-4 py-2 text-caption text-fg-muted md:grid">
        {[
          "Bot",
          "使命",
          "负责人",
          "可使用范围",
          "已授权空间",
          "状态",
          "最近运行",
          "操作",
        ].map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      {filtered.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          org={org}
          owner={
            people.data?.find((person) => person.id === bot.owner_id)
              ? personName(
                  people.data.find((person) => person.id === bot.owner_id)!,
                )
              : "—"
          }
          admin={admin}
        />
      ))}
      {!filtered.length && (
        <div className="p-12 text-center text-fg-muted">
          {bots.length ? "没有匹配的 Bots" : "暂无可用 Bot"}
        </div>
      )}
    </div>
  );
}
function BotRow({
  org,
  bot,
  owner,
  admin,
}: {
  org: string;
  bot: OrganizationBot;
  owner: string;
  admin: boolean;
}) {
  const chat = useOpenChat(org, bot.id);
  return (
    <div className="grid grid-cols-2 items-center gap-2 border-b border-line-subtle px-4 py-3 md:grid-cols-[1.2fr_1.4fr_1fr_.9fr_.7fr_.7fr_.9fr_.7fr] md:gap-3">
      <Link
        className="flex min-w-0 items-center gap-2 font-semibold"
        to={botPath(org, bot.id)}
      >
        <BotAvatar bot={bot} />
        <span className="truncate">{bot.name}</span>
      </Link>
      <span className="truncate text-fg-muted">
        {bot.description || bot.instructions || "—"}
      </span>
      <span className="truncate">{owner}</span>
      <span>{bot.ask_policy === "all" ? "全组织" : "指定成员"}</span>
      <span>{bot.grant_count} 个空间</span>
      <span className="text-fg-muted">
        {bot.status === "active" ? "启用中" : "已停用"}
      </span>
      <span className="truncate text-fg-muted">
        {bot.last_run_at ? new Date(bot.last_run_at).toLocaleString() : "—"}
      </span>
      <div className="flex gap-2">
        <button
          disabled={bot.status === "disabled" || chat.isPending}
          onClick={() => chat.mutate(true)}
        >
          私聊
        </button>
        {admin && <Link to={botPath(org, bot.id) + "?tab=grants"}>授权</Link>}
      </div>
      {chat.isError && <p role="alert">{botError(chat.error)}</p>}
    </div>
  );
}
function BotDetail({
  org,
  bot,
  admin,
}: {
  org: string;
  bot: OrganizationBot;
  admin: boolean;
}) {
  const [params, setParams] = useSearchParams(),
    navigate = useNavigate(),
    api = useApi();
  const [dismissed, setDismissed] = useState(false),
    [deleting, setDeleting] = useState(false),
    [confirmation, setConfirmation] = useState("");
  const tabs = [
    ["home", "主页"],
    ...(admin
      ? [
          ["grants", "空间授权 (" + bot.grant_count + ")"],
          ["members", "可使用成员"],
        ]
      : []),
    ["runs", "运行记录"],
    ...(admin ? [["settings", "设置"]] : []),
  ];
  const tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? "home";
  const chats = useBotChats(org, bot.id, tab === "home"),
    chat = useOpenChat(org, bot.id);
  const runs = useQuery({
    queryKey: [...botKey(org), bot.id, "runs", {}],
    queryFn: () => api.bots.runs(org, bot.id),
    enabled: tab === "home",
    refetchInterval: 10000,
  });
  const active = runs.data?.filter((run) => !run.finished_at) ?? [];
  const toggle = useBotAction(org, () =>
    api.bots.update(org, bot.id, {
      status: bot.status === "active" ? "disabled" : "active",
    }),
  );
  const remove = useBotAction(
    org,
    () => api.bots.remove(org, bot.id, confirmation),
    () => navigate(botPath(org)),
  );
  return (
    <div className="p-4 text-body-sm sm:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <BotAvatar bot={bot} size={42} />
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold">{bot.name}</h1>
          <span className="text-fg-muted">
            {bot.status === "active" ? "启用中" : "已停用"} ·
            私聊，或在对话中输入 @{bot.name}
          </span>
        </div>
        <Button
          disabled={bot.status !== "active" || chat.isPending}
          onClick={() => chat.mutate(true)}
        >
          打开主对话
        </Button>
      </header>
      <nav aria-label="Bot 详情" className={tabsClass}>
        {tabs.map(([key, label]) => (
          <button
            key={key}
            className={tabClass(tab === key)}
            onClick={() => setParams({ tab: key! })}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="mt-5 space-y-4 [&_h2]:mb-2 [&_h2]:font-semibold">
        {tab === "home" && (
          <>
            <section className="rounded-xl border border-line-subtle p-4">
              <h2>需要你</h2>
              {admin && bot.grant_count === 0 && !dismissed ? (
                <>
                  <p className="mb-3 text-fg-secondary">
                    这个 Bot 还不能访问任何空间数据。
                  </p>
                  <Button
                    size="28"
                    onClick={() => setParams({ tab: "grants" })}
                  >
                    前往空间授权
                  </Button>{" "}
                  <Button
                    size="28"
                    variant="ghost"
                    onClick={() => setDismissed(true)}
                  >
                    忽略
                  </Button>
                </>
              ) : (
                <p className="text-fg-muted">暂时没有需要你处理的事项</p>
              )}
            </section>
            <section className="rounded-xl border border-line-subtle p-4">
              <h2>进行中</h2>
              {runs.isError ? (
                <p role="alert">{botError(runs.error)}</p>
              ) : active.length ? (
                active.map((run) => (
                  <div key={run.id}>
                    {run.entry === "dm" ? "私聊" : "对话提及"} · {runLabel(run)}
                  </div>
                ))
              ) : (
                <p className="text-fg-muted">暂无进行中的运行</p>
              )}
            </section>
            <section className="rounded-xl border border-line-subtle p-4">
              <div className="flex justify-between">
                <h2>最近对话</h2>
                <button
                  disabled={bot.status === "disabled" || chat.isPending}
                  onClick={() => chat.mutate(false)}
                >
                  ＋ 新建对话
                </button>
              </div>
              {chats.data
                ?.slice()
                .sort((left, right) =>
                  right.updated_at.localeCompare(left.updated_at),
                )
                .slice(0, 3)
                .map((item) => (
                  <Link
                    className="block border-b border-line-subtle py-2"
                    key={item.id}
                    to={botPath(org, bot.id, item.id)}
                  >
                    {item.title || "新对话"}
                  </Link>
                ))}
              {chats.data?.length === 0 && (
                <p className="text-fg-muted">暂无对话</p>
              )}
            </section>
            <section className="rounded-xl bg-surface-muted p-4">
              <h2>基本配置与权限范围</h2>
              <p>{bot.description || "暂无简介"}</p>
              <p>
                {bot.ask_policy === "all" ? "全组织可使用" : "指定成员可使用"} ·
                已授权 {bot.grant_count} 个空间
              </p>
            </section>
          </>
        )}
        {tab === "grants" && admin && <BotGrants org={org} id={bot.id} />}{" "}
        {tab === "members" && admin && <BotPeople org={org} id={bot.id} />}{" "}
        {tab === "runs" && <BotRuns org={org} id={bot.id} />}
        {tab === "settings" && admin && (
          <section className="space-y-4">
            <h2>基本配置</h2>
            <p>{bot.instructions || "尚未设置指令"}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setParams({ tab: "settings", edit: "1" })}>
                编辑 Bot
              </Button>
              <Button
                variant="outline"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(undefined)}
              >
                {bot.status === "active" ? "停用 Bot" : "启用 Bot"}
              </Button>
              <Button variant="outline" onClick={() => setDeleting(true)}>
                删除 Bot
              </Button>
            </div>
          </section>
        )}
        {[toggle, chat].some((action) => action.isError) && (
          <p role="alert">{botError(toggle.error ?? chat.error)}</p>
        )}
      </div>
      {deleting && (
        <Dialog
          open
          title="删除 Bot"
          onClose={() => setDeleting(false)}
          footer={
            <Button
              disabled={confirmation !== bot.name || remove.isPending}
              onClick={() => remove.mutate(undefined)}
            >
              确认删除
            </Button>
          }
        >
          <label>
            输入「{bot.name}」确认删除
            <TextInput
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          {remove.isError && <p role="alert">{botError(remove.error)}</p>}
        </Dialog>
      )}
    </div>
  );
}
