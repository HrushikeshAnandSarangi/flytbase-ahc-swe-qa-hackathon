import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CreateIncidentResponse, DeviceInfo, LatLng } from '@cockpit/protocol';
import { ApiHttpError, incidentApi } from '../api';
import { QrCode } from '../components/QrCode';
import { saveIdentity, saveReviewKey } from '../identity';
import { createUuid } from '../outbox';
import { LIR_TESTIDS } from '../testids';

export function StartPage() {
  const [title, setTitle] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerOrg, setOwnerOrg] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [location, setLocation] = useState<LatLng | null>({ lat: 18.5613, lng: 73.6944 });
  const [useLocation, setUseLocation] = useState(false);
  const [drones, setDrones] = useState<DeviceInfo[]>([]);
  const [selectedDrones, setSelectedDrones] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateIncidentResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const clientStartId = useMemo(() => createUuid(), []);

  useEffect(() => {
    void incidentApi
      .getDevices()
      .then((res) => setDrones(res.devices.filter((d) => d.type === 'drone')))
      .catch(() => setDrones([]));
  }, []);

  const toggleDrone = (id: string) => {
    setSelectedDrones((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setUseLocation(true);
      },
      () => setError('Unable to read current location'),
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await incidentApi.createIncident({
        title: title.trim(),
        ownerName: ownerName.trim(),
        ownerOrg: ownerOrg.trim(),
        ownerRole: 'operator',
        location: useLocation && location ? { ...location, label: locationLabel.trim() || undefined } : undefined,
        droneIds: selectedDrones,
        clientStartId,
      });
      saveIdentity({
        incidentId: res.incidentId,
        participantId: res.participantId,
        participantKey: res.participantKey,
        name: ownerName.trim(),
        joinToken: res.joinToken,
      });
      saveReviewKey(res.incidentId, res.reviewKey);
      setCreated(res);
    } catch (err) {
      setError(err instanceof ApiHttpError ? err.message : (err as Error).message);
      setSubmitting(false);
    }
  };

  if (created) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const fullJoinUrl = `${origin}${created.joinUrlPath}`;
    const fullReviewUrl = `${origin}${created.reviewUrlPath}`;

    return (
      <main className="lir-form-page">
        <div className="lir-form-card">
          <h1 style={{ margin: 0, fontSize: 22 }}>Incident Ready</h1>
          <p className="muted" style={{ margin: 0 }}>
            Share the join link with responders. Anyone with this link can join without an account.
          </p>

          <div className="lir-copy-box">
            <strong>Join link</strong>
            <code data-testid={LIR_TESTIDS.startJoinLink}>{fullJoinUrl}</code>
            <div className="lir-row-actions">
              <button
                type="button"
                className="btn btn-primary lir-touch-btn"
                data-testid={LIR_TESTIDS.startCopyLink}
                onClick={() => {
                  void navigator.clipboard?.writeText(fullJoinUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                <button
                  type="button"
                  className="btn lir-touch-btn"
                  onClick={() => void navigator.share({ title: title || 'Live Incident', url: fullJoinUrl })}
                >
                  Share
                </button>
              )}
            </div>
            <QrCode value={fullJoinUrl} testId={LIR_TESTIDS.startQrCode} />
          </div>

          <div className="lir-copy-box">
            <strong>Review link (keep this — needed to review after the incident ends)</strong>
            <code data-testid={LIR_TESTIDS.startReviewLink}>{fullReviewUrl}</code>
          </div>

          <div className="lir-row-actions">
            <Link
              to={created.joinUrlPath}
              className="btn btn-primary lir-touch-btn"
              style={{ flex: 1, textDecoration: 'none' }}
              data-testid={LIR_TESTIDS.startOpenRoom}
            >
              Open incident room
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="lir-form-page">
      <form className="lir-form-card" onSubmit={(e) => void handleSubmit(e)}>
        <div className="lir-row-actions" style={{ justifyContent: 'space-between' }}>
          <h1 style={{ margin: 0, fontSize: 22 }}>Start an incident</h1>
          <Link to="/" className="btn btn-small btn-ghost">Back</Link>
        </div>

        {error && <div className="lir-error-box">{error}</div>}

        <div className="lir-field">
          <label htmlFor="start-title">Incident title *</label>
          <input
            id="start-title"
            className="lir-input"
            data-testid={LIR_TESTIDS.startTitle}
            required
            maxLength={80}
            placeholder="e.g., Warehouse fire — Sector 4"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="lir-field">
          <label htmlFor="start-name">Your name *</label>
          <input
            id="start-name"
            className="lir-input"
            data-testid={LIR_TESTIDS.startName}
            required
            maxLength={60}
            placeholder="e.g., Asha"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
          />
        </div>

        <div className="lir-field">
          <label htmlFor="start-org">Your organisation</label>
          <input
            id="start-org"
            className="lir-input"
            data-testid={LIR_TESTIDS.startOrg}
            maxLength={60}
            placeholder="e.g., Site ops"
            value={ownerOrg}
            onChange={(e) => setOwnerOrg(e.target.value)}
          />
        </div>

        <div className="lir-field">
          <label>
            <input
              type="checkbox"
              checked={useLocation}
              onChange={(e) => setUseLocation(e.target.checked)}
              style={{ marginRight: 8 }}
            />
            Set initial incident location
          </label>
          {useLocation && location && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                type="number"
                step="0.000001"
                className="lir-input"
                aria-label="Incident latitude"
                value={location.lat}
                onChange={(e) => setLocation({ ...location, lat: Number(e.target.value) })}
              />
              <input
                type="number"
                step="0.000001"
                className="lir-input"
                aria-label="Incident longitude"
                value={location.lng}
                onChange={(e) => setLocation({ ...location, lng: Number(e.target.value) })}
              />
              <input
                className="lir-input"
                style={{ gridColumn: '1 / -1' }}
                placeholder="Location label (e.g., Tank 3)"
                maxLength={80}
                value={locationLabel}
                onChange={(e) => setLocationLabel(e.target.value)}
              />
              <button type="button" className="btn btn-small lir-touch-btn" onClick={handleUseMyLocation}>
                Use my location
              </button>
            </div>
          )}
        </div>

        <div className="lir-field">
          <label>Drones to include</label>
          {drones.length === 0 ? (
            <div className="muted">No drones detected from simulator (you can attach later).</div>
          ) : (
            <div className="lir-drone-checklist">
              {drones.map((d) => (
                <label key={d.id} className="lir-check-row">
                  <input
                    type="checkbox"
                    data-testid={LIR_TESTIDS.startDrone(d.id)}
                    checked={selectedDrones.includes(d.id)}
                    onChange={() => toggleDrone(d.id)}
                  />
                  <span>
                    <strong>{d.name}</strong> <span className="muted">({d.id})</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <button
          type="submit"
          className="btn btn-primary lir-btn-xl"
          disabled={submitting || !title.trim() || !ownerName.trim()}
          data-testid={LIR_TESTIDS.startSubmit}
        >
          {submitting ? 'Starting…' : 'Start incident'}
        </button>
      </form>
    </main>
  );
}
