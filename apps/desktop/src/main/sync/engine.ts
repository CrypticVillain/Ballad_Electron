/**
 * engine.ts — one project, the same on each of its computers (docs/writing-sync.md, phase 0). projects.ts runs one for
 * each project that syncs; the tests, on a cloud in memory (fakeServer.ts). No Electron in it.
 *
 *   pull    what changed in the project since the last time, opened and checked
 *   settle  each record against what's here and what both were made from (`known`: the record as it last synced).
 *           Changed on one side: that side's. On both: brought together (shared/sync/merge), paragraph by paragraph,
 *           card by card, field by field. Where both changed the same one the newer wins, and the one that lost is kept
 *           where you'd look (a scene's as a revision, a board's as a copy beside it) and in the journal. A change
 *           always beats a delete, and what a change sits in stays with it
 *   journal what's about to be replaced or deleted here, on the disk first (journal.ts)
 *   take    the window takes what was settled, each only if nothing changed there meanwhile and nobody's typing in it;
 *           the rest waits and is settled again. It answers once it's on the disk
 *   push    what changed here, sealed, over the version it was made from; refused if another computer wrote first
 *
 * What keeps a crash at any moment from losing a word is the order: the journal before the vault, the vault before
 * what's remembered of the sync (`keep`). Cut short anywhere, the next run finds the same changes still to take. What
 * was being sent is remembered before it's sent, so an answer that never came isn't taken for somebody else's change.
 *
 * Nothing is deleted because it's missing: only what Delete Forever took (the vault's `deleted`) or what moved to
 * another project here. Anything else missing is put back, and a record older than the one last synced is brought up
 * to date, never sent over the newer one. A vault put back from a backup shows by its mark (shared/sync/take): what
 * was written in it since goes on, but never silently over what it had been synced to, which is kept beside it.
 */
import { createHash, randomUUID } from 'node:crypto';
import { canon } from '../../shared/canon';
import { openRecord, recordId, sealRecord, latestEpoch, type SpaceKeys } from '../../shared/cloud/seal';
import { mergeRecord } from '../../shared/sync/merge';
import { stampAfter, type Deleted, type SyncChange, type SyncMark, type SyncTaken } from '../../shared/sync/take';
import { walkable } from '../../shared/table/check';
import { VAULT_VERSION } from '../../shared/vaultVersion';
import type { VaultFile } from '../table/transport';
import { printOf, undoChanges, type Changed, type LostSide, type MergedHere, type SyncJournal } from './journal';
import { ACCOUNT, homeOf, inward, keyOf, outward, parentsOf, PLACE, projectRecords, recordIn, splitKey, WRITING, type Rec } from './project';
import type { ProjectServer, SealedPut } from './server';

/** What a scene that lost is called in its revisions, and a board that lost beside the one that won. */
export const LOST_LABEL = 'Changed On Two Computers';
/** A book or part that had to be made again for a scene that was in it, and that nobody remembers. */
export const RECOVERED = 'Recovered';
export const copyName = (name: string, device: string) => `${name || 'Board'} (Changed On ${device})`;

/** A record as the project has it: its id there, its version, and the record itself, printed (null: deleted). What both sides of a later change were made from. `was`: a deleted book or part as it last was, should a scene turn up that's in it. */
type Known = { rid: string; version: number; print: string | null; was?: string };
/** One of the project's records, opened. `v`: the vault version of the Ballad that wrote it; `d`: that computer's name. */
type Envelope = { v: number; c: string; id: string; r: Rec | null; d: string };
/** What came for a record that couldn't be taken yet (somebody's typing there). */
type Waiting = { rid: string; version: number; env: Envelope };

/** What this computer remembers of a project's sync, kept beside the vault. */
export type SyncState = {
  cursor: unknown;
  known: Record<string, Known>;
  waiting: Record<string, Waiting>;
  /** What's being sent, by its print: an answer that got lost is known for ours when it comes back. */
  sending: Record<string, string>;
  /** The project's records that can't be opened here. */
  odd: string[];
  /** The vault was copied before this project's first sync. */
  copied: boolean;
  /** This computer's name for its marks, and how many it's made (shared/sync/take). */
  who: string;
  marks: number;
  /** The vault was put back from a backup, and not all of it is brought up to date yet. */
  restored: boolean;
};
export const freshSync = (): SyncState => ({ cursor: null, known: {}, waiting: {}, sending: {}, odd: [], copied: false, who: randomUUID().slice(0, 8), marks: 0, restored: false });

export type SyncDeps = {
  server: ProjectServer;
  /** The project (its world's id) and its keys. */
  project: string;
  keys: SpaceKeys;
  /** This computer's name, for whoever finds a copy it made; its local account, and the Monospace one. */
  device: string;
  local: string;
  me: string;
  /** The vault as it's on the disk now (what was waiting to be written, written first): a copy of its own. */
  vault(): Promise<VaultFile | null>;
  /** The window takes these, and the mark (stores/vault.ts takeSync): which it took, once they're on the disk. */
  take(changes: SyncChange[], mark?: SyncMark): Promise<SyncTaken>;
  /** A whole copy of the vault, before the project's first sync. */
  safetyCopy(): Promise<void>;
  journal: SyncJournal;
  /** Remembers the sync's state: on the disk when it answers. */
  keep(state: SyncState): Promise<void>;
  now?(): number;
};

export type SyncResult = {
  /** `update`: a newer Ballad wrote something in the project, so nothing was touched. */
  status: 'in step' | 'update';
  taken: number;
  sent: number;
  /** Came, but somebody's typing there (or changed it just then): next time. */
  waiting: number;
  /** Too big to send. */
  tooBig: string[];
};

const PUSH_MOST = 200;
/** A record bigger than this, sealed, isn't sent. (Anything over 32 KB goes as a file: cloud.ts.) */
const RECORD_MOST = 20 * 1024 * 1024;
/** How many of a scene's automatic revisions go when they've never gone: the newest. Ones you saved yourself always do. */
export const AUTO_MOST = 10;
const ROUNDS = 6;
/** How deep a record may nest: lists in lists in a scene (as lib/backup's). */
const DEEPEST = 120;

/** A record's `was`: of what holds the writing, once it's deleted. */
const lastOf = (key: string, before: Known | undefined, print: string | null) => {
  const was = print === null && WRITING.has(splitKey(key)[0]) && !key.startsWith('scenes/') ? (before?.print ?? before?.was) : undefined;
  return was ? { was } : {};
};

const text = (r: Rec | null, k: string) => (typeof r?.[k] === 'string' ? (r[k] as string) : '');
/** What of a record is somebody's writing, for whether losing it loses words. */
const writing = (c: string, r: Rec) => (c === 'boards' ? canon([r.cards, r.frames, r.lines]) : canon([r.content, r.text]));
/** …and whether it's in where two changes met: a card moved in two places isn't worth a second board. */
const WORDS: Record<string, RegExp> = { scenes: /^content/, boards: /^(name$|.*\.(text|label|ref))/ };
const meetInWords = (c: string, clashes: string[]) => clashes.some((at) => WORDS[c]?.test(at));
/** Who comes first when sending: what holds others. (Deletes go the other way.) */
const RANK = ['worlds', 'books', 'parts', 'research', 'entries', 'playScenes', 'shares', 'scenes'];
const rank = (c: string) => (RANK.includes(c) ? RANK.indexOf(c) : RANK.length);

export class ProjectSync {
  private running: Promise<SyncResult> | null = null;
  /** One thing at a time: a run, or an undo. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly deps: SyncDeps,
    public state: SyncState = freshSync(),
  ) {}

  private now = () => this.deps.now?.() ?? Date.now();
  private stamp = () => new Date(this.now()).toISOString();
  private space = () => `project:${this.deps.project}`;
  private rid = (key: string) => recordId(this.deps.keys, this.space(), key);
  private place = (rid: string) => ({ space: this.space(), id: rid, epoch: latestEpoch(this.deps.keys) });
  private out = (c: string, r: Rec) => outward(c, r, this.deps.local, this.deps.me);

  /** Brings this computer and the project in step: one run at a time (asked again meanwhile, the same one answers). */
  run(): Promise<SyncResult> {
    this.running ??= this.next(() => this.rounds()).finally(() => (this.running = null));
    return this.running;
  }

  private next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => {});
    return done;
  }

  private async rounds(): Promise<SyncResult> {
    const total: SyncResult = { status: 'in step', taken: 0, sent: 0, waiting: 0, tooBig: [] };
    for (let i = 0; i < ROUNDS; i++) {
      const r = await this.once();
      total.status = r.status;
      total.taken += r.taken;
      total.sent += r.sent;
      total.waiting = r.waiting;
      total.tooBig = r.tooBig;
      if (!r.again) break;
    }
    return total;
  }

  private async once(): Promise<SyncResult & { again: boolean }> {
    const nothing = { status: 'in step' as const, taken: 0, sent: 0, waiting: 0, tooBig: [], again: false };
    const vault = await this.deps.vault();
    if (!vault) return nothing;
    if (!this.state.copied) {
      await this.deps.safetyCopy();
      this.state = { ...this.state, copied: true };
      await this.deps.keep(this.state);
    }
    const pulled = await this.pull();
    // (A newer Ballad's record: this one could misread it, and write that over it. The whole project waits.)
    if (!pulled) return { ...nothing, status: 'update' };
    if (!this.state.restored && this.older(vault)) {
      this.state = { ...this.state, restored: true };
      await this.deps.keep(this.state);
    }
    const settled = this.settle(vault, pulled.rows);
    const sends = this.toSend(vault, new Set()).length > 0;
    const mark = pulled.rows.size || settled.changes.length || sends ? this.mark(vault) : undefined;
    const took = await this.take(vault, settled, mark);
    // Only now, with the vault on the disk, is any of it remembered as synced.
    const known = { ...this.state.known };
    const waiting: Record<string, Waiting> = {};
    // (What the window left is as it was there, not as it was settled: neither remembered nor sent until it's settled again.)
    const left = new Set(settled.changes.map((c) => keyOf(c.collection, c.id)).filter((key) => !took.has(key)));
    for (const [key, k] of settled.known) {
      if (left.has(key)) {
        const row = pulled.rows.get(key);
        if (row) waiting[key] = row;
      } else known[key] = k;
    }
    const sending = Object.fromEntries(Object.entries(this.state.sending).filter(([key]) => !pulled.rows.has(key) || waiting[key]));
    this.state = { ...this.state, cursor: pulled.cursor, odd: pulled.odd, known, waiting, sending, restored: this.state.restored && left.size > 0 };
    await this.deps.keep(this.state);
    const pushed = await this.push(vault, left);
    return { status: 'in step', taken: took.size, waiting: left.size, ...pushed };
  }

  /**
   * The next mark: in the vault before anything new is known of the project, so one without it is known for an older
   * one. Past the vault's own too: a sync cut short may have got as far as writing one there.
   */
  private mark(vault: VaultFile): SyncMark {
    const [who, n] = this.markOf(vault);
    this.state = { ...this.state, marks: Math.max(this.state.marks, who === this.state.who ? n : 0) + 1 };
    return { project: this.deps.project, mark: `${this.state.who}:${this.state.marks}` };
  }

  private markOf(vault: VaultFile): [who: string, n: number] {
    const [who = '', n] = String((vault.synced as Record<string, string> | undefined)?.[this.deps.project] ?? '').split(':');
    return [who, Number(n) || 0];
  }

  /** Whether the vault is from before what's remembered of its sync (or is another computer's). */
  private older(vault: VaultFile): boolean {
    const [who, n] = this.markOf(vault);
    return this.state.marks > 0 && (who !== this.state.who || n < this.state.marks);
  }

  // ── Pull ──────────────────────────────────────────────────────────────────

  /** What changed in the project since the last time, by key, and what was waiting. Null: some of it is a newer Ballad's. */
  private async pull(): Promise<{ rows: Map<string, Waiting>; cursor: unknown; odd: string[] } | null> {
    const rows = new Map(Object.entries(this.state.waiting));
    const odd = new Set(this.state.cursor === null ? [] : this.state.odd);
    let cursor = this.state.cursor;
    for (;;) {
      const page = await this.deps.server.pull(this.deps.project, cursor);
      cursor = page.cursor;
      if (!page.rows.length) break;
      for (const row of page.rows) {
        const env = await this.open(row.id, row.sealed);
        if (env === 'newer') return null;
        if (!env) {
          odd.add(row.id);
          continue;
        }
        odd.delete(row.id);
        rows.set(keyOf(env.c, env.id), { rid: row.id, version: row.version, env });
      }
    }
    for (const [key, row] of rows) if ((this.state.known[key]?.version ?? 0) >= row.version) rows.delete(key);
    return { rows, cursor, odd: [...odd] };
  }

  /** A sealed record, opened and checked (what comes in isn't trusted): what it says, or null. */
  private async open(rid: string, sealed: Uint8Array): Promise<Envelope | 'newer' | null> {
    const plain = await openRecord(sealed, this.deps.keys, this.place(rid));
    if (!plain) return null;
    try {
      const e = JSON.parse(new TextDecoder().decode(plain)) as Partial<Envelope>;
      if (typeof e.v !== 'number') return null;
      if (e.v > VAULT_VERSION) return 'newer';
      if (typeof e.c !== 'string' || PLACE[e.c] !== (this.deps.project === ACCOUNT ? 'account' : 'project') || typeof e.id !== 'string' || !e.id || e.id.length > 100) return null;
      if (e.r !== null && (!e.r || typeof e.r !== 'object' || Array.isArray(e.r) || e.r.id !== e.id || typeof e.r.updatedAt !== 'string' || !walkable(e.r, 0, DEEPEST))) return null;
      // (Its id is where it says it is, and it's of this project: a record can't be put in another's place.)
      if ((await this.rid(keyOf(e.c, e.id))) !== rid) return null;
      if (this.deps.project !== ACCOUNT && (e.c === 'worlds' ? e.id !== this.deps.project : typeof e.r?.worldId === 'string' && e.r.worldId && e.r.worldId !== this.deps.project)) return null;
      return { v: e.v, c: e.c, id: e.id, r: e.r ?? null, d: typeof e.d === 'string' ? e.d.slice(0, 60) : 'Another Computer' };
    } catch {
      return null;
    }
  }

  // ── Settle ────────────────────────────────────────────────────────────────

  /** What each record should be here, and what's then known of the project. Changes nothing but `work`, its own copy of the vault. */
  private settle(vault: VaultFile, rows: Map<string, Waiting>) {
    const work = structuredClone(vault);
    const changes = new Map<string, SyncChange>();
    const known = new Map<string, Known>();
    const lost: LostSide[] = [];
    const merged: MergedHere[] = [];
    /** Changed here since it last synced, or arrived now: what these sit in stays. */
    const fresh = new Set<string>();
    const deleted = (vault.deleted ?? {}) as Deleted;
    const { restored } = this.state;

    const put = (c: string, id: string, record: Rec | null, needs?: string) => {
      const key = keyOf(c, id);
      const before = changes.get(key)?.before ?? recordIn(vault, c, id);
      if (canon(before) === canon(record)) changes.delete(key);
      else changes.set(key, { collection: c, id, before, record, ...(needs ? { needs } : {}) });
      const records = ((work[c] ??= {}) as Record<string, unknown>);
      if (record) records[id] = record;
      else delete records[id];
    };
    const base = (key: string): Rec | null => {
      const print = this.state.known[key]?.print;
      return print ? (JSON.parse(print) as Rec) : null;
    };
    const here = (r: Rec, c: string) => canon(this.out(c, r));

    /** What lost is kept where you'd look for it: a scene's as a revision, a board's as a copy. Says where. (Named by what's in it: settled twice, it's kept once.) */
    const beside = (c: string, winner: Rec, loser: Rec, device: string, needs?: string) => {
      if ((c !== 'scenes' && c !== 'boards') || writing(c, winner) === writing(c, loser)) return null;
      const id = createHash('sha256').update(`${c}/${loser.id}/${printOf(loser)}`).digest('base64url').slice(0, 24);
      const into = c === 'scenes' ? 'revisions' : 'boards';
      if (recordIn(vault, into, id)) return keyOf(into, id);
      const at = this.stamp();
      put(into, id, c === 'scenes' ? this.revision(work, loser, id) : { ...loser, id, name: copyName(text(loser, 'name'), device), createdAt: at, updatedAt: at, deletedAt: null }, needs);
      return keyOf(into, id);
    };

    // 1. What came: each record against what's here.
    const going: string[] = [];
    const buried: string[] = [];
    for (const [key, row] of rows) {
      const { c, id, r, d } = row.env;
      const was = this.state.known[key];
      const now = recordIn(vault, c, id);
      const mine = now && here(now, c);
      const print = r && canon(r);
      known.set(key, { rid: row.rid, version: row.version, print, ...lastOf(key, was, print) });
      if (print && mine === print) continue;
      // Ours, come back (its answer was lost): what's here now was made from it (unless a backup was put back since).
      if (print && !restored && this.state.sending[key] === printOf(r)) continue;
      const changedHere = now !== null && mine !== (was?.print ?? null);
      if (!r) {
        // Deleted for good elsewhere. Not if it changed here (the change wins), nor if it's another project's now.
        if (!now) {
          // (Deleted in both places. If a scene here still sits in it, it comes back all the same.)
          if (was?.print) buried.push(key);
        } else if (changedHere) fresh.add(key);
        else if (homeOf(vault, c, now) === this.deps.project || homeOf(vault, c, now) === null) going.push(key);
        continue;
      }
      // Deleted for good here, and nothing's changed in it since: it stays so (and goes as deleted). Only for what was
      // synced here: a project deleted on this computer before its sync was turned on comes back whole.
      if (!now && deleted[key] && !restored && was?.print === print) {
        buried.push(key);
        continue;
      }
      fresh.add(key);
      const theirs = inward(c, r, now, this.deps.local, this.deps.me);
      if (!now || !changedHere) {
        put(c, id, theirs);
        continue;
      }
      // Changed in both places.
      const newer = text(r, 'updatedAt') >= text(now, 'updatedAt');
      if (c === 'days') {
        // (Words written that day, on both: added up. In a backup, what was there was counted already.)
        const words = (x: Rec | null) => (typeof x?.words === 'number' ? x.words : 0);
        const sum = restored ? Math.max(words(now), words(r)) : words(now) + words(r) - words(base(key));
        put(c, id, { ...theirs, words: Math.max(0, sum), updatedAt: stampAfter(now, stampAfter(r, this.stamp())) });
        continue;
      }
      const [winner, loser] = newer ? [theirs, now] : [now, theirs];
      // (A backup's wasn't made from what it was last synced as, so that says nothing of who changed what: then, as
      // where nothing's known that both were made from, the newer is taken whole. The project's own record, by field.)
      const from = restored ? null : base(key);
      if (from || c === 'worlds') {
        const { record, clashes } = mergeRecord(c, from ?? {}, this.out(c, now), r, newer ? 'theirs' : 'mine');
        const same = (x: Rec) => canon({ ...x, updatedAt: null }) === canon({ ...record, updatedAt: null });
        // (Different from either side: a change of its own, later than both.)
        record.updatedAt = same(r) ? r.updatedAt : same(this.out(c, now)) ? now.updatedAt : stampAfter(now, stampAfter(r, this.stamp()));
        const made = inward(c, record as Rec, now, this.deps.local, this.deps.me);
        put(c, id, made);
        let clash: MergedHere['clash'] = null;
        if (clashes.length) {
          lost.push({ collection: c, id, side: newer ? 'here' : 'cloud', record: loser });
          const kept = meetInWords(c, clashes) ? beside(c, made, loser, newer ? this.deps.device : d, changes.has(key) ? key : undefined) : null;
          clash = kept ? (c === 'scenes' ? 'revision' : 'copy') : 'undo';
          const change = changes.get(key) ?? (kept ? changes.get(kept) : undefined);
          if (change) change.clash = clash;
        }
        // (What only one side really changed, the other having been touched, isn't worth saying.)
        if (clash || (!same(r) && !same(this.out(c, now)))) merged.push({ collection: c, id, clash });
        continue;
      }
      lost.push({ collection: c, id, side: newer ? 'here' : 'cloud', record: loser });
      if (newer) put(c, id, theirs);
      beside(c, winner, loser, newer ? this.deps.device : d, newer ? key : undefined);
    }

    // 2. What was here when it last synced, and isn't as it was.
    for (const [key, k] of Object.entries(this.state.known)) {
      if (rows.has(key) || k.print === null) continue;
      const [c, id] = splitKey(key);
      const now = recordIn(vault, c, id);
      if (!now) {
        // (In a backup, what was deleted then may have been put back since.)
        if (deleted[key] && !restored) buried.push(key);
        // Missing, but never deleted: the vault was lost, or put back from before it was there.
        else put(c, id, inward(c, base(key)!, null, this.deps.local, this.deps.me));
        continue;
      }
      if (here(now, c) === k.print) continue;
      const from = base(key)!;
      if (text(now, 'updatedAt') < text(from, 'updatedAt')) {
        // Older than what it was last synced as: a backup was put back. What it was brought up from is in the journal.
        lost.push({ collection: c, id, side: 'here', record: now });
        put(c, id, inward(c, from, now, this.deps.local, this.deps.me));
      } else {
        fresh.add(key);
        if (!restored) continue;
        // Written in a backup that was put back, over something newer: that's kept beside it.
        const newerOne = inward(c, from, now, this.deps.local, this.deps.me);
        lost.push({ collection: c, id, side: 'cloud', record: newerOne });
        beside(c, now, newerOne, this.deps.device);
      }
    }
    for (const [key, r] of projectRecords(vault, this.deps.project)) if (!this.state.known[key] && !rows.has(key) && r) fresh.add(key);

    // 3. Deletes, here and elsewhere, but never of what something changed, or any writing not in the Trash, sits in.
    const gone = new Set([...going, ...buried]);
    for (let moved = true; moved; ) {
      moved = false;
      const needed = this.needed(work, gone, fresh);
      for (const key of gone) {
        if (!needed.has(key)) continue;
        gone.delete(key);
        moved = true;
        const [c, id] = splitKey(key);
        fresh.add(key);
        if (buried.includes(key)) {
          const back = inward(c, base(key)!, null, this.deps.local, this.deps.me);
          put(c, id, { ...back, deletedAt: null, updatedAt: stampAfter(back, this.stamp()) });
        }
      }
    }
    for (const key of going) if (gone.has(key)) put(...splitKey(key), null);

    // 4. A scene whose part or book is gone for good all the same (taken out of the Trash after it, or from a backup): that comes back, as it last was.
    for (const c of ['scenes', 'parts']) {
      for (const r of Object.values((work[c] ?? {}) as Record<string, Rec>)) {
        if (!r || r.deletedAt) continue;
        const missing = parentsOf(c, r).filter((p) => !recordIn(work, ...splitKey(p)));
        const ours = homeOf(work, c, r) === this.deps.project || missing.some((p) => this.state.known[p] ?? known.get(p));
        if (!ours) continue;
        // (The part's book first: it says whose the part is.)
        for (const p of missing.sort()) {
          const [pc, pid] = splitKey(p);
          const k = this.state.known[p] ?? known.get(p);
          const last = k?.print ?? k?.was;
          const at = this.stamp();
          const made: Rec = pc === 'books' ? { id: pid, createdAt: at, updatedAt: at, worldId: this.deps.project, title: RECOVERED, partNoun: 'Chapter', targetWords: 0, order: 999 } : { id: pid, createdAt: at, updatedAt: at, bookId: r.bookId, title: RECOVERED, order: 999 };
          const back = last ? inward(pc, JSON.parse(last) as Rec, null, this.deps.local, this.deps.me) : made;
          put(pc, pid, { ...back, deletedAt: null, updatedAt: last ? stampAfter(back, at) : at });
        }
      }
    }

    // 5. A scene written in here while its part went to the Trash elsewhere (which takes its scenes along): the part comes out with it.
    for (const r of Object.values((work.scenes ?? {}) as Record<string, Rec>)) {
      const part = r && !r.deletedAt && fresh.has(keyOf('scenes', r.id)) ? recordIn(work, 'parts', text(r, 'partId')) : null;
      if (part?.deletedAt && !r.sample && homeOf(work, 'scenes', r) === this.deps.project) put('parts', part.id, { ...part, deletedAt: null, updatedAt: stampAfter(part, this.stamp()) });
    }

    return { changes: [...changes.values()].filter((c) => !c.needs || changes.has(c.needs)), known, lost, merged };
  }

  /** What can't go: of `gone`, what a fresh record sits in, or any writing that isn't in the Trash. */
  private needed(work: VaultFile, gone: Set<string>, fresh: Set<string>): Set<string> {
    const out = new Set<string>();
    if (!gone.size) return out;
    const look = (c: string, r: Rec) => {
      for (const p of parentsOf(c, r)) if (gone.has(p)) out.add(p);
    };
    for (const key of fresh) {
      const [c, id] = splitKey(key);
      const r = gone.has(key) ? null : recordIn(work, c, id);
      if (r && !r.deletedAt) look(c, r);
    }
    for (const c of WRITING) for (const r of Object.values((work[c] ?? {}) as Record<string, Rec>)) if (r && !r.deletedAt && !gone.has(keyOf(c, r.id))) look(c, r);
    return out;
  }

  /** A scene as it was, kept as a revision of it. */
  private revision(vault: VaultFile, scene: Rec, id: string): Rec {
    const at = this.stamp();
    return { id, createdAt: at, updatedAt: at, deletedAt: null, worldId: homeOf(vault, 'scenes', scene) ?? this.deps.project, sceneId: scene.id, label: LOST_LABEL, automatic: false, title: text(scene, 'title'), content: Array.isArray(scene.content) ? scene.content : [], text: text(scene, 'text'), words: typeof scene.words === 'number' ? scene.words : 0 };
  }

  // ── Journal, then take ────────────────────────────────────────────────────

  /** What was settled, into the vault: written down first, then taken by the window. Which were (and `vault` is then as it is there). */
  private async take(vault: VaultFile, { changes, lost, merged = [] }: { changes: SyncChange[]; lost: LostSide[]; merged?: MergedHere[] }, mark?: SyncMark, undoes?: string): Promise<Set<string>> {
    if (!changes.length && !lost.length && !merged.length) {
      if (mark) await this.deps.take([], mark);
      return new Set();
    }
    const written: Changed[] = changes.map((c) => ({ collection: c.collection, id: c.id, before: c.before, after: c.record === null ? null : printOf(c.record) }));
    const entry = await this.deps.journal.write({ project: this.deps.project, changes: written, lost, ...(merged.length ? { merged } : {}), ...(undoes ? { undoes } : {}) });
    if (!changes.length && !mark) return new Set();
    const took = new Set((await this.deps.take(changes, mark)).taken);
    // (What was left isn't something this sync did: it'll be written down when it's taken.)
    if (took.size < changes.length) {
      const left = new Set(changes.map((c) => keyOf(c.collection, c.id)).filter((k) => !took.has(k)));
      const was = (x: { collection: string; id: string }) => !left.has(keyOf(x.collection, x.id));
      await this.deps.journal.correct({ ...entry, changes: written.filter(was), lost: lost.filter(was), ...(merged.length ? { merged: merged.filter(was) } : {}) });
    }
    for (const c of changes) {
      if (!took.has(keyOf(c.collection, c.id))) continue;
      const records = ((vault[c.collection] ??= {}) as Record<string, unknown>);
      if (c.record) records[c.id] = c.record;
      else delete records[c.id];
      if (c.record && vault.deleted) delete (vault.deleted as Deleted)[keyOf(c.collection, c.id)];
    }
    return took;
  }

  // ── Push ──────────────────────────────────────────────────────────────────

  /** What's different here from what's known of the project: in the order it's sent. */
  private toSend(vault: VaultFile, waiting: Set<string>): { key: string; r: Rec | null }[] {
    const deleted = (vault.deleted ?? {}) as Deleted;
    const mine = projectRecords(vault, this.deps.project);
    const puts: { key: string; r: Rec | null }[] = [];
    const old = this.oldRevisions(mine);
    for (const [key, r] of mine) {
      if (old.has(key) && !this.state.known[key]) continue;
      const [c] = splitKey(key);
      const record = this.out(c, r);
      if (!waiting.has(key) && canon(record) !== (this.state.known[key]?.print ?? null)) puts.push({ key, r: record });
    }
    const gone: typeof puts = [];
    for (const [key, k] of Object.entries(this.state.known)) {
      if (k.print === null || mine.has(key) || waiting.has(key)) continue;
      const [c, id] = splitKey(key);
      const now = recordIn(vault, c, id);
      // Deleted for good here; or in another project here now. Anything else (what it sits in isn't here) is left as it is.
      const home = now && homeOf(vault, c, now);
      if (now ? home && home !== this.deps.project && recordIn(vault, 'worlds', home) : deleted[key]) gone.push({ key, r: null });
    }
    // What holds others goes first, and is deleted last: a push cut short never leaves a scene without its book.
    puts.sort((a, b) => rank(splitKey(a.key)[0]) - rank(splitKey(b.key)[0]));
    gone.sort((a, b) => rank(splitKey(b.key)[0]) - rank(splitKey(a.key)[0]));
    return [...puts, ...gone];
  }

  /** The automatic revisions past each scene's newest few. */
  private oldRevisions(mine: Map<string, Rec>): Set<string> {
    const by = new Map<unknown, [key: string, at: string][]>();
    for (const [key, r] of mine) {
      if (!key.startsWith('revisions/') || r.automatic !== true || r.label) continue;
      const list = by.get(r.sceneId) ?? [];
      by.set(r.sceneId, list);
      list.push([key, text(r, 'createdAt')]);
    }
    return new Set([...by.values()].flatMap((list) => list.sort((a, b) => b[1].localeCompare(a[1])).slice(AUTO_MOST).map(([key]) => key)));
  }

  private async push(vault: VaultFile, waiting: Set<string>): Promise<{ sent: number; tooBig: string[]; again: boolean }> {
    const tooBig: string[] = [];
    let sent = 0;
    let again = false;
    const all = this.toSend(vault, waiting);
    for (let i = 0; i < all.length; i += PUSH_MOST) {
      const batch: (SealedPut & { key: string; r: Rec | null })[] = [];
      for (const { key, r } of all.slice(i, i + PUSH_MOST)) {
        const [c, id] = splitKey(key);
        const env: Envelope = { v: VAULT_VERSION, c, id, r, d: this.deps.device };
        const rid = this.state.known[key]?.rid ?? (await this.rid(key));
        const sealed = await sealRecord(new TextEncoder().encode(JSON.stringify(env)), this.deps.keys, this.place(rid));
        if (sealed.length > RECORD_MOST) tooBig.push(key);
        else batch.push({ id: rid, sealed, base: this.state.known[key]?.version ?? 0, key, r });
      }
      if (!batch.length) continue;
      this.state = { ...this.state, sending: { ...this.state.sending, ...Object.fromEntries(batch.filter((b) => b.r).map((b) => [b.key, printOf(b.r)])) } };
      await this.deps.keep(this.state);
      const { written, refused } = await this.deps.server.push(this.deps.project, batch.map(({ id, sealed, base }) => ({ id, sealed, base })));
      const known = { ...this.state.known };
      const sending = { ...this.state.sending };
      for (const b of batch) {
        delete sending[b.key];
        if (written[b.id] === undefined) continue;
        const print = b.r && canon(b.r);
        known[b.key] = { rid: b.id, version: written[b.id]!, print, ...lastOf(b.key, known[b.key], print) };
        sent++;
      }
      // (Another computer wrote first: pulled, settled, and sent again.)
      if (refused.length) again = true;
      this.state = { ...this.state, known, sending };
      await this.deps.keep(this.state);
    }
    return { sent, tooBig, again };
  }

  // ── Undo ──────────────────────────────────────────────────────────────────

  /**
   * Undo Last Sync: what the last sync to replace or delete something here did, put back as a change made now. What
   * was changed since is left alone (`since`). Null: there's nothing to undo.
   */
  undoLast(): Promise<{ back: number; since: number } | null> {
    return this.next(() => this.undo());
  }

  private async undo(): Promise<{ back: number; since: number } | null> {
    const entry = await this.deps.journal.lastToUndo(this.deps.project);
    const vault = entry && (await this.deps.vault());
    if (!entry || !vault) return null;
    const { changes, since } = undoChanges(entry, vault, this.stamp());
    const took = await this.take(vault, { changes, lost: [] }, undefined, entry.id);
    await this.deps.journal.markUndone(entry.id);
    return { back: took.size, since: since.length + changes.length - took.size };
  }
}
