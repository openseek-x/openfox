import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { isApiError } from "@openfox/api";
import { useApi } from "../context";
export const botKey = (org: string) => ["org", org, "bots"] as const;
export const botPath = (org: string, id?: string, chat?: string) =>
  "/o/" +
  encodeURIComponent(org) +
  "/bots" +
  (id ? "/" + encodeURIComponent(id) : "") +
  (chat ? "/chats/" + encodeURIComponent(chat) : "");
export function useBotSettings(org: string) {
  const api = useApi();
  return useQuery({
    queryKey: [...botKey(org), "settings"],
    queryFn: () => api.bots.settings(org),
    enabled: !!org,
    retry: false,
    refetchInterval: 30000,
  });
}
export function useBots(
  org: string,
  space?: string,
  usable = false,
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    queryKey: [...botKey(org), "list", space ?? "", usable],
    queryFn: () => api.bots.list(org, space, usable),
    enabled: !!org && enabled,
    refetchInterval: 30000,
    retry: false,
  });
}
export function useBotChats(org: string, id: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: [...botKey(org), id, "chats"],
    queryFn: () => api.bots.chats(org, id),
    enabled,
    retry: false,
  });
}
export function useBotAutomations(org: string, bot: string) {
  const api = useApi();
  return useQuery({
    queryKey: [...botKey(org), bot, "automations"],
    queryFn: () => api.bots.automations(org, bot),
  });
}
export function useBotAction<T, U>(
  org: string,
  fn: (input: T) => Promise<U>,
  after?: (value: U) => void,
) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (value) => {
      await cache.invalidateQueries({ queryKey: botKey(org) });
      after?.(value);
    },
  });
}
export function useOpenChat(org: string, id: string) {
  const api = useApi(),
    navigate = useNavigate();
  return useBotAction(
    org,
    (main: boolean) =>
      api.bots.createChat(org, id, main, main ? "主对话" : "新对话"),
    (chat) => navigate(botPath(org, id, chat.id)),
  );
}
export function botError(error: unknown) {
  if (isApiError(error) && error.code === "BOT_DISABLED")
    return "Bot 已停用，暂时无法发送消息。";
  if (isApiError(error) && [403, 404].includes(error.status))
    return "你没有使用此 Bot 的权限，请联系负责人。";
  return "操作失败，请重试。";
}
