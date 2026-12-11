import { randomUUID } from 'node:crypto';
import {
  createEmptyIncidentState,
  INCIDENT_LIMITS,
  reduceEvent,
  type AnnotationCreatedData,
  type AnnotationKind,
  type AnnotationUpdatedData,
  type ChatMessage,
  type ConnectionState,
  type ContextRef,
  type CreateIncidentRequest,
  type CreateIncidentResponse,
  type DeviceInfo,
  type DroneRequest,
  type Geometry,
  type IncidentCommand,
  type IncidentCommandAck,
  type IncidentEvent,
  type IncidentState,
  type JoinIncidentRequest,
  type JoinIncidentResponse,
  type JoinInfoResponse,
  type LatLng,
  type MessageScope,
  type ParticipantRole,
  type Share,
} from '@cockpit/protocol';
import { haversineMeters, INCIDENT_TIMINGS } from './config.js';
import { flag } from './flags.js';
import {
  EventLogStore,
  hashSecret,
  randomBase32Id,
  randomTokenBase64Url,
  timingSafeEqualHex,
  type IncidentDiskMeta,
  type VerifyResult,
} from './eventlog.js';
import { MediaStore } from './media.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

export interface IncidentEntry {
  meta: IncidentDiskMeta;
  state: IncidentState;
  lastHash: string;
  events: IncidentEvent[];
  corrupt: boolean;
  cmdCache: Map<string, Array<{ cmdId: string; ack: IncidentCommandAck }>>;
  lastLoggedParticipantLoc: Map<string, { lat: number; lng: number; ts: number }>;
  lastLiveParticipantLoc: Map<string, { lat: number; lng: number; ts: number }>;
  lastPresenceActivity: Map<string, number>;
}

export interface IncidentServiceDeps {
  dataDir: string;
  simDevices: () => Promise<DeviceInfo[]>;
  initialSimConnected?: () => boolean;
}

export interface IncidentServiceHooks {
  onEvent?: (incidentId: string, event: IncidentEvent, state: IncidentState) => void;
  onIncidentEnded?: (incidentId: string, endedAt: number) => void;
  onDroneAttachChanged?: (incidentId: string, deviceId: string, attached: boolean) => void;
  onParticipantLiveLocation?: (
    incidentId: string,
    participantId: string,
    payload: { lat: number; lng: number; accuracy: number | null; heading: number | null },
    clientTs: number | null,
  ) => void;
}

export interface MetricsSnapshot {
  eventsAppended: number;
  commandsAccepted: number;
  commandsRejected: number;
  reconnects: number;
  eventsByType: Record<string, number>;
}

const VALID_ROLES = new Set<ParticipantRole>(['operator', 'field', 'remote']);
const VALID_ANN_KINDS = new Set<AnnotationKind>([
  'hazard',
  'no_go',
  'staging',
  'search_area',
  'route',
  'person',
  'poi',
]);

function isValidLatLng(p: unknown): p is LatLng {
  if (!p || typeof p !== 'object') return false;
  const r = p as Record<string, unknown>;
  return (
    typeof r.lat === 'number' &&
    typeof r.lng === 'number' &&
    Number.isFinite(r.lat) &&
    Number.isFinite(r.lng) &&
    r.lat >= -90 &&
    r.lat <= 90 &&
    r.lng >= -180 &&
    r.lng <= 180
  );
}

function validateGeometry(g: unknown): g is Geometry {
  if (!g || typeof g !== 'object') return false;
  const geom = g as Record<string, unknown>;
  if (geom.type === 'point') return isValidLatLng(geom.at);
  if (geom.type === 'line') {
    return (
      Array.isArray(geom.points) &&
      geom.points.length >= 2 &&
      geom.points.length <= INCIDENT_LIMITS.MAX_VERTICES &&
      geom.points.every(isValidLatLng)
    );
  }
  if (geom.type === 'area') {
    return (
      Array.isArray(geom.ring) &&
      geom.ring.length >= 3 &&
      geom.ring.length <= INCIDENT_LIMITS.MAX_VERTICES &&
      geom.ring.every(isValidLatLng)
    );
  }
  return false;
}

export class IncidentService {
  readonly logStore: EventLogStore;
  readonly mediaStore: MediaStore;
  readonly incidents = new Map<string, IncidentEntry>();
  private joinTokenHashToId = new Map<string, string>();
  private recentStarts = new Map<string, { expiresAt: number; response: CreateIncidentResponse }>();
  private recentJoinSecrets = new Map<string, { expiresAt: number; response: JoinIncidentResponse }>();
  private hooks: IncidentServiceHooks = {};
  readonly metrics: MetricsSnapshot = {
    eventsAppended: 0,
    commandsAccepted: 0,
    commandsRejected: 0,
    reconnects: 0,
    eventsByType: {},
  };

  constructor(private deps: IncidentServiceDeps) {
    this.logStore = new EventLogStore(deps.dataDir);
    this.mediaStore = new MediaStore(this.logStore.incidentsRoot);
    this.loadFromDisk();
  }

  setHooks(hooks: IncidentServiceHooks): void {
    this.hooks = hooks;
  }

  private loadFromDisk(): void {
    const records = this.logStore.loadAll();
    for (const rec of records) {
      const entry: IncidentEntry = {
        meta: rec.meta,
        state: rec.state,
        lastHash: rec.lastHash,
        events: rec.events,
        corrupt: rec.corrupt,
        cmdCache: new Map(),
        lastLoggedParticipantLoc: new Map(),
        lastLiveParticipantLoc: new Map(),
        lastPresenceActivity: new Map(),
      };
      for (const p of Object.values(entry.state.participants)) {
        if (p.location) {
          entry.lastLoggedParticipantLoc.set(p.id, { lat: p.location.lat, lng: p.location.lng, ts: p.location.ts });
          entry.lastLiveParticipantLoc.set(p.id, { lat: p.location.lat, lng: p.location.lng, ts: p.location.ts });
        }
        if (p.lastSeenAt) entry.lastPresenceActivity.set(p.id, p.lastSeenAt);
      }
      this.incidents.set(rec.meta.id, entry);
      this.joinTokenHashToId.set(rec.meta.joinTokenHash, rec.meta.id);
    }
  }

  reloadFromDisk(): void {
    this.incidents.clear();
    this.joinTokenHashToId.clear();
    this.recentStarts.clear();
    this.recentJoinSecrets.clear();
    this.loadFromDisk();
  }

  resetAll(): void {
    this.logStore.wipeAll();
    this.incidents.clear();
    this.joinTokenHashToId.clear();
    this.recentStarts.clear();
    this.recentJoinSecrets.clear();
  }

  // --- Auth & Seam Helpers (§12.3) ---

  authorizeToken(joinToken: string): IncidentEntry | null {
    if (!joinToken || typeof joinToken !== 'string') return null;
    const h = hashSecret(joinToken);
    const id = this.joinTokenHashToId.get(h);
    if (!id) return null;
    const inc = this.incidents.get(id);
    if (!inc) return null;
    return timingSafeEqualHex(inc.meta.joinTokenHash, h) ? inc : null;
  }

  authorizeParticipant(inc: IncidentEntry, participantKey: string): string | null {
    if (!participantKey || typeof participantKey !== 'string') return null;
    const keyHash = hashSecret(participantKey);
    for (const [pid, storedHash] of Object.entries(inc.meta.participantKeyHashes)) {
      if (timingSafeEqualHex(storedHash, keyHash)) {
        const p = inc.state.participants[pid];
        if (!p || p.presence === 'left') return null;
        return pid;
      }
    }
    return null;
  }

  authorizeReview(inc: IncidentEntry, key: string, kind: 'rk' | 'pk'): boolean {
    if (!key || typeof key !== 'string') return false;
    const keyHash = hashSecret(key);
    if (kind === 'rk') {
      return timingSafeEqualHex(inc.meta.reviewKeyHash, keyHash);
    }
    for (const [pid, storedHash] of Object.entries(inc.meta.participantKeyHashes)) {
      if (timingSafeEqualHex(storedHash, keyHash)) {
        return inc.state.participants[pid]?.isOwner === true;
      }
    }
    return false;
  }

  canJoin(inc: IncidentEntry): { ok: true } | { ok: false; status: number; code: string; message: string } {
    if (inc.state.meta.status === 'ended' || inc.meta.endedAt !== null) {
      return { ok: false, status: 410, code: 'ended', message: 'This incident has ended' };
    }
    if (Object.keys(inc.state.participants).length >= INCIDENT_LIMITS.MAX_PARTICIPANTS) {
      return { ok: false, status: 400, code: 'participant_limit', message: 'Incident participant limit reached' };
    }
    return { ok: true };
  }

  dedupeParticipant(inc: IncidentEntry, clientJoinId: string): string | null {
    if (flag('double_join_bug')) return null;
    return inc.meta.clientJoinIds[clientJoinId] ?? null;
  }

  applyIncomingEvent(inc: IncidentEntry, event: IncidentEvent): IncidentState {
    return reduceEvent(inc.state, event);
  }

  recordEvent<T extends string, P>(
    inc: IncidentEntry,
    type: T,
    actor: string | null,
    data: P,
  ): IncidentEvent<T, P> {
    const event = this.logStore.appendEvent(inc.meta.id, inc.state.lastSeq, inc.state.lastEventTs, inc.lastHash, {
      type,
      actor,
      data,
    });
    inc.lastHash = event.hash;
    inc.events.push(event);
    inc.state = this.applyIncomingEvent(inc, event);
    this.metrics.eventsAppended += 1;
    this.metrics.eventsByType[type] = (this.metrics.eventsByType[type] ?? 0) + 1;
    this.hooks.onEvent?.(inc.meta.id, event, inc.state);
    return event;
  }

  computeAudience(state: IncidentState, scope: MessageScope, recipients: string[]): string[] {
    const joined = Object.values(state.participants)
      .filter((p) => p.presence === 'joined')
      .map((p) => p.id);
    if (scope === 'all') return joined;
    const joinedSet = new Set(joined);
    return Array.from(new Set(recipients.filter((id) => joinedSet.has(id))));
  }

  markDelivered(inc: IncidentEntry, messageId: string, participantId: string): boolean {
    const msg = inc.state.messages[messageId];
    if (!msg) return false;
    if (msg.receipts[participantId]?.deliveredAt !== undefined) return false;
    this.recordEvent(inc, 'message.delivered', participantId, { messageId, participantId });
    return true;
  }

  endIncidentCleanup(inc: IncidentEntry): void {
    inc.meta.endedAt = inc.state.meta.endedAt ?? Date.now();
    this.logStore.saveMeta(inc.meta);
    this.logStore.lockReadOnly(inc.meta.id);
    for (const d of Object.values(inc.state.drones)) {
      this.hooks.onDroneAttachChanged?.(inc.meta.id, d.deviceId, false);
    }
    this.hooks.onIncidentEnded?.(inc.meta.id, inc.meta.endedAt);
  }

  resumeFromSeq(
    inc: IncidentEntry,
    lastSeq: number,
  ): { kind: 'events'; events: IncidentEvent[] } | { kind: 'snapshot'; state: IncidentState; lastSeq: number } {
    if (
      typeof lastSeq !== 'number' ||
      !Number.isInteger(lastSeq) ||
      lastSeq < 0 ||
      lastSeq > inc.state.lastSeq ||
      inc.state.lastSeq - lastSeq > INCIDENT_LIMITS.MAX_REPLAY_GAP
    ) {
      return { kind: 'snapshot', state: inc.state, lastSeq: inc.state.lastSeq };
    }
    return {
      kind: 'events',
      events: inc.events.filter((e) => e.seq > lastSeq),
    };
  }

  // --- Lifecycle & REST handlers ---

  async createIncident(body: CreateIncidentRequest): Promise<{ created: boolean; body: CreateIncidentResponse }> {
    const now = Date.now();
    for (const [k, v] of this.recentStarts) {
      if (v.expiresAt <= now) this.recentStarts.delete(k);
    }
    if (body.clientStartId) {
      const cached = this.recentStarts.get(body.clientStartId);
      if (cached) return { created: false, body: cached.response };
    }

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : '';
    const ownerOrg = typeof body.ownerOrg === 'string' ? body.ownerOrg.trim() : '';
    const ownerRole: ParticipantRole = body.ownerRole && VALID_ROLES.has(body.ownerRole) ? body.ownerRole : 'operator';

    if (!title || title.length > INCIDENT_LIMITS.TITLE_MAX) {
      throw new HttpError(400, 'validation_error', 'title is required (1..80 chars)', 'title');
    }
    if (!ownerName || ownerName.length > INCIDENT_LIMITS.NAME_MAX) {
      throw new HttpError(400, 'validation_error', 'ownerName is required (1..60 chars)', 'ownerName');
    }
    if (ownerOrg.length > INCIDENT_LIMITS.ORG_MAX) {
      throw new HttpError(400, 'validation_error', 'ownerOrg must be <= 60 chars', 'ownerOrg');
    }
    if (body.location !== undefined && !isValidLatLng(body.location)) {
      throw new HttpError(400, 'validation_error', 'Invalid incident location coordinates', 'location');
    }

    const requestedDrones = Array.isArray(body.droneIds) ? Array.from(new Set(body.droneIds)) : [];
    let availableDrones: DeviceInfo[] = [];
    if (requestedDrones.length > 0) {
      availableDrones = (await this.deps.simDevices()).filter((d) => d.type === 'drone');
      const byId = new Map(availableDrones.map((d) => [d.id, d]));
      for (const did of requestedDrones) {
        if (!byId.has(did)) {
          throw new HttpError(400, 'invalid_drone', `Unknown drone: ${did}`, 'droneIds');
        }
      }
    }

    const incidentId = randomUUID();
    const joinToken = randomTokenBase64Url(16);
    const reviewKey = randomTokenBase64Url(24);
    const participantId = randomBase32Id('pid_', 12);
    const participantKey = randomTokenBase64Url(24);

    const meta: IncidentDiskMeta = {
      id: incidentId,
      joinTokenHash: hashSecret(joinToken),
      reviewKeyHash: hashSecret(reviewKey),
      createdAt: now,
      endedAt: null,
      participantKeyHashes: {
        [participantId]: hashSecret(participantKey),
      },
      clientJoinIds: {},
    };
    this.logStore.createIncidentStorage(meta);

    const inc: IncidentEntry = {
      meta,
      state: createEmptyIncidentState(incidentId),
      lastHash: 'GENESIS',
      events: [],
      corrupt: false,
      cmdCache: new Map(),
      lastLoggedParticipantLoc: new Map(),
      lastLiveParticipantLoc: new Map(),
      lastPresenceActivity: new Map(),
    };
    this.incidents.set(incidentId, inc);
    this.joinTokenHashToId.set(meta.joinTokenHash, incidentId);

    this.recordEvent(inc, 'incident.started', participantId, {
      incidentId,
      title,
      location: body.location
        ? {
            lat: body.location.lat,
            lng: body.location.lng,
            label: typeof body.location.label === 'string' ? body.location.label.slice(0, INCIDENT_LIMITS.LABEL_MAX) : undefined,
          }
        : undefined,
    });

    this.recordEvent(inc, 'participant.joined', participantId, {
      participantId,
      name: ownerName,
      org: ownerOrg,
      role: ownerRole,
      isOwner: true,
    });

    if (this.deps.initialSimConnected) {
      const simState: ConnectionState = this.deps.initialSimConnected() ? 'connected' : 'disconnected';
      if (simState === 'disconnected') {
        this.recordEvent(inc, 'source.status', null, { source: 'simulator', state: 'disconnected' });
      }
    }

    const byId = new Map(availableDrones.map((d) => [d.id, d]));
    for (const did of requestedDrones) {
      const d = byId.get(did)!;
      this.recordEvent(inc, 'drone.attached', participantId, { deviceId: d.id, name: d.name });
      this.hooks.onDroneAttachChanged?.(incidentId, d.id, true);
    }

    const response: CreateIncidentResponse = {
      incidentId,
      joinToken,
      joinUrlPath: `/i/${joinToken}`,
      reviewKey,
      reviewUrlPath: `/review/${incidentId}?rk=${reviewKey}`,
      participantId,
      participantKey,
    };
    if (body.clientStartId) {
      this.recentStarts.set(body.clientStartId, {
        expiresAt: now + INCIDENT_TIMINGS.START_IDEMPOTENCY_WINDOW_MS,
        response,
      });
    }
    return { created: true, body: response };
  }

  getJoinInfo(joinToken: string): JoinInfoResponse {
    const inc = this.authorizeToken(joinToken);
    if (!inc) throw new HttpError(404, 'not_found', 'Incident not found');
    if (inc.state.meta.status === 'ended') throw new HttpError(410, 'ended', 'This incident has ended');
    const participantCount = Object.values(inc.state.participants).filter((p) => p.presence === 'joined').length;
    const drones = Object.values(inc.state.drones).filter((d) => d.detachedAt === null).length;
    return {
      title: inc.state.meta.title,
      status: inc.state.meta.status,
      participantCount,
      drones,
    };
  }

  joinIncident(joinToken: string, body: JoinIncidentRequest): { created: boolean; body: JoinIncidentResponse } {
    const inc = this.authorizeToken(joinToken);
    if (!inc) throw new HttpError(404, 'not_found', 'Incident not found');
    const check = this.canJoin(inc);
    if (!check.ok) throw new HttpError(check.status, check.code, check.message);

    const clientJoinId = typeof body.clientJoinId === 'string' ? body.clientJoinId.trim() : '';
    if (!clientJoinId) {
      throw new HttpError(400, 'validation_error', 'clientJoinId is required', 'clientJoinId');
    }

    const now = Date.now();
    for (const [k, v] of this.recentJoinSecrets) {
      if (v.expiresAt <= now) this.recentJoinSecrets.delete(k);
    }

    const existingPid = this.dedupeParticipant(inc, clientJoinId);
    if (existingPid) {
      const cacheKey = `${inc.meta.id}:${clientJoinId}`;
      const cached = this.recentJoinSecrets.get(cacheKey);
      if (cached) {
        return { created: false, body: cached.response };
      }
      // Rotate key safely if secret cache expired while preserving the single participant record
      const rotatedKey = randomTokenBase64Url(24);
      inc.meta.participantKeyHashes[existingPid] = hashSecret(rotatedKey);
      this.logStore.saveMeta(inc.meta);
      const response: JoinIncidentResponse = {
        incidentId: inc.meta.id,
        participantId: existingPid,
        participantKey: rotatedKey,
      };
      this.recentJoinSecrets.set(cacheKey, {
        expiresAt: now + INCIDENT_TIMINGS.RECENT_JOIN_SECRET_TTL_MS,
        response,
      });
      return { created: false, body: response };
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const org = typeof body.org === 'string' ? body.org.trim() : '';
    const role = body.role;
    if (!name || name.length > INCIDENT_LIMITS.NAME_MAX) {
      throw new HttpError(400, 'validation_error', 'name is required (1..60 chars)', 'name');
    }
    if (org.length > INCIDENT_LIMITS.ORG_MAX) {
      throw new HttpError(400, 'validation_error', 'org must be <= 60 chars', 'org');
    }
    if (!VALID_ROLES.has(role)) {
      throw new HttpError(400, 'validation_error', 'role must be operator, field, or remote', 'role');
    }

    const participantId = randomBase32Id('pid_', 12);
    const participantKey = randomTokenBase64Url(24);
    inc.meta.participantKeyHashes[participantId] = hashSecret(participantKey);
    inc.meta.clientJoinIds[clientJoinId] = participantId;
    this.logStore.saveMeta(inc.meta);

    this.recordEvent(inc, 'participant.joined', participantId, {
      participantId,
      name,
      org,
      role,
      isOwner: false,
    });

    const response: JoinIncidentResponse = {
      incidentId: inc.meta.id,
      participantId,
      participantKey,
    };
    this.recentJoinSecrets.set(`${inc.meta.id}:${clientJoinId}`, {
      expiresAt: now + INCIDENT_TIMINGS.RECENT_JOIN_SECRET_TTL_MS,
      response,
    });
    return { created: true, body: response };
  }

  getIncident(incidentId: string): IncidentEntry | null {
    return this.incidents.get(incidentId) ?? null;
  }

  verifyIncident(incidentId: string): VerifyResult {
    return this.logStore.verifyChain(incidentId);
  }

  // --- Commands ---

  async executeCommand(
    incidentId: string,
    participantId: string,
    cmd: IncidentCommand,
  ): Promise<IncidentCommandAck> {
    const inc = this.incidents.get(incidentId);
    if (!inc) return { ok: false, error: 'not_found' };
    if (inc.state.meta.status === 'ended') {
      this.metrics.commandsRejected += 1;
      return { ok: false, error: 'incident_ended' };
    }
    const actor = inc.state.participants[participantId];
    if (!actor || actor.presence === 'left') {
      this.metrics.commandsRejected += 1;
      return { ok: false, error: 'participant_not_active' };
    }
    if (!cmd || typeof cmd.cmdId !== 'string' || !cmd.cmdId || typeof cmd.type !== 'string') {
      this.metrics.commandsRejected += 1;
      return { ok: false, error: 'invalid_command' };
    }

    const pCache = inc.cmdCache.get(participantId) ?? [];
    const hit = pCache.find((c) => c.cmdId === cmd.cmdId);
    if (hit) return hit.ack;

    const ack = await this.runCommandInner(inc, actor.id, cmd);
    if (ack.ok) this.metrics.commandsAccepted += 1;
    else this.metrics.commandsRejected += 1;

    pCache.push({ cmdId: cmd.cmdId, ack });
    if (pCache.length > INCIDENT_TIMINGS.CMD_CACHE_PER_PARTICIPANT) {
      pCache.splice(0, pCache.length - INCIDENT_TIMINGS.CMD_CACHE_PER_PARTICIPANT);
    }
    inc.cmdCache.set(participantId, pCache);
    return ack;
  }

  private async runCommandInner(
    inc: IncidentEntry,
    actorId: string,
    cmd: IncidentCommand,
  ): Promise<IncidentCommandAck> {
    const actor = inc.state.participants[actorId];
    const data = (cmd.data ?? {}) as Record<string, unknown>;
    const now = Date.now();

    switch (cmd.type) {
      case 'location.update': {
        if (!isValidLatLng(data)) return { ok: false, error: 'invalid_coordinates' };
        const accuracy = typeof data.accuracy === 'number' && Number.isFinite(data.accuracy) ? data.accuracy : null;
        const heading = typeof data.heading === 'number' && Number.isFinite(data.heading) ? data.heading : null;

        const prevLive = inc.lastLiveParticipantLoc.get(actorId);
        if (prevLive) {
          const dtMs = now - prevLive.ts;
          if (dtMs < INCIDENT_TIMINGS.PARTICIPANT_LOC_COALESCE_MS) {
            return { ok: true, result: { coalesced: true } };
          }
          if (dtMs <= INCIDENT_TIMINGS.PARTICIPANT_JUMP_MAX_AGE_MS) {
            const dist = haversineMeters(prevLive.lat, prevLive.lng, data.lat, data.lng);
            const speed = dist / Math.max(0.001, dtMs / 1000);
            if (speed > INCIDENT_TIMINGS.PARTICIPANT_JUMP_SPEED_MPS) {
              this.recordEvent(inc, 'participant.location', actorId, {
                participantId: actorId,
                lat: data.lat,
                lng: data.lng,
                accuracy,
                heading,
                jump: true,
              });
              return { ok: true, result: { clamped: true } };
            }
          }
        }

        inc.lastLiveParticipantLoc.set(actorId, { lat: data.lat, lng: data.lng, ts: now });
        this.hooks.onParticipantLiveLocation?.(
          inc.meta.id,
          actorId,
          { lat: data.lat, lng: data.lng, accuracy, heading },
          typeof cmd.clientTs === 'number' ? cmd.clientTs : null,
        );

        const prevLogged = inc.lastLoggedParticipantLoc.get(actorId);
        const shouldLog =
          !prevLogged ||
          now - prevLogged.ts >= INCIDENT_TIMINGS.PARTICIPANT_LOC_MAX_MS ||
          (now - prevLogged.ts >= INCIDENT_TIMINGS.PARTICIPANT_LOC_MIN_MS &&
            haversineMeters(prevLogged.lat, prevLogged.lng, data.lat, data.lng) >= INCIDENT_TIMINGS.PARTICIPANT_LOC_MIN_M);

        if (shouldLog) {
          inc.lastLoggedParticipantLoc.set(actorId, { lat: data.lat, lng: data.lng, ts: now });
          this.recordEvent(inc, 'participant.location', actorId, {
            participantId: actorId,
            lat: data.lat,
            lng: data.lng,
            accuracy,
            heading,
          });
        }
        return { ok: true };
      }

      case 'leave': {
        this.recordEvent(inc, 'participant.left', actorId, { participantId: actorId, reason: 'left' });
        return { ok: true };
      }

      case 'incident.set_location': {
        if (!actor.isOwner && actor.role !== 'operator') {
          return { ok: false, error: 'forbidden' };
        }
        if (!isValidLatLng(data)) return { ok: false, error: 'invalid_coordinates' };
        const label = typeof data.label === 'string' ? data.label.trim().slice(0, INCIDENT_LIMITS.LABEL_MAX) : undefined;
        this.recordEvent(inc, 'incident.location_set', actorId, { lat: data.lat, lng: data.lng, label });
        return { ok: true };
      }

      case 'annotation.create': {
        const kind = data.kind as AnnotationKind;
        const label = typeof data.label === 'string' ? data.label.trim() : '';
        const note = typeof data.note === 'string' ? data.note.trim() : '';
        if (!VALID_ANN_KINDS.has(kind)) return { ok: false, error: 'invalid_kind' };
        if (label.length > INCIDENT_LIMITS.LABEL_MAX) return { ok: false, error: 'label_too_long' };
        if (note.length > INCIDENT_LIMITS.NOTE_MAX) return { ok: false, error: 'note_too_long' };
        if (!validateGeometry(data.geometry)) return { ok: false, error: 'invalid_geometry' };
        const supersedes = typeof data.supersedes === 'string' && inc.state.annotations[data.supersedes]
          ? data.supersedes
          : null;
        const id = randomBase32Id('ann_', 10);
        const payload: AnnotationCreatedData = {
          id,
          kind,
          label,
          note,
          geometry: data.geometry,
          supersedes,
          assignee: typeof data.assignee === 'string' ? data.assignee : null,
          createdBy: actorId,
          createdAt: now,
          context: (data.context as ContextRef | null) ?? null,
        };
        this.recordEvent(inc, 'annotation.created', actorId, payload);
        return { ok: true, result: { id } };
      }

      case 'annotation.update': {
        const id = typeof data.id === 'string' ? data.id : '';
        const existing = inc.state.annotations[id];
        if (!existing || existing.status === 'removed') return { ok: false, error: 'not_found' };
        if (existing.createdBy !== actorId && !actor.isOwner) return { ok: false, error: 'forbidden' };
        const patchIn = (data.patch ?? {}) as Record<string, unknown>;
        const patch: AnnotationUpdatedData['patch'] = {};
        if (patchIn.label !== undefined) {
          if (typeof patchIn.label !== 'string' || patchIn.label.trim().length > INCIDENT_LIMITS.LABEL_MAX) {
            return { ok: false, error: 'invalid_label' };
          }
          patch.label = patchIn.label.trim();
        }
        if (patchIn.note !== undefined) {
          if (typeof patchIn.note !== 'string' || patchIn.note.trim().length > INCIDENT_LIMITS.NOTE_MAX) {
            return { ok: false, error: 'invalid_note' };
          }
          patch.note = patchIn.note.trim();
        }
        if (patchIn.kind !== undefined) {
          if (!VALID_ANN_KINDS.has(patchIn.kind as AnnotationKind)) return { ok: false, error: 'invalid_kind' };
          patch.kind = patchIn.kind as AnnotationKind;
        }
        if (patchIn.geometry !== undefined) {
          if (!validateGeometry(patchIn.geometry)) return { ok: false, error: 'invalid_geometry' };
          patch.geometry = patchIn.geometry;
        }
        if (patchIn.assignee !== undefined) {
          patch.assignee = typeof patchIn.assignee === 'string' ? patchIn.assignee : null;
        }
        const supersedes =
          typeof data.supersedes === 'string' && inc.state.annotations[data.supersedes]
            ? data.supersedes
            : undefined;
        this.recordEvent(inc, 'annotation.updated', actorId, { id, patch, supersedes });
        return { ok: true };
      }

      case 'annotation.remove': {
        const id = typeof data.id === 'string' ? data.id : '';
        const existing = inc.state.annotations[id];
        if (!existing) return { ok: false, error: 'not_found' };
        if (existing.createdBy !== actorId && !actor.isOwner) return { ok: false, error: 'forbidden' };
        this.recordEvent(inc, 'annotation.removed', actorId, { id });
        return { ok: true };
      }

      case 'share.create': {
        const kind = data.kind;
        if (kind !== 'photo' && kind !== 'drone_snapshot' && kind !== 'note') {
          return { ok: false, error: 'invalid_kind' };
        }
        const caption = typeof data.caption === 'string' ? data.caption.trim() : '';
        if (caption.length > INCIDENT_LIMITS.CAPTION_MAX) return { ok: false, error: 'caption_too_long' };
        let mediaId: string | null = null;
        if (data.mediaId !== undefined && data.mediaId !== null) {
          if (typeof data.mediaId !== 'string') return { ok: false, error: 'invalid_media' };
          const rec = this.mediaStore.getRecord(inc.meta.id, data.mediaId);
          if (!rec || rec.by !== actorId) return { ok: false, error: 'media_not_found' };
          mediaId = rec.mediaId;
        }
        const share: Share = {
          id: randomBase32Id('shr_', 10),
          kind,
          mediaId,
          caption,
          by: actorId,
          at: now,
          context: (data.context as ContextRef | null) ?? null,
        };
        this.recordEvent(inc, 'share.created', actorId, share);
        return { ok: true, result: { id: share.id } };
      }

      case 'message.send': {
        const scope = (data.scope ?? 'all') as MessageScope;
        if (scope !== 'all' && scope !== 'direct' && scope !== 'group') {
          return { ok: false, error: 'invalid_scope' };
        }
        const text = typeof data.text === 'string' ? data.text.trim() : '';
        if (!text || text.length > INCIDENT_LIMITS.TEXT_MAX) {
          return { ok: false, error: 'invalid_text' };
        }
        const priority = data.priority === 'urgent' ? 'urgent' : 'normal';
        const recipients = Array.isArray(data.recipients)
          ? data.recipients.filter((r): r is string => typeof r === 'string')
          : [];
        const audience = this.computeAudience(inc.state, scope, recipients);
        if (scope !== 'all' && audience.length === 0) {
          return { ok: false, error: 'no_valid_recipients' };
        }
        const msg: Omit<ChatMessage, 'receipts'> = {
          id: randomBase32Id('msg_', 10),
          scope,
          recipients: scope === 'all' ? [] : recipients,
          audience,
          from: actorId,
          text,
          priority,
          sentAt: now,
          context: (data.context as ContextRef | null) ?? null,
        };
        this.recordEvent(inc, 'message.sent', actorId, msg);
        return { ok: true, result: { id: msg.id } };
      }

      case 'message.delivered': {
        const messageId = typeof data.messageId === 'string' ? data.messageId : '';
        const msg = inc.state.messages[messageId];
        if (!msg) return { ok: false, error: 'not_found' };
        this.markDelivered(inc, messageId, actorId);
        return { ok: true };
      }

      case 'message.seen': {
        const messageId = typeof data.messageId === 'string' ? data.messageId : '';
        const msg = inc.state.messages[messageId];
        if (!msg) return { ok: false, error: 'not_found' };
        if (msg.receipts[actorId]?.seenAt === undefined) {
          this.recordEvent(inc, 'message.seen', actorId, { messageId, participantId: actorId });
        }
        return { ok: true };
      }

      case 'message.ack': {
        const messageId = typeof data.messageId === 'string' ? data.messageId : '';
        const msg = inc.state.messages[messageId];
        if (!msg) return { ok: false, error: 'not_found' };
        if (msg.receipts[actorId]?.ackedAt === undefined) {
          this.recordEvent(inc, 'message.acked', actorId, { messageId, participantId: actorId });
        }
        return { ok: true };
      }

      case 'request.create': {
        const text = typeof data.text === 'string' ? data.text.trim() : '';
        if (!text || text.length > INCIDENT_LIMITS.TEXT_MAX) return { ok: false, error: 'invalid_text' };
        const intent = data.intent === 'look' || data.intent === 'follow' ? data.intent : 'other';
        const target = (data.target ?? { capturedAt: now }) as ContextRef;
        const droneId = typeof data.droneId === 'string' && inc.state.drones[data.droneId] ? data.droneId : null;
        const req: DroneRequest = {
          id: randomBase32Id('req_', 10),
          from: actorId,
          text,
          intent,
          target: { ...target, capturedAt: target.capturedAt ?? now },
          status: 'open',
          droneId,
          createdAt: now,
          updatedAt: now,
          updatedBy: null,
        };
        this.recordEvent(inc, 'request.created', actorId, req);
        return { ok: true, result: { id: req.id } };
      }

      case 'request.update': {
        if (!actor.isOwner && actor.role !== 'operator') return { ok: false, error: 'forbidden' };
        const id = typeof data.id === 'string' ? data.id : '';
        const existing = inc.state.requests[id];
        if (!existing) return { ok: false, error: 'not_found' };
        const status = data.status;
        if (!['open', 'acknowledged', 'done', 'declined'].includes(String(status))) {
          return { ok: false, error: 'invalid_status' };
        }
        this.recordEvent(inc, 'request.updated', actorId, {
          id,
          status: status as DroneRequest['status'],
          droneId: typeof data.droneId === 'string' ? data.droneId : undefined,
        });
        return { ok: true };
      }

      case 'drone.attach': {
        if (!actor.isOwner) return { ok: false, error: 'forbidden' };
        const deviceId = typeof data.deviceId === 'string' ? data.deviceId : '';
        if (!deviceId) return { ok: false, error: 'invalid_device' };
        const existing = inc.state.drones[deviceId];
        if (existing && existing.detachedAt === null) {
          return { ok: true, result: { alreadyAttached: true } };
        }
        let devices: DeviceInfo[];
        try {
          devices = await this.deps.simDevices();
        } catch {
          return { ok: false, error: 'simulator_unreachable' };
        }
        const drone = devices.find((d) => d.id === deviceId && d.type === 'drone');
        if (!drone) return { ok: false, error: 'unknown_drone' };
        this.recordEvent(inc, 'drone.attached', actorId, { deviceId: drone.id, name: drone.name });
        this.hooks.onDroneAttachChanged?.(inc.meta.id, drone.id, true);
        return { ok: true };
      }

      case 'drone.detach': {
        if (!actor.isOwner) return { ok: false, error: 'forbidden' };
        const deviceId = typeof data.deviceId === 'string' ? data.deviceId : '';
        const existing = inc.state.drones[deviceId];
        if (!existing || existing.detachedAt !== null) return { ok: false, error: 'not_attached' };
        this.recordEvent(inc, 'drone.detached', actorId, { deviceId, name: existing.name });
        this.hooks.onDroneAttachChanged?.(inc.meta.id, deviceId, false);
        return { ok: true };
      }

      case 'owner.transfer': {
        if (!actor.isOwner) return { ok: false, error: 'forbidden' };
        const toParticipantId = typeof data.toParticipantId === 'string' ? data.toParticipantId : '';
        const target = inc.state.participants[toParticipantId];
        if (!target || target.presence !== 'joined') return { ok: false, error: 'target_not_found' };
        if (toParticipantId === actorId) return { ok: true };
        this.recordEvent(inc, 'owner.transferred', actorId, { from: actorId, to: toParticipantId });
        return { ok: true };
      }

      case 'incident.end': {
        if (!actor.isOwner) return { ok: false, error: 'forbidden' };
        const reason = typeof data.reason === 'string' ? data.reason.slice(0, 200) : undefined;
        this.recordEvent(inc, 'incident.ended', actorId, { reason });
        this.endIncidentCleanup(inc);
        return { ok: true };
      }

      default:
        return { ok: false, error: 'unknown_command' };
    }
  }
}
