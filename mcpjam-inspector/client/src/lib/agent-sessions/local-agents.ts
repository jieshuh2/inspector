import type {
  AgentCliId,
  AgentInitialConfig,
} from "@/shared/agent-session-protocol";
import type {
  AgentSessionState,
  AgentStopReason,
} from "@/shared/agent-session-trace";
import type { AgentSessionView } from "@/lib/agent-sessions/agent-session-view";

/** A setting the user can pick before a session starts. */
export interface LocalAgentStartOption {
  /** The agent's own setting id (`model`, `effort`, `mode`). */
  id: string;
  name: string;
  choices: readonly { value: string; label: string }[];
}

/**
 * A local coding agent that can take a pane in the Playground's Compare grid.
 * Everything agent-specific the pane, settings and selection need lives here,
 * so adding an agent is one entry.
 */
export interface LocalAgentDescriptor {
  cli: AgentCliId;
  /** Compare pane id. */
  laneId: string;
  /** Name shown in the client list and the pane header. */
  label: string;
  /** What the pane's model line says. */
  modelName: string;
  /** Prefix of the pane's test ids and form control ids. */
  testIdPrefix: string;
  /** localStorage key of the per-project "this agent is selected" flag. */
  selectionStorageKey: string;
  /** Host name the client list looks the logo up by. */
  hostLogoName: string;
  /** Public image paths for the light and dark themes. */
  logo: { light: string; dark: string };
  /** Models the settings menu offers when the agent does not list its own. */
  modelPresets: readonly { value: string; label: string }[];
  /** Placeholder for the custom model field. */
  modelPlaceholder: string;
  /** Settings applied when the pane starts a session. */
  startConfig: readonly AgentInitialConfig[];
  /** Settings the user can choose for the next session. */
  startOptions: readonly LocalAgentStartOption[];
  /** How the agent is run and signed in, for the settings menu. */
  runsAs: string;
  signIn: string;
}

export const CODEX_AGENT: LocalAgentDescriptor = {
  cli: "codex",
  laneId: "local:codex",
  label: "Codex",
  modelName: "Codex (ACP)",
  testIdPrefix: "codex",
  hostLogoName: "Codex",
  selectionStorageKey: "mcpjam-local-codex-selection",
  logo: { light: "/codex-logo.svg", dark: "/codex-logo.svg" },
  // The adapter lists its own models, so there is nothing to add.
  modelPresets: [],
  modelPlaceholder: "Or enter a model id (e.g. gpt-5.4)",
  startConfig: [],
  startOptions: [],
  runsAs: "codex-acp",
  signIn: "your local Codex login",
};

export const COPILOT_MODE_AGENT =
  "https://agentclientprotocol.com/protocol/session-modes#agent";
export const COPILOT_MODE_PLAN =
  "https://agentclientprotocol.com/protocol/session-modes#plan";
export const COPILOT_MODE_AUTOPILOT =
  "https://agentclientprotocol.com/protocol/session-modes#autopilot";

export const COPILOT_AGENT: LocalAgentDescriptor = {
  cli: "copilot",
  laneId: "local:copilot",
  label: "Copilot",
  modelName: "Copilot CLI (ACP)",
  testIdPrefix: "copilot",
  hostLogoName: "Copilot CLI",
  selectionStorageKey: "mcpjam-local-copilot-selection",
  logo: {
    light: "/github_copilot_logo_light.png",
    dark: "/github_copilot_logo_dark.png",
  },
  modelPresets: [
    { value: "auto", label: "Auto (Copilot default)" },
    { value: "claude-sonnet-5.5", label: "Claude Sonnet 5.5" },
    { value: "claude-sonnet-5", label: "Claude Sonnet 5" },
    { value: "claude-haiku-5.5", label: "Claude Haiku 5.5" },
    { value: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
    { value: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
    { value: "gpt-5.3-codex", label: "GPT-5.3-Codex" },
    { value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  ],
  modelPlaceholder: "Or enter model id (e.g. claude-sonnet-5.5)",
  // Compare runs are unattended, so permissions are approved by default.
  startConfig: [{ id: "allow_all", value: "on" }],
  startOptions: [
    {
      id: "model",
      name: "Model",
      choices: [
        { value: "auto", label: "Auto (Copilot default)" },
        { value: "claude-sonnet-5.5", label: "Claude Sonnet 5.5" },
        { value: "claude-sonnet-5", label: "Claude Sonnet 5" },
        { value: "claude-haiku-5.5", label: "Claude Haiku 5.5" },
        { value: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
        { value: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
        { value: "gpt-5.3-codex", label: "GPT-5.3-Codex" },
        { value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
      ],
    },
    {
      id: "reasoning_effort",
      name: "Reasoning effort",
      choices: [
        { value: "low", label: "Low" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" },
        { value: "xhigh", label: "Extra high" },
        { value: "max", label: "Max" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      choices: [
        { value: COPILOT_MODE_AGENT, label: "Agent" },
        { value: COPILOT_MODE_PLAN, label: "Plan" },
        { value: COPILOT_MODE_AUTOPILOT, label: "Autopilot" },
      ],
    },
    {
      id: "allow_all",
      name: "Permissions",
      choices: [
        { value: "on", label: "Allow All" },
        { value: "auto", label: "Assisted" },
        { value: "off", label: "Manual" },
      ],
    },
  ],
  runsAs: "copilot --acp",
  signIn: "your local Copilot CLI sign-in",
};

export const CLAUDE_AGENT: LocalAgentDescriptor = {
  cli: "claude-code",
  laneId: "local:claude-code",
  label: "Claude Code",
  modelName: "Claude Code (ACP)",
  testIdPrefix: "claude",
  hostLogoName: "Claude Code",
  selectionStorageKey: "mcpjam-local-claude-code-selection",
  logo: { light: "/claude_code_logo.png", dark: "/claude_code_logo.png" },
  // The adapter lists its own models, so there is nothing to add.
  modelPresets: [],
  modelPlaceholder: "Or enter a model id (e.g. claude-haiku-5-5)",
  // Compare runs are unattended, so permissions are not asked for.
  startConfig: [{ id: "mode", value: "bypassPermissions" }],
  startOptions: [
    {
      id: "model",
      name: "Model",
      choices: [
        { value: "haiku", label: "Haiku" },
        { value: "sonnet", label: "Sonnet" },
        { value: "opus", label: "Opus" },
        { value: "fable", label: "Fable" },
      ],
    },
    {
      id: "effort",
      name: "Effort",
      choices: [
        { value: "low", label: "Low" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" },
        { value: "xhigh", label: "Extra high" },
        { value: "max", label: "Max" },
      ],
    },
    {
      id: "mode",
      name: "Permissions",
      choices: [
        { value: "bypassPermissions", label: "Bypass permissions" },
        { value: "acceptEdits", label: "Accept edits" },
        { value: "auto", label: "Auto" },
        { value: "plan", label: "Plan only" },
        { value: "default", label: "Ask before acting" },
      ],
    },
  ],
  runsAs: "claude-agent-acp",
  signIn: "your local Claude Code login",
};

/** Agents that can take a Compare pane, in the order they are offered. */
export const LOCAL_AGENTS: readonly LocalAgentDescriptor[] = [
  CODEX_AGENT,
  COPILOT_AGENT,
  CLAUDE_AGENT,
];

/**
 * The settings a new session starts with: the agent's own, then the user's
 * choices, which replace a setting of the same id.
 */
export function startConfigFor(
  agent: LocalAgentDescriptor,
  choices: Readonly<Record<string, string>>,
): AgentInitialConfig[] {
  const chosen = Object.entries(choices).map(([id, value]) => ({ id, value }));
  return [
    ...agent.startConfig.filter((entry) => !(entry.id in choices)),
    ...chosen,
  ];
}

export function localAgentLogo(
  agent: LocalAgentDescriptor,
  themeMode: "light" | "dark",
): string {
  return themeMode === "dark" ? agent.logo.dark : agent.logo.light;
}

/**
 * Isolated per-agent default workspace inside the project's MCPJam workspace
 * root so parallel harnesses (Codex, Copilot, Claude Code) never read or
 * overwrite each other's files.
 */
export function defaultWorkingDirectoryForLocalAgent(
  projectDefaultWorkspace: string | null,
  cli: AgentCliId,
): string | null {
  if (!projectDefaultWorkspace) return null;
  const sep =
    projectDefaultWorkspace.includes("\\") &&
    !projectDefaultWorkspace.includes("/")
      ? "\\"
      : "/";
  const trimmed = projectDefaultWorkspace.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${cli}`;
}

export function isDefaultWorkingDirectoryForLocalAgent(
  cwd: string | null | undefined,
  projectDefaultWorkspace: string | null,
  cli: AgentCliId,
): boolean {
  if (!cwd || !projectDefaultWorkspace) return false;
  return (
    cwd === projectDefaultWorkspace ||
    cwd === defaultWorkingDirectoryForLocalAgent(projectDefaultWorkspace, cli)
  );
}

export type LocalAgentCompareLaneStatus =
  | "idle"
  | "running"
  | "ready"
  | "error"
  | "cancelled";

/**
 * Derives the compare-lane status (`idle` / `running` / `ready` / `error` /
 * `cancelled`) for any local ACP agent (Codex, Copilot, Claude Code) so
 * finished turns show the same green completion indicator as hosted clients.
 */
export function localAgentCompareLaneStatus(args: {
  busy: boolean;
  state?: AgentSessionState | null;
  view?: Pick<AgentSessionView, "items" | "turnActive"> | null;
}): LocalAgentCompareLaneStatus {
  if (args.busy || args.view?.turnActive) return "running";
  if (args.state === "crashed") return "error";

  const items = args.view?.items ?? [];
  let lastUserIndex = -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i]?.kind === "user") {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex === -1) return "idle";

  const turnItems = items.slice(lastUserIndex + 1);
  let lastTurnEndIndex = -1;
  let lastTurnEndStopReason: AgentStopReason | null = null;
  let lastErrorIndex = -1;
  let hasAgentOutput = false;

  for (let i = 0; i < turnItems.length; i += 1) {
    const item = turnItems[i];
    if (!item) continue;
    if (item.kind === "turn_end") {
      lastTurnEndIndex = i;
      lastTurnEndStopReason = item.stopReason;
    } else if (item.kind === "error") {
      lastErrorIndex = i;
    } else if (item.kind === "agent") {
      hasAgentOutput = true;
    }
  }

  if (lastErrorIndex > lastTurnEndIndex) return "error";
  if (lastTurnEndIndex !== -1) {
    return lastTurnEndStopReason === "cancelled" ? "cancelled" : "ready";
  }
  if (args.state === "stopped") return "cancelled";
  if (hasAgentOutput) return "ready";
  return "idle";
}
