import type { LineBox, PageLayoutBox, PhysicalRect } from '../engine/typesetBridge.js';

export type LineQualityTier = 'good' | 'warn' | 'bad';

const GOOD_RATIO = 0.5;
const WARN_RATIO = 1.2;

export interface LineIssue {
  /** Position of the page in the document (not the printed folio). */
  pagePosition: number;
  tier: 'warn' | 'bad';
  kind: 'loose' | 'tight';
  ratio: number;
  text: string;
  paragraphId?: string;
  /** Line bounds in page points. */
  rect: PhysicalRect;
}

export interface LineQualityReport {
  /** Justified lines that carry an adjustment ratio. */
  measured: number;
  good: number;
  warn: number;
  bad: number;
  /** Reading order: page, then frame, then line. */
  issues: LineIssue[];
}

/**
 * Tier of a justified line by its Knuth-Plass adjustment ratio. Null when the line is not
 * justified: its word spaces are never stretched, so the ratio says nothing about how it looks.
 */
export function lineQualityTier(line: Pick<LineBox, 'adjustment_ratio' | 'alignment'>): LineQualityTier | null {
  const ratio = line.adjustment_ratio;
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return null;
  if (line.alignment && line.alignment !== 'Justified' && line.alignment !== 'JustifiedAll') return null;
  const abs = Math.abs(ratio);
  return abs <= GOOD_RATIO ? 'good' : abs <= WARN_RATIO ? 'warn' : 'bad';
}

export function analyzeLineQuality(pages: readonly (PageLayoutBox | null | undefined)[]): LineQualityReport {
  const report: LineQualityReport = { measured: 0, good: 0, warn: 0, bad: 0, issues: [] };
  pages.forEach((page, pagePosition) => {
    for (const frame of page?.frames ?? []) {
      for (const line of frame.lines ?? []) {
        const tier = lineQualityTier(line);
        if (!tier) continue;
        report.measured++;
        report[tier]++;
        if (tier === 'good') continue;
        const ratio = line.adjustment_ratio as number;
        report.issues.push({
          pagePosition,
          tier,
          kind: ratio > 0 ? 'loose' : 'tight',
          ratio,
          text: line.text,
          paragraphId: line.paragraph_id ? String(line.paragraph_id) : undefined,
          rect: {
            x: frame.rect.x + (line.x_offset || 0),
            y: frame.rect.y + line.baseline_y - line.height,
            width: line.width,
            height: line.height
          }
        });
      }
    }
  });
  return report;
}
