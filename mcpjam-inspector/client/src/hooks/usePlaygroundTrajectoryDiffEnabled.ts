import { HOSTED_MODE } from "@/lib/config";
import { useFeatureFlagEnabled } from "@/lib/feature-flags";

/**
 * Rollout gate for the cross-harness Trajectory Diff (`Diff`) tab in
 * Playground Compare.
 *
 * Fail-closed: `useFeatureFlagEnabled` returns `undefined` while flags load
 * and when the flag does not exist, so Compare renders only `Chat | Trace | Raw`
 * until the flag is enabled (or opted in locally via env/localStorage).
 */
export const PLAYGROUND_TRAJECTORY_DIFF_FEATURE_FLAG =
  "playground-trajectory-diff-enabled";

export const PLAYGROUND_TRAJECTORY_DIFF_STORAGE_KEY =
  "mcpjam-playground-trajectory-diff-enabled";

function readLocalDiffOverride(): boolean {
  if (HOSTED_MODE) return false;
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(PLAYGROUND_TRAJECTORY_DIFF_STORAGE_KEY) ===
        "true"
    );
  } catch {
    return false;
  }
}

export function usePlaygroundTrajectoryDiffEnabled(): boolean {
  const flagEnabled =
    useFeatureFlagEnabled(PLAYGROUND_TRAJECTORY_DIFF_FEATURE_FLAG) === true;
  if (flagEnabled) return true;
  if (import.meta.env.VITE_MCPJAM_PLAYGROUND_TRAJECTORY_DIFF_ENABLED === "true") {
    return true;
  }
  return readLocalDiffOverride();
}
