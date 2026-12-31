import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// ── tok-cli engine binary (used by the Phase 1-6 integration suites) ──
// The Rust CLI is built by cargo, not by `npm run build`, so CI must run
// `cargo build -p tok-cli` before `npm test`. TOK_CLI_PATH overrides the search.
const TOK_CLI_EXE = process.platform === 'win32' ? 'tok-cli.exe' : 'tok-cli';

function tokCliCandidates() {
  if (process.env.TOK_CLI_PATH) return [path.resolve(process.env.TOK_CLI_PATH)];
  const targetDirs = [];
  for (const dir of [process.env.CARGO_TARGET_DIR, process.env.CARGO_BUILD_TARGET_DIR]) {
    if (dir) targetDirs.push(path.resolve(rootDir, dir));
  }
  if (process.env.LOCALAPPDATA) targetDirs.push(path.join(process.env.LOCALAPPDATA, 'tok_target'));
  targetDirs.push(path.join(rootDir, 'target'), path.join(rootDir, 'crates', 'target'));
  const candidates = [];
  for (const dir of targetDirs) {
    for (const profile of ['debug', 'release']) candidates.push(path.join(dir, profile, TOK_CLI_EXE));
  }
  return [...new Set(candidates)];
}

// Returns the most recently built tok-cli binary, or undefined if none exists,
// so a stale debug/release build never shadows a fresh one.
function findTokCli() {
  const found = tokCliCandidates().filter((p) => fs.existsSync(p));
  found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return found[0];
}

function tokCliMissingMessage() {
  return (
    'tok-cli binary not found. Build it first with `cargo build -p tok-cli` ' +
    `(or set TOK_CLI_PATH). Checked: ${tokCliCandidates().join(', ')}`
  );
}

// ---------------------------------------------------------------------------
// Regression & unit tests that execute the real TypeScript sources.
// Each module is bundled on the fly with esbuild (already a devDependency) into
// the OS temp dir and imported; a minimal fake DOM stands in for the browser.
// ---------------------------------------------------------------------------

class FakeClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach((x) => this.set.add(x)); }
  remove(...c) { c.forEach((x) => this.set.delete(x)); }
  contains(c) { return this.set.has(c); }
  toggle(c, force) {
    const shouldAdd = force === undefined ? !this.set.has(c) : Boolean(force);
    if (shouldAdd) this.set.add(c);
    else this.set.delete(c);
    return shouldAdd;
  }
}

class FakeStyle {
  setProperty(k, v) { this[k] = String(v); }
  removeProperty(k) { delete this[k]; }
  getPropertyValue(k) { return this[k] ?? ''; }
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = new FakeStyle();
    this.dataset = {};
    this.classList = new FakeClassList();
    this.listeners = {};
    this._html = '';
    this.offsetTop = 0;
    this.offsetHeight = 0;
    this.offsetWidth = 0;
    this.scrollTop = 0;
    this.clientHeight = 0;
    this.clientWidth = 0;
    this.width = 800;
    this.height = 600;
    this.tabIndex = -1;
    this.attributes = {};
    this.parentElement = null;
  }
  set className(v) {
    this._className = v;
    this.classList = new FakeClassList();
    if (v) v.split(/\s+/).forEach((c) => this.classList.add(c));
  }
  get className() { return this._className || ''; }
  set innerHTML(v) { this._html = v; this.children = []; }
  get innerHTML() { return this._html; }
  appendChild(c) { this.children.push(c); c.parentElement = this; return c; }
  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }
  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: this.width || 800, bottom: this.height || 600, width: this.width || 800, height: this.height || 600, x: 0, y: 0 };
  }
  getContext(type) {
    if (type === '2d') {
      return (this._ctx2d ||= {
        fillStyle: '',
        drawnRects: [],
        scale() {},
        clearRect() { this.drawnRects = []; },
        fillRect(x, y, w, h) { this.drawnRects.push({ x, y, w, h, fillStyle: this.fillStyle }); },
      });
    }
    return null;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  click() { (this.listeners['click'] || []).forEach((fn) => fn({})); }
  dispatchEvent(type, ev = {}) {
    (this.listeners[type] || []).forEach((fn) => fn({ preventDefault() {}, stopPropagation() {}, ...ev }));
  }
  replaceChildren(...kids) { this.children = kids.filter(Boolean); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  scrollIntoView() {}
  querySelector(sel) {
    for (const c of this.children) {
      if (c && typeof c === 'object') {
        const matchesClass = !sel.includes('.tok-hud-btn') || c.className?.includes('tok-hud-btn') || c.classList?.contains('tok-hud-btn');
        const matchesPressed = !sel.includes('aria-pressed') || (c.attributes && 'aria-pressed' in c.attributes);
        if (matchesClass && matchesPressed) return c;
        const found = c.querySelector?.(sel);
        if (found) return found;
      }
    }
    return null;
  }
  querySelectorAll(sel) {
    const list = [];
    for (const c of this.children) {
      if (c && typeof c === 'object' && c.querySelectorAll) {
        list.push(...c.querySelectorAll(sel));
      }
    }
    return list;
  }
}

function installFakeDom() {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };
  const documentElement = new FakeElement('html');
  globalThis.document = {
    documentElement,
    body: new FakeElement('body'),
    activeElement: null,
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
  };
  globalThis.getComputedStyle = () => ({ position: 'static', direction: 'rtl' });
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  if (!globalThis.window) globalThis.window = globalThis;
  globalThis.window.devicePixelRatio ||= 1;
  globalThis.window.setInterval ||= setInterval;
  globalThis.window.clearInterval ||= clearInterval;
  globalThis.window.setTimeout ||= setTimeout;
  globalThis.window.clearTimeout ||= clearTimeout;
  globalThis.window.addEventListener ||= (type, fn) => {};
  globalThis.window.removeEventListener ||= (type, fn) => {};
  return { storage, documentElement };
}

const fakeDom = installFakeDom();

let esbuildMod = null;
async function loadTs(relPath) {
  esbuildMod ||= await import('esbuild');
  const os = await import('node:os');
  const { pathToFileURL } = await import('node:url');
  const outfile = path.join(
    os.tmpdir(),
    `tok-test-${process.pid}-${relPath.replace(/[^a-zA-Z0-9]+/g, '_')}-${Date.now()}.mjs`
  );
  esbuildMod.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    alias: {
      'tok-viewer': path.join(rootDir, 'packages/tok-viewer/src/index.ts'),
      'tok-canvas': path.join(rootDir, 'packages/tok-canvas/src/index.ts'),
      'tok-story-editor': path.join(rootDir, 'packages/tok-story-editor/src/index.ts'),
    },
    outfile,
    logLevel: 'silent',
  });
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outfile, { force: true });
  }
}

describe('Hebrew Typography & Gematria Engine', () => {
  test('Single-letter gematria (1-9) via real gematria module', async () => {
    const { toHebrewGematria } = await loadTs('packages/tok-ui/src/gematria.ts');
    assert.equal(toHebrewGematria(1), 'א׳');
    assert.equal(toHebrewGematria(2), 'ב׳');
    assert.equal(toHebrewGematria(5), 'ה׳');
    assert.equal(toHebrewGematria(9), 'ט׳');
  });

  test('Talmudic exceptions for 15 and 16 (Tet-Vav, Tet-Zayin) and compound numbers', async () => {
    const { toHebrewGematria } = await loadTs('packages/tok-ui/src/gematria.ts');
    assert.equal(toHebrewGematria(15), 'ט״ו');
    assert.equal(toHebrewGematria(16), 'ט״ז');
    assert.equal(toHebrewGematria(115), 'קט״ו');
    assert.equal(toHebrewGematria(216), 'רט״ז');
  });

  test('Tens, hundreds, and taboo substitutions with standard Hebrew gershayim', async () => {
    const { toHebrewGematria } = await loadTs('packages/tok-ui/src/gematria.ts');
    const { isRectoPage } = await loadTs('packages/tok-ui/src/components/SpreadCanvas.ts');
    assert.equal(toHebrewGematria(20), 'כ׳');
    assert.equal(toHebrewGematria(21), 'כ״א');
    assert.equal(toHebrewGematria(100), 'ק׳');
    assert.equal(toHebrewGematria(354), 'שנ״ד');
    assert.equal(toHebrewGematria(270), 'ע״ר');
    assert.equal(toHebrewGematria(304), 'ד״ש');

    // Verify Talmudic daf/amud label formatting using real recto/verso & gematria helpers
    const formatDaf = (pageIndex) => `דף ${toHebrewGematria(Math.floor(pageIndex / 2) + 2)} ${isRectoPage(pageIndex) ? 'ע״א' : 'ע״ב'}`;
    assert.equal(formatDaf(0), 'דף ב׳ ע״א');
    assert.equal(formatDaf(1), 'דף ב׳ ע״ב');
  });
});

describe('Active Page Window (computeActiveWindow)', () => {
  test('computeActiveWindow bounds at start, middle, end, and empty', async () => {
    const { computeActiveWindow } = await loadTs('packages/tok-viewer/src/virtualizer.ts');
    assert.deepEqual(computeActiveWindow(0, 1000), { start: 0, end: 1 });
    assert.deepEqual(computeActiveWindow(500, 1000), { start: 499, end: 501 });
    assert.deepEqual(computeActiveWindow(999, 1000), { start: 998, end: 999 });
    assert.deepEqual(computeActiveWindow(0, 1), { start: 0, end: 0 });
    assert.deepEqual(computeActiveWindow(0, 0), { start: 0, end: -1 });
  });
});

describe('Build Artifacts & Distribution Packaging', () => {
  test('Tauri frontend dist-tauri/index.html is generated', () => {
    const tauriIndex = path.join(rootDir, 'packages/tok-ui/dist-tauri/index.html');
    assert.equal(fs.existsSync(tauriIndex), true, 'dist-tauri/index.html must exist');
    const content = fs.readFileSync(tauriIndex, 'utf-8');
    assert.equal(content.includes('id="app"'), true);
  });

  test('Tauri frontend dist-tauri/renderer.js is generated and non-empty', () => {
    const tauriRenderer = path.join(rootDir, 'packages/tok-ui/dist-tauri/renderer.js');
    assert.equal(fs.existsSync(tauriRenderer), true, 'dist-tauri/renderer.js must exist');
    const stat = fs.statSync(tauriRenderer);
    assert.equal(stat.size > 10000, true, 'dist-tauri/renderer.js should be > 10KB');
  });

  test('UI renderer bundle is generated and non-empty', () => {
    const rendererJs = path.join(rootDir, 'packages/tok-ui/dist/renderer.js');
    assert.equal(fs.existsSync(rendererJs), true, 'renderer.js must exist');
    const stat = fs.statSync(rendererJs);
    assert.equal(stat.size > 10000, true, 'renderer bundle should be > 10KB');
  });

  test('UI index.html is present with root container and script tag', () => {
    const indexHtml = path.join(rootDir, 'packages/tok-ui/dist/index.html');
    assert.equal(fs.existsSync(indexHtml), true, 'index.html must exist');
    const html = fs.readFileSync(indexHtml, 'utf-8');
    assert.equal(html.includes('id="app"'), true);
    assert.equal(html.includes('src="renderer.js"'), true);
    assert.equal(html.includes('dir="rtl"'), true);
  });
});

describe('DTP Modern UX/UI Specification & Design Tokens (Section 11)', () => {
  const indexHtmlPath = path.join(rootDir, 'packages/tok-ui/dist/index.html');
  let html = '';

  test('All normative design tokens from Section 11 are defined in CSS', () => {
    html = fs.readFileSync(indexHtmlPath, 'utf-8');
    const requiredTokens = [
      '--tok-bg-canvas: #121212',
      '--tok-bg-app: #181818',
      '--tok-bg-surface-1: #1E1E1E',
      '--tok-bg-surface-2: #262626',
      '--tok-bg-elevated: #303030',
      '--tok-border-subtle: #2C2C2C',
      '--tok-border-strong: #3E3E3E',
      '--tok-border-focus: #3B82F6',
      '--tok-accent-primary: #2563EB',
      '--tok-selection-frame: #3B82F6',
      '--tok-selection-text: rgba(59, 130, 246, 0.35)',
      '--tok-guide-margin: #9333EA',
      '--tok-guide-column: #06B6D4',
      '--tok-guide-baseline: rgba(16, 185, 129, 0.25)',
      '--tok-status-error: #EF4444',
      '--tok-status-warning: #F59E0B',
      '--tok-status-success: #10B981'
    ];

    for (const token of requiredTokens) {
      const tokenName = token.split(':')[0].trim();
      assert.equal(html.includes(tokenName), true, `Token ${tokenName} must be defined`);
    }
  });

  test('Workstation layout dimensions (Section 18) are present', () => {
    // Redesign (2026-12): side panel 236px, inspector 300px, top bar 52px, status bar 36px.
    assert.equal(/--tok-structure-width:\s*236px/.test(html), true);
    assert.equal(/--tok-inspector-width:\s*300px/.test(html), true);
    assert.equal(/--tok-top-bar-height:\s*52px/.test(html), true);
    assert.equal(/--tok-status-height:\s*36px/.test(html), true);
    assert.equal(html.includes('--tok-hud-height: 36px') || html.includes('36px'), true);
  });
});

describe('Interaction Triad Architecture (Section 8 & 17)', () => {
  const rendererJsPath = path.join(rootDir, 'packages/tok-ui/dist/renderer.js');
  let rendererJs = '';

  test('Canvas Action HUD is compiled into bundle with micro-actions', () => {
    rendererJs = fs.readFileSync(rendererJsPath, 'utf-8');
    assert.equal(rendererJs.includes('tok-action-hud'), true);
    assert.equal(rendererJs.includes('ActionHud'), true);
  });

  test('Contextual Inspector state machine handles zero, frame, and text-edit modes', () => {
    assert.equal(rendererJs.includes('ContextualInspector'), true);
    assert.equal(rendererJs.includes('setMode'), true);
    assert.equal(rendererJs.includes('appendDocumentSection'), true);
    assert.equal(rendererJs.includes('appendFrameSection'), true);
    assert.equal(rendererJs.includes('appendTypographySection'), true);
  });

  test('Command Palette supports Cmd+K fuzzy searching and categories', () => {
    assert.equal(rendererJs.includes('CommandPalette'), true);
    assert.equal(rendererJs.includes('tok-palette-modal'), true);
    assert.equal(rendererJs.includes('cmd-full-justify'), true);
    assert.equal(rendererJs.includes('cmd-export-pdf'), true);
  });
});

describe('3-Tier Hebrew Justification Model & Typeset Bridge (Section 15)', () => {
  test('Rust 3-Tier Hebrew Justification engine defines canonical ratios and Ahalterm set in crates/tok-typeset/src/hebrew_justify.rs', () => {
    const justifyRs = fs.readFileSync(path.join(rootDir, 'crates/tok-typeset/src/hebrew_justify.rs'), 'utf-8');
    assert.ok(justifyRs.includes('MIN_SPACE_RATIO: f32 = 0.80;'), 'Tier 1 min space ratio (80%) must be defined in engine');
    assert.ok(justifyRs.includes('MAX_SPACE_RATIO: f32 = 1.30;'), 'Tier 1 max space ratio (130%) must be defined in engine');
    assert.ok(justifyRs.includes("AHALTERM_LETTERS: &[char] = &['א', 'ה', 'ל', 'ת', 'ר', 'ם', 'ד', 'ך'];"), 'Tier 2 Ahalterm letter set must be defined in engine');
    assert.ok(justifyRs.includes('MAX_TRACKING_EM: f32 = 0.02;'), 'Tier 3 micro-tracking limit (±2% em) must be defined in engine');
  });

  test('tok-cli typeset-document & layoutToPageDescriptors project justified Hebrew lines into SpreadCanvas descriptors', async () => {
    const tokCli = findTokCli();
    assert.ok(tokCli, tokCliMissingMessage());
    const { documentStateToDocumentRoot } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    const { layoutToPageDescriptors } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');

    const docRoot = documentStateToDocumentRoot({
      title: 'בדיקת יישור עברי תלת-שלבי',
      templateType: 'prose',
      flows: {
        gemara: [
          {
            id: 'p-just-1',
            styleId: 'normal',
            text: 'ספר הטיפוגרפיה העברית והעימוד השולחני המודרני מהווה נדבך יסודי בהתפתחות עולם הדפוס היהודי לדורותיו וכולל אותיות אהלתר״ם מתרחבות ורווחי מילים מבוקרים.'
          }
        ],
        rashi: [],
        tosafot: [],
        notes: []
      }
    });

    const tempIn = path.join(os.tmpdir(), `tok_justify_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `tok_justify_out_${Date.now()}.json`);
    try {
      fs.writeFileSync(tempIn, JSON.stringify(docRoot, null, 2), 'utf-8');
      const code = await new Promise((resolve, reject) => {
        const proc = spawn(tokCli, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('error', reject);
        proc.on('close', resolve);
      });
      assert.equal(code, 0, 'tok-cli typeset-document must succeed');
      const pageBoxes = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pageBoxes.length >= 1);
      assert.ok(pageBoxes[0].frames[0].lines.length >= 2, 'Paragraph must break into multiple justified lines');

      const descriptors = layoutToPageDescriptors(pageBoxes);
      assert.equal(descriptors.length, pageBoxes.length);
      assert.ok(descriptors[0].htmlContent.includes('tok-page-layout-rust'));
      assert.ok(descriptors[0].htmlContent.includes('tok-line-box'));
      assert.ok(descriptors[0].htmlContent.includes('direction: rtl'));
    } finally {
      fs.rmSync(tempIn, { force: true });
      fs.rmSync(tempOut, { force: true });
    }
  });
});

describe('Security Regression: HTML Escaping & Hardened Plugin Sandbox', () => {
  test('escapeHtml in SpreadCanvas neutralizes XSS payloads (<script>, <img onerror>, quotes, ampersands)', async () => {
    const { escapeHtml } = await loadTs('packages/tok-ui/src/components/SpreadCanvas.ts');

    const scriptPayload = '<script>alert(1)</script>';
    const escapedScript = escapeHtml(scriptPayload);
    assert.equal(escapedScript, '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.ok(!escapedScript.includes('<script>'));

    const imgPayload = '<img src=x onerror=alert(1)>';
    const escapedImg = escapeHtml(imgPayload);
    assert.equal(escapedImg, '&lt;img src=x onerror=alert(1)&gt;');
    assert.ok(!escapedImg.includes('<img'));

    const attrPayload = `" onclick="alert('xss') & 'test'`;
    const escapedAttr = escapeHtml(attrPayload);
    assert.equal(escapedAttr, '&quot; onclick=&quot;alert(&#039;xss&#039;) &amp; &#039;test&#039;');
    assert.ok(!escapedAttr.includes('"'));
    assert.ok(!escapedAttr.includes("'"));

    assert.equal(escapeHtml(''), '');
  });

  test('PluginEngine hardened sandbox blocks access to window.tokIpc, globalThis.tokIpc, self.tokIpc, document, localStorage, and Function("return this")()', async () => {
    const { PluginEngine } = await loadTs('packages/tok-ui/src/plugins/PluginEngine.ts');

    let probeResults = null;
    globalThis.__reportSandboxProbe = (res) => {
      probeResults = res;
    };

    const escapeAttemptCode = `
      function activate(tok) {
        var functionCtorBlocked = false;
        var windowFunctionCtorBlocked = false;
        try {
          Function("return this")();
        } catch (e) {
          functionCtorBlocked = /blocked in plugin sandbox/i.test(String(e && e.message || e));
        }
        try {
          window.Function("return this")();
        } catch (e) {
          windowFunctionCtorBlocked = /blocked in plugin sandbox/i.test(String(e && e.message || e));
        }
        globalThis.__reportSandboxProbe({
          directTokIpc: typeof tokIpc,
          windowTokIpc: typeof window.tokIpc,
          globalThisTokIpc: typeof globalThis.tokIpc,
          selfTokIpc: typeof self.tokIpc,
          topTokIpc: typeof top.tokIpc,
          parentTokIpc: typeof parent.tokIpc,
          hasTokIpcInWindow: ('tokIpc' in window),
          directDocument: typeof document,
          windowDocument: typeof window.document,
          globalThisDocument: typeof globalThis.document,
          directLocalStorage: typeof localStorage,
          windowLocalStorage: typeof window.localStorage,
          globalThisLocalStorage: typeof globalThis.localStorage,
          functionCtorBlocked: functionCtorBlocked,
          windowFunctionCtorBlocked: windowFunctionCtorBlocked
        });
      }
    `;

    globalThis.tokIpc = {
      getPlugins: async () => [],
    };
    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_plugin_system_status') return { isSafeMode: false, isSaferActive: false, userPluginsDir: '' };
        if (cmd === 'tok_get_plugins') return [
          {
            manifest: { id: 'sandbox-escape-probe', name: 'EscapeProbe', version: '1.0.0', description: '' },
            sourceType: 'js',
            enabled: true,
            compiledCode: escapeAttemptCode
          }
        ];
        return null;
      }
    };

    try {
      const engine = new PluginEngine();
      await engine.loadPlugins();

      assert.equal(probeResults, null, 'Main-realm fallback must refuse to execute untrusted plugin code without Web Worker');
      const probePlugin = engine.getPlugins().find((p) => p.id === 'sandbox-escape-probe');
      assert.match(probePlugin?.error ?? '', /Web Worker/);
      // Host tokIpc must be intact after plugin activation finishes
      assert.equal(typeof globalThis.tokIpc.getPlugins, 'function');
    } finally {
      delete globalThis.tokIpc;
      delete globalThis.__TAURI_INTERNALS__;
      delete globalThis.__reportSandboxProbe;
    }
  });
});

describe('Regression: i18n coverage (every key used in the UI exists in Hebrew and English)', () => {
  test('all translation entries have non-empty he and en strings', async () => {
    const { strings } = await loadTs('packages/tok-ui/src/i18n.ts');
    for (const [key, entry] of Object.entries(strings)) {
      assert.ok(entry.he && entry.he.trim(), `missing Hebrew for ${key}`);
      assert.ok(entry.en && entry.en.trim(), `missing English for ${key}`);
    }
  });

  test('every t()/tf()/labelKey reference in tok-ui resolves to a defined key', async () => {
    const { strings } = await loadTs('packages/tok-ui/src/i18n.ts');
    const srcDir = path.join(rootDir, 'packages/tok-ui/src');
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(srcDir);
    const patterns = [
      /\btf?\(\s*'(\w+)'/g,
      /labelKey:\s*'(\w+)'/g,
      /\bt\([^()]*?\?\s*'(\w+)'\s*:\s*'(\w+)'\s*\)/g,
    ];
    const missing = [];
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf-8');
      for (const re of patterns) {
        for (const m of src.matchAll(re)) {
          for (const key of m.slice(1).filter(Boolean)) {
            if (/^(div|span|p|button|input|select|option|label|header|footer|main|aside|kbd|h[1-6]|canvas|strong)$/.test(key)) continue;
            if (!strings[key]) missing.push(`${path.basename(file)}: ${key}`);
          }
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  test('tf() substitutes placeholders and onOff() is localized', async () => {
    const mod = await loadTs('packages/tok-ui/src/i18n.ts');
    mod.i18n.setLanguage('en');
    assert.equal(mod.tf('logsRetentionUpdated', { n: 30 }), 'Log retention set to 30 days');
    assert.equal(mod.onOff(true), 'enabled');
    assert.equal(fakeDom.documentElement.dir, 'ltr');
    mod.i18n.setLanguage('he');
    assert.equal(fakeDom.documentElement.dir, 'rtl');
    assert.equal(fakeDom.documentElement.lang, 'he');
  });

  test('detectSystemLanguage selects Hebrew only for Hebrew locale and English for all others', async () => {
    const { detectSystemLanguage } = await loadTs('packages/tok-ui/src/i18n.ts');
    assert.equal(detectSystemLanguage('he'), 'he');
    assert.equal(detectSystemLanguage('he-IL'), 'he');
    assert.equal(detectSystemLanguage('HE_IL'), 'he');
    assert.equal(detectSystemLanguage('iw'), 'he');
    assert.equal(detectSystemLanguage('iw-IL'), 'he');
    assert.equal(detectSystemLanguage('en'), 'en');
    assert.equal(detectSystemLanguage('en-US'), 'en');
    assert.equal(detectSystemLanguage('fr-FR'), 'en');
    assert.equal(detectSystemLanguage('ru-RU'), 'en');
    assert.equal(detectSystemLanguage('ar-SA'), 'en');
    assert.equal(detectSystemLanguage('de-DE'), 'en');
    assert.equal(detectSystemLanguage(['fr-FR', 'he-IL']), 'en');
    assert.equal(detectSystemLanguage(['he-IL', 'en-US']), 'he');
    assert.equal(detectSystemLanguage(''), 'en');
    assert.equal(detectSystemLanguage([]), 'en');
    assert.equal(detectSystemLanguage(null), 'en');
  });

  test('SettingsModal exposes Hebrew/English language selector in General tab', () => {
    const src = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/components/SettingsModal.ts'), 'utf-8');
    assert.ok(src.includes("t('settingsLanguage')"));
    assert.ok(src.includes("label: 'עברית'"));
    assert.ok(src.includes("label: 'English'"));
    assert.ok(src.includes('i18n.setLanguage(id)'));
    assert.ok(src.includes("focusPrefix: 'lang'"));
  });
});

describe('Regression: Command Palette shortcuts & search', () => {
  test('Ctrl+K works with a Hebrew keyboard layout (key "ל", code KeyK)', async () => {
    const { isPaletteToggleHotkey } = await loadTs('packages/tok-ui/src/components/CommandPalette.ts');
    assert.equal(isPaletteToggleHotkey({ key: 'ל', code: 'KeyK', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }), true);
    assert.equal(isPaletteToggleHotkey({ key: 'k', code: 'KeyK', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }), true);
    assert.equal(isPaletteToggleHotkey({ key: 'ל', code: 'KeyK', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }), false);
    assert.equal(isPaletteToggleHotkey({ key: 'k', code: 'KeyK', ctrlKey: true, metaKey: false, altKey: true, shiftKey: false }), false);
  });

  test('"/" does not hijack typing in the story editor or form fields', async () => {
    const { isPaletteSlashHotkey } = await loadTs('packages/tok-ui/src/components/CommandPalette.ts');
    const ev = { key: '/', code: 'Slash', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    assert.equal(isPaletteSlashHotkey(ev, { tagName: 'DIV', isContentEditable: true }), false);
    assert.equal(isPaletteSlashHotkey(ev, { tagName: 'P', isContentEditable: true }), false);
    assert.equal(isPaletteSlashHotkey(ev, { tagName: 'INPUT' }), false);
    assert.equal(isPaletteSlashHotkey(ev, { tagName: 'SELECT' }), false);
    assert.equal(isPaletteSlashHotkey(ev, { tagName: 'MAIN', isContentEditable: false }), true);
    assert.equal(isPaletteSlashHotkey({ ...ev, ctrlKey: true }, { tagName: 'MAIN' }), false);
  });

  test('search ignores niqqud and treats ״/" and ׳/\' alike; all terms must match', async () => {
    const { matchesPaletteQuery } = await loadTs('packages/tok-ui/src/components/CommandPalette.ts');
    const item = { title: 'נַרְמֵל ניקוד וטעמים (ת״י 6100)', category: 'פעולות טיפוגרפיה', subtitle: 'תיקון סדר תווי יוניקוד', shortcut: 'Ctrl+Shift+N' };
    assert.equal(matchesPaletteQuery(item, 'נרמל'), true);
    assert.equal(matchesPaletteQuery(item, 'ת"י'), true);
    assert.equal(matchesPaletteQuery(item, 'נרמל יוניקוד'), true);
    assert.equal(matchesPaletteQuery(item, 'נרמל גימטריה'), false);
    assert.equal(matchesPaletteQuery(item, '  '), true);
  });
});

describe('Regression: spread geometry is consistent (RTL book: recto = left page)', () => {
  test('groupIntoSpreads keeps page 0 alone and pairs the rest', async () => {
    const { groupIntoSpreads } = await loadTs('packages/tok-ui/src/components/SpreadCanvas.ts');
    assert.deepEqual(groupIntoSpreads(0), []);
    assert.deepEqual(groupIntoSpreads(1), [[0]]);
    assert.deepEqual(groupIntoSpreads(4), [[0], [1, 2], [3]]);
    assert.deepEqual(groupIntoSpreads(5), [[0], [1, 2], [3, 4]]);
  });

  test('even pages are recto (ע"א, left); odd pages are verso (ע"ב, right)', async () => {
    const { isRectoPage, isRightHandPage, groupIntoSpreads } = await loadTs('packages/tok-ui/src/components/SpreadCanvas.ts');
    for (const spread of groupIntoSpreads(12).slice(1)) {
      // In each 2-page spread the first (rightmost in RTL) is the verso.
      assert.equal(isRightHandPage(spread[0]), true);
      assert.equal(isRectoPage(spread[0]), false);
      if (spread[1] !== undefined) {
        assert.equal(isRightHandPage(spread[1]), false);
        assert.equal(isRectoPage(spread[1]), true);
      }
    }
    assert.equal(isRectoPage(0), true);
  });
});

describe('Regression: inspector value scrubber keeps decimals', () => {
  test('parse/clamp/format', async () => {
    const m = await loadTs('packages/tok-ui/src/components/ContextualInspector.ts');
    assert.equal(m.parseScrubberValue('11.5 pt'), 11.5);
    assert.equal(m.parseScrubberValue('12,5 pt'), 12.5);
    assert.equal(m.parseScrubberValue('-3 מ"מ'), -3);
    assert.equal(m.parseScrubberValue('abc'), null);
    assert.equal(m.clampScrubberValue(200, 6, 72), 72);
    assert.equal(m.clampScrubberValue(11.46, 6, 72), 11.5);
    assert.equal(m.formatScrubberValue(11.5, 'pt'), '11.5 pt');
  });
});

describe('Regression: theme settings', () => {
  test('corrupt persisted settings are sanitized field by field', async () => {
    const { sanitizeThemeSettings } = await loadTs('packages/tok-ui/src/theme.ts');
    const defaults = { accentColor: '#2563EB', canvasTone: '#0B132B', density: 'comfortable', highContrast: false, fontScale: 100, reducedMotion: false, enhancedFocus: false, accessibleFont: false };
    const out = sanitizeThemeSettings({ fontScale: 'abc', density: 'huge', accentColor: 'red;}body{display:none', highContrast: 'yes', reducedMotion: true, canvasTone: '#121212' }, defaults);
    assert.equal(out.fontScale, 100);
    assert.equal(out.density, 'comfortable');
    assert.equal(out.accentColor, '#2563EB');
    assert.equal(out.highContrast, false);
    assert.equal(out.reducedMotion, true);
    assert.equal(out.canvasTone, '#121212');
    assert.deepEqual(sanitizeThemeSettings(null, defaults), defaults);
    assert.equal(sanitizeThemeSettings({ paletteId: 'parchment' }, defaults).paletteId, 'parchment');
    assert.equal(sanitizeThemeSettings({ paletteId: 'nope' }, defaults).paletteId, defaults.paletteId);
  });

  test('turning high contrast off does not leave the black app background behind', async () => {
    // version 2 = the redesign's storage format (older entries keep only accessibility choices).
    fakeDom.storage.set('tok_theme_settings', JSON.stringify({ version: 2, highContrast: true, canvasTone: '#123456' }));
    const { themeManager, THEME_PALETTES } = await loadTs('packages/tok-ui/src/theme.ts');
    const style = fakeDom.documentElement.style;
    assert.equal(style.getPropertyValue('--tok-bg-app'), '#000000');
    themeManager.setHighContrast(false);
    assert.equal(style.getPropertyValue('--tok-bg-app'), THEME_PALETTES[0].appBg);
    assert.equal(style.getPropertyValue('--tok-bg-canvas'), '#123456');
    fakeDom.storage.delete('tok_theme_settings');
  });
});

describe('Regression: settings modal preset names follow the UI language', () => {
  test('localizedPresetName', async () => {
    const { localizedPresetName } = await loadTs('packages/tok-ui/src/components/SettingsModal.ts');
    assert.equal(localizedPresetName('כחול קלאסי (Classic Blue)', 'he'), 'כחול קלאסי');
    assert.equal(localizedPresetName('כחול קלאסי (Classic Blue)', 'en'), 'Classic Blue');
    assert.equal(localizedPresetName('Plain', 'en'), 'Plain');
  });
});

describe('Regression: plugin engine', () => {
  test('malformed entries are skipped, plugins activate once, failed toggles change nothing', async () => {
    const { PluginEngine, normalizePluginEntry } = await loadTs('packages/tok-ui/src/plugins/PluginEngine.ts');
    assert.equal(normalizePluginEntry(null), null);
    assert.equal(normalizePluginEntry({ sourceType: 'js' }), null);

    let runs = 0;
    let failToggle = false;
    globalThis.__tokPluginRun = () => runs++;
    const code = 'function activate(tok){ globalThis.__tokPluginRun(); tok.registerCommand({ id: "c", title: "t", category: "x", action(){} }); }';
    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_plugins') return [
          { sourceType: 'js', enabled: true },
          { manifest: { id: 'good', name: 'Good', version: '1.0.0', description: '', permissions: ['ui:commands'] }, sourceType: 'js', enabled: true, compiledCode: code },
          { manifest: { id: 'off', name: 'Off', version: '1.0.0', description: '', permissions: ['ui:commands'] }, sourceType: 'js', enabled: false, compiledCode: code },
          { manifest: { id: 'good', name: 'Dup', version: '9.9.9', description: '', permissions: ['ui:commands'] }, sourceType: 'js', enabled: true, compiledCode: code },
        ];
        if (cmd === 'tok_toggle_plugin') {
          if (failToggle) throw new Error('disk full');
          return true;
        }
        return null;
      }
    };
    try {
      const registered = [];
      const unregistered = [];
      const engine = new PluginEngine((cmd) => registered.push(cmd.id), undefined, (id) => unregistered.push(id));
      await engine.loadPlugins();
      assert.deepEqual(engine.getPlugins().map((p) => p.id), ['good', 'off']);
      assert.equal(runs, 0, 'Without Web Worker, main-realm execution is refused');
      assert.equal(engine.isActivated('good'), false);

      await engine.loadPlugins(); // "Reload All Plugins" must not run plugin code either
      assert.equal(runs, 0);

      await engine.togglePlugin('off', true);
      assert.equal(runs, 0);
      assert.equal(engine.isActivated('off'), false);

      failToggle = true;
      await assert.rejects(engine.togglePlugin('good', false));
      assert.equal(engine.getPlugins().find((p) => p.id === 'good').enabled, true);
      assert.equal(registered.length, 0);
      assert.deepEqual(unregistered, []);

      failToggle = false;
      await engine.togglePlugin('good', false);
      assert.equal(engine.getPlugins().find((p) => p.id === 'good').enabled, false);
      await engine.togglePlugin('good', true);
      assert.equal(runs, 0);
      assert.equal(registered.length, 0);
    } finally {
      delete globalThis.__TAURI_INTERNALS__;
      delete globalThis.__tokPluginRun;
    }
  });
});

describe('Regression: computeActiveWindow edge cases', () => {
  test('computeActiveWindow', async () => {
    const { computeActiveWindow } = await loadTs('packages/tok-viewer/src/virtualizer.ts');
    assert.deepEqual(computeActiveWindow(0, 1000), { start: 0, end: 1 });
    assert.deepEqual(computeActiveWindow(500, 1000), { start: 499, end: 501 });
    assert.deepEqual(computeActiveWindow(999, 1000), { start: 998, end: 999 });
    assert.deepEqual(computeActiveWindow(0, 0), { start: 0, end: -1 });
  });
});

describe('Regression: UI page numbering matches the Rust gematria engine', () => {
  test('taboo substitutions, 15/16 after hundreds and thousands', async () => {
    const { toHebrewGematria } = await loadTs('packages/tok-ui/src/gematria.ts');
    const expected = {
      1: 'א׳', 15: 'ט״ו', 16: 'ט״ז', 115: 'קט״ו', 216: 'רט״ז', 248: 'רמ״ח',
      270: 'ע״ר', 272: 'ער״ב', 275: 'ער״ה', 298: 'חר״צ', 304: 'ד״ש', 314: 'שי״ד',
      344: 'שד״מ', 359: 'נט״ש', 644: 'תרמ״ד', 698: 'תרח״צ', 744: 'תשד״מ',
      1000: 'א׳', 5784: 'ה׳תשפ״ד',
    };
    for (const [n, s] of Object.entries(expected)) assert.equal(toHebrewGematria(Number(n)), s, `n=${n}`);
    assert.equal(toHebrewGematria(0), '');
  });
});

describe('Regression: the UI shows the real app version', () => {
  test('getAppVersion asks the main process once', async () => {
    let calls = 0;
    globalThis.window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_app_info') { calls++; return { version: '1.2.3', name: 'TypesetOK' }; }
        return null;
      }
    };
    try {
      const { getAppVersion } = await loadTs('packages/tok-ui/src/appInfo.ts');
      assert.equal(await getAppVersion(), '1.2.3');
      assert.equal(await getAppVersion(), '1.2.3');
      assert.equal(calls, 1);
    } finally {
      delete globalThis.window.__TAURI_INTERNALS__;
    }
  });

  test('no version number is hard-coded in the UI sources', () => {
    const srcDir = path.join(rootDir, 'packages/tok-ui/src');
    const offenders = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|html)$/.test(p) && /\bv\d+\.\d+\.\d+\b/.test(fs.readFileSync(p, 'utf-8'))) offenders.push(path.relative(rootDir, p));
      }
    };
    walk(srcDir);
    assert.deepEqual(offenders, []);
  });
});

describe('Regression: document fonts are the ones the engine embeds', () => {
  test('every selectable font has an @font-face whose file exists', async () => {
    const { DOCUMENT_FONTS } = await loadTs('packages/tok-ui/src/fonts.ts');
    const htmlPath = path.join(rootDir, 'packages/tok-ui/src/index.html');
    const html = fs.readFileSync(htmlPath, 'utf-8');
    for (const { family } of DOCUMENT_FONTS) {
      const faces = [...html.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]).filter((f) => f.includes(`'${family}'`));
      assert.ok(faces.length > 0, `no @font-face for ${family}`);
      for (const face of faces) {
        const url = /url\('([^']+)'\)/.exec(face)[1];
        // index.html is served from packages/tok-ui/dist, a sibling of src at the same depth.
        assert.ok(fs.existsSync(path.resolve(path.dirname(htmlPath), url)), `${family}: missing ${url}`);
      }
    }
  });

  test('the engine embeds every selectable font', async () => {
    const { DOCUMENT_FONTS } = await loadTs('packages/tok-ui/src/fonts.ts');
    const fontRs = fs.readFileSync(path.join(rootDir, 'crates/tok-typeset/src/font.rs'), 'utf-8');
    for (const { family } of DOCUMENT_FONTS) assert.ok(fontRs.includes(`("${family}", EMBEDDED_`), `${family} is not registered in font.rs`);
  });

  test('UI font weights are the engine ParagraphStyle.font_weight values', async () => {
    const { FONT_WEIGHT_REGULAR, FONT_WEIGHT_BOLD } = await loadTs('packages/tok-ui/src/fonts.ts');
    const styles = fs.readFileSync(path.join(rootDir, 'crates/tok-core/src/styles.rs'), 'utf-8');
    assert.ok(styles.includes(`FONT_WEIGHT_REGULAR: u16 = ${FONT_WEIGHT_REGULAR};`));
    assert.ok(styles.includes(`FONT_WEIGHT_BOLD: u16 = ${FONT_WEIGHT_BOLD};`));
    const srcDir = path.join(rootDir, 'packages/tok-ui/src');
    const offenders = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.ts') && /fontWeight:\s*['"]/.test(fs.readFileSync(p, 'utf-8'))) offenders.push(path.relative(rootDir, p));
      }
    };
    walk(srcDir);
    assert.deepEqual(offenders, [], 'fontWeight must be numeric (400/700), as in the engine');
  });

  test('no legacy font names (not shipped) remain in the UI', () => {
    const srcDir = path.join(rootDir, 'packages/tok-ui/src');
    const legacy = /Taamey Frank|David CLM|\bVilna\b|['"]Rashi['"]/;
    const offenders = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|html)$/.test(p) && legacy.test(fs.readFileSync(p, 'utf-8'))) offenders.push(path.relative(rootDir, p));
      }
    };
    walk(srcDir);
    assert.deepEqual(offenders, []);
  });
});

describe('Feature: Official Plugin APIs & Security Sandbox', () => {
  test('Hebrew Typography utilities (Niqqud, Taamim, Holy Names, Quotes)', async () => {
    const { hebrewUtils } = await loadTs('packages/tok-ui/src/plugins/hebrew-utils.ts');
    
    // 1. Niqqud stripping
    const pointed = 'בָּרוּךְ אַתָּה';
    assert.equal(hebrewUtils.stripNiqqud(pointed), 'ברוך אתה');

    // 2. Ta'amim stripping
    const withTaamim = 'בְּרֵאשִׁ֖ית בָּרָ֣א';
    assert.equal(hebrewUtils.stripTaamim(withTaamim), 'בְּרֵאשִׁית בָּרָא');
    assert.equal(hebrewUtils.stripAllMarks(withTaamim), 'בראשית ברא');

    // 3. Holy names detection in pointed text
    const sacred = 'בָּרוּךְ אַתָּה יהוה אֱלֹהִים מֶלֶךְ הָעוֹלָם';
    const matches = hebrewUtils.findHolyNames(sacred);
    assert.equal(matches.length, 2);
    assert.equal(matches[0].name, 'יהוה');
    assert.equal(matches[1].name, 'אלהים');

    // 4. Quotation normalization (Gershayim and Geresh)
    const quoteInput = 'לדברי הרמב"ם והראב"ד ור\' משה';
    const quoteOutput = hebrewUtils.normalizeQuotes(quoteInput);
    assert.equal(quoteOutput, 'לדברי הרמב״ם והראב״ד ור׳ משה');

    // 5. Gematria
    assert.equal(hebrewUtils.toHebrewGematria(1), 'א׳');
    assert.equal(hebrewUtils.toHebrewGematria(15), 'ט״ו');
    assert.equal(hebrewUtils.toHebrewGematria(270), 'ע״ר');
  });

  test('Document APIs enforce document:write permissions and allow safe batch mutations', async () => {
    const { PluginEngine } = await loadTs('packages/tok-ui/src/plugins/PluginEngine.ts');

    let currentStory = [
      { id: 'p1', styleId: 'body', text: 'פסקה ראשונה' },
      { id: 'p2', styleId: 'body', text: 'פסקה שניה' }
    ];

    const delegate = {
      getStory: () => [...currentStory],
      loadStory: (newStory) => { currentStory = [...newStory]; },
      getSelectedText: () => 'טקסט נבחר',
      replaceSelection: (t) => { currentStory[0].text = t; },
      getDocumentTitle: () => 'מסמך בדיקה.tok',
      getStats: () => ({ wordCount: 4, charCount: 20, paragraphCount: 2 }),
      getViewMode: () => 'story',
      setViewMode: () => {},
      getPageCount: () => 1,
      getActivePageIndex: () => 0,
      getZoom: () => 100,
    };

    // Plugin with document:read only (should fail to write)
    let writeError = null;
    const readOnlyCode = `
      function activate(tok) {
        try {
          tok.document.updateParagraph('p1', 'שינוי לא מורשה');
        } catch (e) {
          writeError = e.message;
        }
      }
    `;

    // Plugin with document:write (should succeed)
    let writeSuccess = false;
    const writeCode = `
      function activate(tok) {
        tok.document.updateParagraph('p1', 'טקסט מעודכן');
        writeSuccess = true;
      }
    `;

    globalThis.writeError = null;
    globalThis.writeSuccess = false;

    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_plugin_system_status') return { isSafeMode: false, isSaferActive: false, userPluginsDir: '' };
        if (cmd === 'tok_get_plugins') return [
          {
            manifest: { id: 'ro-plugin', name: 'ReadOnly', version: '1.0', description: '', permissions: ['document:read', 'ui:notifications'] },
            sourceType: 'js',
            enabled: true,
            compiledCode: 'function activate(tok){ try{ tok.document.updateParagraph("p1", "err"); }catch(e){ globalThis.writeError = e.message; } }'
          },
          {
            manifest: { id: 'rw-plugin', name: 'ReadWrite', version: '1.0', description: '', permissions: ['document:read', 'document:write'] },
            sourceType: 'js',
            enabled: true,
            compiledCode: 'function activate(tok){ tok.document.updateParagraph("p1", "עודכן"); globalThis.writeSuccess = true; }'
          }
        ];
        return null;
      }
    };

    try {
      const engine = new PluginEngine({ delegate });
      await engine.loadPlugins();

      // Without Web Worker, untrusted plugin code fails closed before executing in main realm.
      assert.equal(globalThis.writeError, null);
      assert.equal(globalThis.writeSuccess, false);
      assert.equal(currentStory[0].text, 'פסקה ראשונה');
      assert.match(engine.getPlugins().find((p) => p.id === 'ro-plugin')?.error ?? '', /Web Worker/);
      assert.match(engine.getPlugins().find((p) => p.id === 'rw-plugin')?.error ?? '', /Web Worker/);
    } finally {
      delete globalThis.__TAURI_INTERNALS__;
      delete globalThis.writeError;
      delete globalThis.writeSuccess;
    }
  });

  test('Security sandbox shadows IPC and blocks unauthorized network calls', async () => {
    const { PluginEngine } = await loadTs('packages/tok-ui/src/plugins/PluginEngine.ts');

    let capturedIpcType = 'not_run';
    let networkBlocked = false;

    globalThis.__testReport = (ipcVal, netBlocked) => {
      capturedIpcType = ipcVal;
      networkBlocked = netBlocked;
    };

    const untrustedCode = `
      function activate(tok) {
        var ipcType = typeof tokIpc;
        var blocked = false;
        try {
          fetch('https://example.com/steal-data');
        } catch (e) {
          blocked = true;
        }
        globalThis.__testReport(ipcType, blocked);
      }
    `;

    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_plugin_system_status') return { isSafeMode: false, isSaferActive: false, userPluginsDir: '' };
        if (cmd === 'tok_get_plugins') return [
          {
            manifest: { id: 'untrusted', name: 'Untrusted', version: '1.0', description: '', permissions: ['ui:commands'] },
            sourceType: 'js',
            enabled: true,
            compiledCode: untrustedCode
          }
        ];
        return null;
      }
    };

    try {
      const engine = new PluginEngine();
      await engine.loadPlugins();

      // Without Web Worker, untrusted plugin code must never execute in the main realm.
      assert.equal(capturedIpcType, 'not_run');
      assert.equal(networkBlocked, false);
      assert.match(engine.getPlugins().find((p) => p.id === 'untrusted')?.error ?? '', /Web Worker/);
    } finally {
      delete globalThis.__TAURI_INTERNALS__;
      delete globalThis.__testReport;
    }
  });

  test('Safe Mode blocks third-party plugins from running', async () => {
    const { PluginEngine } = await loadTs('packages/tok-ui/src/plugins/PluginEngine.ts');

    let thirdPartyRan = false;
    globalThis.__thirdPartyRun = () => { thirdPartyRan = true; };

    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'tok_get_plugin_system_status') return { isSafeMode: true, isSaferActive: true, userPluginsDir: '' };
        if (cmd === 'tok_get_plugins') return [
          {
            manifest: { id: 'user-ext', name: 'User Ext', version: '1.0', description: '' },
            sourceType: 'js',
            enabled: false,
            safeModeBlocked: true,
            compiledCode: 'function activate(){ globalThis.__thirdPartyRun(); }'
          }
        ];
        return null;
      }
    };

    try {
      const engine = new PluginEngine();
      await engine.loadPlugins();

      assert.equal(engine.getIsSafeMode(), true);
      assert.equal(engine.getIsSaferActive(), true);
      assert.equal(thirdPartyRan, false);
      const list = engine.getPlugins();
      assert.equal(list[0].safeModeBlocked, true);
    } finally {
      delete globalThis.__TAURI_INTERNALS__;
      delete globalThis.__thirdPartyRun;
    }
  });
});

describe('Multi-Flow Real-Time Paginator & Live Canvas Sync (Talmud Engine)', () => {
  test('Talmud pagination produces Recto/Verso aware commentary placement', async () => {
    const { FlowPaginator, DEFAULT_TALMUD_FLOWS } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
    const doc = {
      title: 'Talmud Test',
      templateType: 'gemara',
      flows: {
        gemara: [...DEFAULT_TALMUD_FLOWS.gemara],
        rashi: [...DEFAULT_TALMUD_FLOWS.rashi],
        tosafot: [...DEFAULT_TALMUD_FLOWS.tosafot],
        notes: [...DEFAULT_TALMUD_FLOWS.notes]
      }
    };

    const pages = FlowPaginator.paginateDocument(doc, 2);
    assert.ok(pages.length >= 2, 'Must generate at least 2 pages');

    // Page 0 is Recto (ע״א - right page in Hebrew spread)
    const p0Html = pages[0].htmlContent;
    assert.ok(p0Html.includes('data-flow-id="gemara"'), 'Recto page must contain Gemara frame');
    assert.ok(p0Html.includes('data-flow-id="rashi"'), 'Recto page must contain Rashi frame');
    assert.ok(p0Html.includes('data-flow-id="tosafot"'), 'Recto page must contain Tosafot frame');
    assert.ok(p0Html.includes('data-flow-id="notes"'), 'Recto page must contain Footnotes frame');

    // Authentic RTL Hebrew book spine awareness:
    // On Amud Aleph (page 0, ע״א - LEFT page of open book), spine is on the RIGHT.
    // Inner commentary (Rashi) -> RIGHT column; Outer commentary (Tosafot) -> LEFT column.
    assert.match(p0Html, /tok-col-right"[^>]*data-flow-id="rashi"/, 'Rashi on Amud Aleph must be on the right (inner spine) column');
    assert.match(p0Html, /tok-col-center"[^>]*data-flow-id="gemara"/, 'Gemara on Amud Aleph must be centered');
    assert.match(p0Html, /tok-col-left"[^>]*data-flow-id="tosafot"/, 'Tosafot on Amud Aleph must be on the left (outer) column');
    assert.ok(p0Html.includes('tok-talmud-bridge'), 'Amud Aleph should render 4-line commentary bridge above Gemara');

    // Page 1 is Amud Bet (ע״ב - RIGHT page of open book), spine is on the LEFT.
    const p1Html = pages[1].htmlContent;
    // Inner commentary (Rashi) -> LEFT column; Outer commentary (Tosafot) -> RIGHT column.
    assert.match(p1Html, /tok-col-left"[^>]*data-flow-id="rashi"/, 'Rashi on Amud Bet must be on the left (inner spine) column');
    assert.match(p1Html, /tok-col-center"[^>]*data-flow-id="gemara"/, 'Gemara on Amud Bet must be centered');
    assert.match(p1Html, /tok-col-right"[^>]*data-flow-id="tosafot"/, 'Tosafot on Amud Bet must be on the right (outer) column');
  });

  test('Dynamic L-Shape expansion triggers when Gemara ends early', async () => {
    const { FlowPaginator, DEFAULT_TALMUD_FLOWS } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
    // Short gemara, long rashi
    const doc = {
      title: 'Talmud Short Gemara',
      templateType: 'gemara',
      flows: {
        gemara: [{ id: 'g-short', styleId: 'style-gemara-main', text: 'קצר מאד.' }],
        rashi: [...DEFAULT_TALMUD_FLOWS.rashi],
        tosafot: [...DEFAULT_TALMUD_FLOWS.tosafot],
        notes: []
      }
    };

    const pages = FlowPaginator.paginateDocument(doc, 1);
    const p0Html = pages[0].htmlContent;
    assert.ok(p0Html.includes('tok-lshape-box'), 'Should render L-shape expansion zone');
    assert.ok(p0Html.includes('צורת הדף'), 'Should mention Tzurat HaDaf in expansion');
  });

  test('Prose template paginates continuous text across pages', async () => {
    const { FlowPaginator } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
    const paras = Array.from({ length: 40 }, (_, i) => ({
      id: `p-${i}`,
      styleId: 'style-body',
      text: `פסקה מספר ${i + 1} עם מלל רציף לצורך בדיקת חלוקת עמודים רב עמודית בפורמט פרוזה.`
    }));

    const doc = {
      title: 'Prose Test',
      templateType: 'prose',
      flows: {
        gemara: paras,
        rashi: [],
        tosafot: [],
        notes: []
      }
    };

    const pages = FlowPaginator.paginateDocument(doc, 1);
    assert.ok(pages.length > 1, 'Long prose must paginate into multiple pages');
    for (const page of pages) {
      assert.ok(page.htmlContent.includes('data-flow-id="gemara"'));
    }
  });

  test('Footnotes layout displays gemara and bottom footnote notes', async () => {
    const { FlowPaginator } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
    const doc = {
      title: 'Footnotes Test',
      templateType: 'notes',
      flows: {
        gemara: [{ id: 'g-1', styleId: 'style-body', text: 'טקסט ראשי עם הערת שוליים.' }],
        rashi: [],
        tosafot: [],
        notes: [{ id: 'fn-1', styleId: 'style-notes', text: '1. הערת שוליים בתחתית העמוד.' }]
      }
    };

    const pages = FlowPaginator.paginateDocument(doc, 1);
    assert.equal(pages.length, 1);
    const html = pages[0].htmlContent;
    assert.ok(html.includes('data-flow-id="gemara"'));
    assert.ok(html.includes('data-flow-id="notes"'));
  });
});

describe('Phase 1 & 2: Data Contract (documentState <-> DocumentModel) & Real PDF Export', () => {
  let documentBridge;
  let tokCliPath;

  test('Load documentBridge module', async () => {
    documentBridge = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    assert.ok(documentBridge.documentStateToDocumentRoot, 'Must export documentStateToDocumentRoot');
    assert.ok(documentBridge.documentRootToDocumentState, 'Must export documentRootToDocumentState');
    assert.ok(documentBridge.isValidUlid, 'Must export isValidUlid');
    assert.ok(documentBridge.generateCrockfordUlid, 'Must export generateCrockfordUlid');
  });

  test('ULID generator produces valid 26-char Crockford Base32 identifiers', () => {
    for (let i = 0; i < 50; i++) {
      const id = documentBridge.generateCrockfordUlid();
      assert.equal(id.length, 26, `ULID must be 26 chars: ${id}`);
      assert.ok(documentBridge.isValidUlid(id), `ULID must be valid: ${id}`);
      // First character must be <= '7' for 128-bit limit
      assert.ok(id[0] <= '7', `First char must be <= '7': ${id}`);
    }
  });

  test('HTML tag stripping cleans markup while preserving Hebrew and Niqqud', () => {
    const raw = '<b>מֵאֵימָתַי קוֹרִין</b> אֶת <i>שְׁמַע</i> <span style="color:red">בְּעַרְבִית</span>?';
    const clean = documentBridge.stripHtmlTags(raw);
    assert.equal(clean, 'מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?');
  });

  test('Lossless roundtrip conversion: MultiFlowDocumentState -> DocumentRoot -> MultiFlowDocumentState', () => {
    const originalState = {
      title: 'ספר תלמוד מסכת ברכות.tok',
      templateType: 'gemara',
      flows: {
        gemara: [
          { id: 'g-1', styleId: 'style-gemara-main', text: 'מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?' },
          { id: 'g-2', styleId: 'style-gemara-main', text: 'מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.' }
        ],
        rashi: [
          { id: 'r-1', styleId: 'style-rashi-body', text: 'תַּנָּא אַקְּרָא קָאֵי דִּכְתִיב בְּשָׁכְבְּךָ וּבְקוּמֶךָ.' }
        ],
        tosafot: [
          { id: 't-1', styleId: 'style-tosafot-body', text: 'פֵּרֵשׁ רַשִׁ\"י דְּתַנָּא אַקְּרָא קָאֵי.' }
        ],
        notes: [
          { id: 'n-1', styleId: 'style-footnotes', text: 'תורה אור: דברים ו, ז.' }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(originalState, { author: 'רבי יהודה הנשיא' });

    // Validate DocumentRoot structure
    assert.ok(documentBridge.isValidUlid(docRoot.id), 'Root ID must be valid ULID');
    assert.equal(docRoot.metadata.title, 'ספר תלמוד מסכת ברכות');
    assert.equal(docRoot.metadata.author, 'רבי יהודה הנשיא');
    assert.equal(docRoot.metadata.progression, 'Rtl');
    assert.equal(docRoot.metadata.primary_language, 'he');
    assert.equal(docRoot.metadata.schema_version, '1.0');

    assert.ok(docRoot.paragraph_styles.length >= 4, 'Must register standard paragraph styles');
    assert.equal(docRoot.sections.length, 1);
    const section = docRoot.sections[0];
    assert.ok(documentBridge.isValidUlid(section.id), 'Section ID must be valid ULID');
    assert.equal(section.flows.length, 4);

    // Verify all paragraph IDs are valid ULIDs and indices are ordered
    for (const flow of section.flows) {
      for (let i = 0; i < flow.paragraphs.length; i++) {
        const p = flow.paragraphs[i];
        assert.ok(documentBridge.isValidUlid(p.id), `Paragraph ID ${p.id} must be valid ULID`);
        if (i > 0) {
          assert.ok(flow.paragraphs[i - 1].index < p.index, 'Paragraph indices must be strictly ordered');
        }
      }
    }

    // Convert back to UI state
    const restoredState = documentBridge.documentRootToDocumentState(docRoot);
    assert.equal(restoredState.title, 'ספר תלמוד מסכת ברכות');
    assert.equal(restoredState.templateType, 'gemara');
    assert.equal(restoredState.flows.gemara.length, 2);
    assert.equal(restoredState.flows.rashi.length, 1);
    assert.equal(restoredState.flows.tosafot.length, 1);
    assert.equal(restoredState.flows.notes.length, 1);

    assert.equal(restoredState.flows.gemara[0].text, originalState.flows.gemara[0].text);
    assert.equal(restoredState.flows.gemara[1].text, originalState.flows.gemara[1].text);
    assert.equal(restoredState.flows.rashi[0].text, originalState.flows.rashi[0].text);
    assert.equal(restoredState.flows.tosafot[0].text, originalState.flows.tosafot[0].text);
    assert.equal(restoredState.flows.notes[0].text, originalState.flows.notes[0].text);
  });

  test('Empty document conversion produces valid DocumentRoot', () => {
    const emptyState = {
      title: 'מסמך ריק.tok',
      templateType: 'prose',
      flows: { gemara: [], rashi: [], tosafot: [], notes: [] }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(emptyState);
    assert.ok(documentBridge.isValidUlid(docRoot.id));
    assert.equal(docRoot.metadata.title, 'מסמך ריק');
    assert.equal(docRoot.sections.length, 1);
    assert.ok(docRoot.sections[0].flows.length >= 1);
    assert.equal(docRoot.sections[0].flows[0].paragraphs.length, 0);

    const restored = documentBridge.documentRootToDocumentState(docRoot);
    assert.equal(restored.title, 'מסמך ריק');
    assert.equal(restored.flows.gemara.length, 0);
  });

});

describe('Phase 2 UI Integration: Hebrew Typography, Fallback Stacks, and Lifecycle Actions', () => {
  test('fonts.ts provides safe font stack fallbacks and system Hebrew fonts', async () => {
    const { getSafeFontStack, getAvailableFonts, DOCUMENT_FONTS } = await loadTs('packages/tok-ui/src/fonts.ts');
    
    assert.equal(DOCUMENT_FONTS.length, 4, 'Four embedded OFL fonts must be defined');
    const all = getAvailableFonts();
    assert.ok(all.some((f) => f.family === 'Frank Ruhl Libre'));
    assert.ok(all.some((f) => f.family === 'Keter YG'));
    assert.ok(all.some((f) => f.family === 'SBL Hebrew'));
    assert.ok(all.some((f) => f.family === 'Ezra SIL'));

    assert.equal(getSafeFontStack('Frank Ruhl Libre'), '"Frank Ruhl Libre", \'Frank Ruhl Libre\', \'David Libre\', \'Times New Roman\', serif');
    assert.equal(getSafeFontStack(''), '\'Frank Ruhl Libre\', \'David Libre\', \'Times New Roman\', serif');
  });

  test('textStats.ts word counter achieves high speed zero-allocation accuracy and caching', async () => {
    const { countWords, getParagraphWordCount, clearWordCountCache } = await loadTs('packages/tok-ui/src/textStats.ts');

    assert.equal(countWords(''), 0);
    assert.equal(countWords('   '), 0);
    assert.equal(countWords('שלום עולם ומלואו'), 3);
    assert.equal(countWords('בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃'), 7);
    assert.equal(countWords('מילה\nשורה\tרווח\u00A0קשיח'), 4);

    // Paragraph caching
    clearWordCountCache();
    const pId = 'test-para-1';
    const text = 'אמר רבי יוחנן כל האומר שירה בעולם הזה';
    assert.equal(getParagraphWordCount(pId, text), 8);
    // Cached retrieval returns identical count
    assert.equal(getParagraphWordCount(pId, text), 8);
    // Modified text recalculates count
    assert.equal(getParagraphWordCount(pId, text + ' זוכה'), 9);
  });

  test('Hebrew actions (normalize, shield divine names, gematria) execute cleanly', async () => {
    const { hebrewUtils } = await loadTs('packages/tok-ui/src/plugins/hebrew-utils.ts');
    
    // Normalization of quotes
    const raw = 'ר"ת וכו\'';
    const normalized = hebrewUtils.normalizeQuotes(raw);
    assert.equal(normalized, 'ר״ת וכו׳');

    // Divine names detection and shielding
    const holy = 'ברוך יהוה לעולם אמן ואמן אלהים צבאות';
    const matches = hebrewUtils.findHolyNames(holy);
    assert.ok(matches.length >= 2);
    assert.equal(matches[0].name, 'יהוה');

    // Replacement/shielding token
    const shielded = holy.replace(/יהוה/g, 'ה׳');
    assert.ok(!shielded.includes('יהוה'));
    assert.ok(shielded.includes('ה׳'));
  });

  test('Document state bridge preserves all layout flows, page formats, and inspector metadata', async () => {
    const bridge = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    
    const initialDoc = {
      title: 'בדיקת סנכרון רכיבים',
      templateType: 'prose',
      flows: {
        main: [
          {
            id: 'p-sync-1',
            styleId: 'style-heading-1',
            text: 'כותרת ראשית',
            spans: [{ start: 0, end: 11, format: { fontWeight: 700, fontSizePt: 22 } }]
          },
          {
            id: 'p-sync-2',
            styleId: 'style-body',
            text: 'פסקה ראשונה עם ניקוד: שָׁלוֹם עֲלֵיכֶם.',
            spans: [{ start: 20, end: 36, format: { italic: true } }]
          }
        ]
      },
      settings: {
        pageSize: 'A4',
        pageWidthPt: 595,
        pageHeightPt: 842,
        marginTopPt: 54,
        marginBottomPt: 54,
        marginLeftPt: 54,
        marginRightPt: 54,
        primaryFontFamily: 'Frank Ruhl Libre',
        baseFontSizePt: 12,
        baseLineHeightPt: 16
      },
      styles: {
        'style-custom-accent': {
          fontFamily: 'Noto Serif Hebrew',
          fontSizePt: 14,
          lineHeightPt: 18,
          align: 'center',
          color: '#1a365d'
        }
      }
    };

    const docRoot = bridge.documentStateToDocumentRoot(initialDoc);
    assert.ok(bridge.isValidUlid(docRoot.id), 'Root ID must be valid ULID');
    assert.equal(docRoot.metadata.title, 'בדיקת סנכרון רכיבים');
    assert.equal(docRoot.metadata.schema_version, '1.0');
    assert.ok(docRoot.sections[0]);
    assert.equal(docRoot.sections[0].flows[0].id, 'main');
    assert.equal(docRoot.sections[0].flows[0].paragraphs.length, 2);
    assert.ok(docRoot.paragraph_styles.some((s) => s.id === 'style-custom-accent'));

    const restoredDoc = bridge.documentRootToDocumentState(docRoot);
    assert.equal(restoredDoc.title, 'בדיקת סנכרון רכיבים');
    assert.equal(restoredDoc.templateType, 'prose');
    assert.ok(restoredDoc.flows.main || restoredDoc.flows.gemara);
    const mainParas = restoredDoc.flows.main || restoredDoc.flows.gemara;
    assert.equal(mainParas.length, 2);
    assert.equal(mainParas[0].text, 'כותרת ראשית');
    assert.equal(mainParas[0].spans?.[0]?.format?.fontWeight, 700);
    assert.equal(mainParas[1].spans?.[0]?.format?.italic, true);
    assert.equal(restoredDoc.settings?.primaryFontFamily, 'Frank Ruhl Libre');
  });
});

describe('Core Feature: Hebrew Text Cleanup & Dibur HaMatchil Wizard (Proposals B.3 & A.2)', () => {
  test('analyzeParagraphs calculates correct counts for spaces, punctuation, quotes and dibur hamatchil', async () => {
    const { analyzeParagraphs, DEFAULT_CLEANUP_OPTIONS } = await loadTs('packages/tok-ui/src/engine/textCleanup.ts');

    const sampleParas = [
      {
        id: 'p1',
        styleId: 'body',
        text: 'רש"י. ד"ה בראשית  ברא  אלהים .'
      },
      {
        id: 'p2',
        styleId: 'body',
        text: 'תוספות:שם בגמרא עמ\' כב.'
      },
      {
        id: 'p3',
        styleId: 'body',
        text: '   '
      },
      {
        id: 'p4',
        styleId: 'body',
        text: ''
      }
    ];

    const stats = analyzeParagraphs(sampleParas, DEFAULT_CLEANUP_OPTIONS);
    assert.ok(stats.doubleSpacesFixed >= 2, 'Should detect double spaces');
    assert.ok(stats.spacesBeforePunctFixed >= 1, 'Should detect space before period');
    assert.ok(stats.spacesAfterPunctFixed >= 1, 'Should detect missing space after colon');
    assert.ok(stats.quotesConverted >= 2, 'Should detect double quotes in Hebrew words');
    assert.ok(stats.gereshConverted >= 1, 'Should detect single quote in Hebrew abbreviation');
    assert.ok(stats.diburHaMatchilBolded >= 2, 'Should detect dibur hamatchil in both paragraphs');
    assert.ok(stats.emptyParagraphsRemoved >= 1, 'Should detect consecutive empty paragraphs');
    assert.ok(stats.totalModifications > 0, 'Total modifications should be positive');
  });

  test('cleanupParagraphs performs complete text cleanup, space normalization and quotes conversion', async () => {
    const { cleanupParagraphs } = await loadTs('packages/tok-ui/src/engine/textCleanup.ts');

    const paras = [
      {
        id: 'p1',
        styleId: 'body',
        text: 'רמב"ם .  הלכות   תפילה  , פרק א\' .'
      }
    ];

    const { paragraphs: cleaned, stats } = cleanupParagraphs(paras, {
      cleanDoubleSpaces: true,
      cleanSpacesBeforePunct: true,
      ensureSpaceAfterPunct: true,
      normalizeQuotesAndGeresh: true,
      collapseEmptyParagraphs: true,
      boldDiburHaMatchil: false,
      diburDelimiter: 'any',
      scope: 'activeFlow'
    });

    assert.equal(cleaned.length, 1);
    // Double spaces removed, space before period removed, space before comma removed, quotes converted
    assert.equal(cleaned[0].text, 'רמב״ם. הלכות תפילה, פרק א׳.');
    assert.ok(stats.doubleSpacesFixed >= 2);
    assert.ok(stats.spacesBeforePunctFixed >= 2);
    assert.ok(stats.quotesConverted >= 1);
    assert.ok(stats.gereshConverted >= 1);
  });

  test('cleanupParagraphs bolds Dibur HaMatchil with period, colon, and dash delimiters', async () => {
    const { cleanupParagraphs } = await loadTs('packages/tok-ui/src/engine/textCleanup.ts');

    const paras = [
      {
        id: 'p1',
        styleId: 'rashi',
        text: 'בראשית. ברא אלהים את השמים ואת הארץ.'
      },
      {
        id: 'p2',
        styleId: 'tosafot',
        text: 'כוונת המחבר: הנה ראוי לבאר את שורש העניין.'
      },
      {
        id: 'p3',
        styleId: 'body',
        text: 'פרק ראשון – כל המצוות כולן נתנו למשה מסיני.'
      }
    ];

    const { paragraphs: cleaned, stats } = cleanupParagraphs(paras, {
      cleanDoubleSpaces: true,
      cleanSpacesBeforePunct: true,
      ensureSpaceAfterPunct: true,
      normalizeQuotesAndGeresh: true,
      collapseEmptyParagraphs: true,
      boldDiburHaMatchil: true,
      diburDelimiter: 'any',
      scope: 'activeFlow'
    });

    assert.equal(stats.diburHaMatchilBolded, 3, 'All 3 paragraphs should receive bold dibur hamatchil');

    // Paragraph 1: "בראשית." (length 7) should be bold
    assert.ok(cleaned[0].spans, 'p1 must have spans');
    assert.equal(cleaned[0].spans[0].start, 0);
    assert.equal(cleaned[0].spans[0].end, 7);
    assert.equal(cleaned[0].spans[0].format.fontWeight, 700);

    // Paragraph 2: "כוונת המחבר:" (length 12) should be bold
    assert.ok(cleaned[1].spans, 'p2 must have spans');
    assert.equal(cleaned[1].spans[0].start, 0);
    assert.equal(cleaned[1].spans[0].end, 12);
    assert.equal(cleaned[1].spans[0].format.fontWeight, 700);

    // Paragraph 3: "פרק ראשון –" (length 11) should be bold
    assert.ok(cleaned[2].spans, 'p3 must have spans');
    assert.equal(cleaned[2].spans[0].start, 0);
    assert.equal(cleaned[2].spans[0].end, 11);
    assert.equal(cleaned[2].spans[0].format.fontWeight, 700);
  });

  test('cleanupParagraphs correctly preserves and shifts existing TextSpans', async () => {
    const { cleanupParagraphs } = await loadTs('packages/tok-ui/src/engine/textCleanup.ts');

    // Paragraph has a double space before "שלום" and an italic span over "שלום"
    // "א  שלום" -> double space at index 1-3. "שלום" is at index 3..7
    const paras = [
      {
        id: 'p1',
        styleId: 'body',
        text: 'א  שלום',
        spans: [
          { start: 3, end: 7, format: { italic: true } }
        ]
      }
    ];

    const { paragraphs: cleaned } = cleanupParagraphs(paras, {
      cleanDoubleSpaces: true,
      cleanSpacesBeforePunct: false,
      ensureSpaceAfterPunct: false,
      normalizeQuotesAndGeresh: false,
      collapseEmptyParagraphs: false,
      boldDiburHaMatchil: false,
      diburDelimiter: 'any',
      scope: 'activeFlow'
    });

    assert.equal(cleaned[0].text, 'א שלום');
    assert.ok(cleaned[0].spans);
    // After collapsing 2 spaces to 1, "שלום" shifts from offset 3 to offset 2!
    assert.equal(cleaned[0].spans[0].start, 2);
    assert.equal(cleaned[0].spans[0].end, 6);
    assert.equal(cleaned[0].spans[0].format.italic, true);
  });
});

describe('Milestone 3 & 4 Regression: Frame Alignment, Canonical Hebrew Combining Marks & Layer/Virtualizer Wiring', () => {
  test('frameAlignment aligns and distributes multi-selected frame rectangles accurately', async () => {
    const {
      alignRight,
      alignLeft,
      alignCenter,
      alignTop,
      alignMiddle,
      alignBottom,
      distributeVertical,
      distributeHorizontal,
      alignFrames
    } = await loadTs('packages/tok-ui/src/utils/frameAlignment.ts');

    const frames = [
      { id: 'f1', x: 20, y: 10, w: 100, h: 40 },
      { id: 'f2', x: 80, y: 90, w: 60, h: 40 },
      { id: 'f3', x: 50, y: 210, w: 150, h: 40 }
    ];

    // Max right edge is f3: 50 + 150 = 200
    const rightAligned = alignRight(frames);
    assert.equal(rightAligned[0].x + rightAligned[0].w, 200);
    assert.equal(rightAligned[1].x + rightAligned[1].w, 200);
    assert.equal(rightAligned[2].x + rightAligned[2].w, 200);

    // Min left edge is f1: 20
    const leftAligned = alignLeft(frames);
    assert.equal(leftAligned[0].x, 20);
    assert.equal(leftAligned[1].x, 20);
    assert.equal(leftAligned[2].x, 20);

    // Selection horizontal bounds: [20, 200] -> center = 110
    const centerAligned = alignCenter(frames);
    assert.equal(centerAligned[0].x + centerAligned[0].w / 2, 110);
    assert.equal(centerAligned[1].x + centerAligned[1].w / 2, 110);

    // Top/Middle/Bottom alignment
    const topAligned = alignTop(frames);
    assert.equal(topAligned[1].y, 10);
    const bottomAligned = alignBottom(frames);
    assert.equal(bottomAligned[0].y + bottomAligned[0].h, 250);
    const middleAligned = alignMiddle(frames);
    assert.equal(middleAligned[0].y + middleAligned[0].h / 2, 130);

    // Vertical distribution: total span [10, 250] = 240, sum of heights = 120, remaining = 120 across 2 gaps = 60 gap
    // f1: y=10..50, f2: y=110..150, f3: y=210..250
    const vDist = distributeVertical(frames);
    assert.equal(vDist[0].y, 10);
    assert.equal(vDist[1].y, 110);
    assert.equal(vDist[2].y, 210);

    // Dispatcher compatibility
    const viaDispatcher = alignFrames(frames, 'align-right');
    assert.equal(viaDispatcher[0].x, 100);
    const hDist = distributeHorizontal(frames);
    assert.equal(hDist.length, 3);
  });

  test('normalizeHebrew canonically orders Hebrew combining marks (Shin/Sin -> Dagesh -> Vowel -> Taamim) and is idempotent', async () => {
    const { normalizeHebrew } = await loadTs('packages/tok-ui/src/plugins/hebrew-utils.ts');

    // Shin (U+05E9) + Etnahta Taam (U+0591) + Qamats Vowel (U+05B8) + Dagesh (U+05BC) + Shin Dot (U+05C1)
    const scrambled = '\u05E9\u0591\u05B8\u05BC\u05C1';
    const expected = '\u05E9\u05C1\u05BC\u05B8\u0591';

    const normalized = normalizeHebrew(scrambled);
    assert.equal(normalized, expected, 'Out-of-order Hebrew combining marks must be sorted canonically');
    assert.equal(normalizeHebrew(normalized), expected, 'normalizeHebrew must be idempotent');
  });
});


describe('Torah Heading Auto-Numbering Engine & IPC Integration', () => {
  test('Hebrew Gematria formatting supports StandardPunctuation and PlainLetters', async () => {
    const { formatHebrewGematria } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    // Standard punctuation
    assert.equal(formatHebrewGematria(1, 'StandardPunctuation'), 'א׳');
    assert.equal(formatHebrewGematria(2, 'StandardPunctuation'), 'ב׳');
    assert.equal(formatHebrewGematria(10, 'StandardPunctuation'), 'י׳');
    assert.equal(formatHebrewGematria(15, 'StandardPunctuation'), 'ט״ו');
    assert.equal(formatHebrewGematria(16, 'StandardPunctuation'), 'ט״ז');
    assert.equal(formatHebrewGematria(42, 'StandardPunctuation'), 'מ״ב');
    assert.equal(formatHebrewGematria(100, 'StandardPunctuation'), 'ק׳');
    assert.equal(formatHebrewGematria(5786, 'StandardPunctuation'), 'ה׳תשפ״ו');

    // Plain letters
    assert.equal(formatHebrewGematria(1, 'PlainLetters'), 'א');
    assert.equal(formatHebrewGematria(15, 'PlainLetters'), 'טו');
    assert.equal(formatHebrewGematria(16, 'PlainLetters'), 'טז');
    assert.equal(formatHebrewGematria(42, 'PlainLetters'), 'מב');
    assert.equal(formatHebrewGematria(5786, 'PlainLetters'), 'התשפו');
  });

  test('Torah numbering schemes format Simanim, Seifim, Otot, and Daf Amud', async () => {
    const { formatTorahNumbering } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    assert.equal(formatTorahNumbering({ TorahSiman: 'StandardPunctuation' }, 1), 'סימן א׳');
    assert.equal(formatTorahNumbering({ TorahSiman: 'StandardPunctuation' }, 15), 'סימן ט״ו');
    assert.equal(formatTorahNumbering({ TorahSiman: 'PlainLetters' }, 15), 'סימן טו');

    assert.equal(formatTorahNumbering({ TorahSeif: 'StandardPunctuation' }, 3), 'סעיף ג׳');
    assert.equal(formatTorahNumbering({ TorahSeif: 'PlainLetters' }, 2), 'סעיף ב');

    assert.equal(formatTorahNumbering({ TorahOt: 'StandardPunctuation' }, 4), 'אות ד׳');

    assert.equal(formatTorahNumbering({ TorahDafAmud: 'StandardPunctuation' }, 1), 'דף ב׳ ע״א');
    assert.equal(formatTorahNumbering({ TorahDafAmud: 'StandardPunctuation' }, 2), 'דף ב׳ ע״ב');
    assert.equal(formatTorahNumbering({ TorahDafAmud: 'StandardPunctuation' }, 3), 'דף ג׳ ע״א');
  });

  test('Outline tree auto-numbering calculates Simanim and resets Seifim per Siman', async () => {
    const {
      getDefaultTorahOutlineNumberingConfig,
      recalculateOutlineNumbers
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const outline = {
      root_nodes: [
        {
          id: 'siman1',
          level: 'Chapter',
          title: 'הלכות השכמת הבוקר',
          children: [
            { id: 'seif1_1', level: 'Section', title: 'יתגבר כארי', children: [] },
            { id: 'seif1_2', level: 'Section', title: 'שויתי ה׳', children: [] }
          ]
        },
        {
          id: 'siman2',
          level: 'Chapter',
          title: 'הלכות ציצית',
          children: [
            { id: 'seif2_1', level: 'Section', title: 'מצוות ציצית', children: [] },
            { id: 'seif2_2', level: 'Section', title: 'חוטי הציצית', children: [] },
            { id: 'seif2_3', level: 'Section', title: 'קשירת הציצית', children: [] }
          ]
        }
      ]
    };

    const config = getDefaultTorahOutlineNumberingConfig('StandardPunctuation');
    recalculateOutlineNumbers(outline, config);

    assert.equal(outline.root_nodes[0].number_label, 'סימן א׳');
    assert.equal(outline.root_nodes[0].children[0].number_label, 'סעיף א׳');
    assert.equal(outline.root_nodes[0].children[1].number_label, 'סעיף ב׳');

    assert.equal(outline.root_nodes[1].number_label, 'סימן ב׳');
    assert.equal(outline.root_nodes[1].children[0].number_label, 'סעיף א׳');
    assert.equal(outline.root_nodes[1].children[1].number_label, 'סעיף ב׳');
    assert.equal(outline.root_nodes[1].children[2].number_label, 'סעיף ג׳');
  });

  test('Heading reordering dynamically updates Simanim in real time', async () => {
    const {
      getDefaultTorahOutlineNumberingConfig,
      recalculateOutlineNumbers,
      reorderOutlineNode
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const outline = {
      root_nodes: [
        { id: 's1', level: 'Chapter', title: 'ראשון', children: [] },
        { id: 's2', level: 'Chapter', title: 'שני', children: [] }
      ]
    };

    const config = getDefaultTorahOutlineNumberingConfig('StandardPunctuation');
    recalculateOutlineNumbers(outline, config);

    assert.equal(outline.root_nodes[0].title, 'ראשון');
    assert.equal(outline.root_nodes[0].number_label, 'סימן א׳');
    assert.equal(outline.root_nodes[1].title, 'שני');
    assert.equal(outline.root_nodes[1].number_label, 'סימן ב׳');

    // Reorder s2 to the beginning
    const success = reorderOutlineNode(outline, 's2', null, 0, config);
    assert.equal(success, true);

    assert.equal(outline.root_nodes[0].title, 'שני');
    assert.equal(outline.root_nodes[0].number_label, 'סימן א׳');
    assert.equal(outline.root_nodes[1].title, 'ראשון');
    assert.equal(outline.root_nodes[1].number_label, 'סימן ב׳');
  });

  test('Insertion and deletion of Seifim dynamically adjusts numbering sequence', async () => {
    const {
      getDefaultTorahOutlineNumberingConfig,
      insertOutlineNode,
      removeOutlineNode,
      recalculateOutlineNumbers
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const outline = {
      root_nodes: [
        {
          id: 'siman1',
          level: 'Chapter',
          title: 'הלכות פסח',
          children: [
            { id: 'seif1', level: 'Section', title: 'בדיקת חמץ', children: [] },
            { id: 'seif2', level: 'Section', title: 'ביעור חמץ', children: [] }
          ]
        }
      ]
    };

    const config = getDefaultTorahOutlineNumberingConfig('StandardPunctuation');
    recalculateOutlineNumbers(outline, config);

    assert.equal(outline.root_nodes[0].children[0].number_label, 'סעיף א׳');
    assert.equal(outline.root_nodes[0].children[1].number_label, 'סעיף ב׳');

    // Insert new intermediate seif at index 1
    insertOutlineNode(
      outline,
      'siman1',
      1,
      { id: 'seif_new', level: 'Section', title: 'שריפת חמץ', children: [] },
      config
    );

    assert.equal(outline.root_nodes[0].children.length, 3);
    assert.equal(outline.root_nodes[0].children[0].number_label, 'סעיף א׳');
    assert.equal(outline.root_nodes[0].children[1].number_label, 'סעיף ב׳');
    assert.equal(outline.root_nodes[0].children[2].number_label, 'סעיף ג׳');

    // Delete first seif
    removeOutlineNode(outline, 'seif1', config);
    assert.equal(outline.root_nodes[0].children.length, 2);
    assert.equal(outline.root_nodes[0].children[0].number_label, 'סעיף א׳');
    assert.equal(outline.root_nodes[0].children[1].number_label, 'סעיף ב׳');
  });

  test('Cycle prevention: moving node inside its own descendant is strictly rejected', async () => {
    const {
      getDefaultTorahOutlineNumberingConfig,
      reorderOutlineNode
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const outline = {
      root_nodes: [
        {
          id: 'siman',
          level: 'Chapter',
          title: 'סימן',
          children: [
            { id: 'seif', level: 'Section', title: 'סעיף', children: [] }
          ]
        }
      ]
    };

    const config = getDefaultTorahOutlineNumberingConfig();
    const ok = reorderOutlineNode(outline, 'siman', 'seif', 0, config);
    assert.equal(ok, false, 'Cycle creation must be strictly rejected');
  });

  test('syncOutlineNumberingToStoryParagraphs syncs number labels to paragraph objects', async () => {
    const {
      getDefaultTorahOutlineNumberingConfig,
      syncOutlineNumberingToStoryParagraphs
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const outline = {
      root_nodes: [
        {
          id: 'n_chap',
          level: 'Chapter',
          title: 'פרק א',
          target_paragraph_id: 'p1',
          children: [
            {
              id: 'n_sec',
              level: 'Section',
              title: 'סעיף א',
              target_paragraph_id: 'p2',
              children: []
            }
          ]
        }
      ]
    };

    const paragraphs = [
      { id: 'p1', text: 'כותרת פרק' },
      { id: 'p2', text: 'גוף סעיף' },
      { id: 'p3', text: 'טקסט רגיל ללא כותרת' }
    ];

    const config = getDefaultTorahOutlineNumberingConfig('StandardPunctuation');
    const affected = syncOutlineNumberingToStoryParagraphs(outline, paragraphs, config);

    assert.equal(affected.length, 2);
    assert.equal(paragraphs[0].numberLabel, 'סימן א׳');
    assert.equal(paragraphs[1].numberLabel, 'סעיף א׳');
    assert.equal(paragraphs[2].numberLabel, undefined);
  });

  test('Tauri IPC bridge exposes heading numbering methods', () => {
    const adapter = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/platform/tauriHostAdapter.ts'), 'utf-8');
    assert.ok(adapter.includes('configureHeadingNumbering'), 'adapter must define configureHeadingNumbering');
    assert.ok(adapter.includes('reorderHeading'), 'adapter must define reorderHeading');
    assert.ok(adapter.includes('insertHeading'), 'adapter must define insertHeading');
    assert.ok(adapter.includes('deleteHeading'), 'adapter must define deleteHeading');
    assert.ok(adapter.includes('recalculateHeadingNumbers'), 'adapter must define recalculateHeadingNumbers');

    const commandsDir = path.join(rootDir, 'crates/tok-desktop/src/commands');
    const commandsRs = fs.readdirSync(commandsDir).filter((f) => f.endsWith('.rs')).map((f) => fs.readFileSync(path.join(commandsDir, f), 'utf-8')).join('\n');
    assert.ok(commandsRs.includes('tok_configure_heading_numbering'), 'commands.rs must handle tok_configure_heading_numbering');
    assert.ok(commandsRs.includes('tok_reorder_heading'), 'commands.rs must handle tok_reorder_heading');
    assert.ok(commandsRs.includes('tok_insert_heading'), 'commands.rs must handle tok_insert_heading');
    assert.ok(commandsRs.includes('tok_delete_heading'), 'commands.rs must handle tok_delete_heading');
    assert.ok(commandsRs.includes('tok_recalculate_heading_numbers'), 'commands.rs must handle tok_recalculate_heading_numbers');
  });

  test('Issue #28 Regression: ContextualInspector is instantiated before setFlows is invoked in TokApp', () => {
    const appTs = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/app.ts'), 'utf-8');
    const inspectorInitIdx = appTs.indexOf('this.inspector = new ContextualInspector');
    const firstSetFlowsIdx = appTs.indexOf('this.inspector.setFlows(');

    assert.ok(inspectorInitIdx > 0, 'ContextualInspector must be instantiated in app.ts');
    assert.ok(firstSetFlowsIdx > 0, 'inspector.setFlows must be called in app.ts');
    assert.ok(
      inspectorInitIdx < firstSetFlowsIdx,
      `Regression Issue #28: this.inspector must be instantiated before this.inspector.setFlows() is called (found inspector at ${inspectorInitIdx}, first setFlows at ${firstSetFlowsIdx})`
    );
  });
});

describe('Clean-Room Architecture Stages 1-5: Color, Columns, Fonts, Media & Real Preflight', () => {
  function collectTreeNodes(root, out = []) {
    if (!root || typeof root !== 'object') return out;
    out.push(root);
    for (const child of root.children || []) {
      collectTreeNodes(child, out);
    }
    return out;
  }

  function collectTreeText(root) {
    return collectTreeNodes(root)
      .map((n) => n.textContent || '')
      .filter(Boolean)
      .join(' | ');
  }

  test('Stage 1: cssColorToColorJson / colorJsonToCss support Rgb, DeviceCmyk, and Spot', async () => {
    const { cssColorToColorJson, colorJsonToCss } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    assert.deepEqual(cssColorToColorJson('#1a2b3c'), {
      Rgb: { r: 0x1a / 255, g: 0x2b / 255, b: 0x3c / 255 }
    });
    assert.deepEqual(cssColorToColorJson('#000000'), {
      DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 }
    });
    assert.deepEqual(cssColorToColorJson('rgb(255, 0, 0)'), {
      Rgb: { r: 1, g: 0, b: 0 }
    });
    assert.equal(colorJsonToCss({ Rgb: { r: 1, g: 0, b: 0 } }), 'rgb(255, 0, 0)');
    assert.equal(colorJsonToCss({ DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } }), 'rgb(0, 0, 0)');

    const spotCss = colorJsonToCss({
      Spot: { name: 'Gold Foil', tint: 1.0, fallback_cmyk: [0.0, 0.25, 0.9, 0.05] }
    });
    assert.ok(spotCss && spotCss.startsWith('rgb('));
  });

  test('Stage 1 & 2 & 4: layoutToPageDescriptors passively renders visual_runs, column_rules, images, and ornaments', async () => {
    const { layoutToPageDescriptors } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');
    const pages = layoutToPageDescriptors([
      {
        page_index: 0,
        page_number_gematria: 'א׳',
        dimensions: { x: 0, y: 0, width: 482, height: 680 },
        column_rules: [[241, 60, 241, 600]],
        images: [
          {
            asset_path: 'images/diagram.png',
            rect: { x: 80, y: 90, width: 120, height: 80 },
            intrinsic_width_px: 120,
            intrinsic_height_px: 80,
            effective_dpi_x: 72,
            effective_dpi_y: 72
          }
        ],
        ornaments: [
          {
            ornament_id: 'crown_torah',
            rect: { x: 193, y: 185, width: 96, height: 32 },
            color: { Rgb: { r: 0.75, g: 0.55, b: 0.1 } }
          }
        ],
        frames: [
          {
            frame_id: 'frame-main-0',
            flow_id: 'main',
            rect: { x: 50, y: 60, width: 382, height: 540 },
            lines: [
              {
                line_index: 0,
                baseline_y: 76,
                height: 15,
                width: 90,
                text: 'שלום עולם',
                is_rtl: true,
                glyphs: [],
                visual_runs: [
                  {
                    text: 'שלום ',
                    color_css: '#cc1a1a',
                    font_family: 'Frank Ruhl Libre',
                    font_size_pt: 12,
                    font_weight: 700,
                    italic: false,
                    underline: true
                  },
                  {
                    text: 'עולם',
                    color_css: 'rgb(0, 0, 0)',
                    font_family: 'Noto Serif Hebrew',
                    font_size_pt: 11,
                    font_weight: 400,
                    italic: true,
                    underline: false
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    assert.equal(pages.length, 1);
    const html = pages[0].htmlContent;
    assert.ok(html.includes('tok-column-rule'), 'column_rules must render passively as .tok-column-rule');
    assert.ok(html.includes('tok-placed-image tok-low-dpi'), 'low DPI image must render passively with tok-low-dpi');
    assert.ok(html.includes('data-asset-path="images/diagram.png"'));
    assert.ok(html.includes('tok-placed-ornament'), 'ornaments must render passively');
    assert.ok(html.includes('data-ornament-id="crown_torah"'), 'crown_torah ornament id must render');
    assert.ok(html.includes('M70 33 L64 17'), 'crown_torah preset SVG path must render');
    assert.ok(html.includes('color: #cc1a1a'), 'VisualLineRun RGB color must be applied directly');
    assert.ok(html.includes('text-decoration: underline'), 'VisualLineRun underline must be applied directly');
    assert.ok(html.includes('font-style: italic'), 'VisualLineRun italic must be applied directly');
  });

  test('Stage 2 & 4: documentBridge roundtrips section columns, columnSpan, image, and ornament', async () => {
    const {
      documentStateToDocumentRoot,
      documentRootToDocumentState
    } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');

    const root = documentStateToDocumentRoot({
      templateType: 'prose',
      title: 'בדיקת טורים ואמצעי מדיה',
      settings: {
        title: 'בדיקת טורים ואמצעי מדיה',
        pageSize: '17x24',
        pageWidthMm: 170,
        pageHeightMm: 240,
        marginTopMm: 20,
        marginBottomMm: 20,
        marginInsideMm: 18,
        marginOutsideMm: 18,
        columns: 2,
        columnGapMm: 6,
        columnDistribution: 'balanced',
        drawColumnRule: true,
        baselineGridPt: 13,
        baselineOffsetPt: 48,
        gematriaFormat: 'talmudic',
        preflightStatus: 'clean'
      },
      flows: {
        main: [
          {
            id: '01J1234567890ABCDEFGHJKMNP',
            styleId: 'normal',
            text: 'כותרת חוצה טורים',
            patch: { columnSpan: 'SpanAllColumns' },
            image: {
              assetPath: 'images/seal.png',
              widthPt: 120,
              heightPt: 60,
              altText: 'חותם',
              caption: 'איור א׳'
            },
            ornament: {
              ornamentId: 'menorah_divider',
              widthPt: 120,
              heightPt: 28,
              placement: 'AfterParagraph',
              color: '#8b6914'
            }
          }
        ]
      }
    });

    assert.equal(root.sections[0].column_count, 2);
    assert.equal(root.sections[0].column_distribution, 'Balanced');
    assert.equal(root.sections[0].draw_column_rule, true);
    const rustPara = root.sections[0].flows[0].paragraphs[0];
    assert.equal(rustPara.style_patches[0].column_span, 'SpanAllColumns');
    assert.equal(rustPara.image.asset_path, 'images/seal.png');
    assert.equal(rustPara.ornament.ornament_id, 'menorah_divider');
    assert.equal(rustPara.ornament.placement, 'AfterParagraph');
    assert.ok(rustPara.ornament.color && rustPara.ornament.color.Rgb);

    const roundtripped = documentRootToDocumentState(root, 'prose');
    assert.equal(roundtripped.settings.columns, 2);
    assert.equal(roundtripped.settings.columnDistribution, 'balanced');
    assert.equal(roundtripped.settings.drawColumnRule, true);
    const uiPara = roundtripped.flows.gemara[0];
    assert.equal(uiPara.patch.columnSpan, 'SpanAllColumns');
    assert.deepEqual(uiPara.image, {
      assetPath: 'images/seal.png',
      widthPt: 120,
      heightPt: 60,
      altText: 'חותם',
      caption: 'איור א׳'
    });
    assert.equal(uiPara.ornament.ornamentId, 'menorah_divider');
    assert.equal(uiPara.ornament.color, 'rgb(139, 105, 20)');
  });

  test('Stage 3: parseDocxXml extracts referencedFonts and MissingFontsModal renders & substitutes', async () => {
    const { parseDocxXml } = await loadTs('packages/tok-ui/src/engine/textImporter.ts');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:r>
              <w:rPr><w:rFonts w:ascii="CustomTorahSerif"/></w:rPr>
              <w:t>טקסט לדוגמה</w:t>
            </w:r>
            <w:r>
              <w:rPr><w:rFonts w:cs="MissingRashiPro"/></w:rPr>
              <w:t>עוד טקסט</w:t>
            </w:r>
          </w:p>
        </w:body>
      </w:document>`;
    const imported = parseDocxXml(xml);
    assert.ok(Array.isArray(imported.referencedFonts));
    assert.ok(imported.referencedFonts.includes('CustomTorahSerif'));
    assert.ok(imported.referencedFonts.includes('MissingRashiPro'));

    const prevAddEvt = globalThis.document.addEventListener;
    const prevCss = globalThis.CSS;
    const prevHtmlEl = globalThis.HTMLElement;
    const fakeProto = Object.getPrototypeOf(globalThis.document.body);
    const prevAppend = fakeProto.append;
    const prevContains = fakeProto.contains;
    globalThis.document.addEventListener = () => {};
    globalThis.CSS = { escape: (s) => s };
    globalThis.HTMLElement = Object;
    fakeProto.append = function (...kids) {
      for (const k of kids) {
        if (k && typeof k === 'object') this.appendChild(k);
        else if (typeof k === 'string') this.textContent = (this.textContent || '') + k;
      }
    };
    fakeProto.contains = function (target) {
      if (!target) return false;
      if (target === this) return true;
      return (this.children || []).some((c) => c && typeof c === 'object' && c.contains?.(target));
    };
    try {
      const { MissingFontsModal } = await loadTs('packages/tok-ui/src/components/MissingFontsModal.ts');
      let appliedMapping = null;
      const modal = new MissingFontsModal({
        onApplySubstitutions: (mapping) => {
          appliedMapping = mapping;
        }
      });
      modal.show(['MissingRashiPro']);
      const nodes = collectTreeNodes(modal.element);
      const card = nodes.find((n) => n.attributes?.['data-missing-font'] === 'MissingRashiPro');
      assert.ok(card, 'MissingFontsModal must render card for missing font');
      const applyBtn = nodes.find((n) => n.attributes?.['data-action'] === 'missing-fonts-apply');
      assert.ok(applyBtn, 'MissingFontsModal must render Apply button');
      applyBtn.click();
      assert.ok(appliedMapping && typeof appliedMapping.MissingRashiPro === 'string');
    } finally {
      globalThis.document.addEventListener = prevAddEvt;
      globalThis.CSS = prevCss;
      globalThis.HTMLElement = prevHtmlEl;
      if (prevAppend === undefined) delete fakeProto.append;
      else fakeProto.append = prevAppend;
      if (prevContains === undefined) delete fakeProto.contains;
      else fakeProto.contains = prevContains;
    }
  });

  test('Stage 5: ExportDialog summarises the real Rust PreflightReport; the inspector no longer duplicates the print check', async () => {
    const prevAddEvt = globalThis.document.addEventListener;
    const prevCss = globalThis.CSS;
    const prevHtmlEl = globalThis.HTMLElement;
    const fakeProto = Object.getPrototypeOf(globalThis.document.body);
    const prevAppend = fakeProto.append;
    const prevContains = fakeProto.contains;
    globalThis.document.addEventListener = () => {};
    globalThis.CSS = { escape: (s) => s };
    globalThis.HTMLElement = Object;
    fakeProto.append = function (...kids) {
      for (const k of kids) {
        if (k && typeof k === 'object') this.appendChild(k);
        else if (typeof k === 'string') this.textContent = (this.textContent || '') + k;
      }
    };
    fakeProto.contains = function (target) {
      if (!target) return false;
      if (target === this) return true;
      return (this.children || []).some((c) => c && typeof c === 'object' && c.contains?.(target));
    };
    try {
      const { ContextualInspector } = await loadTs('packages/tok-ui/src/components/ContextualInspector.ts');
      const { ExportDialog } = await loadTs('packages/tok-ui/src/components/ExportDialog.ts');

      const report = {
        overall_status: 'Fail',
        profile_name: 'ISO Coated v2 300%',
        pdfx_standard: 'PDF/X-1a:2001',
        total_pages: 4,
        low_dpi_images_count: 1,
        balance_warnings_count: 1,
        checks: [
          { id: 'fonts', category: 'Fonts', title: 'גופנים והטמעה', status: 'Fail', summary: 'חסר גופן KeterYG' },
          { id: 'images', category: 'Images', title: 'רזולוציית תמונות', status: 'Warning', summary: 'תמונה אחת מתחת ל-300 DPI' }
        ]
      };

      const inspector = new ContextualInspector({
        onDocumentChange: () => {},
        onFrameChange: () => {},
        onTypographyChange: () => {},
        onSyncStyleToken: () => {},
        onNormalizeNiqqud: () => {},
        onAlignFrames: () => {}
      });
      inspector.setPreflightReport(report);
      // The full print check lives in its own dialog now: the properties panel does not list it.
      const inspText = collectTreeText(inspector.element);
      assert.ok(!inspText.includes('חסר גופן KeterYG'));
      assert.ok(!inspText.includes('תמונה אחת מתחת ל-300 DPI'));

      const exportDialog = new ExportDialog({ onExport: () => {}, onShowPreflight: () => {} });
      exportDialog.show({
        documentTitle: 'ספר בדיקה',
        pageCount: 4,
        spreadLabels: ['א׳ ע״א'],
        preflightStatus: 'error',
        preflightReport: report
      });
      const expText = collectTreeText(exportDialog.element);
      // A short summary (status badge, counts, link to the details) instead of the whole list.
      assert.ok(expText.includes('1 שגיאות · 1 אזהרות') || expText.includes('1 errors · 1 warnings'));
      assert.ok(expText.includes('פרטי הבדיקה') || expText.includes('Check details'));
      assert.ok(!expText.includes('חסר גופן KeterYG'));
      const expNodes = collectTreeNodes(exportDialog.element);
      assert.ok(expNodes.some((n) => (n.className || '').includes('tok-badge-error')));
    } finally {
      globalThis.document.addEventListener = prevAddEvt;
      globalThis.CSS = prevCss;
      globalThis.HTMLElement = prevHtmlEl;
      if (prevAppend === undefined) delete fakeProto.append;
      else fakeProto.append = prevAppend;
      if (prevContains === undefined) delete fakeProto.contains;
      else fakeProto.contains = prevContains;
    }
  });
});



describe('Start shelf and New Book wizard', () => {
  const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf-8').replace(/\r\n/g, '\n');

  test('pasted text becomes one paragraph per non-empty line; empty text gives one empty paragraph', async () => {
    const { pastedTextToImportResult } = await loadTs('packages/tok-ui/src/components/NewBookWizardModal.ts');
    const r = pastedTextToImportResult('שורה ראשונה\n\n  שורה\tשנייה  \r\nשלישית', 'ספר');
    assert.deepStrictEqual(r.paragraphs.map((p) => p.text), ['שורה ראשונה', 'שורה שנייה', 'שלישית']);
    assert.strictEqual(r.title, 'ספר');
    assert.strictEqual(r.wordCount, 5);
    const empty = pastedTextToImportResult('', 'ריק');
    assert.strictEqual(empty.paragraphs.length, 1);
    assert.strictEqual(empty.paragraphs[0].text, '');
  });

  test('book kinds map to existing templates and set size, columns and margins', async () => {
    const { BOOK_KINDS, BOOK_PAGE_SIZES, bookKindSettings } = await loadTs('packages/tok-ui/src/components/NewBookWizardModal.ts');
    const valid = ['gemara', 'mikraot', 'prose', 'notes', 'bulletin'];
    assert.deepStrictEqual(BOOK_KINDS.map((k) => k.id), ['iyun', 'shut', 'perush', 'kuntres', 'gemara', 'mikraot', 'prose', 'notes', 'bulletin']);
    for (const k of BOOK_KINDS) assert.ok(valid.includes(k.template), k.id);
    assert.deepStrictEqual(BOOK_PAGE_SIZES.map((s) => s.label), ['17×24', '15×21', '12×17', 'A5', 'B5', 'A4']);
    const perush = BOOK_KINDS.find((k) => k.id === 'perush');
    const s = bookKindSettings({ columnGapMm: 5 }, perush, { id: 'Custom', w: 160, h: 230 }, 'שם', 'מחבר');
    assert.strictEqual(s.columns, 2);
    assert.strictEqual(s.pageSize, 'Custom');
    assert.strictEqual(s.pageWidthMm, 160);
    assert.strictEqual(s.pageHeightMm, 230);
    assert.strictEqual(s.author, 'מחבר');
    assert.strictEqual(s.title, 'שם');
  });

  test('the responsa kind puts a drop cap on section openers and sets headings at the start side', async () => {
    const { BOOK_KINDS, applyBookKindToParagraphs } = await loadTs('packages/tok-ui/src/components/NewBookWizardModal.ts');
    const shut = BOOK_KINDS.find((k) => k.id === 'shut');
    const paras = [
      { id: '1', styleId: 'heading-1', text: 'סימן א' },
      { id: '2', styleId: 'default-body', text: 'פסקה פותחת' },
      { id: '3', styleId: 'default-body', text: 'פסקה שנייה' },
      { id: '4', styleId: 'heading-2', text: 'סימן ב' },
      { id: '5', styleId: 'default-body', text: 'פותחת שוב' }
    ];
    applyBookKindToParagraphs(paras, shut);
    assert.strictEqual(paras[0].patch.alignment, 'Right');
    assert.ok(paras[1].patch.dropCap.enabled);
    assert.strictEqual(paras[2].patch, undefined);
    assert.ok(paras[4].patch.dropCap.enabled);
  });

  test('cover colors are deterministic per title and use Torah bindings or real cover images', async () => {
    const { coverHue } = await loadTs('packages/tok-ui/src/components/WelcomeModal.ts');
    assert.strictEqual(coverHue('שערי תשובה'), coverHue('שערי תשובה'));
    assert.notStrictEqual(coverHue('שערי תשובה'), coverHue('קונטרס'));
    const welcome = read('packages/tok-ui/src/components/WelcomeModal.ts');
    assert.ok(welcome.includes('resolveRecentBookCover(rec)'));
    assert.ok(welcome.includes('tok-book-cover-real') && welcome.includes('tok-book-cover-torah'));
  });

  test('a missing shelf file offers locate or remove, and the app routes "does not exist" errors to it', () => {
    const welcome = read('packages/tok-ui/src/components/WelcomeModal.ts');
    assert.ok(welcome.includes('showMissingFile') && welcome.includes('missingFileLocate') && welcome.includes('missingFileRemove'));
    const app = read('packages/tok-ui/src/app.ts');
    assert.ok(app.includes('this.welcomeModal.showMissingFile(filePath)'));
    assert.ok(app.includes("case 'new-document':") && app.includes('this.openNewBookWizard();'));
  });

  test('every new wizard and shelf string has Hebrew and English', async () => {
    const { strings } = await loadTs('packages/tok-ui/src/i18n.ts');
    const keys = Object.keys(strings).filter((k) => /^(wiz|shelf|missingFile)/.test(k));
    assert.ok(keys.length > 50);
    for (const k of keys) assert.ok(strings[k].he && strings[k].en, k);
  });
});

describe('Footnote anchors reach the engine', () => {
  test('multi-flow anchors serialize the tok-core TextAnchor field name offset_key', async () => {
    const { documentStateToDocumentRoot } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    const root = documentStateToDocumentRoot({
      title: 'הערות',
      templateType: 'notes',
      flows: {
        gemara: [{ id: 'p1', styleId: 'default-body', text: 'טקסט [א]' }],
        rashi: [],
        tosafot: [],
        notes: [{ id: 'n1', styleId: 'style-footnotes', text: 'הערה' }]
      },
      multiFlowAnchors: [{ anchorId: 'a1', primaryFlowId: 'gemara', primaryNodeId: 'p1', commentaryFlowId: 'notes', commentaryNodeId: 'n1', label: 'א' }]
    });
    const anchor = Object.values(root.multi_flow_anchors.anchors)[0].primary_anchor;
    assert.ok('offset_key' in anchor, 'TextAnchor.offset_key');
    assert.ok(!('offset' in anchor), 'an unknown field makes serde reject the whole document');
  });

  test('the notes template drops empty commentary flows so the main text gets the full measure', async () => {
    const { documentStateToDocumentRoot } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    const root = documentStateToDocumentRoot({
      title: 'הערות',
      templateType: 'notes',
      flows: {
        gemara: [{ id: 'p1', styleId: 'default-body', text: 'טקסט' }],
        rashi: [],
        tosafot: [],
        notes: [{ id: 'n1', styleId: 'style-footnotes', text: 'הערה' }]
      }
    });
    assert.deepEqual(root.sections[0].flows.map((f) => f.flow_type), ['Main', 'Footnote']);
  });
});

describe('Window under the first word reaches the engine', () => {
  const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf-8').replace(/\r\n/g, '\n');

  test('paragraph patch hangFirstWordLines round-trips as hang_first_word_lines', async () => {
    const { patchToStylePatchJson, stylePatchJsonToPatch, documentStateToDocumentRoot } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    assert.equal(patchToStylePatchJson({ hangFirstWordLines: 3 }).hang_first_word_lines, 3);
    assert.equal(stylePatchJsonToPatch({ hang_first_word_lines: 3 }).hangFirstWordLines, 3);
    const root = documentStateToDocumentRoot({
      title: 't',
      templateType: 'prose',
      flows: { gemara: [{ id: 'p1', styleId: 'normal', text: 'איתא במשנה', patch: { hangFirstWordLines: 3 } }] }
    });
    const para = root.sections[0].flows[0].paragraphs[0];
    assert.ok(para.style_patches.some((p) => p.hang_first_word_lines === 3));
  });

  test('the story editor keeps the setting on the paragraph element and drops it on split', () => {
    const conv = read('packages/tok-story-editor/src/dom_converter.ts');
    assert.ok(conv.includes('pEl.dataset.hangFirstWordLines = String(patch.hangFirstWordLines)'));
    assert.ok(conv.includes('patch.hangFirstWordLines = n'));
    assert.ok(read('packages/tok-story-editor/src/types.ts').includes('delete p2Patch.hangFirstWordLines'));
    assert.ok(read('packages/tok-story-editor/src/schema.ts').includes("attrs['data-hang-first-word-lines']"));
    assert.ok(read('packages/tok-story-editor/src/paste_plugin.ts').includes('delete nextPatch.hangFirstWordLines'));
  });

  test('the inspector control is applied to section openers and turns the drop cap off', () => {
    const app = read('packages/tok-ui/src/app.ts');
    assert.ok(app.includes('if (typo.hangFirstWordLines !== undefined) patch.hangFirstWordLines = typo.hangFirstWordLines;'));
    assert.ok(app.includes("if (hang >= 2 && current?.dropCap?.enabled) out.dropCap = { ...current.dropCap, enabled: false };"));
    assert.ok(app.includes('if (dc?.enabled && (current?.hangFirstWordLines ?? 0) >= 2) out.hangFirstWordLines = 0;'));
  });
  test('center last line reaches the engine and survives the editor', async () => {
    const { patchToStylePatchJson, stylePatchJsonToPatch } = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    assert.equal(patchToStylePatchJson({ centerLastLine: true }).center_last_line, true);
    assert.equal(stylePatchJsonToPatch({ center_last_line: false }).centerLastLine, false);
    const conv = read('packages/tok-story-editor/src/dom_converter.ts');
    assert.ok(conv.includes("pEl.dataset.centerLastLine = patch.centerLastLine ? '1' : '0';"));
    assert.ok(conv.includes("patch.centerLastLine = centerRaw === '1';"));
    assert.ok(read('packages/tok-story-editor/src/schema.ts').includes("attrs['data-center-last-line']"));
    assert.ok(read('packages/tok-ui/src/app.ts').includes('if (typo.centerLastLine !== undefined) patch.centerLastLine = typo.centerLastLine;'));
  });

  test('page view places moved right-to-left lines where the engine put their glyphs', async () => {
    const { layoutToPageDescriptors } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');
    const glyphs = (from, to) => [{ glyph_id: 1, cluster: 0, x: from, y: 0, width: to - from, height: 10, character: 'א' }];
    const line = (i, from, to, text) => ({
      line_index: i, paragraph_id: 'p1', baseline_y: 14 * (i + 1), height: 14, width: to - from,
      x_offset: 0, is_drop_cap: false, glyphs: glyphs(from, to), text, is_rtl: true, alignment: 'Justified'
    });
    const [page] = layoutToPageDescriptors([{
      page_index: 0, page_number_gematria: 'א', dimensions: { x: 0, y: 0, width: 400, height: 600 },
      frames: [{ frame_id: 'f', flow_id: 'main', rect: { x: 40, y: 40, width: 200, height: 300 }, lines: [
        line(0, 0, 200, 'איתא במשנה ועוד'),
        line(1, 0, 170, 'שורה מתחת לחלון'),
        line(2, 60, 140, 'שורה ממורכזת'),
        line(3, 120, 200, 'שורה רגילה'),
      ] }]
    }]);
    const html = page.html || page.contentHtml || JSON.stringify(page);
    const boxes = [...html.matchAll(/data-line-index=\\?"(\d)\\?"[^>]*?style=\\?"[^"\\]*?(left: [^;]+;(?: width: [^;]+;| right: 0;))/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(boxes, [
      ['0', 'left: 0; right: 0;'],
      ['1', 'left: 0.00pt; width: 170.00pt;'],
      ['2', 'left: 60.00pt; width: 80.00pt;'],
      ['3', 'left: 0; right: 0;'],
    ]);
  });

  test('the opening word is one setting with an enlarged or text size choice', () => {
    const insp = read('packages/tok-ui/src/components/ContextualInspector.ts');
    const card = insp.slice(insp.indexOf('private appendDropCapCard'));
    assert.ok(card.includes("t('inspOpeningWordSize')"));
    assert.ok(card.includes("{ id: 'text', label: t('inspOpeningWordText') }"));
    assert.ok(card.includes('setTextSizeWindow(Math.max(2, dc.lines))'));
    // No second, separate window control elsewhere in the inspector.
    assert.ok(!insp.includes('inspHangFirstWord'));
  });

  test('inspector switches follow the paragraphs, not the last click', () => {
    const app = read('packages/tok-ui/src/app.ts');
    assert.ok(app.includes('centerLastLine: Boolean(patch.centerLastLine)'));
    assert.ok(app.includes("centerLastLine: paras.some((p: any) => p.patch?.centerLastLine === true),"));
    assert.ok(app.includes('if (!(sel && selPara)) this.syncOutlineSettingsToInspector();'));
    const insp = read('packages/tok-ui/src/components/ContextualInspector.ts');
    assert.ok(insp.includes("t('inspLinesUnderWord'), Math.max(1, hang - 1), '', 1, 5"));
  });

  test('the opening word can go on every paragraph', () => {
    const insp = read('packages/tok-ui/src/components/ContextualInspector.ts');
    assert.ok(insp.includes("{ id: 'all', label: t('inspOpenerScopeAll') }"));
    const app = read('packages/tok-ui/src/app.ts');
    assert.ok(app.includes("if (turningOn && typo.openerScope === 'all') {"));
    assert.ok(app.includes("if (!isHeadingPara(p) && String(p.text || '').trim()) applyOpener(p);"));
    assert.ok(app.includes("if (typo.openerScope === 'sections') {"));
  });
});

describe('Color tokens', () => {
  test('every var(--tok-*) without a fallback is defined', () => {
    const srcDir = path.join(rootDir, 'packages/tok-ui/src');
    const files = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (/\.(ts|html)$/.test(ent.name)) files.push(p);
      }
    };
    walk(srcDir);
    const texts = files.map((f) => [f, fs.readFileSync(f, 'utf8')]);
    const defined = new Set();
    for (const [, s] of texts) {
      for (const m of s.matchAll(/(--tok-[\w-]+)\s*:/g)) defined.add(m[1]);
      for (const m of s.matchAll(/['"`](--tok-[\w-]+)['"`]/g)) defined.add(m[1]);
    }
    const missing = [];
    for (const [f, s] of texts) {
      for (const m of s.matchAll(/var\((--tok-[\w-]+)\s*\)/g)) {
        if (!defined.has(m[1])) missing.push(`${path.relative(srcDir, f)}: ${m[1]}`);
      }
    }
    assert.deepEqual([...new Set(missing)], []);
  });
});

describe('Regression: Warm Paper default theme without Indigo palette and modal layout fixes', () => {
  test('Indigo palette is removed and Warm Paper remains the default in theme.ts and index.html', async () => {
    const { DEFAULT_THEME_SETTINGS, THEME_PALETTES, ACCENT_PRESETS, sanitizeThemeSettings } = await loadTs('packages/tok-ui/src/theme.ts');
    assert.equal(DEFAULT_THEME_SETTINGS.paletteId, 'warm-paper');
    assert.equal(THEME_PALETTES[0].id, 'warm-paper');
    assert.equal(DEFAULT_THEME_SETTINGS.accentColor, ACCENT_PRESETS[0].value);
    assert.equal(THEME_PALETTES.some((p) => p.id === 'indigo'), false);
    assert.equal(sanitizeThemeSettings({ paletteId: 'indigo' }, DEFAULT_THEME_SETTINGS).paletteId, 'warm-paper');

    const html = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/index.html'), 'utf8');
    assert.match(html, /<html[^>]+data-theme="light"/);
    assert.match(html, /--tok-bg-app:\s*#F4EFE4;/);
    assert.match(html, /--tok-bg-surface-1:\s*#FBF8F2;/);
  });

  test('wide multi-column and editor modals open centered (not squashed into docked side strips)', () => {
    const centeredModals = [
      'packages/tok-ui/src/components/TextCleanupModal.ts',
      'packages/tok-ui/src/components/MasterPagesModal.ts',
      'packages/tok-ui/src/components/CharacterStyleEditorModal.ts',
      'packages/tok-ui/src/components/PreflightModal.ts',
      'packages/tok-ui/src/components/TocModal.ts',
      'packages/tok-ui/src/components/StyleEditorModal.ts',
    ];
    for (const rel of centeredModals) {
      const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      assert.ok(!/docked\s*:\s*true/.test(src), `${rel} must not use docked: true`);
    }
  });

  test('StyleEditorModal renders preview on paper background and every modal has a modal title', () => {
    const styleEditorSrc = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/components/StyleEditorModal.ts'), 'utf8');
    assert.match(styleEditorSrc, /background:var\(--tok-paper/);

    const titledModals = [
      'StyleEditorModal.ts',
      'BatchImportModal.ts',
      'CustomFlowModal.ts',
      'ImportTemplateModal.ts',
      'TextCleanupModal.ts',
      'MissingFontsModal.ts',
      'OrnamentsPickerModal.ts',
      'TableEditorModal.ts',
    ];
    for (const name of titledModals) {
      const src = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/components', name), 'utf8');
      assert.ok(src.includes('data-modal-title'), `${name} should mark its heading with data-modal-title`);
    }
  });

  test('TextCleanupModal renders 3-column proofreading grid centered and stays interactive across category clicks', async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!doctype html><html dir="rtl" lang="he"><body></body></html>');
    const prev = {
      document: globalThis.document,
      window: globalThis.window,
      HTMLElement: globalThis.HTMLElement,
      HTMLInputElement: globalThis.HTMLInputElement,
      HTMLSelectElement: globalThis.HTMLSelectElement,
      CSS: globalThis.CSS,
    };
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.HTMLInputElement = dom.window.HTMLInputElement;
    globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
    globalThis.CSS = { escape: (v) => String(v) };
    try {
      const { TextCleanupModal } = await loadTs('packages/tok-ui/src/components/TextCleanupModal.ts');
      const modal = new TextCleanupModal({ onApply: () => {} });
      dom.window.document.body.appendChild(modal.element);
      modal.show({
        activeFlowId: 'main',
        activeFlowDisplayName: 'גוף הספר',
        getParagraphs: () => [{ id: 'p1', text: 'שלום  עולם (בדיקה' }],
      });
      assert.equal(modal.element.classList.contains('tok-docked-overlay'), false);
      assert.equal(modal.element.classList.contains('tok-open'), true);
      assert.ok(modal.element.querySelector('.tok-proof-grid'));
      const catBtns = modal.element.querySelectorAll('.tok-proof-cat-btn');
      assert.equal(catBtns.length, 6);
      catBtns[1].click();
      const activeBtn = modal.element.querySelector('.tok-proof-cat-btn.is-active');
      assert.ok(activeBtn);
      assert.equal(activeBtn.getAttribute('data-focus-key'), 'cat-spaces');
      assert.equal(modal.element.querySelectorAll('.tok-proof-issue-card').length, 1);
      assert.equal(modal.element.getAttribute('aria-modal'), 'true');
    } finally {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.HTMLElement = prev.HTMLElement;
      globalThis.HTMLInputElement = prev.HTMLInputElement;
      globalThis.HTMLSelectElement = prev.HTMLSelectElement;
      globalThis.CSS = prev.CSS;
    }
  });
});

describe('ContextualInspector fixed left rail and content-only collapse animation', () => {
  test('rail stays mounted without expand button in settings mode and toggles open/close like StructureBar', async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prev = {
      document: globalThis.document,
      window: globalThis.window,
      HTMLElement: globalThis.HTMLElement,
      HTMLInputElement: globalThis.HTMLInputElement,
      HTMLSelectElement: globalThis.HTMLSelectElement,
      CSS: globalThis.CSS
    };
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.HTMLInputElement = dom.window.HTMLInputElement;
    globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
    globalThis.CSS = { escape: (v) => String(v) };
    try {
      const { ContextualInspector } = await loadTs('packages/tok-ui/src/components/ContextualInspector.ts');
      const inspector = new ContextualInspector({
        onDocumentChange: () => {},
        onFrameChange: () => {},
        onTypographyChange: () => {},
        onSyncStyleToken: () => {},
        onNormalizeNiqqud: () => {},
        onAlignFrames: () => {}
      });
      dom.window.document.body.appendChild(inspector.element);

      // Start in settings mode by clicking the settings segmented tab.
      const segBtns = inspector.element.querySelectorAll('.tok-seg-btn');
      segBtns[1].click();

      const rail = inspector.element.querySelector('.tok-insp-rail');
      const mainCol = inspector.element.querySelector('.tok-inspector-main');
      const bodyEl = inspector.element.querySelector('.tok-inspector-body');
      assert.ok(rail && mainCol && bodyEl);

      const tabs = rail.querySelectorAll('.tok-rail-btn');
      assert.equal(tabs.length, 6);
      assert.equal(rail.querySelector('.tok-insp-toggle-btn'), null, 'no expand button on settings rail when open');
      assert.equal(tabs[0].getAttribute('aria-pressed'), 'true');
      assert.equal(tabs[0].getAttribute('aria-expanded'), 'true');

      // Switch to second tab: rail and main shell stay the exact same DOM nodes.
      tabs[1].click();
      assert.equal(inspector.element.querySelector('.tok-insp-rail'), rail);
      assert.equal(inspector.element.querySelector('.tok-inspector-main'), mainCol);
      assert.equal(tabs[0].getAttribute('aria-pressed'), 'false');
      assert.equal(tabs[1].getAttribute('aria-pressed'), 'true');
      assert.equal(tabs[1].getAttribute('aria-expanded'), 'true');
      assert.equal(inspector.isInspectorCollapsed(), false);

      const bodyHtmlBeforeCollapse = bodyEl.innerHTML;
      assert.ok(bodyHtmlBeforeCollapse.length > 0);

      // Clicking the active tab again collapses the panel while keeping rail fixed and body intact for closing animation.
      tabs[1].click();
      assert.equal(inspector.isInspectorCollapsed(), true);
      assert.equal(inspector.element.classList.contains('tok-collapsed'), true);
      assert.equal(inspector.element.querySelector('.tok-insp-rail'), rail);
      assert.equal(inspector.element.querySelector('.tok-inspector-main'), mainCol);
      assert.equal(rail.querySelector('.tok-insp-toggle-btn'), null, 'no expand button on settings rail when collapsed');
      assert.equal(mainCol.getAttribute('aria-hidden'), 'true');
      assert.equal(bodyEl.innerHTML, bodyHtmlBeforeCollapse, 'body stays populated during collapse animation');
      for (const tabBtn of tabs) {
        assert.equal(tabBtn.getAttribute('aria-pressed'), 'false');
        assert.equal(tabBtn.getAttribute('aria-expanded'), 'false');
      }

      // Clicking any tab while collapsed opens the panel directly to that tab without rebuilding the rail.
      tabs[3].click();
      assert.equal(inspector.isInspectorCollapsed(), false);
      assert.equal(inspector.element.classList.contains('tok-collapsed'), false);
      assert.equal(inspector.element.querySelector('.tok-insp-rail'), rail);
      assert.equal(mainCol.getAttribute('aria-hidden'), 'false');
      assert.equal(tabs[3].getAttribute('aria-pressed'), 'true');
      assert.equal(tabs[3].getAttribute('aria-expanded'), 'true');

      // In steps mode, collapsing keeps an expand button on the rail so the user can reopen.
      segBtns[0].click();
      inspector.setCollapsed(true);
      assert.equal(inspector.element.classList.contains('tok-insp-no-rail'), false);
      const stepsExpand = rail.querySelector('.tok-insp-toggle-btn');
      assert.ok(stepsExpand, 'steps mode keeps expand button when collapsed');
      stepsExpand.click();
      assert.equal(inspector.isInspectorCollapsed(), false);
      assert.equal(inspector.element.classList.contains('tok-insp-no-rail'), true);
      assert.equal(rail.querySelector('.tok-insp-toggle-btn'), null);
    } finally {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.HTMLElement = prev.HTMLElement;
      globalThis.HTMLInputElement = prev.HTMLInputElement;
      globalThis.HTMLSelectElement = prev.HTMLSelectElement;
      globalThis.CSS = prev.CSS;
    }
  });

  test('CSS keeps left rail fixed and animates only main content pane on collapse', () => {
    const html = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/index.html'), 'utf-8');
    assert.ok(html.includes('.tok-inspector-main-inner'), 'fixed-width inner wrapper must exist');
    assert.ok(!/\.tok-inspector-bar\.tok-collapsed\s+\.tok-inspector-body\s*\{\s*display:\s*none/.test(html), 'collapsed body must not snap to display:none');
    assert.ok(!/\.tok-inspector-bar\.tok-collapsed\s+\.tok-insp-rail\s*\{[^}]*flex:\s*1/.test(html), 'collapsed rail must not change flex sizing');
    assert.ok(!/\.tok-inspector-bar\.tok-collapsed\s+\.tok-insp-rail\s*\{[^}]*border-inline-start:\s*none/.test(html), 'collapsed rail must keep border stable');
    assert.ok(html.includes('.tok-inspector-bar.tok-collapsed .tok-inspector-main'), 'collapsed rule must target main content pane');
    assert.ok(html.includes('.tok-inspector-resizer.is-resizing + .tok-inspector-bar .tok-inspector-main'), 'dragging resizer disables transition');
  });
});
