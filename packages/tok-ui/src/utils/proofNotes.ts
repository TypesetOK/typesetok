/** Reviewer notes: the file a reviewer sends back, and merging it into the document's editor comments. */
export const PROOF_NOTES_FORMAT = 'typesetok-proof-notes';

/** `tok_core::revisions::EditorComment` as serde reads it. Offsets count characters, not UTF-16 units. */
export interface EditorComment {
  id: string;
  anchor_start: number;
  anchor_end: number;
  author: string;
  timestamp: number;
  text: string;
  resolved: boolean;
}

export type EditorCommentMap = Record<string, EditorComment[]>;

export interface ProofNote {
  id: string;
  paragraphId: string;
  /** Selected words; empty when the note is about the whole paragraph. */
  quote: string;
  text: string;
  createdAt: number;
}

export interface ProofNotesFile {
  documentId: string;
  reviewer: string;
  notes: ProofNote[];
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_NOTES = 20_000;
const MAX_TEXT = 10_000;

/** Reads a returned notes file. Null when it is not one; malformed notes are dropped. */
export function parseProofNotes(json: string): ProofNotesFile | null {
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (raw?.format !== PROOF_NOTES_FORMAT || raw.version !== 1 || !Array.isArray(raw.notes)) return null;
  const notes: ProofNote[] = [];
  for (const n of raw.notes.slice(0, MAX_NOTES)) {
    if (!ULID.test(n?.id) || !ULID.test(n?.paragraphId) || typeof n.text !== 'string' || !n.text.trim()) continue;
    notes.push({
      id: n.id,
      paragraphId: n.paragraphId,
      quote: typeof n.quote === 'string' ? n.quote.slice(0, MAX_TEXT) : '',
      text: n.text.trim().slice(0, MAX_TEXT),
      createdAt: Number.isFinite(n.createdAt) && n.createdAt > 0 ? Math.floor(n.createdAt) : Date.now()
    });
  }
  return { documentId: String(raw.documentId ?? ''), reviewer: String(raw.reviewer ?? '').trim().slice(0, 100), notes };
}

export function toEditorComment(note: ProofNote, reviewer: string, paragraphText: string): EditorComment {
  const at = note.quote ? paragraphText.indexOf(note.quote) : -1;
  const chars = (s: string) => [...s].length;
  const start = at < 0 ? 0 : chars(paragraphText.slice(0, at));
  return {
    id: note.id,
    anchor_start: start,
    anchor_end: at < 0 ? chars(paragraphText) : start + chars(note.quote),
    author: reviewer,
    timestamp: note.createdAt,
    // The quoted words were edited since the proof went out: keep them readable in the note itself.
    text: note.quote && at < 0 ? `\u201E${note.quote}\u201D: ${note.text}` : note.text,
    resolved: false
  };
}

export interface MergeResult {
  comments: EditorCommentMap;
  added: number;
  updated: number;
  /** Notes on paragraphs that no longer exist. */
  unplaced: ProofNote[];
}

/** Importing the same file twice adds nothing; a revised note replaces its text and keeps its state. */
export function mergeProofNotes(current: EditorCommentMap, file: ProofNotesFile, paragraphs: ReadonlyMap<string, string>): MergeResult {
  const comments: EditorCommentMap = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, [...v]]));
  const result: MergeResult = { comments, added: 0, updated: 0, unplaced: [] };
  for (const note of file.notes) {
    const paragraphText = paragraphs.get(note.paragraphId);
    if (paragraphText === undefined) {
      result.unplaced.push(note);
      continue;
    }
    const list = (comments[note.paragraphId] ??= []);
    const comment = toEditorComment(note, file.reviewer, paragraphText);
    const at = list.findIndex((c) => c.id === note.id);
    if (at < 0) {
      list.push(comment);
      result.added++;
    } else if (list[at].text !== comment.text) {
      list[at] = { ...comment, resolved: list[at].resolved };
      result.updated++;
    }
  }
  return result;
}
