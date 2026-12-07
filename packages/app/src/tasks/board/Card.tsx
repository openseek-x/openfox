import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { memo } from "react";

import type { Task } from "@openfox/api";
import { useI18n, useT } from "@openfox/i18n";
import { cn } from "@openfox/ui";

import type { DisplaySettings } from "../model";
import {
  AssigneeStack,
  DueChip,
  LabelPills,
  SubtaskChip,
  displayIdOf,
} from "../parts";
import { formatMonthDay } from "../primitives/dates";
import { PriorityIcon } from "../primitives/PriorityIcon";
import { StatusIcon } from "../primitives/StatusIcon";
import { TaskTypeIcon } from "../primitives/TaskTypeIcon";
import { useUpdateTask } from "../queries";
import { TaskMenu, statusFields } from "../TaskMenu";
import type { TaskViewProps } from "../views";
import { EstimateChip } from "../../spaces/EstimateField";
import { useTaskReadOnlyReason } from "../../spaces/readonly";

// 看板卡片：按状态分列的看板与阶段 9e 的分组看板共用。

/** 拖动时卡片携带的数据 */
export function cardLabel(data: unknown): string {
  const task = (data as { task?: Task } | undefined)?.task;
  return task ? `${displayIdOf(task)} ${task.title}` : "";
}

export const SortableCard = memo(function SortableCard({
  task,
  orgId,
  columns,
  display,
  onOpen,
  cell,
  dragDisabled = false,
}: TaskViewProps & {
  task: Task;
  /** 阶段 9e · 分组看板的单元格键：同一任务可出现在多个单元格，拖动 id 要带上它 */
  cell?: string;
  dragDisabled?: boolean;
}) {
  const update = useUpdateTask(orgId);
  // 阶段 3a · 已停用空间的卡片不能拖动
  const readOnlyReason = useTaskReadOnlyReason(orgId, task.space_id);
  const readOnly = Boolean(readOnlyReason);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: cell === undefined ? task.id : `${cell}#${task.id}`,
    data: { task, statusId: task.status_id, cell },
    disabled: readOnly || dragDisabled,
  });
  return (
    <div
      ref={setNodeRef}
      title={readOnlyReason}
      data-readonly={readOnly || undefined}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      {...attributes}
      {...listeners}
      aria-label={`${displayIdOf(task)} ${task.title}`}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onOpen(task);
          return;
        }
        listeners?.onKeyDown?.(event);
      }}
      onClick={() => onOpen(task)}
      className={cn(
        "group relative cursor-pointer rounded-lg outline-none focus-visible:shadow-focus",
        isDragging && "opacity-40",
      )}
    >
      <CardBody task={task} display={display} />
      <TaskMenu
        orgId={orgId}
        task={task}
        statuses={columns}
        onOpen={() => onOpen(task)}
        onMove={(status) =>
          update.mutate({
            task,
            patch: { status_id: status.id },
            optimistic: statusFields(status),
          })
        }
        className="absolute top-1.5 right-1.5 bg-surface-card of-row-actions"
      />
    </div>
  );
});

/** 卡片内容（Figma Task/Card）：编号 + 处理人、状态 + 类型 + 标题、胶囊、创建日期 + 优先级。 */
export const CardBody = memo(function CardBody({
  task,
  display,
  overlay = false,
}: {
  task: Task;
  display: DisplaySettings;
  overlay?: boolean;
}) {
  const t = useT();
  const { locale } = useI18n();
  const show = (p: DisplaySettings["properties"][number]) =>
    display.properties.includes(p);
  const hasMeta =
    (show("subtasks") && task.subtask_count > 0) ||
    (show("start") && Boolean(task.start_date)) ||
    (show("due") && Boolean(task.due_date)) ||
    (show("estimate") &&
      task.estimate !== null &&
      task.estimate !== undefined) ||
    (show("labels") && task.label_items.length > 0);
  const hasFooter =
    show("created") ||
    show("updated") ||
    (show("priority") && task.priority !== "NONE");
  return (
    <article
      className={cn(
        "flex flex-col gap-[var(--density-card-gap,6px)] rounded-[10px] border border-line-subtle bg-surface-card p-[var(--density-card-padding,10px)] shadow-card",
        overlay
          ? "rotate-1 border-line-strong shadow-popover"
          : "transition-[border-color,background-color,box-shadow] duration-150 group-hover:border-line-default group-hover:bg-surface-hover/45 motion-reduce:transition-none",
      )}
    >
      <div className="flex h-4 items-center gap-2">
        {show("id") && (
          <span
            title={displayIdOf(task)}
            className="min-w-0 truncate text-caption tabular-nums text-fg-muted"
          >
            {displayIdOf(task)}
          </span>
        )}
        <span className="ml-auto pr-5">
          {show("assignee") && <AssigneeStack task={task} size={16} />}
        </span>
      </div>
      <div className="flex items-start gap-1.5">
        {show("status") && (
          <StatusIcon
            category={task.status_category}
            color={task.status_color}
            className="mt-0.5"
          />
        )}
        <TaskTypeIcon
          icon={task.type_icon}
          size={14}
          label={task.type_name}
          className="mt-0.5 text-info/80"
        />
        <span
          data-board-title
          className="min-w-0 flex-1 text-body-sm leading-[1.45] font-medium break-words text-fg-default"
        >
          {task.title}
        </span>
      </div>
      {hasMeta && (
        <div className="flex flex-wrap items-center gap-1.5">
          {show("subtasks") && <SubtaskChip task={task} />}
          {show("start") && task.start_date && (
            <span className="text-caption tabular-nums text-fg-muted">
              {formatMonthDay(task.start_date, locale)} →
            </span>
          )}
          {show("due") && <DueChip date={task.due_date} />}
          {show("estimate") && <EstimateChip value={task.estimate} />}
          {show("labels") && <LabelPills task={task} />}
        </div>
      )}
      {hasFooter && (
        <div className="flex items-center gap-2 text-caption tabular-nums text-fg-muted">
          {show("created") && (
            <span>
              {t("tasks.createdOn", {
                date: formatMonthDay(new Date(task.created_at), locale),
              })}
            </span>
          )}
          {show("updated") && (
            <span>{formatMonthDay(new Date(task.updated_at), locale)}</span>
          )}
          {show("priority") && task.priority !== "NONE" && (
            <PriorityIcon
              priority={task.priority}
              labelled
              className="ml-auto"
            />
          )}
        </div>
      )}
    </article>
  );
});
