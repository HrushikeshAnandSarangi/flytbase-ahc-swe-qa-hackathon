import fs from 'node:fs';
import path from 'node:path';
import { INCIDENT_LIMITS } from '@cockpit/protocol';
import { randomBase32Id } from './eventlog.js';

export interface MediaRecord {
  mediaId: string;
  mimeType: 'image/jpeg' | 'image/png';
  ext: 'jpg' | 'png';
  by: string;
  createdAt: number;
}

export function detectImageMime(buf: Buffer): { mimeType: 'image/jpeg' | 'image/png'; ext: 'jpg' | 'png' } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  return null;
}

export class MediaStore {
  constructor(private incidentsRoot: string) {}

  private mediaDir(incidentId: string): string {
    return path.join(this.incidentsRoot, incidentId, 'media');
  }

  private indexPath(incidentId: string): string {
    return path.join(this.mediaDir(incidentId), 'index.json');
  }

  private loadIndex(incidentId: string): Record<string, MediaRecord> {
    const p = this.indexPath(incidentId);
    if (!fs.existsSync(p)) return {};
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, MediaRecord>;
    } catch {
      return {};
    }
  }

  private saveIndex(incidentId: string, idx: Record<string, MediaRecord>): void {
    const dir = this.mediaDir(incidentId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.indexPath(incidentId), JSON.stringify(idx, null, 2), 'utf8');
  }

  save(incidentId: string, declaredType: string, buf: Buffer, by: string): MediaRecord {
    if (buf.length === 0 || buf.length > INCIDENT_LIMITS.MAX_MEDIA_BYTES) {
      throw new MediaError(413, 'payload_too_large', 'Image must be between 1 byte and 3 MB');
    }
    const detected = detectImageMime(buf);
    if (!detected) {
      throw new MediaError(400, 'invalid_media', 'Invalid JPEG or PNG magic bytes');
    }
    if (declaredType && declaredType !== detected.mimeType && !(declaredType === 'image/jpg' && detected.mimeType === 'image/jpeg')) {
      throw new MediaError(400, 'mime_mismatch', 'Content-Type does not match image payload');
    }
    const dir = this.mediaDir(incidentId);
    fs.mkdirSync(dir, { recursive: true });
    const mediaId = randomBase32Id('med_', 12);
    const filePath = path.join(dir, `${mediaId}.${detected.ext}`);
    fs.writeFileSync(filePath, buf);
    const rec: MediaRecord = {
      mediaId,
      mimeType: detected.mimeType,
      ext: detected.ext,
      by,
      createdAt: Date.now(),
    };
    const idx = this.loadIndex(incidentId);
    idx[mediaId] = rec;
    this.saveIndex(incidentId, idx);
    return rec;
  }

  getRecord(incidentId: string, mediaId: string): MediaRecord | null {
    if (!/^med_[a-z2-7]+$/i.test(mediaId)) return null;
    const idx = this.loadIndex(incidentId);
    return idx[mediaId] ?? null;
  }

  read(incidentId: string, mediaId: string): { record: MediaRecord; buffer: Buffer } | null {
    const rec = this.getRecord(incidentId, mediaId);
    if (!rec) return null;
    const filePath = path.join(this.mediaDir(incidentId), `${rec.mediaId}.${rec.ext}`);
    if (!fs.existsSync(filePath)) return null;
    return { record: rec, buffer: fs.readFileSync(filePath) };
  }
}

export class MediaError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
