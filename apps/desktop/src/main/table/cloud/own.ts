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
 *
 * It works offline: what changed waits (the fingerprints say so) and goes when the cloud can be reached.
 *
 * Phase 6: a GM's campaign online goes the same way between the GM's own computers (`campaigns`: the world and every
 * record of it, its pictures and tracks as their own files), so whichever of them takes the table over has it as the
 * other left it. Ids in it are the GM's Monospace id in the account, each computer's own local account here.
 */
import { randomUUID } from 'node:crypto';
import type { TableChange } from '../../../shared/ipc';
import { openRecord, recordId, sealRecord, type Account, type SpaceKeys } from '../../../shared/cloud/seal';
import { bytesFit, mediaIn, mediaKind, type MediaKind } from '../../../shared/table/media';
import { OWN_FULL_NOTE } from '../../../shared/table/online';
import { renamed } from '../referee';
import type { VaultFile } from '../transport';
import { sha } from './files';
import type { Card } from './sealing';
import { fileKey, fileName, openFile, sealFile } from './sealing';
import { CloudError, type OwnPut, type TableServer } from './server';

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

/** JSON with every object's keys in order: the same record prints the same, however it was put together. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** What this computer keeps of the sync: where the last pull ended, what the account has of each record (its id there, its version, its fingerprint: null, deleted), and the files sent (by name here: their name there and hash). */
export type OwnState = { cursor: unknown; known: Record<string, { rid: string; version: number; print: string | null; w?: boolean }>; files: Record<string, { n: string; h: string }> };
export const freshOwn = (): OwnState => ({ cursor: null, known: {}, files: {} });

/** What one record of the account says, opened: its collection and id, the record (null: deleted forever, at `at`), and its files (by name: their name in the account, and hash); `w`: one of a campaign online the account runs (phase 6). */
type Envelope = { c: string; id: string; r: Rec | null; at: string; f: Record<string, { n: string; h: string }>; w?: boolean };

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
  /** Its own files (portraits, maps), beside its vault. Without them, files don't sync. */
  files?: OwnFiles;
  /** The tables online this account has joined here; one another of its computers joined (sat at here too); one it left. */
  tables?(): JoinedTable[];
  /** The campaigns online this account runs (phase 6): synced between its computers too. */
  campaigns?(): string[];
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

export class OwnSync {
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  /** Whether the last run reached the account; when it last did; files that were too many for the room left. */
  ok: boolean | null = null;
  last: number | null = null;
  full = false;
  /**
   * The account's own records are full (the server refused a write for it: 0038 push_own, 32 MB a person since 0045):
   * OWN_FULL_NOTE was said, once, and syncing is tried again only every OWN_FULL_RETRY until a run goes through.
   */
  recordsFull = false;
  private fullAt = 0;
  /** Files records here refer to that couldn't be had yet (fetched again next run). */
  missing = 0;
  /** Files that didn't fit in the account's room (not tried again until Ballad starts again). */
  private readonly noRoom = new Set<string>();

  constructor(
    private readonly deps: OwnDeps,
    public state: OwnState = freshOwn(),
  ) {}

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
    const wanted: Envelope[] = [];
    // 1. What changed in the account.
    for (let page = 0; page < 1000 && !this.closed; page++) {
      const { records, cursor } = await this.deps.server.pullOwn(this.state.cursor);
      const here = this.here(work);
      for (const row of records) {
        const env = await this.open(row.id, row.sealed);
        if (!env) continue;
        const key = `${env.c}/${env.id}`;
        const known = this.state.known[key];
        if (known && known.version >= row.version) continue;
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
          if (incoming) wanted.push(env);
          this.state.known[key] = { rid: row.id, version: row.version, print: incoming ? canon(incoming) : null, ...(env.w ? { w: true } : {}) };
        } else {
          // Ours wins: sent over the version that's there now.
          this.state.known[key] = { rid: row.id, version: row.version, print: incoming ? canon(incoming) : null, ...(env.w ? { w: true } : {}) };
        }
        here.set(key, { collection: env.c, id: env.id, record: theirs ? incoming : now ?? null });
      }
      this.state.cursor = cursor;
      if (!records.length) break;
    }
    if (taken.some((c) => c.collection !== TABLES)) this.deps.take(taken.filter((c) => c.collection !== TABLES));
    this.deps.keep(this.state);
    // 2. Their files: what the records taken show, fetched if this computer hasn't it.
    this.missing = 0;
    for (const env of wanted) await this.fetchFiles(env);
    // 3. What changed here.
    await this.push(work);
  }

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
  private async fetchFiles(env: Envelope) {
    const files = this.deps.files;
    if (!files) return;
    for (const [name, { n, h }] of Object.entries(env.f)) {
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

  /** A file of this computer's, in the account (once): its name there and hash, or null (not here, or no room). */
  private async sendFile(name: string): Promise<{ n: string; h: string } | null> {
    const known = this.state.files[name];
    if (known) return known;
    const kind = mediaKind(name);
    const bytes = kind && (await this.deps.files?.read(kind, name));
    if (!bytes) return null;
    const h = sha(bytes);
    const n = await fileName(this.deps.account, 'own', this.me, h);
    const answer = await this.deps.server.putOwnFile(n, await sealFile(await fileKey(this.deps.account, 'own', this.me, h), bytes, SPACE(this.me), n));
    if (answer === 'full') {
      this.full = true;
      this.noRoom.add(name);
      return null;
    }
    this.state.files[name] = { n, h };
    return { n, h };
  }

  /** Whether a record shows a file that hasn't gone to the account yet, and that this computer has now. */
  private async fileNowHere(r: Rec | null): Promise<boolean> {
    if (!r || !this.deps.files) return false;
    for (const name of mediaIn([r])) {
      const kind = mediaKind(name);
      if (kind && !this.state.files[name] && !this.noRoom.has(name) && (await this.deps.files.has(kind, name))) return true;
    }
    return false;
  }

  private async push(work: VaultFile) {
    const here = this.here(work);
    const out: { key: string; change: TableChange; base: number; print: string | null }[] = [];
    for (const [key, change] of here) {
      const print = canon(change.record);
      const known = this.state.known[key];
      // Unchanged, unless a file it shows wasn't here when it went, and is now: it goes again, with it.
      if (known?.print === print && !(await this.fileNowHere(change.record as Rec | null))) continue;
      out.push({ key, change, base: known?.version ?? 0, print });
    }
    for (const [key, known] of Object.entries(this.state.known)) {
      if (here.has(key) || known.print === null) continue;
      // (A campaign's, while this computer doesn't run it: kept as the account has it, never deleted from here.)
      if (known.w) continue;
      const [collection, ...rest] = key.split('/');
      const id = rest.join('/');
      // Still here, just not this player's own any more: it stops syncing (it's never deleted elsewhere for that).
      if (collection !== TABLES && ((work[collection!] ?? {}) as Record<string, unknown>)[id]) {
        delete this.state.known[key];
        continue;
      }
      out.push({ key, change: { collection: collection!, id, record: null }, base: known.version, print: null });
    }
    if (!out.length) return;
    this.full = false;
    const sealed: (OwnPut & { key: string; print: string | null })[] = [];
    for (const o of out) {
      const r = o.change.record as Rec | null;
      const f: Envelope['f'] = {};
      if (r && this.deps.files) for (const name of mediaIn([r])) if (mediaKind(name)) {
        const sent = await this.sendFile(name);
        if (sent) f[name] = sent;
      }
      const rid = this.state.known[o.key]?.rid ?? (await this.rid(o.key));
      const w = this.campaign.has(o.key) || (r === null && this.state.known[o.key]?.w === true);
      const env: Envelope = { c: o.change.collection, id: o.change.id, r: r && this.outward(o.change.collection, r, w), at: new Date(this.now()).toISOString(), f, ...(w ? { w: true } : {}) };
      const bytes = await sealRecord(new TextEncoder().encode(JSON.stringify(env)), this.keys(), this.place(rid));
      if (bytes.length > RECORD_MOST) continue;
      sealed.push({ id: rid, sealed: bytes, base: o.base, key: o.key, print: o.print });
    }
    for (let i = 0; i < sealed.length; i += PUSH_MOST) {
      const batch = sealed.slice(i, i + PUSH_MOST);
      const { written, refused } = await this.deps.server.pushOwn(batch.map(({ id, sealed: s, base }) => ({ id, sealed: s, base })));
      for (const b of batch) if (written[b.id] !== undefined) this.state.known[b.key] = { rid: b.id, version: written[b.id]!, print: b.print, ...(this.campaign.has(b.key) ? { w: true } : {}) };
      // Another computer wrote first: pulled, settled, and sent again.
      if (refused.length) this.again = true;
      this.deps.keep(this.state);
    }
  }
}
