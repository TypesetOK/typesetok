/**
 * Document fonts that ship with TypesetOK or are available on the system.
 * The UI supports built-in fonts, local operating system fonts (via host bridge or Local Font Access API),
 * and custom dynamically loaded fonts (.ttf, .otf, .woff, .woff2).
 */

import { getHostBridge } from './platform/hostBridge.js';

export type FontSource = 'embedded' | 'system' | 'user';

export interface FontEntry {
  family: string;
  label: string;
  isCustom?: boolean;
  source?: FontSource;
}

const RECENT_FONTS_STORAGE_KEY = 'tok_recent_fonts';
const MAX_RECENT_FONTS = 5;

/**
 * Returns up to 5 recently selected font families (most recent first).
 */
export function getRecentFonts(): string[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RECENT_FONTS_STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT_FONTS);
  } catch {
    return [];
  }
}

/**
 * Records a font family selection into the recent fonts history (capped at 5).
 */
export function recordRecentFont(family: string): void {
  const clean = (family || '').trim();
  if (!clean) return;
  const next = [clean, ...getRecentFonts().filter((f) => f.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT_FONTS);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_FONTS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore quota errors
  }
}

export function getFontSource(entry: FontEntry): FontSource {
  if (entry.source) return entry.source;
  const key = entry.family.trim().toLowerCase();
  if (DOCUMENT_FONTS.some((f) => f.family.trim().toLowerCase() === key)) return 'embedded';
  if (entry.isCustom) return 'user';
  return 'system';
}

/**
 * Embedded document fonts that ship with TypesetOK.
 * The UI loads them with @font-face (index.html) and the Rust engine embeds the same glyphs (tok-typeset font.rs).
 */
export const DOCUMENT_FONTS: FontEntry[] = [
  { family: 'Frank Ruhl Libre', label: 'פרנק רוהל (Frank Ruhl Libre)', source: 'embedded' },
  { family: 'Noto Rashi Hebrew', label: 'כתב רש"י (Noto Rashi Hebrew)', source: 'embedded' },
  { family: 'David Libre', label: 'דוד (David Libre)', source: 'embedded' },
  { family: 'Noto Serif Hebrew', label: 'נוטו סריף, טעמים (Noto Serif Hebrew)', source: 'embedded' },
];

export const DEFAULT_DOCUMENT_FONT = DOCUMENT_FONTS[0].family;

/**
 * Resolves a robust CSS font-family stack with appropriate Hebrew serif/sans fallbacks.
 */
export function getSafeFontStack(family: string): string {
  const clean = (family || '').trim();
  if (!clean) return "'Frank Ruhl Libre', 'David Libre', 'Times New Roman', serif";
  if (clean.includes(',') || clean.startsWith('"') || clean.startsWith("'")) {
    return clean;
  }
  return `"${clean}", 'Frank Ruhl Libre', 'David Libre', 'Times New Roman', serif`;
}

/** Same values as ParagraphStyle.font_weight in tok-core. */
export const FONT_WEIGHT_REGULAR = 400;
export const FONT_WEIGHT_BOLD = 700;

/** Common system fonts available across platforms */
export const EXTENDED_SYSTEM_FONTS: FontEntry[] = [
  { family: 'Arial', label: 'אריאל (Arial)', source: 'system' },
  { family: 'Times New Roman', label: 'טיימס ניו רומן (Times New Roman)', source: 'system' },
  { family: 'Segoe UI', label: 'סגו יו איי (Segoe UI)', source: 'system' },
  { family: 'Tahoma', label: 'טהומה (Tahoma)', source: 'system' },
  { family: 'Calibri', label: 'קליברי (Calibri)', source: 'system' },
  { family: 'Georgia', label: 'ג׳ורג׳יה (Georgia)', source: 'system' },
  { family: 'David', label: 'דוד מערכת (David)', source: 'system' },
  { family: 'Miriam', label: 'מרים (Miriam)', source: 'system' },
  { family: 'Narkisim', label: 'נרקיסים (Narkisim)', source: 'system' },
  { family: 'Hadassah Friedlaender', label: 'הדסה (Hadassah Friedlaender)', source: 'system' },
  { family: 'Keter YG', label: 'כתר ארם צובא (Keter YG)', source: 'system' },
  { family: 'SBL Hebrew', label: 'שב״ל עברית (SBL Hebrew)', source: 'system' },
  { family: 'Ezra SIL', label: 'עזרא סיל (Ezra SIL)', source: 'system' },
];

/** Live registered custom and discovered fonts */
const customFontsList: FontEntry[] = [];
let localFontsDiscovered = false;
let cachedAvailableFonts: FontEntry[] | null = null;

/**
 * Returns all currently available fonts (embedded, common system fonts, discovered, and custom loaded).
 */
export function getAvailableFonts(): FontEntry[] {
  if (cachedAvailableFonts) return cachedAvailableFonts;
  // Case-insensitive de-duplication; an earlier entry (embedded fonts first) wins.
  const map = new Map<string, FontEntry>();
  const add = (f: FontEntry) => {
    const key = f.family.trim().toLowerCase();
    if (!map.has(key)) map.set(key, f);
  };
  for (const f of DOCUMENT_FONTS) add(f);
  const others = new Map<string, FontEntry>();
  for (const f of [...EXTENDED_SYSTEM_FONTS, ...customFontsList]) {
    const key = f.family.trim().toLowerCase();
    // Entries with a custom label (e.g. the named common fonts) override generic discovered ones.
    if (!others.has(key) || f.source === 'system' && f.isCustom !== true) others.set(key, f);
  }
  // Embedded fonts stay on top in their fixed order, the rest follow alphabetically.
  const rest = Array.from(others.values()).sort((a, b) => a.family.localeCompare(b.family, 'en', { sensitivity: 'base' }));
  for (const f of rest) add(f);
  cachedAvailableFonts = Array.from(map.values());
  return cachedAvailableFonts;
}

const fontListeners = new Set<() => void>();

/** Calls `cb` whenever the list of available fonts changes (system fonts found, font added). */
export function onFontsChanged(cb: () => void): () => void {
  fontListeners.add(cb);
  return () => fontListeners.delete(cb);
}

function notifyFontsChanged(): void {
  cachedAvailableFonts = null;
  for (const cb of Array.from(fontListeners)) {
    try {
      cb();
    } catch {
      // A broken listener must not stop the others.
    }
  }
}

/**
 * Registers an arbitrary font family by name (e.g. system font typed by the user).
 */
export function registerFontFamily(family: string, label?: string): FontEntry {
  const trimmed = family.trim();
  if (!trimmed) return DOCUMENT_FONTS[0];
  const existing = getAvailableFonts().find((f) => f.family.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;

  const entry: FontEntry = {
    family: trimmed,
    label: label || `${trimmed} (מותאם אישית)`,
    isCustom: true,
    source: 'user',
  };
  customFontsList.push(entry);
  notifyFontsChanged();
  return entry;
}

/**
 * Loads a custom font file (.ttf, .otf, .woff, .woff2) into the document session.
 */
export async function loadCustomFontFile(file: File): Promise<FontEntry> {
  const familyName = file.name.replace(/\.[^/.]+$/, '').trim();
  const buffer = await file.arrayBuffer();
  const fontFace = new FontFace(familyName, buffer);
  await fontFace.load();
  document.fonts.add(fontFace);

  return registerFontFamily(familyName, `${familyName} (קובץ גופן)`);
}

/**
 * Attempts to discover local operating system fonts using the Local Font Access API
 * (supported in modern Chromium/Electron).
 */
export async function discoverSystemFonts(force = false): Promise<FontEntry[]> {
  if (localFontsDiscovered && !force) return getAvailableFonts();
  const host = getHostBridge();
  if (host.has('listSystemFonts') && host.listSystemFonts) {
    try {
      const families = await host.listSystemFonts();
      const existingKeys = new Set(getAvailableFonts().map((f) => f.family.trim().toLowerCase()));
      let added = false;
      for (const family of families) {
        const trimmed = typeof family === 'string' ? family.trim() : '';
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          customFontsList.push({
            family: trimmed,
            label: `${trimmed} (מערכת)`,
            isCustom: false,
            source: 'system',
          });
          added = true;
        }
      }
      localFontsDiscovered = true;
      if (added || force) notifyFontsChanged();
      return getAvailableFonts();
    } catch {
      // Fall back to Web Local Font Access API if host discovery fails
    }
  }
  const win = typeof window !== 'undefined' ? (window as any) : undefined;
  if (win && typeof win.queryLocalFonts === 'function') {
    try {
      const fonts = await win.queryLocalFonts();
      const existingKeys = new Set(getAvailableFonts().map((f) => f.family.trim().toLowerCase()));
      let added = false;
      for (const f of fonts) {
        const trimmed = typeof f?.family === 'string' ? f.family.trim() : '';
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          customFontsList.push({
            family: trimmed,
            label: `${trimmed} (מערכת)`,
            isCustom: false,
            source: 'system',
          });
          added = true;
        }
      }
      localFontsDiscovered = true;
      if (added || force) notifyFontsChanged();
    } catch {
      // User dismissed prompt or API unavailable
    }
  }
  return getAvailableFonts();
}
