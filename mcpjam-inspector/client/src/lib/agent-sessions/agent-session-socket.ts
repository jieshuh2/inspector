/**
 * Browser side of the local coding-agent sessions WebSocket
 * (`server/routes/web/agent-sessions-ws.ts`, protocol in
 * `shared/agent-session-protocol.ts`).
 *
 * ONE socket carries every session: each frame names its session and
 * channel. Sessions outlive the socket, so this client remembers the last
 * persisted `seq` of every session it follows. `connect()` after a close
 * mints a fresh nonce and sends `resume` for each one, and the server replays
 * exactly what was missed. Reconnecting is the user's choice, made from the
 * panel: a socket that starts agents on this machine never reopens itself.
 *
 * Auth is a single-use 60s nonce from `POST /api/mcp/agent-sessions/token`,
 * sent as the WebSocket subprotocol (a browser cannot set headers on a
 * handshake, and a query string would land in access logs). Every connect
 * mints a new one.
 */
import {
  AgentServerFrameSchema,
  CLIENT_MESSAGE_CHANNEL,
  type AgentClientMessage,
  type AgentInitialConfig,
  type AgentMcpServer,
  type AgentCliId,
  type AgentServerFrame,
  type AgentSessionSummary,
} from "@/shared/agent-session-protocol";
import type { AgentApprovalOutcome } from "@/shared/agent-session-trace";
import {
  clearStoredLocalComputerConsent,
  LOCAL_CONSENT_HEADER,
} from "@/lib/local-computer-consent";
import { authFetch } from "@/lib/session-token";

export const AGENT_SESSIONS_WS_PATH = "/api/web/agent-sessions";

export type AgentSocketStatus =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "open" }
  | { kind: "closed"; message: string };

/** The part of the browser WebSocket this client uses. */
export interface AgentWebSocketLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface AgentSessionSocketOptions {
  mintNonce: () => Promise<string>;
  onFrame: (frame: AgentServerFrame) => void;
  onStatus: (status: AgentSocketStatus) => void;
  /** `ws(s)://host` override; defaults to the page origin. */
  baseUrl?: string;
  wsFactory?: (url: string, protocols: string[]) => AgentWebSocketLike;
}

export class AgentSessionRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AgentSessionRequestError";
  }
}

interface PendingCreate {
  frameSeq: number;
  resolve: (session: AgentSessionSummary) => void;
  reject: (error: Error) => void;
}

/** Mint the handshake nonce. Throws an Error whose message can be shown. */
export async function mintAgentSessionNonce(args: {
  projectId: string;
  consentToken: string | null;
}): Promise<string> {
  const response = await authFetch("/api/mcp/agent-sessions/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(args.consentToken
        ? { [LOCAL_CONSENT_HEADER]: args.consentToken }
        : {}),
    },
    body: JSON.stringify({ projectId: args.projectId }),
  });
  let json: { nonce?: unknown; error?: unknown } | null = null;
  try {
    json = (await response.json()) as { nonce?: unknown; error?: unknown };
  } catch (error) {
    // A non-JSON body (a proxy error page): the status message below applies.
    console.debug("[agent-sessions] token response is not JSON", error);
    json = null;
  }
  // The nonce becomes a WebSocket subprotocol: a short one would fail as a
  // dead socket instead of a message.
  if (
    !response.ok ||
    typeof json?.nonce !== "string" ||
    json.nonce.length < 16
  ) {
    if (
      response.status === 403 &&
      typeof json?.error === "string" &&
      json.error.toLowerCase().includes("consent")
    ) {
      clearStoredLocalComputerConsent();
    }
    throw new Error(
      typeof json?.error === "string"
        ? `Couldn't start agent sessions: ${json.error}`
        : "Couldn't start agent sessions on this machine.",
    );
  }
  return json.nonce;
}

function defaultBaseUrl(): string {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}`;
}

export class AgentSessionSocket {
  private ws: AgentWebSocketLike | null = null;
  private clientSeq = 0;
  private disposed = false;
  /** Followed sessions and the last persisted `seq` seen for each. */
  private readonly followed = new Map<string, number>();
  private readonly pendingCreates = new Map<string, PendingCreate>();

  constructor(private readonly options: AgentSessionSocketOptions) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Open the socket, or reopen it after a close; resumes followed sessions. */
  connect(): void {
    if (this.disposed || this.ws) return;
    this.options.onStatus({ kind: "connecting" });
    this.options
      .mintNonce()
      .then((nonce) => this.open(nonce))
      .catch((error: unknown) => {
        this.options.onStatus({
          kind: "closed",
          message:
            error instanceof Error
              ? error.message
              : "Couldn't start agent sessions on this machine.",
        });
      });
  }

  private open(nonce: string): void {
    if (this.disposed) return;
    const url = `${this.options.baseUrl ?? defaultBaseUrl()}${AGENT_SESSIONS_WS_PATH}`;
    const factory =
      this.options.wsFactory ??
      ((u: string, protocols: string[]) => new WebSocket(u, protocols));
    const ws = factory(url, [nonce]);
    this.ws = ws;
    ws.onopen = () => {
      this.options.onStatus({ kind: "open" });
      for (const [sessionId, lastSeq] of this.followed) {
        this.send(sessionId, { type: "resume", afterSeq: lastSeq });
      }
    };
    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") this.receive(event.data);
    };
    // An error is always followed by a close; the close carries the outcome.
    ws.onerror = () => undefined;
    ws.onclose = (event: CloseEvent) => {
      if (this.ws === ws) this.ws = null;
      this.handleClose(event.code, event.reason);
    };
  }

  private handleClose(code: number, reason: string): void {
    for (const pending of this.pendingCreates.values()) {
      pending.reject(
        new Error("The connection closed before the session started."),
      );
    }
    this.pendingCreates.clear();
    if (this.disposed) return;
    this.options.onStatus({
      kind: "closed",
      message: reason || `The agent sessions connection closed (code ${code}).`,
    });
  }

  private receive(raw: string): void {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = AgentServerFrameSchema.safeParse(json);
    if (!parsed.success) return;
    const frame = parsed.data;
    const payload = frame.payload;
    if (payload.type === "event" && frame.sessionId) {
      const last = this.followed.get(frame.sessionId) ?? 0;
      if (payload.event.seq > last) {
        this.followed.set(frame.sessionId, payload.event.seq);
      }
    }
    if (payload.type === "session_created") {
      const pending = this.pendingCreates.get(payload.requestId);
      if (pending) {
        this.pendingCreates.delete(payload.requestId);
        if (!this.followed.has(payload.session.id)) {
          this.followed.set(payload.session.id, 0);
        }
        pending.resolve(payload.session);
      }
    }
    if (payload.type === "error") {
      if (payload.code === "unknown_session" && frame.sessionId) {
        this.followed.delete(frame.sessionId);
      }
      for (const [requestId, pending] of this.pendingCreates) {
        if (payload.inReplyTo === pending.frameSeq) {
          this.pendingCreates.delete(requestId);
          pending.reject(
            new AgentSessionRequestError(payload.code, payload.message),
          );
        }
      }
    }
    this.options.onFrame(frame);
  }

  private send(sessionId: string | null, payload: AgentClientMessage): number {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new AgentSessionRequestError(
        "not_connected",
        "Agent sessions aren't connected. Wait for the connection, then try again.",
      );
    }
    this.clientSeq += 1;
    this.ws.send(
      JSON.stringify({
        sessionId,
        channel: CLIENT_MESSAGE_CHANNEL[payload.type],
        seq: this.clientSeq,
        payload,
      }),
    );
    return this.clientSeq;
  }

  listAgents(): void {
    this.send(null, { type: "list_agents" });
  }

  createSession(args: {
    cli: AgentCliId;
    cwd: string;
    mcpServers?: AgentMcpServer[];
    config?: readonly AgentInitialConfig[];
  }): Promise<AgentSessionSummary> {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      try {
        const frameSeq = this.send(null, {
          type: "create_session",
          requestId,
          cli: args.cli,
          cwd: args.cwd,
          ...(args.mcpServers ? { mcpServers: args.mcpServers } : {}),
          ...(args.config?.length ? { config: [...args.config] } : {}),
        });
        this.pendingCreates.set(requestId, { frameSeq, resolve, reject });
      } catch (error) {
        reject(error);
      }
    });
  }

  /** True once `follow(sessionId)` has been registered on this socket. */
  isFollowing(sessionId: string): boolean {
    return this.followed.has(sessionId);
  }

  /** Attach to an existing session; replays everything after `afterSeq`. */
  follow(
    sessionId: string,
    afterSeq = 0,
    options?: {
      connect?: boolean;
      mcpServers?: readonly AgentMcpServer[];
      config?: readonly AgentInitialConfig[];
    },
  ): void {
    this.followed.set(sessionId, afterSeq);
    if (this.isOpen) {
      this.send(sessionId, {
        type: "resume",
        afterSeq,
        ...(options?.connect ? { connect: true } : {}),
        ...(options?.mcpServers?.length
          ? { mcpServers: [...options.mcpServers] }
          : {}),
        ...(options?.config?.length ? { config: [...options.config] } : {}),
      });
    }
  }

  prompt(sessionId: string, text: string): void {
    this.send(sessionId, { type: "prompt", text });
  }

  decideApproval(
    sessionId: string,
    requestId: string,
    outcome: AgentApprovalOutcome,
  ): void {
    this.send(sessionId, { type: "approval_decision", requestId, outcome });
  }

  cancel(sessionId: string): void {
    this.send(sessionId, { type: "cancel" });
  }

  setConfigOption(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): void {
    this.send(sessionId, { type: "set_config_option", configId, value });
  }

  stop(sessionId: string): void {
    this.send(sessionId, { type: "stop" });
  }

  dispose(): void {
    this.disposed = true;
    this.ws?.close(1000, "Closed by the inspector");
    this.ws = null;
  }
}
