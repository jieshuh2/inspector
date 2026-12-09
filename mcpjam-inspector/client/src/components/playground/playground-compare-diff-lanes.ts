import type { UIMessage } from "ai";
import type { MultiModelCardSummary } from "@/components/chat-v2/model-compare-card-header";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";
import { localAgentLogo } from "@/lib/agent-sessions/local-agents";
import type { TrajectoryLaneInput } from "@/lib/agent-sessions/trajectory-diff";
import type { ToolServerMap } from "@/lib/apis/mcp-tools-api";
import { getProviderLogo } from "@/lib/provider-registry";
import type { PlaygroundClientResolution } from "@/lib/playground-client-columns";
import { getScenarioHostLogo } from "@/lib/scenario-client-style";
import type { ModelDefinition } from "@/shared/types";

interface ModelCompareCardEntry {
  key: string;
  label: string;
  model: ModelDefinition;
}

function localAgentActiveModelSubtitle(
  local: LocalAgentComparisonController,
): string {
  const modelOption = local.entry?.view.config.find(
    (opt) =>
      opt.type === "select" &&
      (opt.id === "model" || opt.category === "model"),
  );
  if (modelOption && modelOption.type === "select") {
    return (
      modelOption.options.find((c) => c.value === modelOption.currentValue)
        ?.name ?? modelOption.currentValue
    );
  }
  return local.entry?.view.usage?.model ?? local.agent.modelName;
}

/**
 * Builds the ordered list of trajectory diff lanes for the active Playground
 * Compare session (multi-host + local ACP harnesses, or multi-model).
 */
export function buildCompareDiffLanes({
  isMultiHostMode,
  clientResolutions,
  localAgents,
  modelCompareCards,
  compareTranscripts,
  compareSummaries,
  clientTranscriptKey,
  themeMode,
  mcpServerNames,
  toolsMetadata,
  toolServerMap,
}: {
  isMultiHostMode: boolean;
  clientResolutions: readonly PlaygroundClientResolution[];
  localAgents: readonly LocalAgentComparisonController[];
  modelCompareCards: readonly ModelCompareCardEntry[];
  compareTranscripts: Readonly<Record<string, UIMessage[]>>;
  compareSummaries: Readonly<Record<string, MultiModelCardSummary>>;
  clientTranscriptKey: (id: string) => string;
  themeMode: "light" | "dark";
  mcpServerNames: readonly string[];
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
}): TrajectoryLaneInput[] {
  if (isMultiHostMode) {
    const hostedLanes: TrajectoryLaneInput[] = clientResolutions.map(
      (resolution) => {
        if (resolution.status !== "ready") {
          return {
            kind: "hosted",
            id: `host:${resolution.compareId}`,
            label: resolution.compareLabel,
            subtitle: "Unavailable",
            messages: [],
            summary: null,
            mcpServerNames,
            toolsMetadata,
            toolServerMap,
          };
        }
        const { column } = resolution;
        return {
          kind: "hosted",
          id: `host:${column.compareId}`,
          label: column.compareLabel,
          subtitle: column.compareSubLabel ?? column.model.name,
          logoSrc: getScenarioHostLogo(
            column.hostSnapshot.hostStyle,
            column.hostSnapshot.chatUiOverride,
            themeMode,
          ),
          messages: compareTranscripts[clientTranscriptKey(column.compareId)] ?? [],
          summary: compareSummaries[column.compareId] ?? null,
          mcpServerNames,
          toolsMetadata,
          toolServerMap,
        };
      },
    );

    const localLanes: TrajectoryLaneInput[] = localAgents.map((local) => ({
      kind: "local",
      id: local.agent.laneId,
      label: local.agent.label,
      subtitle: localAgentActiveModelSubtitle(local),
      logoSrc: localAgentLogo(local.agent, themeMode),
      view: local.entry?.view ?? null,
      ready: local.ready,
      busy: local.busy,
      mcpServerNames,
      toolsMetadata,
      toolServerMap,
    }));

    return [...hostedLanes, ...localLanes];
  }

  return modelCompareCards.map((entry) => ({
    kind: "hosted",
    id: `model:${entry.key}`,
    label: entry.label,
    subtitle: entry.model.name,
    logoSrc: getProviderLogo(entry.model.provider, themeMode) ?? undefined,
    messages: compareTranscripts[entry.key] ?? [],
    summary: compareSummaries[entry.key] ?? null,
    mcpServerNames,
    toolsMetadata,
    toolServerMap,
  }));
}
