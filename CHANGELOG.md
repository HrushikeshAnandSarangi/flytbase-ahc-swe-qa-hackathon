# Changelog

All notable changes to the **Live Incident Response** project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added & Reconciled (Final Submission Package)
- Added 2 held-out blind testing probes (`delivered_count_off_by_one` in `ChatPanel.tsx`, `unavailable_badge_as_live` in `store.ts`; now `9` total flags in `backend/src/incidents/flags.ts`) without adding scenarios for them in `tests/e2e/incident.feature`.
- Extended `tools/run-mutation-suite.mjs` with `--repeat-clean 10` repeatability runs and co-designed vs held-out categorization (`10/10` healthy runs passed with `0` false alarms; `7/7` co-designed + `1/2` held-out caught = `8/9` (`89%`) in `docs/MUTATION_REPORT.md`).
- Added `docs/DESIGN_FACTCHECK.md` (claim-to-proof ledger + resolved spec discrepancies + verification coverage summary) and `docs/VIDEO_SCRIPT.md`.
- Rebuilt `docs/DESIGN.md` and rendered strict 2-page A4 `docs/DESIGN.pdf` via headless Chrome CDP (`tools/render-design-pdf.mjs`), updating `docs/METRICS.md` and `docs/AGENT_LOG.md` with production Vite preview (`13,870 ms` Fast-3G join), `91/91` Vitest results, and latest `measure.mjs` numbers.

### Added (Part 2 Testing & Demo Readiness)
- Populated `FLAG_NAMES` in `backend/src/incidents/flags.ts` with 7 switchable Level 1–3 bugs (`double_join_bug`, `stale_as_live`, `map_wrong_coords`, `frozen_video_live`, `unattached_drone_leak`, `offline_queue_drop`, `review_missing_audit`), broadcast live over `/incident` on toggle, and added an interactive **Part 2 Demo — Switchable Bug Flags** panel to `backend/public/dashboard.html`.
- Added Gherkin BDD feature suite (`tests/e2e/incident.feature`) mapped to Levels 1–3, §6 moments, and §8.1 freshness, executed by the strictly blind Chrome CDP oracle runner (`tools/test-system.mjs`) and automated mutation matrix (`tools/run-mutation-suite.mjs` → `docs/MUTATION_REPORT.md`, `7/7` caught, `0` false alarms).
- Finalized submission-ready 2-page [DESIGN.md](docs/DESIGN.md) covering Part 1 + Part 2 architecture, semantic oracles, mutation results, flakiness/cost controls, and next steps.

### Added (Part 1 Completions)
- Added zero-dependency ISO/IEC 18004 Byte-mode QR code SVG encoder (`frontend/src/incident/qr.ts`, `QrCode.tsx`) rendered on `StartPage` (`start-qr-code`) for instant phone scanning.
- Added 10-minute stationary searcher detection (`stepStationaryTracker` in `geo.ts`, tracked per participant in `store.ts`) displaying a `STATIONARY <N>m` badge in `ParticipantList` and an alert in `Feed`.
- Added headless Chrome CDP end-to-end smoke runner (`tools/browser-smoke.mjs`) testing desktop + mobile `390×844` Fast-3G join, live map DOM motion, fault staleness/recovery, urgent ACK, offline queue recovery, JS heap/FPS, and read-only `ReviewPage` verification (`0` console errors).

### Fixed
- Fixed an infinite re-render loop (`Maximum update depth exceeded`) in `ChatPanel.tsx` by memoizing `visibleMessages` and tracking seen confirmations in a ref (`seenSentRef`) with `incidentSocket.sendCmd`.
- Fixed initial join briefing drawer visibility on mobile viewports (`RoomPage.tsx` now switches mobile tab to `more` when `justJoined` is true).
- Fixed live drone markers appearing frozen/stacked on `LiveMap.tsx` by replacing the starved 100 ms `useEffect` debounce with a 250 ms (4 Hz) leading+trailing throttle, scoping initial `fitBounds` to within 50 km of scene targets (drones/incident/annotations) so distant real GPS positions do not zoom out to country scale, adding `zIndexOffset` priority for moving/selected drones, and adding a `Fit drones` map control.

### Phase 10 — Tooling, Measurements, Hardening & Design Doc
- Added `tools/sim-participants.mjs` (multi-participant load simulator) and `tools/measure.mjs` (latency, freshness fault detection/recovery, marker accuracy, and integrity measurement harness).
- Added sliding-window `429` rate limiting on `POST /api/incidents` and `POST /api/join/:joinToken` in `backend/src/incidents/router.ts`.
- Verified production Vite build (`npm run build -w frontend`), production `nginx:1.27-alpine` SPA deep links (`/`, `/i/:token`, `/review/:id`, `/cockpit` returning HTTP `200`), live `measure.mjs` run, 8-participant load test, and `docker compose restart backend` persistence recovery.
- Completed [API.md](docs/API.md), [METRICS.md](docs/METRICS.md), [SIMPLIFICATIONS.md](docs/SIMPLIFICATIONS.md), [AGENT_LOG.md](docs/AGENT_LOG.md), and [DESIGN.md](docs/DESIGN.md).

### Phase 9 — Post-Incident Review & Tamper Verification
- Implemented `ReviewPage.tsx`, `ReviewScrubber.tsx`, and `Timeline.tsx` gated to ended incidents with `rk` or owner `participantKey` and zero write controls.
- Implemented timeline scrubbing replay (`1×`/`10×`/`60×`) using the shared `foldEvents()` reducer, key-moment ticks, category/actor/free-text filtering, "Who knew what, when" delivery/seen/ack audit, `/verify` integrity badge, JSON event export, and printable summary report.
- Added `ReviewPage` read-only and scrubber unit test; 89/89 tests and `npm run typecheck` pass.

### Phase 8 — Late Join Briefing, Feed, Resilience & Shift Change
- Implemented deterministic `BriefingPanel.tsx` summarizing incident status, duration, active zones (`no_go`, `hazard`, `staging`), drones, participants grouped by org, open requests/unacked urgents, shift-handover `owner.transfer`, and last 10 key events from `IncidentState` alone.
- Implemented unified `Feed.tsx` displaying shares, key events, and derived silent-participant warnings (> 60 s stale location).
- Added automatic `lite` bandwidth degradation on `saveData`, `slow-2g`/`2g`, or RTT > 2000 ms, plus manual bandwidth toggle in `RoomPage.tsx`.
- Added `BriefingPanel` unit test; 88/88 tests and `npm run typecheck` pass.

### Phase 7 — Communication, Urgent ACK, Requests & Photo Sharing
- Implemented `ChatPanel.tsx` and `Composer.tsx` supporting Everyone / Direct / Group scopes, location context chips, per-message delivery/seen/ack receipts with recipient detail breakdown, offline recipient status, and outbox retry/discard controls.
- Implemented `UrgentBanner.tsx` with full-width high-contrast alert overlay (≥ 28 px text, ≥ 72 px ACK button, `navigator.vibrate`, 140-char expandable preview).
- Implemented `RequestsInbox.tsx` with look/follow/other intents, nearest-drone distance calculations, operator `Acknowledge`/`Done`/`Decline` controls, and `Follow <name>` map focus.
- Implemented `SharePhoto.tsx` with client-side canvas downscaling (≤ 1280 px JPEG q=0.7), auto-attached location context, upload retry, camera map markers (`LiveMap.tsx`), and photo lightbox modal (`RoomPage.tsx`).
- Verified `npm run typecheck` and 87/87 tests pass.

### Phase 6 — Drone Detail, Video Health & Dynamic Telemetry
- Implemented `DroneVideo.tsx` reusing `playWhep` with 500 ms `getVideoPlaybackQuality` / `currentTime` frame health monitoring, visible dimming + `STALE/FROZEN` indicator when stalled, `lite`-mode pause/tap-to-play, clean `RTCPeerConnection` teardown on drone switch, and canvas snapshot capture.
- Implemented generic `TelemetryGrid.tsx` recursively flattening any reported drone telemetry attributes with per-attribute `FreshnessBadge`s and curated key facts.
- Implemented `DrawerDroneDetail.tsx` combining drone list, owner attach/detach from `/api/devices`, battery bar & time-to-return estimate, derived warnings (`LOW BATTERY`, `TELEMETRY STALE`, `VIDEO FROZEN`, `SIMULATOR OFFLINE`), alerts, and telemetry grid.
- Added unit test verifying `TelemetryGrid` renders dynamic unknown attributes (`foo_bar`); 87/87 tests and `npm run typecheck` pass.

### Phase 5 — Live Map & Annotations
- Implemented `LiveMap.tsx` with Leaflet, OSM tiles + `VITE_MAP_TILES=none` offline grid fallback, incremental DOM `L.divIcon` markers with required `data-*` attributes (`data-testid`, `data-entity-type`, `data-entity-id`, `data-lat`, `data-lng`, `data-freshness`, `data-age-ms`, `data-selected`, `aria-label`), drone tracks, P1 view cone (`attitude.yaw`), non-animated frozen stale markers, and `window.__LIR__.mapSnapshot()`.
- Implemented `AnnotationTools.tsx` & `MapLegend.tsx` supporting Point, Line, Area, incident location updates, `ContextRef` attachment, boundary replacement (`supersedes`), `Show history` toggle, and search-area assignment.
- Implemented `location-sender.ts` supporting browser geolocation plus `?mock=`, `?route=`, and `?dev=1` testing harness.
- Verified `npm run typecheck` and 86/86 unit/integration tests pass.

### Phase 4 — Frontend Shell, Identity & Presence
- Added `leaflet` and `@types/leaflet` to `frontend/package.json` and updated `package-lock.json`.
- Updated `frontend/src/App.tsx` with routes `/`, `/cockpit` (original Cockpit preserved), `/start`, `/i/:joinToken`, and `/review/:incidentId`.
- Added `frontend/src/incident/{api,socket,outbox,freshness,store,identity,geo,testids}.ts` with `/incident` socket resume + server-kick reconnect, persisted outbox with `cmdId`, 1 Hz freshness ticker with 2-tick improvement hysteresis, clock-offset estimation, and read-only `window.__LIR__`.
- Implemented `LandingPage`, `StartPage`, single-fire `JoinPage` (360 px mobile-ready), responsive `RoomPage`, `TopBar`, `ConnectionBanner`, `FreshnessBadge`, `ParticipantList`, `DrawerSheet`, and `styles-incident.css`.
- Added frontend unit tests (`frontend/src/incident/incident.test.tsx`); 86/86 tests across all 4 workspaces and `npm run typecheck` pass.

### Phase 3 — Backend Core (`backend/src/incidents/*`)
- Added append-only SHA-256 hash-chained JSONL persistence (`backend/src/incidents/eventlog.ts`), boot recovery with tamper detection, secret hashing with `crypto.timingSafeEqual`, and `chmod 0444` read-only lock on incident end.
- Added magic-byte validated JPEG/PNG media store (`backend/src/incidents/media.ts`, ≤ 3 MB) and bug/feature flag registry (`backend/src/incidents/flags.ts`).
- Implemented `IncidentService` (`backend/src/incidents/service.ts`) with idempotent `clientStartId`/`clientJoinId`/`cmdId`, downsampling, jump clamping, audience calculation, and full command validation.
- Implemented `/incident` socket.io gateway (`backend/src/incidents/gateway.ts`) and 1 Hz server freshness watcher (`backend/src/incidents/freshness-watch.ts`) with `tap` hook in `socket/server.ts`, `RetainedStore.entries()`, `VideoController.isPaused()`, `lite` bandwidth thinning, and `incidentsRouter` (`backend/src/incidents/router.ts`).
- Configured Docker persistent volume `incident-data:/data` in `docker-compose.yml`.
- Added integration tests (`backend/tests/incidents.test.ts`); all 83 tests across 4 workspaces and `npm run typecheck` pass.

### Phase 2 — Freshness Engine (`@cockpit/protocol`)
- Added `protocol/src/freshness.ts` exporting `FRESHNESS` thresholds, `classifyFreshness()`, and `worstFreshness()` with strict precedence (`disconnected > unavailable > stale > delayed > live`), retained-replay exclusion, and descriptive `reason` strings.
- Added `protocol/tests/freshness.test.ts` with 33 table-driven test cases covering thresholds, precedence, retained replays, grace periods, video FPS/stall, and clock offsets (41/41 protocol tests passing).

### Phase 1 — Shared Contracts (`@cockpit/protocol`)
- Added `protocol/src/incident.ts` with incident, participant, attached drone, annotation, context ref, share, chat message, receipt, drone request, event envelope, validation limits, and REST/socket DTO types.
- Added `protocol/src/hash.ts` with deterministic `canonicalJson()` and `eventHashPayload()`.
- Added `protocol/src/reducer.ts` with pure immutable `initialIncidentState()`, `reduceEvent()`, and `foldEvents()` covering all §6.2 events, idempotent `seq` and receipt handling, `supersedes` boundary replacement, and forward-compatible unknown event handling.
- Added `protocol/tests/incident.test.ts` verifying reducer, immutability, idempotency, superseding, and canonical hashing (8/8 protocol tests passing).

### Phase 0 — Environment & Docs
- Created `feat/incident` branch and added `.data/` to `.gitignore`.
- Documented [PLAN_OF_ACTION.md](docs/PLAN_OF_ACTION.md), [BUILD_SPEC.md](docs/BUILD_SPEC.md), [DESIGN.md](docs/DESIGN.md), [SIMPLIFICATIONS.md](docs/SIMPLIFICATIONS.md), [SPEC_NOTES.md](docs/SPEC_NOTES.md), [AGENT_LOG.md](docs/AGENT_LOG.md), and [METRICS.md](docs/METRICS.md).
- Verified starter-kit baseline (`npm run typecheck` and 36/36 `npm test` passing).
