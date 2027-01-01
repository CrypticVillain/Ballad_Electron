/**
 * own.ts — a player's own things, the same on each of their computers
 * (docs/shared-table.md, phase 5): their characters (sheets, with their
 * portraits), each character's journal (its book, parts, entries, revisions
 * and comments), and their characters' own maps and creatures; and the tables
 * online they've joined, so their other computers sit at them too. Synced
 * through their Monospace account, sealed with their account key (which only
 * their computers have), as Nocturne syncs bookmarks and Libretto a library.
 * No Electron in it (main/table/online.ts runs it), so the tests run it on a
 * cloud in memory (fakeServer.ts).
 *
 * Only what's theirs (`owned`): a character that's one of theirs (`mine`) and
 * not a campaign of this account's own (a GM's party is the GM's), and what
 * belongs to one of those characters. Never a campaign's records, never what a
 * GM's computer published (that's kept apart, guest.ts): what a GM changes on
 * their character (damage, a condition, Level Up) reaches it only as their own
 * character's sheet, mirrored into their vault (referee.ts mirrorTargets).
 *
 *   pull   what changed in the account since the last time (a cursor), opened and checked, taken in record by record:
 *          what wasn't changed here since it last synced is simply taken; what was changed in both places, the newer
 *          wins (by its updatedAt; the same time: the account's), and a journal's page changed on both keeps the one
 *          that lost as a revision of it, so no words are lost
 *   push   what changed here since the account last had it (a fingerprint of each record), sealed and written over
 *          the version it was made from: another computer that wrote first makes it refused, pulled, and sent again
 *          once it's settled. A record deleted forever here goes as a record saying so (deletes are seen, never
 *          inferred from something missing); one in the Trash is a record like any other
 *   files  a portrait, a character's map or a creature's picture goes once, sealed with a key worked out from the
 *          account key and a hash of its bytes (named by a keyed hash: the server learns nothing), and comes to the
 *          other computers as the record that shows it does; checked (its hash, and that its bytes are what its name
 *          says) before it's kept
 *   upkeep as Ballad starts, every hour, and once something with a file is deleted for good: a file whose record was
 *          deleted goes to the account's cloud trash, with a sealed note of what it was (ownTrash.ts); one replaced by
 *          another goes at once; one that's missing there and is here goes again. Only while everything in the
 *          account can be read, so nothing's taken for unused because this Ballad is older than what shows it
 *   restore a file asked back (here or on the website), by the next look: its record is put back, then the file. One with
 *          nowhere to go (its campaign isn't here) waits, and a copy of it can be saved
 *
 * It works offline: what changed waits (the fingerprints say so) and goes when the cloud can be reached.
 *
 * Phase 6: a GM's campaign online goes the same way between the GM's own computers (`campaigns`: the world and every
 * record of it, its pictures and tracks as their own files), so whichever of them takes the table over has it as the
 * other left it. Ids in it are the GM's Monospace id in the account, each computer's own local account here.
 */
import { randomUUID } from 'node:crypto';
import { canon } from '../../../shared/canon';
import type { TableChange } from '../../../shared/ipc';
import { fromBase64, openRecord, recordId, sealRecord, type Account, type SpaceKeys } from '../../../shared/cloud/seal';
import { bytesFit, mediaIn, mediaKind, type MediaKind } from '../../../shared/table/media';
import { OWN_FULL_NOTE } from '../../../shared/table/online';
import { renamed } from '../referee';
import type { VaultFile } from '../transport';
import { sha } from './files';
import type { Card } from './sealing';
import { fileKey, fileName, openFile, sealFile } from './sealing';
import { openNote, sealNote, type Lost } from './ownTrash';
import { openProjectFile, type Library } from '../../sync/projectFiles';
import { CloudError, type OwnPut, type TableServer } from './server';
import type { ToRestore, Trashed } from '../../cloud/storage';

/** What syncs of a player's vault, by collection. */
export const OWN_COLLECTIONS = ['pcs', 'books', 'parts', 'scenes', 'revisions', 'comments', 'maps', 'monsters'] as const;
/** The tables online a player has joined (a collection of the account's alone: never one of the vault's). */
export const TABLES = 'tables';

/** A table online one of this player's computers joined: enough for another of theirs to sit at it too. */
export type JoinedTable = { id: string; invite: string; card: Card; updatedAt: string };

type Rec = Record<string, unknown> & { id?: string; mine?: boolean; sample?: boolean; worldId?: string | null; characterId?: string | null; bookId?: string; sceneId?: string; updatedAt?: string; deletedAt?: string | null };

const list = (vault: VaultFile, collection: string): Rec[] => Object.values((vault[collection] ?? {}) as Record<string, Rec>).filter((r): r is Rec => Boolean(r) && typeof r === 'object' && typeof r.id === 'string');

/**
 * A player's own records in a vault, by `<collection>/<id>`: their characters (one of theirs, `mine`, and not in a
 * campaign of this account's own: a GM's party copies are the GM's; not the first run's starter character), each one's journal (books kept by it, their
 * parts and pages, the pages' revisions and comments), and their characters' own maps and creatures.
 */
export function owned(vault: VaultFile | null): Map<string, TableChange> {
  const out = new Map<string, TableChange>();
  if (!vault) return out;
  const add = (collection: string, r: Rec) => out.set(`${collection}/${r.id}`, { collection, id: r.id!, record: r });
  const worlds = (vault.worlds ?? {}) as Record<string, unknown>;
  // (Not the starter character a first run makes: every computer has its own, and syncing them would make two of each.)
  const pcs = list(vault, 'pcs').filter((p) => p.mine === true && p.sample !== true && !(typeof p.worldId === 'string' && worlds[p.worldId]));
  const characters = new Set(pcs.map((p) => p.id!));
  pcs.forEach((p) => add('pcs', p));
  const books = list(vault, 'books').filter((b) => typeof b.characterId === 'string' && characters.has(b.characterId));
  const bookIds = new Set(books.map((b) => b.id!));
  books.forEach((b) => add('books', b));
  list(vault, 'parts').filter((p) => bookIds.has(String(p.bookId))).forEach((p) => add('parts', p));
  const scenes = list(vault, 'scenes').filter((s) => bookIds.has(String(s.bookId)));
  const sceneIds = new Set(scenes.map((s) => s.id!));
  scenes.forEach((s) => add('scenes', s));
  for (const c of ['revisions', 'comments']) list(vault, c).filter((r) => sceneIds.has(String(r.sceneId))).forEach((r) => add(c, r));
  for (const c of ['maps', 'monsters']) list(vault, c).filter((r) => typeof r.characterId === 'string' && characters.has(r.characterId)).forEach((r) => add(c, r));
  return out;
}

export { canon };

/** Files by their name here: their name in the account, and their bytes' hash. */
type Shown = Record<string, { n: string; h: string }>;
/**
 * One record as the account has it: its id there, its version, its fingerprint (the record's JSON; null: deleted), the
 * files it shows (`f`; not known yet: written before Ballad kept them), whether it's a campaign's (`w`). `left`: it
 * isn't this player's own any more, so it stays in the account as it is. `gone`: a campaign's record this computer had
 * and hasn't now, and since when.
 */
type Known = { rid: string; version: number; print: string | null; w?: boolean; f?: Shown; left?: boolean; here?: boolean; gone?: number };
/**
 * What this computer keeps of the sync: where the last pull ended, what the account has of each record, the files sent,
 * the files whose record was deleted for good and those replaced (by their name in the account), and the account's
 * records this Ballad can't read.
 */
export type OwnState = { cursor: unknown; known: Record<string, Known>; files: Shown; lost?: Record<string, Lost>; replaced?: Record<string, number>; odd?: string[] };
export const freshOwn = (): OwnState => ({ cursor: null, known: {}, files: {} });

/** What one record of the account says, opened: its collection and id, the record (null: deleted forever, at `at`), and its files (by name: their name in the account, and hash); `w`: one of a campaign online the account runs (phase 6). */
type Envelope = { c: string; id: string; r: Rec | null; at: string; f: Shown; w?: boolean };

/** A collection's name, as a campaign's records may be in (phase 6: whatever the vault keeps them in). */
const COLLECTION = /^[a-z][A-Za-z]{1,39}$/;

/**
 * A campaign this account runs online, record by record (phase 6: between the GM's computers): its world, and every
 * record that says it's of it (by `worldId`).
 */
export function campaignRecords(vault: VaultFile | null, worldIds: string[]): Map<string, TableChange> {
  const out = new Map<string, TableChange>();
  if (!vault || !worldIds.length) return out;
  const worlds = new Set(worldIds);
  for (const [collection, records] of Object.entries(vault)) {
    if (!COLLECTION.test(collection) || !records || typeof records !== 'object') continue;
    for (const r of Object.values(records as Record<string, Rec>)) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue;
      if (collection === 'worlds' ? worlds.has(r.id) : typeof r.worldId === 'string' && worlds.has(r.worldId)) out.set(`${collection}/${r.id}`, { collection, id: r.id, record: r });
    }
  }
  return out;
}

/** Where a player's own files are on this computer (their vault's folders). */
export type OwnFiles = { read(kind: MediaKind, name: string): Promise<Uint8Array | null>; has(kind: MediaKind, name: string): Promise<boolean>; write(kind: MediaKind, name: string, bytes: Uint8Array): Promise<void> };

export type OwnDeps = {
  server: TableServer;
  account: Account;
  /** The local account linked to the Monospace account (its vault is the one synced). */
  local: string;
  /** Its vault as it is now (what's waiting to be written, written first). */
  vault(): Promise<VaultFile | null>;
  /** Records into it (its main window saves them): what came from the account. */
  take(changes: TableChange[]): void;
  /** Records put back into it (a file restored from the cloud trash), as if made here: a campaign's too. */
  putBack?(changes: TableChange[]): void;
  /** A synced project's file asked back: whether it has somewhere to go here (its record is, or was put, back: main/sync/projects.ts). */
  project?(t: ToRestore, x: Lost): Promise<boolean>;
  /** One of the Library's files, for a project's that was one. */
  library?: Library;
  /** This computer, as the server tells two of a player's apart when both could restore the same file. */
  device?: string;
  /** Its own files (portraits, maps), beside its vault. Without them, files don't sync. */
  files?: OwnFiles;
  /** The tables online this account has joined here; one another of its computers joined (sat at here too); one it left. */
  tables?(): JoinedTable[];
  /** The campaigns online this account runs (phase 6): synced between its computers too. */
  campaigns?(): string[];
  /** This account's campaigns that are online, whichever of its computers runs them. */
  online?(): string[];
  joinTable?(t: JoinedTable): void;
  leaveTable?(space: string): void;
  keep(state: OwnState): void;
  /** Something the page shows changed (synced, or not). */
  told?(): void;
  /** Something to say to whoever sits at this computer (no room left in the account). */
  note?(text: string): void;
  now?(): number;
};

const SPACE = (user: string) => `own:${user}`;
/** What a revision kept from a page changed on two computers at once says (the words that lost: the other's are the page now). */
export const CONFLICT_LABEL = 'Changed On Two Computers';
const PUSH_MOST = 200;
/** A record bigger than this (sealed) isn't sent: 0038 own_records' cap. */
const RECORD_MOST = 2 * 1024 * 1024 - 1024;
/** How often a sync is tried again while the account's records are full (not every minute: nothing changes until something's deleted). */
export const OWN_FULL_RETRY = 5 * 60_000;
/** How often the account's files are looked over. */
const UPKEEP_EVERY = 3_600_000;
/** A file nobody's record shows, and nobody knows what it was, is left alone this long (seconds): its record may be on its way from another computer. */
const STRAY_FILE = 7 * 86_400;
/** A campaign's record that's missing here is taken for deleted after this long (a table just taken over comes in pieces). */
const GONE_AFTER = 10 * 60_000;
/** What's known of a deleted file is kept as long as the trash could hold it. */
const LOST_KEPT = 31 * 86_400_000;
/** A file that didn't go (not for want of room) is tried again after this long. */
const SEND_AGAIN = 10 * 60_000;

export class OwnSync {
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  /** Whether the last run reached the account; when it last did; files that were too many for the room left. */
  ok: boolean | null = null;
  last: number | null = null;
  /**
   * The account's own records are full (the server refused a write for it: 0038 push_own, 32 MB a person since 0045):
   * OWN_FULL_NOTE was said, once, and syncing is tried again only every OWN_FULL_RETRY until a run goes through.
   */
  recordsFull = false;
  private fullAt = 0;
  /** Files records here refer to that couldn't be had yet (fetched again next run). */
  missing = 0;
  /** Files that didn't fit in the account's storage, and their sizes: tried again once there's room. */
  private readonly noRoom = new Map<string, number>();
  /** Files that didn't go for another reason, and when. */
  private readonly unsent = new Map<string, number>();
  /** The account's files (asked at most once a run). */
  private there: Map<string, { size: number; age: number }> | null = null;
  private upkeepAt = 0;
  /** Files asked back that there's nowhere here to put (by their id in the trash). */
  readonly nowhere = new Set<string>();

  constructor(
    private readonly deps: OwnDeps,
    public state: OwnState = freshOwn(),
  ) {}

  /** How many files here didn't fit in the account's storage. */
  get left(): number {
    return this.noRoom.size;
  }

  private get me() {
    return this.deps.account.userId;
  }
  private now = () => this.deps.now?.() ?? Date.now();
  private keys = (): SpaceKeys => new Map([[1, this.deps.account.accountKey]]);
  private rid = (key: string) => recordId(this.keys(), SPACE(this.me), key);
  private place = (rid: string) => ({ space: SPACE(this.me), id: rid, epoch: 1 });

  /** Synced a moment from now (something changed here). */
  soon(delay = 1500): void {
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run().catch(() => {});
    }, delay);
    this.timer.unref?.();
  }

  /**
   * Pulls, then pushes (one run at a time; asked again meanwhile, once more after). While the account's records are
   * full, only every OWN_FULL_RETRY, unless `force` (Try Again).
   */
  run(force = false): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.recordsFull && !force && !this.running && this.now() - this.fullAt < OWN_FULL_RETRY) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        for (let i = 0; i < 5; i++) {
          this.again = false;
          await this.once();
          if (!this.again || this.closed) break;
        }
        this.ok = true;
        this.last = this.now();
        this.recordsFull = false;
      } catch (e) {
        this.ok = false;
        if (e instanceof Error && /account is full/i.test(e.message)) {
          // (No room left for this account's own records: said once, and tried again less often, until something's deleted.)
          this.fullAt = this.now();
          if (!this.recordsFull) {
            this.recordsFull = true;
            this.deps.note?.(OWN_FULL_NOTE);
          }
        } else if (!(e instanceof CloudError)) console.error('Syncing your characters failed:', e);
      } finally {
        this.running = null;
        this.deps.told?.();
      }
    })();
    return this.running;
  }

  /** There may be room again (the trash was emptied): what didn't fit goes now. */
  roomAgain(): void {
    this.noRoom.clear();
    this.soon(0);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** This computer's records, the tables it's joined, and the campaigns online it runs, by key. */
  private here(vault: VaultFile | null): Map<string, TableChange> {
    const out = owned(vault);
    for (const t of this.deps.tables?.() ?? []) out.set(`${TABLES}/${t.id}`, { collection: TABLES, id: t.id, record: t });
    for (const [k, c] of campaignRecords(vault, this.deps.campaigns?.() ?? [])) if (!out.has(k)) out.set(k, c);
    this.campaign = new Set([...campaignRecords(vault, this.deps.campaigns?.() ?? []).keys()].filter((k) => !owned(vault).has(k)));
    return out;
  }
  /** Which records here are a campaign's (phase 6), as here() last saw. */
  private campaign = new Set<string>();

  private async once(): Promise<void> {
    const vault = await this.deps.vault();
    if (!vault || this.closed) return;
    const work = JSON.parse(JSON.stringify(vault)) as VaultFile;
    const taken: TableChange[] = [];
    const put = (c: TableChange) => {
      if (c.collection !== TABLES) {
        const records = ((work[c.collection] ??= {}) as Record<string, unknown>);
        if (c.record) records[c.id] = c.record;
        else delete records[c.id];
      }
      taken.push(c);
    };
    const wanted: Shown[] = [];
    this.there = null;
    // (Kept by a Ballad from before it knew what files each record shows: everything's read once more.)
    const old = Object.values(this.state.known).filter((k) => k.print !== null && !k.f);
    if (old.length) this.state.cursor = null;
    const odd = new Set(this.state.cursor === null ? [] : this.state.odd);
    // 1. What changed in the account.
    for (let page = 0; page < 1000 && !this.closed; page++) {
      const { records, cursor } = await this.deps.server.pullOwn(this.state.cursor);
      const here = this.here(work);
      for (const row of records) {
        const env = await this.open(row.id, row.sealed);
        if (!env) {
          odd.add(row.id);
          continue;
        }
        odd.delete(row.id);
        const key = `${env.c}/${env.id}`;
        const known = this.state.known[key];
        if (known && known.version >= row.version) {
          known.f ??= env.f;
          continue;
        }
        // Deleted for good on another computer: its files too (whichever of them gets there first).
        if (!env.r && known) this.lose(key, known);
        const incoming = env.r ? this.inward(env.c, env.r, env.w === true) : null;
        const now = here.get(key)?.record as Rec | undefined;
        const nowPrint = now ? canon(now) : null;
        const changedHere = known ? nowPrint !== known.print : now !== undefined;
        const same = nowPrint === (incoming ? canon(incoming) : null);
        let theirs = !changedHere || same;
        if (!theirs) {
          // Changed in both places: the newer wins (the same time: the account's). A deletion here loses to a change there.
          const remoteAt = incoming ? String(incoming.updatedAt ?? '') : env.at;
          const localAt = now ? String(now.updatedAt ?? '') : '';
          theirs = remoteAt >= localAt;
          const loser = theirs ? now : incoming;
          if (env.c === 'scenes' && loser && (theirs ? incoming : now) && String(loser.text ?? '') !== String((theirs ? incoming : now)!.text ?? '')) {
            put(this.revision(work, loser));
          }
        }
        if (theirs) {
          if (env.c === TABLES) {
            if (incoming) this.deps.joinTable?.(incoming as unknown as JoinedTable);
            else if (now) this.deps.leaveTable?.(env.id);
          } else if (incoming || now) put({ collection: env.c, id: env.id, record: incoming });
          if (incoming) wanted.push(env.f);
        }
        // (Ours wins: sent over the version that's there now.)
        this.state.known[key] = { rid: row.id, version: row.version, print: incoming ? canon(incoming) : null, f: env.f, ...(env.w ? { w: true } : {}) };
        here.set(key, { collection: env.c, id: env.id, record: theirs ? incoming : now ?? null });
      }
      this.state.cursor = cursor;
      this.state.odd = [...odd];
      if (!records.length) break;
    }
    for (const k of old) k.f ??= {};
    if (taken.some((c) => c.collection !== TABLES)) this.deps.take(taken.filter((c) => c.collection !== TABLES));
    this.deps.keep(this.state);
    // 2. Their files: what the records taken show, fetched if this computer hasn't it.
    this.missing = 0;
    for (const f of wanted) await this.fetchFiles(f);
    // 3. Files asked back out of the trash (their records go with what changed here).
    if (this.deps.files) await this.soft(() => this.restore(work));
    // 4. What changed here.
    await this.push(work);
    // 5. The account's files, looked over.
    if (!this.again && this.deps.files && this.now() - this.upkeepAt >= UPKEEP_EVERY) await this.soft(() => this.upkeep(work));
  }

  /** Something about the files that didn't go: the records don't wait for it (the cloud out of reach is another thing). */
  private async soft(work: () => Promise<void>) {
    try {
      await work();
    } catch (e) {
      if (!(e instanceof CloudError) || e.why === 'offline' || e.why === 'signed-out') throw e;
      if (this.said !== e.message) console.error('Looking after your files in the cloud failed:', e.message);
      this.said = e.message;
    }
  }
  private said = '';

  /** A record as this computer has it: a character played by this account is this local account's (online, the Monospace account's); a campaign's, every id of the account's this local account's. */
  private inward(c: string, r: Rec, campaign = false): Rec {
    if (campaign) return renamed(r, this.me, this.deps.local);
    if (c !== 'pcs') return r;
    return { ...r, mine: true, ...(r.ownerAccountId === this.me ? { ownerAccountId: this.deps.local } : {}) };
  }
  private outward(c: string, r: Rec, campaign = false): Rec {
    if (campaign) return renamed(r, this.deps.local, this.me);
    if (c !== 'pcs' || r.ownerAccountId !== this.deps.local) return r;
    return { ...r, ownerAccountId: this.me };
  }

  /** A journal's page as it was, kept as a revision of it (the one that lost when it changed on two computers). */
  private revision(work: VaultFile, scene: Rec, label = CONFLICT_LABEL): TableChange {
    const at = new Date(this.now()).toISOString();
    const book = ((work.books ?? {}) as Record<string, Rec>)[String(scene.bookId)];
    const id = randomUUID();
    return {
      collection: 'revisions',
      id,
      record: { id, createdAt: at, updatedAt: at, deletedAt: null, worldId: typeof book?.worldId === 'string' ? book.worldId : '', sceneId: scene.id, label, automatic: false, title: scene.title ?? '', content: Array.isArray(scene.content) ? scene.content : [], text: scene.text ?? '', words: typeof scene.words === 'number' ? scene.words : 0 },
    };
  }

  /** A record of the account's, opened with the account key and checked: what it says, or null. */
  private async open(rid: string, sealed: Uint8Array): Promise<Envelope | null> {
    const plain = await openRecord(sealed, this.keys(), this.place(rid));
    if (!plain) return null;
    try {
      const e = JSON.parse(new TextDecoder().decode(plain)) as Partial<Envelope>;
      const okC = e.c === TABLES || (OWN_COLLECTIONS as readonly string[]).includes(String(e.c)) || (e.w === true && COLLECTION.test(String(e.c)));
      if (!okC || typeof e.id !== 'string' || !e.id || e.id.length > 100 || typeof e.at !== 'string') return null;
      if (e.r !== null && (!e.r || typeof e.r !== 'object' || Array.isArray(e.r) || e.r.id !== e.id)) return null;
      // (Its id is where it says it is: a record can't be put in another's place.)
      if ((await this.rid(`${e.c}/${e.id}`)) !== rid) return null;
      const f = e.f && typeof e.f === 'object' ? Object.fromEntries(Object.entries(e.f).filter(([k, v]) => mediaKind(k) && v && typeof v.n === 'string' && /^[0-9a-f]{32}$/.test(v.n) && typeof v.h === 'string' && /^[\w-]{43}$/.test(v.h))) : {};
      return { c: e.c!, id: e.id, r: e.r ?? null, at: e.at, f, ...(e.w === true ? { w: true } : {}) };
    } catch {
      return null;
    }
  }

  /** A record's files this computer hasn't: fetched, opened, checked, kept. */
  private async fetchFiles(shown: Shown) {
    const files = this.deps.files;
    if (!files) return;
    for (const [name, { n, h }] of Object.entries(shown)) {
      const kind = mediaKind(name)!;
      if (await files.has(kind, name)) {
        this.state.files[name] = { n, h };
        continue;
      }
      const sealed = await this.deps.server.getOwnFile(n).catch(() => null);
      const bytes = sealed && (await openFile(await fileKey(this.deps.account, 'own', this.me, h), sealed, SPACE(this.me), n));
      if (!bytes || sha(bytes) !== h || !bytesFit(name, bytes)) {
        this.missing++;
        continue;
      }
      await files.write(kind, name, bytes);
      this.state.files[name] = { n, h };
    }
  }

  /** The account's files now, by name (asked once a run). */
  private async listed() {
    this.there ??= new Map((await this.deps.server.ownFiles()).map((f) => [f.name, { size: f.size, age: f.age }]));
    return this.there;
  }

  /**
   * A file of this computer's, in the account (once): its name there and hash, or null: it isn't here, there's no
   * room, or it couldn't go now (the records don't wait for it).
   */
  private async sendFile(name: string): Promise<{ n: string; h: string } | null> {
    const known = this.state.files[name];
    if (known && (await this.listed()).has(known.n)) return known;
    const kind = mediaKind(name);
    const bytes = kind && (await this.deps.files?.read(kind, name));
    if (!bytes) return known ?? null;
    const h = sha(bytes);
    const n = await fileName(this.deps.account, 'own', this.me, h);
    const sealed = await sealFile(await fileKey(this.deps.account, 'own', this.me, h), bytes, SPACE(this.me), n);
    let answer: 'ok' | 'exists' | 'full';
    try {
      answer = await this.deps.server.putOwnFile(n, sealed);
    } catch (e) {
      if (!(e instanceof CloudError) || e.why === 'offline' || e.why === 'signed-out') throw e;
      console.error('A file couldn’t go to your Monospace account:', e.message);
      this.unsent.set(name, this.now());
      return null;
    }
    if (answer === 'full') {
      this.noRoom.set(name, sealed.length);
      delete this.state.files[name];
      return null;
    }
    this.there?.set(n, { size: sealed.length, age: 0 });
    this.unsent.delete(name);
    delete this.state.replaced?.[n];
    this.state.files[name] = { n, h };
    return { n, h };
  }

  /** Whether a record shows a file that hadn't gone to the account, and that has now. */
  private async fileGoes(r: Rec | null): Promise<boolean> {
    if (!r || !this.deps.files) return false;
    let went = false;
    for (const name of mediaIn([r])) {
      const kind = mediaKind(name);
      if (!kind || this.state.files[name] || this.noRoom.has(name) || this.now() - (this.unsent.get(name) ?? -Infinity) < SEND_AGAIN) continue;
      if ((await this.deps.files.has(kind, name)) && (await this.sendFile(name))) went = true;
    }
    return went;
  }

  /** A record was deleted for good: what's known of the files it showed, for the trash's note. */
  private lose(key: string, known: Known) {
    if (known.print === null || known.left) return;
    const slash = key.indexOf('/');
    const c = key.slice(0, slash);
    const r = JSON.parse(known.print) as Rec;
    for (const [file, { n, h }] of Object.entries(known.f ?? {})) {
      const name = [r.name, r.title].find((x): x is string => typeof x === 'string' && x !== '') ?? '';
      (this.state.lost ??= {})[n] = { file, h, c, id: key.slice(slash + 1), name, r: JSON.stringify(this.outward(c, r, known.w === true)), at: this.now(), ...(known.w ? { w: true } : {}) };
      this.upkeepAt = 0;
    }
  }

  /**
   * The account's files, looked over: what a deleted record showed goes to the trash (with a note), what was replaced
   * goes for good, and so does one nobody knows after a week; what should be there and isn't goes again from here; what's
   * there and should be here comes.
   */
  private async upkeep(work: VaultFile) {
    this.upkeepAt = this.now();
    const files = this.deps.files!;
    this.there = null;
    const there = await this.listed();
    const running = new Set(this.deps.campaigns?.() ?? []);
    const has = (c: string, id: string) => Boolean((work[c] as Record<string, unknown> | undefined)?.[id]);
    const online = this.deps.online?.() ?? [];
    const using = new Set<string>();
    const here: { key: string; f: Shown; mine: boolean }[] = [];
    for (const [key, k] of Object.entries(this.state.known)) {
      if (k.print === null || !k.f) continue;
      const slash = key.indexOf('/');
      const [c, id] = [key.slice(0, slash), key.slice(slash + 1)];
      const present = c === TABLES || has(c, id);
      if (k.w && present) {
        k.here = true;
        delete k.gone;
      } else if (k.w && k.here && Object.keys(k.f).length) {
        // A campaign's record is never deleted from the account: that it's gone is known by its being gone from here,
        // where it was: with the whole campaign, or from it (while it's online, only the computer that runs it says).
        const world = c === 'worlds' ? id : String((JSON.parse(k.print) as Rec).worldId ?? '');
        if (running.has(world) || !has('worlds', world) || !online.includes(world)) {
          k.gone ??= this.now();
          if (this.now() - k.gone >= GONE_AFTER) {
            if (Object.values(k.f).some(({ n }) => there.has(n) && !this.state.lost?.[n])) this.lose(key, k);
            continue;
          }
        } else delete k.gone;
      }
      for (const { n } of Object.values(k.f)) using.add(n);
      if (present) here.push({ key, f: k.f, mine: !k.w || this.campaign.has(key) });
    }
    // Something there this Ballad can't read may show any of them: nothing goes.
    if (!this.state.odd?.length) {
      const trash: { name: string; note: Awaited<ReturnType<typeof sealNote>> }[] = [];
      const gone: string[] = [];
      for (const [n, { age }] of there) {
        if (using.has(n)) continue;
        const lost = this.state.lost?.[n];
        if (lost) trash.push({ name: n, note: await sealNote(this.deps.account, lost) });
        else if (this.state.replaced?.[n] || age >= STRAY_FILE) gone.push(n);
      }
      if (trash.length) await this.deps.server.trashOwnFiles(trash);
      if (gone.length) await this.deps.server.deleteOwnFiles(gone);
      const out = new Set([...trash.map((t) => t.name), ...gone]);
      for (const n of out) there.delete(n);
      for (const [name, { n }] of Object.entries(this.state.files)) if (out.has(n)) delete this.state.files[name];
      this.state.replaced = Object.fromEntries(Object.entries(this.state.replaced ?? {}).filter(([n]) => there.has(n) && !using.has(n)));
      this.state.lost = Object.fromEntries(Object.entries(this.state.lost ?? {}).filter(([n, x]) => !using.has(n) && this.now() - x.at < LOST_KEPT));
    }
    // (Room again for what didn't fit?)
    if (this.noRoom.size) {
      const { used, plan } = await this.deps.server.storage();
      let room = plan.bytes - used;
      for (const [name, size] of this.noRoom) {
        if (size > room) continue;
        room -= size;
        this.noRoom.delete(name);
        this.again = true;
      }
    }
    for (const { f, mine } of here) {
      const come: Shown = {};
      for (const [name, x] of Object.entries(f)) {
        const kind = mediaKind(name);
        if (!kind) continue;
        const local = await files.has(kind, name);
        if (there.has(x.n)) {
          if (!local) come[name] = x;
        } else if (local && mine && !this.noRoom.has(name)) await this.sendFile(name);
      }
      if (Object.keys(come).length) await this.fetchFiles(come);
    }
    this.deps.keep(this.state);
  }

  /** What each of Ballad's files in the trash was: its record's collection and name, by the file's id. */
  async names(trash: Trashed[]): Promise<Map<string, { collection: string; name: string }>> {
    const out = new Map<string, { collection: string; name: string }>();
    for (const t of trash) {
      const x = t.app === 'ballad' ? await openNote(this.deps.account, t.note) : null;
      if (x) out.set(t.id, { collection: x.c, name: x.name });
    }
    return out;
  }

  /** One of Ballad's files in the trash, opened, to save a copy of: a name for it, and its bytes. Null: it isn't there, or it isn't what it was. */
  async copyOf(t: Trashed): Promise<{ name: string; bytes: Uint8Array } | null> {
    const x = await openNote(this.deps.account, t.note);
    if (!x) return null;
    const sealed = await this.deps.server.trashedFile(t.id);
    let bytes: Uint8Array | null;
    if (x.k) bytes = sealed && this.deps.library ? await openProjectFile(fromBase64(x.k)!, sealed, x.h, x.file, this.deps.library) : null;
    else {
      const n = await fileName(this.deps.account, 'own', this.me, x.h);
      bytes = sealed && (await openFile(await fileKey(this.deps.account, 'own', this.me, x.h), sealed, SPACE(this.me), n));
      if (bytes && sha(bytes) !== x.h) bytes = null;
    }
    if (!bytes || !bytesFit(x.file, bytes)) return null;
    return { name: `${x.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').trim().slice(0, 100) || 'From The Trash'}${x.file.slice(x.file.lastIndexOf('.'))}`, bytes };
  }

  /** Puts back the files asked for: each one's record, if it isn't here, then the file. */
  private async restore(work: VaultFile) {
    const device = this.deps.device ?? 'ballad';
    const asked = await this.deps.server.takeRestores(device);
    this.nowhere.clear();
    if (!asked.length) return;
    const left = new Set(asked.map((t) => t.id));
    const list: { t: ToRestore; n: string; x: Lost }[] = [];
    const first = (c: string) => ['worlds', 'pcs', 'books', 'parts', 'scenes'].indexOf(c) + 1 || 9;
    const ofProjects: { t: ToRestore; x: Lost }[] = [];
    for (const t of asked) {
      const n = t.name.slice(t.name.lastIndexOf('/') + 1);
      const x = await openNote(this.deps.account, t.note);
      if (t.name.startsWith('project/')) {
        if (x?.k && x.h === n) ofProjects.push({ t, x });
        continue;
      }
      if (x?.k) continue;
      // (The note is this file's: its name is made from the hash the note gives.)
      if (!x || n !== (await fileName(this.deps.account, 'own', this.me, x.h))) continue;
      // (A record too long for its note: this computer may still have it.)
      list.push({ t, n, x: x.r ? x : { ...x, r: this.state.lost?.[n]?.r ?? '' } });
    }
    for (const { t, x } of ofProjects.sort((a, b) => first(a.x.c) - first(b.x.c))) {
      if (!(await this.deps.project?.(t, x))) continue;
      left.delete(t.id);
      await this.deps.server.ownFileRestored(t.id);
    }
    // (What others are in, first.)
    list.sort((a, b) => first(a.x.c) - first(b.x.c));
    const has = (c: string, id: unknown) => typeof id === 'string' && Boolean((work[c] as Record<string, unknown> | undefined)?.[id]);
    const running = new Set(this.deps.campaigns?.() ?? []);
    for (const { t, n, x } of list) {
      const now = (work[x.c] as Record<string, Rec> | undefined)?.[x.id];
      if (now ? !mediaIn([now]).has(x.file) : !this.putBack(work, x, has, running)) continue;
      left.delete(t.id);
      const answer = await this.deps.server.ownFileRestored(t.id);
      const f = { [x.file]: { n, h: x.h } };
      this.there = null;
      delete this.state.lost?.[n];
      if (answer === 'kept') await this.fetchFiles(f);
      else delete this.state.files[x.file];
    }
    for (const id of left) this.nowhere.add(id);
    if (left.size) await this.deps.server.leaveRestores([...left], device);
    this.deps.keep(this.state);
  }

  /** A deleted record back into the vault, if there's somewhere for it: its character, its journal, its campaign (run from here, if it's online). */
  private putBack(work: VaultFile, x: Lost, has: (c: string, id: unknown) => boolean, running: Set<string>): boolean {
    if (!x.r || !this.deps.putBack) return false;
    let r: Rec;
    try {
      r = JSON.parse(x.r) as Rec;
    } catch {
      return false;
    }
    if (!r || typeof r !== 'object' || r.id !== x.id) return false;
    const online = this.deps.online?.() ?? [];
    if (x.w && x.c !== 'worlds' && (!has('worlds', r.worldId) || (online.includes(String(r.worldId)) && !running.has(String(r.worldId))))) return false;
    if (r.characterId && !has('pcs', r.characterId)) return false;
    if (r.bookId && !has('books', r.bookId)) return false;
    if (r.sceneId && !has('scenes', r.sceneId)) return false;
    const record = { ...this.inward(x.c, r, x.w === true), deletedAt: null, updatedAt: new Date(this.now()).toISOString() };
    ((work[x.c] ??= {}) as Record<string, unknown>)[x.id] = record;
    this.deps.putBack([{ collection: x.c, id: x.id, record }]);
    return true;
  }

  private async push(work: VaultFile) {
    const here = this.here(work);
    const out: { key: string; change: TableChange; base: number; print: string | null }[] = [];
    for (const [key, change] of here) {
      const print = canon(change.record);
      const known = this.state.known[key];
      // Unchanged, unless a file it shows couldn't go when it did, and has now: it goes again, with it.
      if (known?.print === print && !(await this.fileGoes(change.record as Rec | null))) continue;
      out.push({ key, change, base: known?.version ?? 0, print });
    }
    for (const [key, known] of Object.entries(this.state.known)) {
      if (here.has(key) || known.print === null || known.left) continue;
      // (A campaign's, while this computer doesn't run it: kept as the account has it, never deleted from here.)
      if (known.w) continue;
      const [collection, ...rest] = key.split('/');
      const id = rest.join('/');
      // Still here, just not this player's own any more: it stops syncing (it's never deleted elsewhere for that).
      if (collection !== TABLES && ((work[collection!] ?? {}) as Record<string, unknown>)[id]) {
        known.left = true;
        continue;
      }
      out.push({ key, change: { collection: collection!, id, record: null }, base: known.version, print: null });
    }
    if (!out.length) return;
    const sealed: (OwnPut & { key: string; print: string | null; f: Shown })[] = [];
    for (const o of out) {
      const r = o.change.record as Rec | null;
      const f: Envelope['f'] = {};
      if (r && this.deps.files) for (const name of mediaIn([r])) if (mediaKind(name)) {
        // (One that isn't here is still in the account, as whoever sent it said.)
        const sent = this.noRoom.has(name) ? null : ((await this.sendFile(name)) ?? this.state.known[o.key]?.f?.[name]);
        if (sent) f[name] = sent;
      }
      const rid = this.state.known[o.key]?.rid ?? (await this.rid(o.key));
      const w = this.campaign.has(o.key) || (r === null && this.state.known[o.key]?.w === true);
      const env: Envelope = { c: o.change.collection, id: o.change.id, r: r && this.outward(o.change.collection, r, w), at: new Date(this.now()).toISOString(), f, ...(w ? { w: true } : {}) };
      const bytes = await sealRecord(new TextEncoder().encode(JSON.stringify(env)), this.keys(), this.place(rid));
      if (bytes.length > RECORD_MOST) continue;
      sealed.push({ id: rid, sealed: bytes, base: o.base, key: o.key, print: o.print, f });
    }
    for (let i = 0; i < sealed.length; i += PUSH_MOST) {
      const batch = sealed.slice(i, i + PUSH_MOST);
      const { written, refused } = await this.deps.server.pushOwn(batch.map(({ id, sealed: s, base }) => ({ id, sealed: s, base })));
      for (const b of batch) {
        if (written[b.id] === undefined) continue;
        const was = this.state.known[b.key];
        if (was && b.print === null) this.lose(b.key, was);
        // (A picture changed for another: the one before goes for good.)
        else if (was) for (const [name, { n }] of Object.entries(was.f ?? {})) if (!b.f[name]) {
          (this.state.replaced ??= {})[n] = this.now();
          this.upkeepAt = 0;
        }
        this.state.known[b.key] = { rid: b.id, version: written[b.id]!, print: b.print, f: b.f, ...(this.campaign.has(b.key) ? { w: true, here: true } : {}) };
      }
      // Another computer wrote first: pulled, settled, and sent again.
      if (refused.length) this.again = true;
      this.deps.keep(this.state);
    }
  }
}
