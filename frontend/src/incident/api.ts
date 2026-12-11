import type {
  CreateIncidentRequest,
  CreateIncidentResponse,
  DeviceInfo,
  IncidentEvent,
  IncidentMeta,
  JoinIncidentRequest,
  JoinIncidentResponse,
  JoinInfoResponse,
  SnapshotResponse,
} from '@cockpit/protocol';
import { config } from '../config';

export class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function reqJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${config.apiUrl}${path}`, init);
  let body: (T & { error?: string; message?: string }) | undefined;
  try {
    body = (await res.json()) as T & { error?: string; message?: string };
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    throw new ApiHttpError(res.status, body?.error ?? 'request_failed', body?.message ?? body?.error ?? `HTTP ${res.status}`);
  }
  return body as T;
}

export const incidentApi = {
  getDevices(): Promise<{ devices: DeviceInfo[]; orgId: string }> {
    return reqJson('/api/devices');
  },

  createIncident(payload: CreateIncidentRequest): Promise<CreateIncidentResponse> {
    return reqJson('/api/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getJoinInfo(joinToken: string): Promise<JoinInfoResponse> {
    return reqJson(`/api/join/${encodeURIComponent(joinToken)}`);
  },

  joinIncident(joinToken: string, payload: JoinIncidentRequest): Promise<JoinIncidentResponse> {
    return reqJson(`/api/join/${encodeURIComponent(joinToken)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getSnapshot(incidentId: string, participantKey: string): Promise<SnapshotResponse> {
    return reqJson(`/api/incidents/${encodeURIComponent(incidentId)}/snapshot`, {
      headers: { 'x-participant-key': participantKey },
    });
  },

  async uploadMedia(incidentId: string, participantKey: string, blob: Blob): Promise<{ mediaId: string }> {
    const res = await fetch(`${config.apiUrl}/api/incidents/${encodeURIComponent(incidentId)}/media`, {
      method: 'POST',
      headers: {
        'x-participant-key': participantKey,
        'content-type': blob.type || 'image/jpeg',
      },
      body: blob,
    });
    const body = (await res.json().catch(() => ({}))) as { mediaId?: string; error?: string; message?: string };
    if (!res.ok || !body.mediaId) {
      throw new ApiHttpError(res.status, body.error ?? 'upload_failed', body.message ?? `HTTP ${res.status}`);
    }
    return { mediaId: body.mediaId };
  },

  mediaUrl(incidentId: string, mediaId: string, auth: { pk?: string; rk?: string }): string {
    const q = auth.rk ? `rk=${encodeURIComponent(auth.rk)}` : `pk=${encodeURIComponent(auth.pk ?? '')}`;
    return `${config.apiUrl}/api/incidents/${encodeURIComponent(incidentId)}/media/${encodeURIComponent(mediaId)}?${q}`;
  },

  getReview(incidentId: string, auth: { rk?: string; pk?: string }): Promise<{
    meta: IncidentMeta;
    corrupt: boolean;
    summary: {
      durationMs: number;
      eventCount: number;
      participantCount: number;
      droneCount: number;
      annotationCount: number;
      messageCount: number;
      shareCount: number;
      requestCount: number;
      alertCount: number;
    };
    participantsSummary: Array<{
      id: string;
      name: string;
      org: string;
      role: string;
      isOwner: boolean;
      presence: string;
      joinedAt: number;
      leftAt: number | null;
    }>;
  }> {
    const q = auth.rk ? `rk=${encodeURIComponent(auth.rk)}` : `pk=${encodeURIComponent(auth.pk ?? '')}`;
    return reqJson(`/api/review/${encodeURIComponent(incidentId)}?${q}`);
  },

  getReviewEvents(
    incidentId: string,
    auth: { rk?: string; pk?: string },
    opts: { after?: number; limit?: number; types?: string[]; actor?: string } = {},
  ): Promise<{ events: IncidentEvent[]; nextAfter: number }> {
    const params = new URLSearchParams();
    if (auth.rk) params.set('rk', auth.rk);
    else if (auth.pk) params.set('pk', auth.pk);
    if (opts.after !== undefined) params.set('after', String(opts.after));
    if (opts.limit !== undefined) params.set('limit', String(opts.limit));
    if (opts.types && opts.types.length > 0) params.set('types', opts.types.join(','));
    if (opts.actor) params.set('actor', opts.actor);
    return reqJson(`/api/review/${encodeURIComponent(incidentId)}/events?${params.toString()}`);
  },

  verifyReview(
    incidentId: string,
    auth: { rk?: string; pk?: string },
  ): Promise<{ ok: true; count: number } | { ok: false; brokenAtSeq: number }> {
    const q = auth.rk ? `rk=${encodeURIComponent(auth.rk)}` : `pk=${encodeURIComponent(auth.pk ?? '')}`;
    return reqJson(`/api/review/${encodeURIComponent(incidentId)}/verify?${q}`);
  },

  getFlags(): Promise<{ flags: Record<string, boolean> }> {
    return reqJson('/api/flags');
  },
};
