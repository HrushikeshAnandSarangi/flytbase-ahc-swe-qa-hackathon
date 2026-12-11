# Live Incident Response — Build Specification

> **Scope:** Part 1 — build the product with built-in testability and instrumentation hooks.
> **Priority rule:** P0 before P1/P2.

## 0. Rules & Definitions

1. Read existing architecture files before modifying code.
2. Work phase by phase (Phases 0–10); verify each phase exit gate before advancing.
3. Contracts first (`protocol/src/*`); never duplicate shared types across services.
4. Keep the starter kit (`/cockpit`, `/dashboard`, faults, existing tests) working (`npm run typecheck && npm test`).
5. Minimal dependencies: **zero** new backend npm packages; only `leaflet` + `@types/leaflet` in frontend.
6. No databases, no auth providers, no new Docker services; append-only JSONL on Docker volume `/data` (`.data` locally).
7. Determinism: `crypto.randomBytes` for secrets only; seeded RNG in simulator/mock walkers; never `Math.random()` for IDs.
8. Every live UI item carries a freshness state (`live`, `delayed`, `stale`, `disconnected`, `unavailable`).
9. Every interactive element and live value carries a stable `data-testid`.
10. Write vitest unit/integration tests per phase; UI smoke verified via `tools/measure.mjs` & smoke script.
11. Document simplifications in `docs/SIMPLIFICATIONS.md`, discrepancies in `docs/SPEC_NOTES.md`, tasks in `docs/AGENT_LOG.md`, and measurements in `docs/METRICS.md`.

## Summary of Key ADRs (D1–D10)
- **D1:** Extend existing backend + frontend; keep original cockpit at `/cockpit`.
- **D2:** Event sourcing via append-only sequenced SHA-256 hash-chained `events.jsonl`; single pure reducer shared by backend, live frontend, and review replay.
- **D3:** High-rate telemetry travels over `telemetry` socket event; only downsampled/meaningful facts go into `events.jsonl`.
- **D4:** Isolated `/incident` socket.io namespace with token auth; gateway fans out attached drones only.
- **D5:** Leaflet 2D map with `L.divIcon` DOM markers exposing `data-*` attributes and `window.__LIR__.mapSnapshot()`.
- **D6:** Single pure `classifyFreshness()` + `FRESHNESS` table in `@cockpit/protocol`.
- **D7:** Self-declared `name + org + role`; secrets `joinToken` (128-bit), `participantKey` (192-bit), `reviewKey` (192-bit).
- **D8:** Client-generated `clientStartId`, `clientJoinId`, `cmdId` for idempotency.
- **D9:** No client extrapolation/dead-reckoning; stale/disconnected markers freeze without animation.
- **D10:** Gateway stamps `gwTs`, preserves `origGwTs`, and marks replays `retained: true`; retained replays never advance `lastUpdateTs`.
