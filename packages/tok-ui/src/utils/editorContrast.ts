/**
 * Pure WCAG-aware editor contrast helper.
 *
 * Ensures that when a user selects a custom text color (e.g. bright red, vivid
 * yellow, pale gold, or deep charcoal), the Story Editor background shifts gently
 * to a calm, low-saturation neutral surface with comfortable readability — never
 * a clashing saturated hue (for example, never yellow behind bright red text).
 */

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ComfortableSurfaceResult {
  /** Adjusted hex color, or null when the theme's base surface is already comfortable. */
  background: string | null;
  /** True when the surface was gently adapted from the theme default. */
  adjusted: boolean;
  /** WCAG contrast ratio between textColor and the resulting surface. */
  contrastRatio: number;
  /** Subtle caret color with safe visibility on the resulting surface. */
  caretColor: string | null;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0');
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

/**
 * Parses common CSS color syntaxes (#rgb, #rrggbb, rgb(...), rgba(...)) into RGB.
 */
export function parseCssColorToRgb(raw?: string | null): RgbColor | null {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if ([r, g, b].every(Number.isFinite)) return { r, g, b };
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].every(Number.isFinite)) return { r, g, b };
    }
    return null;
  }

  const rgbMatch = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
  if (rgbMatch) {
    return {
      r: clampByte(Number(rgbMatch[1])),
      g: clampByte(Number(rgbMatch[2])),
      b: clampByte(Number(rgbMatch[3]))
    };
  }

  return null;
}

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance in [0, 1]. */
export function getRelativeLuminance(rgb: RgbColor): number {
  return (
    0.2126 * srgbChannelToLinear(rgb.r) +
    0.7152 * srgbChannelToLinear(rgb.g) +
    0.0722 * srgbChannelToLinear(rgb.b)
  );
}

/** WCAG 2.x contrast ratio in [1, 21]. */
export function getContrastRatio(a: RgbColor, b: RgbColor): number {
  const la = getRelativeLuminance(a);
  const lb = getRelativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Returns HSL saturation in [0, 1]. */
function getColorSaturation(rgb: RgbColor): number {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}

function mixRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k
  };
}

/**
 * Neutralizes a hue by blending only a tiny whisper of the foreground color
 * into a calm paper/charcoal neutral — avoiding vibrating or clashing colors.
 */
function buildNeutralTintedSurface(fg: RgbColor, useLightSurface: boolean): RgbColor {
  const neutralBase: RgbColor = useLightSurface
    ? { r: 247, g: 246, b: 243 } // Calm soft neutral off-white (never glaring #FFF)
    : { r: 28, g: 29, b: 32 };   // Calm neutral graphite (never harsh pure #000)
  // At most 4% whisper tint so it feels harmonious without turning bright/saturated.
  return mixRgb(neutralBase, fg, 0.03);
}

/**
 * Computes a comfortable Story Editor background for the active text color.
 *
 * Rules:
 * - Default/theme colors or well-contrasted calm colors keep the theme's exact surface.
 * - Saturated bright colors (like vivid red #E11D48 / #FF0000 or bright orange) on
 *   warm/yellowish bases are calmed onto a clean neutral off-white or muted slate
 *   so colors never clash and eye strain stays low.
 * - Low-contrast colors (< 4.5:1) automatically switch between a calm neutral light
 *   surface and a calm neutral dark surface (whichever yields higher WCAG contrast),
 *   gradually stepping deeper/lighter only if needed to meet >= 4.5:1.
 */
export function computeComfortableEditorSurface(
  textColor: string | null | undefined,
  baseSurface: string,
  isDarkTheme: boolean
): ComfortableSurfaceResult {
  const baseRgb = parseCssColorToRgb(baseSurface) || (isDarkTheme ? { r: 31, g: 32, b: 36 } : { r: 251, g: 248, b: 242 });
  const fgRgb = parseCssColorToRgb(textColor);

  if (!fgRgb) {
    return {
      background: null,
      adjusted: false,
      contrastRatio: 12,
      caretColor: null
    };
  }

  const baseContrast = getContrastRatio(fgRgb, baseRgb);
  const fgSat = getColorSaturation(fgRgb);
  const baseSat = getColorSaturation(baseRgb);
  const fgLum = getRelativeLuminance(fgRgb);

  // If the text is very saturated (e.g. vivid red, bright orange, electric green)
  // and the theme base surface is noticeably tinted (like warm cream/yellowish paper),
  // neutralize the background to avoid harsh hue clashing.
  const clashesWithTintedBase = fgSat > 0.55 && baseSat > 0.14;

  // Comfortable already?
  if (baseContrast >= 4.6 && !clashesWithTintedBase) {
    return {
      background: null,
      adjusted: false,
      contrastRatio: Math.round(baseContrast * 100) / 100,
      caretColor: null
    };
  }

  // Pick whichever calm neutral side (light vs dark) gives better readability.
  const lightCandidate = buildNeutralTintedSurface(fgRgb, true);
  const darkCandidate = buildNeutralTintedSurface(fgRgb, false);
  const lightRatio = getContrastRatio(fgRgb, lightCandidate);
  const darkRatio = getContrastRatio(fgRgb, darkCandidate);

  // Prefer keeping the user's theme polarity when BOTH sides pass >= 4.5:1 comfortably.
  let chooseLight: boolean;
  if (!isDarkTheme && lightRatio >= 4.5) {
    chooseLight = true;
  } else if (isDarkTheme && darkRatio >= 4.5) {
    chooseLight = false;
  } else {
    chooseLight = lightRatio >= darkRatio;
  }

  // If saturated mid-tone red/orange/green sits near 4.5:1, favor the higher-contrast calm neutral
  // (e.g. pure bright red #FF0000 has ~4.0:1 on white vs ~5.1:1 on dark graphite).
  if (fgSat > 0.65 && Math.max(lightRatio, darkRatio) >= 4.5) {
    const preferredRatio = chooseLight ? lightRatio : darkRatio;
    const altRatio = chooseLight ? darkRatio : lightRatio;
    if (preferredRatio < 4.5 && altRatio >= 4.5) {
      chooseLight = !chooseLight;
    }
  }

  let surface = chooseLight ? lightCandidate : darkCandidate;
  let ratio = getContrastRatio(fgRgb, surface);

  // Step gently toward pure off-white/deep-charcoal if contrast is still under 4.5:1.
  const anchor: RgbColor = chooseLight ? { r: 252, g: 252, b: 251 } : { r: 19, g: 20, b: 23 };
  if (ratio < 4.5) {
    for (const step of [0.35, 0.65, 0.9, 1.0]) {
      const candidate = mixRgb(surface, anchor, step);
      const nextRatio = getContrastRatio(fgRgb, candidate);
      surface = candidate;
      ratio = nextRatio;
      if (ratio >= 4.5) break;
    }
  }

  // Subtle neutral tint check: if foreground is ultra-mid-gray/unavoidable (< 3.8),
  // push slightly toward whichever extreme is farther from fg luminance.
  if (ratio < 3.8) {
    const extreme: RgbColor = fgLum > 0.5 ? { r: 17, g: 18, b: 20 } : { r: 253, g: 253, b: 252 };
    surface = extreme;
    ratio = getContrastRatio(fgRgb, surface);
  }

  return {
    background: rgbToHex(surface),
    adjusted: true,
    contrastRatio: Math.round(ratio * 100) / 100,
    caretColor: rgbToHex(fgRgb)
  };
}

/**
 * Computes a gentle per-paragraph cushion background only when that paragraph's
 * explicit text color has poor contrast against the current editor canvas.
 */
export function computeParagraphContrastBackdrop(
  paraColor: string | null | undefined,
  canvasSurface: string
): string | null {
  const fgRgb = parseCssColorToRgb(paraColor);
  const bgRgb = parseCssColorToRgb(canvasSurface);
  if (!fgRgb || !bgRgb) return null;

  const ratio = getContrastRatio(fgRgb, bgRgb);
  if (ratio >= 4.2) return null;

  const fgLum = getRelativeLuminance(fgRgb);
  // Subtle calm neutral pill-free paragraph backdrop (no neon clash).
  return fgLum > 0.45 ? 'rgba(24, 25, 29, 0.88)' : 'rgba(248, 248, 246, 0.92)';
}
