import { t, tf, i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type { StoryParagraph, TextSpan } from 'tok-story-editor';

export type TranslateMode = 'doc' | 'docx' | 'pdf' | 'scratchpad';
export type TranslateDocScope = 'activeFlow' | 'allFlows';
export type TranslateSrcLang = 'auto' | 'he' | 'en';
export type TranslateDstLang = 'he' | 'en';
export type TranslateProviderId =
  | 'google_translate'
  | 'deepl'
  | 'azure'
  | 'libretranslate'
  | 'openai_compatible'
  | 'anthropic'
  | 'gemini'
  | 'use_ai_config'
  | 'offline_local';

export interface TranslateContext {
  activeFlowId: string;
  activeFlowDisplayName: string;
  getParagraphs: (
    scope: TranslateDocScope
  ) => Array<{ flowId: string; paragraph: StoryParagraph; index: number }>;
}

export interface TranslateParagraphUpdate {
  flowId: string;
  paragraphIndex: number;
  newText: string;
  newSpans?: TextSpan[];
}

export interface TranslateModalCallbacks {
  onApply: (updates: TranslateParagraphUpdate[]) => void;
  onToast?: (msg: string) => void;
  onClose?: () => void;
}

interface PreviewEntry {
  flowId: string;
  paragraphIndex: number;
  originalText: string;
  translatedText: string;
  newSpans?: TextSpan[];
}

interface ProviderGuide {
  label: string;
  url: string;
  defaultBaseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  showBaseUrl: boolean;
  showModel: boolean;
  showRegion: boolean;
  stepsHe: string[];
  stepsEn: string[];
}

const PROVIDER_GUIDES: Record<TranslateProviderId, ProviderGuide> = {
  google_translate: {
    label: 'Google Cloud Translation API v2',
    url: 'https://console.cloud.google.com/apis/library/translate.googleapis.com',
    defaultBaseUrl: 'https://translation.googleapis.com',
    defaultModel: '',
    needsKey: true,
    showBaseUrl: false,
    showModel: false,
    showRegion: false,
    stepsHe: [
      'היכנס ל-Google Cloud Console וצור פרויקט או בחר פרויקט קיים (כולל חיוב פעיל).',
      'הפעל את "Cloud Translation API" בקישור למטה.',
      'עבור אל APIs & Services > Credentials > Create Credentials > API key.',
      'העתק את המפתח והדבק בשדה למטה (מומלץ להגביל את המפתח רק ל-Cloud Translation API).',
    ],
    stepsEn: [
      'Open Google Cloud Console and select or create a project with billing enabled.',
      'Enable "Cloud Translation API" using the link below.',
      'Go to APIs & Services > Credentials > Create Credentials > API key.',
      'Copy and paste the key below (recommended: restrict it to Cloud Translation API).',
    ],
  },
  deepl: {
    label: 'DeepL API (Free / Pro)',
    url: 'https://www.deepl.com/pro-api',
    defaultBaseUrl: 'https://api-free.deepl.com',
    defaultModel: '',
    needsKey: true,
    showBaseUrl: true,
    showModel: false,
    showRegion: false,
    stepsHe: [
      'פתח חשבון ב-DeepL API (יש תוכנית חינמית עד 500,000 תווים בחודש).',
      'עבור לחשבון > Account > API Keys.',
      'העתק את ה-Authentication Key. מפתח שמסתיים ב-:fx מזוהה אוטומטית כ-Free API.',
      'הדבק את המפתח כאן ושמור.',
    ],
    stepsEn: [
      'Sign up for a DeepL API account (free tier includes 500,000 chars/month).',
      'Open Account > API Keys.',
      'Copy your Authentication Key. Keys ending in :fx automatically use the free endpoint.',
      'Paste the key below and save.',
    ],
  },
  azure: {
    label: 'Microsoft Azure Translator API v3',
    url: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesTextTranslation',
    defaultBaseUrl: 'https://api.cognitive.microsofttranslator.com',
    defaultModel: '',
    needsKey: true,
    showBaseUrl: true,
    showModel: false,
    showRegion: true,
    stepsHe: [
      'היכנס ל-Azure Portal וצור משאב מסוג Translator (קיים מסלול חינמי F0).',
      'פתח את המשאב ועבור ללשונית Keys and Endpoint.',
      'העתק את Key 1 ואת ה-Location/Region (למשל westeurope או global).',
      'הדבק את המפתח ואת האזור למטה ושמור.',
    ],
    stepsEn: [
      'Open Azure Portal and create a Translator resource (free F0 tier available).',
      'Open the resource and go to Keys and Endpoint.',
      'Copy Key 1 and Location/Region (e.g. westeurope or global).',
      'Paste the key and region below and save.',
    ],
  },
  libretranslate: {
    label: 'LibreTranslate (Self-Hosted / Cloud)',
    url: 'https://portal.libretranslate.com',
    defaultBaseUrl: 'https://libretranslate.com',
    defaultModel: '',
    needsKey: false,
    showBaseUrl: true,
    showModel: false,
    showRegion: false,
    stepsHe: [
      'לשימוש בשרת ענן: צור מפתח בפורטל LibreTranslate והזן אותו למטה.',
      'לשימוש בשרת מקומי עצמאי: הרץ LibreTranslate מקומית והזן כתובת כמו http://127.0.0.1:5000 (אין צורך במפתח).',
    ],
    stepsEn: [
      'For the hosted service: create a key in the LibreTranslate portal and enter it below.',
      'For a self-hosted instance: run LibreTranslate locally and enter e.g. http://127.0.0.1:5000 (no key required).',
    ],
  },
  gemini: {
    label: 'Google Gemini API',
    url: 'https://aistudio.google.com/apikey',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-helium',
    needsKey: true,
    showBaseUrl: true,
    showModel: true,
    showRegion: false,
    stepsHe: [
      'היכנס ל-Google AI Studio עם חשבון Google.',
      'לחץ על Get API key > Create API key.',
      'העתק את המפתח והדבק למטה (ברירת המחדל היא gemini-helium).',
    ],
    stepsEn: [
      'Open Google AI Studio and sign in with your Google account.',
      'Click Get API key > Create API key.',
      'Copy and paste the key below (default model: gemini-helium).',
    ],
  },
  openai_compatible: {
    label: 'OpenAI API / שרת תואם (OpenRouter, Groq, vLLM)',
    url: 'https://platform.openai.com/api-keys',
    defaultBaseUrl: 'https://api.openai.com',
    defaultModel: 'gpt-6.2-sol',
    needsKey: true,
    showBaseUrl: true,
    showModel: true,
    showRegion: false,
    stepsHe: [
      'ל-OpenAI: היכנס ל-Platform > API Keys ולחץ על Create new secret key.',
      'לשרתים אחרים (OpenRouter, Groq, vLLM): שנה את ה-Endpoint URL ואת שם המודל בהתאם.',
      'הדבק את המפתח ושמור.',
    ],
    stepsEn: [
      'For OpenAI: go to Platform > API Keys and click Create new secret key.',
      'For other compatible servers (OpenRouter, Groq, vLLM): adjust Endpoint URL and model name.',
      'Paste the key below and save.',
    ],
  },
  anthropic: {
    label: 'Anthropic Claude API',
    url: 'https://console.anthropic.com/settings/keys',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-5-5',
    needsKey: true,
    showBaseUrl: true,
    showModel: true,
    showRegion: false,
    stepsHe: [
      'היכנס ל-Anthropic Console ועבור אל Settings > API Keys.',
      'לחץ על Create Key ותן למפתח שם.',
      'העתק את המפתח והדבק למטה ושמור.',
    ],
    stepsEn: [
      'Open Anthropic Console and go to Settings > API Keys.',
      'Click Create Key and name your key.',
      'Copy and paste the key below and save.',
    ],
  },
  use_ai_config: {
    label: 'השתמש בהגדרות עוזר ה-AI הקיימות / Reuse AI Assistant Settings',
    url: '',
    defaultBaseUrl: '',
    defaultModel: '',
    needsKey: false,
    showBaseUrl: false,
    showModel: false,
    showRegion: false,
    stepsHe: [
      'אפשרות זו משתמשת אוטומטית בספק, במודל ובמפתח שכבר הגדרת בחלונית עוזר ה-AI של TypesetOK.',
    ],
    stepsEn: [
      'This option automatically reuses the provider, model, and API key already configured in TypesetOK AI Assistant.',
    ],
  },
  offline_local: {
    label: 'אופליין מקומי (תשתית מוכנה — ללא מודל מותקן) / Local Offline (Infrastructure Ready)',
    url: '',
    defaultBaseUrl: '',
    defaultModel: '',
    needsKey: false,
    showBaseUrl: false,
    showModel: false,
    showRegion: false,
    stepsHe: [
      'תשתית התרגום האופליין מוכנה (ניהול מודלים מקומיים, שמירת עיצוב/spans, מטמון וביטול).',
      'כרגע לא הוטמעו משקלי מודל אופליין בתוכנה — לפעולה מלאה יש לבחור בספק API מקוון או שרת מקומי (LibreTranslate / Ollama).',
    ],
    stepsEn: [
      'Offline translation infrastructure is ready (model registry, span preservation, caching, cancellation).',
      'No local model weights are bundled yet — select an online API provider or a self-hosted endpoint (LibreTranslate / Ollama) for active translation.',
    ],
  },
};

export class TranslateModal {
  public element: HTMLElement;
  private callbacks: TranslateModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private context: TranslateContext | null = null;

  private mode: TranslateMode = 'doc';
  private docScope: TranslateDocScope = 'activeFlow';
  private sourceLang: TranslateSrcLang = 'auto';
  private targetLang: TranslateDstLang = 'en';
  private preserveSacredNames = true;
  private preserveNumbersAndCitations = true;
  private glossaryRaw = '';

  private settingsOpen = false;
  private guideOpen = false;
  private provider: TranslateProviderId = 'google_translate';
  private apiKeyDraft = '';
  private baseUrlDraft = '';
  private modelDraft = '';
  private regionDraft = '';
  private hasSavedKey = false;
  private savedKeyHint = '';
  private aiConfigReady = false;
  private aiProviderLabel = '';
  private saferMode = false;
  private apiStatusMsg = '';

  private selectedFilePath = '';
  private outputFilePath = '';
  private scratchpadInput = 'בראשית ברא אלהים את השמים ואת הארץ.';
  private scratchpadOutput = '';
  private previews: PreviewEntry[] = [];
  private statusMessage = '';
  private isBusy = false;

  constructor(callbacks: TranslateModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-translate-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(context: TranslateContext): void {
    this.context = context;
    this.previews = [];
    this.statusMessage = '';
    this.apiStatusMsg = '';
    this.apiKeyDraft = '';
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
    void this.loadConfig();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose?.();
  }

  private async loadConfig(): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.translateGetConfig) return;
    try {
      const cfg = await bridge.translateGetConfig();
      this.provider = cfg.provider;
      this.baseUrlDraft = cfg.baseUrl;
      this.modelDraft = cfg.model;
      this.regionDraft = cfg.region;
      this.hasSavedKey = cfg.hasApiKey;
      this.savedKeyHint = cfg.apiKeyHint ?? '';
      this.aiConfigReady = cfg.aiConfigReady;
      this.aiProviderLabel = cfg.aiProviderLabel;
      this.saferMode = cfg.saferMode;
      if (
        (this.provider === 'use_ai_config' && !this.aiConfigReady) ||
        (PROVIDER_GUIDES[this.provider].needsKey && !this.hasSavedKey)
      ) {
        this.settingsOpen = true;
      }
      if (this.isVisible) this.render();
    } catch (err) {
      this.apiStatusMsg = err instanceof Error ? err.message : String(err);
      if (this.isVisible) this.render();
    }
  }

  private async saveApiSettings(): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.setSettings) {
      this.apiStatusMsg = t('translateHostRequired');
      this.render();
      return;
    }
    const entries: Record<string, string> = {
      tok_translate_provider: this.provider,
      tok_translate_base_url: this.baseUrlDraft.trim(),
      tok_translate_model: this.modelDraft.trim(),
      tok_translate_region: this.regionDraft.trim(),
    };
    if (this.apiKeyDraft.trim()) {
      entries.tok_translate_api_key = this.apiKeyDraft.trim();
    }
    try {
      await bridge.setSettings(entries);
      this.apiKeyDraft = '';
      this.apiStatusMsg = t('translateApiSavedMsg');
      await this.loadConfig();
    } catch (err) {
      this.apiStatusMsg = err instanceof Error ? err.message : String(err);
      this.render();
    }
  }

  private async testApiConnection(): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.translateTestConnection) {
      this.apiStatusMsg = t('translateHostRequired');
      this.render();
      return;
    }
    await this.saveApiSettings();
    this.isBusy = true;
    this.apiStatusMsg = t('translateBusy');
    this.render();
    try {
      const res = await bridge.translateTestConnection();
      if (res.ok) {
        this.apiStatusMsg = tf('translateApiTestOk', { sample: res.sampleOutput ?? '' });
      } else {
        this.apiStatusMsg = tf('translateApiTestFail', { err: res.error ?? '' });
      }
    } catch (err) {
      this.apiStatusMsg = tf('translateApiTestFail', {
        err: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.isBusy = false;
      this.render();
    }
  }

  private parseGlossary(): Array<{ source: string; target: string }> {
    const out: Array<{ source: string; target: string }> = [];
    for (const line of this.glossaryRaw.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const source = line.slice(0, idx).trim();
      const target = line.slice(idx + 1).trim();
      if (source && target) {
        out.push({ source, target });
      }
    }
    return out;
  }

  private getOptions() {
    return {
      sourceLang: this.sourceLang,
      targetLang: this.targetLang,
      preserveSacredNames: this.preserveSacredNames,
      preserveNumbersAndCitations: this.preserveNumbersAndCitations,
      glossary: this.parseGlossary(),
    };
  }

  private suggestOutputPath(inputPath: string, ext: 'docx' | 'pdf'): string {
    const suffix = `_translated.${ext}`;
    const dot = inputPath.lastIndexOf('.');
    if (dot > 0) {
      return `${inputPath.slice(0, dot)}${suffix}`;
    }
    return `${inputPath}${suffix}`;
  }

  private async pickSourceFile(ext: 'docx' | 'pdf'): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.has('showOpenDialog')) {
      this.callbacks.onToast?.(t('translateHostRequired'));
      return;
    }
    const filterName = ext === 'docx' ? 'Word Documents (*.docx)' : 'PDF Documents (*.pdf)';
    const path = await bridge.showOpenDialog({
      filters: [{ name: filterName, extensions: [ext] }],
    });
    if (!path) return;
    this.selectedFilePath = path;
    this.outputFilePath = this.suggestOutputPath(path, ext);
    this.statusMessage = '';
    this.render();
  }

  private async pickOutputFile(ext: 'docx' | 'pdf'): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.has('showSaveDialog')) return;
    const filterName = ext === 'docx' ? 'Word Documents (*.docx)' : 'PDF Documents (*.pdf)';
    const path = await bridge.showSaveDialog({
      defaultPath: this.outputFilePath || `translated.${ext}`,
      filters: [{ name: filterName, extensions: [ext] }],
    });
    if (!path) return;
    this.outputFilePath = path;
    this.render();
  }

  private async runTranslate(): Promise<void> {
    if (this.isBusy) return;
    const bridge = getHostBridge();
    const opts = this.getOptions();

    this.isBusy = true;
    this.statusMessage = t('translateBusy');
    this.render();

    try {
      if (this.mode === 'scratchpad') {
        if (!bridge.translateText) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const started = performance.now();
          const res = await bridge.translateText(this.scratchpadInput, opts);
          this.scratchpadOutput = res.text;
          this.statusMessage = tf('translateDocStats', {
            words: res.wordsTranslated,
            count: 1,
            ms: Math.round(performance.now() - started),
          });
        }
      } else if (this.mode === 'doc') {
        if (!this.context) return;
        const items = this.context.getParagraphs(this.docScope);
        if (!bridge.translateParagraphs) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const payload = items.map((it) => ({
            text: it.paragraph.text,
            spans: it.paragraph.spans ?? [],
          }));
          const res = await bridge.translateParagraphs(payload, opts);
          this.previews = items.map((it, idx) => ({
            flowId: it.flowId,
            paragraphIndex: it.index,
            originalText: it.paragraph.text,
            translatedText: res.paragraphs[idx]?.text ?? it.paragraph.text,
            newSpans: (res.paragraphs[idx]?.spans as TextSpan[] | undefined) ?? it.paragraph.spans,
          }));
          this.statusMessage = tf('translateDocStats', {
            words: res.totalWordsTranslated,
            count: items.length,
            ms: res.elapsedMs,
          });
        }
      } else if (this.mode === 'docx') {
        if (!this.selectedFilePath || !this.outputFilePath) return;
        if (!bridge.translateDocxFile) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const report = await bridge.translateDocxFile(
            this.selectedFilePath,
            this.outputFilePath,
            opts
          );
          this.statusMessage = tf('translateFileSuccess', {
            path: report.outputPath,
            words: report.wordsTranslated,
            ms: report.elapsedMs,
          });
          this.callbacks.onToast?.(this.statusMessage);
        }
      } else if (this.mode === 'pdf') {
        if (!this.selectedFilePath || !this.outputFilePath) return;
        if (!bridge.translatePdfFile) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const report = await bridge.translatePdfFile(
            this.selectedFilePath,
            this.outputFilePath,
            opts
          );
          this.statusMessage = tf('translateFileSuccess', {
            path: report.outputPath,
            words: report.wordsTranslated,
            ms: report.elapsedMs,
          });
          this.callbacks.onToast?.(this.statusMessage);
        }
      }
    } catch (err) {
      this.statusMessage = err instanceof Error ? err.message : String(err);
    } finally {
      this.isBusy = false;
      this.render();
    }
  }

  private applyToDocument(): void {
    if (this.previews.length === 0) return;
    const updates: TranslateParagraphUpdate[] = this.previews.map((p) => ({
      flowId: p.flowId,
      paragraphIndex: p.paragraphIndex,
      newText: p.translatedText,
      newSpans: p.newSpans,
    }));
    this.callbacks.onApply(updates);
    this.hide();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderApiSettings(isEn: boolean): HTMLElement {
    const guide = PROVIDER_GUIDES[this.provider];
    const ready =
      this.provider === 'use_ai_config'
        ? this.aiConfigReady
        : !guide.needsKey || this.hasSavedKey;

    const wrap = el('div', undefined, {
      style:
        'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:10px 12px;background:var(--tok-bg-surface-2);display:flex;flex-direction:column;gap:8px;',
    });

    const header = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;',
    });
    const toggleBtn = button(
      `${t('translateApiSettingsToggle')} — ${
        ready
          ? tf('translateApiConfigured', {
              hint: this.provider === 'use_ai_config' ? this.aiProviderLabel : (this.savedKeyHint || guide.label),
            })
          : t('translateApiMissingKey')
      }`,
      {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        attrs: { 'data-focus-key': 'api-toggle' },
        onClick: () => {
          this.settingsOpen = !this.settingsOpen;
          this.render();
        },
      }
    );
    header.appendChild(toggleBtn);
    wrap.appendChild(header);

    if (!this.settingsOpen) return wrap;

    const provRow = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    provRow.appendChild(el('label', 'tok-field-label', undefined, t('translateApiProviderLabel')));
    const provSelect = document.createElement('select');
    provSelect.className = 'tok-input';
    const providerList: TranslateProviderId[] = [
      'google_translate',
      'deepl',
      'azure',
      'libretranslate',
      'gemini',
      'openai_compatible',
      'anthropic',
      'use_ai_config',
    ];
    for (const id of providerList) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent =
        id === 'use_ai_config'
          ? (isEn ? 'Reuse AI Assistant Settings' : 'שימוש בהגדרות עוזר ה-AI הקיימות')
          : PROVIDER_GUIDES[id].label;
      o.selected = this.provider === id;
      provSelect.appendChild(o);
    }
    provSelect.onchange = () => {
      this.provider = provSelect.value as TranslateProviderId;
      this.apiStatusMsg = '';
      this.render();
    };
    provRow.appendChild(provSelect);
    wrap.appendChild(provRow);

    if (this.provider === 'use_ai_config') {
      wrap.appendChild(
        el(
          'div',
          'tok-dialog-subtitle',
          undefined,
          this.aiConfigReady
            ? tf('translateApiReuseAiNote', { label: this.aiProviderLabel })
            : t('translateApiReuseAiMissing')
        )
      );
    } else {
      const keyRow = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
      keyRow.appendChild(el('label', 'tok-field-label', undefined, t('translateApiKeyLabel')));
      const keyInput = document.createElement('input');
      keyInput.type = 'password';
      keyInput.className = 'tok-input';
      keyInput.dir = 'ltr';
      keyInput.value = this.apiKeyDraft;
      keyInput.placeholder = this.hasSavedKey
        ? tf('translateApiKeyPlaceholderKeep', { hint: this.savedKeyHint || '***' })
        : t('translateApiKeyPlaceholderNew');
      keyInput.oninput = () => {
        this.apiKeyDraft = keyInput.value;
      };
      keyRow.appendChild(keyInput);
      wrap.appendChild(keyRow);

      if (guide.showBaseUrl || guide.showModel || guide.showRegion) {
        const extraGrid = el('div', undefined, {
          style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;',
        });
        if (guide.showBaseUrl) {
          const urlWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
          urlWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateApiBaseUrlLabel')));
          const urlInput = document.createElement('input');
          urlInput.type = 'text';
          urlInput.className = 'tok-input';
          urlInput.dir = 'ltr';
          urlInput.value = this.baseUrlDraft;
          urlInput.placeholder = guide.defaultBaseUrl;
          urlInput.oninput = () => {
            this.baseUrlDraft = urlInput.value;
          };
          urlWrap.appendChild(urlInput);
          extraGrid.appendChild(urlWrap);
        }
        if (guide.showModel) {
          const modelWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
          modelWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateApiModelLabel')));
          const modelInput = document.createElement('input');
          modelInput.type = 'text';
          modelInput.className = 'tok-input';
          modelInput.dir = 'ltr';
          modelInput.value = this.modelDraft;
          modelInput.placeholder = guide.defaultModel;
          modelInput.oninput = () => {
            this.modelDraft = modelInput.value;
          };
          modelWrap.appendChild(modelInput);
          extraGrid.appendChild(modelWrap);
        }
        if (guide.showRegion) {
          const regWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
          regWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateApiRegionLabel')));
          const regInput = document.createElement('input');
          regInput.type = 'text';
          regInput.className = 'tok-input';
          regInput.dir = 'ltr';
          regInput.value = this.regionDraft;
          regInput.placeholder = 'global';
          regInput.oninput = () => {
            this.regionDraft = regInput.value;
          };
          regWrap.appendChild(regInput);
          extraGrid.appendChild(regWrap);
        }
        wrap.appendChild(extraGrid);
      }
    }

    const actions = el('div', undefined, { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;' });
    actions.appendChild(
      button(t('translateApiSaveBtn'), {
        className: 'tok-btn tok-btn-secondary tok-btn-sm',
        onClick: () => void this.saveApiSettings(),
      })
    );
    actions.appendChild(
      button(t('translateApiTestBtn'), {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        onClick: () => void this.testApiConnection(),
      })
    );
    actions.appendChild(
      button(t('translateApiGuideToggle'), {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        onClick: () => {
          this.guideOpen = !this.guideOpen;
          this.render();
        },
      })
    );
    wrap.appendChild(actions);

    if (this.guideOpen) {
      const guideBox = el('div', undefined, {
        style:
          'padding:8px 10px;border-radius:6px;border:1px solid var(--tok-border-subtle);background:var(--tok-bg-surface-1);font-size:12px;display:flex;flex-direction:column;gap:4px;',
      });
      const list = document.createElement('ol');
      list.style.margin = '0';
      list.style.paddingInlineStart = '18px';
      const steps = isEn ? guide.stepsEn : guide.stepsHe;
      for (const step of steps) {
        const li = document.createElement('li');
        li.textContent = step;
        list.appendChild(li);
      }
      guideBox.appendChild(list);
      if (guide.url) {
        guideBox.appendChild(
          button(t('translateApiGuideOpenLink'), {
            className: 'tok-btn tok-btn-ghost tok-btn-sm',
            onClick: () => {
              const bridge = getHostBridge();
              if (bridge.openExternal) {
                void bridge.openExternal(guide.url);
              }
            },
          })
        );
      }
      wrap.appendChild(guideBox);
    }

    if (this.apiStatusMsg) {
      wrap.appendChild(
        el('div', 'tok-dialog-subtitle', undefined, this.apiStatusMsg)
      );
    }

    return wrap;
  }

  private renderContent(): void {
    this.element.innerHTML = '';
    const isEn = i18n.getLanguage() === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-translate-card');
    card.style.width = '760px';
    card.style.maxWidth = '94vw';
    card.style.maxHeight = '90vh';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('translateTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('translateSubtitle')));
    head.appendChild(headText);
    head.appendChild(
      iconButton('close', t('textCleanupCancel'), () => this.hide(), {
        attrs: { 'data-focus-key': 'close' },
      })
    );
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body', {
      style: 'padding:16px 22px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;flex:1;',
    });

    // External API settings & key guide
    body.appendChild(this.renderApiSettings(isEn));

    // Mode tabs
    const tabs = el('div', 'tok-seg', { style: 'display:flex;gap:6px;flex-wrap:wrap;' });
    const modes: Array<{ id: TranslateMode; label: string }> = [
      { id: 'doc', label: t('translateModeDoc') },
      { id: 'docx', label: t('translateModeDocx') },
      { id: 'pdf', label: t('translateModePdf') },
      { id: 'scratchpad', label: t('translateModeScratchpad') },
    ];
    for (const m of modes) {
      const b = button(m.label, {
        className: this.mode === m.id ? 'tok-btn tok-btn-primary' : 'tok-btn tok-btn-ghost',
        attrs: { 'data-focus-key': `mode-${m.id}` },
        onClick: () => {
          this.mode = m.id;
          this.selectedFilePath = '';
          this.outputFilePath = '';
          this.statusMessage = '';
          this.previews = [];
          this.render();
        },
      });
      tabs.appendChild(b);
    }
    body.appendChild(tabs);

    // Language pair row (Hebrew <-> English only)
    const langRow = el('div', undefined, {
      style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
    });

    const srcWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    srcWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateSourceLang')));
    const srcSelect = document.createElement('select');
    srcSelect.className = 'tok-input';
    const srcOpts: Array<[TranslateSrcLang, string]> = [
      ['auto', t('translateLangAuto')],
      ['he', t('translateLangHe')],
      ['en', t('translateLangEn')],
    ];
    for (const [val, lbl] of srcOpts) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      o.selected = this.sourceLang === val;
      srcSelect.appendChild(o);
    }
    srcSelect.onchange = () => {
      this.sourceLang = srcSelect.value as TranslateSrcLang;
    };
    srcWrap.appendChild(srcSelect);

    const dstWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    dstWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateTargetLang')));
    const dstSelect = document.createElement('select');
    dstSelect.className = 'tok-input';
    const dstOpts: Array<[TranslateDstLang, string]> = [
      ['en', t('translateLangEn')],
      ['he', t('translateLangHe')],
    ];
    for (const [val, lbl] of dstOpts) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      o.selected = this.targetLang === val;
      dstSelect.appendChild(o);
    }
    dstSelect.onchange = () => {
      this.targetLang = dstSelect.value as TranslateDstLang;
    };
    dstWrap.appendChild(dstSelect);

    langRow.appendChild(srcWrap);
    langRow.appendChild(dstWrap);
    body.appendChild(langRow);

    if (this.mode === 'doc' && this.context) {
      const scopeRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
      const activeLbl = tf('translateScopeActiveFlow', { name: this.context.activeFlowDisplayName });
      scopeRow.appendChild(
        button(activeLbl, {
          className:
            this.docScope === 'activeFlow' ? 'tok-btn tok-btn-secondary' : 'tok-btn tok-btn-ghost',
          onClick: () => {
            this.docScope = 'activeFlow';
            this.previews = [];
            this.render();
          },
        })
      );
      scopeRow.appendChild(
        button(t('translateScopeAllFlows'), {
          className:
            this.docScope === 'allFlows' ? 'tok-btn tok-btn-secondary' : 'tok-btn tok-btn-ghost',
          onClick: () => {
            this.docScope = 'allFlows';
            this.previews = [];
            this.render();
          },
        })
      );
      body.appendChild(scopeRow);
    }

    if (this.mode === 'docx' || this.mode === 'pdf') {
      const ext = this.mode;
      const fileBox = el('div', undefined, {
        style:
          'padding:12px;border:1px solid var(--tok-border-subtle);border-radius:8px;display:flex;flex-direction:column;gap:8px;background:var(--tok-bg-surface-2);',
      });
      const srcRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
      srcRow.appendChild(
        button(t('translateSelectFileBtn'), {
          className: 'tok-btn tok-btn-secondary',
          onClick: () => void this.pickSourceFile(ext),
        })
      );
      srcRow.appendChild(
        el(
          'span',
          'tok-dialog-subtitle',
          { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' },
          this.selectedFilePath || t('translateNoFileSelected')
        )
      );
      fileBox.appendChild(srcRow);

      if (this.selectedFilePath) {
        const outRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
        outRow.appendChild(el('span', 'tok-field-label', undefined, t('translateOutputPathLabel')));
        const outInput = document.createElement('input');
        outInput.type = 'text';
        outInput.className = 'tok-input';
        outInput.style.flex = '1';
        outInput.value = this.outputFilePath;
        outInput.oninput = () => {
          this.outputFilePath = outInput.value;
        };
        outRow.appendChild(outInput);
        outRow.appendChild(
          button('...', {
            className: 'tok-btn tok-btn-ghost',
            onClick: () => void this.pickOutputFile(ext),
          })
        );
        fileBox.appendChild(outRow);
      }
      body.appendChild(fileBox);
    }

    if (this.mode === 'scratchpad') {
      const spGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
      });
      const inArea = document.createElement('textarea');
      inArea.className = 'tok-input';
      inArea.rows = 5;
      inArea.value = this.scratchpadInput;
      inArea.oninput = () => {
        this.scratchpadInput = inArea.value;
      };
      const outArea = document.createElement('textarea');
      outArea.className = 'tok-input';
      outArea.rows = 5;
      outArea.readOnly = true;
      outArea.value = this.scratchpadOutput;
      spGrid.appendChild(inArea);
      spGrid.appendChild(outArea);
      body.appendChild(spGrid);
    }

    body.appendChild(
      switchRow(t('translatePreserveSacred'), this.preserveSacredNames, (v) => {
        this.preserveSacredNames = v;
      })
    );
    body.appendChild(
      switchRow(t('translatePreserveNumbers'), this.preserveNumbersAndCitations, (v) => {
        this.preserveNumbersAndCitations = v;
      })
    );

    const glossWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    glossWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateGlossaryLabel')));
    const glossArea = document.createElement('textarea');
    glossArea.className = 'tok-input';
    glossArea.rows = 2;
    glossArea.placeholder = t('translateGlossaryPlaceholder');
    glossArea.value = this.glossaryRaw;
    glossArea.oninput = () => {
      this.glossaryRaw = glossArea.value;
    };
    glossWrap.appendChild(glossArea);
    body.appendChild(glossWrap);

    if (this.statusMessage) {
      body.appendChild(
        el(
          'div',
          'tok-dialog-subtitle',
          {
            style:
              'padding:8px 10px;border-radius:6px;background:var(--tok-bg-surface-2);border:1px solid var(--tok-border-subtle);',
          },
          this.statusMessage
        )
      );
    }

    if (this.mode === 'doc' && this.previews.length > 0) {
      const list = el('div', undefined, {
        style:
          'max-height:200px;overflow-y:auto;border:1px solid var(--tok-border-subtle);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;',
      });
      for (const item of this.previews.slice(0, 60)) {
        if (!item.originalText.trim()) continue;
        const row = el('div', undefined, {
          style: 'font-size:12px;border-bottom:1px solid var(--tok-border-subtle);padding-bottom:6px;',
        });
        row.appendChild(el('div', 'tok-dialog-subtitle', undefined, item.originalText));
        row.appendChild(el('div', undefined, { style: 'font-weight:500;' }, item.translatedText));
        list.appendChild(row);
      }
      body.appendChild(list);
    }

    card.appendChild(body);

    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(
      button(t('textCleanupCancel'), {
        className: 'tok-btn tok-btn-ghost',
        onClick: () => this.hide(),
      })
    );

    const runLabel =
      this.mode === 'docx' || this.mode === 'pdf'
        ? t('translateRunFileBtn')
        : t('translateRunBtn');
    const canRun =
      !this.isBusy &&
      ((this.mode !== 'docx' && this.mode !== 'pdf') ||
        (Boolean(this.selectedFilePath) && Boolean(this.outputFilePath)));

    const runBtn = button(runLabel, {
      className: 'tok-btn tok-btn-secondary',
      attrs: { 'data-focus-key': 'run' },
      onClick: () => void this.runTranslate(),
    });
    runBtn.disabled = !canRun;
    foot.appendChild(runBtn);

    if (this.mode === 'doc' && this.previews.length > 0) {
      foot.appendChild(
        button(t('translateApplyDocBtn'), {
          className: 'tok-btn tok-btn-primary',
          attrs: { 'data-focus-key': 'apply' },
          onClick: () => this.applyToDocument(),
        })
      );
    }

    card.appendChild(foot);
    this.element.appendChild(card);
  }
}
