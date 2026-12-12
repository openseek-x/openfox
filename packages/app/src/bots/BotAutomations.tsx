import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BotAutomation } from "@openfox/api";
import { useI18n } from "@openfox/i18n";
import { Button, Dialog, Switch } from "@openfox/ui";
import { useApi } from "../context";
import {
  formatDateTime,
  runStatusLabel,
  RunStatusIcon,
} from "../automations/parts";
import {
  BotAutomationFields,
  emptyAutomation,
  validAutomation,
  kindLabel,
  targetLabel,
} from "./BotAutomationFields";
import { botError, botKey, useBotAction, useBotAutomations } from "./queries";

export function BotAutomationDialog({
  org,
  bot,
  name,
  initial,
  onClose,
  onSaved,
}: {
  org: string;
  bot: string;
  name: string;
  initial: BotAutomation;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const api = useApi();
  const [draft, setDraft] = useState(initial);
  const create = useBotAction(
    org,
    (item: BotAutomation) => api.bots.createAutomation(org, bot, item),
    onSaved,
  );
  return (
    <Dialog
      open
      title={t("automations.create") + " · " + name}
      onClose={create.isPending ? undefined : onClose}
      footer={
        <>
          <Button variant="ghost" disabled={create.isPending} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!validAutomation(draft) || create.isPending}
            onClick={() => validAutomation(draft) && create.mutate(draft)}
          >
            {t("automations.form.submitCreate")}
          </Button>
        </>
      }
    >
      <div className="grid max-h-[60vh] gap-3 overflow-y-auto px-1">
        <BotAutomationFields
          org={org}
          bot={bot}
          value={draft}
          change={setDraft}
        />
        {create.isError && <p role="alert">{botError(create.error)}</p>}
      </div>
    </Dialog>
  );
}

export function BotAutomations({
  org,
  bot,
  active,
  name,
}: {
  org: string;
  bot: string;
  active: boolean;
  name: string;
}) {
  const api = useApi();
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState<BotAutomation>();
  const [selected, setSelected] = useState<BotAutomation>();
  const key = [...botKey(org), bot, "automations"];
  const list = useBotAutomations(org, bot);
  const history = useQuery({
    queryKey: [...key, selected?.id, "runs"],
    queryFn: () => api.bots.automationRuns(org, bot, selected!.id!),
    enabled: !!selected?.id,
    refetchInterval: selected ? 10000 : false,
  });
  const toggle = useBotAction(
    org,
    ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.bots.toggleAutomation(org, bot, id, enabled),
  );
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("automations.title")}</h2>
        <Button
          size="32"
          disabled={!active}
          onClick={() => {
            setDraft(emptyAutomation());
          }}
        >
          {t("automations.create")}
        </Button>
      </div>
      {list.isError ? (
        <p role="alert">{botError(list.error)}</p>
      ) : (
        !list.data?.length && (
          <p className="text-fg-muted">
            {t(list.isPending ? "bots.loading" : "bots.noAutomations")}
          </p>
        )
      )}
      {list.data?.map((item) => (
        <article
          key={item.id}
          className="flex flex-wrap items-center gap-3 border-b border-line-subtle py-3"
        >
          <div className="min-w-0 flex-1">
            <h3 className="break-words font-medium">{item.title}</h3>
            <p className="break-words text-body-sm text-fg-muted">
              {t(kindLabel(item.kind))} · {t(targetLabel[item.result_target])}
              {item.deadline && " · " + formatDateTime(locale, item.deadline)}
            </p>
          </div>
          <Button variant="ghost" size="28" onClick={() => setSelected(item)}>
            {t("bots.runs")}
          </Button>
          <Switch
            label={t("bots.enableRule", { title: item.title })}
            checked={item.enabled}
            disabled={
              !item.id || toggle.isPending || (!active && !item.enabled)
            }
            onCheckedChange={(enabled) =>
              item.id && toggle.mutate({ id: item.id, enabled })
            }
          />
        </article>
      ))}
      {toggle.isError && <p role="alert">{botError(toggle.error)}</p>}
      {draft && active && (
        <BotAutomationDialog
          org={org}
          bot={bot}
          name={name}
          initial={draft}
          onClose={() => setDraft(undefined)}
          onSaved={() => setDraft(undefined)}
        />
      )}
      {selected && (
        <Dialog
          open
          title={selected.title + " · " + t("bots.runs")}
          onClose={() => setSelected(undefined)}
        >
          <div className="max-h-[60vh] overflow-auto">
            {history.isError ? (
              <p role="alert">{botError(history.error)}</p>
            ) : (
              !history.data?.length && (
                <p>
                  {t(history.isPending ? "bots.loading" : "bots.emptyHistory")}
                </p>
              )
            )}
            {history.data?.map((run) => (
              <article
                className="grid gap-1 border-b border-line-subtle py-2"
                key={run.id}
              >
                <div className="flex items-center gap-2">
                  <RunStatusIcon status={run.status} />
                  {runStatusLabel(t, run.status)}
                  <time
                    className="ml-auto text-caption text-fg-muted"
                    dateTime={run.created_at}
                  >
                    {formatDateTime(locale, run.created_at)}
                  </time>
                </div>
                <p className="break-words">
                  {run.trigger_title || t(kindLabel(selected.kind))}
                </p>
                {run.reason && <p className="break-words">{run.reason}</p>}
                {run.conversation_id && (
                  <p className="break-all text-caption">
                    {t("bots.deliveredTo", { id: run.conversation_id })}
                  </p>
                )}
              </article>
            ))}
          </div>
        </Dialog>
      )}
    </section>
  );
}
