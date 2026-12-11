import { useEffect, useRef, useState } from 'react';
import { formatShortTime } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

export function UrgentBanner() {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const [expanded, setExpanded] = useState(false);
  const vibratedIdsRef = useRef<Set<string>>(new Set());

  const pendingUrgents = state && participantId
    ? Object.values(state.messages)
        .filter(
          (m) =>
            m.priority === 'urgent' &&
            m.from !== participantId &&
            (m.scope === 'all' || m.audience.includes(participantId)) &&
            m.receipts[participantId]?.ackedAt === undefined,
        )
        .sort((a, b) => a.sentAt - b.sentAt)
    : [];

  const current = pendingUrgents[0] ?? null;

  useEffect(() => {
    if (!current) return;
    if (!vibratedIdsRef.current.has(current.id)) {
      vibratedIdsRef.current.add(current.id);
      try {
        navigator.vibrate?.([200, 100, 200]);
      } catch {
        // ignore vibration permission errors
      }
    }
  }, [current]);

  if (!current || !state) return null;

  const sender = state.participants[current.from];
  const isLong = current.text.length > 140;
  const shownText = expanded || !isLong ? current.text : `${current.text.slice(0, 140)}…`;

  return (
    <div className="lir-urgent-overlay" data-testid={LIR_TESTIDS.urgentBanner} role="alertdialog" aria-modal="false">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
        <strong>
          URGENT FROM {sender?.name ?? 'TEAM'} {sender?.org ? `(${sender.org})` : ''} · {formatShortTime(current.sentAt)}
        </strong>
        {pendingUrgents.length > 1 && <span>+{pendingUrgents.length - 1} more urgent</span>}
      </div>

      <div className="lir-urgent-text">
        {shownText}{' '}
        {isLong && (
          <button
            type="button"
            className="btn btn-small"
            style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', borderColor: '#fff' }}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'show less' : 'tap for more'}
          </button>
        )}
      </div>

      <button
        type="button"
        className="lir-urgent-ack-btn"
        data-testid={LIR_TESTIDS.urgentAck}
        onClick={() => {
          setExpanded(false);
          void sendCommand('message.seen', { messageId: current.id });
          void sendCommand('message.ack', { messageId: current.id });
        }}
      >
        ACK — RECEIVED
      </button>
    </div>
  );
}
