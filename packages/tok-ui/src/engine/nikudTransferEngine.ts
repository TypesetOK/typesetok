/**
 * Browser-side Niqqud & Te'amim transfer planner and overlap scanner.
 * Produces the transfer plan and diagnostics shown before building.
 * The TTF itself is built by `crates/tok-typeset/src/nikud_build.rs`.
 *
 * Canonical source of truth: `crates/tok-typeset/src/nikud_transfer.rs`.
 * Keep planning rules synchronized with Rust to avoid behavior drift.
 */
import { inspectFontCapabilities, type FontCapabilitySummary } from './fontCapabilities';

export type NikudTransferMode = 'fullTransfer' | 'swapMarkOutlinesOnly';
export type ShevaNaTransferEncoding = 'ss06' | 'unicode05c8';

export interface AnchorOverride {
  baseChar: string;
  markChar: string;
  dx: number;
  dy: number;
}

export interface NikudTransferOptions {
  mode: NikudTransferMode;
  shevaNaEncoding: ShevaNaTransferEncoding;
  includeQamatsQatan: boolean;
  includeShevaNa: boolean;
  includeDageshHazaq: boolean;
  includeInvertedNun: boolean;
  licenseConfirmed: boolean;
  anchorOverrides: AnchorOverride[];
}

export interface OverlapDiagnostic {
  sample: string;
  codepoints: string[];
  severity: 'error' | 'warning';
  reason: string;
}

export interface NikudTransferPlan {
  createdAt: string;
  mode: NikudTransferMode;
  shevaNaEncoding: ShevaNaTransferEncoding;
  source: FontCapabilitySummary;
  target: FontCapabilitySummary;
  codepointsToTransfer: number[];
  appliedOverrides: AnchorOverride[];
  overlaps: OverlapDiagnostic[];
  warnings: string[];
}

export const OVERLAP_STRESS_SAMPLES: ReadonlyArray<{ label: string; text: string }> = [
  { label: 'בראשית', text: 'בְּרֵאשִׁ֖ית' },
  { label: 'קמץ קטן + דגש', text: 'כׇּל־חׇכְמָ֑ה' },
  { label: 'שווא נע + דגש חזק', text: 'בְ\u{05C8}דִ\u{05C9}יקָה' },
  { label: 'נו״ן הפוכה', text: '\u{05C6} וַיְהִי בִּנְסֹעַ \u{05C6}' },
  { label: 'טעם + ניקוד', text: 'הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃' },
];

export const DEFAULT_TRANSFER_OPTIONS: NikudTransferOptions = {
  mode: 'fullTransfer',
  shevaNaEncoding: 'ss06',
  includeQamatsQatan: true,
  includeShevaNa: true,
  includeDageshHazaq: false,
  includeInvertedNun: true,
  licenseConfirmed: false,
  anchorOverrides: [],
};

export function formatCodepointHex(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function scanCapabilitiesForOverlaps(
  target: FontCapabilitySummary,
  options: NikudTransferOptions
): OverlapDiagnostic[] {
  const missingSet = new Set(target.missingCodepoints);
  const findings: OverlapDiagnostic[] = [];

  for (const sample of OVERLAP_STRESS_SAMPLES) {
    const missingInSample: string[] = [];
    for (const ch of sample.text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      if (cp === 0x05c7 && !options.includeQamatsQatan) continue;
      if (cp === 0x05c8 && (!options.includeShevaNa || options.shevaNaEncoding !== 'unicode05c8')) continue;
      if (cp === 0x05c9 && !options.includeDageshHazaq) continue;
      if (cp === 0x05c6 && !options.includeInvertedNun) continue;
      if (missingSet.has(cp)) {
        const hex = formatCodepointHex(cp);
        if (!missingInSample.includes(hex)) missingInSample.push(hex);
      }
    }
    if (missingInSample.length > 0) {
      findings.push({
        sample: sample.text,
        codepoints: missingInSample,
        severity: 'error',
        reason: `חסרים גליפים בגופן היעד: ${missingInSample.join(', ')}`,
      });
    }
  }

  if (!target.hasMark && options.mode === 'swapMarkOutlinesOnly') {
    findings.push({
      sample: 'בְּרֵאשִׁית',
      codepoints: ['GPOS:mark'],
      severity: 'warning',
      reason: 'לגופן היעד חסרה טבלת mark לעיגון מדויק — מומלץ מצב העברה מלאה',
    });
  }
  if (!target.hasMkmk) {
    findings.push({
      sample: 'הַשָּׁמַ֖יִם',
      codepoints: ['GPOS:mkmk'],
      severity: 'warning',
      reason: 'חסרה טבלת mkmk למיקום יחסי בין ניקוד לטעמים תחתיים',
    });
  }

  return findings;
}

export function buildNikudTransferPlan(
  sourceBytes: Uint8Array,
  targetBytes: Uint8Array,
  options: NikudTransferOptions,
  sourceName?: string,
  targetName?: string
): NikudTransferPlan {
  if (!options.licenseConfirmed) {
    throw new Error('יש לאשר את תנאי הרישוי של גופן המקור וגופן היעד לפני ביצוע העברה.');
  }

  const source = inspectFontCapabilities(sourceBytes, sourceName);
  const target = inspectFontCapabilities(targetBytes, targetName);
  const warnings: string[] = [];

  if (!source.isEmbeddable) {
    warnings.push(`גופן המקור מוגבל להטמעה (OS/2 fsType=0x${source.fsType.toString(16).toUpperCase()}).`);
  }
  if (!target.isEmbeddable) {
    warnings.push(`גופן היעד מוגבל להטמעה ב-PDF (OS/2 fsType=0x${target.fsType.toString(16).toUpperCase()}).`);
  }
  if (source.niqqudPresent < 12) {
    warnings.push('בגופן המקור חסרים סימני ניקוד בסיסיים — התוצאה עשויה להיות חלקית.');
  }
  if (
    options.includeShevaNa &&
    options.shevaNaEncoding === 'ss06' &&
    !source.hasSs06 &&
    !target.hasSs06
  ) {
    warnings.push('לא נמצאה תכונת ss06 בגופן המקור או היעד; השווא הנע יישמר כ-U+05B0 עד שתוגדר הטבלה.');
  }

  const codepointsToTransfer = target.missingCodepoints.filter((cp) => {
    if (cp === 0x05c7 && !options.includeQamatsQatan) return false;
    if (cp === 0x05c8 && (!options.includeShevaNa || options.shevaNaEncoding !== 'unicode05c8')) return false;
    if (cp === 0x05c9 && !options.includeDageshHazaq) return false;
    if (cp === 0x05c6 && !options.includeInvertedNun) return false;
    return true;
  });

  if (options.includeDageshHazaq && !target.hasDageshHazaq && !codepointsToTransfer.includes(0x05c9)) {
    codepointsToTransfer.push(0x05c9);
  }

  return {
    createdAt: new Date().toISOString(),
    mode: options.mode,
    shevaNaEncoding: options.shevaNaEncoding,
    source,
    target,
    codepointsToTransfer,
    appliedOverrides: options.anchorOverrides.slice(),
    overlaps: scanCapabilitiesForOverlaps(target, options),
    warnings,
  };
}

export function serializeTransferReportJson(plan: NikudTransferPlan): string {
  return JSON.stringify(
    {
      ...plan,
      codepointsToTransferHex: plan.codepointsToTransfer.map(formatCodepointHex),
    },
    null,
    2
  );
}
