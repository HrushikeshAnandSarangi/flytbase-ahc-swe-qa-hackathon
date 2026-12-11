import { useEffect, useRef, useState } from 'react';
import type { VideoPayload } from '@cockpit/protocol';
import { playWhep, type WhepState } from '../../components/whep';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';
import { FreshnessBadge } from './FreshnessBadge';

interface FrameSample {
  t: number;
  frames: number;
  currentTime: number;
}

interface DroneVideoProps {
  deviceId: string;
  droneName: string;
  onCaptureSnapshot?: (blob: Blob) => void;
}

export function DroneVideo({ deviceId, droneName, onCaptureSnapshot }: DroneVideoProps) {
  const videoSlot = useIncidentStore((s) => s.telemetry[deviceId]?.video?.payload as VideoPayload | undefined);
  const freshness = useIncidentStore((s) => s.freshness[`drone:${deviceId}:video`]);
  const quality = useIncidentStore((s) => s.quality);
  const updateVideoHealth = useIncidentStore((s) => s.updateVideoHealth);
  const serverOffsetMs = useIncidentStore((s) => s.serverOffsetMs);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [whepState, setWhepState] = useState<WhepState>('connecting');
  const [fpsLast3s, setFpsLast3s] = useState<number | null>(null);
  const [msSinceFrame, setMsSinceFrame] = useState<number | null>(null);
  const [liteOverridePlay, setLiteOverridePlay] = useState(false);

  const enabled = videoSlot?.enabled === true && Boolean(videoSlot.url);
  const pausedForLite = quality === 'lite' && !liteOverridePlay;
  const activeUrl = enabled && !pausedForLite ? videoSlot?.url ?? null : null;

  useEffect(() => {
    setLiteOverridePlay(false);
    setFpsLast3s(null);
    setMsSinceFrame(null);
    setWhepState('connecting');
  }, [deviceId]);

  useEffect(() => {
    const el = videoRef.current;
    if (!activeUrl || !el) {
      updateVideoHealth(deviceId, {
        enabled,
        url: videoSlot?.url ?? null,
        whepState: enabled ? 'reconnecting' : 'off',
        fpsLast3s: null,
        lastFrameTs: null,
      });
      return;
    }

    const cleanup = playWhep(activeUrl, el, (st) => {
      setWhepState(st);
      updateVideoHealth(deviceId, {
        enabled: true,
        url: activeUrl,
        whepState: st,
      });
    });

    return () => {
      cleanup();
    };
  }, [activeUrl, deviceId, enabled, videoSlot?.url, updateVideoHealth]);

  // 500ms video health poll (frames + currentTime)
  useEffect(() => {
    if (!activeUrl) return;
    const samples: FrameSample[] = [];
    let lastProgressLocal = Date.now();
    let prevFrames = -1;
    let prevCurrentTime = -1;

    const timer = setInterval(() => {
      const el = videoRef.current;
      if (!el) return;
      const now = Date.now();
      const q = el.getVideoPlaybackQuality?.();
      const totalFrames = q ? q.totalVideoFrames : 0;
      const curTime = el.currentTime ?? 0;

      const advanced =
        (q && totalFrames > prevFrames) ||
        (!q && curTime !== prevCurrentTime && curTime > 0);

      if (advanced) {
        lastProgressLocal = now;
      }
      prevFrames = totalFrames;
      prevCurrentTime = curTime;

      samples.push({ t: now, frames: totalFrames, currentTime: curTime });
      while (samples.length > 1 && now - samples[0].t > 3000) {
        samples.shift();
      }

      let fps: number | null = null;
      if (q && samples.length >= 2) {
        const dtSec = (samples[samples.length - 1].t - samples[0].t) / 1000;
        const df = samples[samples.length - 1].frames - samples[0].frames;
        if (dtSec >= 1) {
          fps = Math.max(0, df / dtSec);
        }
      } else if (!q && samples.length >= 2) {
        fps = advanced ? 15 : 0;
      }

      const gapMs = now - lastProgressLocal;
      setFpsLast3s(fps);
      setMsSinceFrame(gapMs);

      const serverNow = now + serverOffsetMs;
      updateVideoHealth(deviceId, {
        enabled: true,
        url: activeUrl,
        whepState,
        fpsLast3s: fps,
        lastFrameTs: advanced ? serverNow : serverNow - gapMs,
      });
    }, 500);

    return () => clearInterval(timer);
  }, [activeUrl, deviceId, whepState, serverOffsetMs, updateVideoHealth]);

  const vidState = freshness?.state ?? (enabled ? 'delayed' : 'unavailable');
  const isFrozen = vidState === 'stale' || (msSinceFrame !== null && msSinceFrame >= 3000);
  const titleLabel =
    !enabled
      ? `FPV · ${droneName} (off)`
      : whepState === 'playing'
        ? `FPV · ${droneName}`
        : `FPV · ${droneName} (${whepState})`;

  const handleSnapshot = () => {
    const el = videoRef.current;
    if (!el || !onCaptureSnapshot) return;
    const w = el.videoWidth || 640;
    const h = el.videoHeight || 360;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(el, 0, 0, w, h);
    canvas.toBlob(
      (blob) => {
        if (blob) onCaptureSnapshot(blob);
      },
      'image/jpeg',
      0.8,
    );
  };

  return (
    <div
      className="lir-card"
      data-testid={LIR_TESTIDS.droneVideo}
      data-freshness={vidState}
      data-fps={fpsLast3s === null ? '' : fpsLast3s.toFixed(1)}
      data-ms-since-frame={msSinceFrame === null ? '' : String(Math.round(msSinceFrame))}
    >
      <div className="panel-title">
        <strong style={{ fontSize: 13 }}>{titleLabel}</strong>
        <div className="lir-row-actions">
          {isFrozen && enabled && <span className="lir-tag" style={{ background: '#52525b' }}>FROZEN</span>}
          <FreshnessBadge
            state={vidState}
            ageMs={freshness?.ageMs ?? msSinceFrame}
            lagMs={freshness?.lagMs ?? null}
            reason={freshness?.reason}
          />
        </div>
      </div>

      {!enabled ? (
        <div className="video-placeholder" style={{ minHeight: 160 }}>
          Video unavailable (stream off)
        </div>
      ) : pausedForLite ? (
        <div className="video-placeholder" style={{ minHeight: 160, flexDirection: 'column', gap: 8 }}>
          <span>Video paused to save data</span>
          <button type="button" className="btn btn-small btn-primary" onClick={() => setLiteOverridePlay(true)}>
            Tap to play
          </button>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`video-player ${isFrozen || vidState === 'disconnected' ? 'lir-video-dimmed' : ''}`}
            style={{ width: '100%', borderRadius: 6, background: '#000', minHeight: 160 }}
          />
          {onCaptureSnapshot && whepState === 'playing' && !isFrozen && (
            <button
              type="button"
              className="btn btn-small"
              style={{ position: 'absolute', bottom: 8, right: 8 }}
              onClick={handleSnapshot}
            >
              Share snapshot
            </button>
          )}
        </div>
      )}
    </div>
  );
}
