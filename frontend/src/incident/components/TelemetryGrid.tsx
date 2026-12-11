import type {
  AttitudePayload,
  BatteryPayload,
  FreshnessResult,
  GlobalPositionPayload,
} from '@cockpit/protocol';
import { formatRelativeAge } from '../geo';
import type { TelemetrySlot } from '../store';
import { LIR_TESTIDS } from '../testids';
import { FreshnessBadge } from './FreshnessBadge';

interface TelemetryGridProps {
  deviceId: string;
  devTelemetry: Record<string, TelemetrySlot>;
  freshness: Record<string, FreshnessResult>;
  nowMs: number;
}

function flattenEntries(value: unknown, prefix = ''): Array<{ path: string; raw: unknown }> {
  if (value === null || value === undefined || typeof value !== 'object') {
    return [{ path: prefix || 'value', raw: value }];
  }
  if (Array.isArray(value)) {
    return [{ path: prefix || 'value', raw: JSON.stringify(value) }];
  }
  const out: Array<{ path: string; raw: unknown }> = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenEntries(v, nextPath));
    } else {
      out.push({ path: nextPath, raw: v });
    }
  }
  return out;
}

function formatCellValue(path: string, raw: unknown, nowMs: number): { text: string; title?: string } {
  if (raw === null || raw === undefined) return { text: '—' };
  if (typeof raw === 'boolean') return { text: raw ? '✓' : '✗' };
  if (typeof raw === 'number') {
    const lower = path.toLowerCase();
    if (
      (lower.includes('timestamp') || lower.includes('system_time')) &&
      raw > 1_000_000_000_000
    ) {
      return {
        text: formatRelativeAge(Math.max(0, nowMs - raw)),
        title: new Date(raw).toISOString(),
      };
    }
    if (lower.includes('latitude') || lower.includes('longitude')) {
      return { text: raw.toFixed(6) };
    }
    return { text: Number.isInteger(raw) ? String(raw) : raw.toFixed(4).replace(/\.?0+$/, '') };
  }
  if (typeof raw === 'string') return { text: raw };
  return { text: JSON.stringify(raw) };
}

export function TelemetryGrid({ deviceId, devTelemetry, freshness, nowMs }: TelemetryGridProps) {
  const gp = devTelemetry.global_position?.payload as GlobalPositionPayload | undefined;
  const bat = devTelemetry.battery?.payload as BatteryPayload | undefined;
  const att = devTelemetry.attitude?.payload as AttitudePayload | undefined;

  const attributes = Object.keys(devTelemetry)
    .filter((a) => a !== 'video')
    .sort();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Curated key facts row */}
      <dl className="telemetry">
        <div className="telemetry-row">
          <dt>Altitude</dt>
          <dd>{gp?.position ? `${gp.position.height.toFixed(1)} m` : '—'}</dd>
        </div>
        <div className="telemetry-row">
          <dt>H-Speed</dt>
          <dd>{gp?.speed ? `${gp.speed.horizontal.toFixed(1)} m/s` : '—'}</dd>
        </div>
        <div className="telemetry-row">
          <dt>Battery</dt>
          <dd>{bat ? `${Math.round(bat.percent)}%` : '—'}</dd>
        </div>
        <div className="telemetry-row">
          <dt>Heading</dt>
          <dd>{att ? `${Math.round(att.yaw)}°` : '—'}</dd>
        </div>
        <div className="telemetry-row" style={{ gridColumn: '1 / -1' }}>
          <dt>Distance from home</dt>
          <dd>{gp?.home_position ? `${Math.round(gp.home_position.distance)} m` : '—'}</dd>
        </div>
      </dl>

      {/* Generic attribute groups (FR-3.3) */}
      {attributes.length === 0 ? (
        <div className="muted" style={{ fontSize: 12 }}>Awaiting telemetry from drone…</div>
      ) : (
        attributes.map((attr) => {
          const slot = devTelemetry[attr];
          const f = freshness[`drone:${deviceId}:${attr}`] ?? {
            state: 'unavailable' as const,
            ageMs: null,
            lagMs: null,
            reason: 'No freshness reading',
          };
          const rows = flattenEntries(slot.payload);
          const isOld = f.state === 'stale' || f.state === 'disconnected';

          return (
            <div
              key={attr}
              className="lir-card"
              data-testid={LIR_TESTIDS.telemetryGroup(attr)}
              data-freshness={f.state}
              data-age-ms={f.ageMs === null ? '' : String(Math.round(f.ageMs))}
              style={{ opacity: isOld ? 0.7 : 1 }}
            >
              <div className="panel-title">
                <strong style={{ fontSize: 12, textTransform: 'uppercase' }}>{attr}</strong>
                <FreshnessBadge state={f.state} ageMs={f.ageMs} lagMs={f.lagMs} reason={f.reason} />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {rows.map((row) => {
                  const fullPath = `${attr}.${row.path}`;
                  const formatted = formatCellValue(row.path, row.raw, nowMs);
                  const displayVal = f.state === 'unavailable' ? '—' : formatted.text;
                  return (
                    <div
                      key={fullPath}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: 12,
                        borderBottom: '1px solid var(--outline-primary)',
                        paddingBottom: 2,
                      }}
                      data-testid={LIR_TESTIDS.telemetryRow(fullPath)}
                      data-freshness={f.state}
                      data-age-ms={f.ageMs === null ? '' : String(Math.round(f.ageMs))}
                    >
                      <span className="muted" style={{ wordBreak: 'break-all' }}>{row.path}</span>
                      <span title={formatted.title} style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                        {displayVal}
                        {f.state === 'stale' && f.ageMs !== null && (
                          <span className="muted"> ({formatRelativeAge(f.ageMs)})</span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
