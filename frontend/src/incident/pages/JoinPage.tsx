import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { JoinInfoResponse, ParticipantRole } from '@cockpit/protocol';
import { ApiHttpError, incidentApi } from '../api';
import { loadLastProfile, saveIdentity, saveLastProfile, type StoredIdentity } from '../identity';
import { createUuid } from '../outbox';
import { LIR_TESTIDS } from '../testids';

interface JoinPageProps {
  joinToken: string;
  onJoined: (identity: StoredIdentity) => void;
}

const COMMON_ORGS = ['Fire', 'Police', 'EMS', 'Site security', 'Utility', 'Management'];

export function JoinPage({ joinToken, onJoined }: JoinPageProps) {
  const last = useMemo(() => loadLastProfile(), []);
  const [info, setInfo] = useState<JoinInfoResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState(last.name);
  const [org, setOrg] = useState(last.org);
  const [role, setRole] = useState<ParticipantRole>(last.role);
  const [joining, setJoining] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const joiningRef = useRef(false);
  const clientJoinId = useMemo(() => createUuid(), [joinToken]);

  useEffect(() => {
    void incidentApi.getFlags().then((r) => setFlags(r.flags)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    void incidentApi
      .getJoinInfo(joinToken)
      .then((res) => {
        if (active) setInfo(res);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiHttpError && err.status === 410) {
          setLoadError('This incident has ended.');
        } else {
          setLoadError("This link isn't valid.");
        }
      });
    return () => {
      active = false;
    };
  }, [joinToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const doubleJoinBug = flags.double_join_bug === true;
    if (!doubleJoinBug && (joiningRef.current || joining)) return;
    if (!name.trim()) {
      setSubmitError('Please enter your name.');
      return;
    }
    if (!doubleJoinBug) {
      joiningRef.current = true;
      setJoining(true);
    }
    setSubmitError(null);
    try {
      const cleanName = name.trim();
      const cleanOrg = org.trim();
      const res = await incidentApi.joinIncident(joinToken, {
        name: cleanName,
        org: cleanOrg,
        role,
        clientJoinId,
      });
      saveLastProfile({ name: cleanName, org: cleanOrg, role });
      const identity: StoredIdentity = {
        incidentId: res.incidentId,
        participantId: res.participantId,
        participantKey: res.participantKey,
        name: cleanName,
        joinToken,
      };
      saveIdentity(identity);
      onJoined(identity);
    } catch (err) {
      joiningRef.current = false;
      setJoining(false);
      setSubmitError(err instanceof ApiHttpError ? err.message : (err as Error).message);
    }
  };

  if (loadError) {
    return (
      <main className="lir-form-page">
        <div className="lir-form-card">
          <h1 style={{ margin: 0, fontSize: 22 }} data-testid={LIR_TESTIDS.joinError}>
            {loadError}
          </h1>
          <Link to="/" className="btn lir-touch-btn" style={{ textDecoration: 'none' }}>
            Back to home
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="lir-form-page">
      <form className="lir-form-card" onSubmit={(e) => void handleSubmit(e)}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }} data-testid={LIR_TESTIDS.joinTitle}>
            {info ? info.title : 'Loading incident…'}
          </h1>
          {info && (
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {info.participantCount} {info.participantCount === 1 ? 'person' : 'people'} here · {info.drones}{' '}
              {info.drones === 1 ? 'drone' : 'drones'}
            </p>
          )}
        </div>

        {submitError && (
          <div className="lir-error-box" data-testid={LIR_TESTIDS.joinError}>
            {submitError}
          </div>
        )}

        <div className="lir-field">
          <label htmlFor="join-name">Your name *</label>
          <input
            id="join-name"
            className="lir-input"
            data-testid={LIR_TESTIDS.joinName}
            required
            maxLength={60}
            placeholder="e.g., Ravi"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="lir-field">
          <label htmlFor="join-org">Organisation (optional)</label>
          <input
            id="join-org"
            list="lir-org-options"
            className="lir-input"
            data-testid={LIR_TESTIDS.joinOrg}
            maxLength={60}
            placeholder="e.g., Fire Dept"
            value={org}
            onChange={(e) => setOrg(e.target.value)}
          />
          <datalist id="lir-org-options">
            {COMMON_ORGS.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </div>

        <div className="lir-field">
          <label>Your role</label>
          <div className="lir-role-grid">
            {(
              [
                { id: 'field', label: "I'm on site" },
                { id: 'operator', label: "I'm a drone operator" },
                { id: 'remote', label: "I'm remote" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={LIR_TESTIDS.joinRole(opt.id)}
                className={`lir-role-btn ${role === opt.id ? 'selected' : ''}`}
                onClick={() => setRole(opt.id)}
              >
                <span>{opt.label}</span>
                {role === opt.id && <span>✓</span>}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          className="btn btn-primary lir-btn-xl"
          disabled={(!flags.double_join_bug && joining) || !info || !name.trim()}
          data-testid={LIR_TESTIDS.joinSubmit}
        >
          {joining ? 'Joining…' : 'Join incident'}
        </button>
      </form>
    </main>
  );
}
