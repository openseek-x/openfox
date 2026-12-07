import type { ConversationMessage } from "@openfox/api";
import type { TimelineItem } from "./model";

type MessageItem = Extract<TimelineItem, { kind: "message" }>;
type Turn = { kind: "turn"; messages: MessageItem[]; runId: string | null };
type Group = TimelineItem | Turn;

function canAppend(
  turn: Turn,
  message: ConversationMessage,
  defaultAuthor?: string,
) {
  const previous = turn.messages.at(-1)!.message;
  const author = message.author_agent_id ?? defaultAuthor;
  if (
    previous.author_kind !== "AGENT" ||
    message.author_kind !== "AGENT" ||
    previous.kind === "REFERENCE" ||
    message.kind === "REFERENCE" ||
    previous.seq + 1 !== message.seq ||
    !author ||
    (previous.author_agent_id ?? defaultAuthor) !== author ||
    Boolean(previous.is_fork_history) !== Boolean(message.is_fork_history)
  )
    return false;
  if (turn.runId && message.run_id && turn.runId !== message.run_id)
    return false;
  if (message.kind === "TEXT")
    return turn.runId === message.run_id && previous.kind === "TEXT";

  // CLI 回执没有 run_id。确认产生的回执可能晚到，不能误挂到最新一轮正文。
  const proposalId =
    message.kind === "ACTION_EXECUTED" && message.payload?.proposal_id;
  return (
    !proposalId ||
    turn.messages.some(
      ({ message: source }) =>
        source.kind === "ACTION_PROPOSAL" && source.id === proposalId,
    )
  );
}

export function groupAgentTurns(
  items: TimelineItem[],
  defaultAuthor?: string,
): Group[] {
  const groups: Group[] = [];
  for (const item of items) {
    if (
      item.kind === "run" ||
      item.message.author_kind === "USER" ||
      (item.message.author_kind === "SYSTEM" && item.message.kind === "TEXT")
    ) {
      groups.push(item);
      continue;
    }
    const previous = groups.at(-1);
    if (
      previous?.kind === "turn" &&
      canAppend(previous, item.message, defaultAuthor)
    ) {
      previous.messages.push(item);
      previous.runId ??= item.message.run_id;
    } else {
      groups.push({
        kind: "turn",
        messages: [item],
        runId: item.message.run_id,
      });
    }
  }
  return groups;
}
