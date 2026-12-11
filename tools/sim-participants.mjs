#!/usr/bin/env node
/**
 * Simulates N participants joining an active incident over real REST + /incident socket.
 * Usage:
 *   node tools/sim-participants.mjs --join http://localhost:4010/i/<token> --count 8 --route patrol --duration 60
 */
import { io } from 'socket.io-client';

function parseArgs(argv) {
  const args = { join: '', api: 'http://localhost:4000', count: 4, route: 'patrol', duration: 30 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--join' && v) { args.join = v; i++; }
    else if (k === '--api' && v) { args.api = v; i++; }
    else if (k === '--count' && v) { args.count = Math.max(1, Number(v) || 4); i++; }
    else if (k === '--route' && v) { args.route = v; i++; }
    else if (k === '--duration' && v) { args.duration = Math.max(5, Number(v) || 30); i++; }
  }
  return args;
}

function extractToken(joinArg) {
  const m = joinArg.match(/\/i\/([^/?#]+)/);
  return m ? m[1] : joinArg;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORGS = ['Fire Dept', 'Police', 'EMS', 'Site security', 'Utility'];
const ROLES = ['field', 'field', 'field', 'remote', 'operator'];

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.join) {
    console.error('Missing --join <joinUrlOrToken>');
    process.exit(1);
  }
  const joinToken = extractToken(opts.join);
  const baseApi = opts.api.replace(/\/$/, '');
  const clients = [];

  for (let i = 0; i < opts.count; i++) {
    const name = `SimResponder-${i + 1}`;
    const org = ORGS[i % ORGS.length];
    const role = ROLES[i % ROLES.length];
    const clientJoinId = `sim-p-${joinToken}-${i + 1}`;

    const res = await fetch(`${baseApi}/api/join/${encodeURIComponent(joinToken)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, org, role, clientJoinId }),
    });
    if (!res.ok) {
      throw new Error(`Join failed for ${name}: ${res.status} ${await res.text()}`);
    }
    const creds = await res.json();
    const socket = io(`${baseApi}/incident`, {
      auth: { joinToken, participantKey: creds.participantKey },
      transports: ['websocket'],
      reconnection: true,
    });

    await new Promise((resolve, reject) => {
      socket.once('snapshot', resolve);
      socket.once('connect_error', reject);
    });

    const rng = mulberry32(100 + i);
    const originLat = 18.5613 + (rng() - 0.5) * 0.001;
    const originLng = 73.6944 + (rng() - 0.5) * 0.001;
    let step = 0;

    const hbTimer = setInterval(() => {
      if (socket.connected) socket.emit('hb', { t: Date.now() });
    }, 5000);

    const locTimer = setInterval(() => {
      if (!socket.connected) return;
      step += 1;
      const angle = (step * 0.25 + i) % (Math.PI * 2);
      const lat = opts.route === 'patrol' ? originLat + Math.sin(angle) * 0.0004 : originLat + step * 0.00003;
      const lng = opts.route === 'patrol' ? originLng + Math.cos(angle) * 0.0004 : originLng;
      socket.emit('cmd', {
        cmdId: `loc-${creds.participantId}-${step}`,
        type: 'location.update',
        data: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), accuracy: 5, heading: Math.round((angle * 180) / Math.PI) },
        clientTs: Date.now(),
      });
    }, 2500);

    clients.push({ name, socket, hbTimer, locTimer });
  }

  console.log(`[sim-participants] ${clients.length} participants active for ${opts.duration}s`);

  await new Promise((r) => setTimeout(r, opts.duration * 1000));
  for (const c of clients) {
    clearInterval(c.hbTimer);
    clearInterval(c.locTimer);
    c.socket.close();
  }
  console.log('[sim-participants] done');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
