import test from 'node:test';
import assert from 'node:assert/strict';

import {
  documentRootToDocumentState,
  documentStateToDocumentRoot,
} from '../packages/tok-ui/dist/engine/documentBridge.js';
import {
  layoutToPageDescriptors,
} from '../packages/tok-ui/dist/engine/typesetBridge.js';

test('documentBridge round-trip preserves master_pages, sections, character_styles, keep_lines_together, typography policies, sidenotes, allow_row_split, and image props', () => {
  const inputRoot = {
    id: '01HQ0000000000000000000001',
    metadata: {
      title: 'ספר בדיקה מלא',
      author: 'TypesetOK',
      progression: 'Rtl',
      primary_language: 'he',
      schema_version: '1.0',
      document_settings: {
        templateType: 'prose',
      },
    },
    paragraph_styles: [
      {
        id: 'body',
        name: 'גוף',
        font_family: 'Frank Ruhl Libre',
        font_weight: 400,
        font_size_pt: 12,
        line_height_pt: 16.8,
        space_before_pt: 0,
        space_after_pt: 4,
        first_line_indent_pt: 12,
        alignment: 'Justified',
        ahalterm_stretch: 'AutoVariable',
        color: { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } },
        keep_with_next: false,
        orphan_control: 2,
        widow_control: 2,
        hyphenation_policy: 'MorphologicalSyllabic',
        optical_margin: { enabled: true, strength: 0.7 },
        last_line_constraint: { min_width_ratio: 0.4, min_words: 2 },
      },
    ],
    character_styles: [
      {
        id: 'emphasis',
        name: 'הדגשה',
        format: { font_weight: 700 },
      },
    ],
    master_pages: [
      {
        id: 'default',
        name: 'ראשי',
        suppress_running_header: false,
        suppress_page_number: false,
      },
      {
        id: 'two-column',
        name: 'דו-טורי',
        based_on: 'default',
        columns: 2,
        column_gap_pt: 14,
        suppress_running_header: false,
        suppress_page_number: false,
      },
    ],
    sections: [
      {
        id: '01HQ0000000000000000000010',
        name: 'מבוא',
        page_style: 'chapter-first',
        master_page_id: 'default',
        flows: [
          {
            id: 'main',
            flow_type: 'Main',
            paragraphs: [
              {
                id: '01HQ0000000000000000000100',
                index: 'a00000',
                style_id: 'body',
                text: 'פסקת מבוא עם תמונה והערת שוליים צידית.',
                style_patches: [
                  {
                    hyphenation_policy: 'MorphologicalSyllabic',
                    optical_margin: { enabled: true, strength: 0.5 },
                    last_line_constraint: { min_width_ratio: 0.5, min_words: 2 },
                  },
                ],
                overrides: {
                  force_page_break_before: false,
                  force_page_break_after: false,
                  force_odd_page_break_before: false,
                  keep_lines_together: true,
                },
                sidenotes: [
                  {
                    id: '01HQ0000000000000000000500',
                    anchor_char_offset: 5,
                    text: 'הערה צידית',
                  },
                ],
                image: {
                  asset_path: 'images/fig1.png',
                  width_pt: 120,
                  height_pt: 80,
                  intrinsic_width_px: 600,
                  intrinsic_height_px: 400,
                  wrap_mode: 'WrapLeft',
                  standoff_pt: 10,
                  rotation_deg: 15,
                  crop: { top: 0.1, right: 0.05, bottom: 0.1, left: 0.05 },
                  border: { width_pt: 1.5, color: '#334155', radius_pt: 4 },
                },
              },
            ],
          },
        ],
      },
      {
        id: '01HQ0000000000000000000020',
        name: 'גוף הספר',
        page_style: 'body',
        master_page_id: 'two-column',
        flows: [
          {
            id: 'main',
            flow_type: 'Main',
            paragraphs: [
              {
                id: '01HQ0000000000000000000200',
                index: 'a00001',
                style_id: 'body',
                text: 'טקסט עם טבלה מצורפת.',
                style_patches: [],
                table: {
                  rows: [
                    { cells: [{ text: 'א' }, { text: 'ב' }], is_header: true },
                    { cells: [{ text: 'ג' }, { text: 'ד' }] },
                  ],
                  col_widths: [0.3, 0.7],
                  rules: 'All',
                  repeat_header: true,
                  allow_row_split: true,
                },
              },
            ],
          },
        ],
      },
    ],
    track_changes_enabled: true,
  };

  const state = documentRootToDocumentState(inputRoot);
  const outRoot = documentStateToDocumentRoot(state);

  assert.equal(outRoot.master_pages?.length, 2, 'master_pages must survive round-trip');
  assert.equal(outRoot.master_pages[1].id, 'two-column');
  assert.equal(outRoot.sections.length, 2, 'multiple sections must survive round-trip');
  assert.equal(outRoot.sections[0].master_page_id, 'default');
  assert.equal(outRoot.sections[1].master_page_id, 'two-column');
  assert.equal(outRoot.character_styles.length, 1, 'character_styles must survive round-trip');
  assert.equal(outRoot.track_changes_enabled, true);

  const bodyStyle = outRoot.paragraph_styles.find((s) => s.id === 'body');
  assert.equal(bodyStyle.hyphenation_policy, 'MorphologicalSyllabic');
  assert.deepEqual(bodyStyle.optical_margin, { enabled: true, strength: 0.7 });
  assert.deepEqual(bodyStyle.last_line_constraint, { min_width_ratio: 0.4, min_words: 2 });

  const p1 = outRoot.sections[0].flows[0].paragraphs[0];
  assert.equal(p1.overrides?.keep_lines_together, true, 'keep_lines_together must survive round-trip');
  assert.equal(p1.style_patches[0].hyphenation_policy, 'MorphologicalSyllabic');
  assert.equal(p1.sidenotes?.length, 1, 'sidenotes must survive round-trip');
  assert.equal(p1.image?.rotation_deg, 15);
  assert.deepEqual(p1.image?.crop, { top: 0.1, right: 0.05, bottom: 0.1, left: 0.05 });
  assert.deepEqual(p1.image?.border, { width_pt: 1.5, color: '#334155', radius_pt: 4 });
  assert.equal(p1.image?.wrap_mode, 'WrapLeft');
  assert.equal(p1.image?.standoff_pt, 10);

  const p2 = outRoot.sections[1].flows[0].paragraphs[0];
  assert.equal(p2.table?.allow_row_split, true, 'allow_row_split must survive round-trip');
  assert.equal(p2.table?.repeat_header, true, 'repeat_header must survive round-trip');
});

test('typesetBridge renders image rotation, crop, border and allows frame overhang', () => {
  const descriptors = layoutToPageDescriptors([
    {
      page_index: 0,
      page_number_gematria: 'א׳',
      dimensions: { x: 0, y: 0, width: 481.89, height: 680.31 },
      frames: [
        {
          frame_id: 'f1',
          flow_id: 'main',
          rect: { x: 56.69, y: 56.69, width: 368.5, height: 566.93 },
          lines: [],
        },
      ],
      images: [
        {
          asset_path: 'images/sample.png',
          rect: { x: 100, y: 120, width: 100, height: 80 },
          intrinsic_width_px: 400,
          intrinsic_height_px: 320,
          effective_dpi_x: 288,
          effective_dpi_y: 288,
          rotation_deg: 22.5,
          crop: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 },
          border: { width_pt: 2, color: '#1e293b', radius_pt: 6 },
        },
      ],
    },
  ]);

  assert.equal(descriptors.length, 1);
  const html = descriptors[0].htmlContent;
  assert.match(html, /transform: rotate\(22\.50deg\)/);
  assert.match(html, /border: 2\.00pt solid #1e293b/);
  assert.match(html, /border-radius: 6\.00pt/);
  assert.match(html, /width: 125\.00%; height: 125\.00%/);
  assert.match(html, /overflow: visible;/);
});

test('documentBridge preserves track_changes_view, revisions, comments, and frame_graph', () => {
  const root = {
    id: '01HQ0000000000000000000002',
    metadata: {
      title: 'בדיקת מעקב שינויים ומסגרות',
      author: 'TypesetOK',
      progression: 'Rtl',
      primary_language: 'he',
      schema_version: '1.0',
    },
    paragraph_styles: [],
    character_styles: [],
    track_changes_enabled: true,
    track_changes_view: 'Markup',
    sections: [
      {
        id: '01HQ0000000000000000000030',
        name: 'סקשן',
        page_style: 'body',
        frame_graph: [
          {
            id: 'frame-1',
            page_index: 0,
            flow_id: 'main',
            rect: { x: 40, y: 50, width: 200, height: 300 },
            next_frame_id: 'frame-2',
          },
          {
            id: 'frame-2',
            page_index: 1,
            flow_id: 'main',
            rect: { x: 40, y: 50, width: 200, height: 300 },
            prev_frame_id: 'frame-1',
          },
        ],
        flows: [
          {
            id: 'main',
            flow_type: 'Main',
            paragraphs: [
              {
                id: '01HQ0000000000000000000300',
                index: 'a00000',
                style_id: 'default-body',
                text: 'טקסט לבדיקה',
                style_patches: [],
                revisions: [{ id: '01HQ0000000000000000000400', kind: 'Insert', author: 'a', timestamp: 1, start: 0, end: 4 }],
                comments: [{ id: '01HQ0000000000000000000401', anchor_start: 0, anchor_end: 4, author: 'a', timestamp: 1, text: 'הערה' }],
              },
            ],
          },
        ],
      },
    ],
  };

  const state = documentRootToDocumentState(root);
  const out = documentStateToDocumentRoot(state);
  assert.equal(out.track_changes_view, 'Markup');
  assert.equal(out.sections[0].frame_graph?.length, 2);
  assert.equal(out.sections[0].flows[0].paragraphs[0].revisions?.length, 1);
  assert.equal(out.sections[0].flows[0].paragraphs[0].comments?.length, 1);
});

test('typesetBridge glyphExact mode renders positioned glyph runs with combining marks and stretch', () => {
  const descriptors = layoutToPageDescriptors(
    [
      {
        page_index: 0,
        page_number_gematria: 'א׳',
        dimensions: { x: 0, y: 0, width: 480, height: 680 },
        frames: [
          {
            frame_id: 'f1',
            flow_id: 'main',
            rect: { x: 40, y: 40, width: 300, height: 500 },
            lines: [
              {
                line_index: 0,
                baseline_y: 16,
                height: 16,
                width: 100,
                text: 'בְּ ר',
                is_rtl: true,
                fonts: ['Frank Ruhl Libre'],
                glyphs: [
                  { glyph_id: 1, cluster: 0, x: 20, y: 0, width: 8, height: 12, character: 'ר', font_index: 0, stretch: 0.12 },
                  { glyph_id: 2, cluster: 2, x: 50, y: 0, width: 4, height: 12, character: ' ', font_index: 0 },
                  { glyph_id: 3, cluster: 3, x: 60, y: 0, width: 7, height: 12, character: 'ב', font_index: 0 },
                  { glyph_id: 4, cluster: 3, x: 60, y: 0, width: 0, height: 12, character: '\u05B0', font_index: 0 },
                ],
              },
            ],
          },
        ],
      },
    ],
    undefined,
    { glyphExact: true }
  );

  const html = descriptors[0].htmlContent;
  assert.match(html, /data-render-mode="glyph-exact"/);
  assert.match(html, /class="tok-glyph-run"/);
  assert.match(html, /scaleX\(1\.1200\)/);
  assert.ok(html.includes('ב\u05B0'), 'Combining mark must remain attached to its base letter');
});
