import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM } from 'jsdom';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/tok-ui/src');

async function load(...files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-studio-'));
  const outfile = path.join(dir, 'bundle.mjs');
  try {
    await esbuild.build({
      stdin: { contents: files.map((f) => `export * from './${f}';`).join('\n'), resolveDir: srcDir, loader: 'ts' },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      outfile
    });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function installDom() {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  for (const key of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'localStorage']) {
    globalThis[key] = key === 'window' ? window : window[key];
  }
  globalThis.CSS = { escape: (s) => s };
}

const line = (adjustment_ratio, alignment = 'Justified') => ({
  line_index: 0, baseline_y: 20, height: 12, width: 300, x_offset: 5, text: 'שורה', is_rtl: true, adjustment_ratio, alignment
});
const page = (lines) => ({ page_index: 0, frames: [{ rect: { x: 50, y: 60, width: 300, height: 500 }, lines }] });

describe('Line quality', () => {
  let m;
  before(async () => { m = await load('utils/lineQuality'); });

  test('grades justified lines only', () => {
    assert.equal(m.lineQualityTier(line(0.5)), 'good');
    assert.equal(m.lineQualityTier(line(-1)), 'warn');
    assert.equal(m.lineQualityTier(line(1.21)), 'bad');
    assert.equal(m.lineQualityTier(line(3, 'Right')), null);
    assert.equal(m.lineQualityTier({}), null);
  });

  test('lists problem lines in reading order with page coordinates', () => {
    const report = m.analyzeLineQuality([page([line(0.1), line(2)]), undefined, page([line(-0.9), line(9, 'Center')])]);
    assert.deepEqual([report.measured, report.good, report.warn, report.bad], [3, 1, 1, 1]);
    assert.deepEqual(report.issues.map((i) => [i.pagePosition, i.kind, i.tier]), [[0, 'loose', 'bad'], [2, 'tight', 'warn']]);
    assert.deepEqual(report.issues[0].rect, { x: 55, y: 68, width: 300, height: 12 });
  });
});

describe('Print sheets', () => {
  let plan;
  before(async () => { plan = (await load('utils/printSheets')).planSignatures; });

  test('counts signatures, blanks and pages to cut', () => {
    const p = plan(163, 16);
    assert.deepEqual([p.signatures, p.blankPages, p.pagesInLast, p.trimToSave], [11, 13, 3, 3]);
  });

  test('a full last signature wastes nothing', () => {
    const p = plan(160, 16);
    assert.deepEqual([p.signatures, p.blankPages, p.pagesInLast, p.trimToSave], [10, 0, 16, 0]);
  });

  test('never suggests cutting most of a signature or the only one', () => {
    assert.equal(plan(170, 16).trimToSave, 0);
    assert.equal(plan(3, 16).trimToSave, 0);
    assert.equal(plan(0, 16).signatures, 0);
    assert.equal(plan(NaN, 16).signatures, 0);
  });
});

describe('Cover', () => {
  let m;
  const input = { pageWidthMm: 170, pageHeightMm: 240, pageCount: 301, caliperMm: 0.1, coverAllowanceMm: 0.6, bleedMm: 3, rtl: true };
  const content = { title: 'ספר <א>', subtitle: '', author: 'המחבר', blurb: '', isbn: '9780306406157', frontImage: null, spineReadsDown: true };
  before(async () => { m = await load('utils/coverGeometry', 'utils/coverArtwork', 'utils/isbnBarcode', 'utils/torahCover'); });

  test('spine follows the number of sheets, and a Hebrew front cover is on the left', () => {
    const g = m.computeCoverGeometry(input);
    assert.equal(g.spineMm, 15.7);
    assert.equal(g.widthMm, 361.7);
    assert.equal(g.heightMm, 246);
    assert.equal(g.front.xMm, 3);
    assert.equal(g.spine.xMm, 173);
    assert.equal(g.back.xMm, 188.7);
    assert.equal(m.computeCoverGeometry({ ...input, rtl: false }).back.xMm, 3);
  });

  test('validates ISBN-13', () => {
    assert.equal(m.parseIsbn13('978-0-306-40615-7'), '9780306406157');
    assert.equal(m.parseIsbn13('9780306406158'), null);
    assert.equal(m.parseIsbn13('4006381333931'), null);
  });

  test('encodes a known EAN-13 symbol', () => {
    assert.equal(
      m.ean13Modules('4006381333931'),
      '10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101'
    );
  });

  test('escapes text, embeds the barcode and keeps guides out of the export', () => {
    const g = m.computeCoverGeometry(input);
    const svg = m.buildCoverSvg(g, content, m.TORAH_BINDINGS.burgundy ?? Object.values(m.TORAH_BINDINGS)[0], { marks: true });
    const doc = new JSDOM(svg, { contentType: 'image/svg+xml' }).window.document;
    assert.equal(doc.documentElement.getAttribute('width'), '381.7mm');
    assert.ok(svg.includes('ספר &lt;א&gt;'));
    assert.ok(doc.querySelector('[data-part="barcode"]'));
    assert.ok(!svg.includes('stroke-opacity'));
  });

  test('leaves a thin spine without text', () => {
    const thin = m.computeCoverGeometry({ ...input, pageCount: 40 });
    const svg = m.buildCoverSvg(thin, content, Object.values(m.TORAH_BINDINGS)[0]);
    assert.ok(!svg.includes('rotate('));
  });
});

describe('Writing goal', () => {
  test('counts typed words only, and restarts each day', async () => {
    installDom();
    const { WritingGoalTracker } = await load('services/writingGoal');
    let now = new Date(2026, 0, 5, 10);
    const goal = new WritingGoalTracker(() => now);
    goal.observe(1000);
    goal.observe(1010);
    goal.observe(1008);
    assert.equal(goal.getProgress().written, 8);
    goal.observe(3000);
    assert.equal(goal.getProgress().written, 8, 'a paste is not writing');
    goal.rebase();
    goal.observe(3020);
    assert.equal(goal.getProgress().written, 8, 'switching documents is not writing');
    goal.setGoal(16);
    assert.equal(goal.getProgress().fraction, 0.5);
    assert.deepEqual(new WritingGoalTracker(() => now).getProgress(), { goal: 16, written: 8, fraction: 0.5 });
    now = new Date(2026, 0, 6, 0, 1);
    assert.equal(goal.getProgress().written, 0);
  });
});

describe('Version timeline', () => {
  function memoryBackend() {
    const points = new Map();
    return {
      list: async (documentId) => [...points.values()].filter((p) => p.documentId === documentId),
      put: async (p) => { points.set(p.id, p); },
      remove: async (id) => { points.delete(id); }
    };
  }
  const point = (documentJson, automatic, documentId = 'd1') => ({ documentId, documentJson, automatic, name: documentJson, pageCount: 1, wordCount: 1 });

  test('prunes automatic points only and skips identical saves', async () => {
    const { VersionTimelineStore, MAX_AUTOMATIC_POINTS } = await load('services/versionTimelineStore');
    const store = new VersionTimelineStore(memoryBackend());
    await store.add(point('named', false));
    for (let i = 0; i < MAX_AUTOMATIC_POINTS + 5; i++) await store.add(point(`auto-${i}`, true));
    const last = `auto-${MAX_AUTOMATIC_POINTS + 4}`;
    assert.equal(await store.add(point(last, true)), null);
    await store.add(point('other', true, 'd2'));
    const list = await store.list('d1');
    assert.equal(list.length, MAX_AUTOMATIC_POINTS + 1);
    assert.equal(list[0].name, last);
    assert.equal(list.at(-1).name, 'named');
  });

  test('compares paragraphs by id', async () => {
    const { diffParagraphs, snapshotParagraphs } = await load('utils/storyDiff');
    const root = (...ps) => ({ sections: [{ flows: [{ paragraphs: ps.map(([id, text]) => ({ id, text })) }] }] });
    const changes = diffParagraphs(
      snapshotParagraphs(root(['a', 'אחד'], ['b', 'שניים'], ['c', 'שלוש'])),
      snapshotParagraphs(root(['a', 'אחד'], ['d', 'חדש'], ['b', 'שתיים']))
    );
    assert.deepEqual(changes, [
      { kind: 'added', after: 'חדש' },
      { kind: 'modified', before: 'שניים', after: 'שתיים' },
      { kind: 'removed', before: 'שלוש' }
    ]);
  });

  test('a document keeps its id when it is reopened', async () => {
    installDom();
    const { documentStateToDocumentRoot, documentRootToDocumentState } = await load('engine/documentBridge');
    const state = {
      title: 'ספר', templateType: 'prose', grepRules: [], styles: {},
      flows: { gemara: [{ id: 'p1', text: 'שלום', styleName: 'גוף' }], rashi: [], tosafot: [], notes: [] }
    };
    const saved = JSON.parse(JSON.stringify(documentStateToDocumentRoot(state)));
    assert.equal(documentStateToDocumentRoot(documentRootToDocumentState(saved)).id, saved.id);
  });
});
