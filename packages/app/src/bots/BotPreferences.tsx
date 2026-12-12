import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BotMemory } from "@openfox/api";
import { useT } from "@openfox/i18n";
import { Button, Field, Select } from "@openfox/ui";
import { useApi } from "../context";
import { botError, botKey, useBotAction } from "./queries";

const preferenceFields = [
  {
    key: "回复语言",
    label: "bots.language",
    options: [
      ["中文", "bots.chinese"],
      ["英文", "bots.english"],
    ],
  },
  {
    key: "日期格式",
    label: "bots.dateFormat",
    options: [
      ["YYYY-MM-DD", null],
      ["DD/MM/YYYY", null],
      ["MM/DD/YYYY", null],
    ],
  },
  {
    key: "回复风格",
    label: "bots.replyStyle",
    options: [
      ["简洁", "bots.concise"],
      ["详细", "bots.detailed"],
    ],
  },
] as const;

export function BotPreferences({ org, bot }: { org: string; bot: string }) {
  const t = useT();
  const api = useApi();
  const memory = useQuery({
    queryKey: [...botKey(org), bot, "memory"],
    queryFn: () => api.bots.memory(org, bot),
  });
  const [draft, setDraft] = useState<BotMemory>();
  const save = useBotAction(
    org,
    (next: BotMemory | null) =>
      next === null
        ? api.bots.clearMemory(org, bot)
        : api.bots.setMemory(org, bot, next),
    () => setDraft(undefined),
  );
  const current = draft ?? memory.data;
  return (
    <section className="grid max-w-xl gap-3 border-t border-line-subtle pt-4">
      <h3 className="font-semibold">{t("bots.preferences")}</h3>
      {memory.isError ? (
        <p role="alert">{botError(memory.error)}</p>
      ) : !current ? (
        <p>{t("bots.loading")}</p>
      ) : (
        <>
          {preferenceFields.map((field) => (
            <Field key={field.key} label={t(field.label)}>
              <Select
                role="combobox"
                value={current[field.key] ?? ""}
                disabled={save.isPending}
                onChange={(value) => {
                  const next = { ...current, [field.key]: value };
                  if (!value) delete next[field.key];
                  setDraft(next);
                }}
                options={[
                  { value: "", label: t("bots.unset") },
                  ...field.options.map(([value, label]) => ({
                    value,
                    label: label ? t(label) : value,
                  })),
                ]}
              />
            </Field>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!draft || save.isPending}
              onClick={() => draft && save.mutate(draft)}
            >
              {t("common.save")}
            </Button>
            <Button
              variant="outline"
              disabled={
                save.isPending || !Object.keys(memory.data ?? {}).length
              }
              onClick={() => save.mutate(null)}
            >
              {t("bots.clearPreferences")}
            </Button>
          </div>
        </>
      )}
      {save.isError && <p role="alert">{botError(save.error)}</p>}
    </section>
  );
}
