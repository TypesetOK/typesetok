/**
 * Shared page descriptor and active 3-page window helper used by `SpreadCanvas`
 * and layout bridges.
 */

export interface PageDescriptor {
  pageIndex: number;
  gematriaNumber: string;
  widthPt: number;
  heightPt: number;
  htmlContent: string;
  layoutBox?: unknown;
}

/** Inclusive [start, end] positions that must be mounted around `center` (empty when there are no pages). */
export function computeActiveWindow(center: number, total: number): { start: number; end: number } {
  if (total <= 0) return { start: 0, end: -1 };
  const c = Math.max(0, Math.min(total - 1, Math.floor(center)));
  return { start: Math.max(0, c - 1), end: Math.min(total - 1, c + 1) };
}
