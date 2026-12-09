import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentApprovalOutcome,
  AgentStopReason,
} from "../../../../shared/agent-session-trace.js";
import type { AgentConnection, AgentConnectionRequest } from "../agent-connection.js";
import { configForPolicy, runHeadlessTask } from "../headless-run.js";
import { AgentSessionManager } from "../session-manager.js";
import { AgentSessionStore } from "../store.js";

/** Scripted agent: each prompt asks for one permission, then says "done". */
class ScriptedConnection implements AgentConnection {
  configs: Array<[string, string | boolean]> = [];
  hang = false;
  askPermission = false;
  private release: ((reason: AgentStopReason) => void) | null = null;
  private answer: ((outcome: AgentApprovalOutcome) => void) | null = null;

  constructor(private readonly request: AgentConnectionRequest) {}

  async start(): Promise<void> {}

  async setConfigOption(id: string, value: string | boolean): Promise<void> {
    this.configs.push([id, value]);
  }

  async prompt(): Promise<AgentStopReason> {
    const emit = this.request.onEvent;
    if (this.askPermission) {
      const outcome = await new Promise<AgentApprovalOutcome>((resolve) => {
        this.answer = resolve;
        emit({
          type: "permission_request",
          requestId: "r1",
          toolCallId: "t1",
          options: [
            { optionId: "yes", name: "Yes", kind: "allow_once" },
            { optionId: "no", name: "No", kind: "reject_once" },
          ],
        });
      });
      emit({ type: "permission_resolved", requestId: "r1", outcome });
    }
    emit({ type: "tool_call", toolCallId: "t1", title: "Read", toolName: "Read" });
    emit({
      type: "turn_usage",
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 10,
      models: [{ model: "claude-haiku-5-5" }],
    });
    emit({
      type: "usage",
      used: 5,
      size: 100,
      cost: { amount: 0.25, currency: "USD" },
      rateLimit: { windows: [{ name: "five_hour", utilization: 0.1, resetsAt: 99 }] },
    });
    emit({
      type: "usage",
      used: 6,
      size: 100,
      rateLimit: { windows: [{ name: "five_hour", utilization: 0.13, resetsAt: 99 }] },
    });
    emit({ type: "agent_message_chunk", text: "done" });
    if (this.hang) {
      return new Promise((resolve) => {
        this.release = resolve;
      });
    }
    return "end_turn";
  }

  respondToPermission(_requestId: string, outcome: AgentApprovalOutcome): boolean {
    this.answer?.(outcome);
    return this.answer !== null;
  }

  async cancel(): Promise<void> {
    this.release?.("cancelled");
  }

  async close(): Promise<void> {}
}

let dir: string;
let store: AgentSessionStore;
let made: ScriptedConnection[];

function manager(setup: (connection: ScriptedConnection) => void = () => {}) {
  return new AgentSessionManager({
    store,
    connect: (request) => {
      const connection = new ScriptedConnection(request);
      setup(connection);
      made.push(connection);
      return connection;
    },
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcpjam-headless-run-"));
  store = await AgentSessionStore.open(join(dir, "sessions.sqlite"));
  made = [];
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const task = { cli: "claude-code" as const, get cwd() { return dir; }, prompts: ["go"] };

describe("runHeadlessTask", () => {
  it("bypasses permissions by default and summarizes the run", async () => {
    const result = await runHeadlessTask(manager(), {
      ...task,
      config: [{ id: "model", value: "haiku" }],
    });
    expect(made[0]?.configs).toEqual([
      ["model", "haiku"],
      ["mode", "bypassPermissions"],
    ]);
    expect(result.outcome).toBe("completed");
    expect(result.stopReason).toBe("end_turn");
    expect(result.summary).toMatchObject({
      turns: 1,
      costUsd: 0.25,
      models: ["claude-haiku-5-5"],
      toolCalls: { total: 1, byName: { Read: 1 } },
      finalMessage: "done",
      quota: { five_hour: { start: 0.1, end: 0.13, resetsAt: 99 } },
      error: null,
    });
    expect(result.summary.tokens).toMatchObject({ inputTokens: 2, outputTokens: 3, totalTokens: 10 });
    expect(result.events.at(-1)).toMatchObject({ type: "state_changed", state: "stopped" });
  });

  it("allows every request once under the approve policy, and logs it", async () => {
    const result = await runHeadlessTask(
      manager((connection) => (connection.askPermission = true)),
      { ...task, permissionPolicy: "approve" },
    );
    expect(made[0]?.configs).toEqual([]);
    expect(result.summary.permissions).toEqual({ requested: 1, allowed: 1, rejected: 0, cancelled: 0 });
  });

  it("rejects every request under the deny policy", async () => {
    const result = await runHeadlessTask(
      manager((connection) => (connection.askPermission = true)),
      { ...task, permissionPolicy: "deny" },
    );
    expect(result.summary.permissions).toEqual({ requested: 1, allowed: 0, rejected: 1, cancelled: 0 });
  });

  it("cancels a turn that outlives the timeout", async () => {
    const result = await runHeadlessTask(
      manager((connection) => (connection.hang = true)),
      { ...task, timeoutMs: 50 },
    );
    expect(result.outcome).toBe("timeout");
    expect(result.summary.turns).toBe(1);
  });
});

describe("configForPolicy", () => {
  it("adds the bypass mode only for the bypass policy and never over an explicit mode", () => {
    expect(configForPolicy([], "bypass")).toEqual([{ id: "mode", value: "bypassPermissions" }]);
    expect(configForPolicy([], "approve")).toEqual([]);
    expect(configForPolicy([{ id: "mode", value: "plan" }], "bypass")).toEqual([
      { id: "mode", value: "plan" },
    ]);
  });

  it("uses allow_all bypass config for Copilot and respects explicit allow_all", () => {
    expect(configForPolicy([], "bypass", "copilot")).toEqual([
      { id: "allow_all", value: "on" },
    ]);
    expect(
      configForPolicy([{ id: "allow_all", value: "off" }], "bypass", "copilot"),
    ).toEqual([{ id: "allow_all", value: "off" }]);
  });
});
