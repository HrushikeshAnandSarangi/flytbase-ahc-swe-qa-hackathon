import type { FreshnessState } from '@cockpit/protocol';

interface FreshnessBadgeProps {
  state: FreshnessState;
  ageMs?: number | null;
  lagMs?: number | null;
  reason?: string;
  testId?: string;
}

function formatSec(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${sec}s`;
}

export function FreshnessBadge({ state, ageMs = null, lagMs = null, reason, testId }: FreshnessBadgeProps) {
  let label: string;
  switch (state) {
    case 'live':
      label = 'LIVE';
      break;
    case 'delayed': {
      const d = lagMs !== null && lagMs > 0 ? formatSec(lagMs) : formatSec(ageMs);
      label = d ? `DELAYED ${d}` : 'DELAYED';
      break;
    }
    case 'stale': {
      const a = formatSec(ageMs);
      label = a ? `STALE ${a}` : 'STALE';
      break;
    }
    case 'disconnected':
      label = 'OFFLINE';
      break;
    case 'unavailable':
      label = 'N/A';
      break;
  }

  return (
    <span
      className={`lir-freshness lir-freshness-${state}`}
      data-testid={testId}
      data-freshness={state}
      data-age-ms={ageMs === null ? '' : String(Math.round(ageMs))}
      title={reason ?? state}
    >
      <span className="lir-freshness-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
