import { formatDurationHms, formatShortTime } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { FreshnessBadge } from './FreshnessBadge';

interface BriefingPanelProps {
  onDismiss?: () => void;
}

export function BriefingPanel({ onDismiss }: BriefingPanelProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const freshness = useIncidentStore((s) => s.freshness);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const panTo = useIncidentStore((s) => s.panTo);
  const selectDrone = useIncidentStore((s) => s.selectDrone);
  const sendCommand = useIncidentStore((s) => s.sendCommand);

  if (!state) return null;

  const activeParticipants = Object.values(state.participants).filter((p) => p.presence === 'joined');
  const connectedCount = activeParticipants.filter((p) => p.connection === 'connected').length;
  const activeDrones = Object.values(state.drones).filter((d) => d.detachedAt === null);
  const elapsed = (state.meta.endedAt ?? nowMs) - state.meta.startedAt;

  const keyZones = Object.values(state.annotations).filter(
    (a) => a.status === 'active' && (a.kind === 'no_go' || a.kind === 'hazard' || a.kind === 'staging'),
  );

  // Group participants by org
  const byOrg = new Map<string, typeof activeParticipants>();
  for (const p of activeParticipants) {
    const key = p.org || 'Independent';
    const list = byOrg.get(key) ?? [];
    list.push(p);
    byOrg.set(key, list);
  }

  const last10Events = state.keyEvents.slice(-10).reverse();
  const openRequests = Object.values(state.requests).filter((r) => r.status === 'open');
  const unackedUrgents = Object.values(state.messages).filter(
    (m) =>
      m.priority === 'urgent' &&
      m.audience.some((id) => id !== m.from && m.receipts[id]?.ackedAt === undefined),
  );

  const me = participantId ? state.participants[participantId] : null;

  return (
    <div className="lir-section" data-testid={LIR_TESTIDS.briefingPanel}>
      <div className="panel-title">
        <h2>Situation Briefing</h2>
        {onDismiss && (
          <button type="button" className="btn btn-small" onClick={onDismiss}>
            Dismiss
          </button>
        )}
      </div>

      {/* 1. One-line summary */}
      <div className="lir-card" style={{ borderColor: 'var(--primary-200)' }}>
        <strong>
          {state.meta.status.toUpperCase()} · running {formatDurationHms(elapsed)} · {connectedCount}/
          {activeParticipants.length} people connected · {activeDrones.length} drones
        </strong>
        <div className="device-sub">
          {state.meta.location
            ? `Incident location: ${state.meta.location.label ?? `${state.meta.location.lat.toFixed(5)}, ${state.meta.location.lng.toFixed(5)}`}`
            : 'Incident location not pinned yet'}
        </div>
        {state.meta.location && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => panTo(state.meta.location!.lat, state.meta.location!.lng, 17)}
          >
            Show incident on map
          </button>
        )}
      </div>

      {/* 2. Key zones */}
      <div className="lir-card">
        <strong style={{ fontSize: 12 }}>Active No-Go / Hazard / Staging ({keyZones.length})</strong>
        {keyZones.length === 0 ? (
          <div className="device-sub">None marked yet.</div>
        ) : (
          keyZones.map((a) => {
            const pt =
              a.geometry.type === 'point'
                ? a.geometry.at
                : a.geometry.type === 'line'
                  ? a.geometry.points[0]
                  : a.geometry.ring[0];
            return (
              <div key={a.id} className="lir-row-actions" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12 }}>
                  <strong>{a.label || a.kind}</strong> <span className="muted">({a.kind})</span>
                </span>
                {pt && (
                  <button type="button" className="btn btn-small" onClick={() => panTo(pt.lat, pt.lng, 17)}>
                    Show
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 3. Drones */}
      <div className="lir-card">
        <strong style={{ fontSize: 12 }}>Drones ({activeDrones.length})</strong>
        {activeDrones.length === 0 ? (
          <div className="device-sub">No drones attached.</div>
        ) : (
          activeDrones.map((d) => {
            const f = freshness[`drone:${d.deviceId}`] ?? {
              state: 'unavailable' as const,
              ageMs: null,
              lagMs: null,
              reason: 'Awaiting telemetry',
            };
            const bat = (telemetry[d.deviceId]?.battery?.payload as { percent?: number } | undefined)?.percent ?? d.last?.batteryPct;
            const fs = (telemetry[d.deviceId]?.flight_status?.payload as { flight_status?: string } | undefined)?.flight_status ?? d.last?.flightStatus ?? 'unknown';
            return (
              <div
                key={d.deviceId}
                className="lir-row-actions"
                style={{ justifyContent: 'space-between', cursor: 'pointer' }}
                onClick={() => selectDrone(d.deviceId)}
              >
                <span style={{ fontSize: 12 }}>
                  <strong>{d.name}</strong> · {fs} · {bat !== undefined ? `${Math.round(bat)}%` : '—'}
                </span>
                <FreshnessBadge state={f.state} ageMs={f.ageMs} lagMs={f.lagMs} reason={f.reason} />
              </div>
            );
          })
        )}
      </div>

      {/* 4. Who's here by org */}
      <div className="lir-card">
        <strong style={{ fontSize: 12 }}>Who&apos;s Here</strong>
        {Array.from(byOrg.entries()).map(([org, people]) => (
          <div key={org} style={{ fontSize: 12 }}>
            <strong>{org}:</strong>{' '}
            {people.map((p) => `${p.name} (${p.role}${p.connection === 'disconnected' ? ', offline' : ''})`).join(', ')}
          </div>
        ))}
      </div>

      {/* 5. Open requests & unacked urgents */}
      {(openRequests.length > 0 || unackedUrgents.length > 0) && (
        <div className="lir-card" style={{ borderColor: 'var(--warning-30)' }}>
          <strong style={{ fontSize: 12 }}>Needs Attention</strong>
          {unackedUrgents.map((m) => (
            <div key={m.id} style={{ fontSize: 12, color: 'var(--error-50)' }}>
              URGENT unacked: {m.text.slice(0, 80)}
            </div>
          ))}
          {openRequests.map((r) => (
            <div key={r.id} style={{ fontSize: 12 }}>
              Open request ({r.intent}): {r.text.slice(0, 80)}
            </div>
          ))}
        </div>
      )}

      {/* 6. Shift handover for owner */}
      {me?.isOwner && activeParticipants.length > 1 && state.meta.status === 'active' && (
        <div className="lir-card">
          <strong style={{ fontSize: 12 }}>Shift Handover (Transfer Ownership)</strong>
          <select
            aria-label="Transfer ownership"
            className="lir-select"
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              void sendCommand('owner.transfer', { toParticipantId: e.target.value });
              e.target.value = '';
            }}
          >
            <option value="">Select new incident owner…</option>
            {activeParticipants
              .filter((p) => p.id !== me.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.org || p.role})
                </option>
              ))}
          </select>
        </div>
      )}

      {/* 7. Last 10 key events */}
      <div className="lir-card">
        <strong style={{ fontSize: 12 }}>Recent Key Events</strong>
        {last10Events.length === 0 ? (
          <div className="device-sub">No key events recorded yet.</div>
        ) : (
          last10Events.map((ev) => (
            <div key={ev.seq} style={{ fontSize: 12 }}>
              <span className="muted">{formatShortTime(ev.ts)}</span> · {ev.summary}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
