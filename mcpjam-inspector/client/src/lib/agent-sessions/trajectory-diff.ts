/**
 * Projects local ACP sessions and hosted compare transcripts into a unified
 * turn-aligned trajectory diff across active Playground Compare lanes.
 */
import type { UIMessage } from "ai";
import { resolveLocalAgentMcpAppTool } from "@/components/playground/local-agent-mcp-app";
import type {
  AgentPlanEntry,
  AgentTurnUsageSummary,
} from "@/lib/agent-sessions/agent-session-view";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";
import {
  extractFileArtifacts,
  isPlainObject,
  normalizeTrajectoryToolName,
  stableSerialize,
  summarizeStepSignals,
  type TrajectoryBehaviorTag,
  type TrajectoryDiffResult,
  type TrajectoryDiffRow,
  type TrajectoryLaneColumn,
  type TrajectoryLaneInput,
  type TrajectoryLaneInputHosted,
  type TrajectoryLaneInputLocal,
  type TrajectoryLaneTurn,
  type TrajectoryMcpAppArtifact,
  type TrajectoryRowAlignment,
  type TrajectoryStep,
  type TrajectoryStepStatus,
  type TrajectoryTurnDescriptor,
} from "./trajectory-diff-model";

export * from "./trajectory-diff-model";

function collectKnownToolNames(
  toolsMetadata?: Record<string, Record<string, unknown>>,
  toolServerMap?: Record<string, string>,
): string[] {
  return Array.from(
    new Set([
      ...Object.keys(toolsMetadata ?? {}),
      ...Object.keys(toolServerMap ?? {}),
    ]),
  );
}

function projectLocalAgentTurns(
  lane: TrajectoryLaneInputLocal,
): TrajectoryLaneTurn[] {
  const events: readonly AgentTraceEvent[] = lane.view?.events ?? [];
  if (events.length === 0) return [];

  const knownToolNames = collectKnownToolNames(
    lane.toolsMetadata,
    lane.toolServerMap,
  );
  const turns: TrajectoryLaneTurn[] = [];

  interface MutableTurn {
    turnIndex: number;
    promptText: string;
    startedAt: number;
    endedAt: number | null;
    steps: TrajectoryStep[];
    stepsById: Map<string, { step: TrajectoryStep; startAt: number; endAt: number }>;
    approvalCount: number;
    rejectedApprovalCount: number;
    usage: AgentTurnUsageSummary | null;
    finalResponse: string;
    errorMessage: string | null;
    imageCount: number;
  }

  let current: MutableTurn | null = null;

  const finalize = (turn: MutableTurn, isLast: boolean): TrajectoryLaneTurn => {
    const signals = summarizeStepSignals(turn.steps);
    const fileArtifacts = extractFileArtifacts(turn.steps);
    const mcpAppArtifacts: TrajectoryMcpAppArtifact[] = [];
    for (const step of turn.steps) {
      if (step.mcpAppToolName) {
        const resolved = resolveLocalAgentMcpAppTool(
          step.rawTitle,
          lane.toolsMetadata,
          lane.toolServerMap,
        );
        if (resolved) {
          mcpAppArtifacts.push({
            toolName: resolved.toolName,
            serverId: resolved.serverId,
            stepIndex: step.index,
          });
        }
      }
    }
    const endAt = turn.endedAt;
    return {
      turnIndex: turn.turnIndex,
      promptText: turn.promptText,
      durationMs:
        endAt !== null ? Math.max(0, endAt - turn.startedAt) : null,
      steps: turn.steps,
      ...signals,
      approvalCount: turn.approvalCount,
      rejectedApprovalCount: turn.rejectedApprovalCount,
      usage: turn.usage,
      finalResponse: turn.finalResponse.trim(),
      errorMessage: turn.errorMessage,
      inProgress: isLast && Boolean(lane.view?.turnActive),
      fileArtifacts,
      mcpAppArtifacts,
      imageCount: turn.imageCount,
    };
  };

  for (const event of events) {
    switch (event.type) {
      case "user_message": {
        if (current) {
          turns.push(finalize(current, false));
        }
        current = {
          turnIndex: turns.length,
          promptText: event.text,
          startedAt: event.at,
          endedAt: null,
          steps: [],
          stepsById: new Map(),
          approvalCount: 0,
          rejectedApprovalCount: 0,
          usage: null,
          finalResponse: "",
          errorMessage: null,
          imageCount: 0,
        };
        break;
      }
      case "agent_message_chunk": {
        if (!current) break;
        current.finalResponse += event.text;
        current.imageCount += event.images?.length ?? 0;
        current.endedAt = event.at;
        break;
      }
      case "tool_call": {
        if (!current) break;
        const normalized = normalizeTrajectoryToolName(
          event.title,
          event.toolName,
          knownToolNames,
          lane.mcpServerNames,
        );
        const mcpApp = resolveLocalAgentMcpAppTool(
          event.title,
          lane.toolsMetadata,
          lane.toolServerMap,
        );
        const existing = current.stepsById.get(event.toolCallId);
        if (existing) {
          existing.step.rawTitle = event.title;
          existing.step.canonicalName = normalized.canonicalName;
          existing.step.origin = normalized.origin;
          if (event.rawInput !== undefined) existing.step.input = event.rawInput;
          if (event.status) {
            existing.step.status =
              event.status === "in_progress" ? "running" : event.status;
          }
          existing.endAt = event.at;
          existing.step.durationMs = Math.max(0, existing.endAt - existing.startAt);
        } else {
          const step: TrajectoryStep = {
            index: current.steps.length + 1,
            toolCallId: event.toolCallId,
            canonicalName: normalized.canonicalName,
            rawTitle: event.title,
            origin: normalized.origin,
            toolKind: event.kind,
            status:
              event.status === "in_progress"
                ? "running"
                : (event.status ?? "pending"),
            durationMs: null,
            input: event.rawInput,
            locations: [...(event.locations ?? [])],
            diffs: [],
            images: [...(event.images ?? [])],
            mcpAppToolName: mcpApp?.toolName ?? null,
          };
          current.steps.push(step);
          current.stepsById.set(event.toolCallId, {
            step,
            startAt: event.at,
            endAt: event.at,
          });
          current.imageCount += event.images?.length ?? 0;
        }
        break;
      }
      case "tool_call_update": {
        if (!current) break;
        let tracked = current.stepsById.get(event.toolCallId);
        if (!tracked) {
          const title = event.title ?? event.toolName ?? "Tool call";
          const normalized = normalizeTrajectoryToolName(
            title,
            event.toolName,
            knownToolNames,
            lane.mcpServerNames,
          );
          const step: TrajectoryStep = {
            index: current.steps.length + 1,
            toolCallId: event.toolCallId,
            canonicalName: normalized.canonicalName,
            rawTitle: title,
            origin: normalized.origin,
            status: "pending",
            durationMs: null,
            locations: [],
            diffs: [],
            images: [],
            mcpAppToolName:
              resolveLocalAgentMcpAppTool(
                title,
                lane.toolsMetadata,
                lane.toolServerMap,
              )?.toolName ?? null,
          };
          current.steps.push(step);
          tracked = { step, startAt: event.at, endAt: event.at };
          current.stepsById.set(event.toolCallId, tracked);
        }
        tracked.endAt = event.at;
        tracked.step.durationMs = Math.max(0, tracked.endAt - tracked.startAt);
        if (event.title !== undefined || event.toolName !== undefined) {
          const nextTitle = event.title ?? tracked.step.rawTitle;
          const normalized = normalizeTrajectoryToolName(
            nextTitle,
            event.toolName,
            knownToolNames,
            lane.mcpServerNames,
          );
          tracked.step.rawTitle = nextTitle;
          tracked.step.canonicalName = normalized.canonicalName;
          tracked.step.origin = normalized.origin;
          const mcpApp = resolveLocalAgentMcpAppTool(
            nextTitle,
            lane.toolsMetadata,
            lane.toolServerMap,
          );
          if (mcpApp) tracked.step.mcpAppToolName = mcpApp.toolName;
        }
        if (event.status !== undefined) {
          tracked.step.status =
            event.status === "in_progress" ? "running" : event.status;
        }
        if (event.rawInput !== undefined) tracked.step.input = event.rawInput;
        if (event.rawOutput !== undefined) {
          tracked.step.output = event.rawOutput;
        } else if (event.text !== undefined) {
          tracked.step.output = event.text;
        }
        if (event.locations !== undefined) {
          tracked.step.locations = [...event.locations];
        }
        if (event.diffs?.length) {
          tracked.step.diffs = [...tracked.step.diffs, ...event.diffs];
        }
        if (event.images?.length) {
          tracked.step.images = [...tracked.step.images, ...event.images];
          current.imageCount += event.images.length;
        }
        current.endedAt = event.at;
        break;
      }
      case "permission_request": {
        if (!current) break;
        current.approvalCount += 1;
        break;
      }
      case "permission_resolved": {
        if (!current) break;
        if (event.outcome.outcome === "cancelled") {
          current.rejectedApprovalCount += 1;
        }
        break;
      }
      case "turn_usage": {
        if (!current) break;
        current.usage = {
          ...(event.inputTokens !== undefined
            ? { inputTokens: event.inputTokens }
            : {}),
          ...(event.outputTokens !== undefined
            ? { outputTokens: event.outputTokens }
            : {}),
          ...(event.totalTokens !== undefined
            ? { totalTokens: event.totalTokens }
            : {}),
          ...(event.thoughtTokens !== undefined
            ? { thoughtTokens: event.thoughtTokens }
            : {}),
          ...(event.cachedReadTokens !== undefined
            ? { cachedReadTokens: event.cachedReadTokens }
            : {}),
          ...(event.cachedWriteTokens !== undefined
            ? { cachedWriteTokens: event.cachedWriteTokens }
            : {}),
        };
        break;
      }
      case "turn_end": {
        if (!current) break;
        current.endedAt = event.at;
        break;
      }
      case "error": {
        if (!current) break;
        current.errorMessage = event.message;
        current.endedAt = event.at;
        break;
      }
      default:
        break;
    }
  }

  if (current) {
    turns.push(finalize(current, true));
  }

  return turns;
}

function extractUserText(message: UIMessage): string {
  const parts = Array.isArray(message.parts) ? message.parts : [];
  const text = parts
    .map((part) => {
      if (part && typeof part === "object" && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
  return text;
}

function projectHostedTurns(
  lane: TrajectoryLaneInputHosted,
): TrajectoryLaneTurn[] {
  if (lane.messages.length === 0) return [];

  const knownToolNames = collectKnownToolNames(
    lane.toolsMetadata,
    lane.toolServerMap,
  );
  const turns: TrajectoryLaneTurn[] = [];
  let current: {
    turnIndex: number;
    promptText: string;
    steps: TrajectoryStep[];
    finalResponse: string;
    errorMessage: string | null;
  } | null = null;

  const flush = (isLast: boolean) => {
    if (!current) return;
    const signals = summarizeStepSignals(current.steps);
    const mcpAppArtifacts: TrajectoryMcpAppArtifact[] = [];
    for (const step of current.steps) {
      if (step.mcpAppToolName) {
        const resolved = resolveLocalAgentMcpAppTool(
          step.rawTitle,
          lane.toolsMetadata,
          lane.toolServerMap,
        );
        if (resolved) {
          mcpAppArtifacts.push({
            toolName: resolved.toolName,
            serverId: resolved.serverId,
            stepIndex: step.index,
          });
        }
      }
    }
    const summary = isLast ? lane.summary : null;
    turns.push({
      turnIndex: current.turnIndex,
      promptText: current.promptText,
      durationMs: summary?.durationMs ?? null,
      steps: current.steps,
      ...signals,
      approvalCount: 0,
      rejectedApprovalCount: 0,
      usage:
        summary && summary.tokens > 0
          ? { totalTokens: summary.tokens }
          : null,
      finalResponse: current.finalResponse.trim(),
      errorMessage: current.errorMessage,
      inProgress: isLast && summary?.status === "running",
      fileArtifacts: [],
      mcpAppArtifacts,
      imageCount: 0,
    });
  };

  for (const message of lane.messages) {
    if (message.role === "user") {
      if (current) flush(false);
      current = {
        turnIndex: turns.length,
        promptText: extractUserText(message),
        steps: [],
        finalResponse: "",
        errorMessage: null,
      };
      continue;
    }

    if (message.role !== "assistant" || !current) continue;
    const parts = Array.isArray(message.parts) ? message.parts : [];
    for (const part of parts) {
      if (!part || typeof part !== "object" || !("type" in part)) continue;
      const partRecord = part as Record<string, unknown>;
      const type = String(partRecord.type);
      if (type === "text" && typeof partRecord.text === "string") {
        current.finalResponse = current.finalResponse
          ? `${current.finalResponse}\n${partRecord.text}`
          : partRecord.text;
        continue;
      }
      const isDynamicTool = type === "dynamic-tool";
      const isTypedTool = type.startsWith("tool-");
      if (!isDynamicTool && !isTypedTool) continue;

      const rawName = isDynamicTool
        ? String(partRecord.toolName ?? "tool")
        : type.slice("tool-".length);
      const toolCallId = String(
        partRecord.toolCallId ?? `hosted-tool-${current.steps.length + 1}`,
      );
      const state = String(partRecord.state ?? "");
      const status: TrajectoryStepStatus =
        state === "output-error"
          ? "failed"
          : state === "output-available"
            ? "completed"
            : state === "input-streaming" || state === "input-available"
              ? "running"
              : "pending";
      const normalized = normalizeTrajectoryToolName(
        rawName,
        rawName,
        knownToolNames,
        lane.mcpServerNames,
      );
      const mcpApp = resolveLocalAgentMcpAppTool(
        rawName,
        lane.toolsMetadata,
        lane.toolServerMap,
      );
      current.steps.push({
        index: current.steps.length + 1,
        toolCallId,
        canonicalName: normalized.canonicalName,
        rawTitle: rawName,
        origin: normalized.origin,
        status,
        durationMs: null,
        input: partRecord.input,
        output: partRecord.errorText ?? partRecord.output,
        locations: [],
        diffs: [],
        images: [],
        mcpAppToolName: mcpApp?.toolName ?? null,
      });
    }
  }

  flush(true);
  return turns;
}

function findDifferingInputKeys(steps: readonly TrajectoryStep[]): string[] {
  if (steps.length < 2) return [];
  const inputObjects = steps.map((step) =>
    isPlainObject(step.input) ? step.input : null,
  );
  if (inputObjects.some((obj) => obj === null)) return [];
  const allKeys = new Set<string>();
  for (const obj of inputObjects) {
    if (!obj) continue;
    for (const key of Object.keys(obj)) allKeys.add(key);
  }
  const differing: string[] = [];
  for (const key of Array.from(allKeys).sort()) {
    const serialized = new Set(
      inputObjects.map((obj) => stableSerialize(obj?.[key])),
    );
    if (serialized.size > 1) differing.push(key);
  }
  return differing;
}

function buildBehaviorTags(
  turn: TrajectoryLaneTurn | null,
  plan: AgentPlanEntry[] | null,
  anyOtherLaneUsedMcp: boolean,
): TrajectoryBehaviorTag[] {
  if (!turn) return [];
  const tags: TrajectoryBehaviorTag[] = [];
  if (turn.recoveredRetries > 0) {
    tags.push({
      kind: "recovered",
      label:
        turn.recoveredRetries === 1
          ? "Recovered (1 retry)"
          : `Recovered (${turn.recoveredRetries} retries)`,
      tone: "warning",
    });
  }
  if (turn.hasLoopRisk) {
    tags.push({
      kind: "loop_risk",
      label: "Loop risk",
      tone: "warning",
    });
  }
  if (turn.approvalCount > 0) {
    tags.push({
      kind: "approval_friction",
      label:
        turn.approvalCount === 1
          ? "1 approval prompt"
          : `${turn.approvalCount} approval prompts`,
      tone: "warning",
    });
  }
  if (
    anyOtherLaneUsedMcp &&
    turn.mcpToolCount === 0 &&
    turn.builtinToolCount > 0
  ) {
    tags.push({
      kind: "local_fallback",
      label: "Local fallback",
      tone: "info",
    });
  }
  if (plan && plan.length > 0) {
    const completed = plan.filter((entry) => entry.status === "completed").length;
    tags.push({
      kind: "plan",
      label: `Plan ${completed}/${plan.length}`,
      tone: "neutral",
    });
  }
  return tags;
}

/**
 * Builds the turn-aligned trajectory diff across all active compare panes.
 */
export function buildTrajectoryDiff(
  lanes: readonly TrajectoryLaneInput[],
  requestedTurnIndex?: number,
): TrajectoryDiffResult {
  const laneTurns = lanes.map((lane) => ({
    lane,
    turns:
      lane.kind === "local"
        ? projectLocalAgentTurns(lane)
        : projectHostedTurns(lane),
  }));

  const maxTurnCount = laneTurns.reduce(
    (max, item) => Math.max(max, item.turns.length),
    0,
  );

  const turns: TrajectoryTurnDescriptor[] = [];
  for (let i = 0; i < maxTurnCount; i += 1) {
    const promptText =
      laneTurns
        .map((item) => item.turns[i]?.promptText)
        .find((text): text is string => Boolean(text && text.trim())) ??
      `Turn ${i + 1}`;
    turns.push({ index: i, promptText });
  }

  const selectedTurnIndex =
    turns.length === 0
      ? 0
      : requestedTurnIndex !== undefined &&
          requestedTurnIndex >= 0 &&
          requestedTurnIndex < turns.length
        ? requestedTurnIndex
        : turns.length - 1;

  const selectedTurns = laneTurns.map(
    (item) => item.turns[selectedTurnIndex] ?? null,
  );
  const anyLaneUsedMcp = selectedTurns.some(
    (turn) => (turn?.mcpToolCount ?? 0) > 0,
  );

  const laneColumns: TrajectoryLaneColumn[] = laneTurns.map(({ lane }, idx) => {
    const turn = selectedTurns[idx] ?? null;
    if (lane.kind === "local") {
      const state = lane.view?.state ?? null;
      const status: TrajectoryLaneColumn["status"] = lane.busy
        ? "running"
        : state === "crashed" || Boolean(turn?.errorMessage)
          ? "error"
          : lane.ready || turn !== null
            ? "ready"
            : "idle";
      return {
        id: lane.id,
        kind: "local",
        label: lane.label,
        subtitle: lane.subtitle,
        logoSrc: lane.logoSrc,
        status,
        turn,
        contextUsed: lane.view?.usage?.used ?? null,
        contextSize: lane.view?.usage?.size ?? null,
        costUsd:
          lane.view?.usage?.cost?.currency === "USD"
            ? lane.view.usage.cost.amount
            : null,
        plan: lane.view?.plan ?? null,
        behaviorTags: buildBehaviorTags(
          turn,
          lane.view?.plan ?? null,
          anyLaneUsedMcp,
        ),
      };
    }

    const summaryStatus = lane.summary?.status;
    const status: TrajectoryLaneColumn["status"] =
      summaryStatus === "running"
        ? "running"
        : summaryStatus === "error" || Boolean(turn?.errorMessage)
          ? "error"
          : turn !== null || summaryStatus === "ready"
            ? "ready"
            : "idle";
    return {
      id: lane.id,
      kind: "hosted",
      label: lane.label,
      subtitle: lane.subtitle,
      logoSrc: lane.logoSrc,
      status,
      turn,
      contextUsed: null,
      contextSize: null,
      costUsd:
        lane.summary?.cost && lane.summary.cost.completeness !== "unavailable"
          ? lane.summary.cost.knownSubtotalUsd
          : null,
      plan: null,
      behaviorTags: buildBehaviorTags(turn, null, anyLaneUsedMcp),
    };
  });

  const lanesWithTurn = laneColumns.filter((lane) => lane.turn !== null);
  const maxSteps = laneColumns.reduce(
    (max, lane) => Math.max(max, lane.turn?.steps.length ?? 0),
    0,
  );

  const rows: TrajectoryDiffRow[] = [];
  let firstDivergenceStep: number | null = null;
  let alignedCount = 0;
  let divergedCount = 0;
  let errorCount = 0;

  for (let stepIdx = 0; stepIdx < maxSteps; stepIdx += 1) {
    const cells: Record<string, TrajectoryStep | null> = {};
    const presentSteps: TrajectoryStep[] = [];
    for (const lane of laneColumns) {
      const step = lane.turn?.steps[stepIdx] ?? null;
      cells[lane.id] = step;
      if (step) presentSteps.push(step);
    }

    const hasError = presentSteps.some((step) => step.status === "failed");
    const uniqueNames = new Set(presentSteps.map((step) => step.canonicalName));
    const missingInSomeParticipatingLane =
      lanesWithTurn.length > 1 && presentSteps.length < lanesWithTurn.length;

    let alignment: TrajectoryRowAlignment;
    if (hasError) {
      alignment = "error";
      errorCount += 1;
    } else if (lanesWithTurn.length <= 1) {
      alignment = "single";
    } else if (uniqueNames.size === 1 && !missingInSomeParticipatingLane) {
      alignment = "aligned";
      alignedCount += 1;
    } else {
      alignment = "diverged";
      divergedCount += 1;
    }

    if (
      firstDivergenceStep === null &&
      (alignment === "diverged" || alignment === "error")
    ) {
      firstDivergenceStep = stepIdx + 1;
    }

    rows.push({
      stepNumber: stepIdx + 1,
      alignment,
      cells,
      differingInputKeys:
        uniqueNames.size === 1 ? findDifferingInputKeys(presentSteps) : [],
    });
  }

  return {
    turns,
    selectedTurnIndex,
    lanes: laneColumns,
    rows,
    firstDivergenceStep,
    alignedCount,
    divergedCount,
    errorCount,
    hasAnyTurnData: turns.length > 0,
  };
}
