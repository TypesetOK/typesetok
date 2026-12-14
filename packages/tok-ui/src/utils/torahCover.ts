/**
 * Torah hardcover binding presets and real-cover resolution for document shelves
 * and document settings.
 *
 * Uses a restrained 5-tone classical sefer binding palette (burgundy, navy,
 * mahogany, obsidian leather, deep olive cloth) with gold-foil tooling — zero
 * neon/rainbow hues and zero emojis.
 */

export type TorahBindingId = 'burgundy' | 'navy' | 'mahogany' | 'obsidian' | 'olive';
export type TorahBindingChoice = TorahBindingId | 'auto';

export interface TorahBindingPreset {
  id: TorahBindingId;
  labelHe: string;
  labelEn: string;
  bgTop: string;
  bgBottom: string;
  spineBg: string;
  swatchHex: string;
  foil: string;
  foilSoft: string;
  ink: string;
  inkMuted: string;
}

export const TORAH_BINDINGS: Record<TorahBindingId, TorahBindingPreset> = {
  burgundy: {
    id: 'burgundy',
    labelHe: 'בורדו יין',
    labelEn: 'Wine Burgundy',
    bgTop: '#4F2026',
    bgBottom: '#311116',
    spineBg: '#270C10',
    swatchHex: '#4A1B21',
    foil: '#DFC180',
    foilSoft: 'rgba(223, 193, 128, 0.42)',
    ink: '#FBF4E4',
    inkMuted: 'rgba(251, 244, 228, 0.78)'
  },
  navy: {
    id: 'navy',
    labelHe: 'כחול מלכותי',
    labelEn: 'Royal Navy',
    bgTop: '#1E2D42',
    bgBottom: '#121C2B',
    spineBg: '#0D1521',
    swatchHex: '#1A273B',
    foil: '#DFC484',
    foilSoft: 'rgba(223, 196, 132, 0.42)',
    ink: '#F9F5EB',
    inkMuted: 'rgba(249, 245, 235, 0.78)'
  },
  mahogany: {
    id: 'mahogany',
    labelHe: 'חום עור',
    labelEn: 'Leather Mahogany',
    bgTop: '#4A3123',
    bgBottom: '#2F1D14',
    spineBg: '#23150E',
    swatchHex: '#432B1E',
    foil: '#DFC07C',
    foilSoft: 'rgba(223, 192, 124, 0.42)',
    ink: '#FCF5E8',
    inkMuted: 'rgba(252, 245, 232, 0.78)'
  },
  obsidian: {
    id: 'obsidian',
    labelHe: 'שחור קלאסי',
    labelEn: 'Classic Black',
    bgTop: '#282624',
    bgBottom: '#171614',
    spineBg: '#0F0E0D',
    swatchHex: '#201E1C',
    foil: '#DCBD79',
    foilSoft: 'rgba(220, 189, 121, 0.42)',
    ink: '#FAF4E6',
    inkMuted: 'rgba(250, 244, 230, 0.78)'
  },
  olive: {
    id: 'olive',
    labelHe: 'ירוק זית עמוק',
    labelEn: 'Deep Olive Cloth',
    bgTop: '#2C3B32',
    bgBottom: '#1B2720',
    spineBg: '#141D18',
    swatchHex: '#26352C',
    foil: '#DCC07F',
    foilSoft: 'rgba(220, 192, 127, 0.42)',
    ink: '#FAF5E9',
    inkMuted: 'rgba(250, 245, 233, 0.78)'
  }
};

export const TORAH_BINDING_ORDER: TorahBindingId[] = [
  'burgundy',
  'navy',
  'mahogany',
  'obsidian',
  'olive'
];

export function isTorahBindingId(value: unknown): value is TorahBindingId {
  return typeof value === 'string' && value in TORAH_BINDINGS;
}

/** Deterministic integer hash across arbitrary Unicode titles. */
export function deterministicTitleHash(title: string): number {
  let h = 2166136261;
  for (const ch of title) {
    const cp = ch.codePointAt(0) || 0;
    h ^= cp;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Picks a curated Torah binding color deterministically for a title unless an
 * explicit binding style was chosen on the document.
 */
export function resolveTorahBinding(
  title: string,
  _templateId?: string,
  customBinding?: TorahBindingChoice
): TorahBindingPreset {
  if (isTorahBindingId(customBinding)) {
    return TORAH_BINDINGS[customBinding];
  }
  const clean = title.replace(/\.tok$/i, '').trim() || 'ספר';
  const idx = deterministicTitleHash(clean) % TORAH_BINDING_ORDER.length;
  return TORAH_BINDINGS[TORAH_BINDING_ORDER[idx]];
}

/**
 * Validates whether a cover image URL/data URI is safe and well-formed to render
 * inside an `<img>` element under the app CSP (`img-src 'self' data: blob:`).
 */
export function isValidCoverImageSrc(src: unknown): src is string {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed || trimmed.length < 5) return false;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);(?:base64,|utf8,|charset=)/i.test(trimmed)) {
    return true;
  }
  if (/^(?:blob:|asset:|https:\/\/asset\.localhost\/|\.\/|\/(?!\/))/i.test(trimmed)) {
    return true;
  }
  return false;
}

export interface BookCoverInput {
  name: string;
  title?: string;
  author?: string;
  templateId?: string;
  coverImage?: string;
  coverSubtitle?: string;
  coverBinding?: TorahBindingChoice;
}

export interface ResolvedBookCover {
  kind: 'real' | 'torah';
  title: string;
  subtitle?: string;
  author?: string;
  imageSrc?: string;
  binding: TorahBindingPreset;
}

export function resolveRecentBookCover(project: BookCoverInput): ResolvedBookCover {
  const cleanTitle = (project.title || project.name || '').replace(/\.tok$/i, '').trim() || 'ספר ללא שם';
  const subtitle = project.coverSubtitle?.trim() || undefined;
  const author = project.author?.trim() || undefined;
  const binding = resolveTorahBinding(cleanTitle, project.templateId, project.coverBinding);
  const imageSrc = isValidCoverImageSrc(project.coverImage) ? project.coverImage.trim() : undefined;

  return {
    kind: imageSrc ? 'real' : 'torah',
    title: cleanTitle,
    subtitle,
    author,
    imageSrc,
    binding
  };
}

/**
 * Restrained geometric gold-foil emblem inspired by traditional stamped sefer
 * cartouches and crown medallions (strictly inline vector strokes, zero emojis).
 */
export function torahCoverEmblemSvg(seedTitle = ''): string {
  const variant = deterministicTitleHash(seedTitle) % 2;
  if (variant === 0) {
    // Classical Torah crown & filigree rosette
    return (
      '<svg viewBox="0 0 64 22" width="44" height="15" aria-hidden="true" focusable="false">' +
      '<path d="M6 15 H22 M42 15 H58" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" opacity="0.65"/>' +
      '<path d="M23 16 L25 9 L29 12 L32 5 L35 12 L39 9 L41 16 Z" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/>' +
      '<line x1="23" y1="18.5" x2="41" y2="18.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>' +
      '<circle cx="32" cy="3.2" r="1.2" fill="currentColor"/>' +
      '</svg>'
    );
  }
  // Stepped classical diamond medallion with side flourishes
  return (
    '<svg viewBox="0 0 64 22" width="44" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M7 11 H23 M41 11 H57" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" opacity="0.65"/>' +
    '<polygon points="32,3 39,11 32,19 25,11" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/>' +
    '<polygon points="32,7 35.5,11 32,15 28.5,11" fill="currentColor" opacity="0.82"/>' +
    '<circle cx="21" cy="11" r="1.1" fill="currentColor" opacity="0.7"/>' +
    '<circle cx="43" cy="11" r="1.1" fill="currentColor" opacity="0.7"/>' +
    '</svg>'
  );
}

/**
 * Downscales and compresses an uploaded cover image into a lightweight Data URL
 * suitable for embedding inside `.tok` document settings and the home shelf.
 */
export async function resizeCoverImageFile(
  file: File,
  maxWidth = 360,
  maxHeight = 508
): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read cover image'));
    reader.readAsDataURL(file);
  });

  if (file.type === 'image/svg+xml' && dataUrl.length <= 160_000) {
    return dataUrl;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid cover image'));
      el.src = dataUrl;
    });

    const natW = img.naturalWidth || maxWidth;
    const natH = img.naturalHeight || maxHeight;
    const scale = Math.min(1, maxWidth / natW, maxHeight / natH);
    const outW = Math.max(1, Math.round(natW * scale));
    const outH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    const outType = file.type === 'image/png' ? 'image/jpeg' : (file.type === 'image/webp' ? 'image/webp' : 'image/jpeg');
    const compressed = canvas.toDataURL(outType, 0.86);
    if (compressed && compressed.startsWith('data:image/') && compressed.length < dataUrl.length) {
      return compressed;
    }
    return compressed && dataUrl.length > 220_000 ? compressed : dataUrl;
  } catch {
    return dataUrl;
  }
}
