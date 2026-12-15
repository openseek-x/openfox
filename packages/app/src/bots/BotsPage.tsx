import { useQuery } from "@tanstack/react-query";
import { isApiError } from "@openfox/api";
import { useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  Icon,
  Popover,
  Tabs,
  TextInput,
  cn,
} from "@openfox/ui";
import type { OrganizationBot } from "@openfox/api";
import { useI18n, useT } from "@openfox/i18n";
import { BotHome } from "./BotHome";
import { BotAutomations } from "./BotAutomations";
import { BotPreferences } from "./BotPreferences";
import { useApi } from "../context";
import { personName, useOrgPeople, type Person } from "../tasks/queries";
import {
  botKey,
  botError,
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
import { BotPeople, BotGrants, BotRuns } from "./BotManagement";

const headerClass =
  "flex min-w-0 flex-wrap items-center gap-x-4 border-b border-line-subtle px-4";
const tabsClass =
  "order-last w-full min-w-0 overflow-x-auto border-0 sm:order-none sm:w-auto [&_button]:shrink-0 [&_button]:whitespace-nowrap [&_button]:sm:h-11";
const columns =
  "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.8fr)_minmax(0,.95fr)_minmax(0,.8fr)_minmax(0,.9fr)_minmax(0,.8fr)_minmax(0,1fr)_auto]";
export function BotsPage() {
  const { orgId: org = "", botId, chatId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const api = useApi();
  const t = useT();
  const settings = useBotSettings(org),
    bots = useBots(org, undefined, false, !!settings.data?.enabled);
  const listed = bots.data?.find((bot) => bot.id === botId);
  const detail = useQuery({
    queryKey: [...botKey(org), "detail", botId],
    queryFn: () => api.bots.get(org, botId!),
    enabled: !!settings.data?.enabled && bots.isSuccess && !!botId && !listed,
    retry: false,
  });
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
  const selected = listed ?? (detail.isSuccess ? detail.data : undefined);
  const admin = settings.data.can_manage;
  if (botId && !selected) {
    if (detail.isPending)
      return (
        <p className="p-5" aria-busy="true">
          {t("bots.loading")}
        </p>
      );
    const error = detail.error;
    const denied = isApiError(error) && [403, 404].includes(error.status);
    const contact =
      isApiError(error, "BOT_FORBIDDEN") &&
      error.status === 403 &&
      typeof error.details?.owner_name === "string"
        ? error.details.owner_name.trim()
        : "";
    if (chatId && denied && !contact)
      return (
        <HistoricalBotChat
          key={org + botId + chatId}
          org={org}
          id={botId}
          chatId={chatId}
        />
      );
    return (
      <div className="space-y-2 p-6">
        <p role="alert">
          {contact
            ? t("bots.restrictedOwner", { name: contact })
            : denied
              ? t("bots.restricted")
              : botError(error)}
        </p>
        <Link to={botPath(org)}>{t("bots.returnList")}</Link>
      </div>
    );
  }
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
  const t = useT();
  const filterButton = useRef<HTMLButtonElement>(null);
  const filtered = bots.filter(
    (bot) =>
      (status === "all" || bot.status === status) &&
      (!scope || bot.ask_policy === scope) &&
      (!granted || bot.grant_count > 0 === (granted === "yes")) &&
      [bot.name, bot.description, bot.instructions]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <div className="text-body-sm">
      <header className={headerClass}>
        <h1 className="min-w-0 py-2 text-body font-semibold">Bots</h1>
        <Tabs
          tabs={(
            ["all", "active", ...(admin ? ["disabled" as const] : [])] as const
          ).map((id) => ({
            id,
            label: t(`bots.${id}`),
            count: bots.filter((bot) => id === "all" || bot.status === id)
              .length,
          }))}
          className={tabsClass}
          value={status}
          label="Bots"
          onChange={setStatus}
        />
        {admin && (
          <Link
            className="ml-auto inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-fg-inverse"
            to="?create=1"
          >
            <Icon name="plus" size={14} /> {t("bots.newBot")}
          </Link>
        )}
      </header>
      <div className="relative flex flex-wrap items-center gap-2 px-4 py-3">
        <Button
          variant="outline"
          size="28"
          ref={filterButton}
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
            trailing={
              search && (
                <button
                  aria-label={t("bots.clearSearch")}
                  onClick={() => setSearch("")}
                >
                  <Icon name="x" size={14} />
                </button>
              )
            }
            placeholder="搜索 Bot 名称或使命…"
            aria-label="搜索 Bots"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {open && (
          <Popover
            open
            onOpenChange={setOpen}
            anchorRef={filterButton}
            className="grid w-56 gap-3 p-3"
          >
            <label>
              可使用范围
              <select
                aria-label={t("bots.scope")}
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
                aria-label={t("bots.grants")}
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
          </Popover>
        )}
      </div>
      <div
        className={cn(
          "hidden items-center gap-3 border-y border-line-subtle bg-surface-muted px-4 py-2 text-caption text-fg-muted lg:grid",
          columns,
        )}
      >
        {[
          "Bot",
          t("bots.mission"),
          t("bots.owner"),
          t("bots.scope"),
          t("bots.spaces"),
          t("bots.state"),
          t("bots.lastRun"),
          t("bots.actions"),
        ].map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      {filtered.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          org={org}
          owner={people.data?.find((person) => person.id === bot.owner_id)}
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
  owner?: Person;
  admin: boolean;
}) {
  const chat = useOpenChat(org, bot.id);
  const { t, formatRelative } = useI18n();
  const active = bot.status === "active";
  return (
    <article
      className={cn(
        "m-3 grid min-w-0 gap-2 rounded-lg border border-line-subtle p-3 lg:m-0 lg:items-center lg:gap-3 lg:rounded-none lg:border-x-0 lg:border-t-0 lg:px-4 lg:py-3",
        columns,
        !active && "text-fg-muted",
      )}
    >
      <Link
        className="flex min-w-0 items-center gap-2 font-semibold"
        to={botPath(org, bot.id)}
      >
        <BotAvatar bot={bot} />
        <span className="truncate">{bot.name}</span>
      </Link>
      <span
        className="truncate text-fg-muted"
        title={bot.description || bot.instructions}
      >
        {bot.description || bot.instructions || "—"}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 text-fg-muted lg:hidden">
          {t("bots.owner")}
        </span>
        {owner && (
          <Avatar name={personName(owner)} src={owner.avatar_url} size={20} />
        )}
        <span className="truncate">{owner ? personName(owner) : "—"}</span>
      </span>
      <span>
        <Badge>
          {t(bot.ask_policy === "all" ? "bots.everyone" : "bots.members")}
        </Badge>
      </span>
      <span>
        <span className="text-fg-muted lg:hidden">{t("bots.spaces")} · </span>
        {t("bots.spaceCount", { n: bot.grant_count })}
      </span>
      <span>
        <Badge variant="status" tone={active ? "success" : "muted"} small dot>
          {t(active ? "bots.active" : "bots.disabled")}
        </Badge>
      </span>
      <span className="truncate text-fg-muted">
        <span className="lg:hidden">{t("bots.lastRun")} · </span>
        {bot.last_run_at ? (
          <time
            dateTime={bot.last_run_at}
            title={new Date(bot.last_run_at).toLocaleString()}
          >
            {formatRelative(bot.last_run_at)}
          </time>
        ) : (
          "—"
        )}
      </span>
      <div className="flex items-center gap-2">
        <Button
          size="28"
          variant="outline"
          disabled={!active || chat.isPending}
          onClick={() => chat.mutate(true)}
        >
          {t("bots.dm")}
        </Button>
        {admin && (
          <Link to={botPath(org, bot.id) + "?tab=grants"}>
            {t("bots.grant")}
          </Link>
        )}
      </div>
      {chat.isError && <p role="alert">{botError(chat.error)}</p>}
    </article>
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
  const t = useT();
  const [deleting, setDeleting] = useState(false),
    [confirmation, setConfirmation] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const tabs = [
    { id: "home", label: t("bots.home") },
    ...(admin
      ? [
          { id: "grants", label: t("bots.grants"), count: bot.grant_count },
          { id: "members", label: t("bots.people") },
        ]
      : []),
    { id: "runs", label: t("bots.runs") },
    { id: "automations", label: t("automations.title") },
    ...(admin ? [{ id: "settings", label: t("bots.settings") }] : []),
  ];
  const tab = tabs.find((item) => item.id === params.get("tab"))?.id ?? "home";
  const chat = useOpenChat(org, bot.id);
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
    <div className="min-w-0 text-body-sm">
      <header className={headerClass}>
        <div className="flex min-w-0 max-w-full flex-1 items-center gap-2 py-2 sm:max-w-48 sm:flex-initial">
          <BotAvatar bot={bot} />
          {bot.status === "disabled" && (
            <Badge tone="muted">{t("bots.disabled")}</Badge>
          )}
          <h1 className="truncate text-body font-semibold" title={bot.name}>
            {bot.name}
          </h1>
        </div>
        <Tabs
          label="Bot"
          tabs={tabs}
          value={tab}
          className={tabsClass}
          onChange={(tab) => setParams({ tab })}
        />
        <Button
          size="28"
          className="ml-auto"
          leading={<Icon name="message" size={14} />}
          aria-label={t("bots.openMain")}
          disabled={bot.status !== "active" || chat.isPending}
          onClick={() => chat.mutate(true)}
        >
          {t("bots.startChat")}
        </Button>
      </header>
      <div className={tab === "home" ? "" : "p-4"}>
        {tab === "home" && (
          <BotHome
            dismissed={dismissed}
            dismiss={() => setDismissed(true)}
            org={org}
            bot={bot}
            admin={admin}
            navigateTab={(tab) => setParams({ tab })}
          />
        )}
        {tab === "grants" && admin && <BotGrants org={org} id={bot.id} />}{" "}
        {tab === "members" && admin && <BotPeople org={org} id={bot.id} />}{" "}
        {tab === "runs" && <BotRuns org={org} id={bot.id} />}
        {tab === "automations" && (
          <BotAutomations
            name={bot.name}
            org={org}
            bot={bot.id}
            active={bot.status === "active"}
          />
        )}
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
            <BotPreferences org={org} bot={bot.id} />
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
