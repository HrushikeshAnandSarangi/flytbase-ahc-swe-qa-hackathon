import type {
  Annotation,
  AnnotationCreatedData,
  AnnotationRemovedData,
  AnnotationUpdatedData,
  AttachedDrone,
  ChatMessage,
  DroneAlertData,
  DroneAttachedData,
  DroneBatteryData,
  DroneDetachedData,
  DroneFreshnessData,
  DronePositionData,
  DroneRequest,
  DroneStatusData,
  IncidentAlert,
  IncidentEndedData,
  IncidentEvent,
  IncidentLocationSetData,
  IncidentStartedData,
  IncidentState,
  KeyEventSummary,
  MessageReceiptData,
  MessageSentData,
  OwnerTransferredData,
  Participant,
  ParticipantConnectionData,
  ParticipantJoinedData,
  ParticipantLeftData,
  ParticipantLocationData,
  RequestCreatedData,
  RequestUpdatedData,
  ShareCreatedData,
  SourceStatusData,
} from './incident.js';

const MAX_ALERTS_IN_STATE = 200;
const MAX_KEY_EVENTS_IN_STATE = 60;

export function createEmptyIncidentState(incidentId = ''): IncidentState {
  return {
    meta: {
      id: incidentId,
      title: '',
      status: 'active',
      startedAt: 0,
      endedAt: null,
      location: null,
    },
    participants: {},
    drones: {},
    annotations: {},
    shares: {},
    messages: {},
    requests: {},
    alerts: [],
    keyEvents: [],
    simulatorStatus: 'connected',
    lastSeq: 0,
    lastEventTs: 0,
  };
}

export function initialIncidentState(
  startedEvent: IncidentEvent<'incident.started', IncidentStartedData>,
  incidentId?: string,
): IncidentState {
  const empty = createEmptyIncidentState(incidentId ?? startedEvent.data.incidentId ?? '');
  return reduceEvent(empty, startedEvent);
}

function appendKeyEvent(list: KeyEventSummary[], event: IncidentEvent, summary: string): KeyEventSummary[] {
  const next = [...list, { seq: event.seq, ts: event.ts, type: event.type, actor: event.actor, summary }];
  return next.length > MAX_KEY_EVENTS_IN_STATE ? next.slice(-MAX_KEY_EVENTS_IN_STATE) : next;
}

function appendAlert(list: IncidentAlert[], alert: IncidentAlert): IncidentAlert[] {
  const next = [...list, alert];
  return next.length > MAX_ALERTS_IN_STATE ? next.slice(-MAX_ALERTS_IN_STATE) : next;
}

function applyReceipt(
  state: IncidentState,
  event: IncidentEvent,
  data: MessageReceiptData,
  field: 'deliveredAt' | 'seenAt' | 'ackedAt',
): IncidentState {
  const msg = state.messages[data.messageId];
  if (!msg) return { ...state, lastSeq: event.seq, lastEventTs: event.ts };
  const existing = msg.receipts[data.participantId];
  if (existing && existing[field] !== undefined) {
    return { ...state, lastSeq: event.seq, lastEventTs: event.ts };
  }
  const updatedReceipt = { ...(existing ?? {}), [field]: event.ts };
  const updatedMsg: ChatMessage = {
    ...msg,
    receipts: { ...msg.receipts, [data.participantId]: updatedReceipt },
  };
  return {
    ...state,
    messages: { ...state.messages, [msg.id]: updatedMsg },
    lastSeq: event.seq,
    lastEventTs: event.ts,
  };
}

export function reduceEvent(state: IncidentState, event: IncidentEvent): IncidentState {
  if (event.seq <= state.lastSeq) return state;

  const baseSeq = { lastSeq: event.seq, lastEventTs: event.ts };

  switch (event.type) {
    case 'incident.started': {
      const d = event.data as IncidentStartedData;
      return {
        ...state,
        ...baseSeq,
        meta: {
          ...state.meta,
          id: state.meta.id || d.incidentId || '',
          title: d.title,
          status: 'active',
          startedAt: event.ts,
          endedAt: null,
          location: d.location
            ? {
                lat: d.location.lat,
                lng: d.location.lng,
                label: d.location.label,
                setAt: event.ts,
                setBy: event.actor ?? 'system',
              }
            : null,
        },
        keyEvents: appendKeyEvent(state.keyEvents, event, `Incident "${d.title}" started`),
      };
    }

    case 'incident.location_set': {
      const d = event.data as IncidentLocationSetData;
      return {
        ...state,
        ...baseSeq,
        meta: {
          ...state.meta,
          location: {
            lat: d.lat,
            lng: d.lng,
            label: d.label,
            setAt: event.ts,
            setBy: event.actor ?? 'system',
          },
        },
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          `Incident location updated${d.label ? ` (${d.label})` : ''}`,
        ),
      };
    }

    case 'incident.ended': {
      const d = (event.data ?? {}) as IncidentEndedData;
      return {
        ...state,
        ...baseSeq,
        meta: {
          ...state.meta,
          status: 'ended',
          endedAt: event.ts,
        },
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          `Incident ended${d.reason ? `: ${d.reason}` : ''}`,
        ),
      };
    }

    case 'owner.transferred': {
      const d = event.data as OwnerTransferredData;
      const nextParticipants = { ...state.participants };
      if (nextParticipants[d.from]) {
        nextParticipants[d.from] = { ...nextParticipants[d.from], isOwner: false };
      }
      if (nextParticipants[d.to]) {
        nextParticipants[d.to] = { ...nextParticipants[d.to], isOwner: true };
      }
      const fromName = nextParticipants[d.from]?.name ?? d.from;
      const toName = nextParticipants[d.to]?.name ?? d.to;
      return {
        ...state,
        ...baseSeq,
        participants: nextParticipants,
        keyEvents: appendKeyEvent(state.keyEvents, event, `Ownership transferred from ${fromName} to ${toName}`),
      };
    }

    case 'participant.joined': {
      const d = event.data as ParticipantJoinedData;
      const p: Participant = {
        id: d.participantId,
        name: d.name,
        org: d.org,
        role: d.role,
        isOwner: d.isOwner,
        presence: 'joined',
        connection: 'connected',
        joinedAt: event.ts,
        leftAt: null,
        lastSeenAt: event.ts,
        location: null,
      };
      return {
        ...state,
        ...baseSeq,
        participants: { ...state.participants, [p.id]: p },
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          `${d.name}${d.org ? ` (${d.org})` : ''} joined`,
        ),
      };
    }

    case 'participant.left': {
      const d = event.data as ParticipantLeftData;
      const existing = state.participants[d.participantId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        participants: {
          ...state.participants,
          [d.participantId]: {
            ...existing,
            presence: 'left',
            connection: 'disconnected',
            leftAt: event.ts,
          },
        },
        keyEvents: appendKeyEvent(state.keyEvents, event, `${existing.name} left`),
      };
    }

    case 'participant.connection': {
      const d = event.data as ParticipantConnectionData;
      const existing = state.participants[d.participantId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        participants: {
          ...state.participants,
          [d.participantId]: {
            ...existing,
            connection: d.state,
            lastSeenAt: event.ts,
          },
        },
      };
    }

    case 'participant.location': {
      const d = event.data as ParticipantLocationData;
      const existing = state.participants[d.participantId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        participants: {
          ...state.participants,
          [d.participantId]: {
            ...existing,
            lastSeenAt: event.ts,
            location: {
              lat: d.lat,
              lng: d.lng,
              accuracy: d.accuracy,
              heading: d.heading,
              ts: event.ts,
            },
          },
        },
      };
    }

    case 'drone.attached': {
      const d = event.data as DroneAttachedData;
      const prev = state.drones[d.deviceId];
      const drone: AttachedDrone = {
        deviceId: d.deviceId,
        name: d.name,
        attachedAt: prev?.attachedAt ?? event.ts,
        detachedAt: null,
        last: prev?.last ?? null,
      };
      return {
        ...state,
        ...baseSeq,
        drones: { ...state.drones, [d.deviceId]: drone },
        keyEvents: appendKeyEvent(state.keyEvents, event, `Drone ${d.name} (${d.deviceId}) attached`),
      };
    }

    case 'drone.detached': {
      const d = event.data as DroneDetachedData;
      const existing = state.drones[d.deviceId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        drones: {
          ...state.drones,
          [d.deviceId]: {
            ...existing,
            detachedAt: event.ts,
          },
        },
        keyEvents: appendKeyEvent(state.keyEvents, event, `Drone ${existing.name} detached`),
      };
    }

    case 'drone.position': {
      const d = event.data as DronePositionData;
      const existing = state.drones[d.deviceId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        drones: {
          ...state.drones,
          [d.deviceId]: {
            ...existing,
            last: {
              ...(existing.last ?? { lat: d.lat, lng: d.lng, heightM: d.heightM, posTs: d.srcTs }),
              lat: d.lat,
              lng: d.lng,
              heightM: d.heightM,
              posTs: d.srcTs,
            },
          },
        },
      };
    }

    case 'drone.status': {
      const d = event.data as DroneStatusData;
      const existing = state.drones[d.deviceId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        drones: {
          ...state.drones,
          [d.deviceId]: {
            ...existing,
            last: {
              ...(existing.last ?? { lat: 0, lng: 0, heightM: 0, posTs: event.ts }),
              flightStatus: d.flightStatus,
              inAir: d.inAir,
              armed: d.armed,
            },
          },
        },
      };
    }

    case 'drone.battery': {
      const d = event.data as DroneBatteryData;
      const existing = state.drones[d.deviceId];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        drones: {
          ...state.drones,
          [d.deviceId]: {
            ...existing,
            last: {
              ...(existing.last ?? { lat: 0, lng: 0, heightM: 0, posTs: event.ts }),
              batteryPct: d.percent,
            },
          },
        },
      };
    }

    case 'drone.alert': {
      const d = event.data as DroneAlertData;
      const alert: IncidentAlert = {
        seq: event.seq,
        ts: event.ts,
        deviceId: d.deviceId,
        level: d.level,
        code: d.code,
        message: d.message,
        srcTs: d.srcTs,
      };
      return {
        ...state,
        ...baseSeq,
        alerts: appendAlert(state.alerts, alert),
        keyEvents: appendKeyEvent(state.keyEvents, event, `[${d.level.toUpperCase()}] ${d.deviceId}: ${d.message}`),
      };
    }

    case 'drone.freshness': {
      const d = event.data as DroneFreshnessData;
      const existing = state.drones[d.deviceId];
      if (!existing) return { ...state, ...baseSeq };
      const prevFreshness = existing.last?.freshness ?? {
        telemetry: 'unavailable',
        video: 'unavailable',
        since: event.ts,
      };
      const nextFreshness = {
        ...prevFreshness,
        [d.subject]: d.to,
        since: event.ts,
      };
      return {
        ...state,
        ...baseSeq,
        drones: {
          ...state.drones,
          [d.deviceId]: {
            ...existing,
            last: {
              ...(existing.last ?? { lat: 0, lng: 0, heightM: 0, posTs: event.ts }),
              freshness: nextFreshness,
            },
          },
        },
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          `${d.deviceId} ${d.subject} freshness: ${d.from} -> ${d.to} (${d.reason})`,
        ),
      };
    }

    case 'source.status': {
      const d = event.data as SourceStatusData;
      return {
        ...state,
        ...baseSeq,
        simulatorStatus: d.state,
        keyEvents: appendKeyEvent(state.keyEvents, event, `Simulator ${d.state}`),
      };
    }

    case 'annotation.created': {
      const d = event.data as AnnotationCreatedData;
      const ann: Annotation = {
        id: d.id,
        version: d.version ?? 1,
        kind: d.kind,
        label: d.label,
        note: d.note,
        geometry: d.geometry,
        status: d.status ?? 'active',
        supersedes: d.supersedes ?? null,
        supersededBy: d.supersededBy ?? null,
        assignee: d.assignee ?? null,
        createdBy: d.createdBy,
        createdAt: d.createdAt ?? event.ts,
        updatedBy: d.updatedBy ?? null,
        updatedAt: d.updatedAt ?? null,
        context: d.context ?? null,
      };
      const nextAnnotations: Record<string, Annotation> = {
        ...state.annotations,
        [ann.id]: ann,
      };
      if (ann.supersedes && nextAnnotations[ann.supersedes]) {
        nextAnnotations[ann.supersedes] = {
          ...nextAnnotations[ann.supersedes],
          status: 'superseded',
          supersededBy: ann.id,
          updatedBy: event.actor ?? ann.createdBy,
          updatedAt: event.ts,
        };
      }
      return {
        ...state,
        ...baseSeq,
        annotations: nextAnnotations,
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          ann.supersedes
            ? `Replaced ${ann.kind} "${ann.label}"`
            : `Marked ${ann.kind} "${ann.label}"`,
        ),
      };
    }

    case 'annotation.updated': {
      const d = event.data as AnnotationUpdatedData;
      const existing = state.annotations[d.id];
      if (!existing) return { ...state, ...baseSeq };
      const updated: Annotation = {
        ...existing,
        version: existing.version + 1,
        label: d.patch.label ?? existing.label,
        note: d.patch.note ?? existing.note,
        geometry: d.patch.geometry ?? existing.geometry,
        kind: d.patch.kind ?? existing.kind,
        assignee: d.patch.assignee !== undefined ? d.patch.assignee : existing.assignee,
        supersedes: d.supersedes ?? existing.supersedes,
        updatedBy: event.actor,
        updatedAt: event.ts,
      };
      const nextAnnotations: Record<string, Annotation> = {
        ...state.annotations,
        [d.id]: updated,
      };
      if (d.supersedes && nextAnnotations[d.supersedes]) {
        nextAnnotations[d.supersedes] = {
          ...nextAnnotations[d.supersedes],
          status: 'superseded',
          supersededBy: d.id,
          updatedBy: event.actor,
          updatedAt: event.ts,
        };
      }
      return {
        ...state,
        ...baseSeq,
        annotations: nextAnnotations,
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          d.supersedes
            ? `Updated ${updated.kind} "${updated.label}" (superseded previous)`
            : `Updated ${updated.kind} "${updated.label}"`,
        ),
      };
    }

    case 'annotation.removed': {
      const d = event.data as AnnotationRemovedData;
      const existing = state.annotations[d.id];
      if (!existing) return { ...state, ...baseSeq };
      return {
        ...state,
        ...baseSeq,
        annotations: {
          ...state.annotations,
          [d.id]: {
            ...existing,
            status: 'removed',
            updatedBy: event.actor,
            updatedAt: event.ts,
          },
        },
      };
    }

    case 'share.created': {
      const d = event.data as ShareCreatedData;
      return {
        ...state,
        ...baseSeq,
        shares: { ...state.shares, [d.id]: d },
        keyEvents: appendKeyEvent(
          state.keyEvents,
          event,
          `Shared ${d.kind}${d.caption ? `: ${d.caption}` : ''}`,
        ),
      };
    }

    case 'message.sent': {
      const d = event.data as MessageSentData;
      const msg: ChatMessage = {
        ...d,
        receipts: {},
      };
      return {
        ...state,
        ...baseSeq,
        messages: { ...state.messages, [msg.id]: msg },
        keyEvents:
          d.priority === 'urgent'
            ? appendKeyEvent(state.keyEvents, event, `URGENT: ${d.text.slice(0, 80)}`)
            : state.keyEvents,
      };
    }

    case 'message.delivered':
      return applyReceipt(state, event, event.data as MessageReceiptData, 'deliveredAt');

    case 'message.seen':
      return applyReceipt(state, event, event.data as MessageReceiptData, 'seenAt');

    case 'message.acked':
      return applyReceipt(state, event, event.data as MessageReceiptData, 'ackedAt');

    case 'request.created': {
      const d = event.data as RequestCreatedData;
      return {
        ...state,
        ...baseSeq,
        requests: { ...state.requests, [d.id]: d },
        keyEvents: appendKeyEvent(state.keyEvents, event, `Drone request (${d.intent}): ${d.text.slice(0, 60)}`),
      };
    }

    case 'request.updated': {
      const d = event.data as RequestUpdatedData;
      const existing = state.requests[d.id];
      if (!existing) return { ...state, ...baseSeq };
      const updated: DroneRequest = {
        ...existing,
        status: d.status,
        droneId: d.droneId !== undefined ? d.droneId : existing.droneId,
        updatedAt: event.ts,
        updatedBy: event.actor,
      };
      return {
        ...state,
        ...baseSeq,
        requests: { ...state.requests, [d.id]: updated },
      };
    }

    default:
      // Forward compatibility: unknown event types advance seq/ts without throwing.
      return { ...state, ...baseSeq };
  }
}

export function foldEvents(events: readonly IncidentEvent[], initial?: IncidentState): IncidentState {
  if (events.length === 0) {
    return initial ?? createEmptyIncidentState();
  }
  let state = initial;
  for (const ev of events) {
    if (!state) {
      state =
        ev.type === 'incident.started'
          ? initialIncidentState(ev as IncidentEvent<'incident.started', IncidentStartedData>)
          : reduceEvent(createEmptyIncidentState(), ev);
    } else {
      state = reduceEvent(state, ev);
    }
  }
  return state ?? createEmptyIncidentState();
}
