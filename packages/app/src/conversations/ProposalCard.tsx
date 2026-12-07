import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConversationMessage } from "@openfox/api";
import { useT } from "@openfox/i18n";
import { Button, cn, Icon, useToast } from "@openfox/ui";
import { invalidateAgentLists } from "../agents/queries";
import { keys, useApi } from "../context";
import { cardFrame, riskActions, type Confirmation } from "./assistantCards";
import { chatErrorMessage } from "./queries";

// 按自然语序拼接摘要、去向与影响，中文句末标点后不插多余空格。
function joinSentences(parts: string[]): string {
  return parts.reduce((acc, part) => {
    const text = part.trim();
    if (!text) return acc;
    if (!acc) return text;
    return /[。！？；]$/.test(acc) ? `${acc}${text}` : `${acc} ${text}`;
  }, "");
}

export function ProposalCard({
  message,
  confirmation,
  spaceId,
}: {
  message: ConversationMessage;
  confirmation: Confirmation;
  spaceId: string;
}) {
  const t = useT();
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const orgId = message.organization_id;
  const scope = confirmation.spaceId || spaceId;
  const invalidate = (queryKey: readonly unknown[]) =>
    void client.invalidateQueries({ queryKey });
  const decision = useMutation({
    mutationFn: async (choice: "confirmed" | "cancelled") => {
      if (choice === "confirmed") {
        await api.assistant.confirmProposal(
          orgId,
          message.conversation_id,
          message.id,
        );
      } else {
        await api.assistant.cancelProposal(
          orgId,
          message.conversation_id,
          message.id,
        );
      }
      return choice;
    },
    onSuccess: (status) => {
      if (status === "cancelled") return;
      switch (confirmation.action) {
        case "archive_agent":
          invalidateAgentLists(client, orgId);
          invalidate(keys.agent(orgId, confirmation.targetId));
          break;
        case "delete_automation":
          invalidate(keys.automations(orgId, scope));
          break;
        case "complete_iteration":
        case "delete_iteration":
          invalidate(
            keys.iteration(orgId, scope, confirmation.targetId).slice(0, -1),
          );
          invalidate(keys.iterationSettings(orgId, scope));
          invalidate(keys.tasks(orgId));
          break;
        case "delete_task":
          invalidate(keys.tasks(orgId));
      }
    },
    onError: (error) => toast(chatErrorMessage(t, error), { tone: "error" }),
    onSettled: () =>
      invalidate(keys.conversationMessages(orgId, message.conversation_id)),
  });
  const [title, confirmLabel] = riskActions[confirmation.action];
  const target =
    confirmation.name || confirmation.identifier || confirmation.targetId;
  const status = decision.data ?? confirmation.status;
  if (status !== "pending") {
    return (
      <div
        role="status"
        className="inline-flex max-w-full items-center gap-1.5 text-caption text-fg-muted"
      >
        <Icon
          name={status === "confirmed" ? "check" : "x"}
          size={14}
          className="shrink-0 text-fg-muted"
        />
        <span className="shrink-0">
          {t(
            status === "confirmed"
              ? "chat.action.confirmed"
              : "chat.action.cancelled",
          )}
        </span>
        <span className="truncate" title={target}>
          {target}
        </span>
      </div>
    );
  }
  const destination = confirmation.destination
    ? t(`chat.action.${confirmation.destination}`, {
        id: confirmation.targetIterationId,
      })
    : "";
  const description = joinSentences([
    confirmation.summary,
    destination,
    confirmation.impact,
  ]);
  const confirmVariant =
    confirmation.action === "complete_iteration" ? "primary" : "danger-outline";
  return (
    <section className={cn(cardFrame, "p-3")} aria-label={t(title)}>
      <div className="flex min-w-0 items-start gap-2">
        <Icon
          name="triangle-alert"
          size={14}
          className="mt-0.5 shrink-0 text-danger"
        />
        <div className="min-w-0 flex-1 text-body-sm wrap-anywhere">
          <span className="font-medium text-fg-default">{t(title)}</span>
          <span aria-hidden="true" className="mx-1.5 text-fg-subtle">
            ·
          </span>
          {confirmation.identifier && confirmation.identifier !== target && (
            <span className="mr-1.5 tabular-nums text-fg-muted">
              {confirmation.identifier}
            </span>
          )}
          <span className="text-fg-secondary">{target}</span>
        </div>
      </div>
      {description && (
        <p className="mt-1.5 text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-fg-muted">
          {description}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {message.is_fork_history ? (
          <span className="text-caption text-fg-muted">
            {t("chat.fork.readOnly")}
          </span>
        ) : (
          <>
            <Button
              size="28"
              variant="ghost"
              disabled={decision.isPending}
              loading={decision.isPending && decision.variables === "cancelled"}
              onClick={() => decision.mutate("cancelled")}
            >
              {t("common.cancel")}
            </Button>
            <Button
              size="28"
              variant={confirmVariant}
              disabled={decision.isPending}
              loading={decision.isPending && decision.variables === "confirmed"}
              onClick={() => decision.mutate("confirmed")}
            >
              {t(confirmLabel)}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
