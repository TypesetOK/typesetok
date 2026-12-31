/**
 * Typeset Bridge
 *
 * Maps Rust `PageLayoutBox` geometry produced by `tok-cli typeset-document`
 * (and `TypesettingEngine::typeset_document`) to UI `PageDescriptor` objects
 * rendered natively in SpreadCanvas.
 */

import { PageDescriptor } from 'tok-viewer';
import { renderInlineOrnamentSvg } from 'tok-story-editor';
import { toHebrewGematria } from '../gematria.js';
import { t } from '../i18n.js';
import { ColorJson, colorJsonToCss } from './documentBridge.js';
import { lineQualityTier } from '../utils/lineQuality.js';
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
  color_index?: number;
  underline?: boolean;
  italic?: boolean;
  fake_bold?: boolean;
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
  colors?: ColorJson[];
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

export interface ImageCropRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ImageBorderStyle {
  width_pt: number;
  color: string;
  radius_pt?: number;
}

export interface PlacedImageBox {
  asset_path: string;
  rect: PhysicalRect;
  intrinsic_width_px: number;
  intrinsic_height_px: number;
  effective_dpi_x: number;
  effective_dpi_y: number;
  paragraph_id?: string | null;
  wrap_mode?: string;
  standoff_pt?: number;
  rotation_deg?: number;
  crop?: ImageCropRect | null;
  border?: ImageBorderStyle | null;
  opacity?: number;
}

export interface PlacedOrnamentBox {
  ornament_id: string;
  asset_path?: string | null;
  rect: PhysicalRect;
  color: ColorJson;
}

export interface PlacedPolygonFrame {
  frame_id: string;
  flow_id: string;
  vertices: [number, number][];
  stroke_width_pt?: number | null;
  stroke_color?: ColorJson | null;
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
  polygon_frames?: PlacedPolygonFrame[];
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

/**
 * Renders a line using engine-computed per-word/per-cluster coordinates (`g.x`, `g.y`, `g.stretch`)
 * matching PDF placement directly, while keeping combining marks grouped with their base letter.
 */
export function renderGlyphExactLineContent(
  line: LineBox,
  lineBoxLeft: number,
  isPrimary: boolean
): string | null {
  const glyphs = line.glyphs;
  if (!glyphs || glyphs.length === 0) return null;
  if (!glyphs.every((g) => Number.isFinite(g.x) && typeof g.character === 'string' && g.character.length > 0)) {
    return null;
  }

  // Group adjacent non-space glyphs that share font/color/stretch into contiguous positioned spans
  // so Hebrew combining marks (niqqud/taamim) stay attached to their base letters for HarfBuzz shaping.
  type Run = {
    text: string;
    x: number;
    width: number;
    y: number;
    fontIndex: number;
    colorIndex: number;
    stretch: number;
    underline: boolean;
    italic: boolean;
    fakeBold: boolean;
  };
  const runs: Run[] = [];
  for (const g of glyphs) {
    if (g.character === ' ') continue;
    const stretch = g.stretch && g.stretch > 0.001 ? g.stretch : 0;
    const last = runs[runs.length - 1];
    const gap = last ? Math.abs(g.x - (last.x + last.width)) : Infinity;
    const isCombining = g.width <= 0.001;
    const canMerge =
      last &&
      gap < 0.75 &&
      !isCombining &&
      stretch === 0 &&
      last.stretch === 0 &&
      last.fontIndex === (g.font_index ?? 0) &&
      last.colorIndex === (g.color_index ?? 0) &&
      last.underline === Boolean(g.underline) &&
      last.italic === Boolean(g.italic) &&
      last.fakeBold === Boolean(g.fake_bold);
    if (last && (isCombining || canMerge)) {
      last.text += g.character;
      last.width = Math.max(last.width, g.x + g.width - last.x);
    } else {
      runs.push({
        text: g.character!,
        x: g.x,
        width: g.width,
        y: g.y || 0,
        fontIndex: g.font_index ?? 0,
        colorIndex: g.color_index ?? 0,
        stretch,
        underline: Boolean(g.underline),
        italic: Boolean(g.italic),
        fakeBold: Boolean(g.fake_bold),
      });
    }
  }
  if (runs.length === 0) return null;

  return runs
    .map((r) => {
      const leftPt = r.x - lineBoxLeft;
      const font = formatEngineFont(line.fonts?.[r.fontIndex], isPrimary);
      const color = line.colors?.[r.colorIndex] ? safeCssColor(colorJsonToCss(line.colors[r.colorIndex])) : undefined;
      const styleParts = [
        'position: absolute',
        `left: ${leftPt.toFixed(2)}pt`,
        'top: 0',
        `font-family: ${font.fontFamily}`,
        'white-space: nowrap',
      ];
      if (Math.abs(r.y) > 0.05) styleParts.push(`transform: translateY(${(-r.y).toFixed(2)}pt)`);
      if (r.stretch > 0) {
        const tf = Math.abs(r.y) > 0.05
          ? `translateY(${(-r.y).toFixed(2)}pt) scaleX(${(1 + r.stretch).toFixed(4)})`
          : `scaleX(${(1 + r.stretch).toFixed(4)})`;
        styleParts.push(`transform: ${tf}`, 'transform-origin: left baseline', 'display: inline-block');
      }
      if (color) styleParts.push(`color: ${color}`);
      if (r.italic) styleParts.push('font-style: italic');
      if (r.fakeBold || font.fontWeight === 700) styleParts.push('font-weight: 700');
      if (r.underline) styleParts.push('text-decoration: underline');
      return `<span class="tok-glyph-run" style="${styleParts.join('; ')};">${escapeHtml(r.text)}</span>`;
    })
    .join('');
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
function renderPlacedImageInner(img: PlacedImageBox, _dpi: number): string {
  const safePath = escapeHtml(img.asset_path);
  let imgStyle = 'width: 100%; height: 100%; object-fit: contain; display: block;';
  if (img.crop) {
    const ct = Math.max(0, Math.min(0.45, img.crop.top || 0));
    const cr = Math.max(0, Math.min(0.45, img.crop.right || 0));
    const cb = Math.max(0, Math.min(0.45, img.crop.bottom || 0));
    const cl = Math.max(0, Math.min(0.45, img.crop.left || 0));
    const visW = Math.max(0.1, 1 - cl - cr);
    const visH = Math.max(0.1, 1 - ct - cb);
    imgStyle = `position: absolute; width: ${(100 / visW).toFixed(2)}%; height: ${(100 / visH).toFixed(2)}%; left: ${(-(cl / visW) * 100).toFixed(2)}%; top: ${(-(ct / visH) * 100).toFixed(2)}%; object-fit: fill; display: block;`;
  }
  return `<img src="${safePath}" alt="${safePath}" style="${imgStyle}" />`;
}

function placedImageExtraCss(img: PlacedImageBox): string {
  let css = '';
  if (typeof img.rotation_deg === 'number' && Math.abs(img.rotation_deg) > 0.01) {
    css += ` transform: rotate(${img.rotation_deg.toFixed(2)}deg); transform-origin: center center;`;
  }
  if (img.border && img.border.width_pt > 0) {
    const bc = safeCssColor(img.border.color) || '#000000';
    css += ` border: ${img.border.width_pt.toFixed(2)}pt solid ${bc};`;
    if (img.border.radius_pt && img.border.radius_pt > 0) {
      css += ` border-radius: ${img.border.radius_pt.toFixed(2)}pt;`;
    }
  }
  return css;
}

export interface LayoutRenderOptions {
  /** Render lines using engine-exact per-cluster `g.x`/`g.y`/`g.stretch` coordinates matching PDF placement. */
  glyphExact?: boolean;
}

export function layoutToPageDescriptors(
  pages: PageLayoutBox[],
  lineRuns?: LineRunLookup,
  options?: LayoutRenderOptions
): PageDescriptor[] {
  const glyphExact = Boolean(options?.glyphExact);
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

    // Identify footnote/apparatus frames to draw separator rules (33% rule above primary apparatus, 18% rule between apparatuses).
    // Vertical commentary columns named `notes` (e.g. Ramban in Mikraot Gedolot) are narrower than 60% of the page.
    const footnoteFrameIdsOrdered = (pageBox.frames || [])
      .filter((f) => {
        const fid = (f.flow_id || '').toLowerCase();
        const frid = (f.frame_id || '').toLowerCase();
        if (frid.includes('_footnote_')) return true;
        if (fid === 'notes') {
          return (f.rect?.width || 0) >= pageWidth * 0.6;
        }
        return (
          fid === 'footnote' ||
          fid === 'footnotes' ||
          fid === 'heorot' ||
          fid === 'biurim' ||
          fid === 'mekorot'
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
      const isBridge = frameId.endsWith('_bridge');
      const rawBaseFlowId = isExpansion ? flowId.replace(/_expansion$/, '') : flowId;
      const baseFlowId = (rawBaseFlowId === 'main' || rawBaseFlowId === 'primary') ? 'gemara' : rawBaseFlowId;

      const fnOrderIdx = footnoteFrameIdsOrdered.indexOf(frame.frame_id);
      const isWideNotesBand = baseFlowId === 'notes' && widthPt >= pageWidth * 0.6;
      const isFootnoteFrame =
        fnOrderIdx >= 0 ||
        isWideNotesBand ||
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
      } else if (isBridge) {
        flowClass = 'tok-frame-comm tok-frame-bridge';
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
          return `<div class="tok-line-box tok-placed-image tok-inline-image${lowDpiClass}" data-line-index="${line.line_index}"${paraAttr} data-asset-path="${escapeHtml(img.asset_path)}" data-dpi="${dpi}" style="position: absolute; top: ${imgTop.toFixed(2)}pt; left: ${img.rect.x.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; overflow: hidden; box-sizing: border-box;${placedImageExtraCss(img)}">${renderPlacedImageInner(img, dpi)}</div>`;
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
          // Engine glyph coordinates (g.x) are already frame-relative; do not double-add line.x_offset.
          const left = gl;
          const right = gr;
          if (Number.isFinite(left) && Number.isFinite(right) && right > left && widthPt - right > 1) {
            boxLeft = left;
            boxRight = right;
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
        const glyphExactHtml = glyphExact ? renderGlyphExactLineContent(line, boxLeft, isPrimary) : null;
        const located = line.visual_runs?.length || glyphExactHtml ? undefined : locatedLines?.get(line);
        const contentHtml = glyphExactHtml
          ?? ((line.visual_runs && line.visual_runs.length > 0)
            ? renderVisualRunsHtml(line.visual_runs, isPrimary)
            : ((located
              ? renderStyledLine(line.text, located, (family) => formatEngineFont(family, isPrimary).fontFamily)
              : null) ?? renderLineText(line.text, line.is_drop_cap)));
        const renderModeAttr = glyphExactHtml ? ' data-render-mode="glyph-exact"' : '';
        const paraColor = line.visual_runs?.length || glyphExactHtml ? undefined : safeCssColor(located?.source.color);
        const colorStyle = paraColor ? ` color: ${paraColor};` : '';
        let hjAttrs = '';
        const tier = lineQualityTier(line);
        if (tier) {
          hjAttrs = ` data-adj-ratio="${line.adjustment_ratio!.toFixed(3)}" data-hj-tier="${tier}"`;
        }

        return `<div class="tok-line-box tok-line" data-line-index="${line.line_index}"${paraAttr} data-baseline-y="${line.baseline_y}" data-line-height="${line.height}" data-line-width="${line.width}" data-align="${lineAlign}"${isJustifiedLine ? ' data-justify="1"' : ''}${renderModeAttr}${hjAttrs}${fitAttrs} style="position: absolute; top: ${topOffsetPt.toFixed(2)}pt; ${boxBoundsStyle} height: ${lineHPt.toFixed(2)}pt; line-height: ${lineHPt.toFixed(2)}pt; text-align: ${textAlignCss}; ${fontStyle}${colorStyle} direction: ${line.is_rtl ? 'rtl' : 'ltr'}; font-feature-settings: 'kern' 1, 'mark' 1, 'mkmk' 1; text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased; white-space: nowrap !important; overflow: visible; contain: layout style;">${contentHtml}</div>`;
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
             style="position: absolute; left: ${leftPt.toFixed(2)}pt; top: ${topPt.toFixed(2)}pt; width: ${widthPt.toFixed(2)}pt; height: ${heightPt.toFixed(2)}pt; overflow: visible;">
          <div class="tok-frame-inner" style="position: relative; width: 100%; height: 100%;">
            ${separatorRuleHtml}
            ${linesHtml}
            ${emptyNotice}
          </div>
        </div>
      `;
    }).join('\n');

    const columnRulesHtml = (pageBox.column_rules || [])
      .map(([x1, y1, x2, y2]) => {
        const dx = Math.abs(x2 - x1);
        const dy = Math.abs(y2 - y1);
        if (dy < 0.1 && dx > 0.5) {
          const leftPt = Math.min(x1, x2);
          return `<div class="tok-footnote-separator-rule" style="position: absolute; left: ${leftPt.toFixed(2)}pt; top: ${y1.toFixed(2)}pt; width: ${dx.toFixed(2)}pt; height: 0.6pt; background-color: rgba(40, 40, 40, 0.72); pointer-events: none;"></div>`;
        }
        const heightPt = Math.max(0, y2 - y1);
        return `<div class="tok-column-rule" style="position: absolute; left: ${x1.toFixed(2)}pt; top: ${y1.toFixed(2)}pt; width: 0.4pt; height: ${heightPt.toFixed(2)}pt; background-color: rgba(40, 40, 40, 0.45); pointer-events: none;"></div>`;
      })
      .join('\n');

    const imagesHtml = (pageBox.images || [])
      .map((img) => {
        const dpi = Math.round(Math.min(img.effective_dpi_x, img.effective_dpi_y));
        const lowDpiClass = dpi > 0 && dpi < 300 ? ' tok-low-dpi' : '';
        return `<div class="tok-placed-image${lowDpiClass}" data-asset-path="${escapeHtml(img.asset_path)}" data-dpi="${dpi}" style="position: absolute; left: ${img.rect.x.toFixed(2)}pt; top: ${img.rect.y.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; overflow: hidden; box-sizing: border-box; pointer-events: none;${placedImageExtraCss(img)}">${renderPlacedImageInner(img, dpi)}</div>`;
      })
      .join('\n');

    const ornamentsHtml = (pageBox.ornaments || [])
      // Page-number ornaments are drawn by the page view together with the number (embedded inside).
      .filter((orn) => !orn.ornament_id.startsWith('folio_'))
      .map((orn) => {
        const cssColor = safeCssColor(colorJsonToCss(orn.color)) || '#1C1B18';
        const assetPath = typeof orn.asset_path === 'string' ? orn.asset_path.trim() : '';
        const isSafeAsset = assetPath.length > 0 && !/^\s*(javascript|vbscript):/i.test(assetPath);
        const innerHtml = isSafeAsset
          ? `<img src="${escapeHtml(assetPath)}" alt="${escapeHtml(orn.ornament_id)}" style="width:100%;height:100%;object-fit:contain;display:block;" />`
          : renderInlineOrnamentSvg(orn.ornament_id, {
              className: 'tok-placed-ornament-svg'
            });
        return `<div class="tok-placed-ornament" data-ornament-id="${escapeHtml(orn.ornament_id)}"${isSafeAsset ? ` data-asset-path="${escapeHtml(assetPath)}"` : ''} style="position: absolute; left: ${orn.rect.x.toFixed(2)}pt; top: ${orn.rect.y.toFixed(2)}pt; width: ${orn.rect.width.toFixed(2)}pt; height: ${orn.rect.height.toFixed(2)}pt; color: ${cssColor}; display: flex; align-items: center; justify-content: center; pointer-events: none;">${innerHtml}</div>`;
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

    const polygonFramesHtml = (pageBox.polygon_frames || [])
      .filter((pf) => Array.isArray(pf.vertices) && pf.vertices.length >= 3)
      .map((pf) => {
        const pts = pf.vertices.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
        const sw = pf.stroke_width_pt ?? 0.5;
        const stroke = safeCssColor(colorJsonToCss(pf.stroke_color ?? undefined)) || '#1C1B18';
        return `<polygon points="${pts}" fill="none" stroke="${stroke}" stroke-width="${sw.toFixed(2)}" />`;
      })
      .join('');
    const polygonsOverlayHtml = polygonFramesHtml
      ? `<svg class="tok-polygon-frames-layer" viewBox="0 0 ${pageBox.dimensions.width.toFixed(2)} ${pageBox.dimensions.height.toFixed(2)}" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">${polygonFramesHtml}</svg>`
      : '';

    const htmlContent = `
      <div class="tok-page-layout-rust" data-page-index="${pageIndex}" style="position: relative; width: 100%; height: 100%; overflow: hidden;">
        ${runningHeaderHtml}
        ${columnRulesHtml}
        ${polygonsOverlayHtml}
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
