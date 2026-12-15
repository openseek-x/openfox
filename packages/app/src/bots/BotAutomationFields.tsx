import { useT } from "@openfox/i18n";
import type { BotAutomation } from "@openfox/api";
import {
  Button,
  Checkbox,
  Field,
  Select,
  Textarea,
  TextInput,
} from "@openfox/ui";
import { useStatuses } from "../tasks/queries";
import { useSpaces } from "../agents/queries";
import { useConversations } from "../conversations/queries";
import { conversationTitle } from "../conversations/model";
import {
  defaultSchedule,
  newTriggerDraft,
  isTriggerValid,
  scheduleConfig,
  MAX_COMMENT_LENGTH,
} from "../automations/model";
import { ScheduleEditor, browserTimezone } from "../automations/ScheduleEditor";
import { botError, useBotChats } from "./queries";

const kinds = ["schedule", "once", "task_status", "comment"] as const;
const targets = ["main", "new", "conversation"] as const;
export const kindLabel = (kind: BotAutomation["kind"]) =>
  kind === "once" ? "bots.once" : (`automations.trigger.kind.${kind}` as const);
export const targetLabel = {
  main: "bots.mainChat",
  new: "bots.newChat",
  conversation: "bots.destinationChat",
} as const;

export function emptyAutomation(): BotAutomation {
  return {
    title: "",
    prompt: "",
    enabled: true,
    kind: "schedule",
    result_target: "main",
    config: { schedule: scheduleConfig(defaultSchedule(browserTimezone())) },
  };
}
export function validAutomation(item: BotAutomation) {
  if (
    !item.title.trim() ||
    !item.prompt.trim() ||
    (item.result_target === "conversation" && !item.conversation_id)
  )
    return false;
  if (item.kind === "once")
    return !!item.deadline && Date.parse(item.deadline) > Date.now();
  const draft = newTriggerDraft(item.kind, "", browserTimezone());
  return isTriggerValid({
    ...draft,
    schedule: { ...draft.schedule, ...item.config.schedule },
    contains: item.config.contains ?? "",
    statusIds: item.config.status_ids ?? [],
  });
}

function StatusChoices({
  org,
  ids,
  change,
}: {
  org: string;
  ids: string[];
  change: (ids: string[]) => void;
}) {
  const t = useT();
  const statuses = useStatuses(org);
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-2 font-medium">
        {t("automations.status.label")}
      </legend>
      {statuses.isError ? (
        <p role="alert">{botError(statuses.error)}</p>
      ) : (
        !statuses.data?.length && (
          <p>
            {t(
              statuses.isPending
                ? "bots.loading"
                : "automations.status.noOptions",
            )}
          </p>
        )
      )}
      {statuses.data?.map((status) => (
        <label key={status.id} className="flex items-center gap-2">
          <Checkbox
            checked={ids.includes(status.id)}
            onChange={(event) =>
              change(
                event.target.checked
                  ? [...ids, status.id]
                  : ids.filter((id) => id !== status.id),
              )
            }
          />
          {status.name}
        </label>
      ))}
    </fieldset>
  );
}

function Destination({
  org,
  bot,
  id,
  change,
}: {
  org: string;
  bot?: string;
  id?: string;
  change: (value: string) => void;
}) {
  const t = useT();
  const chats = useBotChats(org, bot ?? "", !!bot);
  const conversations = useConversations(org);
  const options = new Map<string, string>();
  for (const chat of chats.data ?? [])
    options.set(chat.id, chat.title || t("bots.newChat"));
  for (const chat of conversations.list)
    options.set(chat.id, conversationTitle(chat) || t("chat.untitled"));
  return (
    <Field label={t("bots.destinationChat")}>
      <Select
        role="combobox"
        value={id ?? null}
        onChange={change}
        options={Array.from(options, ([value, label]) => ({ value, label }))}
      />
      {conversations.hasNextPage && (
        <Button
          variant="ghost"
          disabled={conversations.isFetchingNextPage}
          onClick={() => void conversations.fetchNextPage()}
        >
          {t("tasks.detail.loadMoreConversations")}
        </Button>
      )}
      {(chats.isError || conversations.isError) && (
        <p role="alert">{botError(chats.error ?? conversations.error)}</p>
      )}
    </Field>
  );
}

export function BotAutomationFields({
  org,
  bot,
  value,
  change,
  template = false,
}: {
  org: string;
  bot?: string;
  value: BotAutomation;
  change: (value: BotAutomation) => void;
  template?: boolean;
}) {
  const t = useT();
  const spaces = useSpaces(org);
  const schedule = {
    ...defaultSchedule(browserTimezone()),
    ...value.config.schedule,
  };
  const deadline = value.deadline ? new Date(value.deadline) : null;
  const localDeadline = deadline
    ? new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
  return (
    <div className="grid min-w-0 gap-3">
      <Field label={t("automations.form.titleLabel")}>
        <TextInput
          maxLength={120}
          value={value.title}
          onChange={(e) => change({ ...value, title: e.target.value })}
        />
      </Field>
      <Field label={t("automations.form.promptLabel")}>
        <Textarea
          rows={2}
          maxLength={20000}
          value={value.prompt}
          onChange={(e) => change({ ...value, prompt: e.target.value })}
        />
      </Field>
      {!template && (
        <Field label={t("bots.scopeSpace")}>
          <Select
            role="combobox"
            value={value.space_id ?? ""}
            onChange={(space_id) =>
              change({ ...value, space_id: space_id || undefined })
            }
            options={[
              { value: "", label: t("bots.anySpace") },
              ...(spaces.data ?? []).map((space) => ({
                value: space.id,
                label: space.name,
              })),
            ]}
          />
          {spaces.isError && <p role="alert">{botError(spaces.error)}</p>}
        </Field>
      )}
      <Field label={t("automations.form.triggerKindLabel")}>
        <Select
          role="combobox"
          value={value.kind}
          onChange={(kind) =>
            change({
              ...value,
              kind,
              deadline: undefined,
              config: kind === "schedule" ? emptyAutomation().config : {},
            })
          }
          options={kinds.map((kind) => ({
            value: kind,
            label: t(kindLabel(kind)),
          }))}
        />
      </Field>
      {value.kind === "schedule" && (
        <ScheduleEditor
          value={schedule}
          onChange={(next) =>
            change({ ...value, config: { schedule: scheduleConfig(next) } })
          }
        />
      )}
      {value.kind === "once" && (
        <Field label={t("bots.deadline")}>
          <TextInput
            type="datetime-local"
            value={localDeadline}
            onChange={(e) => {
              const timestamp = Date.parse(e.target.value);
              change({
                ...value,
                deadline: Number.isFinite(timestamp)
                  ? new Date(timestamp).toISOString()
                  : undefined,
              });
            }}
          />
        </Field>
      )}
      {value.kind === "task_status" && (
        <StatusChoices
          org={org}
          ids={value.config.status_ids ?? []}
          change={(status_ids) => change({ ...value, config: { status_ids } })}
        />
      )}
      {value.kind === "comment" && (
        <Field label={t("bots.keyword")}>
          <TextInput
            maxLength={MAX_COMMENT_LENGTH}
            value={value.config.contains ?? ""}
            onChange={(e) =>
              change({ ...value, config: { contains: e.target.value } })
            }
          />
        </Field>
      )}
      <Field label={t("bots.resultTarget")}>
        <Select
          role="combobox"
          value={value.result_target}
          onChange={(result_target) =>
            change({ ...value, result_target, conversation_id: undefined })
          }
          options={targets.map((target) => ({
            value: target,
            label: t(targetLabel[target]),
          }))}
        />
      </Field>
      {value.result_target === "conversation" && (
        <Destination
          org={org}
          bot={bot}
          id={value.conversation_id}
          change={(conversation_id) => change({ ...value, conversation_id })}
        />
      )}
    </div>
  );
}
