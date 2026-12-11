# Live Incident Response — REST & Socket API

## 1. REST Endpoints (`http://localhost:4000/api`)

Every response includes `x-request-id` for trace correlation. Error payloads follow `{ "error": "<code_string>", "message": "<human_message>", "field"?: "<field>" }`.

| Method & Path | Auth | Request Body / Query | Response |
|---|---|---|---|
| `POST /api/incidents` | None (owner bootstrap) | `{ title, ownerName, ownerOrg, ownerRole?, location?: { lat, lng, label? }, droneIds?: string[], clientStartId? }` | `201` (or `200` on idempotent `clientStartId`): `{ incidentId, joinToken, joinUrlPath, reviewKey, reviewUrlPath, participantId, participantKey }` |
| `GET /api/join/:joinToken` | Join token | — | `200 { title, status, participantCount, drones }` / `404 not_found` / `410 ended` |
| `POST /api/join/:joinToken` | Join token | `{ name, org, role, clientJoinId }` | `201` (or `200` on idempotent `clientJoinId`): `{ incidentId, participantId, participantKey }` |
| `GET /api/incidents/:incidentId/snapshot` | Header `x-participant-key` | — | `200 { state, lastSeq, serverNow }` / `410 ended` / `403 forbidden` |
| `POST /api/incidents/:incidentId/media` | Header `x-participant-key` | Raw `image/jpeg` or `image/png` body (≤ 3 MB, magic-byte checked) | `201 { mediaId }` / `413 payload_too_large` / `400 invalid_media` |
| `GET /api/incidents/:incidentId/media/:mediaId` | `?pk=` or `?rk=` | Query `pk` (active) or `rk` / owner `pk` (ended) | Image binary (`image/jpeg` or `image/png`) |
| `GET /api/review/:incidentId` | `?rk=` or owner `?pk=` | Only after incident ends (`409 not_ended` otherwise) | `200 { meta, corrupt, summary, participantsSummary }` |
| `GET /api/review/:incidentId/events` | `?rk=` or owner `?pk=` | `?after=0&limit=500&types=a,b&actor=` | `200 { events, nextAfter }` |
| `GET /api/review/:incidentId/verify` | `?rk=` or owner `?pk=` | — | `200 { ok: true, count }` or `{ ok: false, brokenAtSeq }` |
| `GET /api/flags` | None | — | `200 { flags: Record<string, boolean> }` |
| `POST /api/debug/flags` | Requires `DEBUG_ENDPOINTS=true` | `{ flags: Record<string, boolean> }` | `200 { flags }` |
| `POST /api/debug/reset-incidents` | Requires `DEBUG_ENDPOINTS=true` | — | `200 { ok: true }` |
| `GET /api/metrics` | Requires `DEBUG_ENDPOINTS=true` | — | `200 { eventsAppended, commandsAccepted, commandsRejected, reconnects, eventsByType, activeIncidents, activeSockets }` |

---

## 2. Socket.IO Namespace `/incident`

### Handshake
Connect with `auth: { joinToken, participantKey }`. Rejects with `unauthorized` or `ended`.

### Server → Client Events
- `snapshot`: `{ state, lastSeq, serverNow, you }`
- `event`: `IncidentEvent` (strictly ordered `seq`)
- `telemetry`: `{ deviceId, attribute, payload, srcTs, gwTs, origGwTs, retained, serverNow }`
- `ended`: `{ endedAt }` (followed by disconnect)
- `pong`: `{ serverNow, t }`

### Client → Server Events
- `resume`: `{ lastSeq }` → replays missed `event`s, or sends fresh `snapshot` if gap > 2000 or `lastSeq > serverLastSeq`.
- `hb`: `{ t }` → updates presence `lastSeenAt`, responds with `pong`.
- `quality`: `{ level: 'full' | 'lite' }` → enables/disables per-socket telemetry thinning.
- `cmd`: `{ cmdId, type, data, clientTs? }` with `ack({ ok, result?, error? })`. Idempotent by `cmdId` (cached last 500 per participant).

### Command Types (`cmd.type`)
`location.update`, `leave`, `annotation.create`, `annotation.update`, `annotation.remove`, `incident.set_location`, `share.create`, `message.send`, `message.delivered`, `message.seen`, `message.ack`, `request.create`, `request.update`, `drone.attach`, `drone.detach`, `owner.transfer`, `incident.end`.
