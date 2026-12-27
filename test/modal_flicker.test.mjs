import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM } from 'jsdom';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function installDom() {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
  });
  const win = dom.window;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.HTMLInputElement = win.HTMLInputElement;
  globalThis.HTMLTextAreaElement = win.HTMLTextAreaElement;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.HTMLSelectElement = win.HTMLSelectElement;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.MouseEvent = win.MouseEvent;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.CSS = win.CSS || { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
  globalThis.localStorage = win.localStorage;
  return dom;
}

async function loadTsModule(relPath) {
  const entry = path.join(rootDir, relPath);
  const tmpFile = path.join(
    os.tmpdir(),
    `tok-flicker-test-${path.basename(relPath, '.ts')}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`
  );
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    outfile: tmpFile,
  });
  try {
    return await import(`file://${tmpFile}`);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

describe('Modal anti-flicker persistent shells and state preservation', () => {
  test('ModalController preserves scrollTop, scrollLeft, and text selection across re-renders', async () => {
    installDom();
    const { ModalController } = await loadTsModule('packages/tok-ui/src/components/ModalController.ts');

    const overlay = document.createElement('div');
    document.body.appendChild(overlay);
    const ctrl = new ModalController(overlay, () => {});

    const mount = (scrollTop, scrollLeft) => {
      overlay.innerHTML = '';
      const dialog = document.createElement('div');
      dialog.className = 'tok-dialog';
      const title = document.createElement('h2');
      title.setAttribute('data-modal-title', '');
      title.textContent = 'Test';
      dialog.appendChild(title);
      const scroll = document.createElement('div');
      scroll.className = 'tok-modal-body';
      scroll.setAttribute('data-scroll-key', 'body');
      scroll.scrollTop = scrollTop;
      scroll.scrollLeft = scrollLeft;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = 'shalom world';
      input.setAttribute('data-focus-key', 'field');
      scroll.appendChild(input);
      dialog.appendChild(scroll);
      overlay.appendChild(dialog);
      return { scroll, input };
    };

    const first = mount(0, 0);
    ctrl.opened();
    first.scroll.scrollTop = 180;
    first.scroll.scrollLeft = 24;
    first.input.focus();
    first.input.setSelectionRange(2, 6);

    const focusKey = ctrl.captureFocus();
    assert.equal(focusKey, 'field');

    const second = mount(0, 0);
    ctrl.afterRender(focusKey);

    assert.equal(second.scroll.scrollTop, 180);
    assert.equal(second.scroll.scrollLeft, 24);
    assert.equal(document.activeElement, second.input);
    assert.equal(second.input.selectionStart, 2);
    assert.equal(second.input.selectionEnd, 6);
  });

  test('ExportDialog keeps the same dialog and preview DOM node across option changes', async () => {
    installDom();
    const { ExportDialog } = await loadTsModule('packages/tok-ui/src/components/ExportDialog.ts');

    const sheet = document.createElement('div');
    sheet.dataset.widthPt = '420';
    sheet.dataset.heightPt = '595';

    const dialog = new ExportDialog({
      onExport: () => {},
      onShowPreflight: () => {},
      onSettingsChange: () => {},
    });
    document.body.appendChild(dialog.element);

    dialog.show({
      documentTitle: 'Sefer.tok',
      pageCount: 12,
      spreadLabels: ['א׳', 'ב׳'],
      preflightStatus: 'clean',
      previewSheets: [sheet],
    });

    const cardNode = dialog.element.querySelector('.tok-dialog');
    const previewNode = dialog.element.querySelector('.tok-export-preview');
    assert.ok(cardNode && previewNode);

    dialog.element.querySelector('[data-focus-key="format-pdf"]').click();
    assert.equal(dialog.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(dialog.element.querySelector('.tok-export-preview'), previewNode);
    assert.equal(dialog.element.querySelector('[data-focus-key="profile"]').disabled, true);

    dialog.element.querySelector('[data-focus-key="format-pdfx4"]').click();
    assert.equal(dialog.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(dialog.element.querySelector('[data-focus-key="profile"]').disabled, false);

    dialog.element.querySelector('[data-focus-key="range-range"]').click();
    assert.equal(dialog.element.querySelector('.tok-dialog'), cardNode);
    const fromInput = dialog.element.querySelector('[data-focus-key="range-from"]');
    fromInput.value = '5';
    fromInput.dispatchEvent(new Event('change'));
    assert.equal(dialog.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(dialog.element.querySelector('[data-focus-key="range-from"]').value, '5');
  });

  test('TextCleanupModal keeps dialog and options column mounted across interactions', async () => {
    installDom();
    const { TextCleanupModal } = await loadTsModule('packages/tok-ui/src/components/TextCleanupModal.ts');

    const paras = [
      { id: 'p1', text: 'שלום  עולם (פתוח' },
      { id: 'p2', text: 'בספר יהוה אומר' },
    ];
    const modal = new TextCleanupModal({
      onApply: () => {},
      onFixParagraph: () => {},
      onJumpToParagraph: () => {},
    });
    document.body.appendChild(modal.element);

    modal.show({
      activeFlowId: 'main',
      activeFlowDisplayName: 'גוף הספר',
      getParagraphs: () => paras,
    });

    const cardNode = modal.element.querySelector('.tok-dialog');
    const optCol = modal.element.querySelector('.tok-proof-opt-col');
    assert.ok(cardNode && optCol);

    modal.element.querySelector('[data-focus-key="cat-divine"]').click();
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelector('.tok-proof-opt-col'), optCol);
    assert.equal(modal.element.querySelectorAll('.tok-proof-issue-card').length, 1);

    modal.element.querySelector('[data-focus-key="check-divine"]').click();
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelector('.tok-proof-opt-col'), optCol);
    assert.equal(modal.element.querySelectorAll('.tok-proof-issue-card').length, 0);

    modal.element.querySelector('[data-focus-key="cat-pairs"]').click();
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelectorAll('.tok-proof-issue-card').length, 1);
    modal.element.querySelector('[data-focus-key="ignore-pairs:p1"]').click();
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelectorAll('.tok-proof-issue-card').length, 0);

    const allRadio = modal.element.querySelector('[data-focus-key="scope-all"]');
    allRadio.checked = true;
    allRadio.dispatchEvent(new Event('change'));
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelector('.tok-proof-opt-col'), optCol);
  });

  test('TocModal keeps dialog mounted across async preview load and layout toggles', async () => {
    installDom();
    const { TocModal } = await loadTsModule('packages/tok-ui/src/components/TocModal.ts');

    let resolveToc;
    const fakeBridge = {
      generateToc: () => new Promise((r) => { resolveToc = r; }),
      insertTocSection: async () => ({ document: null, entries: [] }),
    };

    const modal = new TocModal({
      getHostBridge: () => fakeBridge,
      getDocumentJson: () => ({}),
      onApplyDocument: () => {},
    });
    document.body.appendChild(modal.element);

    modal.show();
    const cardNode = modal.element.querySelector('.tok-dialog');
    assert.ok(cardNode);

    resolveToc({
      entries: [
        { title: 'פרק א', level: 1, page_number: 1, page_gematria: 'א׳' },
        { title: 'פרק ב', level: 1, page_number: 5, page_gematria: 'ה׳' },
      ],
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.ok(modal.element.textContent.includes('פרק א'));

    const modeSelect = modal.element.querySelector('[data-focus-key="toc-mode"]');
    modeSelect.value = 'InlineRunIn';
    modeSelect.dispatchEvent(new Event('change'));
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);

    modal.element.querySelector('[data-focus-key="toc-gematria"]').click();
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.ok(modal.element.textContent.includes('(1)'));
  });

  test('SettingsModal keeps dialog shell mounted and preserves scroll on plugins reload', async () => {
    installDom();
    const { SettingsModal } = await loadTsModule('packages/tok-ui/src/components/SettingsModal.ts');

    let reloadCalls = 0;
    const modal = new SettingsModal({
      pluginEngine: {
        getPlugins: () => [{ id: 'p1', name: 'Sample', version: '1.0.0', description: 'desc', sourceType: 'js', enabled: true, permissions: [] }],
        loadPlugins: async () => { reloadCalls++; },
        togglePlugin: async () => {},
      },
      showToast: () => {},
      onClose: () => {},
    });
    document.body.appendChild(modal.element);
    modal.show('plugins');

    const cardNode = modal.element.querySelector('.tok-dialog');
    const navNode = modal.element.querySelector('.tok-settings-nav');
    const scrollPanel = modal.element.querySelector('.tok-settings-scroll');
    assert.ok(cardNode && navNode && scrollPanel);
    scrollPanel.scrollTop = 120;

    modal.element.querySelector('[data-focus-key="plugins-reload"]').click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(reloadCalls, 1);
    assert.equal(modal.element.querySelector('.tok-dialog'), cardNode);
    assert.equal(modal.element.querySelector('.tok-settings-nav'), navNode);
    assert.equal(modal.element.querySelector('.tok-settings-scroll').scrollTop, 120);
  });

  test('static anti-flicker guarantees in index.html and ui.ts', () => {
    const html = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/index.html'), 'utf8');
    const ui = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/ui.ts'), 'utf8');

    const welcomeRule = html.match(/\.tok-welcome-overlay\s*\{[^}]*\}/)?.[0] || '';
    assert.ok(welcomeRule.length > 0);
    assert.equal(/animation\s*:/.test(welcomeRule), false, 'welcome overlay must not animate on re-renders');
    assert.equal(/@starting-style\s*\{\s*\.tok-overlay\.tok-open/.test(html), false, 'overlay must not re-trigger @starting-style');
    assert.equal(/backdrop-filter\s*:/.test(html), false, 'no heavy backdrop-filter blur rules');
    assert.equal(ui.includes("decoding: 'async'"), false, 'tiny UI app icon should decode synchronously');
  });
});
