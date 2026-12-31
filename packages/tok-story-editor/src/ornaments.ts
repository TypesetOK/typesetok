/**
 * Canonical built-in vector ornament catalog (single source of truth for TS UI,
 * Story Editor, Canvas Preview, Print, and mirrored 1:1 with `crates/tok-pdf/src/ornament.rs`).
 *
 * Every ornament uses pure closed cubic/quadratic Bezier SVG geometry with explicit
 * paint attributes (`fill`/`stroke`) on each shape element so it compiles identically
 * in browsers, print stylesheets, and the Rust zero-dependency SVG-to-PDF vector compiler.
 */

export type OrnamentCategory = 'flourish' | 'rule' | 'tailpiece' | 'sacred';

export type OrnamentPlacement =
  | 'AfterParagraph'
  | 'BeforeParagraph'
  | 'SectionHeaderFrame'
  | 'SectionFooterVignette';

export type OrnamentAlignment = 'Right' | 'Center' | 'Left';

export interface VectorOrnamentSpec {
  id: string;
  labelHe: string;
  labelEn: string;
  category: OrnamentCategory;
  defaultWidthPt: number;
  defaultHeightPt: number;
  /** Compact inline SVG with viewBox and `currentColor` paint. */
  svg: string;
  /** Whether suitable as a centered footnote separator flourish. */
  footnoteSeparator?: boolean;
}

export const ORNAMENT_CATEGORY_LABELS: Record<OrnamentCategory, { he: string; en: string }> = {
  flourish: { he: 'ענפים ועיטורי ספר', en: 'Scrollwork & Branches' },
  rule: { he: 'קווי הפרדה מעוטרים', en: 'Ornamental Rules' },
  tailpiece: { he: 'סיומי פרק ופרשה', en: 'Section Tailpieces' },
  sacred: { he: 'עיטורי קודש מסורתיים', en: 'Traditional Sacred' }
};

/**
 * Built-in divider and tailpiece vector ornaments.
 * All shapes are mathematically mirror-symmetric and compiled natively into
 * vector CMYK/Spot PDF paths by `tok-pdf::ornament::SvgVectorCompiler`.
 */
export const VECTOR_ORNAMENTS: readonly VectorOrnamentSpec[] = [
  {
    id: 'scroll_branch_classic',
    labelHe: 'ענפי גלילה קלאסיים',
    labelEn: 'Classic Scrollwork Branches',
    category: 'flourish',
    defaultWidthPt: 180,
    defaultHeightPt: 24,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 240 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M120 7.5 L125.5 16 L120 24.5 L114.5 16 Z" fill="currentColor"/><path d="M120 11.5 L122.7 16 L120 20.5 L117.3 16 Z" fill="none" stroke="currentColor" stroke-width="0.9"/><path d="M111.5 16 C100 16 90 9 76 9.5 C64 10 56 17.5 44 17 C33 16.6 25 10.5 16 12 C11.5 12.8 9 16 11 19.2 C12.6 21.8 16.5 21.4 16.8 18.6 C17 16.8 15 16.2 14.3 17.5 C15.2 15.2 19.2 15.6 19.2 18.6 C19.2 22.8 13.8 24.6 10.2 21.6 C6.5 18.6 7 11.8 14.5 9.8 C25 7 34 14.2 44.5 14.5 C55.5 14.8 63 6.8 76.5 7 C91.5 7.2 101 14.2 111.5 14.6 Z" fill="currentColor"/><path d="M107 17.4 C96 17.8 89 23.2 76.5 23.2 C66 23.2 59.5 18.5 52 19.2 C47 19.7 45 23.5 48.2 24.8 C50.6 25.8 52.8 24.2 51.9 22.2 C52.8 21.2 55 23.2 53.5 25.2 C51.2 28.2 45 27.6 43.4 23.2 C42 19.4 45.8 16.2 52 16.2 C60 16.2 66.5 20.8 76.5 20.8 C88 20.8 96 16.2 107 16.2 Z" fill="currentColor"/><path d="M88 11.5 C83 6.5 76 4.8 69 6 C75 7.6 80 10.2 84.5 13 Z" fill="currentColor"/><path d="M62 21.5 C58 25.2 52 26.8 46.5 26 C51 24.2 55.5 22.2 59.5 20.2 Z" fill="currentColor"/><path d="M35 13.8 C30 9.4 23.5 7.8 17.5 8.8 C22.5 10.4 27 12.6 31.5 15 Z" fill="currentColor"/><path d="M128.5 16 C140 16 150 9 164 9.5 C176 10 184 17.5 196 17 C207 16.6 215 10.5 224 12 C228.5 12.8 231 16 229 19.2 C227.4 21.8 223.5 21.4 223.2 18.6 C223 16.8 225 16.2 225.7 17.5 C224.8 15.2 220.8 15.6 220.8 18.6 C220.8 22.8 226.2 24.6 229.8 21.6 C233.5 18.6 233 11.8 225.5 9.8 C215 7 206 14.2 195.5 14.5 C184.5 14.8 177 6.8 163.5 7 C148.5 7.2 139 14.2 128.5 14.6 Z" fill="currentColor"/><path d="M133 17.4 C144 17.8 151 23.2 163.5 23.2 C174 23.2 180.5 18.5 188 19.2 C193 19.7 195 23.5 191.8 24.8 C189.4 25.8 187.2 24.2 188.1 22.2 C187.2 21.2 185 23.2 186.5 25.2 C188.8 28.2 195 27.6 196.6 23.2 C198 19.4 194.2 16.2 188 16.2 C180 16.2 173.5 20.8 163.5 20.8 C152 20.8 144 16.2 133 16.2 Z" fill="currentColor"/><path d="M152 11.5 C157 6.5 164 4.8 171 6 C165 7.6 160 10.2 155.5 13 Z" fill="currentColor"/><path d="M178 21.5 C182 25.2 188 26.8 193.5 26 C189 24.2 184.5 22.2 180.5 20.2 Z" fill="currentColor"/><path d="M205 13.8 C210 9.4 216.5 7.8 222.5 8.8 C217.5 10.4 213 12.6 208.5 15 Z" fill="currentColor"/><circle cx="120" cy="4.2" r="1.4" fill="currentColor"/><circle cx="120" cy="27.8" r="1.4" fill="currentColor"/></svg>`
  },
  {
    id: 'laurel_divider',
    labelHe: 'ענפי זית ודפנה',
    labelEn: 'Olive & Laurel Branches',
    category: 'flourish',
    defaultWidthPt: 180,
    defaultHeightPt: 24,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 240 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M111 16 C88 16 62 15.2 38 16.8 C27 17.5 18 19.2 11 21.4 C18 18 28 15.8 39 14.8 C62 12.8 88 14.2 111 14.8 Z" fill="currentColor"/><path d="M100 14.4 C96 8.2 88 5.4 81.5 6.8 C86 9.8 92 12.4 98 15 Z" fill="currentColor"/><path d="M92 16.4 C87.5 22.2 80 25 73.5 23.6 C78.5 20.6 84.5 18.2 90.5 16 Z" fill="currentColor"/><path d="M77 13.8 C72.5 7.8 64.5 5 58 6.4 C62.8 9.4 68.8 11.8 75 14.4 Z" fill="currentColor"/><path d="M68 16.6 C63.5 22.4 55.5 25.2 49 23.8 C54 20.8 60 18.4 66.2 16 Z" fill="currentColor"/><path d="M53 14.2 C48.2 8.4 40 6 33.5 7.6 C38.5 10.4 44.5 12.6 51 14.8 Z" fill="currentColor"/><path d="M44 17 C39.5 22.6 31.8 25 25.5 23.4 C30.5 20.6 36.5 18.4 42.2 16.4 Z" fill="currentColor"/><path d="M29 15.6 C24.5 10.6 18 9 12.5 11 C17 12.8 22 14.4 27 16.2 Z" fill="currentColor"/><path d="M129 16 C152 16 178 15.2 202 16.8 C213 17.5 222 19.2 229 21.4 C222 18 212 15.8 201 14.8 C178 12.8 152 14.2 129 14.8 Z" fill="currentColor"/><path d="M140 14.4 C144 8.2 152 5.4 158.5 6.8 C154 9.8 148 12.4 142 15 Z" fill="currentColor"/><path d="M148 16.4 C152.5 22.2 160 25 166.5 23.6 C161.5 20.6 155.5 18.2 149.5 16 Z" fill="currentColor"/><path d="M163 13.8 C167.5 7.8 175.5 5 182 6.4 C177.2 9.4 171.2 11.8 165 14.4 Z" fill="currentColor"/><path d="M172 16.6 C176.5 22.4 184.5 25.2 191 23.8 C186 20.8 180 18.4 173.8 16 Z" fill="currentColor"/><path d="M187 14.2 C191.8 8.4 200 6 206.5 7.6 C201.5 10.4 195.5 12.6 189 14.8 Z" fill="currentColor"/><path d="M196 17 C200.5 22.6 208.2 25 214.5 23.4 C209.5 20.6 203.5 18.4 197.8 16.4 Z" fill="currentColor"/><path d="M211 15.6 C215.5 10.6 222 9 227.5 11 C223 12.8 218 14.4 213 16.2 Z" fill="currentColor"/><circle cx="120" cy="15.5" r="3.4" fill="currentColor"/><circle cx="113.2" cy="15.5" r="1.8" fill="currentColor"/><circle cx="126.8" cy="15.5" r="1.8" fill="currentColor"/><circle cx="120" cy="9.2" r="1.6" fill="currentColor"/><circle cx="120" cy="21.8" r="1.6" fill="currentColor"/></svg>`
  },
  {
    id: 'vine_arabesque',
    labelHe: 'ערבסקה מעוגלת',
    labelEn: 'Arabesque Vine Scroll',
    category: 'flourish',
    defaultWidthPt: 192,
    defaultHeightPt: 26,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 260 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 6 C134 11 134 15 130 18 C126 15 126 11 130 6 Z" fill="currentColor"/><path d="M130 30 C134 25 134 21 130 18 C126 21 126 25 130 30 Z" fill="currentColor"/><path d="M119 18 C124 14.2 127.5 14.2 130 18 C127.5 21.8 124 21.8 119 18 Z" fill="currentColor"/><path d="M141 18 C136 14.2 132.5 14.2 130 18 C132.5 21.8 136 21.8 141 18 Z" fill="currentColor"/><path d="M116 18 C102 18 93 8 76 8 C61 8 53 26 36 26 C24 26 15 19.5 11 13.5 C16.5 20.5 25.5 28.4 37.5 28.4 C55.5 28.4 63.5 10.6 76.5 10.6 C91.5 10.6 101 19.6 116 19.2 Z" fill="currentColor"/><path d="M116 18 C102 18 93 28 76 28 C61 28 53 10 36 10 C24 10 15 16.5 11 22.5 C16.5 15.5 25.5 7.6 37.5 7.6 C55.5 7.6 63.5 25.4 76.5 25.4 C91.5 25.4 101 16.4 116 16.8 Z" fill="currentColor"/><path d="M144 18 C158 18 167 8 184 8 C199 8 207 26 224 26 C236 26 245 19.5 249 13.5 C243.5 20.5 234.5 28.4 222.5 28.4 C204.5 28.4 196.5 10.6 183.5 10.6 C168.5 10.6 159 19.6 144 19.2 Z" fill="currentColor"/><path d="M144 18 C158 18 167 28 184 28 C199 28 207 10 224 10 C236 10 245 16.5 249 22.5 C243.5 15.5 234.5 7.6 222.5 7.6 C204.5 7.6 196.5 25.4 183.5 25.4 C168.5 25.4 159 16.4 144 16.8 Z" fill="currentColor"/><circle cx="76" cy="18" r="2.2" fill="currentColor"/><circle cx="184" cy="18" r="2.2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/><circle cx="249" cy="18" r="2" fill="currentColor"/><circle cx="36" cy="18" r="1.8" fill="currentColor"/><circle cx="224" cy="18" r="1.8" fill="currentColor"/></svg>`
  },
  {
    id: 'acanthus_crest',
    labelHe: 'עיטור עלים מסולסל',
    labelEn: 'Acanthus Crest Flourish',
    category: 'flourish',
    defaultWidthPt: 184,
    defaultHeightPt: 28,
    svg: `<svg viewBox="0 0 260 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 5 C135.5 12 138 19 130 24 C122 19 124.5 12 130 5 Z" fill="currentColor"/><path d="M130 35 C134 30 135 26 130 24 C125 26 126 30 130 35 Z" fill="currentColor"/><path d="M123 22 C116 14 104 8 88 9 C76 9.8 68 18.5 55 19.5 C42 20.5 31 12 20 12.5 C12.5 12.8 8 18 11 22.8 C13 26 18 26.2 19.5 23 C20.6 20.6 18.4 18.4 16.5 19.8 C18.5 16.8 23.2 18.5 22.2 22.6 C21 27.6 13.8 29.8 9.2 25.4 C4 20.4 6 10.6 18 9.2 C31 7.6 42 16 55 15.5 C66.5 15 74.5 5.6 88 5.2 C104.5 4.8 118 10.8 126 19 Z" fill="currentColor"/><path d="M118 24 C107 24.5 96 31.2 82 31 C68 30.8 59 23.5 48 25 C42 25.8 39 29.8 42.2 31.4 C44.5 32.5 46.8 31 46 28.8 C47.6 27.8 49.5 30.4 47.6 32.6 C44.6 35.8 38.2 34.4 37.2 29.6 C36.2 24.8 41.2 21.4 48.2 21.4 C60 21.4 68.5 27.8 82 28 C95 28.2 106 22.8 118 22.5 Z" fill="currentColor"/><path d="M137 22 C144 14 156 8 172 9 C184 9.8 192 18.5 205 19.5 C218 20.5 229 12 240 12.5 C247.5 12.8 252 18 249 22.8 C247 26 242 26.2 240.5 23 C239.4 20.6 241.6 18.4 243.5 19.8 C241.5 16.8 236.8 18.5 237.8 22.6 C239 27.6 246.2 29.8 250.8 25.4 C256 20.4 254 10.6 242 9.2 C229 7.6 218 16 205 15.5 C193.5 15 185.5 5.6 172 5.2 C155.5 4.8 142 10.8 134 19 Z" fill="currentColor"/><path d="M142 24 C153 24.5 164 31.2 178 31 C192 30.8 201 23.5 212 25 C218 25.8 221 29.8 217.8 31.4 C215.5 32.5 213.2 31 214 28.8 C212.4 27.8 210.5 30.4 212.4 32.6 C215.4 35.8 221.8 34.4 222.8 29.6 C223.8 24.8 218.8 21.4 211.8 21.4 C200 21.4 191.5 27.8 178 28 C165 28.2 154 22.8 142 22.5 Z" fill="currentColor"/><path d="M106 10.5 C101 5.2 94 3.4 87 4.4 C93 6.2 98 8.8 102.5 11.8 Z" fill="currentColor"/><path d="M154 10.5 C159 5.2 166 3.4 173 4.4 C167 6.2 162 8.8 157.5 11.8 Z" fill="currentColor"/><circle cx="130" cy="2.8" r="1.5" fill="currentColor"/></svg>`
  },
  {
    id: 'filigree_rule',
    labelHe: 'קו פיליגרן עם קצוות',
    labelEn: 'Filigree Swirl Rule',
    category: 'rule',
    defaultWidthPt: 204,
    defaultHeightPt: 19,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 260 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 4.5 L137.5 12 L130 19.5 L122.5 12 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M130 8 L134 12 L130 16 L126 12 Z" fill="currentColor"/><path d="M117 12 C96 10.2 68 10.6 24 11.4 L24 12.6 C68 13.4 96 13.8 117 12 Z" fill="currentColor"/><path d="M24 11.4 C18 11.4 15 6.8 11 7.6 C7 8.4 6 12.4 8.5 14.8 C10.4 16.6 13.5 16.2 14 14 C14.4 12.4 12.8 11.6 11.9 12.8 C12.8 10.8 15.6 11.6 15.2 14.2 C14.6 17.6 10 18.8 7 15.8 C3.8 12.6 5.2 6.8 10.8 6 C16 5.2 19.2 9.8 25 10.2 Z" fill="currentColor"/><path d="M143 12 C164 10.2 192 10.6 236 11.4 L236 12.6 C192 13.4 164 13.8 143 12 Z" fill="currentColor"/><path d="M236 11.4 C242 11.4 245 6.8 249 7.6 C253 8.4 254 12.4 251.5 14.8 C249.6 16.6 246.5 16.2 246 14 C245.6 12.4 247.2 11.6 248.1 12.8 C247.2 10.8 244.4 11.6 244.8 14.2 C245.4 17.6 250 18.8 253 15.8 C256.2 12.6 254.8 6.8 249.2 6 C244 5.2 240.8 9.8 235 10.2 Z" fill="currentColor"/><path d="M117 12 C110 8 104 6.6 98 8.2 C104 9.2 109.5 10.8 114 13 Z" fill="currentColor"/><path d="M117 12 C110 16 104 17.4 98 15.8 C104 14.8 109.5 13.2 114 11 Z" fill="currentColor"/><path d="M143 12 C150 8 156 6.6 162 8.2 C156 9.2 150.5 10.8 146 13 Z" fill="currentColor"/><path d="M143 12 C150 16 156 17.4 162 15.8 C156 14.8 150.5 13.2 146 11 Z" fill="currentColor"/></svg>`
  },
  {
    id: 'double_scroll_rule',
    labelHe: 'קו כפול מעוטר',
    labelEn: 'Double Scroll Rule',
    category: 'rule',
    defaultWidthPt: 204,
    defaultHeightPt: 19,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 260 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><line x1="16" y1="9.2" x2="108" y2="9.2" stroke="currentColor" stroke-width="1.35"/><line x1="16" y1="14.8" x2="108" y2="14.8" stroke="currentColor" stroke-width="0.75"/><line x1="152" y1="9.2" x2="244" y2="9.2" stroke="currentColor" stroke-width="1.35"/><line x1="152" y1="14.8" x2="244" y2="14.8" stroke="currentColor" stroke-width="0.75"/><path d="M108 9.2 Q116 4 122 12 Q116 20 108 14.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M152 9.2 Q144 4 138 12 Q144 20 152 14.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M130 5 L136.5 12 L130 19 L123.5 12 Z" fill="currentColor"/><circle cx="130" cy="12" r="2.1" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="11.5" cy="12" r="2.3" fill="currentColor"/><circle cx="248.5" cy="12" r="2.3" fill="currentColor"/><line x1="4" y1="12" x2="7.5" y2="12" stroke="currentColor" stroke-width="1.2"/><line x1="252.5" y1="12" x2="256" y2="12" stroke="currentColor" stroke-width="1.2"/></svg>`
  },
  {
    id: 'tapered_diamond_rule',
    labelHe: 'קו מדורג ומעוין',
    labelEn: 'Tapered Diamond Rule',
    category: 'rule',
    defaultWidthPt: 196,
    defaultHeightPt: 15,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 260 20" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 3 L137.5 10 L130 17 L122.5 10 Z" fill="currentColor"/><path d="M119.5 10 C102 8.2 58 8.8 10 9.6 L10 10.4 C58 11.2 102 11.8 119.5 10 Z" fill="currentColor"/><path d="M140.5 10 C158 8.2 202 8.8 250 9.6 L250 10.4 C202 11.2 158 11.8 140.5 10 Z" fill="currentColor"/><circle cx="114" cy="10" r="1.6" fill="currentColor"/><circle cx="146" cy="10" r="1.6" fill="currentColor"/><circle cx="7" cy="10" r="1.3" fill="currentColor"/><circle cx="253" cy="10" r="1.3" fill="currentColor"/></svg>`
  },
  {
    id: 'fleuron_triad',
    labelHe: 'שלישיית עלעלי סיום',
    labelEn: 'Aldine Fleuron Triad',
    category: 'tailpiece',
    defaultWidthPt: 132,
    defaultHeightPt: 22,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 180 30" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M90 5 C95 8 98 12.5 96.5 16.8 C95 20.8 90 22.8 90 26 C90 22.8 85 20.8 83.5 16.8 C82 12.5 85 8 90 5 Z" fill="currentColor"/><path d="M84 18 C75 18 68 11.5 60 12.5 C54.5 13.2 51 17 51 19.5 C55 18 59 15.6 64 16 C70 16.5 76 20 84 19.5 Z" fill="currentColor"/><path d="M96 18 C105 18 112 11.5 120 12.5 C125.5 13.2 129 17 129 19.5 C125 18 121 15.6 116 16 C110 16.5 104 20 96 19.5 Z" fill="currentColor"/><path d="M51 15.5 C45 10 38 11.5 34 15.5 C38 19.5 45 21 51 15.5 Z" fill="currentColor"/><path d="M129 15.5 C135 10 142 11.5 146 15.5 C142 19.5 135 21 129 15.5 Z" fill="currentColor"/><path d="M31 15.5 L12 15.5" stroke="currentColor" stroke-width="1.1"/><path d="M149 15.5 L168 15.5" stroke="currentColor" stroke-width="1.1"/><circle cx="9" cy="15.5" r="1.6" fill="currentColor"/><circle cx="171" cy="15.5" r="1.6" fill="currentColor"/><circle cx="71" cy="8.5" r="1.4" fill="currentColor"/><circle cx="109" cy="8.5" r="1.4" fill="currentColor"/></svg>`
  },
  {
    id: 'floral_parasha',
    labelHe: 'עיטור פרשה / פרחים',
    labelEn: 'Floral Parasha',
    category: 'tailpiece',
    defaultWidthPt: 164,
    defaultHeightPt: 25,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 220 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M110 4 C115.5 9.5 115.5 15 110 17 C104.5 15 104.5 9.5 110 4 Z" fill="currentColor"/><path d="M110 30 C115.5 24.5 115.5 19 110 17 C104.5 19 104.5 24.5 110 30 Z" fill="currentColor"/><path d="M97 17 C102.5 11.5 108 11.5 110 17 C108 22.5 102.5 22.5 97 17 Z" fill="currentColor"/><path d="M123 17 C117.5 11.5 112 11.5 110 17 C112 22.5 117.5 22.5 123 17 Z" fill="currentColor"/><path d="M99 8 C105.5 9.5 108.5 13 110 17 C106 15.5 101.5 13 99 8 Z" fill="currentColor"/><path d="M121 8 C114.5 9.5 111.5 13 110 17 C114 15.5 118.5 13 121 8 Z" fill="currentColor"/><path d="M99 26 C105.5 24.5 108.5 21 110 17 C106 18.5 101.5 21 99 26 Z" fill="currentColor"/><path d="M121 26 C114.5 24.5 111.5 21 110 17 C114 18.5 118.5 21 121 26 Z" fill="currentColor"/><path d="M94 17 C80 17 70 9 54 10 C42 10.8 34 18 22 18 C15 18 10 14.5 8 11.5 C12.5 16.5 17.5 20.4 23 20.4 C36 20.4 43 13 54.5 12.6 C69 12 79 19 94 18.4 Z" fill="currentColor"/><path d="M84 18.5 C74 22.5 64 26 52 24.5 C61 22.8 70 20.2 79 17.6 Z" fill="currentColor"/><path d="M126 17 C140 17 150 9 166 10 C178 10.8 186 18 198 18 C205 18 210 14.5 212 11.5 C207.5 16.5 202.5 20.4 197 20.4 C184 20.4 177 13 165.5 12.6 C151 12 141 19 126 18.4 Z" fill="currentColor"/><path d="M136 18.5 C146 22.5 156 26 168 24.5 C159 22.8 150 20.2 141 17.6 Z" fill="currentColor"/><circle cx="110" cy="17" r="2.1" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="6" cy="17" r="1.8" fill="currentColor"/><circle cx="214" cy="17" r="1.8" fill="currentColor"/></svg>`
  },
  {
    id: 'menorah_divider',
    labelHe: 'מנורה ומפריד',
    labelEn: 'Menorah Divider',
    category: 'sacred',
    defaultWidthPt: 156,
    defaultHeightPt: 28,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 220 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><line x1="110" y1="7" x2="110" y2="33" stroke="currentColor" stroke-width="2.1"/><path d="M98 33 Q110 29 122 33 L125 36 L95 36 Z" fill="currentColor"/><path d="M110 26 C99 26 92 18 92 9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M110 26 C121 26 128 18 128 9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M110 22 C103 22 98 16.5 98 9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M110 22 C117 22 122 16.5 122 9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M110 18 C106 18 104 14 104 9" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M110 18 C114 18 116 14 116 9" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="92" cy="6.6" r="1.3" fill="currentColor"/><circle cx="98" cy="6.6" r="1.3" fill="currentColor"/><circle cx="104" cy="6.6" r="1.3" fill="currentColor"/><circle cx="110" cy="4.6" r="1.5" fill="currentColor"/><circle cx="116" cy="6.6" r="1.3" fill="currentColor"/><circle cx="122" cy="6.6" r="1.3" fill="currentColor"/><circle cx="128" cy="6.6" r="1.3" fill="currentColor"/><path d="M84 20 C68 20 56 12.5 40 13.2 C28 13.8 20 21 10 21 C18 18.8 28 15.8 40 15.6 C55 15.4 68 22.2 84 21.8 Z" fill="currentColor"/><path d="M136 20 C152 20 164 12.5 180 13.2 C192 13.8 200 21 210 21 C202 18.8 192 15.8 180 15.6 C165 15.4 152 22.2 136 21.8 Z" fill="currentColor"/><circle cx="7" cy="20.5" r="1.7" fill="currentColor"/><circle cx="213" cy="20.5" r="1.7" fill="currentColor"/></svg>`
  },
  {
    id: 'crown_torah',
    labelHe: 'כתר תורה',
    labelEn: 'Torah Crown',
    category: 'sacred',
    defaultWidthPt: 148,
    defaultHeightPt: 34,
    svg: `<svg viewBox="0 0 200 46" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M70 33 L64 17 Q77 23 85 24 Q94 12 100 9 Q106 12 115 24 Q123 23 136 17 L130 33 Z" fill="currentColor"/><rect x="70" y="35.5" width="60" height="3.2" rx="1.6" fill="currentColor"/><circle cx="100" cy="6.2" r="2.7" fill="currentColor"/><circle cx="64" cy="14.2" r="2.1" fill="currentColor"/><circle cx="136" cy="14.2" r="2.1" fill="currentColor"/><circle cx="85" cy="20.6" r="1.5" fill="currentColor"/><circle cx="115" cy="20.6" r="1.5" fill="currentColor"/><path d="M62 28 C48 28 38 19.5 24 20.5 C16 21 10 26.5 13 30.5 C15 33 19.2 32 18.8 29 C16.4 30.4 14.5 28 16.5 25.4 C19.4 21.8 27 22.8 36 27.6 C44 31.8 53 31.2 62 29.8 Z" fill="currentColor"/><path d="M138 28 C152 28 162 19.5 176 20.5 C184 21 190 26.5 187 30.5 C185 33 180.8 32 181.2 29 C183.6 30.4 185.5 28 183.5 25.4 C180.6 21.8 173 22.8 164 27.6 C156 31.8 147 31.2 138 29.8 Z" fill="currentColor"/></svg>`
  },
  {
    id: 'star_tailpiece',
    labelHe: 'חותם מגן דוד',
    labelEn: 'Star Tailpiece',
    category: 'sacred',
    defaultWidthPt: 116,
    defaultHeightPt: 34,
    footnoteSeparator: true,
    svg: `<svg viewBox="0 0 160 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polygon points="80,6 96,33 64,33" fill="none" stroke="currentColor" stroke-width="1.8"/><polygon points="80,42 64,15 96,15" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="80" cy="24" r="2.8" fill="currentColor"/><path d="M56 24 C44 24 35 16.5 22 17.5 C14 18 9 23 12 26.8 C14 29.4 17.8 28.4 17.4 25.8 C15.2 27 13.8 24.8 15.6 22.6 C18.2 19.5 25.2 20.4 33 24.2 C40 27.6 48 26.6 56 25.4 Z" fill="currentColor"/><path d="M104 24 C116 24 125 16.5 138 17.5 C146 18 151 23 148 26.8 C146 29.4 142.2 28.4 142.6 25.8 C144.8 27 146.2 24.8 144.4 22.6 C141.8 19.5 134.8 20.4 127 24.2 C120 27.6 112 26.6 104 25.4 Z" fill="currentColor"/><circle cx="8" cy="24" r="1.5" fill="currentColor"/><circle cx="152" cy="24" r="1.5" fill="currentColor"/></svg>`
  },
  {
    id: 'memorial_candle_single',
    labelHe: 'נר נשמה קלאסי',
    labelEn: 'Memorial Candle',
    category: 'sacred',
    defaultWidthPt: 48,
    defaultHeightPt: 64,
    svg: `<svg viewBox="0 0 64 88" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M32 6 C38 16 40 24 32 30 C24 24 26 16 32 6 Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M32 13 C35 18 35.5 22 32 26 C28.5 22 29 18 32 13 Z" fill="currentColor"/><line x1="32" y1="30" x2="32" y2="35" stroke="currentColor" stroke-width="1.6"/><rect x="23" y="35" width="18" height="39" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M23 41 Q27.5 45 32 41 Q36.5 38 41 42" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M16 74 L48 74 L51 80 L13 80 Z" fill="currentColor"/><line x1="10" y1="83" x2="54" y2="83" stroke="currentColor" stroke-width="1.3"/></svg>`
  },
  {
    id: 'memorial_candle_stand',
    labelHe: 'נר נשמה עם פמוט ומעמד',
    labelEn: 'Memorial Candle Stand',
    category: 'sacred',
    defaultWidthPt: 112,
    defaultHeightPt: 72,
    svg: `<svg viewBox="0 0 140 88" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M70 5 C76 15 78 23 70 29 C62 23 64 15 70 5 Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M70 12 C73 17 73.5 21 70 25 C66.5 21 67 17 70 12 Z" fill="currentColor"/><line x1="70" y1="29" x2="70" y2="34" stroke="currentColor" stroke-width="1.6"/><rect x="61" y="34" width="18" height="28" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M54 62 Q70 66 86 62 L84 68 Q70 71 56 68 Z" fill="currentColor"/><path d="M62 68 L78 68 L82 78 L58 78 Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 78 L128 78" stroke="currentColor" stroke-width="1.4"/><path d="M52 50 C38 50 28 40 16 42 C24 44 34 52 52 52 Z" fill="currentColor"/><path d="M88 50 C102 50 112 40 124 42 C116 44 106 52 88 52 Z" fill="currentColor"/><circle cx="12" cy="42" r="1.8" fill="currentColor"/><circle cx="128" cy="42" r="1.8" fill="currentColor"/></svg>`
  }
];

/** Page-number cartouche/folio vector SVGs (kept synced with `tok-pdf::ornament`). */
export const FOLIO_ORNAMENT_SVGS: Record<string, string> = {
  folio_cartouche: `<svg viewBox="0 0 120 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M16 18 Q24 5 40 6 L80 6 Q96 5 104 18 Q96 31 80 30 L40 30 Q24 31 16 18 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M22 18 Q28 9 41 9.5 L79 9.5 Q92 9 98 18 Q92 27 79 26.5 L41 26.5 Q28 27 22 18 Z" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="10" cy="18" r="2.2" fill="currentColor"/><circle cx="110" cy="18" r="2.2" fill="currentColor"/><line x1="2" y1="18" x2="6" y2="18" stroke="currentColor" stroke-width="1.1"/><line x1="114" y1="18" x2="118" y2="18" stroke="currentColor" stroke-width="1.1"/></svg>`,
  folio_scroll: `<svg viewBox="0 0 120 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M20 9 L100 9 Q110 9 110 18 Q110 27 100 27 L20 27 Q10 27 10 18 Q10 9 20 9 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M16 9 Q10 4 6 10 Q3 15 8 18 Q3 21 6 26 Q10 32 16 27" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M104 9 Q110 4 114 10 Q117 15 112 18 Q117 21 114 26 Q110 32 104 27" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="60" cy="6" r="1.4" fill="currentColor"/><circle cx="60" cy="30" r="1.4" fill="currentColor"/></svg>`,
  folio_circle: `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="0.6"/><polygon points="20,1.5 22,4.5 20,7.5 18,4.5" fill="currentColor"/><polygon points="20,32.5 22,35.5 20,38.5 18,35.5" fill="currentColor"/><circle cx="4.5" cy="20" r="1.4" fill="currentColor"/><circle cx="35.5" cy="20" r="1.4" fill="currentColor"/></svg>`,
  folio_ring: `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14.5" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="20" cy="3.8" r="1.1" fill="currentColor"/><circle cx="31.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="36.2" cy="20" r="1.1" fill="currentColor"/><circle cx="31.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="20" cy="36.2" r="1.1" fill="currentColor"/><circle cx="8.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="3.8" cy="20" r="1.1" fill="currentColor"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/></svg>`,
  folio_diamond: `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.4"/><polygon points="20,6.5 33.5,20 20,33.5 6.5,20" fill="none" stroke="currentColor" stroke-width="0.75"/><circle cx="20" cy="2" r="1.5" fill="currentColor"/><circle cx="38" cy="20" r="1.5" fill="currentColor"/><circle cx="20" cy="38" r="1.5" fill="currentColor"/><circle cx="2" cy="20" r="1.5" fill="currentColor"/></svg>`,
  folio_octagon: `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="7" y="7" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="11.5" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
  folio_shield: `<svg viewBox="0 0 44 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M8 7 Q22 3 36 7 L36 21 Q36 32 22 37 Q8 32 8 21 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11.5 10 Q22 6.8 32.5 10 L32.5 20.5 Q32.5 29.5 22 33.5 Q11.5 29.5 11.5 20.5 Z" fill="none" stroke="currentColor" stroke-width="0.65"/><circle cx="22" cy="5.2" r="1.4" fill="currentColor"/></svg>`,
  folio_brackets: `<svg viewBox="0 0 120 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M8 16 Q18 9 28 16 Q18 23 8 16 Z M28 16 L40 16 M35 8 Q29 16 35 24" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M112 16 Q102 9 92 16 Q102 23 112 16 Z M92 16 L80 16 M85 8 Q91 16 85 24" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="5" cy="16" r="1.6" fill="currentColor"/><circle cx="115" cy="16" r="1.6" fill="currentColor"/></svg>`,
  folio_crown: `<svg viewBox="0 0 120 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M46 11 L43 5 L53 8 L60 3 L67 8 L77 5 L74 11 Z" fill="currentColor"/><path d="M24 23 Q30 13 44 13 L76 13 Q90 13 96 23 Q90 33 76 33 L44 33 Q30 33 24 23 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="17" cy="23" r="1.8" fill="currentColor"/><circle cx="103" cy="23" r="1.8" fill="currentColor"/></svg>`,
  folio_star: `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polygon points="20,2.5 35,28.5 5,28.5" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,37.5 5,11.5 35,11.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="8.2" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
  folio_laurel: `<svg viewBox="0 0 100 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M36 28 Q22 24 20 12 M64 28 Q78 24 80 12" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M22 14 Q16 12 18 8 Q23 10 22 14 Z M23 20 Q16 20 17 16 Q22 16 23 20 Z M28 26 Q22 27 22 23 Q27 22 28 26 Z" fill="currentColor"/><path d="M78 14 Q84 12 82 8 Q77 10 78 14 Z M77 20 Q84 20 83 16 Q78 16 77 20 Z M72 26 Q78 27 78 23 Q73 22 72 26 Z" fill="currentColor"/><circle cx="50" cy="30" r="1.6" fill="currentColor"/></svg>`
};

export const BUILTIN_ORNAMENT_SVG_MAP: Record<string, string> = {
  ...FOLIO_ORNAMENT_SVGS,
  ...Object.fromEntries(VECTOR_ORNAMENTS.map((o) => [o.id, o.svg]))
};

const ORNAMENT_BY_ID = new Map<string, VectorOrnamentSpec>(
  VECTOR_ORNAMENTS.map((spec) => [spec.id, spec])
);

export function findVectorOrnament(id?: string | null): VectorOrnamentSpec | undefined {
  if (!id) return undefined;
  return ORNAMENT_BY_ID.get(id);
}

export function getVectorOrnamentSvg(id?: string | null): string | undefined {
  if (!id) return undefined;
  return BUILTIN_ORNAMENT_SVG_MAP[id];
}

export function getVectorOrnamentAspectRatio(id?: string | null): number {
  const spec = findVectorOrnament(id);
  if (!spec || spec.defaultHeightPt <= 0) return 6;
  return spec.defaultWidthPt / spec.defaultHeightPt;
}

export function getVectorOrnamentLabel(id: string, lang: 'he' | 'en' = 'he'): string {
  const spec = ORNAMENT_BY_ID.get(id);
  if (spec) return lang === 'en' ? spec.labelEn : spec.labelHe;
  if (id === 'folio_cartouche') return lang === 'en' ? 'Cartouche Frame' : 'מסגרת כרטוש';
  return id;
}

export function getFootnoteSeparatorOrnaments(): readonly VectorOrnamentSpec[] {
  return VECTOR_ORNAMENTS.filter((spec) => spec.footnoteSeparator);
}

export function renderInlineOrnamentSvg(
  id?: string | null,
  options?: { width?: string; height?: string; className?: string }
): string {
  const raw = getVectorOrnamentSvg(id);
  if (!raw) {
    return `<svg viewBox="0 0 180 18" width="${options?.width || '100%'}" height="${options?.height || '100%'}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M90 4 L95 9 L90 14 L85 9 Z" fill="currentColor"/><path d="M82 9 C62 7.8 34 8.2 8 9 C34 9.8 62 10.2 82 9 Z" fill="currentColor"/><path d="M98 9 C118 7.8 146 8.2 172 9 C146 9.8 118 10.2 98 9 Z" fill="currentColor"/></svg>`;
  }
  const wAttr = options?.width ? ` width="${options.width}"` : ' width="100%"';
  const hAttr = options?.height ? ` height="${options.height}"` : ' height="100%"';
  const clsAttr = options?.className ? ` class="${options.className}"` : '';
  return raw.replace(
    '<svg ',
    `<svg${clsAttr}${wAttr}${hAttr} preserveAspectRatio="xMidYMid meet" `
  );
}

/**
 * Legacy Unicode divider strings that may exist in older documents; returns the
 * closest vector ornament ID so users/importers can smoothly migrate to vectors.
 */
export function normalizeOrnamentPlacement(
  placement?: string | null
): OrnamentPlacement {
  if (placement === 'BeforeParagraph') return 'BeforeParagraph';
  if (placement === 'SectionHeaderFrame') return 'SectionHeaderFrame';
  if (placement === 'SectionFooterVignette' || placement === 'SectionFooter') {
    return 'SectionFooterVignette';
  }
  return 'AfterParagraph';
}

export const ORNAMENT_COLOR_PRESETS: Array<{ value: string; labelHe: string; labelEn: string }> = [
  { value: '#1C1B18', labelHe: 'שחור דפוס', labelEn: 'Print Black' },
  { value: '#5C4632', labelHe: 'חום ספיה', labelEn: 'Sepia Ink' },
  { value: '#7A2E2A', labelHe: 'בורדו קלאסי', labelEn: 'Burgundy' },
  { value: '#26435F', labelHe: 'כחול עמוק', labelEn: 'Deep Navy' },
  { value: '#8B6B28', labelHe: 'זהב עתיק', labelEn: 'Antique Gold' },
  { value: '#4B5563', labelHe: 'אפור כהה', labelEn: 'Slate Gray' }
];
