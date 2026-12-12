import type { AgentRole } from "./types";

/** One week in milliseconds — the periodic limit refresh interval. */
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Persistent per-key counters for one role (kept across messages and restarts). */
export interface RotationKeyState {
  /** Tokens spent on this key since the last reset. */
  spent: number;
  /** Timestamp of the last request made with this key. */
  lastUsed: number;
  /** True after the first (per-key minutes) reset; later resets are weekly. */
  firstResetDone?: boolean;
  /** Timestamp of the next weekly reset (set after the first reset). */
  nextResetAt?: number;
}

/** Persistent rotation counters for a role. */
export interface RotationState {
  /** Provider ids in rotation order. */
  order: string[];
  /** Per-provider counters, keyed by provider id. */
  keys: Record<string, RotationKeyState>;
  /** Current position in `order`. */
  index: number;
  /** When the key was last switched (for time-based rotation). */
  lastSwitch: number;
}

/** Per-key reset interval: an explicit per-API value wins over the role default. */
export function resetMinutesFor(
  role: Pick<AgentRole, "rotateResetMinutes" | "resetMinutesByProvider"> | undefined,
  providerId: string,
): number {
  if (!role) return 0;
  const perKey = role.resetMinutesByProvider?.[providerId];
  return perKey && perKey > 0 ? perKey : role.rotateResetMinutes ?? 0;
}

/**
 * Applies scheduled limit resets to one key. The first reset happens
 * `resetMinutes` after the key's last use; after that the key refreshes
 * strictly every 7 days. Mutates `key`; returns true when anything changed.
 */
export function refreshKeyLimits(
  key: RotationKeyState,
  resetMinutes: number,
  now: number,
): boolean {
  if (key.firstResetDone && key.nextResetAt) {
    if (now < key.nextResetAt) return false;
    // Catch up on any weekly resets that elapsed while the app was closed.
    while (key.nextResetAt <= now) {
      key.spent = 0;
      key.nextResetAt += WEEK_MS;
    }
    return true;
  }
  if (resetMinutes > 0 && key.lastUsed > 0 && now - key.lastUsed >= resetMinutes * 60000) {
    key.spent = 0;
    key.firstResetDone = true;
    key.nextResetAt = now + WEEK_MS;
    return true;
  }
  return false;
}