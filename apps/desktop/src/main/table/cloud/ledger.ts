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
 *   key copies   the referee key, once for each who may run the table (sealing.ts sealRefereeKey)
 *
 * No Electron in it; host.ts uses it, and main/table/online.ts to find a table it may run.
 */
import { fromBase64, type Account, type Bytes } from '../../../shared/cloud/seal';
import { openRefereeKey, openRefereeRow, openRefereeState, refereeKeyCopy } from './sealing';
import { CloudError, REFEREE_AUDIENCE, type TableServer } from './server';

/** One play row as it's sealed. */
export type PlayRow = { k: string; g: number; r: unknown; p?: unknown; /** Too big to keep what it was before: `r` counts either way. */ np?: true };
/** A play row as the referee holds it: where it is on the server, and what it says. */
export type HeldRow = PlayRow & { rid: string; version: number };

/** What the server has of the referee's: the referee keys this computer can open, the newest's number, the state, the play rows. */
export type Ledger = {
  keys: Map<number, Bytes>;
  re: number;
  state: Record<string, unknown> | undefined;
  /** The last whole write (the state's `played`). */
  played: number;
  rows: Map<string, HeldRow>;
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
  for (const row of raw) {
    if (refereeKeyCopy(row.sealed)) continue;
    const said = (await openRefereeRow(keys, space, row.id, row.sealed)) as Partial<PlayRow> | undefined;
    if (!said || typeof said.k !== 'string' || !Number.isSafeInteger(said.g) || !('r' in said)) continue;
    const was = rows.get(said.k);
    // (Two rows of one record, made by two computers at once: the later write's; the same row again: as it is now.)
    if (was && was.rid !== row.id && was.g >= said.g!) continue;
    rows.set(said.k, { k: said.k, g: said.g!, r: said.r ?? null, ...('p' in said ? { p: said.p ?? null } : {}), ...(said.np ? { np: true as const } : {}), rid: row.id, version: row.version });
  }
  return { keys, re, state: state && typeof state === 'object' ? state : undefined, played, rows, copies, term: ref?.term ?? 0, by: ref?.user ?? null, computer: ref?.computer ?? null, cursor };
}

/** The GM's public key as a card or a roster has it (base64), as bytes. */
export const publicOf = (b64: string): Bytes | null => fromBase64(b64);
