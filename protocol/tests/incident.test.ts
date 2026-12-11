import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  eventHashPayload,
  foldEvents,
  initialIncidentState,
  reduceEvent,
  type IncidentEvent,
  type IncidentStartedData,
} from '../src/index';

function makeEvent<T extends string, P>(
  seq: number,
  type: T,
  data: P,
  actor: string | null = 'pid_owner',
  ts = 1_700_000_000_000 + seq * 1000,
): IncidentEvent<T, P> {
  return {
    seq,
    id: `evt_${seq}`,
    ts,
    type,
    actor,
    data,
    prev: seq === 1 ? 'GENESIS' : `hash_${seq - 1}`,
    hash: `hash_${seq}`,
  };
}

describe('protocol incident reducer & hash', () => {
  it('folds a full scripted incident lifecycle immutably', () => {
    const events: IncidentEvent[] = [
      makeEvent(1, 'incident.started', {
        incidentId: 'inc-1',
        title: 'Warehouse fire',
        location: { lat: 18.56, lng: 73.69, label: 'Tank 3' },
      }),
      makeEvent(2, 'participant.joined', {
        participantId: 'pid_owner',
        name: 'Asha',
        org: 'Site Ops',
        role: 'operator',
        isOwner: true,
      }),
      makeEvent(3, 'participant.joined', {
        participantId: 'pid_ravi',
        name: 'Ravi',
        org: 'Fire Dept',
        role: 'field',
        isOwner: false,
      }),
      makeEvent(4, 'drone.attached', { deviceId: 'drone-1', name: 'Drone 1' }),
      makeEvent(5, 'drone.position', {
        deviceId: 'drone-1',
        lat: 18.561,
        lng: 73.691,
        heightM: 30,
        srcTs: 1_700_000_004_900,
      }),
      makeEvent(6, 'drone.status', {
        deviceId: 'drone-1',
        flightStatus: 'in_flight',
        inAir: true,
        armed: true,
      }),
      makeEvent(7, 'drone.battery', { deviceId: 'drone-1', percent: 85 }),
      makeEvent(8, 'drone.alert', {
        deviceId: 'drone-1',
        level: 'warning',
        code: 'LOW_BATTERY',
        message: 'Battery at 20%',
        srcTs: 1_700_000_007_500,
      }),
      makeEvent(9, 'drone.freshness', {
        deviceId: 'drone-1',
        subject: 'telemetry',
        from: 'live',
        to: 'stale',
        reason: 'no update for 5000ms',
      }),
      makeEvent(10, 'source.status', { source: 'simulator', state: 'disconnected' }),
      makeEvent(11, 'incident.location_set', { lat: 18.562, lng: 73.692, label: 'North gate' }),
      makeEvent(12, 'participant.location', {
        participantId: 'pid_ravi',
        lat: 18.5605,
        lng: 73.6905,
        accuracy: 6,
        heading: 90,
      }),
      makeEvent(13, 'participant.connection', { participantId: 'pid_ravi', state: 'disconnected' }),
      makeEvent(14, 'share.created', {
        id: 'shr_1',
        kind: 'photo',
        mediaId: 'med_1',
        caption: 'Venting cylinder',
        by: 'pid_ravi',
        at: 1_700_000_014_000,
        context: { at: { lat: 18.5605, lng: 73.6905 }, capturedAt: 1_700_000_014_000 },
      }),
      makeEvent(15, 'request.created', {
        id: 'req_1',
        from: 'pid_ravi',
        text: 'Check behind building C',
        intent: 'look',
        target: { at: { lat: 18.5612, lng: 73.6912 }, capturedAt: 1_700_000_015_000 },
        status: 'open',
        droneId: null,
        createdAt: 1_700_000_015_000,
        updatedAt: 1_700_000_015_000,
        updatedBy: null,
      }),
      makeEvent(16, 'request.updated', { id: 'req_1', status: 'acknowledged', droneId: 'drone-1' }),
      makeEvent(17, 'owner.transferred', { from: 'pid_owner', to: 'pid_ravi' }),
      makeEvent(18, 'participant.left', { participantId: 'pid_ravi', reason: 'left' }),
      makeEvent(19, 'drone.detached', { deviceId: 'drone-1' }),
      makeEvent(20, 'incident.ended', { reason: 'fire out' }),
    ];

    const s0 = initialIncidentState(events[0] as IncidentEvent<'incident.started', IncidentStartedData>);
    const final = foldEvents(events.slice(1), s0);

    expect(s0.meta.title).toBe('Warehouse fire');
    expect(s0.lastSeq).toBe(1);
    expect(final.meta.id).toBe('inc-1');
    expect(final.meta.status).toBe('ended');
    expect(final.meta.endedAt).toBe(1_700_000_020_000);
    expect(final.meta.location?.label).toBe('North gate');
    expect(final.participants.pid_owner.isOwner).toBe(false);
    expect(final.participants.pid_ravi.isOwner).toBe(true);
    expect(final.participants.pid_ravi.presence).toBe('left');
    expect(final.participants.pid_ravi.connection).toBe('disconnected');
    expect(final.participants.pid_ravi.location?.lat).toBe(18.5605);
    expect(final.drones['drone-1'].detachedAt).toBe(1_700_000_019_000);
    expect(final.drones['drone-1'].last?.flightStatus).toBe('in_flight');
    expect(final.drones['drone-1'].last?.batteryPct).toBe(85);
    expect(final.drones['drone-1'].last?.freshness?.telemetry).toBe('stale');
    expect(final.alerts).toHaveLength(1);
    expect(final.simulatorStatus).toBe('disconnected');
    expect(final.shares.shr_1.caption).toBe('Venting cylinder');
    expect(final.requests.req_1.status).toBe('acknowledged');
    expect(final.requests.req_1.droneId).toBe('drone-1');
    expect(final.lastSeq).toBe(20);
  });

  it('ignores unknown event types without throwing and advances seq/ts', () => {
    const start = initialIncidentState(makeEvent(1, 'incident.started', { title: 'Test' }), 'inc-u');
    const next = reduceEvent(start, makeEvent(2, 'future.custom_event', { hello: 'world' }));
    expect(next.lastSeq).toBe(2);
    expect(next.lastEventTs).toBe(1_700_000_002_000);
    expect(next.meta.title).toBe('Test');
  });

  it('handles annotation creation, update with supersedes, creation with supersedes, and removal', () => {
    const base = foldEvents([
      makeEvent(1, 'incident.started', { incidentId: 'inc-a', title: 'Ann Test' }),
      makeEvent(2, 'annotation.created', {
        id: 'ann_1',
        kind: 'no_go',
        label: 'Zone A',
        note: 'Initial perimeter',
        geometry: { type: 'area', ring: [{ lat: 1, lng: 1 }, { lat: 1, lng: 2 }, { lat: 2, lng: 2 }] },
        supersedes: null,
        createdBy: 'pid_1',
        createdAt: 1_700_000_002_000,
        context: null,
      }),
    ]);

    const replacedByUpdate = reduceEvent(
      base,
      makeEvent(3, 'annotation.updated', {
        id: 'ann_2',
        patch: { label: 'Zone A v2' },
        supersedes: 'ann_1',
      }),
    );
    // ann_2 didn't exist yet for annotation.updated, ann_1 remains active unless target exists
    expect(replacedByUpdate.annotations.ann_1.status).toBe('active');

    const withSecond = reduceEvent(
      base,
      makeEvent(3, 'annotation.created', {
        id: 'ann_2',
        kind: 'no_go',
        label: 'Zone A expanded',
        note: 'Bigger boundary',
        geometry: { type: 'area', ring: [{ lat: 0, lng: 0 }, { lat: 0, lng: 3 }, { lat: 3, lng: 3 }] },
        supersedes: 'ann_1',
        createdBy: 'pid_1',
        createdAt: 1_700_000_003_000,
        context: null,
      }),
    );
    expect(withSecond.annotations.ann_1.status).toBe('superseded');
    expect(withSecond.annotations.ann_1.supersededBy).toBe('ann_2');
    expect(withSecond.annotations.ann_2.status).toBe('active');

    const viaUpdate = reduceEvent(
      withSecond,
      makeEvent(4, 'annotation.updated', {
        id: 'ann_2',
        patch: { label: 'Zone A v3' },
        supersedes: 'ann_1',
      }),
    );
    expect(viaUpdate.annotations.ann_2.version).toBe(2);
    expect(viaUpdate.annotations.ann_2.label).toBe('Zone A v3');

    const removed = reduceEvent(viaUpdate, makeEvent(5, 'annotation.removed', { id: 'ann_2' }));
    expect(removed.annotations.ann_2.status).toBe('removed');
  });

  it('is idempotent for duplicate or lower seq values', () => {
    const s1 = initialIncidentState(makeEvent(1, 'incident.started', { title: 'Idem' }), 'inc-i');
    const s2 = reduceEvent(s1, makeEvent(2, 'participant.joined', {
      participantId: 'p1',
      name: 'Sam',
      org: 'EMS',
      role: 'field',
      isOwner: false,
    }));
    const dup = reduceEvent(s2, makeEvent(2, 'participant.joined', {
      participantId: 'p1',
      name: 'Changed',
      org: 'Other',
      role: 'remote',
      isOwner: true,
    }));
    expect(dup).toBe(s2);
    expect(dup.participants.p1.name).toBe('Sam');
    expect(reduceEvent(s2, makeEvent(1, 'incident.ended', {}))).toBe(s2);
  });

  it('keeps message receipts idempotent when delivered/seen/acked twice', () => {
    const s = foldEvents([
      makeEvent(1, 'incident.started', { incidentId: 'inc-m', title: 'Msg' }),
      makeEvent(2, 'message.sent', {
        id: 'msg_1',
        scope: 'all',
        recipients: [],
        audience: ['p1', 'p2'],
        from: 'p1',
        text: 'Pull back',
        priority: 'urgent',
        sentAt: 1_700_000_002_000,
        context: null,
      }),
      makeEvent(3, 'message.delivered', { messageId: 'msg_1', participantId: 'p2' }),
    ]);

    const firstReceipts = s.messages.msg_1.receipts;
    const sDupDelivered = reduceEvent(
      s,
      makeEvent(4, 'message.delivered', { messageId: 'msg_1', participantId: 'p2' }),
    );
    expect(sDupDelivered.messages.msg_1.receipts).toBe(firstReceipts);
    expect(sDupDelivered.messages.msg_1.receipts.p2.deliveredAt).toBe(1_700_000_003_000);

    const sAck = reduceEvent(sDupDelivered, makeEvent(5, 'message.acked', { messageId: 'msg_1', participantId: 'p2' }));
    expect(sAck.messages.msg_1.receipts.p2.ackedAt).toBe(1_700_000_005_000);
  });

  it('produces canonical JSON stable across key order and sensitive to value changes', () => {
    const a = canonicalJson({ z: 1, a: { d: 4, b: [3, { y: 2, x: 1 }] }, undef: undefined });
    const b = canonicalJson({ a: { b: [3, { x: 1, y: 2 }], d: 4 }, z: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"b":[3,{"x":1,"y":2}],"d":4},"z":1}');

    const e1 = makeEvent(1, 'incident.started', { title: 'Fire', b: 2, a: 1 });
    const e2 = makeEvent(1, 'incident.started', { a: 1, b: 2, title: 'Fire' });
    const e3 = makeEvent(1, 'incident.started', { a: 1, b: 3, title: 'Fire' });
    expect(eventHashPayload(e1)).toBe(eventHashPayload(e2));
    expect(eventHashPayload(e1)).not.toBe(eventHashPayload(e3));
  });
});
