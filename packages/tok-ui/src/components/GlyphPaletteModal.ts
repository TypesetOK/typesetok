import { i18n, t } from '../i18n.js';

export interface GlyphPaletteItem {
  char: string;
  name: string;
  nameEn: string;
  codepoint: string;
  category: 'niqqud' | 'teamim' | 'ahalterm' | 'special' | 'opentype';
  featureTag?: string;
}

export const GLYPH_PALETTE_ITEMS: GlyphPaletteItem[] = [
  // Niqqud
  { char: '\u05B0', name: 'שווא', nameEn: 'Sheva', codepoint: 'U+05B0', category: 'niqqud' },
  { char: '\u05B1', name: 'חטף סגול', nameEn: 'Hataf Segol', codepoint: 'U+05B1', category: 'niqqud' },
  { char: '\u05B2', name: 'חטף פתח', nameEn: 'Hataf Patah', codepoint: 'U+05B2', category: 'niqqud' },
  { char: '\u05B3', name: 'חטף קמץ', nameEn: 'Hataf Qamats', codepoint: 'U+05B3', category: 'niqqud' },
  { char: '\u05B4', name: 'חיריק', nameEn: 'Hiriq', codepoint: 'U+05B4', category: 'niqqud' },
  { char: '\u05B5', name: 'צירי', nameEn: 'Tsere', codepoint: 'U+05B5', category: 'niqqud' },
  { char: '\u05B6', name: 'סגול', nameEn: 'Segol', codepoint: 'U+05B6', category: 'niqqud' },
  { char: '\u05B7', name: 'פתח', nameEn: 'Patah', codepoint: 'U+05B7', category: 'niqqud' },
  { char: '\u05B8', name: 'קמץ', nameEn: 'Qamats', codepoint: 'U+05B8', category: 'niqqud' },
  { char: '\u05B9', name: 'חולם', nameEn: 'Holam', codepoint: 'U+05B9', category: 'niqqud' },
  { char: '\u05BB', name: 'קובוץ', nameEn: 'Qubuts', codepoint: 'U+05BB', category: 'niqqud' },
  { char: '\u05BC', name: 'דגש / מפיק', nameEn: 'Dagesh / Mapiq', codepoint: 'U+05BC', category: 'niqqud' },
  { char: '\u05C1', name: 'שין ימנית', nameEn: 'Shin Dot', codepoint: 'U+05C1', category: 'niqqud' },
  { char: '\u05C2', name: 'שין שמאלית', nameEn: 'Sin Dot', codepoint: 'U+05C2', category: 'niqqud' },
  // Te'amim
  { char: '\u0591', name: 'אתנחתא', nameEn: 'Etnahta', codepoint: 'U+0591', category: 'teamim' },
  { char: '\u0592', name: 'סגול (טעם)', nameEn: 'Segol (cantillation)', codepoint: 'U+0592', category: 'teamim' },
  { char: '\u0593', name: 'שלשלת', nameEn: 'Shalshelet', codepoint: 'U+0593', category: 'teamim' },
  { char: '\u0594', name: 'זקף קטן', nameEn: 'Zaqef Qatan', codepoint: 'U+0594', category: 'teamim' },
  { char: '\u0595', name: 'זקף גדול', nameEn: 'Zaqef Gadol', codepoint: 'U+0595', category: 'teamim' },
  { char: '\u0596', name: 'טיפחא', nameEn: 'Tipeha', codepoint: 'U+0596', category: 'teamim' },
  { char: '\u0597', name: 'רביע', nameEn: 'Revia', codepoint: 'U+0597', category: 'teamim' },
  { char: '\u05A3', name: 'מונח', nameEn: 'Munah', codepoint: 'U+05A3', category: 'teamim' },
  { char: '\u05A5', name: 'מרכא', nameEn: 'Merkha', codepoint: 'U+05A5', category: 'teamim' },
  { char: '\u05BD', name: 'מתג / סילוק', nameEn: 'Meteg / Siluq', codepoint: 'U+05BD', category: 'teamim' },
  { char: '\u05C3', name: 'סוף פסוק', nameEn: 'Sof Pasuq', codepoint: 'U+05C3', category: 'teamim' },
  { char: '\u05C6', name: 'נון הפוכה', nameEn: 'Nun Hafukha', codepoint: 'U+05C6', category: 'teamim' },
  // Ahalterm stretchable letters
  { char: 'א', name: 'אל״ף מתרחבת', nameEn: 'Extendable Alef', codepoint: 'U+05D0', category: 'ahalterm' },
  { char: 'ה', name: 'ה״א מתרחבת', nameEn: 'Extendable He', codepoint: 'U+05D4', category: 'ahalterm' },
  { char: 'ל', name: 'למ״ד מתרחבת', nameEn: 'Extendable Lamed', codepoint: 'U+05DC', category: 'ahalterm' },
  { char: 'ת', name: 'ת״ו מתרחבת', nameEn: 'Extendable Tav', codepoint: 'U+05EA', category: 'ahalterm' },
  { char: 'ר', name: 'רי״ש מתרחבת', nameEn: 'Extendable Resh', codepoint: 'U+05E8', category: 'ahalterm' },
  { char: 'ם', name: 'מ״ם סופית מתרחבת', nameEn: 'Extendable Final Mem', codepoint: 'U+05DD', category: 'ahalterm' },
  { char: 'ד', name: 'דל״ת מתרחבת', nameEn: 'Extendable Dalet', codepoint: 'U+05D3', category: 'ahalterm' },
  { char: 'ך', name: 'כ״ף סופית מתרחבת', nameEn: 'Extendable Final Kaf', codepoint: 'U+05DA', category: 'ahalterm' },
  // Special typographic characters
  { char: '\u05BE', name: 'מקף עברי', nameEn: 'Hebrew Maqaf', codepoint: 'U+05BE', category: 'special' },
  { char: '\u05F3', name: 'גרש', nameEn: 'Hebrew Geresh', codepoint: 'U+05F3', category: 'special' },
  { char: '\u05F4', name: 'גרשיים', nameEn: 'Hebrew Gershayim', codepoint: 'U+05F4', category: 'special' },
  { char: '\u00A0', name: 'רווח קשיח (NBSP)', nameEn: 'Non-breaking space (NBSP)', codepoint: 'U+00A0', category: 'special' },
  { char: '\u2060', name: 'מחבר מילים (WJ)', nameEn: 'Word Joiner (WJ)', codepoint: 'U+2060', category: 'special' },
  { char: '\u00AD', name: 'מקף רך', nameEn: 'Soft Hyphen', codepoint: 'U+00AD', category: 'special' },
  { char: '\u200F', name: 'כיוון מימין לשמאל (RLM)', nameEn: 'Right-to-Left Mark (RLM)', codepoint: 'U+200F', category: 'special' },
  { char: '\u200E', name: 'כיוון משמאל לימין (LRM)', nameEn: 'Left-to-Right Mark (LRM)', codepoint: 'U+200E', category: 'special' }
];

export class GlyphPaletteModal {
  private overlay: HTMLElement | null = null;
  private onSelectChar: (ch: string) => void;
  private escHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(onSelectChar: (ch: string) => void) {
    this.onSelectChar = onSelectChar;
  }

  public show(): void {
    if (this.overlay) return;
    const isEn = i18n.getLanguage() === 'en';
    const overlay = document.createElement('div');
    overlay.className = 'tok-overlay tok-open';
    overlay.dir = i18n.getDirection();

    const dialog = document.createElement('div');
    dialog.className = 'tok-dialog tok-glyph-palette-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.style.cssText = 'width:540px;max-width:94vw;max-height:80vh;';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--tok-border-subtle);font-weight:600;flex:none;';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = isEn
      ? 'Glyph Palette: Niqqud, Cantillation & Special Marks'
      : 'לוח גליפים, ניקוד, טעמים ותווים מיוחדים';
    header.appendChild(titleSpan);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tok-icon-btn';
    closeBtn.setAttribute('aria-label', t('close'));
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'font-size:20px;line-height:1;';
    closeBtn.addEventListener('click', () => this.hide());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'padding:14px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;flex:1;min-height:0;';

    const sections: Array<{ key: GlyphPaletteItem['category']; title: string }> = [
      { key: 'niqqud', title: isEn ? 'Niqqud (Vowel Points)' : 'ניקוד' },
      { key: 'teamim', title: isEn ? 'Cantillation & Masoretic Marks' : 'טעמי מקרא ומסורה' },
      { key: 'ahalterm', title: isEn ? 'Extendable Letters (Ahalterm)' : 'אותיות אהלתר"ם' },
      { key: 'special', title: isEn ? 'Typographic & Control Characters' : 'תווים טיפוגרפיים ונסתרים' }
    ];

    for (const sec of sections) {
      const group = document.createElement('div');
      const label = document.createElement('div');
      label.textContent = sec.title;
      label.style.cssText = 'font-size:12px;font-weight:600;color:var(--tok-text-secondary);margin-bottom:6px;';
      group.appendChild(label);

      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:6px;';
      for (const item of GLYPH_PALETTE_ITEMS.filter((i) => i.category === sec.key)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = `${isEn ? item.nameEn : item.name} (${item.codepoint})`;
        btn.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 4px;border:1px solid var(--tok-border-strong);border-radius:6px;background:var(--tok-bg-surface-2);color:var(--tok-text-primary);cursor:pointer;font-family:"Frank Ruhl Libre",serif;';
        const preview = item.category === 'niqqud' || item.category === 'teamim' ? `\u05D0${item.char}` : item.char;
        const previewEl = document.createElement('span');
        previewEl.style.cssText = 'font-size:18px;line-height:1.2;';
        previewEl.textContent = preview;
        const codeEl = document.createElement('span');
        codeEl.style.cssText = 'font-size:9px;color:var(--tok-text-muted);font-family:sans-serif;margin-top:2px;';
        codeEl.textContent = item.codepoint;
        btn.appendChild(previewEl);
        btn.appendChild(codeEl);
        btn.addEventListener('click', () => {
          this.onSelectChar(item.char);
        });
        grid.appendChild(btn);
      }
      group.appendChild(grid);
      body.appendChild(group);
    }

    dialog.appendChild(header);
    dialog.appendChild(body);
    overlay.appendChild(dialog);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.hide();
    });
    this.escHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.hide();
      }
    };
    document.addEventListener('keydown', this.escHandler);
    document.body.appendChild(overlay);
    this.overlay = overlay;
  }

  public hide(): void {
    if (this.escHandler) {
      document.removeEventListener('keydown', this.escHandler);
      this.escHandler = null;
    }
    this.overlay?.remove();
    this.overlay = null;
  }
}
