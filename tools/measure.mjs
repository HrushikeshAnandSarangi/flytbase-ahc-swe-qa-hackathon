#!/usr/bin/env node
/**
 * Repeatable real-time quality & freshness measurement script against a running stack.
 * Usage:
 *   npx tsx tools/measure.mjs --api http://localhost:4000
 */
import { io } from 'socket.io-client';
import { classifyFreshness, FRESHNESS } from '../protocol/src/freshness.ts';

const apiArgIdx = process.argv.indexOf('--api');
const BASE_API = (apiArgIdx !== -1 && process.argv[apiArgIdx + 1] ? process.argv[apiArgIdx + 1] : 'http://localhost:4000').replace(/\/$/, '');

async function api(path, init) {
  const res = await fetch(`${BASE_API}${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function connectIncident(joinToken, participantKey) {
  return new Promise((resolve, reject) => {
    const socket = io(`${BASE_API}/incident`, {
      auth: { joinToken, participantKey },
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 500,
    });
    let snap = null;
    const events = [];
    const telemetry = [];
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);

    socket.on('snapshot', (s) => {
      snap = s;
      clearTimeout(timer);
      resolve({ socket, getSnap: () => snap, events, telemetry });
    });
    socket.on('event', (ev) => events.push({ ev, recvAt: Date.now() }));
    socket.on('telemetry', (t) => telemetry.push({ t, recvAt: Date.now() }));
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') {
        setTimeout(() => socket.connect(), 500);
      }
    });
    socket.on('connect_error', () => {
      if (!socket.active) setTimeout(() => socket.connect(), 800);
    });
  });
}

function emitCmd(socket, cmd) {
  return new Promise((resolve) => socket.emit('cmd', cmd, resolve));
}

function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  const health = await api('/api/health');
  if (health.simulator !== 'connected') {
    throw new Error(`Simulator not connected: ${JSON.stringify(health)}`);
  }

  await api('/api/control/fault', { method: 'DELETE' });
  await api('/api/control/sim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'reset' }),
  });
  await api('/api/control/sim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'start' }),
  });

  // 1. Create incident & join 2nd participant
  const inc = await api('/api/incidents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Metrics Run Incident',
      ownerName: 'Asha',
      ownerOrg: 'Site Ops',
      droneIds: ['drone-1', 'drone-2'],
      location: { lat: 18.5613, lng: 73.6944, label: 'Tank 3' },
      clientStartId: `measure-${Date.now()}`,
    }),
  });

  const join2 = await api(`/api/join/${inc.joinToken}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Ravi',
      org: 'Fire Dept',
      role: 'field',
      clientJoinId: `measure-j2-${Date.now()}`,
    }),
  });

  const c1 = await connectIncident(inc.joinToken, inc.participantKey);
  const c2 = await connectIncident(inc.joinToken, join2.participantKey);

  await api('/api/control/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId: 'drone-1', type: 'takeoff' }),
  });
  await new Promise((r) => setTimeout(r, 1500));

  // 2. Measure propagation latency across 20 messages
  const propLatencies = [];
  for (let i = 0; i < 20; i++) {
    const start = Date.now();
    const waitEv = new Promise((resolve) => {
      const handler = (ev) => {
        if (ev.type === 'message.sent' && ev.data?.text === `probe-${i}`) {
          c2.socket.off('event', handler);
          resolve(Date.now() - start);
        }
      };
      c2.socket.on('event', handler);
    });
    await emitCmd(c1.socket, {
      cmdId: `prop-${i}`,
      type: 'message.send',
      data: { scope: 'all', text: `probe-${i}`, priority: 'normal' },
    });
    propLatencies.push(await waitEv);
  }

  const latestPos = () => {
    const posEvents = c2.telemetry.filter((x) => x.t.deviceId === 'drone-1' && x.t.attribute === 'global_position' && !x.t.retained);
    return posEvents[posEvents.length - 1];
  };

  // Baseline live check
  await new Promise((r) => setTimeout(r, 1200));
  const basePos = latestPos();
  const liveCheck = classifyFreshness({
    now: Date.now(),
    viewerConnected: c2.socket.connected,
    sourceLinkUp: true,
    hasSource: true,
    everReceived: Boolean(basePos),
    firstExpectedAt: c2.getSnap().state.drones['drone-1'].attachedAt,
    lastUpdateTs: basePos?.t.gwTs ?? null,
    lastSrcTs: basePos?.t.srcTs ?? null,
    lastGwTs: basePos?.t.origGwTs ?? null,
    rule: FRESHNESS.dronePosition,
  });

  // 3a. socket-delay 3000ms -> delayed when delayed packets arrive (lag > 2000ms, age <= 5000ms)
  const delayStart = Date.now();
  await api('/api/control/fault', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'socket-delay', value: 3000 }),
  });
  let delayResult = { fault: 'socket-delay-3000', expected: 'delayed', actual: 'unknown', detectMs: null };
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const p = latestPos();
    if (!p || p.recvAt <= delayStart + 2500) continue;
    const res = classifyFreshness({
      now: Date.now(),
      viewerConnected: c2.socket.connected,
      sourceLinkUp: true,
      hasSource: true,
      everReceived: true,
      firstExpectedAt: delayStart - 10_000,
      lastUpdateTs: p.t.gwTs,
      lastSrcTs: p.t.srcTs,
      lastGwTs: p.t.origGwTs,
      rule: FRESHNESS.dronePosition,
    });
    if (res.state === 'delayed') {
      delayResult = { fault: 'socket-delay-3000', expected: 'delayed', actual: res.state, detectMs: Date.now() - delayStart };
      break;
    }
  }
  await api('/api/control/fault', { method: 'DELETE' });
  // Drain in-flight delayed publishes before next fault test
  await new Promise((r) => setTimeout(r, 5000));

  // 3b. socket-drop 100% -> detect stale
  const dropStart = Date.now();
  await api('/api/control/fault', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'socket-drop', value: 100 }),
  });
  let detectDropMs = null;
  let staleActual = 'unknown';
  for (let s = 0; s < 16; s++) {
    await new Promise((r) => setTimeout(r, 500));
    const latest = latestPos();
    const res = classifyFreshness({
      now: Date.now(),
      viewerConnected: c2.socket.connected,
      sourceLinkUp: true,
      hasSource: true,
      everReceived: Boolean(latest),
      firstExpectedAt: dropStart - 10_000,
      lastUpdateTs: latest?.t.gwTs ?? dropStart,
      lastSrcTs: latest?.t.srcTs ?? null,
      lastGwTs: latest?.t.origGwTs ?? dropStart,
      rule: FRESHNESS.dronePosition,
    });
    staleActual = res.state;
    if (res.state === 'stale') {
      detectDropMs = Date.now() - dropStart;
      break;
    }
  }
  const clearDropAt = Date.now();
  await api('/api/control/fault', { method: 'DELETE' });
  let recoverDropMs = null;
  for (let s = 0; s < 20; s++) {
    await new Promise((r) => setTimeout(r, 500));
    const latest = latestPos();
    if (latest && latest.recvAt > clearDropAt) {
      recoverDropMs = Date.now() - clearDropAt;
      break;
    }
  }

  // 3c. socket-kick -> verify resume & 0 duplicates/losses
  const seqBeforeKick = c2.events[c2.events.length - 1]?.ev.seq ?? c2.getSnap().lastSeq;
  const kickAt = Date.now();
  await api('/api/control/fault', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'socket-kick' }),
  });
  await emitCmd(c1.socket, {
    cmdId: 'during-kick-msg',
    type: 'message.send',
    data: { scope: 'all', text: 'during-kick', priority: 'urgent' },
  });
  let kickRecoverMs = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (c2.socket.connected) {
      c2.socket.emit('resume', { lastSeq: seqBeforeKick });
      kickRecoverMs = Date.now() - kickAt;
      break;
    }
  }
  await new Promise((r) => setTimeout(r, 600));
  const sawKickMsg = c2.events.some((e) => e.ev.type === 'message.sent' && e.ev.data?.text === 'during-kick');

  // 4. Marker position accuracy vs /api/control/state
  const simState = await api('/api/control/state');
  const d1Truth = simState.drones['drone-1'];
  const d1Last = latestPos();
  const markerErrM =
    d1Truth && d1Last?.t.payload?.position
      ? haversineMeters(
          d1Truth.latitude,
          d1Truth.longitude,
          d1Last.t.payload.position.latitude,
          d1Last.t.payload.position.longitude,
        )
      : null;

  // 5. End incident & verify integrity
  await emitCmd(c1.socket, { cmdId: 'end-measure', type: 'incident.end', data: { reason: 'measurement complete' } });
  await new Promise((r) => setTimeout(r, 300));

  const verify = await api(`/api/review/${inc.incidentId}/verify?rk=${inc.reviewKey}`);
  const review = await api(`/api/review/${inc.incidentId}?rk=${inc.reviewKey}`);
  const backendMetrics = await api('/api/metrics').catch(() => null);

  c1.socket.close();
  c2.socket.close();

  const result = {
    measuredAt: new Date().toISOString(),
    propagationMs: {
      count: propLatencies.length,
      median: percentile(propLatencies, 50),
      p95: percentile(propLatencies, 95),
      max: Math.max(...propLatencies),
    },
    freshnessChecks: [
      { fault: 'baseline-live', expected: 'live', actual: liveCheck.state },
      delayResult,
      { fault: 'socket-drop-100', expected: 'stale', actual: staleActual, detectMs: detectDropMs },
    ],
    faultTimingMs: {
      socketDropDetectMs: detectDropMs,
      socketDropRecoverMs: recoverDropMs,
      socketKickRecoverMs: kickRecoverMs,
      resumedMissedMessage: sawKickMsg,
    },
    markerErrorMeters: markerErrM !== null ? Number(markerErrM.toFixed(2)) : null,
    integrity: verify,
    eventCount: review.summary.eventCount,
    backendMetrics,
  };

  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
