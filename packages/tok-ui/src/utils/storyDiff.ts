export interface SnapshotParagraph {
  id: string;
  text: string;
}

export interface ParagraphChange {
  kind: 'added' | 'removed' | 'modified';
  before?: string;
  after?: string;
}

interface DocumentLike {
  sections?: { flows?: { paragraphs?: { id?: unknown; text?: unknown }[] }[] }[];
}

export function snapshotParagraphs(root: unknown): SnapshotParagraph[] {
  const out: SnapshotParagraph[] = [];
  const seen = new Set<string>();
  for (const section of (root as DocumentLike | null)?.sections ?? []) {
    for (const flow of section.flows ?? []) {
      for (const p of flow.paragraphs ?? []) {
        const id = String(p.id ?? '');
        if (seen.has(id)) continue; // a shared flow can be listed under several sections
        seen.add(id);
        out.push({ id, text: String(p.text ?? '') });
      }
    }
  }
  return out;
}

/** Paragraph-level text differences, matched by paragraph id. Order follows the newer version, removals last. */
export function diffParagraphs(before: SnapshotParagraph[], after: SnapshotParagraph[]): ParagraphChange[] {
  const old = new Map(before.map((p) => [p.id, p.text]));
  const changes: ParagraphChange[] = [];
  for (const p of after) {
    const prev = old.get(p.id);
    old.delete(p.id);
    if (prev === undefined) {
      if (p.text.trim()) changes.push({ kind: 'added', after: p.text });
    } else if (prev !== p.text) {
      changes.push({ kind: 'modified', before: prev, after: p.text });
    }
  }
  for (const text of old.values()) {
    if (text.trim()) changes.push({ kind: 'removed', before: text });
  }
  return changes;
}
