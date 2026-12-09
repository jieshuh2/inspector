/**
 * ACP → Inspector trace events.
 *
 * Folds the ACP updates an agent sends (`session/update` notifications,
 * `session/request_permission` requests and the `session/prompt` stop
 * reason) into the one event schema in `shared/agent-session-trace.ts`.
 * Pure functions: no I/O, no state, so every agent goes through exactly the
 * same mapping.
 *
 * Session settings (config options and modes), slash commands, usage and
 * the session title are normalized too: Claude Code drives its model,
 * effort and permission mode through them. Updates that carry nothing the
 * Inspector shows normalize to `null` and are dropped. Mode updates are
 * stateful (they patch the current settings), so `acp-client.ts` handles
 * them through `applyModeToConfig`.
 */
import type {
  ContentBlock,
  PromptResponse,
  RequestPermissionRequest,
  SessionConfigOption,
  SessionModeState,
  SessionUpdate,
  ToolCallContent,
} from "@agentclientprotocol/sdk";
import { parseAgentImage } from "../../../shared/agent-session-image.js";
import { toolImages } from "./trace-images.js";
import type {
  AgentActivityKind,
  AgentConfigOption,
  AgentToolDiff,
  AgentTraceEventBody,
} from "../../../shared/agent-session-trace.js";

/** Largest serialized tool input/output kept per event. */
export const MAX_RAW_JSON_CHARS = 32_000;
/** Largest tool output text kept per event. */
export const MAX_TOOL_TEXT_CHARS = 64_000;
/** Largest side of one file diff kept per event. */
export const MAX_DIFF_SIDE_CHARS = 64_000;
/** Most diffs kept per tool call update. */
export const MAX_DIFFS_PER_UPDATE = 16;

/**
 * Vendor JSON, bounded. Anything larger than the cap, or not serializable,
 * becomes a truncated string preview so one huge tool result cannot bloat
 * the store or the socket.
 */
export function boundJson(value: unknown): unknown {
  if (value === undefined) return undefined;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    return {
      unserializable: error instanceof Error ? error.message : String(error),
    };
  }
  if (serialized === undefined) return undefined;
  if (serialized.length <= MAX_RAW_JSON_CHARS) return value;
  return {
    truncated: true,
    preview: serialized.slice(0, MAX_RAW_JSON_CHARS),
  };
}

function bound(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** Text of a content block, plus its type when it is not text. */
function contentText(block: ContentBlock): {
  text: string;
  contentType?: string;
} {
  switch (block.type) {
    case "text":
      return { text: block.text };
    case "resource_link":
      return { text: block.uri, contentType: block.type };
    case "resource":
      return {
        text: "text" in block.resource ? block.resource.text : block.resource.uri,
        contentType: block.type,
      };
    case "image":
    case "audio":
      return { text: "", contentType: block.type };
  }
}

/** Readable text of a tool call's content: text blocks and diff paths. */
function toolContentText(
  content: readonly ToolCallContent[] | null | undefined,
): string | undefined {
  if (!content?.length) return undefined;
  const parts = content.map((item) => {
    switch (item.type) {
      case "content":
        return contentText(item.content).text;
      case "diff":
        // Diffs travel structured, in `diffs`.
        return "";
      case "terminal":
        return `terminal: ${item.terminalId}`;
    }
  });
  const text = parts.filter(Boolean).join("\n");
  return text ? bound(text, MAX_TOOL_TEXT_CHARS) : undefined;
}

/** Legacy ACP model catalog reported in `session/new` by older agents. */
export interface LegacyModelState {
  currentModelId: string;
  availableModels: ReadonlyArray<{
    modelId: string;
    name: string;
    description?: string | null;
  }>;
}

const COPILOT_ACTIVITY_TYPE: Record<string, AgentActivityKind> = {
  "assistant.turn_start": "turn_start",
  "assistant.idle": "assistant_idle",
  "session.idle": "session_idle",
};

/**
 * Normalize Copilot CLI's ACP extension notification
 * (`github.com/copilot/sessionEvent`) into a trace `activity` event.
 */
export function normalizeCopilotSessionEvent(params: {
  type?: unknown;
  data?: unknown;
  agentId?: unknown;
}): AgentTraceEventBody | null {
  if (typeof params.type !== "string") return null;
  const kind = COPILOT_ACTIVITY_TYPE[params.type];
  if (!kind) return null;
  const data =
    params.data && typeof params.data === "object"
      ? (params.data as Record<string, unknown>)
      : undefined;
  const aborted = typeof data?.aborted === "boolean" ? data.aborted : undefined;
  const agentId =
    typeof params.agentId === "string" && params.agentId.length > 0
      ? params.agentId
      : undefined;
  return {
    type: "activity",
    kind,
    ...(aborted !== undefined ? { aborted } : {}),
    ...(agentId ? { agentId } : {}),
  };
}

/**
 * Agents that report legacy `models` in `session/new` without a `model` config
 * option get a synthetic select option so the UI has one model control.
 */
export function withModelOption(
  options: AgentConfigOption[],
  models: LegacyModelState | null | undefined,
): AgentConfigOption[] {
  if (
    !models?.availableModels.length ||
    options.some((option) => option.id === "model" || option.category === "model")
  ) {
    return options;
  }
  return [
    {
      type: "select",
      id: "model",
      name: "Model",
      category: "model",
      currentValue: models.currentModelId,
      options: models.availableModels.map(({ modelId, name, description }) => ({
        value: modelId,
        name,
        ...(description ? { description } : {}),
      })),
    },
    ...options,
  ];
}

/** The file changes in a tool call's content, each side bounded. */
function toolDiffs(
  content: readonly ToolCallContent[] | null | undefined,
): AgentToolDiff[] | undefined {
  const diffs: AgentToolDiff[] = [];
  for (const item of content ?? []) {
    if (item.type !== "diff" || diffs.length >= MAX_DIFFS_PER_UPDATE) continue;
    const oldText = item.oldText ?? null;
    const truncated =
      item.newText.length > MAX_DIFF_SIDE_CHARS ||
      (oldText?.length ?? 0) > MAX_DIFF_SIDE_CHARS;
    diffs.push({
      path: item.path,
      oldText: oldText === null ? null : oldText.slice(0, MAX_DIFF_SIDE_CHARS),
      newText: item.newText.slice(0, MAX_DIFF_SIDE_CHARS),
      ...(truncated ? { truncated } : {}),
    });
  }
  return diffs.length ? diffs : undefined;
}

/**
 * The agent's own name for a tool, from vendor metadata. Claude Code's
 * adapter sends `_meta.claudeCode.toolName` (`Bash`, `Edit`, `Read`, ...).
 */
export function vendorToolName(meta: unknown): string | undefined {
  if (!meta || typeof meta !== "object") return undefined;
  const claudeCode = (meta as Record<string, unknown>).claudeCode;
  if (!claudeCode || typeof claudeCode !== "object") return undefined;
  const name = (claudeCode as Record<string, unknown>).toolName;
  return typeof name === "string" && name ? name : undefined;
}

/** ACP config options in the trace's shape: grouped values flattened. */
export function normalizeConfigOptions(
  options: readonly SessionConfigOption[],
): AgentConfigOption[] {
  return options.map((option): AgentConfigOption => {
    const common = {
      id: option.id,
      name: option.name,
      ...(option.description ? { description: option.description } : {}),
      ...(option.category ? { category: option.category } : {}),
    };
    if (option.type === "boolean") {
      return { ...common, type: "boolean", currentValue: option.currentValue };
    }
    const values = option.options.flatMap((entry) =>
      "group" in entry ? entry.options : [entry],
    );
    return {
      ...common,
      type: "select",
      currentValue: option.currentValue,
      options: values.map(({ value, name, description }) => ({
        value,
        name,
        ...(description ? { description } : {}),
      })),
    };
  });
}

/** Id of the synthetic mode option built from legacy session modes. */
export const MODE_OPTION_ID = "mode";

/**
 * Agents that report legacy session modes but no `mode` config option get a
 * synthetic one, so the client has a single way to show and change them.
 */
export function withModeOption(
  options: AgentConfigOption[],
  modes: SessionModeState | null | undefined,
): AgentConfigOption[] {
  if (!modes || options.some((option) => option.category === "mode")) {
    return options;
  }
  return [
    ...options,
    {
      type: "select",
      id: MODE_OPTION_ID,
      name: "Mode",
      category: "mode",
      currentValue: modes.currentModeId,
      options: modes.availableModes.map(({ id, name, description }) => ({
        value: id,
        name,
        ...(description ? { description } : {}),
      })),
    },
  ];
}

/** The settings after a `current_mode_update`, or null if nothing changed. */
export function applyModeToConfig(
  options: readonly AgentConfigOption[],
  modeId: string,
): AgentConfigOption[] | null {
  let changed = false;
  const next = options.map((option) => {
    if (
      option.category !== "mode" ||
      option.type !== "select" ||
      option.currentValue === modeId
    ) {
      return option;
    }
    changed = true;
    return { ...option, currentValue: modeId };
  });
  return changed ? next : null;
}

function vendorString(
  meta: { [key: string]: unknown } | null | undefined,
  key: string,
): string | undefined {
  const value = meta?.[key];
  return typeof value === "string" && value ? value : undefined;
}

type RateLimit = NonNullable<
  Extract<AgentTraceEventBody, { type: "usage" }>["rateLimit"]
>;

/**
 * Claude Code's `_claude/rateLimit` in a usage update: the account's usage
 * windows and whether overage is in play. Null when it sent none.
 */
export function normalizeRateLimit(
  meta: { [key: string]: unknown } | null | undefined,
): RateLimit | null {
  const report = meta?.["_claude/rateLimit"];
  if (!report || typeof report !== "object") return null;
  const source = report as Record<string, unknown>;
  const windows: RateLimit["windows"] = [];
  const unified = source.unifiedWindows;
  if (unified && typeof unified === "object") {
    for (const [name, entry] of Object.entries(unified)) {
      const window = (entry ?? {}) as Record<string, unknown>;
      if (typeof window.utilization !== "number" || window.utilization < 0) continue;
      windows.push({
        name,
        utilization: window.utilization,
        ...(typeof window.resetsAt === "number" ? { resetsAt: window.resetsAt } : {}),
        ...(typeof window.status === "string" ? { status: window.status } : {}),
      });
    }
  }
  const overage = {
    ...(typeof source.overageStatus === "string" ? { status: source.overageStatus } : {}),
    ...(typeof source.isUsingOverage === "boolean" ? { active: source.isUsingOverage } : {}),
    ...(typeof source.overageDisabledReason === "string"
      ? { disabledReason: source.overageDisabledReason }
      : {}),
  };
  return {
    ...(typeof source.status === "string" ? { status: source.status } : {}),
    windows: windows.slice(0, 8),
    ...(Object.keys(overage).length ? { overage } : {}),
    raw: boundJson(report),
  };
}

const TOKEN_FIELDS = [
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "thoughtTokens",
  "cachedReadTokens",
  "cachedWriteTokens",
] as const;

type TokenCounts = Partial<Record<(typeof TOKEN_FIELDS)[number], number>>;

function pickCounts(
  source: unknown,
  aliases: Record<string, (typeof TOKEN_FIELDS)[number]> = {},
): TokenCounts {
  const counts: TokenCounts = {};
  if (!source || typeof source !== "object") return counts;
  for (const [key, value] of Object.entries(source)) {
    const field =
      aliases[key] ?? (TOKEN_FIELDS as readonly string[]).find((f) => f === key);
    if (field && typeof value === "number" && Number.isFinite(value) && value >= 0) {
      counts[field as (typeof TOKEN_FIELDS)[number]] = value;
    }
  }
  return counts;
}

/** Claude Code's per-model counts name two fields differently from ACP's. */
const MODEL_COUNT_ALIASES = {
  cachedInputTokens: "cachedReadTokens",
  reasoningOutputTokens: "thoughtTokens",
} as const;

/**
 * The tokens a finished prompt turn used, from the response's ACP `usage`
 * and, when the agent sends one, its per-model `_meta.quota.model_usage`.
 * Null when the agent reported neither.
 */
export function normalizeTurnUsage(
  response: Pick<PromptResponse, "usage" | "_meta">,
): Extract<AgentTraceEventBody, { type: "turn_usage" }> | null {
  const quota = (
    response._meta as { quota?: { model_usage?: unknown } } | null | undefined
  )?.quota;
  const totals = pickCounts(response.usage);
  const modelUsage = Array.isArray(quota?.model_usage) ? quota.model_usage : [];
  const models = modelUsage.flatMap((entry: unknown) => {
    const { model, token_count: tokens } = (entry ?? {}) as {
      model?: unknown;
      token_count?: unknown;
    };
    return typeof model === "string"
      ? [{ model, ...pickCounts(tokens, MODEL_COUNT_ALIASES) }]
      : [];
  });
  if (Object.keys(totals).length === 0 && models.length === 0) return null;
  const raw = boundJson({ usage: response.usage, _meta: response._meta });
  return {
    type: "turn_usage",
    ...totals,
    ...(models.length ? { models: models.slice(0, 16) } : {}),
    ...(raw !== undefined ? { raw } : {}),
  };
}

export function normalizeSessionUpdate(
  update: SessionUpdate,
): AgentTraceEventBody | null {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const { text, contentType } = contentText(update.content);
      const image =
        update.content.type === "image"
          ? parseAgentImage(update.content.data, update.content.mimeType)
          : null;
      return {
        type: "agent_message_chunk",
        text,
        ...(image ? { images: [image] } : {}),
        ...(contentType ? { contentType } : {}),
        ...(update.messageId ? { messageId: update.messageId } : {}),
      };
    }
    case "agent_thought_chunk":
      return {
        type: "agent_thought_chunk",
        text: contentText(update.content).text,
      };
    case "tool_call": {
      const { images, output } = toolImages(update.content, update.rawOutput);
      const text = toolContentText(update.content);
      const diffs = toolDiffs(update.content);
      const toolName = vendorToolName(update._meta);
      return {
        type: "tool_call",
        toolCallId: update.toolCallId,
        ...(text ? { text } : {}),
        ...(images.length ? { images } : {}),
        ...(update.rawOutput !== undefined
          ? { rawOutput: boundJson(output) }
          : {}),
        title: update.title,
        ...(update.kind ? { kind: update.kind } : {}),
        ...(update.status ? { status: update.status } : {}),
        ...(update.locations?.length
          ? { locations: update.locations.map((location) => location.path) }
          : {}),
        ...(update.rawInput !== undefined
          ? { rawInput: boundJson(update.rawInput) }
          : {}),
        ...(toolName ? { toolName } : {}),
        ...(diffs?.length ? { diffs } : {}),
      };
    }
    case "tool_call_update": {
      const { images, output } = toolImages(update.content, update.rawOutput);
      const text = toolContentText(update.content);
      const diffs = toolDiffs(update.content);
      const toolName = vendorToolName(update._meta);
      return {
        type: "tool_call_update",
        toolCallId: update.toolCallId,
        ...(update.title ? { title: update.title } : {}),
        ...(update.status ? { status: update.status } : {}),
        ...(text ? { text } : {}),
        ...(images.length ? { images } : {}),
        ...(update.rawOutput !== undefined
          ? { rawOutput: boundJson(output) }
          : {}),
        ...(update.rawInput !== undefined
          ? { rawInput: boundJson(update.rawInput) }
          : {}),
        ...(update.locations?.length
          ? { locations: update.locations.map((location) => location.path) }
          : {}),
        ...(toolName ? { toolName } : {}),
        ...(diffs ? { diffs } : {}),
      };
    }
    case "config_option_update":
      return {
        type: "session_config",
        options: normalizeConfigOptions(update.configOptions),
      };
    case "available_commands_update":
      return {
        type: "available_commands",
        commands: update.availableCommands.map(
          ({ name, description, input }) => ({
            name,
            description,
            ...(input?.hint ? { hint: input.hint } : {}),
          }),
        ),
      };
    case "usage_update": {
      const model = vendorString(update._meta, "_claude/model");
      const rateLimit = normalizeRateLimit(update._meta);
      return {
        type: "usage",
        used: update.used,
        size: update.size,
        ...(model ? { model } : {}),
        ...(rateLimit ? { rateLimit } : {}),
        ...(update.cost
          ? {
              cost: {
                amount: update.cost.amount,
                currency: update.cost.currency,
              },
            }
          : {}),
      };
    }
    case "session_info_update":
      return update.title
        ? { type: "session_info", title: bound(update.title, 512) }
        : null;
    case "plan":
      return {
        type: "plan",
        entries: update.entries.map(({ content, priority, status }) => ({
          content,
          priority,
          status,
        })),
      };
    default:
      // User message echoes (the Inspector records its own prompt) and the
      // rest carry nothing the Inspector shows. Mode updates are handled by
      // the ACP client, which holds the current settings.
      return null;
  }
}

export function normalizePermissionRequest(
  requestId: string,
  params: RequestPermissionRequest,
): AgentTraceEventBody {
  return {
    type: "permission_request",
    requestId,
    toolCallId: params.toolCall.toolCallId,
    ...(params.toolCall.title ? { title: params.toolCall.title } : {}),
    options: params.options.map(({ optionId, name, kind }) => ({
      optionId,
      name,
      kind,
    })),
  };
}
