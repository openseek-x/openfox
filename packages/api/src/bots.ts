import type { HttpClient } from "./http";
import type { components } from "./schema.gen";

type Schema = components["schemas"];
export type OrganizationBot = Schema["OrganizationBot"];
export type BotCreate = Schema["OrganizationBotCreate"];
export type BotAutomation = Schema["BotAutomation"];
export type BotMemory = Schema["BotMemory"];
export type BotConfirmation = Schema["BotConfirmation"];
export type BotTemplate = Schema["BotTemplate"];
export type BotMembers = Schema["OrganizationBotMembers"];
export type BotChat = Schema["BotChat"];
export type BotRun = Schema["BotRun"];
export type BotRunFilter = Partial<
  Record<"actor_id" | "space_id" | "entry" | "from" | "until", string>
>;

export function createBotsApi(http: HttpClient) {
  const base = (org: string) =>
    "/v1/organizations/" + encodeURIComponent(org) + "/bots";
  const path = (org: string, id: string) =>
    base(org) + "/" + encodeURIComponent(id);
  const grant = (org: string, id: string, space: string) =>
    path(org, id) + "/space-grants/" + encodeURIComponent(space);
  return {
    bots: {
      summon: (
        org: string,
        bot: string,
        task: string,
        space: string,
        body?: string,
      ) =>
        http.request<BotChat>(
          path(org, bot) + "/tasks/" + encodeURIComponent(task) + "/summon",
          { method: "POST", body: { space_id: space, body } },
        ),
      confirmations: async (org: string, bot: string) =>
        (
          await http.request<{ confirmations: BotConfirmation[] }>(
            path(org, bot) + "/confirmations",
          )
        ).confirmations,
      decide: (org: string, bot: string, id: string, confirm: boolean) =>
        http.request<{ state: string; result_id: string }>(
          path(org, bot) + "/confirmations/" + encodeURIComponent(id),
          { method: "POST", body: { confirm } },
        ),
      memory: (org: string, bot: string) =>
        http.request<BotMemory>(path(org, bot) + "/memory"),
      setMemory: (org: string, bot: string, memory: BotMemory) =>
        http.request<void>(path(org, bot) + "/memory", {
          method: "PUT",
          body: memory,
        }),
      clearMemory: (org: string, bot: string) =>
        http.request<void>(path(org, bot) + "/memory", { method: "DELETE" }),
      templates: async (org: string) =>
        (
          await http.request<{ templates: BotTemplate[] }>(
            base(org) + "/templates",
          )
        ).templates,
      automations: async (org: string, bot: string) =>
        (
          await http.request<{ automations: BotAutomation[] }>(
            path(org, bot) + "/automations",
          )
        ).automations,
      createAutomation: (org: string, bot: string, input: BotAutomation) =>
        http.request<{ id: string }>(path(org, bot) + "/automations", {
          method: "POST",
          body: input,
        }),
      automationRuns: async (org: string, bot: string, id: string) =>
        (
          await http.request<{ runs: Schema["AutomationRun"][] }>(
            path(org, bot) + "/automations/" + encodeURIComponent(id) + "/runs",
          )
        ).runs,
      toggleAutomation: (
        org: string,
        bot: string,
        id: string,
        enabled: boolean,
      ) =>
        http.request<void>(
          path(org, bot) + "/automations/" + encodeURIComponent(id),
          { method: "PATCH", body: { enabled } },
        ),
      settings: (org: string) =>
        http.request<{ enabled: boolean; can_manage: boolean }>(
          base(org) + "/settings",
        ),
      toggle: (org: string, enabled: boolean) =>
        http.request<void>(base(org) + "/settings", {
          method: "PUT",
          body: { enabled },
        }),
      list: async (org: string, space?: string, usable = false) =>
        (
          await http.request<{ bots: OrganizationBot[] }>(base(org), {
            query: { space_id: space, usable: usable ? "true" : undefined },
          })
        ).bots,
      get: (org: string, id: string) =>
        http.request<OrganizationBot>(path(org, id)),
      create: (org: string, input: BotCreate) =>
        http.request<{ id: string }>(base(org), {
          method: "POST",
          body: input,
        }),
      update: (
        org: string,
        id: string,
        input: Schema["OrganizationBotPatch"],
      ) => http.request<void>(path(org, id), { method: "PATCH", body: input }),
      remove: (org: string, id: string, name: string) =>
        http.request<void>(path(org, id), {
          method: "DELETE",
          body: { confirm_name: name },
        }),
      members: (org: string, id: string) =>
        http.request<BotMembers>(path(org, id) + "/members"),
      setMembers: (org: string, id: string, input: BotMembers) =>
        http.request<void>(path(org, id) + "/members", {
          method: "PUT",
          body: input,
        }),
      grants: async (org: string, id: string) =>
        (
          await http.request<{ grants: Schema["OrganizationBotGrant"][] }>(
            path(org, id) + "/space-grants",
          )
        ).grants,
      setGrant: (
        org: string,
        id: string,
        space: string,
        permission: "read" | "write" | "none",
      ) =>
        http.request<void>(
          grant(org, id, space),
          permission === "none"
            ? { method: "DELETE" }
            : { method: "PUT", body: { permission } },
        ),
      chats: async (org: string, id: string) =>
        (await http.request<{ chats: BotChat[] }>(path(org, id) + "/chats"))
          .chats,
      createChat: (org: string, id: string, main: boolean, title: string) =>
        http.request<BotChat>(path(org, id) + "/chats", {
          method: "POST",
          body: { main, title },
        }),
      messages: async (org: string, id: string, chat: string, after: number) =>
        (
          await http.request<{ messages: Schema["BotMessage"][] }>(
            path(org, id) + "/chats/" + encodeURIComponent(chat) + "/messages",
            { query: { after } },
          )
        ).messages,
      send: (
        org: string,
        id: string,
        chat: string,
        body: string,
        key: string,
        mentionedBot?: string,
      ) =>
        http.request<Schema["BotMessage"]>(
          path(org, id) + "/chats/" + encodeURIComponent(chat) + "/messages",
          {
            method: "POST",
            body: { body, client_message_id: key, bot_id: mentionedBot },
          },
        ),
      runs: async (org: string, id: string, filter: BotRunFilter = {}) =>
        (
          await http.request<{ runs: BotRun[] }>(path(org, id) + "/runs", {
            query: filter,
          })
        ).runs,
      run: (org: string, id: string, run: string) =>
        http.request<Schema["BotRunDetail"]>(
          path(org, id) + "/runs/" + encodeURIComponent(run),
        ),
    },
  };
}
