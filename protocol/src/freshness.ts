import type { FreshnessState } from './incident.js';

export interface FreshnessRule {
  delayedAfterLagMs: number;
  staleAfterMs: number;
  unavailableGraceMs: number;
  minFps?: number;
}

export const FRESHNESS = {
  dronePosition: {
    delayedAfterLagMs: 2000,
    staleAfterMs: 5000,
    unavailableGraceMs: 10_000,
  },
  droneHeartbeat: {
    delayedAfterLagMs: 2000,
    staleAfterMs: 5000,
    unavailableGraceMs: 10_000,
  },
  droneTelemetry: {
    delayedAfterLagMs: 2000,
    staleAfterMs: 5000,
    unavailableGraceMs: 10_000,
  },
  participantLocation: {
    delayedAfterLagMs: 6000,
    staleAfterMs: 15_000,
    unavailableGraceMs: 0,
  },
  video: {
    delayedAfterLagMs: 1500,
    staleAfterMs: 3000,
    unavailableGraceMs: 10_000,
    minFps: 10,
  },
  participantDisconnectStaleMs: 20_000,
} as const;

export interface FreshnessInput {
  /** Clock-offset-corrected "server now" in ms epoch. */
  now: number;
  viewerConnected: boolean;
  sourceLinkUp: boolean;
  hasSource: boolean;
  everReceived: boolean;
  firstExpectedAt: number | null;
  /** When the last NEW (non-retained-replay) update arrived (gateway/server time). */
  lastUpdateTs: number | null;
  /** Source timestamp if the payload carries one. */
  lastSrcTs: number | null;
  /** Original gateway timestamp of the last received payload (preserved across retained replays). */
  lastGwTs: number | null;
  rule: FreshnessRule;
  /** Optional video playback FPS over the last 3s window. */
  videoFps?: number | null;
  /** Optional video buffered lag in ms. */
  videoBufferedLagMs?: number | null;
}

export interface FreshnessResult {
  state: FreshnessState;
  ageMs: number | null;
  lagMs: number | null;
  reason: string;
}

const STATE_SEVERITY: Record<FreshnessState, number> = {
  disconnected: 4,
  unavailable: 3,
  stale: 2,
  delayed: 1,
  live: 0,
};

/**
 * Pure freshness classifier shared across backend and frontend.
 * Precedence: disconnected > unavailable > stale > delayed > live.
 */
export function classifyFreshness(i: FreshnessInput): FreshnessResult {
  const effectiveTs = i.lastUpdateTs ?? i.lastGwTs;
  const ageMs = effectiveTs !== null ? Math.max(0, i.now - effectiveTs) : null;
  const lagMs =
    i.lastGwTs !== null && i.lastSrcTs !== null ? Math.max(0, i.lastGwTs - i.lastSrcTs) : null;

  // 1. disconnected
  if (!i.viewerConnected) {
    return {
      state: 'disconnected',
      ageMs,
      lagMs,
      reason: 'Viewer socket disconnected',
    };
  }
  if (!i.sourceLinkUp) {
    return {
      state: 'disconnected',
      ageMs,
      lagMs,
      reason: 'Source link disconnected',
    };
  }

  // 2. unavailable
  if (!i.hasSource) {
    return {
      state: 'unavailable',
      ageMs,
      lagMs,
      reason: 'Source unavailable or disabled',
    };
  }
  if (!i.everReceived) {
    if (i.rule.unavailableGraceMs === 0) {
      return {
        state: 'unavailable',
        ageMs: null,
        lagMs: null,
        reason: 'Never reported',
      };
    }
    const waitMs = i.firstExpectedAt !== null ? Math.max(0, i.now - i.firstExpectedAt) : i.rule.unavailableGraceMs;
    if (waitMs >= i.rule.unavailableGraceMs) {
      return {
        state: 'unavailable',
        ageMs: null,
        lagMs: null,
        reason: `No update received within ${Math.round(i.rule.unavailableGraceMs / 1000)}s grace period`,
      };
    }
    if (waitMs > i.rule.staleAfterMs) {
      return {
        state: 'stale',
        ageMs: waitMs,
        lagMs: null,
        reason: `Waiting for initial update (${Math.round(waitMs / 1000)}s elapsed)`,
      };
    }
    return {
      state: 'delayed',
      ageMs: waitMs,
      lagMs: null,
      reason: 'Awaiting initial update',
    };
  }

  // 3. stale
  if (ageMs === null) {
    return {
      state: 'stale',
      ageMs: null,
      lagMs,
      reason: 'No update timestamp available',
    };
  }
  if (ageMs > i.rule.staleAfterMs) {
    return {
      state: 'stale',
      ageMs,
      lagMs,
      reason: `No new update for ${Math.round(ageMs / 1000)}s (threshold ${Math.round(i.rule.staleAfterMs / 1000)}s)`,
    };
  }

  // 4. delayed
  if (
    i.videoFps !== undefined &&
    i.videoFps !== null &&
    i.rule.minFps !== undefined &&
    i.videoFps < i.rule.minFps
  ) {
    return {
      state: 'delayed',
      ageMs,
      lagMs,
      reason: `Low video frame rate (${i.videoFps.toFixed(1)} fps < ${i.rule.minFps} fps)`,
    };
  }
  if (
    i.videoBufferedLagMs !== undefined &&
    i.videoBufferedLagMs !== null &&
    i.videoBufferedLagMs > i.rule.delayedAfterLagMs
  ) {
    return {
      state: 'delayed',
      ageMs,
      lagMs: i.videoBufferedLagMs,
      reason: `Video buffered lag ${Math.round(i.videoBufferedLagMs)}ms`,
    };
  }
  if (lagMs !== null && lagMs > i.rule.delayedAfterLagMs) {
    return {
      state: 'delayed',
      ageMs,
      lagMs,
      reason: `Source lag ${Math.round(lagMs)}ms exceeds ${i.rule.delayedAfterLagMs}ms`,
    };
  }

  // 5. live
  return {
    state: 'live',
    ageMs,
    lagMs,
    reason: 'Updating within expected thresholds',
  };
}

export function worstFreshness(results: readonly FreshnessResult[]): FreshnessResult {
  if (results.length === 0) {
    return { state: 'unavailable', ageMs: null, lagMs: null, reason: 'No sources' };
  }
  let worst = results[0];
  for (let idx = 1; idx < results.length; idx++) {
    const cur = results[idx];
    if (STATE_SEVERITY[cur.state] > STATE_SEVERITY[worst.state]) {
      worst = cur;
    } else if (
      STATE_SEVERITY[cur.state] === STATE_SEVERITY[worst.state] &&
      (cur.ageMs ?? -1) > (worst.ageMs ?? -1)
    ) {
      worst = cur;
    }
  }
  return worst;
}
