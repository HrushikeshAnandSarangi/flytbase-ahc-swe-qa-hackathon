import { useState } from 'react';

export function MapLegend() {
  const [open, setOpen] = useState(false);

  return (
    <div style={{ position: 'absolute', left: 10, bottom: 10, zIndex: 450 }}>
      <button type="button" className="btn btn-small" onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide legend' : 'Legend'}
      </button>
      {open && (
        <div
          className="panel"
          style={{ marginTop: 6, width: 220, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
        >
          <div><strong style={{ color: '#34d399' }}>● Drone</strong> · teal marker + track + view cone</div>
          <div><strong style={{ color: '#60a5fa' }}>● Person</strong> · initials badge by role</div>
          <div><strong style={{ color: '#f87171' }}>● Incident</strong> · red flame pin</div>
          <div><strong style={{ color: '#fbbf24' }}>▬ Area/Line</strong> · hazard, no-go, staging</div>
          <div><strong style={{ color: '#a1a1aa' }}>◌ Dashed</strong> · stale/offline (frozen)</div>
        </div>
      )}
    </div>
  );
}
