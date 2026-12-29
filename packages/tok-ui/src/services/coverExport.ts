import { COVER_FONT, type MeasureText } from '../utils/coverArtwork.js';

const PNG_DPI = 300;
let fontCssPromise: Promise<string> | null = null;

async function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Data-URI @font-face rules for the given families, taken from the fonts this app ships. */
export async function embeddedFontCss(families: string[]): Promise<string> {
  const rules: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = rule.style.getPropertyValue('font-family').replace(/["']/g, '').trim();
      if (!families.includes(family)) continue;
      const url = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue('src'))?.[1];
      if (!url) continue;
      const res = await fetch(new URL(url, document.baseURI));
      if (!res.ok) throw new Error(`Font request failed: ${res.status}`);
      const data = await toDataUrl(await res.blob());
      const range = rule.style.getPropertyValue('unicode-range');
      rules.push(`@font-face{font-family:'${family}';font-weight:${rule.style.getPropertyValue('font-weight') || 400};src:url(${data});${range ? `unicode-range:${range};` : ''}}`);
    }
  }
  return rules.join('');
}

/** The cover font as data-URI @font-face rules: the exported SVG must carry its own font. */
export function coverFontCss(): Promise<string> {
  fontCssPromise ??= embeddedFontCss([COVER_FONT]).catch((err) => {
    fontCssPromise = null;
    throw err;
  });
  return fontCssPromise;
}

export function createTextMeasurer(): MeasureText | undefined {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return undefined;
  return (text, sizeMm, bold) => {
    ctx.font = `${bold ? 700 : 400} 100px '${COVER_FONT}', serif`;
    return (ctx.measureText(text).width / 100) * sizeMm;
  };
}

/** Draws the artwork's text with the fonts already loaded in the page, in the SVG's own millimetre units. */
async function drawText(ctx: CanvasRenderingContext2D, texts: Element[]): Promise<void> {
  const fontOf = (node: Element) =>
    `${node.getAttribute('font-weight') || 400} ${node.getAttribute('font-size')}px ${node.getAttribute('font-family') || `'${COVER_FONT}', serif`}`;
  await Promise.all(texts.map((node) => document.fonts.load(fontOf(node), node.textContent || '')));
  for (const node of texts) {
    const x = Number(node.getAttribute('x'));
    const y = Number(node.getAttribute('y'));
    const rotation = /rotate\((-?[\d.]+)/.exec(node.getAttribute('transform') || '');
    ctx.save();
    ctx.translate(x, y);
    if (rotation) ctx.rotate((Number(rotation[1]) * Math.PI) / 180);
    ctx.font = fontOf(node);
    ctx.fillStyle = node.getAttribute('fill') || '#000';
    ctx.direction = node.getAttribute('direction') === 'rtl' ? 'rtl' : 'ltr';
    ctx.textAlign = node.getAttribute('text-anchor') === 'middle' ? 'center' : 'start';
    ctx.textBaseline = node.getAttribute('dominant-baseline') === 'central' ? 'middle' : 'alphabetic';
    ctx.fillText(node.textContent || '', 0, 0);
    ctx.restore();
  }
}

/**
 * Text is drawn separately from the rest of the SVG: fonts embedded in an SVG image load after
 * its `decode()` resolves, so drawing it whole can silently produce a cover with no text.
 */
export async function rasterizeCoverCanvas(svg: string, dpi: number): Promise<HTMLCanvasElement> {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const [left, top, widthMm, heightMm] = root.getAttribute('viewBox')!.split(' ').map(Number);
  const texts = Array.from(root.querySelectorAll('text'));
  texts.forEach((node) => node.remove());
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const pxPerMm = dpi / 25.4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(widthMm * pxPerMm);
    canvas.height = Math.round(heightMm * pxPerMm);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(pxPerMm, 0, 0, pxPerMm, -left * pxPerMm, -top * pxPerMm);
    await drawText(ctx, texts);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function rasterizeCover(svg: string): Promise<Blob> {
  const canvas = await rasterizeCoverCanvas(svg, PNG_DPI);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))), 'image/png'));
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
