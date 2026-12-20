/**
 * Deterministic post-edit guardrail verifying Hebrew nikud, cantillation marks (te'amim),
 * sacred names (shemot kodesh), and length ratios are not accidentally corrupted by an AI model.
 */

export type SacredGuardSeverity = 'warning' | 'error';

export interface SacredGuardIssue {
  code: 'sacred_name_changed' | 'nikud_dropped' | 'teamim_dropped' | 'extreme_length_change';
  severity: SacredGuardSeverity;
  messageHe: string;
  messageEn: string;
  details?: string;
}

export interface SacredGuardResult {
  safe: boolean;
  issues: SacredGuardIssue[];
  originalNikudCount: number;
  proposedNikudCount: number;
  originalTeamimCount: number;
  proposedTeamimCount: number;
}

// Cantillation marks (te'amim): U+0591..U+05AF
const TEAMIM_RE = /[\u0591-\u05AF]/g;
// Nikud vowel/dagesh/shin-sin points: U+05B0..U+05C7 (excluding maqaf/paseq where irrelevant)
const NIKUD_RE = /[\u05B0-\u05BC\u05C1\u05C2\u05C4\u05C5\u05C7]/g;

// Canonical and shielded forms of Divine Names tracked for accidental omission or mutation.
const SACRED_NAME_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'יהוה', regex: /י[\u0591-\u05C7]*ה[\u0591-\u05C7]*ו[\u0591-\u05C7]*ה/g },
  { label: 'יקוק', regex: /י[\u0591-\u05C7]*ק[\u0591-\u05C7]*ו[\u0591-\u05C7]*ק/g },
  { label: 'אלהים', regex: /א[\u0591-\u05C7]*ל[\u0591-\u05C7]*ה[\u0591-\u05C7]*י[\u0591-\u05C7]*ם/g },
  { label: 'אלוהים', regex: /א[\u0591-\u05C7]*ל[\u0591-\u05C7]*ו[\u0591-\u05C7]*ה[\u0591-\u05C7]*י[\u0591-\u05C7]*ם/g },
  { label: 'אלוקים', regex: /א[\u0591-\u05C7]*ל[\u0591-\u05C7]*ו?[\u0591-\u05C7]*ק[\u0591-\u05C7]*י[\u0591-\u05C7]*ם/g },
  { label: 'אדני', regex: /א[\u0591-\u05C7]*ד[\u0591-\u05C7]*נ[\u0591-\u05C7]*י/g },
  { label: 'צבאות', regex: /צ[\u0591-\u05C7]*ב[\u0591-\u05C7]*א[\u0591-\u05C7]*ו[\u0591-\u05C7]*ת/g },
  { label: 'הקב"ה', regex: /הקב["״]ה/g },
  { label: 'ה\'', regex: /(?:^|[\s([{"״])ה['׳](?=$|[\s.,;:!?)\]}"״])/g },
  { label: 'ד\'', regex: /(?:^|[\s([{"״])ד['׳](?=$|[\s.,;:!?)\]}"״])/g },
];

function countMatches(text: string, re: RegExp): number {
  const fresh = new RegExp(re.source, re.flags);
  const matches = text.match(fresh);
  return matches ? matches.length : 0;
}

export function verifySacredTextPreservation(
  original: string,
  proposed: string
): SacredGuardResult {
  const orig = original ?? '';
  const prop = proposed ?? '';
  const issues: SacredGuardIssue[] = [];

  const originalNikudCount = countMatches(orig, NIKUD_RE);
  const proposedNikudCount = countMatches(prop, NIKUD_RE);
  const originalTeamimCount = countMatches(orig, TEAMIM_RE);
  const proposedTeamimCount = countMatches(prop, TEAMIM_RE);

  // Sacred name count changes
  const changedNames: string[] = [];
  for (const entry of SACRED_NAME_PATTERNS) {
    const before = countMatches(orig, entry.regex);
    const after = countMatches(prop, entry.regex);
    if (before !== after) {
      changedNames.push(`${entry.label}: ${before} -> ${after}`);
    }
  }
  if (changedNames.length > 0) {
    const detail = changedNames.join(', ');
    issues.push({
      code: 'sacred_name_changed',
      severity: 'error',
      messageHe: `זוהה שינוי במספר או בצורת שמות קודש (${detail}). בדוק היטב לפני החלה.`,
      messageEn: `Sacred name count/form changed (${detail}). Review carefully before applying.`,
      details: detail,
    });
  }

  // Significant nikud drop (>20% drop when original had meaningful nikud)
  if (originalNikudCount >= 5 && proposedNikudCount < originalNikudCount * 0.8) {
    const detail = `${originalNikudCount} -> ${proposedNikudCount}`;
    issues.push({
      code: 'nikud_dropped',
      severity: 'warning',
      messageHe: `כמות הניקוד ירדה משמעותית (${detail}).`,
      messageEn: `Hebrew nikud count dropped significantly (${detail}).`,
      details: detail,
    });
  }

  // Cantillation drop
  if (originalTeamimCount >= 3 && proposedTeamimCount < originalTeamimCount * 0.9) {
    const detail = `${originalTeamimCount} -> ${proposedTeamimCount}`;
    issues.push({
      code: 'teamim_dropped',
      severity: 'warning',
      messageHe: `כמות טעמי המקרא ירדה (${detail}).`,
      messageEn: `Cantillation marks (te'amim) count dropped (${detail}).`,
      details: detail,
    });
  }

  // Extreme length deviation (ignore very short strings)
  const origLen = orig.trim().length;
  const propLen = prop.trim().length;
  if (origLen >= 40 && (propLen < origLen * 0.45 || propLen > origLen * 2.2)) {
    const ratioPct = Math.round((propLen / Math.max(1, origLen)) * 100);
    const detail = `${origLen} -> ${propLen} (${ratioPct}%)`;
    issues.push({
      code: 'extreme_length_change',
      severity: 'warning',
      messageHe: `שינוי קיצוני באורך הטקסט (${detail}).`,
      messageEn: `Extreme text length change (${detail}).`,
      details: detail,
    });
  }

  return {
    safe: issues.length === 0,
    issues,
    originalNikudCount,
    proposedNikudCount,
    originalTeamimCount,
    proposedTeamimCount,
  };
}
