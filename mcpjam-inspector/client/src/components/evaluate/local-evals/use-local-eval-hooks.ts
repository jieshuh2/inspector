/**
 * Focused React hooks encapsulating local ACP harness state, server resolution,
 * launch execution, and native run projections so existing large Evaluate files
 * stay concise and within repo-hygiene budgets.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HOSTED_MODE } from "@/lib/config";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import { useOptionalSharedAppState } from "@/state/app-state-context";
import { useProjectServers } from "@/hooks/useProjects";
import {
  buildAgentMcpServers,
  sanitizeAgentMcpServerName,
} from "@/lib/agent-sessions/agent-mcp-servers";
import { getEffectiveSuiteServers } from "@/components/evals/helpers";
import type {
  EvalCase,
  EvalServerAttachment,
  EvalSuite,
  EvalSuiteOverviewEntry,
} from "@/components/evals/types";
import type { AgentCliId, AgentMcpServer } from "@/shared/agent-session-protocol.js";
import { convertEvalCasesToLocal } from "./convert-eval-suite";
import {
  deleteLocalEvalRun,
  fetchLocalEvalHosts,
  fetchLocalEvalRuns,
  startLocalEvalRun,
  stopLocalEvalRun,
  type LocalEvalPermissionPolicy,
  type LocalEvalRunSummary,
} from "./local-evals-api";
import { projectLocalRuns, type ProjectedLocalRun } from "./local-run-projection";
import {
  harnessDisplayName,
  harnessLogoName,
  loadSuiteLocalHarnessPrefs,
  saveSuiteLocalHarnessPrefs,
  toLocalAgentEntries,
} from "./suite-local-harness-prefs";
import type {
  ActiveLocalRunNotice,
  CustomLocalHttpServer,
} from "./SuiteRunLocalOptions";

const loadLocalHosts = (_key: string, signal: AbortSignal) =>
  fetchLocalEvalHosts(signal);

const loadAllLocalRuns = (_key: string, signal: AbortSignal) =>
  fetchLocalEvalRuns(signal);

const loadSuiteLocalRuns = (key: string, signal: AbortSignal) =>
  fetchLocalEvalRuns(signal, key.split(":")[2] || undefined);

const hasActiveLocalRun = (runs: LocalEvalRunSummary[]) =>
  runs.some((run) => run.status === "running");

export function useOverviewLocalRuns(
  suiteOverview: readonly EvalSuiteOverviewEntry[] | undefined,
): {
  projectedLocalRuns: ProjectedLocalRun[];
  deleteLocalRun: (runId: string) => Promise<void>;
} {
  const [nonce, setNonce] = useState(0);
  const query = useG2OQuery(
    HOSTED_MODE ? null : `overview-local-runs:${nonce}`,
    loadAllLocalRuns,
    hasActiveLocalRun,
  );
  const suiteNameById = useMemo(
    () =>
      new Map<string, string>(
        (suiteOverview ?? []).map((entry) => [entry.suite._id, entry.suite.name]),
      ),
    [suiteOverview],
  );
  const displayServerBySanitized = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of suiteOverview ?? []) {
      for (const name of getEffectiveSuiteServers(entry.suite)) {
        map.set(sanitizeAgentMcpServerName(name), name);
      }
    }
    return map;
  }, [suiteOverview]);
  const projectedLocalRuns = useMemo(() => {
    const raw = query.data ?? [];
    if (raw.length === 0) return [];
    const scoped =
      suiteOverview != null
        ? raw.filter((run) => suiteNameById.has(run.suiteId))
        : raw;
    const normalized = scoped.map((run) => ({
      ...run,
      serverNames: run.serverNames.map(
        (name) => displayServerBySanitized.get(name) ?? name,
      ),
    }));
    return projectLocalRuns(normalized, suiteNameById);
  }, [query.data, suiteOverview, suiteNameById, displayServerBySanitized]);

  const deleteLocalRun = async (runId: string) => {
    try {
      await deleteLocalEvalRun(runId);
      setNonce((n) => n + 1);
      toast.success("Local run deleted");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to delete local run",
      );
    }
  };

  return { projectedLocalRuns, deleteLocalRun };
}

export type SuiteLocalOverviewMeta = {
  clients: string[];
  hostStyles: Map<string, string | null | undefined>;
  models: string[];
  localOnly: boolean;
  latestAt: number;
};

export function useSuitesLocalSummary(): ReadonlyMap<
  string,
  SuiteLocalOverviewMeta
> {
  const query = useG2OQuery(
    HOSTED_MODE ? null : "suites-overview:local-eval-runs",
    loadAllLocalRuns,
    hasActiveLocalRun,
  );
  return useMemo(() => {
    const bySuite = new Map<string, SuiteLocalOverviewMeta>();
    if (HOSTED_MODE) return bySuite;
    const ensure = (suiteId: string): SuiteLocalOverviewMeta => {
      let entry = bySuite.get(suiteId);
      if (!entry) {
        entry = {
          clients: [],
          hostStyles: new Map(),
          models: [],
          localOnly: false,
          latestAt: 0,
        };
        bySuite.set(suiteId, entry);
      }
      return entry;
    };
    const addClient = (meta: SuiteLocalOverviewMeta, harnessId: string) => {
      const name = harnessDisplayName(harnessId);
      if (!meta.clients.includes(name)) meta.clients.push(name);
      if (!meta.hostStyles.has(name)) {
        meta.hostStyles.set(name, harnessLogoName(harnessId) ?? harnessId);
      }
    };
    for (const run of query.data ?? []) {
      const meta = ensure(run.suiteId);
      meta.latestAt = Math.max(meta.latestAt, run.createdAt);
      for (const h of run.harnesses) addClient(meta, h);
      for (const s of run.summaries) {
        const model = s.model?.trim();
        if (model && !meta.models.includes(model)) meta.models.push(model);
      }
    }
    return bySuite;
  }, [query.data]);
}

export function useSuiteLocalRuns(suiteId: string, suiteName: string) {
  const [nonce, setNonce] = useState(0);
  const query = useG2OQuery(
    HOSTED_MODE ? null : `suite-local:runs:${suiteId}:${nonce}`,
    loadSuiteLocalRuns,
    hasActiveLocalRun,
  );
  const localRuns = useMemo(() => query.data ?? [], [query.data]);
  const projectedLocalRuns = useMemo(
    () => projectLocalRuns(localRuns, new Map([[suiteId, suiteName]])),
    [localRuns, suiteId, suiteName],
  );
  const savedPrefs = HOSTED_MODE ? null : loadSuiteLocalHarnessPrefs(suiteId);
  const hasSavedLocalHarnesses = (savedPrefs?.harnesses.length ?? 0) > 0;

  const mergeHeaderPills = (base: {
    models: (string | null)[];
    clients: string[];
  }) => {
    const localClients = [
      ...new Set([
        ...(savedPrefs?.harnesses ?? []).map((id) => harnessDisplayName(id)),
        ...localRuns.flatMap((r) =>
          r.harnesses.map((id) => harnessDisplayName(id)),
        ),
      ]),
    ];
    const localModels = [
      ...new Set([
        ...Object.values(savedPrefs?.modelOverrides ?? {}).filter(
          (m): m is string => Boolean(m?.trim()),
        ),
        ...localRuns.flatMap((r) =>
          r.summaries.map((s) => s.model).filter((m): m is string => Boolean(m)),
        ),
      ]),
    ];
    return {
      models: [...new Set([...localModels, ...base.models])],
      clients: [...new Set([...localClients, ...base.clients])],
    };
  };

  const deleteLocalRun = async (runId: string) => {
    try {
      await deleteLocalEvalRun(runId);
      setNonce((n) => n + 1);
      toast.success("Local run deleted");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to delete local run",
      );
    }
  };

  return {
    localRuns,
    projectedLocalRuns,
    hasSavedLocalHarnesses,
    mergeHeaderPills,
    refreshLocalRuns: () => setNonce((n) => n + 1),
    deleteLocalRun,
  };
}

export function useSuiteSettingsLocalAgents(suiteId: string) {
  const savedPrefs = HOSTED_MODE ? null : loadSuiteLocalHarnessPrefs(suiteId);
  const [localHarnesses, setLocalHarnesses] = useState<AgentCliId[]>(
    () => savedPrefs?.harnesses ?? [],
  );
  const [localModelOverrides, setLocalModelOverrides] = useState<
    Partial<Record<AgentCliId, string>>
  >(() => savedPrefs?.modelOverrides ?? {});
  const [localOnly, setLocalOnlyState] = useState<boolean>(
    () => Boolean(savedPrefs?.localOnly && (savedPrefs?.harnesses.length ?? 0) > 0),
  );
  const harnessesRef = useRef<AgentCliId[]>(localHarnesses);
  harnessesRef.current = localHarnesses;
  const overridesRef = useRef<Partial<Record<AgentCliId, string>>>(localModelOverrides);
  overridesRef.current = localModelOverrides;
  const hostsQuery = useG2OQuery(
    HOSTED_MODE ? null : "suite-settings:local-eval-hosts",
    loadLocalHosts,
  );

  const persist = (
    nextHarnesses: AgentCliId[],
    nextOverrides: Partial<Record<AgentCliId, string>>,
    nextLocalOnly: boolean,
  ) => {
    const cleaned: Partial<Record<AgentCliId, string>> = {};
    for (const id of nextHarnesses) {
      const value = nextOverrides[id]?.trim();
      if (value) cleaned[id] = value;
    }
    saveSuiteLocalHarnessPrefs(suiteId, {
      harnesses: nextHarnesses,
      modelOverrides: Object.keys(cleaned).length > 0 ? cleaned : undefined,
      localOnly: nextLocalOnly && nextHarnesses.length > 0 ? true : undefined,
    });
  };

  const setLocalOnly = (nextLocalOnly: boolean) => {
    const currentHarnesses = harnessesRef.current;
    const effective = nextLocalOnly && currentHarnesses.length > 0;
    setLocalOnlyState(effective);
    persist(currentHarnesses, overridesRef.current, effective);
  };

  const localAgents = HOSTED_MODE
    ? undefined
    : toLocalAgentEntries(
        hostsQuery.data ?? [],
        localHarnesses,
        (id, selected) => {
          const prev = harnessesRef.current;
          const next = selected
            ? prev.includes(id)
              ? prev
              : [...prev, id]
            : prev.filter((item) => item !== id);
          const nextLocalOnly = next.length > 0 ? localOnly : false;
          harnessesRef.current = next;
          setLocalHarnesses(next);
          setLocalOnlyState(nextLocalOnly);
          persist(next, overridesRef.current, nextLocalOnly);
        },
      );

  const onLocalModelOverrideChange = (agentId: string, model: string) => {
    const nextOverrides = {
      ...overridesRef.current,
      [agentId as AgentCliId]: model,
    };
    overridesRef.current = nextOverrides;
    setLocalModelOverrides(nextOverrides);
    persist(harnessesRef.current, nextOverrides, localOnly);
  };

  return {
    matrixProps: { localAgents, localModelOverrides, onLocalModelOverrideChange },
    localOnly,
    setLocalOnly,
    hasSelectedLocal: () => harnessesRef.current.length > 0,
  };
}

export function useSuiteRunMatrixLocal(args: {
  suite: EvalSuite;
  cases: readonly EvalCase[];
  projectId: string;
  isAuthenticated: boolean;
  pickedGroup: string | null;
  groups: readonly EvalServerAttachment[];
  onLocalRunStarted?: (runId: string) => void;
}) {
  const {
    suite,
    cases,
    projectId,
    isAuthenticated,
    pickedGroup,
    groups,
    onLocalRunStarted,
  } = args;
  const savedLocalPrefs = HOSTED_MODE
    ? null
    : loadSuiteLocalHarnessPrefs(suite._id);
  const [selectedLocalHarnesses, setSelectedLocalHarnesses] = useState<
    AgentCliId[]
  >(() => savedLocalPrefs?.harnesses ?? []);
  const [localModelOverrides, setLocalModelOverrides] = useState<
    Partial<Record<AgentCliId, string>>
  >(() => savedLocalPrefs?.modelOverrides ?? {});
  const [permissionPolicy, setPermissionPolicy] =
    useState<LocalEvalPermissionPolicy>("approve");
  const [customServers, setCustomServers] = useState<CustomLocalHttpServer[]>(
    [],
  );
  const [selectedServers, setSelectedServers] = useState<string[] | null>(null);

  const appState = useOptionalSharedAppState();
  const serversMap = appState?.servers ?? {};
  const { servers: projectCatalogServers = [] } = useProjectServers({
    isAuthenticated,
    projectId,
  });

  const localServerEntries = (() => {
    const byName = new Map<
      string,
      { name: string; serverId?: string; agentServer: AgentMcpServer }
    >();
    const liveConnectedNames = Object.values(serversMap)
      .filter((server) => server.connectionStatus === "connected")
      .map((server) => server.name);
    const liveAgentServers = buildAgentMcpServers(
      liveConnectedNames,
      serversMap,
    );
    for (let i = 0; i < liveConnectedNames.length; i += 1) {
      const displayName = liveConnectedNames[i];
      const agentServer = liveAgentServers[i];
      if (agentServer) {
        byName.set(displayName.toLowerCase(), {
          name: displayName,
          agentServer,
        });
      }
    }
    for (const remote of projectCatalogServers) {
      const key = remote.name.toLowerCase();
      const existing = byName.get(key);
      if (existing) {
        existing.serverId = remote._id;
        continue;
      }
      if (remote.transportType === "http" && remote.url?.trim()) {
        byName.set(key, {
          name: remote.name,
          serverId: remote._id,
          agentServer: {
            name: sanitizeAgentMcpServerName(remote.name),
            type: "http",
            url: remote.url.trim(),
            headers: Object.entries(remote.headers ?? {}).map(
              ([name, value]) => ({ name, value }),
            ),
          },
        });
      } else if (remote.transportType === "stdio" && remote.command?.trim()) {
        byName.set(key, {
          name: remote.name,
          serverId: remote._id,
          agentServer: {
            name: sanitizeAgentMcpServerName(remote.name),
            type: "stdio",
            command: remote.command.trim(),
            args: remote.args ?? [],
            env: Object.entries(remote.env ?? {}).map(([name, value]) => ({
              name,
              value,
            })),
          },
        });
      }
    }
    return [...byName.values()];
  })();

  const connectedServerNames = localServerEntries.map((entry) => entry.name);
  const suiteServerRefSet = new Set(
    [
      ...getEffectiveSuiteServers(suite),
      ...(suite.serverAttachment?.serverIds ?? []),
      ...(suite.serverAttachment?.resolvedServerNames ?? []),
      ...(groups.find((row) => row._id === pickedGroup)?.serverIds ?? []),
      ...(groups.find((row) => row._id === pickedGroup)?.resolvedServerNames ??
        []),
    ].map((ref) => ref.toLowerCase()),
  );
  const defaultServers = localServerEntries
    .filter(
      (entry) =>
        suiteServerRefSet.has(entry.name.toLowerCase()) ||
        (entry.serverId != null &&
          suiteServerRefSet.has(entry.serverId.toLowerCase())),
    )
    .map((entry) => entry.name);
  const effectiveServers =
    selectedServers ??
    (defaultServers.length > 0 ? defaultServers : connectedServerNames);

  const [activeRefreshNonce, setActiveRefreshNonce] = useState(0);
  const [stoppingActiveRun, setStoppingActiveRun] = useState(false);
  const activeRunsQuery = useG2OQuery(
    HOSTED_MODE ? null : `suite-run-matrix:active-local-runs:${activeRefreshNonce}`,
    loadAllLocalRuns,
    hasActiveLocalRun,
  );
  const runningLocal = (activeRunsQuery.data ?? []).find(
    (run) => run.status === "running",
  );
  const activeRun: ActiveLocalRunNotice | null = runningLocal
    ? {
        id: runningLocal.id,
        suiteName: runningLocal.suiteName,
        clientLabel: runningLocal.harnesses
          .map((id) => harnessDisplayName(id))
          .join(", "),
        phase: runningLocal.phase,
      }
    : null;

  const hostsQuery = useG2OQuery(
    HOSTED_MODE ? null : "suite-run-matrix:local-eval-hosts",
    loadLocalHosts,
  );
  const localAgents = HOSTED_MODE
    ? undefined
    : toLocalAgentEntries(
        hostsQuery.data ?? [],
        selectedLocalHarnesses,
        (id, selected) => {
          setSelectedLocalHarnesses((prev) =>
            selected
              ? prev.includes(id)
                ? prev
                : [...prev, id]
              : prev.filter((item) => item !== id),
          );
        },
      );

  const hasLocalSelection = !HOSTED_MODE && selectedLocalHarnesses.length > 0;
  const localOnlySaved =
    !HOSTED_MODE &&
    (savedLocalPrefs?.harnesses.length ?? 0) > 0 &&
    (savedLocalPrefs?.localOnly === true ||
      (!suite.environmentIds?.length && !suite.hostAttachments?.length));
  const runnableCases = hasLocalSelection
    ? convertEvalCasesToLocal(cases).runnable
    : [];

  const launchLocalRuns = async (
    iterationOverride: number,
    localOnly?: boolean,
  ) => {
    const cleanedOverrides: Partial<Record<AgentCliId, string>> = {};
    for (const id of selectedLocalHarnesses) {
      const value = localModelOverrides[id]?.trim();
      if (value) cleanedOverrides[id] = value;
    }
    saveSuiteLocalHarnessPrefs(suite._id, {
      harnesses: selectedLocalHarnesses,
      modelOverrides:
        Object.keys(cleanedOverrides).length > 0 ? cleanedOverrides : undefined,
      localOnly: localOnly ? true : undefined,
    });
    const customEntries: AgentMcpServer[] = customServers.map((entry) => ({
      name: entry.name,
      type: "http",
      url: entry.url,
      headers: [],
    }));
    const selectedEntries = localServerEntries.filter((entry) =>
      effectiveServers.includes(entry.name),
    );
    const mcpServers = [
      ...selectedEntries.map((entry) => entry.agentServer),
      ...customEntries,
    ];
    const displayServerNames = [
      ...selectedEntries.map((entry) => entry.name),
      ...customEntries.map((entry) => entry.name),
    ];
    const runId = await startLocalEvalRun({
      suiteId: suite._id,
      inlineSuite: {
        id: suite._id,
        name: suite.name,
        cases: runnableCases,
      },
      harnesses: selectedLocalHarnesses,
      mcpServers,
      serverNames: displayServerNames,
      trials: Math.min(Math.max(iterationOverride || 1, 1), 5),
      permissionPolicy,
      modelOverrides:
        Object.keys(cleanedOverrides).length > 0 ? cleanedOverrides : undefined,
    });
    onLocalRunStarted?.(runId);
  };

  return {
    localAgents,
    selectedLocalHarnesses,
    localModelOverrides,
    onLocalModelOverrideChange: (agentId: string, model: string) =>
      setLocalModelOverrides((prev) => ({
        ...prev,
        [agentId as AgentCliId]: model,
      })),
    hasLocalSelection,
    localOnlySaved,
    runnableCasesCount: runnableCases.length,
    launchLocalRuns,
    optionsProps: {
      connectedServerNames,
      selectedServerNames: effectiveServers,
      onToggleServer: (name: string) => {
        setSelectedServers(
          effectiveServers.includes(name)
            ? effectiveServers.filter((item) => item !== name)
            : [...effectiveServers, name],
        );
      },
      customServers,
      onAddCustomServer: (entry: CustomLocalHttpServer) =>
        setCustomServers((prev) =>
          prev.some((item) => item.url === entry.url) ? prev : [...prev, entry],
        ),
      onRemoveCustomServer: (url: string) =>
        setCustomServers((prev) => prev.filter((item) => item.url !== url)),
      permissionPolicy,
      onPermissionPolicyChange: setPermissionPolicy,
      activeRun,
      stoppingActiveRun,
      onStopActiveRun: activeRun
        ? () => {
            setStoppingActiveRun(true);
            void stopLocalEvalRun(activeRun.id)
              .then(() => {
                setActiveRefreshNonce((n) => n + 1);
                toast.success("Stopped active local run");
              })
              .catch((err) => {
                toast.error(
                  err instanceof Error ? err.message : "Failed to stop active run",
                );
              })
              .finally(() => setStoppingActiveRun(false));
          }
        : undefined,
    },
  };
}
