import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, MessageScope } from '@cockpit/protocol';
import { formatShortTime } from '../geo';
import { incidentSocket, useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { Composer } from './Composer';

export function ChatPanel() {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const socketStatus = useIncidentStore((s) => s.socketStatus);
  const outbox = useIncidentStore((s) => s.outbox);
  const retryOutboxItem = useIncidentStore((s) => s.retryOutboxItem);
  const discardOutboxItem = useIncidentStore((s) => s.discardOutboxItem);
  const panTo = useIncidentStore((s) => s.panTo);
  const flag = useIncidentStore((s) => s.flag);
  const deliveredOffByOne = flag('delivered_count_off_by_one');

  const [scope, setScope] = useState<MessageScope>('all');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [expandedReceiptsId, setExpandedReceiptsId] = useState<string | null>(null);
  const seenSentRef = useRef<Set<string>>(new Set());

  const visibleMessages = useMemo(() => {
    const messages = state ? Object.values(state.messages).sort((a, b) => a.sentAt - b.sentAt) : [];
    return messages.filter((m) => {
      if (scope === 'all') return m.scope === 'all';
      if (!participantId) return false;
      if (scope === 'direct') {
        if (m.scope !== 'direct') return false;
        if (recipients.length === 0) return m.from === participantId || m.audience.includes(participantId);
        const target = recipients[0];
        return (m.from === participantId && m.audience.includes(target)) || (m.from === target && m.audience.includes(participantId));
      }
      return m.scope === 'group' && (m.from === participantId || m.audience.includes(participantId));
    });
  }, [state, scope, recipients, participantId]);

  // Mark visible incoming messages as seen once per message
  useEffect(() => {
    if (!participantId || socketStatus !== 'connected') return;
    for (const m of visibleMessages) {
      if (
        m.from !== participantId &&
        (m.scope === 'all' || m.audience.includes(participantId)) &&
        m.receipts[participantId]?.seenAt === undefined &&
        !seenSentRef.current.has(m.id)
      ) {
        seenSentRef.current.add(m.id);
        void incidentSocket.sendCmd({
          cmdId: `seen_${m.id}_${participantId}`,
          type: 'message.seen',
          data: { messageId: m.id },
        });
      }
    }
  }, [visibleMessages, participantId, socketStatus]);

  if (!state) return null;

  const pendingOutboxMessages = outbox.filter((i) => i.type === 'message.send');

  const toggleRecipient = (id: string) => {
    if (scope === 'direct') {
      setRecipients((prev) => (prev[0] === id ? [] : [id]));
    } else {
      setRecipients((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    }
  };

  const formatDeliverySummary = (m: ChatMessage): { text: string; undeliveredOffline: string[] } => {
    const others = m.audience.filter((id) => id !== m.from);
    if (others.length === 0) return { text: 'Sent', undeliveredOffline: [] };
    const delivered = others.filter((id) => m.receipts[id]?.deliveredAt !== undefined).length;
    const shownDelivered = deliveredOffByOne ? Math.max(0, delivered - 1) : delivered;
    const seen = others.filter((id) => m.receipts[id]?.seenAt !== undefined).length;
    const acked = others.filter((id) => m.receipts[id]?.ackedAt !== undefined).length;
    const undeliveredOffline = others
      .filter((id) => m.receipts[id]?.deliveredAt === undefined && state.participants[id]?.connection === 'disconnected')
      .map((id) => state.participants[id]?.name ?? id);

    const parts = [`Delivered ${shownDelivered}/${others.length}`];
    if (seen > 0) parts.push(`Seen ${seen}/${others.length}`);
    if (m.priority === 'urgent') parts.push(`Acked ${acked}/${others.length}`);
    return { text: parts.join(' · '), undeliveredOffline };
  };

  const formatContextChip = (m: ChatMessage): string | null => {
    if (!m.context) return null;
    if (m.context.annotationId && state.annotations[m.context.annotationId]) {
      return `📍 near ${state.annotations[m.context.annotationId].label}`;
    }
    const at = m.context.at ?? m.context.droneAt;
    if (at) return `📍 ${at.lat.toFixed(4)}, ${at.lng.toFixed(4)}`;
    return null;
  };

  return (
    <div
      className="lir-section lir-offline-dim"
      data-freshness={socketStatus === 'connected' ? 'live' : 'disconnected'}
      style={{ gap: 10 }}
    >
      <Composer
        scope={scope}
        recipients={recipients}
        onChangeScope={(sc) => {
          setScope(sc);
          setRecipients([]);
        }}
        onToggleRecipient={toggleRecipient}
      />

      <ul className="lir-list" data-count={String(visibleMessages.length)}>
        {visibleMessages.map((m) => {
          const sender = state.participants[m.from];
          const delivery = formatDeliverySummary(m);
          const ctxLabel = formatContextChip(m);
          const ctxAt = m.context?.at ?? m.context?.droneAt;
          const others = m.audience.filter((id) => id !== m.from);

          return (
            <li
              key={m.id}
              className="lir-card"
              style={{
                borderColor: m.priority === 'urgent' ? 'var(--error-30)' : undefined,
              }}
              data-testid={LIR_TESTIDS.chatMessage(m.id)}
            >
              <div className="panel-title">
                <div className="lir-row-actions">
                  <strong>{sender?.name ?? m.from}</strong>
                  {sender?.org && <span className="lir-tag">{sender.org}</span>}
                  {m.priority === 'urgent' && (
                    <span className="lir-tag" style={{ background: 'var(--error-30)', color: '#fff' }}>
                      URGENT
                    </span>
                  )}
                  {m.scope !== 'all' && <span className="lir-tag">{m.scope}</span>}
                </div>
                <span className="device-sub" data-ts={String(m.sentAt)} title={new Date(m.sentAt).toISOString()}>
                  {formatShortTime(m.sentAt)}
                </span>
              </div>

              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.text}</div>

              {ctxLabel && ctxAt && (
                <div>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    onClick={() => panTo(ctxAt.lat, ctxAt.lng, 17)}
                  >
                    {ctxLabel}
                  </button>
                </div>
              )}

              <div
                className="device-sub"
                style={{ cursor: 'pointer' }}
                data-testid={LIR_TESTIDS.chatStatus(m.id)}
                onClick={() => setExpandedReceiptsId((prev) => (prev === m.id ? null : m.id))}
              >
                {delivery.text}
                {delivery.undeliveredOffline.length > 0 && (
                  <span style={{ color: 'var(--caution-30)' }}>
                    {' '}
                    · Not delivered to {delivery.undeliveredOffline.join(', ')} (offline)
                  </span>
                )}
              </div>

              {expandedReceiptsId === m.id && others.length > 0 && (
                <div style={{ fontSize: 11, borderTop: '1px solid var(--outline-primary)', paddingTop: 4 }}>
                  {others.map((rid) => {
                    const r = m.receipts[rid];
                    const name = state.participants[rid]?.name ?? rid;
                    return (
                      <div key={rid}>
                        {name}: {r?.ackedAt ? `Acked ${formatShortTime(r.ackedAt)}` : r?.seenAt ? `Seen ${formatShortTime(r.seenAt)}` : r?.deliveredAt ? `Delivered ${formatShortTime(r.deliveredAt)}` : 'Pending'}
                      </div>
                    );
                  })}
                </div>
              )}
            </li>
          );
        })}

        {pendingOutboxMessages.map((item) => {
          const payload = item.data as { text?: string; priority?: string };
          return (
            <li key={item.cmdId} className="lir-card" style={{ opacity: 0.75, borderStyle: 'dashed' }}>
              <div className="panel-title">
                <strong>You (queued)</strong>
                <span className="device-sub">
                  {item.status === 'failed' ? `Failed: ${item.error}` : 'Sending…'}
                </span>
              </div>
              <div>{payload.text}</div>
              {item.status === 'failed' && (
                <div className="lir-row-actions">
                  <button type="button" className="btn btn-small" onClick={() => retryOutboxItem(item.cmdId)}>
                    Retry
                  </button>
                  <button type="button" className="btn btn-small btn-danger" onClick={() => discardOutboxItem(item.cmdId)}>
                    Discard
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
