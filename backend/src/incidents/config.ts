export const INCIDENT_TIMINGS = {
  START_IDEMPOTENCY_WINDOW_MS: 10_000,
  DRONE_POS_MIN_MS: 2_000,
  DRONE_POS_MIN_M: 3,
  DRONE_POS_MAX_MS: 15_000,
  PARTICIPANT_LOC_MIN_MS: 5_000,
  PARTICIPANT_LOC_MIN_M: 5,
  PARTICIPANT_LOC_MAX_MS: 30_000,
  PARTICIPANT_LOC_COALESCE_MS: 1_000,
  PARTICIPANT_JUMP_SPEED_MPS: 100,
  PARTICIPANT_JUMP_MAX_AGE_MS: 30_000,
  PRESENCE_TIMEOUT_MS: 20_000,
  PRESENCE_SWEEP_MS: 5_000,
  FRESHNESS_WATCH_MS: 1_000,
  CMD_CACHE_PER_PARTICIPANT: 500,
  RECENT_JOIN_SECRET_TTL_MS: 60_000,
} as const;

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
