import { useState } from 'react';
import type { GlobalPositionPayload } from '@cockpit/protocol';
import { formatDistance, formatShortTime, haversineMeters } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

export function RequestsInbox() {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const panTo = useIncidentStore((s) => s.panTo);
  const selectParticipant = useIncidentStore((s) => s.selectParticipant);

  const [text, setText] = useState('');
  const [intent, setIntent] = useState<'look' | 'follow' | 'other'>('look');
  const [droneId, setDroneId] = useState('');

  if (!state) return null;
  const me = participantId ? state.participants[participantId] : null;
  const isOperator = Boolean(me && (me.isOwner || me.role === 'operator'));
  const attachedDrones = Object.values(state.drones).filter((d) => d.detachedAt === null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    const myLoc = me?.location ? { lat: me.location.lat, lng: me.location.lng } : undefined;
    const incLoc = state.meta.location ? { lat: state.meta.location.lat, lng: state.meta.location.lng } : undefined;
    const targetAt = myLoc ?? incLoc;

    void sendCommand('request.create', {
      text: clean,
      intent,
      droneId: droneId || selectedDroneId || null,
      target: {
        at: targetAt,
        participantId: intent === 'follow' && participantId ? participantId : undefined,
        capturedAt: nowMs,
      },
    });
    setText('');
  };

  const requests = Object.values(state.requests).sort((a, b) => b.createdAt - a.createdAt);

  return (
    <div className="lir-section">
      <h2>Ask the Drone Team</h2>

      <form className="lir-card" onSubmit={handleSubmit}>
        <select
          className="lir-select"
          value={intent}
          onChange={(e) => setIntent(e.target.value as 'look' | 'follow' | 'other')}
        >
          <option value="look">Look at a location</option>
          <option value="follow">Stay on us (follow)</option>
          <option value="other">Other request</option>
        </select>

        <select className="lir-select" value={droneId} onChange={(e) => setDroneId(e.target.value)}>
          <option value="">Any drone</option>
          {attachedDrones.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.name}
            </option>
          ))}
        </select>

        <input
          className="lir-input"
          maxLength={2000}
          placeholder="e.g., Check behind building C"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-primary lir-touch-btn"
          data-testid={LIR_TESTIDS.requestCreate}
          disabled={!text.trim()}
        >
          Send request
        </button>
      </form>

      <ul className="lir-list" data-count={String(requests.length)}>
        {requests.map((req) => {
          const from = state.participants[req.from];
          const targetPt = req.target.at ?? (req.target.participantId ? state.participants[req.target.participantId]?.location : null);

          // Compute nearest attached drones to target
          const nearest = targetPt
            ? attachedDrones
                .map((d) => {
                  const gp = telemetry[d.deviceId]?.global_position?.payload as GlobalPositionPayload | undefined;
                  const lat = gp?.position?.latitude ?? d.last?.lat;
                  const lng = gp?.position?.longitude ?? d.last?.lng;
                  if (lat === undefined || lng === undefined) return null;
                  return {
                    id: d.deviceId,
                    name: d.name,
                    dist: haversineMeters({ lat, lng }, { lat: targetPt.lat, lng: targetPt.lng }),
                  };
                })
                .filter((x): x is { id: string; name: string; dist: number } => x !== null)
                .sort((a, b) => a.dist - b.dist)
            : [];

          return (
            <li key={req.id} className="lir-card" data-testid={LIR_TESTIDS.requestItem(req.id)}>
              <div className="panel-title">
                <div className="lir-row-actions">
                  <strong>{from?.name ?? req.from}</strong>
                  <span className="lir-tag">{req.intent}</span>
                  <span className="lir-tag">{req.status}</span>
                </div>
                <span className="device-sub">{formatShortTime(req.createdAt)}</span>
              </div>

              <div>{req.text}</div>

              {nearest.length > 0 && (
                <div className="device-sub">
                  Nearest: {nearest.map((n) => `${n.name} (${formatDistance(n.dist)})`).join(', ')}
                </div>
              )}

              <div className="lir-row-actions">
                {targetPt && (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => {
                      if (req.target.participantId) selectParticipant(req.target.participantId);
                      panTo(targetPt.lat, targetPt.lng, 17);
                    }}
                  >
                    {req.intent === 'follow' && req.target.participantId
                      ? `Follow ${state.participants[req.target.participantId]?.name ?? 'person'}`
                      : 'Show target'}
                  </button>
                )}

                {isOperator && req.status === 'open' && (
                  <>
                    <button
                      type="button"
                      className="btn btn-small btn-primary"
                      data-testid={LIR_TESTIDS.requestAck}
                      onClick={() => void sendCommand('request.update', { id: req.id, status: 'acknowledged' })}
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      data-testid={LIR_TESTIDS.requestDone}
                      onClick={() => void sendCommand('request.update', { id: req.id, status: 'done' })}
                    >
                      Done
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      data-testid={LIR_TESTIDS.requestDecline}
                      onClick={() => void sendCommand('request.update', { id: req.id, status: 'declined' })}
                    >
                      Decline
                    </button>
                  </>
                )}

                {isOperator && req.status === 'acknowledged' && (
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    data-testid={LIR_TESTIDS.requestDone}
                    onClick={() => void sendCommand('request.update', { id: req.id, status: 'done' })}
                  >
                    Mark Done
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
