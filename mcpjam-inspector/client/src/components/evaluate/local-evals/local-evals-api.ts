/**
 * Client for local evaluation routes (`/api/mcp/local-evals/*`).
 * Persists suites and runs on the developer's machine; zero Convex dependency.
 */
import { authFetch } from "@/lib/session-token";
import type { AgentCliId, AgentMcpServer } from "@/shared/agent-session-protocol";

export type LocalEvalPermissionPolicy = "bypass" | "approve" | "deny";
export type LocalEvalCasePolarity = "positive" | "negative";
export type LocalEvalFailureStage =
  | "connection"
  | "discovery"
  | "selection"
  | "tool_call"
  | "response"
  | "user_value";

export type LocalEvalHostInfo = {
  id: AgentCliId;
  displayName: string;
  installed: boolean;
  installHint: string;
};

export type LocalHostModelOption = {
  value: string;
  name: string;
  description?: string;
};

export type LocalHostModelsResult = {
  cli: AgentCliId;
  currentValue: string | null;
  options: LocalHostModelOption[];
};

export type LocalEvalCase = {
  id: string;
  title: string;
  prompt: string;
  polarity?: LocalEvalCasePolarity;
  expectedTools: string[];
  forbiddenTools?: string[];
  expectedToolArgs?: Record<string, Record<string, unknown>>;
  expectedSubstring?: string;
  forbidToolErrors: boolean;
};

export type LocalEvalSuite = {
  id: string;
  name: string;
  description?: string;
  serverNames: string[];
  cases: LocalEvalCase[];
  createdAt: number;
  updatedAt: number;
};

export type LocalEvalToolCall = {
  name: string;
  args: unknown;
  ok: boolean;
  ms: number;
  resultPreview: string;
  source?: "mcp" | "host_internal";
};

export type LocalEvalPermissionsSummary = {
  requested: number;
  allowed: number;
  rejected: number;
  cancelled: number;
};

export type LocalEvalPredicateOutcome = {
  type: string;
  passed: boolean;
  reason: string;
};

export type LocalEvalColumnId = AgentCliId | `${AgentCliId}::compare`;

export type LocalEvalCaseResult = {
  id: string;
  caseId: string;
  caseTitle: string;
  prompt: string;
  polarity?: LocalEvalCasePolarity;
  harnessId: LocalEvalColumnId;
  model?: string;
  trial: number;
  status: "queued" | "running" | "done" | "errored";
  passed: boolean;
  earliestFailedStage?: LocalEvalFailureStage;
  reasons: string[];
  predicateResults?: LocalEvalPredicateOutcome[];
  assistantText: string;
  toolCalls: LocalEvalToolCall[];
  turns?: number;
  costUsd?: number | null;
  permissions?: LocalEvalPermissionsSummary;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedReadTokens: number;
  };
  latencyMs: number;
  error?: string;
};

export type LocalEvalHarnessSummary = {
  harnessId: LocalEvalColumnId;
  model?: string;
  total: number;
  passed: number;
  passRate: number;
  positiveTotal?: number;
  positivePassed?: number;
  positivePassRate?: number | null;
  negativeTotal?: number;
  negativePassed?: number;
  negativePassRate?: number | null;
  passAllTrialsRate?: number | null;
  mcpToolCallsPerCase?: number;
  toolCallsPerCase: number;
  toolErrorRate: number;
  turnsPerCase?: number;
  latencyP50Ms: number;
  tokensPerCase: number;
  cachedTokensPerCase: number;
  costUsdTotal?: number | null;
  costUsdPerCase?: number | null;
  permissions?: LocalEvalPermissionsSummary;
};

export type LocalEvalRun = {
  id: string;
  launchGroupId?: string;
  createdAt: number;
  updatedAt: number;
  status: "running" | "done" | "errored" | "stopped";
  phase: string;
  error?: string;
  suiteId: string;
  suiteName: string;
  harnesses: LocalEvalColumnId[];
  serverNames: string[];
  trials: number;
  permissionPolicy?: LocalEvalPermissionPolicy;
  results: LocalEvalCaseResult[];
  summaries: LocalEvalHarnessSummary[];
};

export type LocalEvalRunSummary = Pick<
  LocalEvalRun,
  | "id"
  | "launchGroupId"
  | "createdAt"
  | "updatedAt"
  | "status"
  | "phase"
  | "suiteId"
  | "suiteName"
  | "harnesses"
  | "serverNames"
  | "trials"
  | "permissionPolicy"
  | "summaries"
> & {
  totalCases: number;
};

const BASE = "/api/mcp/local-evals";

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? `Request failed (${response.status})`);
  }
  return body;
}

export async function fetchLocalEvalHosts(
  signal?: AbortSignal,
): Promise<LocalEvalHostInfo[]> {
  const body = await readJson<{ hosts: LocalEvalHostInfo[] }>(
    await authFetch(`${BASE}/hosts`, { signal }),
  );
  return body.hosts;
}

export async function fetchLocalEvalHostModels(
  cli: string,
  signal?: AbortSignal,
): Promise<LocalHostModelsResult> {
  return readJson<LocalHostModelsResult>(
    await authFetch(`${BASE}/hosts/${encodeURIComponent(cli)}/models`, {
      signal,
    }),
  );
}

export async function fetchLocalEvalSuites(
  signal?: AbortSignal,
): Promise<LocalEvalSuite[]> {
  const body = await readJson<{ suites: LocalEvalSuite[] }>(
    await authFetch(`${BASE}/suites`, { signal }),
  );
  return body.suites;
}

export async function saveLocalEvalSuite(input: {
  id?: string;
  name: string;
  description?: string;
  serverNames: string[];
  cases: Array<Partial<LocalEvalCase>>;
}): Promise<LocalEvalSuite> {
  const body = await readJson<{ suite: LocalEvalSuite }>(
    await authFetch(`${BASE}/suites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  return body.suite;
}

export async function deleteLocalEvalSuite(id: string): Promise<void> {
  await readJson(
    await authFetch(`${BASE}/suites/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  );
}

export async function fetchLocalEvalRuns(
  signal?: AbortSignal,
  suiteId?: string,
): Promise<LocalEvalRunSummary[]> {
  const query = suiteId ? `?suiteId=${encodeURIComponent(suiteId)}` : "";
  const body = await readJson<{ runs: LocalEvalRunSummary[] }>(
    await authFetch(`${BASE}/runs${query}`, { signal }),
  );
  return body.runs;
}

export async function fetchLocalEvalRun(
  id: string,
  after?: number,
  signal?: AbortSignal,
): Promise<LocalEvalRun> {
  const query = after === undefined ? "" : `?after=${after}`;
  return readJson(
    await authFetch(`${BASE}/runs/${encodeURIComponent(id)}${query}`, {
      signal,
    }),
  );
}

export async function startLocalEvalRun(input: {
  suiteId?: string;
  inlineSuite?: {
    id?: string;
    name: string;
    cases: Array<Partial<LocalEvalCase>>;
  };
  harnesses: AgentCliId[];
  mcpServers: AgentMcpServer[];
  serverNames: string[];
  trials: number;
  permissionPolicy: LocalEvalPermissionPolicy;
  modelOverrides?: Partial<Record<AgentCliId, string>>;
}): Promise<string> {
  const body = await readJson<{ id: string }>(
    await authFetch(`${BASE}/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  return body.id;
}

export function isLocalEvalRunId(runId: string | null | undefined): boolean {
  return typeof runId === "string" && runId.startsWith("leval_");
}

export async function stopLocalEvalRun(id: string): Promise<void> {
  await readJson(
    await authFetch(`${BASE}/runs/${encodeURIComponent(id)}/stop`, {
      method: "POST",
    }),
  );
}

export async function deleteLocalEvalRun(id: string): Promise<void> {
  await readJson(
    await authFetch(`${BASE}/runs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  );
}
