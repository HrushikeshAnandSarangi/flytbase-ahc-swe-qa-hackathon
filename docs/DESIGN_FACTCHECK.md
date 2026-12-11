# Design Document Fact-Check Ledger (`docs/DESIGN_FACTCHECK.md`)

> Every claim, count, filename, and measurement cited in `docs/DESIGN.md` is tied here to a repository file or measured command output on **2026-12-11** (base commit `83592c0`, branch `feat/incident`).

## 1. Verified Metrics & System Facts

| Claim in `DESIGN.md` | Exact Value | Proof (File / Command) | Date / Base Commit |
|---|---|---|---|
| TypeScript check errors | `0` errors across 4 workspaces (`29,660 ms`) | `npm run typecheck` (`backend`, `simulator`, `frontend`, `protocol`) | 2026-12-11 (`83592c0`) |
| Unit & integration tests | `91/91` passed across `11` files (`24,749 ms`: `17` backend, `13` simulator, `20` frontend, `41` protocol) | `npm test` (Vitest `^2.1.0`) | 2026-12-11 (`83592c0`) |
| Telemetry propagation latency | Median `3 ms`, p95 `12 ms`, max `12 ms` (`n = 20`) | `node node_modules/tsx/dist/cli.mjs tools/measure.mjs --api http://localhost:4000` | 2026-12-11 (`83592c0`) |
| Fault detect & recover timing | `socket-delay 3000`: `4894 ms`; `socket-drop 100`: stale `5058 ms`, recover `529 ms`; `socket-kick`: recover `795 ms`, `0` lost events | `tools/measure.mjs` (Node) & `tools/browser-smoke.mjs` (Chrome DOM: stale `4997 ms`, recover `776 ms`) | 2026-12-11 (`83592c0`) |
| Marker geospatial accuracy | DOM vs `window.__LIR__.telemetry`: `<= 1 m`; DOM vs `/api/control/state`: `<= 30 m` (`measure.mjs` `0 m`) | `tools/test-system.mjs` lines `432-441`; `tools/measure.mjs` | 2026-12-11 (`83592c0`) |
| Hash-chain verification | `{ ok: true, count: 61 }` (`measure.mjs`); `Integrity verified ✓ (29)` (`browser-smoke.mjs`) | `GET /api/review/:id/verify`, `tools/measure.mjs`, `tools/browser-smoke.mjs` | 2026-12-11 (`83592c0`) |
| Mobile Fast-3G join time (known miss vs `< 5 s`) | Dev Vite: `19,346 ms`; Production bundle (`vite preview`, `512.13 kB` JS / `156.05 kB` gzip): `13,870 ms` | `npm run build -w frontend` + `node tools/browser-smoke.mjs --url http://localhost:5173` | 2026-12-11 (`83592c0`) |
| Registered bug flags | `9` total (`7` co-designed + `2` held-out probes), all `false` by default | `backend/src/incidents/flags.ts` lines `6-17` | 2026-12-11 (`83592c0`) |
| Healthy repeatability runs | `10/10` runs passed (`0` false alarms, `8/8` scenarios/run, avg `34,784 ms`) | `node tools/run-mutation-suite.mjs --repeat-clean 10` → `docs/MUTATION_REPORT.md` | 2026-12-11 (`83592c0`) |
| Mutation catch rate | Co-designed `7/7` caught; Held-out `1/2` caught (`delivered_count_off_by_one` missed); Overall `8/9` (`89%`), `643.7 s` total (19 Chrome runs) | `docs/MUTATION_REPORT.md` | 2026-12-11 (`83592c0`) |
| Tester blindness verified | Zero calls to `/api/flags`, zero reads of `BUG_FLAGS`, zero per-bug branches | `Select-String` & inspection of `tools/test-system.mjs` | 2026-12-11 (`83592c0`) |
| Agent & model usage | `Gemini 4 Hydrogen` sequential Coordinator (`T0–T10`); `Claude (version not recorded)` initial plan; `browser` subagent (`flash`) timed out at `60 s` in T10 | `docs/AGENT_LOG.md`, conversation log, author confirmation | 2026-12-11 (`83592c0`) |
| Runtime environment | Node `v22.19.0`, npm `10.8.1`, TS `^5.6.0`, React `^18.3.1`, Express `^4.21.0`, socket.io `^4.8.1`, Leaflet `^1.9.4`, Vitest `^2.1.0` | `node --version`, `npm --version`, `backend/package.json`, `frontend/package.json` | 2026-12-11 (`83592c0`) |

## 2. Reconciled Specification & Doc Discrepancies (Section 2B)

1. **Geospatial tolerance (`30 m` vs `5 m`):** `tests/e2e/incident.feature` line 21 scenario header says `within 5 meters`, whereas step line 24 and `tools/test-system.mjs` lines 432–440 actually enforce `<= 1 m` between DOM `data-lat`/`data-lng` and `window.__LIR__.telemetry`, and `<= 30 m` between DOM and live `/api/control/state`. The `30 m` bound accounts for `10 m/s` flight movement across the `500 ms` sim tick, `250 ms` UI DOM throttle, and sequential HTTP poll skew — meaning an injected offset below ~`20 m` would not fail this oracle unless simulator coordinates are interpolated at the telemetry timestamp.
2. **Mobile Fast-3G join latency:** Initial `METRICS.md` reported `19,346 ms` against unbundled Vite dev. Re-measuring against the compiled `vite preview` production bundle dropped it to `13,870 ms` (still misses the `< 5 s` goal) because `cesium` is statically imported in the shared `512.13 kB` bundle loaded on `/i/:joinToken`.
3. **Requirement & Scenario Verification Count ("35 of 35" replaced):** Earlier docs stated `35 of 35` moments without a per-moment verification ledger. In this submission, `29/29` requirement traceability rows (§13 of `BUILD_SPEC.md`) are implemented in code (`docs/METRICS.md` §3), of which **8 operational E2E scenarios** run automatically in `tools/test-system.mjs`, **91 Vitest tests** verify pure logic/backend routes/component invariants (`TelemetryGrid` dynamic `foo_bar`, `ReviewPage` read-only), and the remaining UI flows (`AnnotationTools`, `SharePhoto`, `BriefingPanel` UX) rely on unit tests and manual/smoke runs rather than dedicated Gherkin scenarios.
4. **Broken `file:///` links removed:** Replaced `file:///tests/e2e/incident.feature` with repo-relative paths.
5. **Phase 10 browser check clarification:** The AUIT `browser` subagent (`flash`) was blocked by a `60 s` host webview timeout (`visited_origins: none`). Real browser verification was completed outside that subagent via headless Chrome CDP in `tools/browser-smoke.mjs` and `tools/test-system.mjs`.

## 3. Requirement & Scenario Verification Summary (§13 / E2E Scope)

| Scope Area | Implemented in Code | Verified Automatically By | Gap / Unverified Edge |
|---|---|---|---|
| Start, 128-bit Join link, QR SVG, single-fire Join | `StartPage.tsx`, `JoinPage.tsx`, `service.ts` | `@level1 @e2e` Chrome CDP + `incidents.test.ts` | None in desktop/mobile smoke |
| Mobile layout (`390x844`), `>= 44 px` tabs, `0` errors | `RoomPage.tsx`, `styles-incident.css` | `@level1 @responsive` Chrome CDP | Keyboard-only & screen-reader navigation not audited |
| Map markers, drone flight, `mapSnapshot()` oracle | `LiveMap.tsx`, `gateway.ts` | `@level2 @geospatial` Chrome CDP + `measure.mjs` | Sub-`20 m` offset not caught under `30 m` simulator tolerance |
| Unattached drone isolation (`drone-2`) | `gateway.ts` (`incidentsByDrone`) | `@level3 @security` Chrome CDP + `incidents.test.ts` | MediaMTX WHEP URL itself lacks per-incident token |
| Video freshness honesty (`unavailable` / `video-freeze`) | `DroneVideo.tsx`, `freshness.ts` | `@level2 @video` Chrome CDP + `freshness.test.ts` | WSL Docker MediaMTX offline during local re-run (`video-freeze` skipped when `video` service down; tested via inactive state) |
| Fault `socket-drop` stale -> recovery (`<= 8 s`) | `freshness-watch.ts`, `freshness.ts`, `store.ts` | `@level2 @freshness` Chrome CDP + `41` protocol tests | Long-running soak `> 10 min` not executed |
| Urgent ACK banner & offline outbox recovery | `UrgentBanner.tsx`, `outbox.ts`, `ChatPanel.tsx` | `@level3 @resilience` Chrome CDP | Per-recipient `Delivered X/Y` count missed (`delivered_count_off_by_one` held-out probe) |
| Post-end `410`, read-only Review, hash verify, `409` | `ReviewPage.tsx`, `eventlog.ts` (`chmod 0444`) | `@level3 @audit` Chrome CDP + `ReviewPage.test.tsx` + `incidents.test.ts` | Visual pixel diffing / VLM checks not present |
| Annotations, Photo upload, Requests, Briefing, Stationary alert | `AnnotationTools`, `SharePhoto`, `RequestsInbox`, `BriefingPanel`, `Feed` | Unit tests + manual testing (`docs/AGENT_LOG.md`) | Not yet covered by blind Gherkin steps in `tests/e2e/incident.feature` |
