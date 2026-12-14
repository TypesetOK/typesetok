import type { GlyphBox, LineBox, PageLayoutBox, TextFrameBox } from '../engine/typesetBridge.js';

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

/**
 * HiDPI Canvas2D Page Renderer driven directly by Rust `PageLayoutBox` and `GlyphBox` geometry.
 * Eliminates DOM `<span>` layout thrashing and sub-pixel drift from `fitJustifiedLines`.
 */
export class CanvasPageRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;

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

  public renderPage(page: PageLayoutBox): void {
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
      // Engine placement when present (same as the PDF), else the fixed top band.
      const placed = typeof rh.baseline_y === 'number' && rh.baseline_y > 0 && (rh.right_x ?? 0) > (rh.left_x ?? 0);
      const size = placed && rh.font_size_pt ? rh.font_size_pt : 9;
      const family = placed && rh.font_family ? `"${rh.font_family}", "Frank Ruhl Libre", serif` : '"Frank Ruhl Libre", serif';
      ctx.fillStyle = placed ? '#000' : '#334155';
      ctx.font = `400 ${size}pt ${family}`;
      ctx.textBaseline = 'alphabetic';
      const headerY = placed ? rh.baseline_y! : Math.max(18, (rh.height_pt || 24) * 0.75);
      if (rh.text) {
        ctx.textAlign = 'center';
        const centerX = placed ? (rh.left_x! + rh.right_x!) / 2 : pageWidth * 0.5;
        ctx.fillText(rh.text, centerX, headerY);
      }
      if (page.running_header.folio_text) {
        ctx.textAlign = page.running_header.is_recto ? 'left' : 'right';
        const folioX = page.running_header.is_recto ? 36 : pageWidth - 36;
        ctx.fillText(page.running_header.folio_text, folioX, headerY);
      }
    }

    // Draw text frames and their lines/glyphs
    for (const frame of page.frames) {
      this.renderFrame(ctx, frame);
    }

    // Draw column rules
    if (page.column_rules) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 0.6;
      for (const [x1, y1, x2, y2] of page.column_rules) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private renderFrame(ctx: CanvasRenderingContext2D, frame: TextFrameBox): void {
    const fx = frame.rect.x;
    const fy = frame.rect.y;
    for (const line of frame.lines) {
      this.renderLine(ctx, fx, fy, line);
    }
  }

  private renderLine(ctx: CanvasRenderingContext2D, frameX: number, frameY: number, line: LineBox): void {
    const baseY = frameY + line.baseline_y;

    // Prefer exact GlyphBox coordinates when available (within active viewport)
    if (line.glyphs && line.glyphs.length > 0) {
      const fallbackFont = line.fonts?.[0] || 'Frank Ruhl Libre';
      const defaultSize = line.height > 0 ? line.height * 0.78 : 11;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      for (const g of line.glyphs) {
        const ch = g.character;
        if (!ch || ch === ' ') continue;
        const fontFamily = (g.font_index !== undefined && line.fonts?.[g.font_index]) || fallbackFont;
        ctx.fillStyle = '#0f172a';
        ctx.font = `400 ${defaultSize}pt "${fontFamily}", serif`;

        const gx = frameX + g.x;
        const gy = baseY + (g.y || 0);
        if (g.stretch && Math.abs(g.stretch) > 0.001) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.scale(1 + g.stretch, 1);
          ctx.fillText(ch, 0, 0);
          ctx.restore();
        } else {
          ctx.fillText(ch, gx, gy);
        }
      }
      return;
    }

    // Fallback: draw visual_runs when off-screen glyph arrays were stripped
    if (line.visual_runs && line.visual_runs.length > 0) {
      let curX = frameX + (line.x_offset || 0);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      for (const run of line.visual_runs) {
        const style = run.italic ? 'italic ' : '';
        const weight = run.font_weight || 400;
        ctx.font = `${style}${weight} ${run.font_size_pt}pt "${run.font_family}", serif`;
        ctx.fillStyle = run.color_css || '#0f172a';
        ctx.fillText(run.text, curX, baseY);
        curX += ctx.measureText(run.text).width / PT_TO_PX;
      }
      return;
    }

    if (line.text) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `400 ${Math.max(9, line.height * 0.78)}pt "Frank Ruhl Libre", serif`;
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
    this.canvas.remove();
    this.overlayCanvas.remove();
  }
}
