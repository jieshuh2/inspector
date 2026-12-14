import { describe, expect, it } from "vitest";
import { projectLocalRuns } from "../local-run-projection";
import {
  harnessDisplayName,
  harnessLogoName,
  loadSuiteLocalHarnessPrefs,
  saveSuiteLocalHarnessPrefs,
} from "../suite-local-harness-prefs";
import type { LocalEvalRunSummary } from "../local-evals-api";

function makeSummary(overrides: Partial<LocalEvalRunSummary>): LocalEvalRunSummary {
  return {
    id: "leval_1",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_010_000,
    status: "done",
    phase: "Done",
    suiteId: "suite_1",
    suiteName: "Excalidraw Suite",
    harnesses: ["copilot"],
    serverNames: ["Excalidraw_App"],
    trials: 1,
    permissionPolicy: "approve",
    totalCases: 2,
    summaries: [
      {
        harnessId: "copilot",
        model: "claude-sonnet-5.5",
        total: 2,
        passed: 2,
        passRate: 1,
        positiveTotal: 2,
        positivePassed: 2,
        positivePassRate: 1,
        negativeTotal: 0,
        negativePassed: 0,
        negativePassRate: null,
        passAllTrialsRate: null,
        mcpToolCallsPerCase: 1.5,
        toolCallsPerCase: 1.5,
        toolErrorRate: 0,
        turnsPerCase: 1,
        latencyP50Ms: 8200,
        tokensPerCase: 12000,
        cachedTokensPerCase: 4000,
        costUsdTotal: null,
        costUsdPerCase: null,
        permissions: { requested: 2, allowed: 2, rejected: 0, cancelled: 0 },
      },
    ],
    ...overrides,
  };
}

describe("projectLocalRuns", () => {
  it("projects per-client local runs into native Overview and Suite history rows", () => {
    const projected = projectLocalRuns(
      [
        makeSummary({
          id: "leval_newer",
          createdAt: 2_000,
          harnesses: ["codex"],
          status: "running",
          summaries: [],
        }),
        makeSummary({
          id: "leval_older",
          createdAt: 1_000,
          harnesses: ["copilot"],
        }),
      ],
      new Map([["suite_1", "Renamed Suite"]]),
    );

    expect(projected).toHaveLength(2);
    // Newest first with oldest-first L1..L2 numbering
    expect(projected[0]?.projectRow.name).toBe("L2");
    expect(projected[0]?.historyRow.client).toBe("Codex");
    expect(projected[0]?.historyRow.verdict).toBe("running");
    expect(projected[0]?.projectRow.suiteName).toBe("Renamed Suite");

    expect(projected[1]?.projectRow.name).toBe("L1");
    expect(projected[1]?.historyRow.client).toBe("Copilot");
    expect(projected[1]?.historyRow.models).toEqual(["claude-sonnet-5.5"]);
    expect(projected[1]?.historyRow.passRate).toBe(100);
    expect(projected[1]?.historyRow.platform).toBe("Local");
    expect(projected[1]?.historyRow.latencyMs).toBe(8200);
    expect(projected[1]?.historyRow.tokens).toBe(24000);
    expect(projected[1]?.historyRow.toolCalls).toBe(3);
  });

  it("strips ::compare suffix for same-harness comparison labels and persists localOnly prefs", () => {
    expect(harnessDisplayName("codex::compare")).toBe("Codex");
    expect(harnessLogoName("codex::compare")).toBe("Codex");
    expect(harnessDisplayName("copilot::compare")).toBe("Copilot");
    expect(harnessLogoName("copilot::compare")).toBe("Copilot CLI");

    saveSuiteLocalHarnessPrefs("suite_local_only_test", {
      harnesses: ["copilot"],
      modelOverrides: { copilot: "claude-sonnet-5.5" },
      localOnly: true,
    });
    const loaded = loadSuiteLocalHarnessPrefs("suite_local_only_test");
    expect(loaded?.localOnly).toBe(true);
    expect(loaded?.harnesses).toEqual(["copilot"]);
    expect(loaded?.modelOverrides?.copilot).toBe("claude-sonnet-5.5");
  });
});
