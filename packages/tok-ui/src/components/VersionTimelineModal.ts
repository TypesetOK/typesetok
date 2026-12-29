import { ModalController } from './ModalController';
import { confirmDialog } from './ConfirmDialog';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton } from '../ui';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { diffParagraphs, snapshotParagraphs, type ParagraphChange } from '../utils/storyDiff.js';
import type { NewVersionPoint, VersionPoint, VersionTimelineStore } from '../services/versionTimelineStore.js';

export interface VersionTimelineCallbacks {
  store: VersionTimelineStore;
  getDocumentId: () => string;
  /** The open document as a point, without a name. */
  capture: () => Omit<NewVersionPoint, 'name' | 'automatic'>;
  restore: (point: VersionPoint) => Promise<void>;
  onNotify: (message: string, isError?: boolean) => void;
}

const MAX_CHANGES_SHOWN = 100;

/** Restore points of the open document: name, compare with the current text, restore, delete. */
export class VersionTimelineModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private busy = false;
  private points: VersionPoint[] = [];
  private comparing: { id: string; changes: ParagraphChange[] } | null = null;
  private list!: HTMLElement;
  private nameInput!: HTMLInputElement;

  constructor(private readonly callbacks: VersionTimelineCallbacks) {
    this.element = el('div', 'tok-overlay tok-timeline-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      if (this.visible) this.mount();
    });
  }

  public show(): void {
    this.visible = true;
    this.comparing = null;
    this.points = [];
    this.mount();
    this.element.classList.add('tok-open');
    this.modal.opened();
    void this.run(async () => {});
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  /** Runs one store operation at a time, then reloads the list. */
  private async run(operation: () => Promise<void>): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      await operation();
      this.points = await this.callbacks.store.list(this.callbacks.getDocumentId());
      return true;
    } catch (err) {
      console.error('[TIMELINE] Operation failed:', err);
      this.callbacks.onNotify(tf('timelineError', { error: friendlyErrorText(err) }), true);
      return false;
    } finally {
      this.busy = false;
      if (this.visible) this.syncList();
    }
  }

  private async savePoint(): Promise<void> {
    const name = this.nameInput.value.trim() || t('timelineUnnamed');
    const ok = await this.run(async () => {
      await this.callbacks.store.add({ ...this.callbacks.capture(), name, automatic: false });
    });
    if (ok) this.nameInput.value = '';
  }

  private async restore(point: VersionPoint): Promise<void> {
    const accepted = await confirmDialog({
      title: t('timelineRestoreTitle'),
      message: tf('timelineRestoreMessage', { name: point.name }),
      confirmLabel: t('timelineRestore'),
      cancelLabel: t('cancel')
    });
    if (!accepted) return;
    const ok = await this.run(async () => {
      // The current state is kept first, so a restore can itself be undone.
      await this.callbacks.store.add({ ...this.callbacks.capture(), name: t('timelineBeforeRestore'), automatic: true });
      await this.callbacks.restore(point);
    });
    if (!ok) return;
    this.hide();
    this.callbacks.onNotify(tf('timelineRestored', { name: point.name }));
  }

  private async remove(point: VersionPoint): Promise<void> {
    const accepted = await confirmDialog({
      title: t('timelineDeleteTitle'),
      message: tf('timelineDeleteMessage', { name: point.name }),
      confirmLabel: t('timelineDelete'),
      cancelLabel: t('cancel')
    });
    if (accepted) await this.run(() => this.callbacks.store.remove(point.id));
  }

  private toggleCompare(point: VersionPoint): void {
    if (this.comparing?.id === point.id) {
      this.comparing = null;
    } else {
      const current = JSON.parse(this.callbacks.capture().documentJson);
      this.comparing = {
        id: point.id,
        changes: diffParagraphs(snapshotParagraphs(JSON.parse(point.documentJson)), snapshotParagraphs(current))
      };
    }
    this.syncList();
  }

  private mount(): void {
    const focusKey = this.modal.captureFocus();
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog', { style: 'width:680px' });
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('timelineTitle')),
      el('p', undefined, undefined, t('timelineSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const form = el('form', 'tok-timeline-form');
    this.nameInput = el('input', 'tok-input', {
      type: 'text', maxlength: 80, dir: 'auto', placeholder: t('timelineNamePlaceholder'), 'aria-label': t('timelineNamePlaceholder'), 'data-focus-key': 'name'
    });
    const save = button(t('timelineSave'), { className: 'tok-btn tok-btn-primary', icon: 'plus', attrs: { type: 'submit' } });
    form.append(this.nameInput, save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.savePoint();
    });

    this.list = el('ol', 'tok-timeline-list', { 'data-scroll-key': 'list' });
    const body = el('div', 'tok-tool-body');
    body.append(form, this.list);
    dialog.append(head, body);
    this.element.replaceChildren(dialog);
    this.syncList();
    this.modal.afterRender(focusKey);
  }

  private syncList(): void {
    const focusKey = this.modal.captureFocus();
    const locale = i18n.getLanguage() === 'he' ? 'he-IL' : 'en-GB';
    const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    if (this.points.length === 0) {
      this.list.replaceChildren(el('li', 'tok-timeline-empty', undefined, t(this.busy ? 'timelineLoading' : 'timelineEmpty')));
    } else {
      this.list.replaceChildren(...this.points.map((point) => this.pointRow(point, format)));
    }
    this.modal.afterRender(focusKey);
  }

  private pointRow(point: VersionPoint, format: Intl.DateTimeFormat): HTMLElement {
    const row = el('li', `tok-timeline-point${point.automatic ? ' is-auto' : ''}`);
    const text = el('div', 'tok-timeline-text');
    text.append(
      el('strong', undefined, { dir: 'auto' }, point.name),
      el('span', undefined, undefined, tf('timelineMeta', {
        date: format.format(point.createdAt), pages: point.pageCount, words: point.wordCount.toLocaleString()
      }))
    );
    const comparing = this.comparing?.id === point.id;
    const actions = el('div', 'tok-timeline-actions');
    actions.append(
      button(t('timelineCompare'), { attrs: { 'aria-expanded': String(comparing), 'data-focus-key': `compare-${point.id}` }, onClick: () => this.toggleCompare(point) }),
      button(t('timelineRestore'), { attrs: { 'data-focus-key': `restore-${point.id}` }, onClick: () => void this.restore(point) }),
      iconButton('trash', t('timelineDelete'), () => void this.remove(point), { size: 15 })
    );
    row.append(text, actions);
    if (comparing) row.appendChild(this.changesView(this.comparing!.changes));
    return row;
  }

  private changesView(changes: ParagraphChange[]): HTMLElement {
    const box = el('div', 'tok-timeline-diff');
    box.appendChild(el('p', undefined, undefined, changes.length === 0 ? t('timelineNoChanges') : tf('timelineChanges', { n: changes.length })));
    for (const change of changes.slice(0, MAX_CHANGES_SHOWN)) {
      const item = el('div', 'tok-timeline-change');
      if (change.before !== undefined) item.appendChild(el('del', undefined, { dir: 'auto' }, change.before));
      if (change.after !== undefined) item.appendChild(el('ins', undefined, { dir: 'auto' }, change.after));
      box.appendChild(item);
    }
    if (changes.length > MAX_CHANGES_SHOWN) box.appendChild(el('p', undefined, undefined, tf('timelineMoreChanges', { n: changes.length - MAX_CHANGES_SHOWN })));
    return box;
  }
}
