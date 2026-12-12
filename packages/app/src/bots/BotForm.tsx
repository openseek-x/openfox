import { useState } from "react";
import {
  Button,
  Dialog,
  Field,
  Select,
  Switch,
  TextInput,
  Textarea,
} from "@openfox/ui";
import { useQuery } from "@tanstack/react-query";
import { BotAutomationFields, validAutomation } from "./BotAutomationFields";
import {
  isApiError,
  type OrganizationBot,
  type BotMembers,
  type BotAutomation,
} from "@openfox/api";
import { useT } from "@openfox/i18n";
import { isOrgAdmin } from "../spaces/queries";
import { useDevices } from "../computers/queries";
import { useMemberDetails } from "../organization/MembersSettingsPage";
import { useApi } from "../context";
import { botError, botKey, useBotAction } from "./queries";
export const control =
  "min-h-9 w-full rounded-lg border border-line-default bg-surface-card px-2 text-body";
export function MembersInput({
  value,
  change,
  org,
}: {
  org: string;
  value: BotMembers;
  change: (v: BotMembers) => void;
}) {
  const people = useMemberDetails(org);
  return (
    <div>
      <label className="block">
        可使用成员
        <select
          className={control}
          value={value.ask_policy}
          onChange={(e) =>
            change({
              ...value,
              ask_policy: e.target.value === "members" ? "members" : "all",
            })
          }
        >
          <option value="all">全组织</option>
          <option value="members">指定成员</option>
        </select>
      </label>
      {value.ask_policy === "members" && (
        <div className="my-2 max-h-40 overflow-y-auto">
          {(people.data ?? []).map((person) => (
            <label className="flex items-center gap-2 p-1" key={person.user_id}>
              <input
                type="checkbox"
                checked={value.member_ids.includes(person.user_id)}
                onChange={(e) =>
                  change({
                    ...value,
                    member_ids: e.target.checked
                      ? [...value.member_ids, person.user_id]
                      : value.member_ids.filter((id) => id !== person.user_id),
                  })
                }
              />
              {person.full_name || person.email}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
export function BotForm({
  org,
  bot,
  bots,
  close,
  saved,
}: {
  org: string;
  bot?: OrganizationBot;
  bots: OrganizationBot[];
  close: () => void;
  saved: (id: string) => void;
}) {
  const t = useT();
  const api = useApi(),
    devices = useDevices(org),
    people = useMemberDetails(org);
  const [name, setName] = useState(bot?.name ?? ""),
    [description, setDescription] = useState(bot?.description ?? ""),
    [instructions, setInstructions] = useState(bot?.instructions ?? ""),
    [avatar, setAvatar] = useState(bot?.avatar ?? ""),
    [owner, setOwner] = useState(bot?.owner_id ?? ""),
    [device, setDevice] = useState(bot?.device_id ?? ""),
    [runtime, setRuntime] = useState(bot?.runtime ?? ""),
    [model, setModel] = useState(String(bot?.model_config?.model ?? ""));
  const [members, setMembers] = useState<BotMembers>({
    ask_policy: "all",
    member_ids: [],
  });
  const [serverConflict, setServerConflict] = useState("");
  const [writeConfirm, setWriteConfirm] = useState(bot?.write_confirm ?? true);
  const templates = useQuery({
    queryKey: [...botKey(org), "templates"],
    queryFn: () => api.bots.templates(org),
    enabled: !bot,
    retry: false,
  });
  const [templateName, setTemplateName] = useState("");
  const [recommendation, setRecommendation] = useState<BotAutomation>();
  const [rejectedOwner, setRejectedOwner] = useState<string>();
  const administrators = (people.data ?? []).filter((person) =>
    isOrgAdmin(person.role),
  );
  const invalidOwner =
    owner === rejectedOwner ||
    (!!owner &&
      !!people.data &&
      !administrators.some((person) => person.user_id === owner));
  const save = useBotAction(
    org,
    async () => {
      const fields = {
        ...(!bot || writeConfirm !== bot.write_confirm
          ? { write_confirm: writeConfirm }
          : {}),
        name: name.trim(),
        avatar,
        description,
        instructions,
        owner_id: owner || undefined,
        device_id: device,
        runtime,
        model_config: {
          ...bot?.model_config,
          ...(model.trim() ? { model: model.trim() } : {}),
        },
      };
      if (!model.trim()) delete fields.model_config.model;
      try {
        if (bot) {
          await api.bots.update(org, bot.id, fields);
          return bot.id;
        }
        return (
          await api.bots.create(org, {
            ...fields,
            ...members,
            ...(recommendation
              ? {
                  recommended_automation: { ...recommendation, enabled: false },
                }
              : {}),
            member_ids: members.ask_policy === "all" ? [] : members.member_ids,
          })
        ).id;
      } catch (error) {
        if (isApiError(error) && error.code === "BOT_NAME_CONFLICT")
          setServerConflict(name.trim().toLowerCase());
        if (isApiError(error, "BOT_OWNER_INVALID")) {
          setRejectedOwner(owner);
          void people.refetch();
        }
        throw error;
      }
    },
    saved,
  );
  const normal = name.trim().toLowerCase();
  const duplicate =
    !!normal &&
    (normal === serverConflict ||
      bots.some(
        (other) => other.id !== bot?.id && other.name.toLowerCase() === normal,
      ));
  return (
    <Dialog
      open
      width={540}
      onClose={save.isPending ? undefined : close}
      title={bot ? "编辑 Bot" : "新建 Bot"}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={save.isPending}>
            取消
          </Button>
          <Button
            disabled={
              !normal ||
              duplicate ||
              invalidOwner ||
              save.isPending ||
              (!!recommendation && !validAutomation(recommendation))
            }
            onClick={() => save.mutate(undefined)}
          >
            {bot ? "保存" : "创建"}
          </Button>
        </>
      }
    >
      <div className="grid max-h-[65vh] gap-3 overflow-auto px-1 py-1 text-body-sm">
        {!bot && (
          <Field label={t("bots.template")}>
            <Select
              role="combobox"
              value={templateName}
              onChange={(value) => {
                const template = templates.data?.find(
                  (item) => item.name === value,
                );
                setTemplateName(value);
                setName(template?.name ?? "");
                setInstructions(template?.instructions ?? "");
                setRecommendation(template?.recommended_automation);
              }}
              options={[
                { value: "", label: t("bots.blank") },
                ...(templates.data ?? []).map((item) => ({
                  value: item.name,
                  label: item.name,
                })),
              ]}
            />
            {templates.isError && (
              <p className="text-fg-muted">{t("bots.templateError")}</p>
            )}
          </Field>
        )}
        <Field
          label="名称"
          error={
            duplicate
              ? "该组织内已存在名为「" + name.trim() + "」的 Bot，请更换名称"
              : undefined
          }
        >
          <TextInput
            autoFocus
            placeholder="例如：研发周报助手"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={duplicate}
          />
        </Field>
        <Field label="使命 / 指令">
          <Textarea
            className={control + " py-2"}
            rows={3}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </Field>
        <Field label="简介">
          <TextInput
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="模型配置">
            <TextInput
              placeholder="默认模型"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          </Field>
          <Field label="默认运行目标">
            <select
              className={control}
              value={device}
              onChange={(e) => setDevice(e.target.value)}
            >
              <option value="">组织默认电脑</option>
              {devices.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Runtime">
            <TextInput
              placeholder="组织默认 Runtime"
              value={runtime}
              onChange={(e) => setRuntime(e.target.value)}
            />
          </Field>
          <Field
            label={t("bots.owner")}
            error={invalidOwner ? t("bots.invalidOwner") : undefined}
          >
            <Select
              role="combobox"
              value={owner}
              placeholder={t("bots.chooseOwner")}
              disabled={save.isPending}
              onChange={setOwner}
              options={[
                ...(!bot
                  ? [
                      {
                        value: "",
                        label: t("bots.currentAdmin"),
                        disabled: rejectedOwner === "",
                      },
                    ]
                  : []),
                ...administrators.map((person) => ({
                  value: person.user_id,
                  label: (
                    <span
                      className="block min-w-0 truncate"
                      title={person.full_name || person.email}
                    >
                      {person.full_name || person.email}
                    </span>
                  ),
                  disabled: person.user_id === rejectedOwner,
                })),
              ]}
            />
          </Field>
        </div>
        <Field label="头像地址">
          <TextInput
            type="url"
            placeholder="https://"
            value={avatar}
            onChange={(e) => setAvatar(e.target.value)}
          />
        </Field>
        {!bot && (
          <>
            {recommendation && (
              <fieldset className="min-w-0 border-t border-line-subtle pt-3">
                <legend className="font-medium">{t("bots.recommended")}</legend>
                <BotAutomationFields
                  org={org}
                  value={recommendation}
                  change={setRecommendation}
                  template
                />
              </fieldset>
            )}
            <MembersInput value={members} change={setMembers} org={org} />
            <p className="rounded-lg bg-surface-muted p-3 text-fg-secondary">
              新建的 Bot 默认没有任何空间授权，创建后可在「空间授权」中添加。
            </p>
          </>
        )}
        <div className="flex items-center justify-between gap-2">
          <span>{t("bots.writeConfirm")}</span>
          <Switch
            label={t("bots.writeConfirm")}
            checked={writeConfirm}
            onCheckedChange={setWriteConfirm}
          />
        </div>
        {save.isError &&
          !duplicate &&
          !isApiError(save.error, "BOT_OWNER_INVALID") && (
            <p role="alert" className="text-danger">
              {botError(save.error)}
            </p>
          )}
      </div>
    </Dialog>
  );
}
