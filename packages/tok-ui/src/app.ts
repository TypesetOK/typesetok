import { getAppVersion } from './appInfo';
import { remapSpansForVocalizedText } from './engine/nakdanLocal';
import { getHostBridge } from './platform/hostBridge.js';
import { hostSettings } from './platform/hostSettings.js';
import { TopSystemBar, WorkspaceMode } from './components/TopSystemBar';
import { StructureBar } from './components/StructureBar';
import { ContextualInspector, ManualMarkType } from './components/ContextualInspector';
import { ActionHud } from './components/ActionHud';
import { CommandPalette, PaletteItem } from './components/CommandPalette';
import { StatusBar } from './components/StatusBar';
import { GuidedTour, TourStep } from './components/GuidedTour';
import { SpreadCanvas, isRightHandPage, isRectoPage, groupIntoSpreads } from './components/SpreadCanvas';
import { ExportDialog, ExportOptions } from './components/ExportDialog';
import { WelcomeModal } from './components/WelcomeModal';
import { NewBookWizardModal, NewBookRequest, NewBookWizardOpenOptions, applyBookKindToParagraphs, bookKindSettings } from './components/NewBookWizardModal';
import { addRecentProject, getRecentProjects, updateProjectClosedTime, updateRecentProjectCover, updateRecentProjectLocation, removeRecentProject, isDemoProject, purgeAllDemoProjects, resolveTemplateIndex, buildCoverFieldsFromSettings } from './services/recentProjectsStore';
import { CustomTemplate } from './services/customTemplatesStore';
import type { SettingsModal } from './components/SettingsModal';
import type { AboutModal } from './components/AboutModal';
import type { UpdatesDrawer } from './components/UpdatesDrawer';
import type { MajorUpdateModal } from './components/MajorUpdateModal';
import type { UserGuideModal } from './components/UserGuideModal';
import type { TextStatsModal } from './components/TextStatsModal';
import { PreflightModal } from './components/PreflightModal';
import { PdfPreviewModal } from './components/PdfPreviewModal';
import { ImportTemplateModal } from './components/ImportTemplateModal';
import { analyzePageLayout, SuggestedSectionConfig } from './services/layoutAnalyzerBridge';
import { BatchImportModal, BatchImportLaunchOptions, createQueuedFileFromPath, createQueuedFileFromWebFile } from './components/BatchImportModal';
import { BatchQueuedFile, isSupportedImportFileName } from './engine/batchFileOrder';
import type { MissingFontsModal } from './components/MissingFontsModal';
import { readQueuedImportFile } from './services/importFileReader';
import type { CustomFlowModal, CustomFlowData } from './components/CustomFlowModal';
import type { StyleEditorModal } from './components/StyleEditorModal';
import type { CharacterStyleEditorModal } from './components/CharacterStyleEditorModal';
import type { OrnamentsPickerModal } from './components/OrnamentsPickerModal';
import type { TextCleanupModal } from './components/TextCleanupModal';
import type { NakdanModal } from './components/NakdanModal';
import type { NikudTransferModal } from './components/NikudTransferModal';
import type { TranslateModal, TranslateParagraphUpdate } from './components/TranslateModal';
import type { AiAssistantModal, AiDisplayMode } from './components/AiAssistantModal';
import type { AiWorkspacePanel } from './components/AiWorkspacePanel';
import {
  buildAiDocumentSnapshot,
  executeAiIrActions,
  describeAiIrOp,
  captureActivePageScreenshotBase64
} from './engine/aiIrExecutor';
import type { TocModal } from './components/TocModal';
import type { TorahIndexModal } from './components/TorahIndexModal';
import { SacredPagesModal } from './components/SacredPagesModal';
import type { OtzariaVerifyModal } from './components/OtzariaVerifyModal';
import type { MasterPagesModal } from './components/MasterPagesModal';
import type { ImagePropertiesModal } from './components/ImagePropertiesModal';
import type { TableEditorModal } from './components/TableEditorModal';
import type { VisualDiffModal } from './components/VisualDiffModal';
import type { PageLayoutBox } from './engine/typesetBridge';
import { LineQualityBar } from './components/LineQualityBar';
import { FocusModeBar } from './components/FocusModeBar';
import type { BookFlipView } from './components/BookFlipView';
import type { PrintSheetsModal } from './components/PrintSheetsModal';
import type { VersionTimelineModal } from './components/VersionTimelineModal';
import type { CoverWizardModal } from './components/CoverWizardModal';
import type { BookMockupModal } from './components/BookMockupModal';
import type { BookOptimizerModal } from './components/BookOptimizerModal';
import type { ProofReviewModal } from './components/ProofReviewModal';
import { nikudOffsetMapper } from './utils/nikudMarks.js';
import { WritingGoalTracker } from './services/writingGoal';
import { VersionTimelineStore, type NewVersionPoint } from './services/versionTimelineStore';
import type { OcrImportModal } from './components/OcrImportModal';
import type { CommunityStoreModal } from './components/CommunityStoreModal';
import { CleanupOptions, cleanupParagraphs } from './engine/textCleanup';
import { PluginEngine } from './plugins/PluginEngine';
import {
  StoryEditor,
  StoryParagraph,
  StorySelection,
  CharacterFormat,
  ParagraphStylePatch,
  OrnamentRefData,
  findVectorOrnament,
  getVectorOrnamentLabel,
  formatRangeInSpans,
  clearRangeInSpans
} from 'tok-story-editor';
import { otzariaService, buildLinkMetaFromMatch } from './services/otzariaService.js';
import { detectPrimaryTorahReference } from './services/otzariaRefDetector.js';
import { showOtzariaMatchModal } from './components/OtzariaMatchModal.js';
import { closeOtzariaContextMenu, ensureOtzariaStyles } from './components/OtzariaContextMenu.js';
import { installGlobalContextMenuGuard, closeAllContextMenus, showContextMenu, type ContextMenuEntry } from './components/ContextMenu.js';
import type { HyperlinkModal, InternalTargetOption } from './components/HyperlinkModal.js';
import {
  resolvePageParagraphRange,
  insertBlankPageParagraphs,
  duplicatePageParagraphs,
  deletePageParagraphs,
  swapAdjacentPageRanges,
} from './utils/pageOps.js';
import { PageDescriptor } from 'tok-viewer';
import { ViewMode, MultiFlowItem, StyleToken, DocumentSettings, TypographySettings } from './types';
import { StoryToolbar, type StoryAlignmentValue, type StoryDirectionValue } from './components/StoryToolbar';
import { createFindReplaceBar } from './app/findReplaceBar';
import { createStoryToolbar } from './app/storyToolbarBuilder';
import {
  computeComfortableEditorSurface,
  computeParagraphContrastBackdrop,
  getRelativeLuminance,
  parseCssColorToRgb
} from './utils/editorContrast';
import { i18n, t, tf } from './i18n';
import { themeManager } from './theme';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_REGULAR, getAvailableFonts, DOCUMENT_FONTS, getSafeFontStack, registerFontFamily, discoverSystemFonts, onFontsChanged } from './fonts';
import { el, icon, iconButton, button } from './ui';
import {
  MultiFlowDocumentState,
  DEFAULT_TALMUD_FLOWS,
  DEFAULT_PROSE_FLOWS,
  getDefaultFlowsForTemplate,
  getFlowsForTemplate,
  TemplateType,
  FlowPaginator
} from './engine/FlowPaginator';
import {
  documentStateToDocumentRoot,
  documentRootToDocumentState,
  documentRootToDocumentStateAsync,
  importResultToDocumentState,
  resolveParagraphUlid,
  stripHtmlTags
} from './engine/documentBridge';
import type { LineRunLookup, LineRunSource } from './engine/lineRuns';
import { importDocument, parseDocxXml, importBatchDocumentsAsync, BatchFileInput, BatchImportResult, ImportResult, createStoryParagraph } from './engine/textImporter';
import { documentRootToImportResult, type DocumentRootJson } from './engine/documentBridge';
import { layoutToPageDescriptors, PreflightReport, readTypesetResponse } from './engine/typesetBridge';

import { toHebrewGematria, formatGemaraDafAmud, formatPageNumber } from './gematria';
import { normalizeHebrew, normalizeQuotes, findHolyNames } from './plugins/hebrew-utils';
import { computeResponsiveSidebarWidths } from './utils/responsiveLayout';
export { toHebrewGematria };

/** Runs `fn` after the next paint, when the renderer is idle (max ~1s later). */
function runWhenIdle(fn: () => void): void {
  const w = window as any;
  requestAnimationFrame(() => {
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(fn, { timeout: 1000 });
    else setTimeout(fn, 0);
  });
}

/** Flow template chosen per imported source file, so re-opening it does not ask again. */
const IMPORT_TEMPLATE_STORAGE_KEY = 'tok_import_templates';
const IMPORT_TEMPLATE_IDS: readonly TemplateType[] = ['prose', 'notes', 'gemara', 'mikraot', 'bulletin'];

function readImportTemplates(): Record<string, string> {
  try {
    const parsed = JSON.parse(hostSettings.get(IMPORT_TEMPLATE_STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function rememberImportTemplate(filePath: string | undefined, templateId: TemplateType): void {
  if (!filePath) return;
  try {
    const all = readImportTemplates();
    all[filePath] = templateId;
    const keys = Object.keys(all);
    // Keep the map small: drop the oldest entries beyond 100 files.
    for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
    hostSettings.set(IMPORT_TEMPLATE_STORAGE_KEY, JSON.stringify(all));
  } catch (err) {
    console.warn('[TOK] Failed to remember import template:', err);
  }
}

function recallImportTemplate(filePath: string): TemplateType | null {
  const id = readImportTemplates()[filePath];
  return IMPORT_TEMPLATE_IDS.includes(id as TemplateType) ? (id as TemplateType) : null;
}

/** i18n keys for the display names of the multi-flow ids used by the structure bar. */
const FLOW_NAME_KEYS: Record<string, string> = {
  gemara: 'inspFlowGemara',
  main: 'inspFlowGemara',
  primary: 'inspFlowGemara',
  rashi: 'inspFlowRashi',
  tosafot: 'inspFlowTosafot',
  notes: 'inspFlowNotes'
};

/** Template id → document title shown in the top bar (document names, not UI text). */
const TEMPLATE_TITLES: Record<string, string> = {
  gemara: 'פרויקט דף גמרא.tok',
  mikraot: 'פרויקט מקראות גדולות.tok',
  prose: 'ספר קריאה וטקסט רציף.tok',
  notes: 'ספר עם הערות שוליים.tok',
  bulletin: 'עלון וקונטרס.tok'
};
const BLANK_TEMPLATE_TITLE = 'מסמך ריק.tok';
import { countWords, getParagraphWordCount, clearWordCountCache } from './textStats';
import { confirmDialog } from './components/ConfirmDialog';
import { ProblemReportModal, recordClientErrorLine } from './components/ProblemReportModal';
import { friendlyErrorText, extractRawErrorMessage } from './utils/friendlyErrors';
export { countWords, getParagraphWordCount, clearWordCountCache };

export class TypesetOkApp {
  private root: HTMLElement;
  private problemModal = new ProblemReportModal();
  private topBar!: TopSystemBar;
  private structureBar!: StructureBar;
  private canvas!: SpreadCanvas;
  private splitBookCanvas?: SpreadCanvas;
  private splitBookActive = false;
  private inspector!: ContextualInspector;
  private statusBar!: StatusBar;
  private guidedTour!: GuidedTour;
  private actionHud!: ActionHud;
  private commandPalette!: CommandPalette;
  private storyEditor!: StoryEditor;
  private inlineStoryEditor: StoryEditor | null = null;
  private inlineEditFlowId: string | null = null;
  private inlineSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private inlineOutsideClickHandler: ((e: MouseEvent) => void) | null = null;
  private storyContainer!: HTMLElement;
  private storyHeader!: HTMLElement;
  private storyScrollEl?: HTMLElement;
  private storyToolbar?: StoryToolbar;
  private storyFontPx = 19;
  private lastContrastState: { adjusted: boolean; ratio?: number } = { adjusted: false };
  private lastCanvasTarget: { flowId: string; paraId?: string; selectedText?: string } | null = null;
  private findBar?: HTMLElement;
  private findInput?: HTMLInputElement;
  private replaceInput?: HTMLInputElement;
  private splitDivider!: HTMLElement;

  private panelOpenBeforeSplit: boolean | null = null;
  private desiredStructureWidth = 236;
  private desiredInspectorWidth = 300;
  private customStructureWidth = false;
  private customInspectorWidth = false;
  private maxStructureDragWidth = 380;
  private maxInspectorDragWidth = 480;
  private documentTitle = '';
  private currentFilePath: string | null = null;
  private workbench!: HTMLElement;

  // Feature modals are built on first use (they are hidden at startup).
  private welcomeModalInstance?: WelcomeModal;
  private newBookWizardInstance?: NewBookWizardModal;
  private settingsModalInstance?: SettingsModal;
  private aboutModalInstance?: AboutModal;
  private updatesDrawerInstance?: UpdatesDrawer;
  private majorUpdateModalInstance?: MajorUpdateModal;
  private exportDialogInstance?: ExportDialog;
  private ornamentsPickerModalInstance?: OrnamentsPickerModal;
  private userGuideModalInstance?: UserGuideModal;
  private textStatsModalInstance?: TextStatsModal;
  private preflightModalInstance?: PreflightModal;
  private preflightWaivers: Array<{ code: string; reason: string }> = [];
  private pdfPreviewModalInstance?: PdfPreviewModal;
  private pdfPreviewRequestId = 0;
  private preflightReturnToExport = false;
  private lastPreviewOptions: ExportOptions | null = null;
  /** Export format and bleed the print check is evaluated against (follows the export dialog). */
  private exportPreflight: { standard: string; bleed: boolean } = { standard: 'pdfx1a', bleed: true };
  private importTemplateModalInstance?: ImportTemplateModal;
  private batchImportModalInstance?: BatchImportModal;
  private customFlowModalInstance?: CustomFlowModal;
  private styleEditorModalInstance?: StyleEditorModal;
  private characterStyleEditorModalInstance?: CharacterStyleEditorModal;
  private textCleanupModalInstance?: TextCleanupModal;
  private nakdanModalInstance?: NakdanModal;
  private nikudTransferModalInstance?: NikudTransferModal;
  private translateModalInstance?: TranslateModal;
  private aiAssistantModalInstance?: AiAssistantModal;
  private aiWorkspacePanelInstance?: AiWorkspacePanel;
  private aiWorkspacePanelPromise?: Promise<AiWorkspacePanel>;
  private aiDisplayMode: AiDisplayMode = 'modal';
  private aiUndoStack: Array<{
    documentState: MultiFlowDocumentState;
    documentTitle: string;
    activeFlowId: string;
  }> = [];
  private tocModalInstance?: TocModal;
  private torahIndexModalInstance?: TorahIndexModal;
  private sacredPagesModalInstance?: SacredPagesModal;
  private otzariaVerifyModalInstance?: OtzariaVerifyModal;
  private hyperlinkModalInstance?: HyperlinkModal;
  private hyperlinkModalPromise?: Promise<HyperlinkModal>;
  private selectedImageInfo: { assetPath: string; dpi: number; paragraphId?: string } | null = null;
  private masterPagesModalInstance?: MasterPagesModal;
  private imagePropertiesModalInstance?: ImagePropertiesModal;
  private tableEditorModalInstance?: TableEditorModal;
  private visualDiffModalInstance?: VisualDiffModal;
  private readonly writingGoal = new WritingGoalTracker();
  private readonly versionStore = new VersionTimelineStore();
  private lineQualityBar!: LineQualityBar;
  private focusBar!: FocusModeBar;
  private focusModeActive = false;
  private viewBeforeFocus: ViewMode = 'canvas';
  private ocrImportModalInstance?: OcrImportModal;
  private communityStoreModalInstance?: CommunityStoreModal;
  private missingFontsModalInstance?: MissingFontsModal;
  private pendingImportResult: { result: ImportResult; filePath?: string } | null = null;
  private isChangingActiveDocumentTemplate = false;
  private isCreatingNewDocument = false;
  private pluginEngine!: PluginEngine;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private autosaveInterval: ReturnType<typeof setInterval> | null = null;
  private isAutosaving = false;
  private isAutosaveEnabled = true;

  private hasOpenDocument = false;
  private currentViewMode: ViewMode = 'split';
  private pages: PageDescriptor[] = [];
  private activePageIndex = 0;
  private activeFlowId: string | null = null;
  private importedSourcePath = '';
  private activeFontFamily = 'Frank Ruhl Libre';
  private wordCountTimer: ReturnType<typeof setTimeout> | null = null;
  private repaginateTimer: ReturnType<typeof setTimeout> | null = null;
  private latestTypesetRequestId = 0;
  private activeTypesetAbortController: AbortController | null = null;
  private pendingModifiedNodeId: string | null | undefined = undefined;
  private pendingForceReset = false;
  private typesetInFlight = false;
  private queuedRepaginate = false;
  private queuedForceReset = false;
  private storyEditorDirty = false;
  private latestPreflightReport: PreflightReport | null = null;
  private cleanupContextMenuGuard: (() => void) | null = null;
  private documentState: MultiFlowDocumentState = {
    title: 'ספר קריאה וטקסט רציף.tok',
    templateType: 'prose',
    flows: { gemara: [], rashi: [], tosafot: [], notes: [] }
  };

  private onBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (this.documentTitle) {
      updateProjectClosedTime(this.documentTitle);
    }
    if (!getHostBridge().isDesktop && this.documentState?.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  };

  private onDocumentSelectionChange = (): void => {
    // Selections made inside the inspector's own inputs must not rebuild the inspector.
    const active = document.activeElement;
    if (active && this.inspector?.element.contains(active)) return;
    this.updateFormattingToolbarState();
  };

  private onWindowKeyDown = (e: KeyboardEvent): void => {
    this.handleGlobalKeyDown(e);
  };

  constructor(root: HTMLElement) {
    this.root = root;
    this.root.className = 'tok-workbench-root';
    this.root.dir = i18n.getDirection();
    this.root.style.display = 'flex';
    this.root.style.flexDirection = 'column';
    this.root.style.height = '100vh';
    this.root.style.overflow = 'hidden';
    this.root.style.background = 'var(--tok-bg-app)';
    this.root.style.color = 'var(--tok-text-primary)';
    this.root.style.fontFamily = 'var(--tok-font-system)';
    this.root.style.position = 'relative';

    // Apply theme & language
    themeManager.applyTheme();
    this.syncDensityDefaults(themeManager.getSettings().density);
    themeManager.onChange((settings) => {
      this.syncDensityDefaults(settings.density);
      if (this.hasOpenDocument) {
        this.syncResponsiveChrome();
        this.updateEditorContrast();
      }
    });

    // Purge any legacy sample or demo projects from storage immediately
    purgeAllDemoProjects();

    this.initUI();
    this.listenForNativeCloseRequest();

    i18n.onChange(() => this.applyLanguage());

    if (typeof window !== 'undefined') {
      (window as any).appInstance = this;
      (window as any).__tokIsDirty = false;
      window.addEventListener('beforeunload', this.onBeforeUnload);
      let resizeRaf = 0;
      window.addEventListener('resize', () => {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = 0;
          this.syncResponsiveChrome();
        });
      });
    }
  }

  private async loadUserInstalledFonts(): Promise<void> {
    try {
      const host = getHostBridge();
      if (!host.has('listUserFonts')) return;
      const fonts = await host.listUserFonts();
      if (!Array.isArray(fonts)) return;
      for (const item of fonts) {
        const family = item?.report?.family_name;
        if (!family || typeof family !== 'string') continue;
        registerFontFamily(family);
        const fontSrc = item.assetUrl
          ? `url('${item.assetUrl.replace(/'/g, "\\'")}') format('truetype')`
          : item.base64Data
            ? `url(data:font/ttf;base64,${item.base64Data}) format('truetype')`
            : '';
        if (fontSrc && typeof document !== 'undefined') {
          const styleId = `tok-custom-font-${family.replace(/[^a-z0-9_-]/gi, '_')}`;
          if (!document.getElementById(styleId)) {
            const st = document.createElement('style');
            st.id = styleId;
            st.textContent = `@font-face { font-family: '${family.replace(/'/g, "\\'")}'; src: ${fontSrc}; font-display: swap; }`;
            document.head.appendChild(st);
          }
        }
      }
    } catch {
      // Ignore user font load failures silently
    }
  }

  private initUI(): void {
    this.initPluginEngine();
    this.initTopBar();
    this.initWorkbenchShell();
    this.initInspector();
    this.initStatusAndHud();
    this.workbench.setAttribute('data-has-document', 'false');
    this.topBar.setHasOpenDocument(false);
    this.setWorkspaceMode(this.currentWorkspaceMode);
    this.initStartupState();
    this.cleanupContextMenuGuard?.();
    this.cleanupContextMenuGuard = installGlobalContextMenuGuard({
      onClipboardUnavailable: () => this.showToast(t('toastClipboardUnavailable'), true),
    });
  }

  private initPluginEngine(): void {
    // 1. Initialize Plugin Engine
    this.pluginEngine = new PluginEngine(
      (cmd) => this.commandPalette?.registerItem(cmd as any),
      (msg, isError) => this.showToast(msg, isError),
      (id) => this.commandPalette?.unregisterItem(id)
    );
    this.pluginEngine.setDelegate({
      getStory: () => (this.storyEditor ? this.storyEditor.getStory(true) : []),
      loadStory: (paragraphs) => {
        if (this.storyEditor) {
          this.storyEditor.loadStory(paragraphs, false);
          this.scheduleWordCountUpdate();
        }
      },
      getSelectedText: () => {
        const sel = window.getSelection();
        return sel ? sel.toString() : '';
      },
      replaceSelection: (text) => {
        if (this.storyEditor) {
          const view = (this.storyEditor as any).view;
          if (view?.state && view?.dispatch) {
            const { from, to } = view.state.selection;
            view.dispatch(view.state.tr.insertText(text, from, to));
            this.scheduleWordCountUpdate();
            return;
          }
        }
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          range.insertNode(document.createTextNode(text));
          this.scheduleWordCountUpdate();
        }
      },
      getDocumentTitle: () => this.documentTitle,
      getStats: () => {
        const story = this.storyEditor ? this.storyEditor.getStory(true) : [];
        const text = story.map((s) => s.text).join(' ');
        const wordCount = (text.match(/\S+/g) || []).length;
        return { wordCount, charCount: text.length, paragraphCount: story.length };
      },
      getViewMode: () => this.currentViewMode,
      setViewMode: (mode) => {
        this.setViewMode(mode);
        this.topBar?.setViewMode(mode);
      },
      getTheme: () => themeManager.getSettings().paletteId,
      getLanguage: () => i18n.getLanguage(),
      getPageCount: () => this.pages.length,
      getActivePageIndex: () => this.activePageIndex,
      scrollToPage: (idx) => this.canvas?.scrollToPage(idx),
      getZoom: () => (this.canvas ? this.canvas.getZoom() : 100),
      setZoom: (pct) => this.canvas?.setZoom(pct),
      toggleMarginsGuide: () => this.canvas?.toggleMarginsGuide(),
      toggleBaselineGuide: () => this.canvas?.toggleBaselineGuide(),
      exportPdf: () => this.handleSystemAction('export-pdf'),
      exportHtml: () => {
        const story = this.storyEditor ? this.storyEditor.getStory(true) : [];
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const body = story.map((p) => `<p class="${esc(p.styleId || '')}">${esc(p.text || '')}</p>`).join('\n');
        const html = `<!DOCTYPE html><html dir="${i18n.getDirection()}" lang="${i18n.getLanguage()}"><head><meta charset="utf-8"><title>${esc(this.documentTitle)}</title></head><body>\n${body}\n</body></html>`;
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(this.documentTitle || 'document').replace(/[\\/:*?"<>|]+/g, '_')}.html`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      on: (event, listener) => {
        const handler = (ev: Event) => {
          const detail = (ev as CustomEvent).detail;
          if (Array.isArray(detail)) listener(...detail);
          else if (detail !== undefined) listener(detail);
          else listener();
        };
        const domEvent = `tok-plugin:${event}`;
        window.addEventListener(domEvent, handler);
        return { dispose: () => window.removeEventListener(domEvent, handler) };
      },
    });
  }

  private initTopBar(): void {
    // 2. Top System Bar (Modern, seamless, no grey toolbar)
    this.topBar = new TopSystemBar({
      onMenuAction: (action, data) => this.handleSystemAction(action, data),
      onOpenCommandPalette: (anchorEl) => this.commandPalette.show(anchorEl),
      onViewModeChange: (mode) => this.setViewMode(mode),
      onWorkspaceModeChange: (mode) => this.setWorkspaceMode(mode),
      onExportPdf: () => this.handleSystemAction('export-pdf'),
      onOpenProjects: () => {
        if (this.hasOpenDocument) {
          this.closeDocument();
        } else {
          this.welcomeModal.show();
        }
      },
      onOpenSettings: () => this.settingsModal.show(),
      onOpenAbout: () => this.aboutModal.show(),
      onOpenWhatsNew: () => this.openWhatsNew(),
      onUndo: () => this.runEditCommand('undo'),
      onRedo: () => this.runEditCommand('redo'),
      onRenameDocument: (newTitle) => this.renameDocument(newTitle)
    });
    this.root.appendChild(this.topBar.element);
  }

  private initWorkbenchShell(): void {
    // 3. Main Workbench Perimeter
    this.workbench = document.createElement('div');
    this.workbench.className = 'tok-workbench-main';
    this.workbench.dir = i18n.getDirection();
    this.workbench.style.display = 'flex';
    this.workbench.style.flex = '1';
    this.workbench.style.overflow = 'hidden';
    this.workbench.style.position = 'relative';
    this.root.appendChild(this.workbench);

    // 3a. Right Side (Leading in RTL): Structure Bar with spacer & bottom Settings/About
    this.structureBar = new StructureBar({
      onSelectPage: (idx) => {
        this.canvas.scrollToPage(idx);
        this.updatePageStats(idx);
      },
      onAddPage: () => this.addNewPage(),
      onInsertBlankPageBefore: (idx) => this.insertBlankPageAt(idx, 'before'),
      onInsertBlankPageAfter: (idx) => this.insertBlankPageAt(idx, 'after'),
      onDuplicatePage: (idx) => this.duplicatePage(idx),
      onMovePage: (idx, dir) => this.movePage(idx, dir),
      onDeletePage: (idx) => this.deletePage(idx),
      onAddFlow: () => this.customFlowModal.show(),
      onSelectFlow: (flowId) => {
        this.switchActiveFlow(flowId);
        const name = this.flowDisplayName(flowId);
        this.showToast(tf('toastFlowSelected', { name }));
      },
      onSelectStyle: (styleId) => this.applyStyleToActiveParagraph(styleId),
      onEditStyle: (style) => this.styleEditorModal.show(style, this.structureBar.getFlows(), false, this.activeFlowId || 'gemara'),
      onCreateStyle: () => this.styleEditorModal.show(null, this.structureBar.getFlows(), true, this.activeFlowId || 'gemara'),
      onApplyStyleToFlow: (styleId, flowId) => this.applyStyleToEntireFlow(styleId, flowId),
      onSelectHeading: (item) => {
        if (item.targetParagraphId) {
          this.storyEditor?.focusParagraph?.(item.targetParagraphId);
        }
      },
      onInsertHeading: async () => {
        const host = getHostBridge();
        if (host.has('insertHeading')) {
          try {
            const res = await host.insertHeading({
              targetIndex: 0,
              node: { id: `heading-${Date.now().toString(36)}`, title: 'פרק חדש', level: 'Perek', children: [] }
            });
            this.syncOutlineFromResponse(res);
            this.showToast('נוספה כותרת חדשה לעץ');
          } catch (e) {
            this.showToast(friendlyErrorText(e), true);
          }
        }
      },
      onDeleteHeading: async (nodeId) => {
        const host = getHostBridge();
        if (host.has('deleteHeading')) {
          try {
            const res = await host.deleteHeading({ nodeId });
            this.syncOutlineFromResponse(res);
          } catch (e) {
            this.showToast(friendlyErrorText(e), true);
          }
        }
      },
      onReorderHeading: async (nodeId, newIndex) => {
        const host = getHostBridge();
        if (host.has('reorderHeading')) {
          try {
            const res = await host.reorderHeading({ nodeId, targetIndex: newIndex });
            this.syncOutlineFromResponse(res);
          } catch (e) {
            this.showToast(friendlyErrorText(e), true);
          }
        }
      },
      onRecalculateHeadings: async () => {
        const host = getHostBridge();
        if (host.has('recalculateHeadingNumbers')) {
          try {
            const res = await host.recalculateHeadingNumbers();
            this.syncOutlineFromResponse(res);
            this.showToast('מספור הכותרות חושב מחדש');
          } catch (e) {
            this.showToast(friendlyErrorText(e), true);
          }
        }
      },
      onToggleLayer: (layerId, visible) => {
        this.canvas?.setLayerVisibility(layerId, visible);
        this.showToast(tf('toastLayerToggled', { name: layerId, state: t(visible ? 'appLayerShown' : 'appLayerHidden') }));
      },
      onLockLayer: (layerId, locked) => {
        this.canvas?.setLayerLocked(layerId, locked);
      },
      onChangeTemplate: () => this.promptChangeDocumentTemplate(),
      onOpenSettings: () => this.settingsModal.show(),
      onOpenAbout: () => this.aboutModal.show(),
      onActiveTabChange: () => {
        this.updateStoryToolbar();
        this.syncResponsiveChrome();
      },
      onPanelToggle: () => {
        this.updateStoryToolbar();
        this.syncResponsiveChrome();
      }
    });
    this.workbench.appendChild(this.structureBar.element);
    this.workbench.appendChild(this.createSidebarResizer('--tok-structure-width', 156, 380, true));

    // 3b. Center: Spread Canvas
    this.canvas = new SpreadCanvas({
      onSelectionModeChange: (mode, frameData) => {
        this.inspector.setMode(mode, frameData);
      },
      onRequestActionHud: (x, y, initialValues) => {
        const isFullscreen = Boolean(document.fullscreenElement);
        const inspectorHidden = this.inspector?.element.style.display === 'none';
        const inspectorCollapsed = this.inspector?.isInspectorCollapsed?.() ?? false;
        const isStepsMode = this.inspector?.getPanelMode?.() === 'steps';
        if (isStepsMode || (!isFullscreen && !inspectorHidden && !inspectorCollapsed)) {
          this.actionHud.hide();
          return;
        }
        const flowId = this.lastCanvasTarget?.flowId || this.activeFlowId || 'gemara';
        const paraId = this.lastCanvasTarget?.paraId;
        const flowParas = this.documentState?.flows?.[flowId] || [];
        const para = paraId ? flowParas.find((p) => p.id === paraId) : flowParas[0];
        const availableStyles = this.getTemplateStylesForHud();
        const resolvedStyleId = para?.styleId || initialValues?.style || availableStyles[0]?.value || 'style-gemara-main';
        const visibleStyle = this.structureBar?.getVisibleStyles().find((s) => s.id === resolvedStyleId);
        const alignRaw = para?.patch?.alignment?.toLowerCase();
        const resolvedAlign = (alignRaw === 'justified' ? 'justify' : alignRaw === 'center' || alignRaw === 'left' || alignRaw === 'right' ? alignRaw : initialValues?.align || 'justify') as 'right' | 'center' | 'left' | 'justify';
        const resolvedSize = para?.patch?.fontSizePt ?? visibleStyle?.fontSizePt ?? initialValues?.size ?? (flowId === 'gemara' ? 15 : 11);
        const resolvedWeight = para?.patch?.fontWeight ?? visibleStyle?.fontWeight;
        const resolvedBold = resolvedWeight !== undefined ? resolvedWeight >= 600 : initialValues?.bold;
        const resolvedFont = para?.patch?.fontFamily ?? visibleStyle?.fontFamily ?? initialValues?.font;

        this.actionHud.showAt(x, y, {
          ...initialValues,
          font: resolvedFont,
          size: resolvedSize,
          bold: resolvedBold,
          align: resolvedAlign,
          style: resolvedStyleId,
          availableStyles
        });
      },
      onDismissActionHud: () => {
        this.actionHud.hide();
      },
      onPageChange: (idx) => {
        this.updatePageStats(idx);
      },
      onMarginsDragChange: (margins, commit) => {
        this.documentState.settings = {
          ...(this.documentState.settings || this.inspector.getDocumentSettings()),
          ...margins,
        };
        if (commit) {
          this.inspector?.setDocumentSettings?.(this.documentState.settings);
          this.setDirty(true);
          this.scheduleRepaginate();
        }
      },
      onFrameGeometryChange: (geometry, commit) => {
        if (!this.documentState) return;
        const overrides = (this.documentState as any).frameOverrides || ((this.documentState as any).frameOverrides = {});
        overrides[geometry.id] = { ...(overrides[geometry.id] || {}), ...geometry };
        if (commit) {
          this.setDirty(true);
          this.scheduleRepaginate();
        }
      },
      onToggleSplitBook: () => {
        this.toggleSplitBookView();
      },
      onZoomChange: (z) => this.statusBar?.updateStats({ zoom: z }),
      onSelectFrameFlow: (flowId, paraId) => this.handleCanvasFrameSelect(flowId, paraId),
      onSelectImage: (info) => {
        this.selectedImageInfo = info;
        this.inspector?.setSelectedImage(info);
      },
      onImageGeometryChange: (info, delta, commit) => {
        if (!commit) return;
        let updated = false;
        for (const fid of Object.keys(this.documentState.flows || {})) {
          for (const p of this.documentState.flows[fid] || []) {
            const pAny = p as unknown as { image?: Record<string, unknown> };
            if (!pAny.image) continue;
            const matchById = info.paragraphId && p.id === info.paragraphId;
            const matchByPath = !info.paragraphId && String(pAny.image.asset_path || '') === info.assetPath;
            if (matchById || matchByPath) {
              if (typeof delta.dxPt === 'number') {
                pAny.image.offset_x_pt = Number(pAny.image.offset_x_pt ?? 0) + delta.dxPt;
              }
              if (typeof delta.dyPt === 'number') {
                pAny.image.offset_y_pt = Number(pAny.image.offset_y_pt ?? 0) + delta.dyPt;
              }
              if (typeof delta.widthPt === 'number') {
                pAny.image.width_pt = Math.max(18, Math.round(delta.widthPt * 10) / 10);
              }
              if (typeof delta.heightPt === 'number') {
                pAny.image.height_pt = Math.max(18, Math.round(delta.heightPt * 10) / 10);
              }
              updated = true;
              break;
            }
          }
          if (updated) break;
        }
        if (updated) {
          this.pendingModifiedNodeId = null;
          this.setDirty(true);
          this.scheduleRepaginate(30, false);
        }
      },
      getParagraphLinks: (paraId) => {
        const urls: string[] = [];
        for (const fid of Object.keys(this.documentState.flows || {})) {
          const p = (this.documentState.flows[fid] || []).find((x) => x.id === paraId);
          if (p && Array.isArray(p.spans)) {
            for (const sp of p.spans) {
              if (sp.format?.linkUrl && !urls.includes(sp.format.linkUrl)) {
                urls.push(sp.format.linkUrl);
              }
            }
            break;
          }
        }
        return urls;
      },
      onOpenLink: (url) => {
        void this.openSmartLink(url);
      },
      onSelectTable: (paraId) => {
        this.inspector?.setSelectedTable({ paraId });
      },
      onFrameDoubleClick: (flowId, paraId, frameEl) => {
        this.handleCanvasFrameSelect(flowId, paraId);
        if (frameEl) {
          this.startInlinePageEdit(flowId, paraId, frameEl);
        }
      },
      onInsertFootnote: () => {
        this.insertBidirectionalFootnote();
      },
      onInsertChar: (ch) => {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && (activeEl.isContentEditable || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
          document.execCommand('insertText', false, ch);
        } else if (this.inlineStoryEditor) {
          this.inlineStoryEditor.getElement().focus();
          document.execCommand('insertText', false, ch);
        } else if (this.storyContainer.style.display !== 'none' && this.storyEditor) {
          this.storyEditor.getElement().focus();
          document.execCommand('insertText', false, ch);
        } else {
          this.showToast('לחץ פעמיים על פסקה כדי להוסיף תו');
        }
      },
      onInsertOrnament: () => {
        this.openOrnamentsPicker();
      },
      onSetParagraphStyle: (styleId) => {
        const activeEditor = this.inlineStoryEditor || this.storyEditor;
        const sel = activeEditor?.getStorySelection();
        if (activeEditor && sel?.paraId) {
          this.markModifiedParagraph(sel.paraId);
          activeEditor.setParagraphStyle(sel.paraId, styleId);
          this.setDirty(true);
          this.scheduleRepaginate();
          return;
        }
        const targetFlowId = this.lastCanvasTarget?.flowId || this.activeFlowId || 'body';
        const story = this.documentState.flows[targetFlowId];
        const targetId = this.lastCanvasTarget?.paraId;
        const para = targetId && story ? story.find((p) => p.id === targetId) : undefined;
        if (para) {
          this.markModifiedParagraph(para.id);
          para.styleId = styleId;
          if (this.storyEditor) this.storyEditor.loadStory(story);
          this.setDirty(true);
          this.scheduleRepaginate();
          return;
        }
        this.showToast('בחר פסקה לעדכון סגנון');
      }
    });

    // 3c. Continuous story editor (hidden in page view). In RTL the editor sits on the
    // right and the pages on the left in split view, with a draggable divider between.
    this.storyContainer = el('section', 'tok-story-panel', { 'aria-labelledby': 'tok-story-title' });
    this.storyContainer.style.display = 'none';

    this.storyHeader = el('h2', 'tok-visually-hidden', { id: 'tok-story-title' }, t('appStoryEditorTitle'));
    const storyScroll = el('div', 'tok-story-scroll');
    this.storyScrollEl = storyScroll;
    this.storyEditor = new StoryEditor(storyScroll);
    const syncStoryToDocument = (paragraphs?: StoryParagraph[]) => {
      this.storyEditorDirty = true;
      const selParaId = this.storyEditor.getStorySelection()?.paraId;
      if (selParaId) {
        this.markModifiedParagraph(selParaId);
      }
      if (this.activeFlowId) {
        const story = paragraphs || this.storyEditor.getStory();
        this.documentState.flows[this.activeFlowId] = story;
        this.setDirty(true);
      }
      this.scheduleWordCountUpdate();
      this.scheduleRepaginate();
    };
    this.storyEditor.onTextChange(() => {
      this.storyEditorDirty = true;
      const selParaId = this.storyEditor.getStorySelection()?.paraId;
      if (selParaId) {
        this.markModifiedParagraph(selParaId);
      }
      if (this.activeFlowId) {
        this.setDirty(true);
      }
      this.scheduleWordCountUpdate();
      this.scheduleRepaginate();
    });
    this.storyEditor.onStoryChange((paras) => syncStoryToDocument(paras));
    this.storyEditor.onOrnamentSelect((sel) => {
      this.inspector?.setSelectedOrnament(sel);
    });
    this.attachOtzariaEditorHandlers(this.storyEditor);
    void otzariaService.refreshStatus(false);

    this.storyEditor.getElement().addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        this.toggleFindReplaceBar(true);
      }
    });

    document.addEventListener('selectionchange', this.onDocumentSelectionChange);

    this.storyContainer.appendChild(this.storyHeader);
    const toolbar = this.buildStoryToolbar();
    this.storyContainer.appendChild(toolbar.element);
    this.storyContainer.appendChild(toolbar.subbarElement);
    this.storyContainer.appendChild(this.buildFindReplaceBar());
    this.storyContainer.appendChild(storyScroll);
    toolbar.observeContainer(this.storyContainer);


    this.splitDivider = this.buildSplitDivider();
    this.splitDivider.style.display = 'none';

    this.workbench.appendChild(this.storyContainer);
    this.workbench.appendChild(this.splitDivider);
    this.workbench.appendChild(this.canvas.element);
    this.lineQualityBar = new LineQualityBar({
      getPages: () => this.pages.map((p) => p.layoutBox as PageLayoutBox | undefined),
      onToggle: (active) => this.canvas.setShowJustificationHeatmap(active),
      onFocusIssue: (issue) => this.canvas.markLine(issue)
    });
    this.canvas.element.appendChild(this.lineQualityBar.element);
  }

  private initInspector(): void {
    // 3d. Left Side (Trailing in RTL): Contextual Inspector
    this.inspector = new ContextualInspector({
      onDocumentChange: (settings) => {
        this.pendingModifiedNodeId = null;
        const resolved = { ...settings };
        if (resolved.pageSize && (resolved.pageWidthMm === undefined || resolved.pageHeightMm === undefined)) {
          const presetDims: Record<string, { w: number; h: number }> = {
            '17x24': { w: 170, h: 240 },
            '15x21': { w: 150, h: 210 },
            '12x17': { w: 120, h: 170 },
            A5: { w: 148, h: 210 },
            B5: { w: 176, h: 250 },
            A4: { w: 210, h: 297 },
            Crown: { w: 189, h: 246 },
          };
          const dims = presetDims[resolved.pageSize];
          if (dims) {
            if (resolved.pageWidthMm === undefined) resolved.pageWidthMm = dims.w;
            if (resolved.pageHeightMm === undefined) resolved.pageHeightMm = dims.h;
          }
        }
        this.documentState.settings = { ...(this.documentState.settings || this.inspector.getDocumentSettings()), ...resolved };
        if (settings.baselineGridPt || settings.baselineOffsetPt !== undefined) {
          const pt = settings.baselineGridPt || this.documentState.settings.baselineGridPt || 13;
          const offset = settings.baselineOffsetPt !== undefined ? settings.baselineOffsetPt : this.documentState.settings.baselineOffsetPt;
          this.canvas?.setBaselineGrid(pt, offset);
        }
        if (
          settings.marginTopMm !== undefined ||
          settings.marginBottomMm !== undefined ||
          settings.marginInsideMm !== undefined ||
          settings.marginOutsideMm !== undefined
        ) {
          this.canvas?.setMargins({
            marginTopMm: this.documentState.settings.marginTopMm,
            marginBottomMm: this.documentState.settings.marginBottomMm,
            marginInsideMm: this.documentState.settings.marginInsideMm,
            marginOutsideMm: this.documentState.settings.marginOutsideMm
          });
        }
        if (settings.pageNumbering !== undefined) {
          this.canvas?.setPageNumbering(this.documentState.settings.pageNumbering);
        }
        if (
          settings.coverImage !== undefined ||
          settings.coverSubtitle !== undefined ||
          settings.coverBinding !== undefined ||
          settings.title !== undefined ||
          settings.author !== undefined
        ) {
          if (settings.title && settings.title.trim()) {
            this.documentTitle = settings.title.trim();
            this.documentState.title = this.documentTitle;
            this.showDocumentTitle(this.documentTitle, true);
          }
          const projectKey = this.currentFilePath || (this.documentTitle ? `${this.documentTitle}.tok` : '');
          if (projectKey) {
            updateRecentProjectCover(projectKey, {
              ...(settings.title !== undefined ? { title: settings.title } : {}),
              ...(settings.author !== undefined ? { author: settings.author } : {}),
              ...(settings.coverImage !== undefined ? { coverImage: settings.coverImage || null } : {}),
              ...(settings.coverSubtitle !== undefined ? { coverSubtitle: settings.coverSubtitle || null } : {}),
              ...(settings.coverBinding !== undefined ? { coverBinding: settings.coverBinding } : {})
            });
          }
        }
        this.setDirty(true);
        this.scheduleRepaginate();
      },
      onFrameChange: (geometry) => {
        const frameId = geometry.id || this.inspector?.getSelectedFrameId?.() || 'frame-main';
        if (this.documentState && frameId) {
          const overrides = (this.documentState as any).frameOverrides || ((this.documentState as any).frameOverrides = {});
          overrides[frameId] = { ...(overrides[frameId] || {}), ...geometry, id: frameId };
        }
        this.canvas?.applyFrameGeometry(geometry);
        this.setDirty(true);
        if (geometry.columns && this.documentState.settings && this.documentState.settings.columns !== geometry.columns) {
          this.documentState.settings.columns = geometry.columns;
        }
        this.scheduleRepaginate();
      },
      onTypographyChange: (typo) => {
        this.pendingModifiedNodeId = null;
        const sel = this.storyEditor?.getStorySelection();
        const activeFlowParas = (this.activeFlowId ? this.documentState.flows[this.activeFlowId] : []) || [];
        if (sel && !sel.isCollapsed) {
          const fmt: CharacterFormat = {};
          if (typo.fontFamily) fmt.fontFamily = typo.fontFamily;
          if (typo.fontSizePt) fmt.fontSizePt = typo.fontSizePt;
          if (typo.fontWeight) fmt.fontWeight = typo.fontWeight;
          if (Object.keys(fmt).length > 0) {
            this.storyEditor.formatSelection(fmt);
          }
        }

        const patch: any = {};
        if (typo.fontFamily) {
          patch.fontFamily = typo.fontFamily;
          this.syncActiveFontAcrossViews(typo.fontFamily);
        }
        if (typo.fontSizePt) patch.fontSizePt = typo.fontSizePt;
        if (typo.fontWeight) patch.fontWeight = typo.fontWeight;
        if (typo.lineHeightPt) patch.lineHeightPt = typo.lineHeightPt;
        if (typo.alignment) {
          patch.alignment =
            typo.alignment === 'justify'
              ? 'Justified'
              : typo.alignment === 'justify-all'
                ? 'JustifiedAll'
                : typo.alignment === 'goblet'
                  ? 'InvertedGoblet'
                  : typo.alignment === 'center'
                    ? 'Center'
                    : typo.alignment === 'left'
                      ? 'Left'
                      : 'Right';
        }
        if (typo.columnSpan !== undefined) patch.columnSpan = typo.columnSpan;
        if (typo.dropCap !== undefined) patch.dropCap = typo.dropCap;
        if (typo.hangFirstWordLines !== undefined) patch.hangFirstWordLines = typo.hangFirstWordLines;
        if (typo.centerLastLine !== undefined) patch.centerLastLine = typo.centerLastLine;
        if (typo.trackingEm !== undefined) patch.trackingEm = typo.trackingEm;
        if (typo.kerning !== undefined) patch.kerning = typo.kerning;
        if (typo.direction !== undefined) patch.direction = typo.direction;
        if (typo.paragraphSpacingPt !== undefined) patch.spaceAfterPt = typo.paragraphSpacingPt;
        if (typo.firstLineIndentMm !== undefined) patch.firstLineIndentPt = Math.round(typo.firstLineIndentMm * (72 / 25.4) * 10) / 10;
        if (typo.keepLinesTogether !== undefined) {
          patch.orphanControl = typo.keepLinesTogether;
          patch.widowControl = typo.keepLinesTogether;
        }
        if (typo.knuthPlassEnabled !== undefined && this.documentState?.settings) {
          (this.documentState.settings as any).knuthPlassEnabled = typo.knuthPlassEnabled;
          this.setDirty(true);
          this.scheduleRepaginate();
        }
        if (typo.normalizeNiqqud !== undefined && this.documentState?.settings) {
          this.documentState.settings.normalizeNiqqud = typo.normalizeNiqqud;
          this.setDirty(true);
          this.scheduleRepaginate();
        }
        if (typo.justification !== undefined) {
          patch.ahaltermStretch = typo.justification.tier2OheltaremEnabled ? 'AutoVariable' : 'Off';
          if (this.documentState?.settings) {
            this.documentState.settings.justification = {
              ...(this.documentState.settings.justification || {}),
              ...typo.justification
            };
          }
        }
        if (Object.keys(patch).length > 0) {
          // A drop cap and a window under the first word are two ways to open a
          // paragraph: turning one on turns the other off on the same paragraphs.
          const openerPatch = (dc: any, hang: number | undefined, current: any): any => {
            const out: any = {};
            if (dc !== undefined) {
              out.dropCap = dc;
              if (dc?.enabled && (current?.hangFirstWordLines ?? 0) >= 2) out.hangFirstWordLines = 0;
            }
            if (hang !== undefined) {
              out.hangFirstWordLines = hang;
              if (hang >= 2 && current?.dropCap?.enabled) out.dropCap = { ...current.dropCap, enabled: false };
            }
            return out;
          };
          const targetParaId = sel?.paraId || (!typo.openerScope ? this.storyEditor?.getLastActiveParagraphId() : null);
          if (targetParaId) {
            const p = activeFlowParas.find((x: any) => x.id === targetParaId);
            const isHeading = Boolean(p?.styleId && /heading|כותרת/i.test(p.styleId));
            const appliedPatch: any = { ...patch };
            delete appliedPatch.dropCap;
            delete appliedPatch.hangFirstWordLines;
            if (!isHeading) Object.assign(appliedPatch, openerPatch(patch.dropCap, patch.hangFirstWordLines, p?.patch));
            if (Object.keys(appliedPatch).length > 0) {
              this.storyEditor.setParagraphPatch(targetParaId, appliedPatch);
              if (p) p.patch = { ...(p.patch || {}), ...appliedPatch };
            }
          } else if (activeFlowParas.length > 0) {
            const isHeadingPara = (p: any) => Boolean(p?.styleId && /heading|כותרת/i.test(p.styleId));
            const hasOpenerInPatch = patch.dropCap !== undefined || patch.hangFirstWordLines !== undefined;
            const otherPatch = { ...patch };
            delete otherPatch.dropCap;
            delete otherPatch.hangFirstWordLines;
            const hasOtherPatch = Object.keys(otherPatch).length > 0;
            const batchUpdates: Array<{ paraId: string; patch: any }> = [];

            if (hasOtherPatch) {
              for (const p of activeFlowParas) {
                batchUpdates.push({ paraId: p.id, patch: otherPatch });
                p.patch = { ...(p.patch || {}), ...otherPatch };
              }
            }

            if (hasOpenerInPatch) {
              const applyOpener = (p: any) => {
                const op = openerPatch(patch.dropCap, patch.hangFirstWordLines, p.patch);
                batchUpdates.push({ paraId: p.id, patch: op });
                p.patch = { ...(p.patch || {}), ...op };
              };
              const isOpener = (p: any) => Boolean(p.patch?.dropCap?.enabled) || (p.patch?.hangFirstWordLines ?? 0) >= 2;
              const turningOn = patch.dropCap !== undefined ? Boolean(patch.dropCap?.enabled) : (patch.hangFirstWordLines ?? 0) >= 2;
              if (turningOn && typo.openerScope === 'all') {
                for (const p of activeFlowParas) {
                  if (!isHeadingPara(p) && String(p.text || '').trim()) applyOpener(p);
                }
              } else if (!turningOn) {
                for (const p of activeFlowParas) {
                  if (p.patch?.dropCap || p.patch?.hangFirstWordLines !== undefined) applyOpener(p);
                }
              } else {
                const alreadyMarked = activeFlowParas.filter((p: any) => !isHeadingPara(p) && isOpener(p));
                if (typo.openerScope === 'sections') {
                  // Back from "every paragraph": clear all, then mark section openers below.
                  for (const p of alreadyMarked) {
                    const off: any = { hangFirstWordLines: 0 };
                    if (p.patch?.dropCap) off.dropCap = { ...p.patch.dropCap, enabled: false };
                    batchUpdates.push({ paraId: p.id, patch: off });
                    p.patch = { ...(p.patch || {}), ...off };
                  }
                }
                if (alreadyMarked.length > 0 && typo.openerScope !== 'sections') {
                  alreadyMarked.forEach(applyOpener);
                } else {
                  // First paragraph of each section: after a heading, a page break or an empty line.
                  let prevWasSectionBreak = true;
                  for (const p of activeFlowParas) {
                    const textTrimmed = String(p.text || '').trim();
                    if (isHeadingPara(p) || p.pageBreakBefore || !textTrimmed) {
                      prevWasSectionBreak = true;
                      continue;
                    }
                    if (prevWasSectionBreak) {
                      applyOpener(p);
                      prevWasSectionBreak = false;
                    }
                  }
                }
              }
            }
            if (batchUpdates.length > 0) {
              this.storyEditor.setParagraphPatches(batchUpdates, 'עדכון טיפוגרפיה');
            }
          }
        }
        if (typo.justification) {
          if (!this.documentState.settings) {
            this.documentState.settings = { ...this.inspector.getDocumentSettings() };
          }
          this.documentState.settings.justification = {
            ...typo.justification,
            tier2OheltaremLetters: [...typo.justification.tier2OheltaremLetters]
          };
          this.setDirty(true);
        }
        this.updateFormattingToolbarState();
        this.syncAndScheduleRepaginate();
      },
      onSyncStyleToken: () => {
        const sel = this.storyEditor?.getStorySelection();
        if (sel) {
          this.storyEditor.setParagraphPatch(sel.paraId, {});
          this.updateFormattingToolbarState();
          if (this.activeFlowId) {
            this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory();
          }
          this.setDirty(true);
          this.scheduleRepaginate();
        }
        this.showToast(t('toastGlobalStyleSynced'));
      },
      onNormalizeNiqqud: () => {
        this.handleSystemAction('normalize-hebrew');
      },
      onOpenTextCleanup: () => {
        this.openTextCleanupWizard();
      },
      onOpenNakdan: () => {
        this.openNakdanModal();
      },
      onOpenTorahIndex: () => {
        this.torahIndexModal.show();
      },
      onOpenSacredPages: () => {
        this.sacredPagesModal.show();
      },
      onInsertImageFromFile: () => {
        this.insertImageFromComputer();
      },
      onImageInlineChange: (patch) => {
        const target = this.selectedImageInfo;
        if (!target) return;
        for (const fid of Object.keys(this.documentState.flows || {})) {
          for (const p of this.documentState.flows[fid] || []) {
            const pAny = p as unknown as { image?: Record<string, unknown> };
            if (!pAny.image) continue;
            const matchById = target.paragraphId && p.id === target.paragraphId;
            const matchByPath = !target.paragraphId && String(pAny.image.asset_path || '') === target.assetPath;
            if (matchById || matchByPath) {
              if (patch.wrapMode !== undefined) pAny.image.wrap_mode = patch.wrapMode;
              if (patch.marginMm !== undefined) pAny.image.standoff_pt = Math.round(patch.marginMm * 2.83465 * 10) / 10;
              if (patch.borderWidthPt !== undefined) {
                const prevBorder = (pAny.image.border as Record<string, unknown> | undefined) || {};
                pAny.image.border = patch.borderWidthPt > 0
                  ? { width_pt: patch.borderWidthPt, color: String(prevBorder.color || '#1e293b'), radius_pt: Number(prevBorder.radius_pt ?? 0) }
                  : undefined;
              }
              if (patch.opacity !== undefined) pAny.image.opacity = Math.max(0.05, Math.min(1, patch.opacity));
              this.pendingModifiedNodeId = null;
              this.setDirty(true);
              this.scheduleRepaginate(30, false);
              return;
            }
          }
        }
      },
      onDeleteSelectedImage: () => {
        const target = this.selectedImageInfo;
        if (!target) return;
        for (const fid of Object.keys(this.documentState.flows || {})) {
          const list = this.documentState.flows[fid] || [];
          const idx = list.findIndex((p) => {
            const pAny = p as unknown as { image?: Record<string, unknown> };
            if (!pAny.image) return false;
            return (target.paragraphId && p.id === target.paragraphId)
              || (!target.paragraphId && String(pAny.image.asset_path || '') === target.assetPath);
          });
          if (idx >= 0) {
            list.splice(idx, 1);
            if (fid === this.activeFlowId && this.storyEditor) {
              this.storyEditor.loadStory(list, false);
              this.storyEditorDirty = false;
            }
            this.selectedImageInfo = null;
            this.inspector?.setSelectedImage(null);
            this.pendingModifiedNodeId = null;
            this.setDirty(true);
            this.scheduleRepaginate(20, true);
            this.showToast('התמונה הוסרה מהמסמך');
            return;
          }
        }
      },
      onOpenImageProperties: () => {
        this.handleSystemAction('open-image-properties');
      },
      onOpenTableEditor: () => {
        this.handleSystemAction('open-table-editor');
      },
      onManualMark: (markType) => {
        this.applyManualMark(markType);
      },
      onOpenOrnamentsPicker: () => {
        this.openOrnamentsPicker();
      },
      onInsertSectionDivider: (dividerText, label) => {
        this.insertSectionDivider(dividerText, label);
      },
      onInsertVectorOrnament: (ornamentId, label) => {
        this.insertVectorOrnament(ornamentId, label);
      },
      onOrnamentInlineChange: (paraId, patch) => {
        if (this.storyEditor?.updateOrnament(paraId, patch)) {
          if (this.activeFlowId) {
            this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory();
          }
          this.setDirty(true);
          this.syncAndScheduleRepaginate();
        }
      },
      onOrnamentDelete: (paraId) => {
        if (this.storyEditor?.deleteOrnament(paraId)) {
          if (this.activeFlowId) {
            this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory();
          }
          this.setDirty(true);
          this.syncAndScheduleRepaginate();
          const isHe = i18n.getLanguage() === 'he';
          this.showToast(isHe ? 'העיטור נמחק' : 'Ornament deleted');
        }
      },
      onOrnamentMove: (paraId, direction) => {
        if (this.storyEditor?.moveOrnament(paraId, direction)) {
          if (this.activeFlowId) {
            this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory();
          }
          this.setDirty(true);
          this.syncAndScheduleRepaginate();
        }
      },
      onApplyTemplate: (templateId) => {
        this.previewRestoreTemplate = null;
        this.changeDocumentTemplate(templateId as TemplateType);
      },
      onPreviewTemplate: (templateId) => {
        if (!this.documentState) return;
        if (templateId) {
          if (!this.previewRestoreTemplate) {
            this.previewRestoreTemplate = this.documentState.templateType;
          }
          if (this.documentState.templateType !== templateId) {
            this.documentState.templateType = templateId as TemplateType;
            this.scheduleRepaginate(0);
          }
        } else if (this.previewRestoreTemplate) {
          this.documentState.templateType = this.previewRestoreTemplate;
          this.previewRestoreTemplate = null;
          this.scheduleRepaginate(0);
        }
      },
      onAlignFrames: (alignType) => {
        if (this.canvas) {
          const { before, after } = this.canvas.alignSelectedFrames(alignType);
          if (this.storyEditor && before.length > 0) {
            this.storyEditor.executeTransaction(
              `Align frames (${alignType})`,
              () => {},
              {
                onUndo: () => this.canvas?.applyFrameRects(before),
                onRedo: () => this.canvas?.applyFrameRects(after)
              }
            );
          }
        }
        this.setDirty(true);
        this.showToast(tf('toastAlignApplied', { type: alignType }));
      },
      onOpenSettings: () => this.settingsModal.show(),
      onOpenWhatsNew: () => this.openWhatsNew(),
      onPanelModeChange: (mode) => this.applyGuidedModeVisibility(mode),
      onOpenTableOfContents: () => this.tocModal.show(),
      onToggleCollapse: () => this.syncResponsiveChrome(),
      onMultiFlowAnchorsChange: (anchors) => {
        this.documentState.multiFlowAnchors = anchors;
        this.setDirty(true);
        this.scheduleRepaginate(0);
      },
      onGrepRulesChange: (rules) => {
        this.documentState.grepRules = rules;
        this.setDirty(true);
        this.scheduleRepaginate();
      },
      onFootnoteApparatusesChange: (apparatuses) => {
        // A section that is switched off leaves no empty flow behind; an empty flow
        // that is no longer an apparatus would be laid out as body text.
        for (const prev of this.documentState.footnoteApparatuses || []) {
          const flow = this.documentState.flows[prev.id];
          const kept = apparatuses.some((a) => a.id === prev.id);
          if (!kept && prev.id !== 'notes' && flow && flow.every((p) => !p.text.trim())) {
            delete this.documentState.flows[prev.id];
          }
        }
        this.documentState.footnoteApparatuses = apparatuses;
        for (const app of apparatuses) {
          if (!this.documentState.flows[app.id]) {
            this.documentState.flows[app.id] = [];
          }
        }
        const baseFlows = getFlowsForTemplate(this.documentState.templateType);
        for (const app of apparatuses) {
          if (!baseFlows.some((f) => f.id === app.id)) {
            baseFlows.push({
              id: app.id,
              name: app.name,
              color: '#7C3AED',
              role: `מדור הערות (${app.columns} טורים)`,
              wordCount: 0,
              isActive: false,
              layoutPlacement: 'bottom'
            });
          }
        }
        this.structureBar.setFlows(baseFlows);
        this.inspector.setFlows(baseFlows);
        this.setDirty(true);
        this.scheduleRepaginate();
      }
    });
    this.workbench.appendChild(this.createSidebarResizer('--tok-inspector-width', 200, 480, false));
    this.workbench.appendChild(this.inspector.element);
    this.inspector.setFlows(this.structureBar.getFlows());

    const initSettings = this.inspector.getDocumentSettings();
    if (initSettings) {
      this.canvas?.setMargins({
        marginTopMm: initSettings.marginTopMm,
        marginBottomMm: initSettings.marginBottomMm,
        marginInsideMm: initSettings.marginInsideMm,
        marginOutsideMm: initSettings.marginOutsideMm
      });
    }

    this.initStatusBar();
    this.applyGuidedModeVisibility(this.inspector.getPanelMode());
    this.syncResponsiveChrome();
  }

  private initStatusBar(): void {
    // 4. Status Bar (26px)
    this.statusBar = new StatusBar({
      onZoomChange: (z) => this.canvas.setZoom(z),
      onPreflightClick: () => this.openPreflightDialog(),
      onWordCountClick: () => this.openTextStatsDialog(),
      onPageClick: () => this.showPagesViewer(),
      onExportPdf: () => this.handleSystemAction('export-pdf'),
      onOpenSettings: () => this.settingsModal.show(),
      onOpenAbout: () => this.aboutModal.show(),
      onOpenWhatsNew: () => this.openWhatsNew()
    });
    this.root.appendChild(this.statusBar.element);
    this.focusBar = new FocusModeBar(this.writingGoal, () => this.setFocusMode(false));
    this.root.appendChild(this.focusBar.element);
    // The structure bar starts on the Gemara flow; show its localized name.
    this.activeFlowId = 'gemara';
    this.statusBar.updateStats({ activeFlow: this.flowDisplayName(this.activeFlowId) });
  }

  private initStatusAndHud(): void {
    // 5. Action HUD (Floating, anchored)
    this.actionHud = new ActionHud({
      onFontChange: (f) => {
        this.applyQuickFormatting({ fontFamily: f }, { fontFamily: f });
      },
      onSizeChange: (s) => {
        this.applyQuickFormatting({ fontSizePt: s }, { fontSizePt: s });
      },
      onWeightChange: (b) => {
        const wt = b ? FONT_WEIGHT_BOLD : FONT_WEIGHT_REGULAR;
        this.applyQuickFormatting({ fontWeight: wt }, { fontWeight: wt });
      },
      onAlignChange: (a) => {
        const alignment = (a === 'justify' ? 'Justified' : a === 'center' ? 'Center' : a === 'left' ? 'Left' : 'Right') as ParagraphStylePatch['alignment'];
        this.applyQuickFormatting(null, { alignment });
      },
      onStyleChange: (st) => {
        this.applyQuickFormatting(null, null, st);
        const label = this.getTemplateStylesForHud().find((s) => s.value === st)?.label || st;
        this.showToast(tf('toastQuickStyle', { name: label }));
      },
      onDismiss: () => this.inspector.setMode('zero')
    });
    this.root.appendChild(this.actionHud.element);

    // 6. Command Palette (Ctrl+K). Its global shortcut must be live from the start.
    this.commandPalette = new CommandPalette(this.buildCommands());
    this.root.appendChild(this.commandPalette.element);

    // 6b. Interactive First-Run Guided Tour (F1)
    const tourSteps: TourStep[] = [
      { id: 'welcome', titleKey: 'tourStepWelcomeTitle', bodyKey: 'tourStepWelcomeBody' },
      { id: 'structure', sel: '.tok-structure', titleKey: 'tourStepStructureTitle', bodyKey: 'tourStepStructureBody' },
      { id: 'canvas', sel: '.tok-canvas-shell', titleKey: 'tourStepCanvasTitle', bodyKey: 'tourStepCanvasBody' },
      { id: 'inspector', sel: '.tok-inspector-bar', titleKey: 'tourStepInspectorTitle', bodyKey: 'tourStepInspectorBody' },
      { id: 'modes', sel: '[data-tour="workspace-modes"]', titleKey: 'tourStepModesTitle', bodyKey: 'tourStepModesBody' },
      { id: 'palette', sel: '[data-tour="command-palette"]', titleKey: 'tourStepPaletteTitle', bodyKey: 'tourStepPaletteBody' },
      { id: 'preflight', sel: '[data-tour="preflight"]', titleKey: 'tourStepPreflightTitle', bodyKey: 'tourStepPreflightBody' },
      { id: 'cleanup', titleKey: 'tourStepCleanupTitle', bodyKey: 'tourStepCleanupBody' },
      { id: 'export', sel: '[data-tour="export"]', titleKey: 'tourStepExportTitle', bodyKey: 'tourStepExportBody' },
      { id: 'menu', sel: '[data-tour="file-menu"]', titleKey: 'tourStepMenuTitle', bodyKey: 'tourStepMenuBody' },
      { id: 'done', titleKey: 'tourStepDoneTitle', bodyKey: 'tourStepDoneBody' }
    ];
    this.guidedTour = new GuidedTour({
      steps: tourSteps,
      canAutoStart: () =>
        this.hasOpenDocument &&
        !this.welcomeModalInstance?.element.classList.contains('tok-open') &&
        !this.newBookWizardInstance?.isOpen() &&
        !this.majorUpdateModalInstance?.isOpen()
    });
    this.guidedTour.mount(this.root);

    // Global keyboard shortcuts supporting Hebrew & English layouts
    this.bindKeyboardShortcuts();
  }

  private syncDensityDefaults(density: 'spacious' | 'comfortable' | 'compact'): void {
    const map = {
      spacious: { panel: 256, inspector: 316 },
      comfortable: { panel: 236, inspector: 300 },
      compact: { panel: 216, inspector: 280 }
    }[density] || { panel: 236, inspector: 300 };
    if (!this.customStructureWidth) this.desiredStructureWidth = map.panel;
    if (!this.customInspectorWidth) this.desiredInspectorWidth = map.inspector;
  }

  private syncResponsiveChrome(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!this.structureBar || !this.inspector) return;

    const vw = window.innerWidth || 1280;
    const guidedSteps = this.inspector.getPanelMode() === 'steps';
    const hasStructure = !guidedSteps && this.structureBar.element.style.display !== 'none';
    const hasInspector = this.currentViewMode !== 'story' && this.inspector.element.style.display !== 'none';

    const layout = computeResponsiveSidebarWidths({
      viewportWidth: vw,
      hasStructure,
      hasInspector,
      structureCollapsed: !this.structureBar.isPanelOpen(),
      inspectorCollapsed: this.inspector.isInspectorCollapsed(),
      isSplitView: this.currentViewMode === 'split',
      desiredStructureWidth: this.desiredStructureWidth,
      desiredInspectorWidth: this.desiredInspectorWidth
    });

    this.maxStructureDragWidth = layout.maxStructureWidth;
    this.maxInspectorDragWidth = layout.maxInspectorWidth;

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--tok-structure-width', `${layout.structureWidth}px`);
    rootStyle.setProperty('--tok-inspector-width', `${layout.inspectorWidth}px`);
    if (layout.structureRailWidth > 0) {
      rootStyle.setProperty('--tok-rail-width', `${layout.structureRailWidth}px`);
    }
    if (layout.inspectorRailWidth > 0) {
      rootStyle.setProperty('--tok-insp-rail-width', `${layout.inspectorRailWidth}px`);
    }
  }

  private toggleSplitBookView(): void {
    this.splitBookActive = !this.splitBookActive;
    this.canvas?.setSplitBookActive(this.splitBookActive);
    if (!this.splitBookActive) {
      if (this.splitBookCanvas) {
        this.splitBookCanvas.element.style.display = 'none';
      }
      return;
    }
    if (!this.splitBookCanvas) {
      this.splitBookCanvas = new SpreadCanvas({
        onSelectionModeChange: () => {},
        onRequestActionHud: () => {},
        onDismissActionHud: () => {},
        onPageChange: () => {},
        onSelectFrameFlow: (flowId, paraId) => this.handleCanvasFrameSelect(flowId, paraId)
      });
      this.splitBookCanvas.element.style.borderInlineStart = '2px solid var(--tok-border-strong)';
      this.splitBookCanvas.element.style.flex = '1';
      this.canvas.element.parentElement?.insertBefore(this.splitBookCanvas.element, this.canvas.element.nextSibling);
    }
    this.splitBookCanvas.element.style.display = 'flex';
    const targetIdx = this.pages.length > 1 ? Math.min(this.pages.length - 1, this.activePageIndex + 1) : 0;
    this.splitBookCanvas.setPages(this.pages, targetIdx);
  }

  private createSidebarResizer(cssVar: string, minPx: number, maxPx: number, isStartSide: boolean): HTMLElement {
    const handle = el('div', `tok-sidebar-resizer ${isStartSide ? 'tok-structure-resizer' : 'tok-inspector-resizer'}`, {
      role: 'separator',
      'aria-orientation': 'vertical',
      title: 'גרור לשינוי רוחב הסרגל'
    });
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.classList.add('is-resizing');
      const startX = e.clientX;
      const rawVal = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
      const startW = parseFloat(rawVal) || (isStartSide ? 236 : 300);
      const isRtl = i18n.getDirection() === 'rtl';

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const sign = isStartSide ? (isRtl ? -1 : 1) : (isRtl ? 1 : -1);
        const liveMax = Math.max(
          minPx,
          Math.min(maxPx, isStartSide ? this.maxStructureDragWidth : this.maxInspectorDragWidth)
        );
        const nextW = Math.round(Math.max(minPx, Math.min(liveMax, startW + dx * sign)));
        if (isStartSide) {
          this.customStructureWidth = true;
          this.desiredStructureWidth = nextW;
        } else {
          this.customInspectorWidth = true;
          this.desiredInspectorWidth = nextW;
        }
        document.documentElement.style.setProperty(cssVar, `${nextW}px`);
      };
      const onUp = () => {
        handle.classList.remove('is-resizing');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        this.syncResponsiveChrome();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    return handle;
  }

  private initStartupState(): void {
    // 7. Welcome / Settings / About are created lazily on first open (see getters below).

    // Load plugins once the first frame is on screen: discovery/compilation happens
    // in the main process and must not compete with the initial paint.
    runWhenIdle(() => {
      void this.loadUserInstalledFonts();
      this.pluginEngine.loadPlugins().catch(console.error);
      if (getHostBridge().has('listSystemFonts')) void discoverSystemFonts();
    });

    // 8b. Check for major updates popup on startup and migrate legacy localStorage settings
    runWhenIdle(() => {
      void hostSettings.syncAndMigrate();
      this.checkStartupUpdatesPrompt();
      // Prefetch Settings and About chunks while idle so first open is instant.
      void import('./components/SettingsModal').catch(() => {});
      void import('./components/AboutModal').catch(() => {});
    });

    // 8. Startup file / jump-list action inspection and initial screen state
    const host = getHostBridge();
    let initialStartupFile: string | null = null;
    let initialStartupAction: string | null = null;
    try {
      const boot = host.getBootstrap();
      initialStartupFile = boot.startupFile ?? null;
      initialStartupAction = boot.startupAction ?? null;
    } catch (err) {
      console.warn('[TOK] Failed to read startup state from host bootstrap:', err);
    }

    if (initialStartupFile) {
      this.openProjectFile(initialStartupFile);
    } else {
      // Direct opening to Home Screen (Welcome screen) fundamentally without flashing a project
      this.hasOpenDocument = false;
      this.welcomeModal.setHasOpenDocument(false);
      this.welcomeModal.show();
      if (initialStartupAction) {
        this.handleJumpAction(initialStartupAction);
      }
    }

    // 8c. Continuous Autosave, Crash / Unexpected Exit Detection & Draft Recovery
    this.installGlobalErrorHandlers();
    this.initAutosave();
    runWhenIdle(() => {
      this.checkStartupHealthAndNotify();
      this.checkDraftRecoveryOnStartup();
    });

    if (host.has('onOpenFile')) {
      host.onOpenFile((file: string) => {
        if (file) this.openProjectFile(file);
      });
    }

    if (!initialStartupFile && host.has('getStartupFile')) {
      host.getStartupFile().then((startupFile: string | null) => {
        if (startupFile && !this.hasOpenDocument) {
          this.openProjectFile(startupFile);
        }
      }).catch((err: unknown) => {
        console.warn('[TOK] Failed to read async startup file:', err);
      });
    }

    if (!initialStartupFile && !initialStartupAction && host.has('getStartupAction') && host.getStartupAction) {
      host.getStartupAction().then((startupAction: string | null) => {
        if (startupAction && !this.hasOpenDocument) {
          this.handleJumpAction(startupAction);
        }
      }).catch((err: unknown) => {
        console.warn('[TOK] Failed to read async startup action:', err);
      });
    }
  }

  /** Standard keyboard shortcuts supporting both English and Hebrew layouts. */
  private bindKeyboardShortcuts(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onWindowKeyDown);
      this.bindFileDropHandlers();
    }
  }

  private bindFileDropHandlers(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('dragover', (e: DragEvent) => {
      if (e.dataTransfer && e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
      }
    });
    window.addEventListener('drop', (e: DragEvent) => {
      if (!e.dataTransfer || !e.dataTransfer.types.includes('Files')) return;
      // Ignore if BatchImportModal is already open and handled the drop
      if (this.batchImportModalInstance?.element.classList.contains('tok-open')) return;
      if (this.newBookWizardInstance?.isOpen()) return;
      e.preventDefault();
      void this.handleWorkspaceFileDrop(e.dataTransfer);
    });
  }

  private async handleWorkspaceFileDrop(dataTransfer: DataTransfer): Promise<void> {
    const { files: dropped, hasDirectory } = await this.collectDroppedFiles(dataTransfer);
    if (dropped.length === 0) return;

    const supported = dropped.filter(
      (f) => isSupportedImportFileName(f.file.name) && !f.file.name.startsWith('~$')
    );

    if (supported.length >= 2 || (hasDirectory && supported.length >= 1)) {
      const queued = supported.map((f) => createQueuedFileFromWebFile(f.file, f.relativePath));
      this.promptBatchImport(queued);
      return;
    }

    if (supported.length === 1) {
      const single = supported[0].file;
      const singlePath = (single as any).path as string | undefined;
      if (singlePath) {
        this.promptAndImportDocument(singlePath);
      } else {
        const queued = [createQueuedFileFromWebFile(single, supported[0].relativePath)];
        this.promptBatchImport(queued);
      }
    }
  }

  private async collectDroppedFiles(
    dataTransfer: DataTransfer
  ): Promise<{ files: { file: File; relativePath: string }[]; hasDirectory: boolean }> {
    const out: { file: File; relativePath: string }[] = [];
    let hasDirectory = false;
    const MAX_DROP_FILES = 10_000;

    const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
    const entries = items
      .map((item) => (typeof (item as any).webkitGetAsEntry === 'function' ? (item as any).webkitGetAsEntry() : null))
      .filter(Boolean);

    if (entries.length > 0) {
      const readEntry = async (entry: any, prefix: string): Promise<void> => {
        if (out.length >= MAX_DROP_FILES) return;
        if (entry.isFile) {
          const file: File = await new Promise((resolve, reject) => entry.file(resolve, reject));
          out.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
        } else if (entry.isDirectory) {
          hasDirectory = true;
          const reader = entry.createReader();
          const readBatch = (): Promise<any[]> =>
            new Promise((resolve, reject) => reader.readEntries(resolve, reject));
          let batch: any[] = await readBatch();
          while (batch.length > 0 && out.length < MAX_DROP_FILES) {
            for (const child of batch) {
              const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
              await readEntry(child, nextPrefix);
              if (out.length >= MAX_DROP_FILES) break;
            }
            batch = await readBatch();
          }
        }
      };

      for (const entry of entries) {
        await readEntry(entry, '');
        if (out.length >= MAX_DROP_FILES) break;
      }
      return { files: out, hasDirectory };
    }

    for (const file of Array.from(dataTransfer.files || [])) {
      out.push({ file, relativePath: (file as any).webkitRelativePath || file.name });
      if (out.length >= MAX_DROP_FILES) break;
    }
    return { files: out, hasDirectory };
  }

  private handleGlobalKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const isInput = Boolean(
        target && (
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest?.('.tok-story-scroll')
        )
      );

      if (e.key === 'Escape') {
        if (this.findBar && this.findBar.style.display !== 'none') {
          e.preventDefault();
          this.toggleFindReplaceBar(false);
          this.storyEditor?.getElement().focus();
          return;
        }
      }

      if (e.key === 'Escape' && this.focusModeActive && !e.defaultPrevented && !document.querySelector('.tok-overlay.tok-open')) {
        e.preventDefault();
        this.setFocusMode(false);
        return;
      }

      // F9: Focus mode
      if (e.key === 'F9') {
        e.preventDefault();
        this.handleSystemAction('toggle-focus-mode');
        return;
      }

      // F1: Start Guided Tour
      if (e.key === 'F1') {
        e.preventDefault();
        if (
          this.hasOpenDocument &&
          !this.welcomeModalInstance?.element.classList.contains('tok-open') &&
          !this.newBookWizardInstance?.isOpen()
        ) {
          this.guidedTour?.start();
        }
        return;
      }

      // F6: Cycle workspace mode (writing -> normal -> typesetting)
      if (e.key === 'F6') {
        e.preventDefault();
        if (this.hasOpenDocument) {
          const nextMode: WorkspaceMode =
            this.currentWorkspaceMode === 'writing' ? 'typesetting' : 'writing';
          this.setWorkspaceMode(nextMode);
        }
        return;
      }

      // F2: Rename Document
      if (e.key === 'F2') {
        e.preventDefault();
        if (this.hasOpenDocument) this.topBar?.startRenaming();
        return;
      }

      // F7: Text Cleanup & Proofing Wizard
      if (e.key === 'F7') {
        e.preventDefault();
        if (this.hasOpenDocument) {
          this.openTextCleanupWizard();
        }
        return;
      }

      // F8: Print Preflight + jump to next open issue
      if (e.key === 'F8') {
        e.preventDefault();
        if (this.hasOpenDocument) {
          this.openPreflightDialog();
          this.preflightModal.jumpToNextOpenIssue();
        }
        return;
      }

      const hasCtrl = e.ctrlKey || e.metaKey;
      if (!hasCtrl) return;

      const code = e.code;
      const key = e.key.toLowerCase();

      // Ctrl+F / Ctrl+כ: Find & Replace
      if (!e.shiftKey && (code === 'KeyF' || key === 'f' || key === 'כ')) {
        e.preventDefault();
        this.toggleFindReplaceBar(true);
        return;
      }

      // Ctrl+H / Ctrl+י: Replace
      if (!e.shiftKey && (code === 'KeyH' || key === 'h' || key === 'י')) {
        e.preventDefault();
        this.toggleFindReplaceBar(true);
        this.replaceInput?.focus();
        this.replaceInput?.select();
        return;
      }

      // Ctrl+Shift+P: Projects / Welcome Modal
      if (e.shiftKey && (code === 'KeyP' || key === 'p' || key === 'פ')) {
        e.preventDefault();
        this.welcomeModal.show();
        return;
      }

      // Ctrl+Shift+S: Save As
      if (e.shiftKey && (code === 'KeyS' || key === 's' || key === 'ד')) {
        e.preventDefault();
        this.handleSystemAction('save-as');
        return;
      }

      // Ctrl+S: Save Document
      if (!e.shiftKey && (code === 'KeyS' || key === 's' || key === 'ד')) {
        e.preventDefault();
        this.handleSystemAction('save-document');
        return;
      }

      // Ctrl+Shift+C: Text Cleanup Wizard
      if (e.shiftKey && (code === 'KeyC' || key === 'c' || key === 'ב')) {
        e.preventDefault();
        this.openTextCleanupWizard();
        return;
      }

      // Ctrl+Shift+A: AI Editing Assistant
      if (e.shiftKey && (code === 'KeyA' || key === 'a' || key === 'ש')) {
        e.preventDefault();
        this.openAiAssistantModal();
        return;
      }

      // Ctrl+Shift+N: Normalize Hebrew Niqqud & Cantillation
      if (e.shiftKey && (code === 'KeyN' || key === 'n' || key === 'מ')) {
        e.preventDefault();
        this.handleSystemAction('normalize-hebrew');
        return;
      }

      // Ctrl+Alt+J: Full Hebrew Justification
      if (e.altKey && (code === 'KeyJ' || key === 'j' || key === 'ח')) {
        e.preventDefault();
        this.handleSystemAction('apply-justification');
        return;
      }

      // Ctrl+W: Close Document
      if (!e.shiftKey && (code === 'KeyW' || key === 'w')) {
        e.preventDefault();
        if (this.hasOpenDocument) this.closeDocument();
        return;
      }

      // Ctrl+Q: Quit / Exit Application (avoid shadowing Ctrl+E on Hebrew layout where E emits ק)
      if (!e.shiftKey && (code === 'KeyQ' || key === 'q' || key === '/' || (code !== 'KeyE' && key === 'ק'))) {
        e.preventDefault();
        this.handleSystemAction('quit-app');
        return;
      }

      // Ctrl+N: New Document
      if (!e.shiftKey && (code === 'KeyN' || key === 'n' || key === 'מ')) {
        e.preventDefault();
        this.handleSystemAction('new-document');
        return;
      }

      // Ctrl+O: Open Document
      if (!e.shiftKey && (code === 'KeyO' || key === 'o' || key === 'ם')) {
        e.preventDefault();
        this.handleSystemAction('open-document');
        return;
      }

      // Ctrl+Shift+I: Import Document (works everywhere without colliding with Ctrl+I italic)
      if (e.shiftKey && (code === 'KeyI' || key === 'i' || key === 'ן')) {
        e.preventDefault();
        this.handleSystemAction('import-document');
        return;
      }

      // Ctrl+E or Ctrl+P: Export PDF
      if (!e.shiftKey && (code === 'KeyE' || key === 'e' || key === 'ק' || code === 'KeyP' || key === 'p' || key === 'פ')) {
        e.preventDefault();
        this.handleSystemAction('export-pdf');
        return;
      }

      // Ctrl+, : Settings
      if (code === 'Comma' || key === ',' || key === 'ת') {
        e.preventDefault();
        this.settingsModal.show();
        return;
      }

      // Don't hijack typing or input editing
      if (isInput) return;

      // Ctrl+I: Import Document (outside text inputs so Ctrl+I italic works in editors)
      if (!e.shiftKey && (code === 'KeyI' || key === 'i' || key === 'ן')) {
        e.preventDefault();
        this.handleSystemAction('import-document');
        return;
      }

      // Undo / Redo outside text inputs
      if (code === 'KeyZ' || key === 'z' || key === 'ז') {
        e.preventDefault();
        if (e.shiftKey) {
          this.runEditCommand('redo');
        } else {
          this.runEditCommand('undo');
        }
        return;
      }
      if (code === 'KeyY' || key === 'y' || key === 'ט') {
        e.preventDefault();
        this.runEditCommand('redo');
        return;
      }

      // View modes: Ctrl+1 (Canvas / Pages), Ctrl+2 (Split), Ctrl+3 (Story / Text Editor)
      if (code === 'Digit1' || key === '1') {
        e.preventDefault();
        this.setViewMode('canvas');
        this.topBar.setViewMode('canvas');
        return;
      }
      if (code === 'Digit2' || key === '2') {
        e.preventDefault();
        this.setViewMode('split');
        this.topBar.setViewMode('split');
        return;
      }
      if (code === 'Digit3' || key === '3') {
        e.preventDefault();
        this.setViewMode('story');
        this.topBar.setViewMode('story');
        return;
      }

      // Zoom: Ctrl+= / Ctrl++ (Zoom In), Ctrl+- (Zoom Out), Ctrl+0 (Fit / 100%)
      if (code === 'Equal' || key === '=' || key === '+') {
        e.preventDefault();
        const nextZoom = Math.min(300, Math.round(this.canvas.getZoom() * 1.2));
        this.canvas.setZoom(nextZoom);
        this.statusBar.updateStats({ zoom: nextZoom });
        return;
      }
      if (code === 'Minus' || key === '-') {
        e.preventDefault();
        const nextZoom = Math.max(25, Math.round(this.canvas.getZoom() / 1.2));
        this.canvas.setZoom(nextZoom);
        this.statusBar.updateStats({ zoom: nextZoom });
        return;
      }
      if (code === 'Digit0' || key === '0') {
        e.preventDefault();
        this.canvas.fitToWindow();
        return;
      }

      // Add new page: Ctrl+Enter
      if (code === 'Enter' || key === 'enter') {
        e.preventDefault();
        this.addNewPage();
        return;
      }
  }

  /**
   * Cleans up all global event listeners, timers, abort controllers, and sub-components.
   */
  public destroy(): void {
    this.cancelPendingRepaginate();
    if (this.wordCountTimer) {
      clearTimeout(this.wordCountTimer);
      this.wordCountTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onWindowKeyDown);
      window.removeEventListener('beforeunload', this.onBeforeUnload);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('selectionchange', this.onDocumentSelectionChange);
    }
    this.cleanupContextMenuGuard?.();
    this.cleanupContextMenuGuard = null;
    closeAllContextMenus();
    this.storyToolbar?.destroy();
    this.storyEditor?.destroy();
    this.canvas?.destroy();
  }

  /** Re-applies texts owned by the app shell after a language switch. */
  private applyLanguage(): void {
    const dir = i18n.getDirection();
    this.root.dir = dir;
    this.workbench.dir = dir;
    this.storyHeader.textContent = t('appStoryEditorTitle');
    this.updateStoryToolbar();
    // registerItem replaces by id, so plugin-registered commands are kept.
    for (const cmd of this.buildCommands()) this.commandPalette.registerItem(cmd);
    this.refreshThumbnails();
    this.updatePageStats(this.activePageIndex);
    if (this.activeFlowId) {
      this.statusBar.updateStats({ activeFlow: this.flowDisplayName(this.activeFlowId) });
    }
  }

  private flowDisplayName(flowId: string): string {
    const canonical = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    const fromStructure = this.structureBar?.getFlows().find((f) => f.id === canonical || f.id === flowId);
    if (fromStructure?.name) return fromStructure.name;
    const key = FLOW_NAME_KEYS[canonical] || FLOW_NAME_KEYS[flowId];
    return key ? t(key) : canonical;
  }

  /** Paragraph formatting that page view paints on top of the engine's line text. */
  private buildLineRunLookup(): LineRunLookup {
    const sources = new Map<string, LineRunSource>();
    for (const paragraphs of Object.values(this.documentState.flows)) {
      for (const p of paragraphs || []) {
        const spans = p.spans || [];
        const color = p.patch?.color;
        if (!p.id || (spans.length === 0 && !color)) continue;
        sources.set(p.id, { text: stripHtmlTags(p.text || ''), spans, color });
      }
    }
    return (paragraphId) => sources.get(paragraphId);
  }

  /** Shows the flow that is really being edited in the status bar. Call after the active flow or the flow list changes. */
  private syncStatusBarFlow(): void {
    if (!this.statusBar || !this.activeFlowId) return;
    this.statusBar.updateStats({ activeFlow: this.flowDisplayName(this.activeFlowId) });
  }

  private get welcomeModal(): WelcomeModal {
    if (!this.welcomeModalInstance) {
      this.welcomeModalInstance = new WelcomeModal({
        onNewBook: (options) => this.openNewBookWizard(options),
        onOpenProject: (path) => this.handleSystemAction('open-document', path),
        onClose: () => {
          this.welcomeModalInstance?.hide();
        },
        onOpenSettings: () => this.settingsModal.show(),
        onOpenAbout: () => this.aboutModal.show(),
        onOpenGuide: () => this.userGuideModal.show(),
        onExitApp: () => this.handleSystemAction('quit-app')
      });
      this.root.appendChild(this.welcomeModalInstance.element);
    }
    return this.welcomeModalInstance;
  }

  private get newBookWizard(): NewBookWizardModal {
    if (!this.newBookWizardInstance) {
      this.newBookWizardInstance = new NewBookWizardModal({
        onCreate: (request) => this.createBookFromWizard(request),
        onCancel: () => {
          if (!this.hasOpenDocument) this.welcomeModal.show();
        },
        onOpenExisting: () => this.handleSystemAction('open-document')
      });
      this.root.appendChild(this.newBookWizardInstance.element);
    }
    return this.newBookWizardInstance;
  }

  public openNewBookWizard(options: NewBookWizardOpenOptions = {}): void {
    this.newBookWizard.show(options);
  }

  /** Builds the new book from the wizard: the chosen text, template, page size and kind settings. */
  private createBookFromWizard(request: NewBookRequest): void {
    const { result, kind } = request;
    applyBookKindToParagraphs(result.paragraphs, kind);
    const settings = bookKindSettings(
      this.inspector.getDocumentSettings(),
      kind,
      { id: request.pageSize, w: request.widthMm, h: request.heightMm },
      request.title,
      request.author
    );
    this.applyImportedDocument(result, request.sourcePath, kind.template, { settings, quiet: true });
    if (kind.fontSizePt) {
      this.inspector.setTypographySettings({ fontSizePt: kind.fontSizePt, lineHeightPt: kind.lineHeightPt ?? kind.fontSizePt * 1.27 });
    }
    this.showToast(tf('toastBookCreated', { name: request.title }));
  }

  private settingsModalPromise?: Promise<SettingsModal>;
  private async ensureSettingsModal(): Promise<SettingsModal> {
    if (this.settingsModalInstance) return this.settingsModalInstance;
    if (!this.settingsModalPromise) {
      this.settingsModalPromise = import('./components/SettingsModal').then(({ SettingsModal: Ctor }) => {
        this.settingsModalInstance = new Ctor({
          onClose: () => {
            if (!this.hasOpenDocument && !this.welcomeModalInstance?.isOpen()) this.welcomeModal.show();
          },
          pluginEngine: this.pluginEngine,
          showToast: (msg) => this.showToast(msg),
          getGuides: () => this.canvas.getGuides(),
          setGuide: (guide, visible) => {
            const current = this.canvas.getGuides();
            if (guide === 'margins' && current.margins !== visible) this.canvas.toggleMarginsGuide();
            if (guide === 'baseline' && current.baseline !== visible) this.canvas.toggleBaselineGuide();
          },
          getZoom: () => this.canvas.getZoom(),
          onOpenWhatsNew: () => this.openWhatsNew(),
          onStartTour: () => this.guidedTour?.start(),
          setZoom: (z) => {
            this.canvas.setZoom(z);
            this.statusBar.updateStats({ zoom: z });
          }
        });
        this.root.appendChild(this.settingsModalInstance.element);
        return this.settingsModalInstance;
      });
    }
    return this.settingsModalPromise;
  }

  private get settingsModal(): { show: (tab?: Parameters<SettingsModal['show']>[0]) => void } {
    return {
      show: (tab) => {
        void this.ensureSettingsModal().then((m) => m.show(tab));
      },
    };
  }

  private aboutModalPromise?: Promise<AboutModal>;
  private async ensureAboutModal(): Promise<AboutModal> {
    if (this.aboutModalInstance) return this.aboutModalInstance;
    if (!this.aboutModalPromise) {
      this.aboutModalPromise = import('./components/AboutModal').then(({ AboutModal: Ctor }) => {
        this.aboutModalInstance = new Ctor({
          onClose: () => {
            if (!this.hasOpenDocument && !this.welcomeModalInstance?.isOpen()) this.welcomeModal.show();
          },
          onCheckUpdates: () => this.settingsModal.show('updates'),
          onOpenWhatsNew: () => this.openWhatsNew()
        });
        this.root.appendChild(this.aboutModalInstance.element);
        return this.aboutModalInstance;
      });
    }
    return this.aboutModalPromise;
  }

  private get aboutModal(): { show: () => void } {
    return {
      show: () => {
        void this.ensureAboutModal().then((m) => m.show());
      },
    };
  }

  private userGuideModalPromise?: Promise<UserGuideModal>;
  private async ensureUserGuideModal(): Promise<UserGuideModal> {
    if (this.userGuideModalInstance) return this.userGuideModalInstance;
    if (!this.userGuideModalPromise) {
      this.userGuideModalPromise = import('./components/UserGuideModal').then(({ UserGuideModal: Ctor }) => {
        this.userGuideModalInstance = new Ctor({
          onClose: () => {
            if (!this.hasOpenDocument && !this.welcomeModalInstance?.isOpen()) this.welcomeModal.show();
          }
        });
        this.root.appendChild(this.userGuideModalInstance.element);
        return this.userGuideModalInstance;
      });
    }
    return this.userGuideModalPromise;
  }

  private get userGuideModal(): { show: () => void } {
    return {
      show: () => {
        void this.ensureUserGuideModal().then((m) => m.show());
      },
    };
  }

  private syncOutlineFromResponse(res: any): void {
    const outline = res?.outline;
    if (!outline || !Array.isArray(outline.root_nodes)) return;
    const flat: Array<{ id: string; title: string; numberLabel?: string; depth: number; targetParagraphId?: string }> = [];
    const walk = (nodes: any[], depth: number) => {
      for (const n of nodes) {
        flat.push({
          id: String(n.id),
          title: String(n.title || ''),
          numberLabel: n.number_label || undefined,
          depth,
          targetParagraphId: n.target_paragraph_id ? String(n.target_paragraph_id) : undefined,
        });
        if (Array.isArray(n.children)) walk(n.children, depth + 1);
      }
    };
    walk(outline.root_nodes, 0);
    this.structureBar.setOutlineHeadings(flat);
  }

  private get preflightModal(): PreflightModal {
    if (!this.preflightModalInstance) {
      this.preflightModalInstance = new PreflightModal({
        onJumpToPage: (pageIndex) => {
          if (this.currentViewMode === 'story') {
            this.setWorkspaceMode('typesetting');
          }
          this.canvas?.scrollToPage(pageIndex);
        },
        onOpenNikudTransfer: (fontFamily) => {
          this.openNikudTransferModal(fontFamily);
        },
        onWaiveIssue: async (code, reason) => {
          if (!this.preflightWaivers.some((w) => w.code === code)) {
            this.preflightWaivers.push({ code, reason: reason ?? '' });
          }
          const host = getHostBridge();
          if (this.latestPreflightReport && host.has('applyPreflightWaivers')) {
            try {
              const updated = await host.applyPreflightWaivers(
                this.latestPreflightReport,
                this.preflightWaivers
              );
              if (updated && typeof updated === 'object') {
                this.latestPreflightReport = updated as any;
                this.preflightModalInstance?.update(this.latestPreflightReport);
              }
            } catch {
              // Keep local UI waiver state even if host call fails.
            }
          }
        },
        onAutoFixIssue: (issue) => {
          if (issue.check_id === 'geometry') {
            if (!this.documentState.settings) {
              this.documentState.settings = { ...this.inspector.getDocumentSettings() };
            }
            this.documentState.settings.cleanupOptions = {
              ...(this.documentState.settings.cleanupOptions ?? {}),
              bleedMm: 3,
            } as any;
            this.setDirty(true);
            this.scheduleRepaginate();
            this.showToast('שוליי חיתוך (Bleed) עודכנו ל-3 מ"מ');
          } else if (issue.check_id === 'columns') {
            this.scheduleRepaginate();
            this.showToast('מאזן עמודות מחדש...');
          } else if (issue.check_id === 'fonts') {
            this.preflightModalInstance?.hide();
            this.settingsModal.show('fonts');
          } else if (issue.page_number != null && issue.page_number > 0) {
            if (this.currentViewMode === 'story') {
              this.setWorkspaceMode('typesetting');
            }
            this.canvas?.scrollToPage(issue.page_number - 1);
            this.preflightModalInstance?.hide();
          } else {
            this.showToast(issue.suggestion_he || issue.suggestion || issue.message_he || issue.message);
          }
        },
        onClose: () => {
          // Opened from the export dialog: go back to it.
          if (this.preflightReturnToExport) {
            this.preflightReturnToExport = false;
            this.openExportDialog();
          }
        }
      });
      this.root.appendChild(this.preflightModalInstance.element);
    }
    return this.preflightModalInstance;
  }

  /**
   * Page indicator in the status bar: always lands on the page viewer, whatever is on screen
   * (story editor, split view, a side panel closed or showing flows/styles/layers).
   */
  private showPagesViewer(): void {
    // Opens the page list in the right sidebar regardless of workspace or inspector mode.
    this.structureBar.element.style.display = 'flex';
    this.structureBar.showTab('pages');
    this.structureBar.setActivePage(this.activePageIndex);
    this.updateStoryToolbar();
    if (this.currentViewMode !== 'story') this.canvas.scrollToPage(this.activePageIndex);
  }

  private openPreflightDialog(fromExportDialog = false): void {
    this.preflightReturnToExport = fromExportDialog;
    this.preflightModal.show(this.latestPreflightReport);
    // Always run fresh preflight when opening the dialog if none has run yet.
    if (!this.latestPreflightReport && this.hasOpenDocument) {
      const host = getHostBridge();
      if (host.has('runPreflight')) {
        const docRoot = documentStateToDocumentRoot(this.documentState);
        host.runPreflight({
          document: docRoot,
          assetsFrom: this.currentFilePath || undefined,
          standard: this.exportPreflight.standard,
          bleed: this.exportPreflight.bleed,
        }).then((res: any) => {
          const report = res?.report ?? (res?.overall_status ? res : null);
          if (report) {
            this.latestPreflightReport = report;
            this.inspector?.setPreflightReport(report);
            this.preflightModalInstance?.update(report);
            const uiPfStatus: 'clean' | 'warning' | 'error' =
              report.overall_status === 'Fail'
                ? 'error'
                : report.overall_status === 'Warning'
                ? 'warning'
                : 'clean';
            this.statusBar?.updateStats({ preflightStatus: uiPfStatus });
          }
        }).catch((err: any) => {
          console.warn('[TOK] On-demand preflight failed:', err);
        });
      }
    }
  }

  private ornamentsPickerModalPromise?: Promise<OrnamentsPickerModal>;
  private async ensureOrnamentsPickerModal(): Promise<OrnamentsPickerModal> {
    if (this.ornamentsPickerModalInstance) return this.ornamentsPickerModalInstance;
    if (!this.ornamentsPickerModalPromise) {
      this.ornamentsPickerModalPromise = import('./components/OrnamentsPickerModal').then(({ OrnamentsPickerModal: Ctor }) => {
        this.ornamentsPickerModalInstance = new Ctor((ornamentId, assetPath) => {
          const isHe = i18n.getLanguage() === 'he';
          const label = getVectorOrnamentLabel(ornamentId, isHe ? 'he' : 'en');
          this.insertVectorOrnament(ornamentId, label, assetPath);
        });
        this.root.appendChild(this.ornamentsPickerModalInstance.element);
        return this.ornamentsPickerModalInstance;
      });
    }
    return this.ornamentsPickerModalPromise;
  }

  private openOrnamentsPicker(): void {
    void this.ensureOrnamentsPickerModal().then((m) => m.show());
  }

  private textStatsModalPromise?: Promise<TextStatsModal>;
  private async ensureTextStatsModal(): Promise<TextStatsModal> {
    if (this.textStatsModalInstance) return this.textStatsModalInstance;
    if (!this.textStatsModalPromise) {
      this.textStatsModalPromise = import('./components/TextStatsModal').then(({ TextStatsModal: Ctor }) => {
        this.textStatsModalInstance = new Ctor({ onClose: () => {} });
        this.root.appendChild(this.textStatsModalInstance.element);
        return this.textStatsModalInstance;
      });
    }
    return this.textStatsModalPromise;
  }

  private get textStatsModal(): { show: (...args: Parameters<TextStatsModal['show']>) => void } {
    return { show: (...args) => { void this.ensureTextStatsModal().then((m) => m.show(...args)); } };
  }

  private customFlowModalPromise?: Promise<CustomFlowModal>;
  private async ensureCustomFlowModal(): Promise<CustomFlowModal> {
    if (this.customFlowModalInstance) return this.customFlowModalInstance;
    if (!this.customFlowModalPromise) {
      this.customFlowModalPromise = import('./components/CustomFlowModal').then(({ CustomFlowModal: Ctor }) => {
        this.customFlowModalInstance = new Ctor({
          onSubmit: (data) => this.handleAddCustomFlow(data),
          onCancel: () => {}
        });
        this.root.appendChild(this.customFlowModalInstance.element);
        return this.customFlowModalInstance;
      });
    }
    return this.customFlowModalPromise;
  }

  private get customFlowModal(): { show: (...args: Parameters<CustomFlowModal['show']>) => void } {
    return { show: (...args) => { void this.ensureCustomFlowModal().then((m) => m.show(...args)); } };
  }

  private styleEditorModalPromise?: Promise<StyleEditorModal>;
  private async ensureStyleEditorModal(): Promise<StyleEditorModal> {
    if (this.styleEditorModalInstance) return this.styleEditorModalInstance;
    if (!this.styleEditorModalPromise) {
      this.styleEditorModalPromise = import('./components/StyleEditorModal').then(({ StyleEditorModal: Ctor }) => {
        this.styleEditorModalInstance = new Ctor({
          onSave: (style, isNew) => {
            this.structureBar.updateStyle(style);
            this.structureBar.setActiveStyleId(style.id);
            if (!this.documentState.styles) {
              this.documentState.styles = {};
            }
            this.documentState.styles[style.id] = { ...style };
            if (isNew) {
              this.applyStyleToActiveParagraph(style.id);
            } else {
              this.setDirty(true);
              this.updateFormattingToolbarState();
              this.scheduleRepaginate(0);
              this.showToast(tf('toastStyleApplied', { name: style.name }));
            }
          },
          onDelete: (styleId) => {
            this.structureBar.removeStyle(styleId);
            if (this.documentState.styles) {
              delete this.documentState.styles[styleId];
            }
            this.setDirty(true);
            this.scheduleRepaginate(0);
          }
        });
        this.root.appendChild(this.styleEditorModalInstance.element);
        return this.styleEditorModalInstance;
      });
    }
    return this.styleEditorModalPromise;
  }

  private get styleEditorModal(): { show: (...args: Parameters<StyleEditorModal['show']>) => void } {
    return { show: (...args) => { void this.ensureStyleEditorModal().then((m) => m.show(...args)); } };
  }

  private characterStyleEditorModalPromise?: Promise<CharacterStyleEditorModal>;
  private async ensureCharacterStyleEditorModal(): Promise<CharacterStyleEditorModal> {
    if (this.characterStyleEditorModalInstance) return this.characterStyleEditorModalInstance;
    if (!this.characterStyleEditorModalPromise) {
      this.characterStyleEditorModalPromise = import('./components/CharacterStyleEditorModal').then(({ CharacterStyleEditorModal: Ctor }) => {
        this.characterStyleEditorModalInstance = new Ctor({
          getCharacterStyles: () => ((this.documentState as any)?.characterStyles || []),
          onSave: (styles) => {
            if (!this.documentState) return;
            (this.documentState as any).characterStyles = styles;
            this.setDirty(true);
            this.scheduleRepaginate();
            this.showToast('סגנונות התו נשמרו בהצלחה');
          },
          onApplyToSelection: (style) => {
            this.storyEditor?.formatSelection({
              fontFamily: style.fontFamily,
              fontSizePt: style.fontSizePt,
              fontWeight: style.fontWeight,
              italic: style.italic,
              underline: style.underline,
              color: style.color
            });
            this.setDirty(true);
            this.scheduleRepaginate();
          }
        });
        this.root.appendChild(this.characterStyleEditorModalInstance.element);
        return this.characterStyleEditorModalInstance;
      });
    }
    return this.characterStyleEditorModalPromise;
  }

  private get characterStyleEditorModal(): { show: (...args: Parameters<CharacterStyleEditorModal['show']>) => void } {
    return { show: (...args) => { void this.ensureCharacterStyleEditorModal().then((m) => m.show(...args)); } };
  }

  private ensureDocumentStyleSynced(styleId: string): StyleToken | undefined {
    const token = this.structureBar?.getStyles().find((s) => s.id === styleId);
    if (token) {
      if (!this.documentState.styles) {
        this.documentState.styles = {};
      }
      if (!this.documentState.styles[styleId]) {
        this.documentState.styles[styleId] = { ...token };
      }
      return this.documentState.styles[styleId] as StyleToken;
    }
    return undefined;
  }

  private clearStyleOverridingPatch(p: StoryParagraph): void {
    if (!p.patch) return;
    delete p.patch.fontFamily;
    delete p.patch.fontSizePt;
    delete p.patch.fontWeight;
    delete p.patch.lineHeightPt;
    delete p.patch.alignment;
    delete p.patch.color;
    delete p.patch.spaceBeforePt;
    delete p.patch.spaceAfterPt;
    delete p.patch.firstLineIndentPt;
    if (Object.keys(p.patch).length === 0) {
      delete p.patch;
    }
  }

  private applyStyleToActiveParagraph(styleId: string): void {
    const targetFlowId = this.inlineEditFlowId || this.lastCanvasTarget?.flowId || this.activeFlowId || 'gemara';
    const flowParas = this.documentState.flows[targetFlowId] || [];
    const inlineSel = this.inlineStoryEditor?.getStorySelection();
    const storySel = this.storyEditor?.getStorySelection();
    const targetParaId =
      inlineSel?.paraId ||
      this.lastCanvasTarget?.paraId ||
      storySel?.paraId ||
      (flowParas.length > 0 ? flowParas[0].id : null);

    const styleToken = this.ensureDocumentStyleSynced(styleId);

    if (targetParaId) {
      const p = flowParas.find((x) => x.id === targetParaId);
      if (p) {
        p.styleId = styleId;
        this.clearStyleOverridingPatch(p);
      }
      if (this.inlineStoryEditor && this.inlineEditFlowId === targetFlowId) {
        this.inlineStoryEditor.setParagraphStyle(targetParaId, styleId);
        this.endInlinePageEdit(false);
      } else if (this.storyEditor && this.activeFlowId === targetFlowId) {
        this.storyEditor.setParagraphStyle(targetParaId, styleId);
      }
      this.updateFormattingToolbarState();
    }

    this.structureBar.setActiveStyleId(styleId);
    this.setDirty(true);
    this.scheduleRepaginate(0);
    this.inspector.setMode('text-edit');
    this.showToast(tf('toastStyleApplied', { name: styleToken?.name || styleId }));
  }

  private applyStyleToEntireFlow(styleId: string, flowId: string): void {
    const targetFlowId = (flowId && this.documentState.flows[flowId]) ? flowId : (this.activeFlowId || 'gemara');
    const paras = this.documentState.flows[targetFlowId] || [];
    const styleToken = this.ensureDocumentStyleSynced(styleId);

    for (const p of paras) {
      p.styleId = styleId;
      this.clearStyleOverridingPatch(p);
    }

    if (this.inlineStoryEditor && this.inlineEditFlowId === targetFlowId) {
      this.endInlinePageEdit(false);
    }
    if (this.storyEditor && this.activeFlowId === targetFlowId) {
      this.storyEditor.loadStory(paras, false);
    }

    this.structureBar.setActiveStyleId(styleId);
    this.updateFormattingToolbarState();
    this.setDirty(true);
    this.scheduleRepaginate(0);
    this.showToast(tf('toastStyleApplied', { name: styleToken?.name || styleId }));
  }

  public handleAddCustomFlow(data: CustomFlowData): void {
    const flowId = `flow_custom_${Date.now()}`;
    const initialText = `פסקת פתיחה עבור תזרים ${data.name}...`;
    this.documentState.flows[flowId] = [
      {
        id: 'p-' + Date.now(),
        styleId: `style-${flowId}`,
        text: initialText
      }
    ];

    if (!this.documentState.customFlowMetadata) {
      this.documentState.customFlowMetadata = {};
    }
    (this.documentState.customFlowMetadata as Record<string, any>)[flowId] = {
      name: data.name,
      color: data.color,
      role: data.role,
      placement: data.placement,
      preset: data.preset
    };
    if (data.preset === 'rashi-tosafot' || data.preset === 'shulchan-aruch') {
      if (this.documentState.settings && this.documentState.settings.templateType === 'prose') {
        this.documentState.settings.templateType = 'gemara';
      }
    } else if (data.preset === 'polygon-wrap') {
      const overrides = (this.documentState as any).frameOverrides || ((this.documentState as any).frameOverrides = {});
      overrides[`frame-${flowId}-0`] = {
        id: `frame-${flowId}-0`,
        flowId: flowId as any,
        isLShaped: true,
        polygonVertices: [
          { xMm: 0, yMm: 0 },
          { xMm: 120, yMm: 0 },
          { xMm: 120, yMm: 80 },
          { xMm: 60, yMm: 80 },
          { xMm: 60, yMm: 180 },
          { xMm: 0, yMm: 180 }
        ]
      };
    }

    const newFlowItem: MultiFlowItem = {
      id: flowId,
      name: data.name,
      color: data.color,
      role: data.role,
      wordCount: initialText.split(/\s+/).length,
      isActive: true,
      layoutPlacement: data.placement
    };

    this.structureBar.addFlow(newFlowItem);
    this.structureBar.addStyle({
      id: `style-${flowId}`,
      name: data.name,
      fontFamily: 'Frank Ruhl Libre',
      fontSizePt: data.placement === 'bottom' ? 10 : 12,
      fontWeight: 400,
      flowId: flowId
    });

    this.switchActiveFlow(flowId);
    this.setDirty(true);
    this.repaginateAndSync(true);
    this.showToast(tf('toastFlowCreated', { name: data.name }));
  }

  private applyCustomTemplateSettings(customTemplate?: CustomTemplate): void {
    if (!customTemplate) return;
    const baseSettings = this.documentState.settings || { ...this.inspector.getDocumentSettings() };
    const pageDims: Record<CustomTemplate['pageSize'], { w: number; h: number }> = {
      '17x24': { w: 170, h: 240 },
      A4: { w: 210, h: 297 },
      B5: { w: 176, h: 250 },
      Crown: { w: 189, h: 246 },
    };
    const dims = pageDims[customTemplate.pageSize] || pageDims['17x24'];
    this.documentState.settings = {
      ...baseSettings,
      pageSize: customTemplate.pageSize,
      pageWidthMm: dims.w,
      pageHeightMm: dims.h,
      columns: customTemplate.columns,
      customTemplateId: customTemplate.id,
      customTemplateName: customTemplate.name,
    };
    this.inspector.setDocumentSettings(this.documentState.settings);
    this.inspector.setTypographySettings({
      fontFamily: customTemplate.fontFamily,
      fontSizePt: customTemplate.fontSizePt,
      lineHeightPt: customTemplate.lineHeightPt,
    });
    const activeParas = this.documentState.flows[this.activeFlowId || 'gemara'] || [];
    for (const p of activeParas) {
      p.patch = {
        ...(p.patch || {}),
        fontFamily: customTemplate.fontFamily,
        fontSizePt: customTemplate.fontSizePt,
        lineHeightPt: customTemplate.lineHeightPt,
      };
    }
    if (this.storyEditor) {
      this.storyEditor.loadStory(activeParas, false);
    }
    this.repaginateAndSync(true);
  }

  private get importTemplateModal(): ImportTemplateModal {
    if (!this.importTemplateModalInstance) {
      this.importTemplateModalInstance = new ImportTemplateModal({
        onSelect: (templateId, customTemplate, suggestedConfig) => {
          if (this.isChangingActiveDocumentTemplate) {
            this.isChangingActiveDocumentTemplate = false;
            this.changeDocumentTemplate(templateId);
            this.applyCustomTemplateSettings(customTemplate);
            this.applySuggestedSectionConfig(suggestedConfig);
            return;
          }
          if (this.isCreatingNewDocument) {
            this.isCreatingNewDocument = false;
            this.handleTemplateSelect(templateId);
            this.applyCustomTemplateSettings(customTemplate);
            this.applySuggestedSectionConfig(suggestedConfig);
            return;
          }
          if (this.pendingImportResult) {
            rememberImportTemplate(this.pendingImportResult.filePath, templateId);
            this.applyImportedDocument(this.pendingImportResult.result, this.pendingImportResult.filePath, templateId);
            this.applyCustomTemplateSettings(customTemplate);
            this.applySuggestedSectionConfig(suggestedConfig);
            this.pendingImportResult = null;
          }
        },
        onCancel: () => {
          this.isChangingActiveDocumentTemplate = false;
          this.isCreatingNewDocument = false;
          this.pendingImportResult = null;
          if (!this.hasOpenDocument) {
            this.welcomeModal.show();
          }
        }
      });
      this.root.appendChild(this.importTemplateModalInstance.element);
    }
    return this.importTemplateModalInstance;
  }

  private applySuggestedSectionConfig(config?: SuggestedSectionConfig): void {
    if (!config) return;
    if (!this.documentState.settings) {
      this.documentState.settings = { ...this.inspector.getDocumentSettings() };
    }
    if (typeof config.columnCount === 'number') {
      this.documentState.settings.columns = config.columnCount;
    }
    if (typeof config.columnGutterPt === 'number') {
      this.documentState.settings.columnGapMm = Number(((config.columnGutterPt * 25.4) / 72).toFixed(2));
    }
    this.documentState.settings.drawColumnRule = config.drawColumnRule;
    this.inspector.setDocumentSettings(this.documentState.settings);
    this.repaginateAndSync(true);
  }

  public async analyzeFileLayoutForImport(filePath: string) {
    try {
      return await analyzePageLayout(filePath, 1, 10);
    } catch {
      return null;
    }
  }

  private get batchImportModal(): BatchImportModal {
    if (!this.batchImportModalInstance) {
      this.batchImportModalInstance = new BatchImportModal({
        onStartImport: (options) => this.executeBatchImport(options),
        onCancel: () => {
          if (!this.hasOpenDocument) this.welcomeModal.show();
        }
      });
      this.root.appendChild(this.batchImportModalInstance.element);
    }
    return this.batchImportModalInstance;
  }

  private textCleanupModalPromise?: Promise<TextCleanupModal>;
  private async ensureTextCleanupModal(): Promise<TextCleanupModal> {
    if (this.textCleanupModalInstance) return this.textCleanupModalInstance;
    if (!this.textCleanupModalPromise) {
      this.textCleanupModalPromise = import('./components/TextCleanupModal').then(({ TextCleanupModal: Ctor }) => {
        this.textCleanupModalInstance = new Ctor({
          onApply: (options) => this.applyTextCleanup(options),
          onFixParagraph: (paraId, newText) => {
            const flowId = this.activeFlowId || 'gemara';
            const story = this.documentState.flows[flowId];
            const para = story?.find((p) => p.id === paraId);
            if (para) {
              para.text = newText;
              this.storyEditor?.loadStory(story);
              this.setDirty(true);
              this.scheduleRepaginate();
            }
          },
          onJumpToParagraph: (paraId) => {
            if (this.currentWorkspaceMode === 'typesetting' && this.currentViewMode === 'canvas') {
              this.setViewMode('split');
            }
            const elTarget = this.storyEditor?.getElement().querySelector<HTMLElement>(`[data-para-id="${paraId}"]`);
            elTarget?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            elTarget?.focus();
          },
          onOptionsChange: (options) => {
            if (!this.documentState.settings) {
              this.documentState.settings = { ...this.inspector.getDocumentSettings() };
            }
            this.documentState.settings.cleanupOptions = { ...options };
          }
        });
        this.root.appendChild(this.textCleanupModalInstance.element);
        return this.textCleanupModalInstance;
      });
    }
    return this.textCleanupModalPromise;
  }

  private get textCleanupModal(): { show: (...args: Parameters<TextCleanupModal['show']>) => void } {
    return { show: (...args) => { void this.ensureTextCleanupModal().then((m) => m.show(...args)); } };
  }

  private nakdanModalPromise?: Promise<NakdanModal>;
  private async ensureNakdanModal(): Promise<NakdanModal> {
    if (this.nakdanModalInstance) return this.nakdanModalInstance;
    if (!this.nakdanModalPromise) {
      this.nakdanModalPromise = import('./components/NakdanModal').then(({ NakdanModal: Ctor }) => {
        this.nakdanModalInstance = new Ctor({
          onApply: (updates) => this.applyNakdanUpdates(updates),
          onToast: (msg) => this.showToast(msg),
        });
        this.root.appendChild(this.nakdanModalInstance.element);
        return this.nakdanModalInstance;
      });
    }
    return this.nakdanModalPromise;
  }

  private get nakdanModal(): { show: NakdanModal['show'] } {
    return {
      show: (opts) => {
        void this.ensureNakdanModal().then((m) => m.show(opts));
      },
    };
  }

  private nikudTransferModalPromise?: Promise<NikudTransferModal>;
  private async ensureNikudTransferModal(): Promise<NikudTransferModal> {
    if (this.nikudTransferModalInstance) return this.nikudTransferModalInstance;
    if (!this.nikudTransferModalPromise) {
      this.nikudTransferModalPromise = import('./components/NikudTransferModal').then(({ NikudTransferModal: Ctor }) => {
        this.nikudTransferModalInstance = new Ctor({
          onToast: (msg) => this.showToast(msg),
          onFontBuilt: (font) => this.useBuiltFont(font),
        });
        this.root.appendChild(this.nikudTransferModalInstance.element);
        return this.nikudTransferModalInstance;
      });
    }
    return this.nikudTransferModalPromise;
  }

  /** Registers a freshly built font and switches the open document to it. */
  private useBuiltFont(font: { family: string; originalFamily?: string; assetUrl: string }): void {
    const styleId = `tok-custom-font-${font.family.replace(/[^a-z0-9_-]/gi, '_')}`;
    // A rebuild keeps the family name, so the previous face has to be replaced.
    document.getElementById(styleId)?.remove();
    const face = document.createElement('style');
    face.id = styleId;
    face.textContent = `@font-face { font-family: '${font.family.replace(/'/g, "\\'")}'; src: url('${font.assetUrl.replace(/'/g, "\\'")}') format('truetype'); font-display: swap; }`;
    document.head.appendChild(face);
    registerFontFamily(font.family);

    if (this.workbench.getAttribute('data-has-document') !== 'true') return;
    const styles = this.documentState.styles ?? (this.documentState.styles = {});
    const main = styles['main-text'] ?? { id: 'main-text', name: 'טקסט ראשי', fontSizePt: 12, lineHeightPt: 18 };
    styles['main-text'] = { ...main, fontFamily: font.family };
    const original = font.originalFamily ?? main.fontFamily ?? 'Frank Ruhl Libre';
    this.applyFontSubstitutions({ [original]: font.family });
  }

  public openNikudTransferModal(fontFamily?: string): void {
    void this.ensureNikudTransferModal().then((m) => m.show(fontFamily));
  }

  private translateModalPromise?: Promise<TranslateModal>;
  private async ensureTranslateModal(): Promise<TranslateModal> {
    if (this.translateModalInstance) return this.translateModalInstance;
    if (!this.translateModalPromise) {
      this.translateModalPromise = import('./components/TranslateModal').then(({ TranslateModal: Ctor }) => {
        this.translateModalInstance = new Ctor({
          onApply: (updates) => this.applyTranslateUpdates(updates),
          onToast: (msg) => this.showToast(msg)
        });
        this.root.appendChild(this.translateModalInstance.element);
        return this.translateModalInstance;
      });
    }
    return this.translateModalPromise;
  }

  private get translateModal(): { show: TranslateModal['show'] } {
    return {
      show: (opts) => {
        void this.ensureTranslateModal().then((m) => m.show(opts));
      },
    };
  }

  private aiAssistantModalPromise?: Promise<AiAssistantModal>;
  private async ensureAiAssistantModal(): Promise<AiAssistantModal> {
    if (this.aiAssistantModalInstance) return this.aiAssistantModalInstance;
    if (!this.aiAssistantModalPromise) {
      this.aiAssistantModalPromise = import('./components/AiAssistantModal').then(({ AiAssistantModal: Ctor }) => {
        this.aiAssistantModalInstance = new Ctor({
          onOpenSettings: () => this.settingsModal.show('ai'),
          onToast: (msg, isError) => this.showToast(msg, isError)
        });
        this.root.appendChild(this.aiAssistantModalInstance.element);
        return this.aiAssistantModalInstance;
      });
    }
    return this.aiAssistantModalPromise;
  }

  private get aiAssistantModal(): { show: AiAssistantModal['show'] } {
    return {
      show: (opts) => {
        void this.ensureAiAssistantModal().then((m) => m.show(opts));
      },
    };
  }

  private tocModalPromise?: Promise<TocModal>;
  private async ensureTocModal(): Promise<TocModal> {
    if (this.tocModalInstance) return this.tocModalInstance;
    if (!this.tocModalPromise) {
      this.tocModalPromise = import('./components/TocModal').then(({ TocModal: Ctor }) => {
        this.tocModalInstance = new Ctor({
          getDocumentJson: () => documentStateToDocumentRoot(this.documentState),
          getHostBridge: () => getHostBridge(),
          onApplyDocument: (updatedDoc) => {
            void this.loadDocumentRoot(
              updatedDoc as Parameters<typeof documentRootToDocumentState>[0],
              this.currentFilePath || '',
              this.documentTitle
            );
            this.setDirty(true);
          },
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.tocModalInstance.element);
        return this.tocModalInstance;
      });
    }
    return this.tocModalPromise;
  }

  private get tocModal(): { show: (...args: Parameters<TocModal['show']>) => void } {
    return { show: (...args) => { void this.ensureTocModal().then((m) => m.show(...args)); } };
  }

  private torahIndexModalPromise?: Promise<TorahIndexModal>;
  private async ensureTorahIndexModal(): Promise<TorahIndexModal> {
    if (this.torahIndexModalInstance) return this.torahIndexModalInstance;
    if (!this.torahIndexModalPromise) {
      this.torahIndexModalPromise = import('./components/TorahIndexModal').then(({ TorahIndexModal: Ctor }) => {
        this.torahIndexModalInstance = new Ctor({
          getDocumentJson: () => documentStateToDocumentRoot(this.documentState),
          getHostBridge: () => getHostBridge(),
          onApplyDocument: (updatedDoc) => {
            void this.loadDocumentRoot(
              updatedDoc as Parameters<typeof documentRootToDocumentState>[0],
              this.currentFilePath || '',
              this.documentTitle
            );
            this.setDirty(true);
          },
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.torahIndexModalInstance.element);
        return this.torahIndexModalInstance;
      });
    }
    return this.torahIndexModalPromise;
  }

  private get torahIndexModal(): { show: (...args: Parameters<TorahIndexModal['show']>) => void } {
    return { show: (...args) => { void this.ensureTorahIndexModal().then((m) => m.show(...args)); } };
  }

  private get sacredPagesModal(): SacredPagesModal {
    if (!this.sacredPagesModalInstance) {
      this.sacredPagesModalInstance = new SacredPagesModal({
        onInsertDedication: async (spec) => {
          const flowId = this.activeFlowId || 'gemara';
          const host = getHostBridge();
          if (host.has('insertDedicationSection')) {
            try {
              const docRoot = documentStateToDocumentRoot(this.documentState);
              const updated = await host.insertDedicationSection(docRoot, spec, 0);
              const nextRoot = (updated as any)?.document ?? ((updated as any)?.sections ? updated : null);
              if (nextRoot && Array.isArray(nextRoot.sections)) {
                await this.loadDocumentRoot(nextRoot, this.currentFilePath || '', this.documentTitle);
                this.setDirty(true);
                this.showToast(`נוסף דף הקדשה: ${spec.heading}`);
                return;
              }
            } catch (err) {
              console.warn('[TOK] insertDedicationSection failed, using local fallback:', err);
            }
          }
          const lines = [spec.heading, spec.honoree, spec.parents_line, spec.date_line, ...spec.body_lines]
            .map((l) => l.trim())
            .filter(Boolean);
          if (!this.documentState.flows[flowId]) {
            this.documentState.flows[flowId] = [];
          }
          const paras = lines.map((line, i) => {
            const para = createStoryParagraph(line, i === 0 ? 'heading-1' : 'default-body', undefined, {
              alignment: 'Center',
            });
            if (i === 0 && (spec.ornament_id || spec.ornament_asset_path)) {
              const ornId = spec.ornament_id || 'custom_asset';
              const isCandle = ornId.startsWith('memorial_candle');
              para.ornament = {
                ornamentId: ornId,
                ...(spec.ornament_asset_path ? { assetPath: spec.ornament_asset_path } : {}),
                widthPt: isCandle ? 72 : 120,
                heightPt: isCandle ? 64 : 18,
                placement: 'AfterParagraph',
              };
            }
            return para;
          });
          if (paras.length > 0) {
            if (this.documentState.flows[flowId].length > 0) {
              this.documentState.flows[flowId][0].pageBreakBefore = true;
            }
            this.documentState.flows[flowId] = [...paras, ...this.documentState.flows[flowId]];
            this.storyEditor.loadStory(this.documentState.flows[flowId]);
            this.setDirty(true);
            this.scheduleRepaginate();
          }
          this.showToast(`נוסף דף הקדשה: ${spec.heading}`);
        },
        onInsertDivider: async (spec) => {
          const flowId = this.activeFlowId || 'gemara';
          const host = getHostBridge();
          if (host.has('insertDividerSection')) {
            try {
              const docRoot = documentStateToDocumentRoot(this.documentState);
              const updated = await host.insertDividerSection(docRoot, spec, undefined);
              const nextRoot = (updated as any)?.document ?? ((updated as any)?.sections ? updated : null);
              if (nextRoot && Array.isArray(nextRoot.sections)) {
                await this.loadDocumentRoot(nextRoot, this.currentFilePath || '', this.documentTitle);
                this.setDirty(true);
                this.showToast(`נוסף דף חוצץ: ${spec.title}`);
                return;
              }
            } catch (err) {
              console.warn('[TOK] insertDividerSection failed, using local fallback:', err);
            }
          }
          const lines = [spec.title, spec.subtitle].map((l) => l.trim()).filter(Boolean);
          if (!this.documentState.flows[flowId]) {
            this.documentState.flows[flowId] = [];
          }
          const paras = lines.map((line, i) => {
            const para = createStoryParagraph(line, i === 0 ? 'heading-1' : 'default-body', undefined, {
              alignment: 'Center',
            });
            if (i === 0) para.pageBreakBefore = true;
            return para;
          });
          if (paras.length > 0) {
            this.documentState.flows[flowId] = [...this.documentState.flows[flowId], ...paras];
            this.storyEditor.loadStory(this.documentState.flows[flowId]);
            this.setDirty(true);
            this.scheduleRepaginate();
          }
          this.showToast(`נוסף דף חוצץ: ${spec.title}`);
        },
      });
      this.root.appendChild(this.sacredPagesModalInstance.element);
    }
    return this.sacredPagesModalInstance;
  }

  private otzariaVerifyModalPromise?: Promise<OtzariaVerifyModal>;
  private async ensureOtzariaVerifyModal(): Promise<OtzariaVerifyModal> {
    if (this.otzariaVerifyModalInstance) return this.otzariaVerifyModalInstance;
    if (!this.otzariaVerifyModalPromise) {
      this.otzariaVerifyModalPromise = import('./components/OtzariaVerifyModal').then(({ OtzariaVerifyModal: Ctor }) => {
        this.otzariaVerifyModalInstance = new Ctor({
          getDocumentJson: () => documentStateToDocumentRoot(this.documentState),
          getHostBridge: () => getHostBridge(),
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.otzariaVerifyModalInstance.element);
        return this.otzariaVerifyModalInstance;
      });
    }
    return this.otzariaVerifyModalPromise;
  }

  private get otzariaVerifyModal(): { show: (...args: Parameters<OtzariaVerifyModal['show']>) => void } {
    return { show: (...args) => { void this.ensureOtzariaVerifyModal().then((m) => m.show(...args)); } };
  }

  private masterPagesModalPromise?: Promise<MasterPagesModal>;
  private async ensureMasterPagesModal(): Promise<MasterPagesModal> {
    if (this.masterPagesModalInstance) return this.masterPagesModalInstance;
    if (!this.masterPagesModalPromise) {
      this.masterPagesModalPromise = import('./components/MasterPagesModal').then(({ MasterPagesModal: Ctor }) => {
        this.masterPagesModalInstance = new Ctor({
          getDocumentJson: () => documentStateToDocumentRoot(this.documentState) as unknown as {
            master_pages?: Array<{
              id: string;
              name: string;
              based_on?: string | null;
              margin_top_mm?: number | null;
              columns?: number | null;
              suppress_running_header: boolean;
              suppress_page_number: boolean;
            }>;
            sections?: Array<{ id: string; title: string; master_page_id?: string }>;
          },
          onApplyMasterPages: (masterPages, assignments) => {
            this.documentState.masterPages = masterPages as unknown as Array<Record<string, unknown>>;
            const root = documentStateToDocumentRoot(this.documentState) as unknown as Record<string, unknown> & {
              master_pages?: unknown[];
              sections?: Array<{ master_page_id?: string }>;
            };
            root.master_pages = masterPages;
            if (Array.isArray(root.sections)) {
              root.sections.forEach((sec, idx) => {
                if (assignments[idx]) sec.master_page_id = assignments[idx];
              });
            }
            void this.loadDocumentRoot(
              root as unknown as Parameters<typeof documentRootToDocumentState>[0],
              this.currentFilePath || '',
              this.documentTitle
            );
            this.setDirty(true);
          },
          onNotify: (msg) => this.showToast(msg),
        });
        this.root.appendChild(this.masterPagesModalInstance.element);
        return this.masterPagesModalInstance;
      });
    }
    return this.masterPagesModalPromise;
  }

  private get masterPagesModal(): { show: (...args: Parameters<MasterPagesModal['show']>) => void } {
    return { show: (...args) => { void this.ensureMasterPagesModal().then((m) => m.show(...args)); } };
  }

  private imagePropertiesModalPromise?: Promise<ImagePropertiesModal>;
  private async ensureImagePropertiesModal(): Promise<ImagePropertiesModal> {
    if (this.imagePropertiesModalInstance) return this.imagePropertiesModalInstance;
    if (!this.imagePropertiesModalPromise) {
      this.imagePropertiesModalPromise = import('./components/ImagePropertiesModal').then(({ ImagePropertiesModal: Ctor }) => {
        this.imagePropertiesModalInstance = new Ctor({
          getImagesList: () => {
            const list: Array<{
              paragraphId: string;
              assetPath: string;
              settings: import('./components/ImagePropertiesModal').ImageWrapSettings;
            }> = [];
            for (const flowId of Object.keys(this.documentState.flows || {})) {
              for (const p of this.documentState.flows[flowId] || []) {
                const img = (p as unknown as { image?: Record<string, unknown> }).image;
                if (img) {
                  const crop = (img.crop as Record<string, number> | undefined) || {};
                  const border = (img.border as Record<string, unknown> | undefined) || {};
                  list.push({
                    paragraphId: p.id,
                  assetPath: String(img.asset_path || img.assetPath || 'image'),
                  settings: {
                    wrapMode: (img.wrap_mode as 'Inline') || 'Inline',
                    standoffPt: Number(img.standoff_pt ?? 8),
                    rotationDeg: Number(img.rotation_deg ?? 0),
                    cropTop: Math.round((crop.top ?? 0) * 100),
                    cropRight: Math.round((crop.right ?? 0) * 100),
                    cropBottom: Math.round((crop.bottom ?? 0) * 100),
                    cropLeft: Math.round((crop.left ?? 0) * 100),
                    borderWidthPt: Number(border.width_pt ?? 0),
                    borderColor: String(border.color || '#1e293b'),
                    borderRadiusPt: Number(border.radius_pt ?? 0),
                    opacity: Math.round(Number(img.opacity ?? 1) * 100),
                    widthPt: Number(img.width_pt ?? 160),
                    heightPt: Number(img.height_pt ?? 120),
                    offsetXPt: Number(img.offset_x_pt ?? 0),
                    offsetYPt: Number(img.offset_y_pt ?? 0),
                  },
                });
              }
            }
          }
          return list;
        },
        onApplyImageSettings: (paragraphId, settings) => {
          for (const flowId of Object.keys(this.documentState.flows || {})) {
            for (const p of this.documentState.flows[flowId] || []) {
              if (p.id === paragraphId) {
                const pAny = p as unknown as { image?: Record<string, unknown> };
                if (pAny.image) {
                  pAny.image.wrap_mode = settings.wrapMode;
                  pAny.image.standoff_pt = settings.standoffPt;
                  pAny.image.rotation_deg = settings.rotationDeg;
                  pAny.image.crop = {
                    top: settings.cropTop / 100,
                    right: settings.cropRight / 100,
                    bottom: settings.cropBottom / 100,
                    left: settings.cropLeft / 100,
                  };
                  pAny.image.border =
                    settings.borderWidthPt > 0
                      ? {
                          width_pt: settings.borderWidthPt,
                          color: settings.borderColor,
                          radius_pt: settings.borderRadiusPt,
                        }
                      : undefined;
                  pAny.image.opacity = Math.max(0.05, Math.min(1, (settings.opacity ?? 100) / 100));
                  if (typeof settings.widthPt === 'number' && settings.widthPt > 0) {
                    pAny.image.width_pt = settings.widthPt;
                  }
                  if (typeof settings.heightPt === 'number' && settings.heightPt > 0) {
                    pAny.image.height_pt = settings.heightPt;
                  }
                  if (typeof settings.offsetXPt === 'number') {
                    pAny.image.offset_x_pt = settings.offsetXPt;
                  }
                  if (typeof settings.offsetYPt === 'number') {
                    pAny.image.offset_y_pt = settings.offsetYPt;
                  }
                }
              }
            }
          }
          this.pendingModifiedNodeId = null;
          this.setDirty(true);
          this.repaginateAndSync(true);
        },
        onNotify: (msg) => this.showToast(msg),
      });
      this.root.appendChild(this.imagePropertiesModalInstance.element);
      return this.imagePropertiesModalInstance;
      });
    }
    return this.imagePropertiesModalPromise;
  }

  private get imagePropertiesModal(): { show: (...args: Parameters<ImagePropertiesModal['show']>) => void } {
    return { show: (...args) => { void this.ensureImagePropertiesModal().then((m) => m.show(...args)); } };
  }

  private tableEditorModalPromise?: Promise<TableEditorModal>;
  private async ensureTableEditorModal(): Promise<TableEditorModal> {
    if (this.tableEditorModalInstance) return this.tableEditorModalInstance;
    if (!this.tableEditorModalPromise) {
      this.tableEditorModalPromise = import('./components/TableEditorModal').then(({ TableEditorModal: Ctor }) => {
        this.tableEditorModalInstance = new Ctor({
          getTables: () => {
          const out: Array<{
            paragraphId: string;
            label: string;
            table: import('./components/TableEditorModal').TableBlockData;
          }> = [];
          for (const flowId of Object.keys(this.documentState.flows || {})) {
            for (const p of this.documentState.flows[flowId] || []) {
              const pAny = p as unknown as {
                table?: import('./components/TableEditorModal').TableBlockData;
              };
              if (pAny.table) {
                out.push({
                  paragraphId: p.id,
                  label: `טבלה (${pAny.table.rows?.length ?? 0} שורות)`,
                  table: pAny.table,
                });
              }
            }
          }
          return out;
        },
        onSaveTable: (paragraphId, table) => {
          const activeKey = this.activeFlowId || Object.keys(this.documentState.flows || {})[0] || 'gemara';
          const paras = this.documentState.flows[activeKey] || [];
          if (paragraphId) {
            for (const fId of Object.keys(this.documentState.flows || {})) {
              for (const p of this.documentState.flows[fId] || []) {
                if (p.id === paragraphId) {
                  (p as unknown as { table?: unknown }).table = table;
                }
              }
            }
          } else {
            paras.push({
              id: crypto.randomUUID ? crypto.randomUUID() : `tbl-${Date.now()}`,
              styleId: 'default',
              text: '',
              table,
            } as unknown as (typeof paras)[number]);
            this.documentState.flows[activeKey] = paras;
          }
          this.setDirty(true);
          this.repaginateAndSync(true);
        },
        onNotify: (msg) => this.showToast(msg),
      });
      this.root.appendChild(this.tableEditorModalInstance.element);
      return this.tableEditorModalInstance;
      });
    }
    return this.tableEditorModalPromise;
  }

  private get tableEditorModal(): { show: (...args: Parameters<TableEditorModal['show']>) => void } {
    return { show: (...args) => { void this.ensureTableEditorModal().then((m) => m.show(...args)); } };
  }

  private visualDiffModalPromise?: Promise<VisualDiffModal>;
  private async ensureVisualDiffModal(): Promise<VisualDiffModal> {
    if (this.visualDiffModalInstance) return this.visualDiffModalInstance;
    if (!this.visualDiffModalPromise) {
      this.visualDiffModalPromise = import('./components/VisualDiffModal').then(({ VisualDiffModal: Ctor }) => {
        this.visualDiffModalInstance = new Ctor({
          getDocumentJson: () => documentStateToDocumentRoot(this.documentState),
          getHostBridge: () => getHostBridge(),
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.visualDiffModalInstance.element);
        return this.visualDiffModalInstance;
      });
    }
    return this.visualDiffModalPromise;
  }

  private bookFlipView?: Promise<BookFlipView>;
  private openBookFlip(): void {
    this.bookFlipView ??= import('./components/BookFlipView').then(({ BookFlipView: Ctor }) => {
      const view = new Ctor({
        getPageCount: () => this.pages.length,
        getPageSize: () => ({ widthPt: this.pages[0]?.widthPt ?? 482, heightPt: this.pages[0]?.heightPt ?? 680 }),
        renderPage: (position, host) => this.canvas.renderStaticPage(position, host),
        onClose: (position) => {
          if (this.currentViewMode !== 'story') this.canvas.scrollToPage(position);
        }
      });
      this.root.appendChild(view.element);
      return view;
    });
    void this.bookFlipView.then((v) => v.show(this.activePageIndex));
  }

  private printSheetsModal?: Promise<PrintSheetsModal>;
  private openPrintSheets(): void {
    this.printSheetsModal ??= import('./components/PrintSheetsModal').then(({ PrintSheetsModal: Ctor }) => {
      const modal = new Ctor({ getPageCount: () => this.pages.length });
      this.root.appendChild(modal.element);
      return modal;
    });
    void this.printSheetsModal.then((m) => m.show());
  }

  private versionTimelineModal?: Promise<VersionTimelineModal>;
  private openVersionTimeline(): void {
    this.versionTimelineModal ??= import('./components/VersionTimelineModal').then(({ VersionTimelineModal: Ctor }) => {
      const modal = new Ctor({
        store: this.versionStore,
        getDocumentId: () => documentStateToDocumentRoot(this.documentState).id,
        capture: () => this.captureVersion(),
        restore: async (point) => {
          await this.loadDocumentRoot(JSON.parse(point.documentJson), this.currentFilePath || '', this.documentTitle);
          this.setDirty(true);
        },
        onNotify: (message, isError) => this.showToast(message, isError)
      });
      this.root.appendChild(modal.element);
      return modal;
    });
    void this.versionTimelineModal.then((m) => m.show());
  }

  private coverWizardModal?: Promise<CoverWizardModal>;
  private openCoverWizard(): void {
    void this.ensureCoverWizard().then((m) => m.show());
  }

  private ensureCoverWizard(): Promise<CoverWizardModal> {
    this.coverWizardModal ??= import('./components/CoverWizardModal').then(({ CoverWizardModal: Ctor }) => {
      const modal = new Ctor({
        getDocument: () => {
          const s = this.documentState.settings;
          const page = this.pages[0];
          return {
            documentId: documentStateToDocumentRoot(this.documentState).id,
            title: this.documentTitle,
            subtitle: s?.coverSubtitle ?? '',
            author: s?.author ?? '',
            binding: s?.coverBinding,
            pageCount: this.pages.length,
            pageWidthMm: s?.pageWidthMm || (page?.widthPt ?? 482) * 25.4 / 72,
            pageHeightMm: s?.pageHeightMm || (page?.heightPt ?? 680) * 25.4 / 72
          };
        },
        onOpenMockup: () => this.openBookMockup(),
        onNotify: (message, isError) => this.showToast(message, isError)
      });
      this.root.appendChild(modal.element);
      return modal;
    });
    return this.coverWizardModal;
  }

  private bookMockupModal?: Promise<BookMockupModal>;
  private openBookMockup(): void {
    this.bookMockupModal ??= import('./components/BookMockupModal').then(({ BookMockupModal: Ctor }) => {
      const modal = new Ctor({
        getArtwork: async () => (await this.ensureCoverWizard()).artwork(),
        onNotify: (message, isError) => this.showToast(message, isError)
      });
      this.root.appendChild(modal.element);
      return modal;
    });
    void this.bookMockupModal.then((m) => m.show());
  }

  /** Typesets a document in full, outside the live view. */
  private async typesetPages(document: ReturnType<typeof documentStateToDocumentRoot>, withGlyphs: boolean): Promise<PageLayoutBox[]> {
    const res = await getHostBridge().typesetDocument({
      document,
      assetsFrom: this.currentFilePath || undefined,
      withPreflight: false,
      incremental: false,
      ...(withGlyphs ? {} : { viewportPage: 0, viewportRadius: 0 })
    });
    const { error, message } = res as { error?: string; message?: string };
    if (!res.success) throw new Error(error || message || 'Typesetting failed');
    return readTypesetResponse(res).pages;
  }

  private bookOptimizerModal?: Promise<BookOptimizerModal>;
  private openBookOptimizer(): void {
    this.bookOptimizerModal ??= Promise.all([import('./components/BookOptimizerModal'), import('./utils/layoutOptimizer.js')]).then(
      ([{ BookOptimizerModal: Ctor }, { applyLayoutVariant }]) => {
        const modal = new Ctor({
          canTypeset: () => getHostBridge().has('typesetDocument'),
          getDocument: () => documentStateToDocumentRoot(this.getDocumentState()),
          typeset: (doc) => this.typesetPages(doc, false),
          onTrialsFinished: () => void this.repaginateAndSync(true),
          apply: async (root, variant) => {
            const next = applyLayoutVariant(root, variant);
            if (!next) throw new Error('The layout change could not be applied');
            await this.versionStore.add({ ...this.captureVersion(), name: t('optimizerVersionName'), automatic: false });
            await this.loadDocumentRoot(next, this.currentFilePath || '', this.documentTitle);
            this.setDirty(true);
          },
          onNotify: (message, isError) => this.showToast(message, isError)
        });
        this.root.appendChild(modal.element);
        return modal;
      }
    );
    void this.bookOptimizerModal.then((m) => m.show());
  }

  private proofReviewModal?: Promise<ProofReviewModal>;
  private openProofReview(): void {
    this.proofReviewModal ??= import('./components/ProofReviewModal').then(({ ProofReviewModal: Ctor }) => {
      const modal = new Ctor({
        canExport: () => getHostBridge().has('typesetDocument'),
        exportProof: () => this.exportProofFile(),
        getDocumentId: () => documentStateToDocumentRoot(this.documentState).id,
        getComments: () => this.documentState.editorComments ?? {},
        setComments: (comments) => {
          this.documentState.editorComments = comments;
          this.setDirty(true);
        },
        getParagraphs: () => {
          const state = this.getDocumentState();
          return new Map(Object.values(state.flows).flat().map((p) => [resolveParagraphUlid(state, p.id), p.text]));
        },
        goTo: (paragraphId) => this.goToParagraph(paragraphId),
        onNotify: (message, isError) => this.showToast(message, isError)
      });
      this.root.appendChild(modal.element);
      return modal;
    });
    void this.proofReviewModal.then((m) => m.show());
  }

  private async exportProofFile(): Promise<void> {
    const [{ PROOF_LABELS, buildProofFile, proofFontFamilies }, { downloadBlob, embeddedFontCss }] = await Promise.all([
      import('./services/proofFile.js'),
      import('./services/coverExport.js')
    ]);
    const root = documentStateToDocumentRoot(this.getDocumentState());
    const pages = await this.typesetPages(root, true);
    const html = buildProofFile({
      documentId: root.id,
      title: this.documentTitle,
      pages,
      fontCss: await embeddedFontCss(proofFontFamilies(pages)),
      lang: i18n.getLanguage(),
      dir: i18n.getDirection(),
      labels: Object.fromEntries(PROOF_LABELS.map((key) => [key, t(key)])) as Parameters<typeof buildProofFile>[0]['labels']
    });
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${(this.documentTitle || 'book').replace(/[\\/:*?"<>|]+/g, '_')}-proof.html`);
  }

  private goToParagraph(paragraphUlid: string): void {
    for (const [flowId, paras] of Object.entries(this.documentState.flows)) {
      const para = paras.find((p) => resolveParagraphUlid(this.documentState, p.id) === paragraphUlid);
      if (!para) continue;
      this.switchActiveFlow(flowId, para.id);
      const position = this.pages.findIndex((p) => p.htmlContent.includes(`data-para-id="${paragraphUlid}"`));
      if (position >= 0 && this.currentViewMode !== 'story') this.canvas.scrollToPage(position);
      return;
    }
  }

  private get visualDiffModal(): { show: () => void } {
    return {
      show: () => {
        void this.ensureVisualDiffModal().then((m) => m.show());
      },
    };
  }

  private ocrImportModalPromise?: Promise<OcrImportModal>;
  private async ensureOcrImportModal(): Promise<OcrImportModal> {
    if (this.ocrImportModalInstance) return this.ocrImportModalInstance;
    if (!this.ocrImportModalPromise) {
      this.ocrImportModalPromise = import('./components/OcrImportModal').then(({ OcrImportModal: Ctor }) => {
        this.ocrImportModalInstance = new Ctor({
          getHostBridge: () => getHostBridge(),
          onInsertRecognizedText: (paragraphs) => {
            const activeKey = this.activeFlowId || Object.keys(this.documentState.flows || {})[0] || 'gemara';
            const flowParas = this.documentState.flows[activeKey] || [];
            for (const text of paragraphs) {
              flowParas.push({
                id: crypto.randomUUID ? crypto.randomUUID() : `ocr-${Date.now()}-${Math.random()}`,
                styleId: 'default',
                text,
              } as unknown as (typeof flowParas)[number]);
            }
            this.documentState.flows[activeKey] = flowParas;
            this.setDirty(true);
          },
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.ocrImportModalInstance.element);
        return this.ocrImportModalInstance;
      });
    }
    return this.ocrImportModalPromise;
  }

  private get ocrImportModal(): { show: () => void } {
    return {
      show: () => {
        void this.ensureOcrImportModal().then((m) => m.show());
      },
    };
  }

  private communityStoreModalPromise?: Promise<CommunityStoreModal>;
  private async ensureCommunityStoreModal(): Promise<CommunityStoreModal> {
    if (this.communityStoreModalInstance) return this.communityStoreModalInstance;
    if (!this.communityStoreModalPromise) {
      this.communityStoreModalPromise = import('./components/CommunityStoreModal').then(({ CommunityStoreModal: Ctor }) => {
        this.communityStoreModalInstance = new Ctor({
          onApplyTemplate: (item) => {
            const p = item.payload;
            const base = this.documentState.settings || { ...this.inspector.getDocumentSettings() };
            const nextSettings = {
              ...base,
              pageWidthMm: Number(p.pageWidthMm ?? base.pageWidthMm ?? 170),
              pageHeightMm: Number(p.pageHeightMm ?? base.pageHeightMm ?? 240),
              marginTopMm: Number(p.marginTopMm ?? base.marginTopMm ?? 22),
              marginBottomMm: Number(p.marginBottomMm ?? base.marginBottomMm ?? 22),
              marginInsideMm: Number(p.marginInsideMm ?? base.marginInsideMm ?? 24),
              marginOutsideMm: Number(p.marginOutsideMm ?? base.marginOutsideMm ?? 18),
              columns: p.columns !== undefined ? Number(p.columns) : base.columns,
            };
            this.documentState.settings = nextSettings;
            this.inspector.setDocumentSettings(nextSettings);
            this.canvas?.setMargins({
              marginTopMm: nextSettings.marginTopMm,
              marginBottomMm: nextSettings.marginBottomMm,
              marginInsideMm: nextSettings.marginInsideMm,
              marginOutsideMm: nextSettings.marginOutsideMm,
            });
            const fontSizePt = p.fontSizePt !== undefined ? Number(p.fontSizePt) : undefined;
            const lineHeightPt = p.lineHeightPt !== undefined ? Number(p.lineHeightPt) : undefined;
            if (fontSizePt || lineHeightPt) {
              this.inspector.setTypographySettings({
                ...(fontSizePt ? { fontSizePt } : {}),
                ...(lineHeightPt ? { lineHeightPt } : {}),
              });
              const activeParas = this.documentState.flows[this.activeFlowId || 'gemara'] || [];
              for (const para of activeParas) {
                para.patch = {
                  ...(para.patch || {}),
                  ...(fontSizePt ? { fontSizePt } : {}),
                  ...(lineHeightPt ? { lineHeightPt } : {}),
                };
              }
              if (this.storyEditor) {
                this.storyEditor.loadStory(activeParas, false);
              }
            }
            this.setDirty(true);
            this.repaginateAndSync(true);
            this.showToast(`הוחלה תבנית "${item.title}"`);
          },
          onApplyGrepRecipe: (item) => {
            const docAny = this.documentState as unknown as { grepRules?: unknown[] };
            if (!Array.isArray(docAny.grepRules)) docAny.grepRules = [];
            docAny.grepRules.push({
              id: item.id,
              name: item.title,
              ...item.payload,
            });
            this.setDirty(true);
            this.showToast(`נוסף מתכון GREP: "${item.title}"`);
          },
          onInstallPlugin: (item) => {
            const isEn = i18n.getLanguage() === 'en';
            this.showToast(
              isEn
                ? `"${item.titleEn || item.title}" is a catalog entry only. Place plugin files in the plugins folder to install.`
                : `"${item.title}" הוא פריט קטלוג בלבד. להתקנת תוסף יש להעתיק את קבציו לתיקיית התוספים.`,
              false
            );
          },
          onNotify: (msg, kind) => this.showToast(msg, kind === 'error'),
        });
        this.root.appendChild(this.communityStoreModalInstance.element);
        return this.communityStoreModalInstance;
      });
    }
    return this.communityStoreModalPromise;
  }

  private get communityStoreModal(): { show: () => void } {
    return {
      show: () => {
        void this.ensureCommunityStoreModal().then((m) => m.show());
      },
    };
  }

  private missingFontsModalPromise?: Promise<MissingFontsModal>;
  private async ensureMissingFontsModal(): Promise<MissingFontsModal> {
    if (this.missingFontsModalInstance) return this.missingFontsModalInstance;
    if (!this.missingFontsModalPromise) {
      this.missingFontsModalPromise = import('./components/MissingFontsModal').then(({ MissingFontsModal: Ctor }) => {
        this.missingFontsModalInstance = new Ctor({
          onApplySubstitutions: (mapping) => this.applyFontSubstitutions(mapping)
        });
        this.root.appendChild(this.missingFontsModalInstance.element);
        return this.missingFontsModalInstance;
      });
    }
    return this.missingFontsModalPromise;
  }

  private get missingFontsModal(): { show: (...args: Parameters<MissingFontsModal['show']>) => void } {
    return { show: (...args) => { void this.ensureMissingFontsModal().then((m) => m.show(...args)); } };
  }

  private applyFontSubstitutions(mapping: Record<string, string>): void {
    const entries = Object.entries(mapping);
    if (entries.length === 0) return;
    const lookup = new Map<string, string>(entries.map(([k, v]) => [k.toLowerCase(), v]));
    for (const flowKey of Object.keys(this.documentState.flows || {})) {
      const paras = this.documentState.flows[flowKey] || [];
      for (const p of paras) {
        if (p.patch?.fontFamily) {
          const rep = lookup.get(p.patch.fontFamily.toLowerCase());
          if (rep) p.patch.fontFamily = rep;
        }
        if (p.spans) {
          for (const sp of p.spans) {
            if (sp.format?.fontFamily) {
              const rep = lookup.get(sp.format.fontFamily.toLowerCase());
              if (rep) sp.format.fontFamily = rep;
            }
          }
        }
      }
    }
    if (this.documentState.styles) {
      for (const sty of Object.values(this.documentState.styles)) {
        if (sty?.fontFamily) {
          const rep = lookup.get(String(sty.fontFamily).toLowerCase());
          if (rep) sty.fontFamily = rep;
        }
        if (sty?.font_family) {
          const rep = lookup.get(String(sty.font_family).toLowerCase());
          if (rep) sty.font_family = rep;
        }
      }
    }
    if (this.storyEditor && this.activeFlowId && this.documentState.flows[this.activeFlowId]) {
      this.storyEditor.loadStory(this.documentState.flows[this.activeFlowId]);
    }
    this.setDirty(true);
    this.repaginateAndSync(true);
  }

  private checkMissingFontsAfterImport(referencedFonts?: string[]): void {
    if (!referencedFonts || referencedFonts.length === 0) return;
    const known = new Set<string>([
      'sans-serif',
      'serif',
      'monospace',
      'david',
      'david clm',
      'vilna',
      'rashi',
      'taamey frank clm',
      'frank ruehl clm',
      ...getAvailableFonts().map((f) => f.family.toLowerCase())
    ]);
    const missing = referencedFonts.filter((f) => f && !known.has(f.toLowerCase()));
    if (missing.length > 0) {
      this.missingFontsModal.show(missing);
    }
  }

  public openTextCleanupWizard(): void {
    const activeKey = this.activeFlowId || 'gemara';
    this.textCleanupModal.show({
      activeFlowId: activeKey,
      activeFlowDisplayName: this.flowDisplayName(activeKey),
      initialOptions: this.documentState.settings?.cleanupOptions as Partial<CleanupOptions> | undefined,
      getParagraphs: (scope) => {
        if (scope === 'activeFlow') {
          return this.storyEditor ? this.storyEditor.getStory(true) : (this.documentState.flows[activeKey] || []);
        } else {
          const all: StoryParagraph[] = [];
          for (const [k, paras] of Object.entries(this.documentState.flows)) {
            if (k === this.activeFlowId && this.storyEditor) {
              all.push(...this.storyEditor.getStory(true));
            } else {
              all.push(...paras);
            }
          }
          return all;
        }
      }
    });
  }

  private applyTextCleanup(options: CleanupOptions): void {
    if (!this.documentState.settings) {
      this.documentState.settings = { ...this.inspector.getDocumentSettings() };
    }
    this.documentState.settings.cleanupOptions = { ...options };
    const activeKey = this.activeFlowId || 'gemara';
    let totalChanges = 0;

    if (options.scope === 'activeFlow') {
      const curParas = this.storyEditor ? this.storyEditor.getStory(true) : (this.documentState.flows[activeKey] || []);
      const { paragraphs: cleaned, stats } = cleanupParagraphs(curParas, options);
      totalChanges = stats.totalModifications;

      if (this.storyEditor) {
        this.storyEditor.executeTransaction(t('textCleanupTitle'), () => {
          this.storyEditor.loadStory(cleaned, false);
        });
      } else {
        this.documentState.flows[activeKey] = cleaned;
      }
    } else {
      // All flows
      for (const [flowId, paras] of Object.entries(this.documentState.flows)) {
        const cur = (flowId === this.activeFlowId && this.storyEditor) ? this.storyEditor.getStory(true) : paras;
        const { paragraphs: cleaned, stats } = cleanupParagraphs(cur, options);
        totalChanges += stats.totalModifications;

        if (flowId === this.activeFlowId && this.storyEditor) {
          this.storyEditor.executeTransaction(t('textCleanupTitle'), () => {
            this.storyEditor.loadStory(cleaned, false);
          });
        } else {
          this.documentState.flows[flowId] = cleaned;
        }
      }
    }

    this.setDirty(true);
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate();
    this.showToast(tf('textCleanupToastSuccess', { count: totalChanges }));
  }

  private resolveActiveDocumentFont(): string {
    const activeKey = this.activeFlowId || 'gemara';
    const paras = this.documentState?.flows?.[activeKey] || [];
    const sel = this.storyEditor?.getStorySelection();
    const selPara = sel ? paras.find((x) => x.id === sel.paraId) : undefined;
    const styleId = selPara?.styleId || paras[0]?.styleId;
    const styleFont = styleId ? this.documentState?.styles?.[styleId]?.fontFamily : undefined;
    return selPara?.patch?.fontFamily || styleFont || this.activeFontFamily || 'Frank Ruhl Libre';
  }

  private syncActiveFontAcrossViews(fontFamily: string): void {
    const clean = (fontFamily || '').trim();
    if (!clean) return;
    this.activeFontFamily = clean;
    this.storyEditor?.setFontFamily?.(clean);
    this.inlineStoryEditor?.setFontFamily?.(clean);
    this.nakdanModalInstance?.setFontFamily?.(clean);
  }

  public openNakdanModal(): void {
    const activeKey = this.activeFlowId || 'gemara';
    const fontFamily = this.resolveActiveDocumentFont();
    this.nakdanModal.show({
      activeFlowId: activeKey,
      activeFlowDisplayName: this.flowDisplayName(activeKey),
      fontFamily,
      getParagraphs: (scope) => {
        if (scope === 'activeFlow') {
          const paras = this.storyEditor
            ? this.storyEditor.getStory(true)
            : (this.documentState.flows[activeKey] || []);
          return paras.map((paragraph, index) => ({ flowId: activeKey, paragraph, index }));
        }
        const all: Array<{ flowId: string; paragraph: StoryParagraph; index: number }> = [];
        for (const [k, paras] of Object.entries(this.documentState.flows)) {
          const list = k === this.activeFlowId && this.storyEditor
            ? this.storyEditor.getStory(true)
            : paras;
          list.forEach((paragraph, index) => all.push({ flowId: k, paragraph, index }));
        }
        return all;
      }
    });
  }

  /** Formatting and reviewer notes are stored as text offsets, which move when vowel points are added. */
  private withNewNikud(p: StoryParagraph, text: string): StoryParagraph {
    const move = nikudOffsetMapper(p.text, text);
    if (!move) return { ...p, text };
    const notes = this.documentState.editorComments?.[resolveParagraphUlid(this.documentState, p.id)];
    for (const note of notes ?? []) {
      note.anchor_start = move(note.anchor_start);
      note.anchor_end = move(note.anchor_end);
    }
    return { ...p, text, ...(p.spans ? { spans: p.spans.map((s) => ({ ...s, start: move(s.start), end: move(s.end) })) } : {}) };
  }

  private applyNakdanUpdates(updates: Array<{ flowId: string; paragraphIndex: number; newText: string }>): void {
    if (updates.length === 0) return;
    const byFlow = new Map<string, Map<number, string>>();
    for (const u of updates) {
      let m = byFlow.get(u.flowId);
      if (!m) {
        m = new Map();
        byFlow.set(u.flowId, m);
      }
      m.set(u.paragraphIndex, u.newText);
    }

    for (const [flowId, paraMap] of byFlow.entries()) {
      const cur = flowId === this.activeFlowId && this.storyEditor
        ? this.storyEditor.getStory(true)
        : (this.documentState.flows[flowId] || []);
      const updated = cur.map((p, idx) => {
        const nextText = paraMap.get(idx);
        return nextText !== undefined ? this.withNewNikud(p, nextText) : p;
      });
      if (flowId === this.activeFlowId && this.storyEditor) {
        this.storyEditor.executeTransaction(t('nakdanTitle'), () => {
          this.storyEditor!.loadStory(updated, false);
        });
      } else {
        this.documentState.flows[flowId] = updated;
      }
    }

    this.setDirty(true);
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate();
    this.showToast(tf('nakdanToastSuccess', { count: updates.length }));
  }

  public openTranslateModal(): void {
    const activeKey = this.activeFlowId || 'gemara';
    this.translateModal.show({
      activeFlowId: activeKey,
      activeFlowDisplayName: this.flowDisplayName(activeKey),
      getParagraphs: (scope) => {
        if (scope === 'activeFlow') {
          const paras = this.storyEditor
            ? this.storyEditor.getStory(true)
            : (this.documentState.flows[activeKey] || []);
          return paras.map((paragraph, index) => ({ flowId: activeKey, paragraph, index }));
        }
        const all: Array<{ flowId: string; paragraph: StoryParagraph; index: number }> = [];
        for (const [k, paras] of Object.entries(this.documentState.flows)) {
          const list = k === this.activeFlowId && this.storyEditor
            ? this.storyEditor.getStory(true)
            : paras;
          list.forEach((paragraph, index) => all.push({ flowId: k, paragraph, index }));
        }
        return all;
      }
    });
  }

  private applyTranslateUpdates(updates: TranslateParagraphUpdate[]): void {
    if (updates.length === 0) return;
    const byFlow = new Map<string, Map<number, TranslateParagraphUpdate>>();
    for (const u of updates) {
      let m = byFlow.get(u.flowId);
      if (!m) {
        m = new Map();
        byFlow.set(u.flowId, m);
      }
      m.set(u.paragraphIndex, u);
    }

    for (const [flowId, paraMap] of byFlow.entries()) {
      const cur = flowId === this.activeFlowId && this.storyEditor
        ? this.storyEditor.getStory(true)
        : (this.documentState.flows[flowId] || []);
      const updated = cur.map((p, idx) => {
        const next = paraMap.get(idx);
        if (!next) return p;
        return next.newSpans !== undefined
          ? { ...p, text: next.newText, spans: next.newSpans }
          : { ...p, text: next.newText };
      });
      if (flowId === this.activeFlowId && this.storyEditor) {
        this.storyEditor.executeTransaction(t('translateTitle'), () => {
          this.storyEditor!.loadStory(updated, false);
        });
      } else {
        this.documentState.flows[flowId] = updated;
      }
    }

    this.setDirty(true);
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate();
    this.showToast(tf('translateToastSuccess', { count: updates.length }));
  }

  private buildCurrentAiSnapshot(): Record<string, unknown> {
    const activeKey = this.activeFlowId || 'gemara';
    const syncedFlows: typeof this.documentState.flows = { ...this.documentState.flows };
    const freshEd = this.getActiveEditor();
    if (freshEd && this.activeFlowId) {
      syncedFlows[this.activeFlowId] = freshEd.getStory(true);
    }
    const sel = freshEd?.getStorySelection?.() ?? null;
    return buildAiDocumentSnapshot({
      documentState: {
        ...this.documentState,
        settings: this.documentState.settings || this.inspector.getDocumentSettings(),
        flows: syncedFlows
      },
      activeFlowId: activeKey,
      activePageIndex: this.activePageIndex,
      pageCount: this.pages.length,
      preflightStatus: this.documentState.settings?.preflightStatus,
      focusParaId: sel?.paraId ?? null,
    });
  }

  private agentSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private syncAgentApiSnapshot(): void {
    const host = getHostBridge();
    if (!host.has('agentApiUpdateSnapshot') || !host.agentApiUpdateSnapshot) return;
    if (this.agentSnapshotTimer) clearTimeout(this.agentSnapshotTimer);
    this.agentSnapshotTimer = setTimeout(() => {
      this.agentSnapshotTimer = null;
      const h = getHostBridge();
      if (h.has('agentApiUpdateSnapshot') && h.agentApiUpdateSnapshot) {
        void h.agentApiUpdateSnapshot(this.buildCurrentAiSnapshot()).catch(() => {});
      }
    }, 300);
  }

  private cloneDocumentStateForAiUndo(): MultiFlowDocumentState {
    const freshEd = this.getActiveEditor();
    const flowsCopy: typeof this.documentState.flows = { ...this.documentState.flows };
    if (freshEd && this.activeFlowId) {
      flowsCopy[this.activeFlowId] = freshEd.getStory(true);
    }
    const base = { ...this.documentState, flows: flowsCopy };
    try {
      return structuredClone(base);
    } catch {
      return JSON.parse(JSON.stringify(base)) as MultiFlowDocumentState;
    }
  }

  private undoLastAiIrBatch(): boolean {
    const snap = this.aiUndoStack.pop();
    if (!snap) return false;
    this.documentState = snap.documentState;
    this.documentTitle = snap.documentTitle;
    this.activeFlowId = snap.activeFlowId;
    const flowParas = this.documentState.flows[this.activeFlowId] || [];
    this.storyEditor?.loadStory(flowParas, false);
    this.showDocumentTitle(this.documentTitle, true);
    if (this.documentState.settings?.baselineGridPt) {
      this.canvas?.setBaselineGrid(
        this.documentState.settings.baselineGridPt,
        this.documentState.settings.baselineOffsetPt || 0
      );
    }
    if (this.documentState.settings?.pageNumbering) {
      this.canvas?.setPageNumbering(this.documentState.settings.pageNumbering);
    }
    this.setDirty(true);
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate();
    this.syncAgentApiSnapshot();
    return true;
  }

  private runAiIrActions(actions: Array<{ op: string; [key: string]: unknown }>): { appliedCount: number; failed: Array<{ op: string; reason: string }> } {
    const activeKey = this.activeFlowId || 'gemara';
    const host = getHostBridge();
    const beforeSnapshot = this.cloneDocumentStateForAiUndo();
    let sectionChain: Promise<void> = Promise.resolve();
    const enqueueSectionOp = (label: string, runner: () => Promise<void>): void => {
      sectionChain = sectionChain
        .then(runner)
        .catch((err: any) => this.showToast(`${label}: ${friendlyErrorText(err)}`, true));
    };

    const res = executeAiIrActions(actions, {
      documentState: this.documentState,
      activeFlowId: activeKey,
      getDefaultSettings: () => this.inspector.getDocumentSettings(),
      applySettingsPatch: (patch) => {
        const next = {
          ...(this.documentState.settings || this.inspector.getDocumentSettings()),
          ...patch
        };
        this.documentState.settings = next;
        if (patch.title && patch.title.trim()) {
          this.documentTitle = patch.title.trim();
          this.documentState.title = this.documentTitle;
          this.showDocumentTitle(this.documentTitle, true);
        }
        if (patch.baselineGridPt !== undefined || patch.baselineOffsetPt !== undefined) {
          this.canvas?.setBaselineGrid(next.baselineGridPt || 13, next.baselineOffsetPt || 0);
        }
        if (
          patch.marginTopMm !== undefined ||
          patch.marginBottomMm !== undefined ||
          patch.marginInsideMm !== undefined ||
          patch.marginOutsideMm !== undefined
        ) {
          this.canvas?.setMargins({
            marginTopMm: next.marginTopMm,
            marginBottomMm: next.marginBottomMm,
            marginInsideMm: next.marginInsideMm,
            marginOutsideMm: next.marginOutsideMm
          });
        }
        if (patch.pageNumbering !== undefined) {
          this.canvas?.setPageNumbering(next.pageNumbering);
        }
      },
      applyTemplate: (templateType) => {
        this.changeDocumentTemplate(templateType, { silent: true, skipRepaginate: true });
      },
      applyFrameGeometry: (geometry) => {
        const overrides = (this.documentState as any).frameOverrides || ((this.documentState as any).frameOverrides = {});
        overrides[geometry.id] = { ...(overrides[geometry.id] || {}), ...geometry };
        this.canvas?.applyFrameGeometry(geometry as any);
      },
      getFlowParagraphs: (flowId) => {
        const ed = this.getActiveEditor();
        if (flowId === this.activeFlowId && ed) {
          return ed.getStory(true);
        }
        return this.documentState.flows[flowId] || [];
      },
      updateFlowParagraphs: (flowId, paragraphs, description) => {
        const ed = this.getActiveEditor();
        if (flowId === this.activeFlowId && ed) {
          ed.executeTransaction(description, () => {
            ed.loadStory(paragraphs, false);
          });
        } else {
          this.documentState.flows[flowId] = paragraphs;
        }
      },
      runCleanup: (opts) => {
        const ed = this.getActiveEditor();
        const paras = ed ? ed.getStory(true) : (this.documentState.flows[activeKey] || []);
        const { paragraphs: cleaned } = cleanupParagraphs(paras, {
          normalizeNiqqud: opts.normalizeNiqqud ?? false,
          shieldDivineNames: opts.shieldDivineNames ?? false,
          fixGershayim: opts.fixGershayim ?? false,
          collapseSpaces: opts.collapseSpaces ?? false
        } as unknown as CleanupOptions);
        if (ed) {
          ed.executeTransaction('AI: run_text_cleanup', () => {
            ed.loadStory(cleaned, false);
          });
        } else {
          this.documentState.flows[activeKey] = cleaned;
        }
      },
      setActiveFlow: (flowId) => {
        if (this.documentState.flows[flowId]) {
          this.activeFlowId = flowId;
          this.storyEditor?.loadStory(this.documentState.flows[flowId], false);
        }
      },
      insertDedicationPage: (op) => {
        if (!host.has('insertDedicationSection') || !host.insertDedicationSection) return;
        enqueueSectionOp('insert_dedication_page', async () => {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          const updated = await host.insertDedicationSection!(docRoot, {
            kind: typeof op.kind === 'string' ? op.kind : 'ilui_nishmat',
            heading: String(op.heading || ''),
            honoree: String(op.honoree || ''),
            parents_line: typeof op.parentsLine === 'string' ? op.parentsLine : '',
            date_line: typeof op.dateLine === 'string' ? op.dateLine : '',
            body_lines: Array.isArray(op.bodyLines) ? op.bodyLines.map(String) : [],
            ornament_id: typeof op.ornamentId === 'string' ? op.ornamentId : null,
            start_on_odd_page: typeof op.startOnOddPage === 'boolean' ? op.startOnOddPage : true
          });
          await this.loadDocumentRoot(updated as any, this.currentFilePath || '', this.documentTitle);
          this.setDirty(true);
          this.syncAgentApiSnapshot();
        });
      },
      insertDividerPage: (op) => {
        if (!host.has('insertDividerSection') || !host.insertDividerSection) return;
        enqueueSectionOp('insert_divider_page', async () => {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          const updated = await host.insertDividerSection!(docRoot, {
            title: String(op.title || ''),
            subtitle: typeof op.subtitle === 'string' ? op.subtitle : '',
            ornament_id: typeof op.ornamentId === 'string' ? op.ornamentId : null,
            start_on_odd_page: typeof op.startOnOddPage === 'boolean' ? op.startOnOddPage : true
          });
          await this.loadDocumentRoot(updated as any, this.currentFilePath || '', this.documentTitle);
          this.setDirty(true);
          this.syncAgentApiSnapshot();
        });
      },
      insertToc: (op) => {
        if (!host.has('insertTocSection') || !host.insertTocSection) return;
        enqueueSectionOp('insert_toc', async () => {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          const resp: any = await host.insertTocSection!(docRoot, {
            title: typeof op.title === 'string' ? op.title : 'תוכן העניינים',
            mode: 'LineByLine',
            max_level: 3,
            use_gematria_pages: typeof op.useGematriaPages === 'boolean' ? op.useGematriaPages : true,
            dot_leader_char: '.',
            inline_separator: ' • ',
            level_indent_pt: 14,
            font_family: typeof op.fontFamily === 'string' ? op.fontFamily : 'Frank Ruhl Libre',
            font_size_pt: typeof op.fontSizePt === 'number' ? op.fontSizePt : 11,
            line_height_pt: typeof op.fontSizePt === 'number' ? op.fontSizePt * 1.45 : 16
          });
          if (resp?.document) {
            await this.loadDocumentRoot(resp.document, this.currentFilePath || '', this.documentTitle);
            this.setDirty(true);
            this.syncAgentApiSnapshot();
          }
        });
      },
      insertTorahIndex: (op) => {
        if (!host.has('insertIndexAppendix') || !host.insertIndexAppendix) return;
        enqueueSectionOp('insert_torah_index', async () => {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          const resp: any = await host.insertIndexAppendix!(docRoot, {
            appendix_title: typeof op.title === 'string' ? op.title : 'מפתחות',
            include_sources: typeof op.includeSources === 'boolean' ? op.includeSources : true,
            include_persons: typeof op.includePersons === 'boolean' ? op.includePersons : true,
            include_topics: typeof op.includeTopics === 'boolean' ? op.includeTopics : true,
            use_gematria_pages: typeof op.useGematriaPages === 'boolean' ? op.useGematriaPages : true,
            topic_keywords: [],
            extra_persons: []
          });
          if (resp?.document) {
            await this.loadDocumentRoot(resp.document, this.currentFilePath || '', this.documentTitle);
            this.setDirty(true);
            this.syncAgentApiSnapshot();
          }
        });
      },
      vocalizeParagraph: (op) => {
        const flowId = typeof op.flowId === 'string' && op.flowId.trim() ? op.flowId.trim() : activeKey;
        const doStrip = Boolean(op.strip);
        const paraId = typeof op.paraId === 'string' && op.paraId.trim() ? op.paraId.trim() : null;
        enqueueSectionOp('vocalize_paragraph', async () => {
          const ed = this.getActiveEditor();
          const cur = (flowId === this.activeFlowId && ed) ? ed.getStory(true) : (this.documentState.flows[flowId] || []);
          const next: typeof cur = [];
          for (const p of cur) {
            if (paraId && p.id !== paraId) {
              next.push(p);
              continue;
            }
            if (doStrip && host.stripNikud) {
              next.push({ ...p, text: await host.stripNikud(p.text), spans: [] });
            } else if (!doStrip && host.vocalizeText) {
              const res = await host.vocalizeText(p.text);
              next.push({ ...p, text: res.text, spans: [] });
            } else {
              next.push(p);
            }
          }
          if (flowId === this.activeFlowId && ed) {
            ed.executeTransaction('AI: vocalize_paragraph', () => ed.loadStory(next, false));
          } else {
            this.documentState.flows[flowId] = next;
          }
          this.setDirty(true);
          this.scheduleRepaginate();
          this.syncAgentApiSnapshot();
        });
      },
      translateParagraph: (op) => {
        if (!host.translateText) return;
        const flowId = typeof op.flowId === 'string' && op.flowId.trim() ? op.flowId.trim() : activeKey;
        const paraId = String(op.paraId || '');
        const dir = String(op.direction || 'he_to_en');
        enqueueSectionOp('translate_paragraph', async () => {
          const ed = this.getActiveEditor();
          const cur = (flowId === this.activeFlowId && ed) ? ed.getStory(true) : (this.documentState.flows[flowId] || []);
          const idx = cur.findIndex((p) => p.id === paraId);
          if (idx < 0) return;
          const res = await host.translateText!(cur[idx].text, {
            sourceLang: dir === 'en_to_he' ? 'en' : 'he',
            targetLang: dir === 'en_to_he' ? 'he' : 'en',
            preserveSacredNames: true,
          });
          const next = cur.map((p, i) => (i === idx ? { ...p, text: res.text, spans: [] } : p));
          if (flowId === this.activeFlowId && ed) {
            ed.executeTransaction('AI: translate_paragraph', () => ed.loadStory(next, false));
          } else {
            this.documentState.flows[flowId] = next;
          }
          this.setDirty(true);
          this.scheduleRepaginate();
          this.syncAgentApiSnapshot();
        });
      },
      setSectionProperties: (op) => {
        const sections = ((this.documentState as any).sections ?? ((this.documentState as any).sections = [])) as Array<Record<string, unknown>>;
        const idx = typeof op.sectionIndex === 'number' ? op.sectionIndex : 0;
        if (!sections[idx]) sections[idx] = {};
        sections[idx] = { ...sections[idx], ...op };
      }
    });
    if (res.appliedCount > 0) {
      this.aiUndoStack.push({
        documentState: beforeSnapshot,
        documentTitle: this.documentTitle,
        activeFlowId: activeKey
      });
      if (this.aiUndoStack.length > 10) {
        this.aiUndoStack.shift();
      }
      this.setDirty(true);
      this.scheduleWordCountUpdate();
      this.scheduleRepaginate();
      this.syncAgentApiSnapshot();
    }
    return res;
  }

  public openAiAssistantModal(): void {
    const activeKey = this.activeFlowId || 'gemara';
    const editor = this.getActiveEditor();
    const story = editor ? editor.getStory(true) : (this.documentState.flows[activeKey] || []);
    const sel = editor ? editor.getStorySelection() : null;

    let sourceText = '';
    let scopeLabel = t('aiSourceScopeManual');
    let applyMode: 'selection' | 'paragraph' | 'copy_only' = 'copy_only';
    let targetParaId: string | null = null;
    let rangeStart = 0;
    let rangeEnd = 0;

    if (sel) {
      const para = story.find((p) => p.id === sel.paraId);
      if (para) {
        targetParaId = para.id;
        if (!sel.isCollapsed && sel.end > sel.start && (!sel.anchorParaId || sel.anchorParaId === sel.paraId)) {
          rangeStart = sel.start;
          rangeEnd = sel.end;
          sourceText = para.text.slice(rangeStart, rangeEnd);
          scopeLabel = t('aiSourceScopeSelection');
          applyMode = 'selection';
        } else {
          sourceText = para.text;
          scopeLabel = t('aiSourceScopeParagraph');
          applyMode = 'paragraph';
        }
      }
    }

    if (!sourceText && story.length > 0 && !targetParaId) {
      targetParaId = story[0].id;
      sourceText = story[0].text;
      scopeLabel = t('aiSourceScopeParagraph');
      applyMode = 'paragraph';
    }

    this.syncAgentApiSnapshot();

    const openWithContext = (targetMode: AiDisplayMode) => {
      this.aiDisplayMode = targetMode;
      const ctx = {
        initialMode: 'layout_ir' as const,
        documentKey: this.currentFilePath || this.documentTitle || 'untitled',
        sourceText,
        scopeLabel,
        applyMode,
        getDocumentSnapshot: () => this.buildCurrentAiSnapshot(),
        getDocumentState: () => this.documentState,
        getPageCount: () => this.pages.length,
        getDocumentRoot: () => documentStateToDocumentRoot(this.documentState),
        captureScreenshot: () => {
          const pageEl =
            this.canvas?.element?.querySelector<HTMLElement>('.tok-page-sheet.tok-active, .tok-page-sheet') ?? null;
          return captureActivePageScreenshotBase64(pageEl);
        },
        onApplyIrActions: (actions: Array<{ op: string; [key: string]: unknown }>) => this.runAiIrActions(actions),
        canUndoLastIrBatch: () => this.aiUndoStack.length > 0,
        onUndoLastIrBatch: () => this.undoLastAiIrBatch(),
        onRequestDockToggle: (nextMode: AiDisplayMode) => {
          if (nextMode === 'docked') {
            this.aiAssistantModalInstance?.hide();
          } else {
            this.aiWorkspacePanelInstance?.hide();
          }
          openWithContext(nextMode);
        },
        onApply: (revisedText: string) => {
          if (!targetParaId) return;
          const freshEditor = this.getActiveEditor();
          const cur = freshEditor ? freshEditor.getStory(true) : (this.documentState.flows[activeKey] || []);
          const idx = cur.findIndex((p) => p.id === targetParaId);
          if (idx < 0) return;

          const targetPara = cur[idx];
          const nextText = applyMode === 'selection'
            ? `${targetPara.text.slice(0, rangeStart)}${revisedText}${targetPara.text.slice(rangeEnd)}`
            : revisedText;

          const updated = cur.map((p, i) => {
            if (i !== idx) return p;
            if (applyMode !== 'selection' || !p.spans || p.spans.length === 0) {
              return { ...p, text: nextText, spans: [] };
            }
            const delta = revisedText.length - (rangeEnd - rangeStart);
            const nextSpans = p.spans.flatMap((sp) => {
              if (sp.end <= rangeStart) return [sp];
              if (sp.start >= rangeEnd) return [{ ...sp, start: sp.start + delta, end: sp.end + delta }];
              return [];
            });
            return { ...p, text: nextText, spans: nextSpans };
          });

          if (freshEditor) {
            freshEditor.executeTransaction(t('aiModalTitle'), () => {
              freshEditor.loadStory(updated, false);
            });
          } else {
            this.documentState.flows[activeKey] = updated;
          }
          this.setDirty(true);
          this.scheduleWordCountUpdate();
          this.scheduleRepaginate();
          this.syncAgentApiSnapshot();
        }
      };

      if (targetMode === 'docked') {
        void this.ensureAiWorkspacePanel().then((panel) => panel.show(ctx));
      } else {
        this.aiAssistantModal.show(ctx);
      }
    };

    openWithContext(this.aiDisplayMode);
  }

  private async ensureAiWorkspacePanel(): Promise<AiWorkspacePanel> {
    if (this.aiWorkspacePanelInstance) return this.aiWorkspacePanelInstance;
    if (!this.aiWorkspacePanelPromise) {
      this.aiWorkspacePanelPromise = import('./components/AiWorkspacePanel').then(({ AiWorkspacePanel: Ctor }) => {
        this.aiWorkspacePanelInstance = new Ctor({
          onOpenSettings: () => this.settingsModal.show('ai'),
          onToast: (msg, isError) => this.showToast(msg, isError),
        });
        this.root.appendChild(this.aiWorkspacePanelInstance.element);
        return this.aiWorkspacePanelInstance;
      });
    }
    return this.aiWorkspacePanelPromise;
  }

  private openTextStatsDialog(): void {
    const story = this.storyEditor ? this.storyEditor.getStory(true) : [];
    const fullText = story.map((s) => s.text).join('\n');
    const totalWords = (fullText.match(/\S+/g) || []).length;
    const charsWithSpaces = fullText.length;
    const charsWithoutSpaces = fullText.replace(/\s/g, '').length;
    const paragraphs = story.length || 1;
    const linesEstimate = Math.max(1, Math.ceil(totalWords / 9));
    const hebrewChars = (fullText.match(/[\u0590-\u05FF]/g) || []).length;
    const niqqudCount = (fullText.match(/[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7]/g) || []).length;

    const curPage = this.pages[this.activePageIndex];
    const pageText = curPage?.htmlContent ? curPage.htmlContent.replace(/<[^>]+>/g, ' ') : '';
    const pageWords = (pageText.match(/\S+/g) || []).length || Math.min(totalWords, Math.ceil(totalWords / Math.max(1, this.pages.length)));
    const gematria = curPage?.gematriaNumber || toHebrewGematria(this.activePageIndex + 1);

    this.textStatsModal.show({
      pageWords,
      totalWords,
      charsWithSpaces,
      charsWithoutSpaces,
      paragraphs,
      linesEstimate,
      hebrewChars,
      niqqudCount,
      pageNumber: gematria
    });
  }

  private get exportDialog(): ExportDialog {
    if (!this.exportDialogInstance) {
      this.exportDialogInstance = new ExportDialog({
        onExport: (options) => this.runExport(options),
        onPreviewPdf: (options) => this.runPdfPreview(options),
        onShowPreflight: () => this.openPreflightDialog(true),
        onSettingsChange: (s) => {
          this.exportPreflight = { standard: s.format, bleed: s.bleed };
          this.scheduleRepaginate(400);
        }
      });
      this.root.appendChild(this.exportDialogInstance.element);
    }
    return this.exportDialogInstance;
  }

  /** Opens the export dialog for the current document. */
  public openExportDialog(): void {
    const spread = groupIntoSpreads(this.pages.length).find((sp) => sp.includes(this.activePageIndex)) ?? [];
    this.exportDialog.show({
      documentTitle: this.documentTitle,
      pageCount: this.pages.length,
      spreadLabels: spread.map((pos) => {
        const p = this.pages[pos];
        const isGemara = this.documentState.templateType === 'gemara'
          || this.documentState.settings?.pageNumbering?.method === 'gemara-daf-amud';
        if (isGemara) {
          return formatGemaraDafAmud(pos);
        }
        return p ? p.gematriaNumber : toHebrewGematria(pos + 1);
      }),
      preflightStatus: this.statusBar.getPreflightStatus(),
      preflightReport: this.latestPreflightReport,
      previewSheets: this.spreadPreviewSheets(spread)
    });
  }

  /** Copies of the spread's pages as the page viewer draws them; empty unless every page is drawn. */
  private spreadPreviewSheets(spread: number[]): HTMLElement[] {
    const sheets = spread.map((pos) => this.canvas.cloneRenderedSheet(this.pages[pos]?.pageIndex ?? pos));
    return sheets.every((s): s is HTMLElement => s !== null) ? sheets : [];
  }

  private get pdfPreviewModal(): PdfPreviewModal {
    if (!this.pdfPreviewModalInstance) {
      this.pdfPreviewModalInstance = new PdfPreviewModal({
        onBack: () => {
          // Invalidate a render still in flight, then return to the (remembered) export settings.
          this.pdfPreviewRequestId++;
          this.openExportDialog();
        },
        onExport: () => {
          if (this.lastPreviewOptions) this.runExport(this.lastPreviewOptions);
        }
      });
      this.root.appendChild(this.pdfPreviewModalInstance.element);
    }
    return this.pdfPreviewModalInstance;
  }

  /** First/last page (1-based) chosen in the export dialog; no bounds means every page. */
  private exportPageWindow(options: ExportOptions): { pageFrom?: number; pageTo?: number } {
    const total = this.pages.length;
    if (total === 0 || options.range === 'all') return {};
    if (options.range === 'spread') {
      const spread = groupIntoSpreads(total).find((sp) => sp.includes(this.activePageIndex)) ?? [];
      if (spread.length === 0) return {};
      return { pageFrom: Math.min(...spread) + 1, pageTo: Math.max(...spread) + 1 };
    }
    return { pageFrom: options.fromPage, pageTo: options.toPage };
  }

  /** Renders the real PDF with the chosen export options and shows it before exporting. */
  private runPdfPreview(options: ExportOptions): void {
    const host = getHostBridge();
    if (!host.has('renderPdfPreview')) {
      this.showToast(t('pdfPreviewError') + ' ' + t('toastExportSimulated'), true);
      this.openExportDialog();
      return;
    }
    // Sync active story editor changes so the preview matches what would be exported.
    if (this.storyEditor && this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
    }
    this.documentState.title = this.documentTitle || this.documentState.title;
    const docRoot = documentStateToDocumentRoot(this.documentState);

    this.lastPreviewOptions = options;
    const requestId = ++this.pdfPreviewRequestId;
    this.pdfPreviewModal.showLoading(options.fileName);
    host
      .renderPdfPreview({
        document: docRoot,
        options: { ...options, ...this.exportPageWindow(options) },
        assetsFrom: this.currentFilePath || undefined
      })
      .then((base64) => {
        if (requestId !== this.pdfPreviewRequestId) return;
        this.pdfPreviewModal.setPdf(base64);
      })
      .catch((err: any) => {
        if (requestId !== this.pdfPreviewRequestId) return;
        this.pdfPreviewModal.setError(friendlyErrorText(err, 'errPdfExportFailed'));
      });
  }

  /** Runs the export with the options chosen in the dialog. */
  private runExport(options: ExportOptions): void {
    const host = getHostBridge();
    if (host.has('renderPdf')) {
      this.showToast(t('toastExporting'));
      // Sync active story editor changes to documentState
      if (this.storyEditor && this.activeFlowId) {
        this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
      }
      this.documentState.title = this.documentTitle || this.documentState.title;

      // Convert documentState to Rust DocumentRoot model format
      const docRoot = documentStateToDocumentRoot(this.documentState);
      console.log('[TOK] Exporting real document to PDF:', { title: docRoot.metadata.title, options });

      this.statusBar?.setBusy(true, 'מייצא ל-PDF...');
      host.renderPdf({
        document: docRoot,
        outputPath: options.fileName,
        options: { ...options, ...this.exportPageWindow(options) },
        assetsFrom: this.currentFilePath || undefined
      })
        .then(() => {
          this.statusBar?.setBusy(false);
          this.showToast(t('toastExportDone'));
        })
        .catch((err: any) => {
          this.statusBar?.setBusy(false);
          this.showToast(tf('toastExportError', { error: friendlyErrorText(err, 'errPdfExportFailed') }), true);
        });
    } else {
      this.showToast(t('toastExportSimulated'));
    }
  }

  /** Returns the currently active StoryEditor (inline page editor when open, otherwise the backing editor). */
  private getActiveEditor(): StoryEditor {
    return this.inlineStoryEditor || this.storyEditor;
  }

  /** Opens inline WYSIWYG editing directly inside a frame on the page. */
  private startInlinePageEdit(flowId: string, paraId: string | undefined, frameEl: HTMLElement): void {
    const canonicalFlowId = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    if (this.inlineStoryEditor) {
      this.endInlinePageEdit(false);
    }

    const mount = this.canvas.startInlineEdit(frameEl, canonicalFlowId);
    if (!mount) return;

    const editor = new StoryEditor(mount);
    this.inlineStoryEditor = editor;
    this.inlineEditFlowId = canonicalFlowId;

    const paras = this.documentState?.flows?.[canonicalFlowId] || [];
    editor.loadStory(paras, true);

    const syncInline = (updated?: StoryParagraph[]) => {
      if (!this.inlineEditFlowId) return;
      const story = updated || editor.getStory();
      this.documentState.flows[this.inlineEditFlowId] = story;
      if (this.inlineEditFlowId === this.activeFlowId && this.storyEditor) {
        if (this.inlineSyncTimer) clearTimeout(this.inlineSyncTimer);
        const targetFlow = this.inlineEditFlowId;
        this.inlineSyncTimer = setTimeout(() => {
          this.inlineSyncTimer = null;
          if (targetFlow === this.activeFlowId && this.storyEditor) {
            this.storyEditor.loadStory(this.documentState.flows[targetFlow] || story, false);
          }
        }, 250);
      }
      this.setDirty(true);
      this.scheduleWordCountUpdate();
    };
    editor.onTextChange(() => syncInline());
    editor.onStoryChange((updatedParas) => syncInline(updatedParas));

    const editorEl = editor.getElement();
    editorEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.endInlinePageEdit(true);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        this.toggleFindReplaceBar(true);
      }
    });
    this.attachOtzariaEditorHandlers(editor);

    // Focus the clicked paragraph inside the inline editor.
    requestAnimationFrame(() => {
      if (!this.inlineStoryEditor) return;
      const targetPara = paraId
        ? editorEl.querySelector<HTMLElement>(`p[data-para-id="${CSS.escape(paraId)}"]`)
        : editorEl.querySelector<HTMLElement>('p[data-para-id]');
      if (targetPara) {
        targetPara.scrollIntoView({ block: 'nearest' });
        editor.setStorySelection({
          paraId: targetPara.dataset.paraId || paraId || '',
          start: 0,
          end: 0,
          isCollapsed: true
        });
      }
      editorEl.focus();
    });

    // Commit and close when clicking outside the inline editor (excluding toolbars/inspector/HUD).
    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('.tok-inline-frame-editor') ||
        target.closest('.tok-action-hud') ||
        target.closest('.tok-inspector') ||
        target.closest('.tok-inspector-bar') ||
        target.closest('.tok-top-bar') ||
        target.closest('.tok-structure') ||
        target.closest('.tok-structure-bar') ||
        target.closest('.tok-status-bar') ||
        target.closest('.tok-toast') ||
        target.closest('.tok-modal-backdrop') ||
        target.closest('.tok-overlay') ||
        target.closest('.tok-context-menu')
      ) {
        return;
      }
      this.endInlinePageEdit(true);
    };
    this.inlineOutsideClickHandler = onOutsideMouseDown;
    requestAnimationFrame(() => {
      if (this.inlineOutsideClickHandler === onOutsideMouseDown) {
        document.addEventListener('mousedown', onOutsideMouseDown, true);
      }
    });
  }

  /** Commits any inline page edits and returns the frame to normal typeset view. */
  private endInlinePageEdit(repaginate = true): void {
    if (this.inlineOutsideClickHandler) {
      document.removeEventListener('mousedown', this.inlineOutsideClickHandler, true);
      this.inlineOutsideClickHandler = null;
    }
    if (this.inlineStoryEditor) {
      if (this.inlineEditFlowId) {
        const finalStory = this.inlineStoryEditor.getStory(true);
        this.documentState.flows[this.inlineEditFlowId] = finalStory;
        if (this.inlineEditFlowId === this.activeFlowId && this.storyEditor) {
          this.storyEditor.loadStory(finalStory, false);
        }
      }
      this.inlineStoryEditor.destroy();
      this.inlineStoryEditor = null;
      this.inlineEditFlowId = null;
    }
    this.canvas.stopInlineEdit();
    if (repaginate) {
      this.scheduleRepaginate(0);
    }
  }

  private async openSmartLink(rawUrl: string): Promise<void> {
    const url = (rawUrl || '').trim();
    if (!url) return;
    if (/^(https?:|mailto:)/i.test(url)) {
      try {
        await getHostBridge().openExternal(url);
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : String(err), true);
      }
      return;
    }
    if (/^otzaria:/i.test(url)) {
      try {
        await otzariaService.openDeepLink(url);
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : t('otzariaUnavailableHint'), true);
      }
      return;
    }
    if (url.startsWith('#page=')) {
      const pageNum = Math.max(1, parseInt(url.slice(6), 10) || 1);
      const targetIdx = Math.min(Math.max(0, this.pages.length - 1), pageNum - 1);
      this.activePageIndex = targetIdx;
      this.canvas?.scrollToPage(targetIdx);
      this.updatePageStats(targetIdx);
      return;
    }
    if (url.startsWith('#para=') || url.startsWith('#note-ref-') || url.startsWith('#note-')) {
      const pid = url.replace(/^#para=/, '').replace(/^#note-ref-/, '').replace(/^#note-/, '');
      for (let i = 0; i < this.pages.length; i++) {
        const box = this.pages[i].layoutBox as PageLayoutBox | undefined;
        const hit = (box?.frames || []).some((fr) =>
          (fr.lines || []).some((ln) => String(ln.paragraph_id || '') === pid)
        );
        if (hit) {
          this.activePageIndex = i;
          this.canvas?.scrollToPage(i);
          this.updatePageStats(i);
          break;
        }
      }
      for (const fid of Object.keys(this.documentState.flows || {})) {
        const found = (this.documentState.flows[fid] || []).find((x) => x.id === pid);
        if (found) {
          if (fid !== this.activeFlowId) {
            this.switchActiveFlow(fid);
          }
          const targetEl = this.storyEditor?.getElement().querySelector<HTMLElement>(`[data-para-id="${pid}"]`);
          targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
    }
  }

  private async openHyperlinkModalForEditor(
    editor: StoryEditor,
    sel: StorySelection | null,
    existingUrl?: string,
    selectedText?: string
  ): Promise<void> {
    if (!this.hyperlinkModalInstance) {
      if (!this.hyperlinkModalPromise) {
        this.hyperlinkModalPromise = import('./components/HyperlinkModal.js').then(({ HyperlinkModal: Ctor }) => {
          this.hyperlinkModalInstance = new Ctor({
            getPageCount: () => Math.max(1, this.pages.length),
            getInternalTargets: () => {
              const items: InternalTargetOption[] = [];
              for (const fid of Object.keys(this.documentState.flows || {})) {
                for (const p of this.documentState.flows[fid] || []) {
                  const text = (p.text || '').trim().replace(/\s+/g, ' ').slice(0, 64);
                  if (!text) continue;
                  const sid = (p.styleId || '').toLowerCase();
                  const kind: InternalTargetOption['kind'] = fid === 'notes' || sid.includes('footnote')
                    ? 'note'
                    : (sid.includes('heading') || sid.includes('title') || sid === 'h1' || sid === 'h2')
                      ? 'heading'
                      : 'paragraph';
                  items.push({ id: p.id, label: text, kind, flowId: fid });
                }
              }
              return items;
            },
            onResolveOtzaria: async (query) => {
              const res = await otzariaService.resolveReference(query);
              return res?.matches?.[0]?.canonicalDeepLink || res?.fallbackDetectionUri || null;
            },
            onApply: (url, displayText) => {
              if (!sel) {
                this.showToast('בחר טקסט בעורך לפני הוספת קישור');
                return;
              }
              const targetSel: StorySelection = {
                paraId: sel.paraId,
                start: sel.start,
                end: sel.end,
                isCollapsed: sel.isCollapsed
              };
              if (!targetSel.isCollapsed) {
                editor.setStorySelection(targetSel);
                editor.formatSelection({ linkUrl: url, underline: true });
              } else {
                const story = editor.getStory(true);
                const para = story.find((p) => p.id === targetSel.paraId);
                if (para) {
                  const label = (displayText || url).trim();
                  const pos = Math.max(0, Math.min(para.text.length, targetSel.start));
                  const before = para.text.slice(0, pos);
                  const after = para.text.slice(pos);
                  para.text = before + label + after;
                  para.spans = formatRangeInSpans(
                    (para.spans || []).map((sp) =>
                      sp.start >= pos
                        ? { ...sp, start: sp.start + label.length, end: sp.end + label.length }
                        : sp
                    ),
                    pos,
                    pos + label.length,
                    { linkUrl: url, underline: true },
                    para.text.length
                  );
                  editor.loadStory(story, false);
                }
              }
              this.storyEditorDirty = true;
              this.syncAndScheduleRepaginate();
              this.showToast('הקישור נוסף בהצלחה');
            },
            onRemove: sel
              ? () => {
                  this.handleOtzariaRemoveLink(editor, {
                    paraId: sel.paraId,
                    start: sel.start,
                    end: sel.end,
                    isCollapsed: false
                  });
                }
              : undefined
          });
          this.root.appendChild(this.hyperlinkModalInstance.element);
          return this.hyperlinkModalInstance;
        });
      }
      await this.hyperlinkModalPromise;
    }
    this.hyperlinkModalInstance?.show({ existingUrl, selectedText });
  }

  private insertBidirectionalFootnote(): void {
    const activeFlowId = this.activeFlowId || Object.keys(this.documentState.flows || {})[0] || 'gemara';
    if (!this.documentState.flows['notes']) {
      this.documentState.flows['notes'] = [];
    }
    const updatedNotes = this.documentState.flows['notes'];
    const idx = updatedNotes.length + 1;
    const notePara = createStoryParagraph(`(${idx}) הערה חדשה`, 'footnote');
    const activeEditor = this.getActiveEditor() || this.storyEditor;
    const sel = activeEditor?.getStorySelection();
    const flowParas = this.documentState.flows[activeFlowId] || [];
    const targetPara = (sel ? flowParas.find((p) => p.id === sel.paraId) : null) || flowParas[flowParas.length - 1];

    if (targetPara) {
      const marker = ` (${idx})`;
      const insertPos = sel && sel.paraId === targetPara.id
        ? Math.max(0, Math.min(targetPara.text.length, sel.end))
        : targetPara.text.length;
      const before = targetPara.text.slice(0, insertPos);
      const after = targetPara.text.slice(insertPos);
      targetPara.text = before + marker + after;
      const shiftedSpans = (targetPara.spans || []).map((sp) => {
        if (sp.start >= insertPos) {
          return { ...sp, start: sp.start + marker.length, end: sp.end + marker.length };
        }
        return sp;
      });
      const markerStart = insertPos + 1; // skip leading space
      targetPara.spans = formatRangeInSpans(
        shiftedSpans,
        markerStart,
        insertPos + marker.length,
        { linkUrl: `#note-${notePara.id}`, fontScale: 0.72, color: '#1d4ed8' },
        targetPara.text.length
      );
      notePara.spans = formatRangeInSpans(
        [],
        0,
        `(${idx})`.length,
        { linkUrl: `#note-ref-${targetPara.id}`, fontScale: 0.9, fontWeight: FONT_WEIGHT_BOLD },
        notePara.text.length
      );
    }

    updatedNotes.push(notePara);
    if (activeFlowId === this.activeFlowId && this.storyEditor) {
      this.storyEditor.loadStory(flowParas, false);
      this.storyEditorDirty = false;
    }
    this.pendingModifiedNodeId = null;
    this.setDirty(true);
    this.scheduleRepaginate(30, true);
    this.showToast(`הערה (${idx}) נוספה וקושרה חזרה לטקסט`);
  }

  private insertImageFromComputer(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        const probe = new Image();
        probe.onload = () => {
          const nw = Math.max(1, probe.naturalWidth || 400);
          const nh = Math.max(1, probe.naturalHeight || 300);
          const maxW = 220;
          const wPt = Math.min(maxW, Math.round(nw * 0.75));
          const hPt = Math.max(24, Math.round(wPt * (nh / nw)));
          const activeFlowId = this.activeFlowId || Object.keys(this.documentState.flows || {})[0] || 'gemara';
          const flowParas = this.documentState.flows[activeFlowId] || [];
          const imgPara = createStoryParagraph('', 'body');
          (imgPara as unknown as Record<string, unknown>).image = {
            asset_path: dataUrl,
            width_pt: wPt,
            height_pt: hPt,
            intrinsic_width_px: nw,
            intrinsic_height_px: nh,
            alignment: 'Center',
            wrap_mode: 'Inline',
            standoff_pt: 6,
            rotation_deg: 0,
            opacity: 1.0,
            offset_x_pt: 0,
            offset_y_pt: 0
          };
          const sel = this.getActiveEditor()?.getStorySelection();
          const insertIdx = sel ? flowParas.findIndex((p) => p.id === sel.paraId) : -1;
          if (insertIdx >= 0) {
            flowParas.splice(insertIdx + 1, 0, imgPara);
          } else {
            flowParas.push(imgPara);
          }
          if (activeFlowId === this.activeFlowId && this.storyEditor) {
            this.storyEditor.loadStory(flowParas, false);
            this.storyEditorDirty = false;
          }
          this.selectedImageInfo = { assetPath: dataUrl, dpi: 150, paragraphId: imgPara.id };
          this.inspector?.setSelectedImage(this.selectedImageInfo);
          this.pendingModifiedNodeId = null;
          this.setDirty(true);
          this.scheduleRepaginate(30, true);
          this.showToast('התמונה נוספה למסמך — ניתן לגרור, לשנות גודל, לחתוך ולכוונן שקיפות');
        };
        probe.onerror = () => this.showToast('לא ניתן היה לקרוא את קובץ התמונה', true);
        probe.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
    document.body.appendChild(input);
    input.click();
  }

  private attachOtzariaEditorHandlers(editor: StoryEditor): void {
    ensureOtzariaStyles();
    const editorEl = editor.getElement();

    editorEl.addEventListener('click', (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const linkEl = target?.closest<HTMLElement>('.tok-smart-link, .tok-otzaria-link, a[href]');
      if (!linkEl) return;
      const linkUrl = linkEl.dataset.linkUrl || linkEl.getAttribute('href') || '';
      if (!linkUrl) return;
      const sel = editor.getStorySelection();
      if (sel && !sel.isCollapsed) return;
      e.preventDefault();
      void this.openSmartLink(linkUrl);
    });

    editorEl.addEventListener('contextmenu', async (e: MouseEvent) => {
      const sel = editor.getStorySelection();
      const story = editor.getStory(true);
      const para = sel ? story.find((p) => p.id === sel.paraId) : undefined;
      const chars = Array.from(para?.text || '');
      let start = sel?.start ?? 0;
      let end = sel?.end ?? 0;
      const existingSpan = para?.spans?.find(
        (s) => s.format.linkUrl && sel && (sel.isCollapsed ? s.start <= start && s.end >= start : s.end > start && s.start < end)
      );
      if (sel?.isCollapsed && existingSpan) {
        start = existingSpan.start;
        end = existingSpan.end;
      }
      const selectedText = chars.slice(start, end).join('').trim();
      const detected = selectedText ? detectPrimaryTorahReference(selectedText) : null;
      const existingLinkUrl = existingSpan?.format.linkUrl;
      const hasSelection = Boolean(sel && !sel.isCollapsed && selectedText.length > 0);
      const actionSel: StorySelection | null = sel ? { paraId: sel.paraId, start, end, isCollapsed: !hasSelection && !existingLinkUrl } : null;

      e.preventDefault();
      e.stopPropagation();

      const markAsSubmenu: ContextMenuEntry[] = [
        { id: 'mark-dibur', label: 'דיבור המתחיל', icon: 'bold', onSelect: () => this.applyManualMark('dibur') },
        { id: 'mark-citation', label: 'מראי מקומות', icon: 'link', onSelect: () => this.applyManualMark('citation') },
        { id: 'mark-rashi', label: 'רש"י / מודגש', icon: 'typography', onSelect: () => this.applyManualMark('rashi') },
        { id: 'mark-highlight', label: 'הדגשה', icon: 'edit', onSelect: () => this.applyManualMark('highlight') },
        { type: 'separator' },
        { id: 'mark-clear', label: 'ניקוי סימון', icon: 'clearFormat', onSelect: () => this.applyManualMark('clear') },
      ];

      const items: ContextMenuEntry[] = [
        {
          id: 'editor-mark-as',
          label: 'סמן כ-',
          icon: 'edit',
          disabled: !sel,
          submenu: markAsSubmenu,
        },
        {
          id: 'editor-hyperlink',
          label: existingLinkUrl ? 'ערוך היפר-קישור...' : 'הוסף היפר-קישור...',
          icon: 'link',
          disabled: !sel,
          onSelect: () => {
            void this.openHyperlinkModalForEditor(editor, actionSel, existingLinkUrl, selectedText);
          },
        },
        ...(existingLinkUrl
          ? [
              {
                id: 'editor-open-link',
                label: 'פתח קישור',
                icon: 'arrowForward' as const,
                onSelect: () => void this.openSmartLink(existingLinkUrl),
              },
              {
                id: 'editor-remove-link',
                label: 'הסר קישור',
                icon: 'trash' as const,
                danger: true,
                onSelect: () => actionSel && this.handleOtzariaRemoveLink(editor, actionSel),
              },
            ]
          : []),
        {
          id: 'editor-insert-footnote',
          label: 'הוסף הערה',
          icon: 'list',
          onSelect: () => this.insertBidirectionalFootnote(),
        },
        {
          id: 'editor-insert-image',
          label: 'הוסף תמונה מהמחשב...',
          icon: 'image',
          onSelect: () => this.insertImageFromComputer(),
        },
      ];

      if (detected || (selectedText && selectedText.length <= 100)) {
        const status = otzariaService.getCachedStatus();
        items.push(
          { type: 'separator' },
          {
            id: 'editor-otzaria-search',
            label: 'חפש באוצריא',
            icon: 'search',
            onSelect: () => void this.handleOtzariaSearch(selectedText),
          },
          ...(status?.canLaunchDeepLink && actionSel
            ? [{
                id: 'editor-otzaria-link',
                label: 'קשר להפניה באוצריא',
                icon: 'globe' as const,
                onSelect: () => void this.handleOtzariaAddLink(editor, actionSel, selectedText),
              }]
            : [])
        );
      }

      items.push(
        { type: 'separator' },
        {
          id: 'editor-cut',
          label: 'גזור',
          shortcut: 'Ctrl+X',
          disabled: !hasSelection,
          onSelect: () => {
            editorEl.focus();
            document.execCommand('cut');
          },
        },
        {
          id: 'editor-copy',
          label: 'העתק',
          icon: 'copy',
          shortcut: 'Ctrl+C',
          disabled: !hasSelection,
          onSelect: () => {
            editorEl.focus();
            document.execCommand('copy');
          },
        },
        {
          id: 'editor-paste',
          label: 'הדבק',
          shortcut: 'Ctrl+V',
          onSelect: () => {
            editorEl.focus();
            document.execCommand('paste');
          },
        },
        {
          id: 'editor-select-all',
          label: 'בחר הכל',
          shortcut: 'Ctrl+A',
          onSelect: () => {
            editorEl.focus();
            document.execCommand('selectAll');
          },
        }
      );

      showContextMenu({
        x: e.clientX,
        y: e.clientY,
        ariaLabel: 'תפריט עריכה',
        quickActions: [
          {
            id: 'qa-bold',
            icon: 'bold',
            label: 'מודגש',
            disabled: !sel,
            onSelect: () => this.applyQuickFormatting({ fontWeight: FONT_WEIGHT_BOLD }, null),
          },
          {
            id: 'qa-italic',
            icon: 'italic',
            label: 'נטוי',
            disabled: !sel,
            onSelect: () => this.applyQuickFormatting({ italic: true }, null),
          },
          {
            id: 'qa-underline',
            icon: 'underline',
            label: 'קו תחתון',
            disabled: !sel,
            onSelect: () => this.applyQuickFormatting({ underline: true }, null),
          },
          {
            id: 'qa-clear',
            icon: 'clearFormat',
            label: 'נקה עיצוב',
            disabled: !sel,
            onSelect: () => this.applyManualMark('clear'),
          },
          {
            id: 'qa-link',
            icon: 'link',
            label: 'היפר-קישור',
            disabled: !sel,
            onSelect: () => void this.openHyperlinkModalForEditor(editor, actionSel, existingLinkUrl, selectedText),
          },
          {
            id: 'qa-note',
            icon: 'list',
            label: 'הערה',
            onSelect: () => this.insertBidirectionalFootnote(),
          },
        ],
        items,
      });
    });
  }

  private async handleOtzariaSearch(selectedText: string): Promise<void> {
    try {
      await otzariaService.searchReference(selectedText);
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : t('otzariaUnavailableHint'), true);
    }
  }

  private async handleOtzariaAddLink(
    editor: StoryEditor,
    sel: StorySelection,
    selectedText: string
  ): Promise<void> {
    const resolution = await otzariaService.resolveReference(selectedText);
    const detected = resolution.detectedCandidates[0];
    let chosenLink: string | null = null;
    let chosenMeta = null;

    if (resolution.matches.length === 1 && !detected?.isAmbiguous) {
      const m = resolution.matches[0];
      chosenLink = m.canonicalDeepLink;
      chosenMeta = buildLinkMetaFromMatch(m, selectedText);
    } else {
      const picked = await showOtzariaMatchModal(selectedText, resolution);
      if (!picked) return;
      chosenLink = picked.canonicalDeepLink;
      chosenMeta = buildLinkMetaFromMatch(picked.match, selectedText);
    }

    if (!chosenLink) return;
    editor.setStorySelection(sel);
    editor.formatSelection({
      linkUrl: chosenLink,
      linkMeta: chosenMeta ?? undefined,
    });
    if (this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = editor.getStory(true);
      this.setDirty(true);
    }
    this.scheduleRepaginate();
    this.showToast(t('otzariaLinkEmbeddedToast'));
  }

  private async handleOtzariaOpen(
    editor: StoryEditor,
    sel: StorySelection,
    selectedText: string,
    existingLinkUrl?: string
  ): Promise<void> {
    if (existingLinkUrl) {
      try {
        await otzariaService.openDeepLink(existingLinkUrl);
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : t('otzariaUnavailableHint'), true);
      }
      return;
    }

    const shouldResolve = await confirmDialog({
      title: t('otzariaActionOpen'),
      message: t('otzariaNoLinkResolvePrompt'),
      confirmLabel: t('otzariaActionAddLink'),
      cancelLabel: t('otzariaActionSearch'),
    });
    if (shouldResolve) {
      await this.handleOtzariaAddLink(editor, sel, selectedText);
    } else {
      await this.handleOtzariaSearch(selectedText);
    }
  }

  private handleOtzariaRemoveLink(editor: StoryEditor, sel: StorySelection): void {
    editor.setStorySelection(sel);
    editor.clearFormattingSelection();
    if (this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = editor.getStory(true);
      this.setDirty(true);
    }
    this.scheduleRepaginate();
    this.showToast(t('otzariaLinkRemovedToast'));
  }

  /** Refreshes the toolbar undo/redo button state from the Rust transaction stack. */
  public async syncHistoryStateFromRust(): Promise<void> {
    const bridge = getHostBridge();
    if (typeof bridge.canUndoRedo !== 'function') return;
    try {
      const state = await bridge.canUndoRedo();
      if (Array.isArray(state) && state.length === 2) {
        this.topBar?.setHistoryState(Boolean(state[0]), Boolean(state[1]));
      }
    } catch {
      // Non-fatal in browser fallback mode
    }
  }

  /** Applies an incremental Rust CompoundTransaction without re-serializing the full document JSON. */
  public async applyRustTransaction(
    description: string,
    operations: unknown[],
    options: { coalesce?: boolean; retypeset?: boolean } = {}
  ): Promise<boolean> {
    const bridge = getHostBridge();
    if (typeof bridge.applyTransaction !== 'function') return false;
    try {
      const res = await bridge.applyTransaction({
        transaction: { description, operations },
        coalesce: options.coalesce ?? false,
        retypeset: options.retypeset ?? true,
        viewportPage: this.activePageIndex,
        viewportRadius: 3,
      });
      if (res && typeof res.canUndo === 'boolean' && typeof res.canRedo === 'boolean') {
        this.topBar?.setHistoryState(res.canUndo, res.canRedo);
      }
      if (res?.success) {
        this.setDirty(true);
        this.scheduleWordCountUpdate();
        if (!Array.isArray(res.pages)) {
          this.scheduleRepaginate();
        }
      }
      return Boolean(res?.success);
    } catch {
      return false;
    }
  }

  /** Undo/redo in the active editor, falling back to the Rust transaction stack when available. */
  private runEditCommand(command: 'undo' | 'redo'): void {
    const editor = this.getActiveEditor();
    if (editor) {
      if (command === 'undo') {
        editor.undo();
      } else {
        editor.redo();
      }
      this.updateFormattingToolbarState();
      this.scheduleWordCountUpdate();
      if (!this.inlineStoryEditor) {
        this.scheduleRepaginate();
      }
      return;
    }
    const bridge = getHostBridge();
    const fn = command === 'undo' ? bridge.undoTransaction : bridge.redoTransaction;
    if (typeof fn === 'function') {
      void fn
        .call(bridge)
        .then((res) => {
          if (res && typeof res.canUndo === 'boolean' && typeof res.canRedo === 'boolean') {
            this.topBar?.setHistoryState(res.canUndo, res.canRedo);
          } else {
            void this.syncHistoryStateFromRust();
          }
          if (res?.success) {
            this.setDirty(true);
            this.scheduleWordCountUpdate();
            this.scheduleRepaginate();
          }
        })
        .catch(() => {});
    }
  }

  private buildStoryToolbar(): StoryToolbar {
    const toolbar = createStoryToolbar({
      getStoryEditor: () => this.storyEditor,
      onHistoryChange: (canUndo, canRedo) => {
        this.topBar?.setHistoryState(canUndo, canRedo);
      },
      onSelectFlow: (flowId) => this.switchActiveFlow(flowId),
      onManageFlows: () => {
        if (this.structureBar?.isPanelOpen() && this.structureBar?.getActiveTab() === 'flows') {
          this.structureBar.setPanelOpen(false);
        } else {
          this.structureBar?.showTab('flows');
        }
        this.updateStoryToolbar();
      },
      onAfterFormatChange: () => {
        this.updateFormattingToolbarState();
        this.syncAndScheduleRepaginate();
      },
      onApplyQuickFormatting: (charFmt, patch) => {
        this.applyQuickFormatting(charFmt, patch);
      },
      onToggleFindReplace: () => this.toggleFindReplaceBar(),
      onOpenCleanupWizard: () => this.openTextCleanupWizard(),
      onStepUiZoom: (deltaPx) => this.setStoryFont(this.storyFontPx + deltaPx),
      onOpenStatsDialog: () => this.openTextStatsDialog(),
      onShowOnPage: () => {
        this.setViewMode('canvas');
        this.topBar.setViewMode('canvas');
        this.canvas.scrollToPage(this.activePageIndex);
      },
    });
    this.storyToolbar = toolbar;
    this.updateStoryToolbar();
    return toolbar;
  }

  private buildFindReplaceBar(): HTMLElement {
    const refs = createFindReplaceBar({
      getStoryEditor: () => this.storyEditor,
      onClose: () => this.toggleFindReplaceBar(false),
      onAfterReplace: () => {
        this.updateFormattingToolbarState();
        this.scheduleRepaginate();
      },
      showToast: (msg) => this.showToast(msg),
    });
    this.findBar = refs.bar;
    this.findInput = refs.findInput;
    this.replaceInput = refs.replaceInput;
    return this.findBar;
  }

  private toggleFindReplaceBar(force?: boolean): void {
    if (!this.findBar) return;
    const isVisible = this.findBar.style.display !== 'none';
    const show = force !== undefined ? force : !isVisible;
    this.findBar.style.display = show ? 'flex' : 'none';
    if (show) {
      const sel = this.storyEditor?.getStorySelection();
      if (sel && !sel.isCollapsed) {
        const p = this.storyEditor.getParagraph(sel.paraId);
        if (p) {
          const text = Array.from(p.text).slice(sel.start, sel.end).join('');
          if (text && this.findInput) {
            this.findInput.value = text;
          }
        }
      }
      this.findInput?.focus();
      this.findInput?.select();
    }
  }

  private updateFormattingToolbarState(): void {
    if (!this.storyEditor) return;
    const fmt = this.storyEditor.getSelectionFormat();
    const sel = this.storyEditor.getStorySelection();
    const selPara = sel ? this.storyEditor.getParagraph(sel.paraId) : null;
    const isBold = ((fmt.fontWeight ?? (sel?.isCollapsed ? selPara?.patch?.fontWeight : undefined) ?? 400) >= 600);
    const isItalic = Boolean(fmt.italic);
    const isUnderline = Boolean(fmt.underline);
    const targetFamily = fmt.fontFamily || selPara?.patch?.fontFamily || (this.activeFlowId === 'gemara' ? 'Frank Ruhl Libre' : 'Noto Rashi Hebrew');
    const targetSize = fmt.fontSizePt ?? selPara?.patch?.fontSizePt ?? (this.activeFlowId === 'gemara' ? 15 : 11);
    const targetColor = fmt.color || selPara?.patch?.color || null;
    const targetAlign = (selPara?.patch?.alignment || 'Justified') as StoryAlignmentValue;
    const targetDir = (selPara?.patch?.direction === 'Ltr' ? 'Ltr' : 'Rtl') as StoryDirectionValue;
    const targetCenterLast = Boolean(selPara?.patch?.centerLastLine);

    if (this.storyToolbar) {
      this.storyToolbar.setFormatState({
        bold: isBold,
        italic: isItalic,
        underline: isUnderline,
        fontFamily: targetFamily,
        fontSizePt: targetSize,
        color: targetColor,
        alignment: targetAlign,
        direction: targetDir,
        centerLastLine: targetCenterLast
      });
    }

    this.updateEditorContrast(targetColor);

    if (this.inspector && this.currentViewMode !== 'canvas') {
      if (sel && selPara) {
        const patch = selPara.patch || {};
        const isBoldSel = isBold || ((patch.fontWeight || 400) >= 600);
        const rawAlign = (patch.alignment || 'Justified').toLowerCase();
        const typoData: any = {
          fontFamily: fmt.fontFamily || patch.fontFamily || (this.activeFlowId === 'gemara' ? 'Frank Ruhl Libre' : 'Noto Rashi Hebrew'),
          fontSizePt: fmt.fontSizePt || patch.fontSizePt || (this.activeFlowId === 'gemara' ? 15 : 11),
          fontWeight: isBoldSel ? FONT_WEIGHT_BOLD : FONT_WEIGHT_REGULAR,
          lineHeightPt: patch.lineHeightPt || (this.activeFlowId === 'gemara' ? 20 : 15),
          alignment:
            rawAlign === 'justified'
              ? 'justify'
              : rawAlign === 'justifiedall'
                ? 'justify-all'
                : rawAlign === 'invertedgoblet'
                  ? 'goblet'
                  : rawAlign,
          justification: {
            tier2OheltaremEnabled: ((patch as any).ahaltermStretch ?? 'Off') !== 'Off'
          },
          styleTokenId: selPara.styleId || 'main-text',
          styleTokenName: selPara.styleId || 'טקסט ראשי',
          isOverride: Boolean(selPara.patch && Object.keys(selPara.patch).length > 0),
          dropCap: patch.dropCap,
          hangFirstWordLines: patch.hangFirstWordLines ?? 0,
          centerLastLine: Boolean(patch.centerLastLine)
        };
        this.inspector.setMode('text-edit', undefined, typoData);
      }
    }
    if (!(sel && selPara)) this.syncOutlineSettingsToInspector();
  }

  /**
   * Adapts the Story Editor canvas subtly to maintain calm, comfortable contrast
   * against the selected text color (never leaving vivid red on harsh yellow cream),
   * and applies a gentle backdrop cushion only to paragraphs that clash individually.
   */
  private updateEditorContrast(activeColorOverride?: string | null): void {
    const scrollEl = this.storyScrollEl;
    const editorEl = this.storyEditor?.getElement();
    if (!scrollEl || !editorEl) return;

    const palette = themeManager.getResolvedPalette();
    const cssBase = getComputedStyle(document.documentElement).getPropertyValue('--tok-bg-surface-1').trim();
    const baseSurface = cssBase || palette.surface1;
    const isDarkTheme = document.documentElement.dataset.theme === 'dark' || palette.dark;

    let activeColor = activeColorOverride;
    if (activeColor === undefined && this.storyEditor) {
      const fmt = this.storyEditor.getSelectionFormat();
      const sel = this.storyEditor.getStorySelection();
      const selPara = sel ? this.storyEditor.getParagraph(sel.paraId) : null;
      activeColor = fmt.color || selPara?.patch?.color || null;
    }

    const res = computeComfortableEditorSurface(activeColor, baseSurface, isDarkTheme);
    if (res.adjusted && res.background) {
      scrollEl.style.backgroundColor = res.background;
      const bgRgb = parseCssColorToRgb(res.background);
      const isAdjustedDark = bgRgb ? getRelativeLuminance(bgRgb) < 0.42 : isDarkTheme;
      scrollEl.dataset.tokContrastPolarity = isAdjustedDark ? 'dark' : 'light';
      editorEl.style.color = isAdjustedDark ? '#ECE9E2' : '#1B1A17';
      editorEl.style.caretColor = res.caretColor || '';
      this.lastContrastState = { adjusted: true, ratio: res.contrastRatio };
    } else {
      scrollEl.style.backgroundColor = '';
      delete scrollEl.dataset.tokContrastPolarity;
      editorEl.style.color = '';
      editorEl.style.caretColor = '';
      this.lastContrastState = { adjusted: false, ratio: res.contrastRatio };
    }

    const effectiveCanvas = (res.adjusted && res.background) ? res.background : baseSurface;
    const paraNodes = editorEl.querySelectorAll<HTMLElement>('p[data-para-id]');
    paraNodes.forEach((pEl) => {
      const paraId = pEl.dataset.paraId;
      const para = paraId ? this.storyEditor.getParagraph(paraId) : null;
      const paraColor = para?.patch?.color;
      if (!paraColor) {
        if (pEl.dataset.tokContrastBg === '1') {
          pEl.style.backgroundColor = '';
          delete pEl.dataset.tokContrastBg;
        }
        return;
      }
      const cushion = computeParagraphContrastBackdrop(paraColor, effectiveCanvas);
      if (cushion) {
        pEl.style.backgroundColor = cushion;
        pEl.dataset.tokContrastBg = '1';
      } else if (pEl.dataset.tokContrastBg === '1') {
        pEl.style.backgroundColor = '';
        delete pEl.dataset.tokContrastBg;
      }
    });

    if (this.storyToolbar) {
      this.storyToolbar.setStats({
        contrastAdjusted: this.lastContrastState.adjusted,
        contrastRatio: this.lastContrastState.ratio
      });
    }
  }

  /**
   * With no paragraph selected, the opening word and last line switches show the
   * active flow's paragraphs, not just the last value clicked in the inspector.
   */
  private syncOutlineSettingsToInspector(): void {
    if (!this.inspector) return;
    const paras = (this.documentState.flows[this.activeFlowId || 'gemara'] || [])
      .filter((p: any) => String(p.text || '').trim());
    const current = this.inspector.getTypographySettings();
    const dcPara = paras.find((p: any) => p.patch?.dropCap?.enabled);
    const hangPara = paras.find((p: any) => (p.patch?.hangFirstWordLines ?? 0) >= 2);
    const next: Partial<TypographySettings> = {
      centerLastLine: paras.some((p: any) => p.patch?.centerLastLine === true),
      hangFirstWordLines: hangPara ? hangPara.patch!.hangFirstWordLines : 0,
    };
    if (dcPara) next.dropCap = dcPara.patch!.dropCap;
    else if (current.dropCap?.enabled) next.dropCap = { ...current.dropCap, enabled: false };
    const changed = (Object.keys(next) as (keyof TypographySettings)[])
      .some((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]));
    if (changed) this.inspector.setTypographySettings(next);
  }


  private updateStoryToolbar(): void {
    if (!this.storyToolbar) return;
    const activeId = this.activeFlowId || 'gemara';
    const rawFlows = this.structureBar?.getFlows() || [];
    const flowItems = rawFlows.map((f) => {
      const fParas = this.documentState.flows[f.id] || (f.id === 'gemara' ? (this.documentState.flows as Record<string, StoryParagraph[] | undefined>).main : undefined) || [];
      return {
        id: f.id,
        name: this.flowDisplayName(f.id),
        color: f.color || 'var(--tok-accent-text)',
        paraCount: fParas.length
      };
    });
    const activeFlow = flowItems.find((f) => f.id === activeId);
    const name = this.flowDisplayName(activeId);
    this.storyToolbar.setFlows(flowItems, activeId, name, activeFlow?.color);

    const story = this.storyEditor ? this.storyEditor.getStory() : [];
    const words = story.reduce((sum: number, p: StoryParagraph) => sum + getParagraphWordCount(p.id, p.text), 0);
    const chars = story.reduce((sum: number, p: StoryParagraph) => sum + (p.text ? p.text.length : 0), 0);
    const paras = story.filter((p: StoryParagraph) => (p.text || '').trim().length > 0).length;

    this.storyToolbar.setStats({
      words,
      chars,
      paras,
      uiFontPx: this.storyFontPx,
      contrastAdjusted: this.lastContrastState.adjusted,
      contrastRatio: this.lastContrastState.ratio
    });
    this.updateEditorContrast();
  }

  private setStoryFont(px: number): void {
    this.storyFontPx = Math.max(13, Math.min(32, px));
    this.storyEditor.setFontSize(this.storyFontPx);
    this.storyToolbar?.setStats({ uiFontPx: this.storyFontPx });
  }

  /** Vertical divider between editor and pages in split view (drag or arrow keys). */
  private buildSplitDivider(): HTMLElement {
    const divider = el('div', 'tok-split-divider', { role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', 'aria-label': t('splitResize') });
    const grip = el('span', undefined, { 'aria-hidden': 'true' });
    grip.appendChild(icon('grip', 14));
    divider.appendChild(grip);
    const setWidth = (px: number) => {
      const total = this.workbench.clientWidth;
      const minW = 240;
      const maxW = Math.max(minW, total - 360);
      const w = Math.max(minW, Math.min(maxW, px));
      this.storyContainer.style.flex = `0 0 ${w}px`;
      this.canvas.centerActivePage(false);
    };
    divider.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      divider.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startW = this.storyContainer.getBoundingClientRect().width;
      const rtl = i18n.getDirection() === 'rtl';
      const move = (ev: PointerEvent) => setWidth(startW + (rtl ? startX - ev.clientX : ev.clientX - startX));
      const up = () => {
        divider.removeEventListener('pointermove', move);
        divider.removeEventListener('pointerup', up);
      };
      divider.addEventListener('pointermove', move);
      divider.addEventListener('pointerup', up);
    });
    divider.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const rtl = i18n.getDirection() === 'rtl';
      const grow = (e.key === 'ArrowLeft') === rtl;
      setWidth(this.storyContainer.getBoundingClientRect().width + (grow ? 24 : -24));
    });
    return divider;
  }

  public openWelcome(): void {
    this.welcomeModal.show();
  }

  public openSettings(): void {
    this.settingsModal.show();
  }

  public openAbout(): void {
    this.aboutModal.show();
  }
  private updatesDrawerPromise?: Promise<UpdatesDrawer>;
  private async ensureUpdatesDrawer(): Promise<UpdatesDrawer> {
    if (this.updatesDrawerInstance) return this.updatesDrawerInstance;
    if (!this.updatesDrawerPromise) {
      this.updatesDrawerPromise = import('./components/UpdatesDrawer').then(({ UpdatesDrawer: Ctor }) => {
        this.updatesDrawerInstance = new Ctor({
          onClose: () => { if (!this.hasOpenDocument && !this.welcomeModalInstance?.isOpen()) { this.welcomeModal.setHasOpenDocument(false); this.welcomeModal.show(); } },
          onCheckUpdates: () => this.settingsModal.show('updates'),
          onOpenSettings: () => this.settingsModal.show('updates')
        });
        this.root.appendChild(this.updatesDrawerInstance.element);
        return this.updatesDrawerInstance;
      });
    }
    return this.updatesDrawerPromise;
  }

  public get updatesDrawer(): { show: (version?: string) => void } {
    return {
      show: (version) => {
        void this.ensureUpdatesDrawer().then((m) => m.show(version));
      },
    };
  }

  private majorUpdateModalPromise?: Promise<MajorUpdateModal>;
  private async ensureMajorUpdateModal(): Promise<MajorUpdateModal> {
    if (this.majorUpdateModalInstance) return this.majorUpdateModalInstance;
    if (!this.majorUpdateModalPromise) {
      this.majorUpdateModalPromise = import('./components/MajorUpdateModal').then(({ MajorUpdateModal: Ctor }) => {
        this.majorUpdateModalInstance = new Ctor({
          onClose: () => {},
          onExploreAll: () => this.updatesDrawer.show()
        });
        this.root.appendChild(this.majorUpdateModalInstance.element);
        return this.majorUpdateModalInstance;
      });
    }
    return this.majorUpdateModalPromise;
  }

  public get majorUpdateModal(): { show: (version?: string) => void } {
    return {
      show: (version) => {
        void this.ensureMajorUpdateModal().then((m) => m.show(version));
      },
    };
  }

  public openWhatsNew(version?: string): void {
    this.updatesDrawer.show(version);
  }

  public openMajorUpdate(version?: string): void {
    this.majorUpdateModal.show(version);
  }

  private checkStartupUpdatesPrompt(): void {
    void Promise.all([
      import('./updates/updatesManager'),
      getAppVersion(),
    ]).then(([{ UpdatesStateManager }, ver]) => {
      const updatesManager = UpdatesStateManager.getInstance();
      const version = ver || updatesManager.getLatestEntry()?.version;
      if (!version) return;

      // On a brand-new first install (no prior updates state or user settings),
      // record the installed version without showing the post-update popup;
      // the first-run guided tour handles onboarding.
      const hasPriorInstall =
        updatesManager.hasStoredState() ||
        this.guidedTour?.hasSeen() ||
        Boolean(hostSettings.get('tok_recent_projects')) ||
        Boolean(hostSettings.get('tok_theme_settings'));

      if (!hasPriorInstall) {
        updatesManager.recordFirstInstallVersion(version);
        return;
      }

      if (updatesManager.shouldPromptMajorUpdate(version)) {
        this.guidedTour?.markSeen();
        this.openMajorUpdate(version);
      }
    }).catch((e: any) => {
      console.warn('[UPDATES] Startup check error:', e);
    });
  }


  /** Built-in palette commands in the current UI language (page & layout modifying only). */
  private buildCommands(): PaletteItem[] {
    return [
      {
        id: 'cmd-whats-new',
        icon: 'sparkle',
        category: t('sidebarAbout'),
        title: t('commandPaletteWhatsNew'),
        subtitle: t('whatsNewSubtitle'),
        action: () => this.handleSystemAction('open-whats-new')
      },
      {
        id: 'cmd-full-justify',
        icon: 'alignJustify',
        category: t('cmdCatTypography'),
        title: t('cmdJustifyTitle'),
        subtitle: t('cmdJustifySub'),
        shortcut: 'Ctrl+Alt+J',
        action: () => this.handleSystemAction('apply-justification')
      },
      {
        id: 'cmd-guided-tour',
        icon: 'help',
        category: t('cmdCatView'),
        title: t('tourStatusBtn'),
        subtitle: t('tourStatusTooltip'),
        shortcut: 'F1',
        action: () => {
          if (this.hasOpenDocument) {
            this.guidedTour?.start();
          }
        }
      },
      {
        id: 'cmd-text-cleanup',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdTextCleanupTitle'),
        subtitle: t('cmdTextCleanupSub'),
        shortcut: 'Ctrl+Shift+C',
        action: () => this.openTextCleanupWizard()
      },
      {
        id: 'cmd-nakdan',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdNakdanTitle'),
        subtitle: t('cmdNakdanSub'),
        action: () => this.openNakdanModal()
      },
      {
        id: 'cmd-nikud-transfer',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdNikudTransferTitle'),
        subtitle: t('cmdNikudTransferSub'),
        action: () => this.openNikudTransferModal()
      },
      {
        id: 'cmd-translate',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdTranslateTitle'),
        subtitle: t('cmdTranslateSub'),
        action: () => this.openTranslateModal()
      },
      {
        id: 'cmd-ai-assistant',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdAiAssistantTitle'),
        subtitle: t('cmdAiAssistantSub'),
        shortcut: 'Ctrl+Shift+A',
        action: () => this.openAiAssistantModal()
      },
      {
        id: 'cmd-norm-niqqud',
        icon: 'sparkle',
        category: t('cmdCatTypography'),
        title: t('cmdNormalizeTitle'),
        subtitle: t('cmdNormalizeSub'),
        shortcut: 'Ctrl+Shift+N',
        action: () => this.handleSystemAction('normalize-hebrew')
      },
      {
        id: 'cmd-shield-divine',
        icon: 'lock',
        category: t('cmdCatTypography'),
        title: t('cmdShieldTitle'),
        subtitle: t('cmdShieldSub'),
        action: () => this.handleSystemAction('shield-divine-names')
      },
      {
        id: 'cmd-recalc-gematria',
        icon: 'refresh',
        category: t('cmdCatTypography'),
        title: t('cmdGematriaTitle'),
        subtitle: t('cmdGematriaSub'),
        action: () => this.handleSystemAction('recalculate-gematria')
      },
      {
        id: 'cmd-export-pdf',
        icon: 'export',
        category: t('cmdCatPrint'),
        title: t('cmdExportTitle'),
        subtitle: t('cmdExportSub'),
        shortcut: 'Ctrl+E',
        action: () => this.handleSystemAction('export-pdf')
      },
      {
        id: 'cmd-import-doc',
        icon: 'file',
        category: t('cmdCatProjects'),
        title: t('importDocument'),
        subtitle: t('importDocumentDesc'),
        shortcut: 'Ctrl+I',
        action: () => this.handleSystemAction('import-document')
      },
      {
        id: 'cmd-batch-import',
        icon: 'folder',
        category: t('cmdCatProjects'),
        title: t('batchImportTitle'),
        subtitle: t('batchImportSubtitle'),
        action: () => this.handleSystemAction('batch-import')
      },
      {
        id: 'cmd-change-template',
        icon: 'templateBook',
        category: t('cmdCatPages'),
        title: t('structureChangeTemplate'),
        subtitle: 'החלפת פריסת העמודים ותזרימי הספר',
        action: () => this.promptChangeDocumentTemplate()
      },
      {
        id: 'cmd-close-document',
        icon: 'close',
        category: t('cmdCatProjects'),
        title: 'סגירת מסמך',
        subtitle: 'סגירת המסמך הפעיל וחזרה למסך הפתיחה',
        shortcut: 'Ctrl+W',
        action: () => this.closeDocument()
      },
      {
        id: 'cmd-quit-app',
        icon: 'close',
        category: t('cmdCatProjects'),
        title: t('menuExit'),
        subtitle: 'יציאה בטוחה מהתוכנה',
        shortcut: 'Ctrl+Q',
        action: () => this.handleSystemAction('quit-app')
      },
      {
        id: 'cmd-new-page',
        icon: 'pages',
        category: t('cmdCatPages'),
        title: t('cmdNewPageTitle'),
        shortcut: 'Ctrl+Enter',
        action: () => this.addNewPage()
      },
      {
        id: 'cmd-toggle-margins',
        icon: 'frame',
        category: t('cmdCatView'),
        title: t('cmdMarginsTitle'),
        action: () => {
          this.canvas.toggleMarginsGuide();
          this.showToast(t('toastMarginsToggled'));
        }
      },
      {
        id: 'cmd-focus-mode',
        icon: 'edit',
        category: t('cmdCatView'),
        title: t('focusTitle'),
        subtitle: t('focusSubtitle'),
        shortcut: 'F9',
        action: () => this.handleSystemAction('toggle-focus-mode')
      },
      {
        id: 'cmd-book-flip',
        icon: 'templateBook',
        category: t('cmdCatView'),
        title: t('flipTitle'),
        subtitle: t('flipSubtitle'),
        action: () => this.handleSystemAction('open-book-flip')
      },
      {
        id: 'cmd-line-quality',
        icon: 'alignJustify',
        category: t('cmdCatTypography'),
        title: t('lineQualityTitle'),
        subtitle: t('lineQualitySubtitle'),
        action: () => this.handleSystemAction('toggle-line-quality')
      },
      {
        id: 'cmd-version-timeline',
        icon: 'history',
        category: t('cmdCatProjects'),
        title: t('timelineTitle'),
        subtitle: t('timelineSubtitle'),
        action: () => this.handleSystemAction('open-version-timeline')
      },
      {
        id: 'cmd-print-sheets',
        icon: 'pages',
        category: t('cmdCatPrint'),
        title: t('sheetsTitle'),
        subtitle: t('sheetsSubtitle'),
        action: () => this.handleSystemAction('open-print-sheets')
      },
      {
        id: 'cmd-cover-wizard',
        icon: 'image',
        category: t('cmdCatPrint'),
        title: t('coverTitle'),
        subtitle: t('coverSubtitle'),
        action: () => this.handleSystemAction('open-cover-wizard')
      },
      {
        id: 'cmd-book-mockup',
        icon: 'image',
        category: t('cmdCatPrint'),
        title: t('mockupTitle'),
        subtitle: t('mockupSubtitle'),
        action: () => this.handleSystemAction('open-book-mockup')
      },
      {
        id: 'cmd-book-optimizer',
        icon: 'sparkle',
        category: t('cmdCatPrint'),
        title: t('optimizerTitle'),
        subtitle: t('optimizerSubtitle'),
        action: () => this.handleSystemAction('open-book-optimizer')
      },
      {
        id: 'cmd-proof-review',
        icon: 'pages',
        category: t('cmdCatPrint'),
        title: t('proofTitle'),
        subtitle: t('proofSubtitle'),
        action: () => this.handleSystemAction('open-proof-review')
      },
      {
        id: 'cmd-toggle-baseline',
        icon: 'ruler',
        category: t('cmdCatView'),
        title: t('cmdBaselineTitle'),
        action: () => {
          this.canvas.toggleBaselineGuide();
          this.showToast(t('toastBaselineToggled'));
        }
      },
      {
        id: 'cmd-zoom-100',
        icon: 'search',
        category: t('cmdCatView'),
        title: t('cmdZoom100Title'),
        shortcut: 'Ctrl+0',
        action: () => {
          this.canvas.setZoom(100);
          this.statusBar.updateStats({ zoom: 100 });
        }
      },
      {
        id: 'cmd-zoom-fit',
        category: t('cmdCatView'),
        title: t('canvasFit'),
        icon: 'fit',
        action: () => this.canvas.fitToWindow()
      },
      {
        id: 'cmd-view-canvas',
        category: t('cmdCatView'),
        title: t('topBarViewCanvas'),
        icon: 'canvas',
        action: () => {
          this.setViewMode('canvas');
          this.topBar.setViewMode('canvas');
        }
      },
      {
        id: 'cmd-view-split',
        category: t('cmdCatView'),
        title: t('topBarViewSplit'),
        icon: 'split',
        action: () => {
          this.setViewMode('split');
          this.topBar.setViewMode('split');
        }
      },
      {
        id: 'cmd-view-story',
        category: t('cmdCatView'),
        title: t('topBarViewStory'),
        icon: 'story',
        action: () => {
          this.setViewMode('story');
          this.topBar.setViewMode('story');
        }
      }
    ];
  }

  public loadDocumentPages(pages: PageDescriptor[]): void {
    this.pages = pages;
    this.canvas.setPages(pages);
    this.refreshThumbnails();
    this.updatePageStats(0);
  }

  /** Loads paragraphs into the continuous Story Editor panel. */
  public loadStory(paragraphs: StoryParagraph[]): void {
    this.storyEditor.loadStory(paragraphs);
    if (this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory();
    }
    this.updateStoryToolbar();
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate();
  }

  public getDocumentState(): MultiFlowDocumentState {
    if (this.storyEditor && this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
    }
    return this.documentState;
  }

  public getStoryEditor(): StoryEditor {
    return this.storyEditor;
  }

  private refreshThumbnails(): void {
    this.structureBar.setPages(
      this.pages.map((p, idx) => ({
        pageIndex: p.pageIndex,
        gematria: p.gematriaNumber,
        label: tf('appPageThumb', { page: p.gematriaNumber }),
        isSpreadRight: isRightHandPage(idx),
        htmlContent: p.htmlContent,
        widthPt: p.widthPt,
        heightPt: p.heightPt
      })),
      this.activePageIndex
    );
  }

  /** Switches active flow, syncing the story editor and structure bar. */
  public switchActiveFlow(flowId: string, scrollToParaId?: string): void {
    const canonicalFlowId = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    if (this.storyEditor && this.activeFlowId) {
      this.storyEditor.flush();
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
    }
    this.activeFlowId = canonicalFlowId;

    if (canonicalFlowId === 'gemara') {
      const rawFlows = this.documentState.flows as Record<string, StoryParagraph[] | undefined>;
      if ((!rawFlows.gemara || rawFlows.gemara.length === 0) && rawFlows.main && rawFlows.main.length > 0) {
        rawFlows.gemara = rawFlows.main;
      }
    }

    if (!this.documentState.flows[canonicalFlowId]) {
      this.documentState.flows[canonicalFlowId] = [];
    }
    const targetFlowParas = this.documentState.flows[canonicalFlowId];
    this.storyEditor.loadStory(targetFlowParas);

    const name = this.flowDisplayName(canonicalFlowId);
    this.statusBar.updateStats({ activeFlow: name });
    this.structureBar.setActiveFlow(canonicalFlowId);
    this.updateStoryToolbar();

    if (scrollToParaId) {
      setTimeout(() => {
        const editorEl = this.storyEditor.getElement();
        const paraEl = editorEl.querySelector<HTMLElement>(`p[data-para-id="${CSS.escape(scrollToParaId)}"]`);
        if (paraEl) {
          editorEl.querySelectorAll('p.tok-current').forEach((p) => p.classList.remove('tok-current'));
          paraEl.classList.add('tok-current');
          paraEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 50);
    }
  }

  private getTemplateStylesForHud(): Array<{ value: string; label: string }> {
    const visible = this.structureBar?.getVisibleStyles() || [];
    if (visible.length > 0) {
      return visible.map((s) => ({ value: s.id, label: s.name }));
    }
    return getFlowsForTemplate(this.documentState?.templateType || 'gemara').map((f) => ({
      value: `style-${f.id}-main`,
      label: f.name
    }));
  }

  private applyQuickFormatting(
    charFmt: Partial<CharacterFormat> | null,
    paraPatch: Partial<ParagraphStylePatch> | null,
    styleId?: string
  ): void {
    const activeEditor = this.getActiveEditor();
    const sel = activeEditor?.getStorySelection();
    if (sel && (this.inlineStoryEditor || this.currentViewMode !== 'canvas')) {
      if (styleId) {
        activeEditor.setParagraphStyle(sel.paraId, styleId);
      }
      if (charFmt && !sel.isCollapsed) {
        activeEditor.formatSelection(charFmt);
      } else if (paraPatch) {
        activeEditor.setParagraphPatch(sel.paraId, paraPatch);
      }
      if (paraPatch?.fontFamily) {
        this.syncActiveFontAcrossViews(paraPatch.fontFamily);
      } else if (charFmt?.fontFamily) {
        this.syncActiveFontAcrossViews(charFmt.fontFamily);
      }
      this.updateFormattingToolbarState();
      this.syncAndScheduleRepaginate();
      return;
    }

    const flowId = this.lastCanvasTarget?.flowId || this.activeFlowId || 'gemara';
    const flowParas = this.documentState?.flows?.[flowId] || [];
    const targetPara = (this.lastCanvasTarget?.paraId
      ? flowParas.find((p) => p.id === this.lastCanvasTarget!.paraId)
      : null) || flowParas[0];

    if (targetPara) {
      if (styleId) {
        targetPara.styleId = styleId;
      }
      const selText = this.lastCanvasTarget?.selectedText;
      if (charFmt && selText && targetPara.text) {
        const idx = targetPara.text.indexOf(selText);
        if (idx >= 0) {
          targetPara.spans = formatRangeInSpans(
            targetPara.spans || [],
            idx,
            idx + selText.length,
            charFmt,
            targetPara.text.length
          );
        } else if (paraPatch) {
          targetPara.patch = { ...(targetPara.patch || {}), ...paraPatch };
        }
      } else if (paraPatch) {
        targetPara.patch = { ...(targetPara.patch || {}), ...paraPatch };
      }
      if (paraPatch?.fontFamily) {
        this.syncActiveFontAcrossViews(paraPatch.fontFamily);
      }

      if (flowId === this.activeFlowId && this.storyEditor) {
        this.storyEditor.loadStory(flowParas);
      }
      this.setDirty(true);
      this.scheduleRepaginate();
    }
  }

  private insertVectorOrnament(ornamentId: string, label: string, assetPath?: string): void {
    const flowId = this.activeFlowId || 'gemara';
    if (!this.documentState.flows[flowId]) {
      this.documentState.flows[flowId] = [];
    }
    const spec = findVectorOrnament(ornamentId);
    const ornament: OrnamentRefData = {
      ornamentId,
      placement: 'AfterParagraph',
      widthPt: spec?.defaultWidthPt ?? 160,
      heightPt: spec?.defaultHeightPt ?? 22,
      alignment: 'Center',
      spaceBeforePt: 8,
      spaceAfterPt: 8
    };
    if (assetPath) {
      ornament.assetPath = assetPath;
    }

    if (this.storyEditor) {
      this.storyEditor.insertOrnamentAtSelection(ornament);
      this.documentState.flows[flowId] = this.storyEditor.getStory();
    } else {
      const story = [...this.documentState.flows[flowId]];
      story.push({
        id: `orn-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        text: '',
        styleId: 'default-body',
        spans: [],
        ornament,
        patch: { alignment: 'Center', spaceBeforePt: 8, spaceAfterPt: 8 }
      });
      this.documentState.flows[flowId] = story;
    }
    this.setDirty(true);
    this.syncAndScheduleRepaginate();
    const isHe = i18n.getLanguage() === 'he';
    this.showToast(isHe ? `נוסף עיטור: ${label}` : `Inserted ornament: ${label}`);
  }

  private insertSectionDivider(dividerText: string, label: string): void {
    if (findVectorOrnament(dividerText)) {
      this.insertVectorOrnament(dividerText, label);
      return;
    }
    this.insertVectorOrnament('scroll_branch_classic', label);
  }

  private applyManualMark(markType: ManualMarkType): void {
    const formatMap: Record<Exclude<ManualMarkType, 'clear'>, CharacterFormat> = {
      dibur: { characterStyleId: 'char-dibur-hamatchil', fontWeight: FONT_WEIGHT_BOLD },
      citation: { characterStyleId: 'char-citation-parens', fontScale: 0.85, color: '#4B5563' },
      rashi: { characterStyleId: 'char-rashi', fontFamily: 'Noto Rashi Hebrew', fontWeight: FONT_WEIGHT_BOLD },
      bold: { fontWeight: FONT_WEIGHT_BOLD },
      highlight: { italic: true, color: '#92400E' }
    };

    const activeEditor = this.getActiveEditor();
    const sel = activeEditor?.getStorySelection();
    if (sel && (this.inlineStoryEditor || this.currentViewMode !== 'canvas')) {
      if (markType === 'clear') {
        activeEditor.clearFormattingSelection();
      } else if (!sel.isCollapsed) {
        activeEditor.formatSelection(formatMap[markType]);
      } else {
        // If caret is collapsed on a paragraph, mark the first word(s) or notify user
        const p = activeEditor.getParagraph(sel.paraId);
        if (p && markType === 'dibur') {
          const wordsMatch = p.text.match(/^\S+(?:\s+\S+){0,4}/);
          if (wordsMatch) {
            p.spans = formatRangeInSpans(p.spans || [], 0, wordsMatch[0].length, formatMap.dibur, p.text.length);
            activeEditor.loadStory(activeEditor.getStory());
          }
        }
      }
      this.updateFormattingToolbarState();
      this.syncAndScheduleRepaginate();
      this.showToast(t(markType === 'clear' ? 'inspMarkClear' : `inspMark${markType[0].toUpperCase()}${markType.slice(1)}`));
      return;
    }

    const flowId = this.lastCanvasTarget?.flowId || this.activeFlowId || 'gemara';
    const flowParas = this.documentState?.flows?.[flowId] || [];
    const targetPara = (this.lastCanvasTarget?.paraId
      ? flowParas.find((p) => p.id === this.lastCanvasTarget!.paraId)
      : null) || flowParas[0];

    if (!targetPara || !targetPara.text) return;

    const selText = this.lastCanvasTarget?.selectedText;
    const startIdx = selText ? Math.max(0, targetPara.text.indexOf(selText)) : 0;
    const endIdx = selText && targetPara.text.includes(selText)
      ? startIdx + selText.length
      : (targetPara.text.match(/^\S+(?:\s+\S+){0,4}/)?.[0].length ?? targetPara.text.length);

    if (markType === 'clear') {
      targetPara.spans = clearRangeInSpans(targetPara.spans || [], startIdx, endIdx);
    } else {
      targetPara.spans = formatRangeInSpans(targetPara.spans || [], startIdx, endIdx, formatMap[markType], targetPara.text.length);
    }
    if (flowId === this.activeFlowId && this.storyEditor) {
      this.storyEditor.loadStory(flowParas);
    }
    this.setDirty(true);
    this.scheduleRepaginate();
    this.showToast(t(markType === 'clear' ? 'inspMarkClear' : `inspMark${markType[0].toUpperCase()}${markType.slice(1)}`));
  }

  private handleCanvasFrameSelect(flowId: string, paraId?: string): void {
    const canonicalFlowId = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    const selectedText = window.getSelection()?.toString().trim() || undefined;
    this.lastCanvasTarget = { flowId: canonicalFlowId, paraId, selectedText };
    if (canonicalFlowId !== this.activeFlowId) {
      this.switchActiveFlow(canonicalFlowId, paraId);
      const name = this.flowDisplayName(canonicalFlowId);
      this.showToast(tf('toastFlowSelected', { name }));
    } else if (paraId) {
      const editorEl = this.storyEditor.getElement();
      const paraEl = editorEl.querySelector<HTMLElement>(`p[data-para-id="${CSS.escape(paraId)}"]`);
      if (paraEl) {
        editorEl.querySelectorAll('p.tok-current').forEach((p) => p.classList.remove('tok-current'));
        paraEl.classList.add('tok-current');
        paraEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        this.storyEditor.setStorySelection({
          paraId,
          start: 0,
          end: 0,
          isCollapsed: true
        });
        this.updateFormattingToolbarState();
      }
    }
  }

  public cancelPendingRepaginate(): void {
    if (this.repaginateTimer) {
      clearTimeout(this.repaginateTimer);
      this.repaginateTimer = null;
    }
    if (this.activeTypesetAbortController) {
      this.activeTypesetAbortController.abort();
      this.activeTypesetAbortController = null;
    }
    this.queuedRepaginate = false;
    this.queuedForceReset = false;
    this.statusBar?.setBusy(false);
    this.latestTypesetRequestId++;
  }

  public syncAndScheduleRepaginate(forceReset = false, delayMs = 100): void {
    this.pendingModifiedNodeId = null;
    if (this.inlineStoryEditor && this.inlineEditFlowId) {
      const story = this.inlineStoryEditor.getStory(true);
      this.documentState.flows[this.inlineEditFlowId] = story;
      if (this.inlineEditFlowId === this.activeFlowId && this.storyEditor) {
        this.storyEditor.loadStory(story, false);
        this.storyEditorDirty = false;
      }
      this.setDirty(true);
      this.scheduleWordCountUpdate();
      if (!forceReset) return;
      this.endInlinePageEdit(false);
    } else if (this.storyEditor && this.activeFlowId && this.storyEditorDirty) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
      this.storyEditorDirty = false;
    }
    this.setDirty(true);
    this.scheduleWordCountUpdate();
    this.scheduleRepaginate(delayMs, forceReset);
  }

  private markModifiedParagraph(paraId: string): void {
    if (this.pendingModifiedNodeId === undefined) {
      this.pendingModifiedNodeId = paraId;
    } else if (this.pendingModifiedNodeId !== paraId) {
      this.pendingModifiedNodeId = null;
    }
  }

  public scheduleRepaginate(delayMs = 150, forceReset = false): void {
    this.pendingForceReset = this.pendingForceReset || forceReset;
    if (forceReset) {
      this.pendingModifiedNodeId = null;
    }
    if (this.repaginateTimer) {
      clearTimeout(this.repaginateTimer);
      this.repaginateTimer = null;
    }
    if (delayMs <= 0) {
      const reset = this.pendingForceReset;
      this.pendingForceReset = false;
      this.repaginateAndSync(reset);
      return;
    }
    this.repaginateTimer = setTimeout(() => {
      this.repaginateTimer = null;
      const reset = this.pendingForceReset;
      this.pendingForceReset = false;
      this.repaginateAndSync(reset);
    }, delayMs);
  }

  public async repaginateAndSync(forceReset = false): Promise<void> {
    if (this.storyEditor && this.activeFlowId && this.storyEditorDirty) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
      this.storyEditorDirty = false;
    }
    // Coalesce concurrent requests so Rust does not queue stale typesetting runs behind session.lock().
    if (this.typesetInFlight) {
      this.queuedRepaginate = true;
      this.queuedForceReset = this.queuedForceReset || forceReset;
      if (forceReset) {
        this.pendingModifiedNodeId = null;
      }
      return;
    }
    this.typesetInFlight = true;
    if (this.activeTypesetAbortController) {
      this.activeTypesetAbortController.abort();
    }
    const abortCtrl = new AbortController();
    this.activeTypesetAbortController = abortCtrl;

    const requestId = ++this.latestTypesetRequestId;
    this.statusBar?.setBusy(true, 'מעמד מחדש...');
    const host = getHostBridge();
    let newPages: PageDescriptor[] = [];

    try {
      if (host.has('typesetDocument')) {
        try {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          const pendingParaId = this.pendingModifiedNodeId;
          this.pendingModifiedNodeId = undefined;
          const modifiedNodeId = !forceReset && typeof pendingParaId === 'string'
            ? resolveParagraphUlid(this.documentState, pendingParaId)
            : undefined;
          const res = await host.typesetDocument({
            document: docRoot,
            assetsFrom: this.currentFilePath || undefined,
            withPreflight: false,
            incremental: !forceReset,
            modifiedNodeId,
            viewportPage: this.activePageIndex,
            viewportRadius: 3,
            preflightStandard: this.exportPreflight.standard,
            preflightBleed: this.exportPreflight.bleed
          });
          // Discard stale or superseded response without disturbing the current view
          if (requestId !== this.latestTypesetRequestId || abortCtrl.signal.aborted || res?.superseded) {
            return;
          }
          const layout = res && res.success ? readTypesetResponse(res) : null;
          if (!res || !res.success) {
            const errMsg = (res as { error?: string; message?: string } | undefined)?.error
              || (res as { message?: string } | undefined)?.message
              || 'שגיאה בעימוד המסמך';
            this.statusBar?.setLayoutState('error', 'שגיאת עימוד');
            this.showToast(`עימוד Rust נכשל: ${errMsg}`, true);
          } else if (layout) {
            newPages = layoutToPageDescriptors(layout.pages, this.buildLineRunLookup(), {
              glyphExact: Boolean(this.documentState?.settings?.glyphExactRendering),
            });
            const pfReport = layout.preflight;
            this.latestPreflightReport = pfReport;
            this.inspector?.setPreflightReport(pfReport);
            this.preflightModalInstance?.update(pfReport);
            if (pfReport) {
              const uiPfStatus: 'clean' | 'warning' | 'error' =
                pfReport.overall_status === 'Fail'
                  ? 'error'
                  : pfReport.overall_status === 'Warning'
                  ? 'warning'
                  : 'clean';
              if (this.documentState.settings) {
                this.documentState.settings.preflightStatus = uiPfStatus;
              }
              this.statusBar?.updateStats({ preflightStatus: uiPfStatus });
            }
          }
        } catch (err: unknown) {
          if (requestId !== this.latestTypesetRequestId || abortCtrl.signal.aborted) {
            return;
          }
          console.error('[TOK] Rust live typesetting failed:', err);
          this.statusBar?.setLayoutState('error', 'שגיאת עימוד');
          this.showToast('עימוד Rust נכשל — התצוגה הקודמת נשמרה', true);
        }
      }

      if (requestId !== this.latestTypesetRequestId || abortCtrl.signal.aborted) {
        return;
      }

      if (newPages.length === 0) {
        if (host.has('typesetDocument')) {
          // Do not fall back to the legacy JS word-count paginator when Rust typesetter is active.
          newPages = this.pages;
        } else {
          const minPages = Math.max(1, this.pages.length);
          newPages = FlowPaginator.paginateDocument(this.documentState, minPages, true);
        }
      }

      if (requestId !== this.latestTypesetRequestId || abortCtrl.signal.aborted) {
        return;
      }

      this.pages = newPages;
      if (host.has('typesetDocument') && newPages.length > 0) {
        this.statusBar?.setLayoutState('ready');
      }
      if (this.documentState?.settings?.baselineGridPt) {
        this.canvas.setBaselineGrid(this.documentState.settings.baselineGridPt, this.documentState.settings.baselineOffsetPt);
      }
      this.canvas.setPageNumbering(this.documentState?.settings?.pageNumbering);
      this.inspector?.setMultiFlowContext(this.documentState.flows, this.documentState.multiFlowAnchors || []);
      this.canvas.setPages(newPages, this.activePageIndex);
      this.lineQualityBar.refresh();
      this.syncAgentApiSnapshot();
      this.canvas.setFrameOverrides((this.documentState as any).frameOverrides);
      if (this.splitBookActive && this.splitBookCanvas) {
        this.splitBookCanvas.setPages(newPages, this.splitBookCanvas.getActivePageIndex?.() ?? 0);
      }
      this.refreshThumbnails();
      if (forceReset || this.activePageIndex >= newPages.length) {
        this.updatePageStats(0);
      } else {
        this.updatePageStats(this.activePageIndex);
      }

      // Update flow word counts across all flows
      const counts: Record<string, number> = {};
      let totalWords = 0;
      for (const [fid, paras] of Object.entries(this.documentState.flows)) {
        const w = paras.reduce((sum, p) => sum + getParagraphWordCount(p.id, p.text), 0);
        counts[fid] = w;
        totalWords += w;
      }
      this.structureBar.updateFlowWordCounts(counts);
      this.statusBar.updateStats({ wordCount: totalWords });
      this.trackWriting(totalWords);
      this.updateStoryToolbar();
    } finally {
      this.typesetInFlight = false;
      if (this.activeTypesetAbortController === abortCtrl) {
        this.activeTypesetAbortController = null;
        this.statusBar?.setBusy(false);
      }
      if (this.queuedRepaginate) {
        const nextForce = this.queuedForceReset;
        this.queuedRepaginate = false;
        this.queuedForceReset = false;
        void this.repaginateAndSync(nextForce);
      }
    }
  }

  /** Story edits update the word count in the status bar (debounced while typing). */
  private scheduleWordCountUpdate(): void {
    if (this.wordCountTimer) clearTimeout(this.wordCountTimer);
    this.wordCountTimer = setTimeout(() => {
      this.wordCountTimer = null;
      let totalWords = 0;
      for (const paras of Object.values(this.documentState.flows)) {
        totalWords += paras.reduce((sum, p) => sum + getParagraphWordCount(p.id, p.text), 0);
      }
      this.statusBar.updateStats({ wordCount: totalWords });
      this.trackWriting(totalWords);
      this.updateStoryToolbar();
    }, 250);
  }

  private trackWriting(totalWords: number): void {
    this.writingGoal.observe(totalWords);
    this.focusBar.update();
  }

  /** Writing with everything but the text out of the way. Leaving restores the previous view. */
  public setFocusMode(active: boolean): void {
    if (active === this.focusModeActive || (active && !this.hasOpenDocument)) return;
    if (active) {
      this.viewBeforeFocus = this.currentViewMode;
      this.setViewMode('story');
    }
    this.focusModeActive = active;
    this.root.classList.toggle('tok-focus-mode', active);
    if (active) {
      this.focusBar.show();
      this.storyEditor?.getElement().focus();
    } else {
      this.focusBar.hide();
      this.setViewMode(this.viewBeforeFocus);
    }
  }

  private captureVersion(): Omit<NewVersionPoint, 'name' | 'automatic'> {
    const state = this.getDocumentState();
    const root = documentStateToDocumentRoot(state);
    let wordCount = 0;
    for (const paras of Object.values(state.flows)) {
      wordCount += paras.reduce((sum, p) => sum + getParagraphWordCount(p.id, p.text), 0);
    }
    return { documentId: root.id, documentJson: JSON.stringify(root), pageCount: this.pages.length, wordCount };
  }

  private async recordSavedVersion(): Promise<void> {
    try {
      await this.versionStore.add({ ...this.captureVersion(), name: t('timelineAutoSave'), automatic: true });
    } catch (err) {
      console.warn('[TIMELINE] Could not record a version on save:', err);
    }
  }

  /**
   * Resets active asynchronous operations, timers, and editor state prior to loading a new document session.
   */
  public resetDocumentSession(): void {
    this.importedSourcePath = '';
    this.writingGoal.rebase();
    this.lineQualityBar?.close();
    this.cancelPendingRepaginate();
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    if (this.wordCountTimer) {
      clearTimeout(this.wordCountTimer);
      this.wordCountTimer = null;
    }
    this.endInlinePageEdit(false);
    closeOtzariaContextMenu();
    closeAllContextMenus();
    if (this.findBar) {
      this.toggleFindReplaceBar(false);
    }
    this.inspector?.setMode('zero');
    this.actionHud?.hide();
  }

  /**
   * Closes the active document after confirming unsaved changes, completely unloading document state.
   */
  public closeDocument(options?: { skipConfirm?: boolean }): boolean {
    if (!options?.skipConfirm && !this.confirmDiscardUnsaved()) return false;
    if (this.documentTitle) {
      updateProjectClosedTime(this.documentTitle);
    }
    this.resetDocumentSession();
    this.setFocusMode(false);
    this.hasOpenDocument = false;
    this.documentTitle = '';
    this.currentFilePath = null;
    this.pages = [];
    this.activePageIndex = 0;
    this.activeFlowId = 'gemara';
    this.latestPreflightReport = null;
    this.lastCanvasTarget = null;
    this.documentState = {
      title: '',
      templateType: 'prose',
      flows: { gemara: [], rashi: [], tosafot: [], notes: [] },
      grepRules: [],
      footnoteApparatuses: [],
      multiFlowAnchors: [],
      styles: {},
      isDirty: false
    };
    this.storyEditor?.loadStory([], true);
    this.canvas?.setPages([], 0);
    const defaultFlows = getFlowsForTemplate('prose');
    this.structureBar?.setFlows(defaultFlows);
    this.structureBar?.setPages([], 0);
    this.structureBar?.updateFlowWordCounts({});
    this.inspector?.setFlows(defaultFlows);
    this.inspector?.resetForClosedDocument();
    this.topBar?.setHasOpenDocument(false);
    this.statusBar?.updateStats({ pageLabel: '', wordCount: 0, activeFlow: '', preflightStatus: 'clean' });
    this.workbench?.setAttribute('data-has-document', 'false');
    this.setDirty(false);
    if (typeof document !== 'undefined') {
      document.title = 'TypesetOK';
    }
    this.welcomeModal.setHasOpenDocument(false);
    this.welcomeModal.show();
    // Explicitly release active document state in the Rust backend as well.
    const host = getHostBridge();
    if (host.isDesktop && (host as any).closeDocument) {
      Promise.resolve((host as any).closeDocument()).catch(() => {});
    }
    return true;
  }

  private handleTemplateSelect(templateId: string): void {
    this.resetDocumentSession();
    const isBlank = templateId === 'blank';
    const effectiveTemplate = isBlank ? 'prose' : ((templateId in TEMPLATE_TITLES ? templateId : 'prose') as TemplateType);
    const name = TEMPLATE_TITLES[effectiveTemplate] || BLANK_TEMPLATE_TITLE;
    this.documentTitle = name;
    this.documentState.title = name;
    this.documentState.templateType = effectiveTemplate;
    this.currentFilePath = '';

    this.documentState.flows = getDefaultFlowsForTemplate(effectiveTemplate);

    this.activeFlowId = 'gemara';
    this.storyEditor.loadStory(this.documentState.flows.gemara);
    // The side panel must list the flows of this template, not whatever was loaded before.
    const templateFlows = getFlowsForTemplate(this.documentState.templateType);
    this.structureBar.setFlows(templateFlows);
    this.inspector.setFlows(templateFlows);
    this.inspector.setActiveTemplate(this.documentState.templateType);
    this.syncStatusBarFlow();
    this.activePageIndex = 0;
    this.structureBar.setActivePage(0);
    this.repaginateAndSync(true);

    this.hasOpenDocument = true;
    this.workbench?.setAttribute('data-has-document', 'true');
    this.setDirty(false);
    this.showDocumentTitle(name, false);
    this.topBar?.setHasOpenDocument(true);
    this.setWorkspaceMode(this.currentWorkspaceMode);
    this.welcomeModal.setHasOpenDocument(true);
    this.welcomeModal.hide();
    this.guidedTour?.startIfFirstTime(600);

    this.showToast(tf('toastProjectCreated', { name }));
  }

    private async saveDocumentToFile(filePath: string, options: { silent?: boolean } = {}): Promise<boolean> {
    if (!options.silent) {
      this.statusBar?.setBusy(true, 'שומר מסמך...');
    }
    try {
      const host = getHostBridge();
      if (this.storyEditor && this.activeFlowId) {
        this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
      }
      let targetPath = filePath;
      if (!targetPath.toLowerCase().endsWith('.tok')) {
        targetPath = targetPath.replace(/\.[^/\\.]+$/, '') + '.tok';
      }
      const baseName = targetPath.split(/[\\/]/).pop() || targetPath;
      this.documentState.title = this.documentTitle || baseName.replace(/\.tok$/i, '');
      this.documentState.filePath = targetPath;

      const docRoot = documentStateToDocumentRoot(this.documentState);

      if (host.has('saveDocument')) {
        try {
          const prevSourcePath = this.importedSourcePath || (this.currentFilePath && !/\.tok$/i.test(this.currentFilePath) ? this.currentFilePath : '');
          await host.saveDocument({ document: docRoot, filePath: targetPath, assetsFrom: this.currentFilePath || undefined });
          this.currentFilePath = targetPath;
          this.importedSourcePath = '';
          this.documentTitle = this.documentTitle || baseName.replace(/\.tok$/i, '');
          this.setDirty(false);
          this.showDocumentTitle(this.documentTitle, false);
          if (prevSourcePath && prevSourcePath !== targetPath) {
            removeRecentProject(prevSourcePath);
          }
          const displayTokName = `${this.documentTitle.replace(/\.tok$/i, '').trim() || baseName.replace(/\.tok$/i, '')}.tok`;
          addRecentProject({
            name: displayTokName,
            path: targetPath,
            pages: this.pages.length || 1,
            template: resolveTemplateIndex(this.documentState.templateType),
            templateId: this.documentState.templateType,
            templateName: this.documentState.settings?.customTemplateName,
            author: this.documentState.settings?.author,
            ...buildCoverFieldsFromSettings(this.documentState.settings),
            lastSavedAt: new Date().toISOString()
          });
          void this.captureVolumeInfoForRecent(targetPath);
          this.clearDraftRecovery();
          if (!options.silent) {
            this.showToast(t('toastSaved'));
            void this.recordSavedVersion();
          } else {
            this.statusBar?.setTemporaryStatus(t('autosavedStatus'), 2000);
          }
          return true;
        } catch (err: any) {
          console.error('[TOK] Failed to save document:', err);
          this.recordOperationError('Save document failed', err);
          if (!options.silent) {
            this.showToast(tf('toastSaveError', { error: friendlyErrorText(err) }), true);
          }
          return false;
        }
      } else {
        try {
          if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
            const jsonStr = JSON.stringify(docRoot, null, 2);
            const blob = new Blob([jsonStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = baseName;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
          }
          this.currentFilePath = targetPath;
          this.documentTitle = baseName.replace(/\.tok$/i, '');
          this.setDirty(false);
          this.showDocumentTitle(this.documentTitle, false);
          addRecentProject({
            name: baseName,
            path: targetPath,
            pages: this.pages.length || 1,
            template: resolveTemplateIndex(this.documentState.templateType),
            templateId: this.documentState.templateType,
            templateName: this.documentState.settings?.customTemplateName,
            author: this.documentState.settings?.author,
            ...buildCoverFieldsFromSettings(this.documentState.settings),
            lastSavedAt: new Date().toISOString()
          });
          this.clearDraftRecovery();
          if (!options.silent) {
            this.showToast(t('toastSaved'));
            void this.recordSavedVersion();
          } else {
            this.statusBar?.setTemporaryStatus(t('autosavedStatus'), 2000);
          }
          return true;
        } catch (err: any) {
          console.error('[TOK] Failed to export/save file:', err);
          this.recordOperationError('Export/save file failed', err);
          if (!options.silent) {
            this.showToast(tf('toastSaveError', { error: friendlyErrorText(err) }), true);
          }
          return false;
        }
      }
    } finally {
      if (!options.silent) {
        this.statusBar?.setBusy(false);
      }
    }
  }

  private async loadDocumentRoot(docRoot: Parameters<typeof documentRootToDocumentState>[0], filePath: string, title?: string): Promise<void> {
    this.resetDocumentSession();
    this.statusBar?.setBusy(true, 'טוען מסמך...');
    const baseName = filePath.split(/[\\/]/).pop() || filePath;
    const newState = await documentRootToDocumentStateAsync(docRoot, (done, total) => {
      if (total > 180) {
        this.statusBar?.setBusy(true, `טוען מסמך (${done}/${total})...`);
      }
    });
    this.documentState = newState;
    this.currentFilePath = filePath;
    const displayTitle = title || docRoot.metadata?.title || baseName;
    this.documentTitle = displayTitle;
    this.setDirty(false);
    this.showDocumentTitle(displayTitle, false);

    if (newState.settings) {
      this.inspector.setDocumentSettings({ ...newState.settings, title: displayTitle });
      if (newState.settings.justification) {
        this.inspector.setTypographySettings({ justification: newState.settings.justification });
      }
      this.syncOutlineSettingsToInspector();
      this.canvas?.setMargins({
        marginTopMm: newState.settings.marginTopMm,
        marginBottomMm: newState.settings.marginBottomMm,
        marginInsideMm: newState.settings.marginInsideMm,
        marginOutsideMm: newState.settings.marginOutsideMm
      });
    }
    this.inspector.setGrepRules(newState.grepRules);
    this.inspector.setFootnoteApparatuses(newState.footnoteApparatuses);

    const flowKeys = Object.keys(newState.flows);
    const activeKey = (this.activeFlowId && newState.flows[this.activeFlowId])
      ? this.activeFlowId
      : (flowKeys[0] || 'gemara');
    this.activeFlowId = activeKey;
    this.structureBar.setFlows(getFlowsForTemplate(newState.templateType));
    if (newState.styles && Object.keys(newState.styles).length > 0) {
      this.structureBar.setStyles(Object.values(newState.styles) as StyleToken[]);
    }
    this.inspector.setFlows(getFlowsForTemplate(newState.templateType));
    this.inspector.setActiveTemplate(newState.templateType);
    this.inspector.setMultiFlowContext(newState.flows, newState.multiFlowAnchors || []);
    this.structureBar.setActiveFlow(activeKey);
    this.syncStatusBarFlow();
    const activeStory = newState.flows[activeKey] || [];
    this.storyEditor.loadStory(activeStory);

    this.activePageIndex = 0;
    this.structureBar.setActivePage(0);

    return this.repaginateAndSync(true).then(() => {
      this.hasOpenDocument = true;
      this.workbench?.setAttribute('data-has-document', 'true');
      this.topBar?.setHasOpenDocument(true);
      this.setWorkspaceMode(this.currentWorkspaceMode);
      this.welcomeModal.setHasOpenDocument(true);
      this.welcomeModal.hide();
      this.guidedTour?.startIfFirstTime(600);
      this.canvas.scrollToPage(0);
      addRecentProject({
        name: displayTitle,
        path: filePath,
        pages: this.pages.length || 1,
        template: resolveTemplateIndex(this.documentState.templateType),
        templateId: this.documentState.templateType,
        templateName: this.documentState.settings?.customTemplateName,
        author: this.documentState.settings?.author,
        ...buildCoverFieldsFromSettings(this.documentState.settings),
        lastSavedAt: new Date().toISOString()
      });
      void this.captureVolumeInfoForRecent(filePath);
      this.showToast(tf('toastOpenFile', { path: displayTitle }));
    }).finally(() => {
      this.statusBar?.setBusy(false);
    });
  }

  public openAnyFile(filePath: string): void {
    const ext = filePath.split('.').pop()?.toLowerCase();
    // The "document open" flag is set only once loading succeeds (loadDocumentRoot / applyImportedDocument),
    // otherwise a failed or cancelled open leaves the welcome screen's close button stuck on "return to document".
    this.welcomeModal.hide();
    if (ext === 'docx' || ext === 'md' || ext === 'txt' || ext === 'markdown') {
      this.promptAndImportDocument(filePath);
    } else {
      this.openProjectFile(filePath);
    }
  }

  private openProjectFile(filePath: string): void {
    const isImportFormat = /\.(docx|txt|md|markdown|rtf)$/i.test(filePath);
    if (isImportFormat) {
      this.promptAndImportDocument(filePath);
      return;
    }
    const host = getHostBridge();
    const baseName = filePath.split(/[\\/]/).pop() || filePath;

    if (host.has('openDocument')) {
      // Unload previous document before starting the next load so a slow or failed open never leaves it active.
      if (this.hasOpenDocument) {
        this.closeDocument({ skipConfirm: true });
        this.welcomeModal.hide();
      }
      host.openDocument(filePath)
        .then((docRoot: any) => {
          return this.loadDocumentRoot(docRoot, filePath, docRoot.metadata?.title || baseName);
        })
        .catch(async (err: any) => {
          console.error('[TOK] Failed to open document:', err);
          const rawMsg = err?.message ?? String(err);
          // Attempt automatic USB / external drive-letter recovery before reporting missing/denied.
          const recentEntry = getRecentProjects().find((p) => p.path === filePath);
          if (recentEntry && host.has('resolveRecentDocument') && /does not exist|os error 2|ENOENT|Access denied/i.test(rawMsg)) {
            try {
              const resolved = await host.resolveRecentDocument(
                filePath,
                recentEntry.volumeSerial,
                recentEntry.relativePath
              );
              if (resolved?.resolved && resolved.filePath) {
                updateRecentProjectLocation(filePath, resolved.filePath, recentEntry.volumeSerial, recentEntry.relativePath);
                const docRoot = await host.openDocument(resolved.filePath);
                await this.loadDocumentRoot(docRoot, resolved.filePath, docRoot.metadata?.title || baseName);
                void this.captureVolumeInfoForRecent(resolved.filePath);
                return;
              }
            } catch {
              // Fall through to standard error handling
            }
          }
          if (/does not exist|os error 2|ENOENT/i.test(rawMsg) && recentEntry) {
            this.welcomeModal.showMissingFile(filePath);
            return;
          }
          const isZipError = rawMsg.includes('Zip error') || rawMsg.includes('EOCD');
          const errorMsg = isZipError
            ? (i18n.getLanguage() === 'en'
              ? 'This file is not a valid TypesetOK (.tok) project archive. For Word or Markdown files, use Import Document.'
              : 'הקובץ אינו חבילת פרויקט (.tok) תקינה. אם זהו מסמך Word או Markdown, השתמש ב"ייבוא מסמך".')
            : friendlyErrorText(err);
          this.showToast(tf('toastOpenError', { error: errorMsg }), true);
          this.welcomeModal.show();
        });
      return;
    }

    const effectiveTitle = baseName.replace(/\.tok$/i, '');
    this.documentTitle = effectiveTitle;
    this.setDirty(false);
    this.showDocumentTitle(effectiveTitle, false);
    this.currentFilePath = filePath;
    if (this.pages.length === 0) {
      this.pages = [{
        pageIndex: 0,
        gematriaNumber: 'א׳',
        widthPt: 480,
        heightPt: 678,
        htmlContent: ''
      }];
      this.loadDocumentPages(this.pages);
      this.storyEditor.loadStory([]);
    }
    this.hasOpenDocument = true;
    this.workbench?.setAttribute('data-has-document', 'true');
    this.topBar?.setHasOpenDocument(true);
    this.setWorkspaceMode(this.currentWorkspaceMode);
    addRecentProject({
      name: baseName,
      path: filePath,
      pages: this.pages.length || 1,
      template: resolveTemplateIndex(this.documentState.templateType),
      templateId: this.documentState.templateType,
      templateName: this.documentState.settings?.customTemplateName,
      author: this.documentState.settings?.author,
      ...buildCoverFieldsFromSettings(this.documentState.settings),
      lastSavedAt: new Date().toISOString()
    });
    this.welcomeModal.setHasOpenDocument(true);
    this.welcomeModal.hide();
    this.guidedTour?.startIfFirstTime(600);
    this.showToast(tf('toastOpenFile', { path: baseName }));
  }

  private async captureVolumeInfoForRecent(filePath: string): Promise<void> {
    if (!filePath) return;
    const host = getHostBridge();
    if (!host.has('getPathVolumeInfo')) return;
    try {
      const info = await host.getPathVolumeInfo(filePath);
      if (info && (info.volumeSerial || info.relativePath)) {
        updateRecentProjectLocation(filePath, filePath, info.volumeSerial, info.relativePath);
      }
    } catch {
      // Non-fatal: volume metadata is best-effort for USB relocation recovery.
    }
  }

  public async promptAndImportDocument(explicitPath?: string): Promise<void> {
    const host = getHostBridge();
    let targetPath = explicitPath;

    // A .tok project package is a zip, not an importable text document: open it as a project.
    if (targetPath && /\.tok$/i.test(targetPath)) {
      this.openProjectFile(targetPath);
      return;
    }

    if (!targetPath) {
      if (host.has('showImportDialog')) {
        targetPath = (await host.showImportDialog()) || undefined;
      } else if (host.has('showOpenDialog')) {
        targetPath = (await host.showOpenDialog({
          filters: [
            { name: 'כל המסמכים הנתמכים (*.docx, *.md, *.txt)', extensions: ['docx', 'md', 'txt'] },
            { name: 'Microsoft Word (*.docx)', extensions: ['docx'] },
            { name: 'Markdown (*.md)', extensions: ['md'] },
            { name: 'טקסט פשוט (*.txt)', extensions: ['txt'] }
          ]
        })) || undefined;
      }
    }

    if (!targetPath) {
      if (typeof document !== 'undefined' && !host.isDesktop) {
        this.promptWebFileImport();
      }
      return;
    }

    try {
      let result: ImportResult;
      const isDocxTarget = /\.docx$/i.test(targetPath);
      if (isDocxTarget && host.has('importDocxFile')) {
        const imported = await host.importDocxFile!(targetPath);
        result = documentRootToImportResult(imported.document as DocumentRootJson, imported.report);
        const warnCount = imported.report?.warnings?.filter((w) => w.severity === 'warning').length || 0;
        if (warnCount > 0) {
          console.warn('[TOK] DOCX import warnings:', imported.report.warnings);
          this.showToast(`המסמך יובא עם ${warnCount} הערות המרה (פירוט ביומן).`, false);
        }
      } else if (host.has('readImportFile')) {
        const fileInfo = await host.readImportFile(targetPath);
        if (fileInfo.docxXml) {
          result = parseDocxXml(fileInfo.docxXml, {
            fileName: fileInfo.fileName,
            footnotesXml: fileInfo.footnotesXml,
            endnotesXml: fileInfo.endnotesXml,
            numberingXml: fileInfo.numberingXml,
            stylesXml: fileInfo.stylesXml
          });
        } else if (fileInfo.isBinary) {
          const binStr = atob(fileInfo.dataBase64);
          const len = binStr.length;
          const bytes = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            bytes[i] = binStr.charCodeAt(i);
          }
          result = importDocument(bytes, { fileName: fileInfo.fileName });
        } else {
          result = importDocument(fileInfo.text || '', { fileName: fileInfo.fileName });
        }
      } else {
        throw new Error('IPC reader not available');
      }

      // An imported source file keeps no title of its own, so a title the user chose earlier lives in the
      // recent-projects entry; without this the title is re-derived from the file name and appears changed.
      if (explicitPath && !/\.tok$/i.test(targetPath)) {
        const known = getRecentProjects().find((p) => p.path === targetPath);
        const savedTitle = known?.name?.replace(/\.tok$/i, '').trim();
        if (savedTitle) result.title = savedTitle;
      }

      // Re-opening a known file (recent projects, OS file association) reuses the flow chosen the first
      // time; the picker still appears for a first import and for an explicit "Import document".
      const remembered = explicitPath ? recallImportTemplate(targetPath) : null;
      if (remembered) {
        this.applyImportedDocument(result, targetPath, remembered);
        return;
      }
      this.pendingImportResult = { result, filePath: targetPath };
      this.importTemplateModal.show(result);
    } catch (err: any) {
      console.error('[TOK] Import error:', err);
      this.showToast(tf('toastImportError', { error: friendlyErrorText(err) }), true);
      if (!this.hasOpenDocument) this.welcomeModal.show();
    }
  }

  private promptWebFileImport(): void {
    if (typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.docx,.md,.txt';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const isDocx = file.name.endsWith('.docx');
      const reader = new FileReader();
      reader.onload = () => {
        try {
          let content: string | Uint8Array;
          if (isDocx) {
            content = new Uint8Array(reader.result as ArrayBuffer);
          } else {
            content = reader.result as string;
          }
          const result = importDocument(content, { fileName: file.name });
          this.pendingImportResult = { result, filePath: file.name };
          this.importTemplateModal.show(result);
        } catch (e: any) {
          this.showToast(tf('toastImportError', { error: friendlyErrorText(e) }), true);
        }
      };
      if (isDocx) {
        reader.readAsArrayBuffer(file);
      } else {
        reader.readAsText(file);
      }
    });
    document.body.appendChild(input);
    input.click();
    setTimeout(() => input.remove(), 1000);
  }

  public applyImportedDocument(
    result: ImportResult,
    filePath?: string,
    templateType: TemplateType = 'prose',
    options: { settings?: DocumentSettings; quiet?: boolean } = {}
  ): void {
    this.resetDocumentSession();
    this.documentTitle = result.title;
    this.importedSourcePath = filePath && !/\.tok$/i.test(filePath) ? filePath : '';
    this.currentFilePath = filePath || '';
    this.hasOpenDocument = true;
    this.workbench?.setAttribute('data-has-document', 'true');
    this.topBar?.setHasOpenDocument(true);
    this.setWorkspaceMode(this.currentWorkspaceMode);
    this.showDocumentTitle(this.documentTitle, true);
    this.setDirty(true);
    this.welcomeModal.setHasOpenDocument(true);
    this.welcomeModal.hide();
    this.guidedTour?.startIfFirstTime(600);

    this.documentState = importResultToDocumentState(result, templateType, options.settings ? { settings: options.settings } : undefined);
    const effectiveSettings = options.settings ?? this.documentState.settings;
    if (effectiveSettings) {
      this.inspector.setDocumentSettings(effectiveSettings);
      this.canvas?.setMargins({
        marginTopMm: effectiveSettings.marginTopMm,
        marginBottomMm: effectiveSettings.marginBottomMm,
        marginInsideMm: effectiveSettings.marginInsideMm,
        marginOutsideMm: effectiveSettings.marginOutsideMm
      });
    }
    this.activeFlowId = 'gemara';
    this.storyEditor.loadStory(this.documentState.flows.gemara);
    const activeTemplate = this.documentState.templateType;
    this.structureBar.setFlows(getFlowsForTemplate(activeTemplate));
    this.inspector.setFlows(getFlowsForTemplate(activeTemplate));
    this.inspector.setActiveTemplate(activeTemplate);
    this.inspector.setMultiFlowContext(this.documentState.flows, this.documentState.multiFlowAnchors || []);
    this.syncStatusBarFlow();
    this.inspector.setGrepRules(this.documentState.grepRules);
    this.inspector.setFootnoteApparatuses(this.documentState.footnoteApparatuses);
    this.activePageIndex = 0;
    this.structureBar.setActivePage(0);
    this.repaginateAndSync(true);

    // Only register real .tok files in Recent Projects here; imported source files (.docx/.md/.txt)
    // are added once saved as .tok so Recent Projects never shows duplicate source + .tok entries.
    if (!filePath || /\.tok$/i.test(filePath)) {
      addRecentProject({
        name: (this.documentTitle || 'imported') + '.tok',
        path: filePath,
        pages: this.pages.length || 1,
        template: resolveTemplateIndex(activeTemplate),
        templateId: activeTemplate,
        templateName: this.documentState.settings?.customTemplateName,
        author: this.documentState.settings?.author,
        ...buildCoverFieldsFromSettings(this.documentState.settings),
        lastSavedAt: new Date().toISOString()
      });
      if (filePath) void this.captureVolumeInfoForRecent(filePath);
    }

    if (!options.quiet) {
      const batchMeta = result as BatchImportResult;
      if (typeof batchMeta.importedFileCount === 'number' && batchMeta.importedFileCount > 1) {
        const skipped = batchMeta.skippedCount || 0;
        if (skipped > 0) {
          this.showToast(
            tf('toastBatchImportPartial', {
              files: batchMeta.importedFileCount,
              paragraphs: result.paragraphs.length,
              skipped
            }),
            true
          );
        } else {
          this.showToast(
            tf('toastBatchImportSuccess', {
              files: batchMeta.importedFileCount,
              paragraphs: result.paragraphs.length
            })
          );
        }
      } else {
        this.showToast(tf('toastImportSuccess', { title: result.title, count: result.paragraphs.length }));
      }
    }
    this.checkMissingFontsAfterImport(result.referencedFonts);
  }

  public promptBatchImport(initialFiles?: BatchQueuedFile[]): void {
    this.batchImportModal.show({
      initialFiles,
      hasOpenDocument: this.hasOpenDocument
    });
  }

  private async executeBatchImport(options: BatchImportLaunchOptions): Promise<void> {
    const queued = options.files;
    const total = queued.length;
    const inputs: (BatchFileInput | null)[] = new Array(total).fill(null);
    let readDone = 0;
    let readErrors = 0;

    const CONCURRENCY = 8;
    let cursor = 0;

    const readOne = async (idx: number): Promise<void> => {
      const item = queued[idx];
      try {
        inputs[idx] = await readQueuedImportFile(item);
      } catch (err: any) {
        if (!options.continueOnError) throw err;
        readErrors++;
        console.warn(`[TOK] Batch read skipped ${item.fileName}:`, err);
      } finally {
        readDone++;
        if (readDone % 4 === 0 || readDone === total) {
          this.batchImportModal.setProgress(
            readDone,
            total * 2,
            tf('batchReadingProgress', { processed: readDone, total })
          );
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, async () => {
      while (cursor < total) {
        const nextIdx = cursor++;
        await readOne(nextIdx);
      }
    });
    await Promise.all(workers);

    const validInputs = inputs.filter((x): x is BatchFileInput => x !== null);
    if (validInputs.length === 0) {
      throw new Error('לא ניתן לקרוא אף אחד מהקבצים שנבחרו');
    }

    const result = await importBatchDocumentsAsync(validInputs, {
      mode: options.mode,
      insertFileHeading: options.insertFileHeading,
      continueOnError: options.continueOnError,
      chunkSize: 10,
      onProgress: (p) => {
        this.batchImportModal.setProgress(
          total + p.processed,
          total * 2,
          tf('batchImportingProgress', {
            processed: p.processed,
            total: p.total,
            name: p.currentFileName
          })
        );
      }
    });

    if (readErrors > 0) {
      result.skippedCount = (result.skippedCount || 0) + readErrors;
    }

    if (options.target === 'append' && this.hasOpenDocument) {
      this.appendBatchResultToCurrentDocument(result);
      return;
    }

    this.pendingImportResult = { result, filePath: undefined };
    this.importTemplateModal.show(result);
  }

  private appendBatchResultToCurrentDocument(result: BatchImportResult): void {
    const targetFlow = this.activeFlowId || 'gemara';
    const existing = this.documentState.flows[targetFlow] || [];
    this.documentState.flows[targetFlow] = [...existing, ...result.paragraphs];
    if (result.footnotes && result.footnotes.length > 0) {
      const existingNotes = this.documentState.flows.notes || [];
      this.documentState.flows.notes = [...existingNotes, ...result.footnotes];
    }
    if (result.multiFlowAnchors && result.multiFlowAnchors.length > 0) {
      this.documentState.multiFlowAnchors = [
        ...(this.documentState.multiFlowAnchors || []),
        ...result.multiFlowAnchors
      ];
    }
    this.storyEditor.loadStory(this.documentState.flows[targetFlow]);
    this.setDirty(true);
    this.repaginateAndSync(true);
    const skipped = result.skippedCount || 0;
    if (skipped > 0) {
      this.showToast(
        tf('toastBatchImportPartial', {
          files: result.importedFileCount,
          paragraphs: result.paragraphs.length,
          skipped
        }),
        true
      );
    } else {
      this.showToast(
        tf('toastBatchImportSuccess', {
          files: result.importedFileCount,
          paragraphs: result.paragraphs.length
        })
      );
    }
    this.checkMissingFontsAfterImport(result.referencedFonts);
  }

  /**
   * Opens the template chooser dialog for the currently active document,
   * allowing the user to seamlessly switch between book layouts (prose, talmud, notes, etc.)
   * without losing any content.
   */
    /**
   * Opens the template chooser dialog for a new document, allowing the user
   * to pick their desired layout (defaulting to prose) before starting to typeset.
   */
  public promptNewDocumentTemplate(): void {
    const mockResult: ImportResult = {
      title: 'ספר חדש',
      paragraphs: [],
      paragraphCount: 0,
      wordCount: 0,
      format: 'txt',
      detectedDirection: i18n.getDirection(),
      detectedLanguage: 'he'
    };
    this.isCreatingNewDocument = true;
    this.importTemplateModal.show(mockResult, { isNewDocument: true });
  }

  public promptChangeDocumentTemplate(): void {
    if (!this.hasOpenDocument) {
      this.welcomeModal.show();
      return;
    }
    this.isChangingActiveDocumentTemplate = true;
    const currentStory = this.storyEditor?.getStory() || [];
    const totalParas = Object.values(this.documentState.flows).reduce((acc, f) => acc + (f?.length || 0), 0);
    const mockResult: ImportResult = {
      title: this.documentTitle || 'מסמך פעיל',
      paragraphs: currentStory,
      paragraphCount: totalParas || currentStory.length || 1,
      wordCount: 0,
      format: 'txt',
      detectedDirection: i18n.getDirection(),
      detectedLanguage: 'he'
    };
    this.importTemplateModal.show(mockResult);
  }

  /**
   * Applies a new template layout to the active document while preserving all existing texts.
   */
  public changeDocumentTemplate(
    newTemplate: TemplateType,
    options?: { silent?: boolean; skipRepaginate?: boolean }
  ): void {
    if (!this.documentState) return;
    this.documentState.templateType = newTemplate;
    // Ensure all standard flows for the new template exist in documentState
    const templateFlows = getFlowsForTemplate(newTemplate);
    for (const f of templateFlows) {
      if (!this.documentState.flows[f.id]) {
        this.documentState.flows[f.id] = [];
      }
    }
    // Apply default commentary fonts when switching to Gemara/Mikraot if missing or inherited from plain prose
    if (newTemplate === 'gemara' || newTemplate === 'mikraot') {
      const styles = this.documentState.styles ?? (this.documentState.styles = {});
      const ensureCommStyle = (id: string, name: string, fontSizePt: number, lineHeightPt: number) => {
        const cur = styles[id];
        if (!cur || !cur.fontFamily || cur.fontFamily === 'Frank Ruhl Libre') {
          styles[id] = {
            ...(cur || { id, name }),
            id,
            name: cur?.name || name,
            fontFamily: 'Noto Rashi Hebrew',
            fontSizePt: cur?.fontSizePt ?? fontSizePt,
            lineHeightPt: cur?.lineHeightPt ?? lineHeightPt
          };
        }
      };
      if (newTemplate === 'gemara') {
        ensureCommStyle('rashi', 'רש״י', 10.5, 14.5);
        ensureCommStyle('tosafot', 'תוספות', 10.0, 14.0);
      } else {
        ensureCommStyle('rashi', 'רש״י', 10.0, 13.5);
        ensureCommStyle('ramban', 'רמב״ן', 10.0, 13.5);
      }
    }
    // Update structure bar and ensure active flow is valid
    this.structureBar.setFlows(templateFlows);
    this.inspector.setFlows(templateFlows);
    this.inspector.setActiveTemplate(newTemplate);
    if (!this.activeFlowId || !templateFlows.some((f) => f.id === this.activeFlowId)) {
      this.activeFlowId = templateFlows[0]?.id || 'gemara';
    }
    const targetFlow = this.activeFlowId;
    this.structureBar.setActiveFlow(targetFlow);
    this.syncStatusBarFlow();
    this.storyEditor.loadStory(this.documentState.flows[targetFlow] || []);

    // If there is an associated import path, remember the new choice
    if (this.currentFilePath) {
      rememberImportTemplate(this.currentFilePath, newTemplate);
    }

    this.setDirty(true);
    if (!options?.skipRepaginate) {
      this.repaginateAndSync(true);
    }

    if (!options?.silent) {
      const templateNames: Record<string, string> = {
        gemara: t('templateGemara'),
        prose: t('templateProse'),
        notes: t('templateNotes'),
        mikraot: t('templateMikraot'),
        bulletin: t('templateBulletin'),
        blank: t('templateBlank')
      };
      const name = templateNames[newTemplate] || newTemplate;
      this.showToast(tf('toastTemplateSwitched', { name }));
    }
  }

  private currentWorkspaceMode: WorkspaceMode = 'typesetting';
  private previewRestoreTemplate: TemplateType | null = null;

  private applyGuidedModeVisibility(mode: 'steps' | 'settings'): void {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.guidedMode = mode;
    }
    this.structureBar.element.style.display = '';
    this.inspector.element.style.display = '';
    this.syncResponsiveChrome();
  }

  public setWorkspaceMode(mode: WorkspaceMode): void {
    this.currentWorkspaceMode = mode;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.workspaceMode = mode;
    }
    this.topBar?.setWorkspaceMode(mode);
    this.structureBar.element.style.display = '';
    if (mode === 'writing') {
      this.inspector.element.style.display = 'none';
      this.setViewMode('story');
      this.topBar?.setViewMode('story');
    } else {
      this.inspector.element.style.display = '';
      const nextView: ViewMode = this.currentViewMode === 'split' ? 'split' : 'canvas';
      this.setViewMode(nextView);
      this.topBar?.setViewMode(nextView);
    }
  }

  public setViewMode(mode: ViewMode): void {
    if (this.focusModeActive && mode !== 'story') {
      this.viewBeforeFocus = mode;
      this.setFocusMode(false);
      return;
    }
    const wasSplit = this.currentViewMode === 'split';
    this.currentViewMode = mode;
    const syncedWorkspace: WorkspaceMode =
      mode === 'story' ? 'writing' : 'typesetting';
    this.currentWorkspaceMode = syncedWorkspace;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.workspaceMode = syncedWorkspace;
    }
    this.topBar?.setViewMode(mode);
    this.topBar?.setWorkspaceMode(syncedWorkspace);
    this.structureBar.element.style.display = 'flex';
    this.inspector.element.style.display = mode === 'story' ? 'none' : '';
    this.workbench.classList.toggle('tok-split', mode === 'split');
    this.canvas.element.style.display = mode === 'story' ? 'none' : 'flex';
    this.storyContainer.style.display = mode === 'canvas' ? 'none' : 'flex';
    this.splitDivider.style.display = mode === 'split' ? 'flex' : 'none';
    // Story view fills the space; split starts at half and can be dragged.
    this.storyContainer.style.flex = mode === 'split' ? '1 1 0' : '1';

    // Split view needs the room: fold the side panel away, and bring it back after.
    if (mode === 'split' && !wasSplit) {
      this.panelOpenBeforeSplit = this.structureBar.isPanelOpen();
      this.structureBar.setPanelOpen(false);
    } else if (mode !== 'split' && wasSplit && this.panelOpenBeforeSplit !== null) {
      this.structureBar.setPanelOpen(this.panelOpenBeforeSplit);
      this.panelOpenBeforeSplit = null;
    }
    this.syncResponsiveChrome();
    if (mode !== 'canvas') this.updateStoryToolbar();
    if (mode === 'split' || mode === 'canvas') {
      requestAnimationFrame(() => {
        this.canvas.fitToWindow();
        this.canvas.centerActivePage(false);
      });
    }
  }

  public getViewMode(): ViewMode {
    return this.currentViewMode;
  }

  private addNewPage(): void {
    const activeKey = this.activeFlowId || 'gemara';
    const flowParas = this.documentState.flows[activeKey] || [];
    flowParas.push({
      id: `p-${Date.now()}`,
      text: '',
      styleId: activeKey === 'gemara' ? 'style-gemara-main' : 'style-rashi-body',
      pageBreakBefore: true,
      isBlankPage: true
    });
    this.documentState.flows[activeKey] = flowParas;
    if (this.storyEditor) {
      this.storyEditor.loadStory(flowParas);
    }
    this.setDirty(true);
    this.repaginateAndSync(false).then(() => {
      const newIdx = Math.max(0, this.pages.length - 1);
      this.canvas.scrollToPage(newIdx);
      this.updatePageStats(newIdx);
      const isGemara = this.documentState.templateType === 'gemara'
        || this.documentState.settings?.pageNumbering?.method === 'gemara-daf-amud';
      const newGematria = this.pages[newIdx]?.gematriaNumber
        || (isGemara ? formatGemaraDafAmud(newIdx) : toHebrewGematria(newIdx + 1));
      this.showToast(tf('toastPageAdded', { page: newGematria, index: newIdx + 1 }));
    });
  }

  private getActiveFlowForPageOps(): { flowId: string; paras: StoryParagraph[]; defaultStyleId: string } {
    if (this.storyEditor && this.activeFlowId) {
      this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
    }
    const flowId = this.activeFlowId || 'gemara';
    const paras = this.documentState.flows[flowId] || [];
    const defaultStyleId = flowId === 'gemara' ? 'style-gemara-main' : 'style-rashi-body';
    return { flowId, paras, defaultStyleId };
  }

  private applyPageOpResult(flowId: string, updated: StoryParagraph[], focusPageIndex: number, allowShrink = false): Promise<void> {
    this.documentState.flows[flowId] = updated;
    if (this.storyEditor) {
      this.storyEditor.loadStory(updated);
    }
    if (allowShrink && this.pages.length > 1) {
      this.pages = this.pages.slice(0, this.pages.length - 1);
    }
    this.setDirty(true);
    return this.repaginateAndSync(false).then(() => {
      const targetIdx = Math.min(Math.max(0, focusPageIndex), Math.max(0, this.pages.length - 1));
      this.canvas.scrollToPage(targetIdx);
      this.updatePageStats(targetIdx);
    });
  }

  private insertBlankPageAt(pageIndex: number, position: 'before' | 'after'): void {
    const { flowId, paras, defaultStyleId } = this.getActiveFlowForPageOps();
    const pagesHtml = this.pages.map((p) => p.htmlContent);
    const range = resolvePageParagraphRange(paras, pageIndex, pagesHtml) ?? {
      start: position === 'before' ? 0 : paras.length,
      end: position === 'before' ? 0 : paras.length,
      isBlank: true,
    };
    const newId = `p-blank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { paragraphs: updated } = insertBlankPageParagraphs(paras, range, position, defaultStyleId, newId);
    const targetIdx = position === 'before' ? pageIndex : pageIndex + 1;
    void this.applyPageOpResult(flowId, updated, targetIdx).then(() => {
      const clampedIdx = Math.min(Math.max(0, targetIdx), Math.max(0, this.pages.length - 1));
      const isGemara = this.documentState.templateType === 'gemara'
        || this.documentState.settings?.pageNumbering?.method === 'gemara-daf-amud';
      const label = this.pages[clampedIdx]?.gematriaNumber
        || (isGemara ? formatGemaraDafAmud(clampedIdx) : toHebrewGematria(clampedIdx + 1));
      this.showToast(tf('toastPageInsertedBlank', { page: label }));
    });
  }

  private duplicatePage(pageIndex: number): void {
    const { flowId, paras, defaultStyleId } = this.getActiveFlowForPageOps();
    const pagesHtml = this.pages.map((p) => p.htmlContent);
    const range = resolvePageParagraphRange(paras, pageIndex, pagesHtml);
    if (!range) {
      this.addNewPage();
      return;
    }
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const { paragraphs: updated } = duplicatePageParagraphs(
      paras,
      range,
      (suffix) => `p-dup-${stamp}-${suffix}`,
      defaultStyleId
    );
    void this.applyPageOpResult(flowId, updated, pageIndex + 1).then(() => {
      this.showToast(t('toastPageDuplicated'));
    });
  }

  private movePage(pageIndex: number, direction: 'up' | 'down'): void {
    const neighborIndex = direction === 'up' ? pageIndex - 1 : pageIndex + 1;
    if (neighborIndex < 0 || neighborIndex >= this.pages.length) return;
    const { flowId, paras } = this.getActiveFlowForPageOps();
    const pagesHtml = this.pages.map((p) => p.htmlContent);
    const firstIdx = Math.min(pageIndex, neighborIndex);
    const secondIdx = Math.max(pageIndex, neighborIndex);
    const firstRange = resolvePageParagraphRange(paras, firstIdx, pagesHtml);
    const secondRange = resolvePageParagraphRange(paras, secondIdx, pagesHtml);
    if (!firstRange || !secondRange) return;
    const updated = swapAdjacentPageRanges(paras, firstRange, secondRange);
    if (!updated) return;
    void this.applyPageOpResult(flowId, updated, neighborIndex).then(() => {
      this.showToast(t('toastPageMoved'));
    });
  }

  private deletePage(pageIndex: number): void {
    if (this.pages.length <= 1) {
      this.showToast(t('toastPageDeleteLastError'), true);
      return;
    }
    const { flowId, paras, defaultStyleId } = this.getActiveFlowForPageOps();
    const pagesHtml = this.pages.map((p) => p.htmlContent);
    const range = resolvePageParagraphRange(paras, pageIndex, pagesHtml);
    if (!range) return;
    const updated = deletePageParagraphs(
      paras,
      range,
      `p-${Date.now()}`,
      defaultStyleId
    );
    const nextIdx = Math.min(pageIndex, Math.max(0, this.pages.length - 2));
    void this.applyPageOpResult(flowId, updated, nextIdx, true).then(() => {
      this.showToast(t('toastPageDeleted'));
    });
  }

  private updatePageStats(idx: number): void {
    const maxIdx = Math.max(0, this.pages.length - 1);
    const validIdx = Math.min(Math.max(0, idx), maxIdx);
    this.activePageIndex = validIdx;
    const p = this.pages[validIdx];
    const isGemara = this.documentState.templateType === 'gemara'
      || this.documentState.settings?.pageNumbering?.method === 'gemara-daf-amud';
    const pn = this.documentState.settings?.pageNumbering;
    const gematria = p?.gematriaNumber
      || (pn?.enabled ? formatPageNumber(validIdx, pn) : '')
      || (isGemara ? formatGemaraDafAmud(validIdx) : toHebrewGematria(validIdx + 1));
    this.statusBar.updateStats({
      pageLabel: tf('appPageStatus', { page: gematria, index: validIdx + 1, total: this.pages.length })
    });
    this.topBar.setPageLabel(isGemara ? formatGemaraDafAmud(validIdx) : tf('structurePageLabel', { g: gematria }));
    this.structureBar.setActivePage(validIdx);
  }

  /**
   * Single entry point for app-level actions: top bar, command palette, the
   * native menu (via IPC) and `tok-action` DOM events all route through here.
   */
  public handleSystemAction(action: string, data?: unknown): Promise<any> | void {
    switch (action) {
      case 'quit-app':
      case 'exit':
        this.requestCloseOrExit('quit');
        break;
      case 'close-window':
        this.requestCloseOrExit('close');
        break;
      case 'close-document':
        this.closeDocument();
        break;
      case 'new-document':
        if (!this.confirmDiscardUnsaved()) return;
        if (this.documentTitle) {
          updateProjectClosedTime(this.documentTitle);
        }
        this.openNewBookWizard();
        break;
      case 'open-projects':
      case 'open-welcome':
        if (this.hasOpenDocument) {
          this.closeDocument();
        } else {
          if (this.documentTitle) {
            updateProjectClosedTime(this.documentTitle);
          }
          this.welcomeModal.show();
        }
        break;
      case 'open-settings':
        this.settingsModal.show();
        break;
      case 'open-about':
        this.aboutModal.show();
        break;
      case 'open-whats-new':
        this.openWhatsNew();
        break;
      case 'open-file-at-path':
        if (typeof data === 'string' && data) {
          if (!this.confirmDiscardUnsaved()) return;
          this.openAnyFile(data);
        }
        break;
      case 'open-document': {
        if (!this.confirmDiscardUnsaved()) return;
        const host = getHostBridge();
        if (typeof data === 'string' && data) {
          this.openAnyFile(data);
        } else if (host.has('showOpenDialog')) {
          host.showOpenDialog({ filters: [{ name: 'TypesetOK Document', extensions: ['tok', 'json'] }] })
            .then((filePath: string | null) => {
              if (filePath) this.openProjectFile(filePath);
            });
        } else if (typeof document !== 'undefined') {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.tok,.json';
          input.style.display = 'none';
          input.addEventListener('change', () => {
            const file = input.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
              try {
                const text = reader.result as string;
                const docRoot = JSON.parse(text);
                this.loadDocumentRoot(docRoot, file.name, file.name.replace(/\.(tok|json)$/i, ''));
              } catch (e: any) {
                this.showToast(tf('toastOpenError', { error: friendlyErrorText(e, 'errCorruptOrInvalidFile') }), true);
              }
            };
            reader.readAsText(file);
            input.remove();
          });
          document.body.appendChild(input);
          input.click();
        } else {
          this.showToast(tf('toastOpenFile', { path: '' }));
        }
        break;
      }
      case 'import-document': {
        if (!this.confirmDiscardUnsaved()) return;
        this.promptAndImportDocument(typeof data === 'string' ? data : undefined);
        break;
      }
      case 'batch-import': {
        this.promptBatchImport();
        break;
      }
      case 'save-document': {
        if (this.currentFilePath && this.currentFilePath.toLowerCase().endsWith('.tok')) {
          return this.saveDocumentToFile(this.currentFilePath);
        } else {
          const host = getHostBridge();
          if (host.has('getProjectsDir')) {
            return Promise.resolve(host.getProjectsDir()).then((projectsDir: string) => {
              if (projectsDir) {
                const safeName = (this.documentTitle || 'document').replace(/[<>:"/\\|?*]/g, '_').trim() || 'document';
                const sep = projectsDir.includes('/') ? '/' : '\\';
                const targetPath = `${projectsDir}${projectsDir.endsWith(sep) ? '' : sep}${safeName}.tok`;
                return this.saveDocumentToFile(targetPath);
              } else {
                return this.handleSystemAction('save-as');
              }
            }).catch(() => this.handleSystemAction('save-as'));
          } else {
            return this.handleSystemAction('save-as');
          }
        }
        break;
      }
      case 'save-as': {
        const host = getHostBridge();
        const defaultName = (this.documentTitle || 'document').replace(/\.tok$/i, '') + '.tok';
        if (host.has('showSaveDialog')) {
          return host.showSaveDialog({
            defaultPath: defaultName,
            filters: [{ name: 'TypesetOK Document', extensions: ['tok', 'json'] }]
          }).then((filePath: string | null) => {
            if (filePath) {
              return this.saveDocumentToFile(filePath);
            }
          }).catch((err: any) => {
            console.error('[TOK] Save dialog error:', err);
            this.recordOperationError('Save dialog failed', err);
            this.showToast(tf('toastSaveError', { error: friendlyErrorText(err) }), true);
          });
        } else {
          return this.saveDocumentToFile(defaultName);
        }
        break;
      }
      case 'print-document': {
        if (!this.hasOpenDocument) {
          this.showToast(i18n.getLanguage() === 'en' ? 'Open a document first to print.' : 'פתח מסמך לפני הדפסה.', true);
          break;
        }
        const host = getHostBridge();
        if (host.has('printDocument')) {
          const docRoot = documentStateToDocumentRoot(this.documentState);
          this.showToast(i18n.getLanguage() === 'en' ? 'Preparing print...' : 'מכין מסמך להדפסה...');
          host.printDocument({
            document: docRoot,
            assetsFrom: this.currentFilePath || undefined,
            options: { format: 'pdf' },
          }).then((res) => {
            if (res.mode === 'viewer_fallback') {
              this.showToast(i18n.getLanguage() === 'en' ? 'Opened PDF viewer for printing' : 'הקובץ נפתח במציג PDF להדפסה');
            } else {
              this.showToast(i18n.getLanguage() === 'en' ? 'Sent to system printer' : 'נשלח להדפסה במערכת');
            }
          }).catch((err: any) => {
            this.showToast(`${i18n.getLanguage() === 'en' ? 'Print failed' : 'ההדפסה נכשלה'}: ${friendlyErrorText(err)}`, true);
          });
        } else {
          window.print();
        }
        break;
      }
      case 'export-pdf':
        this.openExportDialog();
        break;
      case 'rename-document':
        this.topBar?.startRenaming();
        break;
      case 'open-text-cleanup':
      case 'text-cleanup':
        this.openTextCleanupWizard();
        break;
      case 'open-nakdan':
      case 'nakdan':
        this.openNakdanModal();
        break;
      case 'open-nikud-transfer':
      case 'nikud-transfer':
        this.openNikudTransferModal();
        break;
      case 'open-translate':
      case 'translate':
        this.openTranslateModal();
        break;
      case 'open-ai-assistant':
      case 'ai-assistant':
        this.openAiAssistantModal();
        break;
      case 'open-toc':
      case 'toc':
        this.tocModal.show();
        break;
      case 'open-torah-index':
      case 'torah-index':
        this.torahIndexModal.show();
        break;
      case 'open-otzaria-verify':
      case 'otzaria-verify':
        this.otzariaVerifyModal.show();
        break;
      case 'open-master-pages':
      case 'master-pages':
        this.masterPagesModal.show();
        break;
      case 'open-image-properties':
      case 'image-properties':
        this.imagePropertiesModal.show();
        break;
      case 'open-table-editor':
      case 'table-editor':
        this.tableEditorModal.show();
        break;
      case 'open-character-styles':
      case 'character-styles':
        this.characterStyleEditorModal.show();
        break;
      case 'toggle-focus-mode':
        this.setFocusMode(!this.focusModeActive);
        break;
      case 'toggle-line-quality':
        if (!this.hasOpenDocument) break;
        if (this.currentViewMode === 'story') this.setViewMode('canvas');
        this.lineQualityBar.toggle();
        break;
      case 'open-book-flip':
        if (this.hasOpenDocument) this.openBookFlip();
        break;
      case 'open-print-sheets':
        if (this.hasOpenDocument) this.openPrintSheets();
        break;
      case 'open-version-timeline':
        if (this.hasOpenDocument) this.openVersionTimeline();
        break;
      case 'open-book-mockup':
        if (this.hasOpenDocument) this.openBookMockup();
        break;
      case 'open-book-optimizer':
        if (this.hasOpenDocument) this.openBookOptimizer();
        break;
      case 'open-proof-review':
        if (this.hasOpenDocument) this.openProofReview();
        break;
      case 'open-cover-wizard':
        if (this.hasOpenDocument) this.openCoverWizard();
        break;
      case 'open-visual-diff':
      case 'visual-diff':
        this.visualDiffModal.show();
        break;
      case 'open-offline-ocr':
      case 'offline-ocr':
        this.ocrImportModal.show();
        break;
      case 'open-community-store':
      case 'community-store':
        this.communityStoreModal.show();
        break;
      case 'export-epub3': {
        void (async () => {
          const host = getHostBridge();
          if (!host?.exportEpub3 || !host?.showSaveDialog) {
            this.showToast('ייצוא EPUB3 זמין במצב שולחן עבודה', true);
            return;
          }
          const savePath = await host.showSaveDialog({
            defaultPath: `${this.documentTitle || 'book'}.epub`,
            filters: [{ name: 'EPUB3 Ebook', extensions: ['epub'] }],
          });
          if (!savePath) return;
          try {
            const docJson = documentStateToDocumentRoot(this.documentState);
            const res = await host.exportEpub3(docJson, savePath, {
              title: this.documentTitle,
              preserveNikud: true,
              clickableFootnotes: true,
            });
            this.showToast(
              `יוצא EPUB3 בהצלחה (${res.chaptersCount} מדורים, ${res.footnotesCount} הערות לחיצות)`
            );
          } catch (err) {
            this.showToast(tf('toastEpubExportError', { error: friendlyErrorText(err) }), true);
          }
        })();
        break;
      }
      case 'normalize-hebrew': {
        const activeKey = this.activeFlowId || 'gemara';
        if (this.storyEditor && this.activeFlowId) {
          this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
        }
        const flowParas = this.documentState.flows[activeKey] || [];
        let modified = false;
        for (const p of flowParas) {
          const norm = normalizeQuotes(normalizeHebrew(p.text));
          if (norm !== p.text) {
            p.text = norm;
            modified = true;
          }
        }
        if (modified) {
          if (this.storyEditor) {
            this.storyEditor.loadStory(flowParas);
          }
          this.setDirty(true);
          this.scheduleWordCountUpdate();
          this.scheduleRepaginate();
        }
        this.showToast(t('toastNormalized'));
        break;
      }
      case 'shield-divine-names': {
        const activeKey = this.activeFlowId || 'gemara';
        if (this.storyEditor && this.activeFlowId) {
          this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
        }
        const flowParas = this.documentState.flows[activeKey] || [];
        let modified = false;
        for (const p of flowParas) {
          let nextText = p.text.replace(/יהוה/g, 'ה׳');
          const matches = findHolyNames(nextText);
          if (matches.length > 0) {
            let offset = 0;
            for (const m of matches) {
              const start = m.offset + offset;
              const end = start + m.len;
              const before = nextText.slice(0, start);
              const inside = nextText.slice(start, end);
              const after = nextText.slice(end);
              if (!inside.includes('\u2060')) {
                nextText = `${before}\u2060${inside}\u2060${after}`;
                offset += 2;
              }
            }
          }
          if (nextText !== p.text) {
            p.text = nextText;
            modified = true;
          }
        }
        if (modified) {
          if (this.storyEditor) {
            this.storyEditor.loadStory(flowParas);
          }
          this.setDirty(true);
          this.scheduleWordCountUpdate();
          this.scheduleRepaginate();
        }
        this.showToast(t('toastShieldOn'));
        break;
      }
      case 'recalculate-gematria': {
        for (let idx = 0; idx < this.pages.length; idx++) {
          this.pages[idx].gematriaNumber = toHebrewGematria(idx + 1);
        }
        this.canvas.setPages(this.pages, this.activePageIndex);
        this.refreshThumbnails();
        this.updatePageStats(this.activePageIndex);
        this.setDirty(true);
        this.showToast(t('toastGematriaSynced'));
        break;
      }
      case 'apply-justification': {
        const activeKey = this.activeFlowId || 'gemara';
        if (this.storyEditor && this.activeFlowId) {
          this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
        }
        const flowParas = this.documentState.flows[activeKey] || [];
        for (const p of flowParas) {
          p.patch = { ...(p.patch || {}), alignment: 'Justified' };
        }
        if (this.storyEditor) {
          this.storyEditor.loadStory(flowParas);
        }
        this.setDirty(true);
        this.scheduleRepaginate();
        this.updateFormattingToolbarState();
        this.showToast(t('toastJustified'));
        break;
      }
      default:
        console.log('[TOK] Action:', action);
    }
  }

  public showToast(msg: string, isError = false): void {
    // One toast at a time; a new message replaces the previous one.
    document.querySelectorAll('.tok-toast').forEach((n) => n.remove());
    const toast = el('div', isError ? 'tok-toast tok-toast-error' : 'tok-toast', { role: isError ? 'alert' : 'status' });
    toast.dir = i18n.getDirection();
    toast.appendChild(icon(isError ? 'warning' : 'check', 15));
    // Messages can carry file paths, CLI stderr or plugin text: never parse them as HTML.
    toast.appendChild(el('span', undefined, undefined, msg));
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.classList.add('tok-toast-out');
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }

  /** Shows the document title in the top bar and in the inspector header, so both always agree. */
  private showDocumentTitle(title: string, isDirty: boolean): void {
    this.topBar.setDocumentTitle(title, isDirty);
    this.inspector?.setDocumentSettings({ title });
  }

  public async renameDocument(newTitle: string): Promise<void> {
    const trimmed = newTitle.trim().replace(/\.tok$/i, '').trim();
    if (!trimmed || trimmed === this.documentTitle) return;
    const oldTitle = this.documentTitle;
    const oldPath = this.currentFilePath;
    this.documentTitle = trimmed;
    this.documentState.title = trimmed;
    this.showDocumentTitle(trimmed, true);

    const host = getHostBridge();
    let recentPath = oldPath;
    let renamedTokOnDisk = false;
    // Only a real .tok project file is renamed on disk. An imported source (.docx/.md/.txt) is the
    // user's original file and must never be renamed or turned into a ".tok" file by a title change.
    if (oldPath && /\.tok$/i.test(oldPath) && host.has('renameDocumentFile')) {
      const dir = oldPath.replace(/[^/\\]+$/, '');
      const safeNewName = trimmed.replace(/[<>:"/\\|?*]/g, '_').trim() || 'document';
      const newPath = `${dir}${safeNewName}.tok`;
      if (newPath !== oldPath) {
        try {
          const res = await host.renameDocumentFile({ oldPath, newPath });
          if (res && !res.success) {
            this.documentTitle = oldTitle;
            this.documentState.title = oldTitle;
            this.showDocumentTitle(oldTitle, Boolean(this.documentState.isDirty));
            this.showToast(
              res.error === 'TARGET_EXISTS' ? t('toastRenameTargetExists') : t('toastRenameFailed'),
              true
            );
            return;
          }
          if (res?.success) {
            this.currentFilePath = newPath;
            recentPath = newPath;
            renamedTokOnDisk = true;
          }
        } catch (e) {
          console.warn('[TOK] Failed to rename physical file:', e);
          this.documentTitle = oldTitle;
          this.documentState.title = oldTitle;
          this.showDocumentTitle(oldTitle, Boolean(this.documentState.isDirty));
          this.showToast(t('toastRenameFailed'), true);
          return;
        }
      } else {
        renamedTokOnDisk = true;
      }
    }

    // Keep the "recent projects" entry in sync with the new title: replace the old entry (matched by
    // path or by either name form) with one that carries the title exactly as the user typed it.
    if (recentPath) {
      const previous = getRecentProjects().find(
        (p) => p.path === oldPath || p.name === oldTitle || p.name === `${oldTitle}.tok`
      );
      if (oldPath) removeRecentProject(oldPath);
      removeRecentProject(oldTitle);
      removeRecentProject(`${oldTitle}.tok`);
      addRecentProject({
        name: `${trimmed}.tok`,
        path: recentPath,
        pages: this.pages.length || previous?.pages || 1,
        template: previous?.template,
        author: previous?.author ?? this.documentState.settings?.author,
        coverImage: this.documentState.settings?.coverImage ?? previous?.coverImage,
        coverSubtitle: this.documentState.settings?.coverSubtitle ?? previous?.coverSubtitle,
        coverBinding: this.documentState.settings?.coverBinding ?? previous?.coverBinding,
        lastSavedAt: previous?.lastSavedAt || new Date().toISOString(),
        lastClosedAt: previous?.lastClosedAt
      });
    }
    let syncedTok = false;
    if (renamedTokOnDisk && this.currentFilePath) {
      syncedTok = await this.saveDocumentToFile(this.currentFilePath, { silent: true });
    }
    if (!syncedTok) {
      this.setDirty(true);
    }
    this.showToast(tf('toastTitleRenamed', { title: trimmed }));
  }

  public setDirty(dirty: boolean): void {
    if (!this.documentState) return;
    this.documentState.isDirty = dirty;
    if (typeof window !== 'undefined') {
      (window as any).__tokIsDirty = dirty;
    }
    const host = getHostBridge();
    if (host.setDirty) {
      void host.setDirty(dirty).catch(() => {});
    }
    this.topBar?.setDirty(dirty);
    const cleanTitle = (this.documentTitle || 'TypesetOK').replace(/\.tok$/i, '');
    if (typeof document !== 'undefined') {
      document.title = !this.hasOpenDocument && !this.documentTitle
        ? 'TypesetOK'
        : (dirty ? `• ${cleanTitle} - TypesetOK` : `${cleanTitle} - TypesetOK`);
    }
    if (dirty && this.hasOpenDocument) {
      this.scheduleAutosave();
    }
  }

  private initAutosave(): void {
    try {
      this.isAutosaveEnabled = hostSettings.get('tok_autosave_enabled') !== 'false';
    } catch {
      this.isAutosaveEnabled = true;
    }
    if (typeof window !== 'undefined') {
      this.autosaveInterval = setInterval(() => {
        if (this.documentState?.isDirty && !this.isAutosaving) {
          this.triggerAutosave();
        }
      }, 30000);
    }
  }

  private scheduleAutosave(): void {
    if (!this.isAutosaveEnabled || !this.documentState) return;
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
    }
    this.autosaveTimer = setTimeout(() => {
      this.triggerAutosave();
    }, 8000);
  }

  public async triggerAutosave(): Promise<void> {
    if (!this.documentState || !this.documentState.isDirty || this.isAutosaving) return;
    this.isAutosaving = true;
    try {
      if (this.currentFilePath && this.currentFilePath.toLowerCase().endsWith('.tok')) {
        await this.saveDocumentToFile(this.currentFilePath, { silent: true });
      } else {
        const host = getHostBridge();
        let projectsDir: string | undefined;
        if (host.has('getProjectsDir')) {
          try {
            projectsDir = await host.getProjectsDir();
          } catch (err) {
            console.warn('[TOK] Failed to resolve projects dir during autosave:', err);
          }
        }
        if (projectsDir) {
          const safeName = (this.documentTitle || 'document').replace(/[<>:"/\\|?*]/g, '_').trim() || 'document';
          const shortId = (this.documentState.flows.gemara?.[0]?.id || Date.now().toString(36)).slice(-6);
          const sep = projectsDir.includes('/') ? '/' : '\\';
          const targetPath = `${projectsDir}${projectsDir.endsWith(sep) ? '' : sep}${safeName}_${shortId}.tok`;
          await this.saveDocumentToFile(targetPath, { silent: true });
        } else {
          await this.saveDraftRecovery();
        }
      }
    } catch (err) {
      console.warn('[TOK] Autosave failure:', err);
    } finally {
      this.isAutosaving = false;
    }
  }

  private async saveDraftRecovery(): Promise<void> {
    try {
      if (!this.documentState) return;
      if (this.storyEditor && this.activeFlowId) {
        this.documentState.flows[this.activeFlowId] = this.storyEditor.getStory(true);
      }
      const docRoot = documentStateToDocumentRoot(this.documentState);
      const snapshot = {
        savedAt: new Date().toISOString(),
        title: this.documentTitle || 'פרויקט ללא שם',
        filePath: this.currentFilePath || undefined,
        documentId: docRoot?.id || undefined,
        templateType: this.documentState.templateType,
        document: docRoot
      };
      const host = getHostBridge();
      if (host.has('saveDraftRecovery')) {
        await host.saveDraftRecovery(snapshot);
        hostSettings.remove('tok_draft_recovery');
      } else {
        hostSettings.set('tok_draft_recovery', JSON.stringify(snapshot));
      }
      this.setDirty(false);
      this.statusBar?.setTemporaryStatus(t('draftSavedStatus'), 2000);
    } catch (err) {
      console.warn('[TOK] Failed to save draft recovery snapshot:', err);
    }
  }

  public clearDraftRecovery(): void {
    const host = getHostBridge();
    const docKey = this.currentFilePath || this.documentTitle || undefined;
    if (host.has('clearDraftRecovery')) {
      void host.clearDraftRecovery(docKey).catch((err: unknown) => {
        console.warn('[TOK] Failed to clear disk draft recovery:', err);
      });
    }
    hostSettings.remove('tok_draft_recovery');
  }

  private async checkDraftRecoveryOnStartup(): Promise<void> {
    try {
      const host = getHostBridge();
      const docKey = this.currentFilePath || this.documentTitle || undefined;
      let parsed: {
        savedAt?: string;
        title?: string;
        filePath?: string;
        document?: Parameters<TypesetOkApp['loadDocumentRoot']>[0];
      } | null = null;
      if (host.has('loadDraftRecovery')) {
        parsed = (await host.loadDraftRecovery(docKey)) as typeof parsed;
      }
      if (!parsed) {
        const raw = hostSettings.get('tok_draft_recovery');
        if (raw) {
          parsed = JSON.parse(raw);
        }
      }
      if (parsed && parsed.document && parsed.savedAt) {
        if (parsed.title && isDemoProject(parsed.title, parsed.filePath)) {
          this.clearDraftRecovery();
          return;
        }
        const savedTime = new Date(parsed.savedAt).toLocaleTimeString();
        if (typeof window !== 'undefined' && typeof document !== 'undefined' && !(window as any).__TOK_TEST_ENV__) {
          const accepted = await confirmDialog({
            title: i18n.getLanguage() === 'en' ? 'Recover Unsaved Draft' : 'שחזור טיוטה שלא נשמרה',
            message: tf('draftRecoveryFound', { time: savedTime }),
            confirmLabel: i18n.getLanguage() === 'en' ? 'Recover' : 'שחזר',
            cancelLabel: i18n.getLanguage() === 'en' ? 'Discard' : 'מחק'
          });
          if (accepted) {
            await this.loadDocumentRoot(parsed.document, '', parsed.title || 'טיוטה משוחזרת');
            this.showToast(t('draftRecoveredToast'));
            return;
          } else {
            this.clearDraftRecovery();
          }
        }
      }
    } catch (err) {
      console.warn('[TOK] Error checking draft recovery:', err);
    }
  }

  private handleJumpAction(action: string): void {
    switch (action) {
      case 'new-document':
        void this.handleSystemAction('new-document');
        break;
      case 'open-file':
        void this.handleSystemAction('open-document');
        break;
      case 'nakdan':
        this.openNakdanModal();
        break;
      case 'open-welcome':
        void this.handleSystemAction('open-welcome');
        break;
    }
  }

  private activeAgentApprovalDialogs: Map<string, { close: () => void }> = new Map();

  private async showAgentConsentDialog(
    requestId: string,
    source: string,
    count: number,
    detailSummary: string,
    timeoutSecs: number
  ): Promise<void> {
    const host = getHostBridge();
    const isEn = i18n.getLanguage() === 'en';
    const overlay = document.createElement('div');
    overlay.className = 'tok-modal-backdrop';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;padding:16px;';

    const box = document.createElement('div');
    box.dir = isEn ? 'ltr' : 'rtl';
    box.style.cssText = 'width:min(520px,95vw);background:var(--tok-surface-1,#fff);color:var(--tok-ink,#1c1b18);border:1px solid var(--tok-border-strong,#ccc);border-radius:10px;padding:18px 20px;box-shadow:0 16px 40px rgba(0,0,0,0.28);display:flex;flex-direction:column;gap:12px;';

    const title = document.createElement('div');
    title.style.cssText = 'font-size:15px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:8px;';
    title.textContent = t('agentApiApprovalTitle');

    let remaining = Math.max(1, Math.floor(timeoutSecs));
    const timerBadge = document.createElement('span');
    timerBadge.style.cssText = 'font-size:12px;font-weight:600;color:var(--tok-text-muted,#666);font-variant-numeric:tabular-nums;';
    timerBadge.textContent = `${remaining}s`;
    title.appendChild(timerBadge);

    const perms = document.createElement('div');
    perms.style.cssText = 'font-size:12px;line-height:1.5;padding:8px 10px;border-radius:6px;background:var(--tok-surface-2,#f5f3ee);border:1px solid var(--tok-border,#e0ddd5);';
    perms.textContent = isEn
      ? `Source: ${source} (${count} op(s)). Permissions requested: read document, edit text and layout, save and export.`
      : `מקור: ${source} (${count} פעולות). הרשאות מבוקשות: קריאת מסמך, עריכת טקסט ועימוד, שמירה וייצוא.`;

    const body = document.createElement('pre');
    body.dir = 'auto';
    body.style.cssText = 'margin:0;max-height:180px;overflow:auto;white-space:pre-wrap;font-size:12px;line-height:1.45;padding:8px 10px;border-radius:6px;background:var(--tok-surface-2,#f8f7f4);border:1px solid var(--tok-border,#e5e2da);font-family:inherit;';
    body.textContent = detailSummary;

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:4px;';

    let settled = false;
    let intervalId: number | undefined;
    const cleanup = () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      overlay.remove();
      this.activeAgentApprovalDialogs.delete(requestId);
    };

    const respond = (decision: 'session' | 'token' | 'deny') => {
      if (settled) return;
      settled = true;
      cleanup();
      const approved = decision !== 'deny';
      void host.agentApiRespondWriteApproval?.(requestId, approved, decision).catch((err) => {
        console.warn('[TOK] Failed to send Agent API approval response:', err);
      });
      if (!approved) {
        this.showToast(t('agentApiDeniedToast'));
      } else if (decision === 'session') {
        this.showToast(isEn ? 'Agent approved for this session.' : 'האייג׳נט אושר לסשן הנוכחי.');
      } else if (decision === 'token') {
        this.showToast(isEn ? 'Agent permanently approved for this token.' : 'האייג׳נט אושר קבוע עבור הטוקן.');
      }
    };

    const makeBtn = (label: string, primary: boolean, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = primary ? 'tok-btn tok-btn-primary tok-btn-sm' : 'tok-btn tok-btn-sm';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };

    btnRow.append(
      makeBtn(isEn ? 'Deny (Read-Only)' : 'דחה (קריאה בלבד)', false, () => respond('deny')),
      makeBtn(isEn ? 'Always for Token' : 'אישור קבוע לטוקן', false, () => respond('token')),
      makeBtn(isEn ? 'Approve for Session' : 'אישור לסשן הנוכחי', true, () => respond('session'))
    );

    box.append(title, perms, body, btnRow);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    intervalId = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        timerBadge.textContent = '0s';
        if (!settled) {
          settled = true;
          cleanup();
        }
        return;
      }
      timerBadge.textContent = `${remaining}s`;
    }, 1000);

    this.activeAgentApprovalDialogs.set(requestId, {
      close: () => {
        if (!settled) {
          settled = true;
          cleanup();
        }
      }
    });
  }

  /** Handles native host events such as close confirmation and Windows taskbar jump-list tasks. */
  private listenForNativeCloseRequest(): void {
    const host = getHostBridge();
    if (!host.has('onEvent') || !host.onEvent) return;
    host.onEvent((event) => {
      const payload = event as {
        type?: string;
        action?: unknown;
        actions?: unknown;
        requestId?: string;
        source?: string;
        summary?: string;
        actionsCount?: number;
      } | null;
      if (!payload) return;
      if (payload.type === 'jump-action' && typeof payload.action === 'string') {
        this.handleJumpAction(payload.action);
        return;
      }
      if (payload.type === 'agent-ir-approval-cancelled' && typeof payload.requestId === 'string') {
        const active = this.activeAgentApprovalDialogs?.get(payload.requestId);
        if (active) {
          this.activeAgentApprovalDialogs?.delete(payload.requestId);
          active.close();
        }
        this.showToast(
          i18n.getLanguage() === 'en'
            ? 'Agent approval request expired before response.'
            : 'בקשת האישור של האייג׳נט פגה לפני שניתנה תגובה.',
          true
        );
        return;
      }
      if (payload.type === 'agent-ir-approval-request' && typeof payload.requestId === 'string') {
        const requestId = payload.requestId;
        const source = typeof payload.source === 'string' ? payload.source : 'Agent API';
        const summary = typeof payload.summary === 'string' ? payload.summary : '';
        const timeoutSecs = typeof (payload as any).timeoutSecs === 'number' ? (payload as any).timeoutSecs : 60;
        const actionList = Array.isArray(payload.actions) ? (payload.actions as Array<{ op: string; [key: string]: unknown }>) : [];
        const count = typeof payload.actionsCount === 'number'
          ? payload.actionsCount
          : actionList.length;
        const lang = i18n.getLanguage() === 'en' ? 'en' : 'he';
        const previewLines = actionList
          .slice(0, 12)
          .map((op, i) => `${i + 1}. ${describeAiIrOp(op, lang)}`);
        if (actionList.length > 12) {
          previewLines.push(`... (+${actionList.length - 12})`);
        }
        const detailSummary = previewLines.length > 0
          ? `${summary}\n\n${previewLines.join('\n')}`
          : summary;
        void this.showAgentConsentDialog(requestId, source, count, detailSummary, timeoutSecs);
        return;
      }
      if (payload.type === 'agent-doc-saved') {
        const savedPath = typeof (payload as any).filePath === 'string' ? (payload as any).filePath : '';
        if (savedPath) {
          this.currentFilePath = savedPath;
        }
        this.setDirty(false);
        this.showToast(
          i18n.getLanguage() === 'en' ? 'Document saved by agent.' : 'המסמך נשמר על ידי האייג׳נט.'
        );
        return;
      }
      if (payload.type === 'agent-doc-closed') {
        this.actionHud.hide();
        this.closeDocument({ skipConfirm: true });
        return;
      }
      if (payload.type === 'agent-ir-sync-from-rust' && (payload as any).document) {
        const p = payload as any;
        const kind = typeof p.kind === 'string' ? p.kind : 'ir_apply';
        if (kind === 'ir_apply' && this.hasOpenDocument) {
          this.aiUndoStack.push({
            documentState: this.cloneDocumentStateForAiUndo(),
            documentTitle: this.documentTitle,
            activeFlowId: this.activeFlowId || 'gemara'
          });
          if (this.aiUndoStack.length > 10) {
            this.aiUndoStack.shift();
          }
        }
        const nextFilePath = typeof p.filePath === 'string' ? p.filePath : (this.currentFilePath || '');
        const nextTitle = typeof p.title === 'string' && p.title.trim() ? p.title.trim() : this.documentTitle;
        const nextDirty = typeof p.dirty === 'boolean' ? p.dirty : true;
        this.actionHud.hide();
        void this.loadDocumentRoot(p.document, nextFilePath, nextTitle)
          .then(() => {
            this.setDirty(nextDirty);
            this.syncAgentApiSnapshot();
            if (kind === 'ir_apply') {
              const summaryText = typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim() : '';
              this.showToast(
                summaryText
                  ? (i18n.getLanguage() === 'en' ? `Agent applied: ${summaryText}` : `האייג׳נט החיל: ${summaryText}`)
                  : (i18n.getLanguage() === 'en' ? 'Agent updated the document.' : 'האייג׳נט עדכן את המסמך.')
              );
            }
          })
          .catch((err) => {
            console.warn('[TOK] Failed to sync document from agent:', err);
          });
        return;
      }
      if (payload.type === 'agent-ir-apply') {
        const actions = payload.actions as Array<{ op: string; [key: string]: unknown }> | undefined;
        if (!Array.isArray(actions) || actions.length === 0) {
          this.showToast(t('agentApiBlockedToast'), true);
          return;
        }
        // Keep page 1 clear of stale floating edit toolbar during automated IR updates
        this.actionHud.hide();
        const res = this.runAiIrActions(actions);
        this.syncAgentApiSnapshot();
        if (res.failed.length > 0) {
          this.showToast(
            i18n.getLanguage() === 'en'
              ? `Applied ${res.appliedCount}, failed ${res.failed.length}: ${res.failed[0].reason}`
              : `הוחלו ${res.appliedCount}, נכשלו ${res.failed.length}: ${res.failed[0].reason}`,
            true
          );
        } else {
          this.showToast(tf('agentApiAppliedToast', { count: res.appliedCount }));
        }
        return;
      }
      if (payload.type !== 'close-requested') return;
      void (async () => {
        const leave = await confirmDialog({
          title: t('closeUnsavedTitle'),
          message: t('closeUnsavedMessage'),
          confirmLabel: t('closeUnsavedConfirm'),
          cancelLabel: t('closeUnsavedCancel'),
          danger: true
        });
        if (!leave) return;
        try {
          await host.setDirty?.(false);
          await host.closeWindow?.();
        } catch (err) {
          console.warn('[TOK] Close after confirmation failed:', err);
        }
      })();
    });
  }

  public confirmDiscardUnsaved(): boolean {
    if (!this.hasOpenDocument || !this.documentState?.isDirty) return true;
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      return window.confirm(t('confirmUnsavedChanges'));
    }
    return true;
  }

  private isClosingInProgress = false;

  /**
   * Safe application close/exit coordination supporting save-before-exit, discard, and cancel.
   */
  public async requestCloseOrExit(action: 'close' | 'quit' = 'quit'): Promise<boolean> {
    if (this.isClosingInProgress) return false;
    this.isClosingInProgress = true;
    try {
      const host = getHostBridge();
      if (this.documentTitle) {
        updateProjectClosedTime(this.documentTitle);
      }
      if (host.has('quitApp') && action === 'quit') {
        await host.quitApp();
        return true;
      }
      if (host.has('closeWindow') && action === 'close') {
        await host.closeWindow();
        return true;
      }
      // Web environment fallback
      if (!this.confirmDiscardUnsaved()) return false;
      return this.closeDocument();
    } finally {
      this.isClosingInProgress = false;
    }
  }

  private errorHandlersInstalled = false;

  private recordOperationError(context: string, err: unknown): void {
    const raw = extractRawErrorMessage(err);
    const line = `${context}: ${raw || String(err)}`;
    recordClientErrorLine(line);
    const host = getHostBridge();
    if (host.has('logClientError') && host.logClientError) {
      void host.logClientError('error', line).catch(() => {});
    }
  }

  private installGlobalErrorHandlers(): void {
    if (this.errorHandlersInstalled || typeof window === 'undefined') return;
    this.errorHandlersInstalled = true;

    const reportError = (raw: string, context: string) => {
      // Ignore benign browser layout loop notices that do not break functionality.
      if (/ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(raw)) {
        return;
      }
      const line = `${context}: ${raw}`;
      recordClientErrorLine(line);
      const host = getHostBridge();
      if (host.has('logClientError') && host.logClientError) {
        void host.logClientError('error', line).catch(() => {});
      }
      this.problemModal.show({
        kind: 'runtime_error',
        summary: friendlyErrorText(raw),
        details: line,
        timestamp: new Date().toISOString(),
        onNotify: (msg, isErr) => this.showToast(msg, Boolean(isErr)),
      });
    };

    window.addEventListener('error', (event: ErrorEvent) => {
      const msg = extractRawErrorMessage(event.error || event.message);
      if (!msg || msg === 'Script error.') return;
      const loc = event.filename ? ` (${event.filename.split(/[\\/]/).pop()}:${event.lineno}:${event.colno})` : '';
      reportError(`${msg}${loc}`, 'Unhandled error');
    });

    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      const msg = extractRawErrorMessage(event.reason);
      if (!msg) return;
      // Ignore benign cancellations and web-preview unavailability notices.
      if (/AbortError|user cancelled|Desktop host unavailable/i.test(msg)) return;
      reportError(msg, 'Unhandled promise rejection');
    });
  }

  private async checkStartupHealthAndNotify(): Promise<void> {
    try {
      const host = getHostBridge();
      if (!host.has('getStartupHealth') || !host.getStartupHealth) return;
      const report = await host.getStartupHealth();
      if (!report?.hadUnexpectedExit) return;

      this.problemModal.show({
        kind: 'unexpected_exit',
        summary: report.summary,
        timestamp: report.timestamp,
        onNotify: (msg, isErr) => this.showToast(msg, Boolean(isErr)),
        onClose: () => {
          if (host.has('acknowledgeStartupHealth') && host.acknowledgeStartupHealth) {
            void host.acknowledgeStartupHealth().catch(() => {});
          }
        },
      });
    } catch (err) {
      console.warn('[TOK] Failed to inspect startup health:', err);
    }
  }
}
