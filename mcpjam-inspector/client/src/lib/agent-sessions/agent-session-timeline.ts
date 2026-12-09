/**
 * Projects persisted ACP agent-session trace events into an `EvalTraceSpan[]`
 * timeline and `ModelMessage[]` envelope so the Playground's Trace view renders
 * Copilot (and any other ACP agent) with the same TraceTimeline component used
 * for model & harness compare panes.
 */
import type { JSONValue, ModelMessage } from "ai";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { LiveChatTraceEnvelope } from "@/shared/live-chat-trace";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";

interface OpenToolSpan {
  id: string;
  name: string;
  stepId: string;
  promptIndex: number;
  stepIndex: number;
  startAt: number;
  endAt: number;
  status: "ok" | "error";
  toolCallId: string;
  toolName: string;
  messageStartIndex: number;
  messageEndIndex: number;
}

function toJsonValue(value: unknown): JSONValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }
  if (typeof value === "object") {
    const out: { [key: string]: JSONValue } = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = toJsonValue(v);
    }
    return out;
  }
  return String(value);
}

/**
 * Pure projection from persisted `AgentTraceEvent[]` into a `LiveChatTraceEnvelope`.
 * Returns `null` before the first turn starts so the UI can show its empty state.
 */
export function buildAgentSessionTraceEnvelope(
  events: readonly AgentTraceEvent[],
): LiveChatTraceEnvelope | null {
  if (events.length === 0) return null;

  const baseAt = events[0].at;
  const rel = (at: number) => Math.max(0, at - baseAt);

  const messages: ModelMessage[] = [];
  const spans: EvalTraceSpan[] = [];
  const toolsById = new Map<string, OpenToolSpan>();

  let promptIndex = -1;
  let stepIndex = 0;
  let activeStepId: string | null = null;
  let activeStepStartAt = baseAt;
  let activeStepStartMsgIdx = 0;
  let activeStepUsage: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  } | null = null;
  let assistantBuffer = "";
  let turnStartAt = baseAt;

  const flushAssistantText = () => {
    if (!assistantBuffer) return;
    messages.push({
      role: "assistant",
      content: [{ type: "text", text: assistantBuffer }],
    });
    assistantBuffer = "";
  };

  const closeActiveStep = (endAt: number, status: "ok" | "error" = "ok") => {
    flushAssistantText();
    if (!activeStepId || promptIndex < 0) return;
    const endIdx = Math.max(activeStepStartMsgIdx, messages.length - 1);
    spans.push({
      id: activeStepId,
      name: `Turn ${promptIndex + 1}`,
      category: "step",
      startMs: rel(activeStepStartAt),
      endMs: Math.max(rel(activeStepStartAt), rel(endAt)),
      promptIndex,
      stepIndex,
      status,
      ...(activeStepUsage?.inputTokens !== undefined
        ? { inputTokens: activeStepUsage.inputTokens }
        : {}),
      ...(activeStepUsage?.outputTokens !== undefined
        ? { outputTokens: activeStepUsage.outputTokens }
        : {}),
      ...(activeStepUsage?.totalTokens !== undefined
        ? { totalTokens: activeStepUsage.totalTokens }
        : {}),
      ...(messages.length > activeStepStartMsgIdx
        ? {
            messageStartIndex: activeStepStartMsgIdx,
            messageEndIndex: endIdx,
          }
        : {}),
    });
    activeStepId = null;
    activeStepUsage = null;
  };

  for (const event of events) {
    switch (event.type) {
      case "user_message": {
        closeActiveStep(event.at);
        promptIndex += 1;
        stepIndex = 0;
        turnStartAt = event.at;
        messages.push({ role: "user", content: event.text });
        activeStepStartMsgIdx = messages.length - 1;
        activeStepStartAt = event.at;
        activeStepId = `agent-step-${promptIndex}-${stepIndex}-${event.seq}`;
        break;
      }
      case "agent_message_chunk": {
        assistantBuffer += event.text;
        break;
      }
      case "agent_thought_chunk": {
        // Keep reasoning visible in messages when no step was started yet
        if (promptIndex < 0) break;
        break;
      }
      case "tool_call": {
        if (promptIndex < 0) break;
        flushAssistantText();
        const callMsgIdx = messages.length;
        messages.push({
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: event.toolCallId,
              toolName: event.title,
              input: event.rawInput ?? {},
            },
          ],
        });
        const span: OpenToolSpan = {
          id: `agent-tool-${event.toolCallId}-${event.seq}`,
          name: event.title,
          stepId: activeStepId ?? `agent-step-${promptIndex}-${stepIndex}`,
          promptIndex,
          stepIndex,
          startAt: event.at,
          endAt: event.at,
          status: event.status === "failed" ? "error" : "ok",
          toolCallId: event.toolCallId,
          toolName: event.title,
          messageStartIndex: callMsgIdx,
          messageEndIndex: callMsgIdx,
        };
        if (
          event.text !== undefined ||
          event.rawOutput !== undefined ||
          event.diffs !== undefined
        ) {
          const resultValue =
            event.rawOutput !== undefined
              ? event.rawOutput
              : event.text !== undefined
                ? event.text
                : { diffs: event.diffs };
          messages.push({
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: event.toolCallId,
                toolName: event.title,
                output:
                  typeof resultValue === "string"
                    ? { type: "text", value: resultValue }
                    : { type: "json", value: toJsonValue(resultValue) },
              },
            ],
          });
          span.messageEndIndex = messages.length - 1;
        }
        toolsById.set(event.toolCallId, span);
        break;
      }
      case "tool_call_update": {
        const existing = toolsById.get(event.toolCallId);
        if (!existing) break;
        existing.endAt = event.at;
        if (event.title) {
          existing.name = event.title;
          existing.toolName = event.title;
        }
        if (event.status === "failed") {
          existing.status = "error";
        }
        if (
          event.status === "completed" ||
          event.status === "failed" ||
          event.text !== undefined ||
          event.rawOutput !== undefined
        ) {
          const resultValue =
            event.rawOutput !== undefined
              ? event.rawOutput
              : event.text !== undefined
                ? event.text
                : event.diffs
                  ? { diffs: event.diffs }
                  : {};
          messages.push({
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: event.toolCallId,
                toolName: existing.toolName,
                output:
                  typeof resultValue === "string"
                    ? { type: "text", value: resultValue }
                    : { type: "json", value: toJsonValue(resultValue) },
              },
            ],
          });
          existing.messageEndIndex = messages.length - 1;
        }
        break;
      }
      case "turn_usage": {
        activeStepUsage = {
          ...(event.inputTokens !== undefined
            ? { inputTokens: event.inputTokens }
            : {}),
          ...(event.outputTokens !== undefined
            ? { outputTokens: event.outputTokens }
            : {}),
          ...(event.totalTokens !== undefined
            ? { totalTokens: event.totalTokens }
            : {}),
        };
        break;
      }
      case "turn_end": {
        closeActiveStep(
          event.at,
          event.stopReason === "refusal" ? "error" : "ok",
        );
        break;
      }
      case "error": {
        closeActiveStep(event.at, "error");
        spans.push({
          id: `agent-error-${event.seq}`,
          name: event.message,
          category: "error",
          startMs: rel(event.at),
          endMs: rel(event.at),
          promptIndex: Math.max(0, promptIndex),
          status: "error",
        });
        break;
      }
      default:
        break;
    }
  }

  // Emit all observed tool spans attached to their parent step.
  for (const tool of toolsById.values()) {
    spans.push({
      id: tool.id,
      parentId: tool.stepId,
      name: tool.name,
      category: "tool",
      startMs: rel(tool.startAt),
      endMs: Math.max(rel(tool.startAt), rel(tool.endAt)),
      promptIndex: tool.promptIndex,
      stepIndex: tool.stepIndex,
      status: tool.status,
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      messageStartIndex: tool.messageStartIndex,
      messageEndIndex: tool.messageEndIndex,
    });
  }

  const lastAt = events[events.length - 1].at;
  if (activeStepId) {
    closeActiveStep(lastAt);
  }

  if (spans.length === 0 && messages.length === 0) {
    return null;
  }

  spans.sort((a, b) => a.startMs - b.startMs);

  return {
    traceVersion: 1,
    messages,
    spans,
    traceStartedAtMs: turnStartAt > baseAt ? baseAt : turnStartAt,
    traceEndedAtMs: lastAt,
  };
}
