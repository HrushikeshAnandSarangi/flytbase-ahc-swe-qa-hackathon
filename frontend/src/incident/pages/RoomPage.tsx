import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { DrawerSheet } from '../components/DrawerSheet';
import { ParticipantList } from '../components/ParticipantList';
import { TopBar } from '../components/TopBar';
import { useFreshnessTicker } from '../freshness';
import { clearIdentityForToken, loadIdentityForToken, loadReviewKey, type StoredIdentity } from '../identity';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { JoinPage } from './JoinPage';

type MobileTab = 'map' | 'drones' | 'people' | 'chat' | 'more';
type DesktopRightTab = 'chat' | 'requests' | 'briefing';

export function RoomPage() {
  const { joinToken = '' } = useParams<{ joinToken: string }>();
  const [identity, setIdentity] = useState<StoredIdentity | null>(() => loadIdentityForToken(joinToken));
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [rightTab, setRightTab] = useState<DesktopRightTab>('chat');

  const state = useIncidentStore((s) => s.state);
  const endedReason = useIncidentStore((s) => s.endedReason);
  const authError = useIncidentStore((s) => s.authError);
  const toasts = useIncidentStore((s) => s.toasts);
  const dismissToast = useIncidentStore((s) => s.dismissToast);
  const connectSession = useIncidentStore((s) => s.connectSession);
  const disconnectSession = useIncidentStore((s) => s.disconnectSession);
  const recomputeFreshness = useIncidentStore((s) => s.recomputeFreshness);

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

  // If participant left or key was rejected as unauthorized (not ended), allow re-join
  useEffect(() => {
    if (authError === 'unauthorized' && joinToken) {
      clearIdentityForToken(joinToken);
      setIdentity(null);
    }
  }, [authError, joinToken]);

  const tick = useCallback(() => {
    recomputeFreshness();
  }, [recomputeFreshness]);
  useFreshnessTicker(tick, Boolean(identity));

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

      <div className="lir-main">
        {/* Left column (desktop >= 1024px) */}
        <aside className="lir-col-left">
          <ParticipantList />
          <div className="lir-section">
            <h2>Drones ({Object.values(state?.drones ?? {}).filter((d) => d.detachedAt === null).length})</h2>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Drone telemetry & video panel arrives in Phase 6.
            </p>
          </div>
        </aside>

        {/* Center Map */}
        <section className="lir-col-center">
          <div className="lir-map-wrap" data-testid="map-placeholder">
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--text-2)' }}>
              <span>LiveMap initializes in Phase 5</span>
            </div>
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
                      : 'More'
              }
              onClose={() => setMobileTab('map')}
            >
              {mobileTab === 'people' && <ParticipantList />}
              {mobileTab === 'drones' && <p className="muted">Drones panel arrives in Phase 6.</p>}
              {mobileTab === 'chat' && <p className="muted">Chat panel arrives in Phase 7.</p>}
              {mobileTab === 'more' && <p className="muted">Briefing & feed arrive in Phase 8.</p>}
            </DrawerSheet>
          )}
        </section>

        {/* Right column (tablet & desktop) */}
        <aside className="lir-col-right">
          <div className="lir-tab-strip">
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
          <div className="lir-section">
            <p className="muted">
              {rightTab === 'chat' && 'Chat & photo sharing arrive in Phase 7.'}
              {rightTab === 'requests' && 'Drone requests inbox arrives in Phase 7.'}
              {rightTab === 'briefing' && 'Late-join briefing arrives in Phase 8.'}
            </p>
          </div>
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
