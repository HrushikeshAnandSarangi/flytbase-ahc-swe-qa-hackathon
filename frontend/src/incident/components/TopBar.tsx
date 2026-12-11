import { useState } from 'react';
import { formatDurationHms } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

interface TopBarProps {
  onOpenBriefing?: () => void;
}

export function TopBar({ onOpenBriefing }: TopBarProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const socketStatus = useIncidentStore((s) => s.socketStatus);
  const [confirmEnd, setConfirmEnd] = useState(false);

  if (!state) return null;
  const me = participantId ? state.participants[participantId] : null;
  const activeParticipants = Object.values(state.participants).filter((p) => p.presence === 'joined');
  const elapsed = state.meta.endedAt
    ? state.meta.endedAt - state.meta.startedAt
    : Math.max(0, nowMs - state.meta.startedAt);

  return (
    <header className="lir-topbar">
      <div className="lir-topbar-left">
        <span className="lir-topbar-title" data-testid={LIR_TESTIDS.roomTitle} title={state.meta.title}>
          {state.meta.title}
        </span>
        <span
          className={`lir-status-pill lir-status-${state.meta.status}`}
          data-testid={LIR_TESTIDS.roomStatus}
          data-freshness={socketStatus === 'connected' ? 'live' : 'disconnected'}
        >
          {state.meta.status.toUpperCase()}
        </span>
        <span
          className="lir-timer"
          data-testid={LIR_TESTIDS.roomTimer}
          data-ts={String(state.meta.startedAt)}
          title={new Date(state.meta.startedAt).toISOString()}
        >
          {formatDurationHms(elapsed)}
        </span>
        <span
          className="pill"
          data-testid={LIR_TESTIDS.roomCount}
          data-count={String(activeParticipants.length)}
        >
          {activeParticipants.length} active
        </span>
      </div>

      <div className="lir-topbar-right">
        {onOpenBriefing && (
          <button type="button" className="btn btn-small lir-touch-btn" onClick={onOpenBriefing}>
            Briefing
          </button>
        )}
        {me && state.meta.status === 'active' && (
          <button
            type="button"
            className="btn btn-small lir-touch-btn"
            data-testid={LIR_TESTIDS.leaveIncident}
            onClick={() => void sendCommand('leave', {})}
          >
            Leave
          </button>
        )}
        {me?.isOwner && state.meta.status === 'active' && (
          confirmEnd ? (
            <div className="lir-row-actions">
              <button
                type="button"
                className="btn btn-danger btn-small lir-touch-btn"
                data-testid={LIR_TESTIDS.endConfirm}
                onClick={() => {
                  setConfirmEnd(false);
                  void sendCommand('incident.end', { reason: 'Ended by owner' });
                }}
              >
                Confirm End
              </button>
              <button type="button" className="btn btn-small lir-touch-btn" onClick={() => setConfirmEnd(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-danger btn-small lir-touch-btn"
              data-testid={LIR_TESTIDS.endIncident}
              onClick={() => setConfirmEnd(true)}
            >
              End
            </button>
          )
        )}
      </div>
    </header>
  );
}
