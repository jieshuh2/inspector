import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { CLIENT_FEATURE_FLAG_KEYS } from "@/shared/client-feature-flags";

const flagMock = vi.hoisted(() => vi.fn<() => boolean | undefined>(() => undefined));

vi.mock("@/lib/feature-flags", () => ({
  useFeatureFlagEnabled: flagMock,
}));

import {
  PLAYGROUND_TRAJECTORY_DIFF_FEATURE_FLAG,
  PLAYGROUND_TRAJECTORY_DIFF_STORAGE_KEY,
  usePlaygroundTrajectoryDiffEnabled,
} from "../usePlaygroundTrajectoryDiffEnabled";

describe("usePlaygroundTrajectoryDiffEnabled", () => {
  beforeEach(() => {
    localStorage.clear();
    flagMock.mockReset();
    flagMock.mockReturnValue(undefined);
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    localStorage.clear();
    vi.unstubAllEnvs();
  });

  it("registers the flag key in the shared client allowlist", () => {
    expect(CLIENT_FEATURE_FLAG_KEYS).toContain(
      PLAYGROUND_TRAJECTORY_DIFF_FEATURE_FLAG,
    );
  });

  it("fails closed when the PostHog flag is off or still loading", () => {
    flagMock.mockReturnValue(undefined);
    expect(renderHook(() => usePlaygroundTrajectoryDiffEnabled()).result.current).toBe(
      false,
    );

    flagMock.mockReturnValue(false);
    expect(renderHook(() => usePlaygroundTrajectoryDiffEnabled()).result.current).toBe(
      false,
    );
  });

  it("enables the Diff tab when the PostHog flag is true", () => {
    flagMock.mockReturnValue(true);
    expect(renderHook(() => usePlaygroundTrajectoryDiffEnabled()).result.current).toBe(
      true,
    );
  });

  it("supports opting in locally via Vite env or localStorage", () => {
    vi.stubEnv("VITE_MCPJAM_PLAYGROUND_TRAJECTORY_DIFF_ENABLED", "true");
    expect(renderHook(() => usePlaygroundTrajectoryDiffEnabled()).result.current).toBe(
      true,
    );

    vi.unstubAllEnvs();
    localStorage.setItem(PLAYGROUND_TRAJECTORY_DIFF_STORAGE_KEY, "true");
    expect(renderHook(() => usePlaygroundTrajectoryDiffEnabled()).result.current).toBe(
      true,
    );
  });
});
