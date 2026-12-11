/**
 * Bug / feature flag registry plumbing (Part 1 leaves FLAG_NAMES empty; all flags default false).
 */
export const FLAG_NAMES = [] as const;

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
