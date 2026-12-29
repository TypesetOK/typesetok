import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton, switchRow } from '../ui';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { mergeProofNotes, parseProofNotes, type EditorComment, type EditorCommentMap } from '../utils/proofNotes.js';

export interface ProofReviewCallbacks {
  /** False when no layout engine is available (web preview): the proof file needs typeset pages. */
  canExport: () => boolean;
  exportProof: () => Promise<void>;
  getDocumentId: () => string;
  getComments: () => EditorCommentMap;
  setComments: (comments: EditorCommentMap) => void;
  /** Paragraph id to text, in reading order. */
  getParagraphs: () => Map<string, string>;
  goTo: (paragraphId: string) => void;
  onNotify: (message: string, isError?: boolean) => void;
}

/** Sends the book out as one HTML file, merges the notes that come back and works through them. */
export class ProofReviewModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private busy = false;
  private showResolved = false;
  private status: string[] = [];

  constructor(private readonly callbacks: ProofReviewCallbacks) {
    this.element = el('div', 'tok-overlay tok-proof-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      if (this.visible) this.render();
    });
  }

  public show(): void {
    this.visible = true;
    this.status = [];
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private async export(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await this.callbacks.exportProof();
      this.callbacks.onNotify(t('proofExported'));
    } catch (err) {
      console.error('[PROOF] Export failed:', err);
      this.callbacks.onNotify(tf('proofError', { error: friendlyErrorText(err) }), true);
    } finally {
      this.busy = false;
      if (this.visible) this.render();
    }
  }

  private async import(files: File[]): Promise<void> {
    const documentId = this.callbacks.getDocumentId();
    const paragraphs = this.callbacks.getParagraphs();
    let comments = this.callbacks.getComments();
    let changed = 0;
    this.status = [];
    for (const file of files) {
      let parsed: ReturnType<typeof parseProofNotes> = null;
      try {
        parsed = parseProofNotes(await file.text());
      } catch (err) {
        console.error('[PROOF] Could not read notes file:', err);
      }
      if (!parsed) {
        this.status.push(tf('proofBadFile', { file: file.name }));
        continue;
      }
      if (parsed.documentId !== documentId) {
        this.status.push(tf('proofOtherDocument', { file: file.name }));
        continue;
      }
      const result = mergeProofNotes(comments, parsed, paragraphs);
      comments = result.comments;
      changed += result.added + result.updated;
      this.status.push(tf('proofImported', { name: parsed.reviewer || file.name, added: result.added, updated: result.updated }));
      for (const note of result.unplaced) {
        this.status.push(tf('proofUnplaced', { text: note.quote ? `${note.quote}: ${note.text}` : note.text }));
      }
    }
    if (changed) this.callbacks.setComments(comments);
    if (this.visible) this.render();
  }

  private update(paragraphId: string, comment: EditorComment, next: EditorComment | null): void {
    const comments = this.callbacks.getComments();
    const list = (comments[paragraphId] ?? []).flatMap((c) => (c.id !== comment.id ? [c] : next ? [next] : []));
    this.callbacks.setComments({ ...comments, [paragraphId]: list });
    this.render();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog', { style: 'width:720px' });
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('proofTitle')),
      el('p', undefined, undefined, t('proofSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const picker = el('input', undefined, { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files ?? []);
      picker.value = '';
      if (files.length) void this.import(files);
    });
    const exportBtn = button(t('proofExport'), { className: 'tok-btn tok-btn-primary', attrs: { 'data-focus-key': 'export' }, onClick: () => void this.export() });
    exportBtn.disabled = this.busy || !this.callbacks.canExport();
    const actions = el('div', 'tok-cover-row');
    actions.append(exportBtn, button(t('proofImport'), { attrs: { 'data-focus-key': 'import' }, onClick: () => picker.click() }), picker);

    const body = el('div', 'tok-tool-body');
    body.appendChild(actions);
    if (!this.callbacks.canExport()) body.appendChild(el('p', 'tok-cover-hint', undefined, t('proofNeedsEngine')));
    if (this.status.length) {
      const status = el('div', 'tok-sheets-advice', { role: 'status' });
      status.append(...this.status.map((s) => el('p', undefined, undefined, s)));
      body.appendChild(status);
    }

    const comments = this.callbacks.getComments();
    const rows: { paragraphId: string; quote: string; comment: EditorComment }[] = [];
    let resolved = 0;
    for (const [paragraphId, text] of this.callbacks.getParagraphs()) {
      for (const comment of comments[paragraphId] ?? []) {
        if (comment.resolved) resolved++;
        if (comment.resolved && !this.showResolved) continue;
        rows.push({ paragraphId, comment, quote: [...text].slice(comment.anchor_start, comment.anchor_end).join('').slice(0, 160) });
      }
    }
    if (resolved) {
      body.appendChild(switchRow(tf('proofShowResolved', { n: resolved }), this.showResolved, (v) => {
        this.showResolved = v;
        this.render();
      }, { focusKey: 'resolved' }));
    }
    const list = el('ul', 'tok-proof-list', { 'data-scroll-key': 'notes' });
    for (const { paragraphId, quote, comment } of rows) {
      const item = el('li', comment.resolved ? 'tok-proof-note tok-resolved' : 'tok-proof-note');
      const row = el('div', 'tok-cover-row');
      row.append(
        el('strong', undefined, { dir: 'auto' }, comment.author || t('proofAnonymous')),
        el('span', 'tok-grow'),
        button(t('proofGoTo'), {
          attrs: { 'data-focus-key': `go-${comment.id}` },
          onClick: () => {
            this.hide();
            this.callbacks.goTo(paragraphId);
          }
        }),
        button(t(comment.resolved ? 'proofReopen' : 'proofResolve'), {
          attrs: { 'data-focus-key': `done-${comment.id}` },
          onClick: () => this.update(paragraphId, comment, { ...comment, resolved: !comment.resolved })
        }),
        iconButton('trash', t('proofDelete'), () => this.update(paragraphId, comment, null))
      );
      item.append(row, el('q', undefined, { dir: 'auto' }, quote), el('p', undefined, { dir: 'auto' }, comment.text));
      list.appendChild(item);
    }
    body.appendChild(rows.length ? list : el('p', 'tok-cover-hint', undefined, t(resolved ? 'proofAllResolved' : 'proofEmpty')));

    dialog.append(head, body);
    this.element.replaceChildren(dialog);
    this.modal.afterRender(focusKey);
  }
}
