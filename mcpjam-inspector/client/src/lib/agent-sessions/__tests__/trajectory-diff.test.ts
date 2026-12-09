import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
  type AgentSessionView,
} from "../agent-session-view";
import type { AgentTraceEvent, AgentTraceEventBody } from "@/shared/agent-session-trace";
import {
  buildTrajectoryDiff,
  normalizeTrajectoryToolName,
  type TrajectoryLaneInput,
} from "../trajectory-diff";

function buildView(
  sessionId: string,
  bodies: Array<{ at: number; body: AgentTraceEventBody }>,
): AgentSessionView {
  let view = emptyAgentSessionView(sessionId);
  bodies.forEach(({ at, body }, idx) => {
    const event: AgentTraceEvent = { ...body, seq: idx + 1, at };
    view = applyAgentTraceEvent(view, event);
  });
  return view;
}

describe("normalizeTrajectoryToolName", () => {
  const knownTools = ["search_docs", "create_chart", "add"];
  const servers = ["docs-server", "viz-app", "math-fixture"];

  it("normalizes Claude Code and Codex mcp__server__tool names", () => {
    expect(
      normalizeTrajectoryToolName(
        "mcp__docs_server__search_docs",
        undefined,
        knownTools,
        servers,
      ),
    ).toEqual({ canonicalName: "search_docs", origin: "mcp" });
  });

  it("normalizes Copilot server-prefixed and double-dash MCP tool names", () => {
    expect(
      normalizeTrajectoryToolName(
        "math-fixture-add",
        undefined,
        knownTools,
        servers,
      ),
    ).toEqual({ canonicalName: "add", origin: "mcp" });

    expect(
      normalizeTrajectoryToolName(
        "Viz--App--create_chart",
        undefined,
        knownTools,
        servers,
      ),
    ).toEqual({ canonicalName: "create_chart", origin: "mcp" });
  });

  it("classifies shell and file tools as built-in", () => {
    expect(
      normalizeTrajectoryToolName("Run ls -la", "Bash", knownTools, servers),
    ).toEqual({ canonicalName: "Bash", origin: "builtin" });
  });
});

describe("buildTrajectoryDiff", () => {
  const toolsMetadata = {
    search_docs: { description: "Search docs" },
    create_chart: {
      ui: { resourceUri: "ui://viz-app/chart.html" },
    },
  };
  const toolServerMap = {
    search_docs: "docs-server",
    create_chart: "viz-app",
  };

  it("aligns matching steps and pinpoints first divergence across Codex, Copilot, and Claude Code", () => {
    const codexView = buildView("s-codex", [
      { at: 1000, body: { type: "user_message", text: "Find metrics and chart them" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "c1",
          title: "mcp__docs_server__search_docs",
          rawInput: { query: "Q4 revenue", limit: 5 },
          status: "in_progress",
        },
      },
      {
        at: 1500,
        body: {
          type: "tool_call_update",
          toolCallId: "c1",
          status: "completed",
          text: "Found 3 rows",
        },
      },
      {
        at: 1600,
        body: {
          type: "tool_call",
          toolCallId: "c2",
          title: "mcp__viz_app__create_chart",
          rawInput: { type: "bar" },
          status: "in_progress",
        },
      },
      {
        at: 2200,
        body: {
          type: "tool_call_update",
          toolCallId: "c2",
          status: "completed",
          text: "Rendered chart",
        },
      },
      { at: 2300, body: { type: "turn_usage", inputTokens: 2000, outputTokens: 200, totalTokens: 2200, cachedReadTokens: 1000 } },
      { at: 2400, body: { type: "agent_message_chunk", text: "Chart ready." } },
      { at: 2500, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const copilotView = buildView("s-copilot", [
      { at: 1000, body: { type: "user_message", text: "Find metrics and chart them" } },
      {
        at: 1200,
        body: {
          type: "tool_call",
          toolCallId: "p1",
          title: "docs-server-search_docs",
          rawInput: { query: "revenue", limit: 10 },
          status: "in_progress",
        },
      },
      {
        at: 1700,
        body: {
          type: "tool_call_update",
          toolCallId: "p1",
          status: "completed",
          text: "Found 3 rows",
        },
      },
      {
        at: 1800,
        body: {
          type: "tool_call",
          toolCallId: "p2",
          title: "Write chart.svg",
          toolName: "Write",
          status: "in_progress",
        },
      },
      {
        at: 2100,
        body: {
          type: "tool_call_update",
          toolCallId: "p2",
          status: "completed",
          diffs: [
            {
              path: "/work/chart.svg",
              newText: '<svg width="100" height="50"><rect width="100" height="50"/></svg>',
            },
          ],
        },
      },
      { at: 2200, body: { type: "agent_message_chunk", text: "Saved chart.svg." } },
      { at: 2300, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const claudeView = buildView("s-claude", [
      { at: 1000, body: { type: "user_message", text: "Find metrics and chart them" } },
      {
        at: 1050,
        body: {
          type: "tool_call",
          toolCallId: "a1",
          title: "mcp__docs_server__search_docs",
          rawInput: { query: "Q4 revenue", limit: 5 },
          status: "in_progress",
        },
      },
      {
        at: 1300,
        body: {
          type: "tool_call_update",
          toolCallId: "a1",
          status: "completed",
          text: "Found 3 rows",
        },
      },
      {
        at: 1400,
        body: {
          type: "tool_call",
          toolCallId: "a2",
          title: "mcp__viz_app__create_chart",
          rawInput: { type: "bar" },
          status: "in_progress",
        },
      },
      {
        at: 1900,
        body: {
          type: "tool_call_update",
          toolCallId: "a2",
          status: "completed",
          text: "Rendered chart",
        },
      },
      { at: 2000, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const lanes: TrajectoryLaneInput[] = [
      {
        kind: "local",
        id: "local:codex",
        label: "Codex",
        subtitle: "gpt-5.4",
        view: codexView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server", "viz-app"],
        toolsMetadata,
        toolServerMap,
      },
      {
        kind: "local",
        id: "local:copilot",
        label: "Copilot",
        subtitle: "auto",
        view: copilotView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server", "viz-app"],
        toolsMetadata,
        toolServerMap,
      },
      {
        kind: "local",
        id: "local:claude-code",
        label: "Claude Code",
        subtitle: "sonnet",
        view: claudeView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server", "viz-app"],
        toolsMetadata,
        toolServerMap,
      },
    ];

    const diff = buildTrajectoryDiff(lanes);

    expect(diff.hasAnyTurnData).toBe(true);
    expect(diff.rows).toHaveLength(2);
    expect(diff.rows[0]?.alignment).toBe("aligned");
    expect(diff.rows[0]?.differingInputKeys).toEqual(["limit", "query"]);
    expect(diff.rows[1]?.alignment).toBe("diverged");
    expect(diff.firstDivergenceStep).toBe(2);
    expect(diff.alignedCount).toBe(1);
    expect(diff.divergedCount).toBe(1);

    // Copilot produced an SVG workspace artifact; Codex & Claude Code produced an MCP App render.
    const copilotLane = diff.lanes.find((l) => l.id === "local:copilot");
    expect(copilotLane?.turn?.fileArtifacts).toHaveLength(1);
    expect(copilotLane?.turn?.fileArtifacts[0]?.filename).toBe("chart.svg");
    expect(copilotLane?.turn?.fileArtifacts[0]?.svgPreview?.dataUrl).toContain(
      "data:image/svg+xml",
    );
  });

  it("detects retries, loop risk, approvals, plan progress, and local fallback", () => {
    const mcpView = buildView("s-mcp", [
      { at: 1000, body: { type: "user_message", text: "Run check" } },
      { at: 1100, body: { type: "tool_call", toolCallId: "m1", title: "docs-server-search_docs", rawInput: { q: "a" }, status: "completed" } },
      { at: 1200, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const fallbackView = buildView("s-fallback", [
      { at: 1000, body: { type: "user_message", text: "Run check" } },
      {
        at: 1050,
        body: {
          type: "plan",
          entries: [
            { content: "Inspect workspace", status: "completed" },
            { content: "Summarize", status: "in_progress" },
          ],
        },
      },
      {
        at: 1100,
        body: {
          type: "permission_request",
          requestId: "req-1",
          toolCallId: "f1",
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        },
      },
      { at: 1150, body: { type: "tool_call", toolCallId: "f1", title: "Bash", toolName: "Bash", rawInput: { cmd: "ls" }, status: "failed" } },
      { at: 1200, body: { type: "tool_call", toolCallId: "f2", title: "Bash", toolName: "Bash", rawInput: { cmd: "ls" }, status: "completed" } },
      { at: 1300, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const diff = buildTrajectoryDiff([
      {
        kind: "local",
        id: "local:codex",
        label: "Codex",
        subtitle: "gpt-5.4",
        view: mcpView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server"],
        toolsMetadata,
        toolServerMap,
      },
      {
        kind: "local",
        id: "local:copilot",
        label: "Copilot",
        subtitle: "auto",
        view: fallbackView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server"],
        toolsMetadata,
        toolServerMap,
      },
    ]);

    const copilot = diff.lanes[1];
    expect(copilot?.behaviorTags.map((t) => t.kind)).toEqual([
      "recovered",
      "loop_risk",
      "approval_friction",
      "local_fallback",
      "plan",
    ]);
    expect(diff.rows[0]?.alignment).toBe("error");
  });

  it("supports comparing hosted UIMessage transcripts alongside local ACP sessions", () => {
    const hostedMessages = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Search docs" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-search_docs",
            toolCallId: "ht1",
            state: "output-available",
            input: { query: "auth" },
            output: { hits: 2 },
          },
          { type: "text", text: "Found 2 docs." },
        ],
      },
    ] as unknown as UIMessage[];

    const localView = buildView("s-local", [
      { at: 1000, body: { type: "user_message", text: "Search docs" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "lt1",
          title: "docs-server-search_docs",
          rawInput: { query: "auth" },
          status: "completed",
        },
      },
      { at: 1500, body: { type: "agent_message_chunk", text: "Found 2 docs." } },
      { at: 1600, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const diff = buildTrajectoryDiff([
      {
        kind: "hosted",
        id: "host:claude",
        label: "Claude",
        subtitle: "Claude Sonnet 4.5",
        messages: hostedMessages,
        summary: {
          modelId: "claude",
          durationMs: 900,
          tokens: 1500,
          toolCount: 1,
          status: "ready",
          hasMessages: true,
        },
        mcpServerNames: ["docs-server"],
        toolsMetadata,
        toolServerMap,
      },
      {
        kind: "local",
        id: "local:copilot",
        label: "Copilot",
        subtitle: "auto",
        view: localView,
        ready: true,
        busy: false,
        mcpServerNames: ["docs-server"],
        toolsMetadata,
        toolServerMap,
      },
    ]);

    expect(diff.rows).toHaveLength(1);
    expect(diff.rows[0]?.alignment).toBe("aligned");
    expect(diff.firstDivergenceStep).toBeNull();
    expect(diff.lanes[0]?.turn?.durationMs).toBe(900);
    expect(diff.lanes[1]?.turn?.durationMs).toBe(600);
  });

  it("aligns spaced colon prefixes (Codex `local_host: add`) and classifies non-UI MCP tools via toolServerMap", () => {
    expect(
      normalizeTrajectoryToolName("local_host: add", undefined, [], ["local host"]),
    ).toEqual({ canonicalName: "add", origin: "mcp" });

    const hostedMessages = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Add 42 + 58" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-add",
            toolCallId: "h-1",
            state: "output-available",
            input: { a: 42, b: 58 },
            output: "100",
          },
          { type: "text", text: "100" },
        ],
      },
    ] as unknown as UIMessage[];

    const codexView = buildView("s-codex", [
      { at: 1000, body: { type: "user_message", text: "Add 42 + 58" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "cx-1",
          title: "local_host: add",
          rawInput: { a: 42, b: 58 },
          status: "completed",
        },
      },
      { at: 1300, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const diff = buildTrajectoryDiff([
      {
        kind: "hosted",
        id: "host:claude",
        label: "Claude",
        subtitle: "Claude Haiku 5.5",
        messages: hostedMessages,
        summary: null,
        mcpServerNames: ["local host"],
        toolsMetadata: {},
        toolServerMap: { add: "local host" },
      },
      {
        kind: "local",
        id: "local:codex",
        label: "Codex",
        subtitle: "6.2 Sol",
        view: codexView,
        ready: true,
        busy: false,
        mcpServerNames: ["local host"],
        toolsMetadata: {},
        toolServerMap: { add: "local host" },
      },
    ]);

    expect(diff.rows[0]?.alignment).toBe("aligned");
    expect(diff.rows[0]?.cells["host:claude"]?.origin).toBe("mcp");
    expect(diff.rows[0]?.cells["local:codex"]?.canonicalName).toBe("add");
    expect(diff.lanes[0]?.behaviorTags.some((t) => t.kind === "local_fallback")).toBe(false);
  });
});
