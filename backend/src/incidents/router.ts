import { randomUUID } from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import {
  INCIDENT_LIMITS,
  type CreateIncidentRequest,
  type JoinIncidentRequest,
} from '@cockpit/protocol';
import { flag, getFlags, setFlags } from './flags.js';
import type { IncidentGateway } from './gateway.js';
import { MediaError } from './media.js';
import { HttpError, type IncidentEntry, type IncidentService } from './service.js';

export interface IncidentsRouterOptions {
  debugEndpoints: boolean;
  metricsEnabled?: boolean;
}

function sendError(res: Response, status: number, error: string, message: string, field?: string): void {
  const body: Record<string, string> = { error, message };
  if (field) body.field = field;
  res.status(status).json(body);
}

function authorizeIncidentParticipant(
  service: IncidentService,
  incidentId: string,
  pk: string,
): { inc: IncidentEntry; participantId: string } {
  const inc = service.getIncident(incidentId);
  if (!inc) throw new HttpError(404, 'not_found', 'Incident not found');
  const participantId = service.authorizeParticipant(inc, pk);
  if (!participantId) throw new HttpError(403, 'forbidden', 'Invalid participant credentials');
  return { inc, participantId };
}

function authorizeReviewAccess(
  service: IncidentService,
  incidentId: string,
  rk: string,
  pk: string,
): IncidentEntry {
  const inc = service.getIncident(incidentId);
  if (!inc) throw new HttpError(404, 'not_found', 'Incident not found');
  const ok = (rk && service.authorizeReview(inc, rk, 'rk')) || (pk && service.authorizeReview(inc, pk, 'pk'));
  if (!ok) throw new HttpError(403, 'forbidden', 'Invalid review credentials');
  return inc;
}

export function incidentsRouter(
  service: IncidentService,
  gateway: IncidentGateway,
  opts: IncidentsRouterOptions,
): Router {
  const r = Router();

  // Attach x-request-id to every response for evidence correlation
  r.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('x-request-id', randomUUID());
    next();
  });

  // Lightweight per-IP sliding-window rate limit for incident creation & join endpoints
  const ipHits = new Map<string, number[]>();
  const rateLimitWrite = (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < 10_000);
    if (hits.length >= 120) {
      return sendError(res, 429, 'rate_limited', 'Too many requests; retry shortly');
    }
    hits.push(now);
    ipHits.set(ip, hits);
    next();
  };

  r.post('/incidents', rateLimitWrite, async (req: Request, res: Response) => {
    try {
      const result = await service.createIncident((req.body ?? {}) as CreateIncidentRequest);
      res.status(result.created ? 201 : 200).json(result.body);
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/join/:joinToken', (req: Request, res: Response) => {
    try {
      res.json(service.getJoinInfo(req.params.joinToken));
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.post('/join/:joinToken', rateLimitWrite, (req: Request, res: Response) => {
    try {
      const result = service.joinIncident(req.params.joinToken, (req.body ?? {}) as JoinIncidentRequest);
      res.status(result.created ? 201 : 200).json(result.body);
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/incidents/:incidentId/snapshot', (req: Request, res: Response) => {
    try {
      const pk = req.get('x-participant-key') ?? '';
      const { inc } = authorizeIncidentParticipant(service, req.params.incidentId, pk);
      if (inc.state.meta.status === 'ended') {
        return sendError(res, 410, 'ended', 'Incident has ended; use review endpoint');
      }
      res.json({
        state: inc.state,
        lastSeq: inc.state.lastSeq,
        serverNow: Date.now(),
      });
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.post(
    '/incidents/:incidentId/media',
    express.raw({ type: ['image/jpeg', 'image/jpg', 'image/png'], limit: INCIDENT_LIMITS.MAX_MEDIA_BYTES }),
    (req: Request, res: Response) => {
      try {
        const pk = req.get('x-participant-key') ?? '';
        const { inc, participantId } = authorizeIncidentParticipant(service, req.params.incidentId, pk);
        if (inc.state.meta.status === 'ended') {
          return sendError(res, 409, 'incident_ended', 'Incident has ended');
        }
        if (!Buffer.isBuffer(req.body)) {
          return sendError(res, 400, 'invalid_media', 'Expected raw image/jpeg or image/png body');
        }
        const contentType = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        const rec = service.mediaStore.save(inc.meta.id, contentType, req.body, participantId);
        res.status(201).json({ mediaId: rec.mediaId });
      } catch (e) {
        if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
        if (e instanceof MediaError) return sendError(res, e.status, e.code, e.message);
        return sendError(res, 500, 'internal_error', (e as Error).message);
      }
    },
  );

  // Express payload-too-large handler for raw media route
  r.use('/incidents/:incidentId/media', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const errObj = err as { status?: number; type?: string; message?: string };
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      return sendError(res, 413, 'payload_too_large', 'Image exceeds 3 MB limit');
    }
    next(err);
  });

  r.get('/incidents/:incidentId/media/:mediaId', (req: Request, res: Response) => {
    try {
      const inc = service.getIncident(req.params.incidentId);
      if (!inc) return sendError(res, 404, 'not_found', 'Media not found');
      const pk = typeof req.query.pk === 'string' ? req.query.pk : (req.get('x-participant-key') ?? '');
      const rk = typeof req.query.rk === 'string' ? req.query.rk : '';

      let authorized = false;
      if (inc.state.meta.status === 'ended') {
        authorized = Boolean((rk && service.authorizeReview(inc, rk, 'rk')) || (pk && service.authorizeReview(inc, pk, 'pk')));
      } else {
        authorized = Boolean(
          (pk && service.authorizeParticipant(inc, pk)) || (rk && service.authorizeReview(inc, rk, 'rk')),
        );
      }
      if (!authorized) return sendError(res, 403, 'forbidden', 'Invalid credentials');

      const found = service.mediaStore.read(inc.meta.id, req.params.mediaId);
      if (!found) return sendError(res, 404, 'not_found', 'Media not found');
      res.setHeader('content-type', found.record.mimeType);
      res.setHeader('cache-control', 'private, max-age=300');
      res.send(found.buffer);
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/review/:incidentId', (req: Request, res: Response) => {
    try {
      const rk = typeof req.query.rk === 'string' ? req.query.rk : '';
      const pk = typeof req.query.pk === 'string' ? req.query.pk : (req.get('x-participant-key') ?? '');
      const inc = authorizeReviewAccess(service, req.params.incidentId, rk, pk);
      if (inc.state.meta.status !== 'ended') {
        return sendError(res, 409, 'not_ended', 'Incident is still active');
      }
      const participants = Object.values(inc.state.participants);
      res.json({
        meta: inc.state.meta,
        corrupt: inc.corrupt,
        summary: {
          durationMs: inc.state.meta.endedAt ? inc.state.meta.endedAt - inc.state.meta.startedAt : 0,
          eventCount: inc.events.length,
          participantCount: participants.length,
          droneCount: Object.keys(inc.state.drones).length,
          annotationCount: Object.keys(inc.state.annotations).length,
          messageCount: Object.keys(inc.state.messages).length,
          shareCount: Object.keys(inc.state.shares).length,
          requestCount: Object.keys(inc.state.requests).length,
          alertCount: inc.state.alerts.length,
        },
        participantsSummary: participants.map((p) => ({
          id: p.id,
          name: p.name,
          org: p.org,
          role: p.role,
          isOwner: p.isOwner,
          presence: p.presence,
          joinedAt: p.joinedAt,
          leftAt: p.leftAt,
        })),
      });
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/review/:incidentId/events', (req: Request, res: Response) => {
    try {
      const rk = typeof req.query.rk === 'string' ? req.query.rk : '';
      const pk = typeof req.query.pk === 'string' ? req.query.pk : (req.get('x-participant-key') ?? '');
      const inc = authorizeReviewAccess(service, req.params.incidentId, rk, pk);
      if (inc.state.meta.status !== 'ended') {
        return sendError(res, 409, 'not_ended', 'Incident is still active');
      }

      const after = Math.max(0, Number(req.query.after ?? 0) || 0);
      const limit = Math.min(2000, Math.max(1, Number(req.query.limit ?? 500) || 500));
      const typesParam = typeof req.query.types === 'string' ? req.query.types.split(',').filter(Boolean) : [];
      const typeSet = typesParam.length > 0 ? new Set(typesParam) : null;
      const actor = typeof req.query.actor === 'string' && req.query.actor ? req.query.actor : null;

      const filtered = inc.events.filter((ev) => {
        if (ev.seq <= after) return false;
        if (flag('review_missing_audit') && ev.type === 'message.acked') return false;
        if (typeSet && !typeSet.has(ev.type)) return false;
        if (actor && ev.actor !== actor) return false;
        return true;
      });
      const page = filtered.slice(0, limit);
      const nextAfter = page.length > 0 ? page[page.length - 1].seq : after;
      res.json({ events: page, nextAfter });
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/review/:incidentId/verify', (req: Request, res: Response) => {
    try {
      const rk = typeof req.query.rk === 'string' ? req.query.rk : '';
      const pk = typeof req.query.pk === 'string' ? req.query.pk : (req.get('x-participant-key') ?? '');
      const inc = authorizeReviewAccess(service, req.params.incidentId, rk, pk);
      res.json(service.verifyIncident(inc.meta.id));
    } catch (e) {
      if (e instanceof HttpError) return sendError(res, e.status, e.code, e.message, e.field);
      return sendError(res, 500, 'internal_error', (e as Error).message);
    }
  });

  r.get('/flags', (_req: Request, res: Response) => {
    res.json({ flags: getFlags() });
  });

  if (opts.debugEndpoints) {
    r.post('/debug/flags', (req: Request, res: Response) => {
      const body = (req.body ?? {}) as { flags?: Record<string, boolean> };
      if (!body.flags || typeof body.flags !== 'object') {
        return sendError(res, 400, 'validation_error', 'flags object is required', 'flags');
      }
      const updated = setFlags(body.flags);
      gateway.ns.emit('flags', { flags: updated });
      res.json({ flags: updated });
    });

    r.post('/debug/reset-incidents', (_req: Request, res: Response) => {
      for (const s of gateway.ns.sockets.values()) {
        s.disconnect(true);
      }
      service.resetAll();
      gateway.reloadFromService();
      res.json({ ok: true });
    });

    r.get('/metrics', (_req: Request, res: Response) => {
      res.json({
        ...service.metrics,
        activeIncidents: Array.from(service.incidents.values()).filter((i) => i.state.meta.status === 'active').length,
        totalIncidents: service.incidents.size,
        activeSockets: gateway.activeSocketCount(),
        metricsEnabled: Boolean(opts.metricsEnabled),
      });
    });
  }

  return r;
}
