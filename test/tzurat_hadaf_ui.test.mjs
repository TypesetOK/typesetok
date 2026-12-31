import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function loadTs(relPath) {
  const outfile = path.join(
    os.tmpdir(),
    `tok-test-${path.basename(relPath, '.ts')}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`
  );
  await esbuild.build({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    external: ['onnxruntime-web', 'jsdom'],
    logLevel: 'silent',
  });
  return import(pathToFileURL(outfile).href);
}

test('FlowPaginator places Rashi/Tosafot on authentic RTL sides with 4-line top bridge', async () => {
  const { FlowPaginator } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
  const makeParas = (prefix, count) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i}`,
      styleId: 'style-body',
      text: `${prefix} פסקה ${i + 1} עם טקסט עברי לבדיקת צורת הדף הקלאסית ומיקומי עמודות.`,
    }));

  const state = {
    title: 'שבת ב',
    templateType: 'gemara',
    flows: {
      gemara: makeParas('גמרא', 2),
      rashi: makeParas('רשי', 18),
      tosafot: makeParas('תוספות', 18),
      notes: [],
    },
    settings: { pageSize: 'A4' },
  };

  const pages = FlowPaginator.paginateDocument(state, 2);
  assert.ok(pages.length >= 2, 'Expected at least 2 Talmud pages');

  // Amud Aleph (pageIndex 0, RTL left page, spine on RIGHT): Rashi RIGHT, Tosafot LEFT.
  const p0 = pages[0].htmlContent;
  assert.match(p0, /class="tok-talmud-bridge"\s+data-bridge-lines="4"/);
  assert.match(p0, /class="tok-interactive-frame tok-col-right"[^>]*data-flow-id="rashi"/);
  assert.match(p0, /class="tok-interactive-frame tok-col-left"[^>]*data-flow-id="tosafot"/);
  assert.match(p0, /class="tok-talmud-expansion tok-lshape-box"/);

  // Amud Bet (pageIndex 1, RTL right page, spine on LEFT): Rashi LEFT, Tosafot RIGHT.
  const p1 = pages[1].htmlContent;
  assert.match(p1, /class="tok-interactive-frame tok-col-left"[^>]*data-flow-id="rashi"/);
  assert.match(p1, /class="tok-interactive-frame tok-col-right"[^>]*data-flow-id="tosafot"/);
});

test('FlowPaginator renders 4-column Mikraot Gedolot grid without dropping notes to bottom band', async () => {
  const { FlowPaginator } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
  const makeParas = (prefix, count) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i}`,
      styleId: 'style-body',
      text: `${prefix} פסקה ${i + 1} למקראות גדולות.`,
    }));

  const state = {
    title: 'בראשית',
    templateType: 'mikraot',
    flows: {
      gemara: makeParas('מקרא', 16),
      rashi: makeParas('רשי', 16),
      tosafot: makeParas('אונקלוס', 16),
      notes: makeParas('רמבן', 16),
    },
    settings: { pageSize: 'A4' },
  };

  const pages = FlowPaginator.paginateDocument(state, 2);
  const p0 = pages[0].htmlContent;
  assert.ok(p0.includes('tok-mikraot-grid'));
  assert.ok(!p0.includes('tok-col-notes'), 'Ramban column must not be relegated to bottom notes band');

  // Amud Aleph order in DOM (RTL): Rashi (inner/right), Torah, Targum, Ramban (outer/left).
  const idx = (html, flowId) => html.indexOf(`data-flow-id="${flowId}"`);
  assert.ok(idx(p0, 'rashi') < idx(p0, 'gemara'));
  assert.ok(idx(p0, 'gemara') < idx(p0, 'tosafot'));
  assert.ok(idx(p0, 'tosafot') < idx(p0, 'notes'));

  // Amud Bet reverses column order.
  const p1 = pages[1].htmlContent;
  assert.ok(idx(p1, 'notes') < idx(p1, 'tosafot'));
  assert.ok(idx(p1, 'tosafot') < idx(p1, 'gemara'));
  assert.ok(idx(p1, 'gemara') < idx(p1, 'rashi'));
});

test('documentBridge emits explicit placement_role for gemara and mikraot round-trip', async () => {
  const { documentStateToDocumentRoot, documentRootToDocumentState } = await loadTs(
    'packages/tok-ui/src/engine/documentBridge.ts'
  );

  const gemaraState = {
    title: 'שבת ב',
    templateType: 'gemara',
    flows: {
      gemara: [{ id: 'g1', styleId: 'style-gemara-main', text: 'יציאות השבת' }],
      rashi: [{ id: 'r1', styleId: 'style-rashi-body', text: 'הוצאות מרשות לרשות' }],
      tosafot: [{ id: 't1', styleId: 'style-tosafot-body', text: 'הקשה רבינו יצחק' }],
      notes: [],
    },
    settings: { pageSize: 'A4' },
  };
  const gemaraRoot = documentStateToDocumentRoot(gemaraState);
  const gFlows = Object.fromEntries(gemaraRoot.sections[0].flows.map((f) => [f.id, f]));
  assert.equal(gFlows.gemara.placement_role, 'primary');
  assert.equal(gFlows.rashi.placement_role, 'inner_spine');
  assert.equal(gFlows.tosafot.placement_role, 'outer_margin');

  const mikraotState = {
    title: 'בראשית',
    templateType: 'mikraot',
    flows: {
      gemara: [{ id: 'm1', styleId: 'style-gemara-main', text: 'בראשית ברא' }],
      rashi: [{ id: 'r1', styleId: 'style-rashi-body', text: 'אמר רבי יצחק' }],
      tosafot: [{ id: 'o1', styleId: 'style-tosafot-body', text: 'בקדמין ברא' }],
      notes: [{ id: 'n1', styleId: 'style-notes-body', text: 'כתב רמבן' }],
    },
    settings: { pageSize: 'A4' },
  };
  const mikraotRoot = documentStateToDocumentRoot(mikraotState);
  const mFlows = Object.fromEntries(mikraotRoot.sections[0].flows.map((f) => [f.id, f]));
  assert.equal(mFlows.gemara.placement_role, 'primary');
  assert.equal(mFlows.rashi.placement_role, 'inner_spine');
  assert.equal(mFlows.tosafot.placement_role, 'column');
  assert.equal(mFlows.notes.placement_role, 'outer_margin');
  assert.equal(mFlows.notes.flow_type, 'CommentB');

  // Verify mikraot templateType is preserved even when document_settings.templateType is absent.
  delete mikraotRoot.metadata.document_settings.templateType;
  const restored = documentRootToDocumentState(mikraotRoot);
  assert.equal(restored.templateType, 'mikraot');
});
