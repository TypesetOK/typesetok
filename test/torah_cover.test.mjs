import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = process.cwd();

function installMockStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
  return store;
}

function loadTs(relPath) {
  const absPath = path.resolve(root, relPath);
  const visited = new Map();
  function compile(fileAbs) {
    if (visited.has(fileAbs)) return visited.get(fileAbs);
    const src = fs.readFileSync(fileAbs, 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
      }
    }).outputText;
    const mod = { exports: {} };
    visited.set(fileAbs, mod.exports);
    const dir = path.dirname(fileAbs);
    const localReq = (spec) => {
      if (spec.startsWith('.')) {
        const noExt = spec.replace(/\.(js|mjs)$/, '');
        const candidates = [
          path.resolve(dir, `${noExt}.ts`),
          path.resolve(dir, `${noExt}.js`),
          path.resolve(dir, noExt, 'index.ts')
        ];
        for (const c of candidates) {
          if (fs.existsSync(c)) return compile(c);
        }
      }
      return require(spec);
    };
    const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', out);
    fn(localReq, mod, mod.exports, fileAbs, dir);
    visited.set(fileAbs, mod.exports);
    return mod.exports;
  }
  return compile(absPath);
}

describe('Torah book covers and real shelf cover support', () => {
  let coverMod;
  let storeMod;

  beforeEach(() => {
    installMockStorage();
    coverMod = loadTs('packages/tok-ui/src/utils/torahCover.ts');
    storeMod = loadTs('packages/tok-ui/src/services/recentProjectsStore.ts');
  });

  test('resolveTorahBinding uses only the 5 curated muted sefer bindings', () => {
    const sampleTitles = [
      'שערי תשובה',
      'מסילת ישרים',
      'משנה ברורה חלק א',
      'חפץ חיים',
      'שו״ת אגרות משה',
      'אור החיים הקדוש',
      'קצות החושן',
      'נתיבות המשפט'
    ];
    const allowed = new Set(coverMod.TORAH_BINDING_ORDER);
    const seen = new Set();
    for (const title of sampleTitles) {
      const b1 = coverMod.resolveTorahBinding(title);
      const b2 = coverMod.resolveTorahBinding(`${title}.tok`);
      assert.ok(allowed.has(b1.id));
      assert.equal(b1.id, b2.id);
      seen.add(b1.id);
    }
    assert.ok(seen.size >= 3, 'different Torah book titles spread naturally across multiple bindings');
  });

  test('explicit coverBinding overrides deterministic automatic selection', () => {
    const navy = coverMod.resolveTorahBinding('שערי תשובה', 'prose', 'navy');
    assert.equal(navy.id, 'navy');
    assert.equal(navy.swatchHex, '#1A273B');

    const burgundy = coverMod.resolveTorahBinding('שערי תשובה', 'prose', 'burgundy');
    assert.equal(burgundy.id, 'burgundy');
  });

  test('resolveRecentBookCover shows real cover image when defined and falls back to Torah binding otherwise', () => {
    const dataImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const withReal = coverMod.resolveRecentBookCover({
      name: 'חפץ חיים.tok',
      author: 'רבי ישראל מאיר מראדין',
      coverImage: dataImg,
      coverSubtitle: 'מהדורה מתוקנת',
      coverBinding: 'navy'
    });
    assert.equal(withReal.kind, 'real');
    assert.equal(withReal.imageSrc, dataImg);
    assert.equal(withReal.title, 'חפץ חיים');
    assert.equal(withReal.subtitle, 'מהדורה מתוקנת');
    assert.equal(withReal.binding.id, 'navy');

    const withoutReal = coverMod.resolveRecentBookCover({
      name: 'מסילת ישרים.tok',
      coverImage: 'javascript:alert(1)',
      coverBinding: 'obsidian'
    });
    assert.equal(withoutReal.kind, 'torah');
    assert.equal(withoutReal.imageSrc, undefined);
    assert.equal(withoutReal.binding.id, 'obsidian');
  });

  test('torahCoverEmblemSvg returns crisp vector filigree without emojis', () => {
    const svg0 = coverMod.torahCoverEmblemSvg('אור החיים');
    const svg1 = coverMod.torahCoverEmblemSvg('משנה ברורה');
    assert.ok(svg0.startsWith('<svg ') && svg0.endsWith('</svg>'));
    assert.ok(svg1.startsWith('<svg ') && svg1.endsWith('</svg>'));
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(svg0 + svg1));
  });

  test('recentProjectsStore persists and updates real cover metadata cleanly', () => {
    const coverPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    storeMod.addRecentProject({
      name: 'שערי דעה.tok',
      path: '/books/shaarei_dea.tok',
      pages: 48,
      templateId: 'notes',
      author: 'הרב פלוני',
      coverImage: coverPng,
      coverSubtitle: 'חלק ראשון',
      coverBinding: 'burgundy'
    });

    let items = storeMod.getRecentProjects();
    assert.equal(items.length, 1);
    assert.equal(items[0].coverImage, coverPng);
    assert.equal(items[0].coverSubtitle, 'חלק ראשון');
    assert.equal(items[0].coverBinding, 'burgundy');

    storeMod.updateRecentProjectCover('/books/shaarei_dea.tok', {
      coverImage: null,
      coverBinding: 'mahogany',
      coverSubtitle: 'מהדורה שנייה'
    });

    items = storeMod.getRecentProjects();
    assert.equal(items[0].coverImage, undefined);
    assert.equal(items[0].coverBinding, 'mahogany');
    assert.equal(items[0].coverSubtitle, 'מהדורה שנייה');
  });

  test('documentBridge preserves coverImage, coverSubtitle, and coverBinding across save/load round-trip', () => {
    const bridge = loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    const svgCover = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2210%22%20height%3D%2210%22%2F%3E';
    const rootDoc = bridge.documentStateToDocumentRoot({
      title: 'קצות החושן',
      templateType: 'prose',
      flows: { gemara: [{ id: 'p1', styleId: 'default-body', text: 'סימן א' }], rashi: [], tosafot: [], notes: [] },
      settings: {
        title: 'קצות החושן',
        author: 'הרב אריה ליב הכהן',
        coverImage: svgCover,
        coverSubtitle: 'חלק חושן משפט',
        coverBinding: 'navy',
        pageSize: '17x24',
        pageWidthMm: 170,
        pageHeightMm: 240,
        marginTopMm: 18,
        marginBottomMm: 22,
        marginInsideMm: 20,
        marginOutsideMm: 15,
        columns: 1,
        columnGapMm: 5,
        baselineGridPt: 13,
        baselineOffsetPt: 48,
        gematriaFormat: 'talmudic',
        preflightStatus: 'clean'
      }
    });

    assert.equal(rootDoc.metadata.document_settings.coverImage, svgCover);
    assert.equal(rootDoc.metadata.document_settings.coverSubtitle, 'חלק חושן משפט');
    assert.equal(rootDoc.metadata.document_settings.coverBinding, 'navy');

    const restored = bridge.documentRootToDocumentState(rootDoc);
    assert.equal(restored.settings.coverImage, svgCover);
    assert.equal(restored.settings.coverSubtitle, 'חלק חושן משפט');
    assert.equal(restored.settings.coverBinding, 'navy');
  });
});
