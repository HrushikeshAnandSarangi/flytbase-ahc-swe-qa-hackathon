import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { foldEvents, type IncidentEvent } from '@cockpit/protocol';
import { ApiHttpError, incidentApi } from '../api';
import { LiveMap } from '../components/LiveMap';
import { ReviewScrubber } from '../components/ReviewScrubber';
import { Timeline } from '../components/Timeline';
import { formatDurationHms, formatShortTime } from '../geo';
import { loadIdentityForIncident, loadReviewKey } from '../identity';
import { LIR_TESTIDS } from '../testids';

export function ReviewPage() {
  const { incidentId = '' } = useParams<{ incidentId: string }>();
  const [params] = useSearchParams();

  const storedId = useMemo(() => loadIdentityForIncident(incidentId), [incidentId]);
  const storedRk = useMemo(() => loadReviewKey(incidentId), [incidentId]);
  const rk = params.get('rk') ?? storedRk ?? undefined;
  const pk = !rk ? storedId?.participantKey : undefined;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [reviewMeta, setReviewMeta] = useState<Awaited<ReturnType<typeof incidentApi.getReview>> | null>(null);
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; count?: number; brokenAtSeq?: number } | null>(null);
  const [scrubTs, setScrubTs] = useState<number>(0);
  const [tab, setTab] = useState<'timeline' | 'whoknew' | 'report'>('timeline');

  const auth = useMemo(() => ({ rk, pk }), [rk, pk]);

  const runVerify = useCallback(async () => {
    try {
      const res = await incidentApi.verifyReview(incidentId, auth);
      setVerifyResult(res);
    } catch {
      setVerifyResult({ ok: false });
    }
  }, [incidentId, auth]);

  useEffect(() => {
    let active = true;
    if (!rk && !pk) {
      setLoading(false);
      setError({ status: 403, message: 'A review key or owner identity is required to view this record.' });
      return;
    }

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const meta = await incidentApi.getReview(incidentId, auth);
        const allEvents: IncidentEvent[] = [];
        let after = 0;
        while (true) {
          const page = await incidentApi.getReviewEvents(incidentId, auth, { after, limit: 1000 });
          if (page.events.length === 0) break;
          allEvents.push(...page.events);
          after = page.nextAfter;
          if (page.events.length < 1000) break;
        }
        const ver = await incidentApi.verifyReview(incidentId, auth);
        if (!active) return;
        setReviewMeta(meta);
        setEvents(allEvents);
        setVerifyResult(ver);
        setScrubTs(meta.meta.endedAt ?? meta.meta.startedAt);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiHttpError) {
          setError({ status: err.status, message: err.status === 409 ? 'Incident still active.' : err.message });
        } else {
          setError({ status: 500, message: (err as Error).message });
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();

    return () => {
      active = false;
    };
  }, [incidentId, rk, pk, auth]);

  const fullState = useMemo(() => foldEvents(events), [events]);
  const replayState = useMemo(() => {
    const upto = events.filter((e) => e.ts <= scrubTs);
    return foldEvents(upto);
  }, [events, scrubTs]);

  const hasNonMonotonicTs = useMemo(() => {
    for (let i = 1; i < events.length; i++) {
      if (events[i].ts < events[i - 1].ts) return true;
    }
    return false;
  }, [events]);

  if (loading) {
    return (
      <main className="lir-form-page">
        <div className="lir-form-card">Loading post-incident review…</div>
      </main>
    );
  }

  if (error || !reviewMeta) {
    const backHref = storedId?.joinToken ? `/i/${storedId.joinToken}` : '/';
    return (
      <main className="lir-form-page">
        <div className="lir-form-card">
          <h1 style={{ margin: 0, fontSize: 22 }}>
            {error?.status === 409 ? 'Incident still active' : 'Review unavailable'}
          </h1>
          <p className="muted" style={{ margin: 0 }}>{error?.message}</p>
          <Link to={backHref} className="btn lir-touch-btn" style={{ textDecoration: 'none' }}>
            {error?.status === 409 && storedId?.joinToken ? 'Back to incident room' : 'Home'}
          </Link>
        </div>
      </main>
    );
  }

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify({ meta: reviewMeta.meta, events }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${incidentId}-events.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="lir-room">
      <header className="lir-topbar">
        <div className="lir-topbar-left">
          <span className="lir-topbar-title">{reviewMeta.meta.title}</span>
          <span className="lir-tag" style={{ background: 'var(--primary-container)', color: 'var(--primary-50)' }}>
            READ-ONLY
          </span>
          <span className="lir-timer">
            Duration {formatDurationHms(reviewMeta.summary.durationMs)}
          </span>
          <span className="pill">{reviewMeta.summary.participantCount} participants</span>
          {hasNonMonotonicTs && <span className="lir-tag" style={{ background: 'var(--error-30)' }}>TS ANOMALY</span>}
        </div>

        <div className="lir-topbar-right">
          <button
            type="button"
            className="btn btn-small"
            data-testid={LIR_TESTIDS.reviewVerify}
            onClick={() => void runVerify()}
          >
            {verifyResult?.ok
              ? `Integrity verified ✓ (${verifyResult.count ?? events.length})`
              : verifyResult
                ? `Integrity failed ✗ (seq ${verifyResult.brokenAtSeq ?? '?'})`
                : 'Verify integrity'}
          </button>
          <button type="button" className="btn btn-small" onClick={handleDownloadJson}>
            Download JSON
          </button>
          <button type="button" className="btn btn-small" onClick={() => window.print()}>
            Print Report
          </button>
          <Link to="/" className="btn btn-small" style={{ textDecoration: 'none' }}>
            Home
          </Link>
        </div>
      </header>

      <div className="lir-main">
        {/* Left: Replay State Summary at T */}
        <aside className="lir-col-left">
          <div className="lir-section">
            <h2>State at {formatShortTime(scrubTs)}</h2>
            <div className="lir-card" style={{ fontSize: 12 }}>
              <div>Started: {formatShortTime(reviewMeta.meta.startedAt)}</div>
              <div>Ended: {reviewMeta.meta.endedAt ? formatShortTime(reviewMeta.meta.endedAt) : '—'}</div>
              <div>Replay Seq: #{replayState.lastSeq}</div>
              <div>
                Active Annotations:{' '}
                {Object.values(replayState.annotations).filter((a) => a.status === 'active').length}
              </div>
              <div>
                Superseded Annotations:{' '}
                {Object.values(replayState.annotations).filter((a) => a.status === 'superseded').length}
              </div>
            </div>

            <h2>Participants</h2>
            <ul className="lir-list">
              {reviewMeta.participantsSummary.map((p) => (
                <li key={p.id} className="lir-card" style={{ fontSize: 12 }}>
                  <strong>{p.name}</strong> ({p.org || p.role}) {p.isOwner ? '· OWNER' : ''}
                  <div className="device-sub">
                    Joined {formatShortTime(p.joinedAt)}
                    {p.leftAt ? ` · Left ${formatShortTime(p.leftAt)}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        {/* Center: Map + Scrubber */}
        <section className="lir-col-center">
          <LiveMap
            drawMode={null}
            draftPoints={[]}
            onMapPick={() => undefined}
            overrideState={replayState}
            readOnly
          />
          <div style={{ padding: 10, background: 'var(--bg-level-1)', borderTop: '1px solid var(--outline-primary)' }}>
            <ReviewScrubber
              startedAt={reviewMeta.meta.startedAt}
              endedAt={reviewMeta.meta.endedAt ?? reviewMeta.meta.startedAt + 1000}
              scrubTs={scrubTs}
              events={events}
              onChangeTs={setScrubTs}
            />
          </div>
        </section>

        {/* Right: Timeline / Who knew what when / Summary Report */}
        <aside className="lir-col-right" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="lir-tab-strip">
            <button type="button" className={tab === 'timeline' ? 'active' : ''} onClick={() => setTab('timeline')}>
              Timeline
            </button>
            <button type="button" className={tab === 'whoknew' ? 'active' : ''} onClick={() => setTab('whoknew')}>
              Who knew what
            </button>
            <button type="button" className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}>
              Report
            </button>
          </div>

          <div className="lir-section" style={{ flex: 1, overflowY: 'auto' }}>
            {tab === 'timeline' && (
              <Timeline
                events={events}
                fullState={fullState}
                onJumpToEvent={(ev) => setScrubTs(ev.ts)}
              />
            )}

            {tab === 'whoknew' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <strong style={{ fontSize: 13 }}>Messages &amp; Delivery Audit</strong>
                {Object.values(fullState.messages)
                  .sort((a, b) => a.sentAt - b.sentAt)
                  .map((m) => (
                    <div key={m.id} className="lir-card" style={{ fontSize: 12 }}>
                      <div>
                        <strong>{fullState.participants[m.from]?.name ?? m.from}</strong> at{' '}
                        {formatShortTime(m.sentAt)}: &ldquo;{m.text}&rdquo;
                      </div>
                      {m.audience.map((pid) => {
                        const r = m.receipts[pid];
                        return (
                          <div key={pid} className="device-sub">
                            → {fullState.participants[pid]?.name ?? pid}:{' '}
                            {r?.deliveredAt ? `delivered ${formatShortTime(r.deliveredAt)}` : 'not delivered'}
                            {r?.seenAt ? ` · seen ${formatShortTime(r.seenAt)}` : ''}
                            {r?.ackedAt ? ` · acked ${formatShortTime(r.ackedAt)}` : ''}
                          </div>
                        );
                      })}
                    </div>
                  ))}

                <strong style={{ fontSize: 13 }}>Shares &amp; Annotations</strong>
                {Object.values(fullState.shares).map((s) => (
                  <div key={s.id} className="lir-card" style={{ fontSize: 12 }}>
                    <strong>{fullState.participants[s.by]?.name ?? s.by}</strong> shared {s.kind} at{' '}
                    {formatShortTime(s.at)}: {s.caption}
                    {s.mediaId && (
                      <img
                        src={incidentApi.mediaUrl(incidentId, s.mediaId, auth)}
                        alt={s.caption || 'Review photo'}
                        style={{ width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 6 }}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === 'report' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                <h2 style={{ margin: 0 }}>Post-Incident Summary Report</h2>
                <div className="lir-card">
                  <div><strong>Title:</strong> {reviewMeta.meta.title}</div>
                  <div><strong>Started:</strong> {new Date(reviewMeta.meta.startedAt).toLocaleString()}</div>
                  <div><strong>Ended:</strong> {reviewMeta.meta.endedAt ? new Date(reviewMeta.meta.endedAt).toLocaleString() : '—'}</div>
                  <div><strong>Duration:</strong> {formatDurationHms(reviewMeta.summary.durationMs)}</div>
                  <div><strong>Events:</strong> {reviewMeta.summary.eventCount} (Integrity: {verifyResult?.ok ? 'Verified ✓' : 'Failed ✗'})</div>
                  <div><strong>Counts:</strong> {reviewMeta.summary.messageCount} messages, {reviewMeta.summary.shareCount} shares, {reviewMeta.summary.annotationCount} annotations, {reviewMeta.summary.alertCount} alerts</div>
                </div>
                <div className="lir-card">
                  <strong>No-Go &amp; Hazard History</strong>
                  {Object.values(fullState.annotations)
                    .filter((a) => a.kind === 'no_go' || a.kind === 'hazard')
                    .map((a) => (
                      <div key={a.id} className="device-sub">
                        {a.label} ({a.kind}, {a.status}) — created {formatShortTime(a.createdAt)}
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
