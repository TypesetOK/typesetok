import { renderInlineOrnamentSvg } from 'tok-story-editor';
import type { GlyphBox, LineBox, PageLayoutBox, PlacedImageBox, PlacedOrnamentBox, PlacedTableRowBox, TextFrameBox } from '../engine/typesetBridge.js';
import { colorJsonToCss } from '../engine/documentBridge.js';
import { safeCssColor } from '../engine/lineRuns.js';
import { lineQualityTier } from '../utils/lineQuality.js';

export type RendererMode = 'dom' | 'canvas';

export interface SelectionRectPt {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaretOverlayState {
  visible: boolean;
  xPt: number;
  yPt: number;
  heightPt: number;
  selectionRects?: SelectionRectPt[];
}

const PT_TO_PX = 96 / 72;

// Shared cross-page image & ornament caches so pages repaint immediately without re-decoding.
const imageCache = new Map<string, HTMLImageElement>();
const ornamentImageCache = new Map<string, HTMLImageElement>();

function loadCachedImage(src: string, onReady: () => void): HTMLImageElement | null {
  if (!src || typeof Image === 'undefined') return null;
  const cached = imageCache.get(src);
  if (cached) {
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => onReady();
  img.src = src;
  imageCache.set(src, img);
  return null;
}

function loadCachedOrnamentImage(ornamentId: string, colorCss: string, onReady: () => void): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const key = `${ornamentId}|${colorCss}`;
  const cached = ornamentImageCache.get(key);
  if (cached) {
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }
  const svg = renderInlineOrnamentSvg(ornamentId, { className: 'tok-placed-ornament-svg' });
  if (!svg || !svg.includes('<svg')) return null;
  const colored = svg.replace(/currentColor/g, colorCss);
  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(colored)}`;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => onReady();
  img.src = dataUri;
  ornamentImageCache.set(key, img);
  return null;
}

/**
 * HiDPI Canvas2D Page Renderer driven directly by Rust `PageLayoutBox` and `GlyphBox` geometry.
 * Renders text, running headers, rules, images, tables, vector ornaments, links, and justification heatmap
 * without DOM `<span>` layout thrashing or `fitJustifiedLines`.
 */
export class CanvasPageRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;
  private lastPage: PageLayoutBox | null = null;
  private showHeatmap = false;
  private repaintRaf = 0;

  constructor(widthPt: number, heightPt: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'tok-canvas-page-surface';
    this.canvas.style.position = 'absolute';
    this.canvas.style.inset = '0';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.pointerEvents = 'none';
    this.ctx = this.canvas.getContext('2d');

    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.className = 'tok-canvas-caret-overlay';
    this.overlayCanvas.style.position = 'absolute';
    this.overlayCanvas.style.inset = '0';
    this.overlayCanvas.style.width = '100%';
    this.overlayCanvas.style.height = '100%';
    this.overlayCanvas.style.pointerEvents = 'none';
    this.overlayCtx = this.overlayCanvas.getContext('2d');

    this.resize(widthPt, heightPt);
    if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.addEventListener === 'function') {
      document.fonts.addEventListener('loadingdone', () => {
        if (this.lastPage && this.canvas.isConnected) {
          this.scheduleRepaint();
        }
      });
    }
  }

  public getElements(): [HTMLCanvasElement, HTMLCanvasElement] {
    return [this.canvas, this.overlayCanvas];
  }

  public resize(widthPt: number, heightPt: number): void {
    const dpr = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const wPx = Math.max(1, Math.round(widthPt * PT_TO_PX * dpr));
    const hPx = Math.max(1, Math.round(heightPt * PT_TO_PX * dpr));
    if (this.canvas.width !== wPx || this.canvas.height !== hPx) {
      this.canvas.width = wPx;
      this.canvas.height = hPx;
      this.overlayCanvas.width = wPx;
      this.overlayCanvas.height = hPx;
    }
  }

  public setShowHeatmap(enabled: boolean): void {
    if (this.showHeatmap === enabled) return;
    this.showHeatmap = enabled;
    if (this.lastPage) this.renderPage(this.lastPage);
  }

  private scheduleRepaint(): void {
    if (this.repaintRaf || !this.lastPage) return;
    this.repaintRaf = requestAnimationFrame(() => {
      this.repaintRaf = 0;
      if (this.lastPage && this.canvas.isConnected) {
        this.renderPage(this.lastPage);
      }
    });
  }

  public renderPage(page: PageLayoutBox): void {
    this.lastPage = page;
    const ctx = this.ctx;
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const scale = PT_TO_PX * dpr;
    const pageWidth = page.dimensions.width;
    const pageHeight = page.dimensions.height;
    this.resize(pageWidth, pageHeight);

    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, pageWidth, pageHeight);

    // Draw running header
    if (page.running_header && !page.running_header.suppressed) {
      const rh = page.running_header;
      const placed = typeof rh.baseline_y === 'number' && rh.baseline_y > 0 && (rh.right_x ?? 0) > (rh.left_x ?? 0);
      const size = placed && rh.font_size_pt ? rh.font_size_pt : 9;
      const family = placed && rh.font_family ? `"${rh.font_family}", "Frank Ruhl Libre", serif` : '"Frank Ruhl Libre", serif';
      ctx.fillStyle = placed ? '#000' : '#334155';
      ctx.font = `400 ${size}px ${family}`;
      ctx.textBaseline = 'alphabetic';
      const headerY = placed ? rh.baseline_y! : Math.max(18, (rh.height_pt || 24) * 0.75);
      if (rh.text) {
        ctx.textAlign = 'center';
        const centerX = placed ? (rh.left_x! + rh.right_x!) / 2 : pageWidth * 0.5;
        ctx.fillText(rh.text, centerX, headerY);
      }
      if (rh.folio_text && rh.folio_position !== 'Omit') {
        const pos = rh.folio_position || 'OuterMargin';
        const folioOnLeft = (pos === 'OuterMargin' && rh.is_recto) || (pos === 'InnerSpine' && !rh.is_recto);
        ctx.textAlign = folioOnLeft ? 'left' : 'right';
        const folioX = placed
          ? (folioOnLeft ? rh.left_x! : rh.right_x!)
          : (folioOnLeft ? 36 : pageWidth - 36);
        ctx.fillText(rh.folio_text, folioX, headerY);
      }
      if (!placed) {
        ctx.strokeStyle = 'rgba(40, 40, 40, 0.22)';
        ctx.lineWidth = 0.4;
        ctx.beginPath();
        ctx.moveTo(48, headerY + 3);
        ctx.lineTo(pageWidth - 48, headerY + 3);
        ctx.stroke();
      }
    }

    // Draw column & horizontal footnote separator rules
    if (page.column_rules) {
      for (const [x1, y1, x2, y2] of page.column_rules) {
        const dy = Math.abs(y2 - y1);
        const dx = Math.abs(x2 - x1);
        if (dy < 0.1 && dx > 0.5) {
          ctx.strokeStyle = 'rgba(40, 40, 40, 0.72)';
          ctx.lineWidth = 0.6;
        } else {
          ctx.strokeStyle = 'rgba(40, 40, 40, 0.45)';
          ctx.lineWidth = 0.4;
        }
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    // Draw floating / page-level images beneath text frames
    if (page.images) {
      for (const img of page.images) {
        this.drawImageBox(ctx, img, 0, 0);
      }
    }

    // Draw non-folio vector ornaments
    if (page.ornaments) {
      for (const orn of page.ornaments) {
        if (orn.ornament_id.startsWith('folio_')) continue;
        this.drawOrnamentBox(ctx, orn);
      }
    }

    // Draw closed vector polygon frame boundaries
    if (page.polygon_frames && page.polygon_frames.length > 0) {
      for (const pf of page.polygon_frames) {
        if (!Array.isArray(pf.vertices) || pf.vertices.length < 3) continue;
        const sw = pf.stroke_width_pt ?? 0.5;
        if (sw <= 0) continue;
        ctx.save();
        ctx.lineWidth = sw;
        ctx.strokeStyle = safeCssColor(colorJsonToCss(pf.stroke_color ?? undefined)) || '#1C1B18';
        ctx.beginPath();
        ctx.moveTo(pf.vertices[0][0], pf.vertices[0][1]);
        for (let i = 1; i < pf.vertices.length; i++) {
          ctx.lineTo(pf.vertices[i][0], pf.vertices[i][1]);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw footnote apparatus separator rules and text frames
    const footnoteFrameIds = (page.frames || [])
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

    for (const frame of page.frames || []) {
      const fnIdx = footnoteFrameIds.indexOf(frame.frame_id);
      if (fnIdx >= 0 && frame.lines && frame.lines.length > 0) {
        const ruleWidth = frame.rect.width * (fnIdx === 0 ? 0.33 : 0.18);
        ctx.fillStyle = '#222';
        ctx.fillRect(frame.rect.x + frame.rect.width - ruleWidth, frame.rect.y, ruleWidth, fnIdx === 0 ? 0.75 : 0.5);
      }
      this.renderFrame(ctx, frame);
    }

    ctx.restore();
  }

  private drawImageBox(ctx: CanvasRenderingContext2D, img: PlacedImageBox, offsetX: number, offsetY: number): void {
    const x = offsetX + img.rect.x;
    const y = offsetY + img.rect.y;
    const w = Math.max(1, img.rect.width);
    const h = Math.max(1, img.rect.height);
    const ready = loadCachedImage(img.asset_path, () => this.scheduleRepaint());

    ctx.save();
    const opacity = typeof img.opacity === 'number' ? Math.max(0, Math.min(1, img.opacity)) : 1;
    ctx.globalAlpha = opacity;

    if (img.rotation_deg && Math.abs(img.rotation_deg) > 0.01) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((img.rotation_deg * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    const radius = img.border?.radius_pt ? Math.max(0, Math.min(img.border.radius_pt, Math.min(w, h) / 2)) : 0;
    const defineRoundedRect = () => {
      ctx.beginPath();
      if (radius > 0 && typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, radius);
      } else {
        ctx.rect(x, y, w, h);
      }
    };

    if (ready) {
      ctx.save();
      defineRoundedRect();
      ctx.clip();
      const ct = Math.max(0, Math.min(0.45, img.crop?.top ?? 0));
      const cr = Math.max(0, Math.min(0.45, img.crop?.right ?? 0));
      const cb = Math.max(0, Math.min(0.45, img.crop?.bottom ?? 0));
      const cl = Math.max(0, Math.min(0.45, img.crop?.left ?? 0));
      const sx = ready.naturalWidth * cl;
      const sy = ready.naturalHeight * ct;
      const sw = Math.max(1, ready.naturalWidth * (1 - cl - cr));
      const sh = Math.max(1, ready.naturalHeight * (1 - ct - cb));
      ctx.drawImage(ready, sx, sy, sw, sh, x, y, w, h);
      ctx.restore();
    } else {
      defineRoundedRect();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.fill();
    }

    if (img.border && img.border.width_pt > 0) {
      defineRoundedRect();
      ctx.strokeStyle = safeCssColor(img.border.color) || '#1e293b';
      ctx.lineWidth = img.border.width_pt;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawOrnamentBox(ctx: CanvasRenderingContext2D, orn: PlacedOrnamentBox): void {
    const assetPath = typeof orn.asset_path === 'string' ? orn.asset_path.trim() : '';
    if (assetPath) {
      const readyAsset = loadCachedImage(assetPath, () => this.scheduleRepaint());
      if (readyAsset) {
        ctx.drawImage(readyAsset, orn.rect.x, orn.rect.y, orn.rect.width, orn.rect.height);
        return;
      }
      // Avoid flashing the wrong catalog ornament while a custom asset is loading.
      return;
    }
    const cssColor = safeCssColor(colorJsonToCss(orn.color)) || '#1C1B18';
    const ready = loadCachedOrnamentImage(orn.ornament_id, cssColor, () => this.scheduleRepaint());
    if (ready) {
      ctx.drawImage(ready, orn.rect.x, orn.rect.y, orn.rect.width, orn.rect.height);
    }
  }

  private drawTableRow(ctx: CanvasRenderingContext2D, frameX: number, frameY: number, line: LineBox, row: PlacedTableRowBox, frameW: number): void {
    const rowTop = frameY + Math.max(0, line.baseline_y - line.height);
    const rowH = Math.max(1, row.rect?.height || line.height);
    const rowW = Math.max(1, row.rect?.width || frameW);

    if (row.is_header) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.fillRect(frameX, rowTop, rowW, rowH);
    }
    if (row.draw_top_rule) {
      ctx.strokeStyle = 'rgba(40, 40, 40, 0.65)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(frameX, rowTop);
      ctx.lineTo(frameX + rowW, rowTop);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(40, 40, 40, 0.55)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(frameX, rowTop + rowH);
    ctx.lineTo(frameX + rowW, rowTop + rowH);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(40, 40, 40, 0.4)';
    ctx.lineWidth = 0.4;
    ctx.beginPath();
    ctx.moveTo(frameX + rowW, rowTop);
    ctx.lineTo(frameX + rowW, rowTop + rowH);
    ctx.stroke();

    for (const cell of row.cells || []) {
      const cx = frameX + cell.rect.x;
      const cy = rowTop + cell.rect.y;
      ctx.strokeStyle = 'rgba(40, 40, 40, 0.4)';
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, cy + cell.rect.height);
      ctx.stroke();

      for (const cl of cell.lines || []) {
        const clBaseY = cy + cl.baseline_y;
        if (cl.visual_runs && cl.visual_runs.length > 0) {
          this.drawVisualRuns(ctx, cl.visual_runs, cx + 2, clBaseY, cl.is_rtl, cell.rect.width - 4);
        } else if (cl.text) {
          const weight = cell.is_header || row.is_header ? 700 : 400;
          const size = (cl.glyphs?.[0]?.height ?? 0) > 0 ? cl.glyphs![0].height : Math.max(7, cl.height * 0.76);
          const family = cl.fonts?.[0] || 'Frank Ruhl Libre';
          ctx.font = `${weight} ${size}px "${family}", "Frank Ruhl Libre", serif`;
          ctx.fillStyle = '#0f172a';
          ctx.textBaseline = 'alphabetic';
          ctx.textAlign = cl.is_rtl ? 'right' : 'left';
          const tx = cl.is_rtl ? cx + cell.rect.width - 2 : cx + 2;
          ctx.fillText(cl.text, tx, clBaseY);
        }
      }
    }
  }

  private drawVisualRuns(
    ctx: CanvasRenderingContext2D,
    runs: NonNullable<LineBox['visual_runs']>,
    startX: number,
    baseY: number,
    isRtl: boolean,
    maxWidth?: number
  ): void {
    let curX = isRtl && maxWidth !== undefined ? startX + maxWidth : startX;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = isRtl ? 'right' : 'left';
    for (const run of runs) {
      const style = run.italic ? 'italic ' : '';
      const weight = run.font_weight || 400;
      ctx.font = `${style}${weight} ${run.font_size_pt}px "${run.font_family}", "Frank Ruhl Libre", serif`;
      const fill = safeCssColor(run.color_css) || '#0f172a';
      ctx.fillStyle = fill;
      ctx.fillText(run.text, curX, baseY);
      const measuredPt = ctx.measureText(run.text).width;
      if (run.underline) {
        const ux1 = isRtl ? curX - measuredPt : curX;
        ctx.fillRect(ux1, baseY + 1.2, measuredPt, Math.max(0.5, run.font_size_pt * 0.055));
      }
      curX += isRtl ? -measuredPt : measuredPt;
    }
  }

  private renderFrame(ctx: CanvasRenderingContext2D, frame: TextFrameBox): void {
    const fx = frame.rect.x;
    const fy = frame.rect.y;
    ctx.save();
    const padX = 1;
    const padY = 2;
    ctx.beginPath();
    ctx.rect(fx - padX, fy - padY, frame.rect.width + padX * 2, frame.rect.height + padY * 2);
    ctx.clip();
    for (const line of frame.lines) {
      if (line.table_row) {
        this.drawTableRow(ctx, fx, fy, line, line.table_row, frame.rect.width);
      } else if (line.inline_image) {
        const imgTop = Math.max(0, line.baseline_y - line.height);
        this.drawImageBox(ctx, line.inline_image, fx, fy + imgTop - line.inline_image.rect.y);
      } else {
        this.renderLine(ctx, fx, fy, line);
      }
    }
    ctx.restore();
  }

  private renderLine(ctx: CanvasRenderingContext2D, frameX: number, frameY: number, line: LineBox): void {
    const baseY = frameY + line.baseline_y;

    const tier = this.showHeatmap ? lineQualityTier(line) : null;
    if (tier) {
      ctx.fillStyle = tier === 'good'
        ? 'rgba(34, 197, 94, 0.16)'
        : tier === 'warn'
        ? 'rgba(245, 158, 11, 0.24)'
        : 'rgba(239, 68, 68, 0.30)';
      ctx.fillRect(frameX + (line.x_offset || 0), baseY - line.height, line.width || 0, line.height);
    }

    // Prefer exact GlyphBox coordinates when available (within active viewport).
    // Cluster Hebrew base letters with following combining marks so Canvas2D shapes niqqud cleanly.
    // Note: ctx.setTransform scales by PT_TO_PX * dpr, so font sizes MUST be specified in px (= pt here).
    if (line.glyphs && line.glyphs.length > 0) {
      const isCombMark = (ch: string) => /[\u0591-\u05C7\u05C8\u05C9\u0300-\u036F]/.test(ch);
      const fallbackFont = line.fonts?.[0] || 'Frank Ruhl Libre';
      const sizedGlyph = line.glyphs.find((g) => g.height > 0 && g.character && !isCombMark(g.character));
      const defaultSize = sizedGlyph ? sizedGlyph.height : (line.height > 0 ? line.height * 0.78 : 11);
      const colorCache = (line.colors || []).map((c) => safeCssColor(colorJsonToCss(c)) || '#0f172a');
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      for (let i = 0; i < line.glyphs.length; i++) {
        const g = line.glyphs[i];
        const ch = g.character;
        if (!ch || ch === ' ') continue;
        if (isCombMark(ch)) continue;

        let text = ch;
        let clusterEndX = g.x + (g.width || 0);
        let j = i + 1;
        while (j < line.glyphs.length) {
          const nxt = line.glyphs[j];
          const nch = nxt.character;
          if (nch && isCombMark(nch) && (nxt.cluster === g.cluster || Math.abs(nxt.x - g.x) < defaultSize * 1.1)) {
            text += nch;
            if (nxt.x + (nxt.width || 0) > clusterEndX) {
              clusterEndX = nxt.x + (nxt.width || 0);
            }
            j++;
          } else {
            break;
          }
        }
        i = j - 1;

        const fontFamily = (g.font_index !== undefined && line.fonts?.[g.font_index]) || fallbackFont;
        const cleanFam = fontFamily.replace(/\s+Bold$/i, '');
        const weight = (line.is_drop_cap || fontFamily.includes('Bold') || g.fake_bold) ? 700 : 400;
        const italic = g.italic ? 'italic ' : '';
        const size = g.height > 0 ? g.height : defaultSize;
        const fill = (g.color_index !== undefined && colorCache[g.color_index]) ? colorCache[g.color_index] : '#0f172a';
        ctx.fillStyle = fill;
        ctx.font = `${italic}${weight} ${size}px "${cleanFam}", "Frank Ruhl Libre", serif`;

        const gx = frameX + g.x;
        const gy = baseY + (g.y || 0);
        if (g.stretch && Math.abs(g.stretch) > 0.001) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.scale(1 + g.stretch, 1);
          ctx.fillText(text, 0, 0);
          ctx.restore();
        } else {
          ctx.fillText(text, gx, gy);
        }
        if (g.underline && clusterEndX > g.x) {
          ctx.fillRect(gx, gy + 1.1, Math.max(1, clusterEndX - g.x), Math.max(0.45, size * 0.055));
        }
      }
      return;
    }

    // Fallback: draw visual_runs when off-screen glyph arrays were stripped
    if (line.visual_runs && line.visual_runs.length > 0) {
      this.drawVisualRuns(ctx, line.visual_runs, frameX + (line.x_offset || 0), baseY, line.is_rtl, line.width);
      return;
    }

    if (line.text) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `${line.is_drop_cap ? 700 : 400} ${Math.max(9, line.height * 0.78)}px "Frank Ruhl Libre", serif`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = line.is_rtl ? 'right' : 'left';
      const tx = line.is_rtl ? frameX + (line.x_offset || 0) + line.width : frameX + (line.x_offset || 0);
      ctx.fillText(line.text, tx, baseY);
    }
  }

  public renderCaretOverlay(state: CaretOverlayState | null, widthPt: number, heightPt: number): void {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    const dpr = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const scale = PT_TO_PX * dpr;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, widthPt, heightPt);

    if (state) {
      if (state.selectionRects && state.selectionRects.length > 0) {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
        for (const r of state.selectionRects) {
          ctx.fillRect(r.x, r.y, r.width, r.height);
        }
      }
      if (state.visible) {
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(state.xPt - 0.6, state.yPt, 1.2, state.heightPt);
      }
    }

    ctx.restore();
  }

  public destroy(): void {
    if (this.repaintRaf) {
      cancelAnimationFrame(this.repaintRaf);
      this.repaintRaf = 0;
    }
    this.lastPage = null;
    this.canvas.remove();
    this.overlayCanvas.remove();
  }
}
