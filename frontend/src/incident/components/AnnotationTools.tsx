import { useState } from 'react';
import type { Annotation, AnnotationKind, ContextRef, GlobalPositionPayload, LatLng } from '@cockpit/protocol';
import { formatShortTime } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

export type DrawMode = 'point' | 'line' | 'area' | 'incident_loc' | null;

export const ANNOTATION_KINDS: Array<{ id: AnnotationKind; label: string; color: string }> = [
  { id: 'hazard', label: 'Hazard', color: '#f97316' },
  { id: 'no_go', label: 'No-go', color: '#ef4444' },
  { id: 'staging', label: 'Staging point', color: '#22c55e' },
  { id: 'search_area', label: 'Search area', color: '#3b82f6' },
  { id: 'route', label: 'Route', color: '#eab308' },
  { id: 'person', label: 'Person', color: '#ec4899' },
  { id: 'poi', label: 'Point of interest', color: '#a855f7' },
];

interface AnnotationToolsProps {
  drawMode: DrawMode;
  draftPoints: LatLng[];
  onSetDrawMode: (mode: DrawMode) => void;
  onClearDraft: () => void;
}

export function AnnotationTools({
  drawMode,
  draftPoints,
  onSetDrawMode,
  onClearDraft,
}: AnnotationToolsProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const panTo = useIncidentStore((s) => s.panTo);
  const showHistory = useIncidentStore((s) => s.showHistory);

  const [kind, setKind] = useState<AnnotationKind>('no_go');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [assignee, setAssignee] = useState('');
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  if (!state) return null;
  const me = participantId ? state.participants[participantId] : null;
  const canMoveIncident = Boolean(me && (me.isOwner || me.role === 'operator'));

  const buildContext = (at?: LatLng): ContextRef => {
    const gp = selectedDroneId
      ? (telemetry[selectedDroneId]?.global_position?.payload as GlobalPositionPayload | undefined)
      : undefined;
    return {
      at,
      droneId: selectedDroneId ?? undefined,
      droneAt: gp?.position
        ? { lat: gp.position.latitude, lng: gp.position.longitude, heightM: gp.position.height }
        : undefined,
      capturedAt: nowMs,
    };
  };

  const handleSave = async () => {
    const cleanLabel = label.trim() || ANNOTATION_KINDS.find((k) => k.id === kind)?.label || 'Marker';

    if (drawMode === 'incident_loc') {
      const pt = draftPoints[0];
      if (!pt) return;
      await sendCommand('incident.set_location', { lat: pt.lat, lng: pt.lng, label: cleanLabel });
      setLabel('');
      onClearDraft();
      onSetDrawMode(null);
      return;
    }

    if (editingId) {
      await sendCommand('annotation.update', {
        id: editingId,
        patch: { label: cleanLabel, note: note.trim(), kind, assignee: assignee || null },
      });
      setEditingId(null);
      setLabel('');
      setNote('');
      setAssignee('');
      return;
    }

    let geometry: Annotation['geometry'] | null = null;
    if (drawMode === 'point' && draftPoints.length >= 1) {
      geometry = { type: 'point', at: draftPoints[0] };
    } else if (drawMode === 'line' && draftPoints.length >= 2) {
      geometry = { type: 'line', points: draftPoints };
    } else if (drawMode === 'area' && draftPoints.length >= 3) {
      geometry = { type: 'area', ring: draftPoints };
    }
    if (!geometry) return;

    const anchor = draftPoints[0];
    await sendCommand('annotation.create', {
      kind,
      label: cleanLabel,
      note: note.trim(),
      geometry,
      supersedes: replacingId,
      assignee: kind === 'search_area' && assignee ? assignee : null,
      context: buildContext(anchor),
    });

    setReplacingId(null);
    setLabel('');
    setNote('');
    setAssignee('');
    onClearDraft();
    onSetDrawMode(null);
  };

  const startReplace = (ann: Annotation) => {
    setReplacingId(ann.id);
    setKind(ann.kind);
    setLabel(`${ann.label} v${ann.version + 1}`);
    setNote(ann.note);
    onClearDraft();
    onSetDrawMode(ann.geometry.type);
  };

  const startPointAtMe = () => {
    if (!me?.location) return;
    onClearDraft();
    onSetDrawMode('point');
    void sendCommand('annotation.create', {
      kind,
      label: label.trim() || 'Marked at my location',
      note: note.trim(),
      geometry: { type: 'point', at: { lat: me.location.lat, lng: me.location.lng } },
      supersedes: replacingId,
      context: buildContext({ lat: me.location.lat, lng: me.location.lng }),
    });
    setReplacingId(null);
    setLabel('');
    setNote('');
    onSetDrawMode(null);
  };

  const annotations = Object.values(state.annotations)
    .filter((a) => showHistory || a.status === 'active')
    .sort((a, b) => b.createdAt - a.createdAt);

  const canFinish =
    (drawMode === 'point' && draftPoints.length >= 1) ||
    (drawMode === 'incident_loc' && draftPoints.length >= 1) ||
    (drawMode === 'line' && draftPoints.length >= 2) ||
    (drawMode === 'area' && draftPoints.length >= 3);

  return (
    <div className="lir-section">
      <h2>Map Markup</h2>

      <div className="lir-row-actions">
        <button
          type="button"
          className={`btn btn-small lir-touch-btn ${drawMode === 'point' ? 'btn-primary' : ''}`}
          data-testid={LIR_TESTIDS.toolPoint}
          onClick={() => {
            onClearDraft();
            onSetDrawMode(drawMode === 'point' ? null : 'point');
          }}
        >
          Point
        </button>
        <button
          type="button"
          className={`btn btn-small lir-touch-btn ${drawMode === 'line' ? 'btn-primary' : ''}`}
          data-testid={LIR_TESTIDS.toolLine}
          onClick={() => {
            onClearDraft();
            onSetDrawMode(drawMode === 'line' ? null : 'line');
          }}
        >
          Line
        </button>
        <button
          type="button"
          className={`btn btn-small lir-touch-btn ${drawMode === 'area' ? 'btn-primary' : ''}`}
          data-testid={LIR_TESTIDS.toolArea}
          onClick={() => {
            onClearDraft();
            onSetDrawMode(drawMode === 'area' ? null : 'area');
          }}
        >
          Area
        </button>
        {canMoveIncident && (
          <button
            type="button"
            className={`btn btn-small lir-touch-btn ${drawMode === 'incident_loc' ? 'btn-primary' : ''}`}
            onClick={() => {
              onClearDraft();
              onSetDrawMode(drawMode === 'incident_loc' ? null : 'incident_loc');
            }}
          >
            Set Incident
          </button>
        )}
      </div>

      {(drawMode !== null || editingId !== null) && (
        <div className="lir-card">
          {replacingId && <div className="device-sub">Replacing annotation <code>{replacingId}</code></div>}
          {drawMode !== 'incident_loc' && (
            <select
              className="lir-select"
              data-testid={LIR_TESTIDS.annKind}
              value={kind}
              onChange={(e) => setKind(e.target.value as AnnotationKind)}
            >
              {ANNOTATION_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          )}
          <input
            className="lir-input"
            data-testid={LIR_TESTIDS.annLabel}
            maxLength={80}
            placeholder={drawMode === 'incident_loc' ? 'Incident location label' : 'Label (e.g., Tank 3 no-go)'}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          {drawMode !== 'incident_loc' && (
            <input
              className="lir-input"
              maxLength={500}
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
          {kind === 'search_area' && drawMode !== 'incident_loc' && (
            <select className="lir-select" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Unassigned section</option>
              {Object.values(state.participants)
                .filter((p) => p.presence === 'joined')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    Assign: {p.name} ({p.org || p.role})
                  </option>
                ))}
            </select>
          )}
          {drawMode && (
            <div className="device-sub">
              Tap map to add points ({draftPoints.length} selected
              {drawMode === 'line' ? ', min 2' : drawMode === 'area' ? ', min 3' : ', min 1'}).
            </div>
          )}
          <div className="lir-row-actions">
            {drawMode === 'point' && me?.location && (
              <button type="button" className="btn btn-small lir-touch-btn" onClick={startPointAtMe}>
                At my location
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary btn-small lir-touch-btn"
              data-testid={LIR_TESTIDS.annSave}
              disabled={!editingId && !canFinish}
              onClick={() => void handleSave()}
            >
              {editingId ? 'Save changes' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn-small lir-touch-btn"
              onClick={() => {
                setReplacingId(null);
                setEditingId(null);
                onClearDraft();
                onSetDrawMode(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <ul className="lir-list" data-count={String(annotations.length)}>
        {annotations.map((ann) => {
          const author = state.participants[ann.createdBy]?.name ?? 'Someone';
          const anchor =
            ann.geometry.type === 'point'
              ? ann.geometry.at
              : ann.geometry.type === 'line'
                ? ann.geometry.points[0]
                : ann.geometry.ring[0];
          const canModify = Boolean(me && (ann.createdBy === me.id || me.isOwner));
          const assigneeName = ann.assignee ? state.participants[ann.assignee]?.name : null;

          return (
            <li
              key={ann.id}
              className="lir-card"
              style={{ opacity: ann.status === 'active' ? 1 : 0.45 }}
              data-testid={LIR_TESTIDS.annListItem(ann.id)}
            >
              <div
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  if (anchor) panTo(anchor.lat, anchor.lng, 17);
                }}
              >
                <div className="lir-row-actions">
                  <strong style={{ textDecoration: ann.status === 'superseded' ? 'line-through' : 'none' }}>
                    {ann.label || ann.kind}
                  </strong>
                  <span className="lir-tag">{ann.kind}</span>
                  {ann.status !== 'active' && <span className="lir-tag">{ann.status}</span>}
                </div>
                <div className="device-sub">
                  set by {author} · {formatShortTime(ann.updatedAt ?? ann.createdAt)}
                  {assigneeName ? ` · assigned to ${assigneeName}` : ''}
                </div>
                {ann.status === 'superseded' && (
                  <div className="device-sub">Replaced — no longer applies</div>
                )}
                {ann.note && <div style={{ fontSize: 12, marginTop: 4 }}>{ann.note}</div>}
              </div>

              {ann.status === 'active' && (
                <div className="lir-row-actions">
                  {canModify && (
                    <>
                      <button
                        type="button"
                        className="btn btn-small"
                        data-testid={LIR_TESTIDS.annReplace}
                        onClick={() => startReplace(ann)}
                      >
                        Replace boundary
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => {
                          setEditingId(ann.id);
                          setKind(ann.kind);
                          setLabel(ann.label);
                          setNote(ann.note);
                          setAssignee(ann.assignee ?? '');
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-small btn-danger"
                        data-testid={LIR_TESTIDS.annRemove}
                        onClick={() => void sendCommand('annotation.remove', { id: ann.id })}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
