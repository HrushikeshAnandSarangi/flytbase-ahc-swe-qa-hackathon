import { incidentSocket, useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

export function ConnectionBanner() {
  const status = useIncidentStore((s) => s.socketStatus);
  const endedReason = useIncidentStore((s) => s.endedReason);
  if (status === 'connected' || endedReason) return null;

  return (
    <div className="lir-conn-banner" data-testid={LIR_TESTIDS.connBanner} role="status" aria-live="polite">
      <span>
        You&apos;re offline — showing last known information ({status})
      </span>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => incidentSocket.reconnectManual()}
      >
        Retry now
      </button>
    </div>
  );
}
