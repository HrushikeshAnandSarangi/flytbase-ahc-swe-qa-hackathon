# Spec vs Codebase Discrepancies (`SPEC_NOTES.md`)

When the build specification diverges from the existing starter-kit codebase, the real codebase wins and the note is logged here.

1. **Topic naming prefix (`AGENTS.md` vs `protocol/src/index.ts`):**
   - `AGENTS.md` mentions `flytbase/{deviceId}/telemetry/{attribute}` (`ORG_ID = 'flytbase'`), which matches `topic(orgId, deviceId, attribute)` in `protocol/src/index.ts` (`${orgId}/${deviceId}/telemetry/${attribute}`).
2. **Backend root route (`backend/src/app.ts`):**
   - `backend/src/app.ts` line 98 redirects `GET /` to `/dashboard` (port 4000). The new incident routes (`/` LandingPage, `/start`, `/i/:joinToken`, `/review/:incidentId`, `/cockpit`) live in the React frontend (`frontend/src/App.tsx`, port 4010/5173), leaving backend `GET /` untouched.
3. **Frontend config `mapTiles` (`frontend/src/config.ts`):**
   - Existing `config.ts` only recognises `'osm' | 'google'` for `VITE_MAP_TILES` (`CesiumMap`). We preserve `mapTiles` as `'google' | 'osm'` for Cesium and expose `incidentMapTiles: 'osm' | 'none'` (reading `VITE_MAP_TILES === 'none'` or `window.__config?.mapTiles === 'none'`) so `LiveMap` supports hermetic `'none'` mode without affecting `CesiumMap`.
4. **Leaflet dependency (`frontend/package.json`):**
   - `leaflet` and `@types/leaflet` are not yet in `frontend/package.json`; they will be added in Phase 4 per spec §0.1 rule 5 and `package-lock.json` updated.
5. **Node & Docker environment:**
   - Local host runs Node `v22.19.0` / npm `10.8.1` on Windows; Docker (`29.1.3` / Compose `v2.40.3`) runs inside WSL (`Ubuntu`) using `node:20-alpine` containers.
