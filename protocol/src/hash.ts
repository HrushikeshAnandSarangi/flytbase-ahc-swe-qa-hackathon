import type { IncidentEvent } from './incident.js';

/**
 * Deterministic canonical JSON serialization with object keys sorted
 * recursively and no whitespace. Used for hash-chain computation/verification.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined || typeof item === 'function' || typeof item === 'symbol' ? 'null' : canonicalJson(item)));
    return `[${items.join(',')}]`;
  }
  if (t === 'object') {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec)
      .filter((k) => rec[k] !== undefined && typeof rec[k] !== 'function' && typeof rec[k] !== 'symbol')
      .sort();
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`);
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

export function eventHashPayload(event: Omit<IncidentEvent, 'hash'>): string {
  return canonicalJson({
    seq: event.seq,
    id: event.id,
    ts: event.ts,
    type: event.type,
    actor: event.actor,
    data: event.data,
    prev: event.prev,
  });
}
