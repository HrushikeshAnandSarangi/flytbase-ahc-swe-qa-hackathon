import type { IncidentCommand, IncidentCommandType } from '@cockpit/protocol';

export interface OutboxItem {
  cmdId: string;
  type: IncidentCommandType;
  data: unknown;
  clientTs: number;
  status: 'queued' | 'sending' | 'failed';
  error?: string;
}

export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback using crypto.getRandomValues (never Math.random for IDs)
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  buf[6] = (buf[6] & 0x0f) | 0x40;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const hex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const memoryFallback = new Map<string, string>();

export function safeStorageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

export function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memoryFallback.set(key, value);
  }
}

export function safeStorageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    memoryFallback.delete(key);
  }
}

export function loadOutbox(incidentId: string): OutboxItem[] {
  const raw = safeStorageGet(`lir.outbox.${incidentId}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as OutboxItem[];
    if (!Array.isArray(parsed)) return [];
    // On page reload, any previously 'sending' item must return to 'queued' for retry with same cmdId
    return parsed.map((item) => (item.status === 'sending' ? { ...item, status: 'queued' } : item));
  } catch {
    return [];
  }
}

export function saveOutbox(incidentId: string, items: OutboxItem[]): void {
  safeStorageSet(`lir.outbox.${incidentId}`, JSON.stringify(items));
}

export function toCommand(item: OutboxItem): IncidentCommand {
  return {
    cmdId: item.cmdId,
    type: item.type,
    data: item.data,
    clientTs: item.clientTs,
  };
}
