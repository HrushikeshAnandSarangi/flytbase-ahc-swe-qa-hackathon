# Live Incident Response — Design Document

> Branch `feat/incident` · Fact-checked `2026-12-11` (`83592c0`) · Strict 2-page A4 submission (`docs/DESIGN_FACTCHECK.md` holds proofs).

| # | Headline Metric | Measured Value (Verified `2026-12-11`) | Verdict |
|---|---|---|---|
| 1 | Scope & automated tests | `29/29` §13 traceability rows in code; `8/8` blind Chrome E2E scenarios; `91/91` Vitest (`0` TS errors) | Partial E2E coverage (see §4) |
| 2 | Freshness under faults | `socket-drop 100%` stale in `4.997 s` (Chrome DOM) / `5.058 s` (API); recover `0.776 s` / `0.529 s`; `0` stale-as-live | **Pass** |
| 3 | Latency & Join time | Telemetry median `3 ms`, p95 `12 ms`; Fast-3G mobile Join: `19,346 ms` (dev) / `13,870 ms` (prod vs `< 5 s` goal) | Latency **Pass**; Fast-3G **Miss** |
| 4 | Bugs injected vs caught | `7/7` co-designed + `1/2` held-out probes caught = `8/9` (`89%`; `delivered_count_off_by_one` missed) | **1 blind spot found** |
| 5 | Healthy repeatability | `10/10` consecutive full Chrome CDP runs healthy (`8/8` scenarios each, avg `34.8 s/run`) | **Pass** (`0` false alarms) |
| 6 | Suite runtime & LLM cost | Fast Vitest `24.7 s`; single Chrome CDP run `34.8 s`; 19-run mutation matrix `643.7 s` (`$0` test LLM calls) | Deterministic & `$0` CI runtime |

## 1. Build Structure & How Agents Were Directed
I partitioned the build into **11 gated phases (0–10)** inside the starter repo: **Phase 0** baseline/docs → **Phases 1–2** shared contracts (`@cockpit/protocol`: domain types, pure reducer, canonical JSON hash, `classifyFreshness`) → **Phase 3** JSONL event log & `/incident` gateway → **Phases 4–9** responsive React shell, Leaflet DOM map, WHEP video health, comms/uploads/requests, briefing/handover, read-only review → **Phase 10 & Part 2** metrics tooling, bug flags, and blind Chrome CDP suite. Contracts came first so backend recovery, UI store, and review replay executed identical state logic; each phase exited only on a concrete CLI gate (`tsc --noEmit`, Vitest, curl/socket probe, or CDP script) in `docs/AGENT_LOG.md`.

One **Coordinator (`Gemini 4 Hydrogen`)** executed T0–T10 sequentially from an initial plan (`Claude`, version not recorded); no parallel build agents or separate reviewer agents ran (timings in `AGENT_LOG.md` are agent execution durations only). Minor reworks occurred on `T3` (disconnect flush), `T8` (TS predicate), and `T10` (`measure.mjs` exit). In `T10`, the `browser` subagent (`flash`) timed out at `60 s` on the host webview (`visited_origins: none`), so I moved verification to direct Node CDP scripts. **Human decisions & fixes:** I chose capability-URL isolation, Leaflet DOM markers over Cesium, and Part 2 fault seams. During manual testing **I caught the takeoff viewport bug**: a `100 ms` debounce starved map updates under `~28 msg/s` multi-drone traffic, and centering on browser GPS (`~1,300 km` from Pune) caused `fitBounds` to stack moving drones under `Drone 4 · 0m`. Earlier assumptions failed too: naive `ACK` regex collided with `Pull back`, empty room arrays hid leaks against stale `.data` files, and pure unit tests missed a React hook loop in `ChatPanel`.

## 2. Product Architecture & Main Simplifications
```
Browser (React+Leaflet) ◄─ /incident (token+key) ─► IncidentGateway ◄─ tap() ─ publish() ◄─ /sim
       └─── REST /api/{incidents,join,media,review} ─► IncidentService ─► events.jsonl (SHA-256)
```
- **Event Sourcing + Telemetry Split:** Continuous `2 Hz` sensor packets travel as ephemeral `telemetry` messages so logs stay readable; discrete actions and downsampled tracks (`drone.position` `>= 2 s`/`3 m`) append to `${DATA_DIR}/incidents/<id>/events.jsonl` with a SHA-256 chain (`prev`, `hash = sha256(canonicalJson(...))`). One pure `reduceEvent()` serves backend recovery, client store, and `ReviewPage` scrubbing (`events.ts <= T`).
- **Capability Access & Freshness Honesty:** Zero accounts; 128-bit `joinToken` and 192-bit keys (`participantKey`/`reviewKey`, SHA-256 hashed, `timingSafeEqual`) isolate `/incident` and gateway fan-out (`incidentsByDrone`) strictly to attached drones. Ending returns `410`/`409` and `chmod 0444` locks the log. `classifyFreshness()` enforces `disconnected > unavailable > stale > delayed > live` using gateway `origGwTs` and `retained: true` (replays never fake `LIVE`), no dead-reckoning, and `500 ms` `totalVideoFrames` polling (`DroneVideo`).
- **Main Simplifications (`docs/SIMPLIFICATIONS.md`):** (1) Self-declared `name/org/role` without SSO; (2) Workflow role checks rather than strict RBAC; (3) Starter `/` cockpit and MediaMTX WHEP kept unauthenticated; (4) Camera heading equals airframe `attitude.yaw`; (5) Phone video replaced by canvas-downscaled photo uploads + snapshots; (6) Single-node JSONL instead of PostgreSQL/Redis.

## 3. Testing Architecture & Semantic Oracles
`tools/test-system.mjs` parses `tests/e2e/incident.feature` and drives isolated Desktop (`1280×800`) and Mobile (`390×844`) headless Chrome CDP `BrowserContext`s against **semantic domain invariants** rather than brittle text or pixels:
- **Map:** Compares `L.divIcon` DOM `data-lat`/`data-lng` (and `window.__LIR__.mapSnapshot()` pixels) against `window.__LIR__.telemetry` (`<= 1 m`) and `GET /api/control/state` truth (`<= 30 m` allowance for `10 m/s` flight + `500 ms` sim tick + `250 ms` UI throttle + HTTP skew; sub-`20 m` offsets slip through).
- **Video & Live Data:** Injects `socket-drop 100%` or `video-freeze` (or inactive stream when Docker `video` is down) via `/api/control/fault` and asserts `data-freshness` transitions (`live → stale ≤ 8 s → live`) and that inactive/frozen `<video>` never claims `live`.
- **Multi-User & Audit:** Verifies rapid mobile Join double-clicks create `1` user, unattached `drone-2` never enters `window.__LIR__.telemetry`, CDP offline network recovery delivers `1/1` message, and closed `ReviewPage` passes SHA-256 `/verify` (`hasChatInput: false`, `ACKED` logged).
- **Blindness & Limits:** `test-system.mjs` never calls `/api/flags`, reads `BUG_FLAGS`, or branches on flags (`run-mutation-suite.mjs` toggles `/api/debug/flags` externally). Because the first 7 bugs and scenarios were co-designed in this repo, I added 2 held-out probes without touching scenarios. **Limits:** deterministic CDP checks only (no VLM visual assertions, Chromium only, localhost only, MediaMTX unauthenticated).

## 4. Levels and Categories Covered
| Level | Categories Covered (`tests/e2e/incident.feature`) | Not Covered / Gap |
|---|---|---|
| **Level 1** | E2E workflow (`@e2e`), Mobile `390×844` overflow & `>= 44 px` touch targets (`@responsive`) | Accessibility keyboard/screen-reader audit; landscape tablet |
| **Level 2** | Geospatial (`@geospatial`: `<= 1 m` DOM-vs-telemetry, `<= 30 m` vs truth), Freshness (`@freshness`), Video (`@video`) | Annotation draw/Photo upload/Briefing in E2E; `< 20 m` drift unflagged |
| **Level 3** | Room isolation (`@security`), Offline outbox & Urgent ACK (`@resilience`), Tamper Review (`@audit`) | `> 10 min` soak; per-recipient `Delivered X/Y` text (`delivered_count_off_by_one` missed) |

## 5. Switchable Bug Injections (`backend/src/incidents/flags.ts` & `docs/MUTATION_REPORT.md`)
All 9 flags default `false`. Clean build: **`10/10` healthy (`0` false alarms, `34.8 s` avg)**. Co-designed: **`7/7` caught**; Held-out: **`1/2` caught (`89%` total)**. (*Note:* `incident.feature` line 21 header still reads `within 5 meters` while line 24 step enforces `1 m` / `30 m`.)

| Flag | Type | Realistic Failure / Level | Outcome & Time | Blind Evidence Captured |
|---|---|---|---|---|
| `double_join_bug` | Co-designed | Ignores `clientJoinId` on rapid double-click (L1) | **CAUGHT** (`13.4 s`) | `Duplicate participant detected: expected 1 Ravi, found 2` |
| `stale_as_live` | Co-designed | Stale telemetry rendered with `LIVE` badge (L2) | **CAUGHT** (`37.3 s`) | `Timed out waiting for stale marker` |
| `map_wrong_coords` | Co-designed | Marker plotted `+278 m` north of truth (L2) | **CAUGHT** (`25.9 s`) | `Geospatial mismatch: DOM marker is 278m from received telemetry` |
| `frozen_video_live` | Co-designed | Inactive/frozen video reports `LIVE` (L2) | **CAUGHT** (`28.0 s`) | `Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live"` |
| `unattached_drone_leak` | Co-designed | Gateway fans unattached `drone-2` to room (L3) | **CAUGHT** (`49.8 s`) | `Security isolation breach: unattached telemetry for drone-2 leaked...` |
| `offline_queue_drop` | Co-designed | Reconnect drops queued offline chat msg (L3) | **CAUGHT** (`39.6 s`) | `Timed out waiting for offline queued delivery` |
| `review_missing_audit` | Co-designed | Closed review omits `message.acked` (L3) | **CAUGHT** (`36.4 s`) | `Audit gap: urgent message.acked event missing from Review timeline` |
| `delivered_count_off_by_one` | **Held-out** | Chat `Delivered X/Y` shows `delivered - 1` (L1/L3) | **MISSED** (`34.8 s`) | `All 8 scenarios passed` (no oracle checks delivered-count string) |
| `unavailable_badge_as_live` | **Held-out** | No-source video reports `LIVE` vs `N/A` (L2) | **CAUGHT** (`30.6 s`) | `Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live"` |

## 6. Cost & Flakiness Control
Pure Vitest (`91/91` in `24.7 s`, `$0` LLM cost) gates Chrome CDP runs (`34.8 s` clean avg; `643.7 s` 19-run matrix, `$0` test-time model cost). Determinism comes from `SIM_SEED=42`, tile-free grids (`VITE_MAP_TILES=none`), isolated `BrowserContext` sessions, `/api/debug/reset-incidents` between runs, and 2-tick freshness hysteresis (`10/10` clean passes).

## 7. Tools & Models Used
`Gemini 4 Hydrogen` (Antigravity Coordinator); `Claude (version not recorded)` (initial plan); `browser` subagent (`flash` — `60 s` webview timeout in `T10`); Node `v22.19.0` (`node:20-alpine` Docker), TS `^5.6.0`, Vitest `^2.1.0`, React `^18.3.1`, Express `^4.21.0`, `socket.io ^4.8.1`, `leaflet ^1.9.4`, Headless Chrome CDP (`ws`).

## 8. What I Would Do With Two More Weeks
1. **Route-split Cesium away from `/i/:joinToken`:** Drop mobile Fast-3G Join below `< 5 s` (`13,870 ms` prod / `19,346 ms` dev caused by the `512.13 kB` bundle).
2. **Timestamped truth & receipt-count oracles:** Interpolate `/api/control/state` by telemetry `srcTs` (`< 5 m` check) and verify `Delivered X/Y`, annotations, and photos in Gherkin.
3. **MediaMTX WHEP tokens, DB & visual CI:** Signed per-incident WHEP URLs, PostgreSQL/Redis HA, screenshot/VLM checks, and containerized MediaMTX in CI (WSL Docker was off during local final runs).
