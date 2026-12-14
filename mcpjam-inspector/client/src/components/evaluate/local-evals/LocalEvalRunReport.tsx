/**
 * Cross-harness comparison report for a local evaluation run:
 * - Per-harness scorecard cards (Accuracy + Pos/Neg + pass^k, p50 Latency,
 *   Avg Turns, MCP-only calls, Cost USD + tokens/cached, Permissions)
 * - 1-click CSV & JSON export for reproducible tables
 * - Case x harness matrix with 6-stage failure attribution and
 *   `@mcpjam/evaluators` predicate results
 */
import { useState } from "react";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { HostChipLogo } from "@/components/hosts/host-chip";
import { resolveHostLogo } from "@/lib/host-logo";
import { harnessDisplayName, harnessLogoName } from "./suite-local-harness-prefs";
import type {
  LocalEvalCaseResult,
  LocalEvalFailureStage,
  LocalEvalRun,
} from "./local-evals-api";

const STAGE_LABELS: Record<LocalEvalFailureStage, string> = {
  connection: "Connection",
  discovery: "Discovery",
  selection: "Selection",
  tool_call: "Tool call",
  response: "Response",
  user_value: "User value",
};

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return "n/a";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`;
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function buildCsv(run: LocalEvalRun): string {
  const headers = [
    "harness",
    "model",
    "passed",
    "total",
    "accuracy",
    "positive_rate",
    "negative_rate",
    "pass_all_k",
    "p50_latency_ms",
    "avg_turns",
    "mcp_calls_per_case",
    "tool_error_rate",
    "tokens_per_case",
    "cached_tokens_per_case",
    "cost_usd_total",
    "permission_policy",
  ];
  const rows = run.summaries.map((s) => [
    s.harnessId,
    s.model ?? "",
    String(s.passed),
    String(s.total),
    s.passRate.toFixed(4),
    s.positivePassRate != null ? s.positivePassRate.toFixed(4) : "",
    s.negativePassRate != null ? s.negativePassRate.toFixed(4) : "",
    s.passAllTrialsRate != null ? s.passAllTrialsRate.toFixed(4) : "",
    String(Math.round(s.latencyP50Ms)),
    (s.turnsPerCase ?? 1).toFixed(2),
    (s.mcpToolCallsPerCase ?? s.toolCallsPerCase).toFixed(2),
    s.toolErrorRate.toFixed(4),
    String(Math.round(s.tokensPerCase)),
    String(Math.round(s.cachedTokensPerCase)),
    s.costUsdTotal != null ? s.costUsdTotal.toFixed(5) : "",
    run.permissionPolicy ?? "approve",
  ]);
  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

function ResultBadge({ result }: { result: LocalEvalCaseResult | undefined }) {
  if (!result) return <Badge variant="outline">pending</Badge>;
  if (result.status === "queued" || result.status === "running") {
    return <Badge variant="outline">{result.status}</Badge>;
  }
  if (result.status === "errored") {
    return <Badge className="bg-destructive/15 text-foreground">errored</Badge>;
  }
  return result.passed ? (
    <Badge className="bg-success/15 text-foreground">pass</Badge>
  ) : (
    <Badge className="bg-destructive/15 text-foreground">fail</Badge>
  );
}

function HarnessLabel({ harnessId }: { harnessId: string }) {
  const label = harnessDisplayName(harnessId);
  const logoName = harnessLogoName(harnessId);
  const logoSrc = logoName ? resolveHostLogo({ name: logoName }) : null;
  return (
    <span className="inline-flex items-center gap-1.5">
      {logoSrc ? <HostChipLogo logoSrc={logoSrc} name={label} size="xs" /> : null}
      <span>{label}</span>
    </span>
  );
}

function CaseComparisonDetail({
  results,
}: {
  results: readonly LocalEvalCaseResult[];
}) {
  return (
    <div className="grid gap-3 border-t border-border bg-muted/30 p-4 md:grid-cols-2">
      {results.map((entry) => {
        const mcpCalls = entry.toolCalls.filter((c) => c.source !== "host_internal");
        const internalCalls = entry.toolCalls.filter((c) => c.source === "host_internal");
        return (
          <div
            key={entry.id}
            className="space-y-3 rounded-lg border border-border bg-card p-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium">
                <HarnessLabel harnessId={entry.harnessId} />
                {entry.model ? (
                  <span className="ml-1.5 font-mono text-[11px] font-normal text-muted-foreground">
                    {entry.model}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {entry.earliestFailedStage ? (
                  <Badge variant="outline" className="text-[11px]">
                    Stage: {STAGE_LABELS[entry.earliestFailedStage]}
                  </Badge>
                ) : null}
                <ResultBadge result={entry} />
              </div>
            </div>

            {entry.reasons.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-destructive">
                {entry.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : entry.status === "done" ? (
              <p className="text-xs text-muted-foreground">
                All predicates passed ({(entry.latencyMs / 1000).toFixed(1)}s · {entry.turns ?? 1}{" "}
                turn{(entry.turns ?? 1) === 1 ? "" : "s"}
                {entry.costUsd != null ? ` · ${formatCost(entry.costUsd)}` : ""}).
              </p>
            ) : null}

            {entry.predicateResults && entry.predicateResults.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {entry.predicateResults.map((pred, idx) => (
                  <span
                    key={`${pred.type}-${idx}`}
                    className={
                      pred.passed
                        ? "rounded bg-success/15 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                        : "rounded bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                    }
                  >
                    {pred.type}
                  </span>
                ))}
              </div>
            ) : null}

            <div>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Response
              </div>
              <div className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded border border-border bg-background p-2 text-xs">
                {entry.assistantText || "(no reply)"}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                MCP tool calls ({mcpCalls.length})
                {internalCalls.length > 0 ? ` · ${internalCalls.length} host internal` : ""}
              </div>
              {entry.toolCalls.length === 0 ? (
                <p className="text-xs text-muted-foreground">No tool calls recorded.</p>
              ) : (
                <ol className="space-y-1">
                  {mcpCalls.map((call, index) => (
                    <li
                      key={`mcp-${call.name}-${index}`}
                      className="break-all rounded border border-border bg-background p-1.5 font-mono text-[11px]"
                    >
                      <span className={call.ok ? "font-medium" : "font-medium text-destructive"}>
                        {call.name}
                      </span>{" "}
                      <span className="text-muted-foreground">
                        {(JSON.stringify(call.args) ?? "").slice(0, 140)}
                      </span>
                    </li>
                  ))}
                  {internalCalls.map((call, index) => (
                    <li
                      key={`host-${call.name}-${index}`}
                      className="break-all rounded border border-border/60 bg-muted/30 p-1.5 font-mono text-[10px] text-muted-foreground"
                    >
                      <span className="mr-1 rounded border border-border px-1 py-0.25 text-[9px] uppercase">
                        host
                      </span>
                      {call.name}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function LocalEvalRunReport({
  run,
  onStop,
  stopping = false,
}: {
  run: LocalEvalRun;
  onStop: () => void;
  stopping?: boolean;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const finished = run.results.filter(
    (r) => r.status === "done" || r.status === "errored",
  ).length;

  const rowOrder: Array<{
    key: string;
    caseId: string;
    caseTitle: string;
    prompt: string;
    polarity: "positive" | "negative";
    trial: number;
  }> = [];
  const seenKeys = new Set<string>();
  for (const entry of run.results) {
    const key = `${entry.caseId}::${entry.trial}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      rowOrder.push({
        key,
        caseId: entry.caseId,
        caseTitle: entry.caseTitle,
        prompt: entry.prompt,
        polarity: entry.polarity ?? "positive",
        trial: entry.trial,
      });
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{run.suiteName}</h2>
            <Badge variant="outline">{run.status}</Badge>
            <Badge variant="outline">policy: {run.permissionPolicy ?? "approve"}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {run.phase} · {finished}/{run.results.length} runs
            {run.trials > 1 ? ` · ${run.trials} trials` : ""}
            {run.serverNames.length > 0
              ? ` · servers: ${run.serverNames.join(", ")}`
              : " · no MCP servers"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {run.status !== "running" ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  downloadFile(`${run.id}.csv`, buildCsv(run), "text/csv;charset=utf-8")
                }
              >
                <Download className="size-3.5" />
                CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  downloadFile(
                    `${run.id}.json`,
                    JSON.stringify(run, null, 2),
                    "application/json",
                  )
                }
              >
                <Download className="size-3.5" />
                JSON
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" disabled={stopping} onClick={onStop}>
              {stopping ? "Stopping..." : "Stop run"}
            </Button>
          )}
        </div>
      </header>

      {run.error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {run.error}
        </div>
      ) : null}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Harness comparison</h3>
        <div className="grid gap-3 md:grid-cols-3">
          {run.summaries.map((summary) => {
            const mcpPerCase = summary.mcpToolCallsPerCase ?? summary.toolCallsPerCase;
            const turnsPerCase = summary.turnsPerCase ?? 1;
            const hasBothPolarities =
              (summary.positiveTotal ?? 0) > 0 && (summary.negativeTotal ?? 0) > 0;
            return (
              <div
                key={summary.harnessId}
                className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-card-foreground"
              >
                <div className="flex items-center justify-between gap-2 text-sm font-medium">
                  <div className="min-w-0">
                    <HarnessLabel harnessId={summary.harnessId} />
                    {summary.model ? (
                      <div className="truncate font-mono text-[10px] font-normal text-muted-foreground">
                        {summary.model}
                      </div>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums text-base font-semibold">
                      {summary.total > 0 ? pct(summary.passRate) : "-"}
                    </div>
                    {summary.passAllTrialsRate != null ? (
                      <div className="text-[10px] tabular-nums text-muted-foreground">
                        pass^{run.trials}: {pct(summary.passAllTrialsRate)}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  {summary.passed}/{summary.total} passed
                  {hasBothPolarities
                    ? ` (pos ${pct(summary.positivePassRate ?? 0)} · neg ${pct(summary.negativePassRate ?? 0)})`
                    : ""}
                </div>
                <div className="text-xs text-muted-foreground">
                  p50 {(summary.latencyP50Ms / 1000).toFixed(1)}s · {turnsPerCase.toFixed(1)} turns ·{" "}
                  {mcpPerCase.toFixed(1)} MCP calls
                </div>
                <div className="text-xs text-muted-foreground">
                  Cost {formatCost(summary.costUsdTotal)} ·{" "}
                  {Math.round(summary.tokensPerCase / 1000)}k tokens
                  {summary.cachedTokensPerCase >= 1000
                    ? ` · ${Math.round(summary.cachedTokensPerCase / 1000)}k cached`
                    : ""}
                  {" · "}
                  {pct(summary.toolErrorRate)} errors
                </div>
                {summary.permissions && summary.permissions.requested > 0 ? (
                  <div className="text-[11px] text-muted-foreground">
                    Permissions: {summary.permissions.allowed} allowed / {summary.permissions.rejected} rejected of{" "}
                    {summary.permissions.requested}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Case results</h3>
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="w-6 p-2" />
                <th className="p-2">Test case</th>
                {run.harnesses.map((harnessId) => {
                  const summary = run.summaries.find((s) => s.harnessId === harnessId);
                  return (
                    <th key={harnessId} className="p-2">
                      <HarnessLabel harnessId={harnessId} />
                      {run.harnesses.length > 1 && summary?.model ? (
                        <div className="font-mono text-[10px] font-normal text-muted-foreground">
                          {summary.model}
                        </div>
                      ) : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rowOrder.map((row) => {
                const rowResults = run.harnesses
                  .map((h) =>
                    run.results.find(
                      (r) =>
                        r.caseId === row.caseId &&
                        r.trial === row.trial &&
                        r.harnessId === h,
                    ),
                  )
                  .filter((r): r is LocalEvalCaseResult => r !== undefined);
                const isOpen = openKey === row.key;
                return (
                  <CaseMatrixRow
                    key={row.key}
                    title={row.caseTitle}
                    prompt={row.prompt}
                    polarity={row.polarity}
                    trial={row.trial}
                    harnesses={run.harnesses}
                    results={rowResults}
                    open={isOpen}
                    onToggle={() => setOpenKey(isOpen ? null : row.key)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function CaseMatrixRow({
  title,
  prompt,
  polarity,
  trial,
  harnesses,
  results,
  open,
  onToggle,
}: {
  title: string;
  prompt: string;
  polarity: "positive" | "negative";
  trial: number;
  harnesses: readonly string[];
  results: readonly LocalEvalCaseResult[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        className="cursor-pointer border-b border-border hover:bg-muted/40"
        onClick={onToggle}
      >
        <td className="p-2 text-muted-foreground">
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </td>
        <td className="p-2">
          <div className="flex items-center gap-1.5 font-medium">
            <span>{title}</span>
            {polarity === "negative" ? (
              <Badge variant="outline" className="text-[10px]">
                negative
              </Badge>
            ) : null}
            {trial > 1 ? (
              <span className="text-xs font-normal text-muted-foreground">
                trial {trial}
              </span>
            ) : null}
          </div>
          <div className="line-clamp-1 text-xs text-muted-foreground">{prompt}</div>
        </td>
        {harnesses.map((harnessId) => {
          const entry = results.find((r) => r.harnessId === harnessId);
          const mcpCount = entry
            ? entry.toolCalls.filter((c) => c.source !== "host_internal").length
            : 0;
          return (
            <td key={harnessId} className="p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <ResultBadge result={entry} />
                {entry && entry.status === "done" ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {mcpCount} MCP · {(entry.latencyMs / 1000).toFixed(1)}s
                  </span>
                ) : null}
              </div>
            </td>
          );
        })}
      </tr>
      {open ? (
        <tr>
          <td colSpan={harnesses.length + 2} className="p-0">
            <CaseComparisonDetail results={results} />
          </td>
        </tr>
      ) : null}
    </>
  );
}
