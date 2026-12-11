#!/usr/bin/env node
/**
 * Real-browser (headless Chrome via CDP) E2E smoke & §10/§15 verification script.
 * Zero extra npm dependencies — uses workspace `ws`, `node:child_process`, and `fetch`.
 *
 * Usage:
 *   node tools/browser-smoke.mjs --url http://localhost:4010 --api http://localhost:4000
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

const APP_URL = arg('--url', 'http://localhost:4010').replace(/\/$/, '');
const API_URL = arg('--api', 'http://localhost:4000').replace(/\/$/, '');
const CDP_PORT = Number(arg('--cdp-port', '9229'));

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
  throw new Error('No Chrome/Edge binary found for browser smoke test');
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
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    this.ws.close();
  }
}

async function evalJs(cdp, sessionId, expression) {
  const res = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (res.exceptionDetails) {
    throw new Error(`Page eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
  }
  return res.result?.value;
}

async function waitFor(fn, timeoutMs = 15000, intervalMs = 200, label = 'condition') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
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

async function api(pathUrl, init) {
  const res = await fetch(`${API_URL}${pathUrl}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${pathUrl} -> ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

async function main() {
  const health = await api('/api/health');
  if (health.simulator !== 'connected') {
    throw new Error(`Simulator is not connected: ${JSON.stringify(health)}`);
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

  const chromePath = findChrome();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lir-cdp-'));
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
  try {
    const versionInfo = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      return res.ok ? res.json() : null;
    }, 10000, 150, 'CDP /json/version');

    cdp = new CdpClient(versionInfo.webSocketDebuggerUrl);
    await cdp.open();

    // Window A: Desktop Owner (1280x800)
    const ctxA = (await cdp.send('Target.createBrowserContext')).browserContextId;
    const tgtA = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctxA })).targetId;
    const sessA = (await cdp.send('Target.attachToTarget', { targetId: tgtA, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, sessA);
    await cdp.send('Runtime.enable', {}, sessA);
    await cdp.send('Network.enable', {}, sessA);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessA);

    // 1. Owner opens /start, fills incident, checks QR SVG, opens room
    await cdp.send('Page.navigate', { url: `${APP_URL}/start` }, sessA);
    await waitFor(() => evalJs(cdp, sessA, `Boolean(document.querySelector('[data-testid="start-title"]'))`), 10000, 150, 'start-title');
    await setInput(cdp, sessA, 'start-title', 'Warehouse Fire Chrome Smoke');
    await setInput(cdp, sessA, 'start-name', 'Asha');
    await setInput(cdp, sessA, 'start-org', 'Site Ops');
    await waitFor(() => evalJs(cdp, sessA, `Boolean(document.querySelector('[data-testid="start-drone-drone-1"]'))`), 10000, 150, 'start-drone-drone-1');
    await clickTestId(cdp, sessA, 'start-drone-drone-1');
    await clickTestId(cdp, sessA, 'start-submit');

    const { joinLink, reviewLink, hasQrSvg } = await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `(() => {
            const j = document.querySelector('[data-testid="start-join-link"]')?.textContent;
            const r = document.querySelector('[data-testid="start-review-link"]')?.textContent;
            const qr = document.querySelector('[data-testid="start-qr-code"]');
            return j && r && qr ? { joinLink: j, reviewLink: r, hasQrSvg: qr.tagName.toLowerCase() === 'svg' } : null;
          })()`,
        ),
      10000,
      150,
      'incident created + QR',
    );
    if (!hasQrSvg) throw new Error('Expected start-qr-code SVG to render');

    await clickTestId(cdp, sessA, 'start-open-room');
    await waitFor(
      () => evalJs(cdp, sessA, `window.__LIR__?.socketStatus === 'connected' && Boolean(document.querySelector('[data-testid="room-title"]'))`),
      12000,
      200,
      'owner room connected',
    );

    // 2. Window B: Mobile responder (390x844) under Fast-3G network emulation + mock route
    const ctxB = (await cdp.send('Target.createBrowserContext')).browserContextId;
    const tgtB = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctxB })).targetId;
    const sessB = (await cdp.send('Target.attachToTarget', { targetId: tgtB, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, sessB);
    await cdp.send('Runtime.enable', {}, sessB);
    await cdp.send('Network.enable', {}, sessB);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessB);
    // Fast-3G: 1.6 Mbps down, 750 Kbps up, 150 ms RTT
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
      uploadThroughput: Math.floor((750 * 1024) / 8),
    }, sessB);

    const joinPath = new URL(joinLink).pathname;
    const fast3gStart = Date.now();
    await cdp.send('Page.navigate', { url: `${APP_URL}${joinPath}?mock=18.5610,73.6940` }, sessB);
    await waitFor(() => evalJs(cdp, sessB, `Boolean(document.querySelector('[data-testid="join-name"]'))`), 35000, 200, 'mobile join form');
    await setInput(cdp, sessB, 'join-name', 'Ravi');
    await setInput(cdp, sessB, 'join-org', 'Fire Dept');
    await clickTestId(cdp, sessB, 'join-role-field');
    await waitFor(
      () =>
        evalJs(
          cdp,
          sessB,
          `(() => { const b = document.querySelector('[data-testid="join-submit"]'); return Boolean(b && !b.disabled); })()`,
        ),
      15000,
      150,
      'join button enabled after join info loads',
    );

    // Rapid double-click Join -> verifies single-fire deduplication in real browser
    await evalJs(
      cdp,
      sessB,
      `(() => {
        const b = document.querySelector('[data-testid="join-submit"]');
        b.click();
        b.click();
      })()`,
    );

    await waitFor(
      () =>
        evalJs(
          cdp,
          sessB,
          `window.__LIR__?.socketStatus === 'connected' && Boolean(document.querySelector('[data-testid="briefing-panel"]'))`,
        ),
      15000,
      200,
      'mobile connected on Fast-3G',
    );
    const fast3gJoinMs = Date.now() - fast3gStart;

    const participantCountAfterDoubleClick = await evalJs(
      cdp,
      sessA,
      `Object.values(window.__LIR__.state.participants).filter((p) => p.name === 'Ravi').length`,
    );
    if (participantCountAfterDoubleClick !== 1) {
      throw new Error(`Double-click created ${participantCountAfterDoubleClick} Ravi entries`);
    }

    // 3. Takeoff drone-1 and verify live marker DOM coordinate change on LiveMap
    await api('/api/control/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'drone-1', type: 'takeoff' }),
    });

    const firstSnap = await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `(() => {
            const el = document.querySelector('[data-testid="marker-drone-drone-1"]');
            if (!el) return null;
            const f = el.getAttribute('data-freshness');
            const lat = Number(el.getAttribute('data-lat'));
            const lng = Number(el.getAttribute('data-lng'));
            return f === 'live' && lat && lng ? { lat, lng, f } : null;
          })()`,
        ),
      15000,
      250,
      'drone-1 live marker on map',
    );

    const movedSnap = await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `(() => {
            const el = document.querySelector('[data-testid="marker-drone-drone-1"]');
            if (!el) return null;
            const lat = Number(el.getAttribute('data-lat'));
            const lng = Number(el.getAttribute('data-lng'));
            if (Math.abs(lat - ${firstSnap.lat}) > 0.00005 || Math.abs(lng - ${firstSnap.lng}) > 0.00005) {
              return { lat, lng, f: el.getAttribute('data-freshness'), snap: window.__LIR__.mapSnapshot() };
            }
            return null;
          })()`,
        ),
      15000,
      250,
      'drone-1 marker movement in DOM',
    );

    // 3b. Inject socket-drop 100% fault -> verify marker DOM flips to stale, then clears back to live
    await api('/api/control/fault', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'socket-drop', value: 100 }),
    });
    const staleDetectedAt = Date.now();
    await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `document.querySelector('[data-testid="marker-drone-drone-1"]')?.getAttribute('data-freshness') === 'stale'`,
        ),
      10000,
      250,
      'drone-1 DOM marker stale under socket-drop',
    );
    const browserStaleMs = Date.now() - staleDetectedAt;

    await api('/api/control/fault', { method: 'DELETE' });
    const recoverStartAt = Date.now();
    await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `document.querySelector('[data-testid="marker-drone-drone-1"]')?.getAttribute('data-freshness') === 'live'`,
        ),
      10000,
      250,
      'drone-1 DOM marker live recovery',
    );
    const browserRecoverMs = Date.now() - recoverStartAt;

    // 4. Urgent message from owner A -> mobile B sees UrgentBanner and ACKs
    await evalJs(
      cdp,
      sessA,
      `(() => {
        const btns = Array.from(document.querySelectorAll('.lir-tab-strip button'));
        const chatBtn = btns.find((b) => b.textContent?.trim() === 'Chat');
        if (!chatBtn) throw new Error('Desktop Chat tab missing');
        chatBtn.click();
      })()`,
    );
    await waitFor(() => evalJs(cdp, sessA, `Boolean(document.querySelector('[data-testid="chat-input"]'))`), 5000, 100, 'desktop chat input');
    await setInput(cdp, sessA, 'chat-input', 'Pull back from Tank 3 immediately');
    await evalJs(
      cdp,
      sessA,
      `(() => {
        const chk = document.querySelector('input[type="checkbox"][data-testid], label input[type="checkbox"]');
        // Find Urgent toggle near chat-send
        const form = document.querySelector('[data-testid="chat-input"]').closest('form');
        const cb = form?.querySelector('input[type="checkbox"]');
        if (cb && !cb.checked) cb.click();
      })()`,
    );
    await clickTestId(cdp, sessA, 'chat-send');
    await waitFor(
      () => evalJs(cdp, sessB, `Boolean(document.querySelector('[data-testid="urgent-banner"]'))`),
      10000,
      150,
      'mobile UrgentBanner',
    );
    await clickTestId(cdp, sessB, 'urgent-ack');
    await waitFor(
      () => evalJs(cdp, sessB, `!document.querySelector('[data-testid="urgent-banner"]')`),
      8000,
      150,
      'mobile UrgentBanner dismissed',
    );

    // 5. Offline queue test on Mobile B: send message while offline, restore network -> delivered once
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    }, sessB);
    await evalJs(
      cdp,
      sessB,
      `window.dispatchEvent(new Event('offline'));`,
    );
    await clickTestId(cdp, sessB, 'tab-chat');
    await waitFor(() => evalJs(cdp, sessB, `Boolean(document.querySelector('[data-testid="chat-input"]'))`), 5000, 100, 'mobile chat input');
    await setInput(cdp, sessB, 'chat-input', 'Offline queued message from Ravi');
    await clickTestId(cdp, sessB, 'chat-send');

    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
      uploadThroughput: Math.floor((750 * 1024) / 8),
    }, sessB);
    await evalJs(cdp, sessB, `window.dispatchEvent(new Event('online'));`);

    const offlineMsgCount = await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `(() => {
            const msgs = Object.values(window.__LIR__.state.messages).filter((m) => m.text.includes('Offline queued message'));
            return msgs.length > 0 ? msgs.length : null;
          })()`,
        ),
      15000,
      250,
      'offline queued message delivery',
    );
    if (offlineMsgCount !== 1) throw new Error(`Expected 1 offline queued message, saw ${offlineMsgCount}`);

    // 6. Measure JS heap & animation FPS over 3 seconds in desktop browser
    const perfStats = await evalJs(
      cdp,
      sessA,
      `new Promise((resolve) => {
        let frames = 0;
        const start = performance.now();
        function step() {
          frames++;
          if (performance.now() - start >= 2000) {
            const elapsed = (performance.now() - start) / 1000;
            const heapMB = performance.memory ? Math.round((performance.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
            resolve({ fps: Math.round(frames / elapsed), heapMB });
          } else {
            requestAnimationFrame(step);
          }
        }
        requestAnimationFrame(step);
      })`,
    );

    // 7. End incident & verify Read-Only ReviewPage + integrity badge
    await clickTestId(cdp, sessA, 'end-incident');
    await waitFor(() => evalJs(cdp, sessA, `Boolean(document.querySelector('[data-testid="end-confirm"]'))`), 5000, 100, 'end-confirm');
    await clickTestId(cdp, sessA, 'end-confirm');
    await waitFor(
      () => evalJs(cdp, sessB, `document.querySelector('[data-testid="room-status"]')?.textContent?.toUpperCase().includes('ENDED')`),
      10000,
      200,
      'mobile B ended status',
    );

    const revUrl = new URL(reviewLink);
    await cdp.send('Page.navigate', { url: `${APP_URL}${revUrl.pathname}${revUrl.search}` }, sessA);
    const reviewVerified = await waitFor(
      () =>
        evalJs(
          cdp,
          sessA,
          `(() => {
            const v = document.querySelector('[data-testid="review-verify"]');
            if (!v || !v.textContent.includes('Integrity verified')) return null;
            return {
              text: v.textContent,
              hasChatInput: Boolean(document.querySelector('[data-testid="chat-input"]')),
              hasScrubber: Boolean(document.querySelector('[data-testid="review-scrubber"]')),
            };
          })()`,
        ),
      12000,
      200,
      'review verify badge',
    );
    if (reviewVerified.hasChatInput || !reviewVerified.hasScrubber) {
      throw new Error(`Review page invalid: ${JSON.stringify(reviewVerified)}`);
    }

    if (cdp.errors.length > 0) {
      throw new Error(`Browser errors recorded:\n${cdp.errors.join('\n')}`);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          fast3gJoinMs,
          drone1First: firstSnap,
          drone1Moved: movedSnap,
          browserStaleMs,
          browserRecoverMs,
          offlineMsgCount,
          perfStats,
          reviewVerified,
          browserErrors: cdp.errors.length,
        },
        null,
        2,
      ),
    );
  } finally {
    cdp?.close();
    chrome.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 400));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // ignore Windows Chrome lock on temp profile dir
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
