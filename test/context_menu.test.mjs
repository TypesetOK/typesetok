import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = process.cwd();

const dom = new JSDOM('<!DOCTYPE html><html dir="rtl" lang="he"><head></head><body></body></html>', {
  url: 'http://localhost:3000/',
});
dom.window.localStorage.setItem('tok_lang', 'he');

globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
globalThis.Node = dom.window.Node;
globalThis.Event = dom.window.Event;
globalThis.MouseEvent = dom.window.MouseEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.localStorage = dom.window.localStorage;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});

const moduleCache = new Map();
function loadTs(relPath) {
  const absPath = path.resolve(root, relPath);
  function compile(fileAbs) {
    if (moduleCache.has(fileAbs)) return moduleCache.get(fileAbs);
    const src = fs.readFileSync(fileAbs, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} };
    moduleCache.set(fileAbs, mod.exports);
    const dir = path.dirname(fileAbs);
    const localReq = (spec) => {
      if (spec === 'tok-viewer' || spec === 'tok-story-editor' || spec === 'tok-core') {
        return {};
      }
      if (spec.startsWith('.')) {
        const noExt = spec.replace(/\.(js|mjs)$/, '');
        const candidates = [
          path.resolve(dir, `${noExt}.ts`),
          path.resolve(dir, `${noExt}.js`),
          path.resolve(dir, noExt, 'index.ts'),
        ];
        for (const c of candidates) {
          if (fs.existsSync(c)) return compile(c);
        }
      }
      return require(spec);
    };
    const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', out);
    fn(localReq, mod, mod.exports, fileAbs, dir);
    return mod.exports;
  }
  return compile(absPath);
}

const {
  showContextMenu,
  closeContextMenu,
  closeAllContextMenus,
  isContextMenuOpen,
  clampContextMenuPosition,
  isEditableContextTarget,
  installGlobalContextMenuGuard,
} = loadTs('packages/tok-ui/src/components/ContextMenu.ts');

const {
  showOtzariaContextMenu,
  closeOtzariaContextMenu,
} = loadTs('packages/tok-ui/src/components/OtzariaContextMenu.ts');

const { StructureBar } = loadTs('packages/tok-ui/src/components/StructureBar.ts');

const {
  extractPageParagraphIds,
  isBlankPageHtml,
  resolvePageParagraphRange,
  insertBlankPageParagraphs,
  duplicatePageParagraphs,
  deletePageParagraphs,
  swapAdjacentPageRanges,
} = loadTs('packages/tok-ui/src/utils/pageOps.ts');

const { FlowPaginator } = loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');

const EMOJI_RE = /\p{Extended_Pictographic}/u;

test.afterEach(() => {
  closeAllContextMenus();
  document.body.innerHTML = '';
});

test('clampContextMenuPosition keeps menus inside viewport bounds', () => {
  assert.deepEqual(clampContextMenuPosition(100, 120, 220, 180, 1280, 720), { left: 100, top: 120 });
  assert.deepEqual(clampContextMenuPosition(1250, 700, 220, 180, 1280, 720), { left: 1052, top: 532 });
  assert.deepEqual(clampContextMenuPosition(-20, -10, 220, 180, 1280, 720), { left: 8, top: 8 });
  // RTL opens inward to the left of the click point and clamps at left margin
  assert.deepEqual(clampContextMenuPosition(1220, 200, 220, 180, 1440, 900, 8, 'rtl'), { left: 1000, top: 200 });
  assert.deepEqual(clampContextMenuPosition(100, 200, 220, 180, 1440, 900, 8, 'rtl'), { left: 8, top: 200 });
});

test('showContextMenu renders RTL items, SVG icons, shortcuts, separators, and supports keyboard nav', () => {
  const picked = [];
  const menu = showContextMenu({
    x: 40,
    y: 40,
    ariaLabel: 'תפריט בדיקה',
    items: [
      { id: 'one', label: 'ראשון', icon: 'plus', shortcut: 'Ctrl+1', onSelect: () => picked.push('one') },
      { id: 'disabled', label: 'מושבת', icon: 'lock', disabled: true, onSelect: () => picked.push('disabled') },
      { type: 'separator', id: 'sep' },
      { id: 'del', label: 'מחק', icon: 'trash', danger: true, onSelect: () => picked.push('del') },
    ],
  });

  assert.equal(isContextMenuOpen(), true);
  assert.equal(menu.dir, 'rtl');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.querySelectorAll('[role="separator"]').length, 1);
  assert.equal(menu.querySelectorAll('[role="menuitem"]').length, 3);
  assert.ok(menu.querySelector('[data-ctx-id="one"] svg'));
  assert.ok(menu.querySelector('[data-ctx-id="del"]')?.classList.contains('tok-context-menu-danger'));
  assert.equal(menu.querySelector('[data-ctx-id="disabled"]')?.hasAttribute('disabled'), true);
  assert.equal(EMOJI_RE.test(menu.textContent || ''), false);

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(document.activeElement?.getAttribute('data-ctx-id'), 'one');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(document.activeElement?.getAttribute('data-ctx-id'), 'del');

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.deepEqual(picked, ['del']);
  assert.equal(isContextMenuOpen(), false);
});

test('showContextMenu closes on Escape and keeps single active menu with OtzariaContextMenu', () => {
  showContextMenu({
    x: 10,
    y: 10,
    ariaLabel: 'general',
    items: [{ id: 'a', label: 'פעולה', onSelect: () => {} }],
  });
  assert.equal(document.querySelectorAll('.tok-context-menu').length, 1);

  showOtzariaContextMenu({
    x: 30,
    y: 30,
    selectedText: 'ברכות ב',
    status: { available: false, canLaunchDeepLink: false, mode: 'unavailable' },
    editTarget: document.createElement('textarea'),
    onSearch: () => {},
    onAddLink: () => {},
    onOpen: () => {},
  });
  assert.equal(document.querySelectorAll('.tok-context-menu').length, 1);
  assert.ok(document.querySelector('[data-ctx-id="otzaria-add-link"]'));
  assert.ok(document.querySelector('[data-ctx-id="edit-copy"]'));

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(document.querySelectorAll('.tok-context-menu').length, 0);
  closeOtzariaContextMenu();
});

test('installGlobalContextMenuGuard suppresses native menu everywhere and adds edit menu on inputs', () => {
  const cleanup = installGlobalContextMenuGuard();
  try {
    const img = document.createElement('img');
    const div = document.createElement('div');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = 'שלום עולם';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(img, div, input, checkbox, editable);

    assert.equal(isEditableContextTarget(img), null);
    assert.equal(isEditableContextTarget(checkbox), null);
    assert.equal(isEditableContextTarget(input), input);
    assert.equal(isEditableContextTarget(editable), editable);

    const imgEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 });
    img.dispatchEvent(imgEv);
    assert.equal(imgEv.defaultPrevented, true);
    assert.equal(isContextMenuOpen(), false);

    const divEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 });
    div.dispatchEvent(divEv);
    assert.equal(divEv.defaultPrevented, true);
    assert.equal(isContextMenuOpen(), false);

    input.setSelectionRange(0, 0);
    const inputEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 });
    input.dispatchEvent(inputEv);
    assert.equal(inputEv.defaultPrevented, true);
    assert.equal(isContextMenuOpen(), true);
    assert.equal(document.querySelector('[data-ctx-id="edit-copy"]')?.hasAttribute('disabled'), true);
    assert.equal(document.querySelector('[data-ctx-id="edit-cut"]')?.hasAttribute('disabled'), true);
    assert.equal(document.querySelector('[data-ctx-id="edit-paste"]')?.hasAttribute('disabled'), false);
    assert.equal(document.querySelector('[data-ctx-id="edit-select-all"]')?.hasAttribute('disabled'), false);

    input.setSelectionRange(0, 4);
    const selEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 90 });
    input.dispatchEvent(selEv);
    assert.equal(selEv.defaultPrevented, true);
    assert.equal(document.querySelector('[data-ctx-id="edit-copy"]')?.hasAttribute('disabled'), false);
    assert.equal(document.querySelector('[data-ctx-id="edit-cut"]')?.hasAttribute('disabled'), false);
    closeContextMenu();

    const customTarget = document.createElement('textarea');
    document.body.appendChild(customTarget);
    customTarget.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    const customEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    customTarget.dispatchEvent(customEv);
    assert.equal(customEv.defaultPrevented, true);
    assert.equal(isContextMenuOpen(), false);
  } finally {
    cleanup();
  }
});

test('StructureBar right-click opens page context menu with proper enabled/disabled states', () => {
  const events = [];
  const bar = new StructureBar({
    onSelectPage: (i) => events.push(['select', i]),
    onAddPage: () => events.push(['add']),
    onInsertBlankPageBefore: (i) => events.push(['blankBefore', i]),
    onInsertBlankPageAfter: (i) => events.push(['blankAfter', i]),
    onDuplicatePage: (i) => events.push(['duplicate', i]),
    onMovePage: (i, dir) => events.push(['move', i, dir]),
    onDeletePage: (i) => events.push(['delete', i]),
    onSelectFlow: () => {},
    onSelectStyle: () => {},
    onToggleLayer: () => {},
  });
  document.body.appendChild(bar.element);

  bar.setPages([{ pageIndex: 0, gematria: 'א', label: 'עמוד א', isSpreadRight: false }], 0);
  const firstThumb = bar.element.querySelector('.tok-thumb[data-page-index="0"]');
  assert.ok(firstThumb);

  const singleEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 });
  firstThumb.dispatchEvent(singleEv);
  assert.equal(singleEv.defaultPrevented, true);
  assert.equal(firstThumb.getAttribute('data-context-open'), 'true');
  assert.equal(document.querySelector('[data-ctx-id="page-move-up"]')?.hasAttribute('disabled'), true);
  assert.equal(document.querySelector('[data-ctx-id="page-move-down"]')?.hasAttribute('disabled'), true);
  assert.equal(document.querySelector('[data-ctx-id="page-delete"]')?.hasAttribute('disabled'), true);
  closeContextMenu();
  assert.equal(firstThumb.getAttribute('data-context-open'), null);

  bar.setPages([
    { pageIndex: 0, gematria: 'א', label: 'עמוד א', isSpreadRight: false },
    { pageIndex: 1, gematria: 'ב', label: 'עמוד ב', isSpreadRight: true },
    { pageIndex: 2, gematria: 'ג', label: 'עמוד ג', isSpreadRight: false },
  ], 0);
  const midThumb = bar.element.querySelector('.tok-thumb[data-page-index="1"]');
  midThumb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  assert.equal(document.querySelector('[data-ctx-id="page-move-up"]')?.hasAttribute('disabled'), false);
  assert.equal(document.querySelector('[data-ctx-id="page-move-down"]')?.hasAttribute('disabled'), false);
  assert.equal(document.querySelector('[data-ctx-id="page-delete"]')?.hasAttribute('disabled'), false);

  document.querySelector('[data-ctx-id="page-duplicate"]').click();
  assert.deepEqual(events.pop(), ['duplicate', 1]);

  midThumb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  document.querySelector('[data-ctx-id="page-insert-blank-after"]').click();
  assert.deepEqual(events.pop(), ['blankAfter', 1]);

  midThumb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  document.querySelector('[data-ctx-id="page-insert-blank-before"]').click();
  assert.deepEqual(events.pop(), ['blankBefore', 1]);

  midThumb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  document.querySelector('[data-ctx-id="page-move-down"]').click();
  assert.deepEqual(events.pop(), ['move', 1, 'down']);

  midThumb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  document.querySelector('[data-ctx-id="page-delete"]').click();
  assert.deepEqual(events.pop(), ['delete', 1]);
});

test('pageOps helpers accurately resolve, insert, duplicate, swap, and delete pages', () => {
  const paras = [
    { id: 'p1', text: 'פרק ראשון', styleId: 's1' },
    { id: 'p2', text: 'המשך פרק ראשון', styleId: 's1' },
    { id: 'p3', text: '', styleId: 's1', pageBreakBefore: true, isBlankPage: true },
    { id: 'p4', text: 'פרק שני', styleId: 's1', pageBreakBefore: true },
  ];
  const pagesHtml = [
    '<p data-para-id="p1"></p><p data-para-id="p2"></p>',
    '<div class="tok-page-blank"></div>',
    '<p data-para-id="p4"></p>',
  ];

  assert.deepEqual(extractPageParagraphIds(pagesHtml[0]), ['p1', 'p2']);
  assert.equal(isBlankPageHtml(pagesHtml[1]), true);
  assert.deepEqual(resolvePageParagraphRange(paras, 0, pagesHtml), { start: 0, end: 2, isBlank: false });
  assert.deepEqual(resolvePageParagraphRange(paras, 1, pagesHtml), { start: 2, end: 3, isBlank: true });
  assert.deepEqual(resolvePageParagraphRange(paras, 2, pagesHtml), { start: 3, end: 4, isBlank: false });

  const insBefore = insertBlankPageParagraphs(paras, { start: 0, end: 2, isBlank: false }, 'before', 's1', 'b0');
  assert.equal(insBefore.paragraphs[0].id, 'b0');
  assert.equal(insBefore.paragraphs[0].isBlankPage, true);
  assert.equal(insBefore.paragraphs[1].pageBreakBefore, true);

  const insAfter = insertBlankPageParagraphs(paras, { start: 0, end: 2, isBlank: false }, 'after', 's1', 'b1');
  assert.equal(insAfter.paragraphs[2].id, 'b1');
  assert.equal(insAfter.paragraphs[2].isBlankPage, true);

  const dup = duplicatePageParagraphs(paras, { start: 3, end: 4, isBlank: false }, (i) => `dup-${i}`);
  assert.equal(dup.paragraphs.length, 5);
  assert.equal(dup.paragraphs[4].id, 'dup-0');
  assert.equal(dup.paragraphs[4].text, 'פרק שני');
  assert.equal(dup.paragraphs[4].pageBreakBefore, true);

  const swapped = swapAdjacentPageRanges(
    paras,
    { start: 0, end: 2, isBlank: false },
    { start: 2, end: 3, isBlank: true }
  );
  assert.equal(swapped[0].id, 'p3');
  assert.equal(swapped[1].id, 'p1');
  assert.equal(swapped[1].pageBreakBefore, true);

  const withoutP0 = deletePageParagraphs(
    [
      { id: 'a', text: 'א', styleId: 's1' },
      { id: 'b', text: 'ב', styleId: 's1', pageBreakBefore: true },
    ],
    { start: 0, end: 1, isBlank: false },
    'fallback'
  );
  assert.equal(withoutP0.length, 1);
  assert.equal(withoutP0[0].id, 'b');
  assert.equal(withoutP0[0].pageBreakBefore, false);

  const emptied = deletePageParagraphs(
    [{ id: 'only', text: 'יחיד', styleId: 's1' }],
    { start: 0, end: 1, isBlank: false },
    'safe-empty',
    'style-main'
  );
  assert.deepEqual(emptied, [{ id: 'safe-empty', text: '', styleId: 'style-main' }]);
});

test('FlowPaginator honors pageBreakBefore and isBlankPage', () => {
  const pages = FlowPaginator.paginateDocument({
    title: 'test',
    templateType: 'prose',
    flows: {
      gemara: [
        { id: 'p1', text: 'עמוד ראשון', styleId: 'style-gemara-main' },
        { id: 'p2', text: '', styleId: 'style-gemara-main', pageBreakBefore: true, isBlankPage: true },
        { id: 'p3', text: 'עמוד שלישי', styleId: 'style-gemara-main', pageBreakBefore: true },
      ],
      rashi: [],
      tosafot: [],
      notes: [],
    },
  }, 1, false);

  assert.equal(pages.length, 3);
  assert.equal(isBlankPageHtml(pages[0].htmlContent), false);
  assert.equal(isBlankPageHtml(pages[1].htmlContent), true);
  assert.equal(isBlankPageHtml(pages[2].htmlContent), false);
  assert.deepEqual(extractPageParagraphIds(pages[0].htmlContent), ['p1']);
  assert.deepEqual(extractPageParagraphIds(pages[2].htmlContent), ['p3']);
});

test('changed context menu files contain zero Unicode emojis', () => {
  const files = [
    'packages/tok-ui/src/components/ContextMenu.ts',
    'packages/tok-ui/src/components/OtzariaContextMenu.ts',
    'packages/tok-ui/src/components/StructureBar.ts',
    'packages/tok-ui/src/utils/pageOps.ts',
    'packages/tok-ui/src/icons.ts',
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(EMOJI_RE.test(content), false, `Found emoji in ${file}`);
  }
});
