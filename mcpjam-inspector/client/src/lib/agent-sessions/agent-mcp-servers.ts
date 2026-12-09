/**
 * Converts Playground's selected connected MCP servers into the ACP
 * `AgentMcpServer[]` payload passed in `create_session` -> `session/new`.
 */
import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import type { ServerWithName } from "@/state/app-types";

function extractHeaders(
  headers: HeadersInit | undefined,
): Array<{ name: string; value: string }> {
  if (!headers) return [];
  const entries: Array<{ name: string; value: string }> = [];
  if (headers instanceof Headers) {
    headers.forEach((value, name) => {
      if (name.trim()) entries.push({ name: name.trim(), value });
    });
    return entries.slice(0, 64);
  }
  if (Array.isArray(headers)) {
    for (const [name, value] of headers) {
      if (name.trim()) entries.push({ name: name.trim(), value });
      if (entries.length >= 64) break;
    }
    return entries;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (name.trim() && typeof value === "string") {
      entries.push({ name: name.trim(), value });
    }
    if (entries.length >= 64) break;
  }
  return entries;
}

/**
 * Sanitizes a Playground server display name into an ACP/Codex-safe MCP server
 * identifier (`^[a-zA-Z0-9_-]+$`), deduplicating collisions across servers.
 */
export function sanitizeAgentMcpServerName(
  rawName: string,
  usedNames?: Set<string>,
): string {
  const cleaned = rawName
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = cleaned || "mcp_server";
  if (!usedNames) return base;
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

export function buildAgentMcpServers(
  selectedNames: readonly string[],
  servers: Readonly<Record<string, ServerWithName>>,
): AgentMcpServer[] {
  const result: AgentMcpServer[] = [];
  const usedNames = new Set<string>();
  for (const name of selectedNames) {
    if (result.length >= 32) break;
    const entry = servers[name];
    if (!entry || entry.connectionStatus !== "connected" || !entry.config) {
      continue;
    }
    const config = entry.config;
    if ("url" in config && config.url) {
      const url = String(config.url);
      try {
        // Validate URL format before sending to ACP session/new
        new URL(url);
      } catch {
        // Skip servers with malformed URLs so create_session never fails validation
        continue;
      }
      result.push({
        type: "http",
        name: sanitizeAgentMcpServerName(entry.name, usedNames),
        url,
        headers: extractHeaders(config.requestInit?.headers),
      });
    } else if ("command" in config && config.command) {
      const envEntries = Object.entries(config.env ?? {})
        .filter(([k]) => k.trim().length > 0)
        .slice(0, 64)
        .map(([k, v]) => ({ name: k, value: v }));
      result.push({
        type: "stdio",
        name: sanitizeAgentMcpServerName(entry.name, usedNames),
        command: config.command,
        args: (config.args ?? []).slice(0, 64),
        env: envEntries,
      });
    }
  }
  return result;
}
