import { resetDrafts } from "../conversations/drafts";
import { WorkspacePersistence } from "../conversations/WorkspacePersistence";
import { DirectChatList } from "../conversations/DirectChat";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";

import { isApiError, type Organization } from "@openfox/api";
import { useT } from "@openfox/i18n";
import {
  Avatar,
  Badge,
  Drawer,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  cn,
  useToast,
  type IconName,
} from "@openfox/ui";

import { useInstructionNavigation } from "../agents/settings/instructionNavigation";
import { ProxyDialog } from "../settings/ProxyDialog";
import { NotificationWatcher } from "../me/NotificationWatcher";
import { useMyPreferences } from "../me/queries";
import { isMacPlatform } from "../me/shortcuts";
import { outlineStyle, readCachedTheme, useResolvedTheme } from "../me/theme";
import { OrgIcon } from "../organization/OrgIcon";
import { MembersNavigation } from "../agents/MembersPage";
import { AgentSettingsHost } from "../agents/settings/AgentSettingsDrawer";
import { CrewSettingsHost } from "../agents/settings/CrewSettingsDrawer";
import { ComputersRailButton } from "../computers/ComputersRail";
import {
  ChatPanel,
  RowsSkeleton,
  useCurrentConversationId,
} from "../conversations/ChatPanel";
import { conversationDestination } from "../conversations/chatNavigation";
import { ConversationItem } from "../conversations/ConversationItem";
import { NewChatButton } from "../conversations/NewChatPopover";
import { useConversations } from "../conversations/queries";
import { keys, useApi } from "../context";
import { useInboxStats } from "../inbox/queries";
import { OnboardingWizard } from "../onboarding/OnboardingWizard";
import { onboardingPending } from "../onboarding/state";
import { useOrgEvents } from "../realtime/useOrgEvents";
import { localKeys, readLocal, writeLocal } from "../storage";
import { SettingsNavigation } from "../settings/SettingsLayout";
import { CreateSpaceHost } from "../spaces/create/CreateSpaceDialog";
import { joinedSpaces, useDeletedSpaceRedirect } from "../spaces/queries";
import { SpaceIcon } from "../spaces/SpaceIcon";
import { JoinOrCreateSpace } from "../spaces/SpacesNav";
import { useAutoRegisterLocal } from "../computers/localRegistration";
import {
  desktopBridge,
  type DesktopAccount,
  isDesktop,
  isMacDesktop,
} from "../desktop";
import { SearchLauncher } from "../search/SearchLauncher";
import { DesktopNav } from "./DesktopNav";
import { BotsPanel } from "../bots/BotsPanel";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { RailIcon } from "./RailIcon";
import { usePanelWidth } from "./panelWidth";
import {
  NavRejectContext,
  clearNavMemory,
  moduleOf,
  navTarget,
  recordNav,
  type NavReject,
} from "./navMemory";
import { AdvancedGuide } from "./AdvancedGuide";
import { LayoutModeButton, railItemsFor, useLayoutMode } from "./layoutMode";
import { SpaceMoreMenu } from "./SpaceMoreMenu";
import { SpaceTaskNav } from "./SpaceTaskNav";
import {
  CreateTaskProvider,
  NewTaskButton,
} from "../tasks/create/CreateTaskProvider";

/** 组织内的应用外壳：标题栏 + 图标栏 + 导航面板 + 主区域（Figma 03 页 S1）。 */
export function OrgLayout() {
  const t = useT();
  const { orgId = "" } = useParams();
  const api = useApi();
  const organizations = useQuery({
    queryKey: keys.organizations,
    queryFn: api.me.organizations,
  });
  const [collapsed, setCollapsed] = useState(
    () => readLocal(localKeys.sidebarCollapsed) === "1",
  );
  const [wizard, setWizard] = useState(() => onboardingPending(orgId));
  const sidebar = usePanelWidth({
    storageKey: localKeys.sidebarWidth,
    initial: 260,
    min: 220,
    max: 480,
    remaining: 439,
  });
  const location = useLocation();
  const narrow = sidebar.availableWidth > 0 && sidebar.availableWidth < 700;
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [location.key, narrow]);
  // ⌘\ / Ctrl+\ 快捷切换左侧导航侧栏（同步监听桌面端内置浏览器内按键透传）
  const toggleSidebar = useCallback(() => {
    if (narrow) {
      setNavOpen((open) => !open);
      return;
    }
    setCollapsed((prev) => {
      const next = !prev;
      writeLocal(localKeys.sidebarCollapsed, next ? "1" : null);
      return next;
    });
  }, [narrow]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (event.key !== "\\" && event.code !== "Backslash") return;
      event.preventDefault();
      toggleSidebar();
    };
    window.addEventListener("keydown", onKeyDown);
    const unlisten = desktopBridge()?.onBrowserToggleSidebar?.((event) => {
      if (event.side === "left") toggleSidebar();
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlisten?.();
    };
  }, [toggleSidebar]);
  const inSettings = location.pathname.startsWith(`/o/${orgId}/settings`);
  const inMembers = location.pathname.startsWith(`/o/${orgId}/members`);
  // 首页内打开对话仍保留首页侧栏，与主导航高亮使用同一规则。
  const inChat = moduleOf(orgId, location.pathname, location.search) === "chat";
  // 主导航记忆：每次路由变化记录当前模块的最近地址（只在本次打开期间）
  const rejectRef = useRef<NavReject | null>(null);
  useEffect(() => {
    const current = location.pathname + location.search;
    const rejected =
      rejectRef.current?.key === location.key ? rejectRef.current : null;
    // 组织根（会被重定向）和被页面判定为失效的地址不记；失效时改记去掉失效参数的地址
    if (rejected) {
      if (rejected.replacement) recordNav(orgId, rejected.replacement);
      return;
    }
    if (current === `/o/${orgId}` || current === `/o/${orgId}/`) return;
    recordNav(orgId, current);
  }, [orgId, location.pathname, location.search, location.key]);
  // 每个组织一条实时事件连接，按事件失效任务、收件箱、会话缓存
  useOrgEvents(orgId);
  // 阶段 3a · 正在查看的空间被删除时跳回收件箱
  useDeletedSpaceRedirect(orgId);
  // 桌面端：本机还没注册时自动注册到当前组织
  useAutoRegisterLocal(orgId);

  useEffect(() => {
    writeLocal(localKeys.lastOrg, orgId);
    setWizard(onboardingPending(orgId));
  }, [orgId]);
  // 阶段 4b · 外壳底色按账号的外边框色覆盖（主题决定深浅色的取值）
  const prefs = useMyPreferences();
  const theme = useResolvedTheme(prefs.data?.theme ?? readCachedTheme());

  const releaseForSecurity = useInstructionNavigation()?.releaseForSecurity;
  const revoked =
    (organizations.data &&
      !organizations.data.some((item) => item.id === orgId)) ||
    (isApiError(organizations.error) &&
      [401, 403].includes(organizations.error.status));
  useLayoutEffect(() => {
    if (revoked) releaseForSecurity?.();
  }, [revoked, releaseForSecurity]);
  if (organizations.isLoading)
    return <div className="h-screen bg-surface-app" aria-busy="true" />;
  const org = organizations.data?.find((item) => item.id === orgId);
  if (organizations.data && !org)
    return (
      <Navigate
        to={
          organizations.data[0] ? `/o/${organizations.data[0].id}` : "/welcome"
        }
        replace
      />
    );
  if (!org) return null;

  const changeCollapsed = (next: boolean) => {
    writeLocal(localKeys.sidebarCollapsed, next ? "1" : null);
    setCollapsed(next);
  };
  const sidebarHidden = collapsed || sidebar.width === 0;

  const navigation = inSettings ? (
    <SettingsNavigation orgId={orgId} />
  ) : inMembers ? (
    <MembersNavigation orgId={orgId} />
  ) : moduleOf(orgId, location.pathname) === "bots" ? (
    <BotsPanel key={orgId} org={orgId} />
  ) : inChat ? (
    <ChatPanel orgId={orgId} />
  ) : (
    // 按组织重新挂载，侧栏的本机折叠状态随组织切换
    <Navigation
      key={orgId}
      orgId={orgId}
      showNewTask={narrow || !sidebarHidden}
    />
  );
  const rail = <Rail orgId={orgId} botsEnabled={org.bots_enabled === true} />;

  return (
    <WorkspacePersistence key={orgId} orgId={orgId}>
      <NavRejectContext.Provider value={rejectRef}>
        <CreateTaskProvider orgId={orgId}>
          <div
            className="flex h-screen flex-col bg-surface-app"
            style={outlineStyle(prefs.data?.outline_color ?? 0, theme)}
          >
            <TitleBar
              org={org}
              organizations={organizations.data ?? []}
              showNewTask={narrow || sidebarHidden}
              navigationOpen={narrow ? navOpen : !sidebarHidden}
              navigationIsDrawer={narrow}
              onToggleNavigation={toggleSidebar}
            />
            <div
              ref={sidebar.containerRef}
              className="flex min-h-0 flex-1 gap-2 px-2 pb-2"
            >
              {narrow ? (
                <Drawer
                  open={navOpen}
                  onClose={() => setNavOpen(false)}
                  title={t("shell.a11y.sidebar")}
                  side="left"
                  width="min(320px, calc(100vw - 32px))"
                >
                  <div className="flex h-full bg-surface-sidebar">
                    {rail}
                    {navigation}
                  </div>
                </Drawer>
              ) : (
                <div className="relative flex shrink-0">
                  <aside
                    aria-label={t("shell.a11y.sidebar")}
                    className="flex shrink-0 overflow-hidden rounded-xl bg-surface-sidebar ring-1 ring-line-floating"
                  >
                    {rail}
                    <div
                      id="org-sidebar-panel"
                      style={{ width: collapsed ? 0 : sidebar.width }}
                      aria-hidden={sidebarHidden}
                      inert={sidebarHidden}
                      className={cn(
                        "flex min-w-0 shrink-0 overflow-hidden",
                        !sidebar.resizing &&
                          "transition-[width] duration-150 ease-out motion-reduce:transition-none",
                      )}
                    >
                      <div
                        style={{ width: Math.max(sidebar.min, sidebar.width) }}
                        className="flex min-w-0 shrink-0"
                      >
                        {navigation}
                      </div>
                    </div>
                  </aside>
                  <PanelResizeHandle
                    {...sidebar}
                    label={t("shell.a11y.resizeSidebar")}
                    controls="org-sidebar-panel"
                    side="left"
                    collapsed={collapsed}
                    onCollapse={() => changeCollapsed(true)}
                    onExpand={() => changeCollapsed(false)}
                    onReset={sidebar.reset}
                    className="absolute inset-y-0 -right-2 w-2"
                  />
                </div>
              )}
              <main
                data-org-main
                className="min-w-0 flex-1 overflow-auto rounded-xl bg-surface-card shadow-card ring-1 ring-line-floating"
              >
                <Outlet />
              </main>
            </div>
            {/* 阶段 2a · Agent / 小队设置抽屉（?agentSettings= / ?crewSettings=，任何页面可打开） */}
            <AgentSettingsHost orgId={orgId} />
            <CrewSettingsHost orgId={orgId} />
            {/* 阶段 3a · 新建空间向导（?createSpace=1，任何页面可打开） */}
            <CreateSpaceHost orgId={orgId} />
            {/* 阶段 4c · 新通知弹出（不渲染内容） */}
            <NotificationWatcher orgId={orgId} />
            {wizard && (
              <OnboardingWizard
                orgId={orgId}
                onClose={() => setWizard(false)}
              />
            )}
          </div>
        </CreateTaskProvider>
      </NavRejectContext.Provider>
    </WorkspacePersistence>
  );
}

function TitleBar({
  org,
  organizations,
  showNewTask,
  navigationOpen,
  navigationIsDrawer,
  onToggleNavigation,
}: {
  org: Organization;
  organizations: Organization[];
  showNewTask: boolean;
  navigationOpen: boolean;
  navigationIsDrawer: boolean;
  onToggleNavigation: () => void;
}) {
  const t = useT();
  const api = useApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me.get });
  const desktop = isDesktop();
  const macDesktop = isMacDesktop();
  const navigationLabel = t(navigationOpen ? "shell.collapse" : "shell.expand");
  const bridge = desktopBridge();
  const [proxyOpen, setProxyOpen] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  const [accounts, setAccounts] = useState<DesktopAccount[]>([]);
  const name = me.data?.full_name || me.data?.email;
  useEffect(() => {
    if (name) void bridge?.nameAccount?.(name).catch(() => {});
  }, [name, bridge]);
  const toast = useToast();
  const releaseForSecurity = useInstructionNavigation()?.releaseForSecurity;
  const logout = async () => {
    try {
      await api.auth.logout();
    } catch {
      toast(t("connect.remote.requestFailed"), { tone: "error" });
      return;
    }
    await bridge?.nameAccount?.("").catch(() => {});
    releaseForSecurity?.();
    await resetDrafts().catch(() =>
      toast(t("artifacts.persistence.eraseFailed"), { tone: "error" }),
    );
    queryClient.clear();
    clearNavMemory();
    navigate("/login", { replace: true });
  };
  return (
    <header
      className={cn(
        "flex h-10 shrink-0 items-center gap-2 px-3",
        // 桌面端：标题栏可拖动窗口，按钮区域除外；macOS 左侧给红黄绿按钮留位（Figma 组织切换从 x=92 开始）
        desktop &&
          "[-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]",
        macDesktop && "pl-[92px]",
      )}
    >
      <IconButton
        label={navigationLabel}
        title={`${navigationLabel} (${isMacPlatform() ? "⌘\\" : "Ctrl+\\"})`}
        icon={
          <Icon name={navigationOpen ? "panel-left-close" : "panel-left"} />
        }
        size="28"
        variant="ghost"
        className="text-fg-muted"
        aria-expanded={navigationOpen}
        aria-controls={navigationIsDrawer ? undefined : "org-sidebar-panel"}
        aria-haspopup={navigationIsDrawer ? "dialog" : undefined}
        onClick={onToggleNavigation}
      />
      <Menu
        label={t("shell.switchOrg")}
        trigger={({ ref, toggle, open }) => (
          <button
            ref={ref}
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className="flex h-7 items-center gap-2 rounded-lg py-1 pr-2 pl-1 text-body-sm font-semibold tracking-[-0.01em] transition-colors duration-100 hover:bg-control-hover motion-reduce:transition-none"
          >
            <OrgIcon org={org} size={20} />
            <span className="max-w-[22vw] truncate sm:max-w-[160px]">
              {org.name}
            </span>
            <Icon name="chevron-down" size={14} className="text-fg-muted" />
          </button>
        )}
      >
        <MenuLabel>{t("shell.switchOrg")}</MenuLabel>
        {organizations.map((item) => (
          <MenuItem
            key={item.id}
            icon={<OrgIcon org={item} size={20} />}
            selected={item.id === org.id}
            onSelect={() => navigate(`/o/${item.id}`)}
          >
            {item.name}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<Icon name="plus" />}
          onSelect={() => navigate("/welcome?new=1")}
        >
          {t("shell.createOrg")}
        </MenuItem>
      </Menu>
      {showNewTask && <NewTaskButton orgId={org.id} inTitleBar />}
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        {desktop && <DesktopNav />}
        <SearchLauncher orgId={org.id} />
      </div>
      <Menu
        label={me.data?.email ?? ""}
        placement="bottom-end"
        trigger={({ ref, toggle }) => (
          <button
            ref={ref}
            type="button"
            onClick={() => {
              setAccountMenu(false);
              toggle();
            }}
            className="rounded-full"
            aria-label={me.data?.email}
          >
            <Avatar
              name={me.data?.full_name || me.data?.email || "?"}
              src={me.data?.avatar_url}
              size={24}
            />
          </button>
        )}
      >
        {accountMenu ? (
          <>
            <button
              type="button"
              onClick={() => setAccountMenu(false)}
              className="flex w-full items-center gap-2 px-2 py-1.5"
            >
              <Icon name="chevron-left" />
              {t("shell.accounts")}
            </button>
            {accounts
              .filter((a) => a.name || a.current)
              .map((a) => (
                <MenuItem
                  key={a.id}
                  selected={a.current}
                  disabled={a.current}
                  onSelect={() => void bridge?.selectAccount?.(a.id)}
                >
                  {a.name || name}
                </MenuItem>
              ))}
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="plus" />}
              onSelect={() => void bridge?.selectAccount?.(null)}
            >
              {t("shell.addAccount")}
            </MenuItem>
          </>
        ) : (
          <>
            {name && <MenuLabel>{name}</MenuLabel>}
            {bridge?.accounts && (
              <button
                type="button"
                onClick={async () => {
                  setAccounts(await bridge.accounts!());
                  setAccountMenu(true);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-body hover:bg-surface-active"
              >
                {t("shell.switchAccount")}
                <Icon name="chevron-right" />
              </button>
            )}
            <MenuSeparator />
            <MenuLabel>{t("shell.rail.settings")}</MenuLabel>
            {(
              ["profile", "preferences", "notifications", "tokens"] as const
            ).map((path, i) => (
              <MenuItem
                key={path}
                icon={
                  <Icon
                    name={
                      (["user", "settings-2", "bell", "key-round"] as const)[i]!
                    }
                  />
                }
                onSelect={() => navigate(`/o/${org.id}/settings/${path}`)}
              >
                {t(`settings.items.${path}`)}
              </MenuItem>
            ))}
            {desktop && (
              <MenuItem
                icon={<Icon name="monitor" />}
                onSelect={() => navigate(`/o/${org.id}/settings/daemon`)}
              >
                {t("shell.localService")}
              </MenuItem>
            )}
            {bridge?.getProxy && (
              <MenuItem
                icon={<Icon name="globe" />}
                onSelect={() => setProxyOpen(true)}
              >
                {t("shell.proxyTitle")}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="log-out" />}
              onSelect={() => void logout()}
            >
              {t("common.logout")}
            </MenuItem>
          </>
        )}
      </Menu>
      {proxyOpen && <ProxyDialog onClose={() => setProxyOpen(false)} />}
    </header>
  );
}

function Rail({ orgId, botsEnabled }: { orgId: string; botsEnabled: boolean }) {
  const t = useT();
  const location = useLocation();
  const current = location.pathname + location.search;
  const active = moduleOf(orgId, location.pathname, location.search);
  // 阶段 8f · 布局模式只改顺序、名称和图标，module 不变，主导航记忆照旧
  const railItems = railItemsFor(useLayoutMode());
  return (
    <nav
      aria-label={t("shell.a11y.rail")}
      className="flex w-[55px] shrink-0 flex-col items-center gap-1.5 border-r border-line-subtle py-3"
    >
      <Icon name="brand-logo" size={28} label="OpenFox" />
      {railItems.map((item) => (
        <Link
          key={item.label}
          to={navTarget(
            orgId,
            item.module,
            current,
            `/o/${orgId}/${item.fallback}`,
          )}
          aria-label={t(item.label)}
          aria-current={active === item.module ? "page" : undefined}
          title={t(item.label)}
          className={cn(
            "flex size-9 items-center justify-center rounded-lg text-fg-muted transition-colors duration-100 not-aria-[current=page]:hover:bg-surface-sidebar-hover not-aria-[current=page]:hover:text-fg-default motion-reduce:transition-none",
            active === item.module &&
              "bg-surface-sidebar-active text-fg-default",
          )}
        >
          <RailIcon name={item.icon} active={active === item.module} />
        </Link>
      ))}
      {botsEnabled && (
        <Link
          to={navTarget(orgId, "bots", current, `/o/${orgId}/bots`)}
          className={cn(
            "flex size-9 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-sidebar-hover",
            active === "bots" && "bg-surface-sidebar-active text-fg-default",
          )}
          aria-label="Bots"
          title="Bots"
          aria-current={active === "bots" ? "page" : undefined}
        >
          <Icon name="robot-head" size={20} />
        </Link>
      )}
      <div className="mt-auto flex flex-col items-center gap-1">
        <LayoutModeButton />
        <ComputersRailButton orgId={orgId} />
      </div>
    </nav>
  );
}

function NavRow({
  to,
  icon,
  label,
  title,
  trailing,
  end,
}: {
  to: string;
  icon: IconName;
  label: string;
  title?: string;
  trailing?: React.ReactNode;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      title={title}
      className={({ isActive }) =>
        cn(
          "flex h-[var(--density-nav-row,30px)] items-center gap-2 rounded-lg pr-1.5 pl-2 text-body-sm transition-colors duration-100 not-aria-[current=page]:hover:bg-surface-sidebar-hover not-aria-[current=page]:hover:text-fg-default motion-reduce:transition-none",
          isActive
            ? "bg-surface-sidebar-active font-medium text-fg-default"
            : "text-fg-secondary",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            name={icon}
            className={cn(
              "shrink-0",
              isActive ? "text-fg-default" : "text-fg-muted",
            )}
          />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {trailing}
        </>
      )}
    </NavLink>
  );
}

/** 侧栏里折叠的空间 id；记录缺失或损坏时全部展开。 */
function readCollapsedSpaces(orgId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(
      readLocal(localKeys.spacesCollapsed(orgId)) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function Navigation({
  orgId,
  showNewTask,
}: {
  orgId: string;
  showNewTask: boolean;
}) {
  const t = useT();
  const conversationId = useCurrentConversationId();
  const api = useApi();
  const base = `/o/${orgId}`;
  // 与收件箱页共用同一个查询键，操作后一起失效
  const inbox = useInboxStats(orgId);
  const spaces = useQuery({
    queryKey: keys.spaces(orgId),
    queryFn: () => api.spaces.list(orgId),
  });
  // 阶段 2b · 与对话页签共用同一份列表缓存（最近优先，取前 5 条）
  const conversations = useConversations(orgId);
  const [spacesOpen, setSpacesOpen] = useState(true);
  const [collapsedSpaces, setCollapsedSpaces] = useState<string[]>(() =>
    readCollapsedSpaces(orgId),
  );
  const toggleSpace = (spaceId: string) => {
    const next = collapsedSpaces.includes(spaceId)
      ? collapsedSpaces.filter((id) => id !== spaceId)
      : [...collapsedSpaces, spaceId];
    setCollapsedSpaces(next);
    writeLocal(localKeys.spacesCollapsed(orgId), JSON.stringify(next));
  };
  const unread = inbox.data?.inbox_unread ?? 0;
  const spaceRef = useRef<HTMLDivElement | null>(null);

  return (
    <nav
      aria-label={t("shell.a11y.navigation")}
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 px-2.5 pt-1">
        <h2 className="min-w-0 flex-1 truncate text-body font-semibold tracking-[-0.01em] text-fg-default">
          {t("shell.home")}
        </h2>
        {showNewTask && <NewTaskButton orgId={orgId} />}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-3">
        <div className="flex flex-col gap-0.5">
          <NavRow
            to={`${base}/inbox`}
            icon="inbox"
            label={t("shell.inbox")}
            trailing={
              unread > 0 ? (
                <Badge
                  tone={
                    inbox.data?.inbox_important_unread ? "danger" : "neutral"
                  }
                >
                  {unread}
                </Badge>
              ) : undefined
            }
          />
          <NavRow
            to={`${base}/my-tasks`}
            icon="user-check"
            label={t("shell.myTasks")}
          />
          <NavRow
            to={`${base}/assistant`}
            icon="bot-face"
            label={t("shell.assistant")}
          />
          <NavRow
            to={`${base}/agents`}
            icon="bot"
            label={t("shell.allAgents")}
            title={t("shell.allAgentsHint")}
          />
          <NavRow
            to={`${base}/market`}
            icon="store"
            label={t("shell.market")}
            title={t("shell.marketHint")}
          />
        </div>

        {spaces.data?.some((space) => space.triage_favorited) && (
          <>
            <SectionLabel label={t("chat.list.favorites")} />
            {spaces.data
              .filter((space) => space.triage_favorited)
              .map((space) => (
                <NavRow
                  key={space.id}
                  to={`${base}/spaces/${space.id}/triage`}
                  icon="star"
                  label={`${t("spaces.triage.title")} · ${space.name}`}
                />
              ))}
          </>
        )}
        <div className="group flex items-center pr-1">
          <SectionLabel label={t("shell.chat")} />
          {/* 「+」平时隐藏，悬停分组行或展开浮层时出现（与「我的空间」分组行一致） */}
          <span className="of-row-actions mt-3 ml-auto">
            <NewChatButton orgId={orgId} variant="section" />
          </span>
        </div>
        <DirectChatList orgId={orgId} compact rail="home" />
        {conversations.isLoading ? (
          <RowsSkeleton rows={2} />
        ) : conversations.list.length === 0 ? (
          <p className="px-2.5 py-1 text-body-sm text-fg-muted">
            {conversations.isError
              ? t("chat.list.loadFailed")
              : t("chat.list.noAgentConversations")}
          </p>
        ) : (
          conversations.list
            .slice(0, 5)
            .map((item) => (
              <ConversationItem
                key={item.id}
                to={conversationDestination(orgId, item, "home")}
                conversation={item}
                selected={conversationId === item.id}
              />
            ))
        )}

        <div ref={spaceRef} className="group flex items-center pr-1">
          <SectionLabel
            label={t("shell.mySpaces")}
            open={spacesOpen}
            onToggle={() => setSpacesOpen((v) => !v)}
          />
          {/* 阶段 3a · 「+」平时隐藏，悬停分组行时出现（Figma 页 10 · 0.5） */}
          <span className="of-row-actions mt-3 ml-auto">
            <JoinOrCreateSpace orgId={orgId} variant="icon" />
          </span>
        </div>
        {spacesOpen &&
          // 阶段 3a：只列已加入的空间，按个人顺序（服务端已排序）
          joinedSpaces(spaces.data).map((space) => (
            <div key={space.id} className="flex flex-col gap-0.5">
              {/* 点空间名折叠 / 展开它的子项，状态按组织存在本机 */}
              <button
                type="button"
                aria-expanded={!collapsedSpaces.includes(space.id)}
                onClick={() => toggleSpace(space.id)}
                className="group/space flex h-[30px] items-center gap-2 rounded-lg pr-1.5 pl-2 text-left text-body-sm font-medium text-fg-secondary transition-colors duration-100 hover:bg-surface-sidebar-hover hover:text-fg-default motion-reduce:transition-none"
              >
                <SpaceIcon icon={space.icon} />
                <span className="truncate">{space.name}</span>
                {space.visibility === "private" && (
                  <Icon
                    name="lock"
                    size={12}
                    className="text-fg-muted"
                    label={t("spaces.access.private")}
                  />
                )}
                <Icon
                  name="chevron-down"
                  size={12}
                  className={cn(
                    "shrink-0 text-fg-muted transition-transform",
                    collapsedSpaces.includes(space.id)
                      ? "-rotate-90"
                      : "pointer-fine:opacity-0 pointer-fine:group-hover/space:opacity-100 pointer-fine:group-focus-visible/space:opacity-100",
                  )}
                />
              </button>
              {!collapsedSpaces.includes(space.id) && (
                <div className="ml-[15px] flex flex-col gap-0.5 border-l border-line-subtle pl-2">
                  <NavRow
                    to={`${base}/spaces/${space.id}/tasks`}
                    icon="square-check"
                    label={t("shell.space.tasks")}
                  />
                  {/* 任务的下一级：迭代 / 分拣台 / 视图 / 专项（Figma 03 页 S5a） */}
                  <SpaceTaskNav
                    orgId={orgId}
                    spaceId={space.id}
                    features={space.features}
                  />
                  <NavRow
                    to={`${base}/spaces/${space.id}/agents`}
                    icon="bot"
                    label={t("shell.space.agents")}
                    title={t("shell.space.agentsHint")}
                  />
                  {/* 阶段 5a · Agent 自动化（Figma 侧栏：Agents / Agent 自动化 / 文档库 / 技能） */}
                  <NavRow
                    to={`${base}/spaces/${space.id}/automations`}
                    icon="zap"
                    label={t("automations.navLabel")}
                    title={t("automations.navSubtitle")}
                  />
                  <NavRow
                    to={`${base}/spaces/${space.id}/docs`}
                    icon="book-open"
                    label={t("shell.space.docs")}
                  />
                  <NavRow
                    to={`${base}/spaces/${space.id}/skills`}
                    icon="sparkles"
                    label={t("shell.space.skills")}
                  />
                  {/* 空间「空间设置」：空间设置快捷菜单（Figma 03 页 S5b） */}
                  <SpaceMoreMenu orgId={orgId} spaceId={space.id} />
                </div>
              )}
            </div>
          ))}

        <div className="flex shrink-0 flex-col gap-1 pb-2">
          <SectionLabel label={t("shell.organization")} />
          <NavRow
            to={`${base}/settings/integrations`}
            icon="puzzle"
            label={t("shell.integrations")}
          />
        </div>
      </div>

      {/* 固定底栏：独立于上方滚动区，避免窄高窗口下半截裁切进阶指引 */}
      <div className="flex shrink-0 flex-col gap-1 border-t border-line-subtle px-1.5 py-2">
        {/* 阶段 4c · 进阶指引入口可在开始使用页隐藏（只影响本机）；阶段 8f 起就地展开 */}
        <AdvancedGuide
          orgId={orgId}
          firstSpaceId={joinedSpaces(spaces.data)[0]?.id}
        />
      </div>
    </nav>
  );
}

function SectionLabel({
  label,
  open,
  onToggle,
}: {
  label: string;
  open?: boolean;
  onToggle?: () => void;
}) {
  const content = (
    <>
      <span>{label}</span>
      {onToggle && (
        <Icon
          name="chevron-down"
          size={12}
          className={cn("transition-transform", !open && "-rotate-90")}
        />
      )}
    </>
  );
  return onToggle ? (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="mt-3 flex h-7 items-center gap-1 px-2 text-caption font-medium text-fg-muted transition-colors duration-100 hover:text-fg-default motion-reduce:transition-none"
    >
      {content}
    </button>
  ) : (
    <div className="mt-3 flex h-7 items-center gap-1 px-2 text-caption font-medium text-fg-muted">
      {content}
    </div>
  );
}
