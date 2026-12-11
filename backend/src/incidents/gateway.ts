import {
  INCIDENT_LIMITS,
  parseTopic,
  type AlertPayload,
  type BatteryPayload,
  type FlightStatusPayload,
  type GlobalPositionPayload,
  type HeartbeatPayload,
  type IncidentCommand,
  type IncidentCommandAck,
  type IncidentEvent,
  type IncidentTelemetryEnvelope,
  type PublishMessage,
} from '@cockpit/protocol';
import type { Namespace, Server, Socket } from 'socket.io';
import type { RetainedStore } from '../socket/retained.js';
import { haversineMeters, INCIDENT_TIMINGS } from './config.js';
import { flag } from './flags.js';
import type { DroneLiveTracker } from './freshness-watch.js';
import type { IncidentService } from './service.js';

interface IncidentSocketData {
  incidentId: string;
  participantId: string;
  quality: 'full' | 'lite';
  lastPosSentAt: Map<string, number>;
  lastAttSentAt: Map<string, number>;
  cmdTimestamps: number[];
}

interface DroneLogCache {
  lastPos?: { lat: number; lng: number; ts: number };
  lastStatus?: { flightStatus: string; inAir: boolean; armed: boolean };
  lastBattery?: number;
}

export class IncidentGateway {
  readonly ns: Namespace;
  private incidentsByDrone = new Map<string, Set<string>>();
  private lastGwTsByTopic = new Map<string, { payload: unknown; origGwTs: number }>();
  private trackers = new Map<string, DroneLiveTracker>();
  private droneLogCache = new Map<string, DroneLogCache>();
  private presenceTimer: ReturnType<typeof setInterval> | null = null;
  private simConnected = false;

  constructor(
    io: Server,
    private service: IncidentService,
    private retained: RetainedStore,
    private orgId: string,
    private isSocketRefused: () => boolean = () => false,
  ) {
    this.ns = io.of('/incident');
    this.rebuildDroneIndex();

    this.service.setHooks({
      onEvent: (incidentId, event) => {
        this.ns.to(this.roomName(incidentId)).emit('event', event);
      },
      onIncidentEnded: (incidentId, endedAt) => {
        const room = this.roomName(incidentId);
        this.ns.to(room).emit('ended', { endedAt });
        // Defer disconnect slightly so the incident.end cmd ack and ended event flush to sockets.
        setTimeout(() => {
          for (const s of this.ns.sockets.values()) {
            const data = s.data as IncidentSocketData | undefined;
            if (data?.incidentId === incidentId) {
              s.disconnect(true);
            }
          }
        }, 25);
      },
      onDroneAttachChanged: (incidentId, deviceId, attached) => {
        this.updateDroneAttachment(incidentId, deviceId, attached);
      },
      onParticipantLiveLocation: (incidentId, participantId, payload, clientTs) => {
        const now = Date.now();
        const env: IncidentTelemetryEnvelope = {
          deviceId: `p:${participantId}`,
          attribute: 'location',
          payload,
          srcTs: clientTs,
          gwTs: now,
          origGwTs: now,
          retained: false,
          serverNow: now,
        };
        this.ns.to(this.roomName(incidentId)).emit('telemetry', env);
      },
    });

    this.setupNamespace();
    this.presenceTimer = setInterval(() => this.sweepPresence(), INCIDENT_TIMINGS.PRESENCE_SWEEP_MS);
  }

  stop(): void {
    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
  }

  getTrackers(): Map<string, DroneLiveTracker> {
    return this.trackers;
  }

  isSimConnected(): boolean {
    return this.simConnected;
  }

  activeSocketCount(): number {
    return this.ns.sockets.size;
  }

  reloadFromService(): void {
    this.incidentsByDrone.clear();
    this.rebuildDroneIndex();
  }

  private roomName(incidentId: string): string {
    return `inc:${incidentId}`;
  }

  private rebuildDroneIndex(): void {
    for (const inc of this.service.incidents.values()) {
      if (inc.state.meta.status === 'ended') continue;
      for (const d of Object.values(inc.state.drones)) {
        if (d.detachedAt === null) {
          this.addDroneToIndex(inc.meta.id, d.deviceId);
        }
      }
    }
  }

  private addDroneToIndex(incidentId: string, deviceId: string): void {
    let set = this.incidentsByDrone.get(deviceId);
    if (!set) {
      set = new Set();
      this.incidentsByDrone.set(deviceId, set);
    }
    set.add(incidentId);
  }

  private updateDroneAttachment(incidentId: string, deviceId: string, attached: boolean): void {
    if (attached) {
      this.addDroneToIndex(incidentId, deviceId);
      // Replay retained telemetry to everyone in the room
      for (const env of this.collectRetainedEnvelopes(deviceId)) {
        this.ns.to(this.roomName(incidentId)).emit('telemetry', env);
      }
    } else {
      const set = this.incidentsByDrone.get(deviceId);
      set?.delete(incidentId);
      if (set && set.size === 0) this.incidentsByDrone.delete(deviceId);
    }
  }

  private setupNamespace(): void {
    this.ns.use((socket, next) => {
      if (this.isSocketRefused()) return next(new Error('unavailable'));
      const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
      const joinToken = typeof auth.joinToken === 'string' ? auth.joinToken : '';
      const participantKey = typeof auth.participantKey === 'string' ? auth.participantKey : '';

      const inc = this.service.authorizeToken(joinToken);
      if (!inc) return next(new Error('unauthorized'));
      if (inc.state.meta.status === 'ended') return next(new Error('ended'));
      const participantId = this.service.authorizeParticipant(inc, participantKey);
      if (!participantId) return next(new Error('unauthorized'));

      const data: IncidentSocketData = {
        incidentId: inc.meta.id,
        participantId,
        quality: 'full',
        lastPosSentAt: new Map(),
        lastAttSentAt: new Map(),
        cmdTimestamps: [],
      };
      socket.data = data;
      next();
    });

    this.ns.on('connection', (socket) => {
      const data = socket.data as IncidentSocketData;
      const inc = this.service.getIncident(data.incidentId);
      if (!inc || inc.state.meta.status === 'ended') {
        socket.disconnect(true);
        return;
      }

      socket.join(this.roomName(data.incidentId));
      const now = Date.now();
      inc.lastPresenceActivity.set(data.participantId, now);

      const p = inc.state.participants[data.participantId];
      if (p && p.connection === 'disconnected') {
        this.service.metrics.reconnects += 1;
        this.service.recordEvent(inc, 'participant.connection', data.participantId, {
          participantId: data.participantId,
          state: 'connected',
        });
      }

      socket.emit('snapshot', {
        state: inc.state,
        lastSeq: inc.state.lastSeq,
        serverNow: Date.now(),
        you: data.participantId,
      });

      // Replay retained telemetry for all attached drones
      for (const drone of Object.values(inc.state.drones)) {
        if (drone.detachedAt !== null) continue;
        for (const env of this.collectRetainedEnvelopes(drone.deviceId)) {
          socket.emit('telemetry', env);
        }
      }

      socket.on('resume', (req: { lastSeq?: number } | undefined) => {
        const entry = this.service.getIncident(data.incidentId);
        if (!entry || entry.state.meta.status === 'ended') return;
        const lastSeq = typeof req?.lastSeq === 'number' ? req.lastSeq : -1;
        const res = this.service.resumeFromSeq(entry, lastSeq);
        if (res.kind === 'snapshot') {
          socket.emit('snapshot', {
            state: res.state,
            lastSeq: res.lastSeq,
            serverNow: Date.now(),
            you: data.participantId,
          });
        } else {
          for (const ev of res.events) {
            socket.emit('event', ev);
          }
        }
      });

      socket.on('hb', (req?: { t?: number }) => {
        const entry = this.service.getIncident(data.incidentId);
        if (!entry || entry.state.meta.status === 'ended') return;
        const tNow = Date.now();
        entry.lastPresenceActivity.set(data.participantId, tNow);
        const participant = entry.state.participants[data.participantId];
        if (participant && participant.connection === 'disconnected') {
          this.service.recordEvent(entry, 'participant.connection', data.participantId, {
            participantId: data.participantId,
            state: 'connected',
          });
        }
        socket.emit('pong', { serverNow: tNow, t: req?.t });
      });

      socket.on('quality', (req?: { level?: 'full' | 'lite' }) => {
        data.quality = req?.level === 'lite' ? 'lite' : 'full';
      });

      socket.on('cmd', async (cmd: IncidentCommand, ack?: (a: IncidentCommandAck) => void) => {
        const reply = (a: IncidentCommandAck) => ack?.(a);
        const tNow = Date.now();
        data.cmdTimestamps = data.cmdTimestamps.filter((ts) => tNow - ts < 1000);
        if (data.cmdTimestamps.length >= INCIDENT_LIMITS.MAX_CMD_PER_SEC) {
          return reply({ ok: false, error: 'rate_limited' });
        }
        data.cmdTimestamps.push(tNow);

        const entry = this.service.getIncident(data.incidentId);
        if (entry) entry.lastPresenceActivity.set(data.participantId, tNow);

        const result = await this.service.executeCommand(data.incidentId, data.participantId, cmd);
        reply(result);
      });

      socket.on('disconnect', () => {
        const entry = this.service.getIncident(data.incidentId);
        if (!entry || entry.state.meta.status === 'ended') return;
        // Only mark disconnected if no other socket for this participant remains open
        for (const s of this.ns.sockets.values()) {
          if (s.id === socket.id) continue;
          const other = s.data as IncidentSocketData | undefined;
          if (other?.incidentId === data.incidentId && other.participantId === data.participantId && s.connected) {
            return;
          }
        }
        const participant = entry.state.participants[data.participantId];
        if (participant && participant.presence === 'joined' && participant.connection === 'connected') {
          this.service.recordEvent(entry, 'participant.connection', data.participantId, {
            participantId: data.participantId,
            state: 'disconnected',
          });
        }
      });
    });
  }

  private sweepPresence(): void {
    const now = Date.now();
    for (const inc of this.service.incidents.values()) {
      if (inc.state.meta.status === 'ended') continue;
      for (const p of Object.values(inc.state.participants)) {
        if (p.presence !== 'joined' || p.connection !== 'connected') continue;
        const lastActive = inc.lastPresenceActivity.get(p.id) ?? p.lastSeenAt ?? p.joinedAt;
        if (now - lastActive > INCIDENT_TIMINGS.PRESENCE_TIMEOUT_MS) {
          this.service.recordEvent(inc, 'participant.connection', p.id, {
            participantId: p.id,
            state: 'disconnected',
          });
        }
      }
    }
  }

  private extractSrcTs(payload: unknown): number | null {
    if (!payload || typeof payload !== 'object') return null;
    const rec = payload as Record<string, unknown>;
    if (typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp)) return rec.timestamp;
    if (typeof rec.system_time === 'number' && Number.isFinite(rec.system_time)) return rec.system_time;
    if (typeof rec.device_heartbeat_timestamp === 'number' && Number.isFinite(rec.device_heartbeat_timestamp)) {
      return rec.device_heartbeat_timestamp;
    }
    return null;
  }

  private collectRetainedEnvelopes(deviceId: string): IncidentTelemetryEnvelope[] {
    const prefix = `${this.orgId}/${deviceId}/telemetry/`;
    const now = Date.now();
    const out: IncidentTelemetryEnvelope[] = [];
    for (const [t, payload] of this.retained.entries(prefix)) {
      const parsed = parseTopic(t);
      if (!parsed || parsed.attribute === 'alerts') continue;
      const meta = this.lastGwTsByTopic.get(t);
      const origGwTs = meta?.origGwTs ?? now;
      out.push({
        deviceId: parsed.deviceId,
        attribute: parsed.attribute,
        payload,
        srcTs: this.extractSrcTs(payload),
        gwTs: now,
        origGwTs,
        retained: true,
        serverNow: now,
      });
    }
    return out;
  }

  onSourceStatus(connected: boolean): void {
    const changed = this.simConnected !== connected;
    this.simConnected = connected;
    if (!changed) return;
    const state = connected ? 'connected' : 'disconnected';
    for (const inc of this.service.incidents.values()) {
      if (inc.state.meta.status === 'ended') continue;
      const hasAttached = Object.values(inc.state.drones).some((d) => d.detachedAt === null);
      if (!hasAttached && inc.state.simulatorStatus === state) continue;
      this.service.recordEvent(inc, 'source.status', null, { source: 'simulator', state });
    }
  }

  onTelemetry = (msg: PublishMessage, meta: { retained: boolean; origGwTs: number }): void => {
    const parsed = parseTopic(msg.topic);
    if (!parsed || parsed.orgId !== this.orgId) return;

    if (parsed.attribute !== 'alerts') {
      this.lastGwTsByTopic.set(msg.topic, { payload: msg.payload, origGwTs: meta.origGwTs });
    }

    const attachedIds = this.incidentsByDrone.get(parsed.deviceId);
    const leakBug = flag('unattached_drone_leak');
    const targetList = leakBug
      ? Array.from(this.service.incidents.values())
          .filter((i) => i.state.meta.status === 'active')
          .map((i) => i.meta.id)
      : attachedIds
        ? Array.from(attachedIds)
        : [];
    if (targetList.length === 0) return;

    const now = Date.now();
    const srcTs = this.extractSrcTs(msg.payload);
    const env: IncidentTelemetryEnvelope = {
      deviceId: parsed.deviceId,
      attribute: parsed.attribute,
      payload: msg.payload,
      srcTs,
      gwTs: meta.origGwTs,
      origGwTs: meta.origGwTs,
      retained: meta.retained,
      serverNow: now,
    };

    // Update live tracker for freshness watcher
    let tracker = this.trackers.get(parsed.deviceId);
    if (!tracker) {
      tracker = {};
      this.trackers.set(parsed.deviceId, tracker);
    }
    if (parsed.attribute === 'global_position') {
      tracker.pos = { lastUpdateTs: now, lastSrcTs: srcTs, lastGwTs: meta.origGwTs };
    } else if (parsed.attribute === 'heartbeat') {
      const hb = msg.payload as HeartbeatPayload;
      tracker.hb = {
        lastUpdateTs: now,
        lastSrcTs: srcTs,
        lastGwTs: meta.origGwTs,
        connected: hb?.connected !== false,
      };
    }

    // Fan out to each attached active incident (respecting lite thinning)
    for (const incidentId of targetList) {
      const inc = this.service.getIncident(incidentId);
      if (!inc || inc.state.meta.status === 'ended') continue;

      const roomSockets = this.ns.adapter.rooms.get(this.roomName(incidentId));
      if (roomSockets) {
        for (const sid of roomSockets) {
          const s = this.ns.sockets.get(sid);
          if (!s) continue;
          if (!this.shouldDeliverToSocket(s, parsed.deviceId, parsed.attribute, now)) continue;
          s.emit('telemetry', env);
        }
      }

      this.maybeLogTelemetryEvent(inc.meta.id, parsed.deviceId, parsed.attribute, msg.payload, srcTs, now);
    }
  };

  private shouldDeliverToSocket(socket: Socket, deviceId: string, attribute: string, now: number): boolean {
    const data = socket.data as IncidentSocketData | undefined;
    if (!data || data.quality !== 'lite') return true;
    // Never thin alerts, video, or heartbeat
    if (attribute === 'alerts' || attribute === 'video' || attribute === 'heartbeat') return true;
    if (attribute === 'global_position') {
      const last = data.lastPosSentAt.get(deviceId) ?? 0;
      if (now - last < 1000) return false;
      data.lastPosSentAt.set(deviceId, now);
    }
    if (attribute === 'attitude') {
      const last = data.lastAttSentAt.get(deviceId) ?? 0;
      if (now - last < 2000) return false;
      data.lastAttSentAt.set(deviceId, now);
    }
    return true;
  }

  private maybeLogTelemetryEvent(
    incidentId: string,
    deviceId: string,
    attribute: string,
    payload: unknown,
    srcTs: number | null,
    now: number,
  ): void {
    const inc = this.service.getIncident(incidentId);
    if (!inc || inc.state.meta.status === 'ended') return;

    const cacheKey = `${incidentId}:${deviceId}`;
    let cache = this.droneLogCache.get(cacheKey);
    if (!cache) {
      cache = {};
      this.droneLogCache.set(cacheKey, cache);
    }

    if (attribute === 'global_position') {
      const gp = payload as GlobalPositionPayload;
      if (!gp?.position) return;
      const lat = gp.position.latitude;
      const lng = gp.position.longitude;
      const heightM = gp.position.height;
      const prev = cache.lastPos;
      const shouldLog =
        !prev ||
        now - prev.ts >= INCIDENT_TIMINGS.DRONE_POS_MAX_MS ||
        (now - prev.ts >= INCIDENT_TIMINGS.DRONE_POS_MIN_MS &&
          haversineMeters(prev.lat, prev.lng, lat, lng) >= INCIDENT_TIMINGS.DRONE_POS_MIN_M);
      if (shouldLog) {
        cache.lastPos = { lat, lng, ts: now };
        this.service.recordEvent(inc, 'drone.position', null, {
          deviceId,
          lat,
          lng,
          heightM,
          srcTs: srcTs ?? now,
        });
      }
      return;
    }

    if (attribute === 'flight_status') {
      const fs = payload as FlightStatusPayload;
      if (!fs) return;
      const prev = cache.lastStatus;
      if (
        !prev ||
        prev.flightStatus !== fs.flight_status ||
        prev.inAir !== fs.in_air ||
        prev.armed !== fs.armed
      ) {
        cache.lastStatus = { flightStatus: fs.flight_status, inAir: fs.in_air, armed: fs.armed };
        this.service.recordEvent(inc, 'drone.status', null, {
          deviceId,
          flightStatus: fs.flight_status,
          inAir: fs.in_air,
          armed: fs.armed,
        });
      }
      return;
    }

    if (attribute === 'battery') {
      const bat = payload as BatteryPayload;
      if (!bat || typeof bat.percent !== 'number') return;
      const pct = Math.round(bat.percent);
      const prev = cache.lastBattery;
      const crossed20 = prev !== undefined && prev > 20 && pct <= 20;
      const crossed5 = prev !== undefined && prev > 5 && pct <= 5;
      if (prev === undefined || Math.abs(pct - prev) >= 5 || crossed20 || crossed5) {
        cache.lastBattery = pct;
        this.service.recordEvent(inc, 'drone.battery', null, { deviceId, percent: pct });
      }
      return;
    }

    if (attribute === 'alerts') {
      const al = payload as AlertPayload;
      if (!al) return;
      this.service.recordEvent(inc, 'drone.alert', null, {
        deviceId,
        level: al.level,
        code: al.code,
        message: al.message,
        srcTs: al.timestamp ?? now,
      });
    }
  }
}
