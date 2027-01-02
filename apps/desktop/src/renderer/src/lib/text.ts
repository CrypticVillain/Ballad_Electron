/** text.ts — numbers, names and sizes in words; and reading a scene's document (shared/blocks.ts). */
export { blocksLinks, blocksToText, wordCount } from '../../../shared/blocks';

/** 41208 → "41,208"; 41208 with `short` → "41.2k". */
export function formatWords(words: number, short = false): string {
  if (short && words >= 1000) return `${(words / 1000).toFixed(words >= 100_000 ? 0 : 1)}k`;
  return words.toLocaleString('en-US');
}

/** 1 → "I", 4 → "IV": parts are numbered in roman numerals ("Act II"). */
export function roman(n: number): string {
  const table: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  for (const [value, numeral] of table) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}

/** "Ines Varga" → "IV". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : (words[0]?.[1] ?? ''))).toUpperCase();
}

/** Bytes in words: 820 KB, 12.4 MB, 2 GB. */
export function sizeText(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0).replace(/\.0$/, '')} GB`;
}
