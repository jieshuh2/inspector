/**
 * Run one task through an agent CLI with no UI: create a session, send each
 * prompt, answer permission requests by policy, and return the whole trace
 * with a summary. This is what a batch (the benchmark) drives; the gateway
 * and the Agents panel drive the same session manager interactively.
 *
 * Permission policy:
 * - `bypass` asks the agent to stop asking (`mode` = `bypassPermissions`), so
 *   nothing is requested and nothing is logged. The default.
 * - `approve` keeps the agent asking and allows every request once, so each
 *   decision lands in the trace.
 * - `deny` rejects every request, to measure what an agent does when refused.
 */
import type {
  AgentCliId,
  AgentInitialConfig,
  AgentMcpServer,
} from "../../../shared/agent-session-protocol.js";
import type {
  AgentPermissionOption,
  AgentStopReason,
  AgentTraceEvent,
} from "../../../shared/agent-session-trace.js";
import { AgentSessionError, type AgentSessionManager } from "./session-manager.js";

export type PermissionPolicy = "bypass" | "approve" | "deny";

export interface HeadlessTask {
  cli: AgentCliId;
  /** Absolute directory the agent works in. */
  cwd: string;
  /** One prompt per turn, sent in order in the same session. */
  prompts: readonly string[];
  mcpServers?: readonly AgentMcpServer[];
  /** Settings applied before the first prompt, in order. */
  config?: readonly AgentInitialConfig[];
  permissionPolicy?: PermissionPolicy;
  /** Wall-clock budget for all turns together. */
  timeoutMs?: number;
}

export type HeadlessOutcome = "completed" | "timeout" | "crashed" | "cancelled";

export interface TokenTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
}

export interface HeadlessSummary {
  turns: number;
  durationMs: number;
  /** Summed over every `turn_usage` event; top-level counts only. */
  tokens: TokenTotals;
  /** Models the agent reported using, including auxiliary ones. */
  models: string[];
  /** The session's running cost when the agent reports one (USD). */
  costUsd: number | null;
  toolCalls: { total: number; byName: Record<string, number> };
  permissions: { requested: number; allowed: number; rejected: number; cancelled: number };
  /**
   * Fraction of each account usage window spent when the run began and when
   * it ended, so a batch can budget runs against the subscription.
   */
  quota: Record<string, { start: number; end: number; resetsAt?: number }>;
  /** What the agent said after the last prompt. */
  finalMessage: string;
  /** Why the session crashed, when it did. */
  error: string | null;
}

export interface HeadlessResult {
  sessionId: string;
  outcome: HeadlessOutcome;
  stopReason: AgentStopReason | null;
  events: AgentTraceEvent[];
  summary: HeadlessSummary;
}

export const DEFAULT_HEADLESS_TIMEOUT_MS = 10 * 60_000;
/** How long a cancelled turn gets to wind down before the session is stopped. */
const CANCEL_GRACE_MS = 10_000;

const BYPASS_MODE: AgentInitialConfig = { id: "mode", value: "bypassPermissions" };
const COPILOT_BYPASS: AgentInitialConfig = { id: "allow_all", value: "on" };

/** The task's settings, plus the mode the permission policy needs. */
export function configForPolicy(
  config: readonly AgentInitialConfig[],
  policy: PermissionPolicy,
  cli?: AgentCliId,
): AgentInitialConfig[] {
  if (policy !== "bypass") return [...config];
  const bypass = cli === "copilot" ? COPILOT_BYPASS : BYPASS_MODE;
  if (config.some((entry) => entry.id === bypass.id)) {
    return [...config];
  }
  return [...config, bypass];
}

function pickOption(
  options: readonly AgentPermissionOption[],
  policy: Exclude<PermissionPolicy, "bypass">,
): string | null {
  const kinds =
    policy === "approve" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  for (const kind of kinds) {
    const match = options.find((option) => option.kind === kind);
    if (match) return match.optionId;
  }
  return null;
}

function summarize(
  events: readonly AgentTraceEvent[],
  durationMs: number,
): HeadlessSummary {
  const tokens: TokenTotals = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
  };
  const models = new Set<string>();
  const toolNames = new Map<string, string>();
  const permissions = { requested: 0, allowed: 0, rejected: 0, cancelled: 0 };
  const optionKinds = new Map<string, string>();
  const quota: HeadlessSummary["quota"] = {};
  let turns = 0;
  let costUsd: number | null = null;
  let finalMessage = "";
  let error: string | null = null;

  for (const event of events) {
    switch (event.type) {
      case "turn_usage":
        for (const field of Object.keys(tokens) as Array<keyof TokenTotals>) {
          tokens[field] += event[field] ?? 0;
        }
        for (const entry of event.models ?? []) models.add(entry.model);
        break;
      case "usage":
        if (event.cost?.currency === "USD") costUsd = event.cost.amount;
        for (const window of event.rateLimit?.windows ?? []) {
          quota[window.name] = {
            start: quota[window.name]?.start ?? window.utilization,
            end: window.utilization,
            ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}),
          };
        }
        break;
      case "user_message":
        finalMessage = "";
        break;
      case "agent_message_chunk":
        finalMessage += event.text;
        break;
      case "tool_call":
        toolNames.set(event.toolCallId, event.toolName ?? event.title);
        break;
      case "tool_call_update":
        if (event.toolName && !toolNames.has(event.toolCallId)) {
          toolNames.set(event.toolCallId, event.toolName);
        }
        break;
      case "permission_request":
        permissions.requested += 1;
        for (const option of event.options) optionKinds.set(`${event.requestId}:${option.optionId}`, option.kind);
        break;
      case "permission_resolved": {
        if (event.outcome.outcome === "cancelled") {
          permissions.cancelled += 1;
          break;
        }
        const kind = optionKinds.get(`${event.requestId}:${event.outcome.optionId}`) ?? "";
        if (kind.startsWith("allow")) permissions.allowed += 1;
        else permissions.rejected += 1;
        break;
      }
      case "turn_end":
        turns += 1;
        break;
      case "state_changed":
        if (event.state === "crashed") error = event.reason ?? "The agent crashed.";
        break;
      default:
        break;
    }
  }
  const byName: Record<string, number> = {};
  for (const name of toolNames.values()) byName[name] = (byName[name] ?? 0) + 1;
  return {
    turns,
    durationMs,
    tokens,
    models: [...models].sort(),
    costUsd,
    toolCalls: { total: toolNames.size, byName },
    permissions,
    quota,
    finalMessage,
    error,
  };
}

export async function runHeadlessTask(
  manager: AgentSessionManager,
  task: HeadlessTask,
  projectId = "headless",
): Promise<HeadlessResult> {
  const policy = task.permissionPolicy ?? "bypass";
  const startedAt = Date.now();
  const deadline = startedAt + (task.timeoutMs ?? DEFAULT_HEADLESS_TIMEOUT_MS);
  const { session, started } = manager.createSession({
    projectId,
    cli: task.cli,
    cwd: task.cwd,
    mcpServers: task.mcpServers,
    config: configForPolicy(task.config ?? [], policy, task.cli),
  });

  const events: AgentTraceEvent[] = [];
  const handle = (event: AgentTraceEvent): void => {
    events.push(event);
    if (event.type !== "permission_request" || policy === "bypass") return;
    const optionId = pickOption(event.options, policy);
    try {
      manager.decideApproval(
        session.id,
        event.requestId,
        optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" },
      );
    } catch (error) {
      // A request that was settled in the meantime (cancel, stop) is not ours to answer.
      if (!(error instanceof AgentSessionError) || error.code !== "unknown_approval") throw error;
    }
  };
  const subscription = manager.subscribe(session.id, projectId, 0, handle);
  events.push(...subscription.replay);

  let outcome: HeadlessOutcome = "completed";
  let stopReason: AgentStopReason | null = null;
  try {
    await started;
    for (const prompt of task.prompts) {
      if (manager.getSession(session.id)?.state === "crashed") break;
      const { done } = manager.prompt(session.id, prompt);
      const finished = await raceDeadline(done, deadline);
      if (!finished) {
        outcome = "timeout";
        await manager.cancel(session.id);
        await raceDeadline(done, Date.now() + CANCEL_GRACE_MS);
        break;
      }
      const last = [...events].reverse().find((event) => event.type === "turn_end");
      stopReason = last?.type === "turn_end" ? last.stopReason : null;
      if (stopReason === "cancelled") {
        outcome = "cancelled";
        break;
      }
    }
    if (manager.getSession(session.id)?.state === "crashed") outcome = "crashed";
  } finally {
    subscription.unsubscribe();
    await manager.stop(session.id);
  }
  // `stop` records its own events after the subscription is gone.
  const recorded = manager.subscribe(session.id, projectId, 0, () => {});
  recorded.unsubscribe();
  return {
    sessionId: session.id,
    outcome,
    stopReason,
    events: recorded.replay,
    summary: summarize(recorded.replay, Date.now() - startedAt),
  };
}

/** True when `work` settled before `deadline` (epoch ms). */
async function raceDeadline(work: Promise<unknown>, deadline: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([work.then(() => true as const), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}
