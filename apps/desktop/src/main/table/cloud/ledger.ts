/**
 * ledger.ts — the referee's own records at a table (docs/shared-table.md, "The table's state travels with the table"):
 * what the computer that runs the table keeps on the server so the next one (another of the GM's, or a Co-GM's)
 * starts exactly where the last write left off, and so a computer that loses the table can throw away what it applied
 * but never wrote.
 *
 *   play rows    one record of the referee's audience (0038 'referee') for each record of the campaign, as the GM's
 *                Monospace account has it (online ids): its key, the write it went with (`g`), what it is (`r`, null:
 *                gone) and what it was before that write (`p`). Written only when it changes (the base is the rows
 *                as they are; each write adds only what changed), in the same call as what's published and the intents
 *                taken (host.ts publish), sealed with the referee key
 *   state        the referee's state (the intents taken, who's at the table, the invites) beside which computer runs
 *                the table, with the last whole write's number (`played`). A row whose write is later than that is
 *                from a write that never finished (a big one goes in several calls, and the computer lost the table
 *                in between): what it was before (`p`) counts, and the next write puts it right (`repair`)
 *   big records  a record too big for one row (over INLINE_MOST as JSON) goes in parts, each a row of its own, in one of
 *                two slots; its play row names the slot (`b`) and, for what it was before, the other slot (`pb`) or the
 *                small record itself (`p`). A write puts its parts in the slot the last whole write isn't in, so what
 *                the record was stays whole until the state says the new write finished: all or nothing, however big.
 *                Up to PARTS_MOST parts (64 MB a record); a bigger one isn't kept with the table at all
 *   key copies   the referee key, once for each who may run the table (sealing.ts sealRefereeKey)
 *
 * No Electron in it; host.ts uses it, and main/table/online.ts to find a table it may run.
 */
import { fromBase64, toBase64, type Account, type Bytes } from '../../../shared/cloud/seal';
import { openRefereeKey, openRefereeRow, openRefereeState, refereeKeyCopy } from './sealing';
import { CloudError, REFEREE_AUDIENCE, type TableServer } from './server';

/** A record's JSON that fits in its play row (with what it was before, as big, the row stays under 0038's 2 MB a record). */
export const INLINE_MOST = 700_000;
/** A big record's parts: each this many bytes of its JSON, and the most there may be. */
export const PART_BYTES = 1024 * 1024;
export const PARTS_MOST = 64;
/** Where a big record's parts are: which of the two slots, how many, and the write they went with. */
export type PartRef = { s: 0 | 1; of: number; g: number };
/** One play row as it's sealed: the record (`r`), or where its parts are (`b`); what it was before (`p`, or `pb`). */
export type PlayRow = { k: string; g: number; r?: unknown; p?: unknown; b?: PartRef; pb?: PartRef; /** (Before parts: too big to keep what it was before, so `r` counts either way.) */ np?: true };
/** One part of a big record, as it's sealed: whose, which slot, which part, the write it went with, and its bytes (base64; none: tidied away). */
export type PartRow = { pt: string; s: 0 | 1; i: number; g: number; d: string };
/** A play row as the referee holds it: where it is on the server, and what it says (`r` and `p` whole, parts put together). */
export type HeldRow = { k: string; g: number; r: unknown; p?: unknown; b?: PartRef; pb?: PartRef; np?: true; rid: string; version: number };
/** A part as the referee holds it. */
export type HeldPart = { rid: string; version: number; g: number; d: string };
export const partKey = (k: string, s: number, i: number) => `${k}#${s}/${i}`;

/** A record's JSON cut into parts (base64 each), or null: it's small enough for its row, or too big to keep. */
export function partsOf(record: unknown): { parts: string[] } | 'inline' | 'too-big' {
  if (record === null || record === undefined) return 'inline';
  const bytes = new TextEncoder().encode(JSON.stringify(record));
  if (bytes.length <= INLINE_MOST) return 'inline';
  const of = Math.ceil(bytes.length / PART_BYTES);
  if (of > PARTS_MOST) return 'too-big';
  return { parts: Array.from({ length: of }, (_, i) => toBase64(bytes.subarray(i * PART_BYTES, (i + 1) * PART_BYTES))) };
}

/** A big record put together from its parts (each from the write its row names), or undefined: one's missing. */
export function fromParts(parts: ReadonlyMap<string, Pick<HeldPart, 'g' | 'd'>>, k: string, ref: PartRef): unknown {
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < ref.of; i++) {
    const part = parts.get(partKey(k, ref.s, i));
    const bytes = part && part.g === ref.g && part.d ? fromBase64(part.d) : null;
    if (!bytes) return undefined;
    chunks.push(bytes);
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(all)) as unknown;
  } catch {
    return undefined;
  }
}
const isRef = (x: unknown): x is PartRef => {
  const r = x as Partial<PartRef> | null;
  return typeof r === 'object' && r !== null && (r.s === 0 || r.s === 1) && Number.isSafeInteger(r.of) && r.of! >= 1 && r.of! <= PARTS_MOST && Number.isSafeInteger(r.g);
};

/** What the server has of the referee's: the referee keys this computer can open, the newest's number, the state, the play rows. */
export type Ledger = {
  keys: Map<number, Bytes>;
  re: number;
  state: Record<string, unknown> | undefined;
  /** The last whole write (the state's `played`). */
  played: number;
  rows: Map<string, HeldRow>;
  /** Big records' parts, by `<key>#<slot>/<part>`. */
  parts: Map<string, HeldPart>;
  /** The key copies' rows, by whose. */
  copies: Map<string, { rid: string; version: number; e: number }>;
  /** Who took the table last (the GM, or a Co-GM), and the term. */
  term: number;
  by: string | null;
  computer: string | null;
  /** Where the pull ended (the next read takes only what was written since: `since`). */
  cursor: unknown;
};

/** A play row's record as the last whole write left it (undefined: no record). */
export function committed(row: HeldRow, played: number): unknown {
  if (row.g <= played || row.np) return row.r;
  return row.p;
}

/** The campaign as the table's last whole write left it, by key (online ids). Rows from an unfinished write, listed. */
export function playState(ledger: Pick<Ledger, 'rows' | 'played'>): { records: Map<string, unknown>; repair: Set<string> } {
  const records = new Map<string, unknown>();
  const repair = new Set<string>();
  for (const [k, row] of ledger.rows) {
    if (row.g > ledger.played) repair.add(k);
    const r = committed(row, ledger.played);
    if (r !== undefined && r !== null) records.set(k, r);
  }
  return { records, repair };
}

/**
 * Reads the referee's records from the server: which computer runs the table, the key copies (this person's opened:
 * `gm` is the GM's public key, for a Co-GM; null, this is the GM), the state, and the play rows. Null: this computer
 * can open none of it (no referee key for it yet).
 */
export async function readLedger(server: TableServer, me: Account, space: string, gm: Bytes | null, since?: Ledger): Promise<Ledger | null> {
  // (Not the GM's nor a Co-GM's: nothing of the referee's is theirs to read.)
  let ref;
  try {
    ref = await server.referee(space);
  } catch (e) {
    if (e instanceof CloudError && e.why === 'denied') return null;
    throw e;
  }
  const raw: { id: string; version: number; sealed: Bytes }[] = [];
  let cursor: unknown = since?.cursor ?? null;
  for (let i = 0; i < 1000; i++) {
    const page = await server.pullRecords(space, cursor);
    for (const row of page.records) if (row.audience === REFEREE_AUDIENCE) raw.push(row);
    cursor = page.cursor;
    if (!page.records.length) break;
  }
  // (Read before: what's new on top of it.)
  const keys = new Map<number, Bytes>(since?.keys ?? []);
  const copies = new Map<string, { rid: string; version: number; e: number }>(since?.copies ?? []);
  for (const row of raw) {
    const copy = refereeKeyCopy(row.sealed);
    if (!copy) continue;
    copies.set(copy.u, { rid: row.id, version: row.version, e: copy.e });
    const key = await openRefereeKey(me, copy, space, gm);
    if (key) keys.set(copy.e, key);
  }
  if (!keys.size) return null;
  const re = Math.max(...keys.keys());
  const state = ref?.state ? ((await openRefereeState(keys, space, ref.state)) as Record<string, unknown> | undefined) : undefined;
  const played = state && Number.isSafeInteger(state.played) ? (state.played as number) : 0;
  const rows = new Map<string, HeldRow>(since?.rows ?? []);
  const parts = new Map<string, HeldPart>(since?.parts ?? []);
  const heads: { row: (typeof raw)[number]; said: Partial<PlayRow> }[] = [];
  for (const row of raw) {
    if (refereeKeyCopy(row.sealed)) continue;
    const said = (await openRefereeRow(keys, space, row.id, row.sealed)) as (Partial<PlayRow> & Partial<PartRow>) | undefined;
    if (!said) continue;
    // (A big record's part: kept by where it goes; two computers at once: the later write's.)
    if (typeof said.pt === 'string') {
      if ((said.s !== 0 && said.s !== 1) || !Number.isSafeInteger(said.i) || !Number.isSafeInteger(said.g) || typeof said.d !== 'string') continue;
      const key = partKey(said.pt, said.s, said.i!);
      const was = parts.get(key);
      if (was && was.rid !== row.id && was.g >= said.g!) continue;
      parts.set(key, { rid: row.id, version: row.version, g: said.g!, d: said.d });
      continue;
    }
    if (typeof said.k !== 'string' || !Number.isSafeInteger(said.g) || !('r' in said || isRef(said.b))) continue;
    heads.push({ row, said });
  }
  for (const { row, said } of heads) {
    const k = said.k!;
    const was = rows.get(k);
    // (Two rows of one record, made by two computers at once: the later write's; the same row again: as it is now.)
    if (was && was.rid !== row.id && was.g >= said.g!) continue;
    const b = isRef(said.b) ? said.b : undefined;
    const pb = isRef(said.pb) ? said.pb : undefined;
    const r = b ? (fromParts(parts, k, b) ?? null) : (said.r ?? null);
    // (What it was before: in the row, or the other slot's parts; or as this computer had it, from that same write.)
    const p = pb ? (fromParts(parts, k, pb) ?? (was && was.g === pb.g ? was.r : null)) : 'p' in said ? (said.p ?? null) : undefined;
    rows.set(k, { k, g: said.g!, r, ...(p !== undefined ? { p } : {}), ...(b ? { b } : {}), ...(pb ? { pb } : {}), ...(said.np ? { np: true as const } : {}), rid: row.id, version: row.version });
  }
  return { keys, re, state: state && typeof state === 'object' ? state : undefined, played, rows, parts, copies, term: ref?.term ?? 0, by: ref?.user ?? null, computer: ref?.computer ?? null, cursor };
}

/** The GM's public key as a card or a roster has it (base64), as bytes. */
export const publicOf = (b64: string): Bytes | null => fromBase64(b64);
