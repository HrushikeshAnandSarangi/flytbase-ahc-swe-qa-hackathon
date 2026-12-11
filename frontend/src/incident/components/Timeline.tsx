import { useMemo, useState } from 'react';
import type { IncidentEvent, IncidentState } from '@cockpit/protocol';
import { formatShortTime } from '../geo';
import { LIR_TESTIDS } from '../testids';

type GroupFilter = 'all' | 'people' | 'drones' | 'map' | 'messages' | 'shares' | 'freshness' | 'system';

const GROUP_MAP: Record<Exclude<GroupFilter, 'all'>, (t: string) => boolean> = {
  people: (t) => t.startsWith('participant.') || t === 'owner.transferred',
  drones: (t) => t.startsWith('drone.') && t !== 'drone.freshness',
  map: (t) => t.startsWith('annotation.') || t === 'incident.location_set',
  messages: (t) => t.startsWith('message.') || t.startsWith('request.'),
  shares: (t) => t === 'share.created',
  freshness: (t) => t === 'drone.freshness',
  system: (t) => t === 'incident.started' || t === 'incident.ended' || t === 'source.status',
};

function describeEvent(ev: IncidentEvent, state: IncidentState): string {
  const d = (ev.data ?? {}) as Record<string, unknown>;
  switch (ev.type) {
    case 'incident.started':
      return `Incident "${String(d.title ?? '')}" started`;
    case 'incident.location_set':
      return `Incident location set${d.label ? ` (${String(d.label)})` : ''}`;
    case 'incident.ended':
      return `Incident ended${d.reason ? `: ${String(d.reason)}` : ''}`;
    case 'owner.transferred':
      return `Ownership transferred to ${state.participants[String(d.to)]?.name ?? String(d.to)}`;
    case 'participant.joined':
      return `${String(d.name ?? '')} joined (${String(d.org ?? d.role ?? '')})`;
    case 'participant.left':
      return `${state.participants[String(d.participantId)]?.name ?? String(d.participantId)} left`;
    case 'participant.connection':
      return `${state.participants[String(d.participantId)]?.name ?? String(d.participantId)} ${String(d.state)}`;
    case 'participant.location':
      return `Location update${d.jump ? ' [clamped jump]' : ''}`;
    case 'drone.attached':
      return `Drone ${String(d.name ?? d.deviceId)} attached`;
    case 'drone.detached':
      return `Drone ${String(d.deviceId)} detached`;
    case 'drone.position':
      return `${String(d.deviceId)} moved (${Number(d.heightM ?? 0).toFixed(0)} m)`;
    case 'drone.status':
      return `${String(d.deviceId)} status → ${String(d.flightStatus)}`;
    case 'drone.battery':
      return `${String(d.deviceId)} battery ${String(d.percent)}%`;
    case 'drone.alert':
      return `[${String(d.level).toUpperCase()}] ${String(d.deviceId)}: ${String(d.message)}`;
    case 'drone.freshness':
      return `${String(d.deviceId)} ${String(d.subject)} freshness ${String(d.from)} → ${String(d.to)} (${String(d.reason)})`;
    case 'source.status':
      return `Simulator ${String(d.state)}`;
    case 'annotation.created':
      return `${d.supersedes ? 'Replaced' : 'Marked'} ${String(d.kind)} "${String(d.label ?? '')}"`;
    case 'annotation.updated':
      return `Updated annotation ${String(d.id)}${d.supersedes ? ` (supersedes ${String(d.supersedes)})` : ''}`;
    case 'annotation.removed':
      return `Removed annotation ${String(d.id)}`;
    case 'share.created':
      return `Shared ${String(d.kind)}${d.caption ? `: ${String(d.caption)}` : ''}`;
    case 'message.sent':
      return `${d.priority === 'urgent' ? '[URGENT] ' : ''}"${String(d.text ?? '')}"`;
    case 'message.delivered':
      return `Message ${String(d.messageId)} delivered`;
    case 'message.seen':
      return `Message ${String(d.messageId)} seen`;
    case 'message.acked':
      return `Urgent message ${String(d.messageId)} ACKED`;
    case 'request.created':
      return `Drone request (${String(d.intent)}): ${String(d.text ?? '')}`;
    case 'request.updated':
      return `Request ${String(d.id)} → ${String(d.status)}`;
    default:
      return ev.type;
  }
}

interface TimelineProps {
  events: IncidentEvent[];
  fullState: IncidentState;
  onJumpToEvent: (ev: IncidentEvent) => void;
}

export function Timeline({ events, fullState, onJumpToEvent }: TimelineProps) {
  const [group, setGroup] = useState<GroupFilter>('all');
  const [actorFilter, setActorFilter] = useState('');
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(150);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (group !== 'all' && !GROUP_MAP[group](ev.type)) return false;
      if (actorFilter && ev.actor !== actorFilter) return false;
      if (q) {
        const text = `${ev.type} ${describeEvent(ev, fullState)} ${JSON.stringify(ev.data)}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [events, group, actorFilter, search, fullState]);

  const sliced = filtered.slice(0, visibleLimit);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="lir-row-actions">
        <select
          aria-label="Filter by category"
          className="lir-select"
          style={{ flex: 1 }}
          value={group}
          onChange={(e) => setGroup(e.target.value as GroupFilter)}
        >
          <option value="all">All events</option>
          <option value="people">People</option>
          <option value="drones">Drones</option>
          <option value="map">Map</option>
          <option value="messages">Messages &amp; Requests</option>
          <option value="shares">Shares</option>
          <option value="freshness">Freshness</option>
          <option value="system">System</option>
        </select>

        <select
          aria-label="Filter by person"
          className="lir-select"
          style={{ flex: 1 }}
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
        >
          <option value="">All people</option>
          {Object.values(fullState.participants).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <input
        className="lir-input"
        placeholder="Search messages, captions, labels, alerts…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="device-sub">
        Showing {sliced.length} of {filtered.length} matching events (strict seq order)
      </div>

      <ul className="lir-list" data-count={String(filtered.length)}>
        {sliced.map((ev) => {
          const actorName = ev.actor ? fullState.participants[ev.actor]?.name ?? ev.actor : 'System';
          return (
            <li
              key={ev.seq}
              className="lir-card"
              data-testid={LIR_TESTIDS.reviewEvent(ev.seq)}
            >
              <div className="panel-title">
                <div className="lir-row-actions">
                  <span className="lir-tag">#{ev.seq}</span>
                  <strong style={{ fontSize: 12 }}>{actorName}</strong>
                </div>
                <span className="device-sub" data-ts={String(ev.ts)} title={new Date(ev.ts).toISOString()}>
                  {formatShortTime(ev.ts)}
                </span>
              </div>
              <div style={{ fontSize: 13 }}>{describeEvent(ev, fullState)}</div>
              <div>
                <button type="button" className="btn btn-small" onClick={() => onJumpToEvent(ev)}>
                  Show on map at that time
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {filtered.length > visibleLimit && (
        <button
          type="button"
          className="btn btn-small"
          onClick={() => setVisibleLimit((n) => n + 200)}
        >
          Load 200 more ({filtered.length - visibleLimit} remaining)
        </button>
      )}
    </div>
  );
}
