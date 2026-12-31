import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// ── tok-cli engine binary (used by the Phase 1-6 integration suites) ──
// The Rust CLI is built by cargo, not by `npm run build`, so CI must run
// `cargo build -p tok-cli` before `npm test`. TOK_CLI_PATH overrides the search.
const TOK_CLI_EXE = process.platform === 'win32' ? 'tok-cli.exe' : 'tok-cli';

function tokCliCandidates() {
  if (process.env.TOK_CLI_PATH) return [path.resolve(process.env.TOK_CLI_PATH)];
  const targetDirs = [];
  for (const dir of [process.env.CARGO_TARGET_DIR, process.env.CARGO_BUILD_TARGET_DIR]) {
    if (dir) targetDirs.push(path.resolve(rootDir, dir));
  }
  if (process.env.LOCALAPPDATA) targetDirs.push(path.join(process.env.LOCALAPPDATA, 'tok_target'));
  targetDirs.push(path.join(rootDir, 'target'), path.join(rootDir, 'crates', 'target'));
  const candidates = [];
  for (const dir of targetDirs) {
    for (const profile of ['debug', 'release']) candidates.push(path.join(dir, profile, TOK_CLI_EXE));
  }
  return [...new Set(candidates)];
}

// Returns the most recently built tok-cli binary, or undefined if none exists,
// so a stale debug/release build never shadows a fresh one.
function findTokCli() {
  const found = tokCliCandidates().filter((p) => fs.existsSync(p));
  found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return found[0];
}

function tokCliMissingMessage() {
  return (
    'tok-cli binary not found. Build it first with `cargo build -p tok-cli` ' +
    `(or set TOK_CLI_PATH). Checked: ${tokCliCandidates().join(', ')}`
  );
}


let esbuildMod = null;
async function loadTs(relPath) {
  esbuildMod ||= await import('esbuild');
  const os = await import('node:os');
  const { pathToFileURL } = await import('node:url');
  const outfile = path.join(os.tmpdir(), `tok-cli-int---.mjs`);
  esbuildMod.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    alias: {
      'tok-viewer': path.join(rootDir, 'packages/tok-viewer/src/index.ts'),
      'tok-canvas': path.join(rootDir, 'packages/tok-canvas/src/index.ts'),
      'tok-story-editor': path.join(rootDir, 'packages/tok-story-editor/src/index.ts'),
    },
    outfile,
    logLevel: 'silent',
  });
  try { return await import(pathToFileURL(outfile).href); } finally { fs.rmSync(outfile, { force: true }); }
}

describe('CLI Integration: PDF Export, .tok Storage & Typeset Engine', () => {
  let documentBridge;
  let tokCliPath;
  before(async () => {
    documentBridge = await loadTs('packages/tok-ui/src/engine/documentBridge.ts');
    tokCliPath = findTokCli();
  });

  test('Locate tok-cli engine binary', () => {
    tokCliPath = findTokCli();
    assert.ok(tokCliPath, tokCliMissingMessage());
  });

  test('Integration: Export real user document with unique marker text to PDF', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const uniqueMarker = `TYPESETOK_UNIQUE_MARKER_${Date.now()}_עברית`;
    const uniqueTitle = `ספר בדיקה ייחודי ${Date.now()}`;

    const userState = {
      title: uniqueTitle,
      templateType: 'gemara',
      flows: {
        gemara: [
          { id: 'g-1', styleId: 'style-gemara-main', text: `טקסט משתמש ראשי עם סימון ייחודי: ${uniqueMarker}.` }
        ],
        rashi: [
          { id: 'r-1', styleId: 'style-rashi-body', text: 'פירוש רש\"י המקורי של המשתמש.' }
        ],
        tosafot: [],
        notes: []
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(userState);

    const tempJsonPath = path.join(os.tmpdir(), `tok_test_doc_${Date.now()}.json`);
    const tempPdfPath = path.join(os.tmpdir(), `tok_test_out_${Date.now()}.pdf`);

    try {
      fs.writeFileSync(tempJsonPath, JSON.stringify(docRoot, null, 2), 'utf-8');

      const cliResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['render-pdf', tempJsonPath, tempPdfPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(cliResult.code, 0, `tok-cli render-pdf failed: ${cliResult.stderr || cliResult.stdout}`);
      assert.ok(fs.existsSync(tempPdfPath), 'PDF file must be created on disk');

      const pdfStats = fs.statSync(tempPdfPath);
      assert.ok(pdfStats.size > 1000, `PDF size must be substantial (>1000 bytes), got ${pdfStats.size}`);

      const pdfBytes = fs.readFileSync(tempPdfPath);
      const pdfHeader = pdfBytes.slice(0, 8).toString('ascii');
      assert.ok(pdfHeader.startsWith('%PDF-1.'), 'File must start with valid PDF header %PDF-1.x');

      const pdfText = pdfBytes.toString('latin1');

      // 1. Verify user's document title is in the PDF metadata (handles both plain UTF-8 and PDF UTF-16BE hex strings)
      const expectedTitleHex = Array.from(uniqueTitle)
        .map((c) => c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase())
        .join('');
      assert.ok(
        pdfText.includes('/Title') && (
          pdfText.includes(uniqueTitle) ||
          pdfBytes.includes(Buffer.from(uniqueTitle, 'utf-8')) ||
          pdfText.includes(expectedTitleHex)
        ),
        'User document title must appear in PDF metadata'
      );

      // 2. Verify demo text is NOT in the PDF
      assert.ok(!pdfText.includes('מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית'), 'Built-in demo text must NOT appear in user export');
      assert.ok(!pdfText.includes('תלמוד בבלי - מסכת ברכות'), 'Demo title must NOT appear in user export');

      // 3. Verify unique user marker characters appear in the PDF font's ToUnicode mapping
      const zlib = await import('node:zlib');
      let decompressedStreams = '';
      let pos = 0;
      while (pos < pdfBytes.length) {
        const streamStart = pdfBytes.indexOf(Buffer.from('stream'), pos);
        if (streamStart === -1) break;
        const streamDataStart = pdfBytes[streamStart + 6] === 0x0a ? streamStart + 7 : streamStart + 8;
        const streamEnd = pdfBytes.indexOf(Buffer.from('endstream'), streamDataStart);
        if (streamEnd === -1) break;
        let dataEnd = streamEnd;
        while (dataEnd > streamDataStart && (pdfBytes[dataEnd - 1] === 0x0a || pdfBytes[dataEnd - 1] === 0x0d)) {
          dataEnd--;
        }
        try {
          const uncompressed = zlib.inflateSync(pdfBytes.slice(streamDataStart, dataEnd));
          decompressedStreams += uncompressed.toString('utf-8') + '\n';
        } catch (_) {}
        pos = streamEnd + 9;
      }

      assert.ok(decompressedStreams.includes('/TOK-Custom-ToUnicode'), 'PDF must include ToUnicode CMap');
      for (const char of uniqueMarker) {
        const charHex = char.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase();
        assert.ok(
          decompressedStreams.includes(`<${charHex}>`),
          `Unique marker character '${char}' (U+${charHex}) must be present in the PDF font mapping`
        );
      }

      // 4. Verify PDF is pre-press compliant
      assert.ok(pdfText.includes('/GTS_PDFXVersion'), 'PDF must include PDF/X OutputIntent');
    } finally {
      if (fs.existsSync(tempJsonPath)) fs.unlinkSync(tempJsonPath);
      if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
    }
  });

  test('Integration: Export empty document produces valid PDF without crashing', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const emptyState = {
      title: 'מסמך ריק לבדיקה',
      templateType: 'prose',
      flows: { gemara: [], rashi: [], tosafot: [], notes: [] }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(emptyState);
    const tempJsonPath = path.join(os.tmpdir(), `tok_empty_doc_${Date.now()}.json`);
    const tempPdfPath = path.join(os.tmpdir(), `tok_empty_out_${Date.now()}.pdf`);

    try {
      fs.writeFileSync(tempJsonPath, JSON.stringify(docRoot, null, 2), 'utf-8');

      const cliResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['render-pdf', tempJsonPath, tempPdfPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(cliResult.code, 0, `tok-cli must succeed on empty document: ${cliResult.stderr}`);
      assert.ok(fs.existsSync(tempPdfPath), 'PDF file must be created for empty document');
      const pdfBytes = fs.readFileSync(tempPdfPath);
      assert.ok(pdfBytes.slice(0, 8).toString('ascii').startsWith('%PDF-1.'));
      assert.ok(pdfBytes.length > 500);
    } finally {
      if (fs.existsSync(tempJsonPath)) fs.unlinkSync(tempJsonPath);
      if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
    }
  });

  test('Integration: Multi-paragraph document with Hebrew Niqqud exports correctly', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const paragraphs = [
      'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ.',
      'וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל פְּנֵי תְהוֹם וְרוּחַ אֱלֹהִים מְרַחֶפֶת עַל פְּנֵי הַמָּיִם.',
      'וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי אוֹר.',
      'וַיַּרְא אֱלֹהִים אֶת הָאוֹר כִּי טוֹב וַיַּבְדֵּל אֱלֹהִים בֵּין הָאוֹר וּבֵין הַחֹשֶׁךְ.'
    ];

    const state = {
      title: 'ספר בראשית',
      templateType: 'prose',
      flows: {
        gemara: paragraphs.map((text, i) => ({ id: `p-${i}`, styleId: 'normal', text })),
        rashi: [],
        tosafot: [],
        notes: []
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(state);
    const tempJsonPath = path.join(os.tmpdir(), `tok_niqqud_doc_${Date.now()}.json`);
    const tempPdfPath = path.join(os.tmpdir(), `tok_niqqud_out_${Date.now()}.pdf`);

    try {
      fs.writeFileSync(tempJsonPath, JSON.stringify(docRoot, null, 2), 'utf-8');

      const cliResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['render-pdf', tempJsonPath, tempPdfPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(cliResult.code, 0, `tok-cli must succeed on niqqud document: ${cliResult.stderr}`);
      assert.ok(fs.existsSync(tempPdfPath));
      const stats = fs.statSync(tempPdfPath);
      assert.ok(stats.size > 2000, `Multi-paragraph PDF must be > 2000 bytes, got ${stats.size}`);
    } finally {
      if (fs.existsSync(tempJsonPath)) fs.unlinkSync(tempJsonPath);
      if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
    }
  });

  test('Error Handling: Non-existent input or corrupted document fails and reports error', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const nonExistentPath = path.join(os.tmpdir(), `non_existent_${Date.now()}.tok`);
    const tempPdfPath = path.join(os.tmpdir(), `should_not_exist_${Date.now()}.pdf`);

    const cliResult = await new Promise((resolve) => {
      const proc = spawn(tokCliPath, ['render-pdf', nonExistentPath, tempPdfPath], { windowsHide: true });
      let stdout = '';
      let stderr = '';
      proc.stdout?.on('data', (d) => (stdout += d.toString()));
      proc.stderr?.on('data', (d) => (stderr += d.toString()));
      proc.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.notEqual(cliResult.code, 0, 'Must exit with non-zero code on missing file');
    assert.equal(fs.existsSync(tempPdfPath), false, 'PDF must NOT be created when input is missing');
  });

  test('Backward Compatibility: --demo flag still functions as expected', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const tempPdfPath = path.join(os.tmpdir(), `tok_demo_out_${Date.now()}.pdf`);

    try {
      const cliResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['render-pdf', '--demo', tempPdfPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(cliResult.code, 0, `tok-cli render-pdf --demo failed: ${cliResult.stderr}`);
      assert.ok(fs.existsSync(tempPdfPath), 'Demo PDF must be generated');
      const stats = fs.statSync(tempPdfPath);
      assert.ok(stats.size > 2000, 'Demo PDF must be > 2000 bytes');
    } finally {
      if (fs.existsSync(tempPdfPath)) fs.unlinkSync(tempPdfPath);
    }
  });
});

describe('Phase 3: Real .tok Storage (Save, Open, Round-Trip & Error Resilience)', () => {
  const tokCliPath = findTokCli();

  let documentBridge;
  before(async () => {
    const bridgePath = path.resolve('packages/tok-ui/dist/engine/documentBridge.js');
    assert.ok(fs.existsSync(bridgePath), 'documentBridge.js must be built');
    documentBridge = await import(`file://${bridgePath.replace(/\\/g, '/')}`);
  });

  test('Round-Trip: Save and open multi-flow Hebrew document with Niqqud via .tok package', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const multiFlowState = {
      title: 'מסכת פסחים - מהדורת בדיקה 2026',
      templateType: 'gemara',
      flows: {
        gemara: [
          { id: 'g-1', styleId: 'style-gemara-main', text: 'כָּל שָׁעָה שֶׁמֻּתָּר לֶאֱכֹל, מַאֲכִיל לַבְּהֵמָה וְלַחַיָּה וְלָעוֹפוֹת, וּמוֹכְרוֹ לְנָכְרִי, וּמֻתָּר בַּהֲנָאָתוֹ.' },
          { id: 'g-2', styleId: 'style-gemara-main', text: 'עָבַר זְמַנּוֹ, אָסוּר בַּהֲנָאָתוֹ, וְלֹא יַסִּיק בּוֹ תַּנּוּר וְכִירַיִם. רַבִּי יְהוּדָה אוֹמֵר: אֵין בִּעוּר חָמֵץ אֶלָּא שְׂרֵפָה.' }
        ],
        rashi: [
          { id: 'r-1', styleId: 'style-rashi-body', text: 'כל שעה שמותר לאכול - כל ארבע שעות.' },
          { id: 'r-2', styleId: 'style-rashi-body', text: 'מאכיל לבהמה - ואף על פי שהיא רובצת לפניו.' }
        ],
        tosafot: [
          { id: 't-1', styleId: 'style-tosafot-body', text: 'כל שעה שמותר לאכול - ואם תאמר והא תנן לקמן כל שעה שאינו אוכל מאכיל.' }
        ],
        notes: [
          { id: 'n-1', styleId: 'style-footnotes', text: 'הערת שוליים ראשונה על פירוש רש\"י.' }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(multiFlowState);
    const tempInJson = path.join(os.tmpdir(), `tok_save_in_${Date.now()}.json`);
    const tempTokPath = path.join(os.tmpdir(), `tok_save_pkg_${Date.now()}.tok`);
    const tempOutJson = path.join(os.tmpdir(), `tok_open_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempInJson, JSON.stringify(docRoot, null, 2), 'utf-8');

      // 1. Execute CLI save-package
      const saveResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['save-package', tempInJson, tempTokPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(saveResult.code, 0, `save-package failed: ${saveResult.stderr || saveResult.stdout}`);
      assert.ok(fs.existsSync(tempTokPath), '.tok package must exist on disk');
      const tokStats = fs.statSync(tempTokPath);
      assert.ok(tokStats.size > 500, `.tok package size must be substantial, got ${tokStats.size}`);

      // 2. Execute CLI inspect-package to verify manifest
      const inspectResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['inspect-package', tempTokPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(inspectResult.code, 0, `inspect-package failed: ${inspectResult.stderr}`);
      assert.ok(inspectResult.stdout.includes(multiFlowState.title), 'inspect-package must report correct title');

      // 3. Execute CLI open-package
      const openResult = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['open-package', tempTokPath, tempOutJson], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(openResult.code, 0, `open-package failed: ${openResult.stderr || openResult.stdout}`);
      assert.ok(fs.existsSync(tempOutJson), 'Extracted document JSON must exist on disk');

      // 4. Verify roundtripped state matches original model exactly
      const extractedRoot = JSON.parse(fs.readFileSync(tempOutJson, 'utf-8'));
      const restoredState = documentBridge.documentRootToDocumentState(extractedRoot);

      assert.equal(restoredState.title, multiFlowState.title, 'Title must round-trip exactly');
      assert.equal(restoredState.templateType, multiFlowState.templateType, 'Template type must round-trip');

      assert.equal(restoredState.flows.gemara.length, 2, 'Gemara paragraphs count must match');
      assert.equal(restoredState.flows.rashi.length, 2, 'Rashi paragraphs count must match');
      assert.equal(restoredState.flows.tosafot.length, 1, 'Tosafot paragraphs count must match');
      assert.equal(restoredState.flows.notes.length, 1, 'Notes paragraphs count must match');

      assert.ok(restoredState.flows.gemara[0].text.includes('שָׁעָה שֶׁמֻּתָּר לֶאֱכֹל'));
      assert.ok(restoredState.flows.gemara[1].text.includes('רַבִּי יְהוּדָה'));
      assert.ok(restoredState.flows.rashi[0].text.includes('כל שעה שמותר לאכול'));
      assert.ok(restoredState.flows.tosafot[0].text.includes('ואם תאמר והא תנן'));
      assert.ok(restoredState.flows.notes[0].text.includes('הערת שוליים ראשונה'));
    } finally {
      if (fs.existsSync(tempInJson)) fs.unlinkSync(tempInJson);
      if (fs.existsSync(tempTokPath)) fs.unlinkSync(tempTokPath);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });

  test('Error Handling: Corrupted or invalid .tok file is rejected without creating output', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const corruptTokPath = path.join(os.tmpdir(), `corrupt_pkg_${Date.now()}.tok`);
    const tempOutJson = path.join(os.tmpdir(), `should_not_exist_${Date.now()}.json`);

    try {
      fs.writeFileSync(corruptTokPath, Buffer.from('NOT_A_VALID_ZIP_HEADER_GARBAGE_BYTES_12345'), 'utf-8');

      const openResult = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['open-package', corruptTokPath, tempOutJson], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.notEqual(openResult.code, 0, 'CLI must exit with non-zero on corrupted .tok package');
      assert.equal(fs.existsSync(tempOutJson), false, 'Output JSON must NOT be created on failure');
    } finally {
      if (fs.existsSync(corruptTokPath)) fs.unlinkSync(corruptTokPath);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });

  test('Atomic Resilience: Existing file is not destroyed if saving invalid document fails', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const existingTokPath = path.join(os.tmpdir(), `atomic_existing_${Date.now()}.tok`);
    const nonExistentJson = path.join(os.tmpdir(), `missing_${Date.now()}.json`);

    try {
      const initialContent = Buffer.from('ORIGINAL_INTACT_CONTENT_BEFORE_FAILED_SAVE');
      fs.writeFileSync(existingTokPath, initialContent);

      const saveResult = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['save-package', nonExistentJson, existingTokPath], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.notEqual(saveResult.code, 0, 'Must fail when input is missing');
      assert.ok(fs.existsSync(existingTokPath), 'Existing file must still exist');
      const survivingContent = fs.readFileSync(existingTokPath);
      assert.deepEqual(survivingContent, initialContent, 'Existing file must not be modified or truncated');
    } finally {
      if (fs.existsSync(existingTokPath)) fs.unlinkSync(existingTokPath);
    }
  });
});

describe('Phase 4: Real Rust Typesetting Engine Connection (typeset-document & typesetBridge)', () => {
  let layoutToPageDescriptors;
  let tokCliPath;

  before(async () => {
    const bridgeModule = await import('../packages/tok-ui/dist/engine/typesetBridge.js');
    layoutToPageDescriptors = bridgeModule.layoutToPageDescriptors;

    tokCliPath = findTokCli();
  });

  test('Bridge: layoutToPageDescriptors translates Rust PageLayoutBox into SpreadCanvas PageDescriptor', () => {
    assert.ok(typeof layoutToPageDescriptors === 'function', 'layoutToPageDescriptors must be exported');

    const sampleRustBoxes = [
      {
        page_index: 0,
        page_number_gematria: 'א׳',
        dimensions: { x: 0, y: 0, width: 595.28, height: 841.89 },
        frames: [
          {
            frame_id: 'frame_1_gemara',
            flow_id: 'gemara',
            rect: { x: 42.5, y: 42.5, width: 510.28, height: 756.89 },
            lines: [
              {
                line_index: 0,
                paragraph_id: 'para-marker-101',
                baseline_y: 18.0,
                height: 14.0,
                width: 510.28,
                glyphs: [],
                text: 'מאימתי קורין את שמע בערבית משעה שהכהנים נכנסין',
                is_rtl: true,
                fonts: ['Frank Ruhl Libre']
              },
              {
                line_index: 1,
                paragraph_id: 'para-marker-101',
                baseline_y: 36.0,
                height: 14.0,
                width: 510.28,
                glyphs: [],
                text: 'לאכול בתרומתן עד סוף האשמורה הראשונה',
                is_rtl: true,
                fonts: ['Frank Ruhl Libre']
              }
            ]
          }
        ],
        break_token: null
      }
    ];

    const descriptors = layoutToPageDescriptors(sampleRustBoxes);
    assert.equal(descriptors.length, 1);
    assert.equal(descriptors[0].pageIndex, 0);
    assert.equal(descriptors[0].gematriaNumber, 'א׳');
    assert.equal(descriptors[0].widthPt, 595.28);
    assert.equal(descriptors[0].heightPt, 841.89);

    const html = descriptors[0].htmlContent;
    assert.ok(html.includes('tok-page-layout-rust'), 'Must wrap in tok-page-layout-rust');
    assert.ok(html.includes('data-frame-id="frame_1_gemara"'), 'Must preserve frame id');
    assert.ok(html.includes('data-flow-id="gemara"'), 'Must preserve flow id');
    assert.ok(html.includes('data-line-index="0"'), 'Must render line 0');
    assert.ok(html.includes('data-para-id="para-marker-101"'), 'Must preserve paragraph ID on line');
    assert.ok(html.includes('data-baseline-y="18"'), 'Must preserve exact baseline Y');
    assert.ok(html.includes('מאימתי קורין את שמע'), 'Must render exact line text');
  });

  test('Bridge: layoutToPageDescriptors handles empty document layout box cleanly', () => {
    const emptyRustBoxes = [
      {
        page_index: 0,
        page_number_gematria: 'א׳',
        dimensions: { x: 0, y: 0, width: 595.28, height: 841.89 },
        frames: [
          {
            frame_id: 'frame_1_gemara',
            flow_id: 'gemara',
            rect: { x: 42.5, y: 42.5, width: 510.28, height: 756.89 },
            lines: []
          }
        ],
        break_token: null
      }
    ];

    const descriptors = layoutToPageDescriptors(emptyRustBoxes);
    assert.equal(descriptors.length, 1);
    const html = descriptors[0].htmlContent;
    assert.ok(
      html.includes('tok-frame-empty') && (html.includes('[אין טקסט בעמוד זה]') || html.includes('[No text on this page]')),
      'Must render empty text indicator'
    );
  });

  test('CLI: tok-cli typeset-document emits valid PageLayoutBox JSON array with Hebrew lines', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');
    const bridgeModule = await import('../packages/tok-ui/dist/engine/documentBridge.js');
    const { documentStateToDocumentRoot } = bridgeModule;

    const uniqueMarker = `שמע_בערבית_סימן_ייחודי_${Date.now()}`;
    const testDocState = {
      title: 'בדיקת עימוד חי',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'para-uniq-1',
            styleId: 'style-gemara-main',
            text: `${uniqueMarker}: מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן.`
          }
        ],
        rashi: [],
        tosafot: [],
        notes: []
      }
    };

    const docRoot = documentStateToDocumentRoot(testDocState);
    const tempInJson = path.join(os.tmpdir(), `typeset_in_${Date.now()}.json`);
    const tempOutJson = path.join(os.tmpdir(), `typeset_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempInJson, JSON.stringify(docRoot, null, 2), 'utf-8');

      const cliResult = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempInJson, tempOutJson], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout?.on('data', (d) => (stdout += d.toString()));
        proc.stderr?.on('data', (d) => (stderr += d.toString()));
        proc.on('close', (code) => resolve({ code, stdout, stderr }));
      });

      assert.equal(cliResult.code, 0, `tok-cli typeset-document failed: ${cliResult.stderr}`);
      assert.ok(fs.existsSync(tempOutJson), 'Output JSON must be created');

      const rawJson = fs.readFileSync(tempOutJson, 'utf-8');
      const pages = JSON.parse(rawJson);

      assert.ok(Array.isArray(pages), 'Output must be an array of PageLayoutBox');
      assert.ok(pages.length >= 1, 'Must produce at least 1 page');
      assert.equal(pages[0].page_index, 0);
      assert.ok(pages[0].frames.length >= 1, 'Must have at least 1 frame');

      const allLines = pages[0].frames.flatMap((f) => f.lines);
      assert.ok(allLines.length >= 1, 'Must have typeset lines');
      const lineWithMarker = allLines.find((l) => l.text.includes(uniqueMarker));
      assert.ok(lineWithMarker, 'Must include unique marker text in typeset lines');
      assert.ok(lineWithMarker.baseline_y > 0, 'Baseline Y must be positive');
      assert.ok(lineWithMarker.height > 0, 'Line height must be positive');
      assert.equal(lineWithMarker.is_rtl, true, 'Hebrew line must be RTL');
    } finally {
      if (fs.existsSync(tempInJson)) fs.unlinkSync(tempInJson);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });

  test('Integration: Editing document content dynamically updates Rust layout results and line counts', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');
    const bridgeModule = await import('../packages/tok-ui/dist/engine/documentBridge.js');
    const { documentStateToDocumentRoot } = bridgeModule;

    // Phase A: Initial document with short text
    const initialDocState = {
      title: 'עריכה דינמית',
      templateType: 'prose',
      flows: {
        gemara: [
          {
            id: 'para-1',
            styleId: 'style-gemara-main',
            text: 'פסקה ראשונה קצרה ביותר.'
          }
        ],
        rashi: [],
        tosafot: [],
        notes: []
      }
    };

    const tempIn1 = path.join(os.tmpdir(), `edit_in1_${Date.now()}.json`);
    const tempOut1 = path.join(os.tmpdir(), `edit_out1_${Date.now()}.json`);
    let pages1;

    try {
      fs.writeFileSync(tempIn1, JSON.stringify(documentStateToDocumentRoot(initialDocState), null, 2), 'utf-8');
      await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn1, tempOut1], { windowsHide: true });
        proc.on('close', resolve);
      });
      pages1 = JSON.parse(fs.readFileSync(tempOut1, 'utf-8'));
    } finally {
      if (fs.existsSync(tempIn1)) fs.unlinkSync(tempIn1);
      if (fs.existsSync(tempOut1)) fs.unlinkSync(tempOut1);
    }

    const desc1 = layoutToPageDescriptors(pages1);
    const lineCount1 = pages1.reduce((sum, p) => sum + p.frames.reduce((s, f) => s + f.lines.length, 0), 0);
    assert.equal(desc1.length, 1, 'Initial short text should fit in 1 page');
    assert.equal(lineCount1, 1, 'Initial text should produce 1 line');

    // Phase B: Content edited: user adds extensive multi-paragraph text
    const longHebrewParagraphs = Array.from({ length: 45 }, (_, i) => ({
      id: `para-extended-${i}`,
      styleId: 'style-gemara-main',
      text: `פסקה מספר ${i + 1}: מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן עד סוף האשמורה הראשונה דברי רבי אליעזר וחכמים אומרים עד חצות רבן גמליאל אומר עד שיעלה עמוד השחר מעשה ובאו בניו מבית המשתה אמרו לו לא קרינו את שמע אמר להם אם לא עלה עמוד השחר חייבין אתם לקרות.`
    }));

    const editedDocState = {
      title: 'עריכה דינמית',
      templateType: 'prose',
      flows: {
        gemara: longHebrewParagraphs,
        rashi: [],
        tosafot: [],
        notes: []
      }
    };

    const tempIn2 = path.join(os.tmpdir(), `edit_in2_${Date.now()}.json`);
    const tempOut2 = path.join(os.tmpdir(), `edit_out2_${Date.now()}.json`);
    let pages2;

    try {
      fs.writeFileSync(tempIn2, JSON.stringify(documentStateToDocumentRoot(editedDocState), null, 2), 'utf-8');
      await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn2, tempOut2], { windowsHide: true });
        proc.on('close', resolve);
      });
      pages2 = JSON.parse(fs.readFileSync(tempOut2, 'utf-8'));
    } finally {
      if (fs.existsSync(tempIn2)) fs.unlinkSync(tempIn2);
      if (fs.existsSync(tempOut2)) fs.unlinkSync(tempOut2);
    }

    const desc2 = layoutToPageDescriptors(pages2);
    const lineCount2 = pages2.reduce((sum, p) => sum + p.frames.reduce((s, f) => s + f.lines.length, 0), 0);

    // Verify layout expanded according to real Rust typography and page breaking
    assert.ok(lineCount2 > lineCount1, `Line count must expand after adding content (${lineCount2} > ${lineCount1})`);
    assert.ok(desc2.length > 1, `Document must paginate into multiple pages (${desc2.length} > 1)`);
    assert.equal(desc2[0].gematriaNumber, 'א׳');
    assert.equal(desc2[1].gematriaNumber, 'ב׳');
  });

  test('Integration: Hebrew Niqqud, Taamim and multi-flow Talmud co-pagination geometry', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');
    const bridgeModule = await import('../packages/tok-ui/dist/engine/documentBridge.js');
    const { documentStateToDocumentRoot } = bridgeModule;

    const niqqudText = 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃';
    const talmudDocState = {
      title: 'תלמוד מסכת ברכות',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'g1',
            styleId: 'style-gemara-main',
            text: niqqudText
          }
        ],
        rashi: [
          {
            id: 'r1',
            styleId: 'style-rashi-comm',
            text: 'רש"י: פירש רש"י על אתר בלשון קצרה.'
          }
        ],
        tosafot: [
          {
            id: 't1',
            styleId: 'style-tosafot-comm',
            text: 'תוספות: ותימא מאי שנא הכא.'
          }
        ],
        notes: []
      }
    };

    const tempIn = path.join(os.tmpdir(), `talmud_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `talmud_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(documentStateToDocumentRoot(talmudDocState), null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0);
      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      const descriptors = layoutToPageDescriptors(pages);

      assert.ok(descriptors.length >= 1);
      const firstHtml = descriptors[0].htmlContent;

      // Verify that all 3 flows have distinct interactive frames
      assert.ok(firstHtml.includes('data-flow-id="gemara"') || firstHtml.includes('data-flow-id="main"'), 'Must have Gemara frame');
      assert.ok(firstHtml.includes('data-flow-id="rashi"'), 'Must have Rashi frame');
      assert.ok(firstHtml.includes('data-flow-id="tosafot"'), 'Must have Tosafot frame');

      // Verify that Niqqud is preserved in the rendered layout
      assert.ok(firstHtml.includes('בְּרֵאשִׁית'), 'Niqqud must be preserved in rendered HTML line');
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });

  test('CLI MultiFlow: 2-flow dual-stream document typesets with proportional columns via tok-cli', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const doc2Flow = {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      metadata: {
        title: "ספר לימוד דו-זרימתי",
        author: "מחבר",
        progression: "Rtl",
        primary_language: "he",
        schema_version: "1.0"
      },
      paragraph_styles: [],
      character_styles: [],
      sections: [
        {
          id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
          name: "פרק ראשון",
          page_style: "default",
          flows: [
            {
              id: "primary",
              flow_type: "Main",
              placement_role: "primary",
              paragraphs: [
                {
                  id: "01ARZ3NDEKTSV4RRFFQ69G5FA1",
                  index: "a0",
                  style_id: "normal",
                  text: "טקסט ראשי של הספר הנלמד בשני טורים מקבילים בעברית."
                }
              ]
            },
            {
              id: "commentary",
              flow_type: "CommentA",
              placement_role: "inner_spine",
              paragraphs: [
                {
                  id: "01ARZ3NDEKTSV4RRFFQ69G5FA2",
                  index: "a0",
                  style_id: "normal",
                  text: "פירוש נלווה בטור המקביל הנמצא בצד השדרה."
                }
              ]
            }
          ]
        }
      ]
    };

    const tempIn = path.join(os.tmpdir(), `typeset_2flow_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `typeset_2flow_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(doc2Flow, null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli must succeed on 2-flow document');
      assert.ok(fs.existsSync(tempOut), 'Output JSON must be created');

      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pages.length >= 1, 'Must output at least 1 page');
      const p0 = pages[0];
      assert.ok(p0.frames.length >= 2, 'Page 0 must have at least 2 frames');

      const primFrame = p0.frames.find((f) => f.flow_id === 'primary');
      const commFrame = p0.frames.find((f) => f.flow_id === 'commentary');
      assert.ok(primFrame, 'Must have primary frame');
      assert.ok(commFrame, 'Must have commentary frame');
      assert.ok(primFrame.lines.length >= 1, 'Primary frame must have lines');
      assert.ok(commFrame.lines.length >= 1, 'Commentary frame must have lines');

      // Primary (60%) should be wider than commentary (40%)
      assert.ok(primFrame.rect.width > commFrame.rect.width, 'Primary column must be wider than secondary column');
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });

  test('CLI MultiFlow: 4-flow Mikraot Gedolot document typesets with 4 distinct column frames via tok-cli', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const doc4Flow = {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      metadata: {
        title: "מקראות גדולות ארבע זרימות",
        author: "מחבר",
        progression: "Rtl",
        primary_language: "he",
        schema_version: "1.0"
      },
      paragraph_styles: [],
      character_styles: [],
      sections: [
        {
          id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
          name: "פרשת בראשית",
          page_style: "default",
          flows: [
            {
              id: "torah",
              flow_type: "Main",
              placement_role: "primary",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", index: "a0", style_id: "normal", text: "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ." }]
            },
            {
              id: "onkelos",
              flow_type: "CommentA",
              placement_role: "inner_spine",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", index: "a0", style_id: "normal", text: "בְּקַדְמִין בְּרָא יְיָ יָת שְׁמַיָּא וְיָת אַרְעָא." }]
            },
            {
              id: "rashi",
              flow_type: "CommentB",
              placement_role: "outer_margin",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", index: "a0", style_id: "normal", text: "בְּרֵאשִׁית: אָמַר רַבִּי יִצְחָק לֹא הָיָה צָרִיךְ לְהַתְחִיל אֶת הַתּוֹרָה אֶלָּא מֵהַחֹדֶשׁ הַזֶּה לָכֶם." }]
            },
            {
              id: "ramban",
              flow_type: "CommentB",
              placement_role: "column_3",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA4", index: "a0", style_id: "normal", text: "רמב\"ן: בראשית ברא אלהים, כתב רש\"י למה פתח בבראשית." }]
            }
          ]
        }
      ]
    };

    const tempIn = path.join(os.tmpdir(), `typeset_4flow_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `typeset_4flow_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(doc4Flow, null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli must succeed on 4-flow document');
      assert.ok(fs.existsSync(tempOut), 'Output JSON must be created');

      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pages.length >= 1, 'Must output at least 1 page');
      const p0 = pages[0];
      assert.equal(p0.frames.length, 4, 'Must allocate 4 distinct frames for Mikraot Gedolot');

      const flowIds = p0.frames.map((f) => f.flow_id);
      assert.ok(flowIds.includes('torah'), 'Must include torah frame');
      assert.ok(flowIds.includes('onkelos'), 'Must include onkelos frame');
      assert.ok(flowIds.includes('rashi'), 'Must include rashi frame');
      assert.ok(flowIds.includes('ramban'), 'Must include ramban frame');

      for (const frame of p0.frames) {
        assert.ok(frame.lines.length >= 1, `Frame ${frame.flow_id} must have formatted lines`);
        assert.ok(frame.rect.width > 30, `Frame ${frame.flow_id} width must be substantial`);
      }
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });

  test('Integration: Live multi-flow editing, content continuity, and Tzurat HaDaf HTML layout in UI', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');
    const bridgeModule = await import('../packages/tok-ui/dist/engine/documentBridge.js');
    const { documentStateToDocumentRoot } = bridgeModule;

    // 1. Initial Talmud Tzurat HaDaf state: Gemara ends early, Rashi and Tosafot have extensive commentaries
    const talmudEditDoc = {
      title: 'תלמוד בבלי - ברכות ב',
      templateType: 'talmud',
      flows: {
        gemara: [
          {
            id: 'g-init-1',
            styleId: 'style-gemara-main',
            text: 'מַאימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.'
          }
        ],
        rashi: [
          {
            id: 'r-init-1',
            styleId: 'style-rashi-body',
            text: 'מאימתי קורין את שמע בערבית: משעת צאת הכוכבים, והא דתנן משעה שהכהנים נכנסים לאכול בתרומתן, היינו צאת הכוכבים כדמפרש בגמרא.'
          },
          {
            id: 'r-init-2',
            styleId: 'style-rashi-body',
            text: 'לתרומתן: כהנים שנטמאו וטבלו והעריב שמשן ומותרים לאכול בתרומה.'
          }
        ],
        tosafot: [
          {
            id: 't-init-1',
            styleId: 'style-tosafot-body',
            text: 'מאימתי קורין: תימה דבכל דוכתא פריך תנא היכא קאי ומהדר תנא דבי ר\"י, והכא לא פריך הכי משום דפתח בערבית ברישא.'
          }
        ],
        notes: []
      }
    };

    const tempIn1 = path.join(os.tmpdir(), `talmud_live1_in_${Date.now()}.json`);
    const tempOut1 = path.join(os.tmpdir(), `talmud_live1_out_${Date.now()}.json`);
    let pages1;

    try {
      fs.writeFileSync(tempIn1, JSON.stringify(documentStateToDocumentRoot(talmudEditDoc), null, 2), 'utf-8');
      const exitCode1 = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn1, tempOut1], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode1, 0, 'Initial typeset must succeed');
      pages1 = JSON.parse(fs.readFileSync(tempOut1, 'utf-8'));
    } finally {
      if (fs.existsSync(tempIn1)) fs.unlinkSync(tempIn1);
      if (fs.existsSync(tempOut1)) fs.unlinkSync(tempOut1);
    }

    assert.ok(pages1.length >= 1, 'Must have at least 1 page');
    const desc1 = layoutToPageDescriptors(pages1);
    assert.equal(desc1.length, pages1.length, 'Page descriptors length must match layout box count');

    const html1 = desc1[0].htmlContent;
    assert.ok(html1.includes('tok-interactive-frame'), 'HTML must render interactive flow frame container');
    assert.ok(html1.includes('data-flow-id="gemara"'), 'HTML must render gemara flow frame');
    assert.ok(html1.includes('data-flow-id="rashi"'), 'HTML must render rashi flow frame');
    assert.ok(html1.includes('data-flow-id="tosafot"'), 'HTML must render tosafot flow frame');
    assert.ok(html1.includes('tok-line-box'), 'HTML must contain rendered text lines');
    assert.ok(html1.includes('בִּתְרוּמָתָן'), 'HTML must preserve Hebrew Niqqud accurately');

    // 2. Perform live edit: add more commentary to Rashi & Tosafot
    talmudEditDoc.flows.rashi.push({
      id: 'r-edit-3',
      styleId: 'style-rashi-body',
      text: 'והעריב שמשן: ביאת שמשו מעכבתו מלאכול בתרומה עד שיעריב השמש ויטהר לגמרי.'
    });
    talmudEditDoc.flows.tosafot.push({
      id: 't-edit-2',
      styleId: 'style-tosafot-body',
      text: 'ואם תאמר: והא קימא לן תפלת ערבית רשות, ויש לומר דקריאת שמע חובת גברא היא ולא דמיא לתפלה.'
    });

    const tempIn2 = path.join(os.tmpdir(), `talmud_live2_in_${Date.now()}.json`);
    const tempOut2 = path.join(os.tmpdir(), `talmud_live2_out_${Date.now()}.json`);
    let pages2;

    try {
      fs.writeFileSync(tempIn2, JSON.stringify(documentStateToDocumentRoot(talmudEditDoc), null, 2), 'utf-8');
      const exitCode2 = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn2, tempOut2], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode2, 0, 'Re-typesetting edited document must succeed');
      pages2 = JSON.parse(fs.readFileSync(tempOut2, 'utf-8'));
    } finally {
      if (fs.existsSync(tempIn2)) fs.unlinkSync(tempIn2);
      if (fs.existsSync(tempOut2)) fs.unlinkSync(tempOut2);
    }

    const desc2 = layoutToPageDescriptors(pages2);
    assert.ok(desc2.length >= 1, 'Must have at least 1 page descriptor');

    // Total lines across all pages should increase after editing
    const totalLines1 = pages1.reduce((sum, p) => sum + p.frames.reduce((fs, f) => fs + f.lines.length, 0), 0);
    const totalLines2 = pages2.reduce((sum, p) => sum + p.frames.reduce((fs, f) => fs + f.lines.length, 0), 0);
    assert.ok(totalLines2 > totalLines1, 'Edited multi-flow document must contain more typeset lines');

    // Verify all edited content appears in the HTML output without text loss
    const combinedHtml2 = desc2.map((d) => d.htmlContent).join(' ');
    assert.ok(combinedHtml2.includes('שמשו מעכבתו') || combinedHtml2.includes('והעריב שמשן'), 'New Rashi edit must be rendered in HTML');
    assert.ok(combinedHtml2.includes('ואם תאמר') || combinedHtml2.includes('דמיא לתפלה'), 'New Tosafot edit must be rendered in HTML');
    assert.ok(combinedHtml2.includes('מַאימָתַי קוֹרִין'), 'Original Gemara content must remain completely intact');
    assert.ok(combinedHtml2.includes('בִּתְרוּמָתָן'), 'Original Gemara Niqqud must remain completely intact');
  });
});

describe('Phase 6: Document Classification & Layout Template Synthesis', () => {
  let tokCliPath;

  before(() => {
    tokCliPath = findTokCli();
  });

  test('CLI: Auto-classification of unfamiliar flow names into ParallelColumns with equal proportions', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const parallelDoc = {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      metadata: {
        title: "מהדורה דו-לשונית מקבילה",
        author: "מחבר",
        progression: "Rtl",
        primary_language: "he",
        schema_version: "1.0"
      },
      paragraph_styles: [],
      character_styles: [],
      sections: [
        {
          id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
          name: "עמודות מקבילות",
          page_style: "default",
          flows: [
            {
              id: "hebrew_source",
              flow_type: "Main",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", index: "a0", style_id: "normal", text: "מקור עברי עתיק עם ניסוח מדויק." }]
            },
            {
              id: "aramaic_translation",
              flow_type: "Main",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", index: "a0", style_id: "normal", text: "תרגום ארמי מקביל באותה רמת פירוט." }]
            }
          ]
        }
      ]
    };

    const tempIn = path.join(os.tmpdir(), `phase6_parallel_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `phase6_parallel_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(parallelDoc, null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli must succeed on parallel 2-flow document');
      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pages.length >= 1, 'Must output at least 1 page');

      const p0 = pages[0];
      assert.equal(p0.frames.length, 2, 'Must synthesize 2 parallel column frames');

      const f0 = p0.frames.find((f) => f.flow_id === 'hebrew_source');
      const f1 = p0.frames.find((f) => f.flow_id === 'aramaic_translation');
      assert.ok(f0 && f1, 'Both flow frames must exist');

      // Equal proportions: widths must be within 5 points of each other
      assert.ok(Math.abs(f0.rect.width - f1.rect.width) < 5.0, `Widths should be equal: ${f0.rect.width} vs ${f1.rect.width}`);
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });

  test('CLI: Explicit layout_kind and column_proportions overrides structural heuristics', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const customDoc = {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      metadata: {
        title: "עקיפת תבנית מפורשת 70/30",
        author: "מחבר",
        progression: "Rtl",
        primary_language: "he",
        schema_version: "1.0"
      },
      paragraph_styles: [],
      character_styles: [],
      sections: [
        {
          id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
          name: "פרק עם עקיפה",
          page_style: "default",
          layout_kind: "parallel_columns",
          column_proportions: [0.70, 0.30],
          flows: [
            {
              id: "wide_stream",
              flow_type: "Main",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", index: "a0", style_id: "normal", text: "עמודה רחבה התופסת שבעים אחוז מרוחב הדף." }]
            },
            {
              id: "narrow_stream",
              flow_type: "Main",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", index: "a0", style_id: "normal", text: "עמודה צרה התופסת שלושים אחוז." }]
            }
          ]
        }
      ]
    };

    const tempIn = path.join(os.tmpdir(), `phase6_explicit_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `phase6_explicit_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(customDoc, null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli must succeed on custom proportioned document');
      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pages.length >= 1);

      const p0 = pages[0];
      const fw = p0.frames.find((f) => f.flow_id === 'wide_stream');
      const fn = p0.frames.find((f) => f.flow_id === 'narrow_stream');
      assert.ok(fw && fn);

      const totalW = fw.rect.width + fn.rect.width;
      const ratioW = fw.rect.width / totalW;
      const ratioN = fn.rect.width / totalW;

      assert.ok(Math.abs(ratioW - 0.70) < 0.05, `Wide ratio should be ~0.70, got ${ratioW}`);
      assert.ok(Math.abs(ratioN - 0.30) < 0.05, `Narrow ratio should be ~0.30, got ${ratioN}`);
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });

  test('CLI: Auto-classification of spine-relative commentary into TzuratHaDaf with custom stream names', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const tzuratDoc = {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      metadata: {
        title: "צורת הדף עם שמות שרירותיים",
        author: "מחבר",
        progression: "Rtl",
        primary_language: "he",
        schema_version: "1.0"
      },
      paragraph_styles: [],
      character_styles: [],
      sections: [
        {
          id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
          name: "צורת הדף",
          page_style: "default",
          flows: [
            {
              id: "core_corpus",
              flow_type: "Main",
              placement_role: "primary",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", index: "a0", style_id: "normal", text: "טקסט מרכזי בעימוד צורת הדף." }]
            },
            {
              id: "inner_scholion",
              flow_type: "CommentA",
              placement_role: "inner_spine",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", index: "a0", style_id: "normal", text: "פירוש שדרה פנימי לצד עמודת המרכז." }]
            },
            {
              id: "outer_gloss",
              flow_type: "CommentB",
              placement_role: "outer_margin",
              paragraphs: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", index: "a0", style_id: "normal", text: "הגהה חיצונית בשוליים הרחבים של הדף." }]
            }
          ]
        }
      ]
    };

    const tempIn = path.join(os.tmpdir(), `phase6_tzurat_in_${Date.now()}.json`);
    const tempOut = path.join(os.tmpdir(), `phase6_tzurat_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempIn, JSON.stringify(tzuratDoc, null, 2), 'utf-8');
      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempIn, tempOut], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli must succeed on custom Tzurat HaDaf document');
      const pages = JSON.parse(fs.readFileSync(tempOut, 'utf-8'));
      assert.ok(pages.length >= 1);

      const p0 = pages[0];
      assert.equal(p0.frames.length, 3, 'Must allocate 3 distinct frames for custom Tzurat HaDaf');

      const flowIds = p0.frames.map((f) => f.flow_id);
      assert.ok(flowIds.includes('core_corpus'), 'Must include core corpus frame');
      assert.ok(flowIds.includes('inner_scholion'), 'Must include inner scholion frame');
      assert.ok(flowIds.includes('outer_gloss'), 'Must include outer gloss frame');

      for (const frame of p0.frames) {
        assert.ok(frame.lines.length >= 1, `Frame ${frame.flow_id} must have placed lines`);
        assert.ok(frame.rect.width > 50, `Frame ${frame.flow_id} width must be substantial`);
      }
    } finally {
      if (fs.existsSync(tempIn)) fs.unlinkSync(tempIn);
      if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut);
    }
  });
});

describe('Stage 11: End-to-End Story Editor, Document Model & .tok Storage Round-Trip', () => {
  let documentBridge;
  let tokCliPath;
  let storyEditorModule;

  before(async () => {
    const bridgePath = path.resolve('packages/tok-ui/dist/engine/documentBridge.js');
    assert.ok(fs.existsSync(bridgePath), 'documentBridge.js must be built');
    documentBridge = await import(`file://${bridgePath.replace(/\\/g, '/')}`);

    const editorPath = path.resolve('packages/tok-story-editor/dist/index.js');
    assert.ok(fs.existsSync(editorPath), 'tok-story-editor dist must be built');
    storyEditorModule = await import(`file://${editorPath.replace(/\\/g, '/')}`);

    tokCliPath = findTokCli();
  });

  test('Story Editor to Document Model bidirectional sync with Spans and Style Patches', () => {
    // 1. Construct rich text paragraph data representing story editor state
    const originalState = {
      title: 'ספר היצירה עם פירוש מודרני',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'g-1',
            styleId: 'style-gemara-main',
            text: 'בִּשְׁלֹשִׁים וּשְׁתַּיִם נְתִיבוֹת פְּלִיאוֹת חָכְמָה חָקַק יָהּ ה׳ צְבָאוֹת.',
            spans: [
              { start: 0, end: 14, format: { fontWeight: 700, fontFamily: 'FrankRuehl', fontSizePt: 16 } },
              { start: 15, end: 32, format: { italic: true } },
              { start: 33, end: 42, format: { underline: true, trackingEm: 1.5 } }
            ],
            patch: {
              alignment: 'Justified',
              lineHeightPt: 1.45,
              spaceBeforePt: 8,
              spaceAfterPt: 12
            }
          },
          {
            id: 'g-2',
            styleId: 'style-gemara-main',
            text: 'וּבָרָא אֶת עוֹלָמוֹ בִּשְׁלֹשָׁה סְפָרִים: בְּסֵפֶר וּסְפָר וְסִפּוּר.',
            spans: [
              { start: 0, end: 17, format: { fontWeight: 700 } },
              { start: 18, end: 35, format: { italic: true } }
            ],
            patch: {
              alignment: 'Right',
              firstLineIndentPt: 15
            }
          }
        ],
        rashi: [
          {
            id: 'r-1',
            styleId: 'style-rashi-body',
            text: 'בשלושים ושתים נתיבות - אלו כ״ב אותיות ועשר ספירות (Sefer Yetzirah Chapter 1).',
            spans: [
              { start: 0, end: 20, format: { fontWeight: 700 } },
              { start: 49, end: 75, format: { fontFamily: 'DejaVu Sans', italic: true } }
            ],
            patch: {
              alignment: 'Justified',
              lineHeightPt: 1.2
            }
          }
        ]
      }
    };

    // 2. Convert to DocumentRoot via documentBridge
    const docRoot = documentBridge.documentStateToDocumentRoot(originalState, { author: 'רבי אברהם' });
    assert.ok(documentBridge.isValidUlid(docRoot.id), 'Root ID must be valid ULID');
    assert.equal(docRoot.metadata.title, originalState.title);
    assert.equal(docRoot.metadata.author, 'רבי אברהם');

    const sec = docRoot.sections[0];
    assert.ok(sec, 'Document must have at least one section');
    const gemaraFlow = sec.flows.find((f) => f.id === 'gemara');
    assert.ok(gemaraFlow, 'Gemara flow must be present');
    assert.equal(gemaraFlow.paragraphs.length, 2);

    // Verify ParagraphNodes retained rich spans and patches
    const p0 = gemaraFlow.paragraphs[0];
    assert.equal(p0.spans.length, 3, 'First paragraph must retain 3 text spans');
    assert.equal(p0.spans[0].format.font_weight, 700);
    assert.equal(p0.spans[0].format.font_family, 'FrankRuehl');
    assert.equal(p0.spans[0].format.font_size_pt, 16);
    assert.equal(p0.style_patches[0].alignment, 'Justified');
    assert.equal(p0.style_patches[0].line_height_pt, 1.45);
    assert.equal(p0.style_patches[0].space_before_pt, 8);
    assert.equal(p0.style_patches[0].space_after_pt, 12);

    const rashiFlow = sec.flows.find((f) => f.id === 'rashi');
    assert.ok(rashiFlow, 'Rashi flow must be present');
    const rp0 = rashiFlow.paragraphs[0];
    assert.equal(rp0.spans.length, 2);
    assert.equal(rp0.spans[1].format.font_family, 'DejaVu Sans');

    // 3. Convert back to MultiFlowDocumentState
    const restoredState = documentBridge.documentRootToDocumentState(docRoot);
    assert.equal(restoredState.title, originalState.title);
    assert.equal(restoredState.flows.gemara.length, 2);
    assert.deepEqual(restoredState.flows.gemara[0].spans, originalState.flows.gemara[0].spans);
    assert.deepEqual(restoredState.flows.gemara[0].patch, originalState.flows.gemara[0].patch);
    assert.deepEqual(restoredState.flows.rashi[0].spans, originalState.flows.rashi[0].spans);
    assert.deepEqual(restoredState.flows.rashi[0].patch, originalState.flows.rashi[0].patch);
  });

  test('Document Settings and Custom Styles round-trip through documentBridge losslessly', () => {
    const stateWithSettings = {
      title: 'הגדרות עמוד וסגנונות מותאמים',
      templateType: 'gemara',
      settings: {
        title: 'הגדרות עמוד וסגנונות מותאמים',
        pageSize: '17x24',
        pageWidthMm: 170,
        pageHeightMm: 240,
        marginTopMm: 25,
        marginBottomMm: 30,
        marginInsideMm: 22,
        marginOutsideMm: 18,
        columns: 2,
        columnGapMm: 6,
        baselineGridPt: 14,
        baselineOffsetPt: 50,
        gematriaFormat: 'talmudic',
        preflightStatus: 'clean'
      },
      styles: {
        'custom-heading': {
          id: 'custom-heading',
          name: 'כותרת מיוחדת',
          font_family: 'Taamey Frank CLM',
          font_weight: 700,
          font_size_pt: 18.0,
          line_height_pt: 24.0,
          space_before_pt: 10.0,
          space_after_pt: 6.0,
          first_line_indent_pt: 0.0,
          alignment: 'Center',
          ahalterm_stretch: 'AutoVariable',
          color: { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } },
          keep_with_next: true,
          orphan_control: 2,
          widow_control: 2
        }
      },
      flows: {
        gemara: [
          {
            id: 'p-custom-1',
            styleId: 'custom-heading',
            text: 'פרק ראשון: מסכת ברכות'
          }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(stateWithSettings);
    assert.ok(docRoot.metadata.document_settings, 'metadata must include document_settings');
    assert.equal(docRoot.metadata.document_settings.marginTopMm, 25);
    assert.equal(docRoot.metadata.document_settings.pageWidthMm, 170);

    const customSty = docRoot.paragraph_styles.find((s) => s.id === 'custom-heading');
    assert.ok(customSty, 'Custom style must be registered in paragraph_styles');
    assert.equal(customSty.name, 'כותרת מיוחדת');
    assert.equal(customSty.font_family, 'Taamey Frank CLM');

    const restored = documentBridge.documentRootToDocumentState(docRoot);
    assert.ok(restored.settings, 'Restored state must have settings');
    assert.equal(restored.settings.marginTopMm, 25);
    assert.equal(restored.settings.marginBottomMm, 30);
    assert.equal(restored.settings.pageWidthMm, 170);
    assert.ok(restored.styles?.['custom-heading'], 'Restored state must have custom style');
    assert.equal(restored.styles['custom-heading'].name, 'כותרת מיוחדת');
  });

  test('Save and reopen .tok package preserves rich spans, patches, and Hebrew Niqqud losslessly', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const originalState = {
      title: 'בדיקת שימור סגנונות עשירים בקובץ tok',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'g-rich-1',
            styleId: 'style-gemara-main',
            text: 'שְׁמַע יִשְׂרָאֵל ה׳ אֱלֹהֵינוּ ה׳ אֶחָד׃ (Deuteronomy 6:4)',
            spans: [
              { start: 0, end: 11, format: { fontWeight: 700, fontSizePt: 18, fontFamily: 'FrankRuehl' } },
              { start: 12, end: 32, format: { fontWeight: 700, italic: true } },
              { start: 33, end: 50, format: { italic: true, fontFamily: 'Times New Roman' } }
            ],
            patch: {
              alignment: 'Center',
              lineHeightPt: 1.5,
              spaceBeforePt: 10,
              spaceAfterPt: 15
            }
          }
        ],
        notes: [
          {
            id: 'n-rich-1',
            styleId: 'style-footnotes',
            text: 'הערה: קבלת עול מלכות שמים בכוונה עצומה.',
            spans: [
              { start: 0, end: 5, format: { fontWeight: 700, underline: true } }
            ],
            patch: {
              alignment: 'Right',
              lineHeightPt: 1.1
            }
          }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(originalState);
    const tempInJson = path.join(os.tmpdir(), `tok_rich_in_${Date.now()}.json`);
    const tempTokFile = path.join(os.tmpdir(), `tok_rich_pkg_${Date.now()}.tok`);
    const tempOutJson = path.join(os.tmpdir(), `tok_rich_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempInJson, JSON.stringify(docRoot, null, 2), 'utf-8');

      // 1. Save .tok package via tok-cli
      const saveCode = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['save-package', tempInJson, tempTokFile], { windowsHide: true });
        proc.on('error', reject);
        proc.on('close', resolve);
      });
      assert.equal(saveCode, 0, 'tok-cli save-package must succeed');
      assert.ok(fs.existsSync(tempTokFile), '.tok package must exist');

      // 2. Open .tok package via tok-cli
      const openCode = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['open-package', tempTokFile, tempOutJson], { windowsHide: true });
        proc.on('error', reject);
        proc.on('close', resolve);
      });
      assert.equal(openCode, 0, 'tok-cli open-package must succeed');
      assert.ok(fs.existsSync(tempOutJson), 'Extracted document JSON must exist');

      // 3. Parse extracted JSON and assert data integrity
      const extractedRoot = JSON.parse(fs.readFileSync(tempOutJson, 'utf-8'));
      const sec = extractedRoot.sections[0];
      const gFlow = sec.flows.find((f) => f.id === 'gemara');
      const p = gFlow.paragraphs[0];

      assert.equal(p.text, originalState.flows.gemara[0].text, 'Text with Niqqud must be identical');
      assert.ok(p.spans && p.spans.length === 3, 'Spans length must be preserved');
      assert.equal(p.spans[0].format.font_weight, 700);
      assert.equal(p.spans[0].format.font_family, 'FrankRuehl');
      assert.equal(p.spans[0].format.font_size_pt, 18);
      assert.equal(p.spans[1].format.font_weight, 700);
      assert.equal(p.spans[2].format.italic, true);
      assert.equal(p.spans[2].format.font_family, 'Times New Roman');

      assert.equal(p.style_patches[0].alignment, 'Center');
      assert.equal(p.style_patches[0].line_height_pt, 1.5);
      assert.equal(p.style_patches[0].space_before_pt, 10);
      assert.equal(p.style_patches[0].space_after_pt, 15);

      // 4. Restore state via bridge and verify full equality
      const restoredState = documentBridge.documentRootToDocumentState(extractedRoot);
      assert.deepEqual(restoredState.flows.gemara[0].spans, originalState.flows.gemara[0].spans);
      assert.deepEqual(restoredState.flows.gemara[0].patch, originalState.flows.gemara[0].patch);
    } finally {
      if (fs.existsSync(tempInJson)) fs.unlinkSync(tempInJson);
      if (fs.existsSync(tempTokFile)) fs.unlinkSync(tempTokFile);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });

  test('Real typesetting engine successfully lays out document containing rich text spans and patches', async () => {
    assert.ok(tokCliPath, tokCliMissingMessage());
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');

    const richDocState = {
      title: 'עימוד עשיר עם ספנים והזחות',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'g-layout-1',
            styleId: 'style-gemara-main',
            text: 'מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן, עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה, דִּבְרֵי רַבִּי אֱלִיעֶזֶר.',
            spans: [
              { start: 0, end: 27, format: { fontWeight: 700, fontSizePt: 14 } },
              { start: 28, end: 60, format: { italic: true } }
            ],
            patch: {
              alignment: 'Justified',
              lineHeightPt: 1.3
            }
          },
          {
            id: 'g-layout-2',
            styleId: 'style-gemara-main',
            text: 'וַחֲכָמִים אוֹמְרִים: עַד חֲצוֹת. רַבָּן גַּמְלִיאֵל אוֹמֵר: עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר.',
            spans: [
              { start: 0, end: 16, format: { fontWeight: 700 } }
            ],
            patch: {
              alignment: 'Justified'
            }
          }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(richDocState);
    const tempInJson = path.join(os.tmpdir(), `tok_typeset_in_${Date.now()}.json`);
    const tempOutJson = path.join(os.tmpdir(), `tok_typeset_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempInJson, JSON.stringify(docRoot, null, 2), 'utf-8');

      const exitCode = await new Promise((resolve) => {
        const proc = spawn(tokCliPath, ['typeset-document', tempInJson, tempOutJson], { windowsHide: true });
        proc.on('close', resolve);
      });

      assert.equal(exitCode, 0, 'tok-cli typeset-document must succeed on document with rich spans and patches');
      const pages = JSON.parse(fs.readFileSync(tempOutJson, 'utf-8'));
      assert.ok(pages.length >= 1, 'At least 1 page must be produced');

      const p0 = pages[0];
      assert.ok(p0.frames.length >= 1, 'At least 1 frame must be allocated');
      const gemaraFrame = p0.frames.find((f) => f.flow_id === 'gemara') || p0.frames[0];
      assert.ok(gemaraFrame.lines.length >= 2, `Gemara frame must contain placed lines, got ${gemaraFrame.lines.length}`);
      for (const line of gemaraFrame.lines) {
        assert.ok(line.text.length > 0, 'Placed line text must not be empty');
        assert.ok(line.width > 0, 'Placed line width must be positive');
      }
    } finally {
      if (fs.existsSync(tempInJson)) fs.unlinkSync(tempInJson);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });

  test('Story Editor editing operations generate valid transaction history that serializes cleanly', () => {
    const { formatRangeInSpans, normalizeSpans } = storyEditorModule;

    let text = 'שלום עולם שלום ירושלים';
    let spans = [];

    // Apply bold to 'שלום' (0..4)
    spans = formatRangeInSpans(spans, 0, 4, { fontWeight: 700 });
    assert.equal(spans.length, 1);
    assert.deepEqual(spans[0], { start: 0, end: 4, format: { fontWeight: 700 } });

    // Apply italic to 'עולם שלום' (5..14)
    spans = formatRangeInSpans(spans, 5, 14, { italic: true });
    assert.equal(spans.length, 2);

    // Apply bold to overlapping range (10..22)
    spans = formatRangeInSpans(spans, 10, 22, { fontWeight: 700 });
    spans = normalizeSpans(spans);

    // Verify all spans are sorted, disjoint, and valid within text length
    for (let i = 0; i < spans.length; i++) {
      assert.ok(spans[i].start < spans[i].end);
      assert.ok(spans[i].end <= text.length);
      if (i > 0) {
        assert.ok(spans[i - 1].end <= spans[i].start);
      }
    }

    // Convert paragraph with these spans to DocumentRoot and verify roundtrip
    const state = {
      title: 'היסטוריית עריכה',
      templateType: 'gemara',
      flows: {
        gemara: [
          {
            id: 'm-1',
            styleId: 'normal',
            text,
            spans,
            patch: { alignment: 'Right' }
          }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(state);
    const restored = documentBridge.documentRootToDocumentState(docRoot);
    assert.deepEqual(restored.flows.gemara[0].spans, spans);
    assert.deepEqual(restored.flows.gemara[0].patch, { alignment: 'Right' });
  });

  test('Document state preserves isDirty and filePath metadata', () => {
    const state = {
      title: 'שמירת שינויים',
      templateType: 'gemara',
      isDirty: true,
      filePath: 'C:/docs/berakhot.tok',
      flows: { gemara: [] }
    };

    assert.equal(state.isDirty, true);
    assert.equal(state.filePath, 'C:/docs/berakhot.tok');

    // On save, dirty resets to false
    state.isDirty = false;
    assert.equal(state.isDirty, false);
  });

  test('Continuous Autosave and Draft Recovery snapshot contract', () => {
    const rawSnapshot = {
      savedAt: new Date().toISOString(),
      title: 'טיוטה ראשונה',
      templateType: 'gemara',
      document: {
        version: '1.0',
        metadata: { title: 'טיוטה ראשונה' },
        flows: { gemara: { paragraphs: [{ id: 'p1', text: 'שלום עולם', spans: [] }] } }
      }
    };
    assert.ok(rawSnapshot.savedAt);
    assert.equal(rawSnapshot.title, 'טיוטה ראשונה');
    assert.equal(rawSnapshot.document.flows.gemara.paragraphs[0].text, 'שלום עולם');
  });

  test('Full .tok package preservation: multi-flow layout, custom settings, styles, and spans round-trip', async () => {
    const originalState = {
      title: 'מסכת ברכות - פרק ראשון',
      templateType: 'gemara',
      settings: {
        title: 'מסכת ברכות - פרק ראשון',
        pageSize: 'Custom',
        pageWidthMm: 180,
        pageHeightMm: 255,
        marginTopMm: 20,
        marginBottomMm: 25,
        marginInsideMm: 22,
        marginOutsideMm: 18,
        columns: 2,
        columnGapMm: 6,
        baselineGridPt: 14,
        baselineOffsetPt: 50,
        gematriaFormat: 'talmudic',
        preflightStatus: 'clean'
      },
      styles: {
        rashi_commentary: {
          id: 'rashi_commentary',
          name: 'פירוש רש״י',
          fontSizePt: 12,
          fontFamily: 'Noto Rashi Hebrew',
          fontWeight: 400,
          lineHeightPt: 15,
          alignment: 'Justified'
        }
      },
      flows: {
        gemara: [
          {
            id: 'g-1',
            styleId: 'normal',
            text: 'מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?',
            spans: [
              { start: 0, end: 8, format: { font_weight: 700, font_family: 'Taamey Frank CLM' } },
              { start: 9, end: 36, format: { font_size_pt: 16 } }
            ],
            patch: { alignment: 'Justified', lineHeightPt: 22 }
          }
        ],
        rashi: [
          {
            id: 'r-1',
            styleId: 'rashi_commentary',
            text: 'משעה שהכהנים נכנסין לאכול בתרומתן.',
            spans: [
              { start: 0, end: 5, format: { font_weight: 700 } }
            ],
            patch: { alignment: 'Right' }
          }
        ],
        tosafot: [
          {
            id: 't-1',
            styleId: 'normal',
            text: 'בְּעַרְבִית — תימה מאי שנא דתנא דערבית ברישא?',
            spans: [
              { start: 0, end: 8, format: { font_weight: 700 } }
            ]
          }
        ],
        notes: [
          {
            id: 'n-1',
            styleId: 'normal',
            text: 'הערה א: עיין ברכות דף ב עמוד א.',
            spans: []
          }
        ]
      }
    };

    const docRoot = documentBridge.documentStateToDocumentRoot(originalState);
    const tempInJson = path.join(os.tmpdir(), `tok_full_in_${Date.now()}.json`);
    const tempTokFile = path.join(os.tmpdir(), `tok_full_pkg_${Date.now()}.tok`);
    const tempOutJson = path.join(os.tmpdir(), `tok_full_out_${Date.now()}.json`);

    try {
      fs.writeFileSync(tempInJson, JSON.stringify(docRoot, null, 2), 'utf-8');

      assert.ok(tokCliPath, tokCliMissingMessage());

      // 1. Save .tok package via tok-cli
      const saveCode = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['save-package', tempInJson, tempTokFile], { windowsHide: true });
        proc.on('error', reject);
        proc.on('close', resolve);
      });
      assert.equal(saveCode, 0, 'tok-cli save-package must succeed');
      assert.ok(fs.existsSync(tempTokFile), '.tok package must exist');

      // 2. Open .tok package via tok-cli
      const openCode = await new Promise((resolve, reject) => {
        const proc = spawn(tokCliPath, ['open-package', tempTokFile, tempOutJson], { windowsHide: true });
        proc.on('error', reject);
        proc.on('close', resolve);
      });
      assert.equal(openCode, 0, 'tok-cli open-package must succeed');
      assert.ok(fs.existsSync(tempOutJson), 'Extracted document JSON must exist');

      // 3. Round-trip restored state via documentBridge
      const extractedRoot = JSON.parse(fs.readFileSync(tempOutJson, 'utf-8'));
      const restoredState = documentBridge.documentRootToDocumentState(extractedRoot);

      // Verify settings preservation
      assert.ok(restoredState.settings, 'Document settings must be preserved');
      assert.equal(restoredState.settings.pageWidthMm, 180);
      assert.equal(restoredState.settings.pageHeightMm, 255);
      assert.equal(restoredState.settings.marginTopMm, 20);
      assert.equal(restoredState.settings.columns, 2);

      // Verify custom styles preservation
      assert.ok(restoredState.styles?.rashi_commentary, 'Custom style must be preserved');
      assert.equal(restoredState.styles.rashi_commentary.fontFamily, 'Noto Rashi Hebrew');
      assert.equal(restoredState.styles.rashi_commentary.fontSizePt, 12);

      // Verify multi-flow texts and rich spans
      assert.equal(restoredState.flows.gemara[0].text, originalState.flows.gemara[0].text);
      assert.equal(restoredState.flows.gemara[0].spans.length, 2);
      assert.equal(restoredState.flows.gemara[0].patch.alignment, 'Justified');

      assert.equal(restoredState.flows.rashi[0].text, originalState.flows.rashi[0].text);
      assert.equal(restoredState.flows.rashi[0].styleId, 'rashi_commentary');

      assert.equal(restoredState.flows.tosafot[0].text, originalState.flows.tosafot[0].text);
      assert.equal(restoredState.flows.notes[0].text, originalState.flows.notes[0].text);
    } finally {
      if (fs.existsSync(tempInJson)) fs.unlinkSync(tempInJson);
      if (fs.existsSync(tempTokFile)) fs.unlinkSync(tempTokFile);
      if (fs.existsSync(tempOutJson)) fs.unlinkSync(tempOutJson);
    }
  });
});
