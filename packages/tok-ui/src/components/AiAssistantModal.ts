import { t, tf, i18n } from '../i18n';
import { el, icon, iconButton, button, group, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type {
  AiConfigView,
  AiTaskKind,
  AiIrOp,
  AiChatMessage,
  AiCommandPlanResponse,
} from '../platform/hostBridge.js';
import { describeAiIrOp } from '../engine/aiIrExecutor.js';

export type AiDiffTokenKind = 'equal' | 'insert' | 'delete';

export interface AiDiffToken {
  kind: AiDiffTokenKind;
  text: string;
}

/**
 * Computes a deterministic word/whitespace-level diff between original and proposed text.
 * Falls back to a simple delete/insert pair for very large inputs to keep UI responsive.
 */
export function computeWordDiff(original: string, proposed: string): AiDiffToken[] {
  if (original === proposed) {
    return original ? [{ kind: 'equal', text: original }] : [];
  }
  const a = original.split(/(\s+)/).filter((part) => part.length > 0);
  const b = proposed.split(/(\s+)/).filter((part) => part.length > 0);

  if (a.length * b.length > 250_000) {
    const out: AiDiffToken[] = [];
    if (original) out.push({ kind: 'delete', text: original });
    if (proposed) out.push({ kind: 'insert', text: proposed });
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp = new Uint32Array((m + 1) * (n + 1));
  const stride = n + 1;

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * stride + j];
        const right = dp[i * stride + (j + 1)];
        dp[i * stride + j] = down >= right ? down : right;
      }
    }
  }

  const raw: AiDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      raw.push({ kind: 'delete', text: a[i] });
      i++;
    } else {
      raw.push({ kind: 'insert', text: b[j] });
      j++;
    }
  }
  while (i < m) raw.push({ kind: 'delete', text: a[i++] });
  while (j < n) raw.push({ kind: 'insert', text: b[j++] });

  const merged: AiDiffToken[] = [];
  for (const tok of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === tok.kind) {
      prev.text += tok.text;
    } else {
      merged.push({ ...tok });
    }
  }
  return merged;
}

export function computeDiffStats(tokens: AiDiffToken[]): { addedWords: number; removedWords: number } {
  let addedWords = 0;
  let removedWords = 0;
  for (const tok of tokens) {
    if (tok.kind === 'equal') continue;
    const count = tok.text.trim() ? tok.text.trim().split(/\s+/).length : 0;
    if (tok.kind === 'insert') addedWords += count;
    else removedWords += count;
  }
  return { addedWords, removedWords };
}

export type AiModalMode = 'layout_ir' | 'text_edit';

export interface AiAssistantContext {
  initialMode?: AiModalMode;
  sourceText: string;
  scopeLabel: string;
  applyMode: 'selection' | 'paragraph' | 'copy_only';
  onApply: (revisedText: string) => void;
  getDocumentSnapshot?: () => Record<string, unknown>;
  captureScreenshot?: () => Promise<string | null>;
  onApplyIrActions?: (actions: AiIrOp[]) => { appliedCount: number; failed: Array<{ op: string; reason: string }> };
  canUndoLastIrBatch?: () => boolean;
  onUndoLastIrBatch?: () => boolean;
}

export interface AiAssistantModalCallbacks {
  onOpenSettings: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

interface TaskOption {
  id: AiTaskKind;
  labelKey: string;
}

const TASK_OPTIONS: TaskOption[] = [
  { id: 'proofread', labelKey: 'aiTaskProofread' },
  { id: 'polish', labelKey: 'aiTaskPolish' },
  { id: 'punctuate', labelKey: 'aiTaskPunctuate' },
  { id: 'expand_abbreviations', labelKey: 'aiTaskExpandAbbr' },
  { id: 'structure_headings', labelKey: 'aiTaskStructureHeadings' },
  { id: 'extract_citations', labelKey: 'aiTaskExtractCitations' },
  { id: 'custom', labelKey: 'aiTaskCustom' },
];

const IR_PRESETS: Array<{ labelKey: string; promptKey: string }> = [
  { labelKey: 'aiPresetTorahLabel', promptKey: 'aiPresetTorahPrompt' },
  { labelKey: 'aiPresetProseLabel', promptKey: 'aiPresetProsePrompt' },
  { labelKey: 'aiPresetFootnotesLabel', promptKey: 'aiPresetFootnotesPrompt' },
  { labelKey: 'aiPresetTocIndexLabel', promptKey: 'aiPresetTocIndexPrompt' },
];

export class AiAssistantModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: AiAssistantModalCallbacks;
  private context: AiAssistantContext | null = null;
  private config: AiConfigView | null = null;
  private mode: AiModalMode = 'layout_ir';

  // Text editing state
  private selectedTask: AiTaskKind = 'proofread';
  private sourceText = '';
  private instruction = '';
  private resultText = '';
  private resultMeta = '';
  private viewMode: 'diff' | 'edit' = 'diff';

  // IR Layout planner (multi-turn chat) state
  private irPrompt = '';
  private attachScreenshot = true;
  private screenshotDataUrl: string | null = null;
  private screenshotStatusNote = '';
  private capabilitiesJson: Record<string, unknown> | null = null;
  private irPlan: AiCommandPlanResponse | null = null;
  private selectedIrIndices = new Set<number>();
  private chatTurns: Array<{
    role: 'user' | 'assistant';
    text: string;
    plan?: AiCommandPlanResponse;
    appliedCount?: number;
  }> = [];

  private errorMessage = '';
  private isRunning = false;
  private activeRequestId: string | null = null;
  private isVisible = false;
  private requestSeq = 0;

  constructor(callbacks: AiAssistantModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-ai-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(context: AiAssistantContext): void {
    this.context = context;
    this.mode = context.initialMode ?? (context.getDocumentSnapshot && context.onApplyIrActions ? 'layout_ir' : 'text_edit');
    this.sourceText = context.sourceText;
    this.resultText = '';
    this.resultMeta = '';
    this.irPlan = null;
    this.selectedIrIndices.clear();
    this.errorMessage = '';
    this.viewMode = 'diff';
    this.isRunning = false;
    this.isVisible = true;
    this.screenshotDataUrl = null;
    this.screenshotStatusNote = '';
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
    void this.refreshConfigAndCapabilities();
    if (this.attachScreenshot && this.mode === 'layout_ir') {
      void this.tryCaptureScreenshot();
    }
  }

  public hide(): void {
    this.cancelActiveRequest(true);
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private cancelActiveRequest(silent = false): void {
    this.requestSeq++;
    const rid = this.activeRequestId;
    this.activeRequestId = null;
    if (rid) {
      const host = getHostBridge();
      if (host.has('aiCancel') && host.aiCancel) {
        void host.aiCancel(rid).catch(() => {});
      }
      if (!silent) {
        this.callbacks.onToast(t('aiIrCancelledToast'));
      }
    }
    this.isRunning = false;
    if (!silent && this.isVisible) this.render();
  }

  private async refreshConfigAndCapabilities(): Promise<void> {
    const host = getHostBridge();
    if (host.has('aiGetConfig') && host.aiGetConfig) {
      try {
        this.config = await host.aiGetConfig();
      } catch (err: any) {
        this.errorMessage = err?.message ?? String(err);
      }
    } else {
      this.config = null;
    }

    if (host.has('aiGetCapabilities') && host.aiGetCapabilities && !this.capabilitiesJson) {
      try {
        this.capabilitiesJson = await host.aiGetCapabilities();
      } catch {
        // Non-fatal for UI preview
      }
    }

    if (this.isVisible) this.render();
  }

  private async tryCaptureScreenshot(): Promise<void> {
    if (!this.context?.captureScreenshot) {
      this.screenshotDataUrl = null;
      this.screenshotStatusNote = t('aiIrScreenshotUnavailable');
      if (this.isVisible) this.render();
      return;
    }
    const dataUrl = await this.context.captureScreenshot();
    if (!this.isVisible) return;
    this.screenshotDataUrl = dataUrl;
    if (dataUrl) {
      const approxKb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
      this.screenshotStatusNote = tf('aiIrScreenshotAttached', { kb: approxKb });
    } else {
      this.screenshotStatusNote = t('aiIrScreenshotUnavailable');
    }
    this.render();
  }

  private canRunTextTask(): boolean {
    if (this.isRunning) return false;
    if (!this.config || !this.config.enabled || !this.config.model.trim()) return false;
    if (this.config.endpointBlockedBySafer) return false;
    if (!this.sourceText.trim()) return false;
    if (this.selectedTask === 'custom' && !this.instruction.trim()) return false;
    return true;
  }

  private canRunIrPlan(): boolean {
    if (this.isRunning) return false;
    if (!this.config || !this.config.enabled || !this.config.model.trim()) return false;
    if (this.config.endpointBlockedBySafer) return false;
    if (!this.irPrompt.trim()) return false;
    if (!this.context?.getDocumentSnapshot) return false;
    return true;
  }

  private async runTextTask(): Promise<void> {
    if (!this.canRunTextTask()) return;
    const host = getHostBridge();
    if (!host.has('aiRunTask') || !host.aiRunTask) {
      this.errorMessage = t('aiHostUnavailable');
      this.render();
      return;
    }

    const reqId = ++this.requestSeq;
    const cancelId = `tok-ai-text-${reqId}-${Date.now().toString(36)}`;
    this.activeRequestId = cancelId;
    this.isRunning = true;
    this.errorMessage = '';
    this.resultText = '';
    this.resultMeta = '';
    this.render();

    try {
      const resp = await host.aiRunTask({
        task: this.selectedTask,
        text: this.sourceText,
        instruction: this.instruction.trim() || undefined,
        language: i18n.getLanguage(),
        requestId: cancelId,
      });
      if (reqId !== this.requestSeq || !this.isVisible) return;
      this.resultText = resp.resultText;
      const providerLabel = resp.provider === 'ollama' ? 'Ollama' : 'OpenAI-compatible';
      this.resultMeta = `${providerLabel} · ${resp.model} · ${(resp.durationMs / 1000).toFixed(1)}s`;
      this.viewMode = 'diff';
    } catch (err: any) {
      if (reqId !== this.requestSeq || !this.isVisible) return;
      this.errorMessage = err?.message ?? String(err);
    } finally {
      if (reqId === this.requestSeq) {
        this.activeRequestId = null;
        this.isRunning = false;
        if (this.isVisible) this.render();
      }
    }
  }

  private async runIrPlanner(): Promise<void> {
    if (!this.canRunIrPlan() || !this.context?.getDocumentSnapshot) return;
    const host = getHostBridge();
    if (!host.has('aiPlanCommands') || !host.aiPlanCommands) {
      this.errorMessage = t('aiHostUnavailable');
      this.render();
      return;
    }

    const reqId = ++this.requestSeq;
    const cancelId = `tok-ai-ir-${reqId}-${Date.now().toString(36)}`;
    this.activeRequestId = cancelId;
    this.isRunning = true;
    this.errorMessage = '';
    this.irPlan = null;
    this.selectedIrIndices.clear();
    this.render();

    try {
      let screenshot: string | null = null;
      if (this.attachScreenshot) {
        screenshot = this.screenshotDataUrl;
        if (!screenshot && this.context.captureScreenshot) {
          screenshot = await this.context.captureScreenshot();
        }
      }
      const snapshot = this.context.getDocumentSnapshot();
      const history: AiChatMessage[] = this.chatTurns.slice(-12).map((turn) => ({
        role: turn.role,
        content: turn.plan ? turn.plan.rawJson : turn.text,
      }));
      const promptText = this.irPrompt.trim();
      const resp = await host.aiPlanCommands({
        userPrompt: promptText,
        documentSnapshot: snapshot,
        history,
        screenshotBase64: screenshot,
        language: i18n.getLanguage(),
        requestId: cancelId,
      });
      if (reqId !== this.requestSeq || !this.isVisible) return;
      this.chatTurns.push({ role: 'user', text: promptText });
      this.chatTurns.push({ role: 'assistant', text: resp.summary, plan: resp });
      this.irPrompt = '';
      this.irPlan = resp;
      this.selectedIrIndices = new Set(resp.acceptedActions.map((_, idx) => idx));
    } catch (err: any) {
      if (reqId !== this.requestSeq || !this.isVisible) return;
      this.errorMessage = err?.message ?? String(err);
    } finally {
      if (reqId === this.requestSeq) {
        this.activeRequestId = null;
        this.isRunning = false;
        if (this.isVisible) this.render();
      }
    }
  }

  private renderStatusBanner(): HTMLElement {
    const cfg = this.config;
    const banner = el('div', undefined, {
      style: [
        'display:flex',
        'align-items:center',
        'justify-content:space-between',
        'gap:10px',
        'padding:10px 12px',
        'border-radius:8px',
        'font-size:13px',
        'border:1px solid var(--tok-border-subtle)',
        'background:var(--tok-surface-2)',
      ].join(';'),
    });

    const msgWrap = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;min-width:0;' });

    if (!cfg || !cfg.enabled) {
      msgWrap.appendChild(icon('info', 16));
      msgWrap.appendChild(el('span', undefined, undefined, t('aiDisabledBanner')));
      banner.style.borderColor = 'var(--tok-border-strong)';
    } else if (cfg.endpointBlockedBySafer) {
      msgWrap.appendChild(icon('warning', 16));
      msgWrap.appendChild(el('span', undefined, undefined, t('aiSaferBlockedBanner')));
      banner.style.borderColor = 'var(--tok-status-warning, #b45309)';
    } else if (!cfg.model.trim()) {
      msgWrap.appendChild(icon('warning', 16));
      msgWrap.appendChild(el('span', undefined, undefined, t('aiNoModelBanner')));
    } else {
      msgWrap.appendChild(icon('sparkle', 16));
      const providerLabel = cfg.provider === 'ollama' ? 'Ollama' : 'OpenAI-compatible';
      msgWrap.appendChild(el('span', undefined, { dir: 'auto' }, `${providerLabel} · ${cfg.model}`));
      if (cfg.saferModeActive) {
        msgWrap.appendChild(el('span', 'tok-tag', { style: 'font-size:11px;' }, t('aiSaferLocalOnlyTag')));
      }
    }

    banner.appendChild(msgWrap);
    banner.appendChild(
      button(t('aiOpenSettings'), {
        className: 'tok-btn tok-btn-sm',
        icon: 'settings',
        onClick: () => {
          this.hide();
          this.callbacks.onOpenSettings();
        },
      })
    );
    return banner;
  }

  private renderDiffView(): HTMLElement {
    const box = el('div', undefined, {
      dir: 'auto',
      style: [
        'padding:12px',
        'border-radius:8px',
        'border:1px solid var(--tok-border-subtle)',
        'background:var(--tok-bg-surface-1)',
        'white-space:pre-wrap',
        'line-height:1.7',
        'font-size:14px',
        'min-height:92px',
        'max-height:220px',
        'overflow:auto',
      ].join(';'),
    });

    const tokens = computeWordDiff(this.sourceText.trim(), this.resultText.trim());
    if (tokens.length === 0) {
      box.appendChild(el('span', undefined, { style: 'color:var(--tok-text-muted)' }, t('aiResultPlaceholder')));
      return box;
    }

    for (const tok of tokens) {
      if (tok.kind === 'equal') {
        box.appendChild(document.createTextNode(tok.text));
      } else if (tok.kind === 'delete') {
        box.appendChild(el('del', undefined, {
          style: 'background:rgba(220,38,38,0.16);color:var(--tok-status-error,#b91c1c);text-decoration:line-through;border-radius:3px;padding:0 2px;',
        }, tok.text));
      } else {
        box.appendChild(el('ins', undefined, {
          style: 'background:rgba(22,163,74,0.16);color:var(--tok-status-ok,#166534);text-decoration:none;border-radius:3px;padding:0 2px;',
        }, tok.text));
      }
    }
    return box;
  }

  private syncIrApplyButtonState(): void {
    const applyBtn = this.element.querySelector<HTMLButtonElement>('[data-focus-key="ai-ir-apply"]');
    if (!applyBtn) return;
    const count = this.irPlan
      ? this.irPlan.acceptedActions.filter((_, idx) => this.selectedIrIndices.has(idx)).length
      : 0;
    const labelSpan = applyBtn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = tf('aiIrApplySelected', { count });
    } else {
      applyBtn.textContent = tf('aiIrApplySelected', { count });
    }
    applyBtn.disabled = count === 0 || !this.context?.onApplyIrActions;
  }

  private renderIrMode(body: HTMLElement): void {
    // Compact document context summary bar
    if (this.context?.getDocumentSnapshot) {
      const snap = this.context.getDocumentSnapshot();
      const s = (snap.settings && typeof snap.settings === 'object') ? (snap.settings as Record<string, unknown>) : null;
      const pages = typeof snap.pageCount === 'number' ? snap.pageCount : 0;
      const size = s?.pageSize ? String(s.pageSize) : (s?.pageWidthMm && s?.pageHeightMm ? `${s.pageWidthMm}x${s.pageHeightMm}` : '-');
      const cols = typeof s?.columns === 'number' ? s.columns : 1;
      const tpl = snap.templateType ? String(snap.templateType) : '-';
      body.appendChild(el('div', undefined, {
        style: 'display:flex;align-items:center;gap:6px;font-size:11px;color:var(--tok-text-muted);padding:4px 8px;border-radius:6px;background:var(--tok-surface-2);border:1px solid var(--tok-border-subtle);',
      }, tf('aiIrStatsSummary', { pages, size, cols, tpl })));
    }

    // Conversation history thread
    if (this.chatTurns.length === 0) {
      body.appendChild(el('div', undefined, {
        style: 'padding:10px 12px;border-radius:8px;background:var(--tok-surface-2);font-size:12px;color:var(--tok-text-secondary);line-height:1.5;',
      }, t('aiIrChatEmptyHint')));
    } else {
      const thread = el('div', undefined, {
        style: 'display:flex;flex-direction:column;gap:8px;max-height:190px;overflow-y:auto;padding:4px 2px;',
      });
      for (const turn of this.chatTurns) {
        const isUser = turn.role === 'user';
        const bubble = el('div', undefined, {
          dir: 'auto',
          style: [
            'padding:8px 10px',
            'border-radius:8px',
            'font-size:12px',
            'line-height:1.5',
            `align-self:${isUser ? 'flex-end' : 'flex-start'}`,
            'max-width:92%',
            isUser
              ? 'background:var(--tok-accent-soft,rgba(138,90,43,0.14));border:1px solid var(--tok-border-strong);'
              : 'background:var(--tok-surface-2);border:1px solid var(--tok-border-subtle);',
          ].join(';'),
        });
        bubble.appendChild(el('span', undefined, undefined, turn.text));
        if (turn.appliedCount !== undefined && turn.appliedCount > 0) {
          bubble.appendChild(el('span', 'tok-tag', { style: 'margin-inline-start:6px;font-size:10px;' }, tf('aiIrAppliedTurnBadge', { count: turn.appliedCount })));
        }
        thread.appendChild(bubble);
      }
      body.appendChild(thread);
      thread.scrollTop = thread.scrollHeight;
    }

    const promptInput = el('textarea', 'tok-input', {
      rows: '3',
      dir: 'auto',
      placeholder: t('aiIrPromptPlaceholder'),
      'aria-label': t('aiIrPromptLabel'),
      style: 'width:100%;resize:vertical;line-height:1.6;font-size:14px;',
      'data-focus-key': 'ai-ir-prompt',
    }) as HTMLTextAreaElement;
    promptInput.value = this.irPrompt;
    promptInput.addEventListener('input', () => {
      this.irPrompt = promptInput.value;
      planBtn.disabled = !this.canRunIrPlan();
    });
    promptInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && this.canRunIrPlan()) {
        e.preventDefault();
        void this.runIrPlanner();
      }
    });
    body.appendChild(group(`${t('aiIrPromptLabel')} (${t('aiIrSubmitHint')})`, promptInput));

    // Quick typesetting preset chips
    const presetRow = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:6px;' });
    for (const preset of IR_PRESETS) {
      const chip = el('button', 'tok-btn tok-btn-sm', {
        type: 'button',
        style: 'font-size:11px;',
      }, t(preset.labelKey));
      chip.addEventListener('click', () => {
        this.irPrompt = t(preset.promptKey);
        promptInput.value = this.irPrompt;
        planBtn.disabled = !this.canRunIrPlan();
        promptInput.focus();
      });
      presetRow.appendChild(chip);
    }
    body.appendChild(presetRow);

    // Screenshot toggle + manual upload fallback
    const shotRow = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;' });
    const shotControls = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;' });
    shotControls.appendChild(switchRow(t('aiIrAttachScreenshot'), this.attachScreenshot, (checked) => {
      this.attachScreenshot = checked;
      if (checked && !this.screenshotDataUrl) {
        void this.tryCaptureScreenshot();
      } else {
        this.render();
      }
    }));

    const fileInput = el('input', undefined, {
      type: 'file',
      accept: 'image/png,image/jpeg,image/webp',
      style: 'display:none;',
    }) as HTMLInputElement;
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          this.screenshotDataUrl = reader.result;
          this.attachScreenshot = true;
          const approxKb = Math.max(1, Math.round(file.size / 1024));
          this.screenshotStatusNote = tf('aiIrScreenshotAttached', { kb: approxKb });
          if (this.isVisible) this.render();
        }
      };
      reader.readAsDataURL(file);
    });
    shotControls.appendChild(fileInput);
    shotControls.appendChild(button(t('aiIrUploadScreenshot'), {
      className: 'tok-btn tok-btn-sm',
      icon: 'image',
      onClick: () => fileInput.click(),
    }));
    shotRow.appendChild(shotControls);
    if (this.screenshotStatusNote && this.attachScreenshot) {
      shotRow.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, this.screenshotStatusNote));
    }
    body.appendChild(shotRow);

    // Action row
    const actionRow = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;' });
    const planBtn = button(this.isRunning ? t('aiIrGenerating') : (this.chatTurns.length > 0 ? t('aiIrSendChat') : t('aiIrGeneratePlan')), {
      className: 'tok-btn tok-btn-primary',
      icon: 'sparkle',
      attrs: { 'data-focus-key': 'ai-ir-plan', disabled: !this.canRunIrPlan() },
      onClick: () => void this.runIrPlanner(),
    }) as HTMLButtonElement;
    const btnGroup = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;' });
    btnGroup.appendChild(planBtn);
    if (this.isRunning) {
      btnGroup.appendChild(button(t('aiIrCancelRequest'), {
        className: 'tok-btn tok-btn-sm',
        icon: 'close',
        attrs: { 'data-focus-key': 'ai-ir-cancel' },
        onClick: () => this.cancelActiveRequest(false),
      }));
    }
    if (this.chatTurns.length > 0 && !this.isRunning) {
      btnGroup.appendChild(button(t('aiIrClearChat'), {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          this.chatTurns = [];
          this.irPlan = null;
          this.selectedIrIndices.clear();
          this.render();
        },
      }));
    }
    actionRow.appendChild(btnGroup);
    actionRow.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, t('aiPrivacyNote')));
    body.appendChild(actionRow);

    // Context JSON transparency panel
    if (this.context?.getDocumentSnapshot) {
      const details = el('details', undefined, {
        style: 'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:8px 12px;background:var(--tok-surface-2);font-size:12px;',
      });
      details.appendChild(el('summary', undefined, { style: 'cursor:pointer;font-weight:600;color:var(--tok-text-secondary);' }, t('aiIrInspectContext')));
      const pre = el('pre', undefined, {
        dir: 'ltr',
        style: 'max-height:180px;overflow:auto;margin:8px 0 0;padding:8px;background:var(--tok-bg-surface-1);border-radius:6px;font-size:11px;white-space:pre-wrap;',
      });
      const previewObj = {
        capabilitiesCount: Array.isArray((this.capabilitiesJson as any)?.ops)
          ? (this.capabilitiesJson as any).ops.length
          : undefined,
        documentSnapshot: this.context.getDocumentSnapshot(),
      };
      pre.textContent = JSON.stringify(previewObj, null, 2);
      details.appendChild(pre);
      body.appendChild(details);
    }

    if (this.errorMessage) {
      body.appendChild(el('div', undefined, {
        role: 'alert',
        dir: 'auto',
        style: 'padding:10px 12px;border-radius:8px;border:1px solid var(--tok-status-error,#dc2626);background:rgba(220,38,38,0.08);color:var(--tok-status-error,#b91c1c);font-size:13px;',
      }, this.errorMessage));
    }

    // Validated IR plan review
    if (this.irPlan) {
      const plan = this.irPlan;
      const planWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px;' });
      const providerLabel = plan.provider === 'ollama' ? 'Ollama' : 'OpenAI-compatible';
      const meta = `${providerLabel} · ${plan.model} · ${(plan.durationMs / 1000).toFixed(1)}s${plan.screenshotSent ? ' · PNG' : ''}`;
      const planHead = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' });
      const titleMeta = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' });
      titleMeta.appendChild(el('span', undefined, { style: 'font-size:12px;font-weight:600;color:var(--tok-text-secondary);' }, `${t('aiIrPlanTitle')} · ${meta}`));
      if ((plan.repairAttempts ?? 0) > 0) {
        titleMeta.appendChild(el('span', 'tok-tag', { style: 'font-size:10px;' }, t('aiIrRepairedBadge')));
      }
      planHead.appendChild(titleMeta);

      if (plan.acceptedActions.length > 1) {
        const selControls = el('div', undefined, { style: 'display:flex;gap:4px;' });
        selControls.append(
          button(t('aiIrSelectAll'), {
            className: 'tok-btn tok-btn-sm',
            onClick: () => {
              this.selectedIrIndices = new Set(plan.acceptedActions.map((_, idx) => idx));
              list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => {
                box.checked = true;
              });
              this.syncIrApplyButtonState();
            },
          }),
          button(t('aiIrDeselectAll'), {
            className: 'tok-btn tok-btn-sm',
            onClick: () => {
              this.selectedIrIndices.clear();
              list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => {
                box.checked = false;
              });
              this.syncIrApplyButtonState();
            },
          })
        );
        planHead.appendChild(selControls);
      }
      planWrap.appendChild(planHead);

      if (plan.summary) {
        planWrap.appendChild(el('div', undefined, {
          dir: 'auto',
          style: 'padding:8px 10px;border-radius:6px;background:var(--tok-surface-2);font-size:13px;',
        }, plan.summary));
      }

      const lang = i18n.getLanguage() === 'en' ? 'en' : 'he';
      const list = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;' });
      plan.acceptedActions.forEach((op, idx) => {
        const row = el('label', undefined, {
          style: 'display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border:1px solid var(--tok-border-subtle);border-radius:6px;background:var(--tok-bg-surface-1);cursor:pointer;font-size:13px;',
        });
        const cb = el('input', undefined, {
          type: 'checkbox',
          'data-focus-key': `ai-ir-op-${idx}`,
        }) as HTMLInputElement;
        cb.checked = this.selectedIrIndices.has(idx);
        cb.addEventListener('change', () => {
          if (cb.checked) this.selectedIrIndices.add(idx);
          else this.selectedIrIndices.delete(idx);
          this.syncIrApplyButtonState();
        });
        const txtWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px;min-width:0;' });
        txtWrap.appendChild(el('span', undefined, { dir: 'auto' }, describeAiIrOp(op, lang)));
        txtWrap.appendChild(el('code', undefined, { dir: 'ltr', style: 'font-size:11px;color:var(--tok-text-muted);' }, JSON.stringify(op)));
        row.append(cb, txtWrap);
        list.appendChild(row);
      });
      planWrap.appendChild(list);

      if (plan.warnings && plan.warnings.length > 0) {
        const warnBox = el('div', undefined, {
          style: 'padding:8px 10px;border-radius:6px;border:1px solid var(--tok-status-warning,#b45309);background:rgba(180,83,9,0.08);font-size:12px;',
        });
        warnBox.appendChild(el('div', undefined, { style: 'font-weight:600;margin-bottom:4px;' }, t('aiIrWarningsTitle')));
        for (const w of plan.warnings) {
          warnBox.appendChild(el('div', undefined, { dir: 'ltr', style: 'font-family:monospace;font-size:11px;' }, `#${w.index} (${w.op}): ${w.message}`));
        }
        planWrap.appendChild(warnBox);
      }

      if (plan.rejectedActions.length > 0) {
        const rejBox = el('div', undefined, {
          style: 'padding:8px 10px;border-radius:6px;border:1px solid var(--tok-status-warning,#b45309);background:rgba(180,83,9,0.08);font-size:12px;',
        });
        rejBox.appendChild(el('div', undefined, { style: 'font-weight:600;margin-bottom:4px;' }, t('aiIrRejectedTitle')));
        for (const r of plan.rejectedActions) {
          rejBox.appendChild(el('div', undefined, { dir: 'ltr', style: 'font-family:monospace;font-size:11px;' }, `#${r.index}: ${r.reason}`));
        }
        planWrap.appendChild(rejBox);
      }

      const rawDetails = el('details', undefined, { style: 'font-size:12px;' });
      rawDetails.appendChild(el('summary', undefined, { style: 'cursor:pointer;color:var(--tok-text-muted);' }, t('aiIrRawJsonLabel')));
      const rawPre = el('pre', undefined, {
        dir: 'ltr',
        style: 'max-height:140px;overflow:auto;padding:8px;background:var(--tok-surface-2);border-radius:6px;font-size:11px;',
      });
      rawPre.textContent = plan.rawJson;
      rawDetails.appendChild(rawPre);
      planWrap.appendChild(rawDetails);

      body.appendChild(planWrap);
    }
  }

  private renderTextMode(body: HTMLElement): void {
    const taskRow = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:6px;' });
    for (const opt of TASK_OPTIONS) {
      const active = this.selectedTask === opt.id;
      const btn = el('button', active ? 'tok-btn tok-btn-sm tok-btn-primary' : 'tok-btn tok-btn-sm', {
        type: 'button',
        'aria-pressed': String(active),
        'data-focus-key': `ai-task-${opt.id}`,
      }, t(opt.labelKey));
      btn.addEventListener('click', () => {
        if (this.selectedTask === opt.id) return;
        this.selectedTask = opt.id;
        this.render();
      });
      taskRow.appendChild(btn);
    }
    body.appendChild(group(t('aiTaskLabel'), taskRow));

    const instructionInput = el('input', 'tok-input', {
      type: 'text',
      placeholder: this.selectedTask === 'custom' ? t('aiCustomInstructionPlaceholder') : t('aiOptionalInstructionPlaceholder'),
      'aria-label': t('aiInstructionLabel'),
      style: 'width:100%;',
      dir: 'auto',
    }) as HTMLInputElement;
    instructionInput.value = this.instruction;
    instructionInput.addEventListener('input', () => {
      this.instruction = instructionInput.value;
      runBtn.disabled = !this.canRunTextTask();
    });
    body.appendChild(group(
      this.selectedTask === 'custom' ? t('aiInstructionRequiredLabel') : t('aiInstructionLabel'),
      instructionInput
    ));

    const sourceArea = el('textarea', 'tok-input', {
      rows: '4',
      dir: 'auto',
      placeholder: t('aiSourcePlaceholder'),
      'aria-label': t('aiSourceLabel'),
      style: 'width:100%;resize:vertical;line-height:1.65;font-size:14px;',
    }) as HTMLTextAreaElement;
    sourceArea.value = this.sourceText;
    sourceArea.addEventListener('input', () => {
      this.sourceText = sourceArea.value;
      runBtn.disabled = !this.canRunTextTask();
    });
    sourceArea.addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && this.canRunTextTask()) {
        e.preventDefault();
        void this.runTextTask();
      }
    });
    const scopeSuffix = this.context?.scopeLabel ? ` (${this.context.scopeLabel})` : '';
    body.appendChild(group(`${t('aiSourceLabel')}${scopeSuffix}`, sourceArea));

    const runRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap;' });
    const runGroup = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;' });
    const runBtn = button(this.isRunning ? t('aiRunning') : t('aiRunAction'), {
      className: 'tok-btn tok-btn-primary',
      icon: 'sparkle',
      attrs: { 'data-focus-key': 'ai-run', disabled: !this.canRunTextTask() },
      onClick: () => void this.runTextTask(),
    }) as HTMLButtonElement;
    runGroup.appendChild(runBtn);
    if (this.isRunning) {
      runGroup.appendChild(button(t('aiIrCancelRequest'), {
        className: 'tok-btn tok-btn-sm',
        icon: 'close',
        onClick: () => this.cancelActiveRequest(false),
      }));
    }
    runRow.appendChild(runGroup);
    runRow.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, t('aiPrivacyNote')));
    body.appendChild(runRow);

    if (this.errorMessage) {
      body.appendChild(el('div', undefined, {
        role: 'alert',
        dir: 'auto',
        style: 'padding:10px 12px;border-radius:8px;border:1px solid var(--tok-status-error,#dc2626);background:rgba(220,38,38,0.08);color:var(--tok-status-error,#b91c1c);font-size:13px;',
      }, this.errorMessage));
    }

    if (this.resultText) {
      const resultWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px;' });
      const resultHeader = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;' });
      const stats = computeDiffStats(computeWordDiff(this.sourceText.trim(), this.resultText.trim()));
      const statsText = tf('aiDiffStats', { added: stats.addedWords, removed: stats.removedWords });
      const metaLabel = this.resultMeta
        ? `${t('aiResultLabel')} · ${statsText} · ${this.resultMeta}`
        : `${t('aiResultLabel')} · ${statsText}`;
      resultHeader.appendChild(el('span', undefined, { style: 'font-size:12px;font-weight:600;color:var(--tok-text-secondary);' }, metaLabel));

      const toggleWrap = el('div', undefined, { style: 'display:flex;gap:4px;' });
      toggleWrap.append(
        button(t('aiViewDiff'), {
          className: this.viewMode === 'diff' ? 'tok-btn tok-btn-sm tok-btn-primary' : 'tok-btn tok-btn-sm',
          onClick: () => {
            this.viewMode = 'diff';
            this.render();
          },
        }),
        button(t('aiViewEdit'), {
          className: this.viewMode === 'edit' ? 'tok-btn tok-btn-sm tok-btn-primary' : 'tok-btn tok-btn-sm',
          onClick: () => {
            this.viewMode = 'edit';
            this.render();
          },
        })
      );
      resultHeader.appendChild(toggleWrap);
      resultWrap.appendChild(resultHeader);

      if (this.viewMode === 'diff') {
        resultWrap.appendChild(this.renderDiffView());
      } else {
        const resArea = el('textarea', 'tok-input', {
          rows: '5',
          dir: 'auto',
          style: 'width:100%;resize:vertical;line-height:1.65;font-size:14px;',
        }) as HTMLTextAreaElement;
        resArea.value = this.resultText;
        resArea.addEventListener('input', () => {
          this.resultText = resArea.value;
        });
        resultWrap.appendChild(resArea);
      }

      body.appendChild(resultWrap);
    }
  }

  private render(): void {
    this.element.replaceChildren();
    const card = el('div', 'tok-dialog', {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'tok-ai-modal-title',
      style: 'width:min(820px, calc(100vw - 32px));max-height:calc(100vh - 40px);display:flex;flex-direction:column;',
    });

    const head = el('div', 'tok-dialog-head');
    const titleWrap = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;' });
    titleWrap.appendChild(icon('sparkle', 18));
    titleWrap.appendChild(el('h2', 'tok-dialog-title', { id: 'tok-ai-modal-title' }, t('aiModalTitle')));
    head.appendChild(titleWrap);
    head.appendChild(el('span', 'tok-grow'));
    head.appendChild(iconButton('close', t('paletteHintClose'), () => this.hide(), { size: 16 }));
    card.appendChild(head);

    // Mode switcher
    const modeBar = el('div', undefined, {
      style: 'display:flex;gap:6px;padding:10px 20px 0;border-bottom:1px solid var(--tok-border-subtle);',
      role: 'tablist',
    });
    const mkModeBtn = (id: AiModalMode, labelKey: string) => {
      const active = this.mode === id;
      const b = el('button', active ? 'tok-btn tok-btn-sm tok-btn-primary' : 'tok-btn tok-btn-sm', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(active),
        style: 'border-bottom-left-radius:0;border-bottom-right-radius:0;',
        'data-focus-key': `ai-mode-${id}`,
      }, t(labelKey));
      b.addEventListener('click', () => {
        if (this.mode === id) return;
        this.mode = id;
        this.errorMessage = '';
        this.render();
        if (id === 'layout_ir' && this.attachScreenshot && !this.screenshotDataUrl) {
          void this.tryCaptureScreenshot();
        }
      });
      return b;
    };
    modeBar.append(
      mkModeBtn('layout_ir', 'aiModeLayoutIr'),
      mkModeBtn('text_edit', 'aiModeTextEdit')
    );
    card.appendChild(modeBar);

    const body = el('div', 'tok-dialog-body', {
      style: 'display:flex;flex-direction:column;gap:14px;overflow-y:auto;padding:16px 20px;',
    });

    body.appendChild(this.renderStatusBanner());

    if (this.mode === 'layout_ir') {
      this.renderIrMode(body);
    } else {
      this.renderTextMode(body);
    }

    card.appendChild(body);

    const foot = el('div', 'tok-dialog-foot');
    if (this.mode === 'layout_ir') {
      const selectedActions = this.irPlan
        ? this.irPlan.acceptedActions.filter((_, idx) => this.selectedIrIndices.has(idx))
        : [];
      const canUndo = Boolean(this.context?.onUndoLastIrBatch && this.context.canUndoLastIrBatch?.());
      if (canUndo) {
        foot.appendChild(button(t('aiIrUndoLastApply'), {
          className: 'tok-btn',
          icon: 'undo',
          attrs: { 'data-focus-key': 'ai-ir-undo' },
          onClick: () => {
            if (this.context?.onUndoLastIrBatch?.()) {
              this.callbacks.onToast(t('aiIrUndoneToast'));
              if (this.attachScreenshot) {
                void this.tryCaptureScreenshot();
              } else {
                this.render();
              }
            }
          },
        }));
      }
      foot.appendChild(el('span', 'tok-grow'));
      foot.appendChild(button(t('cancel'), { className: 'tok-btn', onClick: () => this.hide() }));
      foot.appendChild(button(tf('aiIrApplySelected', { count: selectedActions.length }), {
        className: 'tok-btn tok-btn-primary',
        icon: 'check',
        attrs: {
          'data-focus-key': 'ai-ir-apply',
          disabled: selectedActions.length === 0 || !this.context?.onApplyIrActions,
        },
        onClick: () => {
          const liveSelected = this.irPlan
            ? this.irPlan.acceptedActions.filter((_, idx) => this.selectedIrIndices.has(idx))
            : [];
          if (!this.context?.onApplyIrActions || liveSelected.length === 0) {
            this.callbacks.onToast(t('aiIrNoActionsSelected'), true);
            return;
          }
          const res = this.context.onApplyIrActions(liveSelected);
          if (res.appliedCount > 0) {
            for (let k = this.chatTurns.length - 1; k >= 0; k--) {
              if (this.chatTurns[k].role === 'assistant') {
                this.chatTurns[k].appliedCount = (this.chatTurns[k].appliedCount ?? 0) + res.appliedCount;
                break;
              }
            }
          }
          if (res.failed.length === 0) {
            this.callbacks.onToast(tf('aiIrAppliedToast', { count: res.appliedCount }));
          } else {
            this.callbacks.onToast(
              tf('aiIrPartialToast', { applied: res.appliedCount, failed: res.failed.length }),
              true
            );
          }
          this.irPlan = null;
          this.selectedIrIndices.clear();
          if (this.attachScreenshot) {
            void this.tryCaptureScreenshot();
          } else {
            this.render();
          }
        },
      }));
    } else {
      foot.appendChild(button(t('aiCopyResult'), {
        className: 'tok-btn',
        attrs: { disabled: !this.resultText.trim() },
        onClick: () => {
          if (!this.resultText.trim()) return;
          navigator.clipboard?.writeText(this.resultText).then(
            () => this.callbacks.onToast(t('aiCopiedToast')),
            () => this.callbacks.onToast(t('actionFailed'), true)
          );
        },
      }));
      foot.appendChild(el('span', 'tok-grow'));
      foot.appendChild(button(t('cancel'), { className: 'tok-btn', onClick: () => this.hide() }));
      const canApply = Boolean(this.resultText.trim() && this.context && this.context.applyMode !== 'copy_only');
      foot.appendChild(button(t('aiApplyResult'), {
        className: 'tok-btn tok-btn-primary',
        icon: 'check',
        attrs: { 'data-focus-key': 'ai-apply', disabled: !canApply },
        onClick: () => {
          if (!this.context || !this.resultText.trim()) return;
          this.context.onApply(this.resultText);
          this.callbacks.onToast(tf('aiAppliedToast', {
            task: t(TASK_OPTIONS.find((o) => o.id === this.selectedTask)?.labelKey || 'aiModalTitle'),
          }));
          this.hide();
        },
      }));
    }

    card.appendChild(foot);
    this.element.appendChild(card);
  }
}
