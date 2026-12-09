/**
 * One normalized trace event schema for local coding-agent sessions.
 *
 * Every coding-agent CLI the Inspector drives speaks ACP (Agent Client
 * Protocol), and each one reports its work as `session/update` notifications,
 * permission requests and a stop reason. The server folds those into the
 * events below, persists each one with a per-session `seq`, and pushes it to
 * the browser. The browser never sees raw ACP.
 *
 * `AgentTraceEventBody` is what the normalizer produces. `AgentTraceEvent` is
 * the persisted form: the store adds `sessionId`, `seq` and `at`.
 */
import { z } from "zod";
import { AgentImageSchema } from "./agent-session-image.js";

export const AGENT_SESSION_STATES = [
  "starting",
  "running",
  "awaiting_approval",
  "stopped",
  "crashed",
] as const;
export const AgentSessionStateSchema = z.enum(AGENT_SESSION_STATES);
export type AgentSessionState = z.infer<typeof AgentSessionStateSchema>;

/** No process is attached; a saved native conversation may be reconnected. */
export function isTerminalAgentSessionState(state: AgentSessionState): boolean {
  return state === "stopped" || state === "crashed";
}

const ToolKindSchema = z.enum([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
]);
const ToolStatusSchema = z.enum(["pending", "in_progress", "completed", "failed"]);

export const PermissionOptionKindSchema = z.enum([
  "allow_once",
  "allow_always",
  "reject_once",
  "reject_always",
]);

export const AgentPermissionOptionSchema = z.object({
  optionId: z.string().min(1),
  name: z.string(),
  kind: PermissionOptionKindSchema,
});
export type AgentPermissionOption = z.infer<typeof AgentPermissionOptionSchema>;

export const AgentStopReasonSchema = z.enum([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
]);
export type AgentStopReason = z.infer<typeof AgentStopReasonSchema>;

/** The answer to one permission request, as the user gave it. */
export const AgentApprovalOutcomeSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("selected"), optionId: z.string().min(1) }),
  z.object({ outcome: z.literal("cancelled") }),
]);
export type AgentApprovalOutcome = z.infer<typeof AgentApprovalOutcomeSchema>;

/** Foreground/background lifecycle events reported by Copilot CLI's ACP extension. */
export const AgentActivityKindSchema = z.enum([
  "turn_start",
  "assistant_idle",
  "session_idle",
]);
export type AgentActivityKind = z.infer<typeof AgentActivityKindSchema>;

/**
 * Tool input and output are vendor-shaped JSON. They are kept as opaque JSON,
 * size-bounded by the normalizer, so the browser can show them without the
 * schema pretending to know their shape.
 */
const OpaqueJsonSchema = z.unknown();

/** How much of an account's usage windows is spent, as the agent reports it. */
const AgentRateLimitSchema = z.object({
  status: z.string().optional(),
  windows: z
    .array(
      z.object({
        /** `five_hour`, `seven_day`, ... as the agent names it. */
        name: z.string(),
        /** Fraction of the window spent, 0 to 1. */
        utilization: z.number().nonnegative(),
        /** Epoch seconds when the window resets. */
        resetsAt: z.number().optional(),
        status: z.string().optional(),
      }),
    )
    .max(8),
  overage: z
    .object({
      status: z.string().optional(),
      active: z.boolean().optional(),
      disabledReason: z.string().optional(),
    })
    .optional(),
  raw: OpaqueJsonSchema.optional(),
});

const TokenCount = z.number().nonnegative().optional();
const TokenCountsShape = {
  inputTokens: TokenCount,
  outputTokens: TokenCount,
  totalTokens: TokenCount,
  thoughtTokens: TokenCount,
  cachedReadTokens: TokenCount,
  cachedWriteTokens: TokenCount,
};

/**
 * A file change a tool proposed or made, from ACP `diff` content. `oldText`
 * is null for a new file. Both sides are bounded by the normalizer.
 */
export const AgentToolDiffSchema = z.object({
  path: z.string(),
  oldText: z.string().nullable(),
  newText: z.string(),
  /** Set when either side was cut to fit the size bound. */
  truncated: z.boolean().optional(),
});
export type AgentToolDiff = z.infer<typeof AgentToolDiffSchema>;

const ConfigSelectValueSchema = z.object({
  value: z.string(),
  name: z.string(),
  description: z.string().optional(),
});

/**
 * One session setting the agent lets the client change through ACP
 * `session/set_config_option`: Claude Code reports its model, effort and
 * permission mode this way. Grouped select options arrive flattened.
 */
export const AgentConfigOptionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("select"),
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
    currentValue: z.string(),
    options: z.array(ConfigSelectValueSchema),
  }),
  z.object({
    type: z.literal("boolean"),
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
    currentValue: z.boolean(),
  }),
]);
export type AgentConfigOption = z.infer<typeof AgentConfigOptionSchema>;

/** A slash command the agent accepts at the start of a prompt. */
export const AgentCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** What to type after the command, when it takes input. */
  hint: z.string().optional(),
});
export type AgentCommand = z.infer<typeof AgentCommandSchema>;

export const AgentTraceEventBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user_message"), text: z.string() }),
  z.object({
    type: z.literal("agent_message_chunk"),
    text: z.string(),
    /** Set when the chunk carried non-text content (an image, a resource). */
    contentType: z.string().optional(),
    images: z.array(AgentImageSchema).max(4).optional(),
    messageId: z.string().optional(),
  }),
  z.object({ type: z.literal("agent_thought_chunk"), text: z.string() }),
  z.object({
    type: z.literal("tool_call"),
    toolCallId: z.string(),
    title: z.string(),
    kind: ToolKindSchema.optional(),
    status: ToolStatusSchema.optional(),
    text: z.string().optional(),
    rawOutput: OpaqueJsonSchema.optional(),
    locations: z.array(z.string()).optional(),
    rawInput: OpaqueJsonSchema.optional(),
    images: z.array(AgentImageSchema).max(4).optional(),
    /** The agent's own tool name (Claude Code's `Bash`, `Edit`, ...). */
    toolName: z.string().optional(),
    diffs: z.array(AgentToolDiffSchema).optional(),
  }),
  z.object({
    type: z.literal("tool_call_update"),
    toolCallId: z.string(),
    title: z.string().optional(),
    status: ToolStatusSchema.optional(),
    /** Text the tool produced, joined from its text content blocks. */
    text: z.string().optional(),
    rawOutput: OpaqueJsonSchema.optional(),
    images: z.array(AgentImageSchema).max(4).optional(),
    /** Agents fill tool input in as it streams; the latest wins. */
    rawInput: OpaqueJsonSchema.optional(),
    locations: z.array(z.string()).optional(),
    toolName: z.string().optional(),
    diffs: z.array(AgentToolDiffSchema).optional(),
  }),
  /** The full set of session settings, sent whenever any of them changes. */
  z.object({
    type: z.literal("session_config"),
    options: z.array(AgentConfigOptionSchema),
  }),
  z.object({
    type: z.literal("available_commands"),
    commands: z.array(AgentCommandSchema),
  }),
  /**
   * Context window use, and the session's cost so far when reported. Claude
   * Code also reports the model that turn ran on and how much of the
   * account's usage windows (five-hour, seven-day) is spent.
   */
  z.object({
    type: z.literal("usage"),
    used: z.number().nonnegative(),
    size: z.number().nonnegative(),
    cost: z
      .object({ amount: z.number(), currency: z.string() })
      .optional(),
    model: z.string().optional(),
    rateLimit: AgentRateLimitSchema.optional(),
  }),
  /**
   * Tokens one prompt turn used, as the agent reported them when the turn
   * ended. Counts are for that turn alone. `models` breaks the turn down per
   * model when the agent says so, and can include auxiliary models (a title
   * generator, say) that the top-level counts leave out. `raw` keeps the
   * agent's whole usage report so nothing it sent is lost.
   */
  z.object({
    type: z.literal("turn_usage"),
    ...TokenCountsShape,
    models: z
      .array(z.object({ model: z.string(), ...TokenCountsShape }))
      .max(16)
      .optional(),
    raw: OpaqueJsonSchema.optional(),
  }),
  z.object({ type: z.literal("session_info"), title: z.string() }),
  z.object({
    type: z.literal("plan"),
    entries: z.array(
      z.object({
        content: z.string(),
        priority: z.enum(["high", "medium", "low"]),
        status: z.enum(["pending", "in_progress", "completed"]),
      }),
    ),
  }),
  z.object({
    type: z.literal("activity"),
    kind: AgentActivityKindSchema,
    aborted: z.boolean().optional(),
    agentId: z.string().optional(),
  }),
  z.object({
    type: z.literal("permission_request"),
    /** Inspector-assigned id the approval decision must echo. */
    requestId: z.string(),
    toolCallId: z.string(),
    title: z.string().optional(),
    options: z.array(AgentPermissionOptionSchema),
  }),
  z.object({
    type: z.literal("permission_resolved"),
    requestId: z.string(),
    outcome: AgentApprovalOutcomeSchema,
  }),
  z.object({ type: z.literal("turn_end"), stopReason: AgentStopReasonSchema }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
    code: z.string().optional(),
  }),
  z.object({
    type: z.literal("state_changed"),
    state: AgentSessionStateSchema,
    reason: z.string().optional(),
  }),
]);
export type AgentTraceEventBody = z.infer<typeof AgentTraceEventBodySchema>;
export type AgentTraceEventType = AgentTraceEventBody["type"];

export const AgentTraceEventSchema = z.intersection(
  z.object({
    sessionId: z.string(),
    /** Per-session, monotonic, assigned by the store. Starts at 1. */
    seq: z.number().int().positive(),
    /** Epoch milliseconds at persistence. */
    at: z.number().int().nonnegative(),
  }),
  AgentTraceEventBodySchema,
);
export type AgentTraceEvent = z.infer<typeof AgentTraceEventSchema>;
