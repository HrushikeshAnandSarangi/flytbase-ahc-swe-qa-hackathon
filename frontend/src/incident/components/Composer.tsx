import { useEffect, useRef, useState } from 'react';
import type { ContextRef, GlobalPositionPayload, MessageScope } from '@cockpit/protocol';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

interface ComposerProps {
  scope: MessageScope;
  recipients: string[];
  onChangeScope: (scope: MessageScope) => void;
  onToggleRecipient: (id: string) => void;
}

export function Composer({ scope, recipients, onChangeScope, onToggleRecipient }: ComposerProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const sendCommand = useIncidentStore((s) => s.sendCommand);

  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [attachContext, setAttachContext] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!state) return null;
  const others = Object.values(state.participants).filter((p) => p.presence === 'joined' && p.id !== participantId);
  const me = participantId ? state.participants[participantId] : null;

  const buildContext = (): ContextRef | null => {
    if (!attachContext) return null;
    const gp = selectedDroneId
      ? (telemetry[selectedDroneId]?.global_position?.payload as GlobalPositionPayload | undefined)
      : undefined;
    const myLoc = me?.location ? { lat: me.location.lat, lng: me.location.lng } : undefined;
    const incLoc = state.meta.location ? { lat: state.meta.location.lat, lng: state.meta.location.lng } : undefined;
    const at = myLoc ?? (gp?.position ? { lat: gp.position.latitude, lng: gp.position.longitude } : incLoc);
    return {
      at,
      droneId: selectedDroneId ?? undefined,
      droneAt: gp?.position
        ? { lat: gp.position.latitude, lng: gp.position.longitude, heightM: gp.position.height }
        : undefined,
      capturedAt: nowMs,
    };
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    if (scope !== 'all' && recipients.length === 0) return;

    void sendCommand('message.send', {
      scope,
      recipients: scope === 'all' ? [] : recipients,
      text: clean,
      priority: urgent ? 'urgent' : 'normal',
      context: buildContext(),
    });
    setText('');
    setUrgent(false);
  };

  return (
    <form className="lir-card" onSubmit={handleSend} style={{ gap: 8 }}>
      <div className="lir-row-actions">
        {(['all', 'direct', 'group'] as const).map((sc) => (
          <button
            key={sc}
            type="button"
            className={`btn btn-small ${scope === sc ? 'btn-primary' : ''}`}
            onClick={() => onChangeScope(sc)}
          >
            {sc === 'all' ? 'Everyone' : sc === 'direct' ? 'Direct' : 'Group'}
          </button>
        ))}
      </div>

      {scope !== 'all' && (
        <div className="lir-row-actions">
          {others.length === 0 ? (
            <span className="device-sub">No other joined participants</span>
          ) : (
            others.map((p) => {
              const sel = recipients.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-small ${sel ? 'btn-primary' : ''}`}
                  onClick={() => onToggleRecipient(p.id)}
                >
                  {p.name}
                </button>
              );
            })
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          ref={inputRef}
          className="lir-input"
          data-testid={LIR_TESTIDS.chatInput}
          maxLength={2000}
          placeholder="Write a message… (/ to focus)"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-primary lir-touch-btn"
          data-testid={LIR_TESTIDS.chatSend}
          disabled={!text.trim() || (scope !== 'all' && recipients.length === 0)}
        >
          Send
        </button>
      </div>

      <div className="lir-row-actions" style={{ justifyContent: 'space-between', fontSize: 12 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          <span style={{ color: urgent ? 'var(--error-50)' : 'inherit', fontWeight: urgent ? 700 : 400 }}>
            Urgent (requires ACK)
          </span>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={attachContext} onChange={(e) => setAttachContext(e.target.checked)} />
          <span>Attach location</span>
        </label>
      </div>
    </form>
  );
}
