import { useEffect } from 'react';
import {
  classifyFreshness,
  type FreshnessInput,
  type FreshnessResult,
  type FreshnessState,
} from '@cockpit/protocol';

const SEVERITY: Record<FreshnessState, number> = {
  disconnected: 4,
  unavailable: 3,
  stale: 2,
  delayed: 1,
  live: 0,
};

export interface HysteresisTracker {
  current: FreshnessResult;
  pendingBetter: FreshnessState | null;
  pendingCount: number;
}

/**
 * Seam for freshness classification in the UI (§12.3).
 */
export function classifyFreshnessForDisplay(input: FreshnessInput, staleAsLiveBug = false): FreshnessResult {
  const res = classifyFreshness(input);
  if (staleAsLiveBug && res.state === 'stale') {
    return { ...res, state: 'live', reason: 'stale_as_live bug active' };
  }
  return res;
}

/**
 * Worse-state changes apply immediately; improvements require 2 consecutive
 * good evaluations to avoid flicker (§7.3).
 */
export function stepFreshnessHysteresis(
  prev: HysteresisTracker | undefined,
  next: FreshnessResult,
): HysteresisTracker {
  if (!prev) {
    return { current: next, pendingBetter: null, pendingCount: 0 };
  }
  const prevSev = SEVERITY[prev.current.state];
  const nextSev = SEVERITY[next.state];

  if (nextSev >= prevSev) {
    // Worse or same severity: apply immediately
    return { current: next, pendingBetter: null, pendingCount: 0 };
  }

  // Improvement: require 2 consecutive evaluations at the better (or better) state
  if (prev.pendingBetter === next.state || (prev.pendingBetter !== null && nextSev <= SEVERITY[prev.pendingBetter])) {
    const count = prev.pendingCount + 1;
    if (count >= 2) {
      return { current: next, pendingBetter: null, pendingCount: 0 };
    }
    return { current: { ...prev.current, ageMs: next.ageMs, lagMs: next.lagMs }, pendingBetter: next.state, pendingCount: count };
  }

  return {
    current: { ...prev.current, ageMs: next.ageMs, lagMs: next.lagMs },
    pendingBetter: next.state,
    pendingCount: 1,
  };
}

export function useFreshnessTicker(onTick: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    onTick();
    const id = setInterval(onTick, 1000);
    return () => clearInterval(id);
  }, [onTick, active]);
}
