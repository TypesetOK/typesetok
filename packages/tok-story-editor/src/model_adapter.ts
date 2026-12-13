export interface OffsetMap {
  cpLength: number;
  utf16Length: number;
  cpToUtf16: Int32Array;
  utf16ToCp: Int32Array;
}

/**
 * Builds a deterministic O(L) mapping between Unicode codepoint offsets
 * (used by TextSpan.start/end) and UTF-16 code-unit offsets (used by ProseMirror/DOM).
 */
export function buildOffsetMap(text: string): OffsetMap {
  const utf16Length = text.length;
  const utf16ToCp = new Int32Array(utf16Length + 1);
  const cpOffsets: number[] = [0];

  let cp = 0;
  let i = 0;
  while (i < utf16Length) {
    const code = text.charCodeAt(i);
    const isSurrogatePair =
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < utf16Length &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff;
    const step = isSurrogatePair ? 2 : 1;

    utf16ToCp[i] = cp;
    if (step === 2) {
      utf16ToCp[i + 1] = cp;
    }

    i += step;
    cp += 1;
    cpOffsets.push(i);
  }
  utf16ToCp[utf16Length] = cp;

  return {
    cpLength: cp,
    utf16Length,
    cpToUtf16: Int32Array.from(cpOffsets),
    utf16ToCp
  };
}

export function codepointToUtf16(map: OffsetMap, cpOffset: number): number {
  const clamped = Math.max(0, Math.min(map.cpLength, cpOffset));
  return map.cpToUtf16[clamped];
}

export function utf16ToCodepoint(map: OffsetMap, utf16Offset: number): number {
  const clamped = Math.max(0, Math.min(map.utf16Length, utf16Offset));
  return map.utf16ToCp[clamped];
}
