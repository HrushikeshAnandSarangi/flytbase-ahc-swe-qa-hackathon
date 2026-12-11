import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createEmptyIncidentState, foldEvents, type IncidentEvent } from '@cockpit/protocol';
import { BriefingPanel } from './components/BriefingPanel';
import { TelemetryGrid } from './components/TelemetryGrid';
import { stepFreshnessHysteresis } from './freshness';
import { loadOutbox, saveOutbox } from './outbox';
import { JoinPage } from './pages/JoinPage';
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
});
