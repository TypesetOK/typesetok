/**
 * Typeset Bridge
 *
 * Maps Rust `PageLayoutBox` geometry produced by `tok-cli typeset-document`
 * (and `TypesettingEngine::typeset_document`) to UI `PageDescriptor` objects
 * rendered natively in SpreadCanvas.
 */

import { PageDescriptor } from 'tok-viewer';
import { toHebrewGematria } from '../gematria.js';
import { t } from '../i18n.js';
import { ColorJson, colorJsonToCss } from './documentBridge.js';
import { LineRunLookup, locateLines, renderStyledLine, safeCssColor } from './lineRuns.js';

export interface PhysicalPoint {
  x: number;
  y: number;
}

export interface PhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GlyphBox {
  glyph_id: number;
  cluster: number;
  x: number;
  y: number;
  width: number;
  height: number;
  character?: string;
  font_index?: number;
  /** Horizontal widening of an Ahalterm letter's shape (0.12 = 12% wider), set by justification Tier 2. */
  stretch?: number;
}

export interface VisualLineRun {
  text: string;
  font_family: string;
  font_size_pt: number;
  font_weight: number;
  italic?: boolean;
  underline?: boolean;
  color_css: string;
}

export interface PlacedTableCellBox {
  rect: PhysicalRect;
  lines: LineBox[];
  is_header?: boolean;
}

export interface PlacedTableRowBox {
  rect: PhysicalRect;
  cells: PlacedTableCellBox[];
  col_xs?: number[];
  is_header?: boolean;
  draw_top_rule?: boolean;
}

export interface RunningHeaderBox {
  text: string;
  folio_text: string;
  is_recto: boolean;
  folio_position?: string;
  suppressed: boolean;
  height_pt: number;
  /** Engine placement (pt, top-down): baseline over the text block, in the top margin. */
  baseline_y?: number;
  left_x?: number;
  right_x?: number;
  font_size_pt?: number;
  font_family?: string;
}

export interface LineBox {
  line_index: number;
  paragraph_id?: string | null;
  baseline_y: number;
  height: number;
  width: number;
  glyphs?: GlyphBox[];
  text: string;
  is_rtl: boolean;
  fonts?: string[];
  is_drop_cap?: boolean;
  x_offset?: number;
  alignment?: 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center';
  visual_runs?: VisualLineRun[];
  adjustment_ratio?: number | null;
  table_row?: PlacedTableRowBox | null;
  inline_image?: PlacedImageBox | null;
}

export interface TextFrameBox {
  frame_id: string;
  flow_id: string;
  rect: PhysicalRect;
  lines: LineBox[];
  has_overset?: boolean;
  overset_lines?: number;
  overset_chars?: number;
}

export interface BreakToken {
  section_index: number;
  paragraph_index: number;
  char_offset: number;
}

export interface PlacedImageBox {
  asset_path: string;
  rect: PhysicalRect;
  intrinsic_width_px: number;
  intrinsic_height_px: number;
  effective_dpi_x: number;
  effective_dpi_y: number;
  paragraph_id?: string | null;
}

export interface PlacedOrnamentBox {
  ornament_id: string;
  asset_path?: string | null;
  rect: PhysicalRect;
  color: ColorJson;
}

export type DiagnosticSeverity = 'Info' | 'Warning' | 'Error';

export interface WaiverRecord {
  code: string;
  reason: string;
  approved_by?: string | null;
}

export interface LayoutDiagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  page_index: number;
  bottom_delta_pt?: number | null;
  waiver?: WaiverRecord | null;
}

export type PreflightStatus = 'Pass' | 'Warning' | 'Fail';

export interface PreflightCheckItem {
  id: string;
  category: string;
  title: string;
  status: PreflightStatus;
  summary: string;
  details?: string[];
}

export interface MissingFontDiagnostic {
  family: string;
  missing_family: boolean;
  missing_hebrew_coverage: boolean;
  missing_niqqud_coverage?: boolean;
  missing_taamim_coverage?: boolean;
  permission_error?: string | null;
}

export interface PreflightIssue {
  code: string;
  check_id: string;
  severity: PreflightStatus;
  page_number?: number | null;
  location?: string | null;
  message: string;
  message_he: string;
  suggestion?: string | null;
  suggestion_he?: string | null;
}

export interface PreflightReport {
  overall_status: PreflightStatus;
  profile_name: string;
  pdfx_standard: string;
  total_pages: number;
  checks: PreflightCheckItem[];
  missing_fonts?: MissingFontDiagnostic[];
  low_dpi_images_count: number;
  balance_warnings_count: number;
  issues?: PreflightIssue[];
  error_count?: number;
  warning_count?: number;
  affected_pages?: number[];
}

export interface PageLayoutBox {
  page_index: number;
  page_number_gematria: string;
  dimensions: PhysicalRect;
  frames: TextFrameBox[];
  break_token?: BreakToken | null;
  is_blank?: boolean;
  column_rules?: [number, number, number, number][];
  images?: PlacedImageBox[];
  ornaments?: PlacedOrnamentBox[];
  diagnostics?: LayoutDiagnostic[];
  running_header?: RunningHeaderBox | null;
}

/**
 * Reads a typeset IPC response: `layoutJson` is the engine output as text (either a page
 * array or `{ pages, preflight }`); older shells sent already-parsed `pages`/`preflight`.
 */
export function readTypesetResponse(res: { layoutJson?: string; pages?: unknown; preflight?: unknown }): {
  pages: PageLayoutBox[];
  preflight: PreflightReport | null;
} {
  const parsed: any = typeof res.layoutJson === 'string' ? JSON.parse(res.layoutJson) : res;
  if (Array.isArray(parsed)) return { pages: parsed, preflight: null };
  return {
    pages: Array.isArray(parsed?.pages) ? parsed.pages : [],
    preflight: (parsed?.preflight ?? null) as PreflightReport | null,
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export const ENGINE_FONT_STACK = "'Frank Ruhl Libre', 'Noto Rashi Hebrew', 'Noto Serif Hebrew', 'David Libre', serif";

export function formatEngineFont(family?: string, isPrimary = true): { fontFamily: string; fontWeight?: number } {
  if (!family) {
    return {
      fontFamily: isPrimary
        ? `'Frank Ruhl Libre', ${ENGINE_FONT_STACK}`
        : `'Noto Rashi Hebrew', ${ENGINE_FONT_STACK}`
    };
  }

  const isBold = family.endsWith(' Bold') || family.includes('Bold');
  const baseFamily = family
    .replace(/\s+Bold$/i, '')
    .replace(/['"\\;{}()<>]/g, '')
    .trim();

  if (!baseFamily) {
    return {
      fontFamily: isPrimary
        ? `'Frank Ruhl Libre', ${ENGINE_FONT_STACK}`
        : `'Noto Rashi Hebrew', ${ENGINE_FONT_STACK}`
    };
  }

  return {
    fontFamily: `'${baseFamily}', ${ENGINE_FONT_STACK}`,
    fontWeight: isBold ? 700 : undefined
  };
}

function renderVisualRunsHtml(runs: VisualLineRun[], isPrimary: boolean): string {
  return runs.map((run) => {
    const css: string[] = [];
    if (run.font_family) {
      css.push(`font-family: ${formatEngineFont(run.font_family, isPrimary).fontFamily}`);
    }
    if (run.font_size_pt && Number.isFinite(run.font_size_pt)) {
      css.push(`font-size: ${run.font_size_pt.toFixed(2)}pt`);
    }
    if (run.font_weight) {
      css.push(`font-weight: ${run.font_weight >= 600 ? 700 : 400}`);
    }
    if (run.italic) css.push('font-style: italic');
    if (run.underline) css.push('text-decoration: underline');
    const safeColor = safeCssColor(run.color_css);
    if (safeColor) css.push(`color: ${safeColor}`);
    const piece = escapeHtml(run.text || '');
    return css.length > 0 ? `<span style="${css.join('; ')};">${piece}</span>` : piece;
  }).join('');
}

const ALLOWED_INLINE_TAGS = new Set(['b', 'strong', 'em', 'i', 'span', 'mark']);

export function renderLineText(text: string, isDropCap = false): string {
  // Escape everything first, then re-enable strictly allowlisted bare formatting tags
  // (no arbitrary attributes, no event handlers, no nested tag smuggling).
  let escaped = escapeHtml(text);
  if (/&lt;\/?(b|strong|em|i|span|mark)(?:\s[^&]*)?&gt;/i.test(escaped)) {
    escaped = escaped.replace(/&lt;(\/?)(b|strong|em|i|span|mark)(?:\s[^&]*)?&gt;/gi, (_m, close: string, tag: string) => {
      const lower = tag.toLowerCase();
      if (!ALLOWED_INLINE_TAGS.has(lower)) return '';
      return `<${close}${lower}>`;
    });
    return escaped;
  }

  if (isDropCap) {
    escaped = escaped.replace(/^([^\s]+)/, '<strong class="tok-opening-word" style="font-weight: 800; font-size: 1.12em;">$1</strong>');
  }
  return escaped;
}

/**
 * Converts Rust PageLayoutBox array to tok-viewer PageDescriptor array.
 * Uses exact text positions, line heights, baselines, paragraph IDs,
 * and page dimensions calculated by the Rust typesetting engine.
 */
function renderPlacedImageInner(assetPath: string, _dpi: number): string {
  const safePath = escapeHtml(assetPath);
  return `<img src="${safePath}" alt="${safePath}" style="width: 100%; height: 100%; object-fit: contain; display: block;" />`;
}

export function layoutToPageDescriptors(pages: PageLayoutBox[], lineRuns?: LineRunLookup): PageDescriptor[] {
  if (!Array.isArray(pages) || pages.length === 0) {
    return [];
  }

  // The engine reports line text only. Where each line sits inside its paragraph tells us
  // which formatting (italic, underline, colour, ...) to paint on which part of it.
  const locatedLines = lineRuns
    ? locateLines(pages.flatMap((p) => (p.frames || []).flatMap((f) => f.lines || [])), lineRuns)
    : null;

  return pages.map((pageBox) => {
    const pageIndex = typeof pageBox.page_index === 'number' ? pageBox.page_index : 0;
    const gematriaNumber = pageBox.page_number_gematria || toHebrewGematria(pageIndex + 1);
    const pageWidth = pageBox.dimensions?.width || 595.28;
    const pageHeight = pageBox.dimensions?.height || 841.89;

    if (pageBox.is_blank) {
      return {
        pageIndex,
        gematriaNumber: '',
        widthPt: pageWidth,
        heightPt: pageHeight,
        htmlContent: `
          <div class="tok-page-layout-rust tok-page-blank" data-page-index="${pageIndex}" style="position: relative; width: 100%; height: 100%; overflow: hidden;">
            <div class="tok-blank-page-notice" style="position: absolute; top: 50%; left: 0; right: 0; text-align: center; color: var(--tok-text-muted, #888); font-size: 11px; font-style: italic; opacity: 0.5;">${escapeHtml(t('canvasBlankPageNotice'))}</div>
          </div>
        `
      };
    }

    // Identify footnote/apparatus frames to draw separator rules (33% rule above primary apparatus, 18% rule between apparatuses)
    const footnoteFrameIdsOrdered = (pageBox.frames || [])
      .filter((f) => {
        const fid = (f.flow_id || '').toLowerCase();
        const frid = (f.frame_id || '').toLowerCase();
        return (
          fid === 'notes' ||
          fid === 'footnote' ||
          fid === 'footnotes' ||
          fid === 'heorot' ||
          fid === 'biurim' ||
          fid === 'mekorot' ||
          frid.includes('_footnote_')
        );
      })
      .sort((a, b) => a.rect.y - b.rect.y)
      .map((f) => f.frame_id);

    const framesHtml = (pageBox.frames || []).map((frame) => {
      const leftPt = frame.rect.x;
      const topPt = frame.rect.y;
      const widthPt = frame.rect.width;
      const heightPt = frame.rect.height;

      const rawFlowId = frame.flow_id || 'gemara';
      const flowId = (rawFlowId === 'main' || rawFlowId === 'primary') ? 'gemara' : rawFlowId;
      const frameId = frame.frame_id || `frame_${pageIndex}_${flowId}`;

      const isExpansion = flowId.endsWith('_expansion');
      const rawBaseFlowId = isExpansion ? flowId.replace(/_expansion$/, '') : flowId;
      const baseFlowId = (rawBaseFlowId === 'main' || rawBaseFlowId === 'primary') ? 'gemara' : rawBaseFlowId;

      const fnOrderIdx = footnoteFrameIdsOrdered.indexOf(frame.frame_id);
      const isFootnoteFrame =
        fnOrderIdx >= 0 ||
        baseFlowId === 'notes' ||
        baseFlowId === 'footnote' ||
        baseFlowId === 'heorot' ||
        baseFlowId === 'biurim' ||
        baseFlowId === 'mekorot';

      let flowClass = 'tok-frame-comm';
      if (baseFlowId === 'gemara' || baseFlowId === 'main' || baseFlowId === 'primary') {
        flowClass = 'tok-frame-gemara';
      } else if (isFootnoteFrame) {
        flowClass = 'tok-frame-notes';
      } else if (isExpansion) {
        flowClass = 'tok-frame-comm tok-frame-expansion tok-frame-l-shape';
      }

      const separatorRuleHtml = isFootnoteFrame && frame.lines && frame.lines.length > 0
        ? `<div class="tok-footnote-separator-rule" data-rule-tier="${fnOrderIdx <= 0 ? 'primary' : 'inter-apparatus'}" style="position: absolute; top: 0; right: 0; width: ${fnOrderIdx <= 0 ? '33%' : '18%'}; height: ${fnOrderIdx <= 0 ? '0.75pt' : '0.5pt'}; background: var(--tok-ink-rule, #222);"></div>`
        : '';

      const isPrimary = baseFlowId === 'gemara' || baseFlowId === 'main' || baseFlowId === 'primary';

      // Lines that reach the column measure are justified; the page view stretches them to match.
      const frameMaxLineW = Math.max(0, ...(frame.lines || []).map((l) => l.width || 0));
      const dropCapLines = (frame.lines || []).filter((l) => l.is_drop_cap);
      const linesHtml = (frame.lines || []).map((line) => {
        if (line.table_row) {
          const row = line.table_row;
          const rowTop = Math.max(0, line.baseline_y - line.height);
          const rowH = Math.max(1, row.rect?.height || line.height);
          const rowW = Math.max(1, row.rect?.width || widthPt);
          const paraAttr = line.paragraph_id ? ` data-para-id="${escapeHtml(String(line.paragraph_id))}"` : '';
          const cellsHtml = (row.cells || [])
            .map((cell) => {
              const cellLinesHtml = (cell.lines || [])
                .map((cl) => {
                  const clTop = Math.max(0, cl.baseline_y - cl.height);
                  const clFont = formatEngineFont(cl.fonts?.[0], isPrimary);
                  const clSize = (cl.glyphs && cl.glyphs.length > 0 && cl.glyphs[0].height > 0)
                    ? cl.glyphs[0].height
                    : Math.max(7, Math.round(cl.height * 0.76 * 10) / 10);
                  const clContent = (cl.visual_runs && cl.visual_runs.length > 0)
                    ? renderVisualRunsHtml(cl.visual_runs, isPrimary)
                    : renderLineText(cl.text, cl.is_drop_cap);
                  return `<div class="tok-table-cell-line" style="position: absolute; top: ${clTop.toFixed(2)}pt; left: 2pt; right: 2pt; height: ${Math.max(1, cl.height).toFixed(2)}pt; line-height: ${Math.max(1, cl.height).toFixed(2)}pt; font-family: ${clFont.fontFamily}; font-size: ${clSize.toFixed(2)}pt;${cell.is_header || row.is_header ? ' font-weight: 700;' : ''} direction: ${cl.is_rtl ? 'rtl' : 'ltr'}; text-align: ${cl.is_rtl ? 'right' : 'left'}; white-space: nowrap; overflow: hidden;">${clContent}</div>`;
                })
                .join('');
              return `<div class="tok-table-cell" style="position: absolute; left: ${cell.rect.x.toFixed(2)}pt; top: ${cell.rect.y.toFixed(2)}pt; width: ${cell.rect.width.toFixed(2)}pt; height: ${cell.rect.height.toFixed(2)}pt; border-inline-end: 0.4pt solid rgba(40,40,40,0.4); box-sizing: border-box; overflow: hidden;">${cellLinesHtml}</div>`;
            })
            .join('');
          const topBorder = row.draw_top_rule ? 'border-top: 0.6pt solid rgba(40,40,40,0.65);' : '';
          const headerBg = row.is_header ? 'background: rgba(148,163,184,0.12);' : '';
          return `<div class="tok-line-box tok-table-row" data-line-index="${line.line_index}"${paraAttr} style="position: absolute; top: ${rowTop.toFixed(2)}pt; left: 0; width: ${rowW.toFixed(2)}pt; height: ${rowH.toFixed(2)}pt; ${topBorder} border-bottom: 0.5pt solid rgba(40,40,40,0.55); border-inline-start: 0.4pt solid rgba(40,40,40,0.4); ${headerBg} box-sizing: border-box;">${cellsHtml}</div>`;
        }
        if (line.inline_image) {
          const img = line.inline_image;
          const imgTop = Math.max(0, line.baseline_y - line.height);
          const dpi = Math.round(Math.min(img.effective_dpi_x, img.effective_dpi_y));
          const lowDpiClass = dpi > 0 && dpi < 300 ? ' tok-low-dpi' : '';
          const paraAttr = line.paragraph_id ? ` data-para-id="${escapeHtml(String(line.paragraph_id))}"` : '';
          return `<div class="tok-line-box tok-placed-image tok-inline-image${lowDpiClass}" data-line-index="${line.line_index}"${paraAttr} data-asset-path="${escapeHtml(img.asset_path)}" data-dpi="${dpi}" style="position: absolute; top: ${imgTop.toFixed(2)}pt; left: ${img.rect.x.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; overflow: hidden; box-sizing: border-box;">${renderPlacedImageInner(img.asset_path, dpi)}</div>`;
        }
        let boxLeft = line.x_offset || 0;
        let boxRight = widthPt;
        // The engine places every glyph. A right-to-left line that stops short of the
        // frame's right edge was moved on purpose (window under the first word, centered
        // last line), so the box follows the glyphs instead of flushing the text right.
        let glyphPlaced = false;
        if (line.is_rtl && !line.is_drop_cap && line.glyphs && line.glyphs.length > 0) {
          let gl = Infinity;
          let gr = -Infinity;
          for (const g of line.glyphs) {
            gl = Math.min(gl, g.x);
            gr = Math.max(gr, g.x + g.width);
          }
          const left = boxLeft + gl;
          const right = boxLeft + gr;
          if (Number.isFinite(left) && Number.isFinite(right) && right > left && widthPt - right > 1) {
            boxLeft = Math.max(0, left);
            boxRight = Math.min(widthPt, right);
            glyphPlaced = true;
          }
        }
        if (!glyphPlaced && !line.is_drop_cap && dropCapLines.length > 0) {
          const lineTop = Math.max(0, line.baseline_y - line.height);
          const lineBot = line.baseline_y;
          for (const dc of dropCapLines) {
            if (dc.paragraph_id && line.paragraph_id && dc.paragraph_id !== line.paragraph_id) continue;
            const dcTop = Math.max(0, dc.baseline_y - dc.height);
            const dcBot = dcTop + dc.height;
            if (lineBot > dcTop + 0.5 && lineTop < dcBot - 0.5) {
              const dcX = dc.x_offset || 0;
              if (dcX > boxLeft && dcX < boxRight) {
                boxRight = Math.min(boxRight, dcX);
              }
            }
          }
        }
        const lineMeasure = Math.max(1, boxRight - boxLeft);
        const lineAlign = line.alignment ?? 'Justified';
        const isJustifiedLine =
          (lineAlign === 'JustifiedAll' ||
            ((lineAlign === 'Justified' || lineAlign === 'InvertedGoblet') &&
              (line.width >= frameMaxLineW - 0.5 || line.width >= lineMeasure * 0.985))) &&
          (line.width || 0) > 0 &&
          /\S\s+\S/.test(line.text || '');
        const textAlignCss =
          lineAlign === 'Center' || (lineAlign === 'InvertedGoblet' && !isJustifiedLine)
            ? 'center'
            : lineAlign === 'Left'
            ? 'left'
            : lineAlign === 'Right'
            ? 'right'
            : line.is_rtl
            ? 'right'
            : 'left';
        // Engine-exact widths for the page view: justified spaces and widened Ahalterm letters,
        // both in logical (cluster) order. See engine/lineFit.ts.
        let fitAttrs = '';
        if (isJustifiedLine && line.glyphs && line.glyphs.length > 0) {
          const round = (n: number, d: number) => String(Math.round(n * 10 ** d) / 10 ** d);
          const byCluster = (a: GlyphBox, b: GlyphBox) => a.cluster - b.cluster;
          const sp = line.glyphs.filter((g) => g.character === ' ').sort(byCluster).map((g) => round(g.width, 3));
          const ah = line.glyphs
            .filter((g) => (g.stretch || 0) > 0)
            .sort(byCluster)
            .map((g) => `${round(g.width, 3)},${round(g.stretch || 0, 4)}`);
          if (sp.length > 0) fitAttrs += ` data-sp="${sp.join(';')}"`;
          if (ah.length > 0) fitAttrs += ` data-ah="${ah.join(';')}"`;
        }
        const engineFont = formatEngineFont(line.fonts?.[0], isPrimary);
        const isBoldLine = line.is_drop_cap || engineFont.fontWeight === 700;
        const lineFontSizePt = (line.glyphs && line.glyphs.length > 0 && line.glyphs[0].height > 0)
          ? line.glyphs[0].height
          : Math.max(7, Math.round(line.height * 0.76 * 10) / 10);
        // Exact physical top offset from Rust layout engine: baseline_y - height.
        // For drop caps, line.height is the multi-line window height, so align the glyph box to its baseline.
        const topOffsetPt = line.is_drop_cap
          ? Math.max(0, line.baseline_y - lineFontSizePt * 0.82)
          : Math.max(0, line.baseline_y - line.height);
        const lineHPt = line.is_drop_cap ? Math.max(1, lineFontSizePt) : Math.max(1, line.height);
        const fontStyle = `font-family: ${engineFont.fontFamily}; font-size: ${lineFontSizePt.toFixed(2)}pt;` + (isBoldLine ? ` font-weight: 700;` : '');
        const paraAttr = line.paragraph_id ? ` data-para-id="${escapeHtml(String(line.paragraph_id))}"` : '';
        const hasCustomBounds = boxLeft > 0.01 || boxRight < widthPt - 0.01;
        const boxBoundsStyle = hasCustomBounds
          ? `left: ${boxLeft.toFixed(2)}pt; width: ${lineMeasure.toFixed(2)}pt;`
          : 'left: 0; right: 0;';
        const located = line.visual_runs?.length ? undefined : locatedLines?.get(line);
        const contentHtml = (line.visual_runs && line.visual_runs.length > 0)
          ? renderVisualRunsHtml(line.visual_runs, isPrimary)
          : ((located
            ? renderStyledLine(line.text, located, (family) => formatEngineFont(family, isPrimary).fontFamily)
            : null) ?? renderLineText(line.text, line.is_drop_cap));
        const paraColor = line.visual_runs?.length ? undefined : safeCssColor(located?.source.color);
        const colorStyle = paraColor ? ` color: ${paraColor};` : '';
        let hjAttrs = '';
        if (typeof line.adjustment_ratio === 'number' && Number.isFinite(line.adjustment_ratio)) {
          const absR = Math.abs(line.adjustment_ratio);
          const tier = absR <= 0.5 ? 'good' : absR <= 1.2 ? 'warn' : 'bad';
          hjAttrs = ` data-adj-ratio="${line.adjustment_ratio.toFixed(3)}" data-hj-tier="${tier}"`;
        }

        return `<div class="tok-line-box tok-line" data-line-index="${line.line_index}"${paraAttr} data-baseline-y="${line.baseline_y}" data-line-height="${line.height}" data-line-width="${line.width}" data-align="${lineAlign}"${isJustifiedLine ? ' data-justify="1"' : ''}${hjAttrs}${fitAttrs} style="position: absolute; top: ${topOffsetPt.toFixed(2)}pt; ${boxBoundsStyle} height: ${lineHPt.toFixed(2)}pt; line-height: ${lineHPt.toFixed(2)}pt; text-align: ${textAlignCss}; ${fontStyle}${colorStyle} direction: ${line.is_rtl ? 'rtl' : 'ltr'}; font-feature-settings: 'kern' 1, 'mark' 1, 'mkmk' 1; text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased; white-space: nowrap !important; overflow: visible; contain: layout style;">${contentHtml}</div>`;
      }).join('\n');

      let oversetLines = frame.overset_lines ?? 0;
      let oversetChars = frame.overset_chars ?? 0;
      let firstOversetParaId = '';
      for (const line of frame.lines || []) {
        if (line.baseline_y > heightPt + 1) {
          oversetLines += 1;
          oversetChars += (line.text || '').length;
          if (!firstOversetParaId && line.paragraph_id) {
            firstOversetParaId = String(line.paragraph_id);
          }
        }
      }
      const hasOverset = Boolean(frame.has_overset || oversetLines > 0);
      const oversetAttrs = hasOverset
        ? ` data-overset="true" data-overset-lines="${oversetLines}" data-overset-chars="${oversetChars}"${firstOversetParaId ? ` data-overset-para-id="${escapeHtml(firstOversetParaId)}"` : ''}`
        : '';

      const emptyNotice = (!frame.lines || frame.lines.length === 0)
        ? `<div class="tok-frame-empty" style="font-size: 10px; color: var(--tok-text-muted); font-style: italic; text-align: center; padding-top: 15px;">${escapeHtml(t('canvasEmptyFrameNotice'))}</div>`
        : '';

      return `
        <div class="tok-interactive-frame tok-frame-rust ${flowClass}"
             data-frame-id="${escapeHtml(frameId)}"
             data-flow-id="${escapeHtml(flowId)}"
             data-base-flow-id="${escapeHtml(baseFlowId)}"
             data-is-expansion="${isExpansion ? 'true' : 'false'}"
             data-rect-x="${frame.rect.x}"
             data-rect-y="${frame.rect.y}"
             data-rect-w="${frame.rect.width}"
             data-rect-h="${frame.rect.height}"${oversetAttrs}
             style="position: absolute; left: ${leftPt.toFixed(2)}pt; top: ${topPt.toFixed(2)}pt; width: ${widthPt.toFixed(2)}pt; height: ${heightPt.toFixed(2)}pt; overflow: hidden;">
          <div class="tok-frame-inner" style="position: relative; width: 100%; height: 100%;">
            ${separatorRuleHtml}
            ${linesHtml}
            ${emptyNotice}
          </div>
        </div>
      `;
    }).join('\n');

const BUILTIN_ORNAMENT_SVGS: Record<string, string> = {
  folio_circle: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="0.6"/><polygon points="20,1.5 22,4.5 20,7.5 18,4.5" fill="currentColor"/><polygon points="20,32.5 22,35.5 20,38.5 18,35.5" fill="currentColor"/><circle cx="4.5" cy="20" r="1.4" fill="currentColor"/><circle cx="35.5" cy="20" r="1.4" fill="currentColor"/></svg>`,
  folio_ring: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14.5" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="20" cy="3.8" r="1.1" fill="currentColor"/><circle cx="31.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="36.2" cy="20" r="1.1" fill="currentColor"/><circle cx="31.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="20" cy="36.2" r="1.1" fill="currentColor"/><circle cx="8.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="3.8" cy="20" r="1.1" fill="currentColor"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/></svg>`,
  folio_diamond: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.4"/><polygon points="20,6.5 33.5,20 20,33.5 6.5,20" fill="none" stroke="currentColor" stroke-width="0.75"/><circle cx="20" cy="2" r="1.5" fill="currentColor"/><circle cx="38" cy="20" r="1.5" fill="currentColor"/><circle cx="20" cy="38" r="1.5" fill="currentColor"/><circle cx="2" cy="20" r="1.5" fill="currentColor"/></svg>`,
  folio_scroll: `<svg viewBox="0 0 120 36" width="100%" height="100%" aria-hidden="true"><path d="M20 9 L100 9 Q110 9 110 18 Q110 27 100 27 L20 27 Q10 27 10 18 Q10 9 20 9 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M16 9 Q10 4 6 10 Q3 15 8 18 Q3 21 6 26 Q10 32 16 27" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M104 9 Q110 4 114 10 Q117 15 112 18 Q117 21 114 26 Q110 32 104 27" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="60" cy="6" r="1.4" fill="currentColor"/><circle cx="60" cy="30" r="1.4" fill="currentColor"/></svg>`,
  folio_octagon: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><rect x="7" y="7" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="11.5" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
  folio_shield: `<svg viewBox="0 0 44 40" width="100%" height="100%" aria-hidden="true"><path d="M8 7 Q22 3 36 7 L36 21 Q36 32 22 37 Q8 32 8 21 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11.5 10 Q22 6.8 32.5 10 L32.5 20.5 Q32.5 29.5 22 33.5 Q11.5 29.5 11.5 20.5 Z" fill="none" stroke="currentColor" stroke-width="0.65"/><circle cx="22" cy="5.2" r="1.4" fill="currentColor"/></svg>`,
  folio_brackets: `<svg viewBox="0 0 120 32" width="100%" height="100%" aria-hidden="true"><path d="M8 16 Q18 9 28 16 Q18 23 8 16 Z M28 16 L40 16 M35 8 Q29 16 35 24" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M112 16 Q102 9 92 16 Q102 23 112 16 Z M92 16 L80 16 M85 8 Q91 16 85 24" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="5" cy="16" r="1.6" fill="currentColor"/><circle cx="115" cy="16" r="1.6" fill="currentColor"/></svg>`,
  folio_crown: `<svg viewBox="0 0 120 40" width="100%" height="100%" aria-hidden="true"><path d="M46 11 L43 5 L53 8 L60 3 L67 8 L77 5 L74 11 Z" fill="currentColor"/><path d="M24 23 Q30 13 44 13 L76 13 Q90 13 96 23 Q90 33 76 33 L44 33 Q30 33 24 23 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="17" cy="23" r="1.8" fill="currentColor"/><circle cx="103" cy="23" r="1.8" fill="currentColor"/></svg>`,
  folio_star: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><polygon points="20,2.5 35,28.5 5,28.5" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,37.5 5,11.5 35,11.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="8.2" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
  folio_laurel: `<svg viewBox="0 0 100 36" width="100%" height="100%" aria-hidden="true"><path d="M36 28 Q22 24 20 12 M64 28 Q78 24 80 12" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M22 14 Q16 12 18 8 Q23 10 22 14 Z M23 20 Q16 20 17 16 Q22 16 23 20 Z M28 26 Q22 27 22 23 Q27 22 28 26 Z" fill="currentColor"/><path d="M78 14 Q84 12 82 8 Q77 10 78 14 Z M77 20 Q84 20 83 16 Q78 16 77 20 Z M72 26 Q78 27 78 23 Q73 22 72 26 Z" fill="currentColor"/><circle cx="50" cy="30" r="1.6" fill="currentColor"/></svg>`,
  crown_torah: `<svg viewBox="0 0 120 40" width="100%" height="100%" aria-hidden="true"><path d="M18 32 L10 14 L34 22 L60 6 L86 22 L110 14 L102 32 Z" fill="currentColor"/><rect x="20" y="34" width="80" height="3" rx="1.5" fill="currentColor"/><circle cx="60" cy="5" r="3" fill="currentColor"/><circle cx="10" cy="12" r="2.2" fill="currentColor"/><circle cx="110" cy="12" r="2.2" fill="currentColor"/></svg>`,
  menorah_divider: `<svg viewBox="0 0 120 32" width="100%" height="100%" aria-hidden="true"><line x1="6" y1="16" x2="42" y2="16" stroke="currentColor" stroke-width="1.4"/><line x1="78" y1="16" x2="114" y2="16" stroke="currentColor" stroke-width="1.4"/><path d="M60 4 L60 26 M48 26 L72 26 M52 8 Q52 17 60 17 Q68 17 68 8 M45 8 Q45 21 60 21 Q75 21 75 8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  floral_parasha: `<svg viewBox="0 0 100 32" width="100%" height="100%" aria-hidden="true"><path d="M50 4 C56 10 56 22 50 28 C44 22 44 10 50 4 Z M38 16 C44 10 56 10 62 16 C56 22 44 22 38 16 Z" fill="currentColor"/><path d="M12 16 Q24 9 34 16 Q24 23 12 16 Z M88 16 Q76 9 66 16 Q76 23 88 16 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="50" cy="16" r="2.5" fill="currentColor"/></svg>`,
  star_tailpiece: `<svg viewBox="0 0 60 60" width="100%" height="100%" aria-hidden="true"><polygon points="30,6 51,42 9,42" fill="none" stroke="currentColor" stroke-width="2"/><polygon points="30,54 9,18 51,18" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="30" cy="30" r="3.5" fill="currentColor"/></svg>`,
  folio_cartouche: `<svg viewBox="0 0 120 36" width="100%" height="100%" aria-hidden="true"><path d="M16 18 Q24 5 40 6 L80 6 Q96 5 104 18 Q96 31 80 30 L40 30 Q24 31 16 18 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M22 18 Q28 9 41 9.5 L79 9.5 Q92 9 98 18 Q92 27 79 26.5 L41 26.5 Q28 27 22 18 Z" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="10" cy="18" r="2.2" fill="currentColor"/><circle cx="110" cy="18" r="2.2" fill="currentColor"/><line x1="2" y1="18" x2="6" y2="18" stroke="currentColor" stroke-width="1.1"/><line x1="114" y1="18" x2="118" y2="18" stroke="currentColor" stroke-width="1.1"/></svg>`
};

    const columnRulesHtml = (pageBox.column_rules || [])
      .map(([x1, y1, _x2, y2]) => {
        const heightPt = Math.max(0, y2 - y1);
        return `<div class="tok-column-rule" style="position: absolute; left: ${x1.toFixed(2)}pt; top: ${y1.toFixed(2)}pt; width: 0.4pt; height: ${heightPt.toFixed(2)}pt; background-color: rgba(40, 40, 40, 0.45); pointer-events: none;"></div>`;
      })
      .join('\n');

    const imagesHtml = (pageBox.images || [])
      .map((img) => {
        const dpi = Math.round(Math.min(img.effective_dpi_x, img.effective_dpi_y));
        const lowDpiClass = dpi > 0 && dpi < 300 ? ' tok-low-dpi' : '';
        return `<div class="tok-placed-image${lowDpiClass}" data-asset-path="${escapeHtml(img.asset_path)}" data-dpi="${dpi}" style="position: absolute; left: ${img.rect.x.toFixed(2)}pt; top: ${img.rect.y.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; overflow: hidden; box-sizing: border-box; pointer-events: none;">${renderPlacedImageInner(img.asset_path, dpi)}</div>`;
      })
      .join('\n');

    const ornamentsHtml = (pageBox.ornaments || [])
      // Page-number ornaments are drawn by the page view together with the number (embedded inside).
      .filter((orn) => !orn.ornament_id.startsWith('folio_'))
      .map((orn) => {
        const cssColor = safeCssColor(colorJsonToCss(orn.color)) || '#1C1B18';
        const svgInner = BUILTIN_ORNAMENT_SVGS[orn.ornament_id] || `<svg viewBox="0 0 80 20" width="100%" height="100%" aria-hidden="true"><line x1="4" y1="10" x2="76" y2="10" stroke="currentColor" stroke-width="1.2"/></svg>`;
        return `<div class="tok-placed-ornament" data-ornament-id="${escapeHtml(orn.ornament_id)}" style="position: absolute; left: ${orn.rect.x.toFixed(2)}pt; top: ${orn.rect.y.toFixed(2)}pt; width: ${orn.rect.width.toFixed(2)}pt; height: ${orn.rect.height.toFixed(2)}pt; color: ${cssColor}; display: flex; align-items: center; justify-content: center; pointer-events: none;">${svgInner}</div>`;
      })
      .join('\n');

    const rh = pageBox.running_header;
    let runningHeaderHtml = '';
    if (rh && !rh.suppressed && ((rh.text && rh.text.trim().length > 0) || (rh.folio_text && rh.folio_position !== 'Omit'))) {
      const rhH = Math.max(12, rh.height_pt || 14).toFixed(2);
      const folio = rh.folio_position !== 'Omit' && rh.folio_text ? rh.folio_text.trim() : '';
      const headerText = (rh.text || '').trim();
      const pos = rh.folio_position || 'OuterMargin';
      // Where the engine placed the header (the PDF uses the same numbers); older
      // layouts without placement keep the fixed band at the top of the page.
      const placed = typeof rh.baseline_y === 'number' && rh.baseline_y > 0 && (rh.right_x ?? 0) > (rh.left_x ?? 0);
      const rhSize = placed && rh.font_size_pt ? rh.font_size_pt : 9;
      const rhBox = placed
        ? `top: ${(rh.baseline_y! - rhSize).toFixed(2)}pt; left: ${rh.left_x!.toFixed(2)}pt; width: ${(rh.right_x! - rh.left_x!).toFixed(2)}pt; height: ${(rhSize * 1.3).toFixed(2)}pt; line-height: ${(rhSize * 1.3).toFixed(2)}pt; font-size: ${rhSize.toFixed(2)}pt; font-family: ${formatEngineFont(rh.font_family || undefined, true).fontFamily}; color: #000;`
        : `top: 10pt; left: 48pt; right: 48pt; height: ${rhH}pt; line-height: ${rhH}pt; font-family: ${ENGINE_FONT_STACK}; font-size: 9pt; color: var(--tok-ink-soft, #444); border-bottom: 0.4pt solid rgba(40,40,40,0.22);`;
      if (!folio || pos === 'Centered') {
        const combined = folio && headerText ? `${headerText} · ${folio}` : (headerText || folio);
        runningHeaderHtml = `<div class="tok-running-header" data-layer-id="decorations" data-recto="${rh.is_recto ? 'true' : 'false'}" style="position: absolute; ${rhBox} text-align: center; direction: rtl; pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(combined)}</div>`;
      } else {
        const folioOnLeft = (pos === 'OuterMargin' && rh.is_recto) || (pos === 'InnerSpine' && !rh.is_recto);
        const leftSlot = folioOnLeft ? `<span class="tok-rh-folio" style="flex:0 0 auto;">${escapeHtml(folio)}</span>` : '<span style="flex:0 0 auto;"></span>';
        const rightSlot = !folioOnLeft ? `<span class="tok-rh-folio" style="flex:0 0 auto;">${escapeHtml(folio)}</span>` : '<span style="flex:0 0 auto;"></span>';
        runningHeaderHtml = `<div class="tok-running-header" data-layer-id="decorations" data-recto="${rh.is_recto ? 'true' : 'false'}" style="position: absolute; ${rhBox} display: flex; align-items: center; justify-content: space-between; gap: 8pt; direction: ltr; pointer-events: none;">${leftSlot}<span class="tok-rh-text" dir="rtl" style="flex:1;min-width:0;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(headerText)}</span>${rightSlot}</div>`;
      }
    }

    const htmlContent = `
      <div class="tok-page-layout-rust" data-page-index="${pageIndex}" style="position: relative; width: 100%; height: 100%; overflow: hidden;">
        ${runningHeaderHtml}
        ${columnRulesHtml}
        ${imagesHtml}
        ${ornamentsHtml}
        ${framesHtml}
      </div>
    `;

    return {
      pageIndex,
      gematriaNumber,
      widthPt: pageWidth,
      heightPt: pageHeight,
      htmlContent,
      layoutBox: pageBox
    };
  });
}
