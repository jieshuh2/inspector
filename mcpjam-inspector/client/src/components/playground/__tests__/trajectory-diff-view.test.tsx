import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
  type AgentSessionView,
} from "@/lib/agent-sessions/agent-session-view";
import type {
  AgentTraceEvent,
  AgentTraceEventBody,
} from "@/shared/agent-session-trace";
import type { TrajectoryLaneInput } from "@/lib/agent-sessions/trajectory-diff";
import { TrajectoryDiffView } from "../trajectory-diff-view";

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

describe("TrajectoryDiffView", () => {
  it("renders a helpful empty state before any turn has been sent", () => {
    const lanes: TrajectoryLaneInput[] = [
      {
        kind: "local",
        id: "local:codex",
        label: "Codex",
        subtitle: "Codex (ACP)",
        view: null,
        ready: true,
        busy: false,
        mcpServerNames: [],
      },
      {
        kind: "local",
        id: "local:copilot",
        label: "Copilot",
        subtitle: "Copilot CLI (ACP)",
        view: null,
        ready: false,
        busy: false,
        mcpServerNames: [],
      },
      {
        kind: "local",
        id: "local:claude-code",
        label: "Claude Code",
        subtitle: "Claude Code (ACP)",
        view: null,
        ready: true,
        busy: false,
        mcpServerNames: [],
      },
    ];

    render(<TrajectoryDiffView lanes={lanes} />);

    expect(screen.getByText("Compare trajectories side by side")).toBeTruthy();
    expect(screen.getByText("Codex")).toBeTruthy();
    expect(screen.getByText("Copilot")).toBeTruthy();
    expect(screen.getByText("Claude Code")).toBeTruthy();
  });

  it("renders aligned and divergent steps, filters diffs, inspects args, and shows file artifacts", () => {
    const toolsMetadata = {
      add: { description: "Add numbers" },
    };

    const codexView = buildView("s-codex", [
      { at: 1000, body: { type: "user_message", text: "Compute 2 + 2 and write summary.svg" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "t1",
          title: "mcp__math__add",
          rawInput: { a: 2, b: 2 },
          status: "completed",
        },
      },
      { at: 1500, body: { type: "agent_message_chunk", text: "Result is 4." } },
      { at: 1600, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const copilotView = buildView("s-copilot", [
      { at: 1000, body: { type: "user_message", text: "Compute 2 + 2 and write summary.svg" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "p1",
          title: "math-add",
          rawInput: { a: 2, b: 3 },
          status: "completed",
        },
      },
      {
        at: 1200,
        body: {
          type: "tool_call",
          toolCallId: "p2",
          title: "Write summary.svg",
          toolName: "Write",
          status: "in_progress",
        },
      },
      {
        at: 1400,
        body: {
          type: "tool_call_update",
          toolCallId: "p2",
          status: "completed",
          diffs: [
            {
              path: "/tmp/summary.svg",
              newText: '<svg width="80" height="40"><text x="10" y="20">4</text></svg>',
            },
          ],
        },
      },
      { at: 1600, body: { type: "agent_message_chunk", text: "Saved summary.svg." } },
      { at: 1700, body: { type: "turn_end", stopReason: "end_turn" } },
    ]);

    const claudeView = buildView("s-claude", [
      { at: 1000, body: { type: "user_message", text: "Compute 2 + 2 and write summary.svg" } },
      {
        at: 1100,
        body: {
          type: "tool_call",
          toolCallId: "c1",
          title: "mcp__math__add",
          rawInput: { a: 2, b: 2 },
          status: "completed",
        },
      },
      { at: 1500, body: { type: "agent_message_chunk", text: "Answer: 4." } },
      { at: 1600, body: { type: "turn_end", stopReason: "end_turn" } },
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
        mcpServerNames: ["math"],
        toolsMetadata,
      },
      {
        kind: "local",
        id: "local:copilot",
        label: "Copilot",
        subtitle: "auto",
        view: copilotView,
        ready: true,
        busy: false,
        mcpServerNames: ["math"],
        toolsMetadata,
      },
      {
        kind: "local",
        id: "local:claude-code",
        label: "Claude Code",
        subtitle: "sonnet",
        view: claudeView,
        ready: true,
        busy: false,
        mcpServerNames: ["math"],
        toolsMetadata,
      },
    ];

    render(<TrajectoryDiffView lanes={lanes} />);

    expect(screen.getByTestId("trajectory-diff-first-divergence").textContent).toContain(
      "First divergence: Step 2",
    );
    expect(screen.getByTestId("trajectory-diff-step-row-1")).toBeTruthy();
    expect(screen.getByTestId("trajectory-diff-step-row-2")).toBeTruthy();

    // Selecting step 1 shows the differing argument key ("b").
    fireEvent.click(screen.getByTestId("trajectory-diff-step-row-1"));
    const inspector = screen.getByTestId("trajectory-diff-step-inspector");
    expect(inspector.textContent).toContain("Step 1 inspector");
    expect(inspector.textContent).toContain("Differing args:");
    expect(inspector.textContent).toContain("b");

    // Filtering to diffs only hides step 1 and keeps step 2.
    fireEvent.click(screen.getByTestId("trajectory-diff-filter-divergences"));
    expect(screen.queryByTestId("trajectory-diff-step-row-1")).toBeNull();
    expect(screen.getByTestId("trajectory-diff-step-row-2")).toBeTruthy();

    // Workspace SVG artifact preview is rendered for Copilot.
    expect(screen.getByTestId("trajectory-diff-artifacts")).toBeTruthy();
    expect(screen.getByAltText("Preview of summary.svg")).toBeTruthy();
  });
});
