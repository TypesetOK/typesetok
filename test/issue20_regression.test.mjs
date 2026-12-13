import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

let esbuildMod = null;
async function loadTs(relPath) {
  esbuildMod ||= await import('esbuild');
  const os = await import('node:os');
  const outfile = path.join(
    os.tmpdir(),
    `tok-test-${process.pid}-${relPath.replace(/[^a-zA-Z0-9]+/g, '_')}-${Date.now()}.mjs`
  );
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
  const mod = await import(pathToFileURL(outfile).href);
  try { fs.unlinkSync(outfile); } catch {}
  return mod;
}

describe('Issue #20 Runtime Regression Tests', () => {
  describe('Template-Specific Flows & StructureBar Metadata', () => {
    it('provides authentic default flows for all template types', async () => {
      const { getDefaultFlowsForTemplate } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
      const mikraot = getDefaultFlowsForTemplate('mikraot');
      assert.ok(mikraot.gemara.length > 0, 'Mikraot has Torah verses');
      assert.ok(mikraot.rashi.length > 0, 'Mikraot has Rashi');
      assert.ok(mikraot.tosafot.length > 0, 'Mikraot has Targum');
      assert.ok(mikraot.notes.length > 0, 'Mikraot has Ramban/commentary');

      const notes = getDefaultFlowsForTemplate('notes');
      assert.ok(notes.gemara.length > 0, 'Notes template has main text');
      assert.ok(notes.notes.length > 0, 'Notes template has footnotes');

      const bulletin = getDefaultFlowsForTemplate('bulletin');
      assert.ok(bulletin.gemara.length > 0, 'Bulletin has main article');
      assert.ok(bulletin.rashi.length > 0, 'Bulletin has secondary column');
      assert.ok(bulletin.notes.length > 0, 'Bulletin has sidebar notices');

      const blank = getDefaultFlowsForTemplate('blank');
      assert.equal(blank.gemara.length, 1, 'Blank has clean initial page');
      assert.equal(blank.gemara[0].text, '', 'Blank text is empty');
    });

    it('returns template-specific metadata for StructureBar tabs', async () => {
      const { getFlowsForTemplate } = await loadTs('packages/tok-ui/src/engine/FlowPaginator.ts');
      const mikraotItems = getFlowsForTemplate('mikraot');
      assert.ok(mikraotItems.some((f) => f.name.includes('מקרא')), 'Includes Mikra');
      assert.ok(mikraotItems.some((f) => f.name.includes('תרגום')), 'Includes Targum');

      const notesItems = getFlowsForTemplate('notes');
      assert.equal(notesItems.length, 2, 'Notes template has 2 flows');
      assert.ok(notesItems.some((f) => f.name === 'טקסט ראשי'));

      const bulletinItems = getFlowsForTemplate('bulletin');
      assert.equal(bulletinItems.length, 3, 'Bulletin has 3 flows');
    });
  });

  describe('Live Formatting Rendering & Flow Normalization', () => {
    it('renderLineText sanitizes and renders safe formatting tags and drop caps', async () => {
      const { renderLineText } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');
      const formatted = renderLineText('זהו <b>טקסט מודגש</b> וגם <span>מעוצב</span>');
      assert.ok(formatted.includes('<b>טקסט מודגש</b>'), 'Renders bold tag');
      assert.ok(formatted.includes('<span>מעוצב</span>'), 'Renders span tag');

      const dropCap = renderLineText('גמרא. מאימתי קורין', true);
      assert.ok(dropCap.includes('class="tok-opening-word"'), 'Highlights opening word as drop cap');
    });

    it('formatEngineFont accurately extracts bold weights', async () => {
      const { formatEngineFont } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');
      const boldFont = formatEngineFont('Frank Ruhl Libre Bold', true);
      assert.equal(boldFont.fontWeight, 700);
      assert.ok(boldFont.fontFamily.includes('Frank Ruhl Libre'));
    });

    it('Flow id main is normalized to gemara in layoutToPageDescriptors', async () => {
      const { layoutToPageDescriptors } = await loadTs('packages/tok-ui/src/engine/typesetBridge.ts');
      const dummyLayout = [{
        page_number: 1,
        recto: false,
        frames: [{
          frame_id: 'frame_1_main',
          flow_id: 'main',
          rect: { x: 10, y: 10, width: 200, height: 300 },
          lines: []
        }]
      }];
      const descriptors = layoutToPageDescriptors(dummyLayout);
      assert.equal(descriptors.length, 1);
      assert.ok(descriptors[0].htmlContent.includes('data-flow-id="gemara"'), 'typesetBridge normalizes flow_id "main" to "gemara"');
    });
  });
});
