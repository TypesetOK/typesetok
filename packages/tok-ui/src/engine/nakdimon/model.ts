/**
 * Text layer of the Nakdimon 2.0 vocalization model (https://github.com/elazarg/nakdimon).
 * Ported from its JavaScript runtime. Copyright 2022, Elazar Gershuni, MIT License:
 * see assets/nakdimon/LICENSE-nakdimon.txt.
 *
 * The model labels every character; the letters themselves are never produced by it.
 */

const WINDOW = 128;
const OVERLAP = 64;
const BATCH_ROWS = 16;

const PASS_THROUGH = ' !"\'(),-.:;?אבגדהוזחטיךכלםמןנסעףפץצקרשת';
const VOCABULARY = ['', 'H', 'O', '5', ...PASS_THROUGH];
const IDS = new Map(VOCABULARY.map((c, i) => [c, i]));
const FOLDED: Record<string, string> = {
  '\n': ' ', '\t': ' ',
  '\u05BE': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-',
  '[': '(', ']': ')',
  '\u00B4': "'", '\u2018': "'", '\u2019': "'",
  '\u201C': '"', '\u201D': '"', '\u05F4': '"',
  '\u2026': ',',
  '\u05F0': 'H', '\u05F1': 'H', '\u05F2': 'H',
};
const REMOVED = /[\u05B0-\u05BD\u05BF\u05C1\u05C2\u05C7\u0591-\u05AF\u05C4\u05C5\u05C8\u05C9\u034F\u200D-\u200F\uFEFF]/u;

const NIQQUD = ['', '', '\u05B0', '\u05B1', '\u05B2', '\u05B3', '\u05B4', '\u05B5', '\u05B6', '\u05B7', '\u05B8', '\u05C7', '\u05B9', '\u05BB', '\u05BC'];
const DAGESH = ['', '', '\u05BC'];
const SIN = ['', '', '\u05C1', '\u05C2'];
const TAKES_NIQQUD = new Set('אבגדהוזחטיכלמנסעפצקרשתךן');
const TAKES_DAGESH = new Set('בגדהוזטיכלמנספצקשתךף');

const isLetter = (c: string) => c >= '\u05D0' && c <= '\u05EA';

function idOf(c: string): number {
  return IDS.get(PASS_THROUGH.includes(c) ? c : FOLDED[c] ?? (/\p{Nd}/u.test(c) ? '5' : 'O'))!;
}

export interface Pointing {
  /** Vowel points for each Hebrew letter of the text, in order. */
  marks: string[];
  /** How sure the model is of each letter's points, 0 to 1. */
  confidence: number[];
}

/** Runs the network on `rows` windows of 128 ids and returns its niqqud, dagesh and sin scores. */
export type RunModel = (ids: Int32Array, rows: number, width: number) => Promise<ArrayLike<number>[]>;

/** Offsets of the windows covering `n` characters; the last one is aligned to the end. */
function windowStarts(n: number): number[] {
  const starts: number[] = [];
  for (let s = 0; s < n - WINDOW; s += WINDOW - OVERLAP) starts.push(s);
  starts.push(Math.max(0, n - WINDOW));
  return starts;
}

function best(scores: ArrayLike<number>, at: number, classes: number): { index: number; probability: number } {
  let index = 0;
  for (let c = 1; c < classes; c++) if (scores[at * classes + c] > scores[at * classes + index]) index = c;
  let total = 0;
  for (let c = 0; c < classes; c++) total += Math.exp(scores[at * classes + c] - scores[at * classes + index]);
  return { index, probability: 1 / total };
}

export async function pointTexts(texts: string[], run: RunModel): Promise<Pointing[]> {
  const out = texts.map((): Pointing => ({ marks: [], confidence: [] }));
  const chars = texts.map((text) => [...text].filter((c) => !REMOVED.test(c)));
  // Each character is read from the window in which it is most central.
  const rows: { text: number; start: number; from: number; to: number }[] = [];
  chars.forEach((list, text) => {
    if (!list.some(isLetter)) return;
    const starts = windowStarts(list.length);
    let from = 0;
    starts.forEach((start, k) => {
      const to = k + 1 < starts.length ? Math.floor((starts[k + 1] + start + WINDOW) / 2) : list.length;
      rows.push({ text, start, from, to });
      from = to;
    });
  });

  for (let r = 0; r < rows.length; r += BATCH_ROWS) {
    const batch = rows.slice(r, r + BATCH_ROWS);
    const ids = new Int32Array(batch.length * WINDOW);
    batch.forEach(({ text, start }, row) => {
      chars[text].slice(start, start + WINDOW).forEach((c, i) => { ids[row * WINDOW + i] = idOf(c); });
    });
    const [niqqud, dagesh, sin] = await run(ids, batch.length, WINDOW);
    batch.forEach(({ text, start, from, to }, row) => {
      for (let pos = from; pos < to; pos++) {
        const letter = chars[text][pos];
        if (!isLetter(letter)) continue;
        const at = row * WINDOW + pos - start;
        let marks = '';
        let confidence = 1;
        const add = (scores: ArrayLike<number>, table: string[]) => {
          const { index, probability } = best(scores, at, table.length);
          marks += table[index];
          confidence = Math.min(confidence, probability);
        };
        if (TAKES_NIQQUD.has(letter)) add(niqqud, NIQQUD);
        if (TAKES_DAGESH.has(letter)) add(dagesh, DAGESH);
        if (letter === 'ש') add(sin, SIN);
        out[text].marks.push(marks);
        out[text].confidence.push(confidence);
      }
    });
  }
  return out;
}
