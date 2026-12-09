/**
 * Pure cross-harness trajectory projection for Playground Compare's `Diff` view.
 *
 * Aligns turns, tool calls, deterministic process signals, and workspace
 * artifacts across local ACP coding agents (Codex, Copilot, Claude Code) and
 * hosted compare panes without introducing pass/fail grading (which belongs
 * strictly to Evaluate).
 */
import type { UIMessage } from "ai";
import type { MultiModelCardSummary } from "@/components/chat-v2/model-compare-card-header";
import {
  buildSvgPreviewFromDiff,
  type LocalAgentSvgPreview,
} from "@/components/playground/local-agent-transcript";
import type {
  AgentPlanEntry,
  AgentSessionView,
  AgentTurnUsageSummary,
} from "@/lib/agent-sessions/agent-session-view";
import type { ToolServerMap } from "@/lib/apis/mcp-tools-api";
import type { AgentImage } from "@/shared/agent-session-image";
import type { AgentToolDiff } from "@/shared/agent-session-trace";

export type TrajectoryStepOrigin = "mcp" | "builtin";
export type TrajectoryStepStatus = "completed" | "failed" | "running" | "pending";
export type TrajectoryRowAlignment = "aligned" | "diverged" | "error" | "single";
export type TrajectoryBehaviorTagKind =
  | "recovered"
  | "loop_risk"
  | "approval_friction"
  | "local_fallback"
  | "plan";

export interface TrajectoryBehaviorTag {
  kind: TrajectoryBehaviorTagKind;
  label: string;
  tone: "warning" | "info" | "neutral";
}

export interface TrajectoryStep {
  index: number;
  toolCallId: string;
  canonicalName: string;
  rawTitle: string;
  origin: TrajectoryStepOrigin;
  toolKind?: string;
  status: TrajectoryStepStatus;
  durationMs: number | null;
  input?: unknown;
  output?: unknown;
  locations: string[];
  diffs: AgentToolDiff[];
  images: AgentImage[];
  mcpAppToolName: string | null;
}

export interface TrajectoryFileArtifact {
  path: string;
  filename: string;
  addedLines: number;
  removedLines: number;
  oldText: string | null;
  newText: string;
  truncated?: boolean;
  svgPreview: LocalAgentSvgPreview | null;
}

export interface TrajectoryMcpAppArtifact {
  toolName: string;
  serverId: string;
  stepIndex: number;
}

export interface TrajectoryLaneTurn {
  turnIndex: number;
  promptText: string;
  durationMs: number | null;
  steps: TrajectoryStep[];
  mcpToolCount: number;
  builtinToolCount: number;
  failedStepCount: number;
  recoveredRetries: number;
  hasLoopRisk: boolean;
  approvalCount: number;
  rejectedApprovalCount: number;
  usage: AgentTurnUsageSummary | null;
  finalResponse: string;
  errorMessage: string | null;
  inProgress: boolean;
  fileArtifacts: TrajectoryFileArtifact[];
  mcpAppArtifacts: TrajectoryMcpAppArtifact[];
  imageCount: number;
}

export interface TrajectoryLaneInputLocal {
  kind: "local";
  id: string;
  label: string;
  subtitle: string;
  logoSrc?: string;
  view: AgentSessionView | null;
  ready: boolean;
  busy: boolean;
  mcpServerNames: readonly string[];
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
}

export interface TrajectoryLaneInputHosted {
  kind: "hosted";
  id: string;
  label: string;
  subtitle: string;
  logoSrc?: string;
  messages: readonly UIMessage[];
  summary: MultiModelCardSummary | null;
  mcpServerNames: readonly string[];
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
}

export type TrajectoryLaneInput =
  | TrajectoryLaneInputLocal
  | TrajectoryLaneInputHosted;

export interface TrajectoryLaneColumn {
  id: string;
  kind: "local" | "hosted";
  label: string;
  subtitle: string;
  logoSrc?: string;
  status: "idle" | "running" | "ready" | "error";
  turn: TrajectoryLaneTurn | null;
  contextUsed: number | null;
  contextSize: number | null;
  costUsd: number | null;
  plan: AgentPlanEntry[] | null;
  behaviorTags: TrajectoryBehaviorTag[];
}

export interface TrajectoryDiffRow {
  stepNumber: number;
  alignment: TrajectoryRowAlignment;
  cells: Record<string, TrajectoryStep | null>;
  differingInputKeys: string[];
}

export interface TrajectoryTurnDescriptor {
  index: number;
  promptText: string;
}

export interface TrajectoryDiffResult {
  turns: TrajectoryTurnDescriptor[];
  selectedTurnIndex: number;
  lanes: TrajectoryLaneColumn[];
  rows: TrajectoryDiffRow[];
  firstDivergenceStep: number | null;
  alignedCount: number;
  divergedCount: number;
  errorCount: number;
  hasAnyTurnData: boolean;
}

function normalizeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function fileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

function countLines(text: string | null | undefined): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function computeLineDelta(
  oldText: string | null | undefined,
  newText: string,
): { added: number; removed: number } {
  const oldLines = oldText ? oldText.split(/\r?\n/) : [];
  const newLines = newText ? newText.split(/\r?\n/) : [];
  if (oldLines.length === 0) {
    return { added: newLines.length, removed: 0 };
  }
  const oldCounts = new Map<string, number>();
  for (const line of oldLines) {
    oldCounts.set(line, (oldCounts.get(line) ?? 0) + 1);
  }
  let shared = 0;
  for (const line of newLines) {
    const remaining = oldCounts.get(line) ?? 0;
    if (remaining > 0) {
      shared += 1;
      oldCounts.set(line, remaining - 1);
    }
  }
  return {
    added: Math.max(0, newLines.length - shared),
    removed: Math.max(0, oldLines.length - shared),
  };
}

export function stableSerialize(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(",")}}`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes a harness-specific tool title/name into a canonical tool name and
 * classifies whether it came from an MCP server or the agent's local built-ins.
 */
export function normalizeTrajectoryToolName(
  rawTitle: string,
  rawToolName: string | undefined,
  knownToolNames: readonly string[],
  mcpServerNames: readonly string[],
): { canonicalName: string; origin: TrajectoryStepOrigin } {
  const candidates = [rawToolName, rawTitle]
    .map((entry) => entry?.trim() ?? "")
    .filter(Boolean);
  const serverSlugs = mcpServerNames.map(normalizeSlug).filter(Boolean);

  for (const candidate of candidates) {
    if (knownToolNames.includes(candidate)) {
      return { canonicalName: candidate, origin: "mcp" };
    }
  }

  // Claude Code / Codex ACP format: mcp__<server>__<tool>
  for (const candidate of candidates) {
    const mcpMatch = /^mcp__[^_]+(?:_[^_]+)*__(.+)$/i.exec(candidate);
    if (mcpMatch?.[1]) {
      return { canonicalName: mcpMatch[1], origin: "mcp" };
    }
  }

  // Copilot / ACP server-prefixed format: <server>-<tool> or <Server>--<tool>
  for (const candidate of candidates) {
    const candidateLower = candidate.toLowerCase();
    for (const knownTool of knownToolNames) {
      const lowerTool = knownTool.toLowerCase();
      if (
        candidateLower.endsWith(`-${lowerTool}`) ||
        candidateLower.endsWith(`_${lowerTool}`) ||
        candidateLower.endsWith(`:${lowerTool}`) ||
        candidateLower.endsWith(`.${lowerTool}`)
      ) {
        return { canonicalName: knownTool, origin: "mcp" };
      }
    }
    const doubleDashIndex = candidate.lastIndexOf("--");
    if (doubleDashIndex >= 0 && doubleDashIndex + 2 < candidate.length) {
      const prefixSlug = normalizeSlug(candidate.slice(0, doubleDashIndex));
      const tail = candidate.slice(doubleDashIndex + 2).trim();
      const matchesServer = serverSlugs.some(
        (slug) => prefixSlug === slug || prefixSlug.startsWith(`${slug}-`),
      );
      if (matchesServer || knownToolNames.includes(tail)) {
        return { canonicalName: tail, origin: "mcp" };
      }
    }
    for (const slug of serverSlugs) {
      const normalized = normalizeSlug(candidate);
      if (normalized.startsWith(`${slug}-`) && candidate.length > slug.length + 1) {
        const afterPrefix = candidate
          .replace(/^[^a-zA-Z0-9]+/, "")
          .slice(slug.length)
          .replace(/^[-_:/.\s]+/, "")
          .trim();
        if (afterPrefix) {
          return { canonicalName: afterPrefix, origin: "mcp" };
        }
      }
    }
  }

  const fallback = (rawToolName || rawTitle || "tool").trim();
  const compactFallback =
    fallback.length > 48 ? `${fallback.slice(0, 45)}...` : fallback;
  return { canonicalName: compactFallback, origin: "builtin" };
}

export function summarizeStepSignals(steps: readonly TrajectoryStep[]): {
  mcpToolCount: number;
  builtinToolCount: number;
  failedStepCount: number;
  recoveredRetries: number;
  hasLoopRisk: boolean;
} {
  let mcpToolCount = 0;
  let builtinToolCount = 0;
  let failedStepCount = 0;
  let recoveredRetries = 0;
  let hasLoopRisk = false;

  const pendingFailures = new Map<string, number>();
  const signatureCounts = new Map<string, number>();
  let consecutiveSameTool = 0;
  let lastToolName: string | null = null;

  for (const step of steps) {
    if (step.origin === "mcp") mcpToolCount += 1;
    else builtinToolCount += 1;

    if (step.status === "failed") {
      failedStepCount += 1;
      pendingFailures.set(
        step.canonicalName,
        (pendingFailures.get(step.canonicalName) ?? 0) + 1,
      );
    } else if (step.status === "completed") {
      const priorFailures = pendingFailures.get(step.canonicalName) ?? 0;
      if (priorFailures > 0) {
        recoveredRetries += priorFailures;
        pendingFailures.delete(step.canonicalName);
      }
    }

    const signature = `${step.canonicalName}:${stableSerialize(step.input)}`;
    const seen = (signatureCounts.get(signature) ?? 0) + 1;
    signatureCounts.set(signature, seen);
    if (seen >= 2 && step.input !== undefined) {
      hasLoopRisk = true;
    }

    if (step.canonicalName === lastToolName) {
      consecutiveSameTool += 1;
      if (consecutiveSameTool >= 3) hasLoopRisk = true;
    } else {
      lastToolName = step.canonicalName;
      consecutiveSameTool = 1;
    }
  }

  return {
    mcpToolCount,
    builtinToolCount,
    failedStepCount,
    recoveredRetries,
    hasLoopRisk,
  };
}

export function extractFileArtifacts(
  steps: readonly TrajectoryStep[],
): TrajectoryFileArtifact[] {
  const byPath = new Map<string, TrajectoryFileArtifact>();
  for (const step of steps) {
    for (const diff of step.diffs) {
      const delta = computeLineDelta(diff.oldText, diff.newText);
      const existing = byPath.get(diff.path);
      const svgPreview = buildSvgPreviewFromDiff(diff);
      byPath.set(diff.path, {
        path: diff.path,
        filename: fileBasename(diff.path),
        addedLines: (existing?.addedLines ?? 0) + delta.added,
        removedLines: (existing?.removedLines ?? 0) + delta.removed,
        oldText: existing ? existing.oldText : (diff.oldText ?? null),
        newText: diff.newText,
        truncated: diff.truncated,
        svgPreview,
      });
    }
  }
  return Array.from(byPath.values());
}

export function formatDiffDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs)) return "-";
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  return `${(durationMs / 1000).toFixed(1)}s`;
}

export function countFileLines(text: string | null | undefined): number {
  return countLines(text);
}
