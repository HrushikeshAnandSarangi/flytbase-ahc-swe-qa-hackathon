# Live Incident Response — 5-Minute Video Script (Spoken Guide)

> **Total length:** ~4 min 45 sec at a natural speaking pace (~130 words/min).  
> **Stage prep before recording:** Start the app (`npm run dev`), keep **Terminal** open on the right, **`http://localhost:4000/dashboard`** in Tab 1, and **`http://localhost:5173`** in Tab 2. Keep all bug flags **OFF** before pressing Record.

---

## 0:00 – 1:15 | Live Demo: Breaking It on Purpose & Catching It Blind (~1 min 15 s)

**[SCREEN: Show `localhost:4000/dashboard` bottom section ("Part 2 Demo — Switchable Bug Flags") all OFF, plus Terminal.]**

"This is Live Incident Response—a shared, real-time room built on top of FlytBase Cockpit for firefighters, police, and utilities who don't have Cockpit accounts.

Instead of just clicking through the happy path, let me start with Part 2: breaking my own app on purpose and seeing if the testing system catches it without knowing what I broke.

Right now all bug flags are off. I'll run `node tools/test-system.mjs`. It launches two headless Chrome windows—one desktop owner, one mobile phone—and runs eight Gherkin scenarios checking the map, telemetry freshness, isolation, offline recovery, and post-incident review."

**[RUN `node tools/test-system.mjs --url http://localhost:5173 --api http://localhost:4000` → shows all 8/8 passing.]**

"That passed cleanly—zero false alarms. Now in the control panel I'm switching on two realistic bugs. First, `stale_as_live`—if telemetry drops out, the UI still labels old drone data as `LIVE`. Second, `map_wrong_coords`—where telemetry returns 200 OK, the drone looks live, yet the marker sits almost 300 meters off where the drone actually is."

**[ACTION: Click `map_wrong_coords` (and optionally `stale_as_live`) ON in `dashboard.html`, then re-run `node tools/test-system.mjs ...` → fails loudly on geospatial delta `278 m` / stale timeout.]**

"The test script never calls `/api/flags`. It compares the rendered DOM marker against the simulator's ground-truth API, sees a 278-meter offset, and fails immediately with the exact evidence. I'll flip those flags back off before we move on."

**[ACTION: Click "Clear all bug flags" in `dashboard.html`.]**

---

## 1:15 – 2:30 | Product Architecture & Deliberate Simplifications (~1 min 15 s)

**[SCREEN: Open `localhost:5173` → quick walkthrough of `/start` QR link, mobile 390×844 room view, drone detail drawer, and `/review` timeline.]**

"Quick tour of the product itself. The owner picks drones—just `drone-1`, say—and gets a 128-bit join URL and QR code. Responders open it on a phone, type their name and role, and land straight on a Leaflet map with an auto-opened situation briefing.

Two architectural decisions shaped the whole build:

First, strict isolation. The starter app stays untouched at `/cockpit`. External responders only ever touch a separate `/incident` socket namespace scoped by hashed capability tokens, and the gateway only forwards drones attached to that incident.

Second, event sourcing paired with honest timestamps. High-rate telemetry streams directly over sockets so the JSONL log stays small, while annotations, chat, alerts, and downsampled tracks go into an immutable, hash-chained `events.jsonl`. One pure reducer rebuilds state identically for backend crash recovery, the live UI, and post-incident review scrubbing. For freshness, replayed cache packets are tagged `retained: true` and carry the gateway's original timestamp—so stale data never wakes up looking `LIVE`.

A few deliberate simplifications kept this buildable in two days: identity is self-declared instead of SSO, camera frustums use body yaw since there's no gimbal telemetry, and video streams live on MediaMTX without per-incident token gating."

---

## 2:30 – 3:35 | Directing the Coding Agents (~1 min 05 s)

**[SCREEN: Show `docs/PLAN_OF_ACTION.md` or `docs/AGENT_LOG.md` briefly, then `LiveMap.tsx` / `ChatPanel.tsx`.]**

"When working with coding agents, letting them write an entire realtime app in one pass creates messy coupling. So I forced a sequential, contract-first structure across phases.

Phases 1 and 2 wrote only pure TypeScript types, the event reducer, hash chaining, and `classifyFreshness`—backed by 41 protocol unit tests—before touching Express or React. Each phase had an exit gate: typecheck, Vitest, or live socket probes.

Even with green unit tests, running the actual app caught real bugs. During my manual check, drones took off in the simulator but sat frozen on the map: `LiveMap` had a 100-millisecond debounce being cancelled repeatedly by 28-message-per-second telemetry bursts, and initial zoom pulled out to all of India because my laptop's GPS was 1,300 kilometers from Pune. And Chrome CDP later caught an infinite React `useEffect` loop in `ChatPanel`. Every time something broke, we traced the root cause, fixed the seam, and locked in a regression test."

---

## 3:35 – 5:00 | Testing Strategy, Flakiness, Cost & Next Steps (~1 min 25 s)

**[SCREEN: Show `tests/e2e/incident.feature` and `docs/MUTATION_REPORT.md` / `docs/DESIGN.pdf`.]**

"Why is testing a live ops dashboard hard? Because `200 OK` and a green selector don't mean the operator sees the truth. A drone can drift half a kilometer off its marker, or a frozen WebRTC frame can still say `LIVE`.

To test meaning without brittle CSS assertions, I made the app expose what it *believes* via `data-lat`, `data-lng`, `data-freshness`, and a read-only `window.__LIR__` snapshot. Our blind runner cross-checks four things:
- **Map:** DOM marker coordinates versus simulator truth in `/api/control/state`.
- **Video:** `getVideoPlaybackQuality` frame counts versus the displayed video badge.
- **Freshness & Network:** injecting real faults like `socket-drop`, checking `live` → `stale` → `live`, and emulating Chrome offline dead spots.
- **Multi-user & Audit:** running two isolated browser contexts to test double-click deduplication, zero leaks from unattached drones, and full ACK history on `/review`.

To control cost and flakiness, the suite runs deterministic unit tests first (`$0` model cost), seeds simulator motion (`SIM_SEED=42`), uses a 2-tick hysteresis before flipping freshness back to `LIVE`, and keeps bug injection toggleable at runtime. Across our mutation matrix, it caught 7 of 7 co-designed bugs—and testing two held-out bugs we didn't write scenarios for showed honestly where our UI text assertions still have blind spots.

If I had two more weeks, I'd tighten coordinate comparison to correlate exact timestamps rather than a 30-meter live window, gate MediaMTX with short-lived incident tokens, and add visual frame-diff checks alongside our DOM oracles."
