import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

let adapter;
let schemaMod;

before(async () => {
  adapter = await import('../packages/tok-story-editor/dist/model_adapter.js');
  schemaMod = await import('../packages/tok-story-editor/dist/schema.js');
});

describe('ProseMirror Model Adapter & Lossless Roundtrip', () => {
  test('buildOffsetMap maps BMP, Niqqud, Taamim, and surrogate pairs accurately', () => {
    const text = 'בְּרֵאשִׁית\u{1D11E}בָּרָא';
    const map = adapter.buildOffsetMap(text);
    const chars = Array.from(text);

    assert.equal(map.cpLength, chars.length);
    assert.equal(map.utf16Length, text.length);

    // Before surrogate pair (index 10 in codepoints = 10 in UTF-16)
    const idxOfSurrogate = chars.indexOf('\u{1D11E}');
    assert.equal(adapter.codepointToUtf16(map, idxOfSurrogate), idxOfSurrogate);
    // After surrogate pair (+1 codepoint = +2 UTF-16 units)
    assert.equal(adapter.codepointToUtf16(map, idxOfSurrogate + 1), idxOfSurrogate + 2);
    assert.equal(adapter.utf16ToCodepoint(map, idxOfSurrogate + 2), idxOfSurrogate + 1);
  });

  test('lossless roundtrip for Hebrew paragraphs with Niqqud, spans, Otzaria links, and patches', () => {
    const story = [
      {
        id: 'p1',
        styleId: 'gemara',
        text: 'בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם',
        spans: [
          { start: 0, end: 11, format: { fontWeight: 700, characterStyleId: 'bold-opening' } },
          {
            start: 12,
            end: 20,
            format: {
              italic: true,
              underline: true,
              color: '#112233',
              fontScale: 0.85,
              trackingEm: 0.04
            }
          },
          {
            start: 21,
            end: 30,
            format: {
              linkUrl: 'otzaria://book/1',
              linkMeta: {
                provider: 'otzaria',
                bookId: 123,
                bookTitle: 'בראשית רבה',
                sourceType: 'midrash',
                index: 5,
                matchedRef: 'בראשית א:א'
              }
            }
          }
        ],
        patch: {
          alignment: 'Justified',
          direction: 'Rtl',
          firstLineIndentPt: 14,
          spaceBeforePt: 6,
          spaceAfterPt: 4,
          hangFirstWordLines: 2,
          centerLastLine: true,
          columnSpan: 'SpanAllColumns',
          dropCap: {
            enabled: true,
            lines: 2,
            charactersCount: 1,
            wholeWord: true,
            fontWeight: 700,
            marginPt: 3
          }
        },
        pageBreakBefore: true
      }
    ];

    const doc = adapter.storyToDoc(story, schemaMod.storySchema);
    const roundtripped = adapter.docToStory(doc);

    assert.equal(roundtripped.length, 1);
    const p = roundtripped[0];
    assert.equal(p.id, 'p1');
    assert.equal(p.styleId, 'gemara');
    assert.equal(p.text, story[0].text);
    assert.equal(p.pageBreakBefore, true);
    assert.deepEqual(p.patch, story[0].patch);
    assert.equal(p.spans.length, 3);
    assert.deepEqual(p.spans[0], story[0].spans[0]);
    assert.deepEqual(p.spans[1], story[0].spans[1]);
    assert.deepEqual(p.spans[2], story[0].spans[2]);
  });

  test('lossless roundtrip for atomic blocks (image, ornament, blank page) and tables', () => {
    const story = [
      {
        id: 'img1',
        styleId: 'figure',
        text: '',
        image: {
          assetPath: 'assets/diagram.png',
          widthPt: 240,
          heightPt: 160,
          altText: 'תרשים',
          caption: 'איור 1'
        }
      },
      {
        id: 'orn1',
        styleId: 'ornament',
        text: '',
        ornament: {
          ornamentId: 'sep-01',
          widthPt: 80,
          heightPt: 18,
          placement: 'AfterParagraph',
          color: '#333333'
        }
      },
      {
        id: 'brk1',
        styleId: 'normal',
        text: '',
        isBlankPage: true
      },
      {
        id: 'tbl1',
        styleId: 'table',
        text: '',
        table: {
          colWidths: [120, 180],
          rules: 'All',
          repeatHeader: true,
          merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }],
          rows: [
            {
              isHeader: true,
              cells: [
                { text: 'כותרת ראשית', spans: [{ start: 0, end: 5, format: { fontWeight: 700 } }], alignment: 'Center' },
                { text: '' }
              ]
            },
            {
              cells: [
                { text: 'תא א', alignment: 'Right' },
                { text: 'תא ב', alignment: 'Left' }
              ]
            }
          ]
        }
      }
    ];

    const doc = adapter.storyToDoc(story, schemaMod.storySchema);
    const out = adapter.docToStory(doc);

    assert.equal(out.length, 4);
    assert.deepEqual(out[0].image, story[0].image);
    assert.deepEqual(out[1].ornament, story[1].ornament);
    assert.equal(out[2].isBlankPage, true);
    assert.deepEqual(out[3].table, story[3].table);
  });

  test('WeakMap cache returns identical StoryParagraph reference for unchanged PMNode', () => {
    const story = [
      { id: 'p1', styleId: 'normal', text: 'פסקה ראשונה' },
      { id: 'p2', styleId: 'normal', text: 'פסקה שנייה' }
    ];
    const doc = adapter.storyToDoc(story, schemaMod.storySchema);
    const first = adapter.docToStory(doc);
    const second = adapter.docToStory(doc);
    assert.equal(first[0], second[0]);
    assert.equal(first[1], second[1]);
  });

  test('selection mapping roundtrips single and cross-paragraph selections with surrogate pairs', () => {
    const story = [
      { id: 'p1', styleId: 'normal', text: 'א\u{1D11E}בג' },
      { id: 'p2', styleId: 'normal', text: 'דהו' }
    ];
    const doc = adapter.storyToDoc(story, schemaMod.storySchema);
    const sel = {
      paraId: 'p1',
      start: 2,
      end: 2,
      isCollapsed: false,
      anchorParaId: 'p1',
      anchorOffset: 2,
      focusParaId: 'p2',
      focusOffset: 1
    };
    const pmSel = adapter.storySelectionToPmSelection(doc, sel);
    assert.ok(pmSel);
    const back = adapter.pmSelectionToStorySelection(doc, pmSel);
    assert.deepEqual(back, sel);
  });
});
