# Part 2 Mutation & Blind Test Report

> Generated on 2026-12-11T13:18:14.884Z by `tools/run-mutation-suite.mjs` running blind Gherkin scenarios (`tests/e2e/incident.feature`) via headless Chrome CDP.

- **Healthy build:** PASS (0 false alarms)
- **Injected bugs caught:** `7 / 7` (100%)
- **Total suite runtime:** `244.4 s` across 8 full browser runs

| Bug Flag / Run | Outcome | Detecting Scenario | Evidence Captured | Runtime |
|---|---|---|---|---|
| `(clean build — all OFF)` | HEALTHY | 8/8 scenarios passed | 0 false alarms | `30512 ms` |
| `double_join_bug` | CAUGHT | @live-incident-response @level1 @e2e Owner starts an incident with a QR link and mobile responder joins cleanly once | Duplicate participant detected: expected 1 Ravi, found 2 | `27398 ms` |
| `stale_as_live` | CAUGHT | @level2 @freshness Telemetry drop fault transitions drone freshness to stale and recovers cleanly | Timed out waiting for stale marker | `29226 ms` |
| `map_wrong_coords` | CAUGHT | @level2 @geospatial Attached drone telemetry matches simulator ground truth within 5 meters | Geospatial mismatch: marker drone-1 plotted 278m from simulator ground truth | `27017 ms` |
| `frozen_video_live` | CAUGHT | @level2 @video Disabled or frozen video never displays LIVE | Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live" | `26479 ms` |
| `unattached_drone_leak` | CAUGHT | @level3 @security Unattached drone telemetry is never leaked to an incident room | Security isolation breach: unattached telemetry for drone-2 leaked into ["drone-1","drone-2","drone-3","drone-4","dock-1","dock-2","dock-3","dock-4","p:pid_jlbpzin7o6bk"] | `30542 ms` |
| `offline_queue_drop` | CAUGHT | @level3 @resilience Urgent pull-back order requires ACK and offline dead-zone messages recover without loss | Timed out waiting for offline queued delivery | `35485 ms` |
| `review_missing_audit` | CAUGHT | @level3 @audit Ending incident closes live access and preserves full audit trail in Read-Only Review | Audit gap: urgent message.acked event missing from Review timeline | `37761 ms` |
