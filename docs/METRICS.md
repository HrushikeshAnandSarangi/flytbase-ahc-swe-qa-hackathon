# Live Incident Response — Measurements & Metrics

> Reconciled on **2026-12-11** against actual tool runs (`vitest`, `tsc`, `tools/measure.mjs`, `tools/browser-smoke.mjs`, `tools/run-mutation-suite.mjs`). Unmeasured items are marked explicitly as `not measured`.

## 1. Headline Numbers (Section 18.6)

| # | Headline Metric | Measured Value | Target / Verdict | Date / Commit |
|---|---|---|---|---|
| 1 | Implementation & E2E scope | `29/29` §13 traceability rows implemented in code; `8/8` blind Chrome E2E scenarios verified; `91/91` Vitest tests (`0` TS errors) | Implemented; `8` multi-step E2E scenarios verified (`35 of 35` unledgered claim retired — see `DESIGN_FACTCHECK.md`) | 2026-12-11 (`83592c0`) |
| 2 | Freshness correctness under faults | `3/3` API states (`live`, `delayed`, `stale`) + Chrome DOM `socket-drop 100%` (`stale` `4997 ms`, recover `776 ms`) + `33/33` unit cases; **0** old-as-live replays | Pass (`0` old-as-live) | 2026-12-11 (`83592c0`) |
| 3 | Propagation latency & Join time | Telemetry median `3 ms`, p95 `12 ms` (`n=20`); `socket-drop` API detect `5058 ms`, recover `529 ms`; `socket-kick` recover `795 ms`; Mobile Fast-3G join `13,870 ms` (prod `vite preview`) / `19,346 ms` (dev Vite) | Latency **Pass** (`p95 < 1 s`); Fast-3G Join **Miss** vs `< 5 s` (`512.13 kB` Cesium chunk) | 2026-12-11 (`83592c0`) |
| 4 | Bugs injected vs caught | `7/7` co-designed + `1/2` held-out probes caught = `8/9` (`89%`) via blind Chrome CDP (`delivered_count_off_by_one` missed; see `MUTATION_REPORT.md`) | Honest result (`1` blind spot discovered) | 2026-12-11 (`83592c0`) |
| 5 | False alarms on healthy build | `0` false alarms across `10/10` consecutive clean Chrome CDP runs (`8/8` scenarios each, avg `34,784 ms/run`) | Pass (`10/10` stable) | 2026-12-11 (`83592c0`) |
| 6 | Test run cost & time (fast vs full) | Vitest `91/91` in `24.7 s` (`typecheck` `29.7 s`); single Chrome CDP run avg `34.8 s`; full 19-run Mutation Matrix `643.7 s` (`$0` runtime LLM cost) | Measured & reproducible | 2026-12-11 (`83592c0`) |

## 2. Phase Gate Progress (Section 18.1)

| Phase | Gate Command / Check | Status | Notes |
|---|---|---|---|
| Phase 0 | `npm run typecheck && npm test` + Docker health | `pass` | Baseline green (`36/36` starter tests) |
| Phase 1 | `npm run typecheck -w protocol && npm test -w protocol` | `pass` | `8/8` protocol reducer/hash tests |
| Phase 2 | Table-driven freshness tests (`>= 30` cases) | `pass` | `33` freshness cases (`41/41` protocol) |
| Phase 3 | `npm test -w backend` | `pass` | `17/17` backend integration & flag tests |
| Phase 4–9 | Frontend components, map, video, comms, briefing, review | `pass` | `20/20` frontend tests + `13/13` simulator tests = `91/91` total |
| Phase 10 | `measure.mjs`, `browser-smoke.mjs`, `sim-participants.mjs`, prod build | `pass` | Local prod `vite preview` + prior Docker Compose load/restart check green |
| Part 2 | Blind Gherkin CDP runner + 10× clean + 9-flag mutation matrix | `pass` | `10/10` clean, `7/7` co-designed, `1/2` held-out (`8/9` caught) |

## 3. Requirement Traceability Sign-off (Section 13)

| Req | Status | How to Verify |
|---|---|---|
| FR-1.1 start incident | `done` | `POST /api/incidents` + `StartPage` (`start-submit`) |
| FR-1.2 secure shareable link | `done` | 128-bit `joinToken`, `start-join-link`, `start-qr-code`, copy/share |
| FR-1.3 no account/install | `done` | `/i/:joinToken` `JoinPage` name+org+role single-fire join (`@level1 @e2e`) |
| FR-1.4 who is part/joined/left/connected | `done` | `ParticipantList` + `participant.*` events |
| FR-1.5 end incident, live access stops | `done` | `incident.end`, `410` on join/snapshot, socket `ended` + disconnect (`@level3 @audit`) |
| FR-1.6 one incident only | `done` | `/incident` namespace auth + gateway `incidentsByDrone` scoping (`@level3 @security`) |
| FR-2.1 status + elapsed | `done` | `TopBar` (`room-status`, `room-timer`) |
| FR-2.2 participants' positions live | `done` | `location.update` + `marker-participant-*` |
| FR-2.3 drones' positions + view | `done` | `marker-drone-*`, yaw view cone, `DroneVideo` (`@level2 @geospatial`) |
| FR-2.4 incident location + changes | `done` | `incident.set_location` + `marker-incident` |
| FR-3.1 connect drones via simulator interface | `done` | Attach/detach from `GET /api/devices` |
| FR-3.2 everything about a drone together | `done` | `DrawerDroneDetail` |
| FR-3.3 dynamic telemetry fields | `done` | Generic `TelemetryGrid` + gateway no-whitelist (`foo_bar` unit tested) |
| FR-4.1 share what you see | `done` | `SharePhoto` + `DroneVideo` canvas `drone_snapshot` |
| FR-4.2 communicate all / specific | `done` | `ChatPanel` all / direct / group scopes |
| FR-4.3 point at place/area/thing | `done` | `AnnotationTools` point / line / area + `supersedes` |
| FR-4.4 context retained | `done` | `ContextRef` chips on messages, shares, annotations, requests |
| FR-5.1 late join understands | `done` | `snapshot` + `BriefingPanel` + `Feed` |
| FR-5.2 closed review content | `done` | `ReviewPage` scrubber, filters, delivery details, JSON/print report (`@level3 @audit`) |
| FR-5.3 closed read-only | `done` | Server `409`, `chmod 0444`, zero write UI (`ReviewPage.test.tsx`) |
| §8.1 freshness states everywhere | `done` | `classifyFreshness` + `FreshnessBadge` + `DroneVideo` `500 ms` poll (`@level2 @freshness`, `@level2 @video`) |
| §8.2 devices incl. real phone UX | `done` | Responsive `<768 px` bottom tabs/sheet, `360 px` join form, `>= 44 px` targets (`@level1 @responsive`) |
| §8.3 networks, recovery, priority | `done` | `resume`, persisted `outbox`, `lite` quality degradation (`@level3 @resilience`) |
| §8.4 access & security | `done` | SHA-256 token hashing + `timingSafeEqual`, `404/410/403`, incident isolation |
| §8.5 ordering + immutable record | `done` | Monotonic `seq`/`ts`, SHA-256 hash chain, `/verify` |
| §6.4 delivery, urgent, ack | `done` | Receipts + `UrgentBanner` `>= 72 px` ACK |
| §6.5 asking the drone team | `done` | `RequestsInbox` with nearest-drone distances & `Follow` |
| §6.7 shift change | `done` | `owner.transfer` |
| §6.1 silent & stationary searcher | `done` | `> 60 s` stale alert + 10-min `< 5 m` stationary `STATIONARY` chip |
| §7.6 newcomer in 2 minutes | `done` | Deterministic `BriefingPanel` |

## 4. Measured Real-Time Quality & Load Runs (`2026-12-11`)

### Latest `tools/measure.mjs` Run (Local Node 22 stack)
- **Propagation latency (`n = 20`):** median `3 ms`, p95 `12 ms`, max `12 ms`
- **Fault freshness & timing:**
  - Baseline: `live`
  - `socket-delay 3000`: `delayed` detected at `4894 ms`
  - `socket-drop 100`: `stale` detected at `5058 ms`; recovered in `529 ms`
  - `socket-kick`: recovered in `795 ms`, `resumedMissedMessage: true` (`0` lost events)
- **Marker position accuracy vs `/api/control/state`:** `0 m`
- **Hash chain verification (`/api/review/:id/verify`):** `{ ok: true, count: 61 }`

### Earlier Multi-Participant Load & Docker Restart Check (`Docker Compose stack`)
- `8` simulated participants + `1` owner (`9` active participants), `2` drones, `50` events appended.
- `docker compose restart backend`: recovered all `9` active participants and `2` attached drones cleanly from `/data/incidents`.

### Latest Production-Bundle Smoke & Fast-3G Run (`npm run build -w frontend` + `vite preview :5173`)
- Production JS bundle: `512.13 kB` (`156.05 kB` gzip) + CSS `33.63 kB` (`10.41 kB` gzip).
- Mobile `390×844` Fast-3G (`1.6 Mbps / 750 Kbps / 150 ms RTT`): `fast3gJoinMs = 13,870 ms` (vs `19,346 ms` on unbundled Vite dev).
- Chrome DOM `socket-drop 100%` stale: `4,997 ms`, recover: `776 ms`, `offlineMsgCount: 1`, `perfStats: { fps: 61, heapMB: 24 }`, `reviewVerified: "Integrity verified ✓ (29)"`, `hasChatInput: false`, `0` browser errors.
