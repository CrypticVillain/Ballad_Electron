import { roll } from '@/lib/tabletop';
import type { RandomTable, TableRow } from './model';

/**
 * Tabletop → random tables (pure, with tests beside it): what's wrong with a
 * table (ranges with gaps or overlaps, weights that aren't whole numbers,
 * dice that aren't dice, a table it rolls on that isn't there or that rolls
 * back on it), and rolling one: a row picked, its `{dice}` rolled and its
 * `[[tables]]` rolled on in turn. `random` returns [0, 1), as Math.random
 * (tests pass their own). A table with something wrong isn't rolled: it says
 * what, rather than give a wrong result.
 */

/** A row's words in pieces: text, a table to roll on, dice to roll. */
type Piece = { kind: 'text'; text: string } | { kind: 'table'; name: string } | { kind: 'dice'; expression: string };

const PIECES = /\[\[([^[\]]+)\]\]|\{([^{}]+)\}/g;

export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(PIECES)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    out.push(m[1] !== undefined ? { kind: 'table', name: m[1].trim() } : { kind: 'dice', expression: m[2]!.trim() });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** A table by its name (case and spacing aside), among a campaign's. */
export const findTable = (tables: RandomTable[], name: string) => tables.find((t) => !t.deletedAt && key(t.name) === key(name));

/** The lowest and highest a dice expression can roll, or null if it isn't dice. */
export function diceRange(expression: string): { min: number; max: number } | null {
  const low = roll(expression, () => 0);
  if (!low) return null;
  let min = low.constant;
  let max = low.constant;
  for (const g of low.groups) {
    const sides = Number(/d(\d+)/.exec(g.notation)![1]);
    const n = g.kept.length;
    if (g.sign > 0) {
      min += n;
      max += n * sides;
    } else {
      min -= n * sides;
      max -= n;
    }
  }
  return { min, max };
}

/** "Rows 2 and 3", "Row 4". */
const rowsSaid = (indexes: number[]) => (indexes.length === 1 ? `Row ${indexes[0]! + 1}` : `Rows ${indexes.slice(0, -1).map((i) => i + 1).join(', ')} and ${indexes.at(-1)! + 1}`);
const span = (a: number, b: number) => (a === b ? `${a}` : `${a}–${b}`);

/** What's wrong with a table itself (not the tables it rolls on): each said plainly. Empty: it can be rolled. */
export function tableIssues(table: Pick<RandomTable, 'mode' | 'die' | 'rows'>): string[] {
  const out: string[] = [];
  if (!table.rows.length) return ['It has no rows yet.'];
  table.rows.forEach((r, i) => {
    if (!r.text.trim()) out.push(`Row ${i + 1} is empty.`);
    for (const p of pieces(r.text)) if (p.kind === 'dice' && !roll(p.expression, () => 0)) out.push(`Row ${i + 1}: {${p.expression}} isn’t dice (try {2d6} or {1d4+1}).`);
  });
  if (table.mode === 'weight') {
    table.rows.forEach((r, i) => {
      if (!Number.isInteger(r.weight) || r.weight! < 1) out.push(`Row ${i + 1} needs a weight: a whole number, 1 or more.`);
    });
    return out;
  }
  const range = diceRange(table.die);
  if (!range) return [...out, `“${table.die}” isn’t dice: try d20, 2d6 or d100.`];
  const bad = table.rows.map((r, i) => ({ r, i })).filter(({ r }) => !Number.isInteger(r.from) || !Number.isInteger(r.to) || r.from! > r.to!);
  for (const { i } of bad) out.push(`Row ${i + 1} needs a range: whole numbers, the lower first.`);
  if (bad.length) return out;
  const ranged = table.rows.map((r, i) => ({ from: r.from!, to: r.to!, i }));
  for (const x of ranged) if (x.from < range.min || x.to > range.max) out.push(`Row ${x.i + 1} (${span(x.from, x.to)}) is outside what ${table.die} rolls (${span(range.min, range.max)}).`);
  // Gaps and overlaps, walking the rolls in order.
  const sorted = [...ranged].sort((a, b) => a.from - b.from || a.to - b.to);
  let next = range.min;
  let reach: (typeof sorted)[number] | null = null;
  for (const x of sorted) {
    if (x.from > next) out.push(`Nothing for ${span(next, Math.min(x.from - 1, range.max))}.`);
    if (reach && x.from <= reach.to) {
      const overlapTo = Math.min(reach.to, x.to);
      out.push(`${rowsSaid([reach.i, x.i].sort((a, b) => a - b))} both cover ${span(x.from, overlapTo)}.`);
    }
    if (!reach || x.to > reach.to) reach = x;
    next = Math.max(next, x.to + 1);
  }
  if (next <= range.max) out.push(`Nothing for ${span(next, range.max)}.`);
  return out;
}

/**
 * Everything that stops a table from rolling: its own issues, then those of
 * the tables it rolls on (by name), one that isn't there, and one that rolls
 * back on a table already rolling (a loop, which would never end).
 */
export function issuesOf(table: RandomTable, tables: RandomTable[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: RandomTable, path: RandomTable[]) => {
    const own = tableIssues(t);
    if (t.id !== table.id && own.length) out.push(`“${t.name}”: ${own[0]}`);
    else if (t.id === table.id) out.push(...own);
    if (seen.has(t.id)) return;
    seen.add(t.id);
    for (const r of t.rows)
      for (const p of pieces(r.text)) {
        if (p.kind !== 'table') continue;
        const next = findTable(tables, p.name);
        if (!next) {
          out.push(`${t.id === table.id ? '' : `“${t.name}”: `}It rolls on “${p.name}”, and there’s no table by that name.`);
          continue;
        }
        const loop = path.findIndex((x) => x.id === next.id);
        if (loop >= 0 || next.id === t.id) {
          const ring = next.id === t.id ? [t, next] : [...path.slice(loop), t, next];
          out.push(`It goes round in a loop: ${ring.map((x) => `“${x.name}”`).join(' → ')}.`);
          continue;
        }
        visit(next, [...path, t]);
      }
  };
  if (tables.some((x) => x.id !== table.id && !x.deletedAt && key(x.name) === key(table.name))) out.push(`Another table is called “${table.name}” too: rename one, so it’s clear which to roll.`);
  visit(table, []);
  return [...new Set(out)];
}

/** A roll on a table: the row it picked, by what roll, its words (dice rolled, tables rolled on), and every roll made. */
export type TableResult = {
  table: string;
  /** What picked the row: "d20" and 14, or "weights" out of the total. */
  die: string;
  total: number;
  rowId: string;
  text: string;
  /** Each roll made on the way: the dice in the words, and the tables rolled on (their name, die and total). */
  rolls: { label: string; expression: string; total: number }[];
};

/** How many rolls one roll may make in all (a table of tables of tables…). */
const MOST = 200;

/** Picks a row: by weight, or the row whose range holds the die's roll. */
function pick(table: RandomTable, random: () => number): { die: string; total: number; row: TableRow } {
  if (table.mode === 'weight') {
    const sum = table.rows.reduce((n, r) => n + r.weight!, 0);
    const total = 1 + Math.floor(random() * sum);
    let at = 0;
    const row = table.rows.find((r) => (at += r.weight!) >= total)!;
    return { die: `d${sum}`, total, row };
  }
  const r = roll(table.die, random)!;
  return { die: table.die, total: r.total, row: table.rows.find((x) => x.from! <= r.total && r.total <= x.to!)! };
}

/** Rolls on a table (null `tables`: only itself). An error says what's wrong instead. */
export function rollTable(table: RandomTable, tables: RandomTable[], random: () => number = Math.random): TableResult | { error: string } {
  const issues = issuesOf(table, tables);
  if (issues.length) return { error: `“${table.name || 'Untitled Table'}” can’t be rolled yet. ${issues[0]}` };
  let made = 0;
  const rolls: TableResult['rolls'] = [];
  const on = (t: RandomTable): { die: string; total: number; row: TableRow; text: string } => {
    if (++made > MOST) throw new Error('too many');
    const picked = pick(t, random);
    if (t.id !== table.id) rolls.push({ label: t.name, expression: picked.die, total: picked.total });
    const text = pieces(picked.row.text)
      .map((p) => {
        if (p.kind === 'text') return p.text;
        if (p.kind === 'dice') {
          if (++made > MOST) throw new Error('too many');
          const r = roll(p.expression, random)!;
          rolls.push({ label: p.expression, expression: p.expression, total: r.total });
          return String(r.total);
        }
        return on(findTable(tables, p.name)!).text;
      })
      .join('');
    return { ...picked, text };
  };
  try {
    const r = on(table);
    return { table: table.name || 'Untitled Table', die: r.die, total: r.total, rowId: r.row.id, text: r.text.trim(), rolls };
  } catch {
    return { error: `“${table.name || 'Untitled Table'}” rolls on its tables too many times (more than ${MOST}).` };
  }
}

// ── Changing how rows are picked ──

/** Weights as ranges on a die as big as their total (3, 1, 2 → 1–3, 4, 5–6 on a d6). */
export function toRanges(rows: TableRow[]): { die: string; rows: TableRow[] } {
  let at = 0;
  const out = rows.map((r) => {
    const w = Math.max(1, Math.round(r.weight ?? 1));
    const row = { id: r.id, text: r.text, from: at + 1, to: at + w };
    at += w;
    return row;
  });
  return { die: `d${Math.max(at, 1)}`, rows: out };
}

/** Ranges as weights (each as many as the rolls it covers). */
export const toWeights = (rows: TableRow[]): TableRow[] => rows.map((r) => ({ id: r.id, text: r.text, weight: Number.isInteger(r.from) && Number.isInteger(r.to) && r.to! >= r.from! ? r.to! - r.from! + 1 : 1 }));

/** The range a new row takes: the one after the last, as long as the die goes. */
export function nextRange(rows: TableRow[], die: string): { from: number; to: number } {
  const last = Math.max(0, ...rows.map((r) => r.to ?? 0));
  const top = diceRange(die)?.max ?? last + 1;
  const from = Math.min(last + 1, top);
  return { from, to: from };
}
