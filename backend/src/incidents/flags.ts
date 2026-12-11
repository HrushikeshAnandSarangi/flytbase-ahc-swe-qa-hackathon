/**
 * Switchable bug-injection flags (Part 2).
 * All flags default to false unless explicitly enabled via BUG_FLAGS env
 * or runtime POST /api/debug/flags (when DEBUG_ENDPOINTS is enabled).
 */
export const FLAG_NAMES = [
  'double_join_bug',
  'stale_as_live',
  'map_wrong_coords',
  'frozen_video_live',
  'unattached_drone_leak',
  'offline_queue_drop',
  'review_missing_audit',
  // Held-out probes (scenarios in incident.feature were not written specifically for these)
  'delivered_count_off_by_one',
  'unavailable_badge_as_live',
] as const;

export type FlagName = (typeof FLAG_NAMES)[number];

export class FlagRegistry {
  private active = new Map<string, boolean>();

  constructor(initialFlags: string[] = []) {
    this.reset(initialFlags);
  }

  flag(name: string): boolean {
    return this.active.get(name) === true;
  }

  all(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const name of FLAG_NAMES) {
      out[name] = this.flag(name);
    }
    for (const [k, v] of this.active) {
      if (v) out[k] = true;
    }
    return out;
  }

  setMany(patch: Record<string, boolean>): Record<string, boolean> {
    for (const [k, v] of Object.entries(patch)) {
      if (v) this.active.set(k, true);
      else this.active.delete(k);
    }
    return this.all();
  }

  reset(initialFlags: string[] = []): void {
    this.active.clear();
    for (const f of initialFlags) {
      if (f.trim()) this.active.set(f.trim(), true);
    }
  }
}

const defaultRegistry = new FlagRegistry(
  (process.env.BUG_FLAGS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

export function flag(name: string): boolean {
  return defaultRegistry.flag(name);
}

export function getFlags(): Record<string, boolean> {
  return defaultRegistry.all();
}

export function setFlags(patch: Record<string, boolean>): Record<string, boolean> {
  return defaultRegistry.setMany(patch);
}
