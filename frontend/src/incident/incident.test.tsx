import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createEmptyIncidentState, foldEvents, type IncidentEvent } from '@cockpit/protocol';
import { BriefingPanel } from './components/BriefingPanel';
import { Feed } from './components/Feed';
import { ParticipantList } from './components/ParticipantList';
import { TelemetryGrid } from './components/TelemetryGrid';
import { stepFreshnessHysteresis } from './freshness';
import { stepStationaryTracker } from './geo';
import { loadOutbox, saveOutbox } from './outbox';
import { JoinPage } from './pages/JoinPage';
import { ReviewPage } from './pages/ReviewPage';
import { StartPage } from './pages/StartPage';
import { encodeQrMatrix } from './qr';
import { incidentApi } from './api';
import { useIncidentStore } from './store';

describe('incident frontend phase 4', () => {
  it('applies worse freshness immediately and requires 2 ticks to improve', () => {
    const live = { state: 'live' as const, ageMs: 100, lagMs: 50, reason: 'ok' };
    const stale = { state: 'stale' as const, ageMs: 6000, lagMs: 50, reason: 'old' };

    const t1 = stepFreshnessHysteresis(undefined, live);
    expect(t1.current.state).toBe('live');

    // Immediate degrade
    const t2 = stepFreshnessHysteresis(t1, stale);
    expect(t2.current.state).toBe('stale');

    // First good tick does NOT flip back yet
    const t3 = stepFreshnessHysteresis(t2, live);
    expect(t3.current.state).toBe('stale');

    // Second consecutive good tick flips to live
    const t4 = stepFreshnessHysteresis(t3, live);
    expect(t4.current.state).toBe('live');
  });

  it('persists outbox and resets in-flight sending items to queued on reload', () => {
    saveOutbox('inc-outbox', [
      { cmdId: 'cmd-1', type: 'message.send', data: { text: 'hi' }, clientTs: 1000, status: 'sending' },
      { cmdId: 'cmd-2', type: 'leave', data: {}, clientTs: 2000, status: 'failed', error: 'forbidden' },
    ]);
    const loaded = loadOutbox('inc-outbox');
    expect(loaded).toHaveLength(2);
    expect(loaded[0].status).toBe('queued');
    expect(loaded[0].cmdId).toBe('cmd-1');
    expect(loaded[1].status).toBe('failed');
  });

  it('enforces single-fire join submission on rapid double-click', async () => {
    const infoSpy = vi.spyOn(incidentApi, 'getJoinInfo').mockResolvedValue({
      title: 'Warehouse fire',
      status: 'active',
      participantCount: 1,
      drones: 1,
    });
    let resolveJoin!: (v: { incidentId: string; participantId: string; participantKey: string }) => void;
    const joinSpy = vi.spyOn(incidentApi, 'joinIncident').mockImplementation(
      () =>
        new Promise((r) => {
          resolveJoin = r;
        }),
    );

    const onJoined = vi.fn();
    render(
      <MemoryRouter>
        <JoinPage joinToken="tok123" onJoined={onJoined} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByTestId('join-title').textContent).toBe('Warehouse fire'));

    fireEvent.change(screen.getByTestId('join-name'), { target: { value: 'Ravi' } });
    const submitBtn = screen.getByTestId('join-submit') as HTMLButtonElement;
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(submitBtn.disabled).toBe(true);

    resolveJoin({ incidentId: 'inc-1', participantId: 'pid_ravi', participantKey: 'pk-1' });
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));

    infoSpy.mockRestore();
    joinSpy.mockRestore();
  });

  it('renders arbitrary dynamic telemetry attributes such as foo_bar without schema changes', () => {
    const now = 1_700_000_000_000;
    render(
      <TelemetryGrid
        deviceId="drone-1"
        nowMs={now}
        devTelemetry={{
          foo_bar: {
            payload: { sensor_reading: 42.125, active: true, nested: { tag: 'gas-leak' } },
            srcTs: now - 100,
            gwTs: now - 50,
            origGwTs: now - 50,
            everReceived: true,
            lastUpdateTs: now - 50,
            firstExpectedAt: now - 5000,
          },
        }}
        freshness={{
          'drone:drone-1:foo_bar': {
            state: 'live',
            ageMs: 50,
            lagMs: 50,
            reason: 'Updating within expected thresholds',
          },
        }}
      />,
    );

    expect(screen.getByTestId('telemetry-group-foo_bar')).toBeInTheDocument();
    expect(screen.getByTestId('telemetry-row-foo_bar.sensor_reading').textContent).toContain('42.125');
    expect(screen.getByTestId('telemetry-row-foo_bar.active').textContent).toContain('✓');
    expect(screen.getByTestId('telemetry-row-foo_bar.nested.tag').textContent).toContain('gas-leak');
  });

  it('builds BriefingPanel deterministically from IncidentState for late joiners', () => {
    const base = 1_700_000_000_000;
    const ev = (seq: number, type: string, data: unknown): IncidentEvent => ({
      seq,
      id: `evt_${seq}`,
      ts: base + seq * 1000,
      type,
      actor: 'pid_1',
      data,
      prev: 'GENESIS',
      hash: `h_${seq}`,
    });
    const state = foldEvents(
      [
        ev(1, 'incident.started', { incidentId: 'inc-b', title: 'Chemical Fire', location: { lat: 18.56, lng: 73.69, label: 'Tank 3' } }),
        ev(2, 'participant.joined', { participantId: 'pid_1', name: 'Asha', org: 'Site Ops', role: 'operator', isOwner: true }),
        ev(3, 'drone.attached', { deviceId: 'drone-1', name: 'Drone 1' }),
        ev(4, 'annotation.created', {
          id: 'ann_1',
          kind: 'no_go',
          label: 'North perimeter',
          note: '',
          geometry: { type: 'area', ring: [{ lat: 1, lng: 1 }, { lat: 1, lng: 2 }, { lat: 2, lng: 2 }] },
          supersedes: null,
          createdBy: 'pid_1',
          createdAt: base + 4000,
          context: null,
        }),
      ],
      createEmptyIncidentState('inc-b'),
    );
    useIncidentStore.setState({ state, participantId: 'pid_1', nowMs: base + 120_000 });
    render(<BriefingPanel />);
    const panel = screen.getByTestId('briefing-panel');
    expect(panel.textContent).toContain('ACTIVE');
    expect(panel.textContent).toContain('Tank 3');
    expect(panel.textContent).toContain('North perimeter');
    expect(panel.textContent).toContain('Drone 1');
    expect(panel.textContent).toContain('Asha');
  });

  it('renders ReviewPage read-only with scrubber, verify badge, and zero write controls', async () => {
    const base = 1_700_000_000_000;
    const ev = (seq: number, type: string, data: unknown): IncidentEvent => ({
      seq,
      id: `evt_${seq}`,
      ts: base + seq * 10_000,
      type,
      actor: 'pid_1',
      data,
      prev: 'GENESIS',
      hash: `h_${seq}`,
    });
    const events: IncidentEvent[] = [
      ev(1, 'incident.started', { incidentId: 'inc-rev', title: 'Bridge Collapse' }),
      ev(2, 'participant.joined', { participantId: 'pid_1', name: 'Asha', org: 'Ops', role: 'operator', isOwner: true }),
      ev(3, 'annotation.created', {
        id: 'ann_old',
        kind: 'no_go',
        label: 'Old Zone',
        note: '',
        geometry: { type: 'point', at: { lat: 18.56, lng: 73.69 } },
        supersedes: null,
        createdBy: 'pid_1',
        createdAt: base + 30_000,
        context: null,
      }),
      ev(4, 'annotation.created', {
        id: 'ann_new',
        kind: 'no_go',
        label: 'New Zone',
        note: '',
        geometry: { type: 'point', at: { lat: 18.561, lng: 73.691 } },
        supersedes: 'ann_old',
        createdBy: 'pid_1',
        createdAt: base + 40_000,
        context: null,
      }),
      ev(5, 'incident.ended', { reason: 'Resolved' }),
    ];

    const revSpy = vi.spyOn(incidentApi, 'getReview').mockResolvedValue({
      meta: {
        id: 'inc-rev',
        title: 'Bridge Collapse',
        status: 'ended',
        startedAt: base + 10_000,
        endedAt: base + 50_000,
        location: null,
      },
      corrupt: false,
      summary: {
        durationMs: 40_000,
        eventCount: 5,
        participantCount: 1,
        droneCount: 0,
        annotationCount: 2,
        messageCount: 0,
        shareCount: 0,
        requestCount: 0,
        alertCount: 0,
      },
      participantsSummary: [
        { id: 'pid_1', name: 'Asha', org: 'Ops', role: 'operator', isOwner: true, presence: 'joined', joinedAt: base + 20_000, leftAt: null },
      ],
    });
    const evSpy = vi.spyOn(incidentApi, 'getReviewEvents').mockResolvedValue({ events, nextAfter: 5 });
    const verSpy = vi.spyOn(incidentApi, 'verifyReview').mockResolvedValue({ ok: true, count: 5 });

    render(
      <MemoryRouter initialEntries={['/review/inc-rev?rk=secret']}>
        <Routes>
          <Route path="/review/:incidentId" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByTestId('review-verify').textContent).toContain('Integrity verified ✓'));
    expect(screen.queryByTestId('chat-input')).toBeNull();
    expect(screen.queryByTestId('tool-point')).toBeNull();
    expect(screen.queryByTestId('end-incident')).toBeNull();

    // Scrub before ann_new -> ann_old is active and ann_new is absent
    fireEvent.change(screen.getByTestId('review-scrubber'), { target: { value: String(base + 35_000) } });
    expect(screen.getByTestId('review-event-3')).toBeInTheDocument();

    revSpy.mockRestore();
    evSpy.mockRestore();
    verSpy.mockRestore();
  });

  it('generates valid QR matrices and renders start-qr-code on StartPage', async () => {
    const url = 'http://localhost:4010/i/0q4yEgn3Q7wfOwt33XQkRA';
    const m = encodeQrMatrix(url);
    expect(m.length).toBeGreaterThanOrEqual(29);
    expect(m[0].length).toBe(m.length);
    // 7x7 finder corners are dark on outer border & 3x3 center
    expect(m[0][0]).toBe(true);
    expect(m[3][3]).toBe(true);
    expect(m[1][1]).toBe(false);
    expect(m[0][m.length - 1]).toBe(true);
    expect(m[m.length - 1][0]).toBe(true);

    const devSpy = vi.spyOn(incidentApi, 'getDevices').mockResolvedValue({ orgId: 'flytbase', devices: [] });
    const createSpy = vi.spyOn(incidentApi, 'createIncident').mockResolvedValue({
      incidentId: 'inc-qr',
      joinToken: '0q4yEgn3Q7wfOwt33XQkRA',
      joinUrlPath: '/i/0q4yEgn3Q7wfOwt33XQkRA',
      reviewKey: 'rk-qr',
      reviewUrlPath: '/review/inc-qr?rk=rk-qr',
      participantId: 'pid_owner',
      participantKey: 'pk-owner',
    });

    render(
      <MemoryRouter>
        <StartPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByTestId('start-title'), { target: { value: 'Tank Fire' } });
    fireEvent.change(screen.getByTestId('start-name'), { target: { value: 'Asha' } });
    fireEvent.click(screen.getByTestId('start-submit'));

    const qrEl = await screen.findByTestId('start-qr-code');
    expect(qrEl.tagName.toLowerCase()).toBe('svg');

    devSpy.mockRestore();
    createSpy.mockRestore();
  });

  it('tracks stationary duration (<5m keeps sinceTs) and shows STATIONARY chip + Feed alert after 10m', () => {
    const t0 = 1_700_000_000_000;
    const s1 = stepStationaryTracker(undefined, { lat: 18.5613, lng: 73.6944 }, t0);
    // Tiny GPS jitter (~1 m) preserves stationary start time
    const s2 = stepStationaryTracker(s1, { lat: 18.561308, lng: 73.694405 }, t0 + 120_000);
    expect(s2.sinceTs).toBe(t0);
    // Significant move (~50 m) resets sinceTs
    const s3 = stepStationaryTracker(s2, { lat: 18.5618, lng: 73.6944 }, t0 + 180_000);
    expect(s3.sinceTs).toBe(t0 + 180_000);

    const base = t0;
    const ev = (seq: number, type: string, data: unknown): IncidentEvent => ({
      seq,
      id: `evt_${seq}`,
      ts: base + seq * 1000,
      type,
      actor: 'pid_2',
      data,
      prev: 'GENESIS',
      hash: `h_${seq}`,
    });
    const state = foldEvents(
      [
        ev(1, 'incident.started', { incidentId: 'inc-stat', title: 'Park Search' }),
        ev(2, 'participant.joined', { participantId: 'pid_2', name: 'Ravi', org: 'Rescue', role: 'field', isOwner: false }),
      ],
      createEmptyIncidentState('inc-stat'),
    );

    useIncidentStore.setState({
      state,
      participantId: 'pid_1',
      nowMs: t0 + 12 * 60_000,
      participantStationary: {
        pid_2: { anchor: { lat: 18.5613, lng: 73.6944 }, sinceTs: t0 },
      },
      freshness: {
        'participant:pid_2': { state: 'live', ageMs: 2000, lagMs: 50, reason: 'Updating normally' },
      },
    });

    render(
      <>
        <ParticipantList />
        <Feed />
      </>,
    );

    expect(screen.getByTestId('participant-stationary-pid_2').textContent).toBe('STATIONARY 12m');
    expect(screen.getByText(/Ravi has been stationary for 12m/i)).toBeInTheDocument();
  });
});
