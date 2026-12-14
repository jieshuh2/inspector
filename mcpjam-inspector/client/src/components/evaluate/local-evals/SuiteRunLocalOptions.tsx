/**
 * Compact local-execution controls rendered inside SuiteRunMatrix whenever one
 * or more local coding agents (Copilot, Codex, Claude Code, ...) are selected
 * in EvalTargetMatrix: permission policy + connected or direct-URL MCP servers.
 */
import { useState } from "react";
import { Loader2, Plus, Square, Trash2 } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import { cn } from "@/lib/utils";
import type { LocalEvalPermissionPolicy } from "./local-evals-api";

export type CustomLocalHttpServer = { name: string; url: string };

function deriveServerName(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return `local_${parsed.port || "mcp"}`;
    }
    return parsed.hostname.replace(/[^a-zA-Z0-9_-]+/g, "_");
  } catch {
    return "custom_mcp";
  }
}

export type ActiveLocalRunNotice = {
  id: string;
  suiteName: string;
  clientLabel: string;
  phase: string;
};

export function SuiteRunLocalOptions({
  connectedServerNames,
  selectedServerNames,
  onToggleServer,
  customServers,
  onAddCustomServer,
  onRemoveCustomServer,
  permissionPolicy,
  onPermissionPolicyChange,
  activeRun,
  onStopActiveRun,
  stoppingActiveRun = false,
  disabled = false,
}: {
  connectedServerNames: readonly string[];
  selectedServerNames: readonly string[];
  onToggleServer: (name: string) => void;
  customServers: readonly CustomLocalHttpServer[];
  onAddCustomServer: (entry: CustomLocalHttpServer) => void;
  onRemoveCustomServer: (url: string) => void;
  permissionPolicy: LocalEvalPermissionPolicy;
  onPermissionPolicyChange: (policy: LocalEvalPermissionPolicy) => void;
  activeRun?: ActiveLocalRunNotice | null;
  onStopActiveRun?: () => void;
  stoppingActiveRun?: boolean;
  disabled?: boolean;
}) {
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);

  const handleAddUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      setUrlError("Enter a valid http:// or https:// MCP server URL.");
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      setUrlError("Only http:// and https:// MCP URLs are supported.");
      return;
    }
    setUrlError(null);
    onAddCustomServer({ name: deriveServerName(trimmed), url: trimmed });
    setUrlInput("");
  };

  return (
    <section
      className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5"
      data-testid="suite-run-local-options"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          Local harness options
        </span>
        <div className="inline-flex rounded-md border border-border bg-background p-0.5">
          {(["approve", "bypass", "deny"] as const).map((policy) => (
            <button
              key={policy}
              type="button"
              disabled={disabled}
              onClick={() => onPermissionPolicyChange(policy)}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] capitalize transition-colors",
                permissionPolicy === policy
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              data-testid={`suite-run-local-policy-${policy}`}
            >
              {policy}
            </button>
          ))}
        </div>
      </div>

      {activeRun ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
          data-testid="suite-run-active-local-notice"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
            <span className="truncate text-foreground">
              {activeRun.clientLabel} on <strong>{activeRun.suiteName}</strong>{" "}
              is still running
            </span>
          </div>
          {onStopActiveRun ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 gap-1 text-xs"
              disabled={disabled || stoppingActiveRun}
              onClick={onStopActiveRun}
              data-testid="suite-run-stop-active-local"
            >
              <Square className="size-3" />
              {stoppingActiveRun ? "Stopping..." : "Stop active run"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <span className="block text-[11px] font-medium text-muted-foreground">
          MCP servers for local agents
        </span>
        {connectedServerNames.length > 0 || customServers.length > 0 ? (
          <div className="space-y-1 rounded-md border border-border bg-background p-2">
            {connectedServerNames.map((name) => (
              <label
                key={name}
                className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-xs hover:bg-muted/40"
              >
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selectedServerNames.includes(name)}
                  onChange={() => onToggleServer(name)}
                />
                <span className="truncate font-medium">{name}</span>
              </label>
            ))}
            {customServers.map((entry) => (
              <div
                key={entry.url}
                className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium">{entry.name}</span>{" "}
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {entry.url}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  aria-label={`Remove ${entry.name}`}
                  onClick={() => onRemoveCustomServer(entry.url)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No connected servers found. Connect one in Servers or add a local
            fixture / bootstrap HTTP URL below.
          </p>
        )}
        <div className="flex gap-1.5">
          <Input
            value={urlInput}
            placeholder="http://localhost:3001/mcp"
            aria-label="Local MCP server URL"
            disabled={disabled}
            className="h-8 text-xs"
            data-testid="suite-run-local-url-input"
            onChange={(event) => {
              setUrlInput(event.target.value);
              if (urlError) setUrlError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleAddUrl();
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1"
            disabled={disabled}
            data-testid="suite-run-local-add-url"
            onClick={handleAddUrl}
          >
            <Plus className="size-3.5" />
            Add
          </Button>
        </div>
        {urlError ? <p className="text-xs text-destructive">{urlError}</p> : null}
      </div>
    </section>
  );
}
