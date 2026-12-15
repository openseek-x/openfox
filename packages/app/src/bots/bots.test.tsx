import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OrganizationBot } from "@openfox/api";
import { buildMentions } from "../conversations/model";
import { moduleOf, sanitizeNavTarget } from "../shell/navMemory";
import { BotMentionMenu } from "./BotMentionMenu";
describe("组织 Bots", () => {
  it("保留 Bot 的导航位置并隔离组织", () => {
    expect(moduleOf("o1", "/o/o1/bots/b1/chats/c1")).toBe("bots");
    expect(sanitizeNavTarget("o1", "bots", "/o/o2/bots/b1")).toBeNull();
  });
  it("按名字筛选并保留相同名称的不同身份", () => {
    const bot = {
        id: "bot-1",
        name: "组织助手",
        status: "active",
      } as OrganizationBot,
      select = vi.fn();
    render(<BotMentionMenu body="咨询 @组织" bots={[bot]} select={select} />);
    fireEvent.click(screen.getByRole("button", { name: /组织助手.*组织级/ }));
    expect(select).toHaveBeenCalledWith(bot, "咨询 @组织助手 ");
    expect(
      buildMentions(
        "@同名",
        [
          { kind: "bot", id: "b", name: "同名" },
          { kind: "user", id: "u", name: "同名" },
          { kind: "bot", id: "gone", name: "已移除" },
        ],
        "a",
        false,
      ),
    ).toEqual([{ bot_id: "b" }, { user_id: "u" }]);
  });
});
