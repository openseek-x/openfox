import { useId, useMemo, useState, type CSSProperties } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";

import { isApiError, type ConversationSummary, type Task } from "@openfox/api";
import { useT } from "@openfox/i18n";
import { Button, Icon, IconButton, PageHeader, cn } from "@openfox/ui";

import { AgentAvatar } from "../agents/AgentAvatar";
import { useAgentSettingsParam } from "../agents/params";
import { useMe } from "../agents/queries";
import {
  PageSkeleton,
  PageState,
  useAgentConfig,
  useCrewMembers,
} from "../conversations/ChatPage";
import { ConversationStatusMenu } from "../conversations/ConversationHeader";
import { ConversationFrame } from "../conversations/ConversationFrame";
import { ConversationView } from "../conversations/ConversationView";
import { conversationTitle } from "../conversations/model";
import { useConversation, useConversations } from "../conversations/queries";
import { useTaskReadOnly } from "../spaces/readonly";
import { useRejectNavLocation } from "../shell/navMemory";
import { PanelResizeHandle } from "../shell/PanelResizeHandle";
import { usePanelWidth } from "../shell/panelWidth";
import { localKeys, readLocal, writeLocal } from "../storage";
import {
  NewTaskConversation,
  TaskConversationTools,
} from "./detail/TaskConversationTools";
import { TaskDetailView } from "./detail/TaskDetailDrawer";
import { taskPagePath, useTaskPageExit, useTaskPanel } from "./navigation";
import { displayIdOf, useTaskParam } from "./parts";
import { StatusIcon, type StatusCategory } from "./primitives/StatusIcon";
import { useTaskByDisplayId } from "./queries";

type TaskAiPanelLayout = "tabs" | "split";

function readPanelLayout(): TaskAiPanelLayout {
  return readLocal(localKeys.taskAiPanelLayout) === "split" ? "split" : "tabs";
}

/**
 * 任务全页：/o/:orgId/tasks/:displayId，与抽屉共用 TaskDetailView。
 * 默认采用顶部单行「任务 › 会话」切换栏（全宽视图），宽屏可一键切为左右分栏并持久化偏好。
 */
export function TaskPage() {
  const t = useT();
  const { orgId = "", displayId = "" } = useParams();
  const id = decodeURIComponent(displayId).toUpperCase();
  const location = useLocation();
  const navigate = useNavigate();
  const taskParam = useTaskParam();
  const panel = useTaskPanel();
  const panelId = useId();
  const [taskViewKey, setTaskViewKey] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] =
    useState<TaskAiPanelLayout>(readPanelLayout);
  const [creatingChat, setCreatingChat] = useState(false);

  const resize = usePanelWidth({
    storageKey: localKeys.taskAiPanelWidth,
    initial: 480,
    min: 320,
    max: 960,
    remaining: 560,
  });

  const detail = useTaskByDisplayId(orgId, id);
  const task = detail.data;
  const readOnly = useTaskReadOnly(orgId, task?.space_id);
  const taskChats = useConversations(
    orgId,
    { task_id: task?.id },
    Boolean(task?.id),
  );
  // 与 TaskAiPanel 共享同一会话缓存，切回任务页签时顶部仍可显示当前会话头像、名称及新建入口
  const activeConvQuery = useConversation(orgId, panel.conversationId);
  const activeConv =
    activeConvQuery.data && (!task || activeConvQuery.data.task_id === task.id)
      ? activeConvQuery.data
      : null;

  // 可分栏宽度阈值 920px（jsdom 中 availableWidth 为 0，允许按偏好测试分栏）
  const canSplit = resize.availableWidth === 0 || resize.availableWidth >= 920;
  const hasChat = Boolean(panel.conversationId);
  const split = hasChat && canSplit && layoutMode === "split";
  const tabbed = hasChat && !split;
  const hasLinkedChats = taskChats.list.length > 0;
  const showUnifiedTabs = tabbed || (!hasChat && hasLinkedChats);
  // 顶部切换模式下，点击任务页签仅在当前 location.key 展示任务；重新打开会话会自动切回会话页签
  const showTask = !tabbed || taskViewKey === location.key;

  const changeLayout = (next: TaskAiPanelLayout) => {
    setLayoutMode(next);
    writeLocal(localKeys.taskAiPanelLayout, next);
  };

  const enterSplit = () => {
    changeLayout("split");
    setTaskViewKey(null);
    if (!panel.conversationId && taskChats.list[0]) {
      panel.open(taskChats.list[0].id);
    }
  };

  const exitSplit = () => {
    changeLayout("tabs");
    setTaskViewKey(null);
  };

  const selectTaskTab = () => {
    if (tabbed) setTaskViewKey(location.key);
  };

  const selectChatTab = (conversationId: string) => {
    setTaskViewKey(null);
    if (panel.conversationId !== conversationId) {
      panel.open(conversationId);
    }
  };

  const closeChatPanel = () => {
    setTaskViewKey(null);
    panel.close();
  };

  const newChatSource = useMemo(
    () =>
      taskChats.list.find((item) => item.id === panel.conversationId) ??
      activeConv ??
      taskChats.list[0] ??
      null,
    [taskChats.list, panel.conversationId, activeConv],
  );

  // 没有进入前的页面（深链接、刷新）时，关闭回到任务所在空间的任务页
  const fallback = task
    ? `/o/${orgId}/spaces/${task.space_id}/tasks`
    : `/o/${orgId}/inbox`;
  const exit = useTaskPageExit(fallback);
  const redirectCanonical = useMemo(
    () => (canonical: string) =>
      navigate(taskPagePath(orgId, canonical) + location.search, {
        replace: true,
        state: location.state,
      }),
    [navigate, orgId, location.search, location.state],
  );

  return (
    <div
      ref={resize.containerRef}
      className="relative flex h-full min-h-0 flex-col"
    >
      <div className="flex min-h-0 flex-1">
        <div className={showTask ? "flex min-w-0 flex-1 flex-col" : "hidden"}>
          <TaskDetailView
            orgId={orgId}
            displayId={id}
            // 仅在真正左右分栏时强制收起属性右栏；顶部页签全宽模式下任务恢复完整右栏
            forceCompact={split}
            onOpenTask={taskParam.open}
            onDeleted={exit.close}
            onExpand={(shown) => exit.restore(shown)}
            expandLabel={t("tasks.detail.restoreDrawer")}
            expandIcon="minimize-2"
            rejectReplacement={`/o/${orgId}/inbox`}
            redirectCanonical={redirectCanonical}
            notFoundActions={
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => navigate(`/o/${orgId}/inbox`)}
                >
                  {t("tasks.detail.backToInbox")}
                </Button>
                <Button variant="outline" onClick={exit.close}>
                  {t("tasks.detail.goToSpace")}
                </Button>
              </div>
            }
            frame={({ title, actions, children }) => (
              <section
                aria-label={t("tasks.detail.label")}
                className="flex min-h-0 flex-1 flex-col"
              >
                <PageHeader
                  wrap={false}
                  compact
                  className="gap-2"
                  leading={
                    <IconButton
                      label={t("common.close")}
                      icon={<Icon name="x" />}
                      size="28"
                      onClick={exit.close}
                    />
                  }
                  actions={
                    <>
                      {actions}
                      {showUnifiedTabs && canSplit && (
                        <>
                          <span
                            aria-hidden
                            className="mx-0.5 h-4 w-px shrink-0 bg-line-subtle"
                          />
                          <Button
                            size="28"
                            variant="ghost"
                            leading={<Icon name="panel-left" size={14} />}
                            onClick={enterSplit}
                            className="shrink-0 whitespace-nowrap"
                          >
                            {t("tasks.detail.splitView")}
                          </Button>
                        </>
                      )}
                    </>
                  }
                >
                  {showUnifiedTabs ? (
                    <TaskWorkspaceTabs
                      task={task}
                      displayId={id}
                      conversations={taskChats.list}
                      activeConversationId={panel.conversationId}
                      activeConversation={activeConv}
                      activeView="task"
                      onSelectTask={selectTaskTab}
                      onSelectChat={selectChatTab}
                      onCloseChat={closeChatPanel}
                      onNewChat={
                        !readOnly && task && newChatSource
                          ? () => setCreatingChat(true)
                          : undefined
                      }
                    />
                  ) : (
                    <h1 className="min-w-0 flex-1 truncate text-body-sm font-medium">
                      {title}
                    </h1>
                  )}
                </PageHeader>
                <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
              </section>
            )}
          />
        </div>
        {panel.conversationId && (
          <aside
            id={panelId}
            aria-label={t("tasks.detail.aiPanel")}
            style={
              { "--task-ai-panel-width": `${resize.width}px` } as CSSProperties
            }
            className={
              tabbed
                ? showTask
                  ? "hidden"
                  : "flex min-w-0 flex-1 flex-col"
                : "relative flex min-h-0 w-[var(--task-ai-panel-width)] shrink-0 flex-col border-l border-line-subtle"
            }
          >
            {split && (
              <PanelResizeHandle
                {...resize}
                label={t("tasks.detail.aiPanelResize")}
                controls={panelId}
                side="right"
                onCollapse={closeChatPanel}
                onReset={resize.reset}
                className="absolute inset-y-0 -left-1 w-2"
              />
            )}
            <TaskAiPanel
              orgId={orgId}
              task={task}
              displayId={id}
              conversationId={panel.conversationId}
              conversations={taskChats.list}
              tabbed={tabbed}
              canSplit={canSplit}
              onExitPage={exit.close}
              onClose={closeChatPanel}
              onSelectTask={selectTaskTab}
              onSelectChat={selectChatTab}
              onEnterSplit={enterSplit}
              onExitSplit={exitSplit}
              onNewChat={
                !readOnly && task && newChatSource
                  ? () => setCreatingChat(true)
                  : undefined
              }
              taskKnown={Boolean(task) || Boolean(detail.error)}
            />
          </aside>
        )}
      </div>
      {creatingChat && task && newChatSource && (
        <NewTaskConversation
          orgId={orgId}
          task={task}
          conversation={newChatSource}
          close={() => setCreatingChat(false)}
        />
      )}
    </div>
  );
}

/** 顶部 Codex 风格「任务 › 会话」页签切换栏。 */
function TaskWorkspaceTabs({
  task,
  displayId,
  conversations,
  activeConversationId,
  activeConversation,
  activeCrewName,
  activeView,
  onSelectTask,
  onSelectChat,
  onCloseChat,
  onNewChat,
}: {
  task: Task | undefined;
  displayId: string;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeConversation?: ConversationSummary | null;
  activeCrewName?: string | null;
  activeView: "task" | "chat";
  onSelectTask: () => void;
  onSelectChat: (id: string) => void;
  onCloseChat: () => void;
  onNewChat?: () => void;
}) {
  const t = useT();
  const taskLabel = task ? displayIdOf(task) : displayId;
  const taskFullTitle = task ? `${taskLabel} · ${task.title}` : taskLabel;

  // 合并任务会话列表与当前已加载的有效会话，确保新开或刚改名的会话立即反映在顶部页签中
  const items = useMemo(() => {
    const map = new Map<string, ConversationSummary>();
    for (const item of conversations) map.set(item.id, item);
    if (activeConversation) map.set(activeConversation.id, activeConversation);
    return Array.from(map.values());
  }, [conversations, activeConversation]);

  const hasFallbackActiveTab = Boolean(
    activeConversationId &&
    !items.some((item) => item.id === activeConversationId),
  );

  return (
    <div
      role="tablist"
      aria-label={t("tasks.detail.switchView")}
      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeView === "task"}
        title={taskFullTitle}
        onClick={onSelectTask}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-body-sm transition-colors duration-100 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
          activeView === "task"
            ? "min-w-[76px] max-w-[220px] shrink bg-surface-active font-medium text-fg-default"
            : "min-w-[28px] max-w-[min(210px,28%)] shrink text-fg-secondary hover:bg-surface-hover hover:text-fg-default",
        )}
      >
        {task && (
          <StatusIcon
            category={task.status_category as StatusCategory}
            color={task.status_color}
            size={14}
          />
        )}
        <span className="min-w-0 truncate">
          <span className="font-mono text-caption text-fg-muted">
            {taskLabel}
          </span>
          {task?.title && <span className="ml-1.5">{task.title}</span>}
        </span>
      </button>

      <Icon
        name="chevron-right"
        size={13}
        className="shrink-0 text-fg-subtle"
      />

      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => {
          const isCurrent =
            activeView === "chat" && item.id === activeConversationId;
          const actorName =
            isCurrent && activeCrewName ? activeCrewName : item.agent.name;
          const fullTitle = [actorName, item.title].filter(Boolean).join(" · ");

          if (isCurrent) {
            return (
              <div
                key={item.id}
                className="inline-flex h-7 min-w-[84px] max-w-[280px] shrink items-center gap-1 rounded-lg bg-surface-active pl-2 pr-1 text-body-sm font-medium text-fg-default"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected
                  onClick={() => onSelectChat(item.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 focus-visible:outline-none"
                >
                  <AgentAvatar
                    name={item.agent.name}
                    avatar={item.agent.avatar}
                    size={16}
                  />
                  <span title={fullTitle} className="min-w-0 truncate">
                    {actorName}
                    {item.title && (
                      <span className="font-normal text-fg-muted">
                        {" "}
                        · {item.title}
                      </span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={t("tasks.detail.aiPanelClose")}
                  title={t("tasks.detail.aiPanelClose")}
                  onClick={onCloseChat}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors duration-100 hover:bg-surface-hover hover:text-fg-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => onSelectChat(item.id)}
              className="inline-flex h-7 max-w-[200px] shrink-0 items-center gap-1.5 rounded-lg px-2 text-body-sm text-fg-secondary transition-colors duration-100 motion-reduce:transition-none hover:bg-surface-hover hover:text-fg-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <AgentAvatar
                name={item.agent.name}
                avatar={item.agent.avatar}
                size={16}
              />
              <span title={fullTitle} className="min-w-0 truncate">
                {actorName}
                {item.title && (
                  <span className="text-fg-muted"> · {item.title}</span>
                )}
              </span>
            </button>
          );
        })}

        {hasFallbackActiveTab && (
          <div
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg pl-2 pr-1 text-body-sm",
              activeView === "chat"
                ? "bg-surface-active font-medium text-fg-default"
                : "text-fg-secondary hover:bg-surface-hover hover:text-fg-default",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "chat"}
              onClick={() =>
                activeConversationId && onSelectChat(activeConversationId)
              }
              className="flex min-w-0 items-center gap-1.5 focus-visible:outline-none"
            >
              <Icon
                name="hifox-bot"
                size={14}
                className="shrink-0 text-fg-muted"
              />
              <span className="truncate">{t("chat.title")}</span>
            </button>
            {activeView === "chat" && (
              <button
                type="button"
                aria-label={t("tasks.detail.aiPanelClose")}
                title={t("tasks.detail.aiPanelClose")}
                onClick={onCloseChat}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors duration-100 hover:bg-surface-hover hover:text-fg-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
        )}

        {onNewChat && (
          <IconButton
            label={t("tasks.detail.newConversation")}
            icon={<Icon name="plus" size={14} />}
            size="28"
            onClick={onNewChat}
            className="shrink-0"
          />
        )}
      </div>
    </div>
  );
}

/** 任务 AI 面板：支持顶部切换全宽模式与右侧分栏模式。会话不存在 / 无权访问 / 不属于该任务时不展示内容。 */
function TaskAiPanel({
  orgId,
  task,
  displayId,
  conversationId,
  conversations,
  tabbed,
  canSplit,
  onExitPage,
  onClose,
  onSelectTask,
  onSelectChat,
  onEnterSplit,
  onExitSplit,
  onNewChat,
  taskKnown,
}: {
  orgId: string;
  task: Task | undefined;
  displayId: string;
  conversationId: string;
  conversations: ConversationSummary[];
  tabbed: boolean;
  canSplit: boolean;
  onExitPage: () => void;
  onClose: () => void;
  onSelectTask: () => void;
  onSelectChat: (id: string) => void;
  onEnterSplit: () => void;
  onExitSplit: () => void;
  onNewChat?: () => void;
  taskKnown: boolean;
}) {
  const t = useT();
  const me = useMe();
  const location = useLocation();
  const query = useConversation(orgId, conversationId);
  const conversation = query.data;
  const readOnly = useTaskReadOnly(orgId, task?.space_id);
  const settings = useAgentSettingsParam();
  const crewState = useCrewMembers(
    orgId,
    conversation?.space_id,
    conversation?.crew_id ?? null,
  );
  const config = useAgentConfig(
    orgId,
    conversation?.agent.space_id ?? conversation?.space_id,
    conversation?.agent_id ?? "",
  );
  const missing =
    isApiError(query.error) &&
    (query.error.status === 404 || query.error.status === 403);
  const foreign = Boolean(
    conversation && task && conversation.task_id !== task.id,
  );
  // 会话失效或不属于任务：主导航记忆改记去掉面板参数的地址
  useRejectNavLocation(
    missing || foreign,
    missing || foreign ? stripPanel(location.pathname, location.search) : null,
  );

  const validConversation = conversation && !foreign ? conversation : undefined;

  const header = tabbed ? (
    <PageHeader
      wrap={false}
      compact
      className="gap-2"
      leading={
        <IconButton
          label={t("common.close")}
          icon={<Icon name="x" />}
          size="28"
          onClick={onExitPage}
        />
      }
      actions={
        <>
          {validConversation && (
            <ConversationStatusMenu
              conversation={validConversation}
              readOnly={readOnly}
            />
          )}
          {validConversation && task && (
            <TaskConversationTools
              key={validConversation.id}
              orgId={orgId}
              task={task}
              conversation={validConversation}
              readOnly={readOnly}
            />
          )}
          {canSplit && (
            <>
              <span
                aria-hidden
                className="mx-0.5 h-4 w-px shrink-0 bg-line-subtle"
              />
              <Button
                size="28"
                variant="ghost"
                leading={<Icon name="panel-left" size={14} />}
                onClick={onEnterSplit}
                className="shrink-0 whitespace-nowrap"
              >
                {t("tasks.detail.splitView")}
              </Button>
            </>
          )}
        </>
      }
    >
      <TaskWorkspaceTabs
        task={task}
        displayId={displayId}
        conversations={conversations}
        activeConversationId={conversationId}
        activeConversation={validConversation ?? null}
        activeCrewName={crewState.crew?.name ?? null}
        activeView="chat"
        onSelectTask={onSelectTask}
        onSelectChat={onSelectChat}
        onCloseChat={onClose}
        onNewChat={validConversation && task ? onNewChat : undefined}
      />
    </PageHeader>
  ) : (
    <PageHeader
      wrap={false}
      compact
      className="@max-lg:px-2 @lg:gap-2"
      leading={
        <IconButton
          label={t("tasks.detail.aiPanelClose")}
          icon={<Icon name="x" />}
          size="28"
          onClick={onClose}
        />
      }
      actions={
        <>
          {validConversation && task && (
            <TaskConversationTools
              key={validConversation.id}
              orgId={orgId}
              task={task}
              conversation={validConversation}
              readOnly={readOnly}
            />
          )}
          <span
            aria-hidden
            className="mx-0.5 h-4 w-px shrink-0 bg-line-subtle"
          />
          <Button
            size="28"
            variant="ghost"
            leading={<Icon name="maximize-2" size={14} />}
            onClick={onExitSplit}
            className="shrink-0 whitespace-nowrap"
          >
            {t("tasks.detail.tabbedView")}
          </Button>
        </>
      }
    >
      {validConversation && (
        <>
          <AgentAvatar
            agentId={validConversation.agent.id}
            spaceId={validConversation.agent.space_id}
            name={validConversation.agent.name}
            avatar={validConversation.agent.avatar}
            size={20}
          />
          <span
            title={[
              crewState.crew?.name ?? validConversation.agent.name,
              validConversation.title,
            ]
              .filter(Boolean)
              .join(" · ")}
            className="min-w-0 truncate text-body font-medium"
          >
            {crewState.crew?.name ?? validConversation.agent.name}
            {validConversation.title && (
              <span className="font-normal text-fg-muted">
                {" "}
                · {validConversation.title}
              </span>
            )}
          </span>
          <ConversationStatusMenu
            conversation={validConversation}
            readOnly={readOnly}
            compactWhenNarrow
          />
        </>
      )}
    </PageHeader>
  );

  let body: React.ReactNode;
  if (
    query.isLoading ||
    !taskKnown ||
    (conversation?.crew_id && crewState.query.isLoading)
  )
    body = <PageSkeleton />;
  else if (foreign)
    body = (
      <PageState
        icon={
          <Icon name="hifox-alert-circle" size={28} className="text-danger" />
        }
        title={t("tasks.detail.aiPanelNotInTask")}
      />
    );
  else if (!conversation)
    body = (
      <PageState
        icon={
          <Icon name="hifox-alert-circle" size={28} className="text-danger" />
        }
        title={missing ? t("chat.page.notFound") : t("chat.page.loadFailed")}
        action={
          !missing && (
            <Button
              variant="outline"
              size="28"
              onClick={() => void query.refetch()}
            >
              {t("common.retry")}
            </Button>
          )
        }
      />
    );
  else
    body = (
      <ConversationView
        orgId={orgId}
        agent={{ ...conversation.agent, ...config }}
        crew={crewState.crew}
        conversation={conversation}
        spaceId={conversation.space_id}
        onOpenSettings={() =>
          settings.open(
            conversation.agent_id,
            conversation.agent.space_id ?? conversation.space_id,
          )
        }
        empty={
          <div className="flex flex-col items-center gap-3 text-center">
            <Icon name="hifox-bot" size={32} className="text-fg-muted" />
            <p className="text-body text-fg-secondary">
              {t("chat.page.readyEmpty", {
                title: conversationTitle(conversation) ?? t("chat.untitled"),
              })}
            </p>
          </div>
        }
      />
    );

  const reviewDisabled =
    readOnly ||
    !conversation ||
    Boolean(conversation.archived_at) ||
    conversation.lifecycle !== "OPEN" ||
    conversation.owner_user_id !== me.data?.id;

  return (
    <ConversationFrame
      orgId={orgId}
      conversationId={!foreign ? (conversation?.id ?? null) : null}
      reviewDisabled={reviewDisabled}
      header={header}
    >
      {body}
    </ConversationFrame>
  );
}

function stripPanel(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  params.delete("conversationId");
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
