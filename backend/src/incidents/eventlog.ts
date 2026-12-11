import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyIncidentState,
  eventHashPayload,
  foldEvents,
  type IncidentEvent,
  type IncidentState,
} from '@cockpit/protocol';

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashSecret(secret: string): string {
  return sha256Hex(secret);
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length !== bb.length || ba.length === 0) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function randomTokenBase64Url(numBytes: number): string {
  return randomBytes(numBytes).toString('base64url');
}

export function randomBase32Id(prefix: string, length = 12): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return `${prefix}${out}`;
}

export interface IncidentDiskMeta {
  id: string;
  joinTokenHash: string;
  reviewKeyHash: string;
  createdAt: number;
  endedAt: number | null;
  participantKeyHashes: Record<string, string>;
  clientJoinIds: Record<string, string>;
}

export interface LoadedIncidentRecord {
  meta: IncidentDiskMeta;
  state: IncidentState;
  lastHash: string;
  events: IncidentEvent[];
  corrupt: boolean;
}

export type VerifyResult =
  | { ok: true; count: number }
  | { ok: false; brokenAtSeq: number };

export class EventLogStore {
  readonly incidentsRoot: string;

  constructor(readonly dataDir: string) {
    this.incidentsRoot = path.join(dataDir, 'incidents');
    fs.mkdirSync(this.incidentsRoot, { recursive: true });
  }

  incidentDir(incidentId: string): string {
    return path.join(this.incidentsRoot, incidentId);
  }

  metaPath(incidentId: string): string {
    return path.join(this.incidentDir(incidentId), 'meta.json');
  }

  eventsPath(incidentId: string): string {
    return path.join(this.incidentDir(incidentId), 'events.jsonl');
  }

  createIncidentStorage(meta: IncidentDiskMeta): void {
    const dir = this.incidentDir(meta.id);
    fs.mkdirSync(dir, { recursive: true });
    this.saveMeta(meta);
    const ep = this.eventsPath(meta.id);
    if (!fs.existsSync(ep)) {
      fs.writeFileSync(ep, '', 'utf8');
    }
  }

  saveMeta(meta: IncidentDiskMeta): void {
    const mp = this.metaPath(meta.id);
    fs.writeFileSync(mp, JSON.stringify(meta, null, 2), 'utf8');
  }

  appendEvent<T extends string, P>(
    incidentId: string,
    lastSeq: number,
    lastTs: number,
    lastHash: string,
    input: { type: T; actor: string | null; data: P },
  ): IncidentEvent<T, P> {
    const seq = lastSeq + 1;
    const ts = Math.max(Date.now(), lastTs);
    const prev = lastSeq === 0 ? 'GENESIS' : lastHash;
    const id = randomBase32Id('evt_', 12);
    const unsigned: Omit<IncidentEvent<T, P>, 'hash'> = {
      seq,
      id,
      ts,
      type: input.type,
      actor: input.actor,
      data: input.data,
      prev,
    };
    const hash = sha256Hex(eventHashPayload(unsigned));
    const event: IncidentEvent<T, P> = { ...unsigned, hash };
    fs.appendFileSync(this.eventsPath(incidentId), JSON.stringify(event) + '\n', 'utf8');
    console.log(`[inc ${incidentId}] seq=${seq} type=${input.type} actor=${input.actor ?? '-'}`);
    return event;
  }

  readAllEventsRaw(incidentId: string): { valid: IncidentEvent[]; corruptAtSeq: number | null; lastHash: string } {
    const ep = this.eventsPath(incidentId);
    if (!fs.existsSync(ep)) {
      return { valid: [], corruptAtSeq: null, lastHash: 'GENESIS' };
    }
    const content = fs.readFileSync(ep, 'utf8');
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const valid: IncidentEvent[] = [];
    let expectedSeq = 1;
    let prevHash = 'GENESIS';
    let prevTs = 0;

    for (const line of lines) {
      let ev: IncidentEvent;
      try {
        ev = JSON.parse(line) as IncidentEvent;
      } catch {
        return { valid, corruptAtSeq: expectedSeq, lastHash: prevHash };
      }
      if (
        typeof ev.seq !== 'number' ||
        ev.seq !== expectedSeq ||
        typeof ev.ts !== 'number' ||
        ev.ts < prevTs ||
        ev.prev !== prevHash ||
        typeof ev.hash !== 'string'
      ) {
        return { valid, corruptAtSeq: expectedSeq, lastHash: prevHash };
      }
      const computed = sha256Hex(
        eventHashPayload({
          seq: ev.seq,
          id: ev.id,
          ts: ev.ts,
          type: ev.type,
          actor: ev.actor,
          data: ev.data,
          prev: ev.prev,
        }),
      );
      if (!timingSafeEqualHex(computed, ev.hash)) {
        return { valid, corruptAtSeq: ev.seq, lastHash: prevHash };
      }
      valid.push(ev);
      prevHash = ev.hash;
      prevTs = ev.ts;
      expectedSeq += 1;
    }
    return { valid, corruptAtSeq: null, lastHash: prevHash };
  }

  verifyChain(incidentId: string): VerifyResult {
    const { valid, corruptAtSeq } = this.readAllEventsRaw(incidentId);
    if (corruptAtSeq !== null) {
      return { ok: false, brokenAtSeq: corruptAtSeq };
    }
    return { ok: true, count: valid.length };
  }

  lockReadOnly(incidentId: string): void {
    const ep = this.eventsPath(incidentId);
    try {
      if (fs.existsSync(ep)) fs.chmodSync(ep, 0o444);
    } catch {
      // Ignore chmod quirks on host filesystems that restrict mode bits.
    }
  }

  loadAll(): LoadedIncidentRecord[] {
    if (!fs.existsSync(this.incidentsRoot)) return [];
    const entries = fs.readdirSync(this.incidentsRoot, { withFileTypes: true });
    const loaded: LoadedIncidentRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const mp = this.metaPath(entry.name);
      if (!fs.existsSync(mp)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(mp, 'utf8')) as IncidentDiskMeta;
        const { valid, corruptAtSeq, lastHash } = this.readAllEventsRaw(meta.id);
        if (corruptAtSeq !== null) {
          console.error(
            `[eventlog] CORRUPT LOG DETECTED for incident ${meta.id} at seq=${corruptAtSeq}; loaded ${valid.length} valid events`,
          );
        }
        const initial = createEmptyIncidentState(meta.id);
        const state = valid.length > 0 ? foldEvents(valid, initial) : initial;
        loaded.push({
          meta,
          state,
          lastHash,
          events: valid,
          corrupt: corruptAtSeq !== null,
        });
      } catch (e) {
        console.error(`[eventlog] failed to load incident ${entry.name}: ${(e as Error).message}`);
      }
    }
    return loaded;
  }

  wipeAll(): void {
    if (!fs.existsSync(this.incidentsRoot)) return;
    const entries = fs.readdirSync(this.incidentsRoot, { withFileTypes: true });
    for (const entry of entries) {
      const ep = path.join(this.incidentsRoot, entry.name, 'events.jsonl');
      try {
        if (fs.existsSync(ep)) fs.chmodSync(ep, 0o644);
      } catch {
        // ignore
      }
    }
    fs.rmSync(this.incidentsRoot, { recursive: true, force: true });
    fs.mkdirSync(this.incidentsRoot, { recursive: true });
  }
}
