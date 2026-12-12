import type { AgentRole } from "../shared/types";
import type { RotationState } from "./agent/loop";

/**
 * Applies time-based limit resets to persisted rotation counters. A key that
 * reached its token limit returns to the pool once `rotateResetMinutes` have
 * passed since its last use. Mutates `store` and returns true when anything
 * changed, so the caller can persist it. Used on startup and before reporting
 * status, so a restart never "forgets" that a key rolled back into the pool.
 */
export function reconcileRotationState(
  store: Record<string, RotationState>,
  pipeline: AgentRole[] | undefined,
  now = Date.now(),
): boolean {
  let changed = false;
  for (const [stateKey, state] of Object.entries(store)) {
    // Parallel workers are stored as `<roleId>#<workerIndex>`.
    const role = (pipeline ?? []).find((r) => r.id === stateKey.split("#")[0]);
    const resetMinutes = role?.rotateResetMinutes ?? 0;
    if (!role || resetMinutes <= 0) continue;
    const windowMs = resetMinutes * 60000;
    for (const key of Object.values(state.keys ?? {})) {
      if (key.spent > 0 && key.lastUsed > 0 && now - key.lastUsed >= windowMs) {
        key.spent = 0;
        changed = true;
      }
    }
  }
  return changed;
}
