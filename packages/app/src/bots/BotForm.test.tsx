import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError } from "@openfox/api";
import { BotForm } from "./BotForm";

const { create, refetch } = vi.hoisted(() => ({
  create: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("../context", async (original) => ({
  ...(await original<typeof import("../context")>()),
  useApi: () => ({ bots: { create } }),
}));
vi.mock("../computers/queries", () => ({ useDevices: () => ({ data: [] }) }));
vi.mock("../organization/MembersSettingsPage", () => ({
  useMemberDetails: () => ({
    data: ["OWNER", "ADMIN", "MEMBER", "GUEST"].map((role) => ({
      role,
      user_id: role,
      full_name: role,
    })),
    refetch,
  }),
}));
it("负责人只显示组织管理员，保存遇到角色变更时明确提示并允许重新选择", async () => {
  create
    .mockRejectedValueOnce(
      new ApiError({
        status: 400,
        code: "BOT_OWNER_INVALID",
        message: "internal",
      }),
    )
    .mockResolvedValueOnce({ id: "b" });
  const saved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BotForm org="org" bots={[]} close={vi.fn()} saved={saved} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByPlaceholderText("例如：研发周报助手"), {
    target: { value: "周报" },
  });
  const owner = screen.getByRole("combobox", { name: "负责人" });
  fireEvent.click(owner);
  const options = within(screen.getByRole("listbox"));
  expect(options.queryByText("MEMBER")).toBeNull();
  expect(options.queryByText("GUEST")).toBeNull();
  fireEvent.click(options.getByRole("option", { name: "ADMIN" }));
  const submit = screen.getByRole("button", { name: "创建" });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent("请重新选择");
  expect(submit).toBeDisabled();
  expect(refetch).toHaveBeenCalled();
  fireEvent.click(owner);
  fireEvent.click(screen.getByRole("option", { name: "OWNER" }));
  fireEvent.click(submit);
  await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("b"));
  expect(create).toHaveBeenLastCalledWith(
    "org",
    expect.objectContaining({ owner_id: "OWNER" }),
  );
});
