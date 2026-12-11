import { useEffect, useState } from 'react';
import type { IncidentEvent } from '@cockpit/protocol';
import { formatDurationHms, formatShortTime } from '../geo';
import { LIR_TESTIDS } from '../testids';

interface ReviewScrubberProps {
  startedAt: number;
  endedAt: number;
  scrubTs: number;
  events: IncidentEvent[];
  onChangeTs: (ts: number) => void;
}

const KEY_EVENT_TYPES = new Set([
  'drone.alert',
  'drone.freshness',
  'source.status',
  'participant.joined',
  'participant.left',
  'annotation.created',
  'annotation.updated',
  'incident.ended',
]);

export function ReviewScrubber({
  startedAt,
  endedAt,
  scrubTs,
  events,
  onChangeTs,
}: ReviewScrubberProps) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 10 | 60>(10);

  const safeEnd = Math.max(startedAt + 1000, endedAt);

  useEffect(() => {
    if (!playing) return;
    const stepMs = 200;
    const timer = setInterval(() => {
      onChangeTs(Math.min(safeEnd, scrubTs + stepMs * speed));
      if (scrubTs + stepMs * speed >= safeEnd) {
        setPlaying(false);
      }
    }, stepMs);
    return () => clearInterval(timer);
  }, [playing, speed, scrubTs, safeEnd, onChangeTs]);

  const keyTicks = events.filter(
    (e) =>
      KEY_EVENT_TYPES.has(e.type) ||
      (e.type === 'message.sent' && (e.data as { priority?: string })?.priority === 'urgent'),
  );

  return (
    <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="panel-title">
        <div className="lir-row-actions">
          <button
            type="button"
            className="btn btn-small btn-primary"
            onClick={() => {
              if (scrubTs >= safeEnd) onChangeTs(startedAt);
              setPlaying((p) => !p);
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          {([1, 10, 60] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              className={`btn btn-small ${speed === sp ? 'btn-primary' : ''}`}
              onClick={() => setSpeed(sp)}
            >
              {sp}×
            </button>
          ))}
        </div>
        <span className="lir-timer" data-ts={String(scrubTs)} title={new Date(scrubTs).toISOString()}>
          {formatShortTime(scrubTs)} (+{formatDurationHms(scrubTs - startedAt)})
        </span>
      </div>

      <div style={{ position: 'relative', padding: '8px 0' }}>
        <input
          type="range"
          min={startedAt}
          max={safeEnd}
          value={Math.min(safeEnd, Math.max(startedAt, scrubTs))}
          data-testid={LIR_TESTIDS.reviewScrubber}
          aria-label="Incident timeline scrubber"
          style={{ width: '100%' }}
          onChange={(e) => {
            setPlaying(false);
            onChangeTs(Number(e.target.value));
          }}
        />
        <div style={{ position: 'relative', height: 8 }}>
          {keyTicks.map((e) => {
            const pct = ((e.ts - startedAt) / Math.max(1, safeEnd - startedAt)) * 100;
            return (
              <span
                key={e.seq}
                title={`${formatShortTime(e.ts)} · ${e.type}`}
                onClick={() => {
                  setPlaying(false);
                  onChangeTs(e.ts);
                }}
                style={{
                  position: 'absolute',
                  left: `${Math.max(0, Math.min(100, pct))}%`,
                  top: 0,
                  width: 3,
                  height: 8,
                  background: e.type === 'drone.alert' || e.type === 'message.sent' ? 'var(--error-30)' : 'var(--primary-50)',
                  cursor: 'pointer',
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
