import { useState } from 'react';
import { formatRelativeAge, formatShortTime, initialsOf, STATIONARY_ALERT_MS } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { FreshnessBadge } from './FreshnessBadge';

interface ParticipantListProps {
  onSelectParticipant?: (participantId: string) => void;
}

export function ParticipantList({ onSelectParticipant }: ParticipantListProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const freshness = useIncidentStore((s) => s.freshness);
  const participantStationary = useIncidentStore((s) => s.participantStationary);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const panTo = useIncidentStore((s) => s.panTo);
  const selectParticipant = useIncidentStore((s) => s.selectParticipant);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const [showLeft, setShowLeft] = useState(false);

  if (!state) return null;
  const me = participantId ? state.participants[participantId] : null;
  const all = Object.values(state.participants);

  const active = all
    .filter((p) => p.presence === 'joined')
    .sort((a, b) => {
      if (a.connection !== b.connection) return a.connection === 'connected' ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
  const left = all.filter((p) => p.presence === 'left').sort((a, b) => (b.leftAt ?? 0) - (a.leftAt ?? 0));

  return (
    <div className="lir-section">
      <div className="panel-title">
        <h2>People ({active.length})</h2>
      </div>

      <ul className="lir-list" data-count={String(active.length)}>
        {active.map((p) => {
          const isYou = p.id === participantId;
          const locF = freshness[`participant:${p.id}`] ?? {
            state: 'unavailable' as const,
            ageMs: null,
            lagMs: null,
            reason: 'No location reported',
          };
          const stationary = participantStationary[p.id];
          const stationaryMs = p.connection === 'connected' && stationary ? nowMs - stationary.sinceTs : 0;
          const isStationaryAlert = stationaryMs >= STATIONARY_ALERT_MS;
          const presenceText =
            p.connection === 'connected'
              ? `Connected · Joined ${formatShortTime(p.joinedAt)}`
              : `Disconnected ${formatRelativeAge(p.lastSeenAt ? nowMs - p.lastSeenAt : null)}`;

          return (
            <li
              key={p.id}
              className="lir-card"
              data-testid={LIR_TESTIDS.participantRow(p.id)}
              onClick={() => {
                selectParticipant(p.id);
                if (p.location) panTo(p.location.lat, p.location.lng, 17);
                onSelectParticipant?.(p.id);
              }}
            >
              <div className="lir-person-row">
                <div className={`lir-avatar lir-avatar-${p.role}`} aria-hidden="true">
                  {initialsOf(p.name)}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="lir-row-actions">
                    <strong>{p.name}</strong>
                    {isYou && <span className="lir-tag lir-tag-you">YOU</span>}
                    {p.isOwner && <span className="lir-tag lir-tag-owner">OWNER</span>}
                    <span className="lir-tag">{p.role}</span>
                    {isStationaryAlert && (
                      <span
                        className="lir-tag"
                        style={{ background: '#78350f', color: '#fde68a' }}
                        data-testid={LIR_TESTIDS.participantStationary(p.id)}
                      >
                        STATIONARY {Math.floor(stationaryMs / 60_000)}m
                      </span>
                    )}
                  </div>
                  {p.org && <div className="device-sub">{p.org}</div>}
                  <div
                    className="device-sub"
                    data-testid={LIR_TESTIDS.participantPresence(p.id)}
                    data-ts={String(p.lastSeenAt ?? p.joinedAt)}
                  >
                    {presenceText}
                  </div>
                  <div
                    className="lir-row-actions"
                    style={{ marginTop: 4 }}
                    data-testid={LIR_TESTIDS.participantLocation(p.id)}
                    data-freshness={locF.state}
                    data-age-ms={locF.ageMs === null ? '' : String(Math.round(locF.ageMs))}
                  >
                    <FreshnessBadge state={locF.state} ageMs={locF.ageMs} lagMs={locF.lagMs} reason={locF.reason} />
                    <span className="device-sub">
                      {p.location ? `fix ${formatRelativeAge(locF.ageMs)}` : 'no location'}
                    </span>
                  </div>
                </div>
              </div>
              {me?.isOwner && !p.isOwner && state.meta.status === 'active' && (
                <div className="lir-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => void sendCommand('owner.transfer', { toParticipantId: p.id })}
                  >
                    Make owner
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {left.length > 0 && (
        <div>
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() => setShowLeft((v) => !v)}
          >
            {showLeft ? 'Hide' : 'Show'} Left ({left.length})
          </button>
          {showLeft && (
            <ul className="lir-list" style={{ marginTop: 6 }} data-count={String(left.length)}>
              {left.map((p) => (
                <li
                  key={p.id}
                  className="lir-card"
                  style={{ opacity: 0.7 }}
                  data-testid={LIR_TESTIDS.participantRow(p.id)}
                >
                  <div className="lir-row-actions">
                    <strong>{p.name}</strong>
                    <span className="lir-tag">{p.org || p.role}</span>
                  </div>
                  <div className="device-sub" data-testid={LIR_TESTIDS.participantPresence(p.id)}>
                    Left {p.leftAt ? formatShortTime(p.leftAt) : ''}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
