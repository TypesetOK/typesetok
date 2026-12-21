import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  VECTOR_ORNAMENTS,
  ORNAMENT_COLOR_PRESETS,
  getFootnoteSeparatorOrnaments,
  getVectorOrnamentAspectRatio,
  renderInlineOrnamentSvg,
  storyToDoc,
  docToStory
} from '../packages/tok-story-editor/dist/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function extractRustOrnaments(rsContent) {
  const entries = new Map();
  const re = /id:\s*"([^"]+)"[\s\S]*?svg:\s*r#"([\s\S]*?)"#/g;
  let m;
  while ((m = re.exec(rsContent)) !== null) {
    entries.set(m[1], m[2].trim());
  }
  return entries;
}

describe('Vector divider ornaments', () => {
  it('defines 12 unique vector divider ornaments with zero Unicode dingbats or emojis', () => {
    assert.equal(VECTOR_ORNAMENTS.length, 12);
    const ids = new Set();
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2500}-\u{257F}]/u;
    for (const orn of VECTOR_ORNAMENTS) {
      assert.ok(!ids.has(orn.id), `duplicate ornament id: ${orn.id}`);
      ids.add(orn.id);
      assert.ok(orn.labelHe.length > 0);
      assert.ok(orn.labelEn.length > 0);
      assert.ok(orn.defaultWidthPt > 0 && orn.defaultHeightPt > 0);
      assert.ok(!emojiRe.test(orn.labelHe), `emoji/symbol in labelHe: ${orn.id}`);
      assert.ok(!emojiRe.test(orn.labelEn), `emoji/symbol in labelEn: ${orn.id}`);
      assert.ok(!emojiRe.test(orn.svg), `emoji/symbol in svg: ${orn.id}`);
    }
    for (const preset of ORNAMENT_COLOR_PRESETS) {
      assert.match(preset.value, /^#[0-9a-fA-F]{6}$/);
    }
  });

  it('keeps exact 1:1 SVG parity between TypeScript and Rust tok-pdf', () => {
    const rsPath = path.join(REPO_ROOT, 'crates/tok-pdf/src/ornament.rs');
    const rsSource = fs.readFileSync(rsPath, 'utf8');
    const rustMap = extractRustOrnaments(rsSource);

    for (const orn of VECTOR_ORNAMENTS) {
      const rustSvg = rustMap.get(orn.id);
      assert.ok(rustSvg, `Missing ornament "${orn.id}" in crates/tok-pdf/src/ornament.rs`);
      assert.equal(
        rustSvg,
        orn.svg.trim(),
        `SVG mismatch between TS and Rust for ornament "${orn.id}"`
      );
    }
  });

  it('ensures every SVG primitive has explicit fill or stroke for SvgVectorCompiler', () => {
    const primRe = /<(path|circle|ellipse|rect|line|polygon|polyline)\b([^>]*)\/?>/g;
    for (const orn of VECTOR_ORNAMENTS) {
      assert.match(orn.svg, /viewBox="0 0 \d+(\.\d+)? \d+(\.\d+)?"/, `missing viewBox on ${orn.id}`);
      let count = 0;
      let m;
      while ((m = primRe.exec(orn.svg)) !== null) {
        count++;
        const attrs = m[2];
        const hasFill = /\bfill="[^"]+"/.test(attrs);
        const hasStroke = /\bstroke="[^"]+"/.test(attrs);
        assert.ok(
          hasFill || hasStroke,
          `Element <${m[1]}> in "${orn.id}" lacks explicit fill or stroke attribute`
        );
      }
      assert.ok(count > 0, `No vector primitives found in "${orn.id}"`);
    }
  });

  it('exposes footnote separator ornaments and valid aspect ratios', () => {
    const sep = getFootnoteSeparatorOrnaments();
    assert.ok(sep.length >= 4);
    for (const orn of sep) {
      const ratio = getVectorOrnamentAspectRatio(orn.id);
      assert.ok(Number.isFinite(ratio) && ratio > 1, `bad aspect ratio for ${orn.id}`);
      const rendered = renderInlineOrnamentSvg(orn.id, { width: '120pt', height: '11pt', className: 'test-svg' });
      assert.match(rendered, /preserveAspectRatio="xMidYMid meet"/);
      assert.match(rendered, /width="120pt"/);
      assert.match(rendered, /height="11pt"/);
    }
  });

  it('round-trips ornament alignment, placement, spacing, size, and color via ProseMirror adapter', () => {
    const original = [
      {
        id: 'p-1',
        text: 'פסקה ראשונה',
        styleId: 'default-body',
        spans: []
      },
      {
        id: 'orn-1',
        text: '',
        styleId: 'default-body',
        spans: [],
        ornament: {
          ornamentId: 'laurel_divider',
          placement: 'SectionFooterVignette',
          alignment: 'Right',
          widthPt: 210,
          heightPt: 28,
          spaceBeforePt: 14,
          spaceAfterPt: 10,
          color: '#7A2E2A'
        },
        patch: {
          alignment: 'Right',
          spaceBeforePt: 14,
          spaceAfterPt: 10
        }
      }
    ];

    const doc = storyToDoc(original);
    const restored = docToStory(doc);
    assert.equal(restored.length, 2);
    assert.deepEqual(restored[1].ornament, original[1].ornament);
  });

  it('removes duplicate divider card from typography tab and legacy glyph insertion in picker', () => {
    const inspector = fs.readFileSync(
      path.join(REPO_ROOT, 'packages/tok-ui/src/components/ContextualInspector.ts'),
      'utf8'
    );
    const typographyBlock = inspector.slice(
      inspector.indexOf('private appendTypographySection('),
      inspector.indexOf('private appendStyleTokenCard(')
    );
    assert.ok(
      !typographyBlock.includes('appendSectionDividerCard'),
      'appendTypographySection must not duplicate appendSectionDividerCard'
    );

    const appSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'packages/tok-ui/src/app.ts'),
      'utf8'
    );
    const pickerBlock = appSrc.slice(
      appSrc.indexOf('private openOrnamentsPicker():'),
      appSrc.indexOf('private get textStatsModal():')
    );
    assert.ok(
      !pickerBlock.includes("createStoryParagraph('\u2756'"),
      'openOrnamentsPicker must not insert plain Unicode glyph paragraph'
    );

    const paginatorSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'packages/tok-ui/src/engine/FlowPaginator.ts'),
      'utf8'
    );
    assert.ok(paginatorSrc.includes('renderInlineOrnamentSvg(orn.ornamentId'));
    assert.ok(paginatorSrc.includes('footnoteSeparatorOrnament'));
  });
});
