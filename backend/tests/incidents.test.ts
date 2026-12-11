import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import {
  topic,
  type IncidentCommand,
  type IncidentCommandAck,
  type IncidentEvent,
  type IncidentSocketSnapshot,
  type IncidentTelemetryEnvelope,
} from '@cockpit/protocol';
import { createApp } from '../src/app';
import { FLAG_NAMES, flag } from '../src/incidents/flags';

const SIM_SECRET = 'sim-secret';
let tmpDir = '';
let app: ReturnType<typeof createApp>;
let baseUrl = '';

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lir-backend-test-'));
  app = createApp({
    simSharedSecret: SIM_SECRET,
    simUrl: 'http://127.0.0.1:1',
    corsOrigin: ['*'],
    orgId: 'flytbase',
    videoApiUrl: 'http://127.0.0.1:1',
    videoRtspInternal: 'rtsp://localhost:8554',
    videoWhepPublicUrl: 'http://localhost:8889',
    videoSampleFiles: ['/samples/sample-1.mp4'],
    dataDir: tmpDir,
    debugEndpoints: true,
    metrics: true,
  });
  // Stub sim.devices() so attach/create can validate drone-1 & drone-2 without running simulator
  app.sim.devices = async () => [
    { id: 'drone-1', type: 'drone', name: 'Drone 1', dockId: 'dock-1' },
    { id: 'drone-2', type: 'drone', name: 'Drone 2', dockId: 'dock-2' },
    { id: 'dock-1', type: 'dock', name: 'Dock 1', droneId: 'drone-1' },
  ];
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  const addr = app.httpServer.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterAll(() => {
  app.io.close();
  app.httpServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function connectNs(ns: string, auth: Record<string, unknown>): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioc(`${baseUrl}${ns}`, { auth, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

function connectIncident(joinToken: string, participantKey: string): Promise<{ socket: Socket; snapshot: IncidentSocketSnapshot }> {
  return new Promise((resolve, reject) => {
    const s = ioc(`${baseUrl}/incident`, {
      auth: { joinToken, participantKey },
      transports: ['websocket'],
      reconnection: false,
    });
    let snap: IncidentSocketSnapshot | null = null;
    s.once('snapshot', (data: IncidentSocketSnapshot) => {
      snap = data;
      if (s.connected) resolve({ socket: s, snapshot: snap });
    });
    s.on('connect', () => {
      if (snap) resolve({ socket: s, snapshot: snap });
    });
    s.on('connect_error', (e) => reject(e));
  });
}

function emitCmd(socket: Socket, cmd: IncidentCommand): Promise<IncidentCommandAck> {
  return new Promise((resolve) => {
    socket.emit('cmd', cmd, (ack: IncidentCommandAck) => resolve(ack));
  });
}

async function createTestIncident(title = 'Test Incident', droneIds: string[] = ['drone-1']) {
  const res = await request(app.app).post('/api/incidents').send({
    title,
    ownerName: 'Asha',
    ownerOrg: 'Site Ops',
    ownerRole: 'operator',
    droneIds,
    clientStartId: `start_${Date.now()}_${Math.random()}`,
  });
  expect(res.status).toBe(201);
  expect(res.headers['x-request-id']).toBeTruthy();
  return res.body as {
    incidentId: string;
    joinToken: string;
    reviewKey: string;
    participantId: string;
    participantKey: string;
  };
}

describe('incidents backend integration', () => {
  it('1. creates incident and deduplicates repeated join with same clientJoinId', async () => {
    const inc = await createTestIncident('Warehouse fire');
    const info = await request(app.app).get(`/api/join/${inc.joinToken}`);
    expect(info.status).toBe(200);
    expect(info.body.title).toBe('Warehouse fire');
    expect(info.body.drones).toBe(1);

    const j1 = await request(app.app).post(`/api/join/${inc.joinToken}`).send({
      name: 'Ravi',
      org: 'Fire Dept',
      role: 'field',
      clientJoinId: 'join-ravi-1',
    });
    const j2 = await request(app.app).post(`/api/join/${inc.joinToken}`).send({
      name: 'Ravi',
      org: 'Fire Dept',
      role: 'field',
      clientJoinId: 'join-ravi-1',
    });
    expect(j1.status).toBe(201);
    expect(j2.status).toBe(200);
    expect(j2.body.participantId).toBe(j1.body.participantId);

    const snap = await request(app.app)
      .get(`/api/incidents/${inc.incidentId}/snapshot`)
      .set('x-participant-key', inc.participantKey);
    expect(snap.status).toBe(200);
    expect(Object.keys(snap.body.state.participants)).toHaveLength(2);
  });

  it('2. returns 404 for unknown token, rejects wrong participantKey, and 410 after end', async () => {
    expect((await request(app.app).get('/api/join/nonexistent-token-123')).status).toBe(404);

    const inc = await createTestIncident('Auth Check');
    await expect(connectNs('/incident', { joinToken: inc.joinToken, participantKey: 'wrong-key' })).rejects.toThrow(
      'unauthorized',
    );

    const { socket } = await connectIncident(inc.joinToken, inc.participantKey);
    const endedPromise = new Promise<{ endedAt: number }>((r) => socket.once('ended', r));
    const ack = await emitCmd(socket, { cmdId: 'end-1', type: 'incident.end', data: { reason: 'done' } });
    expect(ack.ok).toBe(true);
    await endedPromise;
    socket.close();

    expect((await request(app.app).get(`/api/join/${inc.joinToken}`)).status).toBe(410);
    expect(
      (await request(app.app).post(`/api/join/${inc.joinToken}`).send({ name: 'X', org: '', role: 'field', clientJoinId: 'c1' }))
        .status,
    ).toBe(410);
  });

  it('3. replays exact missed events once on resume', async () => {
    const inc = await createTestIncident('Resume Test');
    const c1 = await connectIncident(inc.joinToken, inc.participantKey);
    const initialSeq = c1.snapshot.lastSeq;

    await emitCmd(c1.socket, {
      cmdId: 'ann-r1',
      type: 'annotation.create',
      data: { kind: 'hazard', label: 'Valve', note: '', geometry: { type: 'point', at: { lat: 18.5, lng: 73.6 } } },
    });
    await emitCmd(c1.socket, {
      cmdId: 'msg-r1',
      type: 'message.send',
      data: { scope: 'all', text: 'Check valve', priority: 'normal' },
    });

    const replayed: IncidentEvent[] = [];
    const listener = (ev: IncidentEvent) => replayed.push(ev);
    c1.socket.on('event', listener);
    c1.socket.emit('resume', { lastSeq: initialSeq });
    await new Promise((r) => setTimeout(r, 80));
    c1.socket.off('event', listener);

    expect(replayed.map((e) => e.seq)).toEqual([initialSeq + 1, initialSeq + 2]);
    c1.socket.close();
  });

  it('4 & 5. scopes telemetry to attached drones only, forwards unknown attributes, preserves retained origGwTs', async () => {
    const sim = await connectNs('/sim', { secret: SIM_SECRET });
    const inc1 = await createTestIncident('Scope 1', ['drone-1']);
    const inc2 = await createTestIncident('Scope 2', ['drone-2']);

    const c1 = await connectIncident(inc1.joinToken, inc1.participantKey);
    const c2 = await connectIncident(inc2.joinToken, inc2.participantKey);

    const c1Envs: IncidentTelemetryEnvelope[] = [];
    const c2Envs: IncidentTelemetryEnvelope[] = [];
    c1.socket.on('telemetry', (e: IncidentTelemetryEnvelope) => c1Envs.push(e));
    c2.socket.on('telemetry', (e: IncidentTelemetryEnvelope) => c2Envs.push(e));

    sim.emit('publish', { topic: topic('flytbase', 'drone-1', 'battery'), payload: { percent: 88 } });
    // Custom unknown attribute must flow through (FR-3.3)
    sim.emit('publish', {
      topic: 'flytbase/drone-1/telemetry/thermal_hotspot',
      payload: { temp_c: 412, timestamp: Date.now() - 200 },
    });
    // Unattached dock must never be forwarded
    sim.emit('publish', { topic: topic('flytbase', 'dock-1', 'dock'), payload: { status: 'open' } });
    await new Promise((r) => setTimeout(r, 80));

    expect(c1Envs.some((e) => e.deviceId === 'drone-1' && e.attribute === 'battery' && !e.retained)).toBe(true);
    expect(c1Envs.some((e) => e.deviceId === 'drone-1' && e.attribute === 'thermal_hotspot')).toBe(true);
    expect(c1Envs.some((e) => e.deviceId === 'dock-1')).toBe(false);
    expect(c2Envs.some((e) => e.deviceId === 'drone-1')).toBe(false);

    const firstLive = c1Envs.find((e) => e.deviceId === 'drone-1' && e.attribute === 'battery')!;

    // Reconnect a second socket to inc1 later -> receives retained replay with origGwTs
    await new Promise((r) => setTimeout(r, 40));
    const lateEnvs: IncidentTelemetryEnvelope[] = [];
    const c1Late = await new Promise<Socket>((resolve, reject) => {
      const s = ioc(`${baseUrl}/incident`, {
        auth: { joinToken: inc1.joinToken, participantKey: inc1.participantKey },
        transports: ['websocket'],
        reconnection: false,
      });
      s.on('telemetry', (e: IncidentTelemetryEnvelope) => lateEnvs.push(e));
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
    await new Promise((r) => setTimeout(r, 80));
    const replayedBat = lateEnvs.find((e) => e.deviceId === 'drone-1' && e.attribute === 'battery');
    expect(replayedBat?.retained).toBe(true);
    expect(replayedBat?.origGwTs).toBe(firstLive.origGwTs);

    // Detach drone-1 -> telemetry stops
    await emitCmd(c1.socket, { cmdId: 'det-1', type: 'drone.detach', data: { deviceId: 'drone-1' } });
    c1Envs.length = 0;
    sim.emit('publish', { topic: topic('flytbase', 'drone-1', 'battery'), payload: { percent: 87 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(c1Envs).toHaveLength(0);

    sim.close();
    c1.socket.close();
    c1Late.close();
    c2.socket.close();
  });

  it('6 & 7. enforces end/verify/tamper detection and rebuilds identical state after restart', async () => {
    const inc = await createTestIncident('Persistence & Verify', ['drone-1']);
    const j = await request(app.app).post(`/api/join/${inc.joinToken}`).send({
      name: 'Sam',
      org: 'Police',
      role: 'remote',
      clientJoinId: 'join-sam',
    });
    const { socket } = await connectIncident(inc.joinToken, j.body.participantKey);
    await emitCmd(socket, {
      cmdId: 'ann-p1',
      type: 'annotation.create',
      data: { kind: 'poi', label: 'Gate', note: 'Main gate', geometry: { type: 'point', at: { lat: 18.5, lng: 73.7 } } },
    });
    socket.close();

    // Simulate backend restart by reloading service from disk
    const preRestartSnap = app.incidentService.getIncident(inc.incidentId)!.state;
    app.incidentService.reloadFromDisk();
    app.gateway.reloadFromService();
    const postRestartSnap = app.incidentService.getIncident(inc.incidentId)!.state;
    expect(postRestartSnap.lastSeq).toBe(preRestartSnap.lastSeq);
    expect(Object.keys(postRestartSnap.annotations)).toEqual(Object.keys(preRestartSnap.annotations));

    // Existing participantKey still works after restart!
    const ownerConn = await connectIncident(inc.joinToken, inc.participantKey);
    const endAck = await emitCmd(ownerConn.socket, { cmdId: 'end-p', type: 'incident.end', data: {} });
    expect(endAck.ok).toBe(true);
    // Any command after end returns incident_ended (and REST snapshot returns 410)
    const afterEndCmd = await app.incidentService.executeCommand(inc.incidentId, inc.participantId, {
      cmdId: 'after-end',
      type: 'message.send',
      data: { scope: 'all', text: 'Too late', priority: 'normal' },
    });
    expect(afterEndCmd.ok).toBe(false);
    expect(afterEndCmd.error).toBe('incident_ended');
    ownerConn.socket.close();

    // Review + verify passes
    const rev = await request(app.app).get(`/api/review/${inc.incidentId}?rk=${inc.reviewKey}`);
    expect(rev.status).toBe(200);
    expect(rev.body.summary.annotationCount).toBe(1);

    const verOk = await request(app.app).get(`/api/review/${inc.incidentId}/verify?rk=${inc.reviewKey}`);
    expect(verOk.status).toBe(200);
    expect(verOk.body.ok).toBe(true);

    // Tamper with a line on disk -> verify fails
    const ep = app.incidentService.logStore.eventsPath(inc.incidentId);
    try {
      fs.chmodSync(ep, 0o644);
    } catch {
      // ignore
    }
    const lines = fs.readFileSync(ep, 'utf8').trim().split('\n');
    const tampered = JSON.parse(lines[1]);
    tampered.data.name = 'EvilTamper';
    lines[1] = JSON.stringify(tampered);
    fs.writeFileSync(ep, lines.join('\n') + '\n', 'utf8');

    const verBad = await request(app.app).get(`/api/review/${inc.incidentId}/verify?rk=${inc.reviewKey}`);
    expect(verBad.status).toBe(200);
    expect(verBad.body.ok).toBe(false);
    expect(verBad.body.brokenAtSeq).toBe(2);
  });

  it('8 & 10. computes message audience, updates receipts, and enforces cmdId idempotency', async () => {
    const inc = await createTestIncident('Comms & Idem');
    const j = await request(app.app).post(`/api/join/${inc.joinToken}`).send({
      name: 'Lin',
      org: 'EMS',
      role: 'field',
      clientJoinId: 'join-lin',
    });
    const owner = await connectIncident(inc.joinToken, inc.participantKey);
    const lin = await connectIncident(inc.joinToken, j.body.participantKey);

    const cmd: IncidentCommand = {
      cmdId: 'msg-idem-1',
      type: 'message.send',
      data: { scope: 'all', text: 'Evacuate east wing', priority: 'urgent' },
    };
    const a1 = await emitCmd(owner.socket, cmd);
    const a2 = await emitCmd(owner.socket, cmd);
    expect(a1.ok).toBe(true);
    expect(a2).toEqual(a1);

    const msgId = (a1.result as { id: string }).id;
    await emitCmd(lin.socket, { cmdId: 'del-1', type: 'message.delivered', data: { messageId: msgId } });
    await emitCmd(lin.socket, { cmdId: 'seen-1', type: 'message.seen', data: { messageId: msgId } });
    await emitCmd(lin.socket, { cmdId: 'ack-1', type: 'message.ack', data: { messageId: msgId } });

    const snap = await request(app.app)
      .get(`/api/incidents/${inc.incidentId}/snapshot`)
      .set('x-participant-key', inc.participantKey);
    const msg = snap.body.state.messages[msgId];
    expect(msg.audience).toContain(inc.participantId);
    expect(msg.audience).toContain(j.body.participantId);
    expect(msg.receipts[j.body.participantId].deliveredAt).toBeTypeOf('number');
    expect(msg.receipts[j.body.participantId].seenAt).toBeTypeOf('number');
    expect(msg.receipts[j.body.participantId].ackedAt).toBeTypeOf('number');
    expect(Object.keys(snap.body.state.messages)).toHaveLength(1);

    owner.socket.close();
    lin.socket.close();
  });

  it('9. downsamples drone.position & participant.location and flags absurd jumps', async () => {
    const sim = await connectNs('/sim', { secret: SIM_SECRET });
    const inc = await createTestIncident('Downsample', ['drone-1']);
    const owner = await connectIncident(inc.joinToken, inc.participantKey);

    // Send two drone positions 50ms apart (only 1st should log)
    sim.emit('publish', {
      topic: topic('flytbase', 'drone-1', 'global_position'),
      payload: {
        position: { latitude: 18.56, longitude: 73.69, height: 10, elevation: 560, gps_satellites: 18 },
        speed: { horizontal: 0, vertical: 0 },
        home_position: { latitude: 18.56, longitude: 73.69, distance: 0 },
        timestamp: Date.now(),
      },
    });
    sim.emit('publish', {
      topic: topic('flytbase', 'drone-1', 'global_position'),
      payload: {
        position: { latitude: 18.56001, longitude: 73.69001, height: 10, elevation: 560, gps_satellites: 18 },
        speed: { horizontal: 1, vertical: 0 },
        home_position: { latitude: 18.56, longitude: 73.69, distance: 1 },
        timestamp: Date.now(),
      },
    });

    // Participant location: initial fix + absurd 50km jump 1.1s later -> flagged jump:true
    await emitCmd(owner.socket, {
      cmdId: 'loc-1',
      type: 'location.update',
      data: { lat: 18.56, lng: 73.69, accuracy: 5 },
    });
    await new Promise((r) => setTimeout(r, 1100));
    const jumpAck = await emitCmd(owner.socket, {
      cmdId: 'loc-2',
      type: 'location.update',
      data: { lat: 19.0, lng: 74.0, accuracy: 5 },
    });
    expect(jumpAck.ok).toBe(true);
    expect((jumpAck.result as { clamped?: boolean }).clamped).toBe(true);

    const events = app.incidentService.getIncident(inc.incidentId)!.events;
    expect(events.filter((e) => e.type === 'drone.position')).toHaveLength(1);
    const jumpEv = events.find((e) => e.type === 'participant.location' && (e.data as { jump?: boolean }).jump === true);
    expect(jumpEv).toBeDefined();

    sim.close();
    owner.socket.close();
  });

  it('11. exposes default-false flags and validates media uploads', async () => {
    expect(FLAG_NAMES.length).toBeGreaterThanOrEqual(7);
    for (const name of FLAG_NAMES) {
      expect(flag(name)).toBe(false);
    }
    expect(flag('nonexistent')).toBe(false);
    const fl = await request(app.app).get('/api/flags');
    expect(fl.status).toBe(200);
    for (const name of FLAG_NAMES) {
      expect(fl.body.flags[name]).toBe(false);
    }

    const inc = await createTestIncident('Media Test');
    // Invalid magic bytes rejected with 400
    const badMedia = await request(app.app)
      .post(`/api/incidents/${inc.incidentId}/media`)
      .set('x-participant-key', inc.participantKey)
      .set('content-type', 'image/png')
      .send(Buffer.from('not a png'));
    expect(badMedia.status).toBe(400);

    // Valid PNG magic bytes accepted
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const okMedia = await request(app.app)
      .post(`/api/incidents/${inc.incidentId}/media`)
      .set('x-participant-key', inc.participantKey)
      .set('content-type', 'image/png')
      .send(pngBuf);
    expect(okMedia.status).toBe(201);
    const mediaId = okMedia.body.mediaId as string;

    const fetched = await request(app.app).get(`/api/incidents/${inc.incidentId}/media/${mediaId}?pk=${inc.participantKey}`);
    expect(fetched.status).toBe(200);
    expect(fetched.headers['content-type']).toContain('image/png');
  });
});
