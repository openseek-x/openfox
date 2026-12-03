import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Avatar } from "./Avatar";
import { Card } from "./Card";
import { Chip } from "./Chip";
import { EmptyState } from "./EmptyState";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { PageHeader } from "./PageHeader";

describe("OPE-44 组件库收口基元", () => {
  it("PageHeader 渲染统一顶栏、标题与操作槽位", () => {
    const { rerender, container } = render(
      <PageHeader
        title="我的任务"
        leading={<span data-testid="lead">L</span>}
        actions={<button type="button">新建</button>}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "我的任务" }),
    ).toBeVisible();
    expect(screen.getByTestId("lead")).toBeVisible();
    expect(screen.getByRole("button", { name: "新建" })).toBeVisible();
    expect(container.firstElementChild?.className).toContain("flex-wrap");

    rerender(<PageHeader wrap={false} compact title="单行分栏" />);
    expect(container.firstElementChild?.className).toContain("flex-nowrap");
    expect(container.firstElementChild?.className).not.toContain("flex-wrap");
    expect(container.firstElementChild?.className).toContain("h-11");
    expect(container.firstElementChild?.className).toContain("px-3");

    rerender(<PageHeader flush title="贴底 Tab 顶栏" />);
    expect(container.firstElementChild?.className).toContain("flex-wrap");
    expect(container.firstElementChild?.className).not.toContain("py-1");
  });

  it("Card 按 variant 输出对应的轻描边/阴影语义类", () => {
    const { rerender, container } = render(<Card>flat</Card>);
    expect(container.firstElementChild?.className).toContain(
      "border-line-subtle",
    );
    expect(container.firstElementChild?.className).not.toContain("shadow-card");

    rerender(<Card variant="elevated">elevated</Card>);
    expect(container.firstElementChild?.className).toContain("shadow-card");

    rerender(<Card variant="subtle">subtle</Card>);
    expect(container.firstElementChild?.className).toContain(
      "bg-surface-muted/45",
    );
  });

  it("Chip 支持尺寸、激活态、禁用态和点击回调", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <Chip size="24" active onClick={onClick}>
        进行中
      </Chip>,
    );
    const btn = screen.getByRole("button", { name: "进行中" });
    expect(btn.className).toContain("h-6");
    expect(btn.className).toContain("bg-surface-active");
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Chip size="28" pill disabled onClick={onClick}>
        全部空间
      </Chip>,
    );
    const disabledBtn = screen.getByRole("button", { name: "全部空间" });
    expect(disabledBtn).toBeDisabled();
    expect(disabledBtn.className).toContain("rounded-full");
  });

  it("EmptyState 渲染居中占位、描述、动作与加载态语义", () => {
    render(
      <EmptyState
        busy
        title="加载中"
        description="正在同步数据"
        actions={<button type="button">重试</button>}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("heading", { level: 2, name: "加载中" }),
    ).toBeVisible();
    expect(screen.getByText("正在同步数据")).toBeVisible();
  });

  it("Avatar subtle 模式采用低饱和中性底色，Icon 使用精密工作台线宽", () => {
    render(
      <>
        <Avatar name="Alice" size={16} subtle />
        <Icon name="search" size={16} label="搜索" />
        <Icon name="search" size={24} label="大搜索" />
      </>,
    );
    const avatar = screen.getByRole("img", { name: "Alice" });
    expect(avatar.className).toContain("bg-surface-muted");
    expect(avatar.style.background).toBe("");
    expect(screen.getByRole("img", { name: "搜索" })).toHaveAttribute(
      "stroke-width",
      "1.75",
    );
    expect(screen.getByRole("img", { name: "大搜索" })).toHaveAttribute(
      "stroke-width",
      "1.6",
    );
  });

  it("IconButton primary 变体保持高对比反色图标前景", () => {
    render(
      <IconButton
        label="新建任务"
        variant="primary"
        size="28"
        icon={<Icon name="plus" />}
      />,
    );
    const btn = screen.getByRole("button", { name: "新建任务" });
    expect(btn.className).toContain("bg-primary");
    expect(btn.className).toContain("text-fg-inverse");
    expect(btn.className).not.toContain("text-fg-secondary");
  });
});
