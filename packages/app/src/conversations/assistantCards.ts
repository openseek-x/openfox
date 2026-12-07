import type { MessageKey } from "@openfox/i18n";

export const cardFrame =
  "w-full max-w-[440px] min-w-0 overflow-hidden rounded-lg border border-line-soft bg-surface-card";

export const riskActions = {
  delete_task: ["chat.action.deleteTask", "chat.action.confirmDelete"],
  archive_agent: ["chat.action.archiveAgent", "chat.action.confirmArchive"],
  complete_iteration: [
    "chat.action.completeIteration",
    "chat.action.confirmComplete",
  ],
  delete_iteration: [
    "chat.action.deleteIteration",
    "chat.action.confirmDelete",
  ],
  delete_automation: [
    "chat.action.deleteAutomation",
    "chat.action.confirmDelete",
  ],
} as const satisfies Record<string, readonly [MessageKey, MessageKey]>;

export interface Confirmation {
  action: keyof typeof riskActions;
  status: "pending" | "confirmed" | "cancelled";
  spaceId: string;
  targetId: string;
  identifier: string;
  name: string;
  summary: string;
  impact: string;
  destination?: "backlog" | "next" | "target";
  targetIterationId: string;
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export const str = (value: unknown) => (typeof value === "string" ? value : "");

// 只读取确认条允许展示的字段，操作、状态和去向均由服务端锁定。
export function readConfirmation(payload: unknown): Confirmation | null {
  const raw = record(payload);
  const action = str(raw.action);
  const { status } = raw;
  const conf = record(raw.confirmation);
  const targetId = str(conf.target_id).trim();
  if (
    !Object.hasOwn(riskActions, action) ||
    raw.risk !== "high" ||
    !targetId ||
    (status !== "pending" && status !== "confirmed" && status !== "cancelled")
  )
    return null;
  const targetIterationId = str(conf.target_iteration_id).trim();
  let destination: Confirmation["destination"];
  if (action === "complete_iteration") {
    const move = conf.move_unfinished_to;
    if (move === "backlog" || move === "next") destination = move;
    else if (targetIterationId) destination = "target";
    else if (move === "target") destination = "backlog";
  }
  return {
    action: action as Confirmation["action"],
    status,
    targetId,
    spaceId: str(conf.space_id),
    identifier: str(conf.identifier),
    name: str(conf.name),
    summary: str(conf.summary),
    impact: str(conf.impact),
    destination,
    targetIterationId,
  };
}
