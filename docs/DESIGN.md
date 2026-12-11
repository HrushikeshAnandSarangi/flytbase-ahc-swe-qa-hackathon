# Live Incident Response — Design Document

> **Assignment Submission** · Repo branch: `feat/incident` · **Strictly scoped to 2 printable pages**

## 1. Build Structure & Agent Direction
Rather than prompting agents to build an unbounded app in one shot, the build was partitioned into **11 gated phases** inside the starter workspace: **Phase 0** environment/baseline → **Phases 1–2** shared contracts (`@cockpit/protocol`: domain types, pure event reducer, SHA-256 chain helpers, 5-state freshness classifier) → **Phase 3** backend event store & `/incident` gateway → **Phases 4–9** mobile/desktop UI shells, Leaflet DOM map, WHEP video health, comms/uploads/requests, briefing, review → **Phase 10 & Part 2** harness metrics, switchable bug flags, and blind Chrome CDP verification. Every phase had a concrete CLI exit gate (`tsc --noEmit`, Vitest suite, curl/socket probe, or browser check). **Tools & Models:** Gemini coding agents inside Antigravity IDE orchestrating workspace edits and terminal verification, running zero-dependency Node 20 scripts + headless Google Chrome CDP (`ws`).

## 2. Product Architecture & Key Simplifications
We extended the starter Express/socket.io backend and React 18 frontend while keeping `/cockpit` and `/dashboard` intact:

- **Namespace & Gateway Isolation:** External responders authenticate via capability URL (`/i/<joinToken>`, 128-bit) and session key (`participantKey`, 192-bit; hashed at rest with SHA-256 and verified via `crypto.timingSafeEqual`) onto a dedicated `/incident` socket.io namespace. The gateway taps `socket/server.ts` after fault injection and forwards telemetry strictly for drones attached to that incident. Ending an incident emits `ended`, closes sockets, returns `410`/`409` on join/writes, and `chmod 0444` locks the log.
- **Deterministic Event Sourcing & Telemetry Split:** High-rate drone streams (`2 Hz`) flow over ephemeral `telemetry` messages; state-changing actions and downsampled tracks append to `${DATA_DIR}/incidents/<id>/events.jsonl` as hash-chained records (`prev`, `hash = sha256(canonicalJson(...))`). One shared `reduceEvent()` function derives state identically for backend boot recovery, live UI store, and post-incident `ReviewPage` time-scrubbing.
- **Data Honesty (`classifyFreshness`):** Every live badge/marker evaluates `disconnected → unavailable → stale → delayed → live` using gateway `origGwTs` and `retained: true` tags (preventing replayed caches from faking `LIVE`), server clock-offset sync, zero marker extrapolation, 2-tick improvement hysteresis, and 500 ms video frame polling (`DroneVideo`).
- **Allowed Simplifications** ([SIMPLIFICATIONS.md](SIMPLIFICATIONS.md)): Self-declared `name/org/role` without user accounts; workflow-level role checks (capability secrets protect incident boundaries); starter `/` & MediaMTX WHEP kept unauthenticated; camera view cone uses body `attitude.yaw`; phone camera streams replaced with client-downscaled photo upload + canvas drone snapshots; single-node append-only JSONL volume.

## 3. Testing System Architecture & Semantic Oracles
Our testing stack separates **fast logic/integration verification** (`npm test`: `91/91` Vitest specs) from the **blind end-to-end user verification system** ([tests/e2e/incident.feature](file:///tests/e2e/incident.feature) + `tools/test-system.mjs`), which **never queries `/api/flags`**.

**How correctness is decided semantically:** Instead of asserting brittle CSS text or pixels alone, the Chrome CDP runner opens isolated Desktop (`1280×800`) and Mobile (`390×844`) sessions and cross-checks live UI state against ground-truth oracles:
1. **Geospatial Truth:** Compares DOM marker attributes (`data-lat`, `data-lng`) and `window.__LIR__.mapSnapshot()` screen coordinates against `GET /api/control/state` simulator coordinates (`delta <= 30 m`).
2. **Freshness & Video Honesty:** Injects environment faults (`socket-drop 100%`, `video-freeze`) and verifies `data-freshness` transitions (`live → stale → live`) and that stopped/frozen `<video>` (`drone-video`) never reports `live`.
3. **Deduplication, Isolation & Recovery:** Fires rapid double-clicks on Join (`1` participant), inspects telemetry keys for unattached-drone leaks, emulates CDP network offline/online outbox recovery, and audits post-incident `/review/:id` + SHA-256 `/verify`.

| Level | Categories Covered in `incident.feature` | Oracle / Check |
|---|---|---|
| **Level 1** | Visual, Responsive (`390×844`), Functional, E2E | Single-fire Join, QR SVG render, scroll overflow `<= clientWidth`, `>= 44 px` touch tabs, `0` console errors |
| **Level 2** | Geospatial, Telemetry Freshness, Video, API | Map DOM coords vs `/api/control/state`, `socket-drop` `stale` detect/recover, stopped/frozen video honesty |
| **Level 3** | Isolation, Multi-user Comms, Recovery, Audit | Unattached `drone-2` zero leak, `UrgentBanner` ACK, offline outbox `1/1` delivery, `410` post-end, Review ACK + `/verify` |

## 4. Switchable Bug Injections & Measured Catch Results
Seven realistic runtime bugs in `backend/src/incidents/flags.ts` (all OFF by default, toggleable via `POST /api/debug/flags` or `localhost:4000/dashboard`) were exercised blindly by `tools/run-mutation-suite.mjs` ([MUTATION_REPORT.md](MUTATION_REPORT.md)):

| Flag | Realistic Failure (Levels 1–3) | Outcome | Blind Evidence Captured |
|---|---|---|---|
| `(clean build)` | All bug flags `false` | **HEALTHY** | `8/8` scenarios passed (`0` false alarms, `30.5 s`) |
| `double_join_bug` | Button stays enabled; `clientJoinId` ignored on submit | **CAUGHT** | `Duplicate participant detected: expected 1 Ravi, found 2` (`27.4 s`) |
| `stale_as_live` | Stale telemetry rendered with `LIVE` freshness badge | **CAUGHT** | `Timed out waiting for stale marker` under `socket-drop` (`29.2 s`) |
| `map_wrong_coords` | Drone coordinates plotted `+278 m` north of truth | **CAUGHT** | `Geospatial mismatch: marker drone-1 plotted 278m from simulator ground truth` (`27.0 s`) |
| `frozen_video_live` | Stopped/frozen video claims `data-freshness="live"` | **CAUGHT** | `Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live"` (`26.5 s`) |
| `unattached_drone_leak` | Gateway fans unattached drones to active room sockets | **CAUGHT** | `Security isolation breach: unattached telemetry for drone-2 leaked...` (`30.5 s`) |
| `offline_queue_drop` | Reconnect drops queued dead-zone chat messages | **CAUGHT** | `Timed out waiting for offline queued delivery` (`35.5 s`) |
| `review_missing_audit` | Closed review timeline omits `message.acked` event | **CAUGHT** | `Audit gap: urgent message.acked event missing from Review timeline` (`37.8 s`) |

**Result:** **`7/7` bugs caught (100%)**, **`0` false alarms**, `244.4 s` total across 8 full Chrome runs (`59 FPS`, `20.1 MB` heap).

## 5. Flakiness Control, Cost Efficiency & Next Two Weeks
- **Controlling Cost & Flakiness:** Pure logic & contract invariants run first (`91/91` Vitest cases in `16.2 s`, `$0` LLM cost) before launching deterministic Chrome CDP (`$0` runtime LLM cost per CI run). Flakiness is eliminated via `SIM_SEED=42` deterministic motion, optional tile-free hermetic grids (`VITE_MAP_TILES=none`), isolated `Target.createBrowserContext()` windows, and 2-tick freshness improvement hysteresis.
- **With Two More Weeks:** (1) Per-incident signed short-lived WHEP tokens in front of MediaMTX; (2) PostgreSQL + Redis event bus for multi-node HA beyond single-host JSONL; (3) Continuous visual/VLM screenshot assertions alongside CDP telemetry oracles for thermal/smoke map legibility.
