/**
 * Document fonts that ship with TypesetOK or are available on the system.
 * The UI supports built-in fonts, local operating system fonts (via host bridge or Local Font Access API),
 * and custom dynamically loaded fonts (.ttf, .otf, .woff, .woff2).
 */

import { getHostBridge } from './platform/hostBridge.js';

export interface FontEntry {
  family: string;
  label: string;
  isCustom?: boolean;
}

/**
 * Embedded document fonts that ship with TypesetOK.
 * The UI loads them with @font-face (index.html) and the Rust engine embeds the same glyphs (tok-typeset font.rs).
 */
export const DOCUMENT_FONTS: FontEntry[] = [
  { family: 'Frank Ruhl Libre', label: 'פרנק רוהל (Frank Ruhl Libre)' },
  { family: 'Noto Rashi Hebrew', label: 'כתב רש"י (Noto Rashi Hebrew)' },
  { family: 'David Libre', label: 'דוד (David Libre)' },
  { family: 'Noto Serif Hebrew', label: 'נוטו סריף, טעמים (Noto Serif Hebrew)' },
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
  { family: 'Arial', label: 'אריאל (Arial)' },
  { family: 'Times New Roman', label: 'טיימס ניו רומן (Times New Roman)' },
  { family: 'Segoe UI', label: 'סגו יו איי (Segoe UI)' },
  { family: 'Tahoma', label: 'טהומה (Tahoma)' },
  { family: 'Calibri', label: 'קליברי (Calibri)' },
  { family: 'Georgia', label: 'ג׳ורג׳יה (Georgia)' },
  { family: 'David', label: 'דוד מערכת (David)' },
  { family: 'Miriam', label: 'מרים (Miriam)' },
  { family: 'Narkisim', label: 'נרקיסים (Narkisim)' },
  { family: 'Hadassah Friedlaender', label: 'הדסה (Hadassah Friedlaender)' },
  { family: 'Keter YG', label: 'כתר ארם צובא (Keter YG)' },
  { family: 'SBL Hebrew', label: 'שב״ל עברית (SBL Hebrew)' },
  { family: 'Ezra SIL', label: 'עזרא סיל (Ezra SIL)' },
];

/** Live registered custom and discovered fonts */
const customFontsList: FontEntry[] = [];
let localFontsDiscovered = false;

/**
 * Returns all currently available fonts (embedded, common system fonts, discovered, and custom loaded).
 */
export function getAvailableFonts(): FontEntry[] {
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
    if (!others.has(key) || f.isCustom !== true) others.set(key, f);
  }
  // Embedded fonts stay on top in their fixed order, the rest follow alphabetically.
  const rest = Array.from(others.values()).sort((a, b) => a.family.localeCompare(b.family, 'en', { sensitivity: 'base' }));
  for (const f of rest) add(f);
  return Array.from(map.values());
}

const fontListeners = new Set<() => void>();

/** Calls `cb` whenever the list of available fonts changes (system fonts found, font added). */
export function onFontsChanged(cb: () => void): () => void {
  fontListeners.add(cb);
  return () => fontListeners.delete(cb);
}

function notifyFontsChanged(): void {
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
    isCustom: true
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
export async function discoverSystemFonts(): Promise<FontEntry[]> {
  if (localFontsDiscovered) return getAvailableFonts();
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
            isCustom: true
          });
          added = true;
        }
      }
      localFontsDiscovered = true;
      if (added) notifyFontsChanged();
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
            isCustom: true
          });
          added = true;
        }
      }
      localFontsDiscovered = true;
      if (added) notifyFontsChanged();
    } catch {
      // User dismissed prompt or API unavailable
    }
  }
  return getAvailableFonts();
}
