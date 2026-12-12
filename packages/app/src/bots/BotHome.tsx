import { useRef, type ReactNode } from "react";
import type { MessageKey } from "@openfox/i18n";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { OrganizationBot } from "@openfox/api";
import { useI18n } from "@openfox/i18n";
import { Badge, Button, Icon, useToast } from "@openfox/ui";
import { useApi } from "../context";
import { useSpaces } from "../agents/queries";
import { useCopy } from "../tasks/parts";
import { personName, useOrgPeople } from "../tasks/queries";
import { entryLabels, runLabel } from "./BotManagement";
import {
  botError,
  botKey,
  botPath,
  useBotAction,
  useBotAutomations,
  useBotChats,
  useOpenChat,
} from "./queries";

const changeLabels: Record<string, MessageKey> = {
  body: "tasks.fields.content",
  title: "automations.form.titleLabel",
  description: "bots.descriptionField",
  acceptance: "bots.acceptanceField",
  priority: "tasks.fields.priority",
  type_id: "tasks.fields.type",
  status_id: "tasks.fields.status",
  start_date: "tasks.fields.startDate",
  due_date: "tasks.fields.dueDate",
  estimate: "bots.estimateField",
};

function Section({
  title,
  count,
  mark,
  action,
  children,
}: {
  title: string;
  count?: number;
  mark?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex min-h-9 items-center gap-2 border-y border-line-subtle bg-surface-muted px-4 text-fg-secondary">
        {mark}
        <h2 className="text-body-sm font-medium">{title}</h2>
        {count !== undefined && (
          <span className="text-caption tabular-nums">{count}</span>
        )}
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  );
}

export function BotHome({
  org,
  bot,
  admin,
  navigateTab,
  dismissed,
  dismiss,
}: {
  org: string;
  bot: OrganizationBot;
  admin: boolean;
  navigateTab: (tab: string) => void;
  dismissed: boolean;
  dismiss: () => void;
}) {
  const { t, formatRelative } = useI18n();
  const api = useApi();
  const copy = useCopy();
  const chats = useBotChats(org, bot.id);
  const createChat = useOpenChat(org, bot.id);
  const people = useOrgPeople(org);
  const spaces = useSpaces(org);
  const toast = useToast();
  const automations = useBotAutomations(org, bot.id);
  const submitted = useRef(new Set<string>());
  const confirmations = useQuery({
    queryKey: [...botKey(org), bot.id, "confirmations"],
    queryFn: () => api.bots.confirmations(org, bot.id),
    refetchInterval: 10000,
  });
  const decide = useBotAction(
    org,
    ({ id, confirm }: { id: string; confirm: boolean }) =>
      api.bots.decide(org, bot.id, id, confirm),
    (result) => {
      const denied = result.state === "denied";
      toast(
        t(
          denied
            ? "bots.decisionDenied"
            : result.state === "confirmed"
              ? "bots.decisionConfirmed"
              : "bots.decisionRejected",
        ),
        { tone: denied ? "error" : "success" },
      );
    },
  );
  const owner = people.data?.find((person) => person.id === bot.owner_id);
  const submitDecision = (id: string, confirm: boolean) => {
    if (submitted.current.has(id)) return;
    submitted.current.add(id);
    decide.mutate(
      { id, confirm },
      {
        onError: () => {
          submitted.current.delete(id);
        },
      },
    );
  };
  const runs = useQuery({
    queryKey: [...botKey(org), bot.id, "runs", {}],
    queryFn: () => api.bots.runs(org, bot.id),
    refetchInterval: 10000,
  });
  const grants = useQuery({
    queryKey: [...botKey(org), bot.id, "grants"],
    queryFn: () => api.bots.grants(org, bot.id),
    enabled: admin && bot.grant_count > 0,
  });
  const spaceLabels = grants.data?.flatMap((grant) => {
    const space = spaces.data?.find((item) => item.id === grant.space_id);
    return space
      ? [
          space.name +
            " (" +
            t(grant.permission === "write" ? "bots.write" : "bots.read") +
            ")",
        ]
      : [];
  });
  const active = runs.data?.filter((run) => !run.finished_at) ?? [];
  const recent = chats.data
    ?.slice()
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 3);
  const needsGrant =
    admin && bot.status === "active" && bot.grant_count === 0 && !dismissed;
  const model = bot.model_config?.model;
  const details = [
    {
      label: t("bots.spaces"),
      value:
        admin && spaceLabels?.length === bot.grant_count && spaceLabels.length
          ? spaceLabels.join("、")
          : t("bots.spaceCount", { n: bot.grant_count }),
      action: t("bots.manage"),
      tab: "grants",
    },
    {
      label: t("bots.people"),
      value: t(bot.ask_policy === "all" ? "bots.everyone" : "bots.members"),
      action: t("bots.edit"),
      tab: "members",
    },
    {
      label: admin ? t("bots.ownerModel") : t("bots.owner"),
      value: [
        owner ? personName(owner) : "—",
        admin
          ? (typeof model === "string" && model) || t("bots.modelDefault")
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    },
  ];
  const quiet = "px-4 py-4 text-fg-muted";
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-body-sm">
        {(bot.description || bot.instructions) && (
          <span className="min-w-0 break-words">
            {bot.description || bot.instructions}
          </span>
        )}
        <span className="min-w-0 break-words text-fg-muted">
          {t("bots.mentionHint", { name: bot.name })}
        </span>
        <Button
          variant="ghost-muted"
          size="28"
          className="ml-auto"
          leading={<Icon name="copy" size={14} />}
          onClick={() => void copy("@" + bot.name, t("bots.copied"))}
        >
          {t("bots.copy")}
        </Button>
      </div>
      <Section
        title={t("bots.needsYou")}
        count={
          confirmations.isSuccess
            ? Number(needsGrant) + confirmations.data.length
            : undefined
        }
        mark={<span className="size-2 rounded-full bg-warning" />}
      >
        {confirmations.isError ? (
          <p role="alert" className={quiet}>
            {botError(confirmations.error)}
          </p>
        ) : confirmations.isPending ? (
          <p className={quiet}>{t("bots.loading")}</p>
        ) : (
          confirmations.data.map((item) => (
            <article
              key={item.id}
              className="grid min-w-0 gap-2 border-b border-line-subtle px-4 py-3"
            >
              <h3 className="font-medium">
                {t(
                  item.kind === "task.comment"
                    ? "bots.confirmComment"
                    : item.kind === "task.create"
                      ? "bots.confirmCreate"
                      : "bots.confirmUpdate",
                )}
              </h3>
              <p className="break-words text-body-sm text-fg-muted">
                {t("bots.targetSpace", {
                  space:
                    spaces.data?.find((space) => space.id === item.space_id)
                      ?.name ?? item.space_id,
                })}{" "}
                {item.task_id && t("bots.targetTask", { task: item.task_id })}
              </p>
              {Object.keys(item.payload).length ? (
                <dl className="grid gap-1 rounded-lg bg-surface-muted p-3 text-body-sm">
                  {Object.entries(item.payload).map(([field, value]) => (
                    <div key={field} className="min-w-0">
                      <dt className="font-medium">
                        {changeLabels[field] ? t(changeLabels[field]) : field}
                      </dt>
                      <dd className="whitespace-pre-wrap break-words">
                        {typeof value === "string"
                          ? value
                          : JSON.stringify(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>{t("bots.unavailable")}</p>
              )}
              <div className="flex gap-2">
                <Button
                  size="28"
                  disabled={
                    !Object.keys(item.payload).length || decide.isPending
                  }
                  onClick={() => submitDecision(item.id, true)}
                >
                  {t("common.confirm")}
                </Button>
                <Button
                  size="28"
                  variant="outline"
                  disabled={decide.isPending}
                  onClick={() => submitDecision(item.id, false)}
                >
                  {t("bots.reject")}
                </Button>
              </div>
            </article>
          ))
        )}
        {decide.isError && (
          <p role="alert" className={quiet}>
            {botError(decide.error)}
          </p>
        )}
        {needsGrant ? (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            <p className="mr-auto">{t("bots.noGrant")}</p>
            <Button size="28" onClick={() => navigateTab("grants")}>
              {t("bots.goGrant")}
            </Button>
            <Button size="28" variant="ghost" onClick={dismiss}>
              {t("bots.ignore")}
            </Button>
          </div>
        ) : (
          confirmations.isSuccess &&
          confirmations.data.length === 0 && (
            <p className={quiet}>{t("bots.noAction")}</p>
          )
        )}
      </Section>
      <Section
        title={t("bots.inProgress")}
        count={runs.isSuccess ? active.length : undefined}
        mark={<span className="size-2 rounded-full bg-info" />}
      >
        {runs.isError ? (
          <p role="alert" className={quiet}>
            {botError(runs.error)}
          </p>
        ) : runs.isPending ? (
          <p className={quiet}>{t("bots.loading")}</p>
        ) : active.length ? (
          active.map((run) => {
            const actor = people.data?.find(
              (person) => person.id === run.actor_id,
            );
            return (
              <div
                key={run.id}
                className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-4 py-3"
              >
                <Badge tone="info" dot>
                  {runLabel(run)}
                </Badge>
                <span>{t(entryLabels[run.entry])}</span>
                {actor && <span>{personName(actor)}</span>}
                <time
                  className="ml-auto text-fg-muted"
                  dateTime={run.created_at}
                >
                  {formatRelative(run.created_at)}
                </time>
              </div>
            );
          })
        ) : (
          <p className={quiet}>{t("bots.noRuns")}</p>
        )}
      </Section>
      <Section
        title={t("bots.recent")}
        count={chats.data?.length}
        mark={<Icon name="message" size={14} />}
        action={
          <Button
            variant="ghost"
            size="28"
            leading={<Icon name="plus" size={14} />}
            disabled={bot.status !== "active" || createChat.isPending}
            onClick={() => createChat.mutate(false)}
          >
            {t("bots.newChat")}
          </Button>
        }
      >
        {chats.isError ? (
          <p role="alert" className={quiet}>
            {botError(chats.error)}
          </p>
        ) : recent?.length ? (
          recent.map((chat) => (
            <Link
              key={chat.id}
              className="flex items-center gap-2 border-b border-line-subtle px-4 py-3 hover:bg-surface-hover"
              to={botPath(org, bot.id, chat.id)}
            >
              <span className="truncate font-medium">
                {chat.title || t("bots.newChat")}
              </span>
              {chat.main && <Badge>{t("bots.mainChat")}</Badge>}
              <time
                className="ml-auto shrink-0 text-caption text-fg-muted"
                dateTime={chat.updated_at}
              >
                {formatRelative(chat.updated_at)}
              </time>
            </Link>
          ))
        ) : (
          <p className={quiet}>
            {t(chats.isPending ? "bots.loading" : "bots.noChats")}
          </p>
        )}
        {createChat.isError && (
          <p role="alert" className={quiet}>
            {botError(createChat.error)}
          </p>
        )}
      </Section>
      <Section
        title={t("automations.title")}
        count={automations.data?.length}
        action={
          <Button
            variant="ghost"
            size="28"
            onClick={() => navigateTab("automations")}
          >
            {t("bots.manage")}
          </Button>
        }
      >
        {automations.isError ? (
          <p role="alert" className={quiet}>
            {botError(automations.error)}
          </p>
        ) : automations.data?.length ? (
          automations.data.slice(0, 3).map((rule) => (
            <div
              key={rule.id}
              className="flex min-w-0 items-center gap-3 border-b border-line-subtle px-4 py-3"
            >
              <span className="min-w-0 flex-1 truncate">{rule.title}</span>
              <Badge>{t(rule.enabled ? "bots.active" : "bots.paused")}</Badge>
            </div>
          ))
        ) : (
          <p className={quiet}>
            {t(automations.isPending ? "bots.loading" : "bots.noAutomations")}
          </p>
        )}
      </Section>
      <Section
        title={t("bots.summary")}
        action={
          admin && (
            <Button
              size="28"
              variant="ghost"
              onClick={() => navigateTab("settings")}
            >
              {t("bots.manageSettings")}
            </Button>
          )
        }
      >
        <dl className="grid gap-3 p-4 sm:grid-cols-3">
          {details.map((item) => (
            <div
              key={item.label}
              className="min-w-0 rounded-lg border border-line-subtle bg-surface-muted p-3"
            >
              <dt className="text-caption text-fg-muted">{item.label}</dt>
              <dd className="mt-1 flex items-center gap-2">
                <span className="min-w-0 flex-1 break-words font-medium">
                  {item.value}
                </span>
                {admin && item.tab && (
                  <Button
                    size="28"
                    variant="ghost"
                    onClick={() => navigateTab(item.tab!)}
                  >
                    {item.action}
                  </Button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
