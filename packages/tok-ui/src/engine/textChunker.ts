/**
 * Lossless paragraph-boundary chunker for long Hebrew/Aramaic/English text editing.
 * Rejoining untouched chunks with `separator` reproduces the exact original string.
 */

export interface TextChunk {
  index: number;
  text: string;
  /** Exact delimiter that follows this chunk when reassembling (`""` for last chunk). */
  separatorAfter: string;
}

export function splitTextIntoChunks(input: string, maxChars = 6_000): TextChunk[] {
  if (!input) return [];
  const limit = Math.max(200, Math.floor(maxChars));
  if (input.length <= limit) {
    return [{ index: 0, text: input, separatorAfter: '' }];
  }

  // Split into alternating content segments and newline separators.
  const parts = input.split(/(\r?\n\s*\r?\n|\r?\n)/);
  const chunks: TextChunk[] = [];
  let buf = '';

  const flush = (sepAfter: string) => {
    if (buf.length === 0 && sepAfter.length === 0) return;
    chunks.push({ index: chunks.length, text: buf, separatorAfter: sepAfter });
    buf = '';
  };

  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i] ?? '';
    const sep = parts[i + 1] ?? '';

    if (seg.length > limit) {
      // Flush current buffer first (it already includes the preceding separator).
      if (buf.length > 0) {
        flush('');
      }
      const subParts = splitOversizedSegment(seg, limit);
      for (let j = 0; j < subParts.length; j++) {
        const subSep = j === subParts.length - 1 ? sep : subParts[j].separatorAfter;
        chunks.push({
          index: chunks.length,
          text: subParts[j].text,
          separatorAfter: subSep,
        });
      }
      continue;
    }

    const candidateLen = buf.length + seg.length;
    if (buf.length > 0 && candidateLen > limit) {
      // Look back: previous flush already happened, attach separator to end of previous chunk.
      flush(chunks.length >= 0 ? '' : '');
      buf = seg;
      if (sep) {
        if (i + 2 < parts.length) {
          buf += sep;
        } else {
          flush(sep);
        }
      }
    } else {
      buf += seg;
      if (sep) {
        if (i + 2 < parts.length && buf.length + sep.length + (parts[i + 2]?.length ?? 0) > limit) {
          flush(sep);
        } else if (i + 2 >= parts.length) {
          flush(sep);
        } else {
          buf += sep;
        }
      }
    }
  }

  if (buf.length > 0) {
    flush('');
  }

  // Re-index cleanly
  return chunks.map((c, idx) => ({ ...c, index: idx }));
}

function splitOversizedSegment(seg: string, limit: number): Array<{ text: string; separatorAfter: string }> {
  const out: Array<{ text: string; separatorAfter: string }> = [];
  let cursor = 0;
  while (cursor < seg.length) {
    if (seg.length - cursor <= limit) {
      out.push({ text: seg.slice(cursor), separatorAfter: '' });
      break;
    }
    const windowEnd = cursor + limit;
    // Prefer sentence end (`. `, `? `, `! `, `: `), else whitespace, else hard cut.
    let splitAt = -1;
    for (let k = windowEnd; k > cursor + Math.floor(limit * 0.4); k--) {
      const ch = seg[k - 1];
      const next = seg[k];
      if ((ch === '.' || ch === '?' || ch === '!' || ch === ':') && (!next || /\s/.test(next))) {
        splitAt = k;
        break;
      }
    }
    if (splitAt < 0) {
      for (let k = windowEnd; k > cursor + Math.floor(limit * 0.4); k--) {
        if (/\s/.test(seg[k])) {
          splitAt = k;
          break;
        }
      }
    }
    if (splitAt < 0) splitAt = windowEnd;

    let sepEnd = splitAt;
    while (sepEnd < seg.length && /\s/.test(seg[sepEnd])) {
      sepEnd++;
    }
    out.push({
      text: seg.slice(cursor, splitAt),
      separatorAfter: seg.slice(splitAt, sepEnd),
    });
    cursor = sepEnd;
  }
  return out;
}

export function joinChunks(chunks: TextChunk[]): string {
  let out = '';
  for (let i = 0; i < chunks.length; i++) {
    out += chunks[i].text;
    if (i < chunks.length - 1 || chunks[i].separatorAfter) {
      out += chunks[i].separatorAfter;
    }
  }
  return out;
}
