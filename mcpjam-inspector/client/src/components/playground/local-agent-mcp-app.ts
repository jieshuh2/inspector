import type { ContentBlock } from "@modelcontextprotocol/client";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";
import type { ToolState } from "@/components/chat-v2/thread/mcp-apps/useToolInputStreaming";
import { getToolServerId, type ToolServerMap } from "@/lib/apis/mcp-tools-api";
import { detectUIType } from "@/lib/mcp-ui/mcp-apps-utils";

type LocalAgentToolItem = Extract<AgentTranscriptItem, { kind: "tool" }>;

export interface ResolvedLocalAgentMcpApp {
  toolName: string;
  serverId: string;
  toolMetadata: Record<string, unknown>;
}

function normalizeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Matches a Copilot ACP tool title (e.g. `Excalidraw--App--create_view` or
 * `create_view`) to a connected MCP App tool from Playground's `toolsMetadata`.
 * Only matches tools that advertise an MCP App / Apps SDK UI resource.
 */
export function resolveLocalAgentMcpAppTool(
  title: string,
  toolsMetadata?: Record<string, Record<string, unknown>>,
  toolServerMap?: ToolServerMap,
): ResolvedLocalAgentMcpApp | null {
  if (!title || !toolsMetadata) return null;

  const resolveIfUi = (toolName: string): ResolvedLocalAgentMcpApp | null => {
    const meta = toolsMetadata[toolName];
    if (!meta || detectUIType(meta, null) === null) return null;
    const serverId = getToolServerId(toolName, toolServerMap ?? {});
    if (!serverId) return null;
    return { toolName, serverId, toolMetadata: meta };
  };

  const direct = resolveIfUi(title);
  if (direct) return direct;

  const titleLower = title.toLowerCase();
  const suffixMatches: ResolvedLocalAgentMcpApp[] = [];

  for (const toolName of Object.keys(toolsMetadata)) {
    const candidate = resolveIfUi(toolName);
    if (!candidate) continue;
    const suffixDash = `-${toolName.toLowerCase()}`;
    const suffixUnderscore = `_${toolName.toLowerCase()}`;
    if (
      !titleLower.endsWith(suffixDash) &&
      !titleLower.endsWith(suffixUnderscore)
    ) {
      continue;
    }
    const prefix = title.slice(0, title.length - toolName.length);
    const prefixSlug = normalizeSlug(prefix).replace(/^mcp-/, "");
    const serverSlug = normalizeSlug(candidate.serverId);
    if (prefixSlug && serverSlug && prefixSlug === serverSlug) {
      return candidate;
    }
    suffixMatches.push(candidate);
  }

  return suffixMatches.length === 1 ? suffixMatches[0] : null;
}

export function mapLocalAgentToolState(
  status: LocalAgentToolItem["status"],
): ToolState {
  if (status === "completed") return "output-available";
  if (status === "failed") return "output-error";
  return "input-available";
}

export function normalizeLocalAgentToolInput(
  rawInput: unknown,
): Record<string, unknown> | null {
  if (isPlainObject(rawInput)) return rawInput;
  if (typeof rawInput === "string") {
    try {
      const parsed: unknown = JSON.parse(rawInput);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function extractTrailingJsonObject(
  text: string,
): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed.endsWith("}")) return undefined;
  const lastNewline = trimmed.lastIndexOf("\n");
  const tail = lastNewline >= 0 ? trimmed.slice(lastNewline + 1).trim() : trimmed;
  if (!tail.startsWith("{")) return undefined;
  try {
    const parsed: unknown = JSON.parse(tail);
    return isPlainObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Normalizes Copilot ACP tool results (`output` / `rawOutput`) into the MCP
 * `CallToolResult` shape expected by `WidgetReplay` / `MCPAppsRenderer`.
 */
export function normalizeLocalAgentToolOutput(item: LocalAgentToolItem): unknown {
  const raw = item.rawOutput;
  if (isPlainObject(raw)) {
    if (Array.isArray(raw.content)) {
      return raw;
    }
    if (Array.isArray(raw.contents)) {
      const structured = isPlainObject(raw.structuredContent)
        ? raw.structuredContent
        : item.output
          ? extractTrailingJsonObject(item.output)
          : undefined;
      return {
        content: raw.contents as ContentBlock[],
        ...(structured ? { structuredContent: structured } : {}),
      };
    }
    if (typeof raw.content === "string") {
      const structured = extractTrailingJsonObject(raw.content);
      return {
        content: [{ type: "text", text: raw.content }],
        ...(structured ? { structuredContent: structured } : {}),
      };
    }
  }

  if (typeof item.output === "string" && item.output.length > 0) {
    const structured = extractTrailingJsonObject(item.output);
    return {
      content: [{ type: "text", text: item.output }],
      ...(structured ? { structuredContent: structured } : {}),
    };
  }

  return raw;
}
