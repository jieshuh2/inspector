import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FakeAgentWebSocket } from "@/lib/agent-sessions/__tests__/fake-agent-ws";
import { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";

const mint = vi.hoisted(() => vi.fn(async () => "n".repeat(32)));
const consentMock = vi.hoisted(() => ({
  granted: true,
  token: "consent-tok" as string | null,
  grant: vi.fn(async () => true),
  revoke: vi.fn(async () => undefined),
}));

vi.mock(
  "@/lib/agent-sessions/agent-session-socket",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/agent-sessions/agent-session-socket")
    >()),
    mintAgentSessionNonce: mint,
  }),
);

vi.mock("@/hooks/useLocalComputerConsent", () => ({
  useLocalComputerConsent: () => consentMock,
}));

vi.mock("@/stores/preferences/preferences-provider", () => ({
  usePreferencesStore: (selector: (state: { themeMode: "light" | "dark" }) => unknown) =>
    selector({ themeMode: "light" }),
}));

import {
  CLAUDE_AGENT,
  CODEX_AGENT,
  COPILOT_AGENT,
} from "@/lib/agent-sessions/local-agents";
import { LocalAgentPane } from "../local-agent-pane";

let projectSeq = 0;

beforeEach(() => {
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
  vi.stubGlobal("WebSocket", FakeAgentWebSocket);
  consentMock.granted = true;
  consentMock.token = "consent-tok";
  projectSeq += 1;
});

afterEach(() => {
  vi.unstubAllGlobals();
  mint.mockClear();
  consentMock.grant.mockClear();
});

describe("LocalAgentPane", () => {
  it("shows the local computer consent gate before consent is granted", () => {
    consentMock.granted = false;
    consentMock.token = null;
    render(
      <LocalAgentPane agent={COPILOT_AGENT} projectId={`p-${projectSeq}`} />,
    );
    expect(screen.getByTestId("local-computer-consent-gate")).toBeTruthy();
    expect(
      screen.getByText("Allow Copilot to run on this machine?"),
    ).toBeTruthy();
  });

  it("connects, starts a Copilot session, renders config & transcript, and switches Chat/Trace/Raw", async () => {
    const projectId = `proj-copilot-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    render(
      <LocalAgentPane agent={COPILOT_AGENT} projectId={projectId} store={store} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Connect to this machine" }),
    );
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    act(() => ws.open());

    act(() =>
      ws.emit({
        sessionId: null,
        channel: "control",
        seq: 0,
        payload: {
          type: "agents",
          defaultWorkingDirectory: "/tmp/mcpjam-work",
          agents: [
            {
              id: "copilot",
              displayName: "GitHub Copilot",
              installed: true,
              installHint: "npm install -g @github/copilot",
            },
          ],
        },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const createFrame = ws.sent.find(
      (frame) => frame.payload.type === "create_session",
    );
    expect(createFrame).toBeTruthy();
    expect(createFrame?.payload).toMatchObject({
      type: "create_session",
      cli: "copilot",
      cwd: "/tmp/mcpjam-work/copilot",
    });

    const requestId =
      createFrame?.payload.type === "create_session"
        ? createFrame.payload.requestId
        : "";

    act(() => {
      ws.emit({
        sessionId: "sess-cp-1",
        channel: "control",
        seq: 0,
        payload: {
          type: "session_created",
          requestId,
          session: {
            id: "sess-cp-1",
            cli: "copilot",
            cwd: "/tmp/mcpjam-work",
            state: "running",
            createdAt: 1000,
            updatedAt: 1000,
            lastSeq: 0,
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-1",
        channel: "control",
        seq: 1,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-1",
            seq: 1,
            at: 1001,
            type: "state_changed",
            state: "running",
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-1",
        channel: "control",
        seq: 2,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-1",
            seq: 2,
            at: 1002,
            type: "session_config",
            options: [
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
            ],
          },
        },
      });
    });

    await vi.waitFor(() =>
      expect(screen.getByTestId("compare-pane-summary").textContent).toContain(
        "Mode: Agent",
      ),
    );
    expect(screen.getByTestId("compare-pane-summary").textContent).toContain(
      "Allow All: Off",
    );

    // Emit a user prompt, tool permission request, and assistant reply
    act(() => {
      ws.emit({
        sessionId: "sess-cp-1",
        channel: "chat",
        seq: 3,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-1",
            seq: 3,
            at: 1010,
            type: "user_message",
            text: "List files",
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-1",
        channel: "approval",
        seq: 4,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-1",
            seq: 4,
            at: 1020,
            type: "permission_request",
            requestId: "req-1",
            toolCallId: "tc-1",
            title: "Run ls",
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "deny", name: "Deny", kind: "reject_once" },
            ],
          },
        },
      });
    });

    expect(screen.getByText("List files")).toBeTruthy();
    expect(screen.getByText("Run ls")).toBeTruthy();

    // Approve the tool call
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(
      ws.sent.find((frame) => frame.payload.type === "approval_decision"),
    ).toMatchObject({
      sessionId: "sess-cp-1",
      payload: {
        type: "approval_decision",
        requestId: "req-1",
        outcome: { outcome: "selected", optionId: "allow" },
      },
    });

    // Switch to Raw tab
    fireEvent.click(screen.getByRole("button", { name: /Raw/i }));
    expect(screen.getByTestId("copilot-raw-view")).toBeTruthy();

    // Switch to Trace tab
    fireEvent.click(screen.getByRole("button", { name: /Trace/i }));
    expect(screen.queryByTestId("copilot-raw-view")).toBeNull();
  });

  it("forwards selected MCP servers, offers slash command autocomplete, and reconnects stopped sessions", async () => {
    const projectId = `proj-copilot-mcp-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    render(
      <LocalAgentPane
        agent={COPILOT_AGENT}
        projectId={projectId}
        store={store}
        mcpServers={[
          {
            type: "http",
            name: "fixture",
            url: "http://127.0.0.1:3001/mcp",
            headers: [],
          },
        ]}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Connect to this machine" }),
    );
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    act(() => ws.open());
    act(() =>
      ws.emit({
        sessionId: null,
        channel: "control",
        seq: 0,
        payload: {
          type: "agents",
          defaultWorkingDirectory: "/tmp/mcpjam-work",
          agents: [
            {
              id: "copilot",
              displayName: "GitHub Copilot",
              installed: true,
              installHint: "npm install -g @github/copilot",
            },
          ],
        },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const createFrame = ws.sent.find(
      (frame) => frame.payload.type === "create_session",
    );
    expect(createFrame?.payload).toMatchObject({
      type: "create_session",
      cli: "copilot",
      mcpServers: [
        {
          type: "http",
          name: "fixture",
          url: "http://127.0.0.1:3001/mcp",
          headers: [],
        },
      ],
    });
    const requestId =
      createFrame?.payload.type === "create_session"
        ? createFrame.payload.requestId
        : "";

    act(() => {
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 0,
        payload: {
          type: "session_created",
          requestId,
          session: {
            id: "sess-cp-2",
            cli: "copilot",
            cwd: "/tmp/mcpjam-work",
            state: "running",
            createdAt: 1000,
            updatedAt: 1000,
            lastSeq: 0,
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 1,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 1,
            at: 1001,
            type: "state_changed",
            state: "running",
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 2,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 2,
            at: 1002,
            type: "available_commands",
            commands: [
              { name: "plan", description: "Create a plan" },
              { name: "review", description: "Review changes" },
            ],
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 3,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 3,
            at: 1003,
            type: "session_config",
            options: [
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
            ],
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 4,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 4,
            at: 1004,
            type: "usage",
            used: 22600,
            size: 922000,
            cost: { amount: 0.02, currency: "USD" },
          },
        },
      });
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 5,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 5,
            at: 1005,
            type: "session_info",
            title: "Verify auth setup",
          },
        },
      });
    });

    const textarea = await screen.findByLabelText("Prompt for Copilot");
    // Header summary shows session title and compact usage + cost
    expect(screen.getByTestId("compare-pane-summary").textContent).toContain(
      "Verify auth setup",
    );
    expect(screen.getByTestId("compare-pane-summary").textContent).toContain(
      "22.6k/922.0k (2%) · $0.02",
    );

    // Shift+Tab cycles mode from Agent -> Plan
    fireEvent.keyDown(textarea, { key: "Tab", shiftKey: true });
    expect(
      ws.sent.find(
        (frame) =>
          frame.payload.type === "set_config_option" &&
          frame.payload.configId === "mode" &&
          frame.payload.value === "plan",
      ),
    ).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "/pl" } });
    expect(screen.getByTestId("copilot-slash-menu")).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: /\/plan/i }));
    expect((textarea as HTMLTextAreaElement).value).toBe("/plan ");

    // Stop and verify Reconnect button sends resume with connect: true
    act(() => {
      ws.emit({
        sessionId: "sess-cp-2",
        channel: "control",
        seq: 6,
        payload: {
          type: "event",
          event: {
            sessionId: "sess-cp-2",
            seq: 6,
            at: 1006,
            type: "state_changed",
            state: "stopped",
          },
        },
      });
    });
    fireEvent.click(screen.getByRole("button", { name: /Reconnect/i }));
    expect(
      ws.sent.find(
        (frame) =>
          frame.payload.type === "resume" && frame.payload.connect === true,
      ),
    ).toMatchObject({
      sessionId: "sess-cp-2",
      payload: { type: "resume", connect: true },
    });
  });
  it("starts a Claude Code session with its start settings and its own labels", async () => {
    const projectId = `proj-claude-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    render(
      <LocalAgentPane
        agent={CLAUDE_AGENT}
        projectId={projectId}
        store={store}
        startChoices={{ model: "haiku", effort: "low" }}
      />,
    );
    expect(screen.getByLabelText("Claude Code session")).toBeTruthy();
    expect(screen.getByText("Connect local Claude Code")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect to this machine" }),
    );
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    act(() => ws.open());
    act(() =>
      ws.emit({
        sessionId: null,
        channel: "control",
        seq: 0,
        payload: {
          type: "agents",
          defaultWorkingDirectory: "/tmp/mcpjam-work",
          agents: [
            {
              id: "claude-code",
              displayName: "Claude Code",
              installed: true,
              installHint: "npm install -g @agentclientprotocol/claude-agent-acp",
            },
          ],
        },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const createFrame = ws.sent.find(
      (frame) => frame.payload.type === "create_session",
    );
    expect(createFrame?.payload).toMatchObject({
      type: "create_session",
      cli: "claude-code",
      cwd: "/tmp/mcpjam-work/claude-code",
      config: [
        { id: "mode", value: "bypassPermissions" },
        { id: "model", value: "haiku" },
        { id: "effort", value: "low" },
      ],
    });
    expect(screen.getByTestId("claude-status-badge")).toBeTruthy();
  });

  it("hides the per-pane Chat/Trace/Raw switcher when controlled by Compare viewMode", () => {
    const projectId = `proj-controlled-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    render(
      <LocalAgentPane
        agent={COPILOT_AGENT}
        projectId={projectId}
        store={store}
        viewMode="chat"
        onViewModeChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Trace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Raw" })).toBeNull();
  });

  it("shows the green completion check mark when a turn finishes for every local agent", async () => {
    for (const agent of [CODEX_AGENT, COPILOT_AGENT, CLAUDE_AGENT]) {
      const projectId = `proj-done-${agent.cli}-${projectSeq++}`;
      const sessionId = `sess-done-${agent.cli}`;
      const store = new AgentSessionsStore(projectId);
      const beforeCount = FakeAgentWebSocket.instances.length;
      const { unmount } = render(
        <LocalAgentPane
          agent={agent}
          projectId={projectId}
          store={store}
          sessionId={sessionId}
        />,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Connect to this machine" }),
      );
      await vi.waitFor(() =>
        expect(FakeAgentWebSocket.instances).toHaveLength(beforeCount + 1),
      );
      const ws = FakeAgentWebSocket.latest();
      act(() => {
        ws.open();
        ws.emit({
          sessionId,
          channel: "control",
          seq: 1,
          payload: {
            type: "event",
            event: {
              sessionId,
              seq: 1,
              at: 1001,
              type: "state_changed",
              state: "running",
            },
          },
        });
      });

      expect(screen.queryByTestId(`${agent.testIdPrefix}-complete-check`)).toBeNull();

      act(() => {
        ws.emit({
          sessionId,
          channel: "chat",
          seq: 2,
          payload: {
            type: "event",
            event: {
              sessionId,
              seq: 2,
              at: 1010,
              type: "user_message",
              text: "Hello",
            },
          },
        });
        ws.emit({
          sessionId,
          channel: "chat",
          seq: 3,
          payload: {
            type: "event",
            event: {
              sessionId,
              seq: 3,
              at: 1020,
              type: "agent_message_chunk",
              text: "Done",
            },
          },
        });
        ws.emit({
          sessionId,
          channel: "chat",
          seq: 4,
          payload: {
            type: "event",
            event: {
              sessionId,
              seq: 4,
              at: 1030,
              type: "turn_end",
              stopReason: "end_turn",
            },
          },
        });
      });

      await vi.waitFor(() =>
        expect(
          screen.getByTestId(`${agent.testIdPrefix}-complete-check`),
        ).toBeTruthy(),
      );
      unmount();
    }
  });
});
