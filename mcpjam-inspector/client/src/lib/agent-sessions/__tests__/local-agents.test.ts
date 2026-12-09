import { describe, expect, it } from "vitest";
import {
  CLAUDE_AGENT,
  CODEX_AGENT,
  COPILOT_AGENT,
  COPILOT_MODE_PLAN,
  defaultWorkingDirectoryForLocalAgent,
  isDefaultWorkingDirectoryForLocalAgent,
  LOCAL_AGENTS,
  localAgentCompareLaneStatus,
  startConfigFor,
} from "../local-agents";

describe("startConfigFor", () => {
  it("starts Claude Code unattended when nothing is chosen", () => {
    expect(startConfigFor(CLAUDE_AGENT, {})).toEqual([
      { id: "mode", value: "bypassPermissions" },
    ]);
  });

  it("starts Copilot unattended with Allow All when nothing is chosen", () => {
    expect(startConfigFor(COPILOT_AGENT, {})).toEqual([
      { id: "allow_all", value: "on" },
    ]);
  });

  it("adds the user's choices and lets one replace a start setting", () => {
    expect(
      startConfigFor(CLAUDE_AGENT, {
        model: "haiku",
        effort: "low",
        mode: "default",
      }),
    ).toEqual([
      { id: "model", value: "haiku" },
      { id: "effort", value: "low" },
      { id: "mode", value: "default" },
    ]);

    expect(
      startConfigFor(COPILOT_AGENT, {
        model: "claude-sonnet-5.5",
        reasoning_effort: "high",
        mode: COPILOT_MODE_PLAN,
        allow_all: "off",
      }),
    ).toEqual([
      { id: "model", value: "claude-sonnet-5.5" },
      { id: "reasoning_effort", value: "high" },
      { id: "mode", value: COPILOT_MODE_PLAN },
      { id: "allow_all", value: "off" },
    ]);
  });

  it("sends nothing for an agent with no settings of its own", () => {
    expect(startConfigFor(CODEX_AGENT, {})).toEqual([]);
  });
});

describe("LOCAL_AGENTS", () => {
  it("gives every agent its own lane, storage key and test id prefix", () => {
    for (const key of [
      "laneId",
      "selectionStorageKey",
      "testIdPrefix",
      "cli",
    ] as const) {
      expect(new Set(LOCAL_AGENTS.map((agent) => agent[key])).size).toBe(
        LOCAL_AGENTS.length,
      );
    }
  });

  it("offers only settings whose choices are not empty", () => {
    for (const agent of LOCAL_AGENTS) {
      for (const option of agent.startOptions) {
        expect(option.choices.length).toBeGreaterThan(0);
      }
    }
  });

  it("gives Copilot pre-start model, reasoning effort, mode, and permissions options", () => {
    expect(COPILOT_AGENT.startOptions.map((option) => option.id)).toEqual([
      "model",
      "reasoning_effort",
      "mode",
      "allow_all",
    ]);
  });

  it("isolates default working directories per local agent", () => {
    expect(defaultWorkingDirectoryForLocalAgent("/tmp/work", "codex")).toBe(
      "/tmp/work/codex",
    );
    expect(defaultWorkingDirectoryForLocalAgent("/tmp/work/", "copilot")).toBe(
      "/tmp/work/copilot",
    );
    expect(
      isDefaultWorkingDirectoryForLocalAgent(
        "/tmp/work/copilot",
        "/tmp/work",
        "copilot",
      ),
    ).toBe(true);
    expect(
      isDefaultWorkingDirectoryForLocalAgent(
        "/tmp/custom",
        "/tmp/work",
        "copilot",
      ),
    ).toBe(false);
  });

  it("maps local agent turn states to compare lane statuses including ready when done", () => {
    expect(
      localAgentCompareLaneStatus({ busy: false, state: "running", view: { items: [], turnActive: false } }),
    ).toBe("idle");
    expect(
      localAgentCompareLaneStatus({ busy: true, state: "running", view: { items: [], turnActive: true } }),
    ).toBe("running");
    expect(
      localAgentCompareLaneStatus({
        busy: false,
        state: "running",
        view: {
          turnActive: false,
          items: [
            { kind: "user", key: "u1", text: "Draw a dog" },
            { kind: "agent", key: "a1", text: "Done." },
            { kind: "turn_end", key: "e1", stopReason: "end_turn" },
          ],
        },
      }),
    ).toBe("ready");
    expect(
      localAgentCompareLaneStatus({
        busy: false,
        state: "running",
        view: {
          turnActive: false,
          items: [
            { kind: "user", key: "u1", text: "Draw a dog" },
            { kind: "turn_end", key: "e1", stopReason: "cancelled" },
          ],
        },
      }),
    ).toBe("cancelled");
    expect(
      localAgentCompareLaneStatus({
        busy: false,
        state: "running",
        view: {
          turnActive: false,
          items: [
            { kind: "user", key: "u1", text: "Draw a dog" },
            { kind: "error", key: "err1", message: "Model unavailable" },
          ],
        },
      }),
    ).toBe("error");
    expect(
      localAgentCompareLaneStatus({ busy: false, state: "crashed", view: null }),
    ).toBe("error");
  });
});
