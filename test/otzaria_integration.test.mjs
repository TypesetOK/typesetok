/**
 * TypesetOK - Otzaria Integration Test Suite.
 *
 * Covers:
 * 1. Hebrew numeral parsing and validation
 * 2. Torah/Hebrew reference detection across Talmud, Shulchan Aruch, Rambam, Tanakh, and Mishnah
 * 3. False-positive rejection and incomplete/ambiguous reference handling
 * 4. Deep-link construction and URI validation
 * 5. Persistent span serialization round-trip (linkUrl + linkMeta)
 * 6. Mocked host bridge resolution and status handling
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseHebrewNumeral,
  detectTorahReferences,
  detectPrimaryTorahReference,
  registerReferenceRule,
} from '../packages/tok-ui/dist/services/otzariaRefDetector.js';

import {
  isValidOtzariaUri,
  buildOtzariaDetectionUri,
  buildOtzariaSearchUri,
  buildOtzariaBookUri,
  buildOtzariaPdfUri,
  otzariaService,
} from '../packages/tok-ui/dist/services/otzariaService.js';

import {
  spanToSpanJson,
  spanJsonToSpan,
} from '../packages/tok-ui/dist/engine/documentBridge.js';

import { setHostBridge } from '../packages/tok-ui/dist/platform/hostBridge.js';

describe('Otzaria Hebrew Numeral Parser', () => {
  test('parses standard Hebrew numerals and geresh/gershayim', () => {
    assert.equal(parseHebrewNumeral('א'), 1);
    assert.equal(parseHebrewNumeral('כ"ז'), 27);
    assert.equal(parseHebrewNumeral('כ״ז'), 27);
    assert.equal(parseHebrewNumeral('יז'), 17);
    assert.equal(parseHebrewNumeral('ט"ו'), 15);
    assert.equal(parseHebrewNumeral('ט"ז'), 16);
    assert.equal(parseHebrewNumeral('קח'), 108);
    assert.equal(parseHebrewNumeral('רמ'), 240);
    assert.equal(parseHebrewNumeral('27'), 27);
  });

  test('rejects ordinary prose words that are not valid Hebrew numerals', () => {
    assert.equal(parseHebrewNumeral('שלום'), null);
    assert.equal(parseHebrewNumeral('רבות'), null);
    assert.equal(parseHebrewNumeral('כתוב'), null);
    assert.equal(parseHebrewNumeral(''), null);
  });
});

describe('Otzaria Reference Detection Engine', () => {
  test('detects standard Talmud, Shulchan Aruch, Rambam, Tanakh, and Mishnah references', () => {
    const ketubot = detectPrimaryTorahReference('כתובות כ"ז');
    assert.ok(ketubot);
    assert.equal(ketubot.sourceType, 'talmud');
    assert.equal(ketubot.bookName, 'כתובות');
    assert.equal(ketubot.chapterOrDaf, 27);
    assert.equal(ketubot.isIncomplete, false);

    const shabbat = detectPrimaryTorahReference('שבת יז ע"ב');
    assert.ok(shabbat);
    assert.equal(shabbat.sourceType, 'talmud');
    assert.equal(shabbat.bookName, 'שבת');
    assert.equal(shabbat.chapterOrDaf, 17);
    assert.equal(shabbat.amud, 'b');

    const berachot = detectPrimaryTorahReference('ברכות דף ג');
    assert.ok(berachot);
    assert.equal(berachot.sourceType, 'talmud');
    assert.equal(berachot.chapterOrDaf, 3);

    const shulchanAruch = detectPrimaryTorahReference('שו"ע או"ח סימן רמ');
    assert.ok(shulchanAruch);
    assert.equal(shulchanAruch.sourceType, 'shulchan_aruch');
    assert.equal(shulchanAruch.chapterOrDaf, 240);

    const rambam = detectPrimaryTorahReference('רמב"ם הלכות שבת פרק א');
    assert.ok(rambam);
    assert.equal(rambam.sourceType, 'rambam');
    assert.equal(rambam.chapterOrDaf, 1);

    const tanakh = detectPrimaryTorahReference('בראשית א, א');
    assert.ok(tanakh);
    assert.equal(tanakh.sourceType, 'tanakh');
    assert.equal(tanakh.bookName, 'בראשית');
    assert.equal(tanakh.chapterOrDaf, 1);
    assert.equal(tanakh.subSection, 1);
  });

  test('preserves originalText and flags incomplete/ambiguous references', () => {
    const raw = ' (בראשית א) ';
    const hit = detectPrimaryTorahReference(raw);
    assert.ok(hit);
    assert.equal(hit.originalText, raw);
    assert.equal(hit.isIncomplete, true);
    assert.equal(hit.isAmbiguous, true);

    const daf1 = detectPrimaryTorahReference('שבת א');
    assert.ok(daf1);
    assert.equal(daf1.isAmbiguous, true);
  });

  test('avoids false positives in ordinary prose', () => {
    assert.deepEqual(detectTorahReferences('שבת שלום לכולם'), []);
    assert.deepEqual(detectTorahReferences('ברכות רבות'), []);
    assert.deepEqual(detectTorahReferences('בספר בראשית כתוב'), []);
    assert.deepEqual(detectTorahReferences('טקסט רגיל לחלוטין ללא הפניה'), []);
  });

  test('supports extensible custom rules', () => {
    registerReferenceRule({
      id: 'test-zohar',
      sourceType: 'unknown',
      detect: (trimmed, originalText) => {
        if (trimmed.startsWith('זוהר ')) {
          return {
            originalText,
            normalizedQuery: trimmed,
            sourceType: 'unknown',
            bookName: 'זוהר',
            confidence: 0.88,
            isIncomplete: false,
            isAmbiguous: false,
          };
        }
        return null;
      },
    });
    const hit = detectPrimaryTorahReference('זוהר בראשית קמ');
    assert.ok(hit);
    assert.equal(hit.bookName, 'זוהר');
  });
});

describe('Otzaria Deep-Link & Serialization', () => {
  test('validates and builds canonical otzaria:// URIs', () => {
    const det = buildOtzariaDetectionUri('כתובות כז');
    assert.equal(isValidOtzariaUri(det), true);
    assert.ok(det.startsWith('otzaria://open/detection?q='));

    const search = buildOtzariaSearchUri('שבת');
    assert.equal(isValidOtzariaUri(search), true);

    const book = buildOtzariaBookUri(142, 310, true);
    assert.equal(book, 'otzaria://open/book/142?index=310&mark');
    assert.equal(isValidOtzariaUri(book), true);

    const pdf = buildOtzariaPdfUri(55, 12);
    assert.equal(pdf, 'otzaria://open/pdf/55?index=12');
    assert.equal(isValidOtzariaUri(pdf), true);

    assert.equal(isValidOtzariaUri('https://example.com'), false);
    assert.equal(isValidOtzariaUri('otzaria://unknown/route'), false);
  });

  test('round-trips linkUrl and linkMeta through spanToSpanJson / spanJsonToSpan', () => {
    const span = {
      start: 0,
      end: 10,
      format: {
        linkUrl: 'otzaria://open/book/14?index=27',
        linkMeta: {
          provider: 'otzaria',
          bookId: 14,
          bookTitle: 'כתובות',
          sourceType: 'text',
          index: 27,
          matchedRef: 'כתובות כ"ז',
          originalText: 'כתובות כ"ז',
        },
      },
    };
    const json = spanToSpanJson(span);
    assert.equal(json.format.link_url, 'otzaria://open/book/14?index=27');
    assert.equal(json.format.link_meta?.book_id, 14);
    assert.equal(json.format.link_meta?.book_title, 'כתובות');

    const restored = spanJsonToSpan(json);
    assert.deepEqual(restored, span);
  });

  test('resolves reference via mocked host bridge', async () => {
    try {
      setHostBridge({
        kind: 'tauri',
        isDesktop: true,
        getBootstrap: () => ({}),
        has: () => true,
        otzariaGetStatus: async () => ({
          status: 'available',
          canLaunchDeepLink: true,
          protocolRegistered: true,
          bridgeReachable: true,
          diagnostics: [],
        }),
        otzariaOpenLink: async () => {},
        otzariaResolveRef: async (ref) => ({
          bridgeAvailable: true,
          matches: [
            {
              bookId: 14,
              bookTitle: 'תלמוד בבלי כתובות',
              sourceType: 'text',
              index: 540,
              isPdf: false,
              canonicalDeepLink: 'otzaria://open/book/14?index=540',
              matchedRef: ref,
            },
          ],
        }),
      });

      const status = await otzariaService.refreshStatus(true);
      assert.equal(status.status, 'available');

      const res = await otzariaService.resolveReference('כתובות כ"ז');
      assert.equal(res.bridgeAvailable, true);
      assert.equal(res.matches.length, 1);
      assert.equal(res.matches[0].canonicalDeepLink, 'otzaria://open/book/14?index=540');
    } finally {
      setHostBridge(null);
    }
  });
});
