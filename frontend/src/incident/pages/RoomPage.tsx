import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { LatLng } from '@cockpit/protocol';
import { AnnotationTools, type DrawMode } from '../components/AnnotationTools';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { DrawerSheet } from '../components/DrawerSheet';
import { LiveMap } from '../components/LiveMap';
import { ParticipantList } from '../components/ParticipantList';
import { TopBar } from '../components/TopBar';
import { useFreshnessTicker } from '../freshness';
import { clearIdentityForToken, loadIdentityForToken, loadReviewKey, type StoredIdentity } from '../identity';
import { useParticipantLocationSender } from '../location-sender';
import { incidentSocket, useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { JoinPage } from './JoinPage';

type MobileTab = 'map' | 'drones' | 'people' | 'chat' | 'more';
type DesktopRightTab = 'chat' | 'requests' | 'maptools' | 'briefing';

export function RoomPage() {
  const { joinToken = '' } = useParams<{ joinToken: string }>();
  const [identity, setIdentity] = useState<StoredIdentity | null>(() => loadIdentityForToken(joinToken));
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [rightTab, setRightTab] = useState<DesktopRightTab>('maptools');
  const [drawMode, setDrawMode] = useState<DrawMode>(null);
  const [draftPoints, setDraftPoints] = useState<LatLng[]>([]);
  const [fabOpen, setFabOpen] = useState(false);

  const state = useIncidentStore((s) => s.state);
  const endedReason = useIncidentStore((s) => s.endedReason);
  const authError = useIncidentStore((s) => s.authError);
  const toasts = useIncidentStore((s) => s.toasts);
  const dismissToast = useIncidentStore((s) => s.dismissToast);
  const connectSession = useIncidentStore((s) => s.connectSession);
  const disconnectSession = useIncidentStore((s) => s.disconnectSession);
  const recomputeFreshness = useIncidentStore((s) => s.recomputeFreshness);

  const devLoc = useParticipantLocationSender(Boolean(identity && state?.meta.status === 'active'));

  useEffect(() => {
    setIdentity(loadIdentityForToken(joinToken));
  }, [joinToken]);

  useEffect(() => {
    if (!identity) return;
    connectSession({
      incidentId: identity.incidentId,
      joinToken: identity.joinToken,
      participantId: identity.participantId,
      participantKey: identity.participantKey,
    });
    return () => {
      disconnectSession();
    };
  }, [identity, connectSession, disconnectSession]);

  useEffect(() => {
    if (authError === 'unauthorized' && joinToken) {
      clearIdentityForToken(joinToken);
      setIdentity(null);
    }
  }, [authError, joinToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileTab('map');
        setFabOpen(false);
        setDrawMode(null);
        setDraftPoints([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tick = useCallback(() => {
    recomputeFreshness();
  }, [recomputeFreshness]);
  useFreshnessTicker(tick, Boolean(identity));

  const handleMapPick = useCallback(
    (pt: LatLng) => {
      if (drawMode === 'point' || drawMode === 'incident_loc') {
        setDraftPoints([pt]);
      } else if (drawMode === 'line' || drawMode === 'area') {
        setDraftPoints((prev) => [...prev, pt]);
      }
    },
    [drawMode],
  );

  if (!identity) {
    return (
      <JoinPage
        joinToken={joinToken}
        onJoined={(id) => {
          setIdentity(id);
        }}
      />
    );
  }

  if (endedReason || state?.meta.status === 'ended') {
    const rk = loadReviewKey(identity.incidentId);
    const reviewHref = rk ? `/review/${identity.incidentId}?rk=${encodeURIComponent(rk)}` : `/review/${identity.incidentId}`;
    return (
      <main className="lir-form-page">
        <div className="lir-form-card">
          <h1 style={{ margin: 0, fontSize: 22 }} data-testid={LIR_TESTIDS.roomStatus}>
            Incident Ended
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            {endedReason ?? 'This incident has ended and live access has closed.'}
          </p>
          <div className="lir-row-actions">
            <Link to={reviewHref} className="btn btn-primary lir-touch-btn" style={{ textDecoration: 'none' }}>
              Open Review
            </Link>
            <Link to="/" className="btn lir-touch-btn" style={{ textDecoration: 'none' }}>
              Home
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="lir-room">
      <TopBar onOpenBriefing={() => setRightTab('briefing')} />
      <ConnectionBanner />

      {toasts.length > 0 && (
        <div className="lir-toasts">
          {toasts.map((t) => (
            <div key={t.id} className="lir-toast">
              <span>{t.text}</span>
              <button type="button" className="btn btn-small" onClick={() => dismissToast(t.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {devLoc.devMode && (
        <div className="lir-section" style={{ background: '#1e1b4b', borderBottom: '1px solid var(--outline-primary)' }}>
          <div className="lir-row-actions">
            <strong>DEV HARNESS</strong>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => devLoc.setPaused((v) => !v)}
            >
              {devLoc.paused ? 'Resume GPS' : 'Pause GPS'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => incidentSocket.simulateOfflineDrop()}
            >
              Drop socket
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => incidentSocket.reconnectManual()}
            >
              Reconnect socket
            </button>
            <label style={{ fontSize: 12 }}>
              Rate ms:
              <input
                type="number"
                value={devLoc.rateMs}
                onChange={(e) => devLoc.setRateMs(Math.max(1000, Number(e.target.value) || 3000))}
                style={{ width: 70, marginLeft: 4 }}
              />
            </label>
          </div>
        </div>
      )}

      <div className="lir-main">
        {/* Left column (desktop >= 1024px) */}
        <aside className="lir-col-left">
          <ParticipantList />
          <div className="lir-section">
            <h2>Drones ({Object.values(state?.drones ?? {}).filter((d) => d.detachedAt === null).length})</h2>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Drone telemetry &amp; video panel arrives in Phase 6.
            </p>
          </div>
        </aside>

        {/* Center Map */}
        <section className="lir-col-center">
          <LiveMap drawMode={drawMode} draftPoints={draftPoints} onMapPick={handleMapPick} />

          {/* Mobile floating action button */}
          <div
            className="lir-mobile-fab-wrap"
            style={{ position: 'absolute', right: 12, bottom: 14, zIndex: 460 }}
          >
            {fabOpen && (
              <div className="panel" style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-small lir-touch-btn"
                  onClick={() => {
                    setFabOpen(false);
                    setDraftPoints([]);
                    setDrawMode('point');
                    setMobileTab('more');
                  }}
                >
                  Point out a place
                </button>
                <button
                  type="button"
                  className="btn btn-small lir-touch-btn"
                  onClick={() => {
                    setFabOpen(false);
                    setDraftPoints([]);
                    setDrawMode('area');
                    setMobileTab('more');
                  }}
                >
                  Draw an area
                </button>
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary lir-touch-btn"
              style={{ borderRadius: 999, padding: '10px 16px' }}
              onClick={() => setFabOpen((v) => !v)}
            >
              {fabOpen ? '×' : '+ Add'}
            </button>
          </div>

          {mobileTab !== 'map' && (
            <DrawerSheet
              title={
                mobileTab === 'people'
                  ? 'People'
                  : mobileTab === 'drones'
                    ? 'Drones'
                    : mobileTab === 'chat'
                      ? 'Chat'
                      : 'Map Tools & More'
              }
              onClose={() => setMobileTab('map')}
            >
              {mobileTab === 'people' && <ParticipantList />}
              {mobileTab === 'drones' && <p className="muted">Drones panel arrives in Phase 6.</p>}
              {mobileTab === 'chat' && <p className="muted">Chat panel arrives in Phase 7.</p>}
              {mobileTab === 'more' && (
                <AnnotationTools
                  drawMode={drawMode}
                  draftPoints={draftPoints}
                  onSetDrawMode={(m) => setDrawMode(m)}
                  onClearDraft={() => setDraftPoints([])}
                />
              )}
            </DrawerSheet>
          )}
        </section>

        {/* Right column (tablet & desktop) */}
        <aside className="lir-col-right">
          <div className="lir-tab-strip">
            <button type="button" className={rightTab === 'maptools' ? 'active' : ''} onClick={() => setRightTab('maptools')}>
              Map Tools
            </button>
            <button type="button" className={rightTab === 'chat' ? 'active' : ''} onClick={() => setRightTab('chat')}>
              Chat
            </button>
            <button type="button" className={rightTab === 'requests' ? 'active' : ''} onClick={() => setRightTab('requests')}>
              Requests
            </button>
            <button type="button" className={rightTab === 'briefing' ? 'active' : ''} onClick={() => setRightTab('briefing')}>
              Briefing
            </button>
          </div>
          {rightTab === 'maptools' && (
            <AnnotationTools
              drawMode={drawMode}
              draftPoints={draftPoints}
              onSetDrawMode={(m) => setDrawMode(m)}
              onClearDraft={() => setDraftPoints([])}
            />
          )}
          {rightTab !== 'maptools' && (
            <div className="lir-section">
              <p className="muted">
                {rightTab === 'chat' && 'Chat & photo sharing arrive in Phase 7.'}
                {rightTab === 'requests' && 'Drone requests inbox arrives in Phase 7.'}
                {rightTab === 'briefing' && 'Late-join briefing arrives in Phase 8.'}
              </p>
            </div>
          )}
        </aside>
      </div>

      {/* Bottom tab bar (phone < 768px) */}
      <nav className="lir-mobile-tabs" aria-label="Room sections">
        {(
          [
            { id: 'map', label: 'Map', tid: LIR_TESTIDS.tabMap },
            { id: 'drones', label: 'Drones', tid: LIR_TESTIDS.tabDrones },
            { id: 'people', label: 'People', tid: LIR_TESTIDS.tabPeople },
            { id: 'chat', label: 'Chat', tid: LIR_TESTIDS.tabChat },
            { id: 'more', label: 'More', tid: LIR_TESTIDS.tabMore },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={t.tid}
            className={`lir-mobile-tab ${mobileTab === t.id ? 'active' : ''}`}
            onClick={() => setMobileTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
