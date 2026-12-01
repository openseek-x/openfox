import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { createApi, HttpClient, type Run } from "@openfox/api";
import { I18nProvider } from "@openfox/i18n";
import { ToastProvider } from "@openfox/ui";

import { createQueryClient } from "../../App";
import { ApiProvider } from "../../context";
import { apiError, json } from "../../settings/testing";
import { RunMetaInfo, RunTranscriptDialog } from "./RunTranscriptDialog";

const view = (ui: React.ReactElement) =>
  render(<I18nProvider initialLocale="zh-CN">{ui}</I18nProvider>);

const TS = "2026-11-30T07:31:05Z";

function renderTranscript(runData: Partial<Run>, events: unknown[] = []) {
  const fullRun: Run = {
    id: "r1",
    organization_id: "o1",
    space_id: "s1",
    conversation_id: "c1",
    agent_id: "a1",
    computer_id: "d1",
    grant_id: "g1",
    config_version: 1,
    grant_version: 1,
    actor_id: "u1",
    state: "FAILED",
    generation: 1,
    reconciliation_required: false,
    reason: "",
    version: 2,
    created_at: TS,
    updated_at: TS,
    finished_at: TS,
    failure_code: "",
    started_at: null,
    usage: null,
    duration_ms: 600,
    ...runData,
  };
  const transport = vi.fn((input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname.replace(
      /^\/api/,
      "",
    );
    if (path === "/v1/organizations/o1/runs/r1")
      return Promise.resolve(json(200, fullRun));
    if (path === "/v1/organizations/o1/runs/r1/events")
      return Promise.resolve(json(200, { events, next_cursor: "0" }));
    if (path === "/v1/organizations/o1/runs/r1/result")
      return Promise.resolve(apiError(404, "NOT_FOUND"));
    if (path === "/v1/organizations/o1/runs/r1/artifacts")
      return Promise.resolve(json(200, { artifacts: [] }));
    if (path === "/v1/organizations/o1/people")
      return Promise.resolve(json(200, { people: [] }));
    return Promise.resolve(apiError(404, "NOT_FOUND"));
  });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <ToastProvider>
            <ApiProvider
              api={createApi(
                new HttpClient("/api", transport as unknown as typeof fetch),
              )}
            >
              <RunTranscriptDialog
                orgId="o1"
                runId="r1"
                summary={{
                  conversation_title: "打开一下淘宝",
                  task_display_id: null,
                }}
                onClose={vi.fn()}
              />
            </ApiProvider>
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("RunMetaInfo", () => {
  it("显示触发人与来源，无 retry_of 与核对时不显示对应项", () => {
    view(
      <RunMetaInfo
        run={{ actor_id: "12345678-aaaa" }}
        summary={{ conversation_title: "t", task_display_id: "T-1" }}
        personName="张三"
      />,
    );
    expect(screen.getByText("张三")).toBeTruthy();
    expect(screen.getByText("任务")).toBeTruthy();
    expect(screen.queryByText(/重试自/)).toBeNull();
    expect(screen.queryByText(/核对流程/)).toBeNull();
  });

  it("有 retry_of 时来源为重试并可点击定位，核对时显示提示", async () => {
    const onLocate = vi.fn();
    view(
      <RunMetaInfo
        run={{
          actor_id: "12345678-aaaa",
          retry_of: "abcdef12-0000",
          reconciled: true,
        }}
        onLocate={onLocate}
      />,
    );
    expect(screen.getByText("12345678")).toBeTruthy();
    await userEvent.click(screen.getByText("abcdef12"));
    expect(onLocate).toHaveBeenCalledWith("abcdef12-0000");
    expect(screen.getByText("重试")).toBeTruthy();
    expect(screen.getByText(/核对流程/)).toBeTruthy();
  });
});

describe("RunTranscriptDialog 错误原因与复制", () => {
  it("无事件 PrepareFailed 不误判为空，展示 run.reason 且复制全部包含错误码与原因", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderTranscript({
      state: "FAILED",
      failure_code: "WORKTREE_PREP_FAILED",
      reason: "working directory could not be prepared",
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("准备工作目录失败"),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByText("诊断详情"));
    expect(
      within(dialog).getByText("working directory could not be prepared"),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "复制全部" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = (writeText.mock.calls as unknown[][])[0]?.[0] as string;
    expect(copied).toContain(
      "WORKTREE_PREP_FAILED: working directory could not be prepared",
    );
  });

  it("CANCELED 运行即使带 run.reason 也不作为错误详情输出到复制全部", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderTranscript(
      {
        state: "CANCELED",
        failure_code: "",
        reason: "canceled before start",
      },
      [
        {
          id: "ev-1",
          organization_id: "o1",
          run_id: "r1",
          generation: 1,
          sequence: 1,
          stream_seq: 1,
          type: "step",
          safe_payload: {
            data: {
              schema: 1,
              step: { id: "p1", kind: "prep_env", state: "interrupted" },
            },
          },
          occurred_at: TS,
          received_at: TS,
        },
      ],
    );
    const dialog = await screen.findByRole("dialog");
    const copyAll = within(dialog).getByRole("button", {
      name: "复制全部",
    });
    await waitFor(() => expect(copyAll).toBeEnabled());
    await user.click(copyAll);
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = (writeText.mock.calls as unknown[][])[0]?.[0] as string;
    expect(copied).not.toContain("canceled before start");
  });
});
