import { MIN_SPINE_TEXT_MM, type CoverGeometry, type CoverPanel } from './coverGeometry.js';
import { ean13Modules } from './isbnBarcode.js';
import type { TorahBindingPreset } from './torahCover.js';

export interface CoverContent {
  title: string;
  subtitle: string;
  author: string;
  blurb: string;
  /** 13 validated digits, or null for no barcode. */
  isbn: string | null;
  frontImage: string | null;
  spineReadsDown: boolean;
}

export interface CoverSvgOptions {
  /** Dashed trim and spine lines, for the on-screen preview only. */
  guides?: boolean;
  /** Crop and fold marks in a slug area around the bleed. */
  marks?: boolean;
  /** CSS placed in the file, e.g. embedded @font-face rules. */
  fontCss?: string;
}

/** Text width in millimetres of `text` set at `sizeMm`. */
export type MeasureText = (text: string, sizeMm: number, bold: boolean) => number;

export const COVER_FONT = 'Frank Ruhl Libre';
const SLUG_MM = 10;
const EAN_MODULE_MM = 0.33;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number) => String(Math.round(v * 1000) / 1000);

export const estimateTextWidth: MeasureText = (text, sizeMm, bold) => text.length * sizeMm * (bold ? 0.55 : 0.5);

export function wrapText(text: string, sizeMm: number, maxWidthMm: number, bold: boolean, measure: MeasureText): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && measure(candidate, sizeMm, bold) > maxWidthMm) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/** Largest size, up to `maxMm`, at which the text wraps into `maxLines` without overflowing the width. */
function fitText(text: string, maxMm: number, minMm: number, widthMm: number, maxLines: number, measure: MeasureText) {
  let size = maxMm;
  for (;;) {
    const lines = wrapText(text, size, widthMm, true, measure);
    const fits = lines.length <= maxLines && lines.every((l) => measure(l, size, true) <= widthMm);
    if (fits || size <= minMm) return { size, lines };
    size = Math.max(minMm, size * 0.94);
  }
}

function textEl(text: string, x: number, y: number, size: number, fill: string, extra = ''): string {
  return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" fill="${fill}" direction="rtl" ${extra}>${esc(text)}</text>`;
}

function frontPanel(p: CoverPanel, g: CoverGeometry, c: CoverContent, b: TorahBindingPreset, measure: MeasureText): string {
  if (c.frontImage) {
    // Extend the picture over the bleed on the outer edge, top and bottom.
    const outerLeft = p.xMm < g.spine.xMm;
    const x = outerLeft ? 0 : p.xMm;
    return `<svg x="${n(x)}" y="0" width="${n(p.widthMm + g.bleedMm)}" height="${n(g.heightMm)}"><image href="${esc(c.frontImage)}" width="100%" height="100%" preserveAspectRatio="xMidYMid slice"/></svg>`;
  }
  const cx = p.xMm + p.widthMm / 2;
  const inset = p.widthMm * 0.07;
  const out = [0, 1.8].map((d, i) =>
    `<rect x="${n(p.xMm + inset + d)}" y="${n(p.yMm + inset + d)}" width="${n(p.widthMm - 2 * (inset + d))}" height="${n(p.heightMm - 2 * (inset + d))}" fill="none" stroke="${b.foil}" stroke-width="${i ? 0.25 : 0.7}"/>`
  );
  const width = p.widthMm - 2 * inset - 14;
  const title = fitText(c.title, p.widthMm * 0.15, 5, width, 3, measure);
  let y = p.yMm + p.heightMm * 0.3;
  for (const line of title.lines) {
    out.push(textEl(line, cx, y, title.size, b.foil, 'text-anchor="middle" font-weight="700"'));
    y += title.size * 1.15;
  }
  out.push(`<path d="M${n(cx - 18)} ${n(y - 1)}H${n(cx - 4)}M${n(cx + 4)} ${n(y - 1)}H${n(cx + 18)}M${n(cx)} ${n(y - 3.4)}l2.4 2.4-2.4 2.4-2.4-2.4z" fill="none" stroke="${b.foil}" stroke-width="0.4"/>`);
  y += 11;
  if (c.subtitle) {
    for (const line of wrapText(c.subtitle, 6, width, false, measure).slice(0, 4)) {
      out.push(textEl(line, cx, y, 6, b.ink, 'text-anchor="middle"'));
      y += 8;
    }
  }
  if (c.author) {
    const author = fitText(c.author, 7.5, 4, width, 2, measure);
    let ay = p.yMm + p.heightMm * 0.84;
    for (const line of author.lines) {
      out.push(textEl(line, cx, ay, author.size, b.foil, 'text-anchor="middle" font-weight="700"'));
      ay += author.size * 1.2;
    }
  }
  return out.join('');
}

function spinePanel(p: CoverPanel, c: CoverContent, b: TorahBindingPreset, measure: MeasureText): string {
  if (p.widthMm < MIN_SPINE_TEXT_MM) return '';
  const cx = p.xMm + p.widthMm / 2;
  const cy = p.yMm + p.heightMm / 2;
  const label = [c.title, c.author].filter(Boolean).join('  \u00B7  ');
  const { size, lines } = fitText(label, Math.min(9, p.widthMm * 0.55), 2.5, p.heightMm - 30, 1, measure);
  const rules = [12, p.heightMm - 12]
    .map((d) => `<path d="M${n(p.xMm + 1)} ${n(p.yMm + d)}h${n(p.widthMm - 2)}" stroke="${b.foil}" stroke-width="0.5"/>`)
    .join('');
  return rules + textEl(lines.join(' '), cx, cy, size, b.foil,
    `text-anchor="middle" dominant-baseline="central" font-weight="700" transform="rotate(${c.spineReadsDown ? 90 : -90} ${n(cx)} ${n(cy)})"`);
}

function barcode(digits: string, right: number, bottom: number): string {
  const modules = ean13Modules(digits);
  const w = (95 + 18) * EAN_MODULE_MM;
  const h = 25.9;
  const x = right - w;
  const y = bottom - h;
  const x0 = x + 11 * EAN_MODULE_MM;
  let bars = '';
  for (let i = 0; i < modules.length; ) {
    if (modules[i] === '0') {
      i++;
      continue;
    }
    let run = 1;
    while (modules[i + run] === '1') run++;
    const guard = i < 3 || (i >= 45 && i < 50) || i >= 92;
    bars += `M${n(x0 + i * EAN_MODULE_MM)} ${n(y + 1.5)}h${n(run * EAN_MODULE_MM)}v${guard ? 21.5 : 19.8}h-${n(run * EAN_MODULE_MM)}z`;
    i += run;
  }
  const digit = (d: string, module: number) =>
    `<text x="${n(x0 + module * EAN_MODULE_MM)}" y="${n(y + 24.4)}" font-size="3.1" font-family="monospace" fill="#000" text-anchor="middle">${d}</text>`;
  const human = digit(digits[0], -5)
    + [...digits.slice(1, 7)].map((d, i) => digit(d, 3 + 7 * i + 3.5)).join('')
    + [...digits.slice(7)].map((d, i) => digit(d, 50 + 7 * i + 3.5)).join('');
  return `<g data-part="barcode"><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="#fff"/><path d="${bars}" fill="#000"/>${human}</g>`;
}

function backPanel(p: CoverPanel, c: CoverContent, b: TorahBindingPreset, measure: MeasureText): string {
  const margin = p.widthMm * 0.12;
  const out: string[] = [];
  const size = 4.6;
  const bottomLimit = p.yMm + p.heightMm - margin - (c.isbn ? 32 : 0);
  let y = p.yMm + margin + 10;
  for (const line of wrapText(c.blurb, size, p.widthMm - 2 * margin, false, measure)) {
    if (y > bottomLimit) break;
    if (line) out.push(textEl(line, p.xMm + p.widthMm - margin, y, size, b.ink, 'text-anchor="start"'));
    y += size * 1.5;
  }
  if (c.isbn) out.push(barcode(c.isbn, p.xMm + p.widthMm - margin, p.yMm + p.heightMm - margin));
  return out.join('');
}

/** True when the back-cover text does not fit above the barcode. */
export function blurbOverflows(p: CoverPanel, c: CoverContent, measure: MeasureText = estimateTextWidth): boolean {
  const margin = p.widthMm * 0.12;
  const lines = wrapText(c.blurb, 4.6, p.widthMm - 2 * margin, false, measure).length;
  const room = p.heightMm - 2 * margin - 10 - (c.isbn ? 32 : 0);
  return lines > 0 && (lines - 1) * 4.6 * 1.5 > room;
}

function marksSvg(g: CoverGeometry): string {
  const b = g.bleedMm;
  const xs = [b, g.widthMm - b];
  const folds = [g.spine.xMm, g.spine.xMm + g.spine.widthMm];
  const ys = [b, g.heightMm - b];
  let d = '';
  for (const x of xs) d += `M${n(x)} -8V-2M${n(x)} ${n(g.heightMm + 2)}v6`;
  for (const y of ys) d += `M-8 ${n(y)}H-2M${n(g.widthMm + 2)} ${n(y)}h6`;
  let fold = '';
  for (const x of folds) fold += `M${n(x)} -8V-2M${n(x)} ${n(g.heightMm + 2)}v6`;
  return `<path d="${d}" stroke="#000" stroke-width="0.1" fill="none"/><path d="${fold}" stroke="#000" stroke-width="0.1" stroke-dasharray="1 0.6" fill="none"/>`;
}

/** Full cover artwork as an SVG in real millimetres. */
export function buildCoverSvg(
  g: CoverGeometry,
  content: CoverContent,
  binding: TorahBindingPreset,
  options: CoverSvgOptions = {},
  measure: MeasureText = estimateTextWidth
): string {
  const slug = options.marks ? SLUG_MM : 0;
  const w = g.widthMm + 2 * slug;
  const h = g.heightMm + 2 * slug;
  const guides = options.guides
    ? `<g fill="none" stroke="#fff" stroke-opacity="0.75" stroke-width="0.35" stroke-dasharray="2 1.4"><rect x="${n(g.bleedMm)}" y="${n(g.bleedMm)}" width="${n(g.widthMm - 2 * g.bleedMm)}" height="${n(g.heightMm - 2 * g.bleedMm)}"/><path d="M${n(g.spine.xMm)} 0V${n(g.heightMm)}M${n(g.spine.xMm + g.spine.widthMm)} 0V${n(g.heightMm)}"/></g>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="${n(-slug)} ${n(-slug)} ${n(w)} ${n(h)}" font-family="'${COVER_FONT}', serif">`
    + (options.fontCss ? `<style>${options.fontCss}</style>` : '')
    + (slug ? `<rect x="${-slug}" y="${-slug}" width="${n(w)}" height="${n(h)}" fill="#fff"/>` : '')
    + `<rect width="${n(g.widthMm)}" height="${n(g.heightMm)}" fill="${binding.bgTop}"/>`
    + `<rect x="${n(g.spine.xMm)}" width="${n(g.spine.widthMm)}" height="${n(g.heightMm)}" fill="${binding.spineBg}"/>`
    + frontPanel(g.front, g, content, binding, measure)
    + spinePanel(g.spine, content, binding, measure)
    + backPanel(g.back, content, binding, measure)
    + guides
    + (slug ? marksSvg(g) : '')
    + '</svg>';
}
