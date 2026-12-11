# Full Plan of Action — Live Incident Response

**Branch:** `feat/incident`  
**Cadence:** Execute phase by phase; verify each phase exit gate before advancing; update `CHANGELOG.md`, `docs/AGENT_LOG.md`, `docs/METRICS.md`, `docs/SIMPLIFICATIONS.md`, and `docs/SPEC_NOTES.md`; commit and push to `origin/feat/incident` after every phase.  
**Priority rule:** Complete all **P0** scope cleanly before **P1/P2** enhancements.

---

## Phase 0 — Environment Sanity, Repo Docs & Git Setup
- **Actions:**
  - Create branch `feat/incident` (done), add `.data/` to `.gitignore` (done), run `npm install` (done).
  - Run baseline `npm run typecheck && npm test` to confirm starter-kit tests pass.
  - Save the build specification to `docs/BUILD_SPEC.md`, initialize `CHANGELOG.md`, `docs/PLAN_OF_ACTION.md`, `docs/SIMPLIFICATIONS.md`, `docs/SPEC_NOTES.md`, `docs/AGENT_LOG.md`, `docs/METRICS.md`, and draft `docs/DESIGN.md`.
- **Gate:** `npm run typecheck && npm test` green; initial commit pushed to `origin/feat/incident`.

## Phase 1 — Shared Contracts (`@cockpit/protocol`)
- **Files:** `protocol/src/incident.ts`, `protocol/src/hash.ts`, `protocol/src/reducer.ts`, `protocol/src/index.ts`, `protocol/tests/*.test.ts`.
- **Actions:**
  - Define domain types (`IncidentMeta`, `Participant`, `AttachedDrone`, `Annotation`, `ContextRef`, `Share`, `ChatMessage`, `DroneRequest`, `IncidentState`), event envelope/catalogue (§6.1–6.2), socket & REST DTOs, and validation constants.
  - Implement pure `canonicalJson()` in `hash.ts`.
  - Implement immutable `initialIncidentState()`, `reduceEvent()`, and `foldEvents()` covering every event in §6.2.
  - Write unit tests (≥ 25 assertions): scripted event folding, unknown-event tolerance, `annotation.updated` `supersedes`, `seq` idempotency, duplicate `message.delivered` idempotency, key-order-invariant `canonicalJson`.
- **Gate:** `npm run typecheck -w protocol && npm test -w protocol` green; commit + push + `CHANGELOG.md`.

## Phase 2 — Freshness Model (`@cockpit/protocol`)
- **Files:** `protocol/src/freshness.ts`, `protocol/tests/freshness.test.ts`.
- **Actions:**
  - Export `FRESHNESS` thresholds table (§7.2) and pure `classifyFreshness(input)` (§7.1–7.3) with precedence `disconnected > unavailable > stale > delayed > live`, retained-replay non-advancement of `lastUpdateTs`, and descriptive `reason` strings.
  - Write table-driven tests (≥ 30 cases) covering every precedence edge, threshold boundary, grace period, retained replay, video FPS/stall, and clock offset.
- **Gate:** `npm run typecheck -w protocol && npm test -w protocol` green; commit + push + `CHANGELOG.md`.

## Phase 3 — Backend Core (`backend/src/incidents/*`)
- **Files:** `backend/src/incidents/{config,flags,eventlog,media,service,freshness-watch,gateway,router}.ts`, `backend/src/socket/retained.ts`, `backend/src/socket/server.ts`, `backend/src/app.ts`, `docker-compose.yml`, `backend/tests/incidents.test.ts`.
- **Actions:**
  - Zero new backend npm dependencies (`node:crypto`, `node:fs`, `node:path`).
  - Add `RetainedStore.entries(prefix)` and `tap` hook inside `emit()` in `server.ts`; wire `onSimStatus` and `incidentsRouter` in `app.ts`; configure `incident-data:/data`, `DATA_DIR`, `DEBUG_ENDPOINTS` in `docker-compose.yml`.
  - Implement append-only JSONL persistence, SHA-256 hash chain, `chmod 0444` on end, boot recovery with tamper detection, SHA-256 secret hashing + `timingSafeEqual`.
  - Implement REST API (§8.2), `/incident` socket namespace (§8.3), gateway telemetry fan-out without attribute whitelisting + `retained`/`origGwTs` + `quality:'lite'` thinning (§8.4), live participant locations + jump clamping (§8.5), 20 s presence timeout (§8.6), 1 Hz server-side freshness watcher, and flag/metrics debug seams (§12.3, §18.3).
  - Write all 10 integration test suites + flag default test in `backend/tests/incidents.test.ts`.
- **Gate:** `npm run typecheck && npm test` green; commit + push + `CHANGELOG.md`.

## Phase 4 — Frontend Shell, Identity & Presence
- **Files:** `frontend/package.json` (`leaflet`, `@types/leaflet`), `package-lock.json`, `frontend/src/App.tsx`, `frontend/src/config.ts`, `frontend/src/styles-incident.css`, `frontend/src/incident/{api,socket,outbox,store,freshness,geo,testids}.ts`, `frontend/src/incident/pages/{LandingPage,StartPage,JoinPage,RoomPage}.tsx`, `frontend/src/incident/components/{TopBar,ConnectionBanner,FreshnessBadge,ParticipantList,DrawerSheet}.tsx`.
- **Actions:**
  - Preserve `/cockpit` unchanged; add `/`, `/start`, `/i/:joinToken`, `/review/:incidentId`.
  - Implement single-fire `JoinPage` (360 px responsive, ≥ 44 px targets), `StartPage` (idempotent `clientStartId`, drone selector from `/api/devices`, copy/share links), `socket.ts` (server-kick reconnect, `resume`, `hb`), persistent `outbox.ts`, 1 Hz `useFreshnessTicker` with 2-tick improvement hysteresis & min-RTT clock offset, `ParticipantList`, and read-only `window.__LIR__`.
- **Gate:** `npm run typecheck && npm test` green; manual multi-window check (phone + desktop, reload resume, disconnect/end); commit + push + `CHANGELOG.md`.

## Phase 5 — Live Map & Annotations
- **Files:** `frontend/src/incident/components/{LiveMap,MapLegend,AnnotationTools}.tsx`, mock location harness (`?mock=`, `?route=`, `?dev=1`).
- **Actions:**
  - Build Leaflet `LiveMap` with `L.divIcon` DOM markers exposing the exact `data-*` contract (§9.5), OSM tiles + `VITE_MAP_TILES=none` dark grid, incremental DOM updates ≤ 4 Hz, drone tracks (last 120 pts) and P1 view cone (`attitude.yaw`), non-animated frozen stale markers, `Fit all` / `Follow` / `Locate me`, and `window.__LIR__.mapSnapshot()`.
  - Build `AnnotationTools` (point/line/area, kinds, `ContextRef`, `annotation.updated` + `supersedes` replacement, `Show history` toggle, P1 assignee).
- **Gate:** `npm run typecheck && npm test` green; verified live drone tracking, annotation sync/supersede, and `socket-drop 100` stale transition; commit + push + `CHANGELOG.md`.

## Phase 6 — Drone Detail, Video Health & Dynamic Telemetry
- **Files:** `frontend/src/incident/components/{DrawerDroneDetail,DroneVideo,TelemetryGrid}.tsx`.
- **Actions:**
  - Build `DroneDetail` unifying header, time-to-return estimate, `DroneVideo` (reusing `whep.ts` + 500 ms `totalVideoFrames`/`currentTime` FPS & stall detection, visible dim + `STALE/FROZEN`, clean peer teardown on drone switch), generic recursive `TelemetryGrid` with per-attribute freshness badges, and derived warnings.
  - Unit-test `TelemetryGrid` with an invented `foo_bar` attribute.
- **Gate:** `npm run typecheck && npm test` green; verified `video-freeze`, `socket-delay 4000`, `sim-offline`; commit + push + `CHANGELOG.md`.

## Phase 7 — Communication, Urgent ACK, Requests & Photo Sharing
- **Files:** `frontend/src/incident/components/{ChatPanel,Composer,UrgentBanner,RequestsInbox,SharePhoto}.tsx`.
- **Actions:**
  - Implement `ChatPanel` (All / Direct / Group, context chips, delivery/seen/ack receipts & per-recipient popover), `UrgentBanner` (≥ 28 px, ≥ 72 px ACK button, vibrate), `RequestsInbox` (nearest drones + distances, Ack/Done/Decline, `Follow <name>`), and `SharePhoto` (canvas ≤ 1280 px JPEG q=0.7, auto location context, retry-safe upload, camera map markers, P1 drone snapshot).
- **Gate:** `npm run typecheck && npm test` green; verified offline delivery receipt update, urgent ACK, photo share, and command idempotency; commit + push + `CHANGELOG.md`.

## Phase 8 — Late Join Briefing, Feed, Resilience & Shift Change
- **Files:** `frontend/src/incident/components/{BriefingPanel,Feed}.tsx`, shift handover & resilience polish.
- **Actions:**
  - Build deterministic `BriefingPanel` + unified `Feed`.
  - Implement P1 `owner.transfer`, silent-participant (> 60 s stale) and P2 stationary-searcher derived alerts, P1 `lite` bandwidth degradation (`saveData` / `2g` / RTT > 2 s), and reconnect resilience tests (`socket-kick`, `socket-refuse`).
- **Gate:** `npm run typecheck && npm test` green; verified late-join briefing, fault recovery (0 dupes/losses), and ownership transfer; commit + push + `CHANGELOG.md`.

## Phase 9 — Post-Incident Review & Tamper Verification
- **Files:** `frontend/src/incident/pages/ReviewPage.tsx`, `frontend/src/incident/components/{ReviewScrubber,Timeline}.tsx`.
- **Actions:**
  - Build `ReviewPage` (gated to ended incidents + `rk`/owner key, zero write controls), `ReviewScrubber` (1×/10×/60× playback, key-moment ticks, shared `foldEvents(events <= T)` replay), filtered/searchable `Timeline` with "Show on map at that time", "who knew what, when" delivery audit, `/verify` integrity badge, JSON export, and P2 printable summary report.
- **Gate:** `npm run typecheck && npm test` green; verified pre-supersede scrub, `/verify` pass & tamper fail, read-only enforcement; commit + push + `CHANGELOG.md`.

## Phase 10 — Tooling, Smoke Verification, Metrics & Final Docs
- **Files:** `tools/sim-participants.mjs`, `tools/measure.mjs`, `docs/API.md`, `docs/DESIGN.md`, `docs/METRICS.md`, `docs/SIMPLIFICATIONS.md`, `docs/AGENT_LOG.md`, `CHANGELOG.md`.
- **Actions:**
  - Implement `tools/sim-participants.mjs` and `tools/measure.mjs` + gated `METRICS=true` instrumentation (`__LIR__.metrics`, `GET /api/metrics`).
  - Run full smoke script (§15) and `tools/measure.mjs` on the live Docker stack; verify production nginx deep links (`docker compose -f docker-compose.yml up --build`).
  - Finalize `docs/API.md`, `docs/METRICS.md`, `docs/DESIGN.md` (populated with actual measured headline numbers), and `CHANGELOG.md`.
- **Gate:** All P0 + implemented P1 items verified, `npm run typecheck && npm test` green, Docker dev & prod verified, final commit & push.
