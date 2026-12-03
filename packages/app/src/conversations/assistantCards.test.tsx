import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationMessage } from "@openfox/api";
import { keys } from "../context";
import { agent } from "../agents/fixtures";
import {
  findCall,
  json,
  renderSettings,
  type Route,
} from "../settings/testing";
import { ORG, chatBase, message, summary } from "./fixtures";
import { groupAgentTurns } from "./groupAgentTurns";
import { timelineItems } from "./model";

const base = `${ORG}/conversations/c1/messages`;
const assistant = agent("as1", { name: "小助手", builtin_kind: "ASSISTANT" });
function reply(seq: number, extra: Partial<ConversationMessage> = {}) {
  return message(seq, {
    author_kind: "AGENT",
    author_agent_id: "as1",
    ...extra,
  });
}
function show(messages: ConversationMessage[], override?: Route) {
  return renderSettings(
    "/o/o1/assistant?session=c1",
    chatBase((call) => {
      const response = override?.(call);
      if (response) return response;
      if (call.path === `${ORG}/assistant`) return json(200, { assistant });
      if (call.path === `${ORG}/assistant/sessions`)
        return json(200, { sessions: [] });
      if (call.path === `${ORG}/conversations/c1`)
        return json(
          200,
          summary("c1", { agent: assistant, agent_id: assistant.id }),
        );
      if (call.path === base) return json(200, { messages, next_cursor: 0 });
      const item = messages.find(
        (m) =>
          call.path === `${base}/${m.id}/confirm` ||
          call.path === `${base}/${m.id}/proposal`,
      );
      if (item?.payload) {
        item.payload = {
          ...item.payload,
          status: call.method === "POST" ? "confirmed" : "cancelled",
        };
        return json(200, { proposal: item });
      }
      return undefined;
    }),
  );
}

const literal = "<strong>暂存迭代</strong>";
function proposal(
  seq: number,
  action: string,
  conf: Record<string, unknown> = {},
) {
  return reply(seq, {
    kind: "ACTION_PROPOSAL",
    payload: {
      action,
      risk: "high",
      status: "pending",
      confirmation: {
        target_id: "id1",
        space_id: "s1",
        identifier: "OPE-12",
        name: literal,
        summary: "[查看](https://example.test)",
        impact: "<em>影响范围</em>",
        url: "https://example.test",
        ...conf,
      },
    },
  });
}
afterEach(() => localStorage.clear());

describe("助手操作卡", () => {
  it.each([
    ["delete_task", "删除任务", "确认删除", keys.tasks("o1")],
    ["archive_agent", "归档 Agent", "确认归档", keys.agent("o1", "id1")],
    [
      "complete_iteration",
      "完成迭代",
      "确认完成",
      keys.iterationSettings("o1", "s1"),
    ],
    ["delete_iteration", "删除迭代", "确认删除", keys.tasks("o1")],
    [
      "delete_automation",
      "删除自动化",
      "确认删除",
      keys.automations("o1", "s1"),
    ],
  ] as const)(
    "%s 支持确认和取消、刷新缓存且只显示纯文本",
    async (action, title, label, key) => {
      const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
      const calls = show([
        reply(1),
        proposal(2, action, { move_unfinished_to: "next" }),
        proposal(3, action),
      ]);
      const [first, second] = await screen.findAllByRole("region", {
        name: title,
      });
      expect(within(first!).getByText(literal)).toBeInTheDocument();
      expect(first!.querySelector("strong, em, a, dl")).toBeNull();
      expect(first!).toHaveTextContent("<em>影响范围</em>");
      expect(
        first!.querySelector("form,input,select,textarea,[role=combobox]"),
      ).toBeNull();
      expect(within(first!).getAllByRole("button")).toHaveLength(2);
      const confirmBtn = within(first!).getByRole("button", { name: label });
      if (action === "complete_iteration") {
        expect(first!).toHaveTextContent("未完成任务将移入下一迭代。");
        expect(second).not.toHaveTextContent("未完成任务");
        expect(confirmBtn).toHaveClass("bg-primary");
      } else {
        expect(first!).not.toHaveTextContent("未完成任务");
        expect(confirmBtn).toHaveClass("text-danger", "border-danger-border");
      }
      await userEvent.click(confirmBtn);
      const confirmed = (await screen.findByText("已确认")).closest(
        '[role="status"]',
      )!;
      expect(confirmed).not.toHaveClass("rounded-full", "border");
      expect(findCall(calls, "POST", base + "/m2/confirm")?.body).toEqual({});
      expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
      await userEvent.click(
        within(second!).getByRole("button", { name: "取消" }),
      );
      const cancelled = (await screen.findByText("已取消")).closest(
        '[role="status"]',
      )!;
      expect(cancelled).not.toHaveClass("rounded-full", "border");
      expect(findCall(calls, "DELETE", base + "/m3/proposal")).toBeDefined();
      expect(findCall(calls, "POST", base + "/m3/confirm")).toBeUndefined();
      expect(screen.queryByRole("region", { name: title })).toBeNull();
    },
  );

  it.each([
    ["backlog", "未完成任务将移入待办。"],
    ["next", "未完成任务将移入下一迭代。"],
    ["target", "未完成任务将移入指定迭代（it2）。"],
  ])(
    "只读自然语句展示锁定的 %s 去向，确认请求始终为空对象",
    async (destination, label) => {
      const calls = show([
        proposal(1, "complete_iteration", {
          space_id: undefined,
          move_unfinished_to: destination,
          target_iteration_id: "it2",
        }),
      ]);
      const card = await screen.findByRole("region", { name: "完成迭代" });
      expect(card).toHaveTextContent(label);
      if (destination !== "target") expect(card).not.toHaveTextContent("it2");
      expect(
        card.querySelector("input,select,textarea,[role=listbox]"),
      ).toBeNull();
      await userEvent.click(
        within(card).getByRole("button", { name: "确认完成" }),
      );
      await screen.findByText("已确认");
      expect(findCall(calls, "POST", base + "/m1/confirm")?.body).toEqual({});
    },
  );

  it("分支历史只读，缺少目标和未知操作不提供确认按钮", async () => {
    show([
      { ...proposal(1, "delete_task"), is_fork_history: true },
      proposal(2, "delete_agent"),
      proposal(3, "archive_agent", { target_id: "  " }),
      reply(4, {
        kind: "ACTION_PROPOSAL",
        payload: {
          action: "delete_automation",
          risk: "high",
          status: "pending",
          confirmation: [],
        },
      }),
      reply(5, {
        kind: "ACTION_PROPOSAL",
        payload: { ...proposal(5, "delete_iteration").payload, risk: "low" },
      }),
      reply(6, {
        kind: "ACTION_PROPOSAL",
        payload: {
          ...proposal(6, "delete_iteration").payload,
          status: "unexpected",
        },
      }),
    ]);
    const card = within(
      await screen.findByRole("region", { name: "删除任务" }),
    );
    expect(card.queryByRole("button")).toBeNull();
    expect(
      [...document.querySelectorAll("[data-message-id]")].map((node) =>
        node.getAttribute("data-message-id"),
      ),
    ).toEqual(["m1"]);
    expect(
      screen.queryByRole("button", { name: /确认归档|确认删除/ }),
    ).toBeNull();
  });

  it("正文、确认条与多项回执共用头部，每个锚点保留独立顺序且删除项无链接", async () => {
    const kinds = [
      "task",
      "agent",
      "iteration",
      "automation",
      "project",
      "crew",
    ];
    const actions = kinds.map((kind) => ({
      action: "update_" + kind,
      resource_type: kind,
      space_id: "s 1",
      resource_id: "item/1",
      identifier: kind === "task" ? "OPE-2" : undefined,
      name: kind,
      meta: { runtime: "codex", model: "extra-hidden" },
    }));
    const deleted = ["task", "iteration", "automation"].map((kind) => ({
      ...actions[kinds.indexOf(kind)],
      action: "delete_" + kind,
      name: "deleted " + kind,
    }));
    show([
      reply(1),
      proposal(2, "archive_agent"),
      reply(3, {
        kind: "ACTION_EXECUTED",
        payload: {
          name: "重复的首项",
          action: "update_task",
          actions: [
            ...actions,
            ...deleted,
            {
              action: "update_unknown",
              resource_type: "unknown",
              name: "其他资源",
            },
          ],
        },
      }),
      message(4, { author_kind: "USER" }),
      reply(5),
    ]);
    const results = await screen.findByRole("region", { name: "执行结果" });
    const turn = results.closest('[data-slot="agent-turn"]')!;
    expect(
      [...turn.querySelectorAll("[data-message-id]")].map((n) => [
        n.getAttribute("data-message-id"),
        n.getAttribute("data-seq"),
      ]),
    ).toEqual([
      ["m1", "1"],
      ["m2", "2"],
      ["m3", "3"],
    ]);
    expect(document.querySelectorAll('[data-slot="agent-turn"]')).toHaveLength(
      2,
    );
    const actionsBar = turn.querySelector('[data-slot="message-actions"]')!;
    expect(turn.querySelectorAll('[data-slot="message-actions"]')).toHaveLength(
      1,
    );
    expect(
      results.compareDocumentPosition(actionsBar) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      turn.querySelector("[data-message-id] [data-message-id]"),
    ).toBeNull();
    const list = within(results);
    expect(list.queryByText("重复的首项")).toBeNull();
    expect(list.queryByRole("heading")).toBeNull();
    expect(list.getAllByRole("listitem")).toHaveLength(10);
    for (const kind of kinds)
      expect(list.getByText(kind, { exact: true }).closest("a")).toBeTruthy();
    expect(list.getAllByText("codex")).toHaveLength(9);
    expect(list.queryByText("extra-hidden")).toBeNull();
    expect(
      list.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual([
      "/o/o1/tasks/OPE-2",
      "/o/o1/members?contact=agent:item%2F1",
      "/o/o1/spaces/s%201/iterations/item%2F1",
      "/o/o1/spaces/s%201/automations/item%2F1",
      "/o/o1/spaces/s%201/projects/item%2F1",
      "/o/o1/settings/crews",
    ]);
    for (const item of deleted) {
      const deletedLabel = list.getByText(item.name);
      expect(deletedLabel).toHaveClass("line-through", "text-fg-muted");
      expect(deletedLabel.closest("li")!.querySelector("a")).toBeNull();
    }
  });

  it("单条结果卡保持轻量单行结构且不渲染额外标题或任务详情", async () => {
    show([
      reply(1, {
        kind: "ACTION_EXECUTED",
        payload: {
          action: "create_task",
          resource_id: "t41",
          identifier: "OPE-41",
          name: "周报汇总",
          meta: { status: "待处理", priority: "高" },
        },
      }),
    ]);
    const card = await screen.findByRole("region", { name: "执行结果" });
    const list = within(card);
    expect(list.queryByRole("heading")).toBeNull();
    expect(list.getAllByRole("listitem")).toHaveLength(1);
    const link = list.getByRole("link", { name: "打开OPE-41 周报汇总" });
    expect(link).toHaveAttribute("href", "/o/o1/tasks/OPE-41");
    expect(list.getByText("OPE-41")).toBeInTheDocument();
    expect(list.getByText("待处理")).toBeInTheDocument();
    expect(list.queryByText("高")).toBeNull();
    expect(list.getByText("已创建")).toBeInTheDocument();
    expect(
      card.querySelector(".font-mono, .font-semibold, .shadow-card"),
    ).toBeNull();
  });

  it("不同运行、作者、非相邻序号和延迟确认的回执各自成组", () => {
    const items = timelineItems(
      [
        reply(1, { run_id: "r1" }),
        reply(2, { run_id: "r1" }),
        reply(3, { ...proposal(3, "archive_agent"), run_id: "r2" }),
        reply(4, { kind: "ACTION_EXECUTED", author_agent_id: "other" }),
        proposal(7, "delete_task"),
        reply(8, { kind: "ACTION_EXECUTED", payload: { proposal_id: "m3" } }),
      ],
      null,
    );
    expect(
      groupAgentTurns(items).map((g) =>
        g.kind === "turn" ? g.messages.map((m) => m.message.seq) : g.kind,
      ),
    ).toEqual([[1, 2], [3], [4], [7], [8]]);
  });

  it("单聊作者 ID 缺省时归并连续正文和卡片，小队中身份未知时保持独立", () => {
    const items = timelineItems(
      [
        reply(1, { author_agent_id: undefined }),
        reply(2, { author_agent_id: undefined }),
        proposal(3, "delete_task"),
      ],
      null,
    );
    expect(groupAgentTurns(items, "as1")).toHaveLength(1);
    expect(groupAgentTurns(items)).toHaveLength(3);
  });

  it("确认处理中阻止重复操作，请求失败后可重新确认", async () => {
    let fail!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      fail = resolve;
    });
    let attempts = 0;
    const calls = show([proposal(1, "delete_task")], (call) => {
      if (call.path === base + "/m1/confirm" && ++attempts === 1)
        return response;
      return undefined;
    });
    const card = within(
      await screen.findByRole("region", { name: "删除任务" }),
    );
    const confirm = card.getByRole("button", { name: "确认删除" });
    await userEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(card.getByRole("button", { name: "取消" })).toBeDisabled();
    fail(json(503, { error: { code: "UNAVAILABLE" } }));
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await screen.findByText("已确认");
    expect(
      calls.filter(
        (c) => c.method === "POST" && c.path === base + "/m1/confirm",
      ),
    ).toHaveLength(2);
  });

  it("空 actions 数组使用顶层回执，缺少空间的专项保持纯文本且不划删除线", async () => {
    show([
      reply(1, {
        kind: "ACTION_EXECUTED",
        payload: {
          action: "create_project",
          resource_type: "project",
          resource_id: "p1",
          actions: [],
          name: "交付专项",
        },
      }),
    ]);
    const region = within(
      await screen.findByRole("region", { name: "执行结果" }),
    );
    const name = region.getByText("交付专项");
    expect(name).toBeInTheDocument();
    expect(name).not.toHaveClass("line-through");
    expect(region.queryByRole("link")).toBeNull();
  });
});
