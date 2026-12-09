import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStoredLocalComputerConsent,
  loadStoredLocalComputerConsent,
  persistLocalComputerConsent,
} from "@/lib/local-computer-consent";
import { mintAgentSessionNonce } from "../agent-session-socket";

const authFetchMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session-token", () => ({
  authFetch: authFetchMock,
}));

describe("mintAgentSessionNonce", () => {
  beforeEach(() => {
    localStorage.clear();
    authFetchMock.mockReset();
  });

  afterEach(() => {
    clearStoredLocalComputerConsent();
  });

  it("clears stale local computer consent when the server rejects with 403 consent required", async () => {
    const staleToken = "stale-token-0123456789";
    persistLocalComputerConsent({
      token: staleToken,
      grantedAt: "2026-12-08T00:00:00.000Z",
    });
    expect(loadStoredLocalComputerConsent()?.token).toBe(staleToken);

    authFetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "Local computer consent is required" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    );

    await expect(
      mintAgentSessionNonce({
        projectId: "proj-1",
        consentToken: staleToken,
      }),
    ).rejects.toThrow("Local computer consent is required");

    expect(loadStoredLocalComputerConsent()).toBeNull();
  });

  it("keeps stored local computer consent intact on transient server errors", async () => {
    const validToken = "valid-token-0123456789";
    persistLocalComputerConsent({
      token: validToken,
      grantedAt: "2026-12-08T00:00:00.000Z",
    });

    authFetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Upstream unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      mintAgentSessionNonce({
        projectId: "proj-1",
        consentToken: validToken,
      }),
    ).rejects.toThrow("Upstream unavailable");

    expect(loadStoredLocalComputerConsent()?.token).toBe(validToken);
  });
});
