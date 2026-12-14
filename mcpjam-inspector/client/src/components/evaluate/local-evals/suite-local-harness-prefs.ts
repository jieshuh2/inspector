/**
 * Local-only per-suite harness preferences (`localStorage`) so local coding
 * agents picked in Create suite (Copilot, Codex, Claude Code, ...) are
 * remembered when opening Run locally on that suite without altering Convex.
 */
import type { LocalAgentListEntry } from "@/components/chat-v2/chat-input/local-agent-client-items";
import type { AgentCliId } from "@/shared/agent-session-protocol.js";
import {
  CLAUDE_AGENT,
  CODEX_AGENT,
  COPILOT_AGENT,
  type LocalAgentDescriptor,
} from "@/lib/agent-sessions/local-agents";
import type { LocalEvalHostInfo } from "./local-evals-api";

export type SuiteLocalHarnessPrefs = {
  harnesses: AgentCliId[];
  modelOverrides?: Partial<Record<AgentCliId, string>>;
  localOnly?: boolean;
};

const STORAGE_KEY = "mcpjam.suiteLocalHarnesses.v1";

const DESCRIPTORS: Record<string, LocalAgentDescriptor> = {
  codex: CODEX_AGENT,
  copilot: COPILOT_AGENT,
  "claude-code": CLAUDE_AGENT,
};

const HOST_ORDER = ["codex", "copilot", "claude-code"];

function readAllPrefs(): Record<string, SuiteLocalHarnessPrefs> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, SuiteLocalHarnessPrefs>)
      : {};
  } catch {
    return {};
  }
}

export function loadSuiteLocalHarnessPrefs(
  suiteId: string | null | undefined,
): SuiteLocalHarnessPrefs | null {
  if (!suiteId) return null;
  const entry = readAllPrefs()[suiteId];
  if (!entry || !Array.isArray(entry.harnesses) || entry.harnesses.length === 0) {
    return null;
  }
  return entry;
}

export function saveSuiteLocalHarnessPrefs(
  suiteId: string,
  prefs: SuiteLocalHarnessPrefs,
): boolean {
  if (typeof window === "undefined" || !suiteId) return false;
  try {
    const all = readAllPrefs();
    all[suiteId] = {
      harnesses: [...new Set(prefs.harnesses)],
      ...(prefs.modelOverrides && Object.keys(prefs.modelOverrides).length > 0
        ? { modelOverrides: prefs.modelOverrides }
        : {}),
      ...(prefs.localOnly ? { localOnly: true } : {}),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function harnessDisplayName(id: string): string {
  const base = id.split("::")[0] ?? id;
  const known = DESCRIPTORS[base];
  if (known) return known.label;
  if (base === "api") return "LLM API";
  return base;
}

export function harnessLogoName(id: string): string | null {
  const base = id.split("::")[0] ?? id;
  const known = DESCRIPTORS[base];
  if (known) return known.hostLogoName;
  if (base === "cursor") return "Cursor";
  return null;
}

export function toLocalAgentEntries(
  hosts: readonly LocalEvalHostInfo[],
  selectedIds: readonly AgentCliId[],
  onToggle: (id: AgentCliId, selected: boolean) => void,
): LocalAgentListEntry[] {
  const rank = (id: string) => {
    const idx = HOST_ORDER.indexOf(id);
    return idx >= 0 ? idx : HOST_ORDER.length + 1;
  };
  return [...hosts]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((host) => {
      const descriptor = DESCRIPTORS[host.id];
      return {
        id: host.id,
        label: descriptor?.label ?? host.displayName,
        logoName:
          descriptor?.hostLogoName ??
          (host.id === "cursor" ? "Cursor" : host.displayName),
        installed: host.installed,
        installHint: host.installHint,
        installUrl: descriptor?.installUrl,
        selected: selectedIds.includes(host.id),
        onSelectedChange: (selected) => onToggle(host.id, selected),
      };
    });
}
