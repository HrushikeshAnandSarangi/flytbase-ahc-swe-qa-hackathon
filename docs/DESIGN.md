# Live Incident Response — Design Document

> **Status:** Draft initialized in Phase 0; architectural trade-offs and measured metrics will be updated through Phase 10.

## 1. Problem & Operational Context

Live emergencies (industrial chemical fires, missing-person searches, infrastructure failures) involve responders from multiple independent organizations—fire, police, paramedics, utilities, site security, and remote management—none of whom belong to the site drone operator's organization. Existing **FlytBase Cockpit** holds the richest live aerial picture (drone positions, thermal/optical video, alerts), yet it is closed to outsiders, assumes desktop operators on stable networks, and lacks an incident-scoped shared workspace or immutable post-incident timeline.

**Live Incident Response** extends the Cockpit stack with an incident-scoped, mobile-first collaboration room that:
1. Lets an incident owner bring external responders in within seconds via a 128-bit join link (no accounts, no app install).
2. Unifies aerial drone feeds, live participant locations, shared ground context/photos, and multi-channel communication on one map.
3. Guarantees **data honesty**—every live value displays an explicit freshness state (`live`, `delayed`, `stale`, `disconnected`, `unavailable`) so stale or frozen feeds never masquerade as live.
4. Captures an ordered, tamper-evident event record for late-join briefings and post-incident review.

## 2. System Architecture & Key Decisions

```
Browser (React 18 + Leaflet + WHEP)                Backend :4000 (Express + socket.io)
  Routes: /, /cockpit, /start,                       REST: /api/incidents, /api/join, /api/review
          /i/:token, /review/:id                     NS /incident: auth, snapshot, resume, cmd, telemetry
  Shared @cockpit/protocol                           Event Log: DATA_DIR/incidents/<id>/events.jsonl
    reduceEvent() + classifyFreshness()              Gateway tap inside socket/server.ts emit()
```

### Architectural Decision Records (ADRs)
- **D1 (In-repo extension):** Keep original Cockpit at `/cockpit` and control dashboard at `/dashboard` untouched while adding incident routes and `/incident` socket namespace.
- **D2 (Deterministic Event Sourcing):** All incident state is derived by folding immutable, strictly sequenced (`seq = 1, 2, ...`), SHA-256 hash-chained events via one pure `reduceEvent()` function shared across backend recovery, live frontend store, and post-incident review scrubbing.
- **D3 (Telemetry vs Event Log Split):** High-rate telemetry (`2 Hz` positions, `2 Hz` attitude) streams over `/incident` `telemetry` messages; only downsampled/significant transitions (≥ 2 s & ≥ 3 m for drones, ≥ 5 s & ≥ 5 m for participants, battery thresholds, alerts, freshness transitions) enter `events.jsonl`.
- **D4 (Namespace & Gateway Isolation):** External participants never connect to the starter `/` namespace. Gateway filters telemetry strictly by `incidentsByDrone` membership so unattached drones, docks, and other incidents are never leaked.
- **D5 (Leaflet DOM Markers):** Incident map uses Leaflet with `L.divIcon` DOM nodes carrying `data-lat`, `data-lng`, `data-freshness`, `data-age-ms`, and `window.__LIR__.mapSnapshot()` instead of Cesium WebGL entities, keeping mobile bundle size low and making marker state inspectable.
- **D6 (Single Freshness Function):** `classifyFreshness()` in `@cockpit/protocol` is the sole authority on freshness classification.
- **D7 (Zero-Account Secret Scoping):** Identity is self-declared (`name`, `org`, `role`), backed by cryptographically random `joinToken`, `participantKey`, and `reviewKey` (stored hashed via SHA-256 and verified with `crypto.timingSafeEqual`).
- **D8 (Idempotent Mutations):** `clientStartId`, `clientJoinId`, and `cmdId` prevent duplicate participants, messages, shares, or annotations under double-clicks or offline retries.
- **D9 (Zero Extrapolation):** Client never dead-reckons or animates stale markers; stale/disconnected items freeze at last known coordinates.
- **D10 (Gateway Timestamps & Replay Tagging):** Gateway attaches `gwTs` and preserves `origGwTs` while marking replayed retained values `retained: true`, preventing stale data from appearing `live` on reconnect.

## 3. Data Model, Event Log & Integrity

- **Persistence:** `${DATA_DIR}/incidents/${incidentId}/events.jsonl` and `meta.json` (Docker named volume `incident-data:/data`, `.data` locally).
- **Hash Chain:** Each event stores `prev` (`'GENESIS'` for `seq: 1`) and `hash = sha256(canonicalJson({seq, id, ts, type, actor, data, prev}))`, where `canonicalJson` sorts object keys recursively without whitespace.
- **Boot Recovery & Immutability:** On startup, backend reloads all logs, verifies chains, rebuilds `IncidentState` and token indexes. On `incident.end`, sockets disconnect, join tokens return `410`, commands return `409`, and `events.jsonl` is marked `chmod 0444`. `/api/review/:id/verify` validates chain integrity on demand.

## 4. Freshness State Machine

Precedence order (first match wins): `disconnected` → `unavailable` → `stale` → `delayed` → `live`.
- **Thresholds (`FRESHNESS`):** Drone telemetry (`delayed > 2 s` lag, `stale > 5 s` gap, `unavailable` grace `10 s`); Participant location (`delayed > 6 s` lag, `stale > 15 s` gap); Video (`fps < 10` → `delayed`, no decoded frame `≥ 3 s` → `stale`, WHEP reconnecting → `disconnected`, `enabled = false` → `unavailable`).
- **Hysteresis & Clock Sync:** Client estimates `serverOffsetMs` using minimum-RTT samples; worse freshness states apply immediately while improvements require 2 consecutive good 1 Hz ticks to avoid UI flicker.
- **Video Health:** `DroneVideo` polls `getVideoPlaybackQuality().totalVideoFrames` / `currentTime` every 500 ms so frozen frames visibly dim and display `STALE / FROZEN`.

## 5. Multi-Device UX, Offline Resilience & Communications

- **Responsive Composition:** Phone (`< 768 px`) renders full-screen map with bottom tabs (`Map`, `Drones`, `People`, `Chat`, `More`) opening a snap-height bottom sheet; Desktop (`≥ 1024 px`) composes three columns using the same components and store.
- **Offline Outbox & Resume:** Commands persist in `localStorage` outbox with `cmdId`; socket reconnects (including manual retry after `io server disconnect` / handshake rejection) issue `resume {lastSeq}` and flush queued commands without duplication.
- **Bandwidth Priority (`lite` mode):** Under slow networks (`saveData` / `2g` / RTT > 2 s), telemetry thins, video pauses opt-in, and urgent alerts/positions survive first.
- **Shared Context:** Every annotation, share, chat message, and drone request captures `ContextRef` (coordinates, drone position, annotation/participant reference, server timestamp). Urgent messages trigger a full-width high-contrast `UrgentBanner` with vibration and ≥ 72 px ACK target.

## 6. Allowed Simplifications

See [SIMPLIFICATIONS.md](SIMPLIFICATIONS.md) for the full ledger of trade-offs (self-declared roles, unauthenticated starter `/` & MediaMTX streams, body yaw as camera heading, photo/snapshot sharing instead of phone WebRTC, single-node JSONL storage).

## 7. Testability Seams & Agent-Direction Strategy

- **Seams:** Deterministic `data-testid` catalog (`frontend/src/incident/testids.ts`), `data-freshness` / `data-age-ms` / `data-lat` / `data-lng` attributes, read-only `window.__LIR__` state snapshot, `VITE_MAP_TILES=none` hermetic grid, `?mock=` / `?dev=1` location simulator, and runtime flag plumbing (`GET /api/flags`).
- **Phased Execution:** Built sequentially/cleanly from `@cockpit/protocol` contracts → backend integration tests → frontend shell → map → video/telemetry → comms → briefing/resilience → review → hardening/metrics, tracked in [AGENT_LOG.md](AGENT_LOG.md).

## 8. Measured Outcomes & §6 Coverage

Measured on the live Docker Compose stack (`2026-12-11`) using `tools/measure.mjs`, `tools/sim-participants.mjs`, and the 4-workspace Vitest suite (`89/89` passing, `tsc --noEmit` passing, `vite build` + production nginx verified):

| # | Headline Metric | Measured Value | Target / Verdict |
|---|---|---|---|
| 1 | §6 moments handled | `32 of ~35` implemented (P2 QR code & 10-min stationary chip deferred; interactive browser click-through blocked by host webview timeout) | All P0 + core P1 implemented |
| 2 | Freshness correctness under faults | `3/3` live fault checks (`live`, `delayed`, `stale`) + `33/33` classifier unit cases; **0** old-as-live cases | Pass |
| 3 | Propagation latency & fault timing | Median `6 ms`, p95 `50 ms`; `socket-drop` detect `5356 ms`, recover `682 ms`; `socket-kick` recover `984 ms` (`0` lost events) | Pass |
| 4 | Marker accuracy vs simulator truth | `0 m` delta (`drone-1` vs `/api/control/state`) | Pass (< 5 m) |
| 5 | Persistence & integrity | `9` participants + `2` drones survived `docker compose restart backend`; `/verify` `ok: true` (`58` events) and tamper detected | Pass |
| 6 | Part 2 testing metrics (bugs caught, false alarms, run cost) | `out of scope (Part 1)` — hooks (`__LIR__`, `testids`, `GET /api/flags`, `GET /api/metrics`) built & verified | Ready for Part 2 |
