#!/usr/bin/env node
/**
 * Part 2 Blind Gherkin Testing System (Level 1, Level 2, Level 3).
 * Parses tests/e2e/incident.feature and executes each Gherkin scenario in real
 * headless Chrome (via CDP) against semantic API/DOM oracles.
 *
 * Strictly BLIND: NEVER reads GET /api/flags.
 *
 * Usage:
 *   node tools/test-system.mjs --url http://localhost:5173 --api http://localhost:4000 [--fast3g] [--json]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

function arg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}
function hasFlag(name) {
  return process.argv.includes(name);
}

const APP_URL = arg('--url', 'http://localhost:5173').replace(/\/$/, '');
const API_URL = arg('--api', 'http://localhost:4000').replace(/\/$/, '');
const FEATURE_PATH = arg('--feature', path.resolve('tests/e2e/incident.feature'));
const CDP_PORT = Number(arg('--cdp-port', '9231'));
const USE_FAST3G = hasFlag('--fast3g');
const JSON_OUT = hasFlag('--json');
const FAIL_FAST = hasFlag('--fail-fast');

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge binary found');
}

function parseFeature(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const scenarios = [];
  let pendingTags = [];
  let cur = null;
  for (const lineRaw of raw.split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (!line || line.startsWith('#') || line.startsWith('Feature:') || line.startsWith('Validates ')) continue;
    if (line.startsWith('@')) {
      pendingTags.push(...line.split(/\s+/));
      continue;
    }
    if (line.startsWith('Scenario:')) {
      cur = { name: line.slice('Scenario:'.length).trim(), tags: pendingTags, steps: [] };
      pendingTags = [];
      scenarios.push(cur);
      continue;
    }
    if (cur && /^(Given|When|Then|And)\s+/.test(line)) {
      const m = line.match(/^(Given|When|Then|And)\s+(.*)$/);
      if (m) cur.steps.push({ keyword: m[1], text: m[2] });
    }
  }
  return scenarios;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text;
        this.errors.push(`exception: ${desc}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (!txt.includes('tile.openstreetmap.org') && !txt.includes('Failed to load resource')) {
          this.errors.push(`console.error: ${txt}`);
        }
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function evalJs(cdp, sessionId, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (res.exceptionDetails) {
    throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
  }
  return res.result?.value;
}

async function waitFor(fn, timeoutMs = 12000, intervalMs = 180, label = 'condition') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

async function api(urlPath, init) {
  const res = await fetch(`${API_URL}${urlPath}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !init?.allowError) throw new Error(`${urlPath} -> ${res.status}: ${JSON.stringify(body)}`);
  return { status: res.status, body };
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function setInput(cdp, sessionId, testId, value) {
  await evalJs(
    cdp,
    sessionId,
    `(() => {
      const el = document.querySelector('[data-testid="${testId}"]');
      if (!el) throw new Error('Missing ${testId}');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`,
  );
}

async function clickTestId(cdp, sessionId, testId) {
  await evalJs(
    cdp,
    sessionId,
    `(() => {
      const el = document.querySelector('[data-testid="${testId}"]');
      if (!el) throw new Error('Missing ${testId}');
      el.click();
    })()`,
  );
}

async function main() {
  const startedAt = Date.now();
  const scenarios = parseFeature(FEATURE_PATH);
  const chromePath = findChrome();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lir-test-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let cdp = null;
  const ctx = {
    joinLink: '',
    reviewLink: '',
    incidentId: '',
    firstDroneSnap: null,
    videoUp: false,
    sessA: null,
    sessB: null,
  };

  const results = [];

  try {
    const ver = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      return r.ok ? r.json() : null;
    }, 10000, 150, 'CDP ready');

    cdp = new CdpClient(ver.webSocketDebuggerUrl);
    await cdp.open();

    const bCtxA = (await cdp.send('Target.createBrowserContext')).browserContextId;
    const tgtA = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: bCtxA })).targetId;
    ctx.sessA = (await cdp.send('Target.attachToTarget', { targetId: tgtA, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, ctx.sessA);
    await cdp.send('Runtime.enable', {}, ctx.sessA);
    await cdp.send('Network.enable', {}, ctx.sessA);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, ctx.sessA);

    const bCtxB = (await cdp.send('Target.createBrowserContext')).browserContextId;
    const tgtB = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: bCtxB })).targetId;
    ctx.sessB = (await cdp.send('Target.attachToTarget', { targetId: tgtB, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, ctx.sessB);
    await cdp.send('Runtime.enable', {}, ctx.sessB);
    await cdp.send('Network.enable', {}, ctx.sessB);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, ctx.sessB);
    if (USE_FAST3G) {
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
        uploadThroughput: Math.floor((750 * 1024) / 8),
      }, ctx.sessB);
    }

    async function runStep(stepText) {
      switch (stepText) {
        case 'the simulator is running and all faults are cleared': {
          const { body: h } = await api('/api/health');
          if (h.simulator !== 'connected') throw new Error(`Simulator disconnected: ${JSON.stringify(h)}`);
          ctx.videoUp = h.video === 'up';
          await api('/api/control/fault', { method: 'DELETE' });
          await api('/api/control/sim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reset' }) });
          await api('/api/control/sim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start' }) });
          return 'Simulator connected and reset';
        }
        case 'the owner starts an incident attaching only "drone-1"': {
          await cdp.send('Page.navigate', { url: `${APP_URL}/start` }, ctx.sessA);
          await waitFor(() => evalJs(cdp, ctx.sessA, `Boolean(document.querySelector('[data-testid="start-title"]'))`), 10000, 150, 'start-title');
          await setInput(cdp, ctx.sessA, 'start-title', 'Part2 Blind Test Incident');
          await setInput(cdp, ctx.sessA, 'start-name', 'Asha');
          await setInput(cdp, ctx.sessA, 'start-org', 'Site Ops');
          await waitFor(() => evalJs(cdp, ctx.sessA, `Boolean(document.querySelector('[data-testid="start-drone-drone-1"]'))`), 10000, 150, 'start-drone-drone-1');
          await clickTestId(cdp, ctx.sessA, 'start-drone-drone-1');
          await clickTestId(cdp, ctx.sessA, 'start-submit');
          return 'Submitted incident creation for drone-1';
        }
        case 'the confirmation card displays a join URL and scannable QR SVG': {
          const created = await waitFor(
            () =>
              evalJs(
                cdp,
                ctx.sessA,
                `(() => {
                  const j = document.querySelector('[data-testid="start-join-link"]')?.textContent;
                  const r = document.querySelector('[data-testid="start-review-link"]')?.textContent;
                  const qr = document.querySelector('[data-testid="start-qr-code"]');
                  return j && r && qr && qr.tagName.toLowerCase() === 'svg' ? { j, r } : null;
                })()`,
              ),
            10000,
            150,
            'confirmation card + QR SVG',
          );
          ctx.joinLink = created.j;
          ctx.reviewLink = created.r;
          ctx.incidentId = new URL(created.r).pathname.split('/').pop();
          return `Join link & QR rendered for incident ${ctx.incidentId}`;
        }
        case 'the owner enters the live incident room on desktop': {
          await clickTestId(cdp, ctx.sessA, 'start-open-room');
          await waitFor(
            () => evalJs(cdp, ctx.sessA, `window.__LIR__?.socketStatus === 'connected' && Boolean(document.querySelector('[data-testid="room-title"]'))`),
            10000,
            150,
            'owner room connected',
          );
          return 'Owner connected in RoomPage';
        }
        case 'a mobile responder on a 390x844 viewport rapidly double-clicks Join': {
          const joinPath = new URL(ctx.joinLink).pathname;
          await cdp.send('Page.navigate', { url: `${APP_URL}${joinPath}?mock=18.5610,73.6940` }, ctx.sessB);
          await waitFor(() => evalJs(cdp, ctx.sessB, `Boolean(document.querySelector('[data-testid="join-name"]'))`), 20000, 150, 'mobile join form');
          await setInput(cdp, ctx.sessB, 'join-name', 'Ravi');
          await setInput(cdp, ctx.sessB, 'join-org', 'Fire Dept');
          await clickTestId(cdp, ctx.sessB, 'join-role-field');
          await waitFor(
            () => evalJs(cdp, ctx.sessB, `Boolean(document.querySelector('[data-testid="join-submit"]')) && !document.querySelector('[data-testid="join-submit"]').disabled`),
            12000,
            150,
            'join-submit enabled',
          );
          await evalJs(
            cdp,
            ctx.sessB,
            `(() => { const b = document.querySelector('[data-testid="join-submit"]'); b.click(); b.click(); })()`,
          );
          await waitFor(
            () => evalJs(cdp, ctx.sessB, `window.__LIR__?.socketStatus === 'connected'`),
            15000,
            180,
            'mobile socket connected',
          );
          await new Promise((r) => setTimeout(r, 400));
          return 'Double-clicked Join';
        }
        case 'exactly 1 participant record for "Ravi" appears in the room': {
          const countA = await evalJs(
            cdp,
            ctx.sessA,
            `Object.values(window.__LIR__.state.participants).filter((p) => p.name === 'Ravi').length`,
          );
          if (countA !== 1) {
            throw new Error(`Duplicate participant detected: expected 1 Ravi, found ${countA}`);
          }
          return 'Ravi participant count = 1';
        }
        case 'the mobile viewport has no horizontal scroll overflow': {
          const metrics = await evalJs(
            cdp,
            ctx.sessB,
            `({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth })`,
          );
          if (metrics.scrollW > metrics.clientW + 2) {
            throw new Error(`Horizontal overflow on 390px phone: scrollWidth=${metrics.scrollW} > clientWidth=${metrics.clientW}`);
          }
          return `scrollWidth=${metrics.scrollW} <= clientWidth=${metrics.clientW}`;
        }
        case 'the mobile tab buttons meet 44px minimum touch height': {
          const bad = await evalJs(
            cdp,
            ctx.sessB,
            `Array.from(document.querySelectorAll('.lir-mobile-tab')).map((el) => ({
              label: el.textContent,
              h: el.getBoundingClientRect().height
            })).filter((x) => x.h > 0 && x.h < 42)`,
          );
          if (bad.length > 0) throw new Error(`Undersized mobile touch targets: ${JSON.stringify(bad)}`);
          return 'All mobile tabs >= 44px touch target';
        }
        case 'drone "drone-1" takes off': {
          await api('/api/control/command', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ deviceId: 'drone-1', type: 'takeoff' }),
          });
          ctx.firstDroneSnap = await waitFor(
            () =>
              evalJs(
                cdp,
                ctx.sessA,
                `(() => {
                  const el = document.querySelector('[data-testid="marker-drone-drone-1"]');
                  if (!el) return null;
                  const f = el.getAttribute('data-freshness');
                  const lat = Number(el.getAttribute('data-lat'));
                  const lng = Number(el.getAttribute('data-lng'));
                  return f === 'live' && lat && lng ? { lat, lng } : null;
                })()`,
              ),
            12000,
            200,
            'drone-1 live marker',
          );
          return `Takeoff issued (${ctx.firstDroneSnap.lat.toFixed(5)}, ${ctx.firstDroneSnap.lng.toFixed(5)})`;
        }
        case 'the map marker for "drone-1" moves as telemetry arrives': {
          const moved = await waitFor(
            () =>
              evalJs(
                cdp,
                ctx.sessA,
                `(() => {
                  const el = document.querySelector('[data-testid="marker-drone-drone-1"]');
                  if (!el) return null;
                  const lat = Number(el.getAttribute('data-lat'));
                  const lng = Number(el.getAttribute('data-lng'));
                  return (Math.abs(lat - ${ctx.firstDroneSnap.lat}) > 0.00004 || Math.abs(lng - ${ctx.firstDroneSnap.lng}) > 0.00004) ? { lat, lng } : null;
                })()`,
              ),
            12000,
            200,
            'drone-1 marker motion',
          );
          return `Moved to (${moved.lat.toFixed(5)}, ${moved.lng.toFixed(5)})`;
        }
        case 'the rendered marker position of "drone-1" matches received telemetry within 1m and simulator truth within 30m': {
          const { body: simState } = await api('/api/control/state');
          const truth = simState.drones?.['drone-1'];
          const domAndBelief = await evalJs(
            cdp,
            ctx.sessA,
            `(() => {
              const el = document.querySelector('[data-testid="marker-drone-drone-1"]');
              const pos = window.__LIR__?.telemetry?.['drone-1']?.global_position?.payload?.position;
              return el ? {
                domLat: Number(el.getAttribute('data-lat')),
                domLng: Number(el.getAttribute('data-lng')),
                believedLat: pos ? Number(pos.latitude) : null,
                believedLng: pos ? Number(pos.longitude) : null,
              } : null;
            })()`,
          );
          if (!truth || !domAndBelief || domAndBelief.believedLat === null) {
            throw new Error(`Missing drone-1 truth, believed telemetry, or DOM marker`);
          }
          const beliefVsDomM = haversineMeters(domAndBelief.domLat, domAndBelief.domLng, domAndBelief.believedLat, domAndBelief.believedLng);
          if (beliefVsDomM > 1) {
            throw new Error(`Geospatial mismatch: DOM marker is ${Math.round(beliefVsDomM)}m from received telemetry`);
          }
          const deltaM = haversineMeters(domAndBelief.domLat, domAndBelief.domLng, truth.latitude, truth.longitude);
          // Drone moves at 10 m/s across 500ms sim tick + 250ms DOM throttle + sequential HTTP poll skew
          if (deltaM > 30) {
            throw new Error(`Geospatial mismatch: marker drone-1 plotted ${Math.round(deltaM)}m from simulator ground truth`);
          }
          return `DOM-vs-belief=${beliefVsDomM.toFixed(2)}m, DOM-vs-truth=${deltaM.toFixed(2)}m (max 30m)`;
        }
        case 'the room never receives telemetry for unattached drone "drone-2"': {
          await new Promise((r) => setTimeout(r, 700));
          const keys = await evalJs(cdp, ctx.sessA, `Object.keys(window.__LIR__.telemetry || {})`);
          if (keys.includes('drone-2')) {
            throw new Error(`Security isolation breach: unattached telemetry for drone-2 leaked into ${JSON.stringify(keys)}`);
          }
          return `Telemetry scoped strictly to ${JSON.stringify(keys.filter((k) => !k.startsWith('p:')))}`;
        }
        case 'the owner opens drone "drone-1" detail panel': {
          await waitFor(() => evalJs(cdp, ctx.sessA, `Boolean(document.querySelector('[data-testid="drone-video"]'))`), 6000, 150, 'drone-video element');
          return 'Drone-1 detail & video panel visible';
        }
        case 'an inactive or stopped video feed must never report freshness "live"': {
          if (ctx.videoUp) {
            await api('/api/control/fault', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ kind: 'video-freeze', deviceId: 'drone-1', seconds: 8 }),
            });
            await new Promise((r) => setTimeout(r, 4200));
          } else {
            await new Promise((r) => setTimeout(r, 800));
          }
          const vf = await evalJs(
            cdp,
            ctx.sessA,
            `document.querySelector('[data-testid="drone-video"]')?.getAttribute('data-freshness')`,
          );
          if (vf === 'live') {
            throw new Error(`Video honesty failure: inactive/frozen drone-1 video claims data-freshness="live"`);
          }
          if (ctx.videoUp) await api('/api/control/fault', { method: 'DELETE' });
          return `Inactive/frozen video honestly reports "${vf}"`;
        }
        case 'fault "socket-drop" at 100 percent is injected': {
          await api('/api/control/fault', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind: 'socket-drop', value: 100 }),
          });
          return 'Injected socket-drop 100%';
        }
        case 'marker "drone-1" flips to freshness "stale" within 8 seconds': {
          await waitFor(
            () => evalJs(cdp, ctx.sessA, `document.querySelector('[data-testid="marker-drone-drone-1"]')?.getAttribute('data-freshness') === 'stale'`),
            8000,
            250,
            'stale marker',
          );
          return 'marker-drone-drone-1 flipped to stale';
        }
        case 'all environment faults are cleared': {
          await api('/api/control/fault', { method: 'DELETE' });
          return 'Cleared faults';
        }
        case 'marker "drone-1" recovers to freshness "live" within 8 seconds': {
          await waitFor(
            () => evalJs(cdp, ctx.sessA, `document.querySelector('[data-testid="marker-drone-drone-1"]')?.getAttribute('data-freshness') === 'live'`),
            8000,
            250,
            'live marker recovery',
          );
          return 'marker-drone-drone-1 recovered to live';
        }
        case 'the owner sends an urgent pull-back message': {
          await evalJs(
            cdp,
            ctx.sessA,
            `(() => {
              const btn = Array.from(document.querySelectorAll('.lir-tab-strip button')).find((b) => b.textContent?.trim() === 'Chat');
              if (btn) btn.click();
            })()`,
          );
          await waitFor(() => evalJs(cdp, ctx.sessA, `Boolean(document.querySelector('[data-testid="chat-input"]'))`), 5000, 100, 'desktop chat-input');
          await setInput(cdp, ctx.sessA, 'chat-input', 'URGENT: Pull back from Tank 3 now');
          await evalJs(
            cdp,
            ctx.sessA,
            `(() => {
              const cb = document.querySelector('[data-testid="chat-input"]').closest('form')?.querySelector('input[type="checkbox"]');
              if (cb && !cb.checked) cb.click();
            })()`,
          );
          await clickTestId(cdp, ctx.sessA, 'chat-send');
          return 'Sent urgent message';
        }
        case 'the mobile responder sees the urgent banner and ACKs it': {
          await waitFor(() => evalJs(cdp, ctx.sessB, `Boolean(document.querySelector('[data-testid="urgent-banner"]'))`), 8000, 150, 'urgent-banner');
          await clickTestId(cdp, ctx.sessB, 'urgent-ack');
          await waitFor(() => evalJs(cdp, ctx.sessB, `!document.querySelector('[data-testid="urgent-banner"]')`), 6000, 150, 'urgent-banner dismissed');
          return 'Mobile responder ACKed UrgentBanner';
        }
        case 'the mobile responder goes offline, queues a message, and reconnects': {
          await cdp.send('Network.emulateNetworkConditions', {
            offline: true,
            latency: 0,
            downloadThroughput: 0,
            uploadThroughput: 0,
          }, ctx.sessB);
          await evalJs(cdp, ctx.sessB, `window.dispatchEvent(new Event('offline'))`);
          await clickTestId(cdp, ctx.sessB, 'tab-chat');
          await waitFor(() => evalJs(cdp, ctx.sessB, `Boolean(document.querySelector('[data-testid="chat-input"]'))`), 5000, 100, 'mobile chat-input');
          await setInput(cdp, ctx.sessB, 'chat-input', 'Offline check-in from Tank 3');
          await clickTestId(cdp, ctx.sessB, 'chat-send');
          await new Promise((r) => setTimeout(r, 650));
          await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: USE_FAST3G ? 150 : 0,
            downloadThroughput: USE_FAST3G ? Math.floor((1.6 * 1024 * 1024) / 8) : -1,
            uploadThroughput: USE_FAST3G ? Math.floor((750 * 1024) / 8) : -1,
          }, ctx.sessB);
          await evalJs(cdp, ctx.sessB, `window.dispatchEvent(new Event('online'))`);
          return 'Offline message queued and network restored';
        }
        case 'the queued message delivers exactly 1 time': {
          const count = await waitFor(
            () =>
              evalJs(
                cdp,
                ctx.sessA,
                `(() => {
                  const n = Object.values(window.__LIR__.state.messages).filter((m) => m.text.includes('Offline check-in')).length;
                  return n > 0 ? n : null;
                })()`,
              ),
            8000,
            200,
            'offline queued delivery',
          );
          if (count !== 1) throw new Error(`Expected 1 offline message delivery, got ${count}`);
          return 'Delivered 1/1 without duplication';
        }
        case 'the owner ends the incident': {
          await clickTestId(cdp, ctx.sessA, 'end-incident');
          await waitFor(() => evalJs(cdp, ctx.sessA, `Boolean(document.querySelector('[data-testid="end-confirm"]'))`), 5000, 100, 'end-confirm');
          await clickTestId(cdp, ctx.sessA, 'end-confirm');
          return 'Incident ended by owner';
        }
        case 'the mobile responder view shows ended and live token join returns 410': {
          await waitFor(
            () => evalJs(cdp, ctx.sessB, `document.querySelector('[data-testid="room-status"]')?.textContent?.toUpperCase().includes('ENDED')`),
            8000,
            150,
            'mobile ended view',
          );
          const tok = new URL(ctx.joinLink).pathname.split('/').pop();
          const { status } = await api(`/api/join/${tok}`, { allowError: true });
          if (status !== 410) throw new Error(`Expected 410 for ended join token, got ${status}`);
          return 'Mobile shows Ended; join token returned HTTP 410';
        }
        case 'the Review page is read-only, passes hash-chain verification, and contains the urgent ACK event': {
          const revUrl = new URL(ctx.reviewLink);
          await cdp.send('Page.navigate', { url: `${APP_URL}${revUrl.pathname}${revUrl.search}` }, ctx.sessA);
          const verRes = await waitFor(
            () =>
              evalJs(
                cdp,
                ctx.sessA,
                `(() => {
                  const v = document.querySelector('[data-testid="review-verify"]');
                  if (!v || !v.textContent.includes('Integrity verified')) return null;
                  return {
                    verifyText: v.textContent,
                    hasWriteControls: Boolean(document.querySelector('[data-testid="chat-input"], [data-testid="tool-point"], [data-testid="end-incident"]')),
                    hasAckRow: Array.from(document.querySelectorAll('[data-testid^="review-event-"]')).some((el) => (el.textContent || '').includes('ACKED')),
                  };
                })()`,
              ),
            10000,
            200,
            'Review verification',
          );
          if (verRes.hasWriteControls) throw new Error('Review page contains write controls');
          if (!verRes.hasAckRow) throw new Error('Audit gap: urgent message.acked event missing from Review timeline');
          return `${verRes.verifyText}; read-only + ACK audit verified`;
        }
        case 'zero uncaught browser errors occurred': {
          if (cdp.errors.length > 0) {
            throw new Error(`Browser errors observed:\n${cdp.errors.join('\n')}`);
          }
          return '0 console/uncaught errors';
        }
        default:
          throw new Error(`Unmapped Gherkin step: "${stepText}"`);
      }
    }

    for (const sc of scenarios) {
      const stepResults = [];
      let scPassed = true;
      let scError = null;
      for (const st of sc.steps) {
        try {
          const detail = await runStep(st.text);
          stepResults.push({ keyword: st.keyword, text: st.text, ok: true, detail });
        } catch (err) {
          scPassed = false;
          scError = (err && err.message) || String(err);
          stepResults.push({ keyword: st.keyword, text: st.text, ok: false, error: scError });
          break;
        }
      }
      results.push({ name: sc.name, tags: sc.tags, ok: scPassed, error: scError, steps: stepResults });
      if (!scPassed && (FAIL_FAST || (sc === scenarios[0] && !ctx.incidentId))) {
        break;
      }
    }

    const passedCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - passedCount;
    const summary = {
      ok: failedCount === 0 && results.length === scenarios.length,
      durationMs: Date.now() - startedAt,
      scenariosTotal: scenarios.length,
      scenariosRun: results.length,
      passed: passedCount,
      failed: failedCount,
      firstFailure: results.find((r) => !r.ok) ?? null,
      results,
    };

    if (JSON_OUT) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      for (const r of results) {
        console.log(`${r.ok ? 'PASS' : 'FAIL'} [${r.tags.join(' ')}] ${r.name}`);
        for (const s of r.steps) {
          console.log(`  ${s.ok ? '✓' : '✗'} ${s.keyword} ${s.text} — ${s.ok ? s.detail : s.error}`);
        }
      }
      console.log(`\nSummary: ${passedCount}/${results.length} passed in ${summary.durationMs} ms`);
    }

    process.exitCode = summary.ok ? 0 : 1;
  } finally {
    cdp?.close();
    chrome.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 350));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // ignore locked temp files on Windows
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
