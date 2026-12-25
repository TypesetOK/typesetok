export interface FontCapabilitySummary {
  format: 'TTF' | 'OTF';
  fileName?: string;
  isVariable: boolean;
  fsType: number;
  isEmbeddable: boolean;
  unitsPerEm: number;
  hebrewLettersPresent: number;
  niqqudPresent: number;
  taamimPresent: number;
  hasQamatsQatan: boolean;
  hasShevaNa: boolean;
  hasDageshHazaq: boolean;
  hasInvertedNun: boolean;
  hasJalt: boolean;
  hasSs06: boolean;
  hasMark: boolean;
  hasMkmk: boolean;
  missingCodepoints: number[];
}

const NIQQUD_REQUIRED: number[] = [
  0x05b0, 0x05b1, 0x05b2, 0x05b3, 0x05b4, 0x05b5, 0x05b6, 0x05b7,
  0x05b8, 0x05b9, 0x05ba, 0x05bb, 0x05bc, 0x05bd, 0x05bf, 0x05c1,
  0x05c2, 0x05c7,
];

function readTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

interface TableRecord {
  offset: number;
  length: number;
}

function parseSfntTables(bytes: Uint8Array): Map<string, TableRecord> {
  if (bytes.byteLength < 12) {
    throw new Error('Invalid font file: header is truncated');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sig = readTag(view, 0);
  if (sig === 'wOFF' || sig === 'wOF2') {
    throw new Error('WOFF/WOFF2 web fonts are not supported; supply a TTF or OTF file');
  }
  const numTables = view.getUint16(4, false);
  const map = new Map<string, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    const recOff = 12 + i * 16;
    if (recOff + 16 > bytes.byteLength) break;
    const tag = readTag(view, recOff);
    const offset = view.getUint32(recOff + 8, false);
    const length = view.getUint32(recOff + 12, false);
    if (offset + length <= bytes.byteLength) {
      map.set(tag, { offset, length });
    }
  }
  return map;
}

function hasOpenTypeFeature(
  bytes: Uint8Array,
  table: TableRecord | undefined,
  targetTag: string
): boolean {
  if (!table || table.length < 10) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const featListRel = view.getUint16(table.offset + 6, false);
  const featListOff = table.offset + featListRel;
  if (featListOff + 2 > table.offset + table.length) return false;
  const count = view.getUint16(featListOff, false);
  const start = featListOff + 2;
  const maxRecs = Math.floor((table.offset + table.length - start) / 6);
  for (let i = 0; i < Math.min(count, maxRecs); i++) {
    if (readTag(view, start + i * 6) === targetTag) {
      return true;
    }
  }
  return false;
}

function extractCmapCodepoints(bytes: Uint8Array, cmap: TableRecord | undefined): Set<number> {
  const out = new Set<number>();
  if (!cmap || cmap.length < 4) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numSubtables = view.getUint16(cmap.offset + 2, false);
  for (let i = 0; i < numSubtables; i++) {
    const recOff = cmap.offset + 4 + i * 8;
    if (recOff + 8 > cmap.offset + cmap.length) break;
    const platformId = view.getUint16(recOff, false);
    const encodingId = view.getUint16(recOff + 2, false);
    const subOff = cmap.offset + view.getUint32(recOff + 4, false);
    if (subOff + 4 > bytes.byteLength) continue;
    const isUnicode = platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
    if (!isUnicode) continue;
    const format = view.getUint16(subOff, false);
    if (format === 4 && subOff + 14 <= bytes.byteLength) {
      const segCount = view.getUint16(subOff + 6, false) / 2;
      const endCodesOff = subOff + 14;
      const startCodesOff = endCodesOff + segCount * 2 + 2;
      const idDeltaOff = startCodesOff + segCount * 2;
      const idRangeOff = idDeltaOff + segCount * 2;
      if (idRangeOff + segCount * 2 > bytes.byteLength) continue;
      for (let s = 0; s < segCount; s++) {
        const endCode = view.getUint16(endCodesOff + s * 2, false);
        const startCode = view.getUint16(startCodesOff + s * 2, false);
        const rangeOffset = view.getUint16(idRangeOff + s * 2, false);
        const idDelta = view.getInt16(idDeltaOff + s * 2, false);
        if (startCode === 0xffff) break;
        // Restrict scan to Hebrew + relevant diacritic range for speed
        const lo = Math.max(startCode, 0x0590);
        const hi = Math.min(endCode, 0x05ff);
        for (let cp = lo; cp <= hi; cp++) {
          let gid = 0;
          if (rangeOffset === 0) {
            gid = (cp + idDelta) & 0xffff;
          } else {
            const addr = idRangeOff + s * 2 + rangeOffset + (cp - startCode) * 2;
            if (addr + 2 <= bytes.byteLength) {
              const val = view.getUint16(addr, false);
              gid = val !== 0 ? (val + idDelta) & 0xffff : 0;
            }
          }
          if (gid !== 0) out.add(cp);
        }
      }
    } else if (format === 12 && subOff + 16 <= bytes.byteLength) {
      const numGroups = view.getUint32(subOff + 12, false);
      for (let g = 0; g < numGroups; g++) {
        const gOff = subOff + 16 + g * 12;
        if (gOff + 12 > bytes.byteLength) break;
        const startChar = view.getUint32(gOff, false);
        const endChar = view.getUint32(gOff + 4, false);
        const startGid = view.getUint32(gOff + 8, false);
        const lo = Math.max(startChar, 0x0590);
        const hi = Math.min(endChar, 0x05ff);
        for (let cp = lo; cp <= hi; cp++) {
          if (startGid + (cp - startChar) !== 0) out.add(cp);
        }
      }
    }
  }
  return out;
}

/**
 * Inspects a raw TTF/OTF byte buffer offline for Hebrew/niqqud/taamim coverage,
 * OS/2 fsType embedding permissions, and OpenType features (`jalt`, `ss06`, `mark`, `mkmk`).
 */
export function inspectFontCapabilities(bytes: Uint8Array, fileName?: string): FontCapabilitySummary {
  const tables = parseSfntTables(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let format: 'TTF' | 'OTF';
  if (tables.has('glyf')) {
    format = 'TTF';
  } else if (tables.has('CFF ') || tables.has('CFF2')) {
    format = 'OTF';
  } else {
    throw new Error('Font lacks glyf, CFF, or CFF2 outline tables');
  }

  const head = tables.get('head');
  const unitsPerEm = head && head.length >= 20 ? view.getUint16(head.offset + 18, false) : 1000;
  const os2 = tables.get('OS/2');
  const fsType = os2 && os2.length >= 10 ? view.getUint16(os2.offset + 8, false) : 0;
  const isEmbeddable = (fsType & 0x0002) === 0;
  const isVariable = tables.has('fvar');

  const cps = extractCmapCodepoints(bytes, tables.get('cmap'));
  let hebrewLettersPresent = 0;
  for (let cp = 0x05d0; cp <= 0x05ea; cp++) {
    if (cps.has(cp)) hebrewLettersPresent++;
  }

  const missingCodepoints: number[] = [];
  let niqqudPresent = 0;
  for (const cp of NIQQUD_REQUIRED) {
    if (cps.has(cp)) niqqudPresent++;
    else missingCodepoints.push(cp);
  }

  let taamimPresent = 0;
  for (let cp = 0x0591; cp <= 0x05af; cp++) {
    if (cps.has(cp)) taamimPresent++;
    else missingCodepoints.push(cp);
  }

  const hasQamatsQatan = cps.has(0x05c7);
  const hasShevaNa = cps.has(0x05c8);
  const hasDageshHazaq = cps.has(0x05c9);
  const hasInvertedNun = cps.has(0x05c6);
  for (const [cp, ok] of [
    [0x05c6, hasInvertedNun],
    [0x05c8, hasShevaNa],
    [0x05c9, hasDageshHazaq],
  ] as const) {
    if (!ok && !missingCodepoints.includes(cp)) missingCodepoints.push(cp);
  }

  const gsub = tables.get('GSUB');
  const gpos = tables.get('GPOS');

  return {
    format,
    fileName,
    isVariable,
    fsType,
    isEmbeddable,
    unitsPerEm,
    hebrewLettersPresent,
    niqqudPresent,
    taamimPresent,
    hasQamatsQatan,
    hasShevaNa,
    hasDageshHazaq,
    hasInvertedNun,
    hasJalt: hasOpenTypeFeature(bytes, gsub, 'jalt'),
    hasSs06: hasOpenTypeFeature(bytes, gsub, 'ss06'),
    hasMark: hasOpenTypeFeature(bytes, gpos, 'mark'),
    hasMkmk: hasOpenTypeFeature(bytes, gpos, 'mkmk'),
    missingCodepoints,
  };
}

/**
 * Selects the widest OpenType `jalt` level (1..3) whose extra advance fits in `slackPt`.
 * Returns `0` when no variant fits.
 */
export function selectJaltLevel(slackPt: number, levelDeltasPt: readonly [number, number, number]): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(slackPt) || slackPt <= 0) return 0;
  let chosen: 0 | 1 | 2 | 3 = 0;
  for (let i = 0; i < 3; i++) {
    const delta = levelDeltasPt[i];
    if (Number.isFinite(delta) && delta > 0 && delta <= slackPt + 0.05) {
      chosen = (i + 1) as 1 | 2 | 3;
    }
  }
  return chosen;
}
