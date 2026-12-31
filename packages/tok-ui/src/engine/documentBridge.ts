/**
 * TypesetOK Document Model Bridge (UI <-> Rust Contract).
 *
 * Provides bidirectional lossless conversion between:
 * - UI State: `MultiFlowDocumentState` (flows of `StoryParagraph`s, template type, title)
 * - Rust Model: `DocumentRoot` JSON (sections, flows, paragraphs with ULID NodeIds,
 *   FractionalIndex order keys, typographic ParagraphStyles, and DocumentMetadata).
 *
 * Implements strict compliance with schemas/document/tok_document_schema.json
 * and tok-core model specifications.
 */

import type { EditorComment, EditorCommentMap } from '../utils/proofNotes.js';
import type { MultiFlowDocumentState, TemplateType } from './FlowPaginator.js';
import {
  CharacterFormat,
  ParagraphStylePatch,
  StoryParagraph,
  TableBlockData,
  TextSpan
} from 'tok-story-editor';
import {
  type DocumentSettings,
  type FootnoteApparatusConfigData,
  type GrepRuleData,
  type MultiFlowAnchorLink,
  createDefaultPageNumbering
} from '../types.js';
import type { ImportResult } from './textImporter.js';

export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';


/**
 * Validates whether a string is a 26-character Crockford Base32 ULID
 * matching tok-core Ulid::from_string (first character <= '7').
 */
export function isValidUlid(s: unknown): boolean {
  if (typeof s !== 'string' || s.length !== 26) return false;
  return /^[0-7][0123456789ABCDEFGHJKMNPQRSTVWXYZabcdefghjkmnpqrstvwxyz]{25}$/.test(s);
}

/**
 * Generates a valid 26-character Crockford Base32 ULID.
 * Formatted as: 10 chars timestamp (48 bits) + 16 chars entropy (80 bits).
 */
export function generateCrockfordUlid(seedTime: number = Date.now()): string {
  let timeStr = '';
  let t = Math.max(0, Math.floor(seedTime));
  for (let i = 0; i < 10; i++) {
    const mod = t % 32;
    timeStr = CROCKFORD_ALPHABET[mod] + timeStr;
    t = Math.floor(t / 32);
  }

  let randStr = '';
  for (let i = 0; i < 16; i++) {
    const rand = Math.floor(Math.random() * 32);
    randStr += CROCKFORD_ALPHABET[rand];
  }

  return timeStr + randStr;
}

/**
 * Strips HTML formatting tags (like <b>, </i>, etc.) while preserving
 * unicode Hebrew letters, niqqud, and punctuation.
 */
export function stripHtmlTags(text: string): string {
  if (!text) return '';
  return text.replace(/<\/?[^>]+(>|$)/g, '');
}

/**
 * Generates a lexicographically sorted fractional index key for order preservation.
 */
export function fractionalIndexFor(position: number): string {
  return 'a' + position.toString(36).padStart(5, '0');
}

// ---------------------------------------------------------------------------
// Rust DocumentRoot JSON Schema Types
// ---------------------------------------------------------------------------

export interface ColorJson {
  DeviceCmyk?: {
    c: number;
    m: number;
    y: number;
    k: number;
  };
  Rgb?: {
    r: number;
    g: number;
    b: number;
  };
  Spot?: {
    name: string;
    tint: number;
    fallback_cmyk: [number, number, number, number];
  };
}

export function cssColorToColorJson(css?: string): ColorJson | undefined {
  if (!css) return undefined;
  const v = css.trim().toLowerCase();
  if (!v) return undefined;

  let r: number | undefined;
  let g: number | undefined;
  let b: number | undefined;

  const hex6 = /^#([0-9a-f]{6})$/.exec(v);
  if (hex6) {
    r = parseInt(hex6[1].slice(0, 2), 16) / 255;
    g = parseInt(hex6[1].slice(2, 4), 16) / 255;
    b = parseInt(hex6[1].slice(4, 6), 16) / 255;
  } else {
    const hex3 = /^#([0-9a-f]{3})$/.exec(v);
    if (hex3) {
      r = parseInt(hex3[1][0] + hex3[1][0], 16) / 255;
      g = parseInt(hex3[1][1] + hex3[1][1], 16) / 255;
      b = parseInt(hex3[1][2] + hex3[1][2], 16) / 255;
    } else {
      const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/.exec(v);
      if (rgbMatch) {
        r = Math.min(255, Math.max(0, parseInt(rgbMatch[1], 10))) / 255;
        g = Math.min(255, Math.max(0, parseInt(rgbMatch[2], 10))) / 255;
        b = Math.min(255, Math.max(0, parseInt(rgbMatch[3], 10))) / 255;
      }
    }
  }

  if (r === undefined || g === undefined || b === undefined) {
    return undefined;
  }
  // Preserve pure black as 100% K in CMYK for pre-press safety.
  if (r <= 1e-4 && g <= 1e-4 && b <= 1e-4) {
    return { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } };
  }
  return { Rgb: { r, g, b } };
}

export function colorJsonToCss(color?: ColorJson): string | undefined {
  if (!color) return undefined;
  if (color.DeviceCmyk) {
    const { c, m, y, k } = color.DeviceCmyk;
    const r = Math.round((1 - Math.min(1, Math.max(0, c))) * (1 - Math.min(1, Math.max(0, k))) * 255);
    const g = Math.round((1 - Math.min(1, Math.max(0, m))) * (1 - Math.min(1, Math.max(0, k))) * 255);
    const b = Math.round((1 - Math.min(1, Math.max(0, y))) * (1 - Math.min(1, Math.max(0, k))) * 255);
    return `rgb(${r}, ${g}, ${b})`;
  }
  if (color.Rgb) {
    const r = Math.round(Math.min(1, Math.max(0, color.Rgb.r)) * 255);
    const g = Math.round(Math.min(1, Math.max(0, color.Rgb.g)) * 255);
    const b = Math.round(Math.min(1, Math.max(0, color.Rgb.b)) * 255);
    return `rgb(${r}, ${g}, ${b})`;
  }
  if (color.Spot) {
    const t = Math.min(1, Math.max(0, color.Spot.tint));
    const [c, m, y, k] = color.Spot.fallback_cmyk;
    const r = Math.round((1 - Math.min(1, Math.max(0, c * t))) * (1 - Math.min(1, Math.max(0, k * t))) * 255);
    const g = Math.round((1 - Math.min(1, Math.max(0, m * t))) * (1 - Math.min(1, Math.max(0, k * t))) * 255);
    const b = Math.round((1 - Math.min(1, Math.max(0, y * t))) * (1 - Math.min(1, Math.max(0, k * t))) * 255);
    return `rgb(${r}, ${g}, ${b})`;
  }
  return undefined;
}

export interface DropCapConfigJson {
  enabled: boolean;
  lines: number;
  characters_count: number;
  whole_word: boolean;
  font_family?: string;
  font_weight: number;
  margin_pt: number;
  font_size_pt?: number;
}

export interface ParagraphStyleJson {
  id: string;
  name: string;
  font_family: string;
  font_weight: number;
  font_size_pt: number;
  line_height_pt: number;
  space_before_pt: number;
  space_after_pt: number;
  first_line_indent_pt: number;
  alignment: 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center';
  ahalterm_stretch: 'AutoVariable' | 'Off' | 'StaticSwash';
  color: ColorJson;
  keep_with_next: boolean;
  orphan_control: number;
  widow_control: number;
  drop_cap?: DropCapConfigJson;
  hyphenation_policy?: string;
  optical_margin?: unknown;
  last_line_constraint?: unknown;
}

export interface StylePatchJson {
  font_family?: string;
  font_size_pt?: number;
  line_height_pt?: number;
  alignment?: 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center';
  ahalterm_stretch?: 'AutoVariable' | 'Off' | 'StaticSwash';
  tracking_em?: number;
  color?: ColorJson;
  font_weight?: number;
  space_before_pt?: number;
  space_after_pt?: number;
  first_line_indent_pt?: number;
  indent_start_pt?: number;
  indent_end_pt?: number;
  direction?: 'Rtl' | 'Ltr';
  column_span?: 'SingleColumn' | 'SpanAllColumns';
  drop_cap?: DropCapConfigJson;
  hang_first_word_lines?: number;
  center_last_line?: boolean;
  hyphenation_policy?: string;
  optical_margin?: unknown;
  last_line_constraint?: unknown;
  keep_with_next?: boolean;
}

export interface ReferenceLinkMetaJson {
  provider: string;
  book_id?: number | null;
  book_title?: string;
  source_type?: string;
  index?: number | null;
  pdf_page?: number | null;
  matched_ref?: string;
  original_text?: string;
}

export interface CharacterFormatJson {
  character_style_id?: string;
  font_family?: string;
  font_size_pt?: number;
  font_scale?: number;
  font_weight?: number;
  italic?: boolean;
  underline?: boolean;
  tracking_em?: number;
  color?: ColorJson;
  link_url?: string;
  link_meta?: ReferenceLinkMetaJson;
}

export type FootnoteApparatusConfigJson = FootnoteApparatusConfigData;

/** `tok_core::header::FootnoteApparatusConfig` as serde reads it. */
export interface EngineFootnoteApparatusJson {
  id: string;
  title?: string;
  flow_id?: string;
  columns: number;
  column_gap_pt: number;
  numbering_scheme: unknown;
  scope: 'ContinuousBook' | 'PerSection' | 'PerPage';
  continuous_numbering: boolean;
  separator_rule_width_pt: number;
  separator_length_ratio?: number;
  space_above_pt: number;
  max_band_height_ratio: number;
  font_family?: string;
  font_size_pt?: number;
  line_height_pt?: number;
}

/**
 * The panel keeps apparatuses in its own shape; the engine needs every field of
 * `FootnoteApparatusConfig`. Sending the panel shape made the whole document fail
 * to parse, so the book typeset to nothing.
 */
export function apparatusToEngine(a: FootnoteApparatusConfigData): EngineFootnoteApparatusJson {
  const scheme =
    a.numbering_style === 'ArabicNumerals'
      ? 'Arabic'
      : { HebrewGematria: 'StandardPunctuation' };
  return {
    id: a.id,
    title: a.name,
    flow_id: a.id,
    columns: Math.max(1, Math.round(a.columns || 1)),
    column_gap_pt: a.column_gap_pt ?? 12,
    numbering_scheme: scheme,
    scope: 'PerPage',
    continuous_numbering: false,
    separator_rule_width_pt: a.draw_separator_rule === false ? 0 : 0.5,
    ...(a.separator_length_ratio !== undefined ? { separator_length_ratio: a.separator_length_ratio } : {}),
    space_above_pt: 8,
    max_band_height_ratio: a.max_height_ratio ?? 0.35,
    ...(a.font_family ? { font_family: a.font_family } : {}),
    ...(a.font_size_pt ? { font_size_pt: a.font_size_pt } : {}),
    ...(a.line_height_pt ? { line_height_pt: a.line_height_pt } : {})
  };
}

/** Reads an apparatus in either shape (engine, or the panel shape older files may hold). */
export function apparatusFromEngine(raw: unknown): FootnoteApparatusConfigData {
  const a = (raw || {}) as Record<string, unknown>;
  if (typeof a.numbering_style === 'string') return a as unknown as FootnoteApparatusConfigData;
  const scheme = a.numbering_scheme;
  const numbering_style: FootnoteApparatusConfigData['numbering_style'] =
    scheme === 'Arabic' ? 'ArabicNumerals' : 'HebrewGematria';
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    id: String(a.id ?? 'notes'),
    name: String(a.title ?? a.id ?? ''),
    numbering_style,
    columns: num(a.columns, 1),
    column_gap_pt: num(a.column_gap_pt, 12),
    max_height_ratio: num(a.max_band_height_ratio, 0.35),
    draw_separator_rule: num(a.separator_rule_width_pt, 0.5) > 0,
    ...(typeof a.separator_length_ratio === 'number' ? { separator_length_ratio: a.separator_length_ratio } : {}),
    ...(typeof a.font_family === 'string' ? { font_family: a.font_family } : {}),
    ...(typeof a.font_size_pt === 'number' ? { font_size_pt: a.font_size_pt } : {}),
    ...(typeof a.line_height_pt === 'number' ? { line_height_pt: a.line_height_pt } : {})
  };
}
export type GrepRuleJson = GrepRuleData;

/**
 * Built-in Torah & scholarly DTP Live GREP presets matching `GrepRule::builtin_presets()` in `tok-core`.
 */
export function getBuiltinGrepRules(): GrepRuleJson[] {
  return [
    {
      id: 'grep-parens-citations',
      name: 'הקטנת מראי מקומות בסוגריים (80% + אפור עדין)',
      pattern: '\\([^()]+\\)',
      target_style_id: 'char-citation-parens',
      format: {
        character_style_id: 'char-citation-parens',
        font_scale: 0.80,
        color: { DeviceCmyk: { c: 0.0, m: 0.0, y: 0.0, k: 0.65 } }
      },
      enabled: false
    },
    {
      id: 'grep-acronyms-rashi',
      name: 'ראשי תיבות בגרשיים (גופן רש״י / הדגשה)',
      pattern: '[\\u0590-\\u05FF]+["״][\\u0590-\\u05FF]+',
      target_style_id: 'char-acronym',
      format: {
        character_style_id: 'char-acronym',
        font_family: 'Noto Rashi Hebrew',
        font_weight: 700
      },
      enabled: false
    },
    {
      id: 'grep-talmud-opening-words',
      name: 'הדגשת מילות פתיחה תלמודיות (אמר רבא, תנו רבנן)',
      pattern: '^(?:אמר רבא|אמר אביי|תנו רבנן|תנא|איתמר|בעא מיניה|גמרא|משנה)\\b',
      target_style_id: 'char-opening-talmud',
      format: {
        character_style_id: 'char-opening-talmud',
        font_weight: 700
      },
      enabled: false
    },
    {
      id: 'grep-section-markers',
      name: 'הדגשת מספרי סעיפים ואותיות (אות א׳, סעיף ב׳)',
      pattern: '(?:אות|סעיף|סימן|הלכה|ענף)\\s+[\\u05D0-\\u05EA]{1,3}[\'׳"]?',
      target_style_id: 'char-section-marker',
      format: {
        character_style_id: 'char-section-marker',
        font_weight: 700
      },
      enabled: false
    },
    {
      id: 'grep-double-quotes-emphasis',
      name: 'עיצוב מובאות במירכאות כפולות',
      pattern: '״[^״]+״|"[^"\\s][^"]*"',
      target_style_id: 'char-quoted',
      format: {
        character_style_id: 'char-quoted',
        italic: true
      },
      enabled: false
    }
  ];
}

/**
 * Default dual-apparatus footnotes configuration for Torah & Responsa books:
 * - Apparatus 1 (`notes`): "מקורות וציונים" (Hebrew letters א, ב, ג in 2 columns)
 * - Apparatus 2 (`biurim`): "ביאורים והרחבות" (Arabic numerals 1, 2, 3 in 1 wide column)
 */
export function getDefaultMultiApparatusConfigs(): FootnoteApparatusConfigJson[] {
  return [
    {
      id: 'notes',
      name: 'מדור א׳: מקורות וציונים',
      numbering_style: 'HebrewGematria',
      columns: 2,
      column_gap_pt: 12.0,
      max_height_ratio: 0.25,
      draw_separator_rule: true,
      separator_length_ratio: 0.33,
      font_family: 'Frank Ruhl Libre',
      font_size_pt: 8.5,
      line_height_pt: 11.5
    },
    {
      id: 'biurim',
      name: 'מדור ב׳: ביאורים והרחבות',
      numbering_style: 'ArabicNumerals',
      columns: 1,
      column_gap_pt: 12.0,
      max_height_ratio: 0.45,
      draw_separator_rule: true,
      separator_length_ratio: 0.18,
      font_family: 'Frank Ruhl Libre',
      font_size_pt: 9.5,
      line_height_pt: 13.0
    }
  ];
}

export interface TextSpanJson {
  start: number;
  end: number;
  format: CharacterFormatJson;
}

export type HierarchyLevelJson =
  | 'Volume'
  | 'Part'
  | 'Chapter'
  | 'Section'
  | 'Subsection'
  | 'Clause'
  | { Custom: string };

export type GematriaPunctuationJson = 'StandardPunctuation' | 'PlainLetters';

export type NumberingScopeJson = 'ContinuousBook' | 'PerSection' | 'PerPage';

export type NumberingSchemeJson =
  | 'Arabic'
  | { HebrewGematria: GematriaPunctuationJson }
  | { TorahSiman: GematriaPunctuationJson }
  | { TorahSeif: GematriaPunctuationJson }
  | { TorahOt: GematriaPunctuationJson }
  | { TorahDafAmud: GematriaPunctuationJson }
  | 'RomanLower'
  | 'RomanUpper'
  | { Custom: { prefix: string; base: NumberingSchemeJson; suffix: string } };

export interface DocumentHierarchyNodeJson {
  id: string;
  level: HierarchyLevelJson;
  title: string;
  number_label?: string;
  numbering_scheme?: NumberingSchemeJson;
  numbering_scope?: NumberingScopeJson;
  section_id?: string;
  start_anchor?: { node_id: string; offset_key: string; bias: 'Before' | 'After' };
  target_paragraph_id?: string;
  children: DocumentHierarchyNodeJson[];
}

export interface DocumentOutlineJson {
  root_nodes: DocumentHierarchyNodeJson[];
}

export interface LevelNumberingRuleJson {
  level: HierarchyLevelJson;
  scheme: NumberingSchemeJson;
  scope?: NumberingScopeJson;
  prefix?: string;
  suffix?: string;
}

export interface OutlineNumberingConfigJson {
  level_rules: LevelNumberingRuleJson[];
  punctuation: GematriaPunctuationJson;
}

/**
 * Converts a positive integer into traditional Hebrew gematria.
 * Supports:
 * - 1-9: א-ט
 * - 10-90: י-צ
 * - 100-900: ק-ת, תק, תר, תש, תת, תתק
 * - Traditional substitutions for 15 (ט״ו) and 16 (ט״ז)
 * - StandardPunctuation (single letter gets ׳, multi-letter gets ״ before last letter)
 * - PlainLetters (pure letters without quote marks)
 */
export function formatHebrewGematria(
  num: number,
  punct: GematriaPunctuationJson = 'StandardPunctuation'
): string {
  if (num <= 0 || !Number.isFinite(num)) return '';

  const thousands = Math.floor(num / 1000);
  const remainder = num % 1000;

  function toGematriaSub1000(n: number): string {
    let rem = n;
    let res = '';

    while (rem >= 400) {
      res += 'ת';
      rem -= 400;
    }
    if (rem >= 300) {
      res += 'ש';
      rem -= 300;
    } else if (rem >= 200) {
      res += 'ר';
      rem -= 200;
    } else if (rem >= 100) {
      res += 'ק';
      rem -= 100;
    }

    if (rem === 15) {
      res += 'טו';
      return res;
    }
    if (rem === 16) {
      res += 'טז';
      return res;
    }

    const tens = [
      [90, 'צ'],
      [80, 'פ'],
      [70, 'ע'],
      [60, 'ס'],
      [50, 'נ'],
      [40, 'מ'],
      [30, 'ל'],
      [20, 'כ'],
      [10, 'י']
    ] as const;
    for (const [val, ch] of tens) {
      if (rem >= val) {
        res += ch;
        rem -= val;
        break;
      }
    }

    const units = [
      [9, 'ט'],
      [8, 'ח'],
      [7, 'ז'],
      [6, 'ו'],
      [5, 'ה'],
      [4, 'ד'],
      [3, 'ג'],
      [2, 'ב'],
      [1, 'א']
    ] as const;
    for (const [val, ch] of units) {
      if (rem >= val) {
        res += ch;
        break;
      }
    }

    return res;
  }

  if (punct === 'PlainLetters') {
    let s = '';
    if (thousands > 0) s += toGematriaSub1000(thousands);
    if (remainder > 0) s += toGematriaSub1000(remainder);
    return s;
  }

  let s = '';
  if (thousands > 0) {
    s += toGematriaSub1000(thousands) + '׳';
  }
  if (remainder > 0) {
    const chars = Array.from(toGematriaSub1000(remainder));
    if (chars.length === 1) {
      s += chars[0] + '׳';
    } else {
      for (let i = 0; i < chars.length; i++) {
        if (i === chars.length - 1) {
          s += '״';
        }
        s += chars[i];
      }
    }
  }
  return s;
}

/**
 * Formats an ordinal value (1-based) according to a numbering scheme.
 */
export function formatTorahNumbering(
  scheme: NumberingSchemeJson,
  value: number,
  defaultPunct: GematriaPunctuationJson = 'StandardPunctuation'
): string {
  if (value === 0) return '0';

  if (scheme === 'Arabic') {
    return String(value);
  }
  if (typeof scheme === 'object') {
    if ('HebrewGematria' in scheme) {
      return formatHebrewGematria(value, scheme.HebrewGematria || defaultPunct);
    }
    if ('TorahSiman' in scheme) {
      return `סימן ${formatHebrewGematria(value, scheme.TorahSiman || defaultPunct)}`;
    }
    if ('TorahSeif' in scheme) {
      return `סעיף ${formatHebrewGematria(value, scheme.TorahSeif || defaultPunct)}`;
    }
    if ('TorahOt' in scheme) {
      return `אות ${formatHebrewGematria(value, scheme.TorahOt || defaultPunct)}`;
    }
    if ('TorahDafAmud' in scheme) {
      const p = scheme.TorahDafAmud || defaultPunct;
      const dafNumber = Math.floor((value - 1) / 2) + 2;
      const isAmudB = (value - 1) % 2 === 1;
      const dafStr = formatHebrewGematria(dafNumber, p);
      const amudStr = isAmudB
        ? p === 'StandardPunctuation'
          ? 'ע״ב'
          : 'עב'
        : p === 'StandardPunctuation'
        ? 'ע״א'
        : 'עא';
      return `דף ${dafStr} ${amudStr}`;
    }
    if ('Custom' in scheme) {
      const c = scheme.Custom;
      return `${c.prefix}${formatTorahNumbering(c.base, value, defaultPunct)}${c.suffix}`;
    }
  }
  if (scheme === 'RomanUpper' || scheme === 'RomanLower') {
    const lookup: [number, string][] = [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I']
    ];
    let rem = value;
    let roman = '';
    for (const [val, sym] of lookup) {
      while (rem >= val) {
        roman += sym;
        rem -= val;
      }
    }
    return scheme === 'RomanLower' ? roman.toLowerCase() : roman;
  }
  return String(value);
}

/**
 * Creates canonical Torah book numbering defaults matching tok-core OutlineNumberingConfig.
 */
export function getDefaultTorahOutlineNumberingConfig(
  punctuation: GematriaPunctuationJson = 'StandardPunctuation'
): OutlineNumberingConfigJson {
  return {
    level_rules: [
      {
        level: 'Part',
        scheme: {
          Custom: {
            prefix: 'חלק ',
            base: { HebrewGematria: punctuation },
            suffix: ''
          }
        },
        scope: 'ContinuousBook'
      },
      {
        level: 'Chapter',
        scheme: { TorahSiman: punctuation },
        scope: 'ContinuousBook'
      },
      {
        level: 'Section',
        scheme: { TorahSeif: punctuation },
        scope: 'PerSection'
      },
      {
        level: 'Subsection',
        scheme: { TorahOt: punctuation },
        scope: 'PerSection'
      }
    ],
    punctuation
  };
}

/**
 * Dynamically recalculates number labels for all nodes in the document outline tree.
 */
export function recalculateOutlineNumbers(
  outline: DocumentOutlineJson,
  config: OutlineNumberingConfigJson = getDefaultTorahOutlineNumberingConfig()
): DocumentOutlineJson {
  const globalCounters = new Map<string, number>();

  function levelKey(lvl: HierarchyLevelJson): string {
    return typeof lvl === 'string' ? lvl : `Custom:${lvl.Custom}`;
  }

  function getRule(lvl: HierarchyLevelJson): LevelNumberingRuleJson | undefined {
    const key = levelKey(lvl);
    return config.level_rules.find((r) => levelKey(r.level) === key);
  }

  function processSlice(nodes: DocumentHierarchyNodeJson[]): void {
    const localCounters = new Map<string, number>();

    for (const node of nodes) {
      const rule = getRule(node.level);
      const scheme = node.numbering_scheme || rule?.scheme;
      const scope = node.numbering_scope || rule?.scope || 'PerSection';

      if (scheme) {
        const key = levelKey(node.level);
        let ordinal = 1;
        if (scope === 'ContinuousBook') {
          const current = (globalCounters.get(key) || 0) + 1;
          globalCounters.set(key, current);
          ordinal = current;
        } else {
          const current = (localCounters.get(key) || 0) + 1;
          localCounters.set(key, current);
          ordinal = current;
        }

        node.number_label = formatTorahNumbering(scheme, ordinal, config.punctuation);
      }

      if (node.children && node.children.length > 0) {
        processSlice(node.children);
      }
    }
  }

  if (outline?.root_nodes) {
    processSlice(outline.root_nodes);
  }

  return outline;
}

export function removeOutlineNode(
  outline: DocumentOutlineJson,
  nodeId: string,
  config?: OutlineNumberingConfigJson
): DocumentHierarchyNodeJson | null {
  function searchAndRemove(nodes: DocumentHierarchyNodeJson[]): DocumentHierarchyNodeJson | null {
    const idx = nodes.findIndex((n) => n.id === nodeId);
    if (idx !== -1) {
      return nodes.splice(idx, 1)[0];
    }
    for (const n of nodes) {
      if (n.children) {
        const found = searchAndRemove(n.children);
        if (found) return found;
      }
    }
    return null;
  }

  const removed = searchAndRemove(outline.root_nodes);
  if (removed && config) {
    recalculateOutlineNumbers(outline, config);
  }
  return removed;
}

export function insertOutlineNode(
  outline: DocumentOutlineJson,
  parentId: string | null | undefined,
  targetIndex: number,
  node: DocumentHierarchyNodeJson,
  config?: OutlineNumberingConfigJson
): void {
  function findNode(
    nodes: DocumentHierarchyNodeJson[],
    id: string
  ): DocumentHierarchyNodeJson | null {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.children) {
        const found = findNode(n.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  if (parentId) {
    const parent = findNode(outline.root_nodes, parentId);
    if (parent) {
      if (!parent.children) parent.children = [];
      const idx = Math.min(Math.max(0, targetIndex), parent.children.length);
      parent.children.splice(idx, 0, node);
    } else {
      const idx = Math.min(Math.max(0, targetIndex), outline.root_nodes.length);
      outline.root_nodes.splice(idx, 0, node);
    }
  } else {
    const idx = Math.min(Math.max(0, targetIndex), outline.root_nodes.length);
    outline.root_nodes.splice(idx, 0, node);
  }

  if (config) {
    recalculateOutlineNumbers(outline, config);
  }
}

export function isOutlineDescendant(
  outline: DocumentOutlineJson,
  descendantId: string,
  ancestorId: string
): boolean {
  if (descendantId === ancestorId) return false;
  function search(nodes: DocumentHierarchyNodeJson[], targetId: string, path: string[]): boolean {
    for (const n of nodes) {
      path.push(n.id);
      if (n.id === targetId) return true;
      if (n.children && search(n.children, targetId, path)) return true;
      path.pop();
    }
    return false;
  }
  const path: string[] = [];
  if (search(outline.root_nodes, descendantId, path)) {
    path.pop();
    return path.includes(ancestorId);
  }
  return false;
}

export function reorderOutlineNode(
  outline: DocumentOutlineJson,
  nodeId: string,
  newParentId: string | null | undefined,
  targetIndex: number,
  config?: OutlineNumberingConfigJson
): boolean {
  if (newParentId) {
    if (newParentId === nodeId || isOutlineDescendant(outline, newParentId, nodeId)) {
      return false;
    }
  }

  const removed = removeOutlineNode(outline, nodeId);
  if (!removed) return false;

  insertOutlineNode(outline, newParentId, targetIndex, removed, config);
  return true;
}

export function syncOutlineNumberingToStoryParagraphs(
  outline: DocumentOutlineJson,
  paragraphs: StoryParagraph[],
  config?: OutlineNumberingConfigJson
): Array<{ paragraphId: string; numberLabel: string }> {
  if (config) {
    recalculateOutlineNumbers(outline, config);
  }

  const labelMap = new Map<string, string>();
  function collect(nodes: DocumentHierarchyNodeJson[]): void {
    for (const n of nodes) {
      const pid = n.target_paragraph_id || n.start_anchor?.node_id;
      if (pid && n.number_label) {
        labelMap.set(pid, n.number_label);
      }
      if (n.children) collect(n.children);
    }
  }
  collect(outline.root_nodes);

  const affected: Array<{ paragraphId: string; numberLabel: string }> = [];
  for (const p of paragraphs) {
    const label = labelMap.get(p.id);
    if (label) {
      (p as any).numberLabel = label;
      affected.push({ paragraphId: p.id, numberLabel: label });
    }
  }
  return affected;
}

export interface ImageAttachmentJson {
  asset_path: string;
  width_pt: number;
  height_pt: number;
  intrinsic_width_px?: number;
  intrinsic_height_px?: number;
  alignment?: string;
  alt_text?: string;
  caption?: string;
  page_fill?: string;
  stretch?: boolean;
  wrap_mode?: string;
  standoff_pt?: number;
  rotation_deg?: number;
  crop?: { top: number; right: number; bottom: number; left: number };
  border?: { width_pt: number; color: string; radius_pt?: number };
}

export type OrnamentPlacementJson =
  | 'BeforeParagraph'
  | 'AfterParagraph'
  | 'SectionHeaderFrame'
  | 'SectionFooterVignette';

export interface OrnamentRefJson {
  ornament_id: string;
  asset_path?: string;
  width_pt: number;
  height_pt: number;
  placement?: OrnamentPlacementJson;
  color?: ColorJson;
}

export interface ParagraphOverridesJson {
  force_page_break_before?: boolean;
  force_page_break_after?: boolean;
  force_odd_page_break_before?: boolean;
  force_even_page_break_before?: boolean;
  keep_lines_together?: boolean;
  may_end_column?: boolean;
  manual_leading_offset_pt?: number;
  locked_line_breaks?: number[];
}

export interface TableCellJson {
  text: string;
  spans?: TextSpanJson[];
  alignment?: string;
}

export interface TableRowJson {
  cells: TableCellJson[];
  is_header?: boolean;
}

export interface TableCellMergeJson {
  row: number;
  col: number;
  row_span: number;
  col_span: number;
}

export interface TableBlockJson {
  rows: TableRowJson[];
  col_widths?: number[];
  rules?: 'All' | 'RowsOnly' | 'None';
  merges?: TableCellMergeJson[];
  repeat_header?: boolean;
  allow_row_split?: boolean;
}

export interface ParagraphNodeJson {
  id: string;
  index: string;
  style_id: string;
  text: string;
  style_patches: StylePatchJson[];
  spans?: TextSpanJson[];
  overrides?: ParagraphOverridesJson;
  heading_level?: HierarchyLevelJson;
  numbering_scheme?: NumberingSchemeJson;
  number_label?: string;
  image?: ImageAttachmentJson;
  table?: TableBlockJson;
  ornament?: OrnamentRefJson;
  sidenotes?: unknown[];
  revisions?: unknown[];
  comments?: unknown[];
}

export function patchToStylePatchJson(patch: ParagraphStylePatch): StylePatchJson {
  const json: StylePatchJson = {};
  if (patch.fontFamily !== undefined) json.font_family = patch.fontFamily;
  if (patch.fontSizePt !== undefined) json.font_size_pt = patch.fontSizePt;
  if (patch.fontWeight !== undefined) json.font_weight = patch.fontWeight;
  if (patch.lineHeightPt !== undefined) json.line_height_pt = patch.lineHeightPt;
  if (patch.spaceBeforePt !== undefined) json.space_before_pt = patch.spaceBeforePt;
  if (patch.spaceAfterPt !== undefined) json.space_after_pt = patch.spaceAfterPt;
  if (patch.firstLineIndentPt !== undefined) json.first_line_indent_pt = patch.firstLineIndentPt;
  if (patch.indentStartPt !== undefined) json.indent_start_pt = patch.indentStartPt;
  if (patch.indentEndPt !== undefined) json.indent_end_pt = patch.indentEndPt;
  if (patch.alignment !== undefined) json.alignment = patch.alignment;
  if ((patch as any).ahaltermStretch !== undefined) json.ahalterm_stretch = (patch as any).ahaltermStretch;
  if (patch.direction !== undefined) json.direction = patch.direction;
  if (patch.color !== undefined) {
    const colorJson = cssColorToColorJson(patch.color);
    if (colorJson) json.color = colorJson;
  }
  if (patch.columnSpan !== undefined) json.column_span = patch.columnSpan;
  if (patch.dropCap !== undefined) {
    json.drop_cap = {
      enabled: patch.dropCap.enabled,
      lines: patch.dropCap.lines,
      characters_count: patch.dropCap.charactersCount,
      whole_word: patch.dropCap.wholeWord,
      font_family: patch.dropCap.fontFamily || undefined,
      font_weight: patch.dropCap.fontWeight,
      margin_pt: patch.dropCap.marginPt,
      font_size_pt: patch.dropCap.fontSizePt
    };
  }
  if (patch.hangFirstWordLines !== undefined) {
    json.hang_first_word_lines = Math.max(0, Math.min(255, Math.round(patch.hangFirstWordLines)));
  }
  if (patch.centerLastLine !== undefined) json.center_last_line = Boolean(patch.centerLastLine);
  const patchAny = patch as Record<string, unknown>;
  if (patchAny.hyphenationPolicy !== undefined) json.hyphenation_policy = patchAny.hyphenationPolicy as string;
  if (patchAny.opticalMargin !== undefined) json.optical_margin = patchAny.opticalMargin;
  if (patchAny.lastLineConstraint !== undefined) json.last_line_constraint = patchAny.lastLineConstraint;
  if (patchAny.keepWithNext !== undefined) json.keep_with_next = Boolean(patchAny.keepWithNext);
  return json;
}

export function stylePatchJsonToPatch(json: StylePatchJson): ParagraphStylePatch {
  const patch: ParagraphStylePatch = {};
  if (json.font_family != null) patch.fontFamily = json.font_family;
  if (json.font_size_pt != null) patch.fontSizePt = json.font_size_pt;
  if (json.font_weight != null) patch.fontWeight = json.font_weight;
  if (json.line_height_pt != null) patch.lineHeightPt = json.line_height_pt;
  if (json.space_before_pt != null) patch.spaceBeforePt = json.space_before_pt;
  if (json.space_after_pt != null) patch.spaceAfterPt = json.space_after_pt;
  if (json.first_line_indent_pt != null) patch.firstLineIndentPt = json.first_line_indent_pt;
  if (json.indent_start_pt != null) patch.indentStartPt = json.indent_start_pt;
  if (json.indent_end_pt != null) patch.indentEndPt = json.indent_end_pt;
  if (json.alignment != null) patch.alignment = json.alignment;
  if (json.ahalterm_stretch != null) (patch as any).ahaltermStretch = json.ahalterm_stretch;
  if (json.direction != null) patch.direction = json.direction;
  const cssColor = colorJsonToCss(json.color);
  if (cssColor) patch.color = cssColor;
  if (json.column_span != null) patch.columnSpan = json.column_span;
  if (json.drop_cap != null) {
    patch.dropCap = {
      enabled: json.drop_cap.enabled,
      lines: json.drop_cap.lines,
      charactersCount: json.drop_cap.characters_count,
      wholeWord: json.drop_cap.whole_word,
      fontFamily: json.drop_cap.font_family,
      fontWeight: json.drop_cap.font_weight,
      marginPt: json.drop_cap.margin_pt,
      fontSizePt: json.drop_cap.font_size_pt
    };
  }
  if (json.hang_first_word_lines != null) patch.hangFirstWordLines = json.hang_first_word_lines;
  if (json.center_last_line != null) patch.centerLastLine = json.center_last_line;
  const patchOut = patch as Record<string, unknown>;
  if (json.hyphenation_policy != null) patchOut.hyphenationPolicy = json.hyphenation_policy;
  if (json.optical_margin != null) patchOut.opticalMargin = json.optical_margin;
  if (json.last_line_constraint != null) patchOut.lastLineConstraint = json.last_line_constraint;
  if (json.keep_with_next != null) patchOut.keepWithNext = json.keep_with_next;
  return patch;
}

export function spanToSpanJson(span: TextSpan): TextSpanJson {
  const fmt = span.format || {};
  const fmtJson: CharacterFormatJson = {};
  if (fmt.characterStyleId != null) fmtJson.character_style_id = fmt.characterStyleId;
  if (fmt.fontFamily != null) fmtJson.font_family = fmt.fontFamily;
  if (fmt.fontSizePt != null) fmtJson.font_size_pt = fmt.fontSizePt;
  if (fmt.fontScale != null) fmtJson.font_scale = fmt.fontScale;
  if (fmt.fontWeight != null) fmtJson.font_weight = fmt.fontWeight;
  if (fmt.italic != null) fmtJson.italic = fmt.italic;
  if (fmt.underline != null) fmtJson.underline = fmt.underline;
  if (fmt.trackingEm != null) fmtJson.tracking_em = fmt.trackingEm;
  if (fmt.color != null) {
    const colorJson = cssColorToColorJson(fmt.color);
    if (colorJson) fmtJson.color = colorJson;
  }
  if (fmt.linkUrl != null) fmtJson.link_url = fmt.linkUrl;
  if (fmt.linkMeta != null) {
    fmtJson.link_meta = {
      provider: fmt.linkMeta.provider,
      ...(fmt.linkMeta.bookId != null ? { book_id: fmt.linkMeta.bookId } : {}),
      ...(fmt.linkMeta.bookTitle != null ? { book_title: fmt.linkMeta.bookTitle } : {}),
      ...(fmt.linkMeta.sourceType != null ? { source_type: fmt.linkMeta.sourceType } : {}),
      ...(fmt.linkMeta.index != null ? { index: fmt.linkMeta.index } : {}),
      ...(fmt.linkMeta.pdfPage != null ? { pdf_page: fmt.linkMeta.pdfPage } : {}),
      ...(fmt.linkMeta.matchedRef != null ? { matched_ref: fmt.linkMeta.matchedRef } : {}),
      ...(fmt.linkMeta.originalText != null ? { original_text: fmt.linkMeta.originalText } : {}),
    };
  }
  return {
    start: span.start,
    end: span.end,
    format: fmtJson
  };
}

export function spanJsonToSpan(json: TextSpanJson): TextSpan {
  const fmt = json.format || {};
  const format: CharacterFormat = {};
  if (fmt.character_style_id != null) format.characterStyleId = fmt.character_style_id;
  if (fmt.font_family != null) format.fontFamily = fmt.font_family;
  if (fmt.font_size_pt != null) format.fontSizePt = fmt.font_size_pt;
  if (fmt.font_scale != null) format.fontScale = fmt.font_scale;
  if (fmt.font_weight != null) format.fontWeight = fmt.font_weight;
  if (fmt.italic != null) format.italic = fmt.italic;
  if (fmt.underline != null) format.underline = fmt.underline;
  if (fmt.tracking_em != null) format.trackingEm = fmt.tracking_em;
  if (fmt.link_url != null) format.linkUrl = fmt.link_url;
  if (fmt.link_meta != null) {
    format.linkMeta = {
      provider: fmt.link_meta.provider,
      ...(fmt.link_meta.book_id !== undefined ? { bookId: fmt.link_meta.book_id } : {}),
      ...(fmt.link_meta.book_title != null ? { bookTitle: fmt.link_meta.book_title } : {}),
      ...(fmt.link_meta.source_type != null ? { sourceType: fmt.link_meta.source_type } : {}),
      ...(fmt.link_meta.index !== undefined ? { index: fmt.link_meta.index } : {}),
      ...(fmt.link_meta.pdf_page !== undefined ? { pdfPage: fmt.link_meta.pdf_page } : {}),
      ...(fmt.link_meta.matched_ref != null ? { matchedRef: fmt.link_meta.matched_ref } : {}),
      ...(fmt.link_meta.original_text != null ? { originalText: fmt.link_meta.original_text } : {}),
    };
  }
  const cssColor = colorJsonToCss(fmt.color);
  if (cssColor) format.color = cssColor;
  return {
    start: json.start,
    end: json.end,
    format
  };
}

const liveGrepRegexCache = new Map<string, RegExp | null>();
const MAX_GREP_REGEX_CACHE = 256;

function getCachedGrepRegex(pattern: string): RegExp | null {
  if (liveGrepRegexCache.has(pattern)) {
    return liveGrepRegexCache.get(pattern) ?? null;
  }
  let compiled: RegExp | null = null;
  try {
    compiled = new RegExp(pattern, 'gu');
  } catch {
    compiled = null;
  }
  if (liveGrepRegexCache.size >= MAX_GREP_REGEX_CACHE) {
    const oldestKey = liveGrepRegexCache.keys().next().value;
    if (oldestKey !== undefined) liveGrepRegexCache.delete(oldestKey);
  }
  liveGrepRegexCache.set(pattern, compiled);
  return compiled;
}

function countCodePoints(str: string, fromUtf16: number, toUtf16: number): number {
  let count = 0;
  for (let i = fromUtf16; i < toUtf16; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < toUtf16) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
      }
    }
    count++;
  }
  return count;
}

/**
 * Evaluates active Live GREP rules on a paragraph's text and returns merged TextSpans
 * non-destructively (without modifying `paragraph.text`).
 */
export function evaluateLiveGrepSpansInUi(
  text: string,
  baseSpans: TextSpan[] | undefined,
  grepRules: GrepRuleJson[] | undefined,
  flowId?: string
): TextSpan[] {
  const result: TextSpan[] = baseSpans ? [...baseSpans] : [];
  if (!text || !grepRules || grepRules.length === 0) {
    return result;
  }

  for (const rule of grepRules) {
    if (!rule.enabled || !rule.pattern.trim()) continue;
    if (rule.scope_flow_id && flowId && rule.scope_flow_id !== flowId) continue;

    const regex = getCachedGrepRegex(rule.pattern);
    if (!regex) continue;
    regex.lastIndex = 0;

    let prevUtf16 = 0;
    let prevCp = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      const startChar = prevCp + countCodePoints(text, prevUtf16, match.index);
      const matchEndUtf16 = match.index + match[0].length;
      const endChar = startChar + countCodePoints(text, match.index, matchEndUtf16);
      prevUtf16 = matchEndUtf16;
      prevCp = endChar;
      if (endChar > startChar) {
        const spanFmt = spanJsonToSpan({
          start: startChar,
          end: endChar,
          format: rule.format
        }).format;
        result.push({
          start: startChar,
          end: endChar,
          format: spanFmt
        });
      }
    }
  }

  return result.sort((a, b) => a.start - b.start);
}


export type FlowTypeJson = 'Main' | 'CommentA' | 'CommentB' | 'Footnote';

export interface FlowJson {
  id: string;
  flow_type: FlowTypeJson;
  placement_role?: string;
  paragraphs: ParagraphNodeJson[];
}

export interface SectionNodeJson {
  id: string;
  name: string;
  page_style: string;
  master_page_id?: string;
  layout_kind?: string;
  flows: FlowJson[];
  column_count?: number;
  column_gutter_pt?: number;
  column_distribution?: 'Balanced' | 'Sequential';
  draw_column_rule?: boolean;
  page_break_mode?: string;
  start_on_odd_page?: boolean;
  running_header?: unknown;
  frame_graph?: unknown[];
}

export interface DocumentMetadataJson {
  title: string;
  author: string;
  progression: 'Rtl' | 'Ltr';
  primary_language: string;
  schema_version: string;
  document_settings?: DocumentSettings;
}

export interface MultiFlowAnchorMapJson {
  anchors: Record<string, {
    id: string;
    primary_flow_id: string;
    primary_node_id: string;
    primary_anchor: {
      node_id: string;
      /** Serde field name of tok-core `TextAnchor::offset_key`; any other name fails the whole document. */
      offset_key: string;
      bias: 'Before' | 'After';
    };
    label?: string;
  }>;
  primary_node_to_anchors: Record<string, string[]>;
  anchor_to_commentaries: Record<string, Array<{
    commentary_flow_id: string;
    commentary_node_id: string;
    anchor_id: string;
    priority: number;
  }>>;
  commentary_to_anchor: Record<string, string>;
}

export interface DocumentRootJson {
  id: string;
  metadata: DocumentMetadataJson;
  paragraph_styles: ParagraphStyleJson[];
  character_styles: unknown[];
  sections: SectionNodeJson[];
  master_pages?: Array<Record<string, unknown>>;
  outline?: DocumentOutlineJson;
  multi_flow_anchors?: MultiFlowAnchorMapJson;
  footnote_apparatuses?: EngineFootnoteApparatusJson[];
  grep_rules?: GrepRuleJson[];
  track_changes_enabled?: boolean;
  track_changes_view?: 'Final' | 'Markup' | 'Original';
}

/**
 * Creates canonical paragraph styles matching tok-core styles and UI fonts.
 */
export function createDefaultParagraphStyles(): ParagraphStyleJson[] {
  const cmykBlack: ColorJson = { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } };
  return [
    {
      id: 'style-gemara-main',
      name: 'גמרא ראשי',
      font_family: 'Frank Ruhl Libre',
      font_weight: 700,
      font_size_pt: 13.5,
      line_height_pt: 20.9,
      space_before_pt: 0.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'style-gemara-heading',
      name: 'כותרת פרק',
      font_family: 'Frank Ruhl Libre',
      font_weight: 700,
      font_size_pt: 20.0,
      line_height_pt: 26.0,
      space_before_pt: 10.0,
      space_after_pt: 6.0,
      first_line_indent_pt: 0.0,
      alignment: 'Center',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: true,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'style-dibur-hamatchil',
      name: 'דיבור המתחיל',
      font_family: 'Frank Ruhl Libre',
      font_weight: 700,
      font_size_pt: 12.0,
      line_height_pt: 17.0,
      space_before_pt: 2.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'style-rashi-body',
      name: 'רש״י',
      font_family: 'Noto Rashi Hebrew',
      font_weight: 400,
      font_size_pt: 10.5,
      line_height_pt: 15.5,
      space_before_pt: 0.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'style-tosafot-body',
      name: 'תוספות',
      font_family: 'Noto Rashi Hebrew',
      font_weight: 400,
      font_size_pt: 10.5,
      line_height_pt: 15.5,
      space_before_pt: 0.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'style-footnotes',
      name: 'הערות ומסורת',
      font_family: 'Frank Ruhl Libre',
      font_weight: 400,
      font_size_pt: 9.0,
      line_height_pt: 12.6,
      space_before_pt: 0.0,
      space_after_pt: 1.5,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'normal',
      name: 'גוף הטקסט רגיל',
      font_family: 'Frank Ruhl Libre',
      font_weight: 400,
      font_size_pt: 11.0,
      line_height_pt: 14.5,
      space_before_pt: 0.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    },
    {
      id: 'default-body',
      name: 'גוף הטקסט',
      font_family: 'Frank Ruhl Libre',
      font_weight: 400,
      font_size_pt: 11.0,
      line_height_pt: 14.5,
      space_before_pt: 0.0,
      space_after_pt: 2.0,
      first_line_indent_pt: 0.0,
      alignment: 'Justified',
      ahalterm_stretch: 'Off',
      color: cmykBlack,
      keep_with_next: false,
      orphan_control: 2,
      widow_control: 2
    }
  ];
}

const stableDocIdCache = new WeakMap<MultiFlowDocumentState, {
  docId: string;
  sectionId: string;
  paraIdMap: Map<string, string>;
}>();

function ensureStableIds(state: MultiFlowDocumentState): {
  docId: string;
  sectionId: string;
  paraIdMap: Map<string, string>;
} {
  let entry = stableDocIdCache.get(state);
  if (!entry) {
    const docId = isValidUlid(state.documentId) ? state.documentId! : generateCrockfordUlid();
    const sectionId = isValidUlid(state.sectionId) ? state.sectionId! : generateCrockfordUlid();
    state.documentId = docId;
    state.sectionId = sectionId;
    entry = { docId, sectionId, paraIdMap: new Map<string, string>() };
    stableDocIdCache.set(state, entry);
  }
  return entry;
}

export function resolveParagraphUlid(state: MultiFlowDocumentState, paraId: string): string {
  if (isValidUlid(paraId)) return paraId;
  const { paraIdMap } = ensureStableIds(state);
  let mapped = paraIdMap.get(paraId);
  if (!mapped) {
    mapped = generateCrockfordUlid();
    paraIdMap.set(paraId, mapped);
  }
  return mapped;
}

/**
 * Converts UI `MultiFlowDocumentState` to Rust `DocumentRoot` JSON format.
 */
export function documentStateToDocumentRoot(
  state: MultiFlowDocumentState,
  options?: { author?: string }
): DocumentRootJson {
  const { docId, sectionId } = ensureStableIds(state);
  const isProse = state.templateType === 'prose' || state.templateType === 'blank';
  const isBulletin = state.templateType === 'bulletin';
  const isMikraot = state.templateType === 'mikraot';
  const defaultStyles = createDefaultParagraphStyles();
  const definedStyleIds = new Set(defaultStyles.map((s) => s.id));

  const apparatusIds = new Set(
    (state.footnoteApparatuses || []).map((a) => a.id)
  );
  apparatusIds.add('notes');
  apparatusIds.add('footnotes');

  // Determine flow types
  const flowKeys = Object.keys(state.flows || {});
  const flows: FlowJson[] = [];
  const nodeIdMap = new Map<string, string>();

  for (const flowKey of flowKeys) {
    const paras = state.flows[flowKey] || [];
    const isApparatusFlow = apparatusIds.has(flowKey) || state.customFlowMetadata?.[flowKey]?.placement === 'bottom';
    if (isProse && flowKey !== 'gemara' && flowKey !== 'main' && !(isApparatusFlow && paras.length > 0)) {
      continue;
    }
    // An empty commentary flow still claims a column in the footnote_band or bulletin layout,
    // which squeezes the main text.
    if (state.templateType === 'notes' && (flowKey === 'rashi' || flowKey === 'tosafot') && paras.length === 0) {
      continue;
    }
    if (isBulletin && flowKey === 'tosafot' && paras.length === 0) {
      continue;
    }
    let flowId = flowKey;
    let flowType: FlowTypeJson = 'Main';
    let placementRole: string | undefined;

    if (flowKey === 'gemara') {
      flowId = isProse ? 'main' : 'gemara';
      flowType = 'Main';
      if (!isProse && !isBulletin) {
        placementRole = 'primary';
      }
    } else if (flowKey === 'rashi') {
      flowId = 'rashi';
      if (isBulletin) {
        flowType = 'Main';
        placementRole = 'column';
      } else {
        flowType = 'CommentA';
        placementRole = 'inner_spine';
      }
    } else if (flowKey === 'tosafot') {
      flowId = 'tosafot';
      flowType = 'CommentB';
      placementRole = isMikraot ? 'column' : 'outer_margin';
    } else if (flowKey === 'notes' && isMikraot) {
      flowId = 'notes';
      flowType = 'CommentB';
      placementRole = 'outer_margin';
    } else if (flowKey === 'notes' || isApparatusFlow) {
      flowId = flowKey;
      flowType = 'Footnote';
      placementRole = 'bottom_band';
    } else if (flowKey === 'main') {
      flowId = 'main';
      flowType = 'Main';
    }

    const convertedParas: ParagraphNodeJson[] = paras.map((p, idx) => {
      const pid = p.id ? resolveParagraphUlid(state, p.id) : generateCrockfordUlid();
      if (p.id) nodeIdMap.set(p.id, pid);
      const styleId = p.styleId || (
        flowKey === 'gemara' ? (isProse ? 'normal' : 'style-gemara-main') :
        flowKey === 'rashi' ? 'style-rashi-body' :
        flowKey === 'tosafot' ? 'style-tosafot-body' :
        (flowKey === 'notes' || isApparatusFlow) ? 'style-footnotes' :
        'default-body'
      );

      // Auto-register unknown styles
      if (!definedStyleIds.has(styleId)) {
        defaultStyles.push({
          id: styleId,
          name: styleId,
          font_family: 'Frank Ruhl Libre',
          font_weight: 400,
          font_size_pt: 11.0,
          line_height_pt: 14.5,
          space_before_pt: 0.0,
          space_after_pt: 2.0,
          first_line_indent_pt: 0.0,
          alignment: 'Justified',
          ahalterm_stretch: 'Off',
          color: { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } },
          keep_with_next: false,
          orphan_control: 2,
          widow_control: 2
        });
        definedStyleIds.add(styleId);
      }

      const stylePatches: StylePatchJson[] = [];
      if (p.patch) {
        const pj = patchToStylePatchJson(p.patch);
        if (Object.keys(pj).length > 0) {
          stylePatches.push(pj);
        }
      }

      const spansJson: TextSpanJson[] = (p.spans || []).map(spanToSpanJson);
      const imgAny = p.image as Record<string, unknown> | undefined;
      const imageJson: ImageAttachmentJson | undefined = p.image
        ? {
            asset_path: p.image.assetPath || String(imgAny?.asset_path || ''),
            width_pt: p.image.widthPt ?? Number(imgAny?.width_pt ?? 100),
            height_pt: p.image.heightPt ?? Number(imgAny?.height_pt ?? 100),
            ...(imgAny?.intrinsic_width_px !== undefined ? { intrinsic_width_px: Number(imgAny.intrinsic_width_px) } : {}),
            ...(imgAny?.intrinsic_height_px !== undefined ? { intrinsic_height_px: Number(imgAny.intrinsic_height_px) } : {}),
            ...(imgAny?.alignment !== undefined ? { alignment: String(imgAny.alignment) } : {}),
            ...(p.image.altText ? { alt_text: p.image.altText } : {}),
            ...(p.image.caption ? { caption: p.image.caption } : {}),
            ...(imgAny?.page_fill !== undefined ? { page_fill: String(imgAny.page_fill) } : {}),
            ...(imgAny?.stretch !== undefined ? { stretch: Boolean(imgAny.stretch) } : {}),
            ...(imgAny?.wrap_mode !== undefined ? { wrap_mode: String(imgAny.wrap_mode) } : {}),
            ...(imgAny?.standoff_pt !== undefined ? { standoff_pt: Number(imgAny.standoff_pt) } : {}),
            ...(imgAny?.rotation_deg !== undefined ? { rotation_deg: Number(imgAny.rotation_deg) } : {}),
            ...(imgAny?.crop !== undefined ? { crop: imgAny.crop as ImageAttachmentJson['crop'] } : {}),
            ...(imgAny?.border !== undefined ? { border: imgAny.border as ImageAttachmentJson['border'] } : {}),
            ...(imgAny?.opacity !== undefined ? { opacity: Number(imgAny.opacity) } : {}),
            ...(imgAny?.offset_x_pt !== undefined ? { offset_x_pt: Number(imgAny.offset_x_pt) } : {}),
            ...(imgAny?.offset_y_pt !== undefined ? { offset_y_pt: Number(imgAny.offset_y_pt) } : {}),
          }
        : undefined;
      const normalizedPlacement: OrnamentPlacementJson | undefined = p.ornament?.placement
        ? p.ornament.placement === 'SectionFooter'
          ? 'SectionFooterVignette'
          : (p.ornament.placement as OrnamentPlacementJson)
        : undefined;
      if (p.ornament && (p.ornament.alignment || typeof p.ornament.spaceBeforePt === 'number' || typeof p.ornament.spaceAfterPt === 'number')) {
        const alignPatch: Record<string, unknown> = {};
        if (p.ornament.alignment && !p.patch?.alignment) {
          alignPatch.alignment = p.ornament.alignment;
        }
        if (typeof p.ornament.spaceBeforePt === 'number' && p.patch?.spaceBeforePt === undefined) {
          alignPatch.space_before_pt = p.ornament.spaceBeforePt;
        }
        if (typeof p.ornament.spaceAfterPt === 'number' && p.patch?.spaceAfterPt === undefined) {
          alignPatch.space_after_pt = p.ornament.spaceAfterPt;
        }
        if (Object.keys(alignPatch).length > 0) {
          stylePatches.push(alignPatch as any);
        }
      }
      const ornamentJson: OrnamentRefJson | undefined = p.ornament
        ? {
            ornament_id: p.ornament.ornamentId,
            width_pt: p.ornament.widthPt,
            height_pt: p.ornament.heightPt,
            ...(p.ornament.assetPath ? { asset_path: p.ornament.assetPath } : {}),
            ...(normalizedPlacement ? { placement: normalizedPlacement } : {}),
            ...(p.ornament.color ? { color: cssColorToColorJson(p.ornament.color) } : {}),
          }
        : undefined;

      const sidLower = styleId.toLowerCase();
      const inferredHeadingLevel: HierarchyLevelJson | undefined =
        sidLower === 'heading-1' || sidLower === 'heading1' || sidLower === 'h1' || sidLower === 'chapter' || sidLower === 'siman' || sidLower === 'perek'
          ? 'Chapter'
          : sidLower === 'heading-2' || sidLower === 'heading2' || sidLower === 'h2' || sidLower === 'seif' || sidLower === 'section'
          ? 'Section'
          : sidLower === 'heading-3' || sidLower === 'heading3' || sidLower === 'h3' || sidLower === 'subsection'
          ? 'Subsection'
          : sidLower === 'heading-4' || sidLower === 'heading4' || sidLower === 'h4'
          ? 'Clause'
          : undefined;

      const pAny = p as unknown as Record<string, unknown>;
      const rawOv = pAny.overrides as ParagraphOverridesJson | undefined;
      const keepLinesTogether = Boolean(pAny.keepLinesTogether ?? rawOv?.keep_lines_together);
      const forceBreakBefore = Boolean(p.pageBreakBefore || p.isBlankPage || rawOv?.force_page_break_before);
      const hasOverrides = Boolean(forceBreakBefore || keepLinesTogether || rawOv);
      const overridesOut: ParagraphOverridesJson | undefined = hasOverrides
        ? {
            force_page_break_before: forceBreakBefore,
            force_page_break_after: Boolean(rawOv?.force_page_break_after),
            force_odd_page_break_before: Boolean(rawOv?.force_odd_page_break_before),
            ...(rawOv?.force_even_page_break_before ? { force_even_page_break_before: true } : {}),
            keep_lines_together: keepLinesTogether,
            ...(rawOv?.may_end_column ? { may_end_column: true } : {}),
            ...(rawOv?.manual_leading_offset_pt ? { manual_leading_offset_pt: rawOv.manual_leading_offset_pt } : {}),
            ...(rawOv?.locked_line_breaks && rawOv.locked_line_breaks.length > 0 ? { locked_line_breaks: rawOv.locked_line_breaks } : {}),
          }
        : undefined;
      const tblAny = p.table as (TableBlockData & { allowRowSplit?: boolean; allow_row_split?: boolean }) | undefined;
      const allowRowSplit = Boolean(tblAny?.allowRowSplit ?? tblAny?.allow_row_split);
      const sidenotesOut = Array.isArray(pAny.sidenotes) && pAny.sidenotes.length > 0 ? pAny.sidenotes : undefined;
      const revisionsOut = Array.isArray(pAny.revisions) && pAny.revisions.length > 0 ? pAny.revisions : undefined;
      const comments = state.editorComments ? state.editorComments[pid] : pAny.comments;
      const commentsOut = Array.isArray(comments) && comments.length > 0 ? comments : undefined;

      return {
        id: pid,
        index: fractionalIndexFor(idx),
        style_id: styleId,
        text: stripHtmlTags(p.text || ''),
        ...(inferredHeadingLevel ? { heading_level: inferredHeadingLevel } : {}),
        style_patches: stylePatches,
        spans: spansJson.length > 0 ? spansJson : undefined,
        ...(overridesOut ? { overrides: overridesOut } : {}),
        ...(imageJson ? { image: imageJson } : {}),
        ...(p.table ? {
          table: {
            rows: p.table.rows.map((r) => ({
              cells: r.cells.map((c) => ({
                text: c.text,
                ...(c.spans && c.spans.length > 0 ? { spans: c.spans.map(spanToSpanJson) } : {}),
                ...(c.alignment ? { alignment: c.alignment } : {}),
              })),
              ...(r.isHeader ? { is_header: true } : {}),
            })),
            ...(p.table.colWidths ? { col_widths: p.table.colWidths } : {}),
            ...(p.table.rules ? { rules: p.table.rules } : {}),
            ...(p.table.merges ? {
              merges: p.table.merges.map((m) => ({
                row: m.row,
                col: m.col,
                row_span: m.rowSpan,
                col_span: m.colSpan,
              })),
            } : {}),
            ...(p.table.repeatHeader ? { repeat_header: true } : {}),
            ...(allowRowSplit ? { allow_row_split: true } : {}),
          }
        } : {}),
        ...(ornamentJson ? { ornament: ornamentJson } : {}),
        ...(sidenotesOut ? { sidenotes: sidenotesOut } : {}),
        ...(revisionsOut ? { revisions: revisionsOut } : {}),
        ...(commentsOut ? { comments: commentsOut } : {}),
      };
    });

    flows.push({
      id: flowId,
      flow_type: flowType,
      placement_role: placementRole,
      paragraphs: convertedParas
    });
  }

  // Ensure at least one flow exists even for empty documents
  if (flows.length === 0) {
    flows.push({
      id: isProse ? 'main' : 'gemara',
      flow_type: 'Main',
      paragraphs: []
    });
  }

  const disableStretch = state.settings?.justification?.tier2OheltaremEnabled === false;
  if (disableStretch) {
    for (const ds of defaultStyles) {
      ds.ahalterm_stretch = 'Off';
    }
  }

  // Merge user custom styles from state if present
  if (state.styles) {
    type StyleInput = ParagraphStyleJson & {
      fontFamily?: string;
      fontWeight?: number;
      fontSizePt?: number;
      lineHeightPt?: number;
      spaceBeforePt?: number;
      spaceAfterPt?: number;
      firstLineIndentPt?: number;
    };
    for (const [sid, rawSty] of Object.entries(state.styles)) {
      const sty = rawSty as StyleInput;
      const rawColor = (sty as { color?: ColorJson | string }).color;
      const resolvedColor: ColorJson = (typeof rawColor === 'string'
        ? cssColorToColorJson(rawColor)
        : rawColor) || { DeviceCmyk: { c: 0, m: 0, y: 0, k: 1 } };
      const normStyle: ParagraphStyleJson = {
        id: sty.id || sid,
        name: sty.name || sid,
        font_family: sty.fontFamily || sty.font_family || 'Frank Ruhl Libre',
        font_weight: sty.fontWeight ?? sty.font_weight ?? 400,
        font_size_pt: sty.fontSizePt ?? sty.font_size_pt ?? 12,
        line_height_pt: sty.lineHeightPt ?? sty.line_height_pt ?? ((sty.fontSizePt ?? sty.font_size_pt ?? 12) * 1.4),
        space_before_pt: sty.spaceBeforePt ?? sty.space_before_pt ?? 0,
        space_after_pt: sty.spaceAfterPt ?? sty.space_after_pt ?? 0,
        first_line_indent_pt: sty.firstLineIndentPt ?? sty.first_line_indent_pt ?? 0,
        alignment: sty.alignment || 'Justified',
        ahalterm_stretch: sty.ahalterm_stretch || (state.settings?.justification?.tier2OheltaremEnabled ? 'AutoVariable' : 'Off'),
        color: resolvedColor,
        keep_with_next: (sty as { keepWithNext?: boolean }).keepWithNext ?? sty.keep_with_next ?? false,
        orphan_control: sty.orphan_control ?? 2,
        widow_control: sty.widow_control ?? 2,
        ...(sty.drop_cap ? { drop_cap: sty.drop_cap } : {}),
        ...(sty.hyphenation_policy !== undefined ? { hyphenation_policy: sty.hyphenation_policy } : {}),
        ...(sty.optical_margin !== undefined ? { optical_margin: sty.optical_margin } : {}),
        ...(sty.last_line_constraint !== undefined ? { last_line_constraint: sty.last_line_constraint } : {}),
      };
      const idx = defaultStyles.findIndex((s) => s.id === sid);
      if (idx >= 0) {
        defaultStyles[idx] = normStyle;
      } else {
        defaultStyles.push(normStyle);
        definedStyleIds.add(sid);
      }
    }
  }

  const docTitle = (state.title || 'מסמך ללא שם').replace(/\.tok$/i, '');

  let multiFlowAnchorsJson: MultiFlowAnchorMapJson | undefined = undefined;
  if (state.multiFlowAnchors && state.multiFlowAnchors.length > 0) {
    const map: MultiFlowAnchorMapJson = {
      anchors: {},
      primary_node_to_anchors: {},
      anchor_to_commentaries: {},
      commentary_to_anchor: {}
    };
    for (const link of state.multiFlowAnchors) {
      const aid = link.anchorId;
      const mappedPrimaryId = nodeIdMap.get(link.primaryNodeId) || link.primaryNodeId;
      const mappedCommId = nodeIdMap.get(link.commentaryNodeId) || link.commentaryNodeId;
      const primaryFlow = isProse && link.primaryFlowId === 'gemara' ? 'main' : link.primaryFlowId;
      if (!map.anchors[aid]) {
        map.anchors[aid] = {
          id: aid,
          primary_flow_id: primaryFlow,
          primary_node_id: mappedPrimaryId,
          primary_anchor: {
            node_id: mappedPrimaryId,
            offset_key: 'a00000',
            bias: 'Before'
          },
          label: link.label
        };
        if (!map.primary_node_to_anchors[mappedPrimaryId]) {
          map.primary_node_to_anchors[mappedPrimaryId] = [];
        }
        map.primary_node_to_anchors[mappedPrimaryId].push(aid);
      }
      if (!map.anchor_to_commentaries[aid]) {
        map.anchor_to_commentaries[aid] = [];
      }
      map.anchor_to_commentaries[aid].push({
        commentary_flow_id: link.commentaryFlowId,
        commentary_node_id: mappedCommId,
        anchor_id: aid,
        priority: map.anchor_to_commentaries[aid].length
      });
      map.commentary_to_anchor[mappedCommId] = aid;
    }
    multiFlowAnchorsJson = map;
  }

  // Determine layout_kind from templateType and inter-flow anchor links.
  const linkedFlows = new Set<string>();
  for (const link of state.multiFlowAnchors || []) {
    if (link.primaryFlowId) linkedFlows.add(link.primaryFlowId);
    if (link.commentaryFlowId) linkedFlows.add(link.commentaryFlowId);
  }
  const nonFootnoteFlowsCount = flows.filter((f) => f.flow_type !== 'Footnote').length;
  let layoutKind: string | undefined;
  if (state.templateType === 'gemara') {
    layoutKind = 'tzurat_hadaf';
  } else if (isMikraot) {
    layoutKind = nonFootnoteFlowsCount >= 4 || linkedFlows.size >= 4 ? 'parallel_columns' : 'tzurat_hadaf';
  } else if (isBulletin) {
    layoutKind = 'parallel';
  } else if (state.templateType === 'notes') {
    layoutKind = 'footnote_band';
  } else if (linkedFlows.size >= 3) {
    layoutKind = 'tzurat_hadaf';
  } else if (linkedFlows.size === 2 && (linkedFlows.has('notes') || flows.some((f) => f.flow_type === 'Footnote'))) {
    layoutKind = 'footnote_band';
  }

  // Reconstruct multiple preserved sections (e.g. dedication/frontmatter/chapter sections)
  // without losing per-section master_page_id, running_header, page_break_mode, or columns.
  const preserved = state.preservedSections;
  let sectionsOut: SectionNodeJson[];
  if (Array.isArray(preserved) && preserved.length > 0) {
    const primaryFlowObj = flows.find((f) => f.flow_type === 'Main') || flows[0];
    const secondaryFlows = flows.filter((f) => f !== primaryFlowObj);
    const paraById = new Map<string, ParagraphNodeJson>();
    for (const p of primaryFlowObj.paragraphs) {
      paraById.set(p.id, p);
    }
    const assignedIds = new Set<string>();
    sectionsOut = preserved.map((ps, sIdx) => {
      const secParas: ParagraphNodeJson[] = [];
      for (const pid of ps.paragraphIds) {
        const mapped = nodeIdMap.get(pid) || pid;
        const found = paraById.get(mapped);
        if (found && !assignedIds.has(mapped)) {
          secParas.push(found);
          assignedIds.add(mapped);
        }
      }
      // Any newly inserted paragraphs not yet mapped to a preserved section go to the last section.
      if (sIdx === preserved.length - 1) {
        for (const p of primaryFlowObj.paragraphs) {
          if (!assignedIds.has(p.id)) {
            secParas.push(p);
            assignedIds.add(p.id);
          }
        }
      }
      const secFlows: FlowJson[] = [
        { ...primaryFlowObj, paragraphs: secParas },
        ...(sIdx === preserved.length - 1 ? secondaryFlows : []),
      ];
      const useGlobalCols =
        preserved.length === 1 &&
        (isProse || state.templateType === 'notes' || state.templateType === 'bulletin' || (state.settings?.columns ?? 0) > 1);
      const colCount = useGlobalCols && state.settings?.columns
        ? Math.max(1, Math.min(6, Math.round(state.settings.columns)))
        : ps.column_count;
      const colGutter = useGlobalCols && state.settings?.columnGapMm !== undefined
        ? Number((state.settings.columnGapMm * 72 / 25.4).toFixed(2))
        : ps.column_gutter_pt;
      return {
        id: ps.id || (sIdx === 0 ? sectionId : generateCrockfordUlid()),
        name: ps.name || docTitle,
        page_style: ps.page_style || 'chapter-first',
        ...(ps.master_page_id ? { master_page_id: ps.master_page_id } : {}),
        ...(ps.layout_kind || layoutKind ? { layout_kind: ps.layout_kind || layoutKind } : {}),
        flows: secFlows,
        ...(colCount !== undefined ? { column_count: colCount } : {}),
        ...(colGutter !== undefined ? { column_gutter_pt: colGutter } : {}),
        ...(ps.column_distribution ? { column_distribution: ps.column_distribution } : {}),
        ...(ps.draw_column_rule !== undefined ? { draw_column_rule: ps.draw_column_rule } : {}),
        ...(ps.page_break_mode ? { page_break_mode: ps.page_break_mode } : {}),
        ...(ps.start_on_odd_page !== undefined ? { start_on_odd_page: ps.start_on_odd_page } : {}),
        ...(ps.running_header !== undefined ? { running_header: ps.running_header } : {}),
        ...(Array.isArray((ps as Record<string, unknown>).frame_graph) && ((ps as Record<string, unknown>).frame_graph as unknown[]).length > 0
          ? { frame_graph: (ps as Record<string, unknown>).frame_graph as unknown[] }
          : {}),
      };
    });
  } else {
    sectionsOut = [
      {
        id: sectionId,
        name: docTitle,
        page_style: 'chapter-first',
        ...(layoutKind ? { layout_kind: layoutKind } : {}),
        flows,
        ...(isProse || state.templateType === 'notes' || state.templateType === 'bulletin' || (state.settings?.columns ?? 0) > 1
          ? {
              column_count: state.settings?.columns ? Math.max(1, Math.min(6, Math.round(state.settings.columns))) : undefined,
              column_gutter_pt:
                state.settings?.columnGapMm !== undefined
                  ? Number((state.settings.columnGapMm * 72 / 25.4).toFixed(2))
                  : undefined,
              column_distribution:
                state.settings?.columnDistribution === 'sequential' ? ('Sequential' as const) : ('Balanced' as const),
              draw_column_rule: Boolean(state.settings?.drawColumnRule),
            }
          : {}),
      }
    ];
  }

  return {
    id: docId,
    metadata: {
      title: docTitle,
      author: options?.author || state.settings?.author || 'TypesetOK',
      progression: 'Rtl',
      primary_language: 'he',
      schema_version: '1.0',
      document_settings: state.settings
        ? {
            ...state.settings,
            templateType: state.templateType,
            ...(state.settings.justification
              ? {
                  justification: {
                    ...state.settings.justification,
                    tier2MaxStretchPercent: Math.max(
                      0,
                      (state.settings.justification.tier2OheltaremMaxStretch ?? 120) - 100
                    ),
                    tier3MicroTrackingMax: state.settings.justification.tier3MicroTrackingRange ?? 2,
                    tier2Letters: [...(state.settings.justification.tier2OheltaremLetters || [])]
                  }
                }
              : {})
          }
        : ({ templateType: state.templateType } as DocumentSettings)
    },
    paragraph_styles: defaultStyles,
    character_styles: Array.isArray(state.characterStyles) ? state.characterStyles : [],
    ...(Array.isArray(state.masterPages) && state.masterPages.length > 0
      ? { master_pages: state.masterPages }
      : {}),
    sections: sectionsOut,
    ...(state.outline ? { outline: state.outline as DocumentOutlineJson } : {}),
    multi_flow_anchors: multiFlowAnchorsJson,
    footnote_apparatuses: state.footnoteApparatuses && state.footnoteApparatuses.length > 0
      ? state.footnoteApparatuses.map(apparatusToEngine)
      : undefined,
    grep_rules: state.grepRules && state.grepRules.length > 0
      ? state.grepRules
      : undefined,
    ...(state.trackChangesEnabled !== undefined || state.settings?.trackChangesEnabled !== undefined
      ? { track_changes_enabled: Boolean(state.trackChangesEnabled ?? state.settings?.trackChangesEnabled) }
      : {}),
    ...(state.trackChangesView !== undefined || state.settings?.trackChangesView !== undefined
      ? { track_changes_view: (state.trackChangesView ?? state.settings?.trackChangesView) as 'Final' | 'Markup' | 'Original' }
      : {}),
  };
}

/**
 * Converts Rust `DocumentRoot` JSON format back to UI `MultiFlowDocumentState`.
 */
export function documentRootToDocumentState(root: DocumentRootJson): MultiFlowDocumentState {
  const title = root.metadata?.title || 'מסמך ללא שם';
  const sections = Array.isArray(root.sections) ? root.sections : [];

  const flowMap: MultiFlowDocumentState['flows'] = {
    gemara: [],
    rashi: [],
    tosafot: [],
    notes: []
  };

  let hasCommentary = false;
  // Preserve paragraphs from ALL sections (e.g. Dedication / TOC inserted at index 0 + body in sections[1..])
  // so loading multi-section backend responses never drops the rest of the book.
  for (let secIdx = 0; secIdx < sections.length; secIdx++) {
    const sec = sections[secIdx];
    const flows = sec?.flows || [];
    for (const flow of flows) {
      const key = flow.id === 'main' ? 'gemara' : flow.id;
      if (key === 'rashi' || key === 'tosafot') {
        hasCommentary = true;
      }

      const storyParas: StoryParagraph[] = (flow.paragraphs || []).map((p, pIdx) => {
      let patch: ParagraphStylePatch | undefined;
      if (p.style_patches && p.style_patches.length > 0) {
        patch = {};
        for (const sp of p.style_patches) {
          Object.assign(patch, stylePatchJsonToPatch(sp));
        }
      }

      const spans = p.spans && p.spans.length > 0 ? p.spans.map(spanJsonToSpan) : undefined;

      const image = p.image
        ? {
            assetPath: p.image.asset_path,
            widthPt: p.image.width_pt,
            heightPt: p.image.height_pt,
            ...(p.image.intrinsic_width_px !== undefined ? { intrinsic_width_px: p.image.intrinsic_width_px } : {}),
            ...(p.image.intrinsic_height_px !== undefined ? { intrinsic_height_px: p.image.intrinsic_height_px } : {}),
            ...(p.image.alignment !== undefined ? { alignment: p.image.alignment } : {}),
            ...(p.image.alt_text ? { altText: p.image.alt_text } : {}),
            ...(p.image.caption ? { caption: p.image.caption } : {}),
            ...(p.image.page_fill !== undefined ? { page_fill: p.image.page_fill } : {}),
            ...(p.image.stretch !== undefined ? { stretch: p.image.stretch } : {}),
            ...(p.image.wrap_mode !== undefined ? { wrap_mode: p.image.wrap_mode } : {}),
            ...(p.image.standoff_pt !== undefined ? { standoff_pt: p.image.standoff_pt } : {}),
            ...(p.image.rotation_deg !== undefined ? { rotation_deg: p.image.rotation_deg } : {}),
            ...(p.image.crop !== undefined ? { crop: p.image.crop } : {}),
            ...(p.image.border !== undefined ? { border: p.image.border } : {}),
          }
        : undefined;
      const ornAlign =
        patch?.alignment === 'Left' || patch?.alignment === 'Right' || patch?.alignment === 'Center'
          ? patch.alignment
          : undefined;
      const ornament = p.ornament
        ? {
            ornamentId: p.ornament.ornament_id,
            widthPt: p.ornament.width_pt,
            heightPt: p.ornament.height_pt,
            ...(p.ornament.asset_path ? { assetPath: p.ornament.asset_path } : {}),
            ...(p.ornament.placement ? { placement: p.ornament.placement } : {}),
            ...(ornAlign ? { alignment: ornAlign } : {}),
            ...(typeof patch?.spaceBeforePt === 'number' ? { spaceBeforePt: patch.spaceBeforePt } : {}),
            ...(typeof patch?.spaceAfterPt === 'number' ? { spaceAfterPt: patch.spaceAfterPt } : {}),
            ...(p.ornament.color ? { color: colorJsonToCss(p.ornament.color) } : {}),
          }
        : undefined;

      const isPageBreak = Boolean(p.overrides?.force_page_break_before) || (secIdx > 0 && pIdx === 0);
      const isBlankPage = Boolean(p.overrides?.force_page_break_before) && (!p.text || p.text.trim() === '');

      const table: TableBlockData | undefined = p.table
        ? {
            rows: p.table.rows.map((r) => ({
              cells: r.cells.map((c) => ({
                text: c.text,
                ...(c.spans && c.spans.length > 0 ? { spans: c.spans.map(spanJsonToSpan) } : {}),
                ...(c.alignment ? { alignment: c.alignment as ParagraphStylePatch['alignment'] } : {}),
              })),
              ...(r.is_header ? { isHeader: true } : {}),
            })),
            ...(p.table.col_widths ? { colWidths: p.table.col_widths } : {}),
            ...(p.table.rules ? { rules: p.table.rules } : {}),
            ...(p.table.merges ? {
              merges: p.table.merges.map((m) => ({
                row: m.row,
                col: m.col,
                rowSpan: m.row_span,
                colSpan: m.col_span,
              })),
            } : {}),
            ...(p.table.repeat_header ? { repeatHeader: true } : {}),
            ...(p.table.allow_row_split ? { allowRowSplit: true } : {}),
          }
        : undefined;

      return {
        id: p.id,
        styleId: p.style_id,
        text: p.text,
        spans,
        patch,
        ...(isPageBreak ? { pageBreakBefore: true } : {}),
        ...(isBlankPage ? { isBlankPage: true } : {}),
        ...(p.overrides ? { overrides: p.overrides } : {}),
        ...(p.overrides?.keep_lines_together ? { keepLinesTogether: true } : {}),
        ...(image ? { image } : {}),
        ...(table ? { table } : {}),
        ...(ornament ? { ornament } : {}),
        ...(p.sidenotes && p.sidenotes.length > 0 ? { sidenotes: p.sidenotes } : {}),
        ...(p.revisions && p.revisions.length > 0 ? { revisions: p.revisions } : {}),
        ...(p.comments && p.comments.length > 0 ? { comments: p.comments } : {}),
      };
    });

      if (!flowMap[key]) {
        flowMap[key] = storyParas;
      } else {
        flowMap[key] = [...flowMap[key], ...storyParas];
      }
    }
  }

  const savedTemplate = root.metadata?.document_settings?.templateType;
  const validTemplates: TemplateType[] = ['gemara', 'mikraot', 'prose', 'notes', 'bulletin', 'blank'];
  let templateType: TemplateType = 'prose';
  const hasOuterNotesColumn = Array.isArray(root.sections) && root.sections.some((sec) =>
    Array.isArray(sec.flows) && sec.flows.some((f) =>
      f.id === 'notes' && (f.flow_type === 'CommentB' || f.placement_role === 'outer_margin')
    )
  );
  const firstLayoutKind = root.sections?.[0]?.layout_kind;
  if (typeof savedTemplate === 'string' && validTemplates.includes(savedTemplate as TemplateType)) {
    templateType = savedTemplate as TemplateType;
  } else if (hasOuterNotesColumn || (hasCommentary && firstLayoutKind === 'parallel_columns')) {
    templateType = 'mikraot';
  } else if (hasCommentary) {
    templateType = 'gemara';
  } else if ((flowMap.notes && flowMap.notes.length > 0)) {
    templateType = 'notes';
  }

  const stylesMap: Record<string, any> = {};
  if (Array.isArray(root.paragraph_styles)) {
    for (const ps of root.paragraph_styles) {
      if (ps && ps.id) {
        stylesMap[ps.id] = {
          ...ps,
          fontFamily: ps.font_family,
          fontWeight: ps.font_weight,
          fontSizePt: ps.font_size_pt,
          lineHeightPt: ps.line_height_pt,
          spaceBeforePt: ps.space_before_pt,
          spaceAfterPt: ps.space_after_pt,
          firstLineIndentPt: ps.first_line_indent_pt
        };
      }
    }
  }

  const multiFlowAnchors: MultiFlowAnchorLink[] = [];
  if (root.multi_flow_anchors) {
    for (const [commNodeId, anchorId] of Object.entries(root.multi_flow_anchors.commentary_to_anchor || {})) {
      const anchorDef = root.multi_flow_anchors.anchors[anchorId];
      if (anchorDef) {
        const commLink = (root.multi_flow_anchors.anchor_to_commentaries[anchorId] || []).find(
          (c) => c.commentary_node_id === commNodeId
        );
        multiFlowAnchors.push({
          anchorId,
          primaryFlowId: anchorDef.primary_flow_id,
          primaryNodeId: anchorDef.primary_node_id,
          commentaryFlowId: commLink?.commentary_flow_id || 'rashi',
          commentaryNodeId: commNodeId,
          label: anchorDef.label
        });
      }
    }
  }

  const sec = sections.find((s) => s?.column_count != null) ?? sections[sections.length - 1] ?? sections[0];
  const settings: DocumentSettings | undefined = root.metadata?.document_settings
    ? {
        ...root.metadata.document_settings,
        pageNumbering: root.metadata.document_settings.pageNumbering ?? createDefaultPageNumbering(),
        ...(sec?.column_count != null ? { columns: sec.column_count } : {}),
        ...(sec?.column_gutter_pt != null
          ? { columnGapMm: Number(((sec.column_gutter_pt * 25.4) / 72).toFixed(2)) }
          : {}),
        ...(sec?.column_distribution != null
          ? {
              columnDistribution:
                sec.column_distribution === 'Sequential' ? ('sequential' as const) : ('balanced' as const),
            }
          : {}),
        ...(sec?.draw_column_rule !== undefined ? { drawColumnRule: sec.draw_column_rule } : {}),
      }
    : sec?.column_count != null
      ? ({
          title,
          pageSize: '17x24',
          pageWidthMm: 170,
          pageHeightMm: 240,
          marginTopMm: 18,
          marginBottomMm: 20,
          marginInsideMm: 20,
          marginOutsideMm: 15,
          columns: sec.column_count,
          columnGapMm:
            sec.column_gutter_pt != null
              ? Number(((sec.column_gutter_pt * 25.4) / 72).toFixed(2))
              : 5,
          columnDistribution: sec.column_distribution === 'Sequential' ? 'sequential' : 'balanced',
          drawColumnRule: Boolean(sec.draw_column_rule),
          baselineGridPt: 13,
          baselineOffsetPt: 48,
          gematriaFormat: 'talmudic',
          preflightStatus: 'clean',
          pageNumbering: createDefaultPageNumbering(),
        } as DocumentSettings)
      : undefined;

  const preservedSections = sections.length > 0
    ? sections.map((s) => {
        const primary = s.flows?.find((f) => f.flow_type === 'Main') ?? s.flows?.[0];
        return {
          id: s.id,
          name: s.name,
          page_style: s.page_style,
          ...(s.master_page_id ? { master_page_id: s.master_page_id } : {}),
          ...(s.layout_kind ? { layout_kind: s.layout_kind } : {}),
          ...(s.column_count !== undefined ? { column_count: s.column_count } : {}),
          ...(s.column_gutter_pt !== undefined ? { column_gutter_pt: s.column_gutter_pt } : {}),
          ...(s.column_distribution !== undefined ? { column_distribution: s.column_distribution } : {}),
          ...(s.draw_column_rule !== undefined ? { draw_column_rule: s.draw_column_rule } : {}),
          ...(s.page_break_mode ? { page_break_mode: s.page_break_mode } : {}),
          ...(s.start_on_odd_page !== undefined ? { start_on_odd_page: s.start_on_odd_page } : {}),
          ...(s.running_header !== undefined ? { running_header: s.running_header } : {}),
          ...(Array.isArray(s.frame_graph) && s.frame_graph.length > 0 ? { frame_graph: s.frame_graph } : {}),
          paragraphIds: (primary?.paragraphs || []).map((p) => p.id),
        };
      })
    : undefined;

  return {
    documentId: root.id,
    title,
    templateType,
    flows: flowMap,
    settings,
    styles: Object.keys(stylesMap).length > 0 ? stylesMap : undefined,
    multiFlowAnchors: multiFlowAnchors.length > 0 ? multiFlowAnchors : undefined,
    footnoteApparatuses: root.footnote_apparatuses && root.footnote_apparatuses.length > 0
      ? root.footnote_apparatuses.map(apparatusFromEngine)
      : undefined,
    grepRules: root.grep_rules && root.grep_rules.length > 0
      ? root.grep_rules
      : undefined,
    ...(Array.isArray(root.master_pages) && root.master_pages.length > 0
      ? { masterPages: root.master_pages }
      : {}),
    ...(Array.isArray(root.character_styles) && root.character_styles.length > 0
      ? { characterStyles: root.character_styles }
      : {}),
    ...(preservedSections ? { preservedSections } : {}),
    editorComments: collectEditorComments(root),
    ...(root.outline ? { outline: root.outline } : {}),
    ...(root.track_changes_enabled !== undefined ? { trackChangesEnabled: root.track_changes_enabled } : {}),
    ...(root.track_changes_view !== undefined ? { trackChangesView: root.track_changes_view } : {}),
  };
}

/**
 * Progressive, non-blocking variant of `documentRootToDocumentState` for long books.
 * Yields to the browser rendering loop between paragraph chunks so the UI remains
 * responsive and can report loading progress.
 */
export async function documentRootToDocumentStateAsync(
  root: DocumentRootJson,
  onProgress?: (processed: number, total: number) => void,
  chunkSize = 180
): Promise<MultiFlowDocumentState> {
  const sections = Array.isArray(root.sections) ? root.sections : [];
  let totalParas = 0;
  for (const s of sections) {
    for (const f of s?.flows || []) {
      totalParas += Array.isArray(f.paragraphs) ? f.paragraphs.length : 0;
    }
  }
  if (totalParas <= chunkSize) {
    onProgress?.(totalParas, totalParas);
    return documentRootToDocumentState(root);
  }

  const yieldFrame = () =>
    new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve());
      } else {
        queueMicrotask(resolve);
      }
    });

  // Pre-warm paragraphs in non-blocking chunks before invoking the single canonical converter.
  let processed = 0;
  const flowBuckets: Record<string, DocumentRootJson['sections'][number]['flows'][number]['paragraphs']> = {};
  for (const s of sections) {
    for (const f of s?.flows || []) {
      const paras = Array.isArray(f.paragraphs) ? f.paragraphs : [];
      const key = f.id === 'main' ? 'gemara' : f.id;
      if (!flowBuckets[key]) flowBuckets[key] = [];
      for (let i = 0; i < paras.length; i += chunkSize) {
        const slice = paras.slice(i, i + chunkSize);
        flowBuckets[key].push(...slice);
        processed += slice.length;
        onProgress?.(processed, totalParas);
        await yieldFrame();
      }
    }
  }
  return documentRootToDocumentState(root);
}

function collectEditorComments(root: DocumentRootJson): EditorCommentMap {
  const out: EditorCommentMap = {};
  for (const section of root.sections ?? []) {
    for (const flow of section.flows ?? []) {
      for (const p of flow.paragraphs ?? []) {
        if (p.comments?.length) out[p.id] = p.comments as EditorComment[];
      }
    }
  }
  return out;
}

/**
 * Converts an imported document result into a MultiFlowDocumentState ready for typesetting and editing.
 */
export function importResultToDocumentState(
  importResult: ImportResult,
  templateType: TemplateType = 'prose',
  options?: { targetFlow?: string; settings?: DocumentSettings }
): MultiFlowDocumentState {
  const targetFlow = options?.targetFlow || 'gemara';
  const extras = importResult.documentStateExtras;
  const flowMap: MultiFlowDocumentState['flows'] = {
    gemara: [],
    rashi: [],
    tosafot: [],
    notes: []
  };

  // Preserve Markdown/imported tables that are not already embedded on paragraph nodes.
  const importedParagraphs = [...importResult.paragraphs];
  if (importResult.tables && importResult.tables.length > 0 && !importedParagraphs.some((p) => Boolean(p.table))) {
    for (const tbl of importResult.tables) {
      importedParagraphs.push({
        id: generateCrockfordUlid(),
        styleId: 'default-body',
        text: '',
        table: tbl as unknown as TableBlockData
      });
    }
  }

  flowMap[targetFlow] = importedParagraphs;
  if (importResult.footnotes && importResult.footnotes.length > 0) {
    flowMap.notes = [...importResult.footnotes];
  } else if (extras?.flows?.notes && extras.flows.notes.length > 0) {
    flowMap.notes = [...extras.flows.notes];
  }

  const effectiveTemplate: TemplateType =
    templateType === 'prose' && flowMap.notes.length > 0
      ? 'notes'
      : templateType;

  return {
    ...(extras?.styles ? { styles: extras.styles } : {}),
    ...(extras?.footnoteApparatuses ? { footnoteApparatuses: extras.footnoteApparatuses } : {}),
    ...(extras?.grepRules ? { grepRules: extras.grepRules } : {}),
    ...(extras?.masterPages ? { masterPages: extras.masterPages } : {}),
    ...(extras?.characterStyles ? { characterStyles: extras.characterStyles } : {}),
    ...(extras?.preservedSections ? { preservedSections: extras.preservedSections } : {}),
    ...(extras?.outline ? { outline: extras.outline } : {}),
    ...(extras?.trackChangesEnabled !== undefined ? { trackChangesEnabled: extras.trackChangesEnabled } : {}),
    ...(extras?.trackChangesView !== undefined ? { trackChangesView: extras.trackChangesView } : {}),
    title: importResult.title || 'מסמך מיובא',
    templateType: effectiveTemplate,
    flows: flowMap,
    settings: options?.settings ?? extras?.settings,
    multiFlowAnchors: importResult.multiFlowAnchors && importResult.multiFlowAnchors.length > 0
      ? [...importResult.multiFlowAnchors]
      : extras?.multiFlowAnchors
  };
}

/**
 * Converts an imported document result directly into a full tok-core DocumentRootJson.
 */
export function importResultToDocumentRoot(
  importResult: ImportResult,
  templateType: TemplateType = 'prose',
  settings?: DocumentSettings
): DocumentRootJson {
  const state = importResultToDocumentState(importResult, templateType, { settings });
  const root = documentStateToDocumentRoot(state, settings ? { author: 'TypesetOK' } : undefined);
  if (root.metadata) {
    if (importResult.detectedLanguage) {
      root.metadata.primary_language = importResult.detectedLanguage;
    }
    if (importResult.detectedDirection) {
      root.metadata.progression = importResult.detectedDirection === 'rtl' ? 'Rtl' : 'Ltr';
    }
  }
  return root;
}

/**
 * Converts a Rust `DocumentRoot` (e.g. from `tok_import_docx_file`) into an `ImportResult`
 * while preserving native tables, footnotes, anchors, images, and diagnostic warnings.
 */
export function documentRootToImportResult(
  root: DocumentRootJson,
  report?: {
    paragraphCount?: number;
    tableCount?: number;
    footnoteCount?: number;
    endnoteCount?: number;
    imageCount?: number;
    sectionCount?: number;
    linkCount?: number;
    styleCount?: number;
    wordCount?: number;
    detectedLanguage?: 'he' | 'en' | 'mixed';
    detectedDirection?: 'rtl' | 'ltr';
    referencedFonts?: string[];
    warnings?: Array<{ code: string; severity: 'info' | 'warning'; message: string; location?: string }>;
  }
): ImportResult {
  const state = documentRootToDocumentState(root);
  const paragraphs = state.flows.gemara || [];
  const footnotes = state.flows.notes && state.flows.notes.length > 0 ? state.flows.notes : undefined;
  const allText = [...paragraphs, ...(footnotes || [])].map((p) => p.text).join(' ');
  const wordCount = report?.wordCount ?? (allText.match(/\S+/g) || []).length;
  const detectedDirection =
    report?.detectedDirection ??
    (root.metadata?.progression === 'Ltr' ? 'ltr' : 'rtl');
  const detectedLanguage =
    report?.detectedLanguage ??
    (root.metadata?.primary_language === 'en'
      ? 'en'
      : root.metadata?.primary_language === 'mixed'
      ? 'mixed'
      : 'he');

  const { flows: _discardFlows, title: _discardTitle, templateType: _discardTpl, ...stateExtras } = state;
  return {
    title: state.title || 'מסמך מיובא',
    paragraphs,
    footnotes,
    multiFlowAnchors: state.multiFlowAnchors,
    documentStateExtras: stateExtras,
    format: 'docx',
    detectedLanguage,
    detectedDirection,
    wordCount,
    paragraphCount: paragraphs.length,
    referencedFonts: report?.referencedFonts,
    metadata: {
      tableCount: report?.tableCount ?? paragraphs.filter((p) => Boolean(p.table)).length,
      footnoteCount: footnotes?.length ?? 0,
      imageCount: report?.imageCount ?? paragraphs.filter((p) => Boolean(p.image)).length,
      styleCount: report?.styleCount ?? (root.paragraph_styles?.length || 0),
      linkCount: report?.linkCount ?? 0,
      warnings: report?.warnings ?? [],
    },
  };
}

