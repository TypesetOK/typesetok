/** Sheet thickness in millimetres. Typical values; the printer's own figure always takes precedence. */
export const PAPER_STOCKS = [
  { id: 'offset-70', labelKey: 'coverPaperOffset70', caliperMm: 0.092 },
  { id: 'offset-80', labelKey: 'coverPaperOffset80', caliperMm: 0.104 },
  { id: 'offset-90', labelKey: 'coverPaperOffset90', caliperMm: 0.116 },
  { id: 'cream-80', labelKey: 'coverPaperCream80', caliperMm: 0.13 },
  { id: 'coated-115', labelKey: 'coverPaperCoated115', caliperMm: 0.09 }
] as const;

export interface CoverGeometryInput {
  pageWidthMm: number;
  pageHeightMm: number;
  pageCount: number;
  caliperMm: number;
  /** Added to the block thickness for the cover board, glue and end papers. */
  coverAllowanceMm: number;
  bleedMm: number;
  /** Hebrew books open from the right, so seen from outside the front cover is on the left. */
  rtl: boolean;
}

export interface CoverPanel {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface CoverGeometry {
  spineMm: number;
  bleedMm: number;
  /** Full artwork size including bleed. */
  widthMm: number;
  heightMm: number;
  front: CoverPanel;
  spine: CoverPanel;
  back: CoverPanel;
}

export const MIN_SPINE_TEXT_MM = 6;

const round2 = (v: number) => Math.round(v * 100) / 100;

/** One sheet carries two pages, so the block is half the page count times the sheet thickness. */
export function spineWidthMm(pageCount: number, caliperMm: number, coverAllowanceMm: number): number {
  const sheets = Math.ceil(Math.max(0, pageCount) / 2);
  return round2(sheets * Math.max(0, caliperMm) + Math.max(0, coverAllowanceMm));
}

export function computeCoverGeometry(input: CoverGeometryInput): CoverGeometry {
  const { pageWidthMm: w, pageHeightMm: h, bleedMm: bleed } = input;
  const spineMm = spineWidthMm(input.pageCount, input.caliperMm, input.coverAllowanceMm);
  const panel = (xMm: number, widthMm: number): CoverPanel => ({ xMm: round2(xMm), yMm: bleed, widthMm, heightMm: h });
  const left = panel(bleed, w);
  const right = panel(bleed + w + spineMm, w);
  return {
    spineMm,
    bleedMm: bleed,
    widthMm: round2(2 * w + spineMm + 2 * bleed),
    heightMm: round2(h + 2 * bleed),
    front: input.rtl ? left : right,
    spine: panel(bleed + w, spineMm),
    back: input.rtl ? right : left
  };
}
