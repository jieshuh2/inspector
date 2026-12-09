import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentApprovalOutcome,
  AgentStopReason,
  AgentTraceEvent,
} from "../../../../shared/agent-session-trace.js";
import {
  AgentUnavailableError,
  type AgentConnection,
  type AgentConnectionRequest,
} from "../agent-connection.js";
import { AgentConfigError } from "../acp-client.js";
import { AgentSessionError, AgentSessionManager } from "../session-manager.js";
import { AgentSessionStore } from "../store.js";

/** A scripted AgentConnection: the test drives events, turns and exits. */
class FakeConnection implements AgentConnection {
  startError: Error | null = null;
  closed = 0;
  cancels = 0;
  prompts: string[] = [];
  nativeSessionId: string | null | undefined = undefined;
  private finishTurn: ((reason: AgentStopReason) => void) | null = null;
  private readonly pending = new Map<string, Set<string>>();

  constructor(readonly request: AgentConnectionRequest) {}

  async start(): Promise<void> {
    if (this.startError) throw this.startError;
    if (this.nativeSessionId !== null) {
      this.request.onSessionOpened?.(
        this.nativeSessionId ??
          this.request.resumeSessionId ??
          `native-${this.request.sessionId}`,
      );
    }
  }

  prompt(text: string): Promise<AgentStopReason> {
    this.prompts.push(text);
    return new Promise((resolve) => {
      this.finishTurn = resolve;
    });
  }

  endTurn(reason: AgentStopReason = "end_turn"): void {
    this.finishTurn?.(reason);
  }

  askPermission(requestId: string): void {
    this.pending.set(requestId, new Set(["allow", "deny"]));
    this.request.onEvent({
      type: "permission_request",
      requestId,
      toolCallId: `tool-${requestId}`,
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
  }

  respondToPermission(requestId: string, outcome: AgentApprovalOutcome): boolean {
    const options = this.pending.get(requestId);
    if (!options) return false;
    if (outcome.outcome === "selected" && !options.has(outcome.optionId)) {
      return false;
    }
    this.pending.delete(requestId);
    this.request.onEvent({ type: "permission_resolved", requestId, outcome });
    return true;
  }

  async cancel(): Promise<void> {
    this.cancels += 1;
    for (const requestId of [...this.pending.keys()]) {
      this.respondToPermission(requestId, { outcome: "cancelled" });
    }
    this.endTurn("cancelled");
  }

  configChanges: Array<[string, string | boolean]> = [];
  configError: Error | null = null;

  async setConfigOption(configId: string, value: string | boolean): Promise<void> {
    if (this.configError) throw this.configError;
    this.configChanges.push([configId, value]);
  }

  async close(): Promise<void> {
    this.closed += 1;
    for (const requestId of [...this.pending.keys()]) {
      this.respondToPermission(requestId, { outcome: "cancelled" });
    }
  }

  crash(message = "The agent exited with code 1."): void {
    this.request.onExit({ message });
  }
}

let dir: string;
let store: AgentSessionStore;
let connections: FakeConnection[];
let ids: number;

function makeManager(options: { maxLiveSessions?: number; workspaceRoot?: string } = {}) {
  return new AgentSessionManager({
    store,
    connect: (request) => {
      const connection = new FakeConnection(request);
      connections.push(connection);
      return connection;
    },
    newSessionId: () => `s${++ids}`,
    ...options,
  });
}

async function startSession(manager: AgentSessionManager) {
  const { session, started } = manager.createSession({
    projectId: "proj_1",
    cli: "claude-code",
    cwd: dir,
  });
  await started;
  const connection = connections[connections.length - 1];
  if (!connection) throw new Error("no connection was made");
  return { id: session.id, connection };
}

function types(events: AgentTraceEvent[]): string[] {
  return events.map((event) =>
    event.type === "state_changed" ? `state:${event.state}` : event.type,
  );
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcpjam-agent-session-manager-"));
  store = await AgentSessionStore.open(join(dir, "sessions.sqlite"));
  connections = [];
  ids = 0;
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

it("creates a project-specific default workspace only on start and preserves its files across sessions", async () => {
  const manager = makeManager({ workspaceRoot: join(dir, "workspaces") });
  const cwd = manager.defaultWorkingDirectory("proj_1");
  expect(existsSync(cwd)).toBe(false);
  expect(manager.defaultWorkingDirectory("proj_2")).not.toBe(cwd);
  expect(manager.defaultWorkingDirectory("../../outside")).toMatch(new RegExp("/workspaces/[a-f0-9]{16}$"));
  const first = manager.createSession({ projectId: "proj_1", cli: "codex", cwd });
  await first.started;
  expect(existsSync(cwd)).toBe(true);
  expect(connections.at(-1)?.request.cwd).toBe(cwd);
  writeFileSync(join(cwd, "kept.txt"), "kept");
  await manager.stop(first.session.id);
  const second = manager.createSession({ projectId: "proj_1", cli: "codex", cwd });
  await second.started;
  expect(readFileSync(join(cwd, "kept.txt"), "utf8")).toBe("kept");
  expect(() => manager.createSession({ projectId: "proj_2", cli: "codex", cwd: join(dir, "missing-custom") })).toThrow("not a directory");
  expect(existsSync(join(dir, "missing-custom"))).toBe(false);
  await manager.shutdown();
});

it("creates isolated per-agent default workspaces so parallel harnesses do not share files", async () => {
  const manager = makeManager({ workspaceRoot: join(dir, "workspaces") });
  const codexCwd = manager.defaultWorkingDirectoryForAgent("proj_iso", "codex");
  const copilotCwd = manager.defaultWorkingDirectoryForAgent("proj_iso", "copilot");
  expect(codexCwd).not.toBe(copilotCwd);
  expect(existsSync(codexCwd)).toBe(false);
  expect(existsSync(copilotCwd)).toBe(false);

  const codexSession = manager.createSession({ projectId: "proj_iso", cli: "codex", cwd: codexCwd });
  const copilotSession = manager.createSession({ projectId: "proj_iso", cli: "copilot", cwd: copilotCwd });
  await Promise.all([codexSession.started, copilotSession.started]);

  expect(existsSync(codexCwd)).toBe(true);
  expect(existsSync(copilotCwd)).toBe(true);
  writeFileSync(join(codexCwd, "dog.svg"), "<svg/>");
  expect(existsSync(join(copilotCwd, "dog.svg"))).toBe(false);
  await manager.shutdown();
});

describe("AgentSessionManager", () => {
  it("restores the persisted native conversation after a server restart and ignores the old process", async () => {
    const first = makeManager();
    const { id, connection } = await startSession(first);
    const turn = first.prompt(id, "remember this");
    connection.endTurn();
    await turn.done;
    await first.shutdown();
    const history = store.readEventsAfter(id, 0);
    store.close();
    store = await AgentSessionStore.open(join(dir, "sessions.sqlite"));
    const restarted = makeManager();
    expect(() => restarted.resumeSession(id, "another-project")).toThrow("No such");
    restarted.resumeSession(id, "proj_1");
    restarted.resumeSession(id, "proj_1");
    await vi.waitFor(() => expect(restarted.getSession(id)?.state).toBe("running"));
    expect(connections).toHaveLength(2);
    const resumed = connections[1];
    expect(resumed.request.resumeSessionId).toBe(`native-${id}`);
    expect(restarted.getSession(id)?.state).toBe("running");
    expect(store.readEventsAfter(id, 0).slice(0, history.length)).toEqual(history);
    const next = restarted.prompt(id, "continue");
    resumed.endTurn();
    await next.done;
    await restarted.stop(id);
    restarted.resumeSession(id, "proj_1");
    await vi.waitFor(() => expect(restarted.getSession(id)?.state).toBe("running"));
    resumed.crash("stale process exit");
    resumed.request.onEvent({ type: "agent_message_chunk", text: "stale output" });
    expect(restarted.getSession(id)?.state).toBe("running");
    expect(store.readEventsAfter(id, 0)).not.toContainEqual(expect.objectContaining({ text: "stale output" }));
    await restarted.shutdown();
  });

  it("preserves legacy history instead of silently creating a new conversation", () => {
    store.createSession({ id: "legacy", projectId: "proj_1", cli: "codex", cwd: dir });
    const manager = makeManager();
    expect(() => manager.resumeSession("legacy", "proj_1")).toThrow("no saved Codex session ID");
    expect(connections).toHaveLength(0);
  });
  it("starts a session and runs a turn, persisting before it pushes", async () => {
    const manager = makeManager();
    const { session, started } = manager.createSession({
      projectId: "proj_1",
      cli: "claude-code",
      cwd: dir,
    });
    expect(session.state).toBe("starting");
    const pushed: AgentTraceEvent[] = [];
    manager.subscribe(session.id, "proj_1", 0, (event) => {
      // Persisted first: the store already holds the event being pushed.
      expect(store.getSession(session.id)?.lastSeq).toBe(event.seq);
      pushed.push(event);
    });
    await started;
    const connection = connections[0]!;
    const { done } = manager.prompt(session.id, "fix the bug");
    connection.request.onEvent({ type: "agent_message_chunk", text: "done" });
    connection.endTurn();
    await done;

    expect(connection.prompts).toEqual(["fix the bug"]);
    expect(types(pushed)).toEqual([
      "state:running",
      "user_message",
      "agent_message_chunk",
      "turn_end",
    ]);
    expect(pushed.map((event) => event.seq)).toEqual([2, 3, 4, 5]);
  });

  it("refuses a second prompt while a turn is in flight", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    const first = manager.prompt(id, "one");
    expect(() => manager.prompt(id, "two")).toThrow(
      expect.objectContaining({ code: "turn_in_progress" }),
    );
    connection.endTurn();
    await first.done;
    expect(() => manager.prompt(id, "two")).not.toThrow();
  });

  it("round-trips an approval through awaiting_approval and back", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    manager.prompt(id, "run the tests");
    connection.askPermission("perm-1");
    expect(manager.getSession(id)?.state).toBe("awaiting_approval");
    expect(store.pendingApprovals(id).map((a) => a.requestId)).toEqual([
      "perm-1",
    ]);

    expect(() =>
      manager.decideApproval(id, "perm-1", { outcome: "selected", optionId: "nope" }),
    ).toThrow(expect.objectContaining({ code: "unknown_approval" }));
    manager.decideApproval(id, "perm-1", { outcome: "selected", optionId: "allow" });

    expect(manager.getSession(id)?.state).toBe("running");
    expect(store.pendingApprovals(id)).toEqual([]);
    expect(types(store.readEventsAfter(id, 0)).slice(-4)).toEqual([
      "permission_request",
      "state:awaiting_approval",
      "permission_resolved",
      "state:running",
    ]);
  });

  it("marks a session crashed when its agent exits, keeping history", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    manager.prompt(id, "hello");
    connection.askPermission("perm-1");
    connection.crash("The agent was killed by SIGKILL.");

    expect(manager.getSession(id)?.state).toBe("crashed");
    expect(manager.liveSessionCount()).toBe(0);
    const history = store.readEventsAfter(id, 0);
    expect(types(history)).toEqual([
      "state:starting",
      "state:running",
      "user_message",
      "permission_request",
      "state:awaiting_approval",
      "error",
      "permission_resolved",
      "state:crashed",
    ]);
    expect(store.pendingApprovals(id)).toEqual([]);
    expect(history.at(-1)).toMatchObject({
      reason: "The agent was killed by SIGKILL.",
    });
    expect(() => manager.prompt(id, "again")).toThrow(
      expect.objectContaining({ code: "session_not_running" }),
    );
  });

  it("replays exactly the missed events on reconnect, then streams live", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    const firstSocket: AgentTraceEvent[] = [];
    const first = manager.subscribe(id, "proj_1", 0, (e) => firstSocket.push(e));
    const turn = manager.prompt(id, "one");
    connection.request.onEvent({ type: "agent_thought_chunk", text: "hmm" });
    const lastSeen = firstSocket.at(-1)!.seq;
    first.unsubscribe();

    // Events while disconnected.
    connection.request.onEvent({ type: "agent_message_chunk", text: "a" });
    connection.endTurn();
    await turn.done;

    const secondSocket: AgentTraceEvent[] = [];
    const second = manager.subscribe(id, "proj_1", lastSeen, (e) =>
      secondSocket.push(e),
    );
    expect(types(second.replay)).toEqual(["agent_message_chunk", "turn_end"]);
    expect(second.replay[0]!.seq).toBe(lastSeen + 1);

    manager.prompt(id, "two");
    const all = [...second.replay, ...secondSocket].map((e) => e.seq);
    expect(all).toEqual(
      Array.from({ length: all.length }, (_, i) => lastSeen + 1 + i),
    );
    expect(() => manager.subscribe(id, "other_project", 0, () => undefined)).toThrow(
      expect.objectContaining({ code: "unknown_session" }),
    );
  });

  it("caps live sessions and frees a slot on stop", async () => {
    const manager = makeManager({ maxLiveSessions: 1 });
    const { id, connection } = await startSession(manager);
    expect(() =>
      manager.createSession({ projectId: "proj_1", cli: "codex", cwd: dir }),
    ).toThrow(expect.objectContaining({ code: "too_many_sessions" }));
    connection.askPermission("perm-1");
    await manager.stop(id);
    expect(connection.closed).toBe(1);
    expect(manager.getSession(id)?.state).toBe("stopped");
    expect(store.pendingApprovals(id)).toEqual([]);
    // An exit after a stop is not a crash.
    connection.crash();
    expect(manager.getSession(id)?.state).toBe("stopped");
    await expect(startSession(manager)).resolves.toBeTruthy();
  });

  it("records a failed start as a crash with the reason", async () => {
    const manager = new AgentSessionManager({
      store,
      connect: (request) => {
        const connection = new FakeConnection(request);
        connection.startError = new AgentUnavailableError(
          "codex is not installed on this machine.",
        );
        return connection;
      },
      newSessionId: () => "s-fail",
    });
    const { started } = manager.createSession({
      projectId: "proj_1",
      cli: "codex",
      cwd: dir,
    });
    await started;
    expect(manager.getSession("s-fail")?.state).toBe("crashed");
    expect(store.readEventsAfter("s-fail", 0)).toContainEqual(
      expect.objectContaining({ type: "error", code: "agent_unavailable" }),
    );
    expect(manager.liveSessionCount()).toBe(0);
  });

  it("rejects a cwd that is not a directory", () => {
    const manager = makeManager();
    for (const cwd of ["relative", join(dir, "missing")]) {
      expect(() =>
        manager.createSession({ projectId: "proj_1", cli: "codex", cwd }),
      ).toThrow(AgentSessionError);
    }
  });

  it("cancels a turn without ending the session", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    const turn = manager.prompt(id, "long task");
    await manager.cancel(id);
    await turn.done;
    expect(connection.cancels).toBe(1);
    expect(manager.getSession(id)?.state).toBe("running");
    expect(store.readEventsAfter(id, 0).at(-1)).toMatchObject({
      type: "turn_end",
      stopReason: "cancelled",
    });
  });

  it("marks sessions left running by a previous process as crashed", async () => {
    const first = makeManager();
    const { id } = await startSession(first);
    const second = makeManager();
    expect(second.getSession(id)?.state).toBe("crashed");
  });

  it("creates the per-project default workspace on demand and restores a saved session", async () => {
    const manager = new AgentSessionManager({
      store,
      workspaceRoot: join(dir, "workspaces"),
      connect: (request) => {
        const connection = new FakeConnection(request);
        connections.push(connection);
        return connection;
      },
      newSessionId: () => "copilot-s1",
    });
    const defaultCwd = manager.defaultWorkingDirectory("proj_copilot");
    const created = manager.createSession({
      projectId: "proj_copilot",
      cli: "copilot",
      cwd: defaultCwd,
    });
    await created.started;
    expect(manager.getSession("copilot-s1")?.state).toBe("running");

    await manager.setConfigOption("copilot-s1", "mode", "plan");
    expect(connections[0].configChanges).toEqual([["mode", "plan"]]);

    await manager.stop("copilot-s1");
    expect(manager.getSession("copilot-s1")?.state).toBe("stopped");

    const resumed = manager.resumeSession("copilot-s1", "proj_copilot");
    await resumed.started;
    expect(connections[1].request.resumeSessionId).toBe("native-copilot-s1");
    expect(manager.getSession("copilot-s1")?.state).toBe("running");
  });

  it("throws resume_unavailable when a stopped session has no saved nativeSessionId", async () => {
    const manager = new AgentSessionManager({
      store,
      connect: (request) => {
        const connection = new FakeConnection(request);
        connection.nativeSessionId = null;
        connections.push(connection);
        return connection;
      },
      newSessionId: () => "copilot-no-native",
    });
    const created = manager.createSession({
      projectId: "proj_1",
      cli: "copilot",
      cwd: dir,
    });
    await created.started;
    await manager.stop("copilot-no-native");
    expect(() => manager.resumeSession("copilot-no-native", "proj_1")).toThrow(
      AgentSessionError,
    );
  });

  it("forwards a setting change to the running agent", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    await manager.setConfigOption(id, "mode", "plan");
    expect(connection.configChanges).toEqual([["mode", "plan"]]);
  });

  it("reports a refused setting as invalid_config", async () => {
    const manager = makeManager();
    const { id, connection } = await startSession(manager);
    connection.configError = new AgentConfigError("no such setting");
    await expect(manager.setConfigOption(id, "nope", "x")).rejects.toMatchObject({
      code: "invalid_config",
      message: "no such setting",
    });
  });

  it("refuses a setting change for an ended session", async () => {
    const manager = makeManager();
    const { id } = await startSession(manager);
    await manager.stop(id);
    await expect(manager.setConfigOption(id, "mode", "plan")).rejects.toMatchObject({
      code: "session_not_running",
    });
  });

  it("applies the requested settings in order before the session is running", async () => {
    const manager = makeManager();
    const { session, started } = manager.createSession({
      projectId: "proj_1",
      cli: "claude-code",
      cwd: dir,
      config: [
        { id: "model", value: "haiku" },
        { id: "effort", value: "low" },
      ],
    });
    await started;
    const connection = connections[connections.length - 1]!;
    expect(connection.configChanges).toEqual([
      ["model", "haiku"],
      ["effort", "low"],
    ]);
    expect(manager.getSession(session.id)?.state).toBe("running");
  });

  it("crashes the session, naming the setting, when the agent refuses one", async () => {
    const manager = makeManager();
    const { session, started } = manager.createSession({
      projectId: "proj_1",
      cli: "claude-code",
      cwd: dir,
      config: [{ id: "model", value: "nope" }],
    });
    connections[connections.length - 1]!.configError = new AgentConfigError(
      "nope is not a Model the agent offers.",
    );
    await started;
    const connection = connections[connections.length - 1]!;
    const sub = manager.subscribe(session.id, "proj_1", 0, () => {});
    expect(manager.getSession(session.id)?.state).toBe("crashed");
    expect(sub.replay).toContainEqual(
      expect.objectContaining({
        type: "error",
        code: "config_failed",
        message: "Could not set model to nope: nope is not a Model the agent offers.",
      }),
    );
    expect(connection.closed).toBe(1);
  });

  it("enables fallbackToNewOnNotFound only when resuming a session with no conversation turns", async () => {
    const manager = makeManager();

    // Empty session: no messages sent before stop -> fallbackToNewOnNotFound = true.
    const empty = await startSession(manager);
    await manager.stop(empty.id);
    await manager.resumeSession(empty.id, "proj_1").started;
    expect(connections[connections.length - 1]!.request.fallbackToNewOnNotFound).toBe(true);

    // Session with a user turn -> fallbackToNewOnNotFound = false (never silently drop history).
    const active = await startSession(manager);
    const turn = manager.prompt(active.id, "keep my context");
    active.connection.endTurn();
    await turn.done;
    await manager.stop(active.id);
    await manager.resumeSession(active.id, "proj_1").started;
    expect(connections[connections.length - 1]!.request.fallbackToNewOnNotFound).toBe(false);
  });
});
