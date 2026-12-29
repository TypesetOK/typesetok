const L_CODES = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

const invert = (bits: string) => bits.replace(/[01]/g, (b) => (b === '0' ? '1' : '0'));
const reverse = (bits: string) => [...bits].reverse().join('');

function ean13CheckDigit(first12: string): number {
  const sum = [...first12].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

/** The 13 digits of a valid ISBN-13 (hyphens and spaces allowed), or null. */
export function parseIsbn13(raw: string): string | null {
  const digits = raw.replace(/[\s\-\u2010-\u2015\u05BE]/g, '');
  if (!/^97[89]\d{10}$/.test(digits)) return null;
  return ean13CheckDigit(digits.slice(0, 12)) === Number(digits[12]) ? digits : null;
}

/** The 95 EAN-13 modules, "1" for a bar and "0" for a space. */
export function ean13Modules(digits: string): string {
  if (!/^\d{13}$/.test(digits)) throw new Error('EAN-13 needs exactly 13 digits');
  const parity = PARITY[Number(digits[0])];
  let left = '';
  let right = '';
  for (let i = 0; i < 6; i++) {
    const code = L_CODES[Number(digits[i + 1])];
    left += parity[i] === 'L' ? code : reverse(invert(code));
    right += invert(L_CODES[Number(digits[i + 7])]);
  }
  return `101${left}01010${right}101`;
}
