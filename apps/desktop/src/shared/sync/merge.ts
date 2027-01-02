/**
 * merge.ts — two changes to one record, brought together (docs/writing-sync.md, decision 5, B; phase 2): field by
 * field, and inside a list thing by thing: a scene's paragraphs, a board's cards, a sheet's spells. What only one side
 * changed is that side's. What both changed is the newer side's, and is said (`clashes`), so the other can be kept
 * where somebody will find it. A change beats a delete: a paragraph taken out here and rewritten there stays.
 *
 * Both sides are merged against what they were made from, the record as it last synced. Without that nothing here can
 * tell an addition from a delete, and the caller takes the newer whole.
 */
import { blocksLinks, blocksToText, wordCount } from '../blocks';
import { canon } from '../canon';

type Obj = Record<string, unknown>;
type Side = { newer: 'mine' | 'theirs'; clashes: string[] };

const plain = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Fields that only mean something together: changed on both sides, one side's are taken whole. */
const TOGETHER: Record<string, string[][]> = {
  scenes: [['bookId', 'partId', 'order']],
  parts: [['bookId', 'order']],
  events: [['year', 'month', 'day', 'when']],
  shots: [['frame', 'base', 'ink', 'sketch']],
  maps: [['image', 'width', 'height']],
  writingMaps: [['image', 'width', 'height']],
  encounters: [['round', 'turn']],
  shares: [['snapshot', 'version']],
  pcs: [['species', 'speciesId', 'lineageId'], ['className', 'subclass', 'classId', 'subclassId', 'level', 'classes', 'hitDie', 'ruleset']],
};
/** …and in anything that has a place: a card moved on two computers isn't half in each. */
const PLACE = ['x', 'y', 'w', 'h'];

/** Made from the record's other fields: read again from what it became. */
const READ_FROM: Record<string, string[]> = { scenes: ['text', 'words', 'links'], revisions: ['text', 'words'] };

export type Merged = {
  record: Obj;
  /** Where both sides changed the same thing, and the older's was left out ("content", "cards.text"). */
  clashes: string[];
};

/** One record changed on two computers. `base`: what both were made from. */
export function mergeRecord(collection: string, base: Obj, mine: Obj, theirs: Obj, newer: 'mine' | 'theirs'): Merged {
  const side: Side = { newer, clashes: [] };
  const read = READ_FROM[collection] ?? [];
  const without = (r: Obj) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'updatedAt' && k !== 'deletedAt' && !read.includes(k)));
  const record = mergeObject(without(base), without(mine), without(theirs), '', side, TOGETHER[collection]);
  const from = newer === 'mine' ? mine : theirs;
  record.updatedAt = from.updatedAt;
  const deletedAt = trashed(base, mine, theirs, newer);
  if (deletedAt !== undefined) record.deletedAt = deletedAt;

  if (read.length) {
    // (Where the text is one side's, so is what was read from it.)
    const whose = [theirs, mine].find((r) => canon(r.content) === canon(record.content));
    const text = whose ? null : blocksToText(record.content as unknown[]);
    const made: Obj = whose ?? { text, words: wordCount(text!), links: blocksLinks(record.content as unknown[]) };
    for (const k of read) if (made[k] !== undefined && (k in mine || k in theirs)) record[k] = made[k];
  }
  // (Written further down on both: the sheet's as long as either made it.)
  if (collection === 'inks' && typeof mine.height === 'number' && typeof theirs.height === 'number' && side.clashes.includes('height')) record.height = Math.max(mine.height, theirs.height);
  // (A line whose card the other computer took out goes with it, as on the board itself.)
  if (collection === 'boards') record.lines = tidyLines(record);
  return { record, clashes: [...new Set(side.clashes)] };
}

/**
 * Whether it's in the Trash. Taken out of it on either side: it's out. Put there on one side: it is, unless it was
 * written in on the other since (only moved about doesn't count).
 */
function trashed(base: Obj, mine: Obj, theirs: Obj, newer: 'mine' | 'theirs'): unknown {
  if (Boolean(mine.deletedAt) === Boolean(theirs.deletedAt)) return (newer === 'mine' ? mine : theirs).deletedAt;
  if (base.deletedAt) return null;
  const [gone, there] = mine.deletedAt ? [mine, theirs] : [theirs, mine];
  const said = (r: Obj) => canon({ ...r, updatedAt: null, deletedAt: null, order: null, partId: null });
  if (said(there) === said(base)) return gone.deletedAt;
  return (newer === 'mine' ? mine : theirs).deletedAt ?? null;
}

const tidyLines = (r: Obj) => {
  const cards = new Set((Array.isArray(r.cards) ? r.cards : []).map((c) => (c as Obj)?.id));
  return Array.isArray(r.lines) ? r.lines.filter((l) => cards.has((l as Obj)?.from) && cards.has((l as Obj)?.to)) : r.lines;
};

/** What's on a board: two changes made from `base`, the newer's where they meet (writing/boards/edit.ts rebase). */
export function mergeBoard<T extends object>(base: T, mine: T, theirs: T): T {
  const made = mergeObject(base as Obj, mine as Obj, theirs as Obj, '', { newer: 'mine', clashes: [] });
  return { ...made, lines: tidyLines(made) } as T;
}

// ── Fields ──────────────────────────────────────────────────────────────────

function mergeObject(base: Obj, mine: Obj, theirs: Obj, at: string, side: Side, together: string[][] = []): Obj {
  const out: Obj = {};
  const done = new Set<string>();
  const placed = typeof mine.x === 'number' && typeof theirs.x === 'number';
  for (const group of placed ? [...together, PLACE] : together) {
    const of = (r: Obj) => Object.fromEntries(group.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
    Object.assign(out, whole(of(base), of(mine), of(theirs), `${at}${group[0]}`, side));
    for (const k of group) done.add(k);
  }
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (done.has(k)) continue;
    const value = mergeValue(base[k], mine[k], theirs[k], `${at}${k}`, side);
    if (value !== undefined) out[k] = value;
  }
  return out;
}

/** One side's, as it is. */
function whole<T>(b: T, m: T, t: T, at: string, side: Side): T {
  const [cb, cm, ct] = [canon(b), canon(m), canon(t)];
  if (cm === ct || cm === cb) return t;
  if (ct === cb) return m;
  side.clashes.push(at);
  return side.newer === 'mine' ? m : t;
}

function mergeValue(b: unknown, m: unknown, t: unknown, at: string, side: Side): unknown {
  const [cb, cm, ct] = [canon(b), canon(m), canon(t)];
  if (cm === ct || cm === cb) return t;
  if (ct === cb) return m;
  if (plain(m) && plain(t)) return mergeObject(plain(b) ? b : {}, m, t, `${at}.`, side);
  if (Array.isArray(m) && Array.isArray(t) && Array.isArray(b)) return mergeList(b, m, t, at, side);
  return whole(b, m, t, at, side);
}

// ── Lists ───────────────────────────────────────────────────────────────────

/** A document's blocks (components/editor/schema). */
const isBlock = (v: unknown) => plain(v) && typeof v.type === 'string' && 'content' in v;
/** What a thing in a list goes by, when it has no id: a spec's label, a spell's name. */
const NAMES = ['label', 'name', 'className', 'accountId', 'email', 'word'];

function mergeList(b: unknown[], m: unknown[], t: unknown[], at: string, side: Side): unknown[] {
  const all = [...b, ...m, ...t];
  if (all.every(isBlock)) return mergeThings(b, m, t, at, side, { id: (v) => str((v as Obj).id), sameId: false, merge: mergeBlock });
  if (all.every(plain)) {
    const ids = all.every((v) => str((v as Obj).id));
    const name = NAMES.find((k) => all.every((v) => typeof (v as Obj)[k] === 'string'));
    return mergeThings(b, m, t, at, side, { id: (v) => str((v as Obj)[ids ? 'id' : (name ?? 'id')]), sameId: ids, merge: (x, y, z, where, s) => mergeObject(x as Obj, y as Obj, z as Obj, `${where}.`, s) });
  }
  if (all.every((v) => typeof v === 'string')) return mergeThings(b, m, t, at, side, { id: (v) => v as string, sameId: true, merge: (x) => x });
  // (Rows with a place of their own: a caster's slots by level. A short row of numbers, one by one: [most, used].)
  const rows = b.length === m.length && b.length === t.length && (all.every(Array.isArray) || (b.length <= 4 && all.every((v) => typeof v === 'number')));
  if (rows) return b.map((x, i) => mergeValue(x, m[i], t[i], at, side));
  return whole(b, m, t, at, side);
}

type How = {
  id: (v: unknown) => string;
  /** The id says which is which for sure. (A paragraph's may not: a scene opened for the first time on two computers is given other ids on each.) */
  sameId: boolean;
  merge: (b: unknown, m: unknown, t: unknown, at: string, side: Side) => unknown;
};

/** What a thing says, its id left out: a paragraph is the same one whatever its editor called it. */
const said = (v: unknown, how: How) => (how.sameId || !plain(v) ? canon(v) : canon(unnamed(v)));
const unnamed = (v: Obj): Obj => ({ ...v, id: undefined, ...(Array.isArray(v.children) ? { children: v.children.map((c) => (plain(c) ? unnamed(c) : c)) } : {}) });

/**
 * A list changed on both sides. Each side's things are matched with the base's; then the newer side's order (or that
 * of the only side that put them in another order) is kept, and what the other added goes in after what it came after.
 */
function mergeThings(b: unknown[], m: unknown[], t: unknown[], at: string, side: Side, how: How): unknown[] {
  const [sb, sm, st] = [b, m, t].map((list) => list.map((v) => said(v, how))) as [string[], string[], string[]];
  const km = match(b, m, sb, sm, how);
  const kt = match(b, t, sb, st, how);
  const moved = (keys: number[]) => {
    const was = keys.filter((k) => k >= 0);
    return was.some((k, i) => i > 0 && k < was[i - 1]!);
  };
  const first = moved(km) !== moved(kt) ? (moved(km) ? 'mine' : 'theirs') : side.newer;
  const [list, keys, says, other, otherKeys, otherSays] = first === 'mine' ? [m, km, sm, t, kt, st] : [t, kt, st, m, km, sm];

  // Every thing by a key of its own: the base's place, or where a side added it.
  const name = (k: number, i: number, which: string) => (k >= 0 ? `b${k}` : `${which}${i}`);
  const order = keys.map((k, i) => name(k, i, 'a'));
  const rest = otherKeys.map((k, i) => name(k, i, 'o'));
  // (Added on both sides, the same thing in the same place: once.)
  const after = (ks: number[], i: number) => {
    while (--i >= 0) if (ks[i]! >= 0) return ks[i]!;
    return -1;
  };
  const used = new Set<number>();
  rest.forEach((_key, j) => {
    if (otherKeys[j]! >= 0) return;
    const i = keys.findIndex((k, x) => k < 0 && !used.has(x) && (how.sameId ? how.id(list[x]) === how.id(other[j]) && Boolean(how.id(other[j])) : says[x] === otherSays[j] && after(keys, x) === after(otherKeys, j)));
    if (i < 0) return;
    used.add(i);
    rest[j] = order[i]!;
  });

  const inMine = new Map(km.map((k, i) => [k, i]));
  const inTheirs = new Map(kt.map((k, i) => [k, i]));
  const values = new Map<string, unknown>();
  b.forEach((was, k) => {
    const [i, j] = [inMine.get(k), inTheirs.get(k)];
    if (i !== undefined && j !== undefined) {
      if (sm[i] === st[j] || st[j] === sb[k]) values.set(`b${k}`, m[i]);
      else if (sm[i] === sb[k]) values.set(`b${k}`, keepId(t[j], m[i], how));
      else values.set(`b${k}`, how.merge(was, m[i], t[j], at, side));
    } else if (i !== undefined && sm[i] !== sb[k]) values.set(`b${k}`, m[i]);
    else if (j !== undefined && st[j] !== sb[k]) values.set(`b${k}`, t[j]);
  });
  keys.forEach((k, i) => k < 0 && values.set(order[i]!, list[i]));
  otherKeys.forEach((k, j) => {
    if (k >= 0) return;
    const twin = values.get(rest[j]!);
    // (The same id, added on both: two versions of one thing, made from nothing.)
    if (twin !== undefined && canon(twin) !== canon(other[j]) && plain(twin) && how.sameId) values.set(rest[j]!, how.merge({}, first === 'mine' ? twin : other[j], first === 'mine' ? other[j] : twin, at, side));
    else if (twin === undefined) values.set(rest[j]!, other[j]);
  });

  // (What the first side took out holds its place till the end, after what was put there instead: what came after it on the other goes there.)
  const out = [...order];
  const there = new Set(out);
  b.forEach((_, k) => {
    if (there.has(`b${k}`)) return;
    let i = k ? out.indexOf(`b${k - 1}`) + 1 : 0;
    while (out[i]?.startsWith('a')) i++;
    out.splice(i, 0, `b${k}`);
    there.add(`b${k}`);
  });
  rest.forEach((key, j) => {
    if (there.has(key)) return;
    out.splice(j ? out.indexOf(rest[j - 1]!) + 1 : 0, 0, key);
    there.add(key);
  });
  const made = out.filter((key) => values.has(key)).map((key) => values.get(key));
  return how.sameId ? made : ownIds(made);
}

/** Theirs, under the id this computer's editor knows it by (the caret stays in it). */
const keepId = (v: unknown, here: unknown, how: How) => (!how.sameId && plain(v) && plain(here) && str(here.id) && isBlock(v) ? { ...v, id: here.id } : v);

/** No two blocks with one id (the editor gives a new one to any without). */
function ownIds(blocks: unknown[], seen = new Set<unknown>()): unknown[] {
  return blocks.map((v) => {
    if (!isBlock(v)) return v;
    const { id, ...rest } = v as Obj;
    const twice = id !== undefined && seen.has(id);
    seen.add(id);
    const kids = Array.isArray(rest.children) && rest.children.length ? { children: ownIds(rest.children, seen) } : {};
    return { ...(twice || id === undefined ? {} : { id }), ...rest, ...kids };
  });
}

/** A paragraph both changed: one side's whole, but what's nested in it is merged as any list is. */
function mergeBlock(b: unknown, m: unknown, t: unknown, at: string, side: Side): unknown {
  const own = (v: unknown) => ({ ...(v as Obj), id: undefined, children: undefined });
  const kids = (v: unknown) => (Array.isArray((v as Obj).children) ? ((v as Obj).children as unknown[]) : []);
  const block = whole<Obj>(own(b), own(m), own(t), at, side);
  const { id: _id, children: _children, ...rest } = block;
  const id = (m as Obj).id ?? (t as Obj).id;
  const children = [b, m, t].some((v) => kids(v).length) ? mergeValue(kids(b), kids(m), kids(t), at, side) : (m as Obj).children;
  return { ...(id === undefined ? {} : { id }), ...rest, ...(children === undefined ? {} : { children }) };
}

// ── Which is which ──────────────────────────────────────────────────────────

/** For each of a side's things, which of the base's it is (-1: it's new). Each of the base's is matched once. */
function match(base: unknown[], list: unknown[], sb: string[], sl: string[], how: How): number[] {
  const out = list.map(() => -1);
  const taken = new Set<number>();
  const pair = (i: number, k: number) => {
    out[i] = k;
    taken.add(k);
  };
  const ids = new Map<string, number[]>();
  base.forEach((v, k) => {
    const id = how.id(v);
    if (id) ids.set(id, [...(ids.get(id) ?? []), k]);
  });
  list.forEach((v, i) => {
    const k = ids.get(how.id(v))?.shift();
    if (k !== undefined) pair(i, k);
  });
  if (how.sameId) return out;
  // (Some are known by their ids, so the ids are to be believed: one taken out isn't another put in.)
  const sure = taken.size > 0;

  // Without ids to go by: the same words, in the same order; the same words, moved; then, between those, what's most alike.
  let b = base.map((_, k) => k).filter((k) => !taken.has(k));
  const l = list.map((_, i) => i).filter((i) => out[i] === -1);
  for (const [x, y] of common(b.map((k) => sb[k]!), l.map((i) => sl[i]!))) pair(l[y]!, b[x]!);
  const where = new Map<string, number[]>();
  for (const k of b) if (!taken.has(k)) where.set(sb[k]!, [...(where.get(sb[k]!) ?? []), k]);
  for (const i of l) if (out[i] === -1 && where.get(sl[i]!)?.length === 1) pair(i, where.get(sl[i]!)!.pop()!);
  let gap: number[] = [];
  for (let n = 0; n < list.length + 1; n++) {
    if (n < list.length && out[n] === -1) gap.push(n);
    else if (gap.length) {
      // (What the base had between the same two neighbors.)
      const from = gap[0]! > 0 ? out[gap[0]! - 1]! : -1;
      const to = n < list.length ? out[n]! : base.length;
      b = [];
      for (let k = from + 1; k < to; k++) if (!taken.has(k)) b.push(k);
      for (const [x, y] of alike(b.map((k) => base[k]), gap.map((i) => list[i]), !sure)) pair(gap[y]!, b[x]!);
      gap = [];
    }
  }
  return out;
}

const MOST = 4_000_000;

/** The longest run of the same things in the same order, as pairs of places. */
function common(a: string[], b: string[]): [number, number][] {
  const out: [number, number][] = [];
  let [from, endA, endB] = [0, a.length, b.length];
  while (from < endA && from < endB && a[from] === b[from]) out.push([from, from++]);
  const tail: [number, number][] = [];
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) tail.push([--endA, --endB]);
  const [n, m] = [endA - from, endB - from];
  if (n && m && n * m <= MOST) {
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[from + i] === b[from + j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[from + i] === b[from + j]) out.push([from + i++, from + j++]);
      else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++;
      else j++;
    }
  }
  return [...out, ...tail.reverse()];
}

const wordsOf = (v: unknown) => new Set((isBlock(v) ? blocksToText([v]) : canon(v)).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Things rewritten in place: those that share the most words, in order; and (`pairUp`) where as many went as came, one for one. */
function alike(a: unknown[], b: unknown[], pairUp: boolean): [number, number][] {
  if (!a.length || !b.length) return [];
  if (a.length * b.length > 10_000) return pairUp && a.length === b.length ? a.map((_, i) => [i, i]) : [];
  const [wa, wb] = [a.map(wordsOf), b.map(wordsOf)];
  const score = (i: number, j: number) => {
    let both = 0;
    for (const w of wa[i]!) if (wb[j]!.has(w)) both++;
    const s = (2 * both) / (wa[i]!.size + wb[j]!.size || 1);
    return s >= 0.4 ? s : 0;
  };
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i * w + j] = Math.max(best[(i + 1) * w + j]!, best[i * w + j + 1]!, score(i, j) ? score(i, j) + best[(i + 1) * w + j + 1]! : 0);
  const out: [number, number][] = [];
  const even = (i0: number, i1: number, j0: number, j1: number) => {
    if (pairUp && i1 - i0 === j1 - j0) for (let n = 0; n < i1 - i0; n++) out.push([i0 + n, j0 + n]);
  };
  let [i, j, pi, pj] = [0, 0, 0, 0];
  while (i < a.length && j < b.length) {
    const s = score(i, j);
    if (s && best[i * w + j] === s + best[(i + 1) * w + j + 1]!) {
      even(pi, i, pj, j);
      out.push([i++, j++]);
      [pi, pj] = [i, j];
    } else if (best[(i + 1) * w + j]! >= best[i * w + j + 1]!) i++;
    else j++;
  }
  even(pi, a.length, pj, b.length);
  return out;
}
