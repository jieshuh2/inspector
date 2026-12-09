import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { CircleCheck, Loader2, Play, Plug, RotateCcw, Square } from "lucide-react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";
import { ScrollToBottomButton } from "@/components/chat-v2/shared/scroll-to-bottom-button";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { Textarea } from "@mcpjam/design-system/textarea";
import type { ToolServerMap } from "@/lib/apis/mcp-tools-api";
import {
  TraceViewModeTabs,
  type TraceViewMode,
} from "@/components/evals/trace-view-mode-tabs";
import { TraceViewer } from "@/components/evals/trace-viewer";
import { LiveTraceTimelineEmptyState } from "@/components/evals/live-trace-timeline-empty";
import { LocalComputerConsentGate } from "@/components/computer/LocalComputerConsentGate";
import { ScrollableJsonView } from "@/components/ui/json-editor";
import {
  ComparePaneFrame,
  ComparePaneHeader,
} from "@/components/ui-playground/compare-pane-frame";
import { ComparePaneSummary } from "@/components/ui-playground/compare-pane-settings";
import { useLocalComputerConsent } from "@/hooks/useLocalComputerConsent";
import { mintAgentSessionNonce } from "@/lib/agent-sessions/agent-session-socket";
import {
  getAgentSessionsStore,
  type AgentSessionsStore,
} from "@/lib/agent-sessions/agent-sessions-store";
import { buildAgentSessionRawDocument } from "@/lib/agent-sessions/agent-session-raw";
import { buildAgentSessionTraceEnvelope } from "@/lib/agent-sessions/agent-session-timeline";
import { pendingApprovals } from "@/lib/agent-sessions/agent-session-view";
import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import {
  defaultWorkingDirectoryForLocalAgent,
  isDefaultWorkingDirectoryForLocalAgent,
  localAgentCompareLaneStatus,
  localAgentLogo,
  startConfigFor,
  type LocalAgentDescriptor,
} from "@/lib/agent-sessions/local-agents";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";
import { LocalAgentSettings } from "./local-agent-settings";
import { LocalAgentPlanCard, LocalAgentTranscript } from "./local-agent-transcript";
import { localAgentUsageDetails } from "./local-agent-usage";

interface LocalAgentPaneProps {
  agent: LocalAgentDescriptor;
  projectId: string;
  store?: AgentSessionsStore;
  sessionId?: string | null;
  onSessionIdChange?: (sessionId: string | null) => void;
  mcpServers?: readonly AgentMcpServer[];
  /** Settings chosen for the next session, by setting id. */
  startChoices?: Readonly<Record<string, string>>;
  onStartChoiceChange?: (id: string, value: string | null) => void;
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
  sharedComposer?: boolean;
  viewMode?: Exclude<TraceViewMode, "tools">;
  onViewModeChange?: (mode: Exclude<TraceViewMode, "tools">) => void;
}

function formatStatusLabel(
  connectionKind: "idle" | "connecting" | "open" | "closed",
  sessionState: string | null,
  turnActive: boolean,
  pendingCount: number,
): string {
  if (connectionKind === "connecting") return "Connecting";
  if (connectionKind !== "open") return "Disconnected";
  if (pendingCount > 0 || sessionState === "awaiting_approval")
    return "Needs approval";
  if (sessionState === "starting") return "Starting";
  if (turnActive) return "Working";
  if (sessionState === "running") return "Ready";
  if (sessionState === "stopped") return "Stopped";
  if (sessionState === "crashed") return "Exited";
  return "Idle";
}

export function LocalAgentPane({
  agent,
  projectId,
  store,
  sessionId,
  onSessionIdChange,
  mcpServers,
  startChoices,
  onStartChoiceChange,
  toolsMetadata,
  toolServerMap,
  sharedComposer,
  viewMode,
  onViewModeChange,
}: LocalAgentPaneProps) {
  const consent = useLocalComputerConsent();
  if (!consent.granted) {
    return (
      <ComparePaneFrame className="overflow-auto p-6">
        <LocalComputerConsentGate
          onAllow={consent.grant}
          agentName={agent.label}
          location="playground_agent_sessions"
        />
      </ComparePaneFrame>
    );
  }
  return (
    <ConnectedLocalAgentPane
      key={`${agent.cli}:${projectId}`}
      agent={agent}
      projectId={projectId}
      consentToken={consent.token}
      store={store}
      sessionId={sessionId}
      onSessionIdChange={onSessionIdChange}
      mcpServers={mcpServers}
      startChoices={startChoices}
      onStartChoiceChange={onStartChoiceChange}
      toolsMetadata={toolsMetadata}
      toolServerMap={toolServerMap}
      sharedComposer={sharedComposer}
      viewMode={viewMode}
      onViewModeChange={onViewModeChange}
    />
  );
}

function LocalAgentScrollAnchor({ anchorKey }: { anchorKey: string }) {
  const { scrollToBottom } = useStickToBottomContext();
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) void scrollToBottom("instant");
    },
    [scrollToBottom],
  );
  return <div key={anchorKey} ref={ref} aria-hidden />;
}

function ConnectedLocalAgentPane({
  agent,
  projectId,
  consentToken,
  store: suppliedStore,
  sessionId: controlledSessionId,
  onSessionIdChange,
  mcpServers = [],
  startChoices: controlledStartChoices,
  onStartChoiceChange,
  toolsMetadata,
  toolServerMap,
  sharedComposer = false,
  viewMode: controlledViewMode,
  onViewModeChange,
}: LocalAgentPaneProps & {
  consentToken: string | null;
}) {
  const [localViewMode, setLocalViewMode] =
    useState<Exclude<TraceViewMode, "tools">>("chat");
  const viewMode = controlledViewMode ?? localViewMode;
  const handleViewModeChange = useCallback(
    (next: TraceViewMode) => {
      if (next === "tools") return;
      if (onViewModeChange) onViewModeChange(next);
      else setLocalViewMode(next);
    },
    [onViewModeChange],
  );
  const [localSessionId, setLocalSessionId] = useState<string | null>(null);
  const sessionId =
    controlledSessionId !== undefined ? controlledSessionId : localSessionId;
  const setSessionId = useCallback(
    (next: string | null) => {
      if (onSessionIdChange) onSessionIdChange(next);
      else setLocalSessionId(next);
    },
    [onSessionIdChange],
  );

  const [ownStartChoices, setOwnStartChoices] = useState<
    Record<string, string>
  >({});
  const startChoices = controlledStartChoices ?? ownStartChoices;
  const setStartChoice = useCallback(
    (id: string, value: string | null) => {
      if (onStartChoiceChange) {
        onStartChoiceChange(id, value);
        return;
      }
      setOwnStartChoices((current) => {
        const next = { ...current };
        if (value === null) delete next[id];
        else next[id] = value;
        return next;
      });
    },
    [onStartChoiceChange],
  );

  const [store] = useState(
    () => suppliedStore ?? getAgentSessionsStore(projectId),
  );
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeSession(sessionId, listener),
    [sessionId, store],
  );
  const snapshot = useSyncExternalStore(subscribe, store.getSnapshot);
  const themeMode = usePreferencesStore((preferences) => preferences.themeMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [inlinePrompt, setInlinePrompt] = useState("");
  const [startError, setStartError] = useState<string | null>(null);

  const entry = sessionId ? (snapshot.sessions[sessionId] ?? null) : null;
  const sessionState = entry?.view.state ?? entry?.summary?.state ?? null;
  const ended = sessionState === "stopped" || sessionState === "crashed";
  const connected = snapshot.status.kind === "open";
  const cliStatus = snapshot.agents?.find(
    (candidate) => candidate.id === agent.cli,
  );
  const waitingCount = entry ? pendingApprovals(entry.view).length : 0;
  const turnActive = Boolean(entry?.view.turnActive);
  const awaitingApproval =
    waitingCount > 0 || sessionState === "awaiting_approval";

  const statusLabel = formatStatusLabel(
    snapshot.status.kind,
    sessionState,
    turnActive,
    waitingCount,
  );
  const turnCompleted =
    connected &&
    sessionState === "running" &&
    !turnActive &&
    !awaitingApproval &&
    localAgentCompareLaneStatus({
      busy: turnActive,
      state: sessionState,
      view: entry?.view,
    }) === "ready";

  const logoSrc = localAgentLogo(agent, themeMode === "dark" ? "dark" : "light");

  const handleConnect = useCallback(() => {
    setStartError(null);
    store.connect(
      () => mintAgentSessionNonce({ projectId, consentToken }),
      sessionId,
    );
  }, [consentToken, projectId, sessionId, store]);

  const agentDefaultWorkspace = defaultWorkingDirectoryForLocalAgent(
    snapshot.defaultWorkingDirectory,
    agent.cli,
  );

  const handleQuickStart = useCallback(async () => {
    const existingCwd = entry?.summary?.cwd;
    const cwd =
      existingCwd && existingCwd !== snapshot.defaultWorkingDirectory
        ? existingCwd
        : agentDefaultWorkspace;
    if (!cwd) {
      setSettingsOpen(true);
      return;
    }
    setStartError(null);
    setStarting(true);
    try {
      const created = await store.createSession(
        agent.cli,
        cwd,
        mcpServers.length > 0 ? [...mcpServers] : undefined,
        startConfigFor(agent, startChoices),
      );
      setSessionId(created.id);
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : `Couldn't start a ${agent.label} session.`,
      );
    } finally {
      setStarting(false);
    }
  }, [
    agent,
    agentDefaultWorkspace,
    entry?.summary?.cwd,
    mcpServers,
    setSessionId,
    snapshot.defaultWorkingDirectory,
    startChoices,
    store,
  ]);

  const modeOption = useMemo(
    () =>
      entry?.view.config.find(
        (opt): opt is Extract<(typeof entry.view.config)[number], { type: "select" }> =>
          opt.type === "select" &&
          (opt.id === "mode" || opt.category === "mode"),
      ) ?? null,
    [entry?.view.config],
  );

  const activeModeLabel = useMemo(() => {
    if (!modeOption) return null;
    return (
      modeOption.options.find((c) => c.value === modeOption.currentValue)
        ?.name ?? modeOption.currentValue
    );
  }, [modeOption]);

  const activeModelLabel = useMemo(() => {
    const modelOption = entry?.view.config.find(
      (opt) =>
        opt.type === "select" &&
        (opt.id === "model" || opt.category === "model"),
    );
    if (!modelOption || modelOption.type !== "select") {
      return entry?.view.usage?.model ?? null;
    }
    return (
      modelOption.options.find((c) => c.value === modelOption.currentValue)
        ?.name ?? modelOption.currentValue
    );
  }, [entry?.view.config, entry?.view.usage?.model]);

  const cycleMode = useCallback(() => {
    if (!sessionId || !modeOption || modeOption.options.length < 2) return;
    if (!connected || sessionState !== "running" || entry?.view.turnActive) {
      return;
    }
    const currentIndex = modeOption.options.findIndex(
      (choice) => choice.value === modeOption.currentValue,
    );
    const nextChoice =
      modeOption.options[(currentIndex + 1) % modeOption.options.length];
    if (nextChoice) {
      store.setConfigOption(sessionId, modeOption.id, nextChoice.value);
    }
  }, [connected, entry?.view.turnActive, modeOption, sessionId, sessionState, store]);

  const permissionsLabel = useMemo(() => {
    const permOption = entry?.view.config.find(
      (opt) => opt.id === "allow_all" || opt.category === "permissions",
    );
    if (!permOption) return null;
    const prefix = permOption.name || "Permissions";
    if (permOption.type === "boolean") {
      return `${prefix}: ${permOption.currentValue ? "On" : "Off"}`;
    }
    const choice =
      permOption.options.find((c) => c.value === permOption.currentValue)
        ?.name ?? permOption.currentValue;
    return `${prefix}: ${choice}`;
  }, [entry?.view.config]);

  const traceEnvelope = useMemo(
    () =>
      entry ? buildAgentSessionTraceEnvelope(entry.view.events) : null,
    [entry],
  );

  const rawDocument = useMemo(
    () => buildAgentSessionRawDocument(entry?.summary ?? null, entry?.view ?? null),
    [entry],
  );

  const canSendInline =
    connected &&
    sessionId !== null &&
    sessionState === "running" &&
    !entry?.view.turnActive;

  const handleInlineSend = () => {
    const text = inlinePrompt.trim();
    if (!text || !canSendInline || !sessionId) return;
    store.prompt(sessionId, text);
    setInlinePrompt("");
  };

  const summaryDetails: string[] = [];
  if (entry?.view.title) summaryDetails.push(entry.view.title);
  if (activeModeLabel) summaryDetails.push(`Mode: ${activeModeLabel}`);
  if (permissionsLabel) summaryDetails.push(permissionsLabel);
  summaryDetails.push(...localAgentUsageDetails(entry?.view ?? null));
  if (mcpServers.length > 0) {
    summaryDetails.push(
      mcpServers.length === 1
        ? "1 MCP server"
        : `${mcpServers.length} MCP servers`,
    );
  }
  if (entry?.summary?.cwd) {
    summaryDetails.push(
      isDefaultWorkingDirectoryForLocalAgent(
        entry.summary.cwd,
        snapshot.defaultWorkingDirectory,
        agent.cli,
      )
        ? "MCPJam workspace"
        : entry.summary.cwd,
    );
  } else if (agentDefaultWorkspace) {
    summaryDetails.push("MCPJam workspace");
  }

  return (
    <ComparePaneFrame role="region" aria-label={`${agent.label} session`}>
      <ComparePaneHeader
        label={agent.label}
        logoSrc={logoSrc}
        actions={
          <>
            <Badge
              variant={sessionState === "crashed" ? "destructive" : "outline"}
              className="gap-1 text-[10px]"
              data-testid={`${agent.testIdPrefix}-status-badge`}
            >
              {snapshot.status.kind === "connecting" ||
              sessionState === "starting" ||
              (turnActive && !awaitingApproval) ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : turnCompleted ? (
                <CircleCheck
                  className="size-3 text-success"
                  data-testid={`${agent.testIdPrefix}-complete-check`}
                  aria-hidden
                />
              ) : null}
              {statusLabel}
            </Badge>
            {!connected ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={handleConnect}
                disabled={snapshot.status.kind === "connecting"}
              >
                <Plug className="mr-1 size-3" aria-hidden />
                Connect
              </Button>
            ) : !sessionId ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void handleQuickStart()}
                disabled={starting || cliStatus?.installed === false}
              >
                <Play className="mr-1 size-3" aria-hidden />
                {starting ? "Starting…" : "Start"}
              </Button>
            ) : ended ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    store.reconnect(sessionId, {
                      mcpServers,
                      config: startConfigFor(agent, startChoices),
                    })
                  }
                >
                  <RotateCcw className="mr-1 size-3" aria-hidden />
                  Reconnect
                </Button>
                {sessionState === "crashed" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => void handleQuickStart()}
                    disabled={starting || cliStatus?.installed === false}
                  >
                    <Play className="mr-1 size-3" aria-hidden />
                    {starting ? "Starting…" : "New session"}
                  </Button>
                ) : null}
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => store.stop(sessionId)}
              >
                <Square className="mr-1 size-3" aria-hidden />
                Stop
              </Button>
            )}
            <LocalAgentSettings
              agent={agent}
              store={store}
              snapshot={snapshot}
              entry={entry}
              sessionId={sessionId}
              mcpServers={mcpServers}
              startChoices={startChoices}
              onStartChoiceChange={setStartChoice}
              onSessionStarted={setSessionId}
              onSelectSession={setSessionId}
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
            />
          </>
        }
      />

      <ComparePaneSummary
        modelName={activeModelLabel ?? agent.modelName}
        details={summaryDetails}
      />

      {controlledViewMode === undefined ? (
        <div className="flex shrink-0 items-center justify-center border-b border-border/60 px-2 py-1">
          <TraceViewModeTabs
            mode={viewMode}
            onModeChange={handleViewModeChange}
            showToolsTab={false}
            className="h-7"
          />
        </div>
      ) : null}

      {snapshot.status.kind === "closed" ? (
        <div
          role="alert"
          className="m-3 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1">{snapshot.status.message}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleConnect}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {startError || snapshot.notice ? (
        <div
          role="alert"
          className="m-3 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1">
            {startError ?? snapshot.notice}
          </span>
          {snapshot.notice ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => store.dismissNotice()}
            >
              Dismiss
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {viewMode === "timeline" ? (
          traceEnvelope ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
              <TraceViewer
                trace={traceEnvelope}
                forcedViewMode="timeline"
                hideToolbar
                fillContent
              />
            </div>
          ) : (
            <LiveTraceTimelineEmptyState testId={`${agent.testIdPrefix}-trace-empty`} />
          )
        ) : viewMode === "raw" ? (
          <div className="h-full overflow-auto p-3" data-testid={`${agent.testIdPrefix}-raw-view`}>
            <ScrollableJsonView value={rawDocument} />
          </div>
        ) : !connected ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <img
              src={logoSrc}
              alt=""
              className="size-8 object-contain"
              aria-hidden
            />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                Connect local {agent.label}
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                Connect to start a local{" "}
                <code className="font-mono">{agent.runsAs}</code> session on this
                machine.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleConnect}
              disabled={snapshot.status.kind === "connecting"}
            >
              {snapshot.status.kind === "connecting"
                ? "Connecting…"
                : "Connect to this machine"}
            </Button>
          </div>
        ) : !sessionId ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                Start a {agent.label} session
              </p>
              {cliStatus && !cliStatus.installed ? (
                <p className="max-w-xs text-xs text-destructive">
                  {agent.label} was not found on PATH. Install with{" "}
                  <code className="font-mono">{cliStatus.installHint}</code>.
                </p>
              ) : (
                <p className="max-w-xs text-xs text-muted-foreground">
                  Uses {agent.signIn} in the selected working folder.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleQuickStart()}
                disabled={starting || cliStatus?.installed === false}
              >
                {starting ? "Starting…" : "Start session"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSettingsOpen(true)}
              >
                Settings
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            <StickToBottom
              className="relative flex min-h-0 flex-1 flex-col"
              resize="smooth"
              initial="instant"
            >
              <div className="relative min-h-0 flex-1">
                <StickToBottom.Content
                  scrollClassName="absolute inset-0 overflow-y-auto"
                  className="px-3 py-3"
                >
                  <div className="space-y-3">
                    {entry?.view.plan?.length ? (
                      <LocalAgentPlanCard entries={entry.view.plan} />
                    ) : null}
                    <LocalAgentTranscript
                      agent={agent}
                      items={entry?.view.items ?? []}
                      turnActive={turnActive}
                      awaitingApproval={awaitingApproval}
                      toolsMetadata={toolsMetadata}
                      toolServerMap={toolServerMap}
                      onSendFollowUp={(text) => store.prompt(sessionId, text)}
                      onDecide={(requestId, outcome) =>
                        store.decide(sessionId, requestId, outcome)
                      }
                    />
                    <LocalAgentScrollAnchor
                      anchorKey={`${sessionId}:${entry?.view.items.filter((item) => item.kind === "user").length ?? 0}:${turnActive ? "1" : "0"}`}
                    />
                  </div>
                </StickToBottom.Content>
                <ScrollToBottomButton />
              </div>
            </StickToBottom>
            {!sharedComposer && !ended ? (
              <div className="shrink-0 space-y-2 border-t border-border/60 p-3">
                {inlinePrompt.startsWith("/") &&
                !inlinePrompt.includes(" ") &&
                (entry?.view.commands.length ?? 0) > 0 ? (
                  <div
                    role="listbox"
                    aria-label={`${agent.label} slash commands`}
                    data-testid={`${agent.testIdPrefix}-slash-menu`}
                    className="max-h-36 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground"
                  >
                    {(entry?.view.commands ?? [])
                      .filter((cmd) =>
                        cmd.name
                          .toLowerCase()
                          .startsWith(inlinePrompt.slice(1).toLowerCase()),
                      )
                      .slice(0, 8)
                      .map((cmd) => (
                        <button
                          key={cmd.name}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className="flex w-full items-start justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                          onClick={() => setInlinePrompt(`/${cmd.name} `)}
                        >
                          <span className="font-mono font-medium">
                            /{cmd.name}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {cmd.description}
                          </span>
                        </button>
                      ))}
                  </div>
                ) : null}
                <Textarea
                  value={inlinePrompt}
                  rows={2}
                  placeholder={
                    sessionState === "starting"
                      ? `Waiting for ${agent.label} to start…`
                      : `Ask ${agent.label} (type / for commands)`
                  }
                  aria-label={`Prompt for ${agent.label}`}
                  onChange={(event) => setInlinePrompt(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Tab" && event.shiftKey) {
                      event.preventDefault();
                      cycleMode();
                      return;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      handleInlineSend();
                    }
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate text-[11px] text-muted-foreground">
                    {activeModeLabel
                      ? `${activeModeLabel} · Shift+Tab to cycle`
                      : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {entry?.view.turnActive ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => store.cancel(sessionId)}
                      >
                        Cancel
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canSendInline || !inlinePrompt.trim()}
                      onClick={handleInlineSend}
                    >
                      Send
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </ComparePaneFrame>
  );
}
