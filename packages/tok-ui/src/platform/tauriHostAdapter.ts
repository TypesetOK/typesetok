/**
 * Tauri v2 host adapter for TypesetOK.
 *
 * Bridges `TokHostBridge` calls to Rust `#[tauri::command]` invocations and
 * Tauri backend event listeners without touching `window.__TAURI_INTERNALS__`
 * at module evaluation time, keeping Node-based unit tests runnable without a
 * DOM or WebView.
 */

import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  readWindowBootstrap,
  type TokHostBootstrap,
  type TokHostBridge,
  type TokHostKind,
  type TokHostMethods,
  type TokUpdateDownloadProgress,
} from './hostBridge.js';

export interface TauriRuntimeApi {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: <T = unknown>(
    event: string,
    handler: (event: { payload: T }) => void
  ) => Promise<UnlistenFn>;
}

const DEFAULT_TAURI_RUNTIME: TauriRuntimeApi = {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) =>
    tauriInvoke<T>(cmd, args),
  listen: <T = unknown>(
    event: string,
    handler: (event: { payload: T }) => void
  ) => tauriListen<T>(event, handler),
};

const ALL_TAURI_HOST_METHODS: ReadonlySet<keyof TokHostMethods> = new Set<keyof TokHostMethods>([
  'sendCommand',
  'onEvent',
  'renderPdf',
  'renderPdfPreview',
  'renderHtml',
  'getRecentLogs',
  'openLogsFolder',
  'cleanOldLogs',
  'setLogRetention',
  'getStartupHealth',
  'acknowledgeStartupHealth',
  'logClientError',
  'getDiagnosticLogText',
  'checkForUpdates',
  'openReleaseUrl',
  'downloadUpdate',
  'onUpdateDownloadProgress',
  'applyUpdate',
  'startUpdaterWindow',
  'inspectOfflineUpdate',
  'scanUsbUpdates',
  'getPlugins',
  'listPrepressPlugins',
  'runPrepressPlugins',
  'togglePlugin',
  'openPluginsFolder',
  'reloadPlugins',
  'getPluginSystemStatus',
  'setPluginSafeMode',
  'saveDocument',
  'openDocument',
  'closeDocument',
  'printDocument',
  'getPathVolumeInfo',
  'resolveRecentDocument',
  'renameDocumentFile',
  'getProjectsDir',
  'saveDraftRecovery',
  'loadDraftRecovery',
  'clearDraftRecovery',
  'typesetDocument',
  'runPreflight',
  'applyPreflightWaivers',
  'inspectFont',
  'installFont',
  'listUserFonts',
  'listSystemFonts',
  'configureHeadingNumbering',
  'reorderHeading',
  'insertHeading',
  'deleteHeading',
  'recalculateHeadingNumbers',
  'insertDedicationSection',
  'insertDividerSection',
  'insertTocSection',
  'insertIndexAppendix',
  'openExternal',
  'getAppInfo',
  'showSaveDialog',
  'showOpenDialog',
  'showImportDialog',
  'showImportManyDialog',
  'showImportFolderDialog',
  'scanImportFolder',
  'listLocalOrnaments',
  'importLocalOrnament',
  'importImageAsset',
  'zayitGetStatus',
  'getSystemReport',
  'getStartupFile',
  'getStartupAction',
  'readImportFile',
  'importDocxFile',
  'decompressRaw',
  'closeWindow',
  'minimizeWindow',
  'maximizeWindow',
  'isMaximized',
  'quitApp',
  'onOpenFile',
  'readSettings',
  'setSetting',
  'setSettings',
  'removeSetting',
  'vocalizeText',
  'stripNikud',
  'vocalizeWordCandidates',
  'translateGetConfig',
  'translateTestConnection',
  'translateText',
  'translateParagraphs',
  'translateDocxFile',
  'translatePdfFile',
  'otzariaGetStatus',
  'otzariaOpenLink',
  'otzariaResolveRef',
  'otzariaBrowsePortable',
  'aiGetConfig',
  'aiTestConnection',
  'aiRunTask',
  'aiGetCapabilities',
  'aiValidateIr',
  'aiPlanCommands',
  'aiRunTaskStream',
  'aiPlanCommandsStream',
  'aiRunTool',
  'aiOnStream',
  'aiCancel',
  'agentApiGetStatus',
  'agentApiConfigure',
  'agentApiRotateToken',
  'agentApiUpdateSnapshot',
  'agentApiRespondWriteApproval',
  'agentApiRevokeApproval',
  'agentApiGetAuditLog',
]);

type RenderInputPayload =
  | string
  | {
      inputPath?: string;
      document?: unknown;
      outputPath?: string;
      options?: unknown;
      assetsFrom?: string;
    };

function normalizeRenderPayload(
  input: RenderInputPayload,
  outputPath?: string
): Record<string, unknown> {
  if (typeof input === 'string') {
    return {
      inputPath: input,
      ...(outputPath !== undefined ? { outputPath } : {}),
    };
  }
  const base = input && typeof input === 'object' ? { ...input } : {};
  if (base.outputPath === undefined && outputPath !== undefined) {
    base.outputPath = outputPath;
  }
  return base;
}

export class TauriHostAdapter implements TokHostBridge {
  public readonly kind: TokHostKind = 'tauri';
  public readonly isDesktop = true;
  private readonly runtime: TauriRuntimeApi;
  private readonly explicitMethods?: ReadonlySet<keyof TokHostMethods>;

  constructor(
    runtime: TauriRuntimeApi = DEFAULT_TAURI_RUNTIME,
    supportedMethods?: ReadonlySet<keyof TokHostMethods>
  ) {
    this.runtime = runtime;
    this.explicitMethods = supportedMethods;
  }

  public getBootstrap(): TokHostBootstrap {
    return { platform: 'tauri', ...readWindowBootstrap() };
  }

  public has(method: keyof TokHostMethods): boolean {
    if (this.explicitMethods) {
      return this.explicitMethods.has(method);
    }
    const caps = readWindowBootstrap().capabilities;
    if (caps) {
      return caps.includes(method);
    }
    return ALL_TAURI_HOST_METHODS.has(method);
  }

  private invokeCmd<T = any>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    return this.runtime.invoke<T>(cmd, args);
  }

  private subscribe<T>(eventName: string, callback: (payload: T) => void): () => void {
    let disposed = false;
    let unlistenFn: UnlistenFn | null = null;

    void this.runtime
      .listen<T>(eventName, (event) => {
        if (!disposed) {
          callback(event.payload);
        }
      })
      .then((unlisten) => {
        if (disposed) {
          try {
            unlisten();
          } catch (err) {
            console.warn(`[TAURI] Deferred unlisten failed for ${eventName}:`, err);
          }
          return;
        }
        unlistenFn = unlisten;
      })
      .catch((err) => {
        console.warn(`[TAURI] Failed to subscribe to ${eventName}:`, err);
      });

    return () => {
      disposed = true;
      if (unlistenFn) {
        try {
          unlistenFn();
        } catch (err) {
          console.warn(`[TAURI] Unlisten failed for ${eventName}:`, err);
        }
        unlistenFn = null;
      }
    };
  }

  public sendCommand(cmd: unknown): Promise<unknown> {
    return this.invokeCmd('tok_send_command', { cmd });
  }

  public onEvent(callback: (event: unknown) => void): () => void {
    return this.subscribe('tok:event', callback);
  }

  public renderPdf(input: RenderInputPayload, outputPath?: string): Promise<string> {
    return this.invokeCmd('tok_render_pdf', {
      payload: normalizeRenderPayload(input, outputPath),
    });
  }

  public renderPdfPreview(input: RenderInputPayload): Promise<string> {
    return this.invokeCmd('tok_render_pdf_preview', {
      payload: normalizeRenderPayload(input),
    });
  }

  public renderHtml(input: RenderInputPayload, outputPath?: string): Promise<string> {
    return this.invokeCmd('tok_render_html', {
      payload: normalizeRenderPayload(input, outputPath),
    });
  }

  // Logger
  public getRecentLogs(): Promise<string[]> {
    return this.invokeCmd('tok_get_recent_logs');
  }
  public openLogsFolder(): Promise<boolean> {
    return this.invokeCmd('tok_open_logs_folder');
  }
  public cleanOldLogs(days?: number): Promise<number> {
    return this.invokeCmd('tok_clean_old_logs', { days });
  }
  public setLogRetention(days: number): Promise<void> {
    return this.invokeCmd('tok_set_log_retention', { days });
  }
  public getStartupHealth(): Promise<import('./hostBridge.js').StartupHealthReport | null> {
    return this.invokeCmd('tok_get_startup_health');
  }
  public acknowledgeStartupHealth(): Promise<void> {
    return this.invokeCmd('tok_acknowledge_startup_health');
  }
  public logClientError(level: 'info' | 'warn' | 'error', message: string): Promise<void> {
    return this.invokeCmd('tok_log_client_error', { level, message });
  }
  public getDiagnosticLogText(limit?: number): Promise<string> {
    return this.invokeCmd('tok_get_diagnostic_log_text', { limit });
  }

  // Updater
  public checkForUpdates(): Promise<any> {
    return this.invokeCmd('tok_check_for_updates');
  }
  public openReleaseUrl(url?: string): Promise<void> {
    return this.invokeCmd('tok_open_release_url', { url });
  }
  public downloadUpdate(
    downloadUrl: string,
    expectedSha256?: string
  ): Promise<{ success: boolean; filePath?: string; fileSize?: number; sha256?: string; checksumVerified?: boolean; error?: string }> {
    return this.invokeCmd('tok_download_update', { downloadUrl, expectedSha256 });
  }
  public onUpdateDownloadProgress(callback: (data: TokUpdateDownloadProgress) => void): () => void {
    return this.subscribe('tok:update-download-progress', callback);
  }
  public applyUpdate(filePath: string, silent?: boolean): Promise<{ success: boolean; error?: string }> {
    return this.invokeCmd('tok_apply_update', { filePath, silent });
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
    return this.invokeCmd('tok_start_updater_window', { task });
  }
  public inspectOfflineUpdate(filePath: string): Promise<any> {
    return this.invokeCmd('tok_inspect_offline_update', { filePath });
  }
  public scanUsbUpdates(): Promise<any[]> {
    return this.invokeCmd('tok_scan_usb_updates');
  }

  // Plugins
  public getPlugins(): Promise<unknown[]> {
    return this.invokeCmd('tok_get_plugins');
  }
  public listPrepressPlugins(): Promise<unknown[]> {
    return this.invokeCmd('tok_list_prepress_plugins');
  }
  public runPrepressPlugins(docJson: unknown): Promise<{ document: unknown; transactionsCount: number }> {
    return this.invokeCmd('tok_run_prepress_plugins', { docJson });
  }
  public togglePlugin(pluginId: string, enabled: boolean): Promise<boolean> {
    return this.invokeCmd('tok_toggle_plugin', { pluginId, enabled });
  }
  public openPluginsFolder(): Promise<void> {
    return this.invokeCmd('tok_open_plugins_folder');
  }
  public reloadPlugins(): Promise<unknown[]> {
    return this.invokeCmd('tok_reload_plugins');
  }
  public getPluginSystemStatus(): Promise<{
    isSafeMode: boolean;
    isSaferActive: boolean;
    userPluginsDir: string;
    builtinPluginsDir: string;
  }> {
    return this.invokeCmd('tok_get_plugin_system_status');
  }
  public setPluginSafeMode(enabled: boolean): Promise<boolean> {
    return this.invokeCmd('tok_set_plugin_safe_mode', { enabled });
  }

  // Document Storage & Typesetting
  public saveDocument(payload: {
    document: unknown;
    filePath: string;
    assetsFrom?: string;
  }): Promise<{ success: boolean; filePath: string }> {
    return this.invokeCmd('tok_save_document', { payload });
  }
  public openDocument(filePath: string): Promise<any> {
    return this.invokeCmd('tok_open_document', { filePath });
  }
  public renameDocumentFile(payload: {
    oldPath: string;
    newPath: string;
  }): Promise<{ success: boolean; filePath?: string; error?: string }> {
    return this.invokeCmd('tok_rename_document_file', { payload });
  }
  public getProjectsDir(): Promise<string> {
    return this.invokeCmd('tok_get_projects_dir');
  }
  public saveDraftRecovery(snapshot: unknown): Promise<{ success: boolean }> {
    return this.invokeCmd('tok_save_draft_recovery', { snapshot });
  }
  public loadDraftRecovery(docKey?: string): Promise<unknown | null> {
    return this.invokeCmd('tok_load_draft_recovery', docKey ? { docKey } : {});
  }
  public clearDraftRecovery(docKey?: string): Promise<{ success: boolean }> {
    return this.invokeCmd('tok_clear_draft_recovery', docKey ? { docKey } : {});
  }
  // Rust-backed transactional Undo / Redo
  public applyTransaction(payload: {
    transaction: { description: string; operations: unknown[]; [key: string]: unknown };
    coalesce?: boolean;
    retypeset?: boolean;
    viewportPage?: number;
    viewportRadius?: number;
  }): Promise<{ success: boolean; canUndo: boolean; canRedo: boolean; pages?: unknown }> {
    return this.invokeCmd('tok_apply_transaction', { payload });
  }
  public undoTransaction(): Promise<{
    success: boolean;
    canUndo: boolean;
    canRedo: boolean;
    pages?: unknown;
  }> {
    return this.invokeCmd('tok_undo');
  }
  public redoTransaction(): Promise<{
    success: boolean;
    canUndo: boolean;
    canRedo: boolean;
    pages?: unknown;
  }> {
    return this.invokeCmd('tok_redo');
  }
  public canUndoRedo(): Promise<[boolean, boolean]> {
    return this.invokeCmd('tok_can_undo_redo');
  }
  public typesetDocument(
    payload:
      | {
          document?: unknown;
          inputPath?: string;
          assetsFrom?: string;
          withPreflight?: boolean;
          incremental?: boolean;
          modifiedNodeId?: string;
          viewportPage?: number;
          viewportRadius?: number;
          /** Export format id ('pdfx1a' | 'pdfx4' | 'pdf') the print check is evaluated against. */
          preflightStandard?: string;
          preflightBleed?: boolean;
        }
      | unknown
  ): Promise<{ success: boolean; layoutJson?: string; pages?: any[]; preflight?: any }> {
    return this.invokeCmd('tok_typeset_document', { payload });
  }
  public runPreflight(payload: {
    document?: unknown;
    inputPath?: string;
    assetsFrom?: string;
    standard?: string;
    bleed?: boolean;
  }): Promise<{ success: boolean; report?: unknown; error?: string }> {
    return this.invokeCmd('tok_run_preflight', { payload });
  }
  public applyPreflightWaivers(
    reportJson: unknown,
    waivers: Array<{ code: string; reason: string }>
  ): Promise<unknown> {
    return this.invokeCmd('tok_apply_preflight_waivers', { reportJson, waivers });
  }

  // Font Inspection, Installation & System Discovery
  public inspectFont(fontPath: string): Promise<{ valid: boolean; error?: string; message?: string; report?: any }> {
    return this.invokeCmd('tok_inspect_font', { fontPath });
  }
  public installFont(
    fontPath: string
  ): Promise<{ success: boolean; path?: string; error?: string; message?: string; report?: any; base64Data?: string; assetUrl?: string }> {
    return this.invokeCmd('tok_install_font', { fontPath });
  }
  public listUserFonts(): Promise<{ fileName: string; path: string; base64Data?: string; assetUrl?: string; report?: any }[]> {
    return this.invokeCmd('tok_list_user_fonts');
  }
  public listSystemFonts(): Promise<string[]> {
    return this.invokeCmd('tok_list_system_fonts');
  }

  // Heading & Outline Numbering
  public configureHeadingNumbering(config: unknown): Promise<unknown> {
    return this.invokeCmd('tok_configure_heading_numbering', { config });
  }
  public reorderHeading(payload: {
    nodeId: string;
    newParentId?: string;
    targetIndex: number;
    config?: unknown;
  }): Promise<unknown> {
    return this.invokeCmd('tok_reorder_heading', { payload });
  }
  public insertHeading(payload: {
    parentId?: string;
    targetIndex: number;
    node: unknown;
    config?: unknown;
  }): Promise<unknown> {
    return this.invokeCmd('tok_insert_heading', { payload });
  }
  public deleteHeading(payload: { nodeId: string; config?: unknown }): Promise<unknown> {
    return this.invokeCmd('tok_delete_heading', { payload });
  }
  public recalculateHeadingNumbers(payload?: { outline?: unknown; config?: unknown }): Promise<unknown> {
    return this.invokeCmd('tok_recalculate_heading_numbers', { payload });
  }
  public insertDedicationSection(
    docJson: unknown,
    spec: Record<string, unknown>,
    insertIndex?: number
  ): Promise<unknown> {
    return this.invokeCmd('tok_insert_dedication_section', { docJson, spec, insertIndex });
  }
  public insertDividerSection(
    docJson: unknown,
    spec: Record<string, unknown>,
    insertIndex?: number
  ): Promise<unknown> {
    return this.invokeCmd('tok_insert_divider_section', { docJson, spec, insertIndex });
  }

  // System & Utilities
  public openExternal(url: string): Promise<void> {
    return this.invokeCmd('tok_open_external', { url });
  }
  public getAppInfo(): Promise<{ version: string; name: string; repoUrl?: string }> {
    return this.invokeCmd('tok_get_app_info');
  }
  public showSaveDialog(options?: {
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null> {
    return this.invokeCmd('tok_show_save_dialog', { options });
  }
  public showOpenDialog(options?: {
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null> {
    return this.invokeCmd('tok_show_open_dialog', { options });
  }
  public showImportDialog(options?: {
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null> {
    return this.invokeCmd('tok_show_import_dialog', { options });
  }
  public showImportManyDialog(options?: {
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string[]> {
    return this.invokeCmd('tok_show_import_many_dialog', { options });
  }
  public showImportFolderDialog(): Promise<string | null> {
    return this.invokeCmd('tok_show_import_folder_dialog');
  }
  public scanImportFolder(folderPath: string, recursive = true) {
    return this.invokeCmd('tok_scan_import_folder', { folderPath, recursive });
  }
  public listLocalOrnaments() {
    return this.invokeCmd<Array<{ id: string; name: string; path: string; format: string; size_bytes: number }>>('tok_list_local_ornaments');
  }
  public importLocalOrnament(filePath: string) {
    return this.invokeCmd('tok_import_local_ornament', { filePath });
  }
  public getStartupFile(): Promise<string | null> {
    if (!this.has('getStartupFile')) {
      return Promise.resolve(this.getBootstrap().startupFile ?? null);
    }
    return this.invokeCmd('tok_get_startup_file');
  }
  public getStartupAction(): Promise<string | null> {
    if (!this.has('getStartupAction')) {
      return Promise.resolve(this.getBootstrap().startupAction ?? null);
    }
    return this.invokeCmd('tok_get_startup_action');
  }
  public readImportFile(filePath: string): Promise<{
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
  }> {
    return this.invokeCmd('tok_read_import_file', { filePath });
  }
  public decompressRaw(dataBase64: string): Promise<string> {
    return this.invokeCmd('tok_decompress_raw', { dataBase64 });
  }
  public importDocxFile(
    filePath: string,
    options?: {
      title?: string;
      footnoteNumbering?: 'hebrew' | 'numeric';
      applyPageSettings?: boolean;
      preserveTrackedInsertions?: boolean;
    }
  ): Promise<{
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
  }> {
    return this.invokeCmd('tok_import_docx_file', { filePath, options });
  }
  public closeWindow(): Promise<void> {
    return this.invokeCmd('tok_close_window');
  }
  public minimizeWindow(): Promise<void> {
    return this.invokeCmd('tok_minimize_window');
  }
  public maximizeWindow(): Promise<{ success: boolean; isMaximized: boolean }> {
    return this.invokeCmd('tok_maximize_window');
  }
  public isMaximized(): Promise<{ isMaximized: boolean }> {
    return this.invokeCmd('tok_is_maximized');
  }
  public quitApp(): Promise<void> {
    return this.invokeCmd('tok_quit_app');
  }
  public async setDirty(dirty: boolean): Promise<void> {
    await this.invokeCmd('tok_set_dirty', { dirty });
  }
  public onOpenFile(callback: (filePath: string) => void): () => void {
    return this.subscribe('tok:open-file', callback);
  }

  // Host-backed Persistent Settings
  public readSettings(): Promise<Record<string, string>> {
    return this.invokeCmd('tok_read_settings');
  }
  public setSetting(key: string, value: string): Promise<{ success: boolean }> {
    return this.invokeCmd('tok_set_setting', { key, value });
  }
  public setSettings(entries: Record<string, string>): Promise<{ success: boolean }> {
    return this.invokeCmd('tok_set_settings', { entries });
  }
  public removeSetting(key: string): Promise<{ success: boolean }> {
    return this.invokeCmd('tok_remove_setting', { key });
  }

  // Offline Non-AI Hebrew & Lashon HaKodesh Nakdan
  public vocalizeText(
    text: string,
    options?: {
      onlyUnvocalized?: boolean;
      mode?: 'lashonHaKodesh' | 'modernHebrew';
      preserveAcronyms?: boolean;
      qamatsQatan?: boolean;
      markShevaNa?: boolean;
      shevaNaMode?: 'ss06' | 'unicode05c8';
      exceptions?: Record<string, string>;
    }
  ) {
    return this.invokeCmd<{
      text: string;
      tokens: Array<{
        original: string;
        vocalized: string;
        isHebrewWord: boolean;
        isAmbiguous: boolean;
        candidates: string[];
        isAcronym?: boolean;
        confidence?: number;
        clauseIndex?: number;
        reason?: string;
        shevaNaOffsets?: number[];
      }>;
      wordsVocalized: number;
      ambiguousWords: number;
      acronymsPreserved?: number;
      clausesCount?: number;
    }>('tok_vocalize_text', { text, options });
  }

  public stripNikud(text: string): Promise<string> {
    return this.invokeCmd<string>('tok_strip_nikud', { text });
  }

  public vocalizeWordCandidates(word: string): Promise<string[]> {
    return this.invokeCmd<string[]>('tok_vocalize_word_candidates', { word });
  }

  public translateGetConfig() {
    return this.invokeCmd<{
      provider: 'google_translate' | 'deepl' | 'azure' | 'libretranslate' | 'openai_compatible' | 'anthropic' | 'gemini' | 'use_ai_config';
      baseUrl: string;
      model: string;
      region: string;
      hasApiKey: boolean;
      apiKeyHint?: string | null;
      aiConfigReady: boolean;
      aiProviderLabel: string;
      saferMode: boolean;
    }>('tok_translate_get_config');
  }

  public translateTestConnection() {
    return this.invokeCmd<{
      ok: boolean;
      provider: 'google_translate' | 'deepl' | 'azure' | 'libretranslate' | 'openai_compatible' | 'anthropic' | 'gemini' | 'use_ai_config';
      sampleOutput?: string | null;
      error?: string | null;
    }>('tok_translate_test_connection');
  }

  public translateText(
    text: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) {
    return this.invokeCmd<{
      text: string;
      wordsTranslated: number;
      detectedSourceLang: 'auto' | 'he' | 'en';
    }>('tok_translate_text', { text, options });
  }

  public translateParagraphs(
    paragraphs: Array<{ text: string; spans?: unknown[] }>,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) {
    return this.invokeCmd<{
      paragraphs: Array<{ text: string; spans: unknown[]; wordsTranslated: number }>;
      totalWordsTranslated: number;
      detectedSourceLang: 'auto' | 'he' | 'en';
      elapsedMs: number;
    }>('tok_translate_paragraphs', { paragraphs, options });
  }

  public translateDocxFile(
    inputPath: string,
    outputPath: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) {
    return this.invokeCmd<{
      inputPath: string;
      outputPath: string;
      format: string;
      paragraphsProcessed: number;
      uniqueSegments: number;
      cacheHits: number;
      wordsTranslated: number;
      pagesCount: number;
      elapsedMs: number;
      detectedSourceLang: 'auto' | 'he' | 'en';
    }>('tok_translate_docx_file', { inputPath, outputPath, options });
  }

  public translatePdfFile(
    inputPath: string,
    outputPath: string,
    options?: {
      sourceLang?: 'auto' | 'he' | 'en';
      targetLang?: 'he' | 'en';
      preserveSacredNames?: boolean;
      preserveNumbersAndCitations?: boolean;
      glossary?: Array<{ source: string; target: string }>;
    }
  ) {
    return this.invokeCmd<{
      inputPath: string;
      outputPath: string;
      format: string;
      paragraphsProcessed: number;
      uniqueSegments: number;
      cacheHits: number;
      wordsTranslated: number;
      pagesCount: number;
      elapsedMs: number;
      detectedSourceLang: 'auto' | 'he' | 'en';
    }>('tok_translate_pdf_file', { inputPath, outputPath, options });
  }

  public otzariaGetStatus(checkBridge?: boolean) {
    return this.invokeCmd<import('./hostBridge.js').OtzariaStatusReport>('tok_otzaria_get_status', {
      checkBridge,
    });
  }

  public otzariaOpenLink(uri: string) {
    return this.invokeCmd<void>('tok_otzaria_open_link', { uri });
  }

  public otzariaResolveRef(reference: string) {
    return this.invokeCmd<import('./hostBridge.js').OtzariaResolveResponse>('tok_otzaria_resolve_ref', {
      reference,
    });
  }

  public otzariaBrowsePortable() {
    return this.invokeCmd<string | null>('tok_otzaria_browse_portable');
  }

  public aiGetConfig() {
    return this.invokeCmd<import('./hostBridge.js').AiConfigView>('tok_ai_get_config');
  }

  public aiTestConnection(payload?: import('./hostBridge.js').AiConnectionRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiConnectionStatus>('tok_ai_test_connection', {
      payload: payload ?? null,
    });
  }

  public aiRunTask(payload: import('./hostBridge.js').AiRunRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiRunResponse>('tok_ai_run_task', {
      payload,
    });
  }

  public aiGetCapabilities() {
    return this.invokeCmd<Record<string, unknown>>('tok_ai_get_capabilities');
  }

  public aiValidateIr(rawJson: string) {
    return this.invokeCmd<import('./hostBridge.js').AiIrValidationResult>('tok_ai_validate_ir', {
      rawJson,
    });
  }

  public aiPlanCommands(payload: import('./hostBridge.js').AiCommandPlanRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiCommandPlanResponse>('tok_ai_plan_commands', {
      payload,
    });
  }

  public aiRunTaskStream(payload: import('./hostBridge.js').AiRunRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiRunResponse>('tok_ai_run_task_stream', {
      payload,
    });
  }

  public aiPlanCommandsStream(payload: import('./hostBridge.js').AiCommandPlanRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiCommandPlanResponse>('tok_ai_plan_commands_stream', {
      payload,
    });
  }

  public aiRunTool(payload: import('./hostBridge.js').AiToolCallRequest) {
    return this.invokeCmd<import('./hostBridge.js').AiToolCallResponse>('tok_ai_run_tool', {
      payload,
    });
  }

  public aiOnStream(cb: (event: import('./hostBridge.js').AiStreamEvent) => void): () => void {
    let active = true;
    let unlisten: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<import('./hostBridge.js').AiStreamEvent>('tok:ai-stream', (ev) => {
          if (active && ev?.payload) cb(ev.payload);
        })
      )
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }

  public aiCancel(requestId: string) {
    return this.invokeCmd<boolean>('tok_ai_cancel', { requestId });
  }

  public agentApiGetStatus() {
    return this.invokeCmd<import('./hostBridge.js').AgentApiStatus>('tok_agent_api_get_status');
  }

  public agentApiConfigure(payload: import('./hostBridge.js').AgentApiConfigureRequest) {
    return this.invokeCmd<import('./hostBridge.js').AgentApiStatus>('tok_agent_api_configure', {
      payload,
    });
  }

  public agentApiRotateToken() {
    return this.invokeCmd<string>('tok_agent_api_rotate_token');
  }

  public agentApiUpdateSnapshot(snapshot: Record<string, unknown>) {
    return this.invokeCmd<void>('tok_agent_api_update_snapshot', { snapshot });
  }

  public agentApiRespondWriteApproval(
    requestId: string,
    approved: boolean,
    decision?: 'once' | 'session' | 'token' | 'deny'
  ) {
    return this.invokeCmd<boolean>('tok_agent_api_respond_write_approval', {
      requestId,
      approved,
      decision: decision ?? null,
    });
  }

  public agentApiRevokeApproval() {
    return this.invokeCmd<import('./hostBridge.js').AgentApiStatus>('tok_agent_api_revoke_approval');
  }

  public agentApiGetAuditLog() {
    return this.invokeCmd<import('./hostBridge.js').AgentAuditEntry[]>('tok_agent_api_get_audit_log');
  }

  public generateToc(
    docJson: unknown,
    config: import('./hostBridge.js').TocConfigPayload
  ) {
    return this.invokeCmd<import('./hostBridge.js').TocPreviewPayload>('tok_generate_toc', {
      docJson,
      config,
    });
  }

  public insertTocSection(
    docJson: unknown,
    config: import('./hostBridge.js').TocConfigPayload,
    insertIndex?: number
  ) {
    return this.invokeCmd<{ document: unknown; entries: import('./hostBridge.js').TocEntryPayload[] }>(
      'tok_insert_toc_section',
      { docJson, config, insertIndex }
    );
  }

  public generateIndexes(
    docJson: unknown,
    config: import('./hostBridge.js').IndexAppendixConfigPayload
  ) {
    return this.invokeCmd<import('./hostBridge.js').IndexAppendixReportPayload>(
      'tok_generate_indexes',
      { docJson, config }
    );
  }

  public insertIndexAppendix(
    docJson: unknown,
    config: import('./hostBridge.js').IndexAppendixConfigPayload
  ) {
    return this.invokeCmd<{
      document: unknown;
      report: import('./hostBridge.js').IndexAppendixReportPayload;
    }>('tok_insert_index_appendix', { docJson, config });
  }

  public proofreadSacredText(
    docJson: unknown,
    options?: import('./hostBridge.js').ProofreadOptionsPayload
  ) {
    return this.invokeCmd<import('./hostBridge.js').SacredProofIssuePayload[]>(
      'tok_proofread_sacred_text',
      { docJson, options }
    );
  }

  public otzariaVerifyDocument(docJson: unknown) {
    return this.invokeCmd<import('./hostBridge.js').OtzariaVerifyReportPayload>(
      'tok_otzaria_verify_document',
      { docJson }
    );
  }

  public visualDiffDocuments(baselineDocJson: unknown, currentDocJson: unknown) {
    return this.invokeCmd<import('./hostBridge.js').VisualDiffReportPayload>(
      'tok_visual_diff_documents',
      { baselineDocJson, currentDocJson }
    );
  }

  public exportEpub3(
    docJson: unknown,
    outputPath: string,
    options?: {
      title?: string;
      author?: string;
      language?: string;
      preserveNikud?: boolean;
      clickableFootnotes?: boolean;
    }
  ) {
    return this.invokeCmd<{
      outputPath: string;
      chaptersCount: number;
      footnotesCount: number;
      bytesWritten: number;
    }>('tok_export_epub3', { docJson, outputPath, options });
  }

  public closeDocument() {
    return this.invokeCmd<{ success: boolean }>('tok_close_document');
  }

  public printDocument(payload: { document?: unknown; inputPath?: string; assetsFrom?: string; options?: Record<string, unknown> }) {
    return this.invokeCmd<{ success: boolean; mode: string; tempPath?: string }>('tok_print_document', { payload });
  }

  public getPathVolumeInfo(path: string) {
    return this.invokeCmd<{ volumeSerial: string | null; relativePath: string | null }>('tok_get_path_volume_info', { path });
  }

  public resolveRecentDocument(filePath: string, volumeSerial?: string | null, relativePath?: string | null) {
    return this.invokeCmd<{ resolved: boolean; filePath: string; relocated: boolean }>('tok_resolve_recent_document', {
      filePath,
      volumeSerial: volumeSerial ?? null,
      relativePath: relativePath ?? null,
    });
  }

  public importImageAsset(filePath: string) {
    return this.invokeCmd<{ assetPath: string; name: string; fileName: string; format: string; sizeBytes: number; previewUrl: string }>('tok_import_image_asset', { filePath });
  }

  public zayitGetStatus() {
    return this.invokeCmd<{ protocolRegistered: boolean; scheme: string }>('tok_zayit_get_status');
  }

  public getSystemReport() {
    return this.invokeCmd<Record<string, unknown>>('tok_get_system_report');
  }

  public runOfflineOcr(
    filePath: string,
    lang?: 'hebrew_and_aramaic' | 'hebrew_only' | 'hebrew_rashi_script' | 'hebrew_and_english'
  ) {
    return this.invokeCmd<import('./hostBridge.js').OcrDocumentResultPayload>(
      'tok_run_offline_ocr',
      { filePath, lang }
    );
  }
}
