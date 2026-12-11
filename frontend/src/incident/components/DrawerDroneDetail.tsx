import { useEffect, useState } from 'react';
import type {
  AttitudePayload,
  BatteryPayload,
  DeviceInfo,
  FlightStatusPayload,
  GlobalPositionPayload,
} from '@cockpit/protocol';
import { incidentApi } from '../api';
import { bearingDeg, formatDistance, formatRelativeAge } from '../geo';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { DroneVideo } from './DroneVideo';
import { FreshnessBadge } from './FreshnessBadge';
import { TelemetryGrid } from './TelemetryGrid';

interface DrawerDroneDetailProps {
  onAskAboutDrone?: (deviceId: string) => void;
}

export function DrawerDroneDetail({ onAskAboutDrone }: DrawerDroneDetailProps) {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const freshness = useIncidentStore((s) => s.freshness);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const followDroneId = useIncidentStore((s) => s.followDroneId);
  const selectDrone = useIncidentStore((s) => s.selectDrone);
  const setFollowDrone = useIncidentStore((s) => s.setFollowDrone);
  const panTo = useIncidentStore((s) => s.panTo);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const pushToast = useIncidentStore((s) => s.pushToast);

  const [allSimDrones, setAllSimDrones] = useState<DeviceInfo[]>([]);
  const [sharingSnap, setSharingSnap] = useState(false);

  const me = participantId && state ? state.participants[participantId] : null;
  const isOwner = Boolean(me?.isOwner);

  useEffect(() => {
    if (!isOwner) return;
    void incidentApi
      .getDevices()
      .then((res) => setAllSimDrones(res.devices.filter((d) => d.type === 'drone')))
      .catch(() => undefined);
  }, [isOwner]);

  if (!state) return null;

  const attachedDrones = Object.values(state.drones).filter((d) => d.detachedAt === null);
  const selected = attachedDrones.find((d) => d.deviceId === selectedDroneId) ?? attachedDrones[0] ?? null;
  const unattachedDrones = allSimDrones.filter((sd) => !attachedDrones.some((ad) => ad.deviceId === sd.id));

  const handleCaptureSnapshot = async (deviceId: string, blob: Blob) => {
    if (!state || sharingSnap) return;
    const pk = useIncidentStore.getState().participantKey;
    if (!pk) return;
    setSharingSnap(true);
    try {
      const { mediaId } = await incidentApi.uploadMedia(state.meta.id, pk, blob);
      const gp = telemetry[deviceId]?.global_position?.payload as GlobalPositionPayload | undefined;
      await sendCommand('share.create', {
        kind: 'drone_snapshot',
        mediaId,
        caption: `Snapshot from ${state.drones[deviceId]?.name ?? deviceId}`,
        context: {
          droneId: deviceId,
          droneAt: gp?.position
            ? { lat: gp.position.latitude, lng: gp.position.longitude, heightM: gp.position.height }
            : undefined,
          at: gp?.position ? { lat: gp.position.latitude, lng: gp.position.longitude } : undefined,
          capturedAt: nowMs,
        },
      });
      pushToast('Drone snapshot shared');
    } catch (e) {
      pushToast(`Snapshot failed: ${(e as Error).message}`);
    } finally {
      setSharingSnap(false);
    }
  };

  return (
    <div className="lir-section">
      <div className="panel-title">
        <h2>Drones ({attachedDrones.length})</h2>
      </div>

      {isOwner && unattachedDrones.length > 0 && state.meta.status === 'active' && (
        <div className="lir-row-actions">
          <select
            aria-label="Attach drone"
            className="lir-select"
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              void sendCommand('drone.attach', { deviceId: e.target.value });
              e.target.value = '';
            }}
          >
            <option value="">+ Attach simulator drone…</option>
            {unattachedDrones.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.id})
              </option>
            ))}
          </select>
        </div>
      )}

      {attachedDrones.length === 0 ? (
        <div className="muted">No drones attached to this incident.</div>
      ) : (
        <ul className="lir-list" data-count={String(attachedDrones.length)}>
          {attachedDrones.map((d) => {
            const devTel = telemetry[d.deviceId] ?? {};
            const fs = devTel.flight_status?.payload as FlightStatusPayload | undefined;
            const bat = devTel.battery?.payload as BatteryPayload | undefined;
            const gp = devTel.global_position?.payload as GlobalPositionPayload | undefined;
            const f = freshness[`drone:${d.deviceId}`] ?? {
              state: 'unavailable' as const,
              ageMs: null,
              lagMs: null,
              reason: 'Awaiting telemetry',
            };
            const flightTxt = fs?.flight_status ?? d.last?.flightStatus ?? 'unknown';
            const batPct = bat?.percent ?? d.last?.batteryPct;

            return (
              <li
                key={d.deviceId}
                className={`lir-card ${selected?.deviceId === d.deviceId ? 'selected' : ''}`}
                data-testid={LIR_TESTIDS.droneRow(d.deviceId)}
                onClick={() => {
                  selectDrone(d.deviceId);
                  const lat = gp?.position?.latitude ?? d.last?.lat;
                  const lng = gp?.position?.longitude ?? d.last?.lng;
                  if (lat !== undefined && lng !== undefined) panTo(lat, lng, 17);
                }}
              >
                <div className="panel-title">
                  <strong>{d.name}</strong>
                  <FreshnessBadge
                    state={f.state}
                    ageMs={f.ageMs}
                    lagMs={f.lagMs}
                    reason={f.reason}
                    testId={LIR_TESTIDS.droneFreshness(d.deviceId)}
                  />
                </div>
                <div className="lir-row-actions">
                  <span className={`pill pill-${flightTxt}`}>{flightTxt}</span>
                  <span className="device-sub">
                    Battery: {batPct !== undefined ? `${Math.round(batPct)}%` : '—'}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {selected && (
        <div data-testid={LIR_TESTIDS.droneDetail} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {(() => {
            const devTel = telemetry[selected.deviceId] ?? {};
            const gp = devTel.global_position?.payload as GlobalPositionPayload | undefined;
            const att = devTel.attitude?.payload as AttitudePayload | undefined;
            const bat = devTel.battery?.payload as BatteryPayload | undefined;
            const fs = devTel.flight_status?.payload as FlightStatusPayload | undefined;
            const aggF = freshness[`drone:${selected.deviceId}`] ?? {
              state: 'unavailable' as const,
              ageMs: null,
              lagMs: null,
              reason: 'Awaiting telemetry',
            };
            const vidF = freshness[`drone:${selected.deviceId}:video`];

            const batPct = bat?.percent ?? selected.last?.batteryPct;
            const flightTxt = fs?.flight_status ?? selected.last?.flightStatus ?? 'unknown';
            const lat = gp?.position?.latitude ?? selected.last?.lat;
            const lng = gp?.position?.longitude ?? selected.last?.lng;
            const height = gp?.position?.height ?? selected.last?.heightM;

            const derivedWarnings: string[] = [];
            if (batPct !== undefined && batPct <= 20) {
              derivedWarnings.push('LOW BATTERY — returning soon');
            } else if (flightTxt === 'landing' && batPct !== undefined && batPct <= 25) {
              derivedWarnings.push('LOW BATTERY — returning soon');
            }
            if (aggF.state === 'stale') derivedWarnings.push('TELEMETRY STALE');
            if (vidF?.state === 'stale') derivedWarnings.push('VIDEO FROZEN');
            if (state.simulatorStatus === 'disconnected') derivedWarnings.push('SIMULATOR OFFLINE');

            const droneAlerts = state.alerts.filter((a) => a.deviceId === selected.deviceId).slice(-5).reverse();

            const distFromIncident =
              lat !== undefined && lng !== undefined && state.meta.location
                ? formatDistance(
                    Math.hypot(lat - state.meta.location.lat, lng - state.meta.location.lng) * 111_139,
                  )
                : '—';
            const distFromMe =
              lat !== undefined && lng !== undefined && me?.location
                ? formatDistance(
                    Math.hypot(lat - me.location.lat, lng - me.location.lng) * 111_139,
                  )
                : '—';

            const remSec = bat?.remaining_flight_time;
            const ttr =
              typeof remSec === 'number' && Number.isFinite(remSec)
                ? `${Math.floor(remSec / 60)}m ${Math.round(remSec % 60)}s`
                : '—';

            const yaw =
              typeof att?.yaw === 'number'
                ? att.yaw
                : lat !== undefined && lng !== undefined && state.meta.location
                  ? bearingDeg({ lat, lng }, state.meta.location)
                  : 0;

            return (
              <>
                <div className="lir-card">
                  <div className="panel-title">
                    <div>
                      <strong>{selected.name}</strong> <span className="muted">({selected.deviceId})</span>
                    </div>
                    <FreshnessBadge state={aggF.state} ageMs={aggF.ageMs} lagMs={aggF.lagMs} reason={aggF.reason} />
                  </div>
                  <div className="lir-row-actions">
                    <span className={`pill pill-${flightTxt}`}>{flightTxt}</span>
                    <span className="device-sub">
                      Battery: {batPct !== undefined ? `${Math.round(batPct)}%` : '—'} · Est. flight left: {ttr}
                    </span>
                  </div>
                  {batPct !== undefined && (
                    <div style={{ height: 6, background: 'var(--bg-default)', borderRadius: 999, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${Math.max(0, Math.min(100, batPct))}%`,
                          height: '100%',
                          background: batPct <= 20 ? 'var(--error-30)' : 'var(--success-30)',
                        }}
                      />
                    </div>
                  )}
                </div>

                <DroneVideo
                  deviceId={selected.deviceId}
                  droneName={selected.name}
                  onCaptureSnapshot={(blob) => void handleCaptureSnapshot(selected.deviceId, blob)}
                />

                {(derivedWarnings.length > 0 || droneAlerts.length > 0) && (
                  <div className="lir-card" style={{ borderColor: 'var(--warning-30)' }}>
                    <strong style={{ fontSize: 12 }}>Warnings &amp; Alerts</strong>
                    {derivedWarnings.map((w, i) => (
                      <div
                        key={w}
                        className="lir-error-box"
                        style={{ padding: '6px 8px', fontSize: 12 }}
                        data-testid={LIR_TESTIDS.alertItem(`derived-${i}`)}
                      >
                        ⚠ {w}
                      </div>
                    ))}
                    {droneAlerts.map((a) => (
                      <div
                        key={a.seq}
                        className="device-sub"
                        style={{ color: a.level === 'error' ? 'var(--error-50)' : 'var(--caution-30)' }}
                        data-testid={LIR_TESTIDS.alertItem(a.seq)}
                      >
                        [{a.level.toUpperCase()}] {a.message} ({formatRelativeAge(nowMs - a.ts)})
                      </div>
                    ))}
                  </div>
                )}

                <div className="lir-card" style={{ fontSize: 12 }}>
                  <div>
                    <strong>Position:</strong>{' '}
                    {lat !== undefined && lng !== undefined ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : '—'}{' '}
                    {height !== undefined ? `· Alt ${height.toFixed(1)} m` : ''}
                  </div>
                  <div>
                    <strong>Speed / Heading:</strong>{' '}
                    {gp?.speed ? `${gp.speed.horizontal.toFixed(1)} m/s` : '—'} · {Math.round(yaw)}°
                  </div>
                  <div>
                    <strong>From incident / me:</strong> {distFromIncident} / {distFromMe}
                  </div>
                </div>

                <div className="lir-row-actions">
                  <button
                    type="button"
                    className={`btn btn-small lir-touch-btn ${followDroneId === selected.deviceId ? 'btn-primary' : ''}`}
                    onClick={() => setFollowDrone(followDroneId === selected.deviceId ? null : selected.deviceId)}
                  >
                    {followDroneId === selected.deviceId ? 'Following' : 'Follow on map'}
                  </button>
                  {onAskAboutDrone && (
                    <button
                      type="button"
                      className="btn btn-small lir-touch-btn"
                      onClick={() => onAskAboutDrone(selected.deviceId)}
                    >
                      Ask drone team
                    </button>
                  )}
                  {isOwner && state.meta.status === 'active' && (
                    <button
                      type="button"
                      className="btn btn-small btn-danger lir-touch-btn"
                      onClick={() => void sendCommand('drone.detach', { deviceId: selected.deviceId })}
                    >
                      Detach
                    </button>
                  )}
                </div>

                <TelemetryGrid
                  deviceId={selected.deviceId}
                  devTelemetry={devTel}
                  freshness={freshness}
                  nowMs={nowMs}
                />
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
