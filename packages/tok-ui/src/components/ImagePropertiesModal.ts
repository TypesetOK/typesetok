import { ModalController } from './ModalController';
import { el, button, iconButton, selectField } from '../ui';
import { i18n, t } from '../i18n';

export interface ImageWrapSettings {
  wrapMode: 'Inline' | 'WrapAround' | 'WrapLeft' | 'WrapRight' | 'TopAndBottom';
  standoffPt: number;
  rotationDeg: number;
  cropTop: number;
  cropRight: number;
  cropBottom: number;
  cropLeft: number;
  borderWidthPt: number;
  borderColor: string;
  borderRadiusPt: number;
  opacity: number;
  widthPt?: number;
  heightPt?: number;
  offsetXPt?: number;
  offsetYPt?: number;
}

export interface ImagePropertiesModalCallbacks {
  getImagesList: () => Array<{
    paragraphId: string;
    assetPath: string;
    settings: ImageWrapSettings;
  }>;
  onApplyImageSettings: (paragraphId: string, settings: ImageWrapSettings) => void;
  onNotify?: (message: string) => void;
}

export class ImagePropertiesModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: ImagePropertiesModalCallbacks;
  private isVisible = false;
  private images: Array<{ paragraphId: string; assetPath: string; settings: ImageWrapSettings }> = [];
  private selectedIdx = 0;

  constructor(callbacks: ImagePropertiesModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-image-props-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  public show(): void {
    this.images = this.callbacks.getImagesList();
    this.selectedIdx = 0;
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:580px;width:92%;margin:auto;',
    });

    const head = el('div', 'tok-modal-header', {
      style:
        'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);',
    });
    head.appendChild(
      el(
        'h2',
        undefined,
        { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
        t('imagePropsTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:74vh;overflow:auto;',
    });

    if (this.images.length === 0) {
      body.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:24px 0;font-size:13px;' },
          t('imagePropsEmpty')
        )
      );
    } else {
      const current = this.images[this.selectedIdx];
      const s = current.settings;

      if (this.images.length > 1) {
        body.appendChild(
          selectField(
            t('imagePropsSelect'),
            this.images.map((img, i) => ({
              value: String(i),
              label: `${i + 1}. ${img.assetPath}`,
            })),
            String(this.selectedIdx),
            (v) => {
              this.selectedIdx = Number(v) || 0;
              this.render();
            }
          )
        );
      }

      body.appendChild(
        selectField(
          t('imagePropsWrapLabel'),
          [
            { value: 'Inline', label: t('imagePropsWrapInline') },
            { value: 'WrapAround', label: t('imagePropsWrapAround') },
            { value: 'WrapLeft', label: t('imagePropsWrapLeft') },
            { value: 'WrapRight', label: t('imagePropsWrapRight') },
            { value: 'TopAndBottom', label: t('imagePropsWrapTopBottom') },
          ],
          s.wrapMode,
          (v) => {
            s.wrapMode = v as ImageWrapSettings['wrapMode'];
          }
        )
      );

      const grid1 = el('div', undefined, {
        style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
      });
      const mkNum = (label: string, val: number, min: number, max: number, step: number, onSet: (n: number) => void) => {
        const w = el('div', 'tok-field');
        w.appendChild(el('label', 'tok-field-label', undefined, label));
        const inp = el('input', 'tok-input', {
          type: 'number',
          value: String(val),
          min: String(min),
          max: String(max),
          step: String(step),
        }) as HTMLInputElement;
        inp.oninput = () => {
          const n = parseFloat(inp.value);
          if (Number.isFinite(n)) onSet(n);
        };
        w.appendChild(inp);
        return w;
      };

      grid1.appendChild(mkNum(t('imagePropsStandoff'), s.standoffPt, 0, 72, 1, (n) => (s.standoffPt = n)));
      grid1.appendChild(mkNum(t('imagePropsRotation'), s.rotationDeg, -180, 180, 1, (n) => (s.rotationDeg = n)));
      body.appendChild(grid1);

      const isHe = i18n.getLanguage() === 'he';
      const opWrap = el('div', 'tok-field');
      const opLabel = el('label', 'tok-field-label', undefined, `${isHe ? 'שקיפות' : 'Opacity'}: ${Math.round(s.opacity)}%`);
      const opRange = el('input', undefined, {
        type: 'range',
        min: '5',
        max: '100',
        step: '1',
        value: String(Math.round(s.opacity)),
        style: 'width:100%;'
      }) as HTMLInputElement;
      opRange.oninput = () => {
        const n = Math.max(5, Math.min(100, parseFloat(opRange.value) || 100));
        s.opacity = n;
        opLabel.textContent = `${isHe ? 'שקיפות' : 'Opacity'}: ${Math.round(n)}%`;
      };
      opWrap.appendChild(opLabel);
      opWrap.appendChild(opRange);
      body.appendChild(opWrap);

      const posGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;',
      });
      posGrid.appendChild(mkNum(isHe ? 'רוחב (pt)' : 'Width (pt)', Math.round(s.widthPt ?? 160), 12, 800, 1, (n) => (s.widthPt = n)));
      posGrid.appendChild(mkNum(isHe ? 'גובה (pt)' : 'Height (pt)', Math.round(s.heightPt ?? 120), 12, 800, 1, (n) => (s.heightPt = n)));
      posGrid.appendChild(mkNum(isHe ? 'הזזה X (pt)' : 'Offset X (pt)', Math.round(s.offsetXPt ?? 0), -500, 500, 1, (n) => (s.offsetXPt = n)));
      posGrid.appendChild(mkNum(isHe ? 'הזזה Y (pt)' : 'Offset Y (pt)', Math.round(s.offsetYPt ?? 0), -500, 500, 1, (n) => (s.offsetYPt = n)));
      body.appendChild(posGrid);

      body.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, t('imagePropsCropTitle')));
      const cropGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:repeat(4, 1fr);gap:8px;',
      });
      cropGrid.appendChild(mkNum(t('imagePropsCropTop'), s.cropTop, 0, 45, 1, (n) => (s.cropTop = n)));
      cropGrid.appendChild(mkNum(t('imagePropsCropRight'), s.cropRight, 0, 45, 1, (n) => (s.cropRight = n)));
      cropGrid.appendChild(mkNum(t('imagePropsCropBottom'), s.cropBottom, 0, 45, 1, (n) => (s.cropBottom = n)));
      cropGrid.appendChild(mkNum(t('imagePropsCropLeft'), s.cropLeft, 0, 45, 1, (n) => (s.cropLeft = n)));
      body.appendChild(cropGrid);

      body.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, t('imagePropsBorderTitle')));
      const borderGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;',
      });
      borderGrid.appendChild(mkNum(t('imagePropsBorderWidth'), s.borderWidthPt, 0, 20, 0.5, (n) => (s.borderWidthPt = n)));
      borderGrid.appendChild(mkNum(t('imagePropsBorderRadius'), s.borderRadiusPt, 0, 40, 1, (n) => (s.borderRadiusPt = n)));
      const colWrap = el('div', 'tok-field');
      colWrap.appendChild(el('label', 'tok-field-label', undefined, t('imagePropsBorderColor')));
      const colIn = el('input', 'tok-input', { type: 'color', value: s.borderColor }) as HTMLInputElement;
      colIn.oninput = () => (s.borderColor = colIn.value);
      colWrap.appendChild(colIn);
      borderGrid.appendChild(colWrap);
      body.appendChild(borderGrid);
    }

    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('tableEditorCancel'), { className: 'tok-btn', onClick: () => this.hide() }));
    if (this.images.length > 0) {
      footer.appendChild(
        button(t('imagePropsApply'), {
          className: 'tok-btn tok-btn-primary',
          onClick: () => {
            const cur = this.images[this.selectedIdx];
            if (cur) {
              this.callbacks.onApplyImageSettings(cur.paragraphId, cur.settings);
              this.callbacks.onNotify?.(t('imagePropsApplied'));
            }
            this.hide();
          },
        })
      );
    }
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
