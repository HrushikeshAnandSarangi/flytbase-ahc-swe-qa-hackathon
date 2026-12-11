import { useMemo } from 'react';
import { encodeQrMatrix } from '../qr';

interface QrCodeProps {
  value: string;
  sizePx?: number;
  testId?: string;
}

export function QrCode({ value, sizePx = 152, testId }: QrCodeProps) {
  const matrix = useMemo(() => encodeQrMatrix(value), [value]);
  const n = matrix.length;
  const quiet = 2;
  const view = n + quiet * 2;

  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <svg
        width={sizePx}
        height={sizePx}
        viewBox={`0 0 ${view} ${view}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`QR code for ${value}`}
        data-testid={testId}
        style={{ background: '#ffffff', borderRadius: 8, padding: 4 }}
      >
        <rect x={0} y={0} width={view} height={view} fill="#ffffff" />
        <path d={rects.join('')} fill="#0f172a" />
      </svg>
      <span className="device-sub">Scan with phone camera to join</span>
    </div>
  );
}
