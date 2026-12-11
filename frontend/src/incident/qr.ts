/**
 * Minimal, zero-dependency ISO/IEC 18004 Byte-mode QR Code encoder (Versions 1..10, EC Level M).
 * Produces a boolean module matrix (true = dark module) for rendering an inline scannable SVG.
 */

interface VersionSpec {
  version: number;
  align: number[];
  ecPerBlock: number;
  g1Count: number;
  g1Data: number;
  g2Count: number;
  g2Data: number;
}

// ISO/IEC 18004 Table 9 parameters for Error Correction Level M (Versions 1..10)
const VERSIONS_M: VersionSpec[] = [
  { version: 1, align: [], ecPerBlock: 10, g1Count: 1, g1Data: 16, g2Count: 0, g2Data: 0 },
  { version: 2, align: [6, 18], ecPerBlock: 16, g1Count: 1, g1Data: 28, g2Count: 0, g2Data: 0 },
  { version: 3, align: [6, 22], ecPerBlock: 26, g1Count: 1, g1Data: 44, g2Count: 0, g2Data: 0 },
  { version: 4, align: [6, 26], ecPerBlock: 18, g1Count: 2, g1Data: 32, g2Count: 0, g2Data: 0 },
  { version: 5, align: [6, 30], ecPerBlock: 24, g1Count: 2, g1Data: 43, g2Count: 0, g2Data: 0 },
  { version: 6, align: [6, 34], ecPerBlock: 16, g1Count: 4, g1Data: 27, g2Count: 0, g2Data: 0 },
  { version: 7, align: [6, 22, 38], ecPerBlock: 18, g1Count: 4, g1Data: 31, g2Count: 0, g2Data: 0 },
  { version: 8, align: [6, 24, 42], ecPerBlock: 22, g1Count: 2, g1Data: 38, g2Count: 2, g2Data: 39 },
  { version: 9, align: [6, 26, 46], ecPerBlock: 22, g1Count: 3, g1Data: 36, g2Count: 2, g2Data: 37 },
  { version: 10, align: [6, 28, 50], ecPerBlock: 26, g1Count: 4, g1Data: 43, g2Count: 1, g2Data: 44 },
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP[i] = EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const work = [...data, ...new Array<number>(ecLen).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return work.slice(data.length);
}

function bchFormatInfo(mask: number): number {
  // EC Level M = 00
  const data = mask & 0x07; // (0 << 3) | mask
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionInfo(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function chooseVersion(byteLen: number): VersionSpec {
  for (const spec of VERSIONS_M) {
    const totalData = spec.g1Count * spec.g1Data + spec.g2Count * spec.g2Data;
    const countBits = spec.version <= 9 ? 8 : 16;
    const headerBits = 4 + countBits;
    const neededBytes = Math.ceil((headerBits + byteLen * 8) / 8);
    if (neededBytes <= totalData) return spec;
  }
  return VERSIONS_M[VERSIONS_M.length - 1];
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): number[] {
  const totalData = spec.g1Count * spec.g1Data + spec.g2Count * spec.g2Data;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  const countBits = spec.version <= 9 ? 8 : 16;
  const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
  const clipped = bytes.slice(0, maxBytes);

  pushBits(0b0100, 4); // Byte mode
  pushBits(clipped.length, countBits);
  for (const b of clipped) pushBits(b, 8);

  // Terminator (up to 4 zero bits) & byte align
  const remainingBits = totalData * 8 - bits.length;
  for (let i = 0; i < Math.min(4, remainingBits); i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }

  let padToggle = true;
  while (dataBytes.length < totalData) {
    dataBytes.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Count; i++) {
    const blk = dataBytes.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Count; i++) {
    const blk = dataBytes.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]);
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const ec of ecBlocks) {
      out.push(ec[col]);
    }
  }
  return out;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function scoreMatrix(m: boolean[][]): number {
  const n = m.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same color in row or col
  for (let i = 0; i < n; i++) {
    let runR = 1;
    let runC = 1;
    for (let j = 1; j < n; j++) {
      if (m[i][j] === m[i][j - 1]) {
        runR++;
      } else {
        if (runR >= 5) penalty += 3 + (runR - 5);
        runR = 1;
      }
      if (m[j][i] === m[j - 1][i]) {
        runC++;
      } else {
        if (runC >= 5) penalty += 3 + (runC - 5);
        runC = 1;
      }
    }
    if (runR >= 5) penalty += 3 + (runR - 5);
    if (runC >= 5) penalty += 3 + (runC - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r][c];
      if (m[r][c + 1] === v && m[r + 1][c] === v && m[r + 1][c + 1] === v) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark ratio deviation
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) dark++;
    }
  }
  const pct = (dark * 100) / (n * n);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = chooseVersion(bytes.length);
  const n = 17 + 4 * spec.version;
  const codewords = buildCodewords(bytes, spec);

  const isFunc = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const base = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  const setFunc = (r: number, c: number, val: boolean) => {
    base[r][c] = val;
    isFunc[r][c] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const border = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const outer = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, !border && (outer || center));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Dark module
  setFunc(n - 8, 8, true);

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      const overlapsFinder =
        (ar <= 8 && ac <= 8) ||
        (ar <= 8 && ac >= n - 9) ||
        (ar >= n - 9 && ac <= 8);
      if (overlapsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunc(ar + dr, ac + dc, val);
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunc[8][i] = true;
      isFunc[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][n - 1 - i] = true;
    if (i < 7) isFunc[n - 1 - i][8] = true;
  }

  // Version info for versions >= 7
  if (spec.version >= 7) {
    const vBits = bchVersionInfo(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = i % 3;
      setFunc(a, n - 11 + b, bit);
      setFunc(n - 11 + b, a, bit);
    }
  }

  // Place data bits
  const dataBits: boolean[] = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) dataBits.push(((cw >> b) & 1) === 1);
  }
  let bitIdx = 0;
  let dirUp = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = dirUp ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          base[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx] : false;
          bitIdx++;
        }
      }
    }
    dirUp = !dirUp;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix = base;

  for (let mask = 0; mask < 8; mask++) {
    const m = base.map((row) => [...row]);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) m[r][c] = !m[r][c];
      }
    }
    const fmt = bchFormatInfo(mask);
    for (let idx = 0; idx < 15; idx++) {
      const bit = ((fmt >> idx) & 1) === 1;
      // Copy A: top-right horizontal (b0..b7) + bottom-left vertical (b8..b14)
      if (idx < 8) m[8][n - 1 - idx] = bit;
      else m[n - 15 + idx][8] = bit;

      // Copy B: top-left vertical (b0..b7) + top-left horizontal (b8..b14)
      if (idx < 6) m[idx][8] = bit;
      else if (idx === 6) m[7][8] = bit;
      else if (idx === 7) m[8][8] = bit;
      else if (idx === 8) m[8][7] = bit;
      else m[8][14 - idx] = bit;
    }

    const s = scoreMatrix(m);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestMatrix = m;
    }
  }

  void bestMask;
  return bestMatrix;
}
