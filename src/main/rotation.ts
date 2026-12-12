import type { AgentRole } from "../shared/types";
import { refreshKeyLimits, resetMinutesFor, type RotationState } from "../shared/rotation";

/**
 * Applies the per-key reset schedule to persisted rotation counters: the first
 * reset happens after the key's own interval, then strictly every 7 days.
 * Mutates `store` and returns true when anything changed, so the caller can
 * persist it. Runs on startup and before reporting status, so a restart never
 * "forgets" that a key rolled back into the pool — or that a reset is due.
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
    if (!role) continue;
    for (const [providerId, key] of Object.entries(state.keys ?? {})) {
      if (refreshKeyLimits(key, resetMinutesFor(role, providerId), now)) changed = true;
    }
  }
  return changed;
}