import { incidentApi } from '../api';
import { formatRelativeAge, formatShortTime, STATIONARY_ALERT_MS } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

export function Feed() {
  const state = useIncidentStore((s) => s.state);
  const participantKey = useIncidentStore((s) => s.participantKey);
  const freshness = useIncidentStore((s) => s.freshness);
  const participantStationary = useIncidentStore((s) => s.participantStationary);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const selectShare = useIncidentStore((s) => s.selectShare);
  const panTo = useIncidentStore((s) => s.panTo);

  if (!state) return null;

  // Derived silent-participant warnings (> 60s stale location while connected)
  const silentWarnings = Object.values(state.participants)
    .filter((p) => p.presence === 'joined' && p.connection === 'connected')
    .map((p) => {
      const f = freshness[`participant:${p.id}`];
      if (!f || f.state !== 'stale' || (f.ageMs ?? 0) <= 60_000) return null;
      const where = p.location ? `${p.location.lat.toFixed(4)}, ${p.location.lng.toFixed(4)}` : 'unknown';
      return {
        id: `silent-${p.id}`,
        text: `No location from ${p.name} for ${formatRelativeAge(f.ageMs)} — last at ${where}`,
        at: p.location ? { lat: p.location.lat, lng: p.location.lng } : null,
      };
    })
    .filter((x): x is { id: string; text: string; at: { lat: number; lng: number } | null } => x !== null);

  const stationaryWarnings = Object.values(state.participants)
    .filter((p) => p.presence === 'joined' && p.connection === 'connected')
    .map((p) => {
      const st = participantStationary[p.id];
      if (!st) return null;
      const elapsed = nowMs - st.sinceTs;
      if (elapsed < STATIONARY_ALERT_MS) return null;
      const mins = Math.floor(elapsed / 60_000);
      return {
        id: `stationary-${p.id}`,
        text: `${p.name} has been stationary for ${mins}m — at ${st.anchor.lat.toFixed(4)}, ${st.anchor.lng.toFixed(4)}`,
        at: st.anchor,
      };
    })
    .filter((x): x is { id: string; text: string; at: { lat: number; lng: number } } => x !== null);

  const shares = Object.values(state.shares).sort((a, b) => b.at - a.at);
  const keyEvents = [...state.keyEvents].reverse();

  return (
    <div className="lir-section">
      <h2>Activity Feed</h2>

      {[...silentWarnings, ...stationaryWarnings].map((w) => (
        <div key={w.id} className="lir-error-box" style={{ fontSize: 12 }}>
          ⚠ {w.text}{' '}
          {w.at && (
            <button type="button" className="btn btn-small" onClick={() => panTo(w.at!.lat, w.at!.lng, 17)}>
              Locate
            </button>
          )}
        </div>
      ))}

      {shares.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12 }}>Shared Photos &amp; Snapshots ({shares.length})</strong>
          {shares.map((shr) => {
            const author = state.participants[shr.by]?.name ?? shr.by;
            const at = shr.context?.at ?? shr.context?.droneAt;
            return (
              <div key={shr.id} className="lir-card">
                <div className="panel-title">
                  <strong style={{ fontSize: 12 }}>{author} ({shr.kind})</strong>
                  <span className="device-sub">{formatShortTime(shr.at)}</span>
                </div>
                {shr.mediaId && participantKey && (
                  <img
                    src={incidentApi.mediaUrl(state.meta.id, shr.mediaId, { pk: participantKey })}
                    alt={shr.caption || 'Shared photo'}
                    style={{ width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 6, cursor: 'pointer' }}
                    onClick={() => selectShare(shr.id)}
                  />
                )}
                {shr.caption && <div style={{ fontSize: 12 }}>{shr.caption}</div>}
                {at && (
                  <button type="button" className="btn btn-small" onClick={() => panTo(at.lat, at.lng, 17)}>
                    Show on map
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ul className="lir-list" data-count={String(keyEvents.length)}>
        {keyEvents.map((ev) => (
          <li key={ev.seq} className="lir-card" data-testid={LIR_TESTIDS.feedItem(ev.seq)}>
            <div className="panel-title">
              <span style={{ fontSize: 12 }}>{ev.summary}</span>
              <span className="device-sub" data-ts={String(ev.ts)} title={new Date(ev.ts).toISOString()}>
                {formatShortTime(ev.ts)} ({formatRelativeAge(nowMs - ev.ts)})
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
