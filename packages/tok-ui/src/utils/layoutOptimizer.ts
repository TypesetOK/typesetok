import type { DocumentRootJson, ParagraphStyleJson, StylePatchJson } from '../engine/documentBridge.js';
import type { PageLayoutBox } from '../engine/typesetBridge.js';
import { analyzeLineQuality } from './lineQuality.js';
import { planSignatures } from './printSheets.js';

/** A small change to the body text and margins. Headings and centred text keep their size. */
export interface LayoutVariant {
  fontScale: number;
  leadingScale: number;
  /** Added to all four margins. */
  marginDeltaMm: number;
}

export interface LayoutMeasure {
  pages: number;
  signatures: number;
  blankPages: number;
  measuredLines: number;
  poorLines: number;
  /** Weighted share of uneven lines, 0 (all even) to 1 (all poor). */
  unevenness: number;
  overset: number;
}

export interface MeasuredVariant {
  variant: LayoutVariant;
  measure: LayoutMeasure;
}

export type RecommendationKind = 'economical' | 'balanced' | 'even';

export interface Recommendation extends MeasuredVariant {
  kind: RecommendationKind;
}

export const UNCHANGED: LayoutVariant = { fontScale: 1, leadingScale: 1, marginDeltaMm: 0 };
const MIN_BODY_PT = 9;
const MIN_MARGIN_MM = 10;
const MARGIN_KEYS = ['marginTopMm', 'marginBottomMm', 'marginInsideMm', 'marginOutsideMm'] as const;

const round = (v: number) => Math.round(v * 100) / 100;
const isBody = (alignment: unknown) => alignment === 'Justified' || alignment === 'JustifiedAll';
export const variantKey = (v: LayoutVariant) => `${round(v.fontScale)}|${round(v.leadingScale)}|${round(v.marginDeltaMm)}`;

/** Returns a changed copy of the document, or null when the change would hurt legibility. */
export function applyLayoutVariant(root: DocumentRootJson, v: LayoutVariant): DocumentRootJson | null {
  const doc = JSON.parse(JSON.stringify(root)) as DocumentRootJson;
  const scale = (target: ParagraphStyleJson | StylePatchJson): boolean => {
    if (typeof target.font_size_pt === 'number') {
      const next = round(target.font_size_pt * v.fontScale);
      if (next < target.font_size_pt && next < MIN_BODY_PT) return false;
      target.font_size_pt = next;
    }
    // Leading follows the type size, then its own change.
    if (typeof target.line_height_pt === 'number') target.line_height_pt = round(target.line_height_pt * v.fontScale * v.leadingScale);
    return true;
  };

  const used = new Set<string>();
  const bodyStyles = new Set((doc.paragraph_styles ?? []).filter((s) => isBody(s.alignment)).map((s) => s.id));
  for (const section of doc.sections ?? []) {
    for (const flow of section.flows ?? []) {
      for (const p of flow.paragraphs ?? []) {
        used.add(p.style_id);
        const patches = p.style_patches ?? [];
        const override = patches.map((patch) => patch.alignment).filter(Boolean).pop();
        if (!(override ? isBody(override) : bodyStyles.has(p.style_id))) continue;
        for (const patch of patches) {
          if (!scale(patch)) return null;
        }
        for (const span of p.spans ?? []) {
          if (typeof span.format?.font_size_pt === 'number') span.format.font_size_pt = round(span.format.font_size_pt * v.fontScale);
        }
      }
    }
  }
  for (const style of doc.paragraph_styles ?? []) {
    if (used.has(style.id) && bodyStyles.has(style.id) && !scale(style)) return null;
  }

  const settings = doc.metadata?.document_settings as unknown as Record<string, unknown> | undefined;
  if (v.marginDeltaMm !== 0) {
    if (!settings) return null;
    for (const key of MARGIN_KEYS) {
      const current = settings[key];
      if (typeof current !== 'number') return null;
      const next = round(current + v.marginDeltaMm);
      if (next < current && next < MIN_MARGIN_MM) return null;
      settings[key] = next;
    }
  }
  return doc;
}

export function measureLayout(pages: PageLayoutBox[], signatureSize: number): LayoutMeasure {
  const quality = analyzeLineQuality(pages);
  const plan = planSignatures(pages.length, signatureSize);
  let overset = 0;
  for (const page of pages) {
    for (const frame of page.frames ?? []) overset += frame.overset_lines ?? 0;
  }
  return {
    pages: pages.length,
    signatures: plan.signatures,
    blankPages: plan.blankPages,
    measuredLines: quality.measured,
    poorLines: quality.bad,
    unevenness: quality.measured ? (quality.bad + quality.warn * 0.35) / quality.measured : 0,
    overset
  };
}

/** First pass: a coarse grid, closest to the current design first. */
export function coarseVariants(): LayoutVariant[] {
  const out: LayoutVariant[] = [];
  for (const fontScale of [1, 0.97, 0.94, 1.03]) {
    for (const leadingScale of [1, 0.96, 1.04]) {
      for (const marginDeltaMm of [0, -1.5, 1.5]) out.push({ fontScale, leadingScale, marginDeltaMm });
    }
  }
  return out.sort((a, b) => changeSize(a) - changeSize(b));
}

/** Second pass: fine steps around a promising variant. */
export function neighbours(v: LayoutVariant): LayoutVariant[] {
  return [
    { ...v, fontScale: v.fontScale - 0.01 },
    { ...v, fontScale: v.fontScale + 0.01 },
    { ...v, leadingScale: v.leadingScale - 0.015 },
    { ...v, leadingScale: v.leadingScale + 0.015 }
  ];
}

/** 0 for no change; about 1 for the largest change in the grid. */
export function changeSize(v: LayoutVariant): number {
  return (Math.abs(v.fontScale - 1) / 0.06 + Math.abs(v.leadingScale - 1) / 0.055 + Math.abs(v.marginDeltaMm) / 1.5) / 3;
}

/**
 * Up to three different variants that are better than the current layout. Each kind has its own
 * promise: "economical" saves paper, "even" has fewer uneven lines at no extra signature, and
 * "balanced" does not get worse in either.
 */
export function recommend(baseline: LayoutMeasure, candidates: MeasuredVariant[]): Recommendation[] {
  const usable = candidates.filter((c) => c.measure.pages > 0 && c.measure.overset <= baseline.overset && changeSize(c.variant) > 0);
  const saving = (m: LayoutMeasure) => baseline.signatures - m.signatures;
  const gain = (m: LayoutMeasure) => baseline.unevenness - m.unevenness;
  const pick = (kind: RecommendationKind, ok: (m: LayoutMeasure) => boolean, score: (c: MeasuredVariant) => number) => {
    const best = usable
      .filter((c) => ok(c.measure) && !out.some((r) => variantKey(r.variant) === variantKey(c.variant)))
      .sort((a, b) => score(b) - score(a))[0];
    if (best) out.push({ kind, ...best });
  };
  const out: Recommendation[] = [];
  pick('economical', (m) => saving(m) > 0, (c) => saving(c.measure) * 100 - c.measure.unevenness * 20 - changeSize(c.variant) * 2);
  pick('even', (m) => saving(m) >= 0 && gain(m) > 0.002, (c) => gain(c.measure) * 100 - changeSize(c.variant));
  pick(
    'balanced',
    (m) => saving(m) >= 0 && gain(m) >= 0 && (saving(m) > 0 || gain(m) > 0.002),
    (c) => saving(c.measure) * 5 + gain(c.measure) * 60 - changeSize(c.variant) * 6
  );
  return out;
}

export interface OptimizeOptions {
  signatureSize: number;
  typeset: (doc: DocumentRootJson) => Promise<PageLayoutBox[]>;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
}

/** Typesets the variants with the real engine, one at a time. Null when cancelled. */
export async function optimizeLayout(
  root: DocumentRootJson,
  options: OptimizeOptions
): Promise<{ baseline: LayoutMeasure; recommendations: Recommendation[]; tried: number } | null> {
  const baseline = measureLayout(await options.typeset(root), options.signatureSize);
  const results: MeasuredVariant[] = [];
  const seen = new Set([variantKey(UNCHANGED)]);
  const coarse = coarseVariants();
  let total = coarse.length + 12;
  let done = 0;

  const run = async (variants: LayoutVariant[]): Promise<boolean> => {
    for (const variant of variants) {
      if (options.isCancelled?.()) return false;
      options.onProgress?.(++done, total);
      if (seen.has(variantKey(variant))) continue;
      seen.add(variantKey(variant));
      const doc = applyLayoutVariant(root, variant);
      if (doc) results.push({ variant, measure: measureLayout(await options.typeset(doc), options.signatureSize) });
    }
    return !options.isCancelled?.();
  };

  if (!(await run(coarse))) return null;
  const fine = recommend(baseline, results).flatMap((r) => neighbours(r.variant));
  total = coarse.length + fine.length;
  if (!(await run(fine))) return null;
  return { baseline, recommendations: recommend(baseline, results), tried: results.length };
}
