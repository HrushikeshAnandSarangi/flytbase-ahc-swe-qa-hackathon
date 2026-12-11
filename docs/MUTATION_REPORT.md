# Part 2 Mutation & Blind Test Report

> Generated on 2026-12-11T13:52:14.323Z by `tools/run-mutation-suite.mjs` running blind Gherkin scenarios (`tests/e2e/incident.feature`) via headless Chrome CDP.

- **Healthy build repeatability:** `10 / 10` runs passed (`0` false alarms)
- **Co-designed bugs caught:** `7 / 7`
- **Held-out probe bugs caught (without changing scenarios):** `1 / 2`
- **Overall bugs caught:** `8 / 9` (89%)
- **Total suite runtime:** `643.7 s` across 19 full Chrome runs

| Bug Flag / Run | Type | Outcome | Detecting Scenario | Evidence Captured | Avg/Run Time |
|---|---|---|---|---|---|
| `(clean build × 10)` | Baseline | 10/10 HEALTHY | 8 scenarios/run | 0 false alarms across 10 runs | `34784 ms` |
| `double_join_bug` | Co-designed | CAUGHT | @live-incident-response @level1 @e2e Owner starts an incident with a QR link and mobile responder joins cleanly once | Duplicate participant detected: expected 1 Ravi, found 2 | `13365 ms` |
| `stale_as_live` | Co-designed | CAUGHT | @level2 @freshness Telemetry drop fault transitions drone freshness to stale and recovers cleanly | Timed out waiting for stale marker | `37321 ms` |
| `map_wrong_coords` | Co-designed | CAUGHT | @level2 @geospatial Attached drone telemetry matches simulator ground truth within 5 meters | Geospatial mismatch: DOM marker is 278m from received telemetry | `25883 ms` |
| `frozen_video_live` | Co-designed | CAUGHT | @level2 @video Disabled or frozen video never displays LIVE | Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live" | `27970 ms` |
| `unattached_drone_leak` | Co-designed | CAUGHT | @level3 @security Unattached drone telemetry is never leaked to an incident room | Security isolation breach: unattached telemetry for drone-2 leaked into ["drone-1","drone-2","drone-3","drone-4","dock-1","dock-2","dock-3","dock-4","p:pid_xfqitnnnkf52"] | `49829 ms` |
| `offline_queue_drop` | Co-designed | CAUGHT | @level3 @resilience Urgent pull-back order requires ACK and offline dead-zone messages recover without loss | Timed out waiting for offline queued delivery | `39642 ms` |
| `review_missing_audit` | Co-designed | CAUGHT | @level3 @audit Ending incident closes live access and preserves full audit trail in Read-Only Review | Audit gap: urgent message.acked event missing from Review timeline | `36417 ms` |
| `delivered_count_off_by_one` | Held-out | MISSED | All passed | All 8 scenarios passed (not detected by current oracles) | `34826 ms` |
| `unavailable_badge_as_live` | Held-out | CAUGHT | @level2 @video Disabled or frozen video never displays LIVE | Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live" | `30563 ms` |
