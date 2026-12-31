import { t, tf, onOff, i18n, Language } from '../i18n';
import {
  themeManager, ACCENT_PRESETS, CANVAS_TONE_PRESETS, FONT_SCALES, THEME_PALETTES, SYSTEM_THEME,
  ThemePalette, Density, getThemeLabel, getThemePaletteDesc
} from '../theme';
import { PluginEngine } from '../plugins/PluginEngine';
import { IconName } from '../icons';
import { el, icon, iconButton, button, switchRow, segmented, group, selectField } from '../ui';
import { ModalController } from './ModalController';
import { fillAppVersion, getAppVersion } from '../appInfo';
import { getHostBridge } from '../platform/hostBridge.js';
import { openUpdateAvailableDialog } from '../updates/updatePrompt.js';
import { hostSettings } from '../platform/hostSettings.js';
import { otzariaService } from '../services/otzariaService.js';
import {
  getAvailableFonts,
  getFontSource,
  getRecentFonts,
  recordRecentFont,
  registerFontFamily,
  discoverSystemFonts,
  type FontSource,
} from '../fonts';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { buildCopyableDiagnosticLog } from './ProblemReportModal';

export interface SettingsModalCallbacks {
  onClose: () => void;
  pluginEngine: PluginEngine;
  showToast: (msg: string) => void;
  /** Page guides shown on the canvas (margins / baseline grid). */
  getGuides?: () => { margins: boolean; baseline: boolean };
  setGuide?: (guide: 'margins' | 'baseline', visible: boolean) => void;
  getZoom?: () => number;
  setZoom?: (zoom: number) => void;
  onOpenWhatsNew?: () => void;
  onStartTour?: () => void;
}

type SettingsTab = 'appearance' | 'general' | 'fonts' | 'accessibility' | 'ai' | 'logs' | 'updates' | 'plugins';

/**
 * Preset names are stored bilingually as "עברית (English)". Show the half that matches
 * the UI language.
 */
export function localizedPresetName(name: string, lang: Language = i18n.getLanguage()): string {
  const m = name.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (!m) return name.trim();
  return (lang === 'en' ? m[2] : m[1]).trim() || name.trim();
}

/** Miniature of the app in a palette's colors (used on the theme cards). */
function appMiniature(p: ThemePalette, width: number): HTMLElement {
  const box = el('span', undefined, { 'aria-hidden': 'true' });
  box.style.cssText = `width:${width}px;height:92px;flex:none;display:flex;flex-direction:column;overflow:hidden;background:${p.appBg}`;
  const bar = el('span');
  bar.style.cssText = `height:11px;flex:none;border-bottom:1px solid ${p.borderSubtle};display:flex;align-items:center;gap:4px;padding:0 6px`;
  const mark = el('span');
  mark.style.cssText = `width:6px;height:6px;border-radius:2px;background:${p.dark ? '#3D6FD6' : '#1E4A9E'}`;
  const line = el('span');
  line.style.cssText = `width:22px;height:3px;border-radius:2px;background:${p.borderStrong}`;
  bar.append(mark, line);
  const bodyRow = el('span');
  bodyRow.style.cssText = 'flex:1;display:flex';
  const part = (css: string) => {
    const s = el('span');
    s.style.cssText = css;
    return s;
  };
  const desk = part(`flex:1;background:${p.canvas};display:flex;align-items:center;justify-content:center`);
  desk.appendChild(part('width:44%;height:72%;background:#FFFEFB;box-shadow:0 1px 3px rgba(0,0,0,.2)'));
  bodyRow.append(
    part(`width:12%;background:${p.appBg};border-left:1px solid ${p.borderSubtle}`),
    part(`width:20%;background:${p.surface1};border-left:1px solid ${p.borderSubtle}`),
    desk,
    part(`width:24%;background:${p.surface1};border-right:1px solid ${p.borderSubtle}`)
  );
  box.append(bar, bodyRow);
  return box;
}

export class SettingsModal {
  public element: HTMLElement;
  private callbacks: SettingsModalCallbacks;
  private activeTab: SettingsTab = 'appearance';
  private isVisible = false;
  private logRetentionDays = 14;
  private modal: ModalController;
  private scrollPanel?: HTMLElement;
  private hasRendered = false;
  private tabButtonsMap = new Map<SettingsTab, HTMLButtonElement>();
  private fontSearchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: SettingsModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-settings-overlay');

    try {
      const savedRetention = hostSettings.get('tok_log_retention');
      const parsed = savedRetention ? parseInt(savedRetention, 10) : NaN;
      if (parsed >= 1 && parsed <= 365) this.logRetentionDays = parsed;
    } catch (err) {
      console.warn('[SETTINGS] Failed to read log retention preference:', err);
    }

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      this.hasRendered = false;
      if (this.isVisible) this.render();
    });
    // Theme changes (also from the palette or the OS) are reflected while open.
    themeManager.onChange(() => {
      if (!this.isVisible || !this.scrollPanel) return;
      if (this.activeTab === 'appearance') {
        this.syncAppearanceSelections(this.scrollPanel);
      } else if (this.activeTab === 'accessibility') {
        this.syncAccessibilitySelections(this.scrollPanel);
      }
    });
  }

  private syncAccessibilitySelections(container: HTMLElement): void {
    const settings = themeManager.getSettings();
    const map: Record<string, boolean> = {
      'a11y-contrast': settings.highContrast,
      'a11y-motion': settings.reducedMotion,
      'a11y-focus': settings.enhancedFocus,
      'a11y-font': settings.accessibleFont,
    };
    for (const [key, val] of Object.entries(map)) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-focus-key="${key}"]`);
      if (btn) btn.setAttribute('aria-checked', String(val));
    }
    container.querySelectorAll<HTMLButtonElement>('[data-focus-key^="scale-"]').forEach((btn) => {
      const id = btn.dataset.focusKey?.slice('scale-'.length);
      btn.setAttribute('aria-pressed', String(id === String(settings.fontScale)));
    });
  }

  private syncAppearanceSelections(container: HTMLElement): void {
    const settings = themeManager.getSettings();
    const lang = i18n.getLanguage();
    container.querySelectorAll<HTMLButtonElement>('[data-focus-key^="theme-"]').forEach((btn) => {
      const id = btn.dataset.focusKey?.slice('theme-'.length);
      btn.setAttribute('aria-checked', String(id === settings.paletteId));
    });
    const currentAccent = ACCENT_PRESETS.find((a) => a.value.toLowerCase() === settings.accentColor.toLowerCase());
    container.querySelectorAll<HTMLButtonElement>('[data-focus-key^="accent-"]').forEach((btn) => {
      const id = btn.dataset.focusKey?.slice('accent-'.length);
      btn.setAttribute('aria-checked', String(Boolean(currentAccent && id === currentAccent.id)));
    });
    const accentLabel = container.querySelector<HTMLElement>('[data-accent-label]');
    if (accentLabel) {
      accentLabel.textContent = currentAccent ? getThemeLabel(currentAccent, lang) : settings.accentColor;
    }
    const toneSel = container.querySelector<HTMLSelectElement>('[data-focus-key="canvas-tone"]');
    if (toneSel) {
      toneSel.value = CANVAS_TONE_PRESETS.some((p) => p.value === settings.canvasTone) ? settings.canvasTone : '';
    }
    container.querySelectorAll<HTMLButtonElement>('[data-focus-key^="density-"]').forEach((btn) => {
      const id = btn.dataset.focusKey?.slice('density-'.length);
      btn.setAttribute('aria-pressed', String(id === settings.density));
    });
  }

  public show(initialTab?: SettingsTab): void {
    const prevTab = this.activeTab;
    if (initialTab) this.activeTab = initialTab;
    this.isVisible = true;
    this.element.classList.add('tok-open');
    if (!this.hasRendered) {
      this.render();
    } else if (this.scrollPanel) {
      for (const [tId, btn] of this.tabButtonsMap) {
        const isSelected = tId === this.activeTab;
        btn.setAttribute('aria-selected', String(isSelected));
        btn.setAttribute('tabindex', isSelected ? '0' : '-1');
      }
      if (prevTab !== this.activeTab || this.activeTab === 'plugins' || this.activeTab === 'logs') {
        this.renderTabContent(this.scrollPanel);
      }
    }
    this.modal.opened();
  }

  public hide(): void {
    if (this.fontSearchTimer) {
      clearTimeout(this.fontSearchTimer);
      this.fontSearchTimer = null;
    }
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.hasRendered = true;
    this.tabButtonsMap.clear();
    this.element.innerHTML = '';
    this.element.dir = i18n.getDirection();

    const card = el('div', 'tok-dialog tok-settings-card');

    // Header
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('settingsTitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('aboutClose'), () => this.hide(), { attrs: { 'data-focus-key': 'close' } }));
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body');

    // Content container created first so tab buttons can update it directly
    const content = el('div', 'tok-settings-content');
    const scroll = el('div', 'tok-settings-scroll', { id: 'tok-settings-panel', role: 'tabpanel' });
    this.scrollPanel = scroll;

    // Category navigation
    const nav = el('nav', 'tok-settings-nav', { role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('settingsCategories') });
    const isEn = i18n.getLanguage() === 'en';
    const tabs: { id: SettingsTab; label: string; icon: IconName }[] = [
      { id: 'appearance', label: t('settingsTabAppearance'), icon: 'appearance' },
      { id: 'general', label: isEn ? 'General & Integrations' : 'כללי וחיבורים', icon: 'settings' },
      { id: 'fonts', label: isEn ? 'Fonts' : 'גופנים', icon: 'typography' },
      { id: 'accessibility', label: t('settingsTabAccessibility'), icon: 'accessibility' },
      { id: 'ai', label: t('settingsTabAi'), icon: 'sparkle' },
      { id: 'plugins', label: t('settingsTabPlugins'), icon: 'plugin' },
      { id: 'updates', label: t('settingsTabUpdates'), icon: 'refresh' },
      { id: 'logs', label: t('settingsTabLogs'), icon: 'file' }
    ];
    const tabButtons: HTMLButtonElement[] = [];
    const tabButtonMap = new Map<HTMLButtonElement, SettingsTab>();

    for (const tab of tabs) {
      const on = this.activeTab === tab.id;
      const b = el('button', 'tok-settings-nav-btn', {
        type: 'button', role: 'tab', 'aria-selected': String(on), tabindex: on ? '0' : '-1',
        'aria-controls': 'tok-settings-panel', 'data-focus-key': `tab-${tab.id}`
      });
      b.appendChild(icon(tab.icon, 17));
      b.appendChild(el('span', undefined, undefined, tab.label));
      b.addEventListener('click', () => {
        if (this.activeTab === tab.id) return;
        this.activeTab = tab.id;
        for (const [btn, tId] of tabButtonMap) {
          const isSelected = tId === tab.id;
          btn.setAttribute('aria-selected', String(isSelected));
          btn.setAttribute('tabindex', isSelected ? '0' : '-1');
        }
        this.renderTabContent(scroll);
      });
      tabButtons.push(b);
      tabButtonMap.set(b, tab.id);
      this.tabButtonsMap.set(tab.id, b);
      nav.appendChild(b);
    }
    // Arrow keys move between categories.
    nav.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const idx = tabButtons.indexOf(document.activeElement as HTMLButtonElement);
      const next = tabButtons[(idx + (e.key === 'ArrowDown' ? 1 : -1) + tabButtons.length) % tabButtons.length];
      next.click();
    });
    const versionSpan = el('span', 'tok-settings-version', undefined, 'TypesetOK');
    fillAppVersion(versionSpan, (v) => `TypesetOK · ${tf('welcomeVersion', { v })}`);
    nav.appendChild(versionSpan);
    body.appendChild(nav);

    // Initial tab content render
    this.renderTabContent(scroll);
    content.appendChild(scroll);

    const foot = el('div', 'tok-dialog-foot');
    const note = el('span', 'tok-dialog-note');
    note.appendChild(icon('check', 15));
    note.appendChild(el('span', undefined, undefined, t('settingsAutoSaved')));
    foot.appendChild(note);
    foot.appendChild(el('span', 'tok-grow'));
    foot.appendChild(button(t('settingsDone'), { className: 'tok-btn tok-btn-primary', attrs: { 'data-focus-key': 'done' }, onClick: () => this.hide() }));
    content.appendChild(foot);

    body.appendChild(content);
    card.appendChild(body);
    this.element.appendChild(card);
  }

  private renderTabContent(scroll: HTMLElement, preserveState = false): void {
    const prevTop = preserveState ? (Number(scroll.scrollTop) || 0) : 0;
    const prevLeft = preserveState ? (Number(scroll.scrollLeft) || 0) : 0;
    const focusKey = preserveState ? this.modal.captureFocus() : null;
    scroll.replaceChildren();
    switch (this.activeTab) {
      case 'appearance': this.renderAppearanceTab(scroll); break;
      case 'general': this.renderGeneralTab(scroll); break;
      case 'fonts': this.renderFontsTab(scroll); break;
      case 'accessibility': this.renderAccessibilityTab(scroll); break;
      case 'ai': this.renderAiTab(scroll); break;
      case 'logs': this.renderLogsTab(scroll); break;
      case 'updates': this.renderUpdatesTab(scroll); break;
      case 'plugins': this.renderPluginsTab(scroll); break;
    }
    if (preserveState) {
      scroll.scrollTop = prevTop;
      scroll.scrollLeft = prevLeft;
      this.modal.afterRender(focusKey);
    } else {
      scroll.scrollTop = 0;
    }
  }

  private themeCard(id: string, name: string, preview: HTMLElement, selected: boolean): HTMLElement {
    const b = el('button', 'tok-radio-card tok-theme-card', { type: 'button', role: 'radio', 'aria-checked': String(selected), 'data-focus-key': `theme-${id}` });
    const pv = el('span', 'tok-theme-preview');
    pv.appendChild(preview);
    b.appendChild(pv);
    const label = el('span', 'tok-theme-card-label');
    label.appendChild(el('span', 'tok-radio-dot', { 'aria-hidden': 'true' }));
    label.appendChild(el('span', undefined, undefined, name));
    b.appendChild(label);
    b.addEventListener('click', () => {
      themeManager.setPalette(id);
      this.callbacks.showToast(`${t('appearanceTheme')}: ${name}`);
    });
    return b;
  }

  private tabHeader(title: string, desc: string): HTMLElement {
    const head = el('div', 'tok-settings-tab-head');
    head.appendChild(el('h2', undefined, undefined, title));
    if (desc) head.appendChild(el('p', undefined, undefined, desc));
    return head;
  }

  private sectionCard(title: string, content: HTMLElement | HTMLElement[], desc?: string): HTMLElement {
    const card = el('section', 'tok-settings-section');
    if (title) card.appendChild(el('h3', 'tok-settings-section-title', undefined, title));
    if (desc) card.appendChild(el('p', 'tok-settings-section-desc', undefined, desc));
    if (Array.isArray(content)) {
      for (const c of content) card.appendChild(c);
    } else {
      card.appendChild(content);
    }
    return card;
  }

  // --- Appearance ---
  private renderAppearanceTab(container: HTMLElement): void {
    const settings = themeManager.getSettings();
    const light = THEME_PALETTES.find((p) => p.id === 'light')!;
    const dark = THEME_PALETTES.find((p) => p.id === 'dark')!;
    const lang = i18n.getLanguage();

    container.appendChild(this.tabHeader(t('settingsTabAppearance'), t('appearanceSettingsDesc')));

    // 1. Themes card (primary + collapsible extra themes)
    const themes = el('div', 'tok-theme-grid', { role: 'radiogroup', 'aria-label': t('appearanceTheme') });
    themes.appendChild(this.themeCard('light', getThemeLabel(light, lang), appMiniature(light, 150), settings.paletteId === 'light'));
    themes.appendChild(this.themeCard('dark', getThemeLabel(dark, lang), appMiniature(dark, 150), settings.paletteId === 'dark'));
    const auto = el('span', undefined, { style: 'display:flex' });
    auto.append(appMiniature(light, 75), appMiniature(dark, 75));
    themes.appendChild(this.themeCard(SYSTEM_THEME, t('themeSystem'), auto, settings.paletteId === SYSTEM_THEME));

    const moreDetails = el('details', 'tok-settings-details');
    const isExtraTheme = settings.paletteId !== 'light' && settings.paletteId !== 'dark' && settings.paletteId !== SYSTEM_THEME;
    moreDetails.appendChild(el('summary', undefined, undefined, t('appearanceMoreThemes')));
    const moreBody = el('div', 'tok-settings-details-body');
    let extraThemesBuilt = false;
    const buildExtraThemes = () => {
      if (extraThemesBuilt) return;
      extraThemesBuilt = true;
      const curSettings = themeManager.getSettings();
      const more = el('div', 'tok-theme-grid', { role: 'radiogroup', 'aria-label': t('appearanceMoreThemes'), style: 'grid-template-columns:repeat(auto-fit,minmax(130px,1fr));padding-top:8px;' });
      for (const p of THEME_PALETTES.filter((x) => x.id !== 'light' && x.id !== 'dark')) {
        const cardEl = this.themeCard(p.id, getThemeLabel(p, lang), appMiniature(p, 120), curSettings.paletteId === p.id);
        cardEl.title = getThemePaletteDesc(p, lang);
        more.appendChild(cardEl);
      }
      moreBody.appendChild(more);
    };
    if (isExtraTheme) {
      moreDetails.setAttribute('open', '');
      buildExtraThemes();
    } else {
      moreDetails.addEventListener('toggle', () => {
        if (moreDetails.open) buildExtraThemes();
      });
    }
    moreDetails.appendChild(moreBody);
    container.appendChild(this.sectionCard(t('appearanceTheme'), [themes, moreDetails]));

    // 2. Colors & density card
    const current = ACCENT_PRESETS.find((a) => a.value.toLowerCase() === settings.accentColor.toLowerCase());
    const swRow = el('div', 'tok-swatches');
    const swatches = el('div', 'tok-swatches', { role: 'radiogroup', 'aria-label': t('appearanceAccentColor') });
    for (const a of ACCENT_PRESETS) {
      const on = a === current;
      const name = getThemeLabel(a, lang);
      const b = el('button', 'tok-swatch-btn', { type: 'button', role: 'radio', 'aria-checked': String(on), 'aria-label': name, title: name, 'data-focus-key': `accent-${a.id}` });
      b.style.background = a.value;
      b.style.setProperty('--tok-swatch', a.value);
      b.addEventListener('click', () => {
        themeManager.setAccentColor(a.value);
        this.callbacks.showToast(`${t('appearanceAccentColor')}: ${name}`);
      });
      swatches.appendChild(b);
    }
    swRow.appendChild(swatches);
    swRow.appendChild(el('span', undefined, { 'data-accent-label': '', style: 'font-size:12px;color:var(--tok-text-secondary)' }, current ? getThemeLabel(current, lang) : settings.accentColor));

    const two = el('div', 'tok-settings-grid-2');
    const toneSelect = selectField(
      t('appearanceCanvasTone'),
      CANVAS_TONE_PRESETS.map((p) => ({ value: p.value, label: getThemeLabel(p, lang) })),
      CANVAS_TONE_PRESETS.some((p) => p.value === settings.canvasTone) ? settings.canvasTone : '',
      (value) => {
        themeManager.setCanvasTone(value);
        const preset = CANVAS_TONE_PRESETS.find((p) => p.value === value);
        if (preset) this.callbacks.showToast(`${t('appearanceCanvasTone')}: ${getThemeLabel(preset, lang)}`);
      },
      { 'data-focus-key': 'canvas-tone' }
    );
    two.appendChild(group(t('appearanceCanvasTone'), toneSelect));
    const densities: { id: Density; label: string }[] = [
      { id: 'spacious', label: t('densitySpacious') },
      { id: 'comfortable', label: t('densityComfortable') },
      { id: 'compact', label: t('densityCompact') }
    ];
    two.appendChild(group(t('appearanceDensity'), segmented(t('appearanceDensity'), densities, settings.density, (id) => {
      themeManager.setDensity(id);
      this.callbacks.showToast(`${t('appearanceDensity')}: ${densities.find((d) => d.id === id)?.label}`);
    }, { fill: true, focusPrefix: 'density' })));
    container.appendChild(this.sectionCard(t('appearanceAccentColor'), [swRow, el('div', 'tok-settings-divider'), two], t('appearanceAccentHint')));

    // 3. Page view & guides card
    const pageViewChildren: HTMLElement[] = [];
    if (this.callbacks.getZoom && this.callbacks.setZoom) {
      const curZoom = this.callbacks.getZoom();
      const zoomSelect = selectField(
        t('appearanceZoom'),
        [50, 75, 100, 125, 150, 200].map((z) => ({ value: String(z), label: `${z}%` })),
        String(curZoom),
        (v) => {
          const z = parseInt(v, 10);
          if (Number.isFinite(z)) {
            this.callbacks.setZoom!(z);
            this.callbacks.showToast(`${t('appearanceZoom')}: ${z}%`);
          }
        },
        { 'data-focus-key': 'appearance-zoom' }
      );
      zoomSelect.style.maxWidth = '200px';
      pageViewChildren.push(group(t('appearanceZoom'), zoomSelect));
    }
    if (this.callbacks.getGuides && this.callbacks.setGuide) {
      const g = this.callbacks.getGuides();
      pageViewChildren.push(switchRow(t('appearanceShowMargins'), g.margins, (v) => this.callbacks.setGuide!('margins', v), { focusKey: 'guide-margins' }));
      pageViewChildren.push(switchRow(t('appearanceShowBaseline'), g.baseline, (v) => this.callbacks.setGuide!('baseline', v), { focusKey: 'guide-baseline' }));
    }
    if (pageViewChildren.length > 0) {
      container.appendChild(this.sectionCard(t('appearancePageView'), pageViewChildren));
    }
  }

  // --- General & Integrations (Language, Autosave, Otzaria / Zayit, Guided Tour) ---
  private renderGeneralTab(container: HTMLElement): void {
    const isEn = i18n.getLanguage() === 'en';
    container.appendChild(this.tabHeader(
      isEn ? 'General & Integrations' : 'כללי וחיבורים',
      isEn ? 'Interface language, autosave, external Torah library links (Otzaria & Zayit), and guided tour.' : 'שפת הממשק, שמירה אוטומטית, חיבורים לספריות תורניות (אוצריא וזית) וסיור מודרך.'
    ));

    // Language card
    const langOptions: { id: Language; label: string }[] = [
      { id: 'he', label: 'עברית' },
      { id: 'en', label: 'English' },
    ];
    const langControl = segmented(
      t('settingsLanguage'),
      langOptions,
      i18n.getLanguage(),
      (id) => {
        if (id === i18n.getLanguage()) return;
        i18n.setLanguage(id);
        this.callbacks.showToast(t('settingsLanguageChanged'));
      },
      { fill: true, focusPrefix: 'lang' }
    );
    langControl.style.maxWidth = '280px';
    container.appendChild(this.sectionCard(t('settingsLanguage'), langControl, t('settingsLanguageDesc')));

    // Autosave card
    const isAutosave = hostSettings.get('tok_autosave_enabled') !== 'false';
    container.appendChild(this.sectionCard(
      t('settingsDocAutosave'),
      switchRow(t('settingsDocAutosaveEnable'), isAutosave, (val) => {
        hostSettings.set('tok_autosave_enabled', String(val));
        this.callbacks.showToast(`${t('settingsDocAutosave')}: ${onOff(val)}`);
      }, { description: t('settingsDocAutosaveHelp'), focusKey: 'doc-autosave' })
    ));

    // 5. Otzaria Integration card
    const otzariaBox = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px' });
    const otzariaStatusLine = el('div', 'tok-muted', { style: 'font-size:12.5px;' }, '...');
    const renderOtzariaStatusLine = () => {
      const st = otzariaService.getCachedStatus();
      if (!st) {
        otzariaStatusLine.textContent = t('otzariaStatusNotInstalled');
        return;
      }
      const statusText =
        st.status === 'available'
          ? t('otzariaStatusAvailable')
          : st.status === 'installed_protocol_missing'
            ? t('otzariaStatusPortable')
            : st.status === 'protocol_broken'
              ? t('otzariaStatusBroken')
              : t('otzariaStatusNotInstalled');
      const parts = [statusText];
      if (st.version) parts.push(`v${st.version}`);
      if (st.executablePath) parts.push(st.executablePath);
      otzariaStatusLine.textContent = parts.join(' | ');
    };
    renderOtzariaStatusLine();

    const otzariaGrid = el('div', 'tok-settings-grid-2');
    const portableCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;' });
    const portableRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
    const portableInput = el('input', 'tok-input', {
      type: 'text',
      dir: 'ltr',
      value: hostSettings.get('otzaria_portable_path') || '',
      placeholder: 'C:\\Otzaria\\otzaria.exe',
      style: 'flex:1;min-width:0;font-size:12px;'
    }) as HTMLInputElement;
    portableInput.addEventListener('change', () => {
      hostSettings.set('otzaria_portable_path', portableInput.value.trim());
      void otzariaService.refreshStatus(true).then(renderOtzariaStatusLine);
    });
    const browsePortableBtn = button(t('otzariaPortablePathBrowse'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: async () => {
        const picked = await getHostBridge().otzariaBrowsePortable?.();
        if (picked) {
          portableInput.value = picked;
          hostSettings.set('otzaria_portable_path', picked);
          await otzariaService.refreshStatus(true);
          renderOtzariaStatusLine();
        }
      }
    });
    portableRow.append(portableInput, browsePortableBtn);
    portableCol.appendChild(el('label', 'tok-muted', { style: 'font-size:12px;' }, t('otzariaPortablePathLabel')));
    portableCol.appendChild(portableRow);

    const bridgeCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;' });
    const bridgeInput = el('input', 'tok-input', {
      type: 'text',
      dir: 'ltr',
      value: hostSettings.get('otzaria_bridge_url') || '',
      placeholder: 'http://127.0.0.1:18492',
      style: 'width:100%;font-size:12px;'
    }) as HTMLInputElement;
    bridgeInput.addEventListener('change', () => {
      hostSettings.set('otzaria_bridge_url', bridgeInput.value.trim());
      void otzariaService.refreshStatus(true).then(renderOtzariaStatusLine);
    });
    bridgeCol.appendChild(el('label', 'tok-muted', { style: 'font-size:12px;' }, t('otzariaBridgeUrlLabel')));
    bridgeCol.appendChild(bridgeInput);

    otzariaGrid.append(portableCol, bridgeCol);
    const refreshRow = el('div', 'tok-settings-actions-row');
    refreshRow.appendChild(button(t('otzariaRefreshStatus'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      icon: 'refresh',
      onClick: async () => {
        await otzariaService.refreshStatus(true);
        renderOtzariaStatusLine();
      }
    }));
    otzariaBox.append(otzariaStatusLine, otzariaGrid, refreshRow);
    container.appendChild(this.sectionCard(t('otzariaIntegrationTitle'), otzariaBox));

    // Zayit (zayit://) Integration card
    const zayitBox = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px' });
    const zayitStatusLine = el('div', 'tok-muted', { style: 'font-size:12.5px;' }, isEn ? 'Checking zayit:// status...' : 'בודק חיבור zayit://...');
    const refreshZayit = async () => {
      const host = getHostBridge();
      if (!host.has('zayitGetStatus')) {
        zayitStatusLine.textContent = isEn
          ? 'zayit:// protocol detection is available in the desktop app.'
          : 'זיהוי פרוטוקול zayit:// זמין באפליקציית שולחן העבודה.';
        return;
      }
      try {
        const st = await host.zayitGetStatus();
        zayitStatusLine.textContent = st?.protocolRegistered
          ? (isEn ? 'zayit:// protocol is registered and ready.' : 'פרוטוקול zayit:// רשום ומוכן לשימוש.')
          : (isEn ? 'zayit:// protocol handler was not detected on this system.' : 'לא זוהה רישום של פרוטוקול zayit:// במערכת זו.');
      } catch {
        zayitStatusLine.textContent = isEn ? 'Failed to check zayit:// status.' : 'שגיאה בבדיקת מצב החיבור של zayit://.';
      }
    };
    void refreshZayit();
    const zayitActions = el('div', 'tok-settings-actions-row');
    zayitActions.appendChild(button(isEn ? 'Refresh Zayit status' : 'רענן מצב זית', {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      icon: 'refresh',
      onClick: () => { void refreshZayit(); }
    }));
    zayitBox.append(zayitStatusLine, zayitActions);
    container.appendChild(this.sectionCard(isEn ? 'Zayit (zayit://)' : 'זית (zayit://)', zayitBox));

    // 6. Guided tour card
    if (this.callbacks.onStartTour) {
      const tourBox = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;' });
      tourBox.appendChild(el('span', undefined, { style: 'font-size:13px;color:var(--tok-text-secondary);' }, t('tourStatusTooltip')));
      tourBox.appendChild(button(t('tourStatusBtn'), {
        className: 'tok-btn tok-btn-sm',
        icon: 'help',
        iconSize: 15,
        onClick: () => {
          this.hide();
          this.callbacks.onStartTour?.();
        }
      }));
      container.appendChild(this.sectionCard(t('tourStatusBtn'), tourBox));
    }
  }

  // --- Fonts ---
  private fontInstallStatus: { message: string; isError: boolean } | null = null;
  private fontFilter: 'all' | FontSource = 'all';
  private fontSearchQuery = '';

  private renderFontsTab(container: HTMLElement): void {
    const isEn = i18n.getLanguage() === 'en';
    container.appendChild(this.tabHeader(isEn ? 'Fonts Management' : 'ניהול והתקנת גופנים', t('fontsSettingsDesc')));

    const installCard = el('div', 'tok-card', { style: 'display:flex;flex-direction:column;gap:12px;' });
    installCard.appendChild(el('div', undefined, { style: 'font-size:13px;color:var(--tok-text-secondary);line-height:1.5;' },
      isEn
        ? 'Install custom TrueType (.ttf) or OpenType (.otf) fonts into TypesetOK so they are available across all documents and PDF exports.'
        : 'התקינו גופנים מותאמים אישית (.ttf או .otf) לתוך TypesetOK כדי שיהיו זמינים בכל המסמכים ובייצוא ל-PDF.'
    ));

    const actionsRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' });
    actionsRow.appendChild(button(isEn ? 'Install Font (.ttf / .otf)...' : 'התקן גופן מהמחשב (.ttf / .otf)...', {
      className: 'tok-btn tok-btn-primary',
      icon: 'plus',
      iconSize: 15,
      onClick: () => { void this.installFontFromSettings(); }
    }));
    actionsRow.appendChild(button(isEn ? 'Refresh System Fonts' : 'רענן גופני מערכת', {
      className: 'tok-btn',
      icon: 'refresh',
      iconSize: 14,
      onClick: async () => {
        await discoverSystemFonts(true);
        if (this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
        this.callbacks.showToast(isEn ? 'System fonts refreshed' : 'רשימת גופני המערכת רועננה');
      }
    }));
    installCard.appendChild(actionsRow);

    if (this.fontInstallStatus) {
      installCard.appendChild(el('div', undefined, {
        style: `font-size:12px;font-weight:600;color:${this.fontInstallStatus.isError ? 'var(--tok-status-error)' : '#10B981'};`
      }, this.fontInstallStatus.message));
    }
    container.appendChild(installCard);

    const avail = getAvailableFonts();
    const embeddedCount = avail.filter((f) => getFontSource(f) === 'embedded').length;
    const systemCount = avail.filter((f) => getFontSource(f) === 'system').length;
    const userCount = avail.filter((f) => getFontSource(f) === 'user').length;

    const listWrap = el('div', 'tok-card', { style: 'display:flex;flex-direction:column;gap:10px;' });
    const filterRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' });
    const chips = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:6px;max-height:300px;overflow-y:auto;' });
    const countLabel = el('strong', undefined, { style: 'font-size:13px;' });

    const drawChips = () => {
      const q = this.fontSearchQuery.trim().toLowerCase();
      const filtered = avail.filter((f) => {
        if (this.fontFilter !== 'all' && getFontSource(f) !== this.fontFilter) return false;
        if (!q) return true;
        return f.family.toLowerCase().includes(q) || f.label.toLowerCase().includes(q);
      });
      countLabel.textContent = isEn
        ? `Available Fonts (${filtered.length}/${avail.length})`
        : `גופנים זמינים (${filtered.length}/${avail.length})`;
      const frag = document.createDocumentFragment();
      for (const f of filtered) {
        const src = getFontSource(f);
        const safeFam = f.family.replace(/"/g, '');
        const applyLiveFont = src === 'user' || src === 'embedded';
        const baseStyle = src === 'user'
          ? 'background:rgba(16,185,129,0.14);color:#10B981;font-size:12px;padding:4px 10px;'
          : src === 'embedded'
          ? 'background:var(--tok-accent-soft);color:var(--tok-accent-text);font-size:12px;padding:4px 10px;'
          : 'font-size:12px;padding:4px 10px;';
        const tag = el('span', 'tok-tag', {
          title: f.family,
          style: applyLiveFont ? `${baseStyle}font-family:"${safeFam}",serif;` : baseStyle
        }, f.label);
        if (!applyLiveFont) {
          tag.addEventListener('pointerenter', () => {
            tag.style.fontFamily = `"${safeFam}", serif`;
          }, { once: true });
        }
        frag.appendChild(tag);
      }
      chips.replaceChildren(frag);
    };

    const filterOpts: Array<{ id: 'all' | FontSource; label: string }> = [
      { id: 'all', label: isEn ? `All (${avail.length})` : `הכל (${avail.length})` },
      { id: 'embedded', label: isEn ? `Embedded (${embeddedCount})` : `מוטמעים (${embeddedCount})` },
      { id: 'system', label: isEn ? `System (${systemCount})` : `מערכת (${systemCount})` },
      { id: 'user', label: isEn ? `Installed (${userCount})` : `מותקנים אישית (${userCount})` },
    ];
    for (const opt of filterOpts) {
      const btn = el('button', `tok-filter-chip${this.fontFilter === opt.id ? ' tok-filter-chip-active' : ''}`, { type: 'button' }, opt.label);
      btn.addEventListener('click', () => {
        this.fontFilter = opt.id;
        for (const child of Array.from(filterRow.querySelectorAll('.tok-filter-chip'))) {
          child.classList.remove('tok-filter-chip-active');
        }
        btn.classList.add('tok-filter-chip-active');
        drawChips();
      });
      filterRow.appendChild(btn);
    }

    const searchInput = el('input', 'tok-input', {
      type: 'search',
      placeholder: isEn ? 'Search font by name...' : 'חיפוש גופן לפי שם...',
      value: this.fontSearchQuery,
      style: 'max-width:260px;height:32px;font-size:12.5px;',
    }) as HTMLInputElement;
    searchInput.addEventListener('input', () => {
      this.fontSearchQuery = searchInput.value;
      if (this.fontSearchTimer) clearTimeout(this.fontSearchTimer);
      this.fontSearchTimer = setTimeout(() => {
        this.fontSearchTimer = null;
        drawChips();
      }, 120);
    });

    listWrap.append(countLabel, filterRow, searchInput, chips);
    drawChips();
    container.appendChild(listWrap);
  }

  private async installFontFromSettings(): Promise<void> {
    const isEn = i18n.getLanguage() === 'en';
    const host = getHostBridge();
    if (host.has('showOpenDialog') && host.has('installFont')) {
      const filePath: string | null = await host.showOpenDialog({
        filters: [{ name: 'Fonts (.ttf, .otf)', extensions: ['ttf', 'otf'] }]
      });
      if (!filePath) return;
      const res = await host.installFont(filePath);
      if (!res?.success || !res?.report) {
        const msg = res?.message || res?.error || (isEn ? 'Invalid font file' : 'קובץ גופן לא תקין');
        this.fontInstallStatus = {
          message: isEn ? `Font rejected: ${msg}` : `הגופן נדחה: ${msg}`,
          isError: true
        };
        if (this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
        return;
      }
      const installedName: string = res.report.family_name || 'Custom Font';
      if (res.base64Data) {
        this.injectBrowserFontFace(installedName, res.base64Data);
      }
      registerFontFamily(installedName);
      this.fontInstallStatus = {
        message: isEn ? `Font "${installedName}" installed successfully.` : `הגופן "${installedName}" הותקן בהצלחה.`,
        isError: false
      };
      this.callbacks.showToast(this.fontInstallStatus.message);
      if (this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
      return;
    }

    // Browser fallback without desktop host bridge
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.ttf,.otf';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const fam = file.name.replace(/\.(ttf|otf)$/i, '').trim() || 'Custom Font';
      this.injectBrowserFontFace(fam, btoa(bin));
      registerFontFamily(fam);
      this.fontInstallStatus = {
        message: isEn ? `Font "${fam}" installed successfully.` : `הגופן "${fam}" הותקן בהצלחה.`,
        isError: false
      };
      this.callbacks.showToast(this.fontInstallStatus.message);
      if (this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
    };
    input.click();
  }

  private injectBrowserFontFace(family: string, base64Font: string): void {
    try {
      const styleId = `tok-custom-font-${family.replace(/[^a-z0-9_-]/gi, '_')}`;
      if (document.getElementById(styleId)) return;
      const style = document.createElement('style');
      style.id = styleId;
      style.textContent = `@font-face { font-family: '${family.replace(/'/g, "\\'")}'; src: url(data:font/ttf;base64,${base64Font}) format('truetype'); font-display: swap; }`;
      document.head.appendChild(style);
    } catch {
      // ignore CSS injection errors in non-DOM test environments
    }
  }

  // --- Accessibility ---
  private renderAccessibilityTab(container: HTMLElement): void {
    const settings = themeManager.getSettings();
    container.appendChild(this.tabHeader(t('settingsTabAccessibility'), t('accessibilitySettingsDesc')));

    const toggles = el('div', 'tok-card', { style: 'display:flex;flex-direction:column;gap:14px' });
    toggles.appendChild(switchRow(t('accessHighContrast'), settings.highContrast, (val) => {
      themeManager.setHighContrast(val);
      this.callbacks.showToast(`${t('accessHighContrast')}: ${onOff(val)}`);
    }, { description: t('accessHighContrastDesc'), focusKey: 'a11y-contrast' }));
    toggles.appendChild(switchRow(t('accessReducedMotion'), settings.reducedMotion, (val) => {
      themeManager.setReducedMotion(val);
      this.callbacks.showToast(`${t('accessReducedMotion')}: ${onOff(val)}`);
    }, { description: t('accessReducedMotionDesc'), focusKey: 'a11y-motion' }));
    toggles.appendChild(switchRow(t('accessEnhancedFocus'), settings.enhancedFocus, (val) => {
      themeManager.setEnhancedFocus(val);
      this.callbacks.showToast(`${t('accessEnhancedFocus')}: ${onOff(val)}`);
    }, { description: t('accessEnhancedFocusDesc'), focusKey: 'a11y-focus' }));
    toggles.appendChild(switchRow(t('accessDyslexicFont'), settings.accessibleFont, (val) => {
      themeManager.setAccessibleFont(val);
      this.callbacks.showToast(`${t('accessDyslexicFont')}: ${onOff(val)}`);
    }, { description: t('accessDyslexicFontDesc'), focusKey: 'a11y-font' }));
    container.appendChild(toggles);

    container.appendChild(group(t('accessFontScale'), segmented(
      t('accessFontScale'),
      FONT_SCALES.map((s) => ({ id: String(s), label: `${s}%` })),
      String(settings.fontScale),
      (id) => {
        themeManager.setFontScale(parseInt(id, 10));
        this.callbacks.showToast(`${t('accessFontScale')}: ${id}%`);
      },
      { focusPrefix: 'scale' }
    ), t('accessFontScaleDesc')));
  }

  // --- Logs & maintenance ---
  private renderLogsTab(container: HTMLElement): void {
    container.appendChild(this.tabHeader(t('settingsTabLogs'), t('logsSettingsDesc')));

    const options = [3, 7, 14, 30, 60];
    // Keep a stored value that is not one of the presets visible.
    if (!options.includes(this.logRetentionDays)) {
      options.push(this.logRetentionDays);
      options.sort((a, b) => a - b);
    }
    const retention = el('div', 'tok-card tok-card-row');
    retention.appendChild(el('span', undefined, { style: 'font-size:13px' }, t('logsRetentionLabel')));
    const select = selectField(t('logsRetentionLabel'), options.map((o) => ({ value: String(o), label: `${o} ${t('logsRetentionDays')}` })), String(this.logRetentionDays), (value) => {
      this.logRetentionDays = parseInt(value, 10);
      try {
        hostSettings.set('tok_log_retention', value);
      } catch (err) {
        console.warn('[SETTINGS] Failed to persist log retention preference:', err);
      }
      const host = getHostBridge();
      if (host.has('setLogRetention')) {
        Promise.resolve(host.setLogRetention(this.logRetentionDays)).catch((e: any) => {
          console.warn('[SETTINGS] setLogRetention failed:', e?.message ?? e);
        });
      }
      this.callbacks.showToast(tf('logsRetentionUpdated', { n: this.logRetentionDays }));
    }, { 'data-focus-key': 'log-retention' });
    select.style.width = '160px';
    retention.appendChild(select);
    container.appendChild(retention);

    const actions = el('div', undefined, { style: 'display:flex;gap:10px;flex-wrap:wrap' });
    actions.appendChild(button(t('problemCopyLog'), {
      attrs: { 'data-focus-key': 'logs-copy' },
      onClick: async () => {
        try {
          const text = await buildCopyableDiagnosticLog();
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          this.callbacks.showToast(t('problemLogCopied'));
        } catch {
          this.callbacks.showToast(t('problemLogCopyFailed'));
        }
      },
    }));
    actions.appendChild(button(t('logsOpenFolder'), {
      icon: 'folder',
      attrs: { 'data-focus-key': 'logs-folder' },
      onClick: async () => {
        const host = getHostBridge();
        if (host.has('openLogsFolder')) {
          try {
            await host.openLogsFolder();
          } catch (e: any) {
            this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
          }
        } else {
          this.callbacks.showToast(t('desktopOnlyFeature'));
        }
      }
    }));
    actions.appendChild(button(t('logsCleanNow'), {
      icon: 'trash',
      attrs: { 'data-focus-key': 'logs-clean' },
      onClick: async () => {
        const host = getHostBridge();
        if (host.has('cleanOldLogs')) {
          try {
            const deleted = await host.cleanOldLogs(this.logRetentionDays);
            this.callbacks.showToast(tf('logsCleanedCount', { n: Number(deleted) || 0 }));
          } catch (e: any) {
            this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
          }
          if (this.isVisible && this.activeTab === 'logs' && this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
        } else {
          this.callbacks.showToast(t('logsCleaned'));
        }
      }
    }));
    actions.appendChild(button(i18n.getLanguage() === 'en' ? 'Report Issue on GitHub' : 'דיווח תקלה ב-GitHub', {
      className: 'tok-btn tok-btn-primary',
      icon: 'link',
      attrs: { 'data-focus-key': 'logs-github-issue' },
      onClick: async () => {
        const isEn = i18n.getLanguage() === 'en';
        let diag = '';
        try {
          diag = await buildCopyableDiagnosticLog();
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(diag);
        } catch {
          // Proceed even if clipboard fails
        }
        const summaryLines = [
          `**Version:** ${getAppVersion()}`,
          `**Platform:** ${navigator.platform || 'unknown'}`,
          '',
          '### Description',
          isEn ? 'Describe the bug and steps to reproduce.' : 'תאר את התקלה ואת הצעדים לשחזור.',
          '',
          '### Diagnostic Log Summary',
          '```',
          diag.slice(0, 2200),
          '```',
          isEn ? '*(Full diagnostic log copied to clipboard — paste if needed)*' : '*(הלוג המלא הועתק ללוח — ניתן להדביק כאן)*',
        ].join('\n');
        const url = `https://github.com/TypesetOK/typesetok/issues/new?template=bug_report.yml&body=${encodeURIComponent(summaryLines)}`;
        const host = getHostBridge();
        if (host.has('openExternal')) {
          await host.openExternal(url);
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
        this.callbacks.showToast(isEn ? 'Opening GitHub issue (log copied to clipboard)' : 'נפתח דיווח ב-GitHub (הלוג הועתק ללוח)');
      }
    }));
    container.appendChild(actions);

    // Log lines are English/ISO text: lay them out LTR so the "[timestamp] [LEVEL]" brackets stay in order.
    const logBox = el('div', 'tok-log-box', { dir: 'ltr', tabindex: '0', role: 'log', 'aria-label': t('logsRecentTitle') }, t('logsLoading'));
    const host = getHostBridge();
    if (host.has('getRecentLogs')) {
      host.getRecentLogs().then((lines: string[]) => {
        logBox.textContent = Array.isArray(lines) && lines.length ? lines.join('\n') : t('logsEmpty');
      }).catch((e: any) => {
        logBox.textContent = `[${t('logsLoadFailed')}: ${e?.message ?? e}]`;
      });
    } else {
      logBox.textContent = `[${new Date().toISOString()}] [INFO] TypesetOK Desktop Publishing Platform.\n[${new Date().toISOString()}] [INFO] Knuth-Plass Hebrew Breaker and Pre-press pipeline active.`;
    }
    container.appendChild(group(t('logsRecentTitle'), logBox));
  }

  // --- Software updates ---
  private renderUpdatesTab(container: HTMLElement): void {
    container.appendChild(this.tabHeader(t('settingsTabUpdates'), t('updatesSettingsDesc')));

    const current = el('div', 'tok-card tok-card-row');
    const info = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px' });
    const versionTitle = el('span', undefined, { style: 'font-size:13px;font-weight:600' }, 'TypesetOK');
    fillAppVersion(versionTitle, (v) => `TypesetOK v${v}`);
    info.appendChild(versionTitle);
    info.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' }, t('updatesCurrentChannel')));
    current.appendChild(info);
    const checkBtn = button(t('updatesCheckNow'), { className: 'tok-btn tok-btn-primary', icon: 'refresh', attrs: { 'data-focus-key': 'check-updates' } });
    current.appendChild(checkBtn);
    container.appendChild(current);

    const resultBox = el('div', 'tok-card', { 'aria-live': 'polite', style: 'font-size:13px;color:var(--tok-text-secondary)' }, t('updatesHint'));
    container.appendChild(resultBox);
    const historyCard = el('div', 'tok-card tok-card-row', { style: 'margin-top: 12px;' });
    const histInfo = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px' });
    histInfo.appendChild(el('span', undefined, { style: 'font-size:13px;font-weight:600' }, t('whatsNewTitle')));
    histInfo.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' }, t('whatsNewSubtitle')));
    historyCard.appendChild(histInfo);

    const histBtn = button(t('whatsNewViewHistory'), {
      className: 'tok-btn tok-btn-secondary',
      icon: 'sparkle',
      attrs: { 'data-focus-key': 'open-whats-new-tab' },
      onClick: () => {
        this.hide();
        if (this.callbacks.onOpenWhatsNew) {
          this.callbacks.onOpenWhatsNew();
        } else {
          (window as any).tokApp?.openWhatsNew?.();
        }
      }
    });
    historyCard.appendChild(histBtn);
    container.appendChild(historyCard);

    const showLatest = (version?: string) => {
      resultBox.innerHTML = '';
      const line = el('span', undefined, { style: 'display:inline-flex;align-items:center;gap:6px;color:var(--tok-status-success)' });
      line.appendChild(icon('check', 15));
      line.appendChild(el('span', undefined, undefined, version ? `${t('updatesStatusLatest')} (v${version})` : t('updatesStatusLatest')));
      resultBox.appendChild(line);
    };
    const setChecking = (on: boolean) => {
      checkBtn.disabled = on;
      const label = checkBtn.querySelector('span:last-child');
      if (label) label.textContent = on ? t('updatesStatusChecking') : t('updatesCheckNow');
    };

    checkBtn.addEventListener('click', async () => {
      if (checkBtn.disabled) return;
      setChecking(true);
      const host = getHostBridge();
      if (host.has('checkForUpdates')) {
        try {
          const res = await host.checkForUpdates();
          if (res && res.error) {
            // The updater resolves (never rejects) on network/HTTP/parse failures.
            resultBox.textContent = `${t('updatesCheckFailed')}: ${friendlyErrorText(res.error)}`;
          } else if (res && res.hasUpdate) {
            resultBox.innerHTML = '';
            const headline = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;font-weight:600;color:var(--tok-status-success);margin-bottom:6px' });
            headline.appendChild(icon('sparkle', 15));
            headline.appendChild(el('span', undefined, undefined, `${t('updatesStatusAvailable')} (v${String(res.latestVersion ?? '')})`));
            resultBox.appendChild(headline);
            resultBox.appendChild(el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' }, 'פרטי העדכון זמינים בחלון ייעודי.'));

            const openUpdateDialog = () => {
              openUpdateAvailableDialog(res);
            };

            resultBox.appendChild(button('הצגת פרטי העדכון', {
              className: 'tok-btn tok-btn-primary tok-btn-sm',
              icon: 'download',
              onClick: openUpdateDialog
            }));
            // Open the dedicated update dialog immediately when a new version is found.
            openUpdateDialog();
          } else {
            showLatest(typeof res?.currentVersion === 'string' && res.currentVersion ? res.currentVersion : await getAppVersion());
          }
        } catch (err: any) {
          resultBox.textContent = `${t('updatesCheckFailed')}: ${friendlyErrorText(err)}`;
        }
      } else {
        await new Promise((r) => setTimeout(r, 300));
        showLatest(await getAppVersion());
      }
      setChecking(false);
    });

    // Offline / Air-Gapped USB Update Card
    const offlineCard = el('div', 'tok-card', { style: 'margin-top: 14px; display: flex; flex-direction: column; gap: 8px;' });
    const offlineHeader = el('div', undefined, { style: 'display: flex; align-items: center; gap: 8px;' });
    offlineHeader.appendChild(icon('folder', 16));
    offlineHeader.appendChild(el('span', undefined, { style: 'font-size: 13px; font-weight: 600;' }, t('updatesOfflineTitle')));
    offlineCard.appendChild(offlineHeader);
    offlineCard.appendChild(el('div', undefined, { style: 'font-size: 12px; color: var(--tok-text-secondary); line-height: 1.45;' }, t('updatesOfflineDesc')));

    const offlineActions = el('div', undefined, { style: 'display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px;' });
    const offlineResult = el('div', undefined, { style: 'font-size: 12px; margin-top: 6px; display: none;' });

    const selectFileBtn = button(t('updatesOfflineSelectFile'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      icon: 'folder',
      onClick: async () => {
        const host = getHostBridge();
        if (!host.has('showOpenDialog')) {
          offlineResult.style.display = 'block';
          offlineResult.style.color = 'var(--tok-status-error)';
          offlineResult.textContent = t('desktopOnlyFeature');
          return;
        }
        try {
          const filePath = await host.showOpenDialog({
            filters: [
              { name: 'TypesetOK Installer (*.exe, *.AppImage, *.dmg)', extensions: ['exe', 'AppImage', 'dmg'] },
              { name: 'All Files (*.*)', extensions: ['*'] }
            ]
          });
          if (!filePath) return;
          offlineResult.style.display = 'block';
          offlineResult.innerHTML = '';
          const inspect = host.has('inspectOfflineUpdate') ? await host.inspectOfflineUpdate(filePath) : null;
          if (inspect && inspect.version) {
            const info = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px;padding:10px;background:var(--tok-bg-surface-2);border-radius:6px;' });
            const titleRow = el('div', undefined, { style: 'display:flex;justify-content:space-between;align-items:center;' });
            const statusText = tf('updatesOfflineSelected', { file: inspect.fileName, ver: inspect.version });
            titleRow.appendChild(el('span', undefined, { style: 'color: var(--tok-status-success); font-weight: 600;' }, statusText));
            if (inspect.fileSize) {
              titleRow.appendChild(el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-secondary);' }, `${(inspect.fileSize / (1024 * 1024)).toFixed(1)} MB`));
            }
            info.appendChild(titleRow);

            if (inspect.statusDescriptionHebrew) {
              info.appendChild(el('span', undefined, { style: 'color: var(--tok-text-secondary); font-size: 11px;' }, inspect.statusDescriptionHebrew));
            }

            info.appendChild(button(t('updatesOfflineApply'), {
              className: 'tok-btn tok-btn-primary tok-btn-sm',
              icon: 'check',
              onClick: async () => {
                const res = await host.applyUpdate(filePath);
                if (res && !res.success) {
                  this.callbacks.showToast(res.error ? friendlyErrorText(res.error) : t('actionFailed'));
                }
              }
            }));
            offlineResult.appendChild(info);
          } else {
            offlineResult.style.color = 'var(--tok-status-warning)';
            offlineResult.textContent = t('updatesOfflineFileInvalid');
          }
        } catch (err: any) {
          offlineResult.style.display = 'block';
          offlineResult.style.color = 'var(--tok-status-error)';
          offlineResult.textContent = `${t('actionFailed')}: ${friendlyErrorText(err)}`;
        }
      }
    });

    const scanUsbBtn = button(t('updatesOfflineScanUsb'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      icon: 'refresh',
      onClick: async () => {
        const host = getHostBridge();
        if (!host.has('scanUsbUpdates')) {
          offlineResult.style.display = 'block';
          offlineResult.style.color = 'var(--tok-status-error)';
          offlineResult.textContent = t('desktopOnlyFeature');
          return;
        }
        try {
          offlineResult.style.display = 'block';
          offlineResult.style.color = 'var(--tok-text-secondary)';
          offlineResult.textContent = t('updatesStatusChecking');
          const candidates = await host.scanUsbUpdates();
          offlineResult.innerHTML = '';
          if (!candidates || candidates.length === 0) {
            offlineResult.textContent = t('updatesOfflineNoFilesFound');
          } else {
            const list = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px;' });
            for (const cand of candidates) {
              const row = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:var(--tok-bg-surface-2);border-radius:6px;' });
              const left = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px;' });
              
              const titleLine = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;' });
              const title = tf('updatesOfflineFoundOnUsb', { ver: cand.version || '', drive: cand.driveLetter || 'USB' });
              titleLine.appendChild(el('span', undefined, { style: 'font-weight: 600;' }, title));
              if (cand.isRecommended) {
                titleLine.appendChild(el('span', 'tok-badge tok-badge-success', undefined, t('updatesOfflineRecommended')));
              }
              left.appendChild(titleLine);

              const subText = `${cand.fileName} • ${(cand.fileSize / (1024 * 1024)).toFixed(1)} MB ${cand.modifiedAt ? '• ' + cand.modifiedAt : ''}`;
              left.appendChild(el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-secondary);' }, subText));
              row.appendChild(left);

              row.appendChild(button(t('updatesOfflineApply'), {
                className: `tok-btn ${cand.isRecommended ? 'tok-btn-primary' : 'tok-btn-secondary'} tok-btn-sm`,
                icon: 'check',
                onClick: async () => {
                  const res = await host.applyUpdate(cand.filePath);
                  if (res && !res.success) {
                    this.callbacks.showToast(res.error ? friendlyErrorText(res.error) : t('actionFailed'));
                  }
                }
              }));
              list.appendChild(row);
            }
            offlineResult.appendChild(list);
          }
        } catch (err: any) {
          offlineResult.style.color = 'var(--tok-status-error)';
          offlineResult.textContent = `${t('actionFailed')}: ${friendlyErrorText(err)}`;
        }
      }
    });

    offlineActions.appendChild(selectFileBtn);
    offlineActions.appendChild(scanUsbBtn);
    offlineCard.appendChild(offlineActions);
    offlineCard.appendChild(offlineResult);
    container.appendChild(offlineCard);
  }

  // --- Plugins ---
  private renderPluginsTab(container: HTMLElement): void {
    container.appendChild(this.tabHeader(t('pluginsInstalled'), t('pluginsSettingsDesc')));

    // Action Toolbar (Open Folder, Reload, Disable All)
    const actions = el('div', 'tok-settings-actions-row');
    actions.appendChild(button(t('pluginsOpenFolder'), {
      icon: 'folder',
      attrs: { 'data-focus-key': 'plugins-folder' },
      onClick: () => {
        this.callbacks.pluginEngine.openPluginsFolder().catch((e: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
        });
      }
    }));
    const reload = button(t('pluginsReload'), { icon: 'refresh', attrs: { 'data-focus-key': 'plugins-reload' } });
    reload.addEventListener('click', async () => {
      reload.disabled = true;
      try {
        await this.callbacks.pluginEngine.loadPlugins();
        this.callbacks.showToast(t('pluginsReloaded'));
      } catch (e: any) {
        this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
      }
      if (this.isVisible && this.activeTab === 'plugins' && this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
      else reload.disabled = false;
    });
    actions.appendChild(reload);

    const disableAll = button(t('pluginsDisableAll'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      attrs: { 'data-focus-key': 'plugins-disable-all' },
      onClick: async () => {
        const plugins = this.callbacks.pluginEngine.getPlugins();
        for (const p of plugins) {
          if (p.enabled) {
            await this.callbacks.pluginEngine.togglePlugin(p.id, false);
          }
        }
        this.callbacks.showToast(t('pluginsAllDisabled'));
        if (this.isVisible && this.activeTab === 'plugins' && this.scrollPanel) this.renderTabContent(this.scrollPanel, true);
      }
    });
    actions.appendChild(disableAll);
    container.appendChild(actions);

    const plugins = this.callbacks.pluginEngine.getPlugins();
    if (plugins.length === 0) {
      const emptyCard = el('div', 'tok-settings-section', {
        style: 'text-align:center;padding:36px 20px;align-items:center;color:var(--tok-text-secondary)'
      });
      const iconWrap = el('div', undefined, { style: 'color:var(--tok-text-muted);opacity:0.7' });
      iconWrap.appendChild(icon('plugin', 32));
      emptyCard.appendChild(iconWrap);
      emptyCard.appendChild(el('strong', undefined, { style: 'font-size:14px;color:var(--tok-text-primary)' }, t('pluginsNoPlugins')));
      emptyCard.appendChild(el('p', undefined, { style: 'font-size:12px;max-width:420px;line-height:1.5;color:var(--tok-text-muted);margin:0;' },
        'מערכת התוספים של TypesetOK תומכת בהרחבות מותאמות אישית ב-TypeScript (.ts) ו-JavaScript (.js) עם API מלא לעריכת מסמך, עברית, ממשק, קנבס, אירועים, אחסון וייצוא.'
      ));
      emptyCard.appendChild(button(t('pluginsOpenFolder'), {
        className: 'tok-btn tok-btn-primary tok-btn-sm',
        icon: 'folder',
        onClick: () => {
          this.callbacks.pluginEngine.openPluginsFolder().catch((e: any) => {
            this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
          });
        }
      }));
      container.appendChild(emptyCard);
      return;
    }

    const list = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px' });
    for (const plugin of plugins) {
      const card = el('div', 'tok-card tok-plugin-card');
      const main = el('div', 'tok-plugin-main');
      const name = el('div', 'tok-plugin-name');
      name.appendChild(el('span', undefined, undefined, plugin.name));
      name.appendChild(el('span', 'tok-tag', undefined, plugin.sourceType.toUpperCase()));
      name.appendChild(el('span', undefined, { style: 'font-size:12px;font-weight:400;color:var(--tok-text-muted)', dir: 'ltr' }, `v${plugin.version}`));

      main.appendChild(name);
      main.appendChild(el('div', 'tok-plugin-desc', undefined, plugin.description));

      if (plugin.permissions && plugin.permissions.length > 0) {
        const permsWrap = el('div', undefined, { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;' });
        for (const perm of plugin.permissions) {
          let label: string = perm;
          if (perm === 'document:read') label = t('pluginsPermDocRead');
          else if (perm === 'document:write') label = t('pluginsPermDocWrite');
          else if (perm === 'ui:commands') label = t('pluginsPermCommands');
          else if (perm === 'ui:notifications') label = t('pluginsPermNotifications');
          else if (perm === 'ui:modals') label = t('pluginsPermModals');
          else if (perm === 'canvas:read' || perm === 'canvas:navigate') label = t('pluginsPermCanvas');
          else if (perm === 'network:fetch') label = t('pluginsPermNetwork');

          permsWrap.appendChild(el('span', 'tok-tag', { style: 'font-size:11px;opacity:0.85;' }, label));
        }
        main.appendChild(permsWrap);
      }

      if (plugin.error) {
        main.appendChild(el('div', 'tok-plugin-error', undefined, `${t('pluginsLoadError')}: ${plugin.error}`));
      }
      card.appendChild(main);

      const isCurrentEnabled = plugin.enabled;
      const state = el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' }, isCurrentEnabled ? t('pluginsEnabled') : t('pluginsDisabled'));
      card.appendChild(state);

      const sw = el('button', 'tok-switch', {
        type: 'button',
        role: 'switch',
        'aria-checked': String(isCurrentEnabled),
        'aria-label': plugin.name,
        disabled: !!plugin.error,
        'data-focus-key': `plugin-${plugin.id}`
      });
      sw.addEventListener('click', async () => {
        const wanted = sw.getAttribute('aria-checked') !== 'true';
        sw.disabled = true;
        try {
          await this.callbacks.pluginEngine.togglePlugin(plugin.id, wanted);
          sw.setAttribute('aria-checked', String(wanted));
          state.textContent = wanted ? t('pluginsEnabled') : t('pluginsDisabled');
          this.callbacks.showToast(`${plugin.name}: ${onOff(wanted)}`);
        } catch (e: any) {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(e)}`);
        } finally {
          sw.disabled = false;
        }
      });
      card.appendChild(sw);
      list.appendChild(card);
    }
    container.appendChild(list);
  }

  private renderAiTab(container: HTMLElement): void {
    const host = getHostBridge();
    const isDesktop = host.isDesktop && host.has('setSetting');
    const persistSetting = async (key: string, value: string, secret = false): Promise<void> => {
      if (isDesktop) {
        await host.setSetting(key, value);
      } else if (!secret) {
        hostSettings.set(key, value);
      }
    };
    const removeSetting = async (key: string, secret = false): Promise<void> => {
      if (isDesktop) {
        await host.removeSetting(key);
      } else if (!secret) {
        hostSettings.remove(key);
      }
    };

    container.appendChild(this.tabHeader(t('aiSettingsTitle'), t('aiSettingsDesc')));

    const statusMount = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:16px;' });
    statusMount.appendChild(el('div', undefined, { style: 'font-size:13px;color:var(--tok-text-muted);' }, t('aiLoadingConfig')));
    container.appendChild(statusMount);

    const buildForm = (cfg: import('../platform/hostBridge.js').AiConfigView) => {
      if (this.activeTab !== 'ai' || !this.isVisible) return;
      statusMount.replaceChildren();

      let curEnabled = cfg.enabled;
      let curProvider: import('../platform/hostBridge.js').AiProvider = cfg.provider;
      let curBaseUrl = cfg.baseUrl;
      let curModel = cfg.model;

      const defaultUrlFor = (p: string): string => {
        switch (p) {
          case 'lm_studio': return 'http://127.0.0.1:1234/v1';
          case 'openai': return 'https://api.openai.com';
          case 'openai_compatible': return 'https://openrouter.ai/api/v1';
          case 'anthropic': return 'https://api.anthropic.com';
          case 'gemini': return 'https://generativelanguage.googleapis.com';
          default: return 'http://127.0.0.1:11434';
        }
      };

      const defaultModelPlaceholderFor = (p: string): string => {
        switch (p) {
          case 'lm_studio': return 'local-model';
          case 'openai': return 'gpt-6.2-sol';
          case 'openai_compatible': return 'google/gemini-4-neon';
          case 'anthropic': return 'claude-sonnet-5-5';
          case 'gemini': return 'gemini-helium';
          default: return 'qwen3.5:9b';
        }
      };

      const suggestedModelsFor = (p: string): string[] => {
        switch (p) {
          case 'ollama': return ['qwen3.5:9b', 'qwen3.8:27b', 'gemma4:12b', 'gemma4:e4b'];
          case 'lm_studio': return [];
          case 'openai': return ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'];
          case 'openai_compatible': return ['google/gemini-4-neon', 'anthropic/claude-sonnet-5-5', 'openai/gpt-6.2-sol'];
          case 'anthropic': return ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'];
          case 'gemini': return ['gemini-helium', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.5-flash-lite'];
          default: return [];
        }
      };

      const knownDefaults = new Set([
        'http://127.0.0.1:11434',
        'http://127.0.0.1:1234/v1',
        'https://api.openai.com',
        'https://openrouter.ai/api/v1',
        'https://api.anthropic.com',
        'https://generativelanguage.googleapis.com',
      ]);

      // 1. Activation Card
      const enableBox = el('div');
      enableBox.appendChild(switchRow(t('aiEnableToggle'), curEnabled, (checked) => {
        curEnabled = checked;
        void persistSetting('tok_ai_enabled', String(checked)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      }));
      statusMount.appendChild(this.sectionCard(t('aiGeneralGroup'), enableBox));

      // 2. Provider & Connection Card
      const providerCard = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:14px;' });

      const baseUrlInput = el('input', 'tok-input', {
        type: 'url',
        dir: 'ltr',
        placeholder: defaultUrlFor(curProvider),
        style: 'width:100%;',
      }) as HTMLInputElement;
      baseUrlInput.value = curBaseUrl;

      const modelListId = 'tok-ai-models-datalist';
      const modelsDatalist = el('datalist', undefined, { id: modelListId });
      const populateSuggestedModels = (p: string, discovered: string[] = []) => {
        modelsDatalist.replaceChildren();
        const merged = Array.from(new Set([...discovered, ...suggestedModelsFor(p)]));
        for (const m of merged) {
          modelsDatalist.appendChild(el('option', undefined, { value: m }));
        }
      };
      populateSuggestedModels(curProvider);

      const modelInput = el('input', 'tok-input', {
        type: 'text',
        dir: 'ltr',
        list: modelListId,
        placeholder: defaultModelPlaceholderFor(curProvider),
        style: 'width:100%;',
      }) as HTMLInputElement;
      modelInput.value = curModel;

      const keyRow = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;' });
      const keyInputWrap = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
      const apiKeyInput = el('input', 'tok-input', {
        type: 'password',
        dir: 'ltr',
        autocomplete: 'off',
        placeholder: cfg.hasApiKey && cfg.apiKeyHint ? tf('aiApiKeySavedHint', { hint: cfg.apiKeyHint }) : t('aiApiKeyPlaceholder'),
        style: 'flex:1;min-width:0;',
      }) as HTMLInputElement;
      const saveKeyBtn = button(t('aiSaveApiKey'), {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          const val = apiKeyInput.value.trim();
          if (!val) return;
          void persistSetting('tok_ai_api_key', val, true)
            .then(() => {
              apiKeyInput.value = '';
              this.callbacks.showToast(t('aiApiKeySavedToast'));
              this.renderTabContent(container, true);
            })
            .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
        },
      });
      const clearKeyBtn = button(t('aiClearApiKey'), {
        className: 'tok-btn tok-btn-sm',
        attrs: { disabled: !cfg.hasApiKey },
        onClick: () => {
          void removeSetting('tok_ai_api_key', true)
            .then(() => {
              this.callbacks.showToast(t('aiApiKeyClearedToast'));
              this.renderTabContent(container, true);
            })
            .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
        },
      });
      keyInputWrap.append(apiKeyInput, saveKeyBtn, clearKeyBtn);
      keyRow.appendChild(keyInputWrap);
      keyRow.appendChild(el('span', undefined, { style: 'font-size:11.5px;color:var(--tok-text-muted);' }, t('aiApiKeyLocalNote')));

      const updateKeyVisibility = () => {
        const isLocal = curProvider === 'ollama' || curProvider === 'lm_studio';
        keyRow.style.display = isLocal ? 'none' : 'flex';
      };

      const providerSelect = selectField(t('aiProviderLabel'), [
        { value: 'ollama', label: t('aiProviderOllama') },
        { value: 'lm_studio', label: t('aiProviderLmStudio') },
        { value: 'openai', label: t('aiProviderOpenAi') },
        { value: 'anthropic', label: t('aiProviderAnthropic') },
        { value: 'gemini', label: t('aiProviderGemini') },
        { value: 'openai_compatible', label: t('aiProviderOpenAiCompatible') },
      ], curProvider, (val) => {
        curProvider = val as import('../platform/hostBridge.js').AiProvider;
        void persistSetting('tok_ai_provider', curProvider).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
        const nextDefault = defaultUrlFor(curProvider);
        const curVal = baseUrlInput.value.trim();
        if (!curVal || knownDefaults.has(curVal)) {
          baseUrlInput.value = nextDefault;
          curBaseUrl = nextDefault;
          void persistSetting('tok_ai_base_url', nextDefault);
        }
        baseUrlInput.placeholder = nextDefault;
        modelInput.placeholder = defaultModelPlaceholderFor(curProvider);
        populateSuggestedModels(curProvider);
        updateKeyVisibility();
        refreshPresetActive();
      }) as HTMLSelectElement;

      const presetsRow = el('div', 'tok-settings-presets');
      const presetChips: Array<{ btn: HTMLButtonElement; provider: string; baseUrl: string }> = [];
      const providerPresets: Array<{
        label: string;
        provider: import('../platform/hostBridge.js').AiProvider;
        baseUrl: string;
        modelPlaceholder: string;
      }> = [
        { label: 'Ollama', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', modelPlaceholder: 'qwen3.5:9b' },
        { label: 'LM Studio', provider: 'lm_studio', baseUrl: 'http://127.0.0.1:1234/v1', modelPlaceholder: 'local-model' },
        { label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com', modelPlaceholder: 'gpt-6.2-sol' },
        { label: 'Anthropic', provider: 'anthropic', baseUrl: 'https://api.anthropic.com', modelPlaceholder: 'claude-sonnet-5-5' },
        { label: 'Gemini', provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', modelPlaceholder: 'gemini-helium' },
        { label: 'OpenRouter', provider: 'openai_compatible', baseUrl: 'https://openrouter.ai/api/v1', modelPlaceholder: 'google/gemini-4-neon' },
      ];
      const refreshPresetActive = () => {
        for (const item of presetChips) {
          const active = curProvider === item.provider && baseUrlInput.value.trim() === item.baseUrl;
          item.btn.classList.toggle('is-active', active);
        }
      };
      for (const preset of providerPresets) {
        const chip = button(preset.label, {
          className: 'tok-settings-preset-chip',
          onClick: () => {
            curProvider = preset.provider;
            curBaseUrl = preset.baseUrl;
            providerSelect.value = preset.provider;
            baseUrlInput.value = preset.baseUrl;
            baseUrlInput.placeholder = preset.baseUrl;
            modelInput.placeholder = preset.modelPlaceholder;
            populateSuggestedModels(curProvider);
            updateKeyVisibility();
            refreshPresetActive();
            void persistSetting('tok_ai_provider', curProvider).catch(() => {});
            void persistSetting('tok_ai_base_url', curBaseUrl).catch(() => {});
          },
        }) as HTMLButtonElement;
        presetChips.push({ btn: chip, provider: preset.provider, baseUrl: preset.baseUrl });
        presetsRow.appendChild(chip);
      }

      const connGrid = el('div', 'tok-settings-grid-2');
      connGrid.appendChild(group(t('aiProviderLabel'), providerSelect));
      connGrid.appendChild(group(t('aiPresetsGroup'), presetsRow));
      providerCard.appendChild(connGrid);

      baseUrlInput.addEventListener('change', () => {
        curBaseUrl = baseUrlInput.value.trim();
        refreshPresetActive();
        void persistSetting('tok_ai_base_url', curBaseUrl).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      modelInput.addEventListener('change', () => {
        curModel = modelInput.value.trim();
        void persistSetting('tok_ai_model', curModel).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      const urlModelGrid = el('div', 'tok-settings-grid-2');
      urlModelGrid.appendChild(group(t('aiBaseUrlLabel'), baseUrlInput));
      const modelWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
      modelWrap.append(modelInput, modelsDatalist, el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-muted);' }, t('aiModelHint')));
      urlModelGrid.appendChild(group(t('aiModelLabel'), modelWrap));
      providerCard.appendChild(urlModelGrid);

      providerCard.appendChild(keyRow);
      updateKeyVisibility();
      refreshPresetActive();

      // Connection test + live model discovery
      const testRow = el('div', 'tok-settings-actions-row');
      const testResult = el('span', undefined, { dir: 'auto', style: 'font-size:12px;color:var(--tok-text-secondary);' });
      const testBtn = button(t('aiTestConnection'), {
        className: 'tok-btn tok-btn-primary tok-btn-sm',
        icon: 'refresh',
        onClick: async () => {
          if (!host.has('aiTestConnection') || !host.aiTestConnection) {
            testResult.textContent = t('aiHostUnavailable');
            return;
          }
          testBtn.disabled = true;
          testResult.style.color = 'var(--tok-text-secondary)';
          testResult.textContent = t('aiTestingConnection');
          try {
            const res = await host.aiTestConnection({
              provider: curProvider,
              baseUrl: baseUrlInput.value.trim(),
              apiKey: apiKeyInput.value.trim() || undefined,
            });
            populateSuggestedModels(curProvider, res.models);
            if (res.ok) {
              testResult.style.color = 'var(--tok-status-ok,#166534)';
              testResult.textContent = tf('aiConnectionOk', { count: res.models.length });
              if (!modelInput.value.trim() && res.models.length > 0) {
                modelInput.value = res.models[0];
                curModel = res.models[0];
                void persistSetting('tok_ai_model', curModel);
              }
            } else {
              testResult.style.color = 'var(--tok-status-error,#b91c1c)';
              testResult.textContent = res.error ? friendlyErrorText(res.error) : t('actionFailed');
            }
          } catch (err: any) {
            testResult.style.color = 'var(--tok-status-error,#b91c1c)';
            testResult.textContent = friendlyErrorText(err);
          } finally {
            testBtn.disabled = false;
          }
        },
      }) as HTMLButtonElement;
      testRow.append(testBtn, testResult);
      providerCard.appendChild(testRow);

      statusMount.appendChild(this.sectionCard(t('aiConnectionGroup'), providerCard));

      // 3. Collapsible Advanced Model Settings Card
      const advDetails = el('details', 'tok-settings-details');
      advDetails.appendChild(el('summary', undefined, undefined, t('aiAdvancedGroup')));
      const advBox = el('div', 'tok-settings-details-body');
      const advGrid = el('div', 'tok-settings-grid-4');

      const tempInput = el('input', 'tok-input', {
        type: 'number', min: '0', max: '1.5', step: '0.05', dir: 'ltr', style: 'width:100%;',
      }) as HTMLInputElement;
      tempInput.value = String(cfg.temperature ?? 0.2);
      tempInput.addEventListener('change', () => {
        const val = Number(tempInput.value);
        if (!Number.isFinite(val)) return;
        const clamped = Math.min(1.5, Math.max(0, val));
        tempInput.value = String(clamped);
        void persistSetting('tok_ai_temperature', String(clamped)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      const timeoutInput = el('input', 'tok-input', {
        type: 'number', min: '15', max: '300', step: '5', dir: 'ltr', style: 'width:100%;',
      }) as HTMLInputElement;
      timeoutInput.value = String(cfg.timeoutSecs ?? 90);
      timeoutInput.addEventListener('change', () => {
        const val = Math.round(Number(timeoutInput.value));
        if (!Number.isFinite(val)) return;
        const clamped = Math.min(300, Math.max(15, val));
        timeoutInput.value = String(clamped);
        void persistSetting('tok_ai_timeout_secs', String(clamped)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      const numCtxInput = el('input', 'tok-input', {
        type: 'number', min: '4096', max: '131072', step: '2048', dir: 'ltr', style: 'width:100%;',
      }) as HTMLInputElement;
      numCtxInput.value = String(cfg.numCtx ?? 16384);
      numCtxInput.addEventListener('change', () => {
        const val = Math.round(Number(numCtxInput.value));
        if (!Number.isFinite(val)) return;
        const clamped = Math.min(131072, Math.max(4096, val));
        numCtxInput.value = String(clamped);
        void persistSetting('tok_ai_num_ctx', String(clamped)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      const maxTokensInput = el('input', 'tok-input', {
        type: 'number', min: '256', max: '32768', step: '256', dir: 'ltr', style: 'width:100%;',
      }) as HTMLInputElement;
      maxTokensInput.value = String(cfg.maxTokens ?? 4096);
      maxTokensInput.addEventListener('change', () => {
        const val = Math.round(Number(maxTokensInput.value));
        if (!Number.isFinite(val)) return;
        const clamped = Math.min(32768, Math.max(256, val));
        maxTokensInput.value = String(clamped);
        void persistSetting('tok_ai_max_tokens', String(clamped)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });

      advGrid.append(
        group(t('aiTemperatureLabel'), tempInput),
        group(t('aiTimeoutLabel'), timeoutInput),
        group(t('aiNumCtxLabel'), numCtxInput),
        group(t('aiMaxTokensLabel'), maxTokensInput)
      );
      advBox.appendChild(advGrid);
      advBox.appendChild(el('div', 'tok-settings-divider'));

      advBox.appendChild(switchRow(t('aiCompactManifestToggle'), Boolean(cfg.compactManifest), (checked) => {
        void persistSetting('tok_ai_compact_manifest', String(checked)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      }));

      advBox.appendChild(switchRow(t('aiAutoRepairToggle'), cfg.autoRepair !== false, (checked) => {
        void persistSetting('tok_ai_auto_repair', String(checked)).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      }));

      const sysPromptInput = el('textarea', 'tok-input', {
        rows: '2', dir: 'auto', placeholder: t('aiSystemPromptPlaceholder'),
        style: 'width:100%;resize:vertical;font-size:12px;line-height:1.5;',
      }) as HTMLTextAreaElement;
      sysPromptInput.value = cfg.systemPrompt || '';
      sysPromptInput.addEventListener('change', () => {
        void persistSetting('tok_ai_system_prompt', sysPromptInput.value.trim()).catch((err: any) => {
          this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`);
        });
      });
      advBox.appendChild(group(t('aiSystemPromptLabel'), sysPromptInput));
      advDetails.appendChild(advBox);
      statusMount.appendChild(advDetails);

      // 4. Secured Local Agent API + MCP/ACP Card
      if (host.has('agentApiGetStatus') && host.agentApiGetStatus) {
        const agentMount = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:12px;' });
        statusMount.appendChild(this.sectionCard(t('agentApiGroup'), agentMount, t('agentApiDesc')));

        let freshlyRotatedToken: string | null = null;
        const renderAgent = (st: import('../platform/hostBridge.js').AgentApiStatus) => {
          if (this.activeTab !== 'ai' || !this.isVisible) return;
          agentMount.replaceChildren();

          const stateLine = el('div', undefined, {
            style: `font-size:12px;font-weight:600;color:${st.running ? 'var(--tok-status-ok,#166534)' : 'var(--tok-text-muted)'};`,
          }, st.running ? tf('agentApiStatusRunning', { url: st.endpointUrl }) : t('agentApiStatusStopped'));
          agentMount.appendChild(stateLine);

          if (st.lastError) {
            agentMount.appendChild(el('div', undefined, {
              dir: 'auto',
              style: 'font-size:12px;color:var(--tok-status-error,#b91c1c);',
            }, st.lastError));
          }

          agentMount.appendChild(switchRow(t('agentApiEnable'), st.enabled, (checked) => {
            void host.agentApiConfigure?.({ enabled: checked })
              .then(renderAgent)
              .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
          }));
          agentMount.appendChild(switchRow(t('agentApiAllowWrites'), st.allowWrites !== false, (checked) => {
            void host.agentApiConfigure?.({ allowWrites: checked })
              .then(renderAgent)
              .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
          }));
          agentMount.appendChild(switchRow(t('agentApiAutoApprove'), st.autoApprove !== false, (checked) => {
            void host.agentApiConfigure?.({ autoApprove: checked })
              .then(renderAgent)
              .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
          }));

          const isEn = i18n.getLanguage() === 'en';
          const scopeLabels: Record<string, string> = isEn
            ? {
                auto: 'Auto-approve enabled',
                ask: 'Ask on first write',
                session: 'Approved for current session',
                token: 'Permanently approved for token',
                read_only: 'Denied (read-only for session)',
              }
            : {
                auto: 'אישור אוטומטי פעיל',
                ask: 'שאל בפעולת כתיבה ראשונה',
                session: 'אושר לסשן הנוכחי',
                token: 'אושר קבוע לטוקן',
                read_only: 'נדחה (קריאה בלבד לסשן)',
              };
          const scopeRow = el('div', undefined, {
            style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 10px;border-radius:6px;background:var(--tok-surface-2);border:1px solid var(--tok-border-subtle);font-size:12px;',
          });
          scopeRow.appendChild(el('span', undefined, undefined,
            `${isEn ? 'Permission state' : 'מצב הרשאה'}: ${scopeLabels[st.approvalScope || 'ask'] || st.approvalScope || ''}`
          ));
          if (host.agentApiRevokeApproval && (st.approvalScope === 'session' || st.approvalScope === 'token' || st.approvalScope === 'read_only')) {
            scopeRow.appendChild(button(isEn ? 'Revoke' : 'בטל הרשאה', {
              className: 'tok-btn tok-btn-sm',
              onClick: () => {
                void host.agentApiRevokeApproval?.()
                  .then(renderAgent)
                  .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
              },
            }));
          }
          agentMount.appendChild(scopeRow);

          if (host.agentApiGetAuditLog) {
            const auditRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });
            const auditCount = st.auditLogCount ?? 0;
            const auditListBox = el('div', undefined, {
              style: 'display:none;max-height:160px;overflow:auto;padding:6px 8px;border:1px solid var(--tok-border-subtle);border-radius:6px;background:var(--tok-surface-2);font-size:11px;line-height:1.45;',
            });
            auditRow.appendChild(button(
              isEn ? `Audit log (${auditCount})` : `יומן פעולות אייג׳נט (${auditCount})`,
              {
                className: 'tok-btn tok-btn-sm',
                onClick: () => {
                  const showing = auditListBox.style.display !== 'none';
                  if (showing) {
                    auditListBox.style.display = 'none';
                    return;
                  }
                  void host.agentApiGetAuditLog?.().then((entries) => {
                    auditListBox.replaceChildren();
                    if (!entries.length) {
                      auditListBox.appendChild(el('div', undefined, { style: 'color:var(--tok-text-muted);' }, isEn ? 'No agent operations recorded yet.' : 'לא נרשמו פעולות עדיין.'));
                    } else {
                      for (const e of entries.slice(0, 40)) {
                        const dt = new Date(e.timestampMs).toLocaleTimeString();
                        const line = `[${dt}] ${e.source} · ${e.action} · ${e.status}${e.appliedCount !== undefined ? ` (${e.appliedCount})` : ''}${e.summary ? ` — ${e.summary}` : ''}`;
                        auditListBox.appendChild(el('div', undefined, { dir: 'auto', style: 'padding:2px 0;border-bottom:1px solid var(--tok-border-subtle,rgba(0,0,0,0.06));' }, line));
                      }
                    }
                    auditListBox.style.display = 'block';
                  }).catch(() => {});
                },
              }
            ));
            agentMount.appendChild(auditRow);
            agentMount.appendChild(auditListBox);
          }

          const portInput = el('input', 'tok-input', {
            type: 'number',
            min: '1024',
            max: '65535',
            dir: 'ltr',
            style: 'width:130px;',
          }) as HTMLInputElement;
          portInput.value = String(st.port);
          portInput.addEventListener('change', () => {
            const p = parseInt(portInput.value, 10);
            if (!Number.isFinite(p) || p < 1024 || p > 65535) return;
            void host.agentApiConfigure?.({ port: p })
              .then(renderAgent)
              .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
          });
          agentMount.appendChild(group(t('agentApiPortLabel'), portInput));

          const tokRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });
          tokRow.appendChild(button(t('agentApiRotateToken'), {
            className: 'tok-btn tok-btn-sm',
            icon: 'lock',
            onClick: () => {
              void host.agentApiRotateToken?.()
                .then((newTok) => {
                  freshlyRotatedToken = newTok;
                  return host.agentApiGetStatus?.();
                })
                .then((nextSt) => { if (nextSt) renderAgent(nextSt); })
                .catch((err: any) => this.callbacks.showToast(`${t('actionFailed')}: ${friendlyErrorText(err)}`));
            },
          }));
          if (st.hasToken && st.tokenHint) {
            tokRow.appendChild(el('code', undefined, { dir: 'ltr', style: 'font-size:11px;color:var(--tok-text-muted);' }, st.tokenHint));
          }
          agentMount.appendChild(tokRow);

          if (freshlyRotatedToken) {
            const onceBox = el('div', undefined, {
              style: 'display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--tok-border-strong);border-radius:6px;background:var(--tok-surface-2);',
            });
            onceBox.appendChild(el('span', undefined, { style: 'font-size:11px;' }, t('agentApiTokenOnceNote')));
            const onceRow = el('div', undefined, { style: 'display:flex;gap:6px;align-items:center;' });
            const tokField = el('input', 'tok-input', { type: 'text', readonly: true, dir: 'ltr', style: 'flex:1;font-family:monospace;font-size:11px;' }) as HTMLInputElement;
            tokField.value = freshlyRotatedToken;
            onceRow.append(tokField, button(t('agentApiCopyToken'), {
              className: 'tok-btn tok-btn-sm',
              onClick: () => {
                navigator.clipboard?.writeText(freshlyRotatedToken || '').then(
                  () => this.callbacks.showToast(t('agentApiTokenCopied')),
                  () => this.callbacks.showToast(t('actionFailed'))
                );
              },
            }));
            onceBox.appendChild(onceRow);
            agentMount.appendChild(onceBox);
          }

          const snippet = JSON.stringify({
            mcpServers: {
              'typesetok-stdio': {
                command: 'tok-cli',
                args: ['mcp'],
              },
              'typesetok-desktop': {
                url: `${st.endpointUrl}/mcp`,
                headers: { Authorization: 'Bearer <TOKEN>' },
              },
            },
          }, null, 2);
          const snippetDetails = el('details', undefined, { style: 'font-size:12px;' });
          snippetDetails.appendChild(el('summary', undefined, { style: 'cursor:pointer;color:var(--tok-text-secondary);' }, t('agentApiMcpSnippetLabel')));
          const pre = el('pre', undefined, { dir: 'ltr', style: 'margin:6px 0 0;padding:8px;border-radius:6px;background:var(--tok-bg-surface-1);font-size:11px;overflow:auto;' });
          pre.textContent = snippet;
          snippetDetails.appendChild(pre);
          agentMount.appendChild(snippetDetails);
        };

        void host.agentApiGetStatus().then(renderAgent).catch(() => {});
      }
    };

    if (host.has('aiGetConfig') && host.aiGetConfig) {
      void host.aiGetConfig().then(buildForm).catch((err: any) => {
        statusMount.replaceChildren(el('div', undefined, { style: 'font-size:13px;color:var(--tok-status-error,#b91c1c);' }, err?.message ?? String(err)));
      });
    } else {
      buildForm({
        enabled: hostSettings.get('tok_ai_enabled') === 'true',
        provider: (hostSettings.get('tok_ai_provider') as any) || 'ollama',
        baseUrl: hostSettings.get('tok_ai_base_url') || 'http://127.0.0.1:11434',
        model: hostSettings.get('tok_ai_model') || '',
        hasApiKey: false,
        apiKeyHint: null,
        temperature: Number(hostSettings.get('tok_ai_temperature') || '0.2') || 0.2,
        timeoutSecs: Number(hostSettings.get('tok_ai_timeout_secs') || '90') || 90,
        autoRepair: hostSettings.get('tok_ai_auto_repair') !== 'false',
        systemPrompt: hostSettings.get('tok_ai_system_prompt') || '',
        numCtx: Number(hostSettings.get('tok_ai_num_ctx') || '16384') || 16384,
        maxTokens: Number(hostSettings.get('tok_ai_max_tokens') || '4096') || 4096,
        compactManifest: hostSettings.get('tok_ai_compact_manifest') === 'true',
        saferModeActive: false,
        endpointBlockedBySafer: false,
      });
    }
  }
}
