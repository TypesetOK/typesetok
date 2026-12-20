import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const uiDist = path.join(root, 'packages', 'tok-ui', 'dist');
const uiSrc = path.join(root, 'packages', 'tok-ui', 'src');

describe('i18n parity audit', () => {
  it('has complete he/en parity, no duplicates, no empty values, and matching placeholders', () => {
    const content = fs.readFileSync(path.join(uiSrc, 'i18n.ts'), 'utf8');
    const m = content.match(/export const strings: Translations = \{([\s\S]*?)\r?\n\};/);
    assert.ok(m, 'Could not locate strings dictionary in i18n.ts');
    const body = m[1];

    const lineRe = /^\s*([a-zA-Z0-9_]+):\s*\{/gm;
    const positions = [];
    let match;
    while ((match = lineRe.exec(body)) !== null) {
      positions.push({ key: match[1], start: match.index });
    }
    assert.ok(positions.length > 1000, `Expected >1000 i18n keys, got ${positions.length}`);

    const seen = new Set();
    const parseField = (chunk, lang) => {
      const re = new RegExp(`\\b${lang}:\\s*(['"\`])`);
      const fm = re.exec(chunk);
      if (!fm) return null;
      const quote = fm[1];
      let i = fm.index + fm[0].length;
      let val = '';
      while (i < chunk.length) {
        const ch = chunk[i];
        if (ch === '\\' && i + 1 < chunk.length) {
          val += ch + chunk[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) break;
        val += ch;
        i++;
      }
      return val;
    };

    for (let i = 0; i < positions.length; i++) {
      const { key, start } = positions[i];
      const end = i + 1 < positions.length ? positions[i + 1].start : body.length;
      const chunk = body.slice(start, end);
      assert.ok(!seen.has(key), `Duplicate i18n key: ${key}`);
      seen.add(key);

      const he = parseField(chunk, 'he');
      const en = parseField(chunk, 'en');
      assert.ok(he !== null && he.trim().length > 0, `Missing/empty he for key: ${key}`);
      assert.ok(en !== null && en.trim().length > 0, `Missing/empty en for key: ${key}`);

      const heVars = [...he.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',');
      const enVars = [...en.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',');
      assert.equal(heVars, enVars, `Placeholder mismatch for key "${key}": he={${heVars}} vs en={${enVars}}`);
    }

    // Verify every static t('key') / tf('key') call resolves to a defined key.
    const walk = (dir, out = []) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p);
      }
      return out;
    };
    const callRe = /\b(?:t|tf)\(\s*(['"])([a-zA-Z0-9_]+)\1/g;
    for (const file of walk(uiSrc)) {
      const txt = fs.readFileSync(file, 'utf8');
      let cm;
      while ((cm = callRe.exec(txt)) !== null) {
        const key = cm[2];
        assert.ok(seen.has(key), `Missing i18n key "${key}" referenced in ${path.relative(uiSrc, file)}`);
      }
    }
  });

  it('previously Hebrew-only modals now reference i18n and support LTR/RTL direction', () => {
    const files = [
      'app/findReplaceBar.ts',
      'components/CommunityStoreModal.ts',
      'components/OcrImportModal.ts',
      'components/OrnamentsPickerModal.ts',
      'components/OtzariaVerifyModal.ts',
      'components/TocModal.ts',
      'components/TorahIndexModal.ts',
      'components/VisualDiffModal.ts',
      'engine/typesetBridge.ts',
      'updaterWindow.ts',
    ];
    for (const rel of files) {
      const txt = fs.readFileSync(path.join(uiSrc, rel), 'utf8');
      if (rel === 'updaterWindow.ts') {
        assert.ok(txt.includes("task.direction === 'ltr'"), `${rel} must honor LTR English mode`);
      } else {
        assert.ok(txt.includes('../i18n'), `${rel} must import i18n`);
      }
    }
  });
});

describe('friendly error messages', () => {
  it('maps technical errors to plain language in both Hebrew and English', async () => {
    const { i18n } = await import(pathToFileURL(path.join(uiDist, 'i18n.js')).href);
    const { humanizeError } = await import(pathToFileURL(path.join(uiDist, 'utils', 'friendlyErrors.js')).href);

    const samples = [
      'Failed to open file: The system cannot find the file specified. (os error 2)',
      'Permission denied (os error 5)',
      'The process cannot access the file because it is being used by another process (os error 32)',
      'No space left on device (os error 112)',
      'TypeError: Failed to fetch',
      'request timed out after 30s',
      'HTTP 401 Unauthorized: invalid api key',
      'SHA-256 checksum verification failed',
      'serde_json::Error: expected value at line 1 column 1',
      'Settings lock poisoned',
      '0x800700AA resource is in use',
      'TypeError: Cannot read properties of undefined (reading foo) at bar.js:12:4',
      'UNC network paths are blocked by PathPolicy',
    ];

    i18n.setLanguage('he');
    for (const sample of samples) {
      const res = humanizeError(new Error(sample));
      assert.equal(res.simplified, true, `Expected Hebrew simplification for: ${sample}`);
      assert.match(res.message, /[\u0590-\u05FF]/, `Expected Hebrew text for: ${sample}, got: ${res.message}`);
      assert.ok(!/os error \d+|serde_json|0x8007|TypeError:/i.test(res.message), `Leaked jargon in HE: ${res.message}`);
    }

    i18n.setLanguage('en');
    for (const sample of samples) {
      const res = humanizeError(new Error(sample));
      assert.equal(res.simplified, true, `Expected English simplification for: ${sample}`);
      assert.ok(!/[\u0590-\u05FF]/.test(res.message), `Unexpected Hebrew in EN mode: ${res.message}`);
      assert.ok(!/os error \d+|serde_json|0x8007|TypeError:/i.test(res.message), `Leaked jargon in EN: ${res.message}`);
    }

    i18n.setLanguage('he');
    const policyRes = humanizeError(new Error('UNC network paths are blocked by PathPolicy'));
    assert.ok(policyRes.message.includes('מדיניות האבטחה'), `Expected policy message, got: ${policyRes.message}`);
  });

  it('preserves clean short user-facing messages', async () => {
    const { i18n } = await import(pathToFileURL(path.join(uiDist, 'i18n.js')).href);
    const { humanizeError } = await import(pathToFileURL(path.join(uiDist, 'utils', 'friendlyErrors.js')).href);
    i18n.setLanguage('he');
    const res = humanizeError('שם הקובץ כבר קיים בתיקייה');
    assert.equal(res.simplified, false);
    assert.equal(res.message, 'שם הקובץ כבר קיים בתיקייה');
  });
});

describe('problem detection and copy log modal', () => {
  it('defines unexpected closure and problem detected messages with copy-log button', () => {
    const modalSrc = fs.readFileSync(path.join(uiSrc, 'components', 'ProblemReportModal.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(uiSrc, 'app.ts'), 'utf8');
    const i18nSrc = fs.readFileSync(path.join(uiSrc, 'i18n.ts'), 'utf8');

    assert.ok(i18nSrc.includes('זיהינו סגירה לא צפוייה של התוכנה'));
    assert.ok(i18nSrc.includes('זיהינו בעיה בתוכנה'));
    assert.ok(i18nSrc.includes('העתק לוג'));
    assert.ok(modalSrc.includes('buildCopyableDiagnosticLog'));
    assert.ok(modalSrc.includes('execCommand'));
    assert.ok(appSrc.includes('installGlobalErrorHandlers'));
    assert.ok(appSrc.includes('checkStartupHealthAndNotify'));
  });
});

describe('bilingual data models (theme, catalog, glyph palette, user guide)', () => {
  it('theme palettes, accents, and canvas tones provide non-empty Hebrew and English labels', async () => {
    const prevDoc = globalThis.document;
    globalThis.document = {
      documentElement: {
        style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
        dataset: {},
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        removeAttribute() {},
        lang: 'he',
        dir: 'rtl',
      },
    };
    try {
      const { THEME_PALETTES, ACCENT_PRESETS, CANVAS_TONE_PRESETS, getThemeLabel, getThemePaletteDesc } =
        await import(pathToFileURL(path.join(uiDist, 'theme.js')).href);

      for (const p of THEME_PALETTES) {
        assert.ok(getThemeLabel(p, 'he').trim() && /[\u0590-\u05FF]/.test(getThemeLabel(p, 'he')), `Missing HE palette name: ${p.id}`);
        assert.ok(getThemeLabel(p, 'en').trim() && !/[\u0590-\u05FF]/.test(getThemeLabel(p, 'en')), `Bad EN palette name: ${p.id}`);
        assert.ok(getThemePaletteDesc(p, 'he').trim() && /[\u0590-\u05FF]/.test(getThemePaletteDesc(p, 'he')), `Missing HE palette desc: ${p.id}`);
        assert.ok(getThemePaletteDesc(p, 'en').trim() && !/[\u0590-\u05FF]/.test(getThemePaletteDesc(p, 'en')), `Bad EN palette desc: ${p.id}`);
      }
      for (const preset of [...ACCENT_PRESETS, ...CANVAS_TONE_PRESETS]) {
        assert.ok(getThemeLabel(preset, 'he').trim() && /[\u0590-\u05FF]/.test(getThemeLabel(preset, 'he')));
        assert.ok(getThemeLabel(preset, 'en').trim() && !/[\u0590-\u05FF]/.test(getThemeLabel(preset, 'en')));
      }
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('community catalog items provide complete Hebrew and English metadata', async () => {
    const {
      COMMUNITY_CATALOG,
      getCommunityItemTitle,
      getCommunityItemAuthor,
      getCommunityItemDescription,
      getCommunityItemTags,
    } = await import(pathToFileURL(path.join(uiDist, 'services', 'communityCatalog.js')).href);

    for (const item of COMMUNITY_CATALOG) {
      assert.ok(getCommunityItemTitle(item, 'he').trim());
      assert.ok(getCommunityItemTitle(item, 'en').trim() && !/[\u0590-\u05FF]/.test(getCommunityItemTitle(item, 'en')), `Hebrew leaked in EN title: ${item.id}`);
      assert.ok(getCommunityItemAuthor(item, 'en').trim() && !/[\u0590-\u05FF]/.test(getCommunityItemAuthor(item, 'en')), `Hebrew leaked in EN author: ${item.id}`);
      assert.ok(getCommunityItemDescription(item, 'en').trim() && !/[\u0590-\u05FF]/.test(getCommunityItemDescription(item, 'en')), `Hebrew leaked in EN desc: ${item.id}`);
      assert.equal(getCommunityItemTags(item, 'he').length, getCommunityItemTags(item, 'en').length, `Tag count mismatch: ${item.id}`);
    }
  });

  it('glyph palette items provide non-empty Hebrew and English names', async () => {
    const { GLYPH_PALETTE_ITEMS } =
      await import(pathToFileURL(path.join(uiDist, 'components', 'GlyphPaletteModal.js')).href);

    for (const g of GLYPH_PALETTE_ITEMS) {
      assert.ok(g.name && /[\u0590-\u05FF]/.test(g.name), `Missing HE glyph name for ${g.codepoint}`);
      assert.ok(g.nameEn && !/[\u0590-\u05FF]/.test(g.nameEn), `Bad EN glyph name for ${g.codepoint}`);
    }
  });

  it('user guide sections have matching Hebrew and English titles, subtitles, and content blocks', () => {
    const guideSrc = fs.readFileSync(path.join(uiSrc, 'components', 'UserGuideModal.ts'), 'utf8');
    const titleHe = [...guideSrc.matchAll(/\btitleHe:\s*'/g)].length;
    const titleEn = [...guideSrc.matchAll(/\btitleEn:\s*'/g)].length;
    const subHe = [...guideSrc.matchAll(/\bsubtitleHe:\s*'/g)].length;
    const subEn = [...guideSrc.matchAll(/\bsubtitleEn:\s*'/g)].length;
    const contHe = [...guideSrc.matchAll(/\bcontentHe:\s*\[/g)].length;
    const contEn = [...guideSrc.matchAll(/\bcontentEn:\s*\[/g)].length;
    assert.ok(titleHe > 0 && titleHe === titleEn, `titleHe=${titleHe} vs titleEn=${titleEn}`);
    assert.equal(subHe, subEn, `subtitleHe=${subHe} vs subtitleEn=${subEn}`);
    assert.equal(contHe, contEn, `contentHe=${contHe} vs contentEn=${contEn}`);
  });
});
