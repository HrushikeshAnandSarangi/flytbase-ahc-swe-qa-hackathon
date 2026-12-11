export const LIR_TESTIDS = {
  // StartPage
  startTitle: 'start-title',
  startName: 'start-name',
  startOrg: 'start-org',
  startDrone: (id: string) => `start-drone-${id}`,
  startSubmit: 'start-submit',
  startJoinLink: 'start-join-link',
  startCopyLink: 'start-copy-link',
  startQrCode: 'start-qr-code',
  startReviewLink: 'start-review-link',
  startOpenRoom: 'start-open-room',

  // JoinPage
  joinTitle: 'join-title',
  joinName: 'join-name',
  joinOrg: 'join-org',
  joinRole: (role: 'field' | 'operator' | 'remote') => `join-role-${role}`,
  joinSubmit: 'join-submit',
  joinError: 'join-error',

  // TopBar & connection
  connBanner: 'conn-banner',
  roomTitle: 'room-title',
  roomStatus: 'room-status',
  roomTimer: 'room-timer',
  roomCount: 'room-count',

  // Tabs
  tabMap: 'tab-map',
  tabDrones: 'tab-drones',
  tabPeople: 'tab-people',
  tabChat: 'tab-chat',
  tabMore: 'tab-more',

  // Participants
  participantRow: (id: string) => `participant-row-${id}`,
  participantPresence: (id: string) => `participant-presence-${id}`,
  participantLocation: (id: string) => `participant-location-${id}`,
  participantStationary: (id: string) => `participant-stationary-${id}`,

  // Drones & Telemetry
  droneRow: (id: string) => `drone-row-${id}`,
  droneDetail: 'drone-detail',
  droneVideo: 'drone-video',
  droneFreshness: (id: string) => `drone-freshness-${id}`,
  telemetryRow: (path: string) => `telemetry-row-${path}`,
  telemetryGroup: (attribute: string) => `telemetry-group-${attribute}`,
  alertItem: (n: number | string) => `alert-item-${n}`,

  // Map & Annotations
  marker: (type: string, id: string) => `marker-${type}-${id}`,
  mapFit: 'map-fit',
  mapFollow: 'map-follow',
  mapToggleHistory: 'map-toggle-history',
  toolPoint: 'tool-point',
  toolLine: 'tool-line',
  toolArea: 'tool-area',
  annKind: 'ann-kind',
  annLabel: 'ann-label',
  annSave: 'ann-save',
  annReplace: 'ann-replace',
  annRemove: 'ann-remove',
  annListItem: (id: string) => `ann-list-item-${id}`,

  // Comms, Requests, Share, Feed, Briefing
  chatInput: 'chat-input',
  chatSend: 'chat-send',
  chatMessage: (id: string) => `chat-message-${id}`,
  chatStatus: (id: string) => `chat-status-${id}`,
  urgentBanner: 'urgent-banner',
  urgentAck: 'urgent-ack',
  requestCreate: 'request-create',
  requestItem: (id: string) => `request-item-${id}`,
  requestAck: 'request-ack',
  requestDone: 'request-done',
  requestDecline: 'request-decline',
  sharePhoto: 'share-photo',
  shareSubmit: 'share-submit',
  feedItem: (seq: number) => `feed-item-${seq}`,
  briefingPanel: 'briefing-panel',

  // Lifecycle
  endIncident: 'end-incident',
  endConfirm: 'end-confirm',
  leaveIncident: 'leave-incident',

  // Review
  reviewScrubber: 'review-scrubber',
  reviewEvent: (seq: number) => `review-event-${seq}`,
  reviewVerify: 'review-verify',
} as const;
