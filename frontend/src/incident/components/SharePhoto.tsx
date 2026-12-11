import { useState } from 'react';
import { incidentApi } from '../api';
import { useIncidentStore } from '../store';
import { LIR_TESTIDS } from '../testids';

async function downscaleToJpeg(file: File, maxEdge = 1280, quality = 0.7): Promise<Blob> {
  if (typeof createImageBitmap === 'undefined') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
    );
    return blob ?? file;
  } catch {
    return file;
  }
}

export function SharePhoto() {
  const state = useIncidentStore((s) => s.state);
  const participantId = useIncidentStore((s) => s.participantId);
  const participantKey = useIncidentStore((s) => s.participantKey);
  const nowMs = useIncidentStore((s) => s.nowMs);
  const sendCommand = useIncidentStore((s) => s.sendCommand);
  const pushToast = useIncidentStore((s) => s.pushToast);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!state) return null;
  const me = participantId ? state.participants[participantId] : null;

  const handleSelectFile = (f: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !participantKey || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const blob = await downscaleToJpeg(file);
      let mediaId: string | null = null;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await incidentApi.uploadMedia(state.meta.id, participantKey, blob);
          mediaId = res.mediaId;
          break;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
      if (!mediaId) throw lastErr instanceof Error ? lastErr : new Error('Upload failed');

      const at = me?.location
        ? { lat: me.location.lat, lng: me.location.lng }
        : state.meta.location
          ? { lat: state.meta.location.lat, lng: state.meta.location.lng }
          : undefined;

      await sendCommand('share.create', {
        kind: 'photo',
        mediaId,
        caption: caption.trim(),
        context: { at, capturedAt: nowMs },
      });

      handleSelectFile(null);
      setCaption('');
      pushToast('Photo shared with incident');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <form className="lir-card" onSubmit={(e) => void handleSubmit(e)}>
      <strong style={{ fontSize: 13 }}>Share a Photo</strong>
      {error && <div className="lir-error-box">{error}</div>}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        data-testid={LIR_TESTIDS.sharePhoto}
        onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
      />
      {previewUrl && (
        <img
          src={previewUrl}
          alt="Preview"
          style={{ width: '100%', maxHeight: 160, objectFit: 'cover', borderRadius: 6 }}
        />
      )}
      <input
        className="lir-input"
        maxLength={300}
        placeholder="Caption (what are you seeing?)"
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
      />
      <button
        type="submit"
        className="btn btn-primary lir-touch-btn"
        data-testid={LIR_TESTIDS.shareSubmit}
        disabled={!file || uploading}
      >
        {uploading ? 'Uploading…' : 'Share photo'}
      </button>
    </form>
  );
}
