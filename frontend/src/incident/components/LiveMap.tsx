import { useCallback, useEffect, useRef } from 'react';
import L from 'leaflet';
import type {
  AnnotationKind,
  AttitudePayload,
  GlobalPositionPayload,
  IncidentState,
  LatLng,
} from '@cockpit/protocol';
import { config } from '../../config';
import { bearingDeg, haversineMeters, initialsOf } from '../geo';
import { useIncidentStore, type MapSnapshotItem } from '../store';
import { LIR_TESTIDS } from '../testids';
import type { DrawMode } from './AnnotationTools';
import { MapLegend } from './MapLegend';

const DEFAULT_CENTER: [number, number] = [18.5613, 73.6944];
const SYNC_INTERVAL_MS = 250; // <= 4 Hz throttle

export function mapPositionToLatLng(lat: number, lng: number, wrongCoordsBug = false): { lat: number; lng: number } {
  if (wrongCoordsBug) {
    return { lat: lat + 0.0025, lng };
  }
  return { lat, lng };
}

const KIND_STYLE: Record<AnnotationKind, { color: string; dash?: string }> = {
  incident_location: { color: '#ef4444' },
  hazard: { color: '#f97316', dash: '6 4' },
  no_go: { color: '#ef4444', dash: '8 4' },
  staging: { color: '#22c55e' },
  search_area: { color: '#3b82f6', dash: '4 4' },
  route: { color: '#eab308' },
  person: { color: '#ec4899' },
  poi: { color: '#a855f7' },
};

interface TrackedMarker {
  marker: L.Marker;
  type: MapSnapshotItem['type'];
  id: string;
  lat: number;
  lng: number;
  freshness: string;
  sig: string;
}

function projectPoint(lat: number, lng: number, bearingDegrees: number, distMeters: number): [number, number] {
  const R = 6_371_000;
  const brng = (bearingDegrees * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;
  const d = distMeters / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [(lat2 * 180) / Math.PI, (lng2 * 180) / Math.PI];
}

interface LiveMapProps {
  drawMode: DrawMode;
  draftPoints: LatLng[];
  onMapPick: (pt: LatLng) => void;
  overrideState?: IncidentState | null;
  readOnly?: boolean;
}

export function LiveMap({
  drawMode,
  draftPoints,
  onMapPick,
  overrideState = null,
  readOnly = false,
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersRef = useRef<Map<string, TrackedMarker>>(new Map());
  const trackLayersRef = useRef<Map<string, L.Polyline>>(new Map());
  const coneLayersRef = useRef<Map<string, L.Polygon>>(new Map());
  const shapeLayersRef = useRef<Map<string, L.Layer>>(new Map());
  const draftLayerRef = useRef<L.LayerGroup | null>(null);
  const onMapPickRef = useRef(onMapPick);
  const drawModeRef = useRef(drawMode);
  const lastPanSeqRef = useRef(0);
  const initialFitDoneRef = useRef(false);
  const dirtyRef = useRef(true);
  const lastSyncRef = useRef(0);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  onMapPickRef.current = onMapPick;
  drawModeRef.current = drawMode;

  const storeState = useIncidentStore((s) => s.state);
  const state = overrideState ?? storeState;
  const participantId = useIncidentStore((s) => s.participantId);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const droneTracks = useIncidentStore((s) => s.droneTracks);
  const freshness = useIncidentStore((s) => s.freshness);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const selectedParticipantId = useIncidentStore((s) => s.selectedParticipantId);
  const panTarget = useIncidentStore((s) => s.panTarget);
  const followDroneId = useIncidentStore((s) => s.followDroneId);
  const showHistory = useIncidentStore((s) => s.showHistory);
  const quality = useIncidentStore((s) => s.quality);

  const selectDrone = useIncidentStore((s) => s.selectDrone);
  const selectParticipant = useIncidentStore((s) => s.selectParticipant);
  const selectShare = useIncidentStore((s) => s.selectShare);
  const setFollowDrone = useIncidentStore((s) => s.setFollowDrone);
  const setShowHistory = useIncidentStore((s) => s.setShowHistory);
  const setMapSnapshotFn = useIncidentStore((s) => s.setMapSnapshotFn);

  const latestDataRef = useRef({
    state,
    overrideState,
    participantId,
    telemetry,
    droneTracks,
    freshness,
    selectedDroneId,
    selectedParticipantId,
    followDroneId,
    showHistory,
  });
  latestDataRef.current = {
    state,
    overrideState,
    participantId,
    telemetry,
    droneTracks,
    freshness,
    selectedDroneId,
    selectedParticipantId,
    followDroneId,
    showHistory,
  };

  const syncLayers = useCallback(() => {
    const m = mapRef.current;
    const {
      state: curState,
      overrideState: curOverride,
      participantId: curPid,
      telemetry: curTel,
      droneTracks: curTracks,
      freshness: curFresh,
      selectedDroneId: curSelDrone,
      selectedParticipantId: curSelPart,
      followDroneId: curFollow,
      showHistory: curHistory,
    } = latestDataRef.current;
    if (!m || !curState) return;

    lastSyncRef.current = Date.now();
    dirtyRef.current = false;

    const wantedMarkers = new Set<string>();
    const wantedShapes = new Set<string>();
    const sceneBoundsPts: [number, number][] = [];
    const allBoundsPts: [number, number][] = [];

    const upsertMarker = (opts: {
      key: string;
      testId: string;
      type: MapSnapshotItem['type'];
      id: string;
      lat: number;
      lng: number;
      freshnessState: string;
      ageMs: number | null;
      selected: boolean;
      zOffset: number;
      html: string;
      ariaLabel: string;
      onClick?: () => void;
    }) => {
      wantedMarkers.add(opts.key);
      allBoundsPts.push([opts.lat, opts.lng]);
      if (opts.type === 'drone' || opts.type === 'incident' || opts.type === 'annotation') {
        sceneBoundsPts.push([opts.lat, opts.lng]);
      }

      const latStr = opts.lat.toFixed(6);
      const lngStr = opts.lng.toFixed(6);
      const ageStr = opts.ageMs === null ? '' : String(Math.round(opts.ageMs));
      const sig = `${latStr}|${lngStr}|${opts.freshnessState}|${opts.selected}|${opts.zOffset}|${opts.html}`;
      const existing = markersRef.current.get(opts.key);

      if (!existing) {
        const icon = L.divIcon({
          className: 'lir-marker-root',
          iconSize: [0, 0],
          html: opts.html,
        });
        const marker = L.marker([opts.lat, opts.lng], {
          icon,
          keyboard: true,
          zIndexOffset: opts.zOffset,
        });
        if (opts.onClick) marker.on('click', opts.onClick);
        marker.addTo(m);
        const el = marker.getElement();
        if (el) {
          el.setAttribute('data-testid', opts.testId);
          el.setAttribute('data-entity-type', opts.type);
          el.setAttribute('data-entity-id', opts.id);
          el.setAttribute('data-lat', latStr);
          el.setAttribute('data-lng', lngStr);
          el.setAttribute('data-freshness', opts.freshnessState);
          el.setAttribute('data-age-ms', ageStr);
          el.setAttribute('data-selected', String(opts.selected));
          el.setAttribute('aria-label', opts.ariaLabel);
        }
        markersRef.current.set(opts.key, {
          marker,
          type: opts.type,
          id: opts.id,
          lat: opts.lat,
          lng: opts.lng,
          freshness: opts.freshnessState,
          sig,
        });
        return;
      }

      if (existing.sig === sig) {
        const el = existing.marker.getElement();
        if (el) el.setAttribute('data-age-ms', ageStr);
        return;
      }

      if (existing.lat !== opts.lat || existing.lng !== opts.lng) {
        existing.marker.setLatLng([opts.lat, opts.lng]);
      }
      existing.marker.setZIndexOffset(opts.zOffset);
      const el = existing.marker.getElement();
      if (el) {
        el.innerHTML = opts.html;
        el.setAttribute('data-lat', latStr);
        el.setAttribute('data-lng', lngStr);
        el.setAttribute('data-freshness', opts.freshnessState);
        el.setAttribute('data-age-ms', ageStr);
        el.setAttribute('data-selected', String(opts.selected));
        el.setAttribute('aria-label', opts.ariaLabel);
      }
      existing.lat = opts.lat;
      existing.lng = opts.lng;
      existing.freshness = opts.freshnessState;
      existing.sig = sig;
    };

    // 1. Incident location
    if (curState.meta.location) {
      const loc = curState.meta.location;
      const incFresh = curOverride
        ? 'unavailable'
        : useIncidentStore.getState().socketStatus === 'connected'
          ? 'live'
          : 'disconnected';
      upsertMarker({
        key: 'incident',
        testId: 'marker-incident',
        type: 'incident',
        id: curState.meta.id,
        lat: loc.lat,
        lng: loc.lng,
        freshnessState: incFresh,
        ageMs: null,
        selected: false,
        zOffset: 400,
        ariaLabel: `Incident location ${loc.label ?? ''}`,
        html: `<div class="lir-marker-pill lir-marker-incident ${incFresh === 'disconnected' ? 'lir-marker-disconnected' : ''}">🔥 ${loc.label ?? 'Incident'}</div>`,
      });
    }

    // 2. Drones + tracks + view cone
    for (const d of Object.values(curState.drones)) {
      if (d.detachedAt !== null) continue;
      const gp = !curOverride
        ? (curTel[d.deviceId]?.global_position?.payload as GlobalPositionPayload | undefined)
        : undefined;
      const att = !curOverride
        ? (curTel[d.deviceId]?.attitude?.payload as AttitudePayload | undefined)
        : undefined;
      const rawLat = gp?.position?.latitude ?? d.last?.lat;
      const rawLng = gp?.position?.longitude ?? d.last?.lng;
      const heightM = gp?.position?.height ?? d.last?.heightM ?? 0;
      if (rawLat === undefined || rawLng === undefined) continue;
      const { lat, lng } = mapPositionToLatLng(
        rawLat,
        rawLng,
        !curOverride && useIncidentStore.getState().flag('map_wrong_coords'),
      );

      const f = curOverride
        ? { state: 'unavailable' as const, ageMs: null, lagMs: null, reason: 'Review replay' }
        : curFresh[`drone:${d.deviceId}:global_position`] ??
          curFresh[`drone:${d.deviceId}`] ?? {
            state: 'unavailable' as const,
            ageMs: null,
            lagMs: null,
            reason: 'Awaiting telemetry',
          };
      const staleCls = f.state === 'stale' ? 'lir-marker-stale' : f.state === 'disconnected' ? 'lir-marker-disconnected' : '';
      const ageTxt = f.state === 'stale' && f.ageMs !== null ? ` (${Math.round(f.ageMs / 1000)}s)` : '';
      const trackPts = curTracks[d.deviceId] ?? [];
      const yaw =
        typeof att?.yaw === 'number'
          ? att.yaw
          : trackPts.length >= 2
            ? bearingDeg(trackPts[trackPts.length - 2], trackPts[trackPts.length - 1])
            : 0;
      const isSelected = curSelDrone === d.deviceId;
      const isMoving = heightM > 0.5;

      upsertMarker({
        key: `drone:${d.deviceId}`,
        testId: LIR_TESTIDS.marker('drone', d.deviceId),
        type: 'drone',
        id: d.deviceId,
        lat,
        lng,
        freshnessState: f.state,
        ageMs: f.ageMs,
        selected: isSelected,
        zOffset: isSelected ? 1000 : isMoving ? 700 : 500,
        ariaLabel: `${d.name}, ${f.state}, ${Math.round(heightM)} metres altitude`,
        html: `<div class="lir-marker-pill lir-marker-drone ${staleCls}">✈ ${d.name} · ${Math.round(heightM)}m${ageTxt}</div>`,
        onClick: () => selectDrone(d.deviceId),
      });

      if (!curOverride && trackPts.length >= 2) {
        const latlngs = trackPts.map((pt) => [pt.lat, pt.lng] as [number, number]);
        const existingTrack = trackLayersRef.current.get(d.deviceId);
        if (existingTrack) {
          existingTrack.setLatLngs(latlngs);
        } else {
          const poly = L.polyline(latlngs, { color: '#2dd4bf', weight: 2, opacity: 0.55 }).addTo(m);
          trackLayersRef.current.set(d.deviceId, poly);
        }
      }

      if (!curOverride && (f.state === 'live' || f.state === 'delayed')) {
        const leftPt = projectPoint(lat, lng, yaw - 24, 55);
        const rightPt = projectPoint(lat, lng, yaw + 24, 55);
        const coneLatLngs: [number, number][] = [[lat, lng], leftPt, rightPt];
        const existingCone = coneLayersRef.current.get(d.deviceId);
        if (existingCone) {
          existingCone.setLatLngs(coneLatLngs);
        } else {
          const cone = L.polygon(coneLatLngs, {
            color: '#2dd4bf',
            weight: 1,
            fillOpacity: 0.16,
            interactive: false,
          }).addTo(m);
          cone.bindTooltip(`camera heading ${Math.round(yaw)}°`);
          coneLayersRef.current.set(d.deviceId, cone);
        }
      }

      if (curFollow === d.deviceId && (f.state === 'live' || f.state === 'delayed')) {
        m.panTo([lat, lng], { animate: false });
      }
    }

    // 3. Participants
    for (const p of Object.values(curState.participants)) {
      if (p.presence !== 'joined') continue;
      const liveSlot = !curOverride
        ? (curTel[`p:${p.id}`]?.location?.payload as { lat: number; lng: number } | undefined)
        : undefined;
      const lat = liveSlot?.lat ?? p.location?.lat;
      const lng = liveSlot?.lng ?? p.location?.lng;
      if (lat === undefined || lng === undefined) continue;

      const f = curOverride
        ? { state: 'unavailable' as const, ageMs: null, lagMs: null, reason: 'Review replay' }
        : curFresh[`participant:${p.id}`] ?? {
            state: 'unavailable' as const,
            ageMs: null,
            lagMs: null,
            reason: 'No location',
          };
      const staleCls = f.state === 'stale' ? 'lir-marker-stale' : f.state === 'disconnected' ? 'lir-marker-disconnected' : '';
      const youCls = p.id === curPid ? 'lir-marker-you' : '';
      const ageTxt = f.state === 'stale' && f.ageMs !== null ? ` (${Math.round(f.ageMs / 1000)}s)` : '';

      upsertMarker({
        key: `participant:${p.id}`,
        testId: LIR_TESTIDS.marker('participant', p.id),
        type: 'participant',
        id: p.id,
        lat,
        lng,
        freshnessState: f.state,
        ageMs: f.ageMs,
        selected: curSelPart === p.id,
        zOffset: p.id === curPid ? 300 : 200,
        ariaLabel: `${p.name}, ${f.state}`,
        html: `<div class="lir-marker-pill ${staleCls} ${youCls}">${initialsOf(p.name)} · ${p.name}${ageTxt}</div>`,
        onClick: () => selectParticipant(p.id),
      });
    }

    // 4. Annotations
    for (const ann of Object.values(curState.annotations)) {
      const visible = ann.status === 'active' || curHistory;
      if (!visible) continue;
      const style = KIND_STYLE[ann.kind] ?? { color: '#a855f7' };
      const opacity = ann.status === 'active' ? 0.9 : 0.3;
      const dashArray = ann.status !== 'active' ? '3 6' : style.dash;

      if (ann.geometry.type === 'point') {
        const pt = ann.geometry.at;
        upsertMarker({
          key: `annotation:${ann.id}`,
          testId: LIR_TESTIDS.marker('annotation', ann.id),
          type: 'annotation',
          id: ann.id,
          lat: pt.lat,
          lng: pt.lng,
          freshnessState: 'live',
          ageMs: null,
          selected: false,
          zOffset: 350,
          ariaLabel: `${ann.kind} ${ann.label}`,
          html: `<div class="lir-marker-pill" style="background:${style.color};opacity:${opacity};${ann.status === 'superseded' ? 'text-decoration:line-through;' : ''}">${ann.label || ann.kind}</div>`,
        });
      } else if (ann.geometry.type === 'line') {
        const shapeKey = `ann:${ann.id}`;
        wantedShapes.add(shapeKey);
        const latlngs = ann.geometry.points.map((p) => [p.lat, p.lng] as [number, number]);
        for (const ll of latlngs) {
          sceneBoundsPts.push(ll);
          allBoundsPts.push(ll);
        }
        const existing = shapeLayersRef.current.get(shapeKey) as L.Polyline | undefined;
        if (existing) {
          existing.setLatLngs(latlngs);
          existing.setStyle({ color: style.color, opacity, dashArray });
        } else {
          const poly = L.polyline(latlngs, { color: style.color, weight: 3, opacity, dashArray }).addTo(m);
          poly.bindTooltip(ann.status === 'superseded' ? `${ann.label} (Replaced)` : ann.label || ann.kind);
          shapeLayersRef.current.set(shapeKey, poly);
        }
      } else if (ann.geometry.type === 'area') {
        const shapeKey = `ann:${ann.id}`;
        wantedShapes.add(shapeKey);
        const latlngs = ann.geometry.ring.map((p) => [p.lat, p.lng] as [number, number]);
        for (const ll of latlngs) {
          sceneBoundsPts.push(ll);
          allBoundsPts.push(ll);
        }
        const existing = shapeLayersRef.current.get(shapeKey) as L.Polygon | undefined;
        if (existing) {
          existing.setLatLngs(latlngs);
          existing.setStyle({ color: style.color, opacity, fillOpacity: opacity * 0.25, dashArray });
        } else {
          const poly = L.polygon(latlngs, {
            color: style.color,
            weight: 2,
            opacity,
            fillOpacity: opacity * 0.25,
            dashArray,
          }).addTo(m);
          poly.bindTooltip(ann.status === 'superseded' ? `${ann.label} (Replaced)` : ann.label || ann.kind);
          shapeLayersRef.current.set(shapeKey, poly);
        }
      }
    }

    // 5. Shares with context.at
    for (const shr of Object.values(curState.shares)) {
      const at = shr.context?.at ?? shr.context?.droneAt;
      if (!at) continue;
      upsertMarker({
        key: `share:${shr.id}`,
        testId: LIR_TESTIDS.marker('share', shr.id),
        type: 'share',
        id: shr.id,
        lat: at.lat,
        lng: at.lng,
        freshnessState: 'live',
        ageMs: null,
        selected: false,
        zOffset: 360,
        ariaLabel: `Shared ${shr.kind}: ${shr.caption}`,
        html: `<div class="lir-marker-pill lir-marker-share">📷 ${shr.caption ? shr.caption.slice(0, 18) : shr.kind}</div>`,
        onClick: () => selectShare(shr.id),
      });
    }

    // Remove stale/unwanted markers & shapes
    for (const [k, v] of markersRef.current) {
      if (!wantedMarkers.has(k)) {
        v.marker.remove();
        markersRef.current.delete(k);
      }
    }
    for (const [k, layer] of shapeLayersRef.current) {
      if (!wantedShapes.has(k)) {
        layer.remove();
        shapeLayersRef.current.delete(k);
      }
    }

    // Initial fit focuses on incident/drones/local participants (within 50 km) so a remote user doesn't zoom out to 1,000 km
    if (!initialFitDoneRef.current && (sceneBoundsPts.length > 0 || allBoundsPts.length > 0)) {
      initialFitDoneRef.current = true;
      const anchor = sceneBoundsPts[0] ?? allBoundsPts[0];
      const localPts = allBoundsPts.filter(
        ([la, ln]) => haversineMeters({ lat: anchor[0], lng: anchor[1] }, { lat: la, lng: ln }) < 50_000,
      );
      const fitTarget = localPts.length > 0 ? localPts : sceneBoundsPts.length > 0 ? sceneBoundsPts : allBoundsPts;
      m.fitBounds(L.latLngBounds(fitTarget), { padding: [45, 45], maxZoom: 16, animate: false });
    }
  }, [selectDrone, selectParticipant, selectShare]);

  // Initialize Leaflet once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: DEFAULT_CENTER,
      zoom: 16,
      zoomControl: true,
      attributionControl: true,
    });
    mapRef.current = map;

    if (config.incidentMapTiles !== 'none') {
      const tl = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap',
      });
      tl.on('tileerror', () => {
        // Offline grid background stays visible underneath
      });
      tl.addTo(map);
      tileLayerRef.current = tl;
    }

    const draftGroup = L.layerGroup().addTo(map);
    draftLayerRef.current = draftGroup;

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (drawModeRef.current) {
        onMapPickRef.current({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    });

    setMapSnapshotFn(() => {
      const m = mapRef.current;
      if (!m) return [];
      const out: MapSnapshotItem[] = [];
      for (const item of markersRef.current.values()) {
        const pt = m.latLngToContainerPoint([item.lat, item.lng]);
        out.push({
          type: item.type,
          id: item.id,
          lat: item.lat,
          lng: item.lng,
          freshness: item.freshness,
          screenX: Math.round(pt.x),
          screenY: Math.round(pt.y),
        });
      }
      return out;
    });

    return () => {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      setMapSnapshotFn(null);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersRef.current.clear();
      trackLayersRef.current.clear();
      coneLayersRef.current.clear();
      shapeLayersRef.current.clear();
      draftLayerRef.current = null;
    };
  }, [setMapSnapshotFn]);

  // Quality 'lite': cap tile zoom at 16
  useEffect(() => {
    const tl = tileLayerRef.current;
    if (!tl) return;
    tl.options.maxZoom = quality === 'lite' ? 16 : 19;
  }, [quality]);

  // Pan requests
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !panTarget || panTarget.seq === lastPanSeqRef.current) return;
    lastPanSeqRef.current = panTarget.seq;
    map.setView([panTarget.lat, panTarget.lng], panTarget.zoom ?? map.getZoom(), { animate: false });
  }, [panTarget]);

  // Sync draft points
  useEffect(() => {
    const group = draftLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (draftPoints.length === 0) return;

    for (const pt of draftPoints) {
      L.circleMarker([pt.lat, pt.lng], { radius: 5, color: '#92a7de', fillOpacity: 0.9 }).addTo(group);
    }
    if (drawMode === 'line' && draftPoints.length >= 2) {
      L.polyline(
        draftPoints.map((p) => [p.lat, p.lng]),
        { color: '#92a7de', dashArray: '6 4' },
      ).addTo(group);
    }
    if (drawMode === 'area' && draftPoints.length >= 3) {
      L.polygon(
        draftPoints.map((p) => [p.lat, p.lng]),
        { color: '#92a7de', dashArray: '6 4', fillOpacity: 0.15 },
      ).addTo(group);
    }
  }, [drawMode, draftPoints]);

  // True leading+trailing throttle (<= 4 Hz): never starves under continuous 2 Hz multi-drone bursts
  useEffect(() => {
    dirtyRef.current = true;
    const elapsed = Date.now() - lastSyncRef.current;
    if (elapsed >= SYNC_INTERVAL_MS) {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      syncLayers();
      return;
    }
    if (!throttleTimerRef.current) {
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        if (dirtyRef.current) syncLayers();
      }, SYNC_INTERVAL_MS - elapsed);
    }
  }, [
    state,
    overrideState,
    participantId,
    telemetry,
    droneTracks,
    freshness,
    selectedDroneId,
    selectedParticipantId,
    followDroneId,
    showHistory,
    syncLayers,
  ]);

  const handleFitDrones = () => {
    const m = mapRef.current;
    if (!m) return;
    const pts: [number, number][] = [];
    for (const item of markersRef.current.values()) {
      if (item.type === 'drone' || item.type === 'incident') pts.push([item.lat, item.lng]);
    }
    if (pts.length > 0) {
      m.fitBounds(L.latLngBounds(pts), { padding: [45, 45], maxZoom: 16, animate: false });
    }
  };

  const handleFitAll = () => {
    const m = mapRef.current;
    if (!m) return;
    const pts: [number, number][] = [];
    for (const item of markersRef.current.values()) pts.push([item.lat, item.lng]);
    if (pts.length > 0) {
      m.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17, animate: false });
    }
  };

  const handleLocateMe = () => {
    const m = mapRef.current;
    if (!m || !participantId || !state) return;
    const me = state.participants[participantId];
    const slot = telemetry[`p:${participantId}`]?.location?.payload as { lat: number; lng: number } | undefined;
    const lat = slot?.lat ?? me?.location?.lat;
    const lng = slot?.lng ?? me?.location?.lng;
    if (lat !== undefined && lng !== undefined) {
      m.setView([lat, lng], 17, { animate: false });
    }
  };

  return (
    <div className="lir-map-wrap">
      <div ref={containerRef} className="lir-map-canvas" />
      <div className="lir-map-controls">
        <button type="button" className="btn btn-small" onClick={handleFitDrones}>
          Fit drones
        </button>
        <button type="button" className="btn btn-small" data-testid={LIR_TESTIDS.mapFit} onClick={handleFitAll}>
          Fit all
        </button>
        {!readOnly && (
          <>
            <button
              type="button"
              className={`btn btn-small ${followDroneId ? 'btn-primary' : ''}`}
              data-testid={LIR_TESTIDS.mapFollow}
              onClick={() => setFollowDrone(followDroneId ? null : selectedDroneId)}
            >
              {followDroneId ? 'Following' : 'Follow'}
            </button>
            <button type="button" className="btn btn-small" onClick={handleLocateMe}>
              Locate me
            </button>
          </>
        )}
        <button
          type="button"
          className={`btn btn-small ${showHistory ? 'btn-primary' : ''}`}
          data-testid={LIR_TESTIDS.mapToggleHistory}
          onClick={() => setShowHistory(!showHistory)}
        >
          {showHistory ? 'Hide history' : 'Show history'}
        </button>
      </div>
      <MapLegend />
    </div>
  );
}
