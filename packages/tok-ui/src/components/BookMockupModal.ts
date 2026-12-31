import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton, switchRow } from '../ui';
import { friendlyErrorText } from '../utils/friendlyErrors';
import type { CoverGeometry, CoverPanel } from '../utils/coverGeometry.js';
import { downloadBlob, rasterizeCoverCanvas } from '../services/coverExport.js';
import { BookRenderer } from '../services/bookRenderer.js';

export interface MockupArtwork {
  title: string;
  geometry: CoverGeometry;
  svg: string;
  boardColor: string;
}

export interface BookMockupCallbacks {
  getArtwork: () => Promise<MockupArtwork>;
  onNotify: (message: string, isError?: boolean) => void;
}

const TEXTURE_DPI = 200;
const IMAGE_SIZE = 2400;
const REST = { yaw: -0.55, pitch: 0.16 };
const MAX_PITCH = 0.9;

/** The finished book, turning on screen with the cover wizard's artwork and its real thickness. */
export class BookMockupModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private loadId = 0;
  private artwork: MockupArtwork | null = null;
  private renderer: BookRenderer | null = null;
  private stage: HTMLElement | null = null;
  private yaw = REST.yaw;
  private pitch = REST.pitch;
  private spinning = false;
  private transparent = false;
  private frame = 0;
  private lastTime = 0;

  constructor(private readonly callbacks: BookMockupCallbacks) {
    this.element = el('div', 'tok-overlay tok-mockup-overlay');
    this.modal = new ModalController(this.element, () => this.hide());
    i18n.onChange(() => {
      if (this.visible) this.mount();
    });
    window.addEventListener('resize', () => this.draw());
  }

  public show(): void {
    this.visible = true;
    this.yaw = REST.yaw;
    this.pitch = REST.pitch;
    this.spinning = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.mount();
    this.element.classList.add('tok-open');
    this.modal.opened();
    void this.load();
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.loadId++;
    cancelAnimationFrame(this.frame);
    this.renderer?.dispose();
    this.renderer = null;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private async load(): Promise<void> {
    const id = ++this.loadId;
    try {
      const artwork = await this.callbacks.getArtwork();
      const sheet = await rasterizeCoverCanvas(artwork.svg, TEXTURE_DPI);
      if (id !== this.loadId) return;
      const g = artwork.geometry;
      const scale = sheet.width / g.widthMm;
      const cut = (p: CoverPanel) => {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(p.widthMm * scale));
        c.height = Math.round(p.heightMm * scale);
        c.getContext('2d')!.drawImage(sheet, p.xMm * scale, p.yMm * scale, p.widthMm * scale, p.heightMm * scale, 0, 0, c.width, c.height);
        return c;
      };
      this.artwork = artwork;
      this.renderer = new BookRenderer(g.front.widthMm, g.front.heightMm, g.spineMm, {
        front: cut(g.front), spine: cut(g.spine), back: cut(g.back), boardColor: artwork.boardColor
      });
      this.mount();
      if (this.spinning) this.spin();
    } catch (err) {
      console.error('[MOCKUP] Could not build the book:', err);
      if (id !== this.loadId) return;
      this.hide();
      this.callbacks.onNotify(tf('mockupError', { error: friendlyErrorText(err) }), true);
    }
  }

  private spin(): void {
    cancelAnimationFrame(this.frame);
    this.lastTime = 0;
    const step = (now: number) => {
      if (!this.visible || !this.spinning) return;
      if (this.lastTime) this.yaw += Math.min(100, now - this.lastTime) * 0.0006;
      this.lastTime = now;
      this.draw();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private setSpinning(on: boolean): void {
    this.spinning = on;
    this.element.querySelector('[data-focus-key="spin"]')?.setAttribute('aria-pressed', String(on));
    if (on) this.spin();
  }

  private turn(dYaw: number, dPitch: number): void {
    if (this.spinning) this.setSpinning(false);
    this.yaw += dYaw;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + dPitch));
    this.draw();
  }

  private draw(): void {
    if (!this.visible || !this.renderer || !this.stage) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(this.stage.clientWidth * ratio);
    const height = Math.round(this.stage.clientHeight * ratio);
    if (width && height) this.renderer.render(this.yaw, this.pitch, width, height);
  }

  private mount(): void {
    const focusKey = this.modal.captureFocus();
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog', { style: 'width:820px' });
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('mockupTitle')),
      el('p', undefined, undefined, t('mockupSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const stage = el('div', 'tok-mockup-stage', { tabindex: 0, role: 'img', 'aria-label': t('mockupStage'), 'data-focus-key': 'stage' });
    this.stage = stage;
    if (this.renderer) stage.appendChild(this.renderer.canvas);
    else stage.appendChild(el('p', undefined, undefined, t('timelineLoading')));
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      let { clientX, clientY } = e;
      const move = (m: PointerEvent) => {
        this.turn((m.clientX - clientX) * 0.008, (m.clientY - clientY) * 0.006);
        ({ clientX, clientY } = m);
      };
      const end = () => {
        stage.removeEventListener('pointermove', move);
        stage.removeEventListener('pointerup', end);
        stage.removeEventListener('pointercancel', end);
      };
      stage.addEventListener('pointermove', move);
      stage.addEventListener('pointerup', end);
      stage.addEventListener('pointercancel', end);
    });
    stage.addEventListener('keydown', (e) => {
      const by = ({ ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.08], ArrowDown: [0, 0.08] } as Record<string, [number, number]>)[e.key];
      if (!by) return;
      e.preventDefault();
      this.turn(...by);
    });

    const body = el('div', 'tok-tool-body');
    body.appendChild(stage);
    if (this.artwork && this.renderer) {
      const g = this.artwork.geometry;
      body.appendChild(el('p', 'tok-cover-hint', undefined, tf('mockupSize', {
        w: Math.round(g.front.widthMm), h: Math.round(g.front.heightMm), spine: g.spineMm.toFixed(1)
      })));
    }
    const foot = el('div', 'tok-dialog-foot');
    const save = button(t('mockupSave'), { className: 'tok-btn tok-btn-primary', attrs: { 'data-focus-key': 'save' }, onClick: () => void this.save(save) });
    save.disabled = !this.renderer;
    foot.append(
      button(t('mockupSpin'), { attrs: { 'data-focus-key': 'spin', 'aria-pressed': String(this.spinning) }, onClick: () => this.setSpinning(!this.spinning) }),
      switchRow(t('mockupTransparent'), this.transparent, (v) => { this.transparent = v; }, { focusKey: 'transparent' }),
      el('span', 'tok-grow'),
      save
    );
    dialog.append(head, body, foot);
    this.element.replaceChildren(dialog);
    this.modal.afterRender(focusKey);
    this.draw();
  }

  private async save(btn: HTMLButtonElement): Promise<void> {
    if (!this.renderer || !this.artwork) return;
    btn.disabled = true;
    try {
      const blob = await this.renderer.snapshot(this.yaw, this.pitch, IMAGE_SIZE, this.transparent);
      downloadBlob(blob, `${(this.artwork.title || 'book').replace(/[\\/:*?"<>|]+/g, '_')}-3d.png`);
      this.callbacks.onNotify(t('mockupSaved'));
    } catch (err) {
      console.error('[MOCKUP] Save failed:', err);
      this.callbacks.onNotify(tf('mockupError', { error: friendlyErrorText(err) }), true);
    } finally {
      btn.disabled = false;
    }
  }
}
