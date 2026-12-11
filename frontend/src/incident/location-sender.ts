import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIncidentStore } from './store';

/** Seeded deterministic PRNG (Mulberry32) for mock location routes. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function useParticipantLocationSender(active: boolean) {
  const [params] = useSearchParams();
  const mockParam = params.get('mock');
  const routeParam = params.get('route');
  const devMode = params.get('dev') === '1';

  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const socketStatus = useIncidentStore((s) => s.socketStatus);
  const participantId = useIncidentStore((s) => s.participantId);

  const [paused, setPaused] = useState(false);
  const [rateMs, setRateMs] = useState(3000);
  const [manualPos, setManualPos] = useState<{ lat: number; lng: number } | null>(() => {
    if (!mockParam) return null;
    const [la, ln] = mockParam.split(',').map(Number);
    if (Number.isFinite(la) && Number.isFinite(ln)) return { lat: la, lng: ln };
    return { lat: 18.5613, lng: 73.6944 };
  });

  useEffect(() => {
    if (!active || !participantId || socketStatus !== 'connected' || paused) return;

    // Mock / route mode
    if (mockParam || routeParam || manualPos) {
      const origin = manualPos ?? { lat: 18.5613, lng: 73.6944 };
      const rng = mulberry32(42 + participantId.length);
      let step = 0;

      const emitMock = () => {
        step += 1;
        let lat = origin.lat;
        let lng = origin.lng;
        let heading: number | null = 90;
        if (routeParam === 'patrol' || routeParam === 'circle') {
          const angle = (step * 0.25) % (Math.PI * 2);
          lat += Math.sin(angle) * 0.00045;
          lng += Math.cos(angle) * 0.00045;
          heading = Math.round(((angle * 180) / Math.PI + 360) % 360);
        } else if (routeParam === 'line') {
          lat += step * 0.00004;
          lng += (rng() - 0.5) * 0.00001;
          heading = 0;
        }
        void sendCommand('location.update', {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          accuracy: 5,
          heading,
        });
      };

      emitMock();
      const id = setInterval(emitMock, rateMs);
      return () => clearInterval(id);
    }

    // Real browser geolocation (opt-in / passive when permitted)
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    let lastSent = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSent < rateMs) return;
        lastSent = now;
        void sendCommand('location.update', {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
          heading: pos.coords.heading ?? null,
        });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [active, participantId, socketStatus, paused, rateMs, mockParam, routeParam, manualPos, sendCommand]);

  return {
    devMode,
    paused,
    setPaused,
    rateMs,
    setRateMs,
    manualPos,
    setManualPos,
  };
}
