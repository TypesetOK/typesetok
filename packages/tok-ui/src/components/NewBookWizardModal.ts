import { t, tf, i18n } from '../i18n';
import { el, iconButton, button } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type { DocumentSettings } from '../types';
import type { TemplateType } from '../engine/FlowPaginator';
import type { StoryParagraph } from 'tok-story-editor';
import {
  ImportResult,
  BatchImportResult,
  BatchFileInput,
  createStoryParagraph,
  detectTextDirection,
  detectTextLanguage,
  importBatchDocumentsAsync,
} from '../engine/textImporter';
import { BatchQueuedFile, isSupportedImportFileName } from '../engine/batchFileOrder';
import { createQueuedFileFromPath, createQueuedFileFromWebFile } from './BatchImportModal';
import { readQueuedImportFile } from '../services/importFileReader';
import { OrnamentsPickerModal } from './OrnamentsPickerModal';

export type BookKindId = 'iyun' | 'shut' | 'perush' | 'kuntres' | 'gemara' | 'mikraot' | 'prose' | 'notes' | 'bulletin';

/** A starting design for a new book: an existing template plus a few settings on top of it. */
export interface BookKind {
  id: BookKindId;
  titleKey: string;
  descKey: string;
  template: TemplateType;
  columns: number;
  drawColumnRule?: boolean;
  /** Body type size and leading; omitted keeps the template default. */
  fontSizePt?: number;
  lineHeightPt?: number;
  margins?: { top: number; bottom: number; inside: number; outside: number };
  /** Drop cap on the first body paragraph of every section. */
  dropCap?: boolean;
  /** Headings set flush to the start side instead of centered. */
  headingsAtStart?: boolean;
}

export const BOOK_KINDS: BookKind[] = [
  { id: 'iyun', titleKey: 'wizKindIyun', descKey: 'wizKindIyunDesc', template: 'notes', columns: 1 },
  { id: 'shut', titleKey: 'wizKindShut', descKey: 'wizKindShutDesc', template: 'prose', columns: 1, dropCap: true, headingsAtStart: true },
  { id: 'perush', titleKey: 'wizKindPerush', descKey: 'wizKindPerushDesc', template: 'prose', columns: 2, drawColumnRule: true, fontSizePt: 12, lineHeightPt: 15.5 },
  {
    id: 'kuntres', titleKey: 'wizKindKuntres', descKey: 'wizKindKuntresDesc', template: 'prose', columns: 1, fontSizePt: 12.5, lineHeightPt: 16,
    margins: { top: 14, bottom: 16, inside: 16, outside: 12 }
  },
  { id: 'gemara', titleKey: 'templateGemara', descKey: 'templateGemaraDesc', template: 'gemara', columns: 1 },
  { id: 'mikraot', titleKey: 'templateMikraot', descKey: 'templateMikraotDesc', template: 'mikraot', columns: 2 },
  { id: 'prose', titleKey: 'templateProse', descKey: 'templateProseDesc', template: 'prose', columns: 1 },
  { id: 'notes', titleKey: 'templateNotes', descKey: 'templateNotesDesc', template: 'notes', columns: 1 },
  { id: 'bulletin', titleKey: 'templateBulletin', descKey: 'templateBulletinDesc', template: 'bulletin', columns: 2, drawColumnRule: true },
];

export interface BookPageSize {
  id: DocumentSettings['pageSize'];
  label: string;
  w: number;
  h: number;
}

export const BOOK_PAGE_SIZES: BookPageSize[] = [
  { id: '17x24', label: '17×24', w: 170, h: 240 },
  { id: '15x21', label: '15×21', w: 150, h: 210 },
  { id: '12x17', label: '12×17', w: 120, h: 170 },
  { id: 'A5', label: 'A5', w: 148, h: 210 },
  { id: 'B5', label: 'B5', w: 176, h: 250 },
  { id: 'A4', label: 'A4', w: 210, h: 297 },
];

const DEFAULT_MARGINS = { top: 18, bottom: 22, inside: 20, outside: 15 };
const DEFAULT_FONT_PT = 15;
const DEFAULT_LEADING_PT = 19;
const MIN_CUSTOM_MM = 60;

export interface NewBookRequest {
  title: string;
  author: string;
  kind: BookKind;
  pageSize: DocumentSettings['pageSize'];
  widthMm: number;
  heightMm: number;
  /** The book text; an empty book carries one empty paragraph. */
  result: ImportResult;
  /** The source file when the book comes from a single file on disk. */
  sourcePath?: string;
  /** Optional ornament selected from the library during book setup. */
  ornamentId?: string;
  ornamentAssetPath?: string;
}

export interface NewBookWizardCallbacks {
  onCreate: (request: NewBookRequest) => void;
  onCancel: () => void;
  onOpenExisting?: () => void;
}

export interface NewBookWizardOpenOptions {
  wordFirst?: boolean;
  files?: BatchQueuedFile[];
}

const isHeading = (p: StoryParagraph) => /^heading/.test(p.styleId || '');

/** Applies a book kind's paragraph-level look (type size, drop caps, heading alignment) in place. */
export function applyBookKindToParagraphs(paras: StoryParagraph[], kind: BookKind): void {
  let sectionStart = true;
  for (const p of paras) {
    if (isHeading(p)) {
      if (kind.headingsAtStart) p.patch = { ...(p.patch || {}), alignment: 'Right' };
      sectionStart = true;
      continue;
    }
    if (kind.fontSizePt) {
      p.patch = { ...(p.patch || {}), fontSizePt: kind.fontSizePt, lineHeightPt: kind.lineHeightPt ?? kind.fontSizePt * 1.27 };
    }
    const text = String(p.text || '').trim();
    if (!text || p.pageBreakBefore) {
      sectionStart = true;
      continue;
    }
    if (kind.dropCap && sectionStart) {
      p.patch = {
        ...(p.patch || {}),
        dropCap: { enabled: true, lines: 2, charactersCount: 1, wholeWord: false, fontWeight: 700, marginPt: 2.5 }
      };
    }
    sectionStart = false;
  }
}

/** Document settings for a new book of the given kind and size, layered over `base`. */
export function bookKindSettings(base: DocumentSettings, kind: BookKind, size: { id: DocumentSettings['pageSize']; w: number; h: number }, title: string, author: string): DocumentSettings {
  const m = kind.margins ?? DEFAULT_MARGINS;
  return {
    ...base,
    title,
    author: author || undefined,
    coverImage: undefined,
    coverSubtitle: undefined,
    coverBinding: 'auto',
    pageSize: size.id,
    pageWidthMm: size.w,
    pageHeightMm: size.h,
    marginTopMm: m.top,
    marginBottomMm: m.bottom,
    marginInsideMm: m.inside,
    marginOutsideMm: m.outside,
    columns: kind.columns,
    columnGapMm: base.columnGapMm || 5,
    drawColumnRule: !!kind.drawColumnRule,
    templateType: kind.template,
  };
}

/** Splits pasted text into paragraphs: one paragraph per non-empty line. */
export function pastedTextToImportResult(text: string, title: string): ImportResult {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const paragraphs = lines.length ? lines.map((l) => createStoryParagraph(l)) : [createStoryParagraph('')];
  const clean = lines.join('\n');
  return {
    title,
    paragraphs,
    format: 'txt',
    detectedLanguage: detectTextLanguage(clean),
    detectedDirection: detectTextDirection(clean),
    wordCount: (clean.match(/\S+/g) || []).length,
    paragraphCount: lines.length,
  };
}

/** Page outline drawn to scale (A4 height = 46px), for the size tiles. */
function sizeVis(w: number, h: number, custom = false): HTMLElement {
  const vis = el('span', custom ? 'tok-wiz-st-vis tok-wiz-st-custom' : 'tok-wiz-st-vis', { 'aria-hidden': 'true' });
  vis.style.width = `${Math.max(14, (w / 297) * 46)}px`;
  vis.style.height = `${Math.max(18, (h / 297) * 46)}px`;
  return vis;
}

function tipButton(text: string): HTMLElement {
  return el('span', 'tok-wiz-tip', { role: 'img', tabindex: 0, 'aria-label': text, title: text }, '?');
}

const fileBase = (name: string) => name.replace(/\.[^.]+$/, '');

export class NewBookWizardModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: NewBookWizardCallbacks;
  private visible = false;

  private kind: BookKind = BOOK_KINDS[0];
  private sizeId: DocumentSettings['pageSize'] = '17x24';
  private customW = 170;
  private customH = 240;
  private source: 'paste' | 'word' = 'paste';
  private text = '';
  private files: BatchQueuedFile[] = [];
  private imported: BatchImportResult | null = null;
  private reading = false;
  private readSeq = 0;

  private titleInput!: HTMLInputElement;
  private authorInput!: HTMLInputElement;
  private kindBox!: HTMLElement;
  private sizeBox!: HTMLElement;
  private customRow!: HTMLElement;
  private wInput!: HTMLInputElement;
  private hInput!: HTMLInputElement;
  private srcBox!: HTMLElement;
  private srcBody!: HTMLElement;
  private selectedOrnamentId = '';
  private selectedOrnamentAssetPath = '';
  private ornamentLabelEl!: HTMLElement;
  private preview!: HTMLElement;
  private caption!: HTMLElement;
  private createBtn!: HTMLButtonElement;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: NewBookWizardCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-wiz-overlay');
    this.modal = new ModalController(this.element, () => this.cancel());
    // The wizard opens over the start screen, whose own modal controller also listens on the document:
    // take Escape and Tab first so they act on the wizard only.
    document.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        this.cycleFocus(e.shiftKey);
      }
    }, true);

    this.element.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.element.classList.add('tok-wiz-drag');
    });
    this.element.addEventListener('dragleave', (e) => {
      if (!this.element.contains(e.relatedTarget as Node)) this.element.classList.remove('tok-wiz-drag');
    });
    this.element.addEventListener('drop', (e) => {
      this.element.classList.remove('tok-wiz-drag');
      const list = Array.from(e.dataTransfer?.files ?? []).filter((f) => isSupportedImportFileName(f.name) && !f.name.startsWith('~$'));
      e.preventDefault();
      e.stopPropagation();
      if (!list.length) return;
      this.source = 'word';
      void this.addFiles(list.map((f) => {
        const p = (f as File & { path?: string }).path;
        return p ? createQueuedFileFromPath(p) : createQueuedFileFromWebFile(f);
      }));
    });
  }

  private cycleFocus(back: boolean): void {
    const items = Array.from(this.element.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = back ? (idx <= 0 ? items.length - 1 : idx - 1) : (idx < 0 || idx === items.length - 1 ? 0 : idx + 1);
    items[next].focus();
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public show(options: NewBookWizardOpenOptions = {}): void {
    this.kind = BOOK_KINDS[0];
    this.sizeId = '17x24';
    this.customW = 170;
    this.customH = 240;
    this.text = '';
    this.files = [];
    this.imported = null;
    this.reading = false;
    this.source = options.wordFirst || options.files?.length ? 'word' : 'paste';
    this.element.dir = i18n.getDirection();
    this.build();
    this.visible = true;
    this.element.classList.add('tok-open');
    this.modal.opened();
    this.titleInput.focus();
    if (options.files?.length) void this.addFiles(options.files);
    this.refreshPreview(0);
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.readSeq++;
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private cancel(): void {
    this.hide();
    this.callbacks.onCancel();
  }

  private currentSize(): { id: DocumentSettings['pageSize']; w: number; h: number } {
    const preset = BOOK_PAGE_SIZES.find((s) => s.id === this.sizeId);
    if (preset) return { id: preset.id, w: preset.w, h: preset.h };
    return { id: 'Custom', w: Math.max(MIN_CUSTOM_MM, this.customW), h: Math.max(MIN_CUSTOM_MM, this.customH) };
  }

  // ---------------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------------

  private build(): void {
    this.element.innerHTML = '';
    const dialog = el('div', 'tok-dialog tok-wiz-modal');

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('wizTitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('wizClose'), () => this.cancel(), { size: 16 }));
    dialog.appendChild(head);

    this.titleInput = el('input', 'tok-input', { type: 'text', placeholder: t('wizBookTitle'), 'aria-label': t('wizBookTitle') }) as HTMLInputElement;
    this.authorInput = el('input', 'tok-input', { type: 'text', placeholder: t('wizAuthor'), 'aria-label': t('wizAuthor') }) as HTMLInputElement;
    for (const input of [this.titleInput, this.authorInput]) {
      input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        this.updateCreateState();
        this.refreshPreview();
      });
    }

    this.kindBox = el('div', 'tok-wiz-kinds', { role: 'group', 'aria-label': t('wizKind') });
    this.sizeBox = el('div', 'tok-wiz-sizes', { role: 'group', 'aria-label': t('wizPageSize') });
    this.wInput = el('input', 'tok-input tok-input-number', { type: 'number', min: MIN_CUSTOM_MM, value: this.customW, 'aria-label': t('wizWidthMm') }) as HTMLInputElement;
    this.hInput = el('input', 'tok-input tok-input-number', { type: 'number', min: MIN_CUSTOM_MM, value: this.customH, 'aria-label': t('wizHeightMm') }) as HTMLInputElement;
    for (const input of [this.wInput, this.hInput]) {
      input.addEventListener('input', () => {
        this.customW = Number(this.wInput.value) || 0;
        this.customH = Number(this.hInput.value) || 0;
        this.drawSizes();
        this.refreshPreview();
      });
    }
    this.customRow = el('div', 'tok-wiz-custom');
    const lbl = (key: string, input: HTMLElement) => {
      const l = el('label', 'tok-wiz-inline');
      l.appendChild(el('span', undefined, undefined, t(key)));
      l.appendChild(input);
      return l;
    };
    this.customRow.appendChild(lbl('wizWidth', this.wInput));
    this.customRow.appendChild(el('span', 'tok-wiz-muted', undefined, '×'));
    this.customRow.appendChild(lbl('wizHeight', this.hInput));
    this.customRow.appendChild(el('span', 'tok-wiz-muted', undefined, t('unitMm')));

    this.srcBox = el('div', 'tok-wiz-srcs', { role: 'group', 'aria-label': t('wizSource') });
    this.srcBody = el('div', 'tok-wiz-src-body');

    const form = el('div', 'tok-wiz-form');
    const two = el('div', 'tok-wiz-two');
    const field = (key: string, input: HTMLElement) => {
      const f = el('label', 'tok-field');
      f.appendChild(el('span', 'tok-field-label', undefined, t(key)));
      f.appendChild(input);
      return f;
    };
    two.appendChild(field('wizBookTitle', this.titleInput));
    two.appendChild(field('wizAuthor', this.authorInput));
    form.appendChild(two);

    const section = (labelEl: HTMLElement, ...kids: HTMLElement[]) => {
      const s = el('section', 'tok-wiz-sec');
      s.appendChild(labelEl);
      for (const k of kids) s.appendChild(k);
      return s;
    };
    const kindLabel = el('div', 'tok-wiz-lbl');
    kindLabel.appendChild(el('span', undefined, undefined, t('wizKind')));
    kindLabel.appendChild(tipButton(t('wizKindTip')));
    form.appendChild(section(kindLabel, this.kindBox));
    form.appendChild(section(el('div', 'tok-wiz-lbl', undefined, t('wizPageSize')), this.sizeBox, this.customRow));
    const ornamentRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });
    this.ornamentLabelEl = el('span', 'tok-wiz-muted', { style: 'font-size:12px;' }, i18n.getLanguage() === 'he' ? 'ללא עיטור' : 'None');
    const ornBtn = button(i18n.getLanguage() === 'he' ? 'בחר עיטור מספריית העיטורים' : 'Choose from ornament library', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => {
        const pickerModal = new OrnamentsPickerModal((ornId, assetPath) => {
          this.selectedOrnamentId = ornId;
          this.selectedOrnamentAssetPath = assetPath || '';
          this.ornamentLabelEl.textContent = ornId || (i18n.getLanguage() === 'he' ? 'ללא עיטור' : 'None');
          pickerModal.element.remove();
        });
        document.body.appendChild(pickerModal.element);
        void pickerModal.show();
      }
    });
    const clearOrnBtn = button(i18n.getLanguage() === 'he' ? 'נקה' : 'Clear', {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        this.selectedOrnamentId = '';
        this.selectedOrnamentAssetPath = '';
        this.ornamentLabelEl.textContent = i18n.getLanguage() === 'he' ? 'ללא עיטור' : 'None';
      }
    });
    ornamentRow.append(ornBtn, clearOrnBtn, this.ornamentLabelEl);
    form.appendChild(section(el('div', 'tok-wiz-lbl', undefined, i18n.getLanguage() === 'he' ? 'עיטור לספר קודש' : 'Sacred Book Ornament'), ornamentRow));
    form.appendChild(section(el('div', 'tok-wiz-lbl', undefined, t('wizSource')), this.srcBox, this.srcBody));

    const side = el('aside', 'tok-wiz-side', { 'aria-label': t('wizPreview') });
    this.preview = el('div', 'tok-wiz-preview', { 'aria-hidden': 'true' });
    this.caption = el('div', 'tok-wiz-cap');
    side.appendChild(this.preview);
    side.appendChild(this.caption);

    const body = el('div', 'tok-dialog-body tok-wiz-body');
    const grid = el('div', 'tok-wiz-grid');
    grid.appendChild(form);
    grid.appendChild(side);
    body.appendChild(grid);
    dialog.appendChild(body);

    const foot = el('div', 'tok-dialog-foot');
    if (this.callbacks.onOpenExisting) {
      foot.appendChild(button(t('wizOpenExisting'), {
        className: 'tok-btn tok-btn-ghost',
        icon: 'folder',
        iconSize: 15,
        onClick: () => {
          this.hide();
          this.callbacks.onOpenExisting?.();
        }
      }));
    }
    foot.appendChild(el('span', 'tok-wiz-muted tok-grow', undefined, t('wizFootHint')));
    foot.appendChild(button(t('wizEmptyBook'), {
      className: 'tok-btn',
      attrs: { title: t('wizEmptyBookTip') },
      onClick: () => void this.create(true)
    }));
    this.createBtn = button(t('wizCreate'), { className: 'tok-btn tok-btn-primary', onClick: () => void this.create(false) });
    foot.appendChild(this.createBtn);
    dialog.appendChild(foot);

    this.element.appendChild(dialog);
    this.drawKinds();
    this.drawSizes();
    this.drawSources();
    this.updateCreateState();
  }

  private drawKinds(): void {
    this.kindBox.replaceChildren(...BOOK_KINDS.map((k) => {
      const on = k.id === this.kind.id;
      const b = el('button', on ? 'tok-wiz-opt tok-on' : 'tok-wiz-opt', { type: 'button', 'aria-pressed': String(on) });
      b.appendChild(el('span', 'tok-wiz-opt-title', undefined, t(k.titleKey)));
      b.appendChild(el('span', 'tok-wiz-opt-desc', undefined, t(k.descKey)));
      b.addEventListener('click', () => {
        this.kind = k;
        this.drawKinds();
        this.drawCaption();
        this.refreshPreview();
      });
      return b;
    }));
  }

  private drawSizes(): void {
    const tile = (id: DocumentSettings['pageSize'], label: string, vis: HTMLElement, tip: string) => {
      const on = id === this.sizeId;
      const b = el('button', on ? 'tok-wiz-size tok-on' : 'tok-wiz-size', { type: 'button', 'aria-pressed': String(on), title: tip });
      const box = el('span', 'tok-wiz-st-box');
      box.appendChild(vis);
      b.appendChild(box);
      b.appendChild(el('span', 'tok-wiz-st-name', { dir: id === 'Custom' ? undefined : 'ltr' }, label));
      b.addEventListener('click', () => {
        this.sizeId = id;
        this.drawSizes();
        this.refreshPreview();
        if (id === 'Custom') this.wInput.focus();
      });
      return b;
    };
    this.sizeBox.replaceChildren(
      ...BOOK_PAGE_SIZES.map((s) => tile(s.id, s.label, sizeVis(s.w, s.h), tf('wizSizeTip', { w: s.w, h: s.h }))),
      tile('Custom', t('wizSizeCustom'), sizeVis(this.customW || 170, this.customH || 240, true), t('wizSizeCustomTip'))
    );
    this.customRow.hidden = this.sizeId !== 'Custom';
    this.drawCaption();
  }

  private drawCaption(): void {
    const s = this.currentSize();
    const cm = `${Math.round(s.w) / 10}×${Math.round(s.h) / 10}`;
    this.caption.replaceChildren(
      el('span', 'tok-wiz-cap-size', { dir: 'auto' }, tf('wizCaptionCm', { size: cm })),
      el('span', 'tok-wiz-muted', undefined, ' · ' + t(this.kind.titleKey))
    );
  }

  private drawSources(): void {
    const opt = (id: 'paste' | 'word', titleKey: string, descKey: string) => {
      const on = this.source === id;
      const b = el('button', on ? 'tok-wiz-opt tok-wiz-src tok-on' : 'tok-wiz-opt tok-wiz-src', { type: 'button', 'aria-pressed': String(on) });
      b.appendChild(el('span', 'tok-wiz-radio', { 'aria-hidden': 'true' }));
      const txt = el('span', 'tok-wiz-src-txt');
      txt.appendChild(el('span', 'tok-wiz-opt-title', undefined, t(titleKey)));
      txt.appendChild(el('span', 'tok-wiz-opt-desc', undefined, t(descKey)));
      b.appendChild(txt);
      b.addEventListener('click', () => {
        if (this.source === id) return;
        this.source = id;
        this.drawSources();
        this.updateCreateState();
        this.refreshPreview();
      });
      return b;
    };
    this.srcBox.replaceChildren(
      opt('paste', 'wizSrcPaste', 'wizSrcPasteDesc'),
      opt('word', 'wizSrcWord', 'wizSrcWordDesc')
    );
    this.drawSourceBody();
  }

  private drawSourceBody(): void {
    this.srcBody.replaceChildren();
    if (this.source === 'paste') {
      const ta = el('textarea', 'tok-input tok-wiz-area', { placeholder: t('wizPastePlaceholder'), 'aria-label': t('wizPasteLabel'), dir: 'auto' }) as HTMLTextAreaElement;
      ta.value = this.text;
      ta.addEventListener('input', () => {
        this.text = ta.value;
        this.refreshPreview();
      });
      // Rich paste (Word, web pages) can carry tabs, non-breaking spaces and stray line separators.
      ta.addEventListener('paste', (e) => {
        const raw = e.clipboardData?.getData('text/plain');
        if (raw === undefined) return;
        const clean = raw
          .replace(/\r\n?/g, '\n')
          .replace(/[\u2028\u2029]/g, '\n')
          .replace(/[\u00A0\t]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n');
        if (clean === raw) return;
        e.preventDefault();
        ta.setRangeText(clean, ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
      });
      this.srcBody.appendChild(ta);
      return;
    }

    if (!this.files.length) {
      const zone = el('div', 'tok-wiz-drop');
      zone.appendChild(button(t('wizPickWord'), { className: 'tok-btn tok-btn-primary', icon: 'file', onClick: () => void this.pickFiles() }));
      zone.appendChild(el('span', 'tok-wiz-muted', undefined, t('wizWordDropHint')));
      this.srcBody.appendChild(zone);
      return;
    }

    const filesHead = el('div', 'tok-wiz-files-head');
    filesHead.appendChild(el('span', 'tok-wiz-muted', undefined,
      this.files.length > 1 ? tf('wizFilesOrdered', { n: this.files.length }) : t('wizFilesAddHint')));
    filesHead.appendChild(button(t('wizAddFiles'), { className: 'tok-btn tok-btn-sm', icon: 'plus', iconSize: 14, onClick: () => void this.pickFiles() }));
    this.srcBody.appendChild(filesHead);

    const list = el('ol', 'tok-wiz-box tok-wiz-files');
    this.files.forEach((f, i) => {
      const row = el('li', 'tok-wiz-file');
      row.appendChild(el('span', 'tok-wiz-muted', undefined, `${i + 1}.`));
      row.appendChild(el('span', 'tok-wiz-ellipsis', { title: f.filePath || f.fileName }, f.fileName));
      const move = (d: number) => {
        const j = i + d;
        [this.files[i], this.files[j]] = [this.files[j], this.files[i]];
        void this.readFiles();
      };
      row.appendChild(iconButton('chevronUp', tf('wizMoveUp', { name: f.fileName }), () => move(-1), { size: 14, attrs: { disabled: i === 0 } }));
      row.appendChild(iconButton('chevronDown', tf('wizMoveDown', { name: f.fileName }), () => move(1), { size: 14, attrs: { disabled: i === this.files.length - 1 } }));
      row.appendChild(iconButton('close', tf('wizRemoveFile', { name: f.fileName }), () => {
        this.files.splice(i, 1);
        void this.readFiles();
      }, { size: 14 }));
      list.appendChild(row);
    });
    this.srcBody.appendChild(list);

    if (this.reading) {
      this.srcBody.appendChild(el('div', 'tok-wiz-muted', { role: 'status' }, t('wizReading')));
      return;
    }
    const r = this.imported;
    if (!r) return;
    this.srcBody.appendChild(el('div', 'tok-wiz-muted', undefined,
      tf('wizSummary', { words: r.wordCount.toLocaleString(i18n.getLanguage()), paras: r.paragraphs.length.toLocaleString(i18n.getLanguage()) })));

    const report = el('div', 'tok-wiz-box tok-wiz-report');
    report.appendChild(el('div', 'tok-wiz-report-title', undefined, t('wizKept')));
    const line = (text: string, kind: 'ok' | 'warn' = 'ok') => {
      const d = el('div', `tok-wiz-rep tok-wiz-rep-${kind}`);
      d.appendChild(el('span', 'tok-wiz-dot', { 'aria-hidden': 'true' }));
      d.appendChild(el('span', undefined, undefined, text));
      report.appendChild(d);
    };
    const headings = r.paragraphs.filter(isHeading).length;
    const formatted = r.paragraphs.reduce((n, p) => n + (p.spans?.length || 0), 0);
    line(tf('wizKeptParagraphs', { n: r.paragraphs.length - headings }));
    if (headings) line(tf('wizKeptHeadings', { n: headings }));
    if (r.footnotes?.length) line(tf('wizKeptFootnotes', { n: r.footnotes.length }));
    if (formatted) line(tf('wizKeptFormatting', { n: formatted }));
    if (r.tables?.length) line(tf('wizKeptTables', { n: r.tables.length }));
    if (r.links?.length) line(tf('wizKeptLinks', { n: r.links.length }));
    if (r.referencedFonts?.length) line(tf('wizKeptFonts', { list: r.referencedFonts.join(', ') }));
    for (const err of r.errors || []) line(tf('wizFileFailed', { name: err.fileName }), 'warn');
    this.srcBody.appendChild(report);
  }

  // ---------------------------------------------------------------------------
  // Word files
  // ---------------------------------------------------------------------------

  private async pickFiles(): Promise<void> {
    const host = getHostBridge();
    const filters = [{ name: 'Word / Text', extensions: ['docx', 'md', 'txt'] }];
    let paths: string[] = [];
    if (host.has('showImportManyDialog') && host.showImportManyDialog) {
      paths = (await host.showImportManyDialog({ filters })) || [];
    } else if (host.has('showImportDialog')) {
      const one = await host.showImportDialog({ filters });
      if (one) paths = [one];
    } else if (typeof document !== 'undefined') {
      const input = el('input', undefined, { type: 'file', multiple: true, accept: '.docx,.md,.txt' }) as HTMLInputElement;
      input.style.display = 'none';
      input.addEventListener('change', () => {
        const picked = Array.from(input.files ?? []).map((f) => createQueuedFileFromWebFile(f));
        input.remove();
        if (picked.length) void this.addFiles(picked);
      });
      document.body.appendChild(input);
      input.click();
      return;
    }
    if (paths.length) await this.addFiles(paths.map((p) => createQueuedFileFromPath(p)));
  }

  private async addFiles(items: BatchQueuedFile[]): Promise<void> {
    const known = new Set(this.files.map((f) => f.filePath || f.fileName));
    for (const it of items) {
      const key = it.filePath || it.fileName;
      if (!known.has(key)) {
        this.files.push(it);
        known.add(key);
      }
    }
    if (!this.titleInput.value.trim() && this.files.length) {
      this.titleInput.value = fileBase(this.files[0].fileName);
    }
    if (this.source !== 'word') {
      this.source = 'word';
      this.drawSources();
    }
    await this.readFiles();
  }

  /** Reads and imports the chosen files in order; a later call supersedes an earlier one. */
  private async readFiles(): Promise<void> {
    const seq = ++this.readSeq;
    if (!this.files.length) {
      this.imported = null;
      this.reading = false;
      this.drawSourceBody();
      this.updateCreateState();
      this.refreshPreview();
      return;
    }
    this.reading = true;
    this.drawSourceBody();
    this.updateCreateState();
    const inputs: BatchFileInput[] = [];
    const readErrors: string[] = [];
    for (const f of this.files) {
      try {
        inputs.push(await readQueuedImportFile(f));
      } catch {
        readErrors.push(f.fileName);
      }
      if (seq !== this.readSeq) return;
    }
    let result: BatchImportResult | null = null;
    if (inputs.length) {
      try {
        result = await importBatchDocumentsAsync(inputs, {
          mode: 'stitch_continuous',
          continueOnError: true,
          title: this.titleInput.value.trim() || fileBase(this.files[0].fileName),
        });
      } catch {
        result = null;
      }
    }
    if (seq !== this.readSeq) return;
    if (result && readErrors.length) {
      result.errors = [...(result.errors || []), ...readErrors.map((name, index) => ({ fileName: name, index, error: 'read' }))];
    }
    this.imported = result;
    this.reading = false;
    this.drawSourceBody();
    this.updateCreateState();
    this.refreshPreview();
  }

  // ---------------------------------------------------------------------------
  // Preview: a title page and the first text page, to scale
  // ---------------------------------------------------------------------------

  private refreshPreview(delay = 250): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      this.drawPreview();
    }, delay);
  }

  private previewParagraphs(): { paras: StoryParagraph[]; notes: StoryParagraph[] } {
    if (this.source === 'word' && this.imported) {
      return { paras: this.imported.paragraphs.slice(0, 60), notes: (this.imported.footnotes || []).slice(0, 4) };
    }
    const text = this.source === 'paste' && this.text.trim() ? this.text : t('wizSample');
    return { paras: pastedTextToImportResult(text.slice(0, 6000), '').paragraphs, notes: [] };
  }

  private drawPreview(): void {
    if (!this.visible) return;
    const size = this.currentSize();
    const m = this.kind.margins ?? DEFAULT_MARGINS;
    const pageW = Math.min(150, (220 * size.w) / size.h);
    const scale = pageW / size.w; // px per mm
    const ptPx = (pt: number) => (pt * 25.4 * scale) / 72;
    const pct = (mm: number, of: number) => `${(mm / of) * 100}%`;

    const page = (inside: 'left' | 'right') => {
      const p = el('div', 'tok-wiz-page');
      p.style.width = `${pageW}px`;
      p.style.aspectRatio = `${size.w} / ${size.h}`;
      const box = el('div', 'tok-wiz-page-box');
      box.style.top = pct(m.top, size.h);
      box.style.bottom = pct(m.bottom, size.h);
      box.style.left = pct(inside === 'left' ? m.inside : m.outside, size.w);
      box.style.right = pct(inside === 'right' ? m.inside : m.outside, size.w);
      p.appendChild(box);
      return { p, box };
    };

    // RTL spread: title page on the right (spine on its left), first text page on the left.
    const titlePage = page('left');
    titlePage.box.classList.add('tok-wiz-title-page');
    const title = this.titleInput.value.trim() || t('wizDefaultTitle');
    const tEl = el('div', 'tok-wiz-pv-title', { dir: 'auto' }, title);
    tEl.style.fontSize = `${Math.max(7, ptPx(26))}px`;
    titlePage.box.appendChild(tEl);
    const author = this.authorInput.value.trim();
    if (author) {
      const aEl = el('div', 'tok-wiz-pv-author', { dir: 'auto' }, author);
      aEl.style.fontSize = `${Math.max(5, ptPx(14))}px`;
      titlePage.box.appendChild(aEl);
    }

    const textPage = page('right');
    const fontPt = this.kind.fontSizePt ?? DEFAULT_FONT_PT;
    const leadPt = this.kind.lineHeightPt ?? DEFAULT_LEADING_PT;
    const { paras, notes } = this.previewParagraphs();
    const flow = el('div', 'tok-wiz-pv-flow');
    flow.style.fontSize = `${ptPx(fontPt)}px`;
    flow.style.lineHeight = `${ptPx(leadPt)}px`;
    if (this.kind.columns > 1) {
      flow.style.columnCount = String(this.kind.columns);
      flow.style.columnGap = `${5 * scale}px`;
      if (this.kind.drawColumnRule) flow.style.columnRule = '0.5px solid var(--tok-ink-rule)';
    }
    let sectionStart = true;
    for (const para of paras) {
      const heading = isHeading(para);
      const node = el('p', heading ? 'tok-wiz-pv-h' : 'tok-wiz-pv-p', { dir: 'auto' }, para.text || '\u00A0');
      if (heading && this.kind.headingsAtStart) node.classList.add('tok-wiz-pv-h-start');
      if (!heading && this.kind.dropCap && sectionStart && para.text.trim()) node.classList.add('tok-wiz-pv-dropcap');
      sectionStart = heading || !para.text.trim();
      flow.appendChild(node);
    }
    textPage.box.appendChild(flow);
    if (notes.length) {
      const band = el('div', 'tok-wiz-pv-notes');
      band.style.fontSize = `${ptPx(fontPt * 0.72)}px`;
      band.style.lineHeight = `${ptPx(leadPt * 0.72)}px`;
      for (const n of notes) band.appendChild(el('p', undefined, { dir: 'auto' }, n.text));
      textPage.box.appendChild(band);
    }

    this.preview.replaceChildren(titlePage.p, textPage.p);
  }

  // ---------------------------------------------------------------------------
  // Create
  // ---------------------------------------------------------------------------

  private canCreate(): boolean {
    if (!this.titleInput?.value.trim()) return false;
    if (this.source === 'word' && (this.reading || !this.files.length || !this.imported?.paragraphs.length)) {
      return false;
    }
    return true;
  }

  private updateCreateState(): void {
    if (!this.createBtn) return;
    this.createBtn.disabled = !this.canCreate();
  }

  private async create(empty: boolean): Promise<void> {
    const title = this.titleInput.value.trim();
    if (!title) {
      this.titleInput.setAttribute('aria-invalid', 'true');
      this.titleInput.setAttribute('title', t('wizTitleRequired'));
      this.titleInput.focus();
      return;
    }
    if (!empty && this.source === 'word' && this.reading) return;

    let result: ImportResult;
    let sourcePath: string | undefined;
    if (!empty && this.source === 'word' && this.imported && this.imported.paragraphs.length) {
      result = { ...this.imported, title };
      if (this.files.length === 1) sourcePath = this.files[0].filePath;
    } else if (!empty && this.source === 'paste') {
      result = pastedTextToImportResult(this.text, title);
    } else {
      result = pastedTextToImportResult('', title);
    }

    const size = this.currentSize();
    const request: NewBookRequest = {
      title,
      author: this.authorInput.value.trim(),
      kind: this.kind,
      pageSize: size.id,
      widthMm: size.w,
      heightMm: size.h,
      result,
      sourcePath,
      ...(this.selectedOrnamentId ? { ornamentId: this.selectedOrnamentId } : {}),
      ...(this.selectedOrnamentAssetPath ? { ornamentAssetPath: this.selectedOrnamentAssetPath } : {}),
    };
    this.hide();
    this.callbacks.onCreate(request);
  }
}

