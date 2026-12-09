import {
  CheckCircle2,
  FileCode2,
  Loader2,
  XCircle,
} from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { cn } from "@mcpjam/design-system/cn";
import { formatCompactTokens } from "@/components/playground/local-agent-usage";
import {
  formatDiffDuration,
  type TrajectoryBehaviorTag,
  type TrajectoryDiffRow,
  type TrajectoryFileArtifact,
  type TrajectoryLaneColumn,
  type TrajectoryStep,
} from "@/lib/agent-sessions/trajectory-diff";

function formatJsonPreview(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function laneGridClass(laneCount: number): string {
  if (laneCount <= 1) return "grid-cols-1";
  if (laneCount === 2) return "grid-cols-1 md:grid-cols-2";
  return "grid-cols-1 md:grid-cols-3";
}

function tagClass(tone: TrajectoryBehaviorTag["tone"]): string {
  if (tone === "warning") {
    return "border-warning/40 bg-warning/10 text-foreground";
  }
  if (tone === "info") {
    return "border-info/40 bg-info/10 text-foreground";
  }
  return "border-border bg-muted/40 text-foreground";
}

export function alignmentMeta(alignment: TrajectoryDiffRow["alignment"]): {
  label: string;
  badgeClass: string;
  rowAccent: string;
} {
  switch (alignment) {
    case "aligned":
      return {
        label: "Same",
        badgeClass: "border-success/40 bg-success/10 text-foreground",
        rowAccent: "border-border/70",
      };
    case "error":
      return {
        label: "Error",
        badgeClass: "border-destructive/40 bg-destructive/10 text-destructive",
        rowAccent: "border-destructive/30 bg-destructive/5",
      };
    case "diverged":
      return {
        label: "Diff",
        badgeClass: "border-warning/40 bg-warning/10 text-foreground",
        rowAccent: "border-warning/40 bg-warning/5",
      };
    default:
      return {
        label: "Single",
        badgeClass: "border-border bg-muted/40 text-muted-foreground",
        rowAccent: "border-border/70",
      };
  }
}

export function StepStatusIcon({ status }: { status: TrajectoryStep["status"] }) {
  if (status === "failed") {
    return (
      <XCircle
        className="size-3.5 shrink-0 text-destructive"
        aria-label="Failed"
      />
    );
  }
  if (status === "running" || status === "pending") {
    return (
      <Loader2
        className="size-3.5 shrink-0 animate-spin text-muted-foreground"
        aria-label="Running"
      />
    );
  }
  return (
    <CheckCircle2
      className="size-3.5 shrink-0 text-success"
      aria-label="Completed"
    />
  );
}

export function LaneSummaryCard({ lane }: { lane: TrajectoryLaneColumn }) {
  const turn = lane.turn;
  const totalTokens = turn?.usage?.totalTokens;
  const cachedTokens = turn?.usage?.cachedReadTokens;
  const cachePct =
    turn?.usage?.inputTokens !== undefined && cachedTokens && cachedTokens > 0
      ? Math.min(
          100,
          Math.round(
            (cachedTokens /
              (cachedTokens > turn.usage.inputTokens
                ? turn.usage.inputTokens + cachedTokens
                : turn.usage.inputTokens)) *
              100,
          ),
        )
      : null;
  const contextPct =
    lane.contextUsed !== null && lane.contextSize && lane.contextSize > 0
      ? Math.round((lane.contextUsed / lane.contextSize) * 100)
      : null;

  return (
    <div
      className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3 text-card-foreground"
      data-testid={`trajectory-diff-lane-${lane.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {lane.logoSrc ? (
            <img
              src={lane.logoSrc}
              alt=""
              className="size-4 shrink-0 object-contain"
              aria-hidden
            />
          ) : null}
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">
              {lane.label}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {lane.subtitle}
            </p>
          </div>
        </div>
        <Badge
          variant={lane.status === "error" ? "destructive" : "outline"}
          className="shrink-0 gap-1 text-[10px]"
        >
          {lane.status === "running" ? (
            <Loader2 className="size-2.5 animate-spin" aria-hidden />
          ) : null}
          {lane.status === "running"
            ? "Working"
            : lane.status === "error"
              ? "Error"
              : turn
                ? "Done"
                : "Idle"}
        </Badge>
      </div>

      <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2 text-[11px] tabular-nums">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Latency</dt>
          <dd className="truncate font-medium text-foreground">
            {formatDiffDuration(turn?.durationMs ?? null)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Tokens</dt>
          <dd className="font-medium text-foreground">
            <span className="block truncate">
              {totalTokens !== undefined ? formatCompactTokens(totalTokens) : "-"}
            </span>
            {cachePct !== null && cachePct > 0 ? (
              <span className="block truncate text-[10px] font-normal text-muted-foreground">
                {cachePct}% cached
              </span>
            ) : null}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Tools</dt>
          <dd className="font-medium text-foreground">
            <span className="block truncate">{turn ? turn.steps.length : 0}</span>
            {turn && turn.steps.length > 0 ? (
              <span className="block truncate text-[10px] font-normal text-muted-foreground">
                {turn.mcpToolCount} MCP · {turn.builtinToolCount} local
              </span>
            ) : null}
          </dd>
        </div>
      </dl>

      {contextPct !== null || lane.costUsd !== null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
          {contextPct !== null &&
          lane.contextUsed !== null &&
          lane.contextSize !== null ? (
            <span>
              Context {formatCompactTokens(lane.contextUsed)}/
              {formatCompactTokens(lane.contextSize)} ({contextPct}%)
            </span>
          ) : null}
          {lane.costUsd !== null ? (
            <span>
              Cost $
              {lane.costUsd.toFixed(lane.costUsd < 1 ? 3 : 2)}
            </span>
          ) : null}
        </div>
      ) : null}

      {lane.behaviorTags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {lane.behaviorTags.map((tag) => (
            <span
              key={`${tag.kind}:${tag.label}`}
              className={cn(
                "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
                tagClass(tag.tone),
              )}
            >
              {tag.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function StepInspectorPanel({
  row,
  lanes,
}: {
  row: TrajectoryDiffRow;
  lanes: readonly TrajectoryLaneColumn[];
}) {
  return (
    <div
      className="space-y-3 rounded-lg border border-border bg-card p-3"
      data-testid="trajectory-diff-step-inspector"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-foreground">
            Step {row.stepNumber} inspector
          </span>
          <span
            className={cn(
              "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
              alignmentMeta(row.alignment).badgeClass,
            )}
          >
            {alignmentMeta(row.alignment).label}
          </span>
        </div>
        {row.differingInputKeys.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
            <span>Differing args:</span>
            {row.differingInputKeys.map((key) => (
              <code
                key={key}
                className="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
              >
                {key}
              </code>
            ))}
          </div>
        ) : null}
      </div>

      <div className={cn("grid gap-3", laneGridClass(lanes.length))}>
        {lanes.map((lane) => {
          const step = row.cells[lane.id];
          if (!step) {
            return (
              <div
                key={lane.id}
                className="rounded-md border border-dashed border-border/70 bg-muted/20 p-3 text-xs text-muted-foreground"
              >
                <p className="font-medium text-foreground">{lane.label}</p>
                <p className="mt-1">No tool call at step {row.stepNumber}.</p>
              </div>
            );
          }

          const inputText = formatJsonPreview(step.input);
          const outputText = formatJsonPreview(step.output);

          return (
            <div
              key={lane.id}
              className="flex min-w-0 flex-col gap-2 rounded-md border border-border/80 bg-background p-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">
                  {lane.label}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="outline" className="text-[10px]">
                    {step.origin === "mcp" ? "MCP" : "Local"}
                  </Badge>
                  <StepStatusIcon status={step.status} />
                </div>
              </div>

              <div className="space-y-0.5">
                <p className="truncate font-mono text-xs font-medium text-foreground">
                  {step.canonicalName}
                </p>
                {step.rawTitle !== step.canonicalName ? (
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {step.rawTitle}
                  </p>
                ) : null}
              </div>

              {inputText ? (
                <div className="space-y-1">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Arguments
                  </p>
                  <pre className="max-h-40 overflow-auto rounded border border-border/60 bg-code-bg p-2 font-mono text-[11px] text-code-text">
                    {inputText}
                  </pre>
                </div>
              ) : null}

              {outputText ? (
                <div className="space-y-1">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Output
                  </p>
                  <pre className="max-h-40 overflow-auto rounded border border-border/60 bg-code-bg p-2 font-mono text-[11px] text-code-text">
                    {outputText}
                  </pre>
                </div>
              ) : null}

              {step.diffs.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Files touched ({step.diffs.length})
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {step.diffs.map((diff, diffIndex) => (
                      <code
                        key={`${diff.path}-${diffIndex}`}
                        className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                      >
                        {diff.path}
                      </code>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FileArtifactCard({ artifact }: { artifact: TrajectoryFileArtifact }) {
  return (
    <div className="space-y-2 rounded-md border border-border/80 bg-background p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span
            className="truncate font-mono font-medium text-foreground"
            title={artifact.path}
          >
            {artifact.filename}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
          +{artifact.addedLines} / -{artifact.removedLines}
        </span>
      </div>

      {artifact.svgPreview ? (
        <div className="flex items-center justify-center rounded border border-border/60 bg-muted/20 p-2">
          <img
            src={artifact.svgPreview.dataUrl}
            alt={`Preview of ${artifact.filename}`}
            className="max-h-40 max-w-full object-contain"
          />
        </div>
      ) : null}

      <details className="text-[11px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Inspect file content
        </summary>
        <pre className="mt-1.5 max-h-44 overflow-auto rounded border border-border/60 bg-code-bg p-2 font-mono text-[11px] text-code-text">
          {artifact.newText}
        </pre>
      </details>
    </div>
  );
}
