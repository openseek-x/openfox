import { Link } from "react-router-dom";
import type { ConversationMessage } from "@openfox/api";
import { useT, type MessageKey } from "@openfox/i18n";
import { cn, Icon, type IconName } from "@openfox/ui";
import { cardFrame, record, str } from "./assistantCards";

const resourceIcons = {
  task: "square-check",
  agent: "bot",
  iteration: "repeat",
  automation: "zap",
  project: "folder",
  crew: "users",
} as const satisfies Record<string, IconName>;

const verbs = {
  create: "chat.result.created",
  update: "chat.result.updated",
  start: "chat.result.started",
  complete: "chat.result.completed",
  delete: "chat.result.deleted",
  archive: "chat.result.archived",
  run: "chat.result.triggered",
} as const satisfies Record<string, MessageKey>;

function readReceipt(value: unknown) {
  const raw = record(value);
  const action = str(raw.action);
  if (!action) return null;
  const [verb, inferredResource] = action.split("_");
  const resource = str(raw.resource_type) || inferredResource || "";
  const meta = record(raw.meta);
  const detail = [
    "status",
    "runtime",
    "model",
    "trigger_kind",
    "priority",
    "visibility",
  ]
    .map((key) => str(meta[key]))
    .find(Boolean);
  return {
    action,
    verb: verb ?? "",
    resource,
    id:
      str(raw.resource_id) ||
      (resource === "agent"
        ? str(raw.agent_id)
        : resource === "task"
          ? str(raw.task_id)
          : ""),
    space: str(raw.space_id),
    identifier: str(raw.identifier),
    name: str(raw.name),
    detail: detail ?? "",
  };
}
type Receipt = NonNullable<ReturnType<typeof readReceipt>>;

function receiptUrl(orgId: string, item: Receipt) {
  if (item.verb === "delete") return null;
  const root = `/o/${encodeURIComponent(orgId)}`;
  const id = encodeURIComponent(item.id);
  switch (item.resource) {
    case "task":
      return item.identifier
        ? `${root}/tasks/${encodeURIComponent(item.identifier)}`
        : null;
    case "agent":
      return id ? `${root}/members?contact=agent:${id}` : null;
    case "crew":
      return `${root}/settings/crews`;
    case "iteration":
    case "automation":
    case "project":
      return item.space && id
        ? `${root}/spaces/${encodeURIComponent(item.space)}/${item.resource}s/${id}`
        : null;
    default:
      return null;
  }
}

function ReceiptRow({ orgId, item }: { orgId: string; item: Receipt }) {
  const t = useT();
  const icon = Object.hasOwn(resourceIcons, item.resource)
    ? resourceIcons[item.resource as keyof typeof resourceIcons]
    : "layers";
  const verb = Object.hasOwn(verbs, item.verb)
    ? verbs[item.verb as keyof typeof verbs]
    : "chat.result.executed";
  const deleted = item.verb === "delete";
  const url = receiptUrl(orgId, item);
  const name = item.name || item.identifier || item.id;
  const identifier = item.identifier !== name ? item.identifier : "";
  const label = [identifier, name].filter(Boolean).join(" ");
  const row = "flex min-h-9 min-w-0 flex-1 items-center gap-2 px-3 py-2";
  const content = (
    <>
      <Icon name={icon} size={16} className="shrink-0 text-fg-muted" />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        {identifier && (
          <span
            title={identifier}
            className="max-w-[35%] shrink-0 truncate text-caption tabular-nums text-fg-muted"
          >
            {identifier}
          </span>
        )}
        <span
          title={name}
          className={cn(
            "min-w-0 truncate text-body-sm",
            deleted ? "text-fg-muted line-through" : "text-fg-default",
          )}
        >
          {name}
        </span>
        {item.detail && (
          <span
            title={item.detail}
            className="max-w-[30%] shrink-0 truncate text-caption text-fg-subtle"
          >
            {item.detail}
          </span>
        )}
      </span>
      <span className="shrink-0 text-caption text-fg-muted">{t(verb)}</span>
    </>
  );
  return (
    <li className="flex min-w-0">
      {url ? (
        <Link
          to={url}
          aria-label={t("chat.result.open", { name: label })}
          className={cn(
            row,
            "transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover",
          )}
        >
          {content}
        </Link>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}

export function ActionResultCard({
  message,
}: {
  message: ConversationMessage;
}) {
  const t = useT();
  const raw = record(message.payload);
  const source =
    Array.isArray(raw.actions) && raw.actions.length ? raw.actions : [raw];
  const items = source.map(readReceipt).filter((i): i is Receipt => i !== null);
  if (!items.length) return null;
  const orgId = message.organization_id;
  return (
    <section aria-label={t("chat.result.title")} className={cardFrame}>
      <ul className="divide-y divide-line-subtle">
        {items.map((item, index) => (
          <ReceiptRow
            key={`${item.action}:${item.id}:${index}`}
            orgId={orgId}
            item={item}
          />
        ))}
      </ul>
    </section>
  );
}
