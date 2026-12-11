export type FreshnessState = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';

export type IncidentStatus = 'active' | 'ended';
export type ParticipantRole = 'operator' | 'field' | 'remote';
export type ConnectionState = 'connected' | 'disconnected';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface IncidentLocation extends LatLng {
  label?: string;
  setAt: number;
  setBy: string;
}

export interface IncidentMeta {
  id: string;
  title: string;
  status: IncidentStatus;
  startedAt: number;
  endedAt: number | null;
  location: IncidentLocation | null;
}

export interface ParticipantLocation {
  lat: number;
  lng: number;
  accuracy: number | null;
  heading: number | null;
  ts: number;
}

export interface Participant {
  id: string;
  name: string;
  org: string;
  role: ParticipantRole;
  isOwner: boolean;
  presence: 'joined' | 'left';
  connection: ConnectionState;
  joinedAt: number;
  leftAt: number | null;
  lastSeenAt: number | null;
  location: ParticipantLocation | null;
}

export interface AttachedDroneLast {
  lat: number;
  lng: number;
  heightM: number;
  posTs: number;
  flightStatus?: string;
  inAir?: boolean;
  armed?: boolean;
  batteryPct?: number;
  freshness?: {
    telemetry: FreshnessState;
    video: FreshnessState;
    since: number;
  };
}

export interface AttachedDrone {
  deviceId: string;
  name: string;
  attachedAt: number;
  detachedAt: number | null;
  last: AttachedDroneLast | null;
}

export type AnnotationKind =
  | 'incident_location'
  | 'hazard'
  | 'no_go'
  | 'staging'
  | 'search_area'
  | 'route'
  | 'person'
  | 'poi';

export type Geometry =
  | { type: 'point'; at: LatLng }
  | { type: 'line'; points: LatLng[] }
  | { type: 'area'; ring: LatLng[] };

/** Why something was shared/said: where, when, and what was on screen. */
export interface ContextRef {
  at?: LatLng;
  droneId?: string;
  droneAt?: LatLng & { heightM?: number };
  annotationId?: string;
  participantId?: string;
  capturedAt: number;
}

export interface Annotation {
  id: string;
  version: number;
  kind: AnnotationKind;
  label: string;
  note: string;
  geometry: Geometry;
  status: 'active' | 'superseded' | 'removed';
  supersedes: string | null;
  supersededBy: string | null;
  assignee?: string | null;
  createdBy: string;
  createdAt: number;
  updatedBy: string | null;
  updatedAt: number | null;
  context: ContextRef | null;
}

export interface Share {
  id: string;
  kind: 'photo' | 'drone_snapshot' | 'note';
  mediaId: string | null;
  caption: string;
  by: string;
  at: number;
  context: ContextRef | null;
}

export type MessageScope = 'all' | 'direct' | 'group';

export interface MessageReceipt {
  deliveredAt?: number;
  seenAt?: number;
  ackedAt?: number;
}

export interface ChatMessage {
  id: string;
  scope: MessageScope;
  recipients: string[];
  audience: string[];
  from: string;
  text: string;
  priority: 'normal' | 'urgent';
  sentAt: number;
  context: ContextRef | null;
  receipts: Record<string, MessageReceipt>;
}

export interface DroneRequest {
  id: string;
  from: string;
  text: string;
  intent: 'look' | 'follow' | 'other';
  target: ContextRef;
  status: 'open' | 'acknowledged' | 'done' | 'declined';
  droneId: string | null;
  createdAt: number;
  updatedAt: number;
  updatedBy: string | null;
}

export interface IncidentAlert {
  seq: number;
  ts: number;
  deviceId: string;
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  srcTs: number;
}

export interface KeyEventSummary {
  seq: number;
  ts: number;
  type: string;
  actor: string | null;
  summary: string;
}

export interface IncidentState {
  meta: IncidentMeta;
  participants: Record<string, Participant>;
  drones: Record<string, AttachedDrone>;
  annotations: Record<string, Annotation>;
  shares: Record<string, Share>;
  messages: Record<string, ChatMessage>;
  requests: Record<string, DroneRequest>;
  alerts: IncidentAlert[];
  keyEvents: KeyEventSummary[];
  simulatorStatus: ConnectionState;
  lastSeq: number;
  lastEventTs: number;
}

export interface IncidentEvent<T extends string = string, P = unknown> {
  seq: number;
  id: string;
  ts: number;
  type: T;
  actor: string | null;
  data: P;
  prev: string;
  hash: string;
}

// --- Event payload types ---

export interface IncidentStartedData {
  incidentId?: string;
  title: string;
  location?: { lat: number; lng: number; label?: string };
}

export interface IncidentLocationSetData {
  lat: number;
  lng: number;
  label?: string;
}

export interface IncidentEndedData {
  reason?: string;
}

export interface OwnerTransferredData {
  from: string;
  to: string;
}

export interface ParticipantJoinedData {
  participantId: string;
  name: string;
  org: string;
  role: ParticipantRole;
  isOwner: boolean;
}

export interface ParticipantLeftData {
  participantId: string;
  reason: 'left' | 'removed';
}

export interface ParticipantConnectionData {
  participantId: string;
  state: ConnectionState;
}

export interface ParticipantLocationData {
  participantId: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  heading: number | null;
  jump?: boolean;
}

export interface DroneAttachedData {
  deviceId: string;
  name: string;
}

export interface DroneDetachedData {
  deviceId: string;
  name?: string;
}

export interface DronePositionData {
  deviceId: string;
  lat: number;
  lng: number;
  heightM: number;
  srcTs: number;
}

export interface DroneStatusData {
  deviceId: string;
  flightStatus: string;
  inAir: boolean;
  armed: boolean;
}

export interface DroneBatteryData {
  deviceId: string;
  percent: number;
}

export interface DroneAlertData {
  deviceId: string;
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  srcTs: number;
}

export interface DroneFreshnessData {
  deviceId: string;
  subject: 'telemetry' | 'video';
  from: FreshnessState;
  to: FreshnessState;
  reason: string;
}

export interface SourceStatusData {
  source: 'simulator';
  state: ConnectionState;
}

export interface AnnotationCreatedData {
  id: string;
  kind: AnnotationKind;
  label: string;
  note: string;
  geometry: Geometry;
  supersedes: string | null;
  assignee?: string | null;
  createdBy: string;
  createdAt: number;
  context: ContextRef | null;
  version?: number;
  status?: Annotation['status'];
  supersededBy?: string | null;
  updatedBy?: string | null;
  updatedAt?: number | null;
}

export interface AnnotationUpdatedData {
  id: string;
  patch: {
    label?: string;
    note?: string;
    geometry?: Geometry;
    kind?: AnnotationKind;
    assignee?: string | null;
  };
  supersedes?: string;
}

export interface AnnotationRemovedData {
  id: string;
}

export type ShareCreatedData = Share;

export type MessageSentData = Omit<ChatMessage, 'receipts'>;

export interface MessageReceiptData {
  messageId: string;
  participantId: string;
}

export type RequestCreatedData = DroneRequest;

export interface RequestUpdatedData {
  id: string;
  status: DroneRequest['status'];
  droneId?: string | null;
}

// --- Validation limits ---

export const INCIDENT_LIMITS = {
  TITLE_MAX: 80,
  NAME_MAX: 60,
  ORG_MAX: 60,
  TEXT_MAX: 2000,
  CAPTION_MAX: 300,
  LABEL_MAX: 80,
  NOTE_MAX: 500,
  MAX_VERTICES: 200,
  MAX_PARTICIPANTS: 200,
  MAX_MEDIA_BYTES: 3 * 1024 * 1024,
  MAX_CMD_PER_SEC: 30,
  MAX_REPLAY_GAP: 2000,
} as const;

// --- REST & Socket DTOs ---

export interface CreateIncidentRequest {
  title: string;
  ownerName: string;
  ownerOrg: string;
  ownerRole?: ParticipantRole;
  location?: { lat: number; lng: number; label?: string };
  droneIds?: string[];
  clientStartId?: string;
}

export interface CreateIncidentResponse {
  incidentId: string;
  joinToken: string;
  joinUrlPath: string;
  reviewKey: string;
  reviewUrlPath: string;
  participantId: string;
  participantKey: string;
}

export interface JoinInfoResponse {
  title: string;
  status: IncidentStatus;
  participantCount: number;
  drones: number;
}

export interface JoinIncidentRequest {
  name: string;
  org: string;
  role: ParticipantRole;
  clientJoinId: string;
}

export interface JoinIncidentResponse {
  incidentId: string;
  participantId: string;
  participantKey: string;
}

export interface SnapshotResponse {
  state: IncidentState;
  lastSeq: number;
  serverNow: number;
}

export interface IncidentSocketSnapshot {
  state: IncidentState;
  lastSeq: number;
  serverNow: number;
  you: string;
}

export interface IncidentTelemetryEnvelope {
  deviceId: string;
  attribute: string;
  payload: unknown;
  srcTs: number | null;
  gwTs: number;
  origGwTs: number;
  retained: boolean;
  serverNow: number;
}

export type IncidentCommandType =
  | 'location.update'
  | 'leave'
  | 'annotation.create'
  | 'annotation.update'
  | 'annotation.remove'
  | 'incident.set_location'
  | 'share.create'
  | 'message.send'
  | 'message.delivered'
  | 'message.seen'
  | 'message.ack'
  | 'request.create'
  | 'request.update'
  | 'drone.attach'
  | 'drone.detach'
  | 'owner.transfer'
  | 'incident.end';

export interface IncidentCommand<T extends IncidentCommandType = IncidentCommandType, D = unknown> {
  cmdId: string;
  type: T;
  data: D;
  clientTs?: number;
}

export interface IncidentCommandAck<R = unknown> {
  ok: boolean;
  result?: R;
  error?: string;
}
