/**
 * Platform-agnostic host bridge abstraction for TypesetOK.
 *
 * Isolates all desktop IPC calls behind `TokHostBridge` so UI modules never
 * touch `window.tokIpc` directly. Supports Electron (`ElectronHostAdapter`),
 * standalone browser preview (`WebPreviewAdapter`), and Tauri v2 (`TauriHostAdapter`),
 * plus custom adapters injected via `setHostBridge()`.
 */

import { TauriHostAdapter, type TauriRuntimeApi } from './tauriHostAdapter.js';

export { TauriHostAdapter, type TauriRuntimeApi };

export type TokHostKind = 'electron' | 'tauri' | 'web';

export interface TokHostBootstrap {
  installLanguage?: 'he' | 'en' | null;
  startupFile?: string | null;
  settings?: Record<string, string>;
  platform?: TokHostKind;
  capabilities?: (keyof TokHostMethods)[];
}

export interface TokUpdateDownloadProgress {
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number;
}

export interface ScannedImportFile {
  fileName: string;
  filePath: string;
  relativePath: string;
  size: number;
  modifiedMs: number;
  ext: string;
}

export type OtzariaInstallStatus =
  | 'available'
  | 'installed_protocol_missing'
  | 'protocol_broken'
  | 'not_installed';

export interface OtzariaStatusReport {
  status: OtzariaInstallStatus;
  canLaunchDeepLink: boolean;
  protocolRegistered: boolean;
  protocolCommand?: string | null;
  executablePath?: string | null;
  installKind?: string | null;
  version?: string | null;
  bridgeUrl?: string | null;
  bridgeReachable: boolean;
  diagnostics: string[];
}

export interface OtzariaResolvedMatch {
  bookId?: number | null;
  bookTitle: string;
  sourceType: string;
  index?: number | null;
  pdfPage?: number | null;
  isPdf: boolean;
  canonicalDeepLink: string;
  matchedRef: string;
  confidence?: number | null;
  snippet?: string | null;
}

export interface OtzariaResolveResponse {
  bridgeAvailable: boolean;
  matches: OtzariaResolvedMatch[];
  error?: string | null;
}

export interface TokHostMethods {
  sendCommand: (cmd: unknown) => Promise<unknown>;
  onEvent: (callback: (event: unknown) => void) => () => void;
  renderPdf: (
    input: string | { inputPath?: string; document?: unknown; outputPath?: string; options?: unknown; assetsFrom?: string },
    outputPath?: string
  ) => Promise<string>;
  renderHtml: (
    input: string | { inputPath?: string; document?: unknown; outputPath?: string; options?: unknown; assetsFrom?: string },
    outputPath?: string
  ) => Promise<string>;
  /** Renders the PDF in memory and resolves to its bytes as base64 (pre-export preview). */
  renderPdfPreview: (
    input: { inputPath?: string; document?: unknown; options?: unknown; assetsFrom?: string }
  ) => Promise<string>;

  // Logger
  getRecentLogs: () => Promise<string[]>;
  openLogsFolder: () => Promise<boolean>;
  cleanOldLogs: (days?: number) => Promise<number>;
  setLogRetention: (days: number) => Promise<void>;

  // Updater
  checkForUpdates: () => Promise<any>;
  openReleaseUrl: (url?: string) => Promise<void>;
  downloadUpdate: (
    downloadUrl: string,
    expectedSha256?: string
  ) => Promise<{ success: boolean; filePath?: string; fileSize?: number; sha256?: string; checksumVerified?: boolean; error?: string }>;
  onUpdateDownloadProgress: (callback: (data: TokUpdateDownloadProgress) => void) => () => void;
  applyUpdate: (filePath: string, silent?: boolean) => Promise<{ success: boolean; error?: string }>;
  startUpdaterWindow: (task: {
    downloadUrl: string;
    expectedSha256?: string;
    fileName?: string;
    fileSize?: number;
    latestVersion?: string;
    theme?: string;
    direction?: string;
  }) => Promise<void>;
  inspectOfflineUpdate: (filePath: string) => Promise<any>;
  scanUsbUpdates: () => Promise<any[]>;

  // Plugins
  getPlugins: () => Promise<unknown[]>;
  togglePlugin: (pluginId: string, enabled: boolean) => Promise<boolean>;
  openPluginsFolder: () => Promise<void>;
  reloadPlugins: () => Promise<unknown[]>;
  getPluginSystemStatus: () => Promise<{
    isSafeMode: boolean;
    isSaferActive: boolean;
    userPluginsDir: string;
    builtinPluginsDir: string;
  }>;
  setPluginSafeMode: (enabled: boolean) => Promise<boolean>;

  // Document Storage & Typesetting
  saveDocument: (payload: {
    document: unknown;
    filePath: string;
    assetsFrom?: string;
  }) => Promise<{ success: boolean; filePath: string }>;
  openDocument: (filePath: string) => Promise<any>;
  renameDocumentFile: (payload: {
    oldPath: string;
    newPath: string;
  }) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  getProjectsDir: () => Promise<string>;
  saveDraftRecovery: (snapshot: unknown) => Promise<{ success: boolean }>;
  loadDraftRecovery: () => Promise<unknown | null>;
  clearDraftRecovery: () => Promise<{ success: boolean }>;
  typesetDocument: (
    payload:
      | {
          document?: unknown;
          inputPath?: string;
          assetsFrom?: string;
          withPreflight?: boolean;
          /** Export format id ('pdfx1a' | 'pdfx4' | 'pdf') the print check is evaluated against. */
          preflightStandard?: string;
          preflightBleed?: boolean;
        }
      | unknown
  ) => Promise<{ success: boolean; layoutJson?: string; pages?: any[]; preflight?: any }>;
  runPreflight: (payload: {
    document?: unknown;
    inputPath?: string;
    assetsFrom?: string;
    standard?: string;
    bleed?: boolean;
  }) => Promise<{ success: boolean; report?: unknown; error?: string }>;
  applyPreflightWaivers: (
    reportJson: unknown,
    waivers: Array<{ code: string; reason: string }>
  ) => Promise<unknown>;

  // Font Inspection, Installation & System Discovery
  inspectFont: (fontPath: string) => Promise<{ valid: boolean; error?: string; message?: string; report?: any }>;
  installFont: (
    fontPath: string
  ) => Promise<{ success: boolean; path?: string; error?: string; message?: string; report?: any; base64Data?: string; assetUrl?: string }>;
  listUserFonts: () => Promise<{ fileName: string; path: string; base64Data?: string; assetUrl?: string; report?: any }[]>;
  listSystemFonts?: () => Promise<string[]>;

  // Heading & Outline Numbering
  configureHeadingNumbering: (config: unknown) => Promise<unknown>;
  reorderHeading: (payload: {
    nodeId: string;
    newParentId?: string;
    targetIndex: number;
    config?: unknown;
  }) => Promise<unknown>;
  insertHeading: (payload: {
    parentId?: string;
    targetIndex: number;
    node: unknown;
    config?: unknown;
  }) => Promise<unknown>;
  deleteHeading: (payload: { nodeId: string; config?: unknown }) => Promise<unknown>;
  recalculateHeadingNumbers: (payload?: { outline?: unknown; config?: unknown }) => Promise<unknown>;
  insertDedicationSection: (
    docJson: unknown,
    spec: Record<string, unknown>,
    insertIndex?: number
  ) => Promise<unknown>;
  insertDividerSection: (
    docJson: unknown,
    spec: Record<string, unknown>,
    insertIndex?: number
  ) => Promise<unknown>;

  // System & Utilities
  openExternal: (url: string) => Promise<void>;
  getAppInfo: () => Promise<{ version: string; name: string; repoUrl?: string }>;
  showSaveDialog: (options?: {
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
  showOpenDialog: (options?: {
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
  showImportDialog: (options?: {
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
  showImportManyDialog?: (options?: {
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string[]>;
  showImportFolderDialog?: () => Promise<string | null>;
  scanImportFolder?: (folderPath: string, recursive?: boolean) => Promise<ScannedImportFile[]>;
  listLocalOrnaments?: () => Promise<Array<{ id: string; name: string; path: string; format: string; size_bytes: number }>>;
  importLocalOrnament?: (filePath: string) => Promise<unknown>;
  getStartupFile: () => Promise<string | null>;
  readImportFile: (filePath: string) => Promise<{
    fileName: string;
    filePath: string;
    size: number;
    isBinary: boolean;
    docxXml?: string;
    footnotesXml?: string;
    endnotesXml?: string;
    numberingXml?: string;
    stylesXml?: string;
    dataBase64: string;
    text?: string;
  }>;
  decompressRaw: (dataBase64: string) => Promise<string>;
  importDocxFile?: (
    filePath: string,
    options?: {
      title?: string;
      footnoteNumbering?: 'hebrew' | 'numeric';
      applyPageSettings?: boolean;
      preserveTrackedInsertions?: boolean;
    }
  ) => Promise<{
    document: unknown;
    assetPaths: string[];
    assetsBase64: Record<string, string>;
    report: {
      paragraphCount: number;
      tableCount: number;
      footnoteCount: number;
      endnoteCount: number;
      imageCount: number;
      sectionCount: number;
      linkCount: number;
      styleCount: number;
      wordCount: number;
      detectedLanguage: 'he' | 'en' | 'mixed';
      detectedDirection: 'rtl' | 'ltr';
      referencedFonts: string[];
      warnings: Array<{ code: string; severity: 'info' | 'warning'; message: string; location?: string }>;
    };
  }>;
  closeWindow: () => Promise<void>;
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<{ success: boolean; isMaximized: boolean }>;
  isMaximized: () => Promise<{ isMaximized: boolean }>;
  quitApp: () => Promise<void>;
  setDirty?: (dirty: boolean) => Promise<void>;
  onOpenFile: (callback: (filePath: string) => void) => () => void;

  // Host-backed Persistent Settings
  readSettings: () => Promise<Record<string, string>>;
  setSetting: (key: string, value: string) => Promise<{ success: boolean }>;
  setSettings: (entries: Record<string, string>) => Promise<{ success: boolean }>;
  removeSetting: (key: string) => Promise<{ success: boolean }>;

  // Offline Non-AI Hebrew & Lashon HaKodesh Nakdan
  vocalizeText?: (
    text: string,
    options?: {
      onlyUnvocalized?: boolean;
      mode?: 'lashonHaKodesh' | 'modernHebrew';
      preserveAcronyms?: boolean;
    }
  ) => Promise<{
    text: string;
    tokens: Array<{
      original: string;
      vocalized: string;
      isHebrewWord: boolean;
      isAmbiguous: boolean;
      candidates: string[];
    }>;
    wordsVocalized: number;
    ambiguousWords: number;
  }>;
  stripNikud?: (text: string) => Promise<string>;
  vocalizeWordCandidates?: (word: string) => Promise<string[]>;

  // Offline Document & File Translation Engine
  translateText?: (
    text: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en' | 'arc';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) => Promise<{
    text: string;
    wordsTranslated: number;
    detectedSourceLang: 'auto' | 'he' | 'en' | 'arc';
  }>;
  translateParagraphs?: (
    paragraphs: Array<{ text: string; spans?: unknown[] }>,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en' | 'arc';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) => Promise<{
    paragraphs: Array<{ text: string; spans: unknown[]; wordsTranslated: number }>;
    totalWordsTranslated: number;
    detectedSourceLang: 'auto' | 'he' | 'en' | 'arc';
    elapsedMs: number;
  }>;
  translateDocxFile?: (
    inputPath: string,
    outputPath: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en' | 'arc';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) => Promise<{
    inputPath: string;
    outputPath: string;
    format: string;
    paragraphsProcessed: number;
    uniqueSegments: number;
    cacheHits: number;
    wordsTranslated: number;
    pagesCount: number;
    elapsedMs: number;
    detectedSourceLang: 'auto' | 'he' | 'en' | 'arc';
  }>;
  translatePdfFile?: (
    inputPath: string,
    outputPath: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en' | 'arc';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) => Promise<{
    inputPath: string;
    outputPath: string;
    format: string;
    paragraphsProcessed: number;
    uniqueSegments: number;
    cacheHits: number;
    wordsTranslated: number;
    pagesCount: number;
    elapsedMs: number;
    detectedSourceLang: 'auto' | 'he' | 'en' | 'arc';
  }>;

  // Otzaria Integration
  otzariaGetStatus?: (checkBridge?: boolean) => Promise<OtzariaStatusReport>;
  otzariaOpenLink?: (uri: string) => Promise<void>;
  otzariaResolveRef?: (reference: string) => Promise<OtzariaResolveResponse>;
  otzariaBrowsePortable?: () => Promise<string | null>;

  // Automatic Table of Contents
  generateToc?: (
    docJson: unknown,
    config: TocConfigPayload
  ) => Promise<TocPreviewPayload>;
  insertTocSection?: (
    docJson: unknown,
    config: TocConfigPayload,
    insertIndex?: number
  ) => Promise<{ document: unknown; entries: TocEntryPayload[] }>;

  // Automatic Torah Indexes (Sources, Persons, Topics)
  generateIndexes?: (
    docJson: unknown,
    config: IndexAppendixConfigPayload
  ) => Promise<IndexAppendixReportPayload>;
  insertIndexAppendix?: (
    docJson: unknown,
    config: IndexAppendixConfigPayload
  ) => Promise<{ document: unknown; report: IndexAppendixReportPayload }>;

  // Unified Torah Proofreading & Spellcheck
  proofreadSacredText?: (
    docJson: unknown,
    options?: ProofreadOptionsPayload
  ) => Promise<SacredProofIssuePayload[]>;

  // Otzaria Batch Citation Verification
  otzariaVerifyDocument?: (docJson: unknown) => Promise<OtzariaVerifyReportPayload>;

  // Visual Diff between Drafts
  visualDiffDocuments?: (
    baselineDocJson: unknown,
    currentDocJson: unknown
  ) => Promise<VisualDiffReportPayload>;

  // Standards-compliant EPUB3 RTL Export
  exportEpub3?: (
    docJson: unknown,
    outputPath: string,
    options?: {
      title?: string;
      author?: string;
      language?: string;
      preserveNikud?: boolean;
      clickableFootnotes?: boolean;
    }
  ) => Promise<{
    outputPath: string;
    chaptersCount: number;
    footnotesCount: number;
    bytesWritten: number;
  }>;

  // Offline Hebrew/Aramaic OCR
  runOfflineOcr?: (
    filePath: string,
    lang?: 'hebrew_and_aramaic' | 'hebrew_only' | 'hebrew_rashi_script' | 'hebrew_and_english'
  ) => Promise<OcrDocumentResultPayload>;
}

export interface OcrDocumentResultPayload {
  pages: Array<{
    pageIndex: number;
    fullText: string;
    regions: Array<{
      regionClass: string;
      text: string;
      confidence: number;
      scriptMode: string;
    }>;
    engineUsed: string;
    warnings: string[];
  }>;
  totalCharacters: number;
  engineUsed: string;
}

export interface VisualDiffItemPayload {
  pageNumber: number;
  pageGematria: string;
  status: 'unchanged' | 'modified' | 'shifted' | 'added' | 'removed';
  textSimilarity: number;
  layoutShiftPt: number;
  summary: string;
  addedLines: string[];
  removedLines: string[];
}

export interface VisualDiffReportPayload {
  baselinePages: number;
  currentPages: number;
  unchangedCount: number;
  modifiedCount: number;
  shiftedCount: number;
  addedCount: number;
  removedCount: number;
  items: VisualDiffItemPayload[];
}

export interface OtzariaVerifyItemPayload {
  rawMatch: string;
  canonicalLabel: string;
  paragraphId: string;
  status: 'verified' | 'invalid' | 'unresolved';
  reason: string;
  previewSnippet?: string | null;
  deepLink: string;
}

export interface OtzariaVerifyReportPayload {
  totalCitations: number;
  verifiedCount: number;
  invalidCount: number;
  unresolvedCount: number;
  bridgeAvailable: boolean;
  items: OtzariaVerifyItemPayload[];
}

export interface ProofreadOptionsPayload {
  check_divine_names?: boolean;
  check_double_spaces?: boolean;
  check_unbalanced_parens?: boolean;
  check_unbalanced_quotes?: boolean;
  check_space_before_punct?: boolean;
  check_continuity?: boolean;
  check_spellcheck?: boolean;
  personal_dictionary?: string[];
}

export interface SacredProofIssuePayload {
  paragraph_id: string;
  kind: string;
  message: string;
  snippet: string;
  char_offset: number;
}

export interface IndexAppendixConfigPayload {
  include_sources: boolean;
  include_persons: boolean;
  include_topics: boolean;
  use_gematria_pages: boolean;
  appendix_title: string;
  topic_keywords: string[];
  extra_persons: string[];
}

export interface FormattedIndexItemPayload {
  label: string;
  group: string;
  pages_display: string;
  pages_count: number;
}

export interface IndexAppendixReportPayload {
  formatted_sources: FormattedIndexItemPayload[];
  formatted_persons: FormattedIndexItemPayload[];
  formatted_topics: FormattedIndexItemPayload[];
}

export type TocLayoutMode = 'LineByLine' | 'InlineRunIn';

export interface TocConfigPayload {
  title: string;
  mode: TocLayoutMode;
  max_level: number;
  use_gematria_pages: boolean;
  dot_leader_char: string;
  inline_separator: string;
  level_indent_pt: number;
  font_family: string;
  font_size_pt: number;
  line_height_pt: number;
}

export interface TocEntryPayload {
  title: string;
  level: number;
  target_node_id: string;
  page_number: number;
  page_gematria: string;
}

export interface TocPreviewPayload {
  entries: TocEntryPayload[];
  pages: unknown[];
}

export interface TokHostBridge extends TokHostMethods {
  readonly kind: TokHostKind;
  readonly isDesktop: boolean;
  getBootstrap(): TokHostBootstrap;
  has(method: keyof TokHostMethods): boolean;
}

const NOOP_UNSUB = (): void => {};

export function readWindowBootstrap(): TokHostBootstrap {
  const g = typeof globalThis !== 'undefined' ? (globalThis as any) : null;
  const win = typeof window !== 'undefined' ? (window as any) : null;
  const raw = win?.__TOK_BOOTSTRAP__ ?? g?.__TOK_BOOTSTRAP__;
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const out: TokHostBootstrap = {};
  if (raw.installLanguage === 'he' || raw.installLanguage === 'en' || raw.installLanguage === null) {
    out.installLanguage = raw.installLanguage;
  }
  if (typeof raw.startupFile === 'string' || raw.startupFile === null) {
    out.startupFile = raw.startupFile;
  }
  if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.settings)) {
      if (typeof k === 'string' && typeof v === 'string') {
        clean[k] = v;
      }
    }
    out.settings = clean;
  }
  if (raw.platform === 'electron' || raw.platform === 'tauri' || raw.platform === 'web') {
    out.platform = raw.platform;
  }
  if (Array.isArray(raw.capabilities)) {
    const caps = raw.capabilities.filter((c: unknown): c is keyof TokHostMethods => typeof c === 'string');
    out.capabilities = caps;
  }
  return out;
}

export class ElectronHostAdapter implements TokHostBridge {
  public readonly kind: TokHostKind = 'electron';
  public readonly isDesktop = true;
  private readonly raw: Record<string, any>;

  constructor(rawIpc: Record<string, any>) {
    this.raw = rawIpc;
  }

  public getBootstrap(): TokHostBootstrap {
    return { platform: 'electron', ...readWindowBootstrap() };
  }

  public has(method: keyof TokHostMethods): boolean {
    return typeof this.raw[method as string] === 'function';
  }

  private call<T = any>(method: keyof TokHostMethods, ...args: any[]): Promise<T> {
    const fn = this.raw[method as string];
    if (typeof fn !== 'function') {
      return Promise.reject(new Error(`Electron host method unavailable: ${String(method)}`));
    }
    return Promise.resolve(fn(...args));
  }

  public sendCommand(cmd: unknown): Promise<unknown> {
    return this.call('sendCommand', cmd);
  }
  public onEvent(callback: (event: unknown) => void): () => void {
    return typeof this.raw.onEvent === 'function' ? this.raw.onEvent(callback) : NOOP_UNSUB;
  }
  public renderPdfPreview(input: any): Promise<string> {
    return this.call('renderPdfPreview', input);
  }

  public renderPdf(input: any, outputPath?: string): Promise<string> {
    return this.call('renderPdf', input, outputPath);
  }
  public renderHtml(input: any, outputPath?: string): Promise<string> {
    return this.call('renderHtml', input, outputPath);
  }
  public getRecentLogs(): Promise<string[]> {
    return this.call('getRecentLogs');
  }
  public openLogsFolder(): Promise<boolean> {
    return this.call('openLogsFolder');
  }
  public cleanOldLogs(days?: number): Promise<number> {
    return this.call('cleanOldLogs', days);
  }
  public setLogRetention(days: number): Promise<void> {
    return this.call('setLogRetention', days);
  }
  public checkForUpdates(): Promise<any> {
    return this.call('checkForUpdates');
  }
  public openReleaseUrl(url?: string): Promise<void> {
    return this.call('openReleaseUrl', url);
  }
  public downloadUpdate(downloadUrl: string, expectedSha256?: string) {
    return this.call('downloadUpdate', downloadUrl, expectedSha256);
  }
  public onUpdateDownloadProgress(callback: (data: TokUpdateDownloadProgress) => void): () => void {
    return typeof this.raw.onUpdateDownloadProgress === 'function'
      ? this.raw.onUpdateDownloadProgress(callback)
      : NOOP_UNSUB;
  }
  public applyUpdate(filePath: string, silent?: boolean) {
    return this.call('applyUpdate', filePath, silent);
  }
  public startUpdaterWindow(task: {
    downloadUrl: string;
    expectedSha256?: string;
    fileName?: string;
    fileSize?: number;
    latestVersion?: string;
    theme?: string;
    direction?: string;
  }): Promise<void> {
    return this.call('startUpdaterWindow', task);
  }
  public inspectOfflineUpdate(filePath: string): Promise<any> {
    return this.call('inspectOfflineUpdate', filePath);
  }
  public scanUsbUpdates(): Promise<any[]> {
    return this.call('scanUsbUpdates');
  }
  public getPlugins(): Promise<unknown[]> {
    return this.call('getPlugins');
  }
  public togglePlugin(pluginId: string, enabled: boolean): Promise<boolean> {
    return this.call('togglePlugin', pluginId, enabled);
  }
  public openPluginsFolder(): Promise<void> {
    return this.call('openPluginsFolder');
  }
  public reloadPlugins(): Promise<unknown[]> {
    return this.call('reloadPlugins');
  }
  public getPluginSystemStatus() {
    return this.call('getPluginSystemStatus');
  }
  public setPluginSafeMode(enabled: boolean): Promise<boolean> {
    return this.call('setPluginSafeMode', enabled);
  }
  public saveDocument(payload: { document: unknown; filePath: string; assetsFrom?: string }) {
    return this.call('saveDocument', payload);
  }
  public openDocument(filePath: string): Promise<any> {
    return this.call('openDocument', filePath);
  }
  public renameDocumentFile(payload: { oldPath: string; newPath: string }) {
    return this.call('renameDocumentFile', payload);
  }
  public getProjectsDir(): Promise<string> {
    return this.call('getProjectsDir');
  }
  public saveDraftRecovery(snapshot: unknown) {
    return this.call('saveDraftRecovery', snapshot);
  }
  public loadDraftRecovery(): Promise<unknown | null> {
    return this.call('loadDraftRecovery');
  }
  public clearDraftRecovery() {
    return this.call('clearDraftRecovery');
  }
  public typesetDocument(payload: any) {
    return this.call('typesetDocument', payload);
  }
  public runPreflight(payload: any) {
    return this.call('runPreflight', payload);
  }
  public applyPreflightWaivers(reportJson: unknown, waivers: Array<{ code: string; reason: string }>) {
    return this.call('applyPreflightWaivers', reportJson, waivers);
  }
  public inspectFont(fontPath: string) {
    return this.call('inspectFont', fontPath);
  }
  public installFont(fontPath: string) {
    return this.call('installFont', fontPath);
  }
  public listUserFonts() {
    return this.call('listUserFonts');
  }
  public listSystemFonts(): Promise<string[]> {
    return this.call('listSystemFonts');
  }
  public configureHeadingNumbering(config: unknown): Promise<unknown> {
    return this.call('configureHeadingNumbering', config);
  }
  public reorderHeading(payload: { nodeId: string; newParentId?: string; targetIndex: number; config?: unknown }): Promise<unknown> {
    return this.call('reorderHeading', payload);
  }
  public insertHeading(payload: { parentId?: string; targetIndex: number; node: unknown; config?: unknown }): Promise<unknown> {
    return this.call('insertHeading', payload);
  }
  public deleteHeading(payload: { nodeId: string; config?: unknown }): Promise<unknown> {
    return this.call('deleteHeading', payload);
  }
  public recalculateHeadingNumbers(payload?: { outline?: unknown; config?: unknown }): Promise<unknown> {
    return this.call('recalculateHeadingNumbers', payload);
  }
  public insertDedicationSection(docJson: unknown, spec: Record<string, unknown>, insertIndex?: number) {
    return this.call('insertDedicationSection', docJson, spec, insertIndex);
  }
  public insertDividerSection(docJson: unknown, spec: Record<string, unknown>, insertIndex?: number) {
    return this.call('insertDividerSection', docJson, spec, insertIndex);
  }
  public openExternal(url: string): Promise<void> {
    if (typeof this.raw.openExternal === 'function') {
      return this.call('openExternal', url);
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return Promise.resolve();
  }
  public getAppInfo(): Promise<{ version: string; name: string; repoUrl?: string }> {
    return this.call('getAppInfo');
  }
  public showSaveDialog(options?: { defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null> {
    return this.call('showSaveDialog', options);
  }
  public showOpenDialog(options?: { filters?: { name: string; extensions: string[] }[] }): Promise<string | null> {
    return this.call('showOpenDialog', options);
  }
  public showImportDialog(options?: { filters?: { name: string; extensions: string[] }[] }): Promise<string | null> {
    return this.call('showImportDialog', options);
  }
  public showImportManyDialog(options?: { filters?: { name: string; extensions: string[] }[] }): Promise<string[]> {
    return typeof this.raw.showImportManyDialog === 'function'
      ? this.call('showImportManyDialog', options)
      : Promise.resolve([]);
  }
  public showImportFolderDialog(): Promise<string | null> {
    return typeof this.raw.showImportFolderDialog === 'function'
      ? this.call('showImportFolderDialog')
      : Promise.resolve(null);
  }
  public scanImportFolder(folderPath: string, recursive = true): Promise<ScannedImportFile[]> {
    return typeof this.raw.scanImportFolder === 'function'
      ? this.call('scanImportFolder', folderPath, recursive)
      : Promise.resolve([]);
  }
  public listLocalOrnaments(): Promise<Array<{ id: string; name: string; path: string; format: string; size_bytes: number }>> {
    return typeof this.raw.listLocalOrnaments === 'function'
      ? this.call('listLocalOrnaments')
      : Promise.resolve([]);
  }
  public importLocalOrnament(filePath: string): Promise<unknown> {
    return typeof this.raw.importLocalOrnament === 'function'
      ? this.call('importLocalOrnament', filePath)
      : Promise.resolve(null);
  }
  public getStartupFile(): Promise<string | null> {
    return typeof this.raw.getStartupFile === 'function'
      ? this.call('getStartupFile')
      : Promise.resolve(this.getBootstrap().startupFile ?? null);
  }
  public readImportFile(filePath: string) {
    return this.call('readImportFile', filePath);
  }
  public decompressRaw(dataBase64: string): Promise<string> {
    return this.call('decompressRaw', dataBase64);
  }
  public closeWindow(): Promise<void> {
    return this.call('closeWindow');
  }
  public minimizeWindow(): Promise<void> {
    return this.call('minimizeWindow');
  }
  public maximizeWindow(): Promise<{ success: boolean; isMaximized: boolean }> {
    return this.call('maximizeWindow');
  }
  public isMaximized(): Promise<{ isMaximized: boolean }> {
    return this.call('isMaximized');
  }
  public quitApp(): Promise<void> {
    return this.call('quitApp');
  }
  public onOpenFile(callback: (filePath: string) => void): () => void {
    return typeof this.raw.onOpenFile === 'function' ? this.raw.onOpenFile(callback) : NOOP_UNSUB;
  }
  public readSettings(): Promise<Record<string, string>> {
    return this.call('readSettings');
  }
  public setSetting(key: string, value: string): Promise<{ success: boolean }> {
    return this.call('setSetting', key, value);
  }
  public setSettings(entries: Record<string, string>): Promise<{ success: boolean }> {
    return this.call('setSettings', entries);
  }
  public removeSetting(key: string): Promise<{ success: boolean }> {
    return this.call('removeSetting', key);
  }
  public otzariaGetStatus(checkBridge?: boolean): Promise<OtzariaStatusReport> {
    return typeof this.raw.otzariaGetStatus === 'function'
      ? this.call('otzariaGetStatus', checkBridge)
      : Promise.resolve({
          status: 'not_installed',
          canLaunchDeepLink: false,
          protocolRegistered: false,
          bridgeReachable: false,
          diagnostics: ['otzariaGetStatus unavailable on this host'],
        });
  }
  public otzariaOpenLink(uri: string): Promise<void> {
    return typeof this.raw.otzariaOpenLink === 'function'
      ? this.call('otzariaOpenLink', uri)
      : this.openExternal(uri);
  }
  public otzariaResolveRef(reference: string): Promise<OtzariaResolveResponse> {
    return typeof this.raw.otzariaResolveRef === 'function'
      ? this.call('otzariaResolveRef', reference)
      : Promise.resolve({ bridgeAvailable: false, matches: [] });
  }
  public otzariaBrowsePortable(): Promise<string | null> {
    return typeof this.raw.otzariaBrowsePortable === 'function'
      ? this.call('otzariaBrowsePortable')
      : Promise.resolve(null);
  }
}

export class WebPreviewAdapter implements TokHostBridge {
  public readonly kind: TokHostKind = 'web';
  public readonly isDesktop = false;

  public getBootstrap(): TokHostBootstrap {
    return { platform: 'web', ...readWindowBootstrap() };
  }

  public has(_method: keyof TokHostMethods): boolean {
    return false;
  }

  private unavailable<T = never>(method: string): Promise<T> {
    return Promise.reject(new Error(`Desktop host unavailable (${method})`));
  }

  public sendCommand(): Promise<unknown> {
    return this.unavailable('sendCommand');
  }
  public onEvent(): () => void {
    return NOOP_UNSUB;
  }
  public renderPdfPreview(): Promise<string> {
    return this.unavailable('renderPdfPreview');
  }

  public renderPdf(): Promise<string> {
    return this.unavailable('renderPdf');
  }
  public renderHtml(): Promise<string> {
    return this.unavailable('renderHtml');
  }
  public getRecentLogs(): Promise<string[]> {
    return Promise.resolve([]);
  }
  public openLogsFolder(): Promise<boolean> {
    return Promise.resolve(false);
  }
  public cleanOldLogs(): Promise<number> {
    return Promise.resolve(0);
  }
  public setLogRetention(): Promise<void> {
    return Promise.resolve();
  }
  public checkForUpdates(): Promise<any> {
    return this.unavailable('checkForUpdates');
  }
  public openReleaseUrl(url?: string): Promise<void> {
    if (url) return this.openExternal(url);
    return Promise.resolve();
  }
  public downloadUpdate() {
    return this.unavailable<any>('downloadUpdate');
  }
  public onUpdateDownloadProgress(): () => void {
    return NOOP_UNSUB;
  }
  public applyUpdate() {
    return this.unavailable<any>('applyUpdate');
  }
  public startUpdaterWindow(): Promise<void> {
    return this.unavailable('startUpdaterWindow');
  }
  public inspectOfflineUpdate(): Promise<any> {
    return this.unavailable('inspectOfflineUpdate');
  }
  public scanUsbUpdates(): Promise<any[]> {
    return Promise.resolve([]);
  }
  public getPlugins(): Promise<unknown[]> {
    return Promise.resolve([]);
  }
  public togglePlugin(): Promise<boolean> {
    return Promise.resolve(false);
  }
  public openPluginsFolder(): Promise<void> {
    return Promise.resolve();
  }
  public reloadPlugins(): Promise<unknown[]> {
    return Promise.resolve([]);
  }
  public getPluginSystemStatus() {
    return Promise.resolve({
      isSafeMode: false,
      isSaferActive: false,
      userPluginsDir: '',
      builtinPluginsDir: '',
    });
  }
  public setPluginSafeMode(): Promise<boolean> {
    return Promise.resolve(false);
  }
  public saveDocument() {
    return this.unavailable<any>('saveDocument');
  }
  public openDocument(): Promise<any> {
    return this.unavailable('openDocument');
  }
  public renameDocumentFile() {
    return this.unavailable<any>('renameDocumentFile');
  }
  public getProjectsDir(): Promise<string> {
    return Promise.resolve('');
  }
  public saveDraftRecovery() {
    return Promise.resolve({ success: false });
  }
  public loadDraftRecovery(): Promise<unknown | null> {
    return Promise.resolve(null);
  }
  public clearDraftRecovery() {
    return Promise.resolve({ success: false });
  }
  public typesetDocument() {
    return this.unavailable<any>('typesetDocument');
  }
  public runPreflight() {
    return this.unavailable<any>('runPreflight');
  }
  public applyPreflightWaivers() {
    return this.unavailable<any>('applyPreflightWaivers');
  }
  public inspectFont() {
    return this.unavailable<any>('inspectFont');
  }
  public installFont() {
    return this.unavailable<any>('installFont');
  }
  public listUserFonts() {
    return Promise.resolve([]);
  }
  public listSystemFonts(): Promise<string[]> {
    return Promise.resolve([]);
  }
  public configureHeadingNumbering(): Promise<unknown> {
    return this.unavailable('configureHeadingNumbering');
  }
  public reorderHeading(): Promise<unknown> {
    return this.unavailable('reorderHeading');
  }
  public insertHeading(): Promise<unknown> {
    return this.unavailable('insertHeading');
  }
  public deleteHeading(): Promise<unknown> {
    return this.unavailable('deleteHeading');
  }
  public recalculateHeadingNumbers(): Promise<unknown> {
    return this.unavailable('recalculateHeadingNumbers');
  }
  public insertDedicationSection() {
    return this.unavailable<any>('insertDedicationSection');
  }
  public insertDividerSection() {
    return this.unavailable<any>('insertDividerSection');
  }
  public openExternal(url: string): Promise<void> {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return Promise.resolve();
  }
  public getAppInfo(): Promise<{ version: string; name: string; repoUrl?: string }> {
    return Promise.resolve({ version: '', name: 'TypesetOK (TOK)' });
  }
  public showSaveDialog(): Promise<string | null> {
    return Promise.resolve(null);
  }
  public showOpenDialog(): Promise<string | null> {
    return Promise.resolve(null);
  }
  public showImportDialog(): Promise<string | null> {
    return Promise.resolve(null);
  }
  public showImportManyDialog(): Promise<string[]> {
    return Promise.resolve([]);
  }
  public showImportFolderDialog(): Promise<string | null> {
    return Promise.resolve(null);
  }
  public scanImportFolder(): Promise<ScannedImportFile[]> {
    return Promise.resolve([]);
  }
  public getStartupFile(): Promise<string | null> {
    return Promise.resolve(this.getBootstrap().startupFile ?? null);
  }
  public readImportFile() {
    return this.unavailable<any>('readImportFile');
  }
  public decompressRaw(): Promise<string> {
    return this.unavailable('decompressRaw');
  }
  public closeWindow(): Promise<void> {
    return Promise.resolve();
  }
  public minimizeWindow(): Promise<void> {
    return Promise.resolve();
  }
  public maximizeWindow(): Promise<{ success: boolean; isMaximized: boolean }> {
    return Promise.resolve({ success: false, isMaximized: false });
  }
  public isMaximized(): Promise<{ isMaximized: boolean }> {
    return Promise.resolve({ isMaximized: false });
  }
  public quitApp(): Promise<void> {
    return Promise.resolve();
  }
  public onOpenFile(): () => void {
    return NOOP_UNSUB;
  }
  public readSettings(): Promise<Record<string, string>> {
    return Promise.resolve({});
  }
  public setSetting(): Promise<{ success: boolean }> {
    return Promise.resolve({ success: false });
  }
  public setSettings(): Promise<{ success: boolean }> {
    return Promise.resolve({ success: false });
  }
  public removeSetting(): Promise<{ success: boolean }> {
    return Promise.resolve({ success: false });
  }
  public otzariaGetStatus(): Promise<OtzariaStatusReport> {
    return Promise.resolve({
      status: 'not_installed',
      canLaunchDeepLink: false,
      protocolRegistered: false,
      bridgeReachable: false,
      diagnostics: ['Web preview environment'],
    });
  }
  public otzariaOpenLink(uri: string): Promise<void> {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(uri, '_blank', 'noopener,noreferrer');
    }
    return Promise.resolve();
  }
  public otzariaResolveRef(): Promise<OtzariaResolveResponse> {
    return Promise.resolve({ bridgeAvailable: false, matches: [] });
  }
  public otzariaBrowsePortable(): Promise<string | null> {
    return Promise.resolve(null);
  }
}

let explicitBridge: TokHostBridge | null = null;
let cachedElectronRaw: unknown = null;
let cachedElectronAdapter: ElectronHostAdapter | null = null;
let cachedTauriRaw: unknown = null;
let cachedTauriAdapter: TauriHostAdapter | null = null;
const webPreviewAdapter = new WebPreviewAdapter();

/** Injects a custom host bridge (e.g. TauriHostAdapter or test stub). Pass `null` to restore auto-detection. */
export function setHostBridge(bridge: TokHostBridge | null): void {
  explicitBridge = bridge;
}

/** Resolves the active host bridge for the current runtime environment. */
export function getHostBridge(): TokHostBridge {
  if (explicitBridge) {
    return explicitBridge;
  }

  const win = typeof window !== 'undefined' ? (window as any) : undefined;
  const g = typeof globalThis !== 'undefined' ? (globalThis as any) : undefined;
  const raw = win?.tokIpc ?? g?.tokIpc;

  if (raw && typeof raw === 'object') {
    if (raw !== cachedElectronRaw || !cachedElectronAdapter) {
      cachedElectronRaw = raw;
      cachedElectronAdapter = new ElectronHostAdapter(raw);
    }
    cachedTauriRaw = null;
    cachedTauriAdapter = null;
    return cachedElectronAdapter;
  }

  const tauriInternals = win?.__TAURI_INTERNALS__ ?? g?.__TAURI_INTERNALS__;
  if (tauriInternals && typeof tauriInternals === 'object' && typeof tauriInternals.invoke === 'function') {
    if (tauriInternals !== cachedTauriRaw || !cachedTauriAdapter) {
      cachedTauriRaw = tauriInternals;
      cachedTauriAdapter = new TauriHostAdapter();
    }
    cachedElectronRaw = null;
    cachedElectronAdapter = null;
    return cachedTauriAdapter;
  }

  cachedElectronRaw = null;
  cachedElectronAdapter = null;
  cachedTauriRaw = null;
  cachedTauriAdapter = null;
  return webPreviewAdapter;
}
