/**
 * Native single-run detail page for a local ACP harness run (`/evaluate/suite/:id/runs/leval_...`).
 * Uses the suite's native breadcrumb chrome and displays client identity,
 * Local badge, metrics strip, expandable case results, Stop/Delete, CSV/JSON
 * export, and an on-demand Compare picker for sibling bulk runs or other local
 * runs of the same suite.
 */
import { useState } from "react";
import { ArrowLeft, GitCompare, Laptop, Trash2 } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { HostChipLogo } from "@/components/hosts/host-chip";
import { resolveHostLogo } from "@/lib/host-logo";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import { LocalEvalRunReport } from "./LocalEvalRunReport";
import {
  deleteLocalEvalRun,
  fetchLocalEvalRun,
  fetchLocalEvalRuns,
  stopLocalEvalRun,
  type LocalEvalColumnId,
  type LocalEvalRun,
} from "./local-evals-api";
import { harnessDisplayName, harnessLogoName } from "./suite-local-harness-prefs";

const NO_COMPARE = "__none__";

const loadRun = (key: string, signal: AbortSignal, prev: LocalEvalRun | null) => {
  const withoutPrefix = key.slice("local-detail-run:".length);
  const runId = withoutPrefix.split("::")[0] ?? withoutPrefix;
  return fetchLocalEvalRun(runId, prev?.updatedAt, signal);
};

const loadSuiteRuns = (key: string, signal: AbortSignal) =>
  fetchLocalEvalRuns(signal, key.slice("local-detail-siblings:".length));

const isRunActive = (run: LocalEvalRun) => run.status === "running";

function mergeRunsForComparison(primary: LocalEvalRun, other: LocalEvalRun): LocalEvalRun {
  const primarySet = new Set<LocalEvalColumnId>(primary.harnesses);
  const remap = new Map<LocalEvalColumnId, LocalEvalColumnId>();
  const harnesses: LocalEvalColumnId[] = [...primary.harnesses];
  for (const h of other.harnesses) {
    const key: LocalEvalColumnId =
      primarySet.has(h) && !h.endsWith("::compare")
        ? (`${h}::compare` as LocalEvalColumnId)
        : h;
    remap.set(h, key);
    if (!harnesses.includes(key)) harnesses.push(key);
  }
  const remappedResults = other.results.map((entry) => {
    const nextHarness = remap.get(entry.harnessId) ?? entry.harnessId;
    return nextHarness === entry.harnessId
      ? entry
      : { ...entry, id: `${entry.id}::compare`, harnessId: nextHarness };
  });
  const remappedSummaries = other.summaries.map((summary) => {
    const nextHarness = remap.get(summary.harnessId) ?? summary.harnessId;
    return nextHarness === summary.harnessId
      ? summary
      : { ...summary, harnessId: nextHarness };
  });
  return {
    ...primary,
    suiteName: `${primary.suiteName} · Compare`,
    harnesses,
    results: [...primary.results, ...remappedResults],
    summaries: [...primary.summaries, ...remappedSummaries],
  };
}

export function LocalRunDetailPage({
  suiteId,
  runId,
  onBack,
}: {
  suiteId: string;
  runId: string;
  onBack: () => void;
}) {
  const [compareRunId, setCompareRunId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [deleting, setDeleting] = useState(false);

  const runQuery = useG2OQuery(
    `local-detail-run:${runId}::${refreshNonce}`,
    loadRun,
    isRunActive,
  );
  const siblingsQuery = useG2OQuery(`local-detail-siblings:${suiteId}`, loadSuiteRuns);
  const compareQuery = useG2OQuery(
    compareRunId ? `local-detail-run:${compareRunId}` : null,
    loadRun,
    isRunActive,
  );

  const run = runQuery.data;
  const comparableRuns = (siblingsQuery.data ?? [])
    .filter((candidate) => candidate.id !== runId)
    .sort((a, b) => {
      const aSameGroup =
        Boolean(run?.launchGroupId) && a.launchGroupId === run?.launchGroupId ? 1 : 0;
      const bSameGroup =
        Boolean(run?.launchGroupId) && b.launchGroupId === run?.launchGroupId ? 1 : 0;
      if (aSameGroup !== bSameGroup) return bSameGroup - aSameGroup;
      return b.createdAt - a.createdAt;
    });

  const handleStop = async () => {
    setActionError(null);
    setStopping(true);
    try {
      await stopLocalEvalRun(runId);
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setStopping(false);
    }
  };

  const handleDelete = async () => {
    setActionError(null);
    setDeleting(true);
    try {
      await deleteLocalEvalRun(runId);
      onBack();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  if (runQuery.loading && !run) {
    return (
      <div className="flex min-h-[280px] items-center justify-center text-sm text-muted-foreground">
        Loading local run...
      </div>
    );
  }

  if (!run) {
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm font-medium">Local run not found</p>
        <p className="text-xs text-muted-foreground">
          This run may have been deleted from local storage.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          Back to suite
        </Button>
      </div>
    );
  }

  const primaryHarness = run.harnesses[0];
  const clientLabel = run.harnesses.map((id) => harnessDisplayName(id)).join(", ");
  const logoName = primaryHarness ? harnessLogoName(primaryHarness) : null;
  const displayedRun =
    compareRunId && compareQuery.data
      ? mergeRunsForComparison(run, compareQuery.data)
      : run;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-8"
      data-testid="local-run-detail-page"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
            onClick={onBack}
          >
            <ArrowLeft className="size-3.5" />
            Runs
          </Button>
          {logoName ? (
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: logoName })}
              name={clientLabel}
              size="sm"
            />
          ) : null}
          <span className="text-base font-semibold text-foreground">
            {clientLabel}
          </span>
          <Badge variant="outline" className="gap-1 text-xs">
            <Laptop className="size-3" aria-hidden />
            Local
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {comparableRuns.length > 0 ? (
            <div className="flex items-center gap-1.5">
              <GitCompare className="size-3.5 text-muted-foreground" aria-hidden />
              <Select
                value={compareRunId ?? NO_COMPARE}
                onValueChange={(value) =>
                  setCompareRunId(value === NO_COMPARE ? null : value)
                }
              >
                <SelectTrigger
                  className="h-8 w-64 text-xs"
                  aria-label="Compare with another local run"
                  data-testid="local-run-compare-select"
                >
                  <SelectValue placeholder="Compare run..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_COMPARE}>Single run view</SelectItem>
                  {comparableRuns.map((candidate) => {
                    const sameGroup =
                      Boolean(run.launchGroupId) &&
                      candidate.launchGroupId === run.launchGroupId;
                    const label = candidate.harnesses
                      .map((id) => harnessDisplayName(id))
                      .join(", ");
                    const model = candidate.summaries[0]?.model;
                    return (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {label}
                        {model ? ` · ${model}` : ""}
                        {sameGroup ? " (same launch)" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-destructive hover:text-destructive"
            disabled={deleting}
            data-testid="local-run-delete-button"
            onClick={() => void handleDelete()}
          >
            <Trash2 className="size-3.5" aria-hidden />
            {deleting ? "Deleting..." : "Delete"}
          </Button>
        </div>
      </div>

      {actionError ? <p className="text-xs text-destructive">{actionError}</p> : null}

      <LocalEvalRunReport
        run={displayedRun}
        onStop={() => void handleStop()}
        stopping={stopping}
      />
    </div>
  );
}
