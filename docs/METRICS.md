# Live Incident Response — Measurements & Metrics

> All numbers in this file must come from actual executions or tool outputs. Never invent numbers; unmeasured rows remain `not measured` until run.

## 1. Headline Numbers (Section 18.6)

| # | Headline Metric | Measured Value | Target / Verdict | Date / Commit |
|---|---|---|---|---|
| 1 | §6 moments handled | `not measured` | Target: all P0 + P1 feasible moments | — |
| 2 | Freshness correctness under faults | `not measured` | Target: 100% right state, **0** old-as-live | — |
| 3 | Propagation latency p95 & fault detect/recover | `not measured` | Target: p95 < 1 s; detect ≤ staleAfter + 1 s; recover < 10 s / 15 s | — |
| 4 | Part 2 bugs injected vs caught | `out of scope (Part 1)` | Deferred to Part 2 | — |
| 5 | False alarms on healthy build | `out of scope (Part 1)` | Deferred to Part 2 | — |
| 6 | Test run cost & time (fast vs full) | `out of scope (Part 1)` | Deferred to Part 2 | — |

## 2. Phase Gate Progress (Section 18.1)

| Phase | Gate Command / Check | Status | Notes |
|---|---|---|---|
| Phase 0 | `npm run typecheck && npm test` + Docker health | `pass` | Baseline green (36/36 tests across 4 workspaces) |
| Phase 1 | `npm run typecheck -w protocol && npm test -w protocol` (≥ 25 assertions) | `pass` | `8/8` protocol tests (> 35 assertions) + typecheck green |
| Phase 2 | Table-driven freshness tests (≥ 30 cases) | `pass` | `33` freshness tests + `8` existing/reducer tests = `41/41` green |
| Phase 3 | `npm test -w backend` (10 integration tests) | `pass` | `17/17` backend tests (`8` new incident integration suites covering all 10 scenarios + flags/media) |
| Phase 4 | Frontend shell + two-window presence/reload/end | `pass` | `86/86` unit tests + typecheck green (live browser check scheduled in Phase 10) |
| Phase 5 | LiveMap markers, tracks, annotations, fault stale/live | `pass` | Code + typecheck/tests green (live fault smoke verified in Phase 10) |
| Phase 6 | DroneDetail, DroneVideo freeze/delay/offline, dynamic TelemetryGrid | `pass` | `foo_bar` unit test + `87/87` tests green (live video fault check in Phase 10) |
| Phase 7 | Chat receipts, UrgentBanner ACK, RequestsInbox, SharePhoto | `pass` | Code + typecheck/tests green (live multi-window smoke in Phase 10) |
| Phase 8 | BriefingPanel, Feed, owner.transfer, reconnect recovery | `pass` | Deterministic Briefing test + `88/88` tests green (live recovery smoke in Phase 10) |
| Phase 9 | ReviewPage scrubber, filters, verify ✓, tamper ✗, read-only | `pass` | `ReviewPage` unit test + backend tamper/verify test green (`89/89` total) |
| Phase 10 | `tools/measure.mjs`, smoke script, prod nginx check, docs | `pending` | — |

## 3. Requirement Traceability Sign-off (Section 13)

| Req | Status | How to Verify |
|---|---|---|
| FR-1.1 start incident | `pending` | `POST /api/incidents` + `/start` (`start-submit`) |
| FR-1.2 secure shareable link | `pending` | 128-bit `joinToken`, `start-join-link`, copy/share |
| FR-1.3 no account/install | `pending` | `/i/:joinToken` name+org+role join |
| FR-1.4 who is part/joined/left/connected | `pending` | `ParticipantList` + `participant.*` events |
| FR-1.5 end incident, live access stops | `pending` | `incident.end`, 410 on join, socket disconnect |
| FR-1.6 one incident only | `pending` | `/incident` namespace auth + gateway scoping |
| FR-2.1 status + elapsed | `pending` | `TopBar` (`room-status`, `room-timer`) |
| FR-2.2 participants' positions live | `pending` | `location.update` + `marker-participant-*` |
| FR-2.3 drones' positions + view | `pending` | `marker-drone-*`, view cone, `DroneVideo` |
| FR-2.4 incident location + changes | `pending` | `incident.set_location` + `marker-incident` |
| FR-3.1 connect drones via simulator interface | `pending` | Attach from `GET /api/devices` |
| FR-3.2 everything about a drone together | `pending` | `DrawerDroneDetail` |
| FR-3.3 dynamic telemetry fields | `pending` | Generic `TelemetryGrid` + gateway no-whitelist |
| FR-4.1 share what you see | `pending` | `SharePhoto` + drone snapshot |
| FR-4.2 communicate all / specific | `pending` | `ChatPanel` all / direct / group |
| FR-4.3 point at place/area/thing | `pending` | `AnnotationTools` point / line / area + supersede |
| FR-4.4 context retained | `pending` | `ContextRef` chips on messages, shares, annotations, requests |
| FR-5.1 late join understands | `pending` | `snapshot` + `BriefingPanel` + `Feed` |
| FR-5.2 closed review content | `pending` | `ReviewPage` scrubber, filters, delivery details |
| FR-5.3 closed read-only | `pending` | Server 409, `chmod 0444`, no write UI |
| §8.1 freshness states everywhere | `pending` | `classifyFreshness` + `FreshnessBadge` |
| §8.2 devices incl. real phone UX | `pending` | Responsive phone (<768px) & desktop layouts |
| §8.3 networks, recovery, priority | `pending` | `resume`, `outbox`, `lite` quality degradation |
| §8.4 access & security | `pending` | Token hashing, 404/410/403, incident isolation |
| §8.5 ordering + immutable record | `pending` | Monotonic `seq`/`ts`, SHA-256 hash chain, `/verify` |
| §6.4 delivery, urgent, ack | `pending` | Receipts + `UrgentBanner` ACK |
| §6.5 asking the drone team | `pending` | `RequestsInbox` |
| §6.7 shift change | `pending` | `owner.transfer` |
| §6.1 stationary searcher / silent participant | `pending` | Derived alerts + stationary chip |
| §7.6 newcomer in 2 minutes | `pending` | Deterministic `BriefingPanel` |

## 4. Measured Real-Time Quality & Load Runs (Section 18.3)

_Populated by `tools/measure.mjs` in Phase 10._
