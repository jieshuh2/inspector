import { describe, expect, it } from "vitest";
import { AgentTraceEventBodySchema } from "../../../../shared/agent-session-trace.js";
import {
  MAX_DIFF_SIDE_CHARS,
  MAX_RAW_JSON_CHARS,
  applyModeToConfig,
  boundJson,
  normalizeConfigOptions,
  normalizeCopilotSessionEvent,
  normalizePermissionRequest,
  normalizeRateLimit,
  normalizeSessionUpdate,
  normalizeTurnUsage,
  withModelOption,
  withModeOption,
} from "../trace-normalizer.js";

describe("normalizeSessionUpdate", () => {
  it("maps message chunks, keeping non-text content types", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi" },
        messageId: "m1",
      }),
    ).toEqual({ type: "agent_message_chunk", text: "hi", messageId: "m1" });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "image", data: "AAAA", mimeType: "image/png" },
      }),
    ).toEqual({ type: "agent_message_chunk", text: "", contentType: "image" });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "resource_link", name: "a", uri: "file:///a.ts" },
      }),
    ).toEqual({
      type: "agent_message_chunk",
      text: "file:///a.ts",
      contentType: "resource_link",
    });
  });

  it("maps tool calls with locations and bounded raw input", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Edit a.ts",
      kind: "edit",
      status: "in_progress",
      locations: [{ path: "/w/a.ts", line: 3 }],
      rawInput: { path: "/w/a.ts" },
    });
    expect(event).toEqual({
      type: "tool_call",
      toolCallId: "t1",
      title: "Edit a.ts",
      kind: "edit",
      status: "in_progress",
      locations: ["/w/a.ts"],
      rawInput: { path: "/w/a.ts" },
    });
    expect(AgentTraceEventBodySchema.safeParse(event).success).toBe(true);
  });

  it("joins tool output text, diffs and terminals", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        status: "failed",
        content: [
          { type: "content", content: { type: "text", text: "boom" } },
          { type: "diff", path: "/w/a.ts", newText: "x" },
          { type: "terminal", terminalId: "term-1" },
        ],
        rawOutput: { code: 1 },
      }),
    ).toEqual({
      type: "tool_call_update",
      toolCallId: "t1",
      status: "failed",
      text: "boom\nterminal: term-1",
      rawOutput: { code: 1 },
      diffs: [{ path: "/w/a.ts", oldText: null, newText: "x" }],
    });
  });

  it("maps plans, available commands, config updates and drops echoes", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "plan",
        entries: [{ content: "Write tests", priority: "high", status: "pending" }],
      }),
    ).toEqual({
      type: "plan",
      entries: [{ content: "Write tests", priority: "high", status: "pending" }],
    });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "available_commands_update",
        availableCommands: [
          {
            name: "plan",
            description: "Create an implementation plan",
            input: { hint: "prompt" },
          },
        ],
      }),
    ).toEqual({
      type: "available_commands",
      commands: [
        {
          name: "plan",
          description: "Create an implementation plan",
          hint: "prompt",
        },
      ],
    });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "session_info_update",
        updatedAt: "2026-12-06T00:00:00Z",
      }),
    ).toBeNull();
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "echo" },
      }),
    ).toBeNull();
  });
});

describe("normalizeConfigOptions and legacy helpers", () => {
  it("normalizes Copilot select config options (mode and allow_all)", () => {
    const options = normalizeConfigOptions([
      {
        type: "select",
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "https://agentclientprotocol.com/protocol/session-modes#agent",
        options: [
          {
            value: "https://agentclientprotocol.com/protocol/session-modes#agent",
            name: "Agent",
          },
          {
            value: "https://agentclientprotocol.com/protocol/session-modes#plan",
            name: "Plan",
          },
        ],
      },
      {
        type: "select",
        id: "allow_all",
        name: "Allow All",
        category: "permissions",
        currentValue: "off",
        options: [
          { value: "on", name: "On" },
          { value: "off", name: "Off" },
        ],
      },
    ]);
    expect(options).toHaveLength(2);
    expect(options[0].id).toBe("mode");
    expect(options[1]).toMatchObject({ id: "allow_all", currentValue: "off" });
  });

  it("falls back to legacy modes and legacy models when omitted from configOptions", () => {
    const withModes = withModeOption([], {
      currentModeId: "agent",
      availableModes: [
        { id: "agent", name: "Agent" },
        { id: "plan", name: "Plan" },
      ],
    });
    expect(withModes).toEqual([
      {
        type: "select",
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "agent",
        options: [
          { value: "agent", name: "Agent" },
          { value: "plan", name: "Plan" },
        ],
      },
    ]);

    expect(
      withModelOption([], {
        currentModelId: "claude-sonnet-4.5",
        availableModels: [
          { modelId: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
          { modelId: "gpt-5", name: "GPT-5" },
        ],
      }),
    ).toEqual([
      {
        type: "select",
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "claude-sonnet-4.5",
        options: [
          { value: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
          { value: "gpt-5", name: "GPT-5" },
        ],
      },
    ]);
  });

  it("normalizes usage_update and session_info_update", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "usage_update",
        used: 22607,
        size: 922000,
        cost: { amount: 0.04, currency: "USD" },
      }),
    ).toEqual({
      type: "usage",
      used: 22607,
      size: 922000,
      cost: { amount: 0.04, currency: "USD" },
    });

    expect(
      normalizeSessionUpdate({
        sessionUpdate: "session_info_update",
        title: "Investigate auth flow",
      }),
    ).toEqual({ type: "session_info", title: "Investigate auth flow" });
  });
});

describe("normalizeCopilotSessionEvent", () => {
  it("normalizes Copilot foreground/session activity notifications", () => {
    expect(
      normalizeCopilotSessionEvent({ type: "assistant.turn_start" }),
    ).toEqual({ type: "activity", kind: "turn_start" });
    expect(
      normalizeCopilotSessionEvent({
        type: "assistant.idle",
        data: { aborted: true },
        agentId: "sub-1",
      }),
    ).toEqual({
      type: "activity",
      kind: "assistant_idle",
      aborted: true,
      agentId: "sub-1",
    });
    expect(normalizeCopilotSessionEvent({ type: "session.idle" })).toEqual({
      type: "activity",
      kind: "session_idle",
    });
    expect(
      normalizeCopilotSessionEvent({ type: "unknown.event" }),
    ).toBeNull();
  });
});

describe("diff bounds", () => {
  it("cuts each side of a large diff and marks it truncated", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      content: [
        {
          type: "diff",
          path: "/w/big.ts",
          oldText: "a".repeat(MAX_DIFF_SIDE_CHARS + 10),
          newText: "b",
        },
      ],
    });
    expect(event).toMatchObject({
      diffs: [{ path: "/w/big.ts", newText: "b", truncated: true }],
    });
    const diff = event?.type === "tool_call_update" ? event.diffs?.[0] : undefined;
    expect(diff?.oldText).toHaveLength(MAX_DIFF_SIDE_CHARS);
  });
});

describe("applyModeToConfig", () => {
  const options = [
    {
      type: "select" as const,
      id: "mode",
      name: "Mode",
      category: "mode",
      currentValue: "default",
      options: [
        { value: "default", name: "Manual" },
        { value: "plan", name: "Plan" },
      ],
    },
  ];
  it("moves the mode setting and reports no change for the same mode", () => {
    expect(applyModeToConfig(options, "plan")?.[0]).toMatchObject({
      currentValue: "plan",
    });
    expect(applyModeToConfig(options, "default")).toBeNull();
  });
});

describe("normalizePermissionRequest", () => {
  it("keeps the tool call and the offered options", () => {
    expect(
      normalizePermissionRequest("perm-1", {
        sessionId: "s",
        toolCall: { toolCallId: "t1", title: "Run rm -rf dist" },
        options: [
          { optionId: "a", name: "Allow", kind: "allow_once", _meta: { x: 1 } },
        ],
      }),
    ).toEqual({
      type: "permission_request",
      requestId: "perm-1",
      toolCallId: "t1",
      title: "Run rm -rf dist",
      options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
    });
  });
});

describe("boundJson", () => {
  it("passes small values through and truncates large ones", () => {
    expect(boundJson({ a: 1 })).toEqual({ a: 1 });
    const big = boundJson({ blob: "x".repeat(MAX_RAW_JSON_CHARS * 2) });
    expect(big).toMatchObject({ truncated: true });
    expect(JSON.stringify(big).length).toBeLessThan(MAX_RAW_JSON_CHARS + 100);
  });

  it("describes values that cannot be serialized", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(boundJson(cyclic)).toHaveProperty("unserializable");
  });
});

describe("normalizeTurnUsage", () => {
  it("maps ACP usage and per-model counts, keeping the raw report", () => {
    const response = {
      usage: { inputTokens: 2, outputTokens: 3, totalTokens: 9, cachedReadTokens: 4 },
      _meta: {
        quota: {
          model_usage: [
            {
              model: "claude-sonnet-5-5",
              token_count: { inputTokens: 2, cachedInputTokens: 4, reasoningOutputTokens: 1 },
            },
            { model: 7, token_count: { inputTokens: 1 } },
          ],
        },
      },
    };
    const event = normalizeTurnUsage(response);
    expect(event).toEqual({
      type: "turn_usage",
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 9,
      cachedReadTokens: 4,
      models: [
        { model: "claude-sonnet-5-5", inputTokens: 2, cachedReadTokens: 4, thoughtTokens: 1 },
      ],
      raw: { usage: response.usage, _meta: response._meta },
    });
    expect(AgentTraceEventBodySchema.safeParse(event).success).toBe(true);
  });

  it("drops counts that are not non-negative numbers and returns null when nothing is left", () => {
    expect(normalizeTurnUsage({})).toBeNull();
    expect(normalizeTurnUsage({ usage: null, _meta: null })).toBeNull();
    expect(
      normalizeTurnUsage({
        usage: { inputTokens: -1, outputTokens: Number.NaN, totalTokens: 0 },
      }),
    ).toMatchObject({ type: "turn_usage", totalTokens: 0 });
  });
});

describe("normalizeRateLimit", () => {
  const report = {
    status: "allowed",
    rateLimitType: "five_hour",
    overageStatus: "rejected",
    overageDisabledReason: "org_level_disabled",
    isUsingOverage: false,
    unifiedWindows: {
      five_hour: { utilization: 0.12, resetsAt: 1796585400, status: "allowed" },
      seven_day: { utilization: 0.1, resetsAt: 1796727600, status: "allowed" },
      broken: { status: "allowed" },
    },
  };

  it("reads Claude Code's usage windows and overage state, keeping the raw report", () => {
    expect(normalizeRateLimit({ "_claude/rateLimit": report })).toEqual({
      status: "allowed",
      windows: [
        { name: "five_hour", utilization: 0.12, resetsAt: 1796585400, status: "allowed" },
        { name: "seven_day", utilization: 0.1, resetsAt: 1796727600, status: "allowed" },
      ],
      overage: { status: "rejected", active: false, disabledReason: "org_level_disabled" },
      raw: report,
    });
  });

  it("rides on the usage event along with the model", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "usage_update",
      used: 10,
      size: 100,
      _meta: { "_claude/rateLimit": report, "_claude/model": "claude-haiku-5-5" },
    });
    expect(event).toMatchObject({
      type: "usage",
      model: "claude-haiku-5-5",
      rateLimit: { windows: [{ name: "five_hour" }, { name: "seven_day" }] },
    });
    expect(AgentTraceEventBodySchema.safeParse(event).success).toBe(true);
  });

  it("is null when the agent sends no report", () => {
    expect(normalizeRateLimit(undefined)).toBeNull();
    expect(normalizeRateLimit({ "_claude/model": "x" })).toBeNull();
  });

  it("preserves text content on one-shot tool_call updates (such as MCP startup failures)", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "mcp_startup.local_host.1",
      title: "mcp__local_host__startup",
      kind: "other",
      status: "failed",
      content: [
        {
          type: "content",
          content: {
            type: "text",
            text: "MCP server `local_host` failed to start: connection refused",
          },
        },
      ],
    });
    expect(event).toMatchObject({
      type: "tool_call",
      toolCallId: "mcp_startup.local_host.1",
      title: "mcp__local_host__startup",
      status: "failed",
      text: "MCP server `local_host` failed to start: connection refused",
    });
    expect(AgentTraceEventBodySchema.safeParse(event).success).toBe(true);
  });
});
