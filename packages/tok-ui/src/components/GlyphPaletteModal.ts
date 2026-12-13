export interface GlyphPaletteItem {
  char: string;
  name: string;
  codepoint: string;
  category: 'niqqud' | 'teamim' | 'ahalterm' | 'special' | 'opentype';
  featureTag?: string;
}

export const GLYPH_PALETTE_ITEMS: GlyphPaletteItem[] = [
  // Niqqud
  { char: '\u05B0', name: 'שווא', codepoint: 'U+05B0', category: 'niqqud' },
  { char: '\u05B1', name: 'חטף סגול', codepoint: 'U+05B1', category: 'niqqud' },
  { char: '\u05B2', name: 'חטף פתח', codepoint: 'U+05B2', category: 'niqqud' },
  { char: '\u05B3', name: 'חטף קמץ', codepoint: 'U+05B3', category: 'niqqud' },
  { char: '\u05B4', name: 'חיריק', codepoint: 'U+05B4', category: 'niqqud' },
  { char: '\u05B5', name: 'צירי', codepoint: 'U+05B5', category: 'niqqud' },
  { char: '\u05B6', name: 'סגול', codepoint: 'U+05B6', category: 'niqqud' },
  { char: '\u05B7', name: 'פתח', codepoint: 'U+05B7', category: 'niqqud' },
  { char: '\u05B8', name: 'קמץ', codepoint: 'U+05B8', category: 'niqqud' },
  { char: '\u05B9', name: 'חולם', codepoint: 'U+05B9', category: 'niqqud' },
  { char: '\u05BB', name: 'קובוץ', codepoint: 'U+05BB', category: 'niqqud' },
  { char: '\u05BC', name: 'דגש / מפיק', codepoint: 'U+05BC', category: 'niqqud' },
  { char: '\u05C1', name: 'שין ימנית', codepoint: 'U+05C1', category: 'niqqud' },
  { char: '\u05C2', name: 'שין שמאלית', codepoint: 'U+05C2', category: 'niqqud' },
  // Te'amim
  { char: '\u0591', name: 'אתנחתא', codepoint: 'U+0591', category: 'teamim' },
  { char: '\u0592', name: 'סגול (טעם)', codepoint: 'U+0592', category: 'teamim' },
  { char: '\u0593', name: 'שלשלת', codepoint: 'U+0593', category: 'teamim' },
  { char: '\u0594', name: 'זקף קטן', codepoint: 'U+0594', category: 'teamim' },
  { char: '\u0595', name: 'זקף גדול', codepoint: 'U+0595', category: 'teamim' },
  { char: '\u0596', name: 'טיפחא', codepoint: 'U+0596', category: 'teamim' },
  { char: '\u0597', name: 'רביע', codepoint: 'U+0597', category: 'teamim' },
  { char: '\u05A3', name: 'מונח', codepoint: 'U+05A3', category: 'teamim' },
  { char: '\u05A5', name: 'מרכא', codepoint: 'U+05A5', category: 'teamim' },
  { char: '\u05BD', name: 'מתג / סילוק', codepoint: 'U+05BD', category: 'teamim' },
  { char: '\u05C3', name: 'סוף פסוק', codepoint: 'U+05C3', category: 'teamim' },
  { char: '\u05C6', name: 'נון הפוכה', codepoint: 'U+05C6', category: 'teamim' },
  // Ahalterm stretchable letters
  { char: 'א', name: 'אל״ף מתרחבת', codepoint: 'U+05D0', category: 'ahalterm' },
  { char: 'ה', name: 'ה״א מתרחבת', codepoint: 'U+05D4', category: 'ahalterm' },
  { char: 'ל', name: 'למ״ד מתרחבת', codepoint: 'U+05DC', category: 'ahalterm' },
  { char: 'ת', name: 'ת״ו מתרחבת', codepoint: 'U+05EA', category: 'ahalterm' },
  { char: 'ר', name: 'רי״ש מתרחבת', codepoint: 'U+05E8', category: 'ahalterm' },
  { char: 'ם', name: 'מ״ם סופית מתרחבת', codepoint: 'U+05DD', category: 'ahalterm' },
  { char: 'ד', name: 'דל״ת מתרחבת', codepoint: 'U+05D3', category: 'ahalterm' },
  { char: 'ך', name: 'כ״ף סופית מתרחבת', codepoint: 'U+05DA', category: 'ahalterm' },
  // Special typographic characters
  { char: '\u05BE', name: 'מקף עברי', codepoint: 'U+05BE', category: 'special' },
  { char: '\u05F3', name: 'גרש', codepoint: 'U+05F3', category: 'special' },
  { char: '\u05F4', name: 'גרשיים', codepoint: 'U+05F4', category: 'special' },
  { char: '\u00A0', name: 'רווח קשיח (NBSP)', codepoint: 'U+00A0', category: 'special' },
  { char: '\u2060', name: 'מחבר מילים (WJ)', codepoint: 'U+2060', category: 'special' },
  { char: '\u00AD', name: 'מקף רך', codepoint: 'U+00AD', category: 'special' },
  { char: '\u200F', name: 'כיוון מימין לשמאל (RLM)', codepoint: 'U+200F', category: 'special' },
  { char: '\u200E', name: 'כיוון משמאל לימין (LRM)', codepoint: 'U+200E', category: 'special' }
];

export class GlyphPaletteModal {
  private overlay: HTMLElement | null = null;
  private onSelectChar: (ch: string) => void;

  constructor(onSelectChar: (ch: string) => void) {
    this.onSelectChar = onSelectChar;
  }

  public show(): void {
    if (this.overlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'tok-modal-backdrop';
    overlay.dir = 'rtl';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;z-index:1200;';

    const dialog = document.createElement('div');
    dialog.className = 'tok-modal tok-glyph-palette-modal';
    dialog.style.cssText = 'background:var(--tok-surface,#fff);color:var(--tok-ink,#0f172a);border-radius:10px;width:540px;max-width:94vw;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 18px 48px rgba(0,0,0,0.24);overflow:hidden;';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--tok-border,#e2e8f0);font-weight:600;';
    header.innerHTML = '<span>לוח גליפים, ניקוד, טעמים ותווים מיוחדים</span>';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'background:none;border:none;font-size:20px;cursor:pointer;color:inherit;padding:2px 6px;';
    closeBtn.addEventListener('click', () => this.hide());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'padding:12px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;';

    const sections: Array<{ key: GlyphPaletteItem['category']; title: string }> = [
      { key: 'niqqud', title: 'ניקוד' },
      { key: 'teamim', title: 'טעמי מקרא ומסורה' },
      { key: 'ahalterm', title: 'אותיות אהלתר"ם' },
      { key: 'special', title: 'תווים טיפוגרפיים ונסתרים' }
    ];

    for (const sec of sections) {
      const group = document.createElement('div');
      const label = document.createElement('div');
      label.textContent = sec.title;
      label.style.cssText = 'font-size:12px;font-weight:600;color:var(--tok-ink-soft,#475569);margin-bottom:6px;';
      group.appendChild(label);

      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:6px;';
      for (const item of GLYPH_PALETTE_ITEMS.filter((i) => i.category === sec.key)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = `${item.name} (${item.codepoint})`;
        btn.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 4px;border:1px solid var(--tok-border,#cbd5e1);border-radius:6px;background:var(--tok-surface-subtle,#f8fafc);cursor:pointer;font-family:"Frank Ruhl Libre",serif;';
        const preview = item.category === 'niqqud' || item.category === 'teamim' ? `\u05D0${item.char}` : item.char;
        btn.innerHTML = `<span style="font-size:18px;line-height:1.2;">${preview}</span><span style="font-size:9px;color:#64748b;font-family:sans-serif;margin-top:2px;">${item.codepoint}</span>`;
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
    document.body.appendChild(overlay);
    this.overlay = overlay;
  }

  public hide(): void {
    this.overlay?.remove();
    this.overlay = null;
  }
}
