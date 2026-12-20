/**
 * TypesetOK (TOK) - Secure Sandboxed Plugin Engine
 *
 * Enforces:
 * - High-performance official API surface (`tok.document`, `tok.hebrew`, `tok.ui`, `tok.canvas`, `tok.events`, `tok.env`)
 * - Capability & Permission checks ('document:read', 'document:write', 'ui:commands', 'network:fetch', etc.)
 * - Strict sandboxing: shadows IPC (`tokIpc`), shields sensitive storage, and quarantines unauthorized network access
 * - Safe Mode & Safer workstation compatibility (offline enforcement & third-party plugin lockdown)
 * - Complete lifecycle management: automatic disposal of commands, listeners, modals, and intervals on deactivation
 * - Panic & Error boundary: uncaught errors in commands or plugins never crash or freeze the host
 */

import { tf } from '../i18n.js';
import { friendlyErrorText } from '../utils/friendlyErrors.js';
import {
  Disposable,
  DocumentStats,
  PluginCommand,
  PluginManifest,
  PluginPermission,
  StoryParagraph,
  TokCanvasAPI,
  TokDocumentAPI,
  TokEnvAPI,
  TokEventsAPI,
  TokExportAPI,
  TokPluginContext,
  TokStorageAPI,
  TokUIAPI
} from './plugin-types';
import { hebrewUtils } from './hebrew-utils';
import { getHostBridge } from '../platform/hostBridge.js';

export interface PluginItem {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  sourceType: 'ts' | 'js';
  enabled: boolean;
  compiledCode?: string;
  error?: string;
  permissions?: PluginPermission[];
  safeModeBlocked?: boolean;
}

export interface PluginAppDelegate {
  // Document
  getStory?: () => StoryParagraph[];
  loadStory?: (paragraphs: StoryParagraph[]) => void;
  getSelectedText?: () => string;
  replaceSelection?: (text: string) => void;
  getDocumentTitle?: () => string;
  getStats?: () => DocumentStats;
  // UI
  getViewMode?: () => 'canvas' | 'story' | 'split';
  setViewMode?: (mode: 'canvas' | 'story' | 'split') => void;
  getTheme?: () => string;
  getLanguage?: () => 'he' | 'en';
  openModal?: (title: string, render: (container: HTMLElement) => void | (() => void)) => Disposable;
  // Canvas
  getPageCount?: () => number;
  getActivePageIndex?: () => number;
  scrollToPage?: (pageIndex: number) => void;
  getZoom?: () => number;
  setZoom?: (percent: number) => void;
  toggleMarginsGuide?: () => void;
  toggleBaselineGuide?: () => void;
  // Export
  exportPdf?: () => Promise<void> | void;
  exportHtml?: () => Promise<void> | void;
  // Events
  on?: (event: string, listener: (...args: any[]) => void) => Disposable;
}

export interface PluginEngineOptions {
  onCommandRegistered?: (cmd: PluginCommand) => void;
  onToast?: (msg: string, isError?: boolean) => void;
  onCommandUnregistered?: (commandId: string) => void;
  delegate?: PluginAppDelegate;
}

/**
 * Converts one raw entry from the main process (`LoadedPlugin`) into a PluginItem.
 * Returns null for malformed entries so that one broken plugin.json cannot drop the list.
 */
export function normalizePluginEntry(raw: unknown): PluginItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, any>;
  const m = p.manifest;
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id) return null;

  const perms: PluginPermission[] = Array.isArray(m.permissions)
    ? (m.permissions.filter((x: any) => typeof x === 'string') as PluginPermission[])
    : [];

  return {
    id: m.id,
    name: typeof m.name === 'string' && m.name ? m.name : m.id,
    version: typeof m.version === 'string' ? m.version : '0.0.0',
    description: typeof m.description === 'string' ? m.description : '',
    author: typeof m.author === 'string' ? m.author : undefined,
    sourceType: p.sourceType === 'ts' ? 'ts' : 'js',
    enabled: p.enabled === true,
    compiledCode: typeof p.compiledCode === 'string' ? p.compiledCode : undefined,
    error: typeof p.error === 'string' ? p.error : undefined,
    permissions: perms,
    safeModeBlocked: p.safeModeBlocked === true,
  };
}

export class PluginEngine {
  private plugins: PluginItem[] = [];
  private onCommandRegistered?: (cmd: PluginCommand) => void;
  private onToast?: (msg: string, isError?: boolean) => void;
  private onCommandUnregistered?: (commandId: string) => void;
  private delegate?: PluginAppDelegate;

  /** Plugins whose code is currently active in this session */
  private activated = new Set<string>();
  /** Cleanup callbacks registered per plugin */
  private cleanupsByPlugin = new Map<string, (() => void)[]>();
  /** Commands registered per plugin */
  private commandsByPlugin = new Map<string, Map<string, PluginCommand>>();
  /** Disposables per plugin */
  private subscriptionsByPlugin = new Map<string, Disposable[]>();
  /** Isolated WebWorkers per plugin (browser/WebView2 runtime) */
  private workersByPlugin = new Map<string, { worker: Worker; blobUrl: string }>();
  /** Built-in event listeners for plugins when host delegate does not supply an event bus */
  private eventListeners = new Map<string, Set<(...args: any[]) => void>>();
  /** Active modals opened via openModal fallback or worker bridge */
  private activeModals = new Map<string, Disposable>();
  /** In-memory storage fallback per plugin when localStorage is unavailable */
  private memoryStorageByPlugin = new Map<string, Map<string, string>>();

  // System & Environment Status
  private isSafeMode = false;
  private isSaferActive = false;
  private appVersion = '0.34.9';

  constructor(
    onCommandRegisteredOrOptions?: ((cmd: PluginCommand) => void) | PluginEngineOptions,
    onToast?: (msg: string, isError?: boolean) => void,
    onCommandUnregistered?: (commandId: string) => void,
    delegate?: PluginAppDelegate
  ) {
    if (typeof onCommandRegisteredOrOptions === 'object' && onCommandRegisteredOrOptions !== null) {
      this.onCommandRegistered = onCommandRegisteredOrOptions.onCommandRegistered;
      this.onToast = onCommandRegisteredOrOptions.onToast;
      this.onCommandUnregistered = onCommandRegisteredOrOptions.onCommandUnregistered;
      this.delegate = onCommandRegisteredOrOptions.delegate;
    } else {
      this.onCommandRegistered = onCommandRegisteredOrOptions;
      this.onToast = onToast;
      this.onCommandUnregistered = onCommandUnregistered;
      this.delegate = delegate;
    }
  }

  public setDelegate(delegate: PluginAppDelegate): void {
    this.delegate = delegate;
  }

  /** Dispatches a host event to all subscribed plugins. */
  public emit(event: string, ...args: any[]): void {
    const listeners = this.eventListeners.get(event);
    if (!listeners) return;
    for (const fn of [...listeners]) {
      try {
        fn(...args);
      } catch (err) {
        console.error('[PluginEngine] Event listener error:', err);
      }
    }
  }

  public getIsSafeMode(): boolean {
    return this.isSafeMode;
  }

  public getIsSaferActive(): boolean {
    return this.isSaferActive;
  }

  public async setSafeMode(enabled: boolean): Promise<boolean> {
    const host = getHostBridge();
    if (host.has('setPluginSafeMode')) {
      const ok = await host.setPluginSafeMode(enabled);
      if (ok) {
        this.isSafeMode = enabled;
        await this.loadPlugins();
        return true;
      }
    }
    this.isSafeMode = enabled;
    await this.loadPlugins();
    return true;
  }

  public async loadPlugins(): Promise<PluginItem[]> {
    const host = getHostBridge();
    if (host.isDesktop) {
      // 1. Fetch system status (Safe mode, Safer environment)
      if (host.has('getPluginSystemStatus')) {
        try {
          const status = await host.getPluginSystemStatus();
          if (status) {
            this.isSafeMode = Boolean(status.isSafeMode);
            this.isSaferActive = Boolean(status.isSaferActive);
          }
        } catch (err: any) {
          console.warn('[PLUGIN-ENGINE] Failed to fetch system status:', err?.message ?? err);
        }
      }

      // 2. Fetch app info
      if (host.has('getAppInfo')) {
        try {
          const info = await host.getAppInfo();
          if (info?.version) this.appVersion = info.version;
        } catch (err) {
          console.warn('[PLUGIN-ENGINE] Failed to fetch app info:', err);
        }
      }

      // 3. Fetch plugin entries
      if (host.has('getPlugins')) {
        try {
          const rawPlugins = await host.getPlugins();
          const list: unknown[] = Array.isArray(rawPlugins) ? rawPlugins : [];
          const seen = new Set<string>();
          this.plugins = [];
          for (const raw of list) {
            const item = normalizePluginEntry(raw);
            if (!item || seen.has(item.id)) continue;
            seen.add(item.id);
            this.plugins.push(item);
          }
        } catch (err: any) {
          console.warn('[PLUGIN-ENGINE] Failed to fetch plugins from host:', err?.message ?? err);
        }
      }
    } else {
      this.plugins = [];
    }

    // Activate enabled plugins (skipping those blocked by Safe Mode)
    for (const p of this.plugins) {
      if (p.enabled && !p.safeModeBlocked) {
        this.activatePlugin(p);
      }
    }
    return this.getPlugins();
  }

  public getPlugins(): PluginItem[] {
    return this.plugins.map((p) => ({ ...p }));
  }

  public isActivated(pluginId: string): boolean {
    return this.activated.has(pluginId);
  }

  /** Emits an editor/canvas/view event to all registered plugin listeners. */
  public emitEvent(event: string, ...args: any[]): void {
    const set = this.eventListeners.get(event);
    if (set) {
      for (const listener of set) {
        try {
          listener(...args);
        } catch (err) {
          console.error(`[TOK-PLUGIN] Event listener error (${event}):`, err);
        }
      }
    }
    for (const { worker } of this.workersByPlugin.values()) {
      try {
        worker.postMessage({ type: 'event', event, args });
      } catch {
        // Ignore worker post errors on teardown
      }
    }
  }

  /** Checks whether a plugin has been granted a specific capability/permission (fail-closed). */
  private hasPermission(p: PluginItem, perm: PluginPermission): boolean {
    if (!p.permissions || p.permissions.length === 0) {
      return false;
    }
    return p.permissions.includes(perm);
  }

  private assertPermission(p: PluginItem, perm: PluginPermission, actionDescription: string): void {
    if (!this.hasPermission(p, perm)) {
      throw new Error(
        `[TOK-SECURITY] Permission denied: plugin '${p.name}' (${p.id}) requires '${perm}' to ${actionDescription}.`
      );
    }
  }

  /**
   * Constructs the sandboxed TokPluginContext for a specific plugin.
   */
  private createContext(p: PluginItem): TokPluginContext {
    const pluginId = p.id;
    let subscriptions = this.subscriptionsByPlugin.get(pluginId);
    if (!subscriptions) {
      subscriptions = [];
      this.subscriptionsByPlugin.set(pluginId, subscriptions);
    }

    let cleanups = this.cleanupsByPlugin.get(pluginId);
    if (!cleanups) {
      cleanups = [];
      this.cleanupsByPlugin.set(pluginId, cleanups);
    }

    const showToast = (msg: string, isError = false) => {
      this.assertPermission(p, 'ui:notifications', 'display toasts');
      if (this.onToast) this.onToast(String(msg), isError);
    };

    const registerCommand = (cmd: PluginCommand): Disposable => {
      this.assertPermission(p, 'ui:commands', 'register commands');
      if (!cmd || typeof cmd.id !== 'string' || typeof cmd.action !== 'function') {
        console.warn(`[PLUGIN-ENGINE] ${pluginId}: ignoring invalid command`, cmd);
        return { dispose: () => {} };
      }

      // Safe command wrapper: Panic boundary & error isolation
      const safeAction = async () => {
        try {
          await cmd.action();
        } catch (err: any) {
          console.error(`[PLUGIN-ENGINE] Error executing command '${cmd.title}' from plugin '${p.name}':`, err);
          showToast(tf('toastPluginError', { name: p.name, error: friendlyErrorText(err) }), true);
        }
      };

      const wrappedCmd: PluginCommand = { ...cmd, action: safeAction };

      let cmds = this.commandsByPlugin.get(pluginId);
      if (!cmds) {
        cmds = new Map();
        this.commandsByPlugin.set(pluginId, cmds);
      }
      cmds.set(cmd.id, wrappedCmd);

      const target = this.plugins.find((item) => item.id === pluginId);
      if (target && target.enabled && !target.safeModeBlocked) {
        if (this.onCommandRegistered) this.onCommandRegistered(wrappedCmd);
      }

      const disposable: Disposable = {
        dispose: () => {
          cmds?.delete(cmd.id);
          if (this.onCommandUnregistered) this.onCommandUnregistered(cmd.id);
        }
      };
      subscriptions!.push(disposable);
      return disposable;
    };

    // 1. Document API
    const docAPI: TokDocumentAPI = {
      getStory: (): StoryParagraph[] => {
        this.assertPermission(p, 'document:read', 'read story paragraphs');
        return this.delegate?.getStory ? this.delegate.getStory() : [];
      },
      loadStory: (paragraphs: StoryParagraph[]): void => {
        this.assertPermission(p, 'document:write', 'modify document story');
        if (this.delegate?.loadStory) this.delegate.loadStory(paragraphs);
      },
      getParagraph: (id: string): StoryParagraph | undefined => {
        this.assertPermission(p, 'document:read', 'get paragraph');
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        return story.find((item) => item.id === id);
      },
      updateParagraph: (id: string, text: string, styleId?: string): boolean => {
        this.assertPermission(p, 'document:write', 'update paragraph text');
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        const target = story.find((item) => item.id === id);
        if (!target) return false;
        target.text = text;
        if (styleId !== undefined) target.styleId = styleId;
        this.delegate?.loadStory?.(story);
        return true;
      },
      insertParagraph: (index: number, text: string, styleId = ''): string => {
        this.assertPermission(p, 'document:write', 'insert paragraph');
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        const newId = `para-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const clampedIdx = Math.max(0, Math.min(story.length, index));
        story.splice(clampedIdx, 0, { id: newId, text, styleId });
        this.delegate?.loadStory?.(story);
        return newId;
      },
      deleteParagraph: (id: string): boolean => {
        this.assertPermission(p, 'document:write', 'delete paragraph');
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        const initialLen = story.length;
        const filtered = story.filter((item) => item.id !== id);
        if (filtered.length !== initialLen) {
          this.delegate?.loadStory?.(filtered);
          return true;
        }
        return false;
      },
      getSelectedText: (): string => {
        this.assertPermission(p, 'document:read', 'get selected text');
        return this.delegate?.getSelectedText ? this.delegate.getSelectedText() : '';
      },
      replaceSelection: (text: string): void => {
        this.assertPermission(p, 'document:write', 'replace selection');
        this.delegate?.replaceSelection?.(text);
      },
      getDocumentTitle: (): string => {
        return this.delegate?.getDocumentTitle ? this.delegate.getDocumentTitle() : '';
      },
      getStats: (): DocumentStats => {
        if (this.delegate?.getStats) return this.delegate.getStats();
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        const text = story.map((s) => s.text).join(' ');
        const wordCount = (text.match(/\S+/g) || []).length;
        return { wordCount, charCount: text.length, paragraphCount: story.length };
      },
      batch: (fn: () => void): void => {
        this.assertPermission(p, 'document:write', 'run batch mutations');
        const prevLoad = this.delegate?.loadStory;
        let bufferedStory: StoryParagraph[] | null = null;
        if (this.delegate && prevLoad) {
          this.delegate.loadStory = (paras: StoryParagraph[]) => {
            bufferedStory = paras;
          };
        }
        try {
          fn();
        } finally {
          if (this.delegate && prevLoad) {
            this.delegate.loadStory = prevLoad;
          }
        }
        if (bufferedStory) {
          prevLoad?.(bufferedStory);
        }
      },
      transformText: (transformFn: (text: string, para: StoryParagraph) => string): void => {
        this.assertPermission(p, 'document:write', 'transform document text');
        const story = this.delegate?.getStory ? this.delegate.getStory() : [];
        const transformed = story.map((para) => ({
          ...para,
          text: transformFn(para.text, para)
        }));
        this.delegate?.loadStory?.(transformed);
      }
    };

    // 2. UI API
    const uiAPI: TokUIAPI = {
      registerCommand,
      showToast,
      getViewMode: () => (this.delegate?.getViewMode ? this.delegate.getViewMode() : 'canvas'),
      setViewMode: (mode) => this.delegate?.setViewMode?.(mode),
      getTheme: () => (this.delegate?.getTheme ? this.delegate.getTheme() : 'classic-blue'),
      getLanguage: () => (this.delegate?.getLanguage ? this.delegate.getLanguage() : 'he'),
      openModal: (title, render) => {
        this.assertPermission(p, 'ui:modals', 'open custom modal dialogs');
        if (this.delegate?.openModal) {
          const d = this.delegate.openModal(title, render);
          subscriptions!.push(d);
          return d;
        }
        const d = this.openFallbackModal(title, render);
        subscriptions!.push(d);
        return d;
      }
    };

    // 3. Canvas API
    const canvasAPI: TokCanvasAPI = {
      getPageCount: () => (this.delegate?.getPageCount ? this.delegate.getPageCount() : 1),
      getActivePageIndex: () => (this.delegate?.getActivePageIndex ? this.delegate.getActivePageIndex() : 0),
      scrollToPage: (index) => {
        this.assertPermission(p, 'canvas:navigate', 'navigate canvas pages');
        this.delegate?.scrollToPage?.(index);
      },
      getZoom: () => (this.delegate?.getZoom ? this.delegate.getZoom() : 100),
      setZoom: (percent) => {
        this.assertPermission(p, 'canvas:navigate', 'change zoom level');
        this.delegate?.setZoom?.(percent);
      },
      toggleMarginsGuide: () => {
        this.assertPermission(p, 'canvas:navigate', 'toggle margins guide');
        this.delegate?.toggleMarginsGuide?.();
      },
      toggleBaselineGuide: () => {
        this.assertPermission(p, 'canvas:navigate', 'toggle baseline guide');
        this.delegate?.toggleBaselineGuide?.();
      }
    };

    // 4. Events API
    const eventsAPI: TokEventsAPI = {
      on: (event: string, listener: (...args: any[]) => void): Disposable => {
        let set = this.eventListeners.get(event);
        if (!set) {
          set = new Set();
          this.eventListeners.set(event, set);
        }
        set.add(listener);
        const delegateDisp = this.delegate?.on ? this.delegate.on(event, listener) : undefined;
        const d: Disposable = {
          dispose: () => {
            set?.delete(listener);
            delegateDisp?.dispose();
          }
        };
        subscriptions!.push(d);
        return d;
      }
    };

    // 5. Scoped Storage API
    const storagePrefix = `tok.plugin.kv.${pluginId}.`;
    const getMemMap = (): Map<string, string> => {
      let m = this.memoryStorageByPlugin.get(pluginId);
      if (!m) {
        m = new Map();
        this.memoryStorageByPlugin.set(pluginId, m);
      }
      return m;
    };
    const storageAPI: TokStorageAPI = {
      get: <T = unknown>(key: string): T | undefined => {
        const k = String(key);
        let raw: string | null | undefined;
        try {
          if (typeof localStorage !== 'undefined') raw = localStorage.getItem(storagePrefix + k);
          else raw = getMemMap().get(k);
        } catch {
          raw = getMemMap().get(k);
        }
        if (raw == null) return undefined;
        try { return JSON.parse(raw) as T; } catch { return undefined; }
      },
      set: (key: string, value: unknown): void => {
        const k = String(key);
        const serialized = JSON.stringify(value);
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem(storagePrefix + k, serialized);
          else getMemMap().set(k, serialized);
        } catch {
          getMemMap().set(k, serialized);
        }
      },
      delete: (key: string): boolean => {
        const k = String(key);
        try {
          if (typeof localStorage !== 'undefined') {
            const existed = localStorage.getItem(storagePrefix + k) !== null;
            localStorage.removeItem(storagePrefix + k);
            return existed;
          }
        } catch {
          // fallback below
        }
        return getMemMap().delete(k);
      },
      keys: (): string[] => {
        const out: string[] = [];
        try {
          if (typeof localStorage !== 'undefined') {
            for (let i = 0; i < localStorage.length; i++) {
              const full = localStorage.key(i);
              if (full && full.startsWith(storagePrefix)) {
                out.push(full.slice(storagePrefix.length));
              }
            }
            return out;
          }
        } catch {
          // fallback below
        }
        return Array.from(getMemMap().keys());
      },
    };

    // 6. Export API
    const exportAPI: TokExportAPI = {
      exportPdf: () => {
        this.assertPermission(p, 'storage:export', 'export PDF');
        return this.delegate?.exportPdf?.();
      },
      exportHtml: () => {
        this.assertPermission(p, 'storage:export', 'export HTML');
        return this.delegate?.exportHtml?.();
      },
    };

    // 7. Environment API
    const envAPI: TokEnvAPI = {
      appVersion: this.appVersion,
      isSafeMode: this.isSafeMode,
      isSaferActive: this.isSaferActive,
      platform: typeof (globalThis as any).process !== 'undefined' ? (globalThis as any).process.platform : 'win32'
    };

    const manifest: PluginManifest = {
      id: p.id,
      name: p.name,
      version: p.version,
      description: p.description,
      author: p.author,
      main: '',
      enabled: p.enabled,
      permissions: p.permissions
    };

    return {
      manifest,
      document: docAPI,
      hebrew: hebrewUtils,
      ui: uiAPI,
      canvas: canvasAPI,
      events: eventsAPI,
      storage: storageAPI,
      export: exportAPI,
      env: envAPI,
      subscriptions,
      registerCommand,
      showToast,
      onDeactivate: (fn: () => void) => {
        cleanups!.push(fn);
      }
    };
  }

  /**
   * Activates a plugin inside a hardened sandbox:
   * - Shadows IPC (`tokIpc`), preventing raw Electron IPC escapes
   * - Quarantines `fetch`, `XMLHttpRequest`, `WebSocket` unless 'network:fetch' is granted
   * - Shields sensitive storage (`localStorage`, `sessionStorage`, `cookie`)
   */
  private activatePlugin(p: PluginItem): boolean {
    if (this.activated.has(p.id) || !p.compiledCode) return false;

    // In Safe Mode, all user plugins are completely locked out
    if (this.isSafeMode && p.safeModeBlocked) {
      console.warn(`[PLUGIN-ENGINE] Plugin ${p.name} blocked by Safe Mode.`);
      return false;
    }

    this.activated.add(p.id);
    const ctx = this.createContext(p);

    if (
      typeof Worker !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      return this.activatePluginInWorker(p, ctx);
    }

    // Network sandbox guard (Node.js / non-Worker fallback)
    const allowNetwork = this.hasPermission(p, 'network:fetch');
    const rawGlobal = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? (globalThis as any) : {});
    const sandboxedFetch = allowNetwork
      ? (typeof window !== 'undefined' && window.fetch
          ? window.fetch.bind(window)
          : (typeof globalThis !== 'undefined' && (globalThis as any).fetch
              ? (globalThis as any).fetch.bind(globalThis)
              : () => { throw new Error('[TOK-SECURITY] Fetch is not available in current environment.'); }))
      : () => {
          throw new Error(
            `[TOK-SECURITY] Network access blocked for plugin '${p.name}'. Network is disabled in offline/Safer mode.`
          );
        };

    const blockedKeys = new Set([
      'tokIpc',
      '__TOK_BOOTSTRAP__',
      '__TAURI_INTERNALS__',
      '__TAURI__',
      'document',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'openDatabase',
      'cookieStore',
      'XMLHttpRequest',
      'WebSocket'
    ]);

    const sandboxedFunction = function(..._args: any[]) {
      throw new Error('[TOK-SECURITY] Dynamic code execution via Function constructor is blocked in plugin sandbox.');
    };

    const sandboxedGlobal: any = new Proxy(rawGlobal, {
      get(target, prop) {
        if (blockedKeys.has(prop as string)) {
          return undefined;
        }
        if (prop === 'window' || prop === 'globalThis' || prop === 'self' || prop === 'top' || prop === 'parent') {
          return sandboxedGlobal;
        }
        if (prop === 'fetch') {
          return sandboxedFetch;
        }
        if (prop === 'Function') {
          return sandboxedFunction;
        }
        const val = Reflect.get(target, prop);
        if (typeof val === 'function') {
          return val.bind(target);
        }
        return val;
      },
      has(target, prop) {
        if (blockedKeys.has(prop as string)) {
          return false;
        }
        return Reflect.has(target, prop);
      },
      set(target, prop, value) {
        if (blockedKeys.has(prop as string)) {
          return false;
        }
        return Reflect.set(target, prop, value);
      },
      ownKeys(target) {
        return Reflect.ownKeys(target).filter((k) => !blockedKeys.has(k as string));
      },
      getOwnPropertyDescriptor(target, prop) {
        if (blockedKeys.has(prop as string)) {
          return undefined;
        }
        return Reflect.getOwnPropertyDescriptor(target, prop);
      }
    });

    const maskedKeys = ['tokIpc', '__TOK_BOOTSTRAP__', '__TAURI_INTERNALS__', '__TAURI__'] as const;
    const savedMaskedGlobals = new Map<string, { present: boolean; value: unknown }>();
    for (const key of maskedKeys) {
      if (Object.prototype.hasOwnProperty.call(rawGlobal, key)) {
        const val = (rawGlobal as any)[key];
        try {
          delete (rawGlobal as any)[key];
          savedMaskedGlobals.set(key, { present: true, value: val });
        } catch (err) {
          console.warn(`[PLUGIN-ENGINE] Could not delete global ${key} before sandbox eval:`, err);
        }
      }
    }

    try {
      // Evaluate within a hardened closure where dangerous globals are shadowed
      const runner = new Function(
        'tok',
        'module',
        'exports',
        'tokIpc',
        '__TOK_BOOTSTRAP__',
        '__TAURI_INTERNALS__',
        '__TAURI__',
        'window',
        'globalThis',
        'self',
        'top',
        'parent',
        'document',
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'localStorage',
        'sessionStorage',
        'Function',
        `
        "use strict";
        ${p.compiledCode}
        ;if (typeof activate === 'function') {
          activate(tok);
        } else if (typeof module !== 'undefined' && module.exports && typeof module.exports.activate === 'function') {
          module.exports.activate(tok);
        }
        `
      );

      const fakeModule = { exports: {} as Record<string, any> };
      runner(
        ctx,
        fakeModule,
        fakeModule.exports,
        undefined, // tokIpc shadowed
        undefined, // __TOK_BOOTSTRAP__ shadowed
        undefined, // __TAURI_INTERNALS__ shadowed
        undefined, // __TAURI__ shadowed
        sandboxedGlobal, // window hardened
        sandboxedGlobal, // globalThis hardened
        sandboxedGlobal, // self hardened
        sandboxedGlobal, // top hardened
        sandboxedGlobal, // parent hardened
        undefined, // document shadowed
        sandboxedFetch, // fetch guarded
        undefined, // XMLHttpRequest shadowed
        undefined, // WebSocket shadowed
        undefined, // localStorage shadowed
        undefined, // sessionStorage shadowed
        sandboxedFunction // Function shadowed
      );

      // If the plugin exported a deactivate function, track it
      if (typeof fakeModule.exports?.deactivate === 'function') {
        ctx.onDeactivate(fakeModule.exports.deactivate);
      }

      console.log(`[PLUGIN-ENGINE] Activated plugin: ${p.name} (${p.sourceType.toUpperCase()})`);
      return true;
    } catch (err: any) {
      console.error(`[PLUGIN-ENGINE] Failed to activate plugin ${p.name}:`, err?.message ?? err);
      p.error = err?.message ?? String(err);
      this.deactivatePlugin(p.id);
      return false;
    } finally {
      for (const [key, saved] of savedMaskedGlobals.entries()) {
        if (saved.present && (rawGlobal as any)[key] === undefined) {
          try {
            (rawGlobal as any)[key] = saved.value;
          } catch (err) {
            console.warn(`[PLUGIN-ENGINE] Could not restore global ${key} after sandbox eval:`, err);
          }
        }
      }
    }
  }

  private buildWorkerBootstrap(p: PluginItem, ctx: TokPluginContext, allowNetwork: boolean): string {
    const initialStorage: Record<string, unknown> = {};
    for (const k of ctx.storage.keys()) {
      initialStorage[k] = ctx.storage.get(k);
    }
    const initialSnapshot = JSON.stringify({
      manifest: ctx.manifest,
      env: ctx.env,
      story: this.delegate?.getStory ? this.delegate.getStory() : [],
      selectedText: this.delegate?.getSelectedText ? this.delegate.getSelectedText() : '',
      documentTitle: this.delegate?.getDocumentTitle ? this.delegate.getDocumentTitle() : '',
      stats: ctx.document.getStats(),
      viewMode: ctx.ui.getViewMode(),
      theme: ctx.ui.getTheme(),
      language: ctx.ui.getLanguage(),
      pageCount: ctx.canvas.getPageCount(),
      activePageIndex: ctx.canvas.getActivePageIndex(),
      zoom: ctx.canvas.getZoom(),
      storage: initialStorage,
    });
    const permsJson = JSON.stringify(p.permissions ?? []);
    const pluginCode = p.compiledCode ?? '';

    return `
"use strict";
(function () {
  const _allowNetwork = ${allowNetwork ? 'true' : 'false'};
  if (!_allowNetwork) {
    const blockedNet = function () {
      throw new Error("[TOK-SECURITY] Network access blocked in plugin worker.");
    };
    try { Object.defineProperty(self, 'fetch', { value: blockedNet, configurable: false }); } catch (_) {}
    try {
      if (typeof WorkerGlobalScope !== 'undefined' && WorkerGlobalScope.prototype) {
        Object.defineProperty(WorkerGlobalScope.prototype, 'fetch', { value: blockedNet, configurable: false });
      }
    } catch (_) {}
    try { Object.defineProperty(self, 'XMLHttpRequest', { value: undefined, configurable: false }); } catch (_) {}
    try { Object.defineProperty(self, 'WebSocket', { value: undefined, configurable: false }); } catch (_) {}
    try { Object.defineProperty(self, 'EventSource', { value: undefined, configurable: false }); } catch (_) {}
  }
  try { Object.defineProperty(self, 'importScripts', { value: undefined, configurable: false }); } catch (_) {}
  try { Object.defineProperty(self, 'indexedDB', { value: undefined, configurable: false }); } catch (_) {}
  try { Object.defineProperty(self, 'caches', { value: undefined, configurable: false }); } catch (_) {}
  try { Object.defineProperty(self, 'BroadcastChannel', { value: undefined, configurable: false }); } catch (_) {}

  let _snap = ${initialSnapshot};
  const _storage = Object.assign({}, _snap.storage || {});
  const _perms = new Set(${permsJson});
  const _hasPerm = (perm) => _perms.has(perm);
  const _assertPerm = (perm, action) => {
    if (!_hasPerm(perm)) {
      throw new Error("[TOK-SECURITY] Permission denied: requires '" + perm + "' to " + action);
    }
  };

  const _computeStats = (story) => {
    const arr = story || [];
    const text = arr.map((s) => s.text || '').join(' ');
    return {
      wordCount: (text.match(/\\S+/g) || []).length,
      charCount: text.length,
      paragraphCount: arr.length,
    };
  };

  // Full pure Hebrew typography utilities inside worker
  const _HOLY_NAMES = ['יהוה', 'אלהים', 'אלוהים', 'אהיה', 'שדי', 'צבאות', 'אדני'];
  const _isHebMark = (ch) => {
    const c = ch.charCodeAt(0);
    return (c >= 0x0591 && c <= 0x05bd) || c === 0x05bf || c === 0x05c1 || c === 0x05c2 || c === 0x05c4 || c === 0x05c5 || c === 0x05c7;
  };
  const _markPrio = (c) => {
    if (c === 0x05c1 || c === 0x05c2) return 10;
    if (c === 0x05bc || c === 0x05bf) return 20;
    if ((c >= 0x05b0 && c <= 0x05bb) || c === 0x05c7) return 30;
    if (c === 0x05bd || c === 0x05c4 || c === 0x05c5) return 35;
    if (c >= 0x0591 && c <= 0x05af) return 40;
    return 50;
  };
  const _toHebrewGematria = (num) => {
    let n = Math.floor(Number(num));
    if (!Number.isFinite(n) || n <= 0) return String(num);
    let prefix = '';
    if (n >= 1000) {
      prefix = _toHebrewGematria(Math.floor(n / 1000)).replace(/[׳״]/g, '') + '׳';
      n %= 1000;
      if (n === 0) return prefix;
    }
    const vals = [[400,'ת'],[300,'ש'],[200,'ר'],[100,'ק'],[90,'צ'],[80,'פ'],[70,'ע'],[60,'ס'],[50,'נ'],[40,'מ'],[30,'ל'],[20,'כ'],[10,'י'],[9,'ט'],[8,'ח'],[7,'ז'],[6,'ו'],[5,'ה'],[4,'ד'],[3,'ג'],[2,'ב'],[1,'א']];
    let out = '';
    let rem = n;
    while (rem > 0) {
      if (rem === 15) { out += 'טו'; break; }
      if (rem === 16) { out += 'טז'; break; }
      for (const [v, ch] of vals) {
        if (rem >= v) { out += ch; rem -= v; break; }
      }
    }
    if (out.length === 1) return prefix + out + '׳';
    return prefix + out.slice(0, -1) + '״' + out.slice(-1);
  };
  const _hebrewAPI = {
    toHebrewGematria: _toHebrewGematria,
    stripNiqqud: (t) => String(t || '').replace(/[\\u05B0-\\u05C2\\u05C4\\u05C5\\u05C7]/g, ''),
    stripTaamim: (t) => String(t || '').replace(/[\\u0591-\\u05AF]/g, ''),
    stripCantillation: (t) => String(t || '').replace(/[\\u0591-\\u05AF]/g, ''),
    stripAllMarks: (t) => String(t || '').replace(/[\\u0591-\\u05BD\\u05BF-\\u05C2\\u05C4\\u05C5\\u05C7]/g, ''),
    normalizeHebrew: (t) => String(t || '').normalize('NFC').replace(/[\\u0591-\\u05BD\\u05BF-\\u05C2\\u05C4\\u05C5\\u05C7]{2,}/g, (seq) => Array.from(seq).sort((a, b) => _markPrio(a.charCodeAt(0)) - _markPrio(b.charCodeAt(0))).join('')),
    findHolyNames: (t) => {
      const s = String(t || '');
      if (!s) return [];
      const letters = [];
      for (let i = 0; i < s.length; i++) {
        if (!_isHebMark(s[i])) letters.push({ ch: s[i], idx: i });
      }
      const res = [];
      for (const name of _HOLY_NAMES) {
        const chars = Array.from(name);
        for (let i = 0; i <= letters.length - chars.length; i++) {
          let ok = true;
          for (let j = 0; j < chars.length; j++) {
            if (letters[i + j].ch !== chars[j]) { ok = false; break; }
          }
          if (ok) {
            const start = letters[i].idx;
            let end = letters[i + chars.length - 1].idx + 1;
            while (end < s.length && _isHebMark(s[end])) end++;
            res.push({ name, offset: start, len: end - start });
          }
        }
      }
      return res.sort((a, b) => a.offset - b.offset || b.len - a.len);
    },
    normalizeQuotes: (t) => String(t || '').replace(/([\\u0590-\\u05FF])"([\\u0590-\\u05FF])/g, '$1״$2').replace(/([\\u0590-\\u05FF])'(?=\\s|[,.:;!?׃\\-]|$|[^\\u0590-\\u05FF])/g, '$1׳'),
    isHebrew: (t) => /[\\u0590-\\u05FF]/.test(String(t || '')),
  };

  let _batchDepth = 0;
  let _batchDirty = false;
  const _commitStory = (arr) => {
    _snap.story = arr;
    _snap.stats = _computeStats(arr);
    if (_batchDepth > 0) {
      _batchDirty = true;
    } else {
      _post('loadStory', { paragraphs: arr });
    }
  };

  const _eventListeners = new Map();
  let _modalSeq = 0;
  const _commands = new Map();
  const _deactivates = [];
  const _post = (type, payload) => self.postMessage({ type, payload });

  const tok = {
    manifest: _snap.manifest,
    env: _snap.env,
    subscriptions: [],
    hebrew: _hebrewAPI,
    showToast: (msg, isError) => {
      _assertPerm('ui:notifications', 'display toasts');
      _post('showToast', { msg: String(msg), isError: Boolean(isError) });
    },
    registerCommand: (cmd) => {
      _assertPerm('ui:commands', 'register commands');
      if (!cmd || typeof cmd.id !== 'string' || typeof cmd.action !== 'function') {
        return { dispose: () => {} };
      }
      _commands.set(cmd.id, cmd.action);
      _post('registerCommand', {
        id: cmd.id,
        title: cmd.title || cmd.id,
        category: cmd.category,
        shortcut: cmd.shortcut,
      });
      return {
        dispose: () => {
          _commands.delete(cmd.id);
          _post('unregisterCommand', { id: cmd.id });
        },
      };
    },
    onDeactivate: (fn) => {
      if (typeof fn === 'function') _deactivates.push(fn);
    },
    document: {
      getStory: () => { _assertPerm('document:read', 'read story'); return JSON.parse(JSON.stringify(_snap.story || [])); },
      loadStory: (paragraphs) => { _assertPerm('document:write', 'modify story'); _commitStory(paragraphs); },
      getParagraph: (id) => {
        _assertPerm('document:read', 'get paragraph');
        const found = (_snap.story || []).find((x) => x.id === id);
        return found ? Object.assign({}, found) : undefined;
      },
      updateParagraph: (id, text, styleId) => {
        _assertPerm('document:write', 'update paragraph');
        const arr = _snap.story || [];
        const t = arr.find((x) => x.id === id);
        if (!t) return false;
        t.text = text;
        if (styleId !== undefined) t.styleId = styleId;
        _commitStory(arr);
        return true;
      },
      insertParagraph: (index, text, styleId) => {
        _assertPerm('document:write', 'insert paragraph');
        const newId = 'para-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
        const arr = _snap.story || [];
        arr.splice(Math.max(0, Math.min(arr.length, index)), 0, { id: newId, text, styleId: styleId || '' });
        _commitStory(arr);
        return newId;
      },
      deleteParagraph: (id) => {
        _assertPerm('document:write', 'delete paragraph');
        const arr = _snap.story || [];
        const next = arr.filter((x) => x.id !== id);
        if (next.length === arr.length) return false;
        _commitStory(next);
        return true;
      },
      getSelectedText: () => { _assertPerm('document:read', 'get selected text'); return _snap.selectedText || ''; },
      replaceSelection: (text) => { _assertPerm('document:write', 'replace selection'); _post('replaceSelection', { text: String(text) }); },
      getDocumentTitle: () => _snap.documentTitle || '',
      getStats: () => _snap.stats || _computeStats(_snap.story),
      batch: (fn) => {
        _assertPerm('document:write', 'run batch');
        _batchDepth++;
        try {
          fn();
        } finally {
          _batchDepth--;
          if (_batchDepth === 0 && _batchDirty) {
            _batchDirty = false;
            _post('loadStory', { paragraphs: _snap.story || [] });
          }
        }
      },
      transformText: (fn) => {
        _assertPerm('document:write', 'transform text');
        const next = (_snap.story || []).map((p) => Object.assign({}, p, { text: fn(p.text, p) }));
        _commitStory(next);
      },
    },
    storage: {
      get: (k) => _storage[String(k)],
      set: (k, v) => { _storage[String(k)] = v; _post('storageSet', { key: String(k), value: v }); },
      delete: (k) => { const key = String(k); const had = Object.prototype.hasOwnProperty.call(_storage, key); delete _storage[key]; _post('storageDelete', { key }); return had; },
      keys: () => Object.keys(_storage),
    },
    export: {
      exportPdf: () => { _assertPerm('storage:export', 'export PDF'); _post('exportPdf', {}); },
      exportHtml: () => { _assertPerm('storage:export', 'export HTML'); _post('exportHtml', {}); },
    },
    ui: {
      registerCommand: (cmd) => tok.registerCommand(cmd),
      showToast: (msg, isError) => tok.showToast(msg, isError),
      getViewMode: () => _snap.viewMode || 'canvas',
      setViewMode: (mode) => _post('setViewMode', { mode }),
      getTheme: () => _snap.theme || 'classic-blue',
      getLanguage: () => _snap.language || 'he',
      openModal: (title, render) => {
        _assertPerm('ui:modals', 'open custom modal dialogs');
        const modalId = 'm-' + (++_modalSeq);
        const box = { innerHTML: '', textContent: '' };
        try {
          if (typeof render === 'function') render(box);
        } catch (err) {
          box.textContent = err && err.message ? err.message : String(err);
        }
        _post('openModal', { modalId, title: String(title || ''), html: box.innerHTML, text: box.textContent });
        return { dispose: () => _post('closeModal', { modalId }) };
      },
    },
    canvas: {
      getPageCount: () => _snap.pageCount || 1,
      getActivePageIndex: () => _snap.activePageIndex || 0,
      scrollToPage: (index) => { _assertPerm('canvas:navigate', 'navigate pages'); _post('scrollToPage', { index }); },
      getZoom: () => _snap.zoom || 100,
      setZoom: (percent) => { _assertPerm('canvas:navigate', 'set zoom'); _post('setZoom', { percent }); },
      toggleMarginsGuide: () => { _assertPerm('canvas:navigate', 'toggle margins'); _post('toggleMarginsGuide', {}); },
      toggleBaselineGuide: () => { _assertPerm('canvas:navigate', 'toggle baseline'); _post('toggleBaselineGuide', {}); },
    },
    events: {
      on: (event, listener) => {
        if (typeof listener !== 'function') return { dispose: () => {} };
        let set = _eventListeners.get(event);
        if (!set) {
          set = new Set();
          _eventListeners.set(event, set);
          _post('subscribeEvent', { event });
        }
        set.add(listener);
        return { dispose: () => set.delete(listener) };
      }
    },
  };

  self.addEventListener('message', async (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'dispatch-event') {
      const set = _eventListeners.get(msg.event);
      if (set) {
        for (const fn of set) {
          try { fn(...(msg.args || [])); } catch (e) { _post('error', { message: String(e) }); }
        }
      }
      return;
    }
    if (msg.type === 'invoke-command') {
      if (msg.snapshot) _snap = Object.assign({}, _snap, msg.snapshot);
      const fn = _commands.get(msg.commandId);
      if (typeof fn === 'function') {
        try {
          await fn();
        } catch (err) {
          _post('error', { message: err && err.message ? err.message : String(err) });
        }
      }
    } else if (msg.type === 'deactivate') {
      for (const fn of _deactivates) {
        try { fn(); } catch (_) {}
      }
    }
  });

  try {
    const module = { exports: {} };
    const exports = module.exports;
    ${pluginCode}
    if (typeof activate === 'function') {
      activate(tok);
    } else if (module.exports && typeof module.exports.activate === 'function') {
      module.exports.activate(tok);
    }
    _post('ready', {});
  } catch (err) {
    _post('error', { message: err && err.message ? err.message : String(err) });
  }
})();
`;
  }

  private activatePluginInWorker(p: PluginItem, ctx: TokPluginContext): boolean {
    const allowNetwork = this.hasPermission(p, 'network:fetch');
    const ownedCommandIds = new Set<string>();
    const ownedModalIds = new Set<string>();
    const script = this.buildWorkerBootstrap(p, ctx, allowNetwork);
    const blob = new Blob([script], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);

    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data || {};
      const payload = msg.payload || {};
      switch (msg.type) {
        case 'registerCommand':
          if (payload.id) ownedCommandIds.add(String(payload.id));
          ctx.ui.registerCommand({
            id: payload.id,
            title: payload.title,
            category: payload.category,
            shortcut: payload.shortcut,
            action: () => {
              worker.postMessage({
                type: 'invoke-command',
                commandId: payload.id,
                snapshot: {
                  story: this.delegate?.getStory ? this.delegate.getStory() : [],
                  selectedText: this.delegate?.getSelectedText ? this.delegate.getSelectedText() : '',
                  documentTitle: this.delegate?.getDocumentTitle ? this.delegate.getDocumentTitle() : '',
                  stats: ctx.document.getStats(),
                  viewMode: ctx.ui.getViewMode(),
                  pageCount: ctx.canvas.getPageCount(),
                  activePageIndex: ctx.canvas.getActivePageIndex(),
                  zoom: ctx.canvas.getZoom(),
                },
              });
            },
          });
          break;
        case 'unregisterCommand': {
          const cmdId = String(payload.id || '');
          if (cmdId && ownedCommandIds.has(cmdId)) {
            ownedCommandIds.delete(cmdId);
            this.onCommandUnregistered?.(cmdId);
          }
          break;
        }
        case 'showToast':
          ctx.ui.showToast(payload.msg, payload.isError);
          break;
        case 'loadStory':
          ctx.document.loadStory(payload.paragraphs);
          break;
        case 'replaceSelection':
          ctx.document.replaceSelection(payload.text);
          break;
        case 'setViewMode':
          ctx.ui.setViewMode(payload.mode);
          break;
        case 'scrollToPage':
          ctx.canvas.scrollToPage(payload.index);
          break;
        case 'setZoom':
          ctx.canvas.setZoom(payload.percent);
          break;
        case 'toggleMarginsGuide':
          ctx.canvas.toggleMarginsGuide();
          break;
        case 'toggleBaselineGuide':
          ctx.canvas.toggleBaselineGuide();
          break;
        case 'storageSet':
          if (typeof payload.key === 'string') {
            ctx.storage.set(payload.key, payload.value);
          }
          break;
        case 'storageDelete':
          if (typeof payload.key === 'string') {
            ctx.storage.delete(payload.key);
          }
          break;
        case 'exportPdf':
          void ctx.export.exportPdf();
          break;
        case 'exportHtml':
          void ctx.export.exportHtml();
          break;
        case 'openModal': {
          const d = ctx.ui.openModal(String(payload.title || ''), (container) => {
            if (payload.html) {
              container.replaceChildren(sanitizePluginModalHtml(String(payload.html)));
            } else {
              container.textContent = String(payload.text || '');
            }
          });
          if (payload.modalId) {
            const mid = String(payload.modalId);
            ownedModalIds.add(mid);
            this.activeModals.set(mid, d);
          }
          break;
        }
        case 'closeModal': {
          const mid = payload.modalId ? String(payload.modalId) : '';
          if (mid && ownedModalIds.has(mid)) {
            const d = this.activeModals.get(mid);
            d?.dispose();
            this.activeModals.delete(mid);
            ownedModalIds.delete(mid);
          }
          break;
        }
        case 'subscribeEvent': {
          const evName = String(payload.event || '');
          if (evName) {
            ctx.events.on(evName, (...args: any[]) => {
              worker.postMessage({ type: 'dispatch-event', event: evName, args });
            });
          }
          break;
        }
        case 'error':
          console.error(`[PLUGIN-WORKER] ${p.name}:`, payload.message);
          p.error = payload.message;
          break;
      }
    };

    worker.onerror = (err: ErrorEvent) => {
      console.error(`[PLUGIN-WORKER] Uncaught error in ${p.name}:`, err.message);
      p.error = err.message;
      this.deactivatePlugin(p.id);
    };

    this.workersByPlugin.set(p.id, { worker, blobUrl });
    console.log(`[PLUGIN-ENGINE] Activated plugin in isolated WebWorker: ${p.name}`);
    return true;
  }

  private openFallbackModal(
    title: string,
    render: (container: HTMLElement) => void | (() => void)
  ): Disposable {
    if (typeof document === 'undefined') return { dispose: () => {} };
    const overlay = document.createElement('div');
    overlay.className = 'tok-overlay tok-open';
    const card = document.createElement('div');
    card.className = 'tok-dialog tok-modal-card';
    card.style.cssText = 'max-width:520px;width:90%;margin:auto;padding:16px 20px;';
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;';
    const h2 = document.createElement('h3');
    h2.textContent = title;
    h2.style.margin = '0';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tok-btn tok-btn-xs tok-btn-ghost';
    closeBtn.textContent = '×';
    header.append(h2, closeBtn);
    const body = document.createElement('div');
    card.append(header, body);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    let cleanup: void | (() => void);
    try {
      cleanup = render(body);
    } catch (err) {
      body.textContent = String(err);
    }

    const dispose = () => {
      if (typeof cleanup === 'function') {
        try { cleanup(); } catch {}
      }
      overlay.remove();
    };
    closeBtn.addEventListener('click', dispose);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) dispose();
    });
    return { dispose };
  }

  /**
   * Completely tears down an active plugin:
   * - Runs its custom cleanup callbacks and `deactivate()`
   * - Disposes all event subscriptions, intervals, and modals
   * - Unregisters all commands from the Command Palette
   * - Clears activation status so reload or re-enable can run cleanly
   */
  public deactivatePlugin(pluginId: string): void {
    // 1. Run custom cleanup callbacks
    const cleanups = this.cleanupsByPlugin.get(pluginId);
    if (cleanups) {
      for (const fn of cleanups) {
        try {
          fn();
        } catch (err) {
          console.warn(`[PLUGIN-ENGINE] Cleanup error in plugin ${pluginId}:`, err);
        }
      }
      this.cleanupsByPlugin.delete(pluginId);
    }

    // 2. Dispose all subscriptions
    const subs = this.subscriptionsByPlugin.get(pluginId);
    if (subs) {
      for (const s of subs) {
        try {
          s.dispose();
        } catch (err) {
          console.warn(`[PLUGIN-ENGINE] Error disposing subscription for ${pluginId}:`, err);
        }
      }
      this.subscriptionsByPlugin.delete(pluginId);
    }

    // 3. Unregister commands from UI
    const cmds = this.commandsByPlugin.get(pluginId);
    if (cmds) {
      if (this.onCommandUnregistered) {
        for (const cmdId of cmds.keys()) {
          this.onCommandUnregistered(cmdId);
        }
      }
      this.commandsByPlugin.delete(pluginId);
    }

    // 4. Terminate isolated WebWorker if running
    const workerEntry = this.workersByPlugin.get(pluginId);
    if (workerEntry) {
      try {
        workerEntry.worker.postMessage({ type: 'deactivate' });
        workerEntry.worker.terminate();
      } catch (err) {
        console.warn(`[PLUGIN-ENGINE] Error terminating worker for ${pluginId}:`, err);
      }
      try {
        URL.revokeObjectURL(workerEntry.blobUrl);
      } catch {
        // Ignore URL cleanup error
      }
      this.workersByPlugin.delete(pluginId);
    }

    this.activated.delete(pluginId);
    console.log(`[PLUGIN-ENGINE] Deactivated plugin: ${pluginId}`);
  }

  /**
   * Toggles plugin state on/off.
   * Persists through IPC. Enabling an unactivated plugin activates it; re-enabling
   * an already activated plugin restores its commands without re-running its code.
   * Disabling removes its commands from the palette.
   */
  public async togglePlugin(pluginId: string, enabled: boolean): Promise<boolean> {
    const host = getHostBridge();
    if (host.has('togglePlugin')) {
      await host.togglePlugin(pluginId, enabled);
    }
    const target = this.plugins.find((p) => p.id === pluginId);
    if (target) {
      target.enabled = enabled;
      const cmds = [...(this.commandsByPlugin.get(pluginId)?.values() ?? [])];
      if (enabled) {
        if (!target.safeModeBlocked) {
          // First enable runs the code; re-enabling restores the commands it registered before.
          if (!this.activatePlugin(target)) {
            cmds.forEach((cmd) => this.onCommandRegistered?.(cmd));
          }
        }
      } else {
        if (this.onCommandUnregistered) {
          cmds.forEach((cmd) => this.onCommandUnregistered!(cmd.id));
        }
      }
    }
    return true;
  }

  public async openPluginsFolder(): Promise<void> {
    const host = getHostBridge();
    if (host.has('openPluginsFolder')) {
      await host.openPluginsFolder();
    }
  }
}

const ALLOWED_PLUGIN_MODAL_TAGS = new Set([
  'div', 'span', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's',
  'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'label', 'small',
]);

const ALLOWED_PLUGIN_MODAL_ATTRS = new Set([
  'class', 'dir', 'lang', 'title', 'colspan', 'rowspan',
]);

function sanitizePluginModalHtml(rawHtml: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const fragment = document.createDocumentFragment();

  const cloneSafeNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (!ALLOWED_PLUGIN_MODAL_TAGS.has(tag)) {
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
        return null;
      }
      const fallback = document.createDocumentFragment();
      for (const child of Array.from(el.childNodes)) {
        const safeChild = cloneSafeNode(child);
        if (safeChild) fallback.appendChild(safeChild);
      }
      return fallback;
    }

    const safeEl = document.createElement(tag);
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (ALLOWED_PLUGIN_MODAL_ATTRS.has(name)) {
        safeEl.setAttribute(name, attr.value);
      }
    }
    for (const child of Array.from(el.childNodes)) {
      const safeChild = cloneSafeNode(child);
      if (safeChild) safeEl.appendChild(safeChild);
    }
    return safeEl;
  };

  for (const child of Array.from(doc.body.childNodes)) {
    const safeChild = cloneSafeNode(child);
    if (safeChild) fragment.appendChild(safeChild);
  }
  return fragment;
}
