import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM } from 'jsdom';
import { findTokCli } from './e2e/cli_helper.mjs';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/tok-ui/src');

async function load(...files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-book-tools-'));
  const outfile = path.join(dir, 'bundle.mjs');
  try {
    await esbuild.build({
      stdin: { contents: files.map((f) => `export * from './${f}';`).join('\n'), resolveDir: srcDir, loader: 'ts' },
      bundle: true, format: 'esm', platform: 'browser', outfile
    });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

let cli = null;
try {
  cli = findTokCli();
} catch {
  // The engine tests below are skipped without a built tok-cli.
}
function createTypesetWorker(cliPath) {
  const proc = spawn(cliPath, ['worker'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  const rl = readline.createInterface({ input: proc.stdout });
  let nextId = 1;
  let stderr = '';
  const pending = new Map();

  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const failAll = (err) => {
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  };

  proc.on('error', (err) => failAll(err));
  proc.on('exit', (code, signal) => {
    if (pending.size > 0) {
      failAll(new Error(`tok-cli worker exited unexpectedly (code=${code}, signal=${signal}): ${stderr}`));
    }
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let resp;
    try {
      resp = JSON.parse(trimmed);
    } catch (err) {
      failAll(new Error(`Invalid JSON from tok-cli worker: ${err.message}`));
      return;
    }
    const entry = pending.get(resp.id);
    if (!entry) return;
    pending.delete(resp.id);
    if (resp.ok) {
      entry.resolve(Array.isArray(resp.payload) ? resp.payload : resp.payload.pages);
    } else {
      entry.reject(new Error(resp.error || 'tok-cli worker error'));
    }
  });

  const typeset = (root) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      proc.stdin.write(
        `${JSON.stringify({ id, command: 'typeset', document_json: JSON.stringify(root), with_preflight: false })}\n`,
        (err) => {
          if (err && pending.has(id)) {
            pending.delete(id);
            reject(err);
          }
        }
      );
    });

  const close = () => {
    failAll(new Error('tok-cli worker closed'));
    rl.close();
    proc.stdin.end();
    proc.kill();
  };

  return { typeset, close };
}

const WORDS = 'מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן עד סוף האשמורה הראשונה דברי רבי אליעזר וחכמים אומרים עד חצות'.split(' ');
const sampleState = (paragraphs, words) => ({
  title: 'ספר לדוגמה',
  templateType: 'prose',
  flows: {
    gemara: Array.from({ length: paragraphs }, (_, p) => ({
      id: `p-${p}`,
      styleId: 'normal',
      text: Array.from({ length: words }, (_, i) => WORDS[(i * 7 + p * 3 + ((i * i) % 5)) % WORDS.length]).join(' ')
    })),
    rashi: [], tosafot: [], notes: []
  },
  settings: { pageWidthMm: 148, pageHeightMm: 210, marginTopMm: 20, marginBottomMm: 20, marginInsideMm: 18, marginOutsideMm: 16, columns: 1 }
});

describe('Layout optimizer', () => {
  let m;
  let root;
  before(async () => {
    m = await load('utils/layoutOptimizer', 'engine/documentBridge');
    root = m.documentStateToDocumentRoot(sampleState(3, 40));
  });

  test('scales body text and margins, and leaves headings and the source alone', () => {
    const heading = { ...root.sections[0].flows[0].paragraphs[0], id: '01HQ0000000000000000000001', style_patches: [{ alignment: 'Center', font_size_pt: 20 }] };
    const doc = structuredClone(root);
    doc.sections[0].flows[0].paragraphs[0] = heading;
    const snapshot = JSON.stringify(doc);
    const next = m.applyLayoutVariant(doc, { fontScale: 0.95, leadingScale: 1, marginDeltaMm: -1.5 });
    assert.equal(JSON.stringify(doc), snapshot);
    const size = (d) => d.paragraph_styles.find((s) => s.id === 'normal').font_size_pt;
    assert.ok(Math.abs(size(next) - size(doc) * 0.95) < 0.01);
    assert.equal(next.sections[0].flows[0].paragraphs[0].style_patches[0].font_size_pt, 20);
    assert.equal(next.metadata.document_settings.marginTopMm, 18.5);
  });

  test('refuses changes that hurt legibility', () => {
    assert.equal(m.applyLayoutVariant(root, { fontScale: 0.5, leadingScale: 1, marginDeltaMm: 0 }), null);
    assert.equal(m.applyLayoutVariant(root, { fontScale: 1, leadingScale: 1, marginDeltaMm: -9 }), null);
  });

  test('recommends only layouts better than the current one, each once', () => {
    const measure = (over) => ({ pages: 33, signatures: 3, blankPages: 15, measuredLines: 100, poorLines: 10, unevenness: 0.1, overset: 0, ...over });
    const variant = (fontScale) => ({ fontScale, leadingScale: 1, marginDeltaMm: 0 });
    const recs = m.recommend(measure(), [
      { variant: variant(0.97), measure: measure({ pages: 32, signatures: 2, unevenness: 0.12 }) },
      { variant: variant(1.01), measure: measure({ unevenness: 0.05 }) },
      { variant: variant(0.96), measure: measure({ pages: 31, signatures: 2, overset: 4 }) },
      { variant: variant(1.04), measure: measure({ pages: 50, signatures: 4, unevenness: 0.01 }) }
    ]);
    assert.deepEqual(recs.map((r) => [r.kind, r.variant.fontScale]), [['economical', 0.97], ['even', 1.01]]);
    assert.deepEqual(m.recommend(measure(), [{ variant: variant(1.02), measure: measure({ unevenness: 0.2 }) }]), []);
  });

  test('stops when cancelled', async () => {
    let calls = 0;
    const result = await m.optimizeLayout(root, { signatureSize: 16, typeset: async () => (calls++, []), isCancelled: () => calls >= 3 });
    assert.equal(result, null);
    assert.equal(calls, 3);
  });

  test('finds a real improvement with the engine, and it survives loading', { skip: !cli }, async () => {
    const worker = createTypesetWorker(cli);
    try {
      const doc = m.documentStateToDocumentRoot(sampleState(12, 40));
      const outcome = await m.optimizeLayout(doc, { signatureSize: 4, typeset: worker.typeset });
      assert.ok(outcome.tried > 20);
      assert.ok(outcome.recommendations.length > 0);
      const rec = outcome.recommendations[0];
      const reloaded = m.documentStateToDocumentRoot(m.documentRootToDocumentState(m.applyLayoutVariant(doc, rec.variant)));
      assert.deepEqual(m.measureLayout(await worker.typeset(reloaded), 4), rec.measure);
    } finally {
      worker.close();
    }
  });
});

describe('Proof notes', () => {
  const P1 = '01HQ0000000000000000000001';
  const note = (over) => ({ id: '01HQ00000000000000000000A1', paragraphId: P1, quote: 'שלום', text: 'לתקן', createdAt: 5, ...over });
  const file = (notes, over) => JSON.stringify({ format: 'typesetok-proof-notes', version: 1, documentId: 'D', reviewer: ' משה ', notes, ...over });
  let m;
  before(async () => {
    m = await load('utils/proofNotes', 'services/proofFile', 'engine/documentBridge');
  });

  test('reads only valid notes files', () => {
    assert.equal(m.parseProofNotes('{'), null);
    assert.equal(m.parseProofNotes('{"format":"other"}'), null);
    const parsed = m.parseProofNotes(file([note(), note({ id: 'x' }), note({ text: ' ' }), null]));
    assert.equal(parsed.reviewer, 'משה');
    assert.equal(parsed.notes.length, 1);
  });

  test('places a note on its words, once, and keeps its state', () => {
    const paragraphs = new Map([[P1, 'אמר שלום לכולם']]);
    const first = m.mergeProofNotes({}, m.parseProofNotes(file([note(), note({ id: '01HQ00000000000000000000A2', paragraphId: '01HQ0000000000000000000009' })])), paragraphs);
    assert.deepEqual([first.added, first.unplaced.length], [1, 1]);
    const [c] = first.comments[P1];
    assert.deepEqual([c.anchor_start, c.anchor_end, c.author, c.resolved], [4, 8, 'משה', false]);
    c.resolved = true;
    const again = m.mergeProofNotes(first.comments, m.parseProofNotes(file([note()])), paragraphs);
    assert.deepEqual([again.added, again.updated], [0, 0]);
    const revised = m.mergeProofNotes(first.comments, m.parseProofNotes(file([note({ text: 'למחוק' })])), paragraphs);
    assert.deepEqual([revised.updated, revised.comments[P1][0].text, revised.comments[P1][0].resolved], [1, 'למחוק', true]);
  });

  test('keeps the quoted words when the paragraph changed', () => {
    const c = m.toEditorComment(note(), 'משה', 'טקסט אחר');
    assert.equal(c.anchor_end, 8);
    assert.ok(c.text.includes('שלום') && c.text.includes('לתקן'));
  });

  test('comments survive the story editor and a save', () => {
    const root = m.documentStateToDocumentRoot(sampleState(1, 5));
    const id = root.sections[0].flows[0].paragraphs[0].id;
    const state = m.documentRootToDocumentState(root);
    state.editorComments = { [id]: [m.toEditorComment(note(), 'משה', 'x')] };
    const saved = m.documentStateToDocumentRoot(state);
    assert.equal(saved.sections[0].flows[0].paragraphs[0].comments.length, 1);
    const loaded = m.documentRootToDocumentState(saved);
    for (const p of loaded.flows.gemara) delete p.comments;
    assert.equal(m.documentStateToDocumentRoot(loaded).sections[0].flows[0].paragraphs[0].comments[0].text, state.editorComments[id][0].text);
  });

  test('the proof file is self-contained, safe and returns notes the app accepts', async () => {
    const line = (text) => ({ line_index: 0, paragraph_id: P1, baseline_y: 14, height: 14, width: 200, text, is_rtl: true, alignment: 'Justified', glyphs: [{ x: 10, width: 190, height: 11 }] });
    const html = m.buildProofFile({
      documentId: 'D', title: '</script><img src=x>', fontCss: '', lang: 'he', dir: 'rtl',
      labels: Object.fromEntries(m.PROOF_LABELS.map((k) => [k, k])),
      pages: [{ page_index: 0, dimensions: { x: 0, y: 0, width: 400, height: 600 }, frames: [{ rect: { x: 40, y: 50, width: 200, height: 400 }, lines: [line('<b>שלום</b> לכולם')] }] }]
    });
    assert.ok(!/(?:src|href)=["']?https?:/.test(html));
    let saved;
    const dom = new JSDOM(html, {
      runScripts: 'dangerously', url: 'http://localhost/',
      beforeParse(w) {
        w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
        w.HTMLDialogElement.prototype.close = function () { this.open = false; };
        w.Blob = class { constructor(parts) { saved = parts.join(''); } };
        w.URL.createObjectURL = () => '#';
        w.HTMLAnchorElement.prototype.click = () => {};
      }
    });
    const d = dom.window.document;
    assert.equal(d.querySelector('img'), null);
    const l = d.querySelector('[data-p]');
    assert.equal(l.textContent, '<b>שלום</b> לכולם');
    assert.ok(l.style.left.startsWith('50'));
    l.click();
    d.getElementById('text').value = 'הערה';
    d.getElementById('add').click();
    d.getElementById('save').click();
    assert.equal(saved, undefined);
    d.getElementById('name').value = 'משה';
    d.getElementById('save').click();
    const parsed = m.parseProofNotes(saved);
    assert.deepEqual([parsed.documentId, parsed.reviewer, parsed.notes[0].text, parsed.notes[0].paragraphId], ['D', 'משה', 'הערה', P1]);
    dom.window.close();
  });
});

describe('Book mesh', () => {
  let m;
  before(async () => { m = await load('utils/bookMesh'); });

  test('every face points outward and carries the cover on the right sides', () => {
    const quads = m.buildBookMesh(170, 240, 30);
    for (const q of quads) {
      const [a, b, c] = q.corners;
      const u = b.map((v, i) => v - a[i]);
      const v = c.map((x, i) => x - a[i]);
      const cross = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
      assert.ok(cross.reduce((s, x, i) => s + x * q.normal[i], 0) > 0, q.material);
    }
    const face = (material) => quads.find((q) => q.material === material);
    assert.deepEqual([face('front').normal, face('spine').normal, face('back').normal], [[0, 0, 1], [1, 0, 0], [0, 0, -1]]);
    assert.equal(face('spine').corners[0][2] - face('spine').corners[1][2], 30);
  });

  test('the whole book stays inside the view from any angle', () => {
    const radius = Math.hypot(170, 240, 30) / 2;
    for (const aspect of [0.6, 1, 1.8]) {
      for (let yaw = 0; yaw < 6.3; yaw += 0.7) {
        const mvp = m.bookMatrix(yaw, 0.5, radius, aspect);
        for (const [x, y, z] of m.buildBookMesh(170, 240, 30).filter((q) => q.material !== 'shadow').flatMap((q) => q.corners)) {
          const out = [0, 1, 2, 3].map((r) => mvp[r] * x + mvp[4 + r] * y + mvp[8 + r] * z + mvp[12 + r]);
          assert.ok(out.slice(0, 3).every((v) => Math.abs(v) <= out[3] * 1.001));
        }
      }
    }
  });
});

describe('Vocalization with the bundled model', () => {
  let m;
  let runModel;
  before(async () => {
    m = await load('utils/nikudMarks', 'engine/nakdimon/model');
    const rootDir = path.resolve(srcDir, '../../..');
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = fs.readFileSync(path.join(rootDir, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'));
    const session = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(path.join(rootDir, 'assets/nakdimon/Nakdimon.onnx'))));
    runModel = async (ids, rows, width) => {
      const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('int32', ids, [rows, width]) });
      return session.outputNames.map((name) => result[name].data);
    };
  });
  const point = async (text) => {
    const [pointing] = await m.pointTexts([text], runModel);
    let i = 0;
    return text.replace(/[א-ת]/g, (letter) => letter + pointing.marks[i++]);
  };
  const tokens = (text) => text.split(/( )/).map((w) => ({ original: w, vocalized: w, isHebrewWord: /[א-ת]/.test(w), isAmbiguous: false, candidates: [], isAcronym: /[״"]/.test(w) }));
  const options = { onlyUnvocalized: true, qamatsQatan: true, exceptions: {}, reason: 'ok', unsureReason: 'unsure' };

  // Expected values: spec/golden/predict_v2.json of the Nakdimon repository.
  test('gives the same result as the original Nakdimon runtime', async () => {
    assert.equal(await point('שלום עולם'), 'שְׁלוֹם עוֹלָם'.normalize('NFC'));
    assert.equal(await point('כל אדם יכול ללמוד משהו חדש.'), 'כָל אָדָם יָכוֹל לִלְמוֹד מַשֶּׁהוּ חָדָשׁ.'.normalize('NFC'));
    const long = await point('שפה, מחשבים ומחקר. '.repeat(24));
    assert.equal(long, ('שְׁפָה, מַחְשְׁבִים וּמֶחְקָר. ' + 'שָׂפָה, מַחְשְׁבִים וּמֶחְקָר. '.repeat(23)).normalize('NFC'));
  });

  test('a paragraph gets the same points alone and in a batch, with or without existing points', async () => {
    const texts = ['', 'מאימתי קורין את שמע בערבית', '123 abc', 'אמר רבי יוחנן'];
    const together = await m.pointTexts(texts, runModel);
    assert.deepEqual(together.map((p) => p.marks.length), [0, 22, 0, 11]);
    const [alone] = await m.pointTexts([texts[3]], runModel);
    assert.deepEqual(together[3].marks, alone.marks);
    const [pointed] = await m.pointTexts(['אָמַר רַבִּי יוֹחָנָן'], runModel);
    assert.deepEqual(pointed.marks, alone.marks);
  });

  test('keeps letters, acronyms, exceptions and the author\'s own points', () => {
    const text = 'אָמר משה, רש״י חכמה דבר';
    const count = text.match(/[א-ת]/g).length;
    const pointing = { marks: Array(count).fill('\u05C7'), confidence: Array(count).fill(1) };
    pointing.confidence[count - 1] = 0.3;
    const list = tokens(text);
    assert.deepEqual(m.applyPointing(list, pointing, { ...options, qamatsQatan: false, exceptions: { חכמה: '' } }), { words: 2, unsure: 1 });
    assert.equal(list.map((x) => x.vocalized).join(''), 'אָמר מָשָהָ, רש״י חכמה דָבָרָ');
    assert.deepEqual(list.filter((x) => x.isAmbiguous).map((x) => x.reason), ['unsure']);
    assert.throws(() => m.applyPointing(tokens('אב'), { marks: [''], confidence: [1] }, options));
  });

  test('formatting offsets follow the letters', () => {
    const move = m.nikudOffsetMapper('אמר משה', 'אָמַר מֹשֶׁה');
    assert.equal('אָמַר מֹשֶׁה'.slice(move(4), move(7)), 'מֹשֶׁה');
    assert.equal('אָמַר מֹשֶׁה'.slice(move(0), move(3)), 'אָמַר');
    assert.equal(m.nikudOffsetMapper('אמר', 'אמרו'), null);
  });
});
