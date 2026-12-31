export const SIGNATURE_SIZES = [4, 8, 16, 32] as const;

export interface SignaturePlan {
  pages: number;
  signatureSize: number;
  signatures: number;
  /** Unprinted pages left at the end of the last signature. */
  blankPages: number;
  /** Book pages that fall in the last signature. */
  pagesInLast: number;
  /** Pages to cut to save a whole signature; 0 when there is no realistic saving. */
  trimToSave: number;
}

/** Cutting up to a quarter of a signature is considered realistic. */
const TRIM_FRACTION = 0.25;

export function planSignatures(pages: number, signatureSize: number): SignaturePlan {
  const count = Math.max(0, Math.floor(pages) || 0);
  const size = Math.max(4, Math.ceil((Math.floor(signatureSize) || 16) / 4) * 4);
  const signatures = Math.ceil(count / size);
  const pagesInLast = signatures === 0 ? 0 : count - (signatures - 1) * size;
  return {
    pages: count,
    signatureSize: size,
    signatures,
    blankPages: signatures * size - count,
    pagesInLast,
    trimToSave: signatures > 1 && pagesInLast <= size * TRIM_FRACTION ? pagesInLast : 0
  };
}
