import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { components } from "@openfox/api";
import { BotRuns } from "./BotManagement";

const { loadDetail } = vi.hoisted(() => ({ loadDetail: vi.fn() }));
const run = {
  id: "run-1",
  actor_id: "user-1",
  entry: "dm",
  state: "SUCCEEDED",
  conversation_id: "thread-1",
  created_at: "2026-12-03T00:00:00Z",
  access: [],
};
vi.mock("../context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../context")>()),
  useApi: () => ({ bots: { runs: async () => [run], run: loadDetail } }),
}));
vi.mock("../agents/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agents/queries")>()),
  useSpaces: () => ({ data: [] }),
}));
vi.mock("../tasks/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tasks/queries")>()),
  useOrgPeople: () => ({ data: [] }),
}));

type Target = components["schemas"]["BotRunDetail"]["conversation"];
it.each<[string, Target, string | null]>([
  [
    "Bot 私聊",
    { kind: "bot", id: "thread-1", bot_id: "host" },
    "/o/org/bots/host/chats/thread-1",
  ],
  ["空间提及", { kind: "space", id: "thread-1" }, "/o/org/chat/thread-1"],
  ["成员私信", { kind: "direct", id: "dm-2" }, "/o/org/chat/direct/dm-2"],
  ["会话受限", undefined, null],
])("运行详情按可读原会话导航：%s", async (_name, conversation, href) => {
  loadDetail.mockResolvedValue({ ...run, conversation });
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <BotRuns org="org" id="invoked-bot" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /私聊/ }));
  const dialog = await screen.findByRole("dialog");
  const link = within(dialog).queryByRole("link", { name: "打开关联对话" });
  if (href) expect(link).toHaveAttribute("href", href);
  else expect(link).toBeNull();
});
