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
  globalThis.FocusEvent = win.FocusEvent;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.PointerEvent = win.PointerEvent || win.MouseEvent;
  globalThis.CSS = win.CSS || { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
  globalThis.localStorage = win.localStorage;
  return dom;
}

async function loadTsModule(relPath) {
  const entry = path.join(rootDir, relPath);
  const tmpFile = path.join(
    os.tmpdir(),
    `tok-click-test-${path.basename(relPath, '.ts')}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('Click responsiveness regression tests', () => {
  test('TopSystemBar.setDocumentTitle updates title and dirty badge in place without rebuilding toolbar DOM', async () => {
    installDom();
    const { TopSystemBar } = await loadTsModule('packages/tok-ui/src/components/TopSystemBar.ts');

    const bar = new TopSystemBar({
      onMenuAction: () => {},
      onOpenCommandPalette: () => {},
      onViewModeChange: () => {},
    });
    document.body.appendChild(bar.element);

    bar.setDocumentTitle('ספר בדיקה.tok', false);
    const menuBtnBefore = bar.element.querySelector('.tok-menu-btn');
    const titleElBefore = bar.element.querySelector('.tok-doc-title-name');
    const badgeBefore = bar.element.querySelector('.tok-save-badge');
    assert.ok(menuBtnBefore && titleElBefore && badgeBefore);

    bar.setDocumentTitle('ספר מעודכן.tok', true);
    assert.strictEqual(bar.element.querySelector('.tok-menu-btn'), menuBtnBefore);
    assert.strictEqual(bar.element.querySelector('.tok-doc-title-name'), titleElBefore);
    assert.strictEqual(bar.element.querySelector('.tok-save-badge'), badgeBefore);
    assert.equal(titleElBefore.textContent, 'ספר מעודכן');
    assert.equal(badgeBefore.classList.contains('is-dirty'), true);
  });

  test('TopSystemBar submenu stays open when clicked right after mouseenter', async () => {
    installDom();
    const { TopSystemBar } = await loadTsModule('packages/tok-ui/src/components/TopSystemBar.ts');

    const bar = new TopSystemBar({
      onMenuAction: () => {},
      onOpenCommandPalette: () => {},
      onViewModeChange: () => {},
    });
    document.body.appendChild(bar.element);

    const menuBtn = bar.element.querySelector('.tok-menu-btn');
    menuBtn.click();
    const submenuTrigger = bar.element.querySelector('.tok-quick-menu-item[aria-haspopup="menu"]');
    assert.ok(submenuTrigger);

    submenuTrigger.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: false }));
    assert.ok(bar.element.querySelector('.tok-quick-submenu'), 'submenu should open on hover');

    submenuTrigger.click();
    assert.ok(bar.element.querySelector('.tok-quick-submenu'), 'immediate click after hover should keep submenu open');
  });

  test('ContextualInspector does not swallow click when focusout occurs mid-press with pending external render', async () => {
    installDom();
    const { ContextualInspector } = await loadTsModule('packages/tok-ui/src/components/ContextualInspector.ts');

    const insp = new ContextualInspector({
      onTemplateSelect: () => {},
      onDocumentSettingsChange: () => {},
      onFrameChange: () => {},
      onTypographyChange: () => {},
      onSyncStyleToken: () => {},
    });
    document.body.appendChild(insp.element);

    const typoTab = insp.element.querySelector('button[data-insp-tab="typography"]');
    assert.ok(typoTab, 'expected typography rail button');
    typoTab.click();
    insp.setMode('text-edit');

    const input = insp.element.querySelector('input');
    assert.ok(input, 'expected an input inside ContextualInspector');
    input.focus();

    // Queue an external update while focused inside the inspector
    insp.setTypographySettings({ fontSizePt: 18 });

    const btn = insp.element.querySelector('.tok-inspector-body button');
    assert.ok(btn, 'expected a button inside ContextualInspector body');
    let clicked = false;
    btn.addEventListener('click', () => { clicked = true; });

    // Simulate real click sequence: mousedown -> focusout -> microtask -> mouseup -> click
    btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    await Promise.resolve();
    assert.equal(btn.isConnected, true, 'button must remain mounted until after click');
    btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    btn.click();
    assert.equal(clicked, true, 'click handler must fire');
    await sleep(10);
  });

  test('ContextualInspector skips no-op setDocumentSettings updates', async () => {
    installDom();
    const { ContextualInspector } = await loadTsModule('packages/tok-ui/src/components/ContextualInspector.ts');

    const insp = new ContextualInspector({
      onTemplateSelect: () => {},
      onDocumentSettingsChange: () => {},
      onFrameChange: () => {},
      onTypographyChange: () => {},
      onSyncStyleToken: () => {},
    });
    document.body.appendChild(insp.element);
    insp.setDocumentSettings({ title: 'Book A' });
    const bodyChildBefore = insp.element.querySelector('.tok-inspector-body')?.firstChild ?? null;
    insp.setDocumentSettings({ title: 'Book A' });
    const bodyChildAfter = insp.element.querySelector('.tok-inspector-body')?.firstChild ?? null;
    assert.strictEqual(bodyChildAfter, bodyChildBefore);
  });
});
