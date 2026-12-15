import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Dialog } from "@openfox/ui";
import { useT } from "@openfox/i18n";
import type { BotMembers, BotRun, BotRunFilter } from "@openfox/api";
import { useApi } from "../context";
import { useSpaces } from "../agents/queries";
import { useOrgPeople, personName } from "../tasks/queries";
import { conversationPath } from "../conversations/ChatPanel";
import { directChatPath } from "../conversations/DirectChat";
import { botError, botKey, botPath, useBotAction } from "./queries";
import { control, MembersInput } from "./BotForm";
type Props = { org: string; id: string };
export function BotGrants({ org, id }: Props) {
  const api = useApi(),
    spaces = useSpaces(org);
  const grants = useQuery({
    queryKey: [...botKey(org), id, "grants"],
    queryFn: () => api.bots.grants(org, id),
  });
  const change = useBotAction(
    org,
    ({
      space,
      permission,
    }: {
      space: string;
      permission: "none" | "read" | "write";
    }) => api.bots.setGrant(org, id, space, permission),
  );
  if (grants.isError || spaces.isError)
    return <p role="alert">{botError(grants.error ?? spaces.error)}</p>;
  if (!grants.data || !spaces.data) return <p>正在加载空间授权…</p>;
  return (
    <section>
      <h2>空间授权</h2>
      <p className="mb-3 text-fg-muted">
        选择 Bot 可以访问的空间。撤销授权会在下次访问时生效。
      </p>
      {spaces.data.map((space) => (
        <label
          className="flex items-center justify-between gap-3 border-b border-line-subtle py-3"
          key={space.id}
        >
          {space.name}
          <select
            className={control + " max-w-36"}
            aria-label={space.name + " 的权限"}
            disabled={change.isPending}
            value={
              grants.data.find((grant) => grant.space_id === space.id)
                ?.permission ?? "none"
            }
            onChange={(event) =>
              change.mutate({
                space: space.id,
                permission: event.target.value as "read" | "write" | "none",
              })
            }
          >
            <option value="none">无授权</option>
            <option value="read">只读</option>
            <option value="write">读写</option>
          </select>
        </label>
      ))}
      {!spaces.data.length && <p>暂无可授权空间</p>}
      {change.isError && <p role="alert">{botError(change.error)}</p>}
    </section>
  );
}
export function BotPeople({ org, id }: Props) {
  const api = useApi();
  const members = useQuery({
    queryKey: [...botKey(org), id, "members"],
    queryFn: () => api.bots.members(org, id),
  });
  const [draft, setDraft] = useState<BotMembers | null>(null);
  const change = useBotAction(
    org,
    (next: BotMembers) =>
      api.bots.setMembers(org, id, {
        ...next,
        member_ids: next.ask_policy === "all" ? [] : next.member_ids,
      }),
    () => setDraft(null),
  );
  if (members.isError) return <p role="alert">{botError(members.error)}</p>;
  if (!members.data) return <p>正在加载成员…</p>;
  return (
    <section className="max-w-xl space-y-3">
      <MembersInput org={org} value={draft ?? members.data} change={setDraft} />
      <Button
        disabled={!draft || change.isPending}
        onClick={() => draft && change.mutate(draft)}
      >
        保存成员范围
      </Button>
      {change.isError && <p role="alert">{botError(change.error)}</p>}
    </section>
  );
}
const stateLabels: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  completed: "已完成",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  waiting: "等待中",
  reserved: "已分配",
};
export const runLabel = (run: BotRun) =>
  stateLabels[run.state.toLowerCase()] ?? run.state;
export const entryLabels = {
  dm: "bots.dm",
  mention: "bots.invocation",
  summon: "bots.summon",
  automation: "automations.title",
} as const;
const waitLabels: Record<string, string> = {
  bot_space_not_granted: "Bot 未获得该空间授权",
  no_capacity: "正在等待运行容量",
  device_offline: "电脑离线",
};
export function BotRuns({ org, id }: Props) {
  const t = useT();
  const api = useApi(),
    spaces = useSpaces(org),
    people = useOrgPeople(org);
  const [filter, setFilter] = useState<BotRunFilter>({}),
    [selected, setSelected] = useState<string>();
  const runs = useQuery({
    queryKey: [...botKey(org), id, "runs", filter],
    queryFn: () => api.bots.runs(org, id, filter),
    refetchInterval: 10000,
  });
  const detail = useQuery({
    queryKey: [...botKey(org), id, "run", selected],
    queryFn: () => api.bots.run(org, id, selected!),
    enabled: !!selected,
    retry: false,
  });
  const selectedRun = detail.data;
  const conversation = selectedRun?.conversation;
  const actor = (key: string) => {
    const person = people.data?.find((person) => person.id === key);
    return person ? personName(person) : key;
  };
  const spaceName = (key: string | null) =>
    spaces.data?.find((space) => space.id === key)?.name ?? "受限空间";
  function update(key: keyof BotRunFilter, value: string) {
    setFilter((previous) => ({ ...previous, [key]: value || undefined }));
  }
  return (
    <section>
      <h2>运行记录</h2>
      <div className="my-3 flex flex-wrap gap-2">
        <select
          aria-label="入口"
          className={control + " max-w-32"}
          onChange={(event) => update("entry", event.target.value)}
        >
          <option value="">全部入口</option>
          {Object.entries(entryLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {t(label)}
            </option>
          ))}
        </select>
        <select
          aria-label="触发者"
          className={control + " max-w-40"}
          onChange={(event) => update("actor_id", event.target.value)}
        >
          <option value="">全部触发者</option>
          {people.data?.map((person) => (
            <option key={person.id} value={person.id}>
              {personName(person)}
            </option>
          ))}
        </select>
        <select
          aria-label="访问空间"
          className={control + " max-w-40"}
          onChange={(event) => update("space_id", event.target.value)}
        >
          <option value="">全部空间</option>
          {spaces.data?.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </select>
        {(["from", "until"] as const).map((key) => (
          <label key={key}>
            {key === "from" ? "开始" : "截止"}
            <input
              className={control}
              type="datetime-local"
              onChange={(event) =>
                update(
                  key,
                  event.target.value
                    ? new Date(event.target.value).toISOString()
                    : "",
                )
              }
            />
          </label>
        ))}
      </div>
      {runs.isError && <p role="alert">{botError(runs.error)}</p>}
      {runs.data?.length === 0 && <p>暂无运行记录</p>}
      {runs.data?.map((run) => (
        <button
          key={run.id}
          className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-line-subtle py-3 text-left"
          onClick={() => setSelected(run.id)}
        >
          <strong>{t(entryLabels[run.entry])}</strong>
          <span>{actor(run.actor_id)}</span>
          <span>{runLabel(run)}</span>
          <time>{new Date(run.created_at).toLocaleString()}</time>
        </button>
      ))}
      {selectedRun && (
        <Dialog open title="运行详情" onClose={() => setSelected(undefined)}>
          <div className="space-y-2 text-body-sm">
            <p>触发者 · {actor(selectedRun.actor_id)}</p>
            <p>状态 · {runLabel(selectedRun)}</p>
            {selectedRun.wait_reason && (
              <p>{waitLabels[selectedRun.wait_reason] ?? "运行正在等待处理"}</p>
            )}
            <p>
              开始 ·{" "}
              {selectedRun.started_at
                ? new Date(selectedRun.started_at).toLocaleString()
                : "尚未开始"}
            </p>
            <p>
              结束 ·{" "}
              {selectedRun.finished_at
                ? new Date(selectedRun.finished_at).toLocaleString()
                : "尚未结束"}
            </p>
            <h3>空间访问</h3>
            {selectedRun.access.map((item, index) => (
              <p key={index}>
                {spaceName(item.space_id)} ·{" "}
                {item.action === "denied"
                  ? "被拒绝"
                  : item.action === "write"
                    ? "写入"
                    : "读取"}{" "}
                ·{" "}
                {(
                  {
                    "task.create": "创建任务",
                    "task.comment": "发表评论",
                    "task.delete": "删除任务",
                  } as Record<string, string>
                )[item.object_kind] ?? item.object_kind}
                {item.object_id && (
                  <code className="ml-1 break-all">{item.object_id}</code>
                )}
              </p>
            ))}
            {!selectedRun.access.length && <p>没有空间访问记录</p>}
            {conversation && (
              <Link
                className="inline-flex underline"
                to={
                  conversation.kind === "bot"
                    ? botPath(org, conversation.bot_id, conversation.id)
                    : conversation.kind === "direct"
                      ? directChatPath(org, conversation.id)
                      : conversationPath(org, conversation.id)
                }
                onClick={() => setSelected(undefined)}
              >
                打开关联对话
              </Link>
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}
