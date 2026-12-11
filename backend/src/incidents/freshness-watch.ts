import {
  classifyFreshness,
  FRESHNESS,
  worstFreshness,
  type FreshnessResult,
  type FreshnessState,
} from '@cockpit/protocol';
import type { VideoController } from '../control/video.js';
import { INCIDENT_TIMINGS } from './config.js';
import type { IncidentService } from './service.js';

export interface DroneLiveTracker {
  pos?: { lastUpdateTs: number; lastSrcTs: number | null; lastGwTs: number };
  hb?: { lastUpdateTs: number; lastSrcTs: number | null; lastGwTs: number; connected: boolean };
  lastVideoUpTs?: number;
}

export class FreshnessWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastRecorded = new Map<string, { telemetry: FreshnessState; video: FreshnessState }>();

  constructor(
    private service: IncidentService,
    private getTrackers: () => Map<string, DroneLiveTracker>,
    private isSimConnected: () => boolean,
    private video: VideoController,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, INCIDENT_TIMINGS.FRESHNESS_WATCH_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = Date.now()): Promise<void> {
    const simUp = this.isSimConnected();
    const videoServerUp = await this.video.isUp().catch(() => false);
    const trackers = this.getTrackers();

    for (const inc of this.service.incidents.values()) {
      if (inc.state.meta.status === 'ended') continue;

      for (const drone of Object.values(inc.state.drones)) {
        if (drone.detachedAt !== null) continue;

        const key = `${inc.meta.id}:${drone.deviceId}`;
        const t = trackers.get(drone.deviceId);
        const prev = this.lastRecorded.get(key) ?? {
          telemetry: drone.last?.freshness?.telemetry ?? 'unavailable',
          video: drone.last?.freshness?.video ?? 'unavailable',
        };

        const posRes = classifyFreshness({
          now,
          viewerConnected: true,
          sourceLinkUp: simUp,
          hasSource: true,
          everReceived: Boolean(t?.pos),
          firstExpectedAt: drone.attachedAt,
          lastUpdateTs: t?.pos?.lastUpdateTs ?? null,
          lastSrcTs: t?.pos?.lastSrcTs ?? null,
          lastGwTs: t?.pos?.lastGwTs ?? null,
          rule: FRESHNESS.dronePosition,
        });

        const hbRes = classifyFreshness({
          now,
          viewerConnected: true,
          sourceLinkUp: simUp && (t?.hb ? t.hb.connected : true),
          hasSource: true,
          everReceived: Boolean(t?.hb),
          firstExpectedAt: drone.attachedAt,
          lastUpdateTs: t?.hb?.lastUpdateTs ?? null,
          lastSrcTs: t?.hb?.lastSrcTs ?? null,
          lastGwTs: t?.hb?.lastGwTs ?? null,
          rule: FRESHNESS.droneHeartbeat,
        });

        const aggTelemetry: FreshnessResult = worstFreshness([posRes, hbRes]);

        const videoEnabled = this.video.isEnabled(drone.deviceId);
        const videoPaused = this.video.isPaused(drone.deviceId);
        const videoActive = videoServerUp && videoEnabled && !videoPaused;
        if (videoActive && t) {
          t.lastVideoUpTs = now;
        }
        const vidRes = classifyFreshness({
          now,
          viewerConnected: true,
          sourceLinkUp: !videoEnabled || (videoServerUp && !videoPaused),
          hasSource: videoEnabled,
          everReceived: videoEnabled && (videoActive || t?.lastVideoUpTs !== undefined),
          firstExpectedAt: drone.attachedAt,
          lastUpdateTs: videoActive ? now : (t?.lastVideoUpTs ?? null),
          lastSrcTs: null,
          lastGwTs: videoActive ? now : (t?.lastVideoUpTs ?? null),
          rule: FRESHNESS.video,
        });

        let nextTel = prev.telemetry;
        let nextVid = prev.video;

        if (aggTelemetry.state !== prev.telemetry) {
          this.service.recordEvent(inc, 'drone.freshness', null, {
            deviceId: drone.deviceId,
            subject: 'telemetry',
            from: prev.telemetry,
            to: aggTelemetry.state,
            reason: aggTelemetry.reason,
          });
          nextTel = aggTelemetry.state;
        }

        if (vidRes.state !== prev.video) {
          this.service.recordEvent(inc, 'drone.freshness', null, {
            deviceId: drone.deviceId,
            subject: 'video',
            from: prev.video,
            to: vidRes.state,
            reason: vidRes.reason,
          });
          nextVid = vidRes.state;
        }

        this.lastRecorded.set(key, { telemetry: nextTel, video: nextVid });
      }
    }
  }
}
