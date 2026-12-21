import type { TableRow } from './model';
import { diceRange } from './roll';

/**
 * Tabletop → random tables: rows pasted in (pure, with tests beside it), from
 * a list, a table copied from a document, a Markdown table or a CSV file.
 *
 *   1-3 Wolves, hungry        ranges (01–05, 96–00 for a d100), with any of
 *   4: A peddler              , ; tab | : . ) after the numbers
 *   3x Rain                   a weight ("3x", "x3" or a weight column after
 *   Fog,1                     the words, under a header that says Weight)
 *   A lone crow               just words: each as likely as the next
 *
 * Ranges that fit together from 1 (or from 2, 3…: 2d6, 3d6) make a range
 * table on the die they add up to; a header row like "d8,Rumor" names its die.
 * Numbers that don't fit together are weights. Lines of nothing, a Markdown
 * table's ---- line, and a header are skipped.
 */
export type Pasted = { mode: 'weight' | 'range'; die?: string; rows: Omit<TableRow, 'id'>[] };

/** A line's cells, as CSV has them: "quoted, with commas" kept whole. */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) {
      cell = '';
      quoted = true;
    } else if (c === sep) {
      out.push(cell.trim());
      cell = '';
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

/** Lines, a quoted CSV cell's line breaks kept inside it. */
function lines(text: string): string[] {
  const out: string[] = [];
  let open = '';
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const joined = open ? `${open}\n${line}` : line;
    // An odd number of quotes: a cell is still open.
    if ((joined.match(/"/g) ?? []).length % 2) open = joined;
    else {
      out.push(joined);
      open = '';
    }
  }
  if (open) out.push(open);
  return out;
}

const DASH = '[-–—]';
const RANGE = new RegExp(`^(\\d+)(?:\\s*${DASH}\\s*(\\d+))?$`);
/** "1-3 Wolves", "01–05. A ghost", "4) Rain": a range or a roll, then the words. `spaced`: only a space between them. */
const LEADING = new RegExp(`^(\\d+(?:\\s*${DASH}\\s*\\d+)?)(?:\\s*([,;\\t|:)])|\\.(?=\\s)|(?=\\s))\\s*([\\s\\S]*)$`);
const WEIGHTED = /^(\d+)\s*[x×]\s+(.+)$|^[x×]\s*(\d+)\s+(.+)$/i;

/** A range's numbers ("96-00": 96–100, a d100's way). */
function rangeOf(cell: string): { from: number; to: number } | null {
  const m = RANGE.exec(cell.replace(/\s+/g, ''));
  if (!m) return null;
  const from = Number(m[1]);
  let to = m[2] === undefined ? from : Number(m[2]);
  if (m[2] !== undefined && /^0+$/.test(m[2]) && from > to) to = 10 ** m[2].length;
  return { from: from === 0 && m[1]!.length > 1 ? 10 ** m[1]!.length : from, to };
}

const unquote = (s: string) => (/^".*"$/s.test(s) ? s.slice(1, -1).replace(/""/g, '"') : s).trim();
const isDice = (s: string) => /^\d*d\d+$/i.test(s.trim());

/** Whether ranges fit together, one after another with no gap or overlap (in any order). */
function fits(ranges: { from: number; to: number }[]): boolean {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  return sorted.every((r, i) => r.from <= r.to && (i === 0 || r.from === sorted[i - 1]!.to + 1));
}

/** The die ranges from `min` to `max` add up to: 1–8 a d8; 2–12 2d6; 3–18 3d6. */
function dieFor(min: number, max: number): string {
  if (min === 1) return `d${max}`;
  if (min > 1 && max % min === 0) return `${min}d${max / min}`;
  return `d${max}`;
}

export function parseRows(text: string): Pasted {
  let all = lines(text)
    .map((l) => l.trim())
    .filter((l) => l && !/^\|?\s*:?-{2,}/.test(l));
  // A Markdown table: its pipes are its cells.
  const markdown = all.length > 0 && all.every((l) => l.startsWith('|'));
  if (markdown) all = all.map((l) => l.replace(/^\|/, '').replace(/\|$/, '').trim());
  const sep = markdown ? '|' : all.some((l) => l.includes('\t')) ? '\t' : ',';

  // A header: a first line whose first cell isn't a number (or names the die), over lines that start with numbers.
  let die: string | undefined;
  let weightColumn = false;
  const first = all[0] ? cells(all[0], sep) : [];
  const numbered = (l: string) => LEADING.test(l) || rangeOf(cells(l, sep)[0] ?? '') !== null;
  if (all.length > 1 && first.length > 1 && !numbered(all[0]!) && (isDice(first[0]!) || /^(roll|die|dice|d%|#|no\.?|range|result|weight|entry|text)$/i.test(first[0]!) || /weight|chance|odds/i.test(first.slice(1).join(' ')))) {
    if (isDice(first[0]!)) die = first[0]!.toLowerCase().replace(/^1d/, 'd');
    weightColumn = /weight|chance|odds/i.test(first.slice(1).join(' '));
    all = all.slice(1);
  }

  type Line = { range: { from: number; to: number } | null; weight: number | null; text: string; spaced: boolean };
  const parsed: Line[] = all.map((l) => {
    if (weightColumn) {
      const c = cells(l, sep);
      const w = Number(c.at(-1));
      if (c.length > 1 && Number.isInteger(w)) return { range: null, weight: w, text: c.slice(0, -1).map(unquote).join(', '), spaced: false };
    }
    const lead = LEADING.exec(l);
    if (lead && lead[3]) {
      const range = rangeOf(lead[1]!);
      const rest = lead[2] && lead[2] !== ')' && lead[2] !== ':' && !markdown ? cells(lead[3], lead[2] === '\t' ? '\t' : lead[2] === '|' ? '|' : lead[2] === ';' ? ';' : ',').map(unquote).filter(Boolean).join(', ') : unquote(lead[3].replace(/^\|\s*/, ''));
      return { range, weight: null, text: rest, spaced: !lead[2] && !/^\.\s/.test(l.slice(lead[1]!.length)) };
    }
    const w = WEIGHTED.exec(l);
    if (w) return { range: null, weight: Number(w[1] ?? w[3]), text: unquote(w[2] ?? w[4]!), spaced: false };
    return { range: null, weight: null, text: unquote(cells(l, sep).filter(Boolean).join(', ') || l), spaced: false };
  });

  // Ranges that fit together: a range table.
  const ranges = parsed.map((p) => p.range);
  if (parsed.length && ranges.every((r) => r) && fits(ranges as { from: number; to: number }[])) {
    const min = Math.min(...ranges.map((r) => r!.from));
    const max = Math.max(...ranges.map((r) => r!.to));
    const named = die && diceRange(die);
    return { mode: 'range', die: named && named.min <= min && named.max >= max ? die : dieFor(min, max), rows: parsed.map((p) => ({ text: p.text, from: p.range!.from, to: p.range!.to })) };
  }
  // Numbers that don't fit together: weights (unless only a space set them apart: then they're the words' own, "2 bears").
  return {
    mode: 'weight',
    rows: parsed.map((p) => {
      if (p.weight !== null) return { text: p.text, weight: Math.max(1, p.weight) };
      if (p.range && !p.spaced && p.range.from === p.range.to) return { text: p.text, weight: Math.max(1, p.range.from) };
      if (p.range && p.spaced) return { text: `${p.range.from === p.range.to ? p.range.from : `${p.range.from}–${p.range.to}`} ${p.text}`, weight: 1 };
      return { text: p.text, weight: 1 };
    }),
  };
}
