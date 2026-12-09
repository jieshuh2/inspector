import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  Layers,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import {
  buildTrajectoryDiff,
  formatDiffDuration,
  type TrajectoryLaneInput,
} from "@/lib/agent-sessions/trajectory-diff";
import {
  alignmentMeta,
  FileArtifactCard,
  laneGridClass,
  LaneSummaryCard,
  StepInspectorPanel,
  StepStatusIcon,
} from "./trajectory-diff-panels";

interface TrajectoryDiffViewProps {
  lanes: readonly TrajectoryLaneInput[];
}

function truncatePrompt(text: string, maxChars = 72): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, maxChars - 3)}...`;
}

/**
 * Harbor-inspired turn-aligned trajectory diff and workspace artifact comparison
 * across all active Playground Compare lanes (Codex, Copilot, Claude Code, and
 * hosted compare panes).
 */
export function TrajectoryDiffView({ lanes }: TrajectoryDiffViewProps) {
  const [requestedTurnIndex, setRequestedTurnIndex] = useState<
    number | undefined
  >(undefined);
  const [divergencesOnly, setDivergencesOnly] = useState(false);
  const [selectedStepNumber, setSelectedStepNumber] = useState<number | null>(
    null,
  );

  const diff = useMemo(
    () => buildTrajectoryDiff(lanes, requestedTurnIndex),
    [lanes, requestedTurnIndex],
  );

  const visibleRows = useMemo(
    () =>
      divergencesOnly
        ? diff.rows.filter(
            (row) => row.alignment === "diverged" || row.alignment === "error",
          )
        : diff.rows,
    [diff.rows, divergencesOnly],
  );

  const activeStepNumber = useMemo(() => {
    if (
      selectedStepNumber !== null &&
      diff.rows.some((row) => row.stepNumber === selectedStepNumber)
    ) {
      return selectedStepNumber;
    }
    return diff.firstDivergenceStep ?? diff.rows[0]?.stepNumber ?? null;
  }, [diff.firstDivergenceStep, diff.rows, selectedStepNumber]);

  const activeRow =
    diff.rows.find((row) => row.stepNumber === activeStepNumber) ?? null;

  const hasAnyArtifacts = diff.lanes.some(
    (lane) =>
      (lane.turn?.fileArtifacts.length ?? 0) > 0 ||
      (lane.turn?.mcpAppArtifacts.length ?? 0) > 0 ||
      (lane.turn?.imageCount ?? 0) > 0,
  );

  const hasAnyResponses = diff.lanes.some((lane) =>
    Boolean(lane.turn?.finalResponse),
  );

  if (!diff.hasAnyTurnData) {
    return (
      <section
        aria-label="Trajectory diff"
        data-testid="trajectory-diff-view"
        className="flex h-full flex-col items-center justify-center gap-4 overflow-auto p-6 text-center"
      >
        <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/30">
          <GitCompareArrows className="size-5 text-muted-foreground" aria-hidden />
        </div>
        <div className="max-w-md space-y-1.5">
          <h2 className="text-sm font-semibold text-foreground">
            Compare trajectories side by side
          </h2>
          <p className="text-xs text-muted-foreground">
            Send a prompt from the composer below to align tool calls, latency,
            token usage, and workspace file diffs across every selected harness.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {diff.lanes.map((lane) => (
            <Badge key={lane.id} variant="outline" className="gap-1.5 text-xs">
              {lane.logoSrc ? (
                <img
                  src={lane.logoSrc}
                  alt=""
                  className="size-3.5 object-contain"
                  aria-hidden
                />
              ) : null}
              <span>{lane.label}</span>
              <span className="text-muted-foreground">
                · {lane.status === "ready" ? "Ready" : "Not started"}
              </span>
            </Badge>
          ))}
        </div>
      </section>
    );
  }

  const activeTurn = diff.turns[diff.selectedTurnIndex];

  return (
    <section
      aria-label="Trajectory diff"
      data-testid="trajectory-diff-view"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top bar: turn selector + divergence summary + filter */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {diff.turns.length > 1 ? (
            <Select
              value={String(diff.selectedTurnIndex)}
              onValueChange={(value) => {
                setRequestedTurnIndex(Number(value));
                setSelectedStepNumber(null);
              }}
            >
              <SelectTrigger
                className="h-8 w-64 text-xs"
                aria-label="Select turn to compare"
                data-testid="trajectory-diff-turn-select"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {diff.turns.map((turn) => (
                  <SelectItem
                    key={turn.index}
                    value={String(turn.index)}
                    className="text-xs"
                  >
                    Turn {turn.index + 1}: {truncatePrompt(turn.promptText, 44)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : activeTurn ? (
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Badge variant="secondary" className="shrink-0 text-[10px]">
                Turn 1
              </Badge>
              <span className="truncate font-medium text-foreground">
                {truncatePrompt(activeTurn.promptText, 84)}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {diff.firstDivergenceStep !== null ? (
            <span
              className="inline-flex items-center gap-1 rounded border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
              data-testid="trajectory-diff-first-divergence"
            >
              <AlertTriangle className="size-3 shrink-0" aria-hidden />
              First divergence: Step {diff.firstDivergenceStep}
            </span>
          ) : diff.rows.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-foreground">
              <CheckCircle2 className="size-3 shrink-0" aria-hidden />
              All {diff.rows.length} steps aligned
            </span>
          ) : null}

          <span className="text-[11px] text-muted-foreground tabular-nums">
            {diff.alignedCount} same · {diff.divergedCount} diff
            {diff.errorCount > 0 ? ` · ${diff.errorCount} error` : ""}
          </span>

          <Button
            type="button"
            size="sm"
            variant={divergencesOnly ? "secondary" : "outline"}
            className="h-7 px-2.5 text-xs"
            aria-pressed={divergencesOnly}
            onClick={() => setDivergencesOnly((prev) => !prev)}
            data-testid="trajectory-diff-filter-divergences"
          >
            {divergencesOnly ? "Showing diffs only" : "Diffs only"}
          </Button>
        </div>
      </div>

      {/* Main scrollable content */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {/* 1. Harness comparison strip */}
        <div className={cn("grid gap-3", laneGridClass(diff.lanes.length))}>
          {diff.lanes.map((lane) => (
            <LaneSummaryCard key={lane.id} lane={lane} />
          ))}
        </div>

        {/* 2. Step-by-step aligned tool matrix */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Wrench className="size-3.5 text-muted-foreground" aria-hidden />
              Aligned tool steps ({diff.rows.length})
            </h3>
            <span className="text-[11px] text-muted-foreground">
              Select a step to compare arguments and outputs
            </span>
          </div>

          {diff.rows.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              No tool calls recorded in this turn.
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              Every tool step matched across participating harnesses.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <div className="min-w-[540px] divide-y divide-border/70">
                <div
                  className="grid items-center gap-2 bg-muted/30 px-3 py-2 text-[11px] font-medium text-muted-foreground"
                  style={{
                    gridTemplateColumns: `88px repeat(${diff.lanes.length}, minmax(0, 1fr))`,
                  }}
                >
                  <span>Step</span>
                  {diff.lanes.map((lane) => (
                    <span key={lane.id} className="truncate text-foreground">
                      {lane.label}
                    </span>
                  ))}
                </div>

                {visibleRows.map((row) => {
                  const meta = alignmentMeta(row.alignment);
                  const isSelected = activeRow?.stepNumber === row.stepNumber;
                  return (
                    <button
                      key={row.stepNumber}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedStepNumber(row.stepNumber)}
                      data-testid={`trajectory-diff-step-row-${row.stepNumber}`}
                      className={cn(
                        "grid w-full items-stretch gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/50",
                        meta.rowAccent,
                        isSelected && "bg-accent/70 ring-1 ring-inset ring-ring/50",
                      )}
                      style={{
                        gridTemplateColumns: `88px repeat(${diff.lanes.length}, minmax(0, 1fr))`,
                      }}
                    >
                      <div className="flex flex-col justify-center gap-1">
                        <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                          #{row.stepNumber}
                        </span>
                        <span
                          className={cn(
                            "inline-flex w-fit items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
                            meta.badgeClass,
                          )}
                        >
                          {meta.label}
                        </span>
                      </div>

                      {diff.lanes.map((lane) => {
                        const step = row.cells[lane.id];
                        if (!step) {
                          return (
                            <div
                              key={lane.id}
                              className="flex items-center rounded border border-dashed border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground"
                            >
                              No step
                            </div>
                          );
                        }
                        return (
                          <div
                            key={lane.id}
                            className="flex min-w-0 flex-col justify-center gap-1 rounded border border-border/70 bg-background px-2.5 py-1.5"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate font-mono text-xs font-medium text-foreground">
                                {step.canonicalName}
                              </span>
                              <StepStatusIcon status={step.status} />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground tabular-nums">
                              <span>{step.origin === "mcp" ? "MCP" : "Local"}</span>
                              {step.durationMs !== null ? (
                                <span>· {formatDiffDuration(step.durationMs)}</span>
                              ) : null}
                              {step.diffs.length > 0 ? (
                                <span>
                                  · {step.diffs.length}{" "}
                                  {step.diffs.length === 1 ? "file" : "files"}
                                </span>
                              ) : null}
                              {step.mcpAppToolName ? (
                                <span>· App UI</span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeRow ? (
            <StepInspectorPanel row={activeRow} lanes={diff.lanes} />
          ) : null}
        </div>

        {/* 3. Workspace artifacts & MCP App outputs */}
        {hasAnyArtifacts ? (
          <div className="space-y-2.5" data-testid="trajectory-diff-artifacts">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Layers className="size-3.5 text-muted-foreground" aria-hidden />
              Workspace artifacts &amp; app outputs
            </h3>
            <div className={cn("grid gap-3", laneGridClass(diff.lanes.length))}>
              {diff.lanes.map((lane) => {
                const fileArtifacts = lane.turn?.fileArtifacts ?? [];
                const appArtifacts = lane.turn?.mcpAppArtifacts ?? [];
                const imageCount = lane.turn?.imageCount ?? 0;
                const empty =
                  fileArtifacts.length === 0 &&
                  appArtifacts.length === 0 &&
                  imageCount === 0;
                return (
                  <div
                    key={lane.id}
                    className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3"
                  >
                    <p className="text-xs font-medium text-foreground">
                      {lane.label}
                    </p>
                    {empty ? (
                      <p className="text-xs text-muted-foreground">
                        No files or app outputs recorded.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {appArtifacts.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {appArtifacts.map((app) => (
                              <span
                                key={`${app.serverId}:${app.toolName}:${app.stepIndex}`}
                                className="inline-flex items-center gap-1 rounded border border-info/40 bg-info/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
                              >
                                <Sparkles className="size-3 shrink-0" aria-hidden />
                                MCP App: {app.toolName}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        {fileArtifacts.map((artifact) => (
                          <FileArtifactCard
                            key={artifact.path}
                            artifact={artifact}
                          />
                        ))}
                        {imageCount > 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            {imageCount}{" "}
                            {imageCount === 1 ? "image" : "images"} attached in
                            transcript
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* 4. Final responses side-by-side */}
        {hasAnyResponses ? (
          <div className="space-y-2.5" data-testid="trajectory-diff-responses">
            <h3 className="text-xs font-semibold text-foreground">
              Final responses
            </h3>
            <div className={cn("grid gap-3", laneGridClass(diff.lanes.length))}>
              {diff.lanes.map((lane) => (
                <div
                  key={lane.id}
                  className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-xs"
                >
                  <p className="font-medium text-foreground">{lane.label}</p>
                  {lane.turn?.errorMessage ? (
                    <p className="rounded border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                      {lane.turn.errorMessage}
                    </p>
                  ) : null}
                  {lane.turn?.finalResponse ? (
                    <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground">
                      {lane.turn.finalResponse}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">No response yet.</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
