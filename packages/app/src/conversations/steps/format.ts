import type { Run, RunFailureCode, RunResult } from "@openfox/api";
import type { MessageKey, Translate } from "@openfox/i18n";

import type { Turn } from "./model";

/**
 * 统一的耗时格式（设计稿各处写法不一致，按 G6 统一）：
 * < 10 秒保留一位小数（「1.2 秒」，整数不带 .0）；10–59 秒取整（「12 秒」）；≥ 60 秒「x 分 y 秒」。
 * 英文为「1.2s」「12s」「1m 18s」。负数、NaN 按 0 处理。
 */
export function formatDuration(ms: number, t: Translate): string {
  const value = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (value < 10_000) {
    const seconds = Math.round(value / 100) / 10;
    if (seconds < 10)
      return t("steps.duration.seconds", { seconds: String(seconds) });
  }
  const total = Math.round(value / 1000);
  if (total < 60) return t("steps.duration.seconds", { seconds: total });
  return t("steps.duration.minutes", {
    minutes: Math.floor(total / 60),
    seconds: total % 60,
  });
}

/** 两个时间点之间的毫秒数；任一缺失或非法时返回 null。 */
export function elapsedMs(
  from: string | null | undefined,
  to: string | Date | null | undefined,
): number | null {
  if (!from || !to) return null;
  const start = new Date(from).getTime();
  const end = (to instanceof Date ? to : new Date(to)).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

type FailureCode = Exclude<RunFailureCode, "">;

/** 契约 RunFailureCode 的全部取值（空串除外）；类型保证新增枚举时这里必须同步。 */
export const FAILURE_CODES = [
  "CREDENTIAL_REJECTED",
  "QUOTA_EXHAUSTED",
  "RATE_LIMITED",
  "PROVIDER_OVERLOADED",
  "MODEL_NOT_FOUND",
  "CONTEXT_TOO_LARGE",
  "IMAGE_TOO_LARGE",
  "NETWORK_UNREACHABLE",
  "WORKTREE_PREP_FAILED",
  "WORKDIR_BUSY",
  "REPO_UNAVAILABLE",
  "RUNTIME_UNAVAILABLE",
  "QUEUE_TIMEOUT",
  "RUN_TIMEOUT",
  "AUTHORIZATION_REVOKED",
  "UNKNOWN_PROCESS",
  "PREPARE_FAILED",
  "INTERNAL",
] as const satisfies readonly FailureCode[];

// 反向检查：FAILURE_CODES 覆盖全部枚举
type Missing = Exclude<FailureCode, (typeof FAILURE_CODES)[number]>;
const coverage: Missing extends never ? true : Missing = true;
void coverage;

const isFailureCode = (code: string): code is FailureCode =>
  (FAILURE_CODES as readonly string[]).includes(code);

/** failure_code → 标题与说明的文案键；空串或未知码用通用文案。 */
export function failureMessageKeys(
  code: string | null | undefined,
  detail?: string | null,
): {
  title: MessageKey;
  description: MessageKey;
} {
  // The supervisor serializes its structured ErrorCode as a summary prefix.
  // Only use it for generic failures; never override a specific server code.
  if (
    (!code || code === "INTERNAL") &&
    /^OUTPUT_LIMIT(?:\s*:|$)/.test(detail?.trim() ?? "")
  ) {
    return {
      title: "steps.error.outputLimitTitle",
      description: "steps.error.outputLimitDescription",
    };
  }
  const key = code && isFailureCode(code) ? code : "generic";
  return {
    title: `steps.error.titles.${key}`,
    description: `steps.error.descriptions.${key}`,
  };
}

/** 判断回合或 Run 是否处于失败态（用于区分 FAILED 与 CANCELED，避免取消原因被当作错误详情）。 */
export function isFailedRun(
  turn: Pick<Turn, "finalState">,
  run?: Pick<Run, "state" | "failure_code"> | null,
): boolean {
  return (
    turn.finalState === "failed" ||
    run?.state === "FAILED" ||
    Boolean(run?.failure_code)
  );
}

/**
 * 提炼一次 Run 的原始错误详情：依次取 failed 事件的 detail / text、运行结果摘要；
 * 仅在失败态下回退到服务端保存的 run.reason（如 PrepareFailed、排队超时、核对标失败）。
 */
export function resolveRunErrorDetail(
  turn: Pick<Turn, "error" | "finalState">,
  result?: Pick<RunResult, "summary"> | null,
  run?: Pick<Run, "state" | "failure_code" | "reason"> | null,
): string | null {
  const candidates = [
    turn.error?.detail,
    turn.error?.text,
    result?.summary,
    isFailedRun(turn, run) ? run?.reason : null,
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/** 组合错误码与错误详情用于复制；详情已带相同错误码前缀时不重复拼接。 */
export function formatErrorCopyText(
  failureCode?: string | null,
  detail?: string | null,
  fallback?: string,
): string {
  const code = failureCode?.trim() ?? "";
  const message = detail?.trim() ?? "";
  if (code && message) {
    if (
      message === code ||
      (message.startsWith(code) && /^[:：\s]/.test(message.slice(code.length)))
    ) {
      return message;
    }
    return `${code}: ${message}`;
  }
  return code || message || fallback || "";
}

/** Hide only the system's duplicate failure summary, never a partial reply. */
export function isDuplicateRunError(
  body: string,
  result?: RunResult | null,
): boolean {
  return (
    result?.status === "FAILED" &&
    !result.output?.trim() &&
    Boolean(result.summary?.trim()) &&
    body.trim() === result.summary.trim()
  );
}

/**
 * 阶段 12d（F-08）：worktree 准备失败后「改为直接在源目录运行」时使用的源目录；无法确定时返回 null（不显示入口）。
 *   - 会话已选择 WORKTREE 目录：用该目录；
 *   - 会话选择了其他方式（DIRECT / REUSE / BASELINE）：不提供（已是直接运行，或来源是其他会话）；
 *   - 会话未选择：Agent 配置为指定目录（EXPLICIT）+ worktree 隔离且恰好一个根时用该根（多个根无法确定是哪个）。
 */
export function directRetryDirectory(
  selection: { mode: string; directory?: string } | null | undefined,
  config:
    | {
        directory_mode: string;
        directory_roots?: string[] | null;
        workdir_isolation?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (selection)
    return selection.mode === "WORKTREE" && selection.directory
      ? selection.directory
      : null;
  const roots = config?.directory_roots ?? [];
  return config?.directory_mode === "EXPLICIT" &&
    config.workdir_isolation === "WORKTREE" &&
    roots.length === 1
    ? (roots[0] ?? null)
    : null;
}
