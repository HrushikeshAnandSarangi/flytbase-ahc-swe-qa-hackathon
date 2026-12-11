# Changelog

All notable changes to the **Live Incident Response** project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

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
