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

async function loadTsModule(relPath) {
  const entry = path.join(rootDir, relPath);
  const tmpFile = path.join(os.tmpdir(), `tok-test-${path.basename(relPath, '.ts')}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile: tmpFile,
  });
  try {
    return await import(`file://${tmpFile}`);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

describe('storyToolbarLayout utilities', () => {
  test('getStoryToolbarTier selects safe single-row collapse tiers from pane width', async () => {
    const { getStoryToolbarTier } = await loadTsModule('packages/tok-ui/src/utils/storyToolbarLayout.ts');
    assert.equal(getStoryToolbarTier(1280), 'wide');
    assert.equal(getStoryToolbarTier(1080), 'wide');
    assert.equal(getStoryToolbarTier(1079), 'medium');
    assert.equal(getStoryToolbarTier(700), 'medium');
    assert.equal(getStoryToolbarTier(699), 'compact');
    assert.equal(getStoryToolbarTier(480), 'compact');
    assert.equal(getStoryToolbarTier(479), 'narrow');
    assert.equal(getStoryToolbarTier(300), 'narrow');
    assert.equal(getStoryToolbarTier(0), 'wide');
  });

  test('parseFontSizeInput parses decimals, strips pt, clamps to [6, 96], and rejects invalid strings', async () => {
    const { parseFontSizeInput, formatFontSizePt } = await loadTsModule('packages/tok-ui/src/utils/storyToolbarLayout.ts');
    assert.equal(parseFontSizeInput('14'), 14);
    assert.equal(parseFontSizeInput(' 21.5pt '), 21.5);
    assert.equal(parseFontSizeInput('12,3'), 12.5);
    assert.equal(parseFontSizeInput('2'), 6);
    assert.equal(parseFontSizeInput('150'), 96);
    assert.equal(parseFontSizeInput(''), null);
    assert.equal(parseFontSizeInput('abc'), null);
    assert.equal(parseFontSizeInput('-4'), null);
    assert.equal(formatFontSizePt(15), '15');
    assert.equal(formatFontSizePt(13.5), '13.5');
  });

  test('computeToolbarPopoverPosition aligns inline-start in RTL/LTR and clamps inside viewport', async () => {
    const { computeToolbarPopoverPosition } = await loadTsModule('packages/tok-ui/src/utils/storyToolbarLayout.ts');
    const rtlPos = computeToolbarPopoverPosition({
      anchor: { left: 900, top: 44, width: 60, height: 34 },
      popoverWidth: 260,
      popoverHeight: 240,
      viewportWidth: 1000,
      viewportHeight: 800,
      isRtl: true
    });
    assert.equal(rtlPos.left, 900 + 60 - 260);
    assert.equal(rtlPos.top, 44 + 34 + 6);

    const clampedEdge = computeToolbarPopoverPosition({
      anchor: { left: 10, top: 760, width: 44, height: 34 },
      popoverWidth: 260,
      popoverHeight: 240,
      viewportWidth: 400,
      viewportHeight: 800,
      isRtl: true
    });
    assert.equal(clampedEdge.left, 8);
    assert.ok(clampedEdge.top < 760, 'popover flips above trigger near bottom viewport edge');
  });
});

describe('editorContrast utilities', () => {
  test('keeps calm default ink on warm paper untouched', async () => {
    const { computeComfortableEditorSurface } = await loadTsModule('packages/tok-ui/src/utils/editorContrast.ts');
    const res = computeComfortableEditorSurface('#1B1A17', '#FBF8F2', false);
    assert.equal(res.adjusted, false);
    assert.equal(res.background, null);
    assert.ok(res.contrastRatio >= 12);
  });

  test('neutralizes bright red text away from warm yellowish paper with comfortable >= 4.5:1 contrast', async () => {
    const { computeComfortableEditorSurface, parseCssColorToRgb, getContrastRatio } = await loadTsModule('packages/tok-ui/src/utils/editorContrast.ts');
    const res = computeComfortableEditorSurface('#FF0000', '#FBF0C0', false);
    assert.equal(res.adjusted, true);
    assert.ok(res.background, 'should compute a calm neutral background');
    const fg = parseCssColorToRgb('#FF0000');
    const bg = parseCssColorToRgb(res.background);
    assert.ok(fg && bg);
    const ratio = getContrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `expected WCAG >= 4.5, got ${ratio}`);
    // Neutral check: R, G, B should be close (not a loud yellow or saturated tint)
    const spread = Math.max(bg.r, bg.g, bg.b) - Math.min(bg.r, bg.g, bg.b);
    assert.ok(spread <= 18, `expected neutral surface, got rgb spread ${spread} (${res.background})`);
  });

  test('switches bright yellow text on white onto a calm dark neutral >= 4.5:1', async () => {
    const { computeComfortableEditorSurface } = await loadTsModule('packages/tok-ui/src/utils/editorContrast.ts');
    const res = computeComfortableEditorSurface('#FFE600', '#FFFFFF', false);
    assert.equal(res.adjusted, true);
    assert.ok(res.contrastRatio >= 4.5);
  });

  test('keeps white text on dark theme untouched', async () => {
    const { computeComfortableEditorSurface } = await loadTsModule('packages/tok-ui/src/utils/editorContrast.ts');
    const res = computeComfortableEditorSurface('#ECE9E2', '#1F2024', true);
    assert.equal(res.adjusted, false);
    assert.equal(res.background, null);
  });

  test('computeParagraphContrastBackdrop only cushions clashing individual paragraphs', async () => {
    const { computeParagraphContrastBackdrop } = await loadTsModule('packages/tok-ui/src/utils/editorContrast.ts');
    assert.equal(computeParagraphContrastBackdrop('#1B1A17', '#FBF8F2'), null);
    assert.ok(computeParagraphContrastBackdrop('#FFFFFF', '#FBF8F2'), 'white paragraph on light canvas needs subtle cushion');
    assert.ok(computeParagraphContrastBackdrop('#111111', '#18191C'), 'dark paragraph on dark canvas needs subtle cushion');
  });
});

describe('Story Editor alignment DOM round-trip', () => {
  test('preserves JustifiedAll and InvertedGoblet through dom_converter apply/extract', async () => {
    const dom = new JSDOM('<!doctype html><html><body><p data-para-id="p1"></p><p data-para-id="p2"></p></body></html>');
    const prevDoc = globalThis.document;
    globalThis.document = dom.window.document;
    try {
      const { applyPatchToElement, extractPatchFromElement } = await loadTsModule('packages/tok-story-editor/src/dom_converter.ts');
      const p1 = dom.window.document.querySelector('[data-para-id="p1"]');
      const p2 = dom.window.document.querySelector('[data-para-id="p2"]');

      applyPatchToElement(p1, { alignment: 'JustifiedAll' });
      assert.equal(p1.dataset.align, 'JustifiedAll');
      assert.equal(p1.style.textAlign, 'justify');
      const back1 = extractPatchFromElement(p1);
      assert.equal(back1.alignment, 'JustifiedAll');

      applyPatchToElement(p2, { alignment: 'InvertedGoblet' });
      assert.equal(p2.dataset.align, 'InvertedGoblet');
      assert.equal(p2.style.textAlign, 'center');
      const back2 = extractPatchFromElement(p2);
      assert.equal(back2.alignment, 'InvertedGoblet');

      // Switching alignment clears stale inline textAlignLast and relies on data-align/data-center-last-line
      p1.style.textAlignLast = 'center';
      applyPatchToElement(p1, { alignment: 'JustifiedAll', centerLastLine: true });
      assert.equal(p1.dataset.align, 'JustifiedAll');
      assert.equal(p1.dataset.centerLastLine, '1');
      assert.equal(p1.style.textAlign, 'justify');
      assert.ok(p1.style.textAlignLast === '' || p1.style.textAlignLast === 'auto', `expected cleared textAlignLast, got ${p1.style.textAlignLast}`);

      const indexHtml = fs.readFileSync(path.join(rootDir, 'packages/tok-ui/src/index.html'), 'utf8');
      assert.match(indexHtml, /p\[data-center-last-line="1"\]:not\(\[data-align="JustifiedAll"\]\)\s*\{\s*text-align-last:\s*center;\s*\}/);
    } finally {
      globalThis.document = prevDoc;
    }
  });
});

describe('StoryToolbar color reset and in-place popover updates', () => {
  test('setFormatState preserves native color input DOM node while updating swatch state', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevNode = globalThis.Node;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.Node = dom.window.Node;
    globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
    try {
      const { StoryToolbar } = await loadTsModule('packages/tok-ui/src/components/StoryToolbar.ts');
      const noop = () => {};
      const toolbar = new StoryToolbar({
        onSelectFlow: noop,
        onManageFlows: noop,
        onToggleFormat: noop,
        onClearFormat: noop,
        onSelectFontFamily: noop,
        onSelectFontSize: noop,
        onSelectColor: noop,
        onSelectAlignment: noop,
        onToggleCenterLastLine: noop,
        onIndent: noop,
        onOutdent: noop,
        onToggleDirection: noop,
        onOpenFindReplace: noop,
        onOpenCleanupWizard: noop,
        onStepUiZoom: noop,
        onOpenStatsDialog: noop,
        onShowOnPage: noop
      });
      dom.window.document.getElementById('host').appendChild(toolbar.element);

      // Open color popover and capture native input reference
      const colorBtn = toolbar.element.querySelector('.tok-st-color-btn');
      colorBtn.click();
      const inputBefore = dom.window.document.querySelector('.tok-st-popover .tok-st-color-native');
      assert.ok(inputBefore, 'native color input should exist in open popover');

      toolbar.setFormatState({ color: '#B91C1C' });
      const inputAfter = dom.window.document.querySelector('.tok-st-popover .tok-st-color-native');
      assert.equal(inputAfter, inputBefore, 'native color input node must not be replaced on format sync');
      assert.equal(inputAfter.value.toLowerCase(), '#b91c1c');
      const activeSwatch = dom.window.document.querySelector('.tok-st-popover .tok-st-color-swatch[data-hex="#b91c1c"]');
      assert.ok(activeSwatch.classList.contains('is-active'));

      // Same check for collapsed Format popover
      toolbar.closePopover();
      const fmtBtn = toolbar.element.querySelector('.tok-st-format-trigger');
      fmtBtn.click();
      const fmtInputBefore = dom.window.document.querySelector('.tok-st-popover .tok-st-color-native');
      toolbar.setFormatState({ bold: true, color: '#1E3A5F' });
      const fmtInputAfter = dom.window.document.querySelector('.tok-st-popover .tok-st-color-native');
      assert.equal(fmtInputAfter, fmtInputBefore, 'format popover color input must stay mounted');
      const boldBtn = dom.window.document.querySelector('.tok-st-popover button[data-fmt="bold"]');
      assert.ok(boldBtn.classList.contains('is-active'));

      toolbar.destroy();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.HTMLElement = prevHTMLElement;
      globalThis.Node = prevNode;
      globalThis.requestAnimationFrame = prevRaf;
    }
  });

  test('setParagraphPatch removes undefined keys and formatSelection clears color with empty string', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="ed"></div></body></html>');
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevNode = globalThis.Node;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevGetSelection = dom.window.getSelection;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.Node = dom.window.Node;
    globalThis.HTMLElement = dom.window.HTMLElement;
    // ProseMirror expects DOM helpers present in jsdom
    if (!dom.window.document.createRange) {
      dom.window.document.createRange = () => ({
        setStart: () => {},
        setEnd: () => {},
        getClientRects: () => [],
        getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 })
      });
    }
    try {
      const { StoryEditor } = await loadTsModule('packages/tok-story-editor/src/story_editor.ts');
      const editor = new StoryEditor(dom.window.document.getElementById('ed'));
      editor.loadStory([
        { id: 'p1', text: 'שלום עולם', spans: [{ start: 0, end: 4, format: { color: '#B91C1C' } }], patch: { color: '#7A1C1C' } }
      ]);

      editor.setParagraphPatch('p1', { color: undefined });
      const paraAfter = editor.getParagraph('p1');
      assert.equal(paraAfter.patch, undefined, 'patch should be dropped when its only key is cleared');

      // Select "שלום" (offsets 0..4) and clear color via empty string
      editor.setStorySelection({ paraId: 'p1', start: 0, end: 4, isCollapsed: false });
      editor.formatSelection({ color: '' });
      const spansAfter = editor.getParagraph('p1').spans || [];
      assert.equal(spansAfter.some((s) => Boolean(s.format?.color)), false, 'color mark must be removed');
      editor.destroy();
    } finally {
      dom.window.getSelection = prevGetSelection;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.Node = prevNode;
      globalThis.HTMLElement = prevHTMLElement;
    }
  });
});
