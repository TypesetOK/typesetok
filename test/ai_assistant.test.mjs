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
  const tmpFile = path.join(
    os.tmpdir(),
    `tok-ai-test-${path.basename(relPath, '.ts')}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`
  );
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

describe('AI Assistant word diff', () => {
  test('handles identical, empty, insert, delete, and Hebrew nikud edits', async () => {
    const { computeWordDiff } = await loadTsModule('packages/tok-ui/src/components/AiAssistantModal.ts');

    assert.deepEqual(computeWordDiff('', ''), []);
    assert.deepEqual(computeWordDiff('שלום עולם', 'שלום עולם'), [
      { kind: 'equal', text: 'שלום עולם' },
    ]);

    const tokens = computeWordDiff('שָׁלוֹם עולמ טוב', 'שָׁלוֹם עוֹלָם טוב.');
    const reconstructedOrig = tokens.filter((t) => t.kind !== 'insert').map((t) => t.text).join('');
    const reconstructedNext = tokens.filter((t) => t.kind !== 'delete').map((t) => t.text).join('');
    assert.equal(reconstructedOrig, 'שָׁלוֹם עולמ טוב');
    assert.equal(reconstructedNext, 'שָׁלוֹם עוֹלָם טוב.');
    assert.ok(tokens.some((t) => t.kind === 'delete' && t.text.includes('עולמ')));
    assert.ok(tokens.some((t) => t.kind === 'insert' && t.text.includes('עוֹלָם')));
  });
});

describe('AI Action IR Engine (manifest, snapshot, executor)', () => {
  test('every op in tok_ai_capabilities.json is implemented in aiIrExecutor.ts', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'schemas/ai/tok_ai_capabilities.json'), 'utf8')
    );
    const executorSrc = fs.readFileSync(
      path.join(rootDir, 'packages/tok-ui/src/engine/aiIrExecutor.ts'),
      'utf8'
    );
    assert.equal(manifest.ops.length, 48);
    for (const opDef of manifest.ops) {
      assert.ok(
        executorSrc.includes(`case '${opDef.op}':`),
        `Missing executor case for IR op '${opDef.op}'`
      );
    }
  });

  test('buildAiDocumentSnapshot caps paragraphs and preserves key document state', async () => {
    const { buildAiDocumentSnapshot } = await loadTsModule('packages/tok-ui/src/engine/aiIrExecutor.ts');
    const manyParas = Array.from({ length: 30 }, (_, i) => ({
      id: `p-${i}`,
      styleId: 'default-body',
      text: 'א'.repeat(220),
    }));
    const snap = buildAiDocumentSnapshot({
      documentState: {
        title: 'ספר בדיקה',
        templateType: 'prose',
        flows: { gemara: manyParas, rashi: [], tosafot: [], notes: [] },
        settings: {
          title: 'ספר בדיקה',
          pageSize: '17x24',
          pageWidthMm: 170,
          pageHeightMm: 240,
          marginTopMm: 20,
          marginBottomMm: 20,
          marginInsideMm: 22,
          marginOutsideMm: 18,
          columns: 1,
          columnGapMm: 5,
          baselineGridPt: 14,
          baselineOffsetPt: 0,
          gematriaFormat: 'with-geresh',
          preflightStatus: 'clean',
        },
        styles: { 'default-body': { id: 'default-body', fontSizePt: 11 } },
      },
      activeFlowId: 'gemara',
      activePageIndex: 0,
      pageCount: 12,
    });

    assert.equal(snap.title, 'ספר בדיקה');
    assert.equal(snap.pageCount, 12);
    assert.equal(snap.flows.gemara.paragraphCount, 30);
    assert.equal(snap.flows.gemara.paragraphs.length, 20);
    assert.ok(snap.flows.gemara.paragraphs[0].textPreview.endsWith('...'));
    assert.equal(snap.settings.pageWidthMm, 170);
  });

  test('executeAiIrActions applies valid IR ops and reports missing targets cleanly', async () => {
    const { executeAiIrActions, describeAiIrOp } = await loadTsModule(
      'packages/tok-ui/src/engine/aiIrExecutor.ts'
    );

    const docState = {
      title: 'בדיקה',
      templateType: 'prose',
      flows: {
        gemara: [{ id: 'g-1', styleId: 'default-body', text: 'שלום עולם' }],
        rashi: [],
        tosafot: [],
        notes: [],
      },
      settings: {
        title: 'בדיקה',
        pageSize: 'A4',
        pageWidthMm: 210,
        pageHeightMm: 297,
        marginTopMm: 20,
        marginBottomMm: 20,
        marginInsideMm: 20,
        marginOutsideMm: 20,
        columns: 1,
        columnGapMm: 5,
        baselineGridPt: 14,
        baselineOffsetPt: 0,
        gematriaFormat: 'with-geresh',
        preflightStatus: 'clean',
      },
      styles: {},
    };

    const frames = [];
    let cleanupCalled = false;

    const result = executeAiIrActions(
      [
        { op: 'set_page_size', preset: '17x24', widthMm: 170, heightMm: 240 },
        { op: 'set_margins', topMm: 18, insideMm: 24 },
        { op: 'set_columns', count: 2, gapMm: 6, drawRule: true },
        { op: 'update_style', styleId: 'default-body', fontFamily: 'Frank Ruhl Libre', fontSizePt: 11.5 },
        { op: 'apply_paragraph_style', paraId: 'g-1', alignment: 'Center', spaceAfterPt: 10 },
        { op: 'insert_paragraph', text: 'פסקה נוספת' },
        { op: 'set_frame_geometry', frameId: 'frame-main', columns: 2, xPt: 72 },
        { op: 'run_text_cleanup', collapseSpaces: true },
        { op: 'replace_paragraph_text', paraId: 'missing-id', text: 'לא קיים' },
        { op: 'unknown_op' },
        { op: 'set_masoretic_options', contextualAlternates: true, invertedNun: true },
        { op: 'configure_footnote_apparatus', id: 'fn-main', title: 'הערות', columns: 2, fontSizePt: 9 },
        { op: 'set_drop_cap', paraId: 'g-1', enabled: true, lines: 2, wholeWord: true },
        { op: 'set_grep_rule', id: 'parens', name: 'סוגריים', pattern: '\\([^)]+\\)', fontSizePt: 9.5 },
        { op: 'add_flow', flowId: 'biur', name: 'ביאור', role: 'commentary' },
        { op: 'set_master_page', id: 'opener', name: 'פתיחת פרק', columns: 1 },
      ],
      {
        documentState: docState,
        activeFlowId: 'gemara',
        getDefaultSettings: () => docState.settings,
        applySettingsPatch: (patch) => {
          docState.settings = { ...docState.settings, ...patch };
        },
        applyTemplate: (tpl) => {
          docState.templateType = tpl;
        },
        applyFrameGeometry: (g) => {
          frames.push(g);
        },
        getFlowParagraphs: (flowId) => docState.flows[flowId] || [],
        updateFlowParagraphs: (flowId, paras) => {
          docState.flows[flowId] = paras;
        },
        runCleanup: () => {
          cleanupCalled = true;
        },
      }
    );

    assert.equal(result.appliedCount, 14);
    assert.equal(result.failed.length, 2);
    assert.equal(docState.settings.masoreticOptions.invertedNun, true);
    assert.equal(docState.footnoteApparatuses.length, 1);
    assert.equal(docState.grepRules.length, 1);
    assert.ok(docState.flows.biur);
    assert.equal(docState.masterPages.length, 1);
    assert.equal(docState.settings.pageWidthMm, 170);
    assert.equal(docState.settings.marginInsideMm, 24);
    assert.equal(docState.settings.columns, 2);
    assert.equal(docState.settings.drawColumnRule, true);
    assert.equal(docState.styles['default-body'].fontSizePt, 11.5);
    assert.equal(docState.flows.gemara[0].patch.alignment, 'Center');
    assert.equal(docState.flows.gemara.length, 2);
    assert.equal(frames.length, 1);
    assert.ok(Math.abs(frames[0].xMm - 25.4) < 0.01);
    assert.equal(cleanupCalled, true);

    assert.ok(describeAiIrOp({ op: 'set_columns', count: 2 }, 'he').includes('טורים'));
    assert.ok(describeAiIrOp({ op: 'set_columns', count: 2 }, 'en').includes('Columns'));
  });
});

describe('AI Assistant host bridge fallback', () => {
  test('provides safe disabled defaults in browser mode', async () => {
    const { getHostBridge } = await loadTsModule('packages/tok-ui/src/platform/hostBridge.ts');
    const host = getHostBridge();
    const cfg = await host.aiGetConfig();
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.provider, 'ollama');
    assert.equal(cfg.hasApiKey, false);

    const status = await host.aiTestConnection({ provider: 'ollama' });
    assert.equal(status.ok, false);
    assert.ok(status.error);

    await assert.rejects(() =>
      host.aiRunTask({ task: 'proofread', text: 'טקסט בדיקה' })
    );
    await assert.rejects(() =>
      host.aiPlanCommands({ userPrompt: 'תעמד', documentSnapshot: {} })
    );
  });
});

describe('AI Assistant modal DOM & security contracts', () => {
  test('renders both layout_ir and text_edit modes safely with apply buttons disabled initially', async () => {
    const dom = new JSDOM('<!doctype html><html dir="rtl" lang="he"><body></body></html>');
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
    globalThis.HTMLInputElement = dom.window.HTMLInputElement;
    globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;

    const { AiAssistantModal } = await loadTsModule('packages/tok-ui/src/components/AiAssistantModal.ts');
    const modal = new AiAssistantModal({
      onOpenSettings: () => {},
      onToast: () => {},
    });
    document.body.appendChild(modal.element);

    // Default to layout_ir when snapshot + executor callbacks are provided
    modal.show({
      sourceText: '<script>alert(1)</script> שלום',
      scopeLabel: 'פסקה פעילה',
      applyMode: 'paragraph',
      getDocumentSnapshot: () => ({ title: 'בדיקה' }),
      onApplyIrActions: () => ({ appliedCount: 0, failed: [] }),
      onApply: () => {},
    });

    const irApplyBtn = modal.element.querySelector('[data-focus-key="ai-ir-apply"]');
    assert.ok(irApplyBtn);
    assert.equal(irApplyBtn.disabled, true);
    assert.equal(modal.element.querySelectorAll('script').length, 0);

    // Switch to text_edit tab
    const textTab = modal.element.querySelector('[data-focus-key="ai-mode-text_edit"]');
    assert.ok(textTab);
    textTab.click();

    const applyBtn = modal.element.querySelector('[data-focus-key="ai-apply"]');
    assert.ok(applyBtn);
    assert.equal(applyBtn.disabled, true);
    const runBtn = modal.element.querySelector('[data-focus-key="ai-run"]');
    assert.ok(runBtn);
    assert.equal(runBtn.disabled, true);

    modal.hide();
  });

  test('SettingsModal keeps tok_ai_api_key out of localStorage fallback', () => {
    const src = fs.readFileSync(
      path.join(rootDir, 'packages/tok-ui/src/components/SettingsModal.ts'),
      'utf8'
    );
    assert.ok(src.includes("persistSetting('tok_ai_api_key', val, true)"));
    assert.ok(src.includes("removeSetting('tok_ai_api_key', true)"));
    assert.ok(src.includes('else if (!secret)'));
  });

  test('app.ts reads payload.actions for agent-ir-apply instead of event.actions', () => {
    const appSrc = fs.readFileSync(
      path.join(rootDir, 'packages/tok-ui/src/app.ts'),
      'utf8'
    );
    assert.ok(appSrc.includes("if (payload.type === 'agent-ir-apply')"));
    assert.ok(appSrc.includes('payload.actions'));
    assert.ok(!appSrc.includes('(event as { actions?:'));
  });

  test('aiIrExecutor maps coverSubtitle, coverBinding, color, rectoFolio, versoFolio, columnSpan, keepWithNext and includes rich snapshot fields', async () => {
    const { executeAiIrActions, buildAiDocumentSnapshot } = await loadTsModule(
      'packages/tok-ui/src/engine/aiIrExecutor.ts'
    );
    const docState = {
      title: 'בדיקה',
      templateType: 'prose',
      flows: { gemara: [{ id: 'g-1', styleId: 'default-body', text: 'שלום' }], rashi: [], tosafot: [], notes: [] },
      settings: {
        title: 'בדיקה',
        pageSize: 'A4',
        pageWidthMm: 210,
        pageHeightMm: 297,
        marginTopMm: 20,
        marginBottomMm: 20,
        marginInsideMm: 20,
        marginOutsideMm: 20,
        columns: 1,
        columnGapMm: 5,
        baselineGridPt: 14,
        baselineOffsetPt: 0,
        gematriaFormat: 'with-geresh',
        preflightStatus: 'clean',
      },
      styles: {},
      grepRules: [{ id: 'r1', name: 'Rule', pattern: 'a', enabled: true, format: {} }],
      footnoteApparatuses: [{ id: 'f1', name: 'Notes', numbering_style: 'HebrewGematria', columns: 2, column_gap_pt: 8, max_height_ratio: 0.4, draw_separator_rule: true }],
      masterPages: [{ id: 'mp1', name: 'Opener' }],
      frameOverrides: { 'frame-main': { columns: 2 } },
    };

    const res = executeAiIrActions(
      [
        { op: 'set_document_title', title: 'ספר חדש', coverSubtitle: 'חלק א', coverBinding: 'burgundy' },
        { op: 'set_page_numbering', enabled: true, method: 'hebrew-gematria', color: '#333333' },
        { op: 'set_running_header', enabled: true, rectoFolio: 'OuterMargin', versoFolio: 'Centered' },
        { op: 'update_style', styleId: 'heading-1', keepWithNext: true, columnSpan: 'SpanAllColumns' },
        { op: 'apply_paragraph_style', paraId: 'g-1', columnSpan: 'SpanAllColumns', trackingEm: 0.05 },
      ],
      {
        documentState: docState,
        activeFlowId: 'gemara',
        getDefaultSettings: () => docState.settings,
        applySettingsPatch: (patch) => { docState.settings = { ...docState.settings, ...patch }; },
        applyTemplate: () => {},
        applyFrameGeometry: () => {},
        getFlowParagraphs: (fid) => docState.flows[fid] || [],
        updateFlowParagraphs: (fid, paras) => { docState.flows[fid] = paras; },
        runCleanup: () => {},
      }
    );

    assert.equal(res.appliedCount, 5);
    assert.equal(res.failed.length, 0);
    assert.equal(docState.settings.coverSubtitle, 'חלק א');
    assert.equal(docState.settings.coverBinding, 'burgundy');
    assert.equal(docState.settings.pageNumbering.color, '#333333');
    assert.equal(docState.settings.runningHeader.rectoFolio, 'OuterMargin');
    assert.equal(docState.settings.runningHeader.versoFolio, 'Centered');
    assert.equal(docState.styles['heading-1'].keepWithNext, true);
    assert.equal(docState.flows.gemara[0].patch.columnSpan, 'SpanAllColumns');

    const snap = buildAiDocumentSnapshot({
      documentState: docState,
      activeFlowId: 'gemara',
      activePageIndex: 0,
      pageCount: 5,
    });
    assert.equal(snap.grepRules.length, 1);
    assert.equal(snap.footnoteApparatuses.length, 1);
    assert.equal(snap.masterPages.length, 1);
    assert.ok(snap.frameOverrides['frame-main']);
  });

  test('computeDiffStats counts added and removed words accurately', async () => {
    const { computeWordDiff, computeDiffStats } = await loadTsModule(
      'packages/tok-ui/src/components/AiAssistantModal.ts'
    );
    const diff = computeWordDiff('אחד שניים שלוש', 'אחד ארבע חמש שלוש');
    const stats = computeDiffStats(diff);
    assert.equal(stats.removedWords, 1);
    assert.equal(stats.addedWords, 2);
  });

  test('configure_footnote_apparatus persists placement and IR v3 ops execute cleanly', async () => {
    const { executeAiIrActions, computeIrDiffPreview } = await loadTsModule(
      'packages/tok-ui/src/engine/aiIrExecutor.ts'
    );
    const docState = {
      title: 'בדיקת IR v3',
      templateType: 'prose',
      flows: {
        gemara: [
          { id: 'p-1', styleId: 'default-body', text: 'אמר רבא אדמו"ר שליט"א בשם הגמרא.' },
          { id: 'p-2', styleId: 'heading-1', text: 'פרק ראשון' },
        ],
      },
      styles: {
        'default-body': { id: 'default-body', fontSizePt: 11, fontFamily: 'Frank Ruhl Libre' },
        'heading-1': { id: 'heading-1', fontSizePt: 16, fontFamily: 'Frank Ruhl Libre' },
      },
      settings: {
        title: 'בדיקת IR v3',
        pageSize: '17x24',
        pageWidthMm: 170,
        pageHeightMm: 240,
        marginTopMm: 20,
        marginBottomMm: 20,
        marginInsideMm: 22,
        marginOutsideMm: 18,
        columns: 1,
        columnGapMm: 5,
        baselineGridPt: 14,
        baselineOffsetPt: 0,
        gematriaFormat: 'with-geresh',
        preflightStatus: 'clean',
      },
      grepRules: [{ id: 'r1', name: 'parens', pattern: '\\([^)]+\\)', enabled: true, format: {} }],
    };

    const actions = [
      { op: 'configure_footnote_apparatus', id: 'fn-1', title: 'הערות', columns: 2, placement: 'EndOfSection' },
      { op: 'duplicate_style', sourceStyleId: 'default-body', targetStyleId: 'quote', name: 'ציטוט', fontSizePt: 10 },
      { op: 'set_paragraph_style_id', paraId: 'p-1', styleId: 'quote' },
      { op: 'find_and_replace', find: 'אדמו"ר', replace: 'אדמו״ר', isRegex: false },
      { op: 'toggle_grep_rule', id: 'r1', enabled: false },
      { op: 'add_preflight_waiver', code: 'LOW_DPI', reason: 'approved' },
      { op: 'set_gematria_format', format: 'talmudic' },
      { op: 'set_sidenote_margin_side', side: 'outer' },
      { op: 'apply_text_span_style', paraId: 'p-1', matchText: 'אמר רבא', fontWeight: 700 },
    ];

    const preview = computeIrDiffPreview(actions, docState, 'he');
    assert.equal(preview.length, actions.length);
    assert.ok(preview[3].before.includes('1'));

    const res = executeAiIrActions(actions, {
      documentState: docState,
      activeFlowId: 'gemara',
      getDefaultSettings: () => docState.settings,
      applySettingsPatch: (patch) => Object.assign(docState.settings, patch),
      applyTemplate: (tpl) => { docState.templateType = tpl; },
      applyFrameGeometry: () => {},
      getFlowParagraphs: (fid) => docState.flows[fid] || [],
      updateFlowParagraphs: (fid, paras) => { docState.flows[fid] = paras; },
      runCleanup: () => {},
    });

    assert.equal(res.appliedCount, actions.length);
    assert.equal(res.failed.length, 0);
    assert.equal(docState.footnoteApparatuses[0].placement, 'EndOfSection');
    assert.equal(docState.styles.quote.fontSizePt, 10);
    assert.equal(docState.flows.gemara[0].styleId, 'quote');
    assert.ok(docState.flows.gemara[0].text.includes('אדמו״ר'));
    assert.equal(docState.grepRules[0].enabled, false);
    assert.equal(docState.settings.preflightWaivers[0].code, 'LOW_DPI');
    assert.equal(docState.settings.gematriaFormat, 'talmudic');
    assert.equal(docState.settings.sidenoteMarginSide, 'outer');
    assert.equal(docState.flows.gemara[0].spans.length, 1);
  });

  test('sacredTextGuard detects Divine Name mutation, nikud drop, and length drift', async () => {
    const { verifySacredTextPreservation } = await loadTsModule(
      'packages/tok-ui/src/engine/sacredTextGuard.ts'
    );
    const clean = verifySacredTextPreservation('בְּרֵאשִׁית בָּרָא אֱלֹהִים', 'בְּרֵאשִׁית בָּרָא אֱלֹהִים.');
    assert.equal(clean.safe, true);

    const dropped = verifySacredTextPreservation('בְּרֵאשִׁית בָּרָא אֱלֹהִים', 'בראשית ברא אדם');
    assert.equal(dropped.safe, false);
    assert.ok(dropped.issues.some((i) => i.code === 'sacred_name_changed'));
    assert.ok(dropped.issues.some((i) => i.code === 'nikud_dropped'));
  });

  test('textChunker splits and rejoins long Hebrew text losslessly', async () => {
    const { splitTextIntoChunks, joinChunks } = await loadTsModule(
      'packages/tok-ui/src/engine/textChunker.ts'
    );
    const para = 'זוהי פסקה עברית לדוגמה לבדיקת פיצול טקסטים ארוכים. ';
    const longText = Array.from({ length: 12 }, (_, i) => `פרק ${i + 1}: ${para.repeat(4)}`).join('\n\n');
    const chunks = splitTextIntoChunks(longText, 700);
    assert.ok(chunks.length > 1);
    assert.equal(joinChunks(chunks), longText);
  });
});
