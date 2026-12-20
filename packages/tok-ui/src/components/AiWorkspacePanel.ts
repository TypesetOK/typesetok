/**
 * Resizable docked AI Workspace Side Panel wrapping `AiAssistantModal` in `docked` mode.
 * Allows users to iterate on layout changes while watching the live canvas update beside them.
 */

import { el } from '../ui';
import {
  AiAssistantModal,
  type AiAssistantContext,
  type AiAssistantModalCallbacks,
} from './AiAssistantModal.js';

const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 560;
const DEFAULT_PANEL_WIDTH = 390;

export class AiWorkspacePanel {
  public element: HTMLElement;
  public assistant: AiAssistantModal;
  private isOpenState = false;
  private widthPx = DEFAULT_PANEL_WIDTH;

  constructor(callbacks: AiAssistantModalCallbacks) {
    this.element = el('aside', 'tok-ai-side-panel', {
      style: [
        'position:fixed',
        'top:48px',
        'bottom:28px',
        'inset-inline-end:0',
        `width:${this.widthPx}px`,
        'z-index:850',
        'display:none',
        'flex-direction:row',
        'box-shadow:0 12px 32px rgba(0,0,0,0.18)',
        'border-inline-start:1px solid var(--tok-border-strong)',
        'background:var(--tok-bg-surface-1)',
      ].join(';'),
    });

    const handle = el('div', 'tok-ai-resize-handle', {
      title: 'Resize AI Panel',
      style: [
        'width:5px',
        'cursor:col-resize',
        'flex-shrink:0',
        'background:transparent',
      ].join(';'),
    });
    this.attachResizeHandle(handle);

    this.assistant = new AiAssistantModal(callbacks, 'docked');
    this.assistant.element.style.flex = '1';
    this.assistant.element.style.minWidth = '0';
    this.assistant.element.style.height = '100%';

    this.element.append(handle, this.assistant.element);
  }

  private attachResizeHandle(handle: HTMLElement): void {
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = this.widthPx;
      const isRtl = document.documentElement.dir === 'rtl';
      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const delta = isRtl ? dx : -dx;
        this.widthPx = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, startW + delta));
        this.element.style.width = `${this.widthPx}px`;
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  public show(context: AiAssistantContext): void {
    this.isOpenState = true;
    this.element.style.display = 'flex';
    this.assistant.show(context);
  }

  public hide(): void {
    this.isOpenState = false;
    this.element.style.display = 'none';
    this.assistant.hide();
  }

  public isOpen(): boolean {
    return this.isOpenState && this.assistant.isOpen();
  }
}
