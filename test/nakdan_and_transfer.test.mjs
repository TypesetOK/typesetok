import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const outDir = path.join(rootDir, '.tmp-test-nakdan-transfer');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

execSync(
  `npx esbuild packages/tok-ui/src/engine/nakdanLocal.ts packages/tok-ui/src/engine/fontCapabilities.ts packages/tok-ui/src/engine/nikudTransferEngine.ts --bundle --format=esm --platform=node --outdir="${outDir}"`,
  { cwd: rootDir, stdio: 'inherit' }
);

const { vocalizeTextLocal, remapSpansForVocalizedText, parsePersonalDictionaryText, formatPersonalDictionaryText } = await import(pathToFileURL(path.join(outDir, 'nakdanLocal.js')).href);
const { inspectFontCapabilities, selectJaltLevel } = await import(pathToFileURL(path.join(outDir, 'fontCapabilities.js')).href);
const { buildNikudTransferPlan, serializeTransferReportJson, DEFAULT_TRANSFER_OPTIONS } = await import(
  pathToFileURL(path.join(outDir, 'nikudTransferEngine.js')).href
);

function buildMinimalFont({
  hasJalt = false,
  hasSs06 = false,
  hasMark = false,
  hasMkmk = false,
  fsType = 0,
  codepoints = [0x05d0, 0x05d1, 0x05b0, 0x05c7],
} = {}) {
  const mkFeatureTable = (tags) => {
    const len = 10 + 2 + tags.length * 6;
    const buf = new Uint8Array(len);
    const dv = new DataView(buf.buffer);
    dv.setUint16(6, 10, false); // FeatureList offset
    dv.setUint16(10, tags.length, false);
    tags.forEach((tag, i) => {
      const off = 12 + i * 6;
      for (let k = 0; k < 4; k++) buf[off + k] = tag.charCodeAt(k);
    });
    return buf;
  };

  const head = new Uint8Array(54);
  new DataView(head.buffer).setUint16(18, 1000, false);

  const os2 = new Uint8Array(12);
  new DataView(os2.buffer).setUint16(8, fsType, false);

  const sorted = [...new Set(codepoints)].sort((a, b) => a - b);
  const cmap = new Uint8Array(4 + 8 + 16 + sorted.length * 12);
  const cdv = new DataView(cmap.buffer);
  cdv.setUint16(2, 1, false); // numSubtables
  cdv.setUint16(4, 3, false); // Windows
  cdv.setUint16(6, 10, false); // Unicode full
  cdv.setUint32(8, 12, false); // subtable offset
  cdv.setUint16(12, 12, false); // format 12
  cdv.setUint32(24, sorted.length, false);
  sorted.forEach((cp, idx) => {
    const gOff = 28 + idx * 12;
    cdv.setUint32(gOff, cp, false);
    cdv.setUint32(gOff + 4, cp, false);
    cdv.setUint32(gOff + 8, idx + 1, false);
  });

  const tables = [
    ['OS/2', os2],
    ['cmap', cmap],
    ['glyf', new Uint8Array(8)],
    ['head', head],
  ];
  const gsubTags = [];
  if (hasJalt) gsubTags.push('jalt');
  if (hasSs06) gsubTags.push('ss06');
  if (gsubTags.length > 0) tables.push(['GSUB', mkFeatureTable(gsubTags)]);

  const gposTags = [];
  if (hasMark) gposTags.push('mark');
  if (hasMkmk) gposTags.push('mkmk');
  if (gposTags.length > 0) tables.push(['GPOS', mkFeatureTable(gposTags)]);

  tables.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const headerLen = 12 + tables.length * 16;
  const totalLen = headerLen + tables.reduce((s, [, d]) => s + d.length, 0);
  const out = new Uint8Array(totalLen);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, 0x00010000, false);
  odv.setUint16(4, tables.length, false);

  let cursor = headerLen;
  tables.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[rec + k] = tag.charCodeAt(k);
    odv.setUint32(rec + 8, cursor, false);
    odv.setUint32(rec + 12, data.length, false);
    out.set(data, cursor);
    cursor += data.length;
  });
  return out;
}

test('Nakdan v2 preserves acronyms, dotted abbreviations, apostrophes, and Torah citations', () => {
  const input = 'עיין ב״ב ע״ג ע״א, פ״א מהלכות שכנים ה״י, וכו\' או א.ב. ור\' משה.';
  const res = vocalizeTextLocal(input, { preserveAcronyms: true });
  assert.ok(res.text.includes('ב״ב'));
  assert.ok(res.text.includes('ע״ג'));
  assert.ok(res.text.includes('ע״א'));
  assert.ok(res.text.includes('פ״א'));
  assert.ok(res.text.includes('ה״י'));
  assert.ok(res.text.includes("וכו'"));
  assert.ok(res.text.includes('א.ב'));
  assert.ok(res.text.includes("ר'"));
  assert.ok(res.acronymsPreserved >= 6);
  assert.ok(res.clausesCount >= 2);
});

test('Nakdan v2 handles discourse clause splitting, construct smichut, and user exceptions', () => {
  const res = vocalizeTextLocal('שלום בית ואז בית המדרש תורני', {
    exceptions: { תורני: 'תּוֹרָנִי' },
    markShevaNa: true,
    shevaNaMode: 'ss06',
  });
  assert.ok(res.clausesCount >= 2);
  assert.ok(res.text.includes('תּוֹרָנִי'));
  assert.ok(res.text.includes('בֵּית'));

  const uni = vocalizeTextLocal('בראשית', {
    markShevaNa: true,
    shevaNaMode: 'unicode05c8',
  });
  assert.ok(uni.text.includes('\u05C8'));
});

test('Nakdan v2 detects closing ASCII quote without swallowing normal word', () => {
  const res = vocalizeTextLocal('אמר "שלום"', { preserveAcronyms: true });
  const shalom = res.tokens.find((t) => t.original === 'שלום');
  assert.ok(shalom, 'normal quoted word should stay separate from closing quote');
  assert.equal(shalom.isAcronym, false);
});

test('Font capability inspector parses SFNT tables and rejects WOFF/WOFF2', () => {
  assert.throws(() => inspectFontCapabilities(new Uint8Array([0x77, 0x4f, 0x46, 0x46, 0, 0, 0, 0, 0, 0, 0, 0])));
  assert.throws(() => inspectFontCapabilities(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0, 0, 0, 0, 0])));

  const ivriMock = buildMinimalFont({
    hasJalt: true,
    hasSs06: true,
    hasMark: true,
    hasMkmk: true,
    fsType: 0,
    codepoints: [0x05d0, 0x05d1, 0x05b0, 0x05c6, 0x05c7, 0x05c8, 0x05c9],
  });
  const caps = inspectFontCapabilities(ivriMock, 'IvriType-Serif.ttf');
  assert.equal(caps.format, 'TTF');
  assert.equal(caps.isEmbeddable, true);
  assert.equal(caps.hasJalt, true);
  assert.equal(caps.hasSs06, true);
  assert.equal(caps.hasMark, true);
  assert.equal(caps.hasMkmk, true);
  assert.equal(caps.hasQamatsQatan, true);
  assert.equal(caps.hasShevaNa, true);
  assert.equal(caps.hasDageshHazaq, true);
  assert.equal(caps.hasInvertedNun, true);
});

test('selectJaltLevel picks widest jalt alternate fitting slack', () => {
  assert.equal(selectJaltLevel(0, [2, 5, 9]), 0);
  assert.equal(selectJaltLevel(1.5, [2, 5, 9]), 0);
  assert.equal(selectJaltLevel(2.5, [2, 5, 9]), 1);
  assert.equal(selectJaltLevel(6.0, [2, 5, 9]), 2);
  assert.equal(selectJaltLevel(12.0, [2, 5, 9]), 3);
});

test('Nikud transfer planner enforces license gate and outputs valid JSON report', () => {
  const src = buildMinimalFont({
    hasMark: true,
    hasMkmk: true,
    hasSs06: true,
    codepoints: [0x05d0, 0x05b0, 0x05b8, 0x05c6, 0x05c7, 0x05c8, 0x05c9],
  });
  const dst = buildMinimalFont({
    fsType: 0x0002,
    codepoints: [0x05d0, 0x05d1],
  });

  assert.throws(() =>
    buildNikudTransferPlan(src, dst, { ...DEFAULT_TRANSFER_OPTIONS, licenseConfirmed: false })
  );

  const plan = buildNikudTransferPlan(
    src,
    dst,
    {
      ...DEFAULT_TRANSFER_OPTIONS,
      licenseConfirmed: true,
      includeDageshHazaq: true,
      shevaNaEncoding: 'unicode05c8',
      anchorOverrides: [{ baseChar: 'ב', markChar: '\u05B8', dx: 12, dy: -8 }],
    },
    'Source.ttf',
    'Target.ttf'
  );
  assert.ok(plan.codepointsToTransfer.includes(0x05c7));
  assert.ok(plan.codepointsToTransfer.includes(0x05c8));
  assert.ok(plan.codepointsToTransfer.includes(0x05c9));
  assert.ok(plan.codepointsToTransfer.includes(0x05c6));
  assert.ok(plan.warnings.some((w) => w.includes('fsType')));
  assert.ok(plan.overlaps.length > 0);
  const parsed = JSON.parse(serializeTransferReportJson(plan));
  assert.ok(Array.isArray(parsed.codepointsToTransferHex));
  assert.equal(parsed.appliedOverrides.length, 1);
});

test.after(() => {
  fs.rmSync(outDir, { recursive: true, force: true });
});


test('remapSpansForVocalizedText keeps bold/underline/font/ref spans anchored to exact base words', () => {
  const oldText = 'שלום עולם וברוך';
  const newText = 'שָׁלוֹם עוֹלָם וּבָרוּךְ';
  const spans = [
    { start: 0, end: 4, format: { fontWeight: 700 } }, // שלום
    { start: 5, end: 9, format: { underline: true, fontFamily: 'David Libre' } }, // עולם
    { start: 10, end: 15, format: { refId: 'r1' } }, // וברוך
  ];
  const mapped = remapSpansForVocalizedText(oldText, newText, spans);
  assert.equal(mapped.length, 3);
  assert.equal(newText.slice(mapped[0].start, mapped[0].end), 'שָׁלוֹם');
  assert.equal(mapped[0].format.fontWeight, 700);
  assert.equal(newText.slice(mapped[1].start, mapped[1].end), 'עוֹלָם');
  assert.equal(mapped[1].format.underline, true);
  assert.equal(mapped[1].format.fontFamily, 'David Libre');
  assert.equal(newText.slice(mapped[2].start, mapped[2].end), 'וּבָרוּךְ');
  assert.equal(mapped[2].format.refId, 'r1');
});

test('personal dictionary import/export supports TXT, TSV, and JSON roundtrips', () => {
  const dict = { תורני: 'תּוֹרָנִי', קיצור: '' };
  const txt = formatPersonalDictionaryText(dict);
  assert.deepEqual(parsePersonalDictionaryText(txt), dict);
  assert.deepEqual(parsePersonalDictionaryText('תורני\tתּוֹרָנִי\n# comment\nקיצור'), dict);
  assert.deepEqual(parsePersonalDictionaryText(JSON.stringify({ entries: dict })), dict);
  assert.deepEqual(parsePersonalDictionaryText(JSON.stringify([{ word: 'תורני', vocalized: 'תּוֹרָנִי' }])), { תורני: 'תּוֹרָנִי' });
});

test('Nakdan local handles qamatz katan folding and Aramaic/context disambiguation', () => {
  const withQq = vocalizeTextLocal('חכמה', { qamatsQatan: true });
  assert.ok(withQq.text.includes('\u05C7'), `Expected qamatz katan in ${withQq.text}`);
  const folded = vocalizeTextLocal('חכמה', { qamatsQatan: false });
  assert.ok(!folded.text.includes('\u05C7'), `Expected folded qamatz in ${folded.text}`);
  assert.ok(folded.text.includes('\u05B8'));

  const ctxNation = vocalizeTextLocal('עם ישראל', { qamatsQatan: true });
  assert.equal(ctxNation.tokens[0].vocalized, 'עַם');
  const ctxName = vocalizeTextLocal('שם שמים', { qamatsQatan: true });
  assert.equal(ctxName.tokens[0].vocalized, 'שֵׁם');
  const ctxPlace = vocalizeTextLocal('יושב שם', { qamatsQatan: true });
  assert.equal(ctxPlace.tokens[2].vocalized, 'שָׁם');
});
