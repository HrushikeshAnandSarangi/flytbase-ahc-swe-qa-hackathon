import { create } from 'zustand';
import {
  createEmptyIncidentState,
  FRESHNESS,
  reduceEvent,
  worstFreshness,
  type FreshnessResult,
  type GlobalPositionPayload,
  type HeartbeatPayload,
  type IncidentCommandType,
  type IncidentEvent,
  type IncidentSocketSnapshot,
  type IncidentState,
  type IncidentTelemetryEnvelope,
  type LatLng,
  type VideoPayload,
} from '@cockpit/protocol';
import { config } from '../config';
import { incidentApi } from './api';
import { stepStationaryTracker, type StationaryTracker } from './geo';
import { classifyFreshnessForDisplay, stepFreshnessHysteresis, type HysteresisTracker } from './freshness';
import {
  createUuid,
  loadOutbox,
  saveOutbox,
  toCommand,
  type OutboxItem,
} from './outbox';
import { IncidentSocketClient, type IncidentSocketStatus } from './socket';

export interface TelemetrySlot {
  payload: unknown;
  srcTs: number | null;
  gwTs: number;
  origGwTs: number;
  everReceived: boolean;
  lastUpdateTs: number | null;
  firstExpectedAt: number;
}

export interface VideoHealthInput {
  enabled: boolean;
  url: string | null;
  whepState: 'connecting' | 'playing' | 'reconnecting' | 'off';
  fpsLast3s: number | null;
  lastFrameTs: number | null;
  firstExpectedAt: number;
}

export interface MapSnapshotItem {
  type: 'participant' | 'drone' | 'annotation' | 'incident' | 'share';
  id: string;
  lat: number;
  lng: number;
  freshness: string;
  screenX: number;
  screenY: number;
}

export interface ClientLogEntry {
  at: number;
  kind: string;
  detail: string;
}

export interface IncidentMetrics {
  propagation: number[];
  reconnects: Array<{ startedAt: number; recoveredAt: number | null; lostEvents: number; dupEvents: number }>;
  freshnessTransitions: Array<{ id: string; from: string; to: string; at: number; reason: string }>;
  perf: Array<{ t: number; heapMB: number | null; fps: number | null }>;
}

const MAX_TRACK_POINTS = 120;
const MAX_CLIENT_LOG = 200;

export const incidentSocket = new IncidentSocketClient();

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj as Record<string, unknown>)) {
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

export interface IncidentStoreState {
  incidentId: string | null;
  joinToken: string | null;
  participantId: string | null;
  participantKey: string | null;
  state: IncidentState | null;
  events: IncidentEvent[];
  socketStatus: IncidentSocketStatus;
  endedReason: string | null;
  authError: string | null;
  serverOffsetMs: number;
  minRttMs: number;
  flags: Record<string, boolean>;
  telemetry: Record<string, Record<string, TelemetrySlot>>;
  droneTracks: Record<string, LatLng[]>;
  participantStationary: Record<string, StationaryTracker>;
  videoHealth: Record<string, VideoHealthInput>;
  freshness: Record<string, FreshnessResult>;
  hysteresis: Record<string, HysteresisTracker>;
  outbox: OutboxItem[];
  quality: 'full' | 'lite';
  selectedDroneId: string | null;
  selectedParticipantId: string | null;
  selectedAnnotationId: string | null;
  selectedShareId: string | null;
  panTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
  followDroneId: string | null;
  showHistory: boolean;
  showBriefing: boolean;
  toasts: Array<{ id: string; text: string; ts: number }>;
  clientLog: ClientLogEntry[];
  metrics: IncidentMetrics;
  nowMs: number;
  mapSnapshotFn: (() => MapSnapshotItem[]) | null;

  connectSession: (params: {
    incidentId: string;
    joinToken: string;
    participantId: string;
    participantKey: string;
    isInitialJoin?: boolean;
  }) => void;
  disconnectSession: () => void;
  sendCommand: (type: IncidentCommandType, data: unknown) => Promise<void>;
  retryOutboxItem: (cmdId: string) => void;
  discardOutboxItem: (cmdId: string) => void;
  flushOutbox: () => Promise<void>;
  setQuality: (level: 'full' | 'lite') => void;
  selectDrone: (deviceId: string | null) => void;
  selectParticipant: (participantId: string | null) => void;
  selectAnnotation: (annId: string | null) => void;
  selectShare: (shareId: string | null) => void;
  panTo: (lat: number, lng: number, zoom?: number) => void;
  setFollowDrone: (deviceId: string | null) => void;
  setShowHistory: (v: boolean) => void;
  setShowBriefing: (v: boolean) => void;
  dismissToast: (id: string) => void;
  pushToast: (text: string) => void;
  updateVideoHealth: (deviceId: string, patch: Partial<VideoHealthInput>) => void;
  recomputeFreshness: () => void;
  setMapSnapshotFn: (fn: (() => MapSnapshotItem[]) | null) => void;
  flag: (name: string) => boolean;
}

export const useIncidentStore = create<IncidentStoreState>((set, get) => {
  let flushing = false;
  let disconnectStartedAt: number | null = null;
  let lastSeqBeforeDisconnect = 0;

  const appendLog = (kind: string, detail: string) => {
    set((s) => {
      const next = [...s.clientLog, { at: Date.now(), kind, detail }];
      return { clientLog: next.length > MAX_CLIENT_LOG ? next.slice(-MAX_CLIENT_LOG) : next };
    });
  };

  const syncDebugGlobal = () => {
    if (typeof window === 'undefined') return;
    const s = get();
    const snapshot = {
      version: 1,
      incidentId: s.incidentId,
      participantId: s.participantId,
      lastSeq: s.state?.lastSeq ?? 0,
      socketStatus: s.socketStatus,
      serverOffsetMs: s.serverOffsetMs,
      flags: { ...s.flags },
      state: s.state ? deepFreeze(structuredClone(s.state)) : null,
      telemetry: deepFreeze(structuredClone(s.telemetry)),
      freshness: deepFreeze(structuredClone(s.freshness)),
      mapSnapshot: () => (s.mapSnapshotFn ? s.mapSnapshotFn() : []),
      outbox: deepFreeze(structuredClone(s.outbox)),
      log: deepFreeze(structuredClone(s.clientLog)),
      ...(config.metricsEnabled ? { metrics: s.metrics } : {}),
    };
    Object.defineProperty(window, '__LIR__', {
      value: Object.freeze(snapshot),
      configurable: true,
      writable: false,
    });
  };

  const updateOffset = (serverNow: number, rttMs = 50) => {
    const s = get();
    if (rttMs <= s.minRttMs || s.minRttMs === Infinity) {
      set({
        serverOffsetMs: serverNow - Date.now(),
        minRttMs: rttMs,
      });
    }
  };

  const applyIncomingEvent = (ev: IncidentEvent) => {
    const s = get();
    const curState = s.state ?? createEmptyIncidentState(s.incidentId ?? '');
    if (ev.seq <= curState.lastSeq) return;

    const prevAnn = ev.type === 'annotation.created' || ev.type === 'annotation.updated'
      ? (ev.data as { supersedes?: string | null; label?: string })
      : null;

    const nextState = reduceEvent(curState, ev);
    const nextEvents = [...s.events, ev];
    let nextStationary = s.participantStationary;
    if (ev.type === 'participant.location') {
      const loc = ev.data as { participantId?: string; lat?: number; lng?: number };
      if (loc.participantId && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        nextStationary = {
          ...s.participantStationary,
          [loc.participantId]: stepStationaryTracker(
            s.participantStationary[loc.participantId],
            { lat: loc.lat, lng: loc.lng },
            ev.ts,
          ),
        };
      }
    }
    set({ state: nextState, events: nextEvents, participantStationary: nextStationary });
    appendLog('event', `seq=${ev.seq} type=${ev.type}`);

    if (config.metricsEnabled) {
      const serverNow = Date.now() + s.serverOffsetMs;
      const prop = Math.max(0, serverNow - ev.ts);
      s.metrics.propagation.push(prop);
    }

    // Auto-confirm delivery for incoming messages targeting this participant
    if (ev.type === 'message.sent') {
      const d = ev.data as { id: string; from: string; scope: string; audience: string[] };
      if (
        s.participantId &&
        d.from !== s.participantId &&
        (d.scope === 'all' || d.audience.includes(s.participantId))
      ) {
        void incidentSocket.sendCmd({
          cmdId: `deliv_${d.id}_${s.participantId}`,
          type: 'message.delivered',
          data: { messageId: d.id },
        });
      }
    }

    if (ev.type === 'annotation.created' && prevAnn?.supersedes) {
      const actorName = ev.actor ? nextState.participants[ev.actor]?.name ?? 'Someone' : 'Someone';
      get().pushToast(`Boundary replaced by ${actorName}`);
    } else if (ev.type === 'annotation.updated' && prevAnn?.supersedes) {
      const actorName = ev.actor ? nextState.participants[ev.actor]?.name ?? 'Someone' : 'Someone';
      get().pushToast(`Area updated by ${actorName}`);
    } else if (ev.type === 'drone.alert') {
      const al = ev.data as { deviceId: string; message: string; level: string };
      get().pushToast(`${al.deviceId}: ${al.message}`);
    }

    get().recomputeFreshness();
  };

  return {
    incidentId: null,
    joinToken: null,
    participantId: null,
    participantKey: null,
    state: null,
    events: [],
    socketStatus: 'disconnected',
    endedReason: null,
    authError: null,
    serverOffsetMs: 0,
    minRttMs: Infinity,
    flags: {},
    telemetry: {},
    droneTracks: {},
    participantStationary: {},
    videoHealth: {},
    freshness: {},
    hysteresis: {},
    outbox: [],
    quality: 'full',
    selectedDroneId: null,
    selectedParticipantId: null,
    selectedAnnotationId: null,
    selectedShareId: null,
    panTarget: null,
    followDroneId: null,
    showHistory: false,
    showBriefing: false,
    toasts: [],
    clientLog: [],
    metrics: { propagation: [], reconnects: [], freshnessTransitions: [], perf: [] },
    nowMs: Date.now(),
    mapSnapshotFn: null,

    connectSession({ incidentId, joinToken, participantId, participantKey, isInitialJoin }) {
      const outbox = loadOutbox(incidentId);
      set({
        incidentId,
        joinToken,
        participantId,
        participantKey,
        outbox,
        endedReason: null,
        authError: null,
        showBriefing: Boolean(isInitialJoin),
      });

      void incidentApi
        .getFlags()
        .then((res) => {
          set({ flags: res.flags });
          syncDebugGlobal();
        })
        .catch(() => undefined);

      incidentSocket.connect(config.apiUrl, { joinToken, participantKey }, {
        getLastSeq: () => get().state?.lastSeq ?? 0,
        onStatus: (socketStatus) => {
          const prev = get().socketStatus;
          set({ socketStatus });
          appendLog('socket', `status=${socketStatus}`);
          if (socketStatus === 'reconnecting' && prev === 'connected') {
            disconnectStartedAt = Date.now();
            lastSeqBeforeDisconnect = get().state?.lastSeq ?? 0;
          }
          if (socketStatus === 'connected') {
            if (disconnectStartedAt !== null && config.metricsEnabled) {
              get().metrics.reconnects.push({
                startedAt: disconnectStartedAt,
                recoveredAt: Date.now(),
                lostEvents: 0,
                dupEvents: 0,
              });
              disconnectStartedAt = null;
            }
            void get().flushOutbox();
          }
          get().recomputeFreshness();
        },
        onSnapshot: (snap: IncidentSocketSnapshot) => {
          updateOffset(snap.serverNow, 40);
          const firstDrone = Object.values(snap.state.drones).find((d) => d.detachedAt === null)?.deviceId ?? null;
          set((s) => {
            const nextStationary = { ...s.participantStationary };
            for (const p of Object.values(snap.state.participants)) {
              if (p.presence === 'joined' && p.location) {
                nextStationary[p.id] = stepStationaryTracker(
                  nextStationary[p.id],
                  { lat: p.location.lat, lng: p.location.lng },
                  p.location.ts,
                );
              }
            }
            return {
              state: snap.state,
              participantId: snap.you,
              selectedDroneId: s.selectedDroneId ?? firstDrone,
              participantStationary: nextStationary,
            };
          });
          appendLog('snapshot', `lastSeq=${snap.lastSeq} (prev=${lastSeqBeforeDisconnect})`);

          // Auto-confirm delivery on any unseen messages in snapshot
          for (const msg of Object.values(snap.state.messages)) {
            if (
              msg.from !== snap.you &&
              (msg.scope === 'all' || msg.audience.includes(snap.you)) &&
              msg.receipts[snap.you]?.deliveredAt === undefined
            ) {
              void incidentSocket.sendCmd({
                cmdId: `deliv_${msg.id}_${snap.you}`,
                type: 'message.delivered',
                data: { messageId: msg.id },
              });
            }
          }
          get().recomputeFreshness();
        },
        onEvent: (ev) => applyIncomingEvent(ev),
        onTelemetry: (env: IncidentTelemetryEnvelope) => {
          updateOffset(env.serverNow, 80);
          const now = Date.now() + get().serverOffsetMs;
          set((s) => {
            const devTel = { ...(s.telemetry[env.deviceId] ?? {}) };
            const prevSlot = devTel[env.attribute];
            // D10: retained replay NEVER advances lastUpdateTs
            const lastUpdateTs = env.retained
              ? (prevSlot?.lastUpdateTs ?? null)
              : env.gwTs;
            devTel[env.attribute] = {
              payload: env.payload,
              srcTs: env.srcTs,
              gwTs: env.gwTs,
              origGwTs: env.origGwTs,
              everReceived: true,
              lastUpdateTs,
              firstExpectedAt: prevSlot?.firstExpectedAt ?? now,
            };

            let nextTracks = s.droneTracks;
            if (!env.deviceId.startsWith('p:') && env.attribute === 'global_position') {
              const gp = env.payload as GlobalPositionPayload;
              if (gp?.position) {
                const pt: LatLng = { lat: gp.position.latitude, lng: gp.position.longitude };
                const prevTrack = s.droneTracks[env.deviceId] ?? [];
                const lastPt = prevTrack[prevTrack.length - 1];
                if (!lastPt || lastPt.lat !== pt.lat || lastPt.lng !== pt.lng) {
                  const appended = [...prevTrack, pt];
                  nextTracks = {
                    ...s.droneTracks,
                    [env.deviceId]: appended.length > MAX_TRACK_POINTS ? appended.slice(-MAX_TRACK_POINTS) : appended,
                  };
                }
              }
            }

            let nextStationary = s.participantStationary;
            if (env.deviceId.startsWith('p:') && env.attribute === 'location' && !env.retained) {
              const pid = env.deviceId.slice(2);
              const pl = env.payload as { lat?: number; lng?: number } | null;
              if (pl && typeof pl.lat === 'number' && typeof pl.lng === 'number') {
                nextStationary = {
                  ...s.participantStationary,
                  [pid]: stepStationaryTracker(
                    s.participantStationary[pid],
                    { lat: pl.lat, lng: pl.lng },
                    env.gwTs,
                  ),
                };
              }
            }

            let nextVideoHealth = s.videoHealth;
            if (!env.deviceId.startsWith('p:') && env.attribute === 'video') {
              const vp = env.payload as VideoPayload;
              const prevVh = s.videoHealth[env.deviceId];
              nextVideoHealth = {
                ...s.videoHealth,
                [env.deviceId]: {
                  enabled: Boolean(vp?.enabled && vp?.url),
                  url: vp?.url ?? null,
                  whepState: prevVh?.whepState ?? (vp?.enabled ? 'connecting' : 'off'),
                  fpsLast3s: prevVh?.fpsLast3s ?? null,
                  lastFrameTs: prevVh?.lastFrameTs ?? null,
                  firstExpectedAt: prevVh?.firstExpectedAt ?? now,
                },
              };
            }

            return {
              telemetry: { ...s.telemetry, [env.deviceId]: devTel },
              droneTracks: nextTracks,
              participantStationary: nextStationary,
              videoHealth: nextVideoHealth,
            };
          });
          get().recomputeFreshness();
        },
        onEnded: () => {
          set((s) => ({
            endedReason: 'Incident ended by owner',
            socketStatus: 'disconnected',
            state: s.state ? { ...s.state, meta: { ...s.state.meta, status: 'ended', endedAt: Date.now() } } : null,
          }));
          appendLog('ended', 'Incident ended');
          get().recomputeFreshness();
        },
        onPong: ({ serverNow, rttMs }) => {
          updateOffset(serverNow, rttMs);
        },
        onFlags: (flags) => {
          set({ flags });
          get().recomputeFreshness();
          syncDebugGlobal();
        },
        onAuthRejected: (reason) => {
          set({ authError: reason, endedReason: reason === 'ended' ? 'This incident has ended' : null });
          appendLog('auth_error', reason);
        },
      });
      syncDebugGlobal();
    },

    disconnectSession() {
      incidentSocket.disconnect();
      set({
        incidentId: null,
        joinToken: null,
        participantId: null,
        participantKey: null,
        state: null,
        events: [],
        socketStatus: 'disconnected',
        telemetry: {},
        droneTracks: {},
        participantStationary: {},
        videoHealth: {},
        freshness: {},
        hysteresis: {},
        outbox: [],
      });
      syncDebugGlobal();
    },

    async sendCommand(type, data) {
      const s = get();
      if (!s.incidentId) return;
      const item: OutboxItem = {
        cmdId: createUuid(),
        type,
        data,
        clientTs: Date.now(),
        status: 'queued',
      };
      const nextOutbox = [...s.outbox, item];
      saveOutbox(s.incidentId, nextOutbox);
      set({ outbox: nextOutbox });
      await get().flushOutbox();
    },

    retryOutboxItem(cmdId) {
      const s = get();
      if (!s.incidentId) return;
      const next = s.outbox.map((i) => (i.cmdId === cmdId ? { ...i, status: 'queued' as const, error: undefined } : i));
      saveOutbox(s.incidentId, next);
      set({ outbox: next });
      void get().flushOutbox();
    },

    discardOutboxItem(cmdId) {
      const s = get();
      if (!s.incidentId) return;
      const next = s.outbox.filter((i) => i.cmdId !== cmdId);
      saveOutbox(s.incidentId, next);
      set({ outbox: next });
    },

    async flushOutbox() {
      if (flushing) return;
      const s = get();
      if (!s.incidentId || s.socketStatus !== 'connected') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      flushing = true;
      try {
        while (true) {
          const cur = get();
          if (cur.socketStatus !== 'connected' || !cur.incidentId) break;
          const nextItem = cur.outbox.find((i) => i.status === 'queued');
          if (!nextItem) break;

          if (cur.flag('offline_queue_drop') && nextItem.type === 'message.send' && Date.now() - nextItem.clientTs > 400) {
            const dropped = cur.outbox.filter((i) => i.cmdId !== nextItem.cmdId);
            saveOutbox(cur.incidentId, dropped);
            set({ outbox: dropped });
            continue;
          }

          set((st) => ({
            outbox: st.outbox.map((i) => (i.cmdId === nextItem.cmdId ? { ...i, status: 'sending' } : i)),
          }));
          const ack = await incidentSocket.sendCmd(toCommand(nextItem));
          const incId = get().incidentId;
          if (!incId) break;

          if (ack.ok) {
            const remaining = get().outbox.filter((i) => i.cmdId !== nextItem.cmdId);
            saveOutbox(incId, remaining);
            set({ outbox: remaining });
          } else if (ack.error === 'offline' || ack.error === 'timeout') {
            const reverted = get().outbox.map((i) =>
              i.cmdId === nextItem.cmdId ? { ...i, status: 'queued' as const } : i,
            );
            saveOutbox(incId, reverted);
            set({ outbox: reverted });
            break;
          } else {
            const failed = get().outbox.map((i) =>
              i.cmdId === nextItem.cmdId ? { ...i, status: 'failed' as const, error: ack.error ?? 'rejected' } : i,
            );
            saveOutbox(incId, failed);
            set({ outbox: failed });
          }
        }
      } finally {
        flushing = false;
        syncDebugGlobal();
      }
    },

    setQuality(level) {
      set({ quality: level });
      incidentSocket.setQuality(level);
    },

    selectDrone(deviceId) {
      set({ selectedDroneId: deviceId });
    },

    selectParticipant(participantId) {
      set({ selectedParticipantId: participantId });
    },

    selectAnnotation(annId) {
      set({ selectedAnnotationId: annId });
    },

    selectShare(shareId) {
      set({ selectedShareId: shareId });
    },

    panTo(lat, lng, zoom) {
      set((s) => ({ panTarget: { lat, lng, zoom, seq: (s.panTarget?.seq ?? 0) + 1 } }));
    },

    setFollowDrone(deviceId) {
      set({ followDroneId: deviceId });
    },

    setShowHistory(v) {
      set({ showHistory: v });
    },

    setShowBriefing(v) {
      set({ showBriefing: v });
    },

    pushToast(text) {
      const id = createUuid();
      set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, ts: Date.now() }] }));
    },

    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    updateVideoHealth(deviceId, patch) {
      set((s) => {
        const cur = s.videoHealth[deviceId] ?? {
          enabled: false,
          url: null,
          whepState: 'off' as const,
          fpsLast3s: null,
          lastFrameTs: null,
          firstExpectedAt: Date.now() + s.serverOffsetMs,
        };
        return {
          videoHealth: {
            ...s.videoHealth,
            [deviceId]: { ...cur, ...patch },
          },
        };
      });
      get().recomputeFreshness();
    },

    recomputeFreshness() {
      const s = get();
      if (!s.state) return;
      const now = Date.now() + s.serverOffsetMs;
      const viewerConnected = s.socketStatus === 'connected';
      const simUp = s.state.simulatorStatus === 'connected';
      const staleAsLiveBug = s.flag('stale_as_live');
      const frozenVideoLiveBug = s.flag('frozen_video_live');
      const unavailableAsLiveBug = s.flag('unavailable_badge_as_live');

      const nextHysteresis: Record<string, HysteresisTracker> = { ...s.hysteresis };
      const nextFreshness: Record<string, FreshnessResult> = {};

      const evalAndStore = (key: string, res: FreshnessResult) => {
        const effectiveRes =
          unavailableAsLiveBug && res.state === 'unavailable'
            ? { ...res, state: 'live' as const, reason: 'unavailable_badge_as_live bug active' }
            : res;
        const prevState = s.freshness[key]?.state;
        const stepped = stepFreshnessHysteresis(nextHysteresis[key], effectiveRes);
        nextHysteresis[key] = stepped;
        nextFreshness[key] = stepped.current;
        if (config.metricsEnabled && prevState && prevState !== stepped.current.state) {
          s.metrics.freshnessTransitions.push({
            id: key,
            from: prevState,
            to: stepped.current.state,
            at: now,
            reason: stepped.current.reason,
          });
        }
      };

      // Participants
      for (const p of Object.values(s.state.participants)) {
        if (p.presence !== 'joined') continue;
        const key = `participant:${p.id}`;
        const slot = s.telemetry[`p:${p.id}`]?.location;
        const hasLoc = Boolean(slot?.everReceived || p.location);
        const lastUpdate = slot ? slot.lastUpdateTs : p.location?.ts ?? null;
        const lastGw = slot ? slot.origGwTs : p.location?.ts ?? null;
        const lastSrc = slot?.srcTs ?? null;

        const res = classifyFreshnessForDisplay({
          now,
          viewerConnected,
          sourceLinkUp: p.connection === 'connected',
          hasSource: hasLoc,
          everReceived: hasLoc,
          firstExpectedAt: p.joinedAt,
          lastUpdateTs: lastUpdate,
          lastSrcTs: lastSrc,
          lastGwTs: lastGw,
          rule: FRESHNESS.participantLocation,
        }, staleAsLiveBug);
        evalAndStore(key, res);
      }

      // Drones & their attributes + video
      for (const d of Object.values(s.state.drones)) {
        const attached = d.detachedAt === null;
        const devTel = s.telemetry[d.deviceId] ?? {};
        const hbSlot = devTel.heartbeat;
        const hbConnected = hbSlot ? (hbSlot.payload as HeartbeatPayload)?.connected !== false : true;
        const sourceLinkUp = simUp && hbConnected;

        const posSlot = devTel.global_position;
        const posRes = classifyFreshnessForDisplay({
          now,
          viewerConnected,
          sourceLinkUp,
          hasSource: attached,
          everReceived: Boolean(posSlot?.everReceived),
          firstExpectedAt: d.attachedAt,
          lastUpdateTs: posSlot?.lastUpdateTs ?? null,
          lastSrcTs: posSlot?.srcTs ?? null,
          lastGwTs: posSlot?.origGwTs ?? null,
          rule: FRESHNESS.dronePosition,
        }, staleAsLiveBug);
        evalAndStore(`drone:${d.deviceId}:global_position`, posRes);

        const hbRes = classifyFreshnessForDisplay({
          now,
          viewerConnected,
          sourceLinkUp,
          hasSource: attached,
          everReceived: Boolean(hbSlot?.everReceived),
          firstExpectedAt: d.attachedAt,
          lastUpdateTs: hbSlot?.lastUpdateTs ?? null,
          lastSrcTs: hbSlot?.srcTs ?? null,
          lastGwTs: hbSlot?.origGwTs ?? null,
          rule: FRESHNESS.droneHeartbeat,
        }, staleAsLiveBug);
        evalAndStore(`drone:${d.deviceId}:heartbeat`, hbRes);

        // Other received telemetry attributes (including custom/unknown attributes)
        for (const [attr, slot] of Object.entries(devTel)) {
          if (attr === 'global_position' || attr === 'heartbeat' || attr === 'video') continue;
          const attrRes = classifyFreshnessForDisplay({
            now,
            viewerConnected,
            sourceLinkUp,
            hasSource: attached,
            everReceived: slot.everReceived,
            firstExpectedAt: d.attachedAt,
            lastUpdateTs: slot.lastUpdateTs,
            lastSrcTs: slot.srcTs,
            lastGwTs: slot.origGwTs,
            rule: FRESHNESS.droneTelemetry,
          }, staleAsLiveBug);
          evalAndStore(`drone:${d.deviceId}:${attr}`, attrRes);
        }

        // Aggregate telemetry = worst of position + heartbeat
        evalAndStore(`drone:${d.deviceId}`, worstFreshness([posRes, hbRes]));

        // Video freshness
        const vh = s.videoHealth[d.deviceId];
        const vidEnabled = attached && Boolean(vh?.enabled);
        let vidRes = classifyFreshnessForDisplay({
          now,
          viewerConnected,
          sourceLinkUp: !vidEnabled || vh?.whepState !== 'reconnecting',
          hasSource: vidEnabled,
          everReceived: vidEnabled && vh?.lastFrameTs !== null,
          firstExpectedAt: vh?.firstExpectedAt ?? d.attachedAt,
          lastUpdateTs: vh?.lastFrameTs ?? null,
          lastSrcTs: null,
          lastGwTs: vh?.lastFrameTs ?? null,
          videoFps: vh?.fpsLast3s ?? null,
          rule: FRESHNESS.video,
        });
        if (frozenVideoLiveBug && vidRes.state !== 'live') {
          vidRes = { ...vidRes, state: 'live', reason: 'frozen_video_live bug active' };
        }
        evalAndStore(`drone:${d.deviceId}:video`, vidRes);
      }

      set({ freshness: nextFreshness, hysteresis: nextHysteresis, nowMs: now });
      syncDebugGlobal();
    },

    setMapSnapshotFn(fn) {
      set({ mapSnapshotFn: fn });
      syncDebugGlobal();
    },

    flag(name) {
      return get().flags[name] === true;
    },
  };
});
