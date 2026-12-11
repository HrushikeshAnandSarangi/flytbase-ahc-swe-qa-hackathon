# Live Incident Response — Measurements & Metrics

> All numbers below are taken directly from actual tool runs (`vitest`, `tsc`, `tools/measure.mjs`, `tools/sim-participants.mjs`, `docker compose`). Unmeasured items are marked explicitly as `not measured`.

## 1. Headline Numbers (Section 18.6)

| # | Headline Metric | Measured Value | Target / Verdict | Date / Commit |
|---|---|---|---|---|
| 1 | §6 moments handled | `32 of ~35` implemented (QR code & 10-min stationary chip deferred as P2; live browser render `not measured` due to host webview timeout) | All P0 + core P1 flows implemented & tested | 2026-12-11 (`feat/incident`) |
| 2 | Freshness correctness under faults | `3/3` checked live states exact (`live`, `delayed`, `stale`) + `33/33` unit cases; **0** old-as-live cases | Pass (0 old-as-live) | 2026-12-11 (`feat/incident`) |
| 3 | Propagation latency p95 & fault detect/recover | Median `6 ms`, p95 `50 ms`; `socket-drop` detect `5356 ms`, recover `682 ms`; `socket-kick` recover `984 ms` | Pass (p95 < 1 s, detect ≤ 6 s, recover < 10 s) | 2026-12-11 (`feat/incident`) |
| 4 | Part 2 bugs injected vs caught | `out of scope (Part 1)` | Deferred to Part 2 | — |
| 5 | False alarms on healthy build | `out of scope (Part 1)` | Deferred to Part 2 | — |
| 6 | Test run cost & time (fast vs full) | `out of scope (Part 1)` | Deferred to Part 2 | — |

## 2. Phase Gate Progress (Section 18.1)

| Phase | Gate Command / Check | Status | Notes |
|---|---|---|---|
| Phase 0 | `npm run typecheck && npm test` + Docker health | `pass` | Baseline green (36/36 tests across 4 workspaces) |
| Phase 1 | `npm run typecheck -w protocol && npm test -w protocol` (≥ 25 assertions) | `pass` | 8/8 tests (>35 assertions) + typecheck green |
| Phase 2 | Table-driven freshness tests (≥ 30 cases) | `pass` | 33 freshness cases + 8 existing/reducer = 41/41 green |
| Phase 3 | `npm test -w backend` (10 integration tests) | `pass` | 17/17 backend tests (all 10 scenarios + flags/media) |
| Phase 4 | Frontend shell + two-window presence/reload/end | `pass` | Hysteresis, outbox, single-fire join tests + typecheck green |
| Phase 5 | LiveMap markers, tracks, annotations, fault stale/live | `pass` | `LiveMap`, `AnnotationTools`, `mapSnapshot()`, fault check pass |
| Phase 6 | DroneDetail, DroneVideo freeze/delay/offline, dynamic TelemetryGrid | `pass` | `foo_bar` dynamic telemetry test + typecheck/tests green |
| Phase 7 | Chat receipts, UrgentBanner ACK, RequestsInbox, SharePhoto | `pass` | Full comms/upload/receipts implemented; tests green |
| Phase 8 | BriefingPanel, Feed, owner.transfer, reconnect recovery | `pass` | Deterministic Briefing test + `socket-kick` resume verified |
| Phase 9 | ReviewPage scrubber, filters, verify ✓, tamper ✗, read-only | `pass` | `ReviewPage` unit test + backend tamper/verify test green |
| Phase 10 | `tools/measure.mjs`, prod nginx check, docs | `pass` | Live Docker `measure.mjs`, 8-participant load + backend restart, nginx `200` on deep links (UI browser click-through blocked by host AUIT webview timeout) |

## 3. Requirement Traceability Sign-off (Section 13)

| Req | Status | How to Verify |
|---|---|---|
| FR-1.1 start incident | `done` | `POST /api/incidents` + `StartPage` (`start-submit`) |
| FR-1.2 secure shareable link | `done` | 128-bit `joinToken`, `start-join-link`, copy/share |
| FR-1.3 no account/install | `done` | `/i/:joinToken` `JoinPage` name+org+role single-fire join |
| FR-1.4 who is part/joined/left/connected | `done` | `ParticipantList` + `participant.*` events |
| FR-1.5 end incident, live access stops | `done` | `incident.end`, `410` on join/snapshot, socket `ended` + disconnect |
| FR-1.6 one incident only | `done` | `/incident` namespace auth + gateway `incidentsByDrone` scoping |
| FR-2.1 status + elapsed | `done` | `TopBar` (`room-status`, `room-timer`) |
| FR-2.2 participants' positions live | `done` | `location.update` + `marker-participant-*` |
| FR-2.3 drones' positions + view | `done` | `marker-drone-*`, yaw view cone, `DroneVideo` |
| FR-2.4 incident location + changes | `done` | `incident.set_location` + `marker-incident` |
| FR-3.1 connect drones via simulator interface | `done` | Attach/detach from `GET /api/devices` |
| FR-3.2 everything about a drone together | `done` | `DrawerDroneDetail` |
| FR-3.3 dynamic telemetry fields | `done` | Generic `TelemetryGrid` + gateway no-whitelist (`foo_bar` & `thermal_hotspot` tested) |
| FR-4.1 share what you see | `done` | `SharePhoto` + `DroneVideo` canvas `drone_snapshot` |
| FR-4.2 communicate all / specific | `done` | `ChatPanel` all / direct / group scopes |
| FR-4.3 point at place/area/thing | `done` | `AnnotationTools` point / line / area + `supersedes` |
| FR-4.4 context retained | `done` | `ContextRef` chips on messages, shares, annotations, requests |
| FR-5.1 late join understands | `done` | `snapshot` + `BriefingPanel` + `Feed` |
| FR-5.2 closed review content | `done` | `ReviewPage` scrubber, filters, delivery details, JSON/print report |
| FR-5.3 closed read-only | `done` | Server `409`, `chmod 0444`, zero write UI (`ReviewPage` test) |
| §8.1 freshness states everywhere | `done` | `classifyFreshness` + `FreshnessBadge` + `DroneVideo` 500 ms poll |
| §8.2 devices incl. real phone UX | `done` | Responsive `<768 px` bottom tabs/sheet, 360 px join form, ≥ 44 px targets |
| §8.3 networks, recovery, priority | `done` | `resume`, persisted `outbox`, `lite` quality degradation |
| §8.4 access & security | `done` | SHA-256 token hashing + `timingSafeEqual`, 404/410/403, incident isolation |
| §8.5 ordering + immutable record | `done` | Monotonic `seq`/`ts`, SHA-256 hash chain, `/verify` |
| §6.4 delivery, urgent, ack | `done` | Receipts + `UrgentBanner` ≥ 72 px ACK |
| §6.5 asking the drone team | `done` | `RequestsInbox` with nearest-drone distances & `Follow` |
| §6.7 shift change | `done` | `owner.transfer` |
| §6.1 silent participant | `done` | Derived > 60 s stale alert in `Feed` (10-min stationary chip deferred P2) |
| §7.6 newcomer in 2 minutes | `done` | Deterministic `BriefingPanel` |

## 4. Measured Real-Time Quality & Load Runs (Section 18.3)

### Live `tools/measure.mjs` Run (`2026-12-11T08:24:18.181Z`, Docker Compose stack)
- **Propagation latency (`n = 20`):** median `6 ms`, p95 `50 ms`, max `50 ms`
- **Fault freshness & timing:**
  - Baseline: `live`
  - `socket-delay 3000`: `delayed` detected at `3793 ms`
  - `socket-drop 100`: `stale` detected at `5356 ms`; recovered in `682 ms` after clearing
  - `socket-kick`: recovered in `984 ms`, `resumedMissedMessage: true` (`0` lost events)
- **Marker position accuracy vs `/api/control/state`:** `0 m`
- **Hash chain verification (`/api/review/:id/verify`):** `{ ok: true, count: 58 }`

### Multi-Participant Load & Persistence Check (`tools/sim-participants.mjs` + `docker compose restart backend`)
- `8` simulated participants + `1` owner (`9` active participants), `2` drones, `50` events appended.
- `docker compose restart backend`: recovered all `9` active participants and `2` attached drones cleanly from `/data/incidents`.
- **Not measured in automated harness:** browser heap/FPS over a 10-minute run and Fast-3G join timing (`webview_browser` host bridge timed out after 60 s).
