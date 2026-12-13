import type { PageLayoutBox } from '../engine/typesetBridge.js';
import type { SelectionRectPt } from './CanvasPageRenderer.js';

export interface CanvasHitResult {
  flowId: string;
  paragraphId: string;
  charOffset: number;
  lineIndex: number;
  caretXPt: number;
  caretYPt: number;
  caretHeightPt: number;
}

export interface CanvasWysiwygCallbacks {
  onInsertText: (text: string) => void;
  onDeleteBackward: () => void;
  onDeleteForward: () => void;
  onInsertParagraphBreak: () => void;
  onMoveCaret: (direction: 'left' | 'right' | 'up' | 'down' | 'home' | 'end', extend: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * Translates a canvas pointer coordinate (in pt) against a `PageLayoutBox`
 * into an exact paragraph/character hit and caret geometry.
 */
export function hitTestPageLayoutPt(
  page: PageLayoutBox,
  ptX: number,
  ptY: number
): CanvasHitResult | null {
  for (const frame of page.frames) {
    const r = frame.rect;
    if (ptX < r.x || ptX > r.x + r.width || ptY < r.y || ptY > r.y + r.height) {
      continue;
    }
    if (frame.lines.length === 0) continue;

    let bestLine = frame.lines[0];
    let bestDist = Infinity;
    for (const line of frame.lines) {
      const top = r.y + line.baseline_y - line.height;
      const bottom = r.y + line.baseline_y;
      const dist = ptY < top ? top - ptY : ptY > bottom ? ptY - bottom : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestLine = line;
      }
    }

    if (!bestLine.paragraph_id) continue;

    let charOffset = 0;
    let caretXPt = r.x + (bestLine.x_offset || 0);
    if (bestLine.glyphs && bestLine.glyphs.length > 0) {
      let minDx = Infinity;
      for (let i = 0; i < bestLine.glyphs.length; i++) {
        const g = bestLine.glyphs[i];
        const gx = r.x + g.x;
        const dx = Math.abs(ptX - gx);
        if (dx < minDx) {
          minDx = dx;
          caretXPt = gx;
          charOffset = g.cluster ?? i;
        }
        const gxEnd = gx + g.width;
        const dxEnd = Math.abs(ptX - gxEnd);
        if (dxEnd < minDx) {
          minDx = dxEnd;
          caretXPt = gxEnd;
          charOffset = (g.cluster ?? i) + 1;
        }
      }
    }

    return {
      flowId: frame.flow_id,
      paragraphId: bestLine.paragraph_id,
      charOffset,
      lineIndex: bestLine.line_index,
      caretXPt,
      caretYPt: r.y + bestLine.baseline_y - bestLine.height,
      caretHeightPt: Math.max(10, bestLine.height)
    };
  }
  return null;
}

/**
 * Computes disjoint visual selection rectangles (for BiDi text) on a line
 * given glyph cluster bounds `[startCluster, endCluster)`.
 */
export function computeDisjointSelectionRects(
  page: PageLayoutBox,
  paragraphId: string,
  startCluster: number,
  endCluster: number
): SelectionRectPt[] {
  const rects: SelectionRectPt[] = [];
  const lo = Math.min(startCluster, endCluster);
  const hi = Math.max(startCluster, endCluster);
  if (lo >= hi) return rects;

  for (const frame of page.frames) {
    for (const line of frame.lines) {
      if (line.paragraph_id !== paragraphId || !line.glyphs?.length) continue;
      let segStart: number | null = null;
      let segEnd: number | null = null;
      const top = frame.rect.y + line.baseline_y - line.height;
      const h = Math.max(10, line.height);

      for (const g of line.glyphs) {
        const inSel = g.cluster >= lo && g.cluster < hi;
        const gx = frame.rect.x + g.x;
        const gxEnd = gx + g.width;
        if (inSel) {
          if (segStart === null) {
            segStart = gx;
            segEnd = gxEnd;
          } else if (Math.abs(gx - (segEnd ?? gx)) <= 2.5) {
            segEnd = Math.max(segEnd ?? gxEnd, gxEnd);
          } else {
            rects.push({
              x: segStart,
              y: top,
              width: Math.max(1, (segEnd ?? segStart) - segStart),
              height: h
            });
            segStart = gx;
            segEnd = gxEnd;
          }
        }
      }
      if (segStart !== null && segEnd !== null) {
        rects.push({
          x: segStart,
          y: top,
          width: Math.max(1, segEnd - segStart),
          height: h
        });
      }
    }
  }
  return rects;
}

/**
 * Hidden IME `<textarea>` bridge for direct WYSIWYG editing on the Canvas renderer.
 * Routes keyboard, IME composition, and clipboard input directly to Rust transactions.
 */
export class CanvasWysiwygInput {
  private textarea: HTMLTextAreaElement;
  private isComposing = false;
  private callbacks: CanvasWysiwygCallbacks;

  constructor(callbacks: CanvasWysiwygCallbacks) {
    this.callbacks = callbacks;
    this.textarea = document.createElement('textarea');
    this.textarea.className = 'tok-canvas-ime-input';
    this.textarea.setAttribute('aria-label', 'Canvas WYSIWYG Input');
    this.textarea.setAttribute('autocapitalize', 'off');
    this.textarea.setAttribute('autocomplete', 'off');
    this.textarea.setAttribute('spellcheck', 'false');
    Object.assign(this.textarea.style, {
      position: 'fixed',
      left: '-9999px',
      top: '0px',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
      zIndex: '-1'
    });
    this.bindEvents();
  }

  public mount(parent: HTMLElement): void {
    if (!this.textarea.parentElement) {
      parent.appendChild(this.textarea);
    }
  }

  public focusAt(clientX: number, clientY: number): void {
    this.textarea.style.left = `${Math.max(0, Math.round(clientX))}px`;
    this.textarea.style.top = `${Math.max(0, Math.round(clientY))}px`;
    this.textarea.focus({ preventScroll: true });
  }

  public destroy(): void {
    this.textarea.remove();
  }

  private bindEvents(): void {
    this.textarea.addEventListener('compositionstart', () => {
      this.isComposing = true;
    });
    this.textarea.addEventListener('compositionend', () => {
      this.isComposing = false;
      const val = this.textarea.value;
      if (val) {
        this.textarea.value = '';
        this.callbacks.onInsertText(val);
      }
    });
    this.textarea.addEventListener('input', () => {
      if (this.isComposing) return;
      const val = this.textarea.value;
      if (val) {
        this.textarea.value = '';
        this.callbacks.onInsertText(val);
      }
    });
    this.textarea.addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.callbacks.onRedo();
        else this.callbacks.onUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.callbacks.onRedo();
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        this.callbacks.onDeleteBackward();
      } else if (e.key === 'Delete') {
        e.preventDefault();
        this.callbacks.onDeleteForward();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.callbacks.onInsertParagraphBreak();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.callbacks.onMoveCaret('left', e.shiftKey);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.callbacks.onMoveCaret('right', e.shiftKey);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.callbacks.onMoveCaret('up', e.shiftKey);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.callbacks.onMoveCaret('down', e.shiftKey);
      } else if (e.key === 'Home') {
        e.preventDefault();
        this.callbacks.onMoveCaret('home', e.shiftKey);
      } else if (e.key === 'End') {
        e.preventDefault();
        this.callbacks.onMoveCaret('end', e.shiftKey);
      }
    });
  }
}
