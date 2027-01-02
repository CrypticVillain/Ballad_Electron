/**
 * projects.ts — your projects, the same on each of your computers (docs/writing-sync.md, phase 1): which ones sync here,
 * and a round of them a moment after something changes, and every minute. Each project has an engine (engine.ts) for its
 * records and a ProjectFiles for its pictures and audio. No Electron in it (main/table/online.ts runs it), so the tests
 * run it on a cloud in memory.
 *
 * A project is turned on by you, on one computer; your others find it in the account and bring it in. Turned off on a
 * computer, it stays there as it is, and in the cloud, and on the others. Taken out of the cloud, every computer keeps
 * its copy. Deleted forever, it goes from the others too, as anything in it does (and a change on one of them wins).
 *
 * Each has a key of its own, made here and kept in the cloud sealed with the account key, so sharing one later is letting
 * somebody have its key. Its card (its name and section, and which world it is) is sealed with it, so a computer can list
 * it before it has it. Your spells, items, pictures, music and word counts aren't any project's: they're one more
 * (ACCOUNT), turned on with the first.
 *
 * What's kept of it is beside the vault, in `sync/`: projects.json (which ones), and for each what it last synced as (a
 * second copy of its records, as the vault is, unsealed) and its files' notes.
 */
import { createHash } from 'node:crypto';
import { newSpaceKey, openRecord, recordId, sealRecord, type Account, type Bytes, type SpaceKeys } from '../../shared/cloud/seal';
import { type ProjectHere, type SyncDetail, type SyncHere, type SyncState as Shown } from '../../shared/sync/status';
import { stampAfter, type SyncChange, type SyncMark, type SyncTaken } from '../../shared/sync/take';
import type { TableChange } from '../../shared/ipc';
import { mediaIn } from '../../shared/table/media';
import { CloudError } from '../cloud/failure';
import type { Lost } from '../table/cloud/ownTrash';
import type { VaultFile } from '../table/transport';
import { freshSync, ProjectSync, type SyncResult, type SyncState } from './engine';
import type { SyncJournal } from './journal';
import { ACCOUNT, inward, parentsOf, projectRecords, recordIn, splitKey, type Rec } from './project';
import { fileIdOf, ProjectFiles, type FileNotes, type Library, type MediaFiles } from './projectFiles';
import { isFull, type ProjectCloud, type ProjectRow, type ProjectServer } from './server';

/** What's kept of one project here. `id`: which project in the cloud (null: not there). `card`: the card last seen or sent, as JSON. */
type Entry = { id: string | null; on: boolean; media: boolean; at: number | null; card: string | null; ended?: boolean };
type Kept = { user: string; all: boolean; projects: Record<string, Entry> };
type KeptSync = { id: string; state: SyncState };
type KeptNotes = { id: string; notes: FileNotes };
type Card = { id: string; name: string; section: string };

/** A small file store beside the vault: JSON by name. */
export type Shelf = { read(name: string): Promise<unknown>; write(name: string, value: unknown): Promise<void>; remove(name: string): Promise<void> };

export type ProjectsDeps = {
  server: ProjectCloud;
  account: Account;
  local: string;
  device: string;
  /** The vault as it's on the disk now, a copy of its own; null: the window isn't up yet, or it's a newer Ballad's. */
  vault(): Promise<VaultFile | null>;
  /** Changes when the vault's file does, however it was written. */
  stamp(): Promise<string>;
  take(changes: SyncChange[], mark?: SyncMark): Promise<SyncTaken>;
  /** Records put back into the vault from the cloud trash, as if made here. */
  putBack(changes: TableChange[]): void;
  safetyCopy(): Promise<void>;
  journal: SyncJournal;
  shelf: Shelf;
  files: MediaFiles;
  library: Library;
  /** A campaign online from here: its records are the table's. */
  atTable(project: string): boolean;
  told(): void;
  now?(): number;
  /** How long after a change, and how long between two rounds that changes start (ms). */
  pace?: { soon: number; between: number };
};

const PACE = { soon: 1500, between: 10_000 };
const FULL_RETRY = 5 * 60_000;
const PRUNE_EVERY = 3_600_000;
/** A project is compared whole this often, whatever its records' dates say; and one copy of the vault before syncing does for this long. */
const WHOLE_EVERY = 3_600_000;
const text = (v: unknown) => (typeof v === 'string' ? v : '');
/** What's in a project, by its records' dates: whether anything in it changed, without comparing it all. */
function printOfProject(vault: VaultFile, project: string): string {
  const hash = createHash('sha256');
  for (const [key, r] of projectRecords(vault, project)) hash.update(`${key} ${text(r.updatedAt)}\n`);
  return hash.digest('base64url');
}
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;

/** One project at work: its engine and files, made once its keys are open. */
type Work = {
  cloud: string;
  keys: SpaceKeys;
  epoch: number;
  engine: ProjectSync;
  files: ProjectFiles;
  /** Versions this computer wrote, which needn't be pulled back. */
  wrote: Set<number>;
  reached(): number;
  /** The vault's file, and what was in this project, when all of it was last in step; and when that was settled. */
  stamp: string | null;
  print: string | null;
  at: number;
  result: SyncResult | null;
};

export class Projects {
  private kept: Kept | null = null;
  private readonly work = new Map<string, Work>();
  private readonly states = new Map<string, Shown>();
  private readonly failedAt = new Map<string, number>();
  private cards = new Map<string, { row: ProjectRow; keys: SpaceKeys; card: Card }>();
  /** One thing at a time: a round, a switch turned, an undo. */
  private last: Promise<unknown> = Promise.resolve();
  private round: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private roundAt = -Infinity;
  private prunedAt = -Infinity;
  private closed = false;
  private offline = false;
  private copiedAt = -Infinity;
  private said = '';

  constructor(private readonly deps: ProjectsDeps) {}

  private now = () => this.deps.now?.() ?? Date.now();
  private me = () => this.deps.account.userId;
  private accountKeys = (): SpaceKeys => new Map([[1, this.deps.account.accountKey]]);
  private nameOf = (project: string) => recordId(this.accountKeys(), 'ballad-projects', project);

  // ── When ──────────────────────────────────────────────────────────────────

  /** A round a moment from now: something changed here. (While somebody's typing, one every few seconds, not one a word.) */
  soon(delay?: number): void {
    if (this.closed) return;
    const pace = this.deps.pace ?? PACE;
    const wait = delay ?? Math.max(pace.soon, this.roundAt + pace.between - Date.now());
    if (this.timer && delay === undefined) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, wait);
    this.timer.unref?.();
  }

  /** A round of every project that has something to sync (asked again meanwhile: once more after). */
  run(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.round) {
      this.again = true;
      return this.round;
    }
    this.round = this.next(async () => {
      for (let i = 0; i < 3; i++) {
        this.again = false;
        this.roundAt = Date.now();
        await this.once();
        if (!this.again || this.closed) break;
      }
    })
      .catch((e: unknown) => {
        if (!(e instanceof CloudError)) console.error('Syncing your projects failed:', e);
      })
      .finally(() => {
        this.round = null;
        this.tell();
      });
    return this.round;
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => {});
    return done;
  }

  /** The page is told when what it shows has changed. */
  private tell() {
    const now = JSON.stringify([...this.states, this.offline, Object.entries(this.kept?.projects ?? {}).map(([k, e]) => [k, e.on, e.media, e.card, e.at && Math.floor(e.at / 60_000), this.work.get(k)?.files.left, this.work.get(k)?.files.coming])]);
    if (now === this.said) return;
    this.said = now;
    this.deps.told();
  }
  private show(project: string, state: Shown) {
    this.states.set(project, state);
    this.tell();
  }

  // ── What's kept ───────────────────────────────────────────────────────────

  private async load(): Promise<Kept> {
    if (!this.kept) {
      const k = (await this.deps.shelf.read('projects')) as Partial<Kept> | null;
      // (Another Monospace account's: this one starts with none.)
      this.kept = k && k.user === this.me() && k.projects && typeof k.projects === 'object' ? { user: k.user, all: k.all === true, projects: k.projects } : { user: this.me(), all: false, projects: {} };
    }
    return this.kept;
  }
  private save = () => this.deps.shelf.write('projects', this.kept);

  /** What a project last synced as is forgotten: its next round settles everything afresh. */
  private async forget(project: string) {
    const name = await this.nameOf(project);
    this.work.delete(project);
    this.states.delete(project);
    this.failedAt.delete(project);
    await this.deps.shelf.remove(name);
    await this.deps.shelf.remove(`${name}-files`);
  }

  // ── The account's projects ────────────────────────────────────────────────

  private space = (name: string) => `ballad-project:${name}`;

  /** A project's keys and card, opened: null, they weren't made with this account's key. */
  private async open(row: ProjectRow): Promise<{ keys: SpaceKeys; card: Card } | null> {
    const keys = new Map<number, Bytes>();
    for (const k of row.keys) {
      const key = await openRecord(k.sealed, this.accountKeys(), { space: this.space(row.name), id: `key/${k.epoch}`, epoch: 1 });
      if (key?.length === 32) keys.set(k.epoch, key);
    }
    if (!keys.has(1) || !keys.has(row.epoch)) return null;
    // (Deleted for good, it has no card: known only to a computer that had it.)
    const plain = row.card && (await openRecord(row.card, keys, { space: this.space(row.name), id: 'card', epoch: 1 }));
    try {
      const c = plain ? (JSON.parse(new TextDecoder().decode(plain)) as Partial<Card>) : {};
      let id = isId(c.id) ? c.id : null;
      if (!id) for (const known of Object.keys(this.kept!.projects)) if ((await this.nameOf(known)) === row.name) id = known;
      // (It's the world it says it is: its name there is made from its id.)
      if (!id || (await this.nameOf(id)) !== row.name) return null;
      return { keys, card: { id, name: text(c.name).slice(0, 300), section: text(c.section).slice(0, 20) } };
    } catch {
      return null;
    }
  }
  private sealCard = (name: string, keys: SpaceKeys, card: Card) => sealRecord(new TextEncoder().encode(JSON.stringify(card)), keys, { space: this.space(name), id: 'card', epoch: 1 });

  /** What the account has now, and what's kept here brought in line with it. */
  private async list(): Promise<void> {
    const kept = await this.load();
    const rows = await this.deps.server.projects();
    const cards: typeof this.cards = new Map();
    for (const row of rows) {
      const o = await this.open(row);
      if (o) cards.set(o.card.id, { row, ...o });
    }
    this.cards = cards;
    const before = JSON.stringify(kept);
    for (const [id, { row, card }] of cards) {
      const e = kept.projects[id];
      if (!e) {
        // (Turned on on another computer: here too. One that's over already has nothing to bring.)
        if (!row.ended) kept.projects[id] = { id: row.id, on: true, media: true, at: null, card: JSON.stringify(card) };
      } else if (e.id !== row.id) {
        await this.forget(id);
        kept.projects[id] = { ...e, id: row.id, at: null, card: null };
      } else if (row.card) e.card = JSON.stringify(card);
    }
    for (const [id, e] of Object.entries(kept.projects)) {
      if (!e.id || cards.has(id) || rows.some((r) => r.id === e.id)) continue;
      // Out of the cloud: this computer keeps its copy. (Put there again on another, it syncs here again.)
      await this.forget(id);
      kept.projects[id] = { ...e, id: null, at: null };
    }
    if (JSON.stringify(kept) !== before) await this.save();
  }

  /** This computer's card for a project it has. */
  private cardOf(vault: VaultFile, project: string): Card | null {
    if (project === ACCOUNT) return { id: ACCOUNT, name: '', section: ACCOUNT };
    const w = recordIn(vault, 'worlds', project);
    return w && { id: project, name: text(w.name).slice(0, 300), section: text(w.section).slice(0, 20) };
  }

  // ── A round ───────────────────────────────────────────────────────────────

  private async once(): Promise<void> {
    try {
      await this.list();
      this.offline = false;
    } catch (e) {
      this.offline = true;
      if (!(e instanceof CloudError)) throw e;
      if (e.why !== 'offline' && e.why !== 'signed-out') console.error('Your projects couldn’t be listed:', e.message);
      return;
    }
    const kept = this.kept!;
    const stamp = await this.deps.stamp();
    // (Read once for them all, if it changed.)
    let read: Promise<VaultFile | null> | null = null;
    const vault = () => (read ??= this.deps.vault());
    if (kept.all) await this.turnOnAll();
    for (const [project, e] of Object.entries(kept.projects)) {
      if (this.closed) return;
      if (!e.on || !e.id) this.states.delete(project);
      else if (this.deps.atTable(project)) this.show(project, 'table');
      else await this.sync(project, e, stamp, vault).catch((err: unknown) => this.failed(project, err));
    }
    if (this.now() - this.prunedAt > PRUNE_EVERY) {
      this.prunedAt = this.now();
      await this.deps.journal.prune();
    }
  }

  private failed(project: string, e: unknown) {
    this.failedAt.set(project, this.now());
    const w = this.work.get(project);
    if (w) [w.stamp, w.print] = [null, null];
    if (e instanceof CloudError && (e.why === 'offline' || e.why === 'signed-out')) {
      this.offline = true;
      return;
    }
    if (isFull(e)) return this.show(project, 'full');
    // (Its keys, or the project itself, changed since the list: looked at again next round.)
    if (e instanceof CloudError) this.work.delete(project);
    console.error('Syncing a project failed:', e instanceof Error ? e.message : e);
    this.show(project, 'problem');
  }

  private async sync(project: string, e: Entry, stamp: string, now: () => Promise<VaultFile | null>): Promise<void> {
    const at = this.cards.get(project);
    if (!at) return;
    const { row } = at;
    const w = await this.workOf(project, at);
    const waiting = Boolean(w.result && (w.result.waiting || w.result.tooBig.length));
    let print = w.print;
    if (w.stamp !== stamp) {
      const v = await now();
      if (!v) return;
      print = printOfProject(v, project);
    }
    const due = print !== w.print || row.seq > w.reached() || waiting || e.at === null || this.now() - w.at > WHOLE_EVERY;
    const retry = this.states.get(project) === 'full' && this.now() - (this.failedAt.get(project) ?? 0) < FULL_RETRY;
    // (Over, and nothing new of it: there's nothing to compare.)
    if (retry || (e.ended && row.seq <= w.reached() && !(await this.hereNow(project)))) return;
    if (due) {
      if (this.states.get(project) !== 'step') this.show(project, 'syncing');
      w.result = await w.engine.run();
      if (w.result.status === 'update') return this.show(project, 'update');
      w.print = w.result.taken || w.result.waiting ? null : print;
      w.at = this.now();
      if (w.result.sent || w.result.taken) w.files.again();
    }
    w.stamp = stamp;
    if (!due && !w.files.coming && !w.files.unfinished && !row.ended) return this.show(project, 'step');
    const vault = await this.deps.vault();
    if (!vault || this.closed) return;
    await this.sayCard(project, e, row, w, vault);
    const settled = Boolean(w.result && !w.result.waiting && !w.engine.state.odd.length && !w.engine.state.restored && w.reached() >= row.seq);
    await w.files.run(vault, { media: e.media, settled, stop: () => this.closed });
    if (this.closed) return;
    e.at = this.now();
    await this.save();
    if (w.result?.waiting) this.soon(this.deps.pace?.between ?? 5000);
    this.show(project, w.result?.waiting || w.result?.tooBig.length ? 'waiting' : 'step');
  }

  private async hereNow(project: string): Promise<boolean> {
    const v = project === ACCOUNT ? null : await this.deps.vault();
    return Boolean(v && recordIn(v, 'worlds', project));
  }

  /** Its card, if it's called something else now; that it's over, once it was deleted for good here and that's gone out; or that it isn't, back. */
  private async sayCard(project: string, e: Entry, row: ProjectRow, w: Work, vault: VaultFile) {
    const card = this.cardOf(vault, project);
    if (!card) {
      const gone = w.engine.state.known[`worlds/${project}`]?.print === null;
      if (gone && !row.ended) await this.deps.server.setProjectCard(row.id, null);
      e.ended = gone;
      return;
    }
    const now = JSON.stringify(card);
    if (now !== e.card || row.ended) await this.deps.server.setProjectCard(row.id, await this.sealCard(row.name, w.keys, card));
    e.card = now;
    delete e.ended;
  }

  /** A project's engine and files, as they were left. */
  private async workOf(project: string, { row, keys }: { row: ProjectRow; keys: SpaceKeys }): Promise<Work> {
    const has = this.work.get(project);
    if (has?.cloud === row.id && has.epoch === row.epoch) return has;
    const name = await this.nameOf(project);
    const was = (await this.deps.shelf.read(name)) as KeptSync | null;
    const notes = (await this.deps.shelf.read(`${name}-files`)) as KeptNotes | null;
    const wrote = new Set<number>();
    const past = (cursor: unknown): number => {
      let n = typeof cursor === 'number' ? cursor : 0;
      while (wrote.has(n + 1)) wrote.delete(++n);
      return n;
    };
    const server: ProjectServer = {
      // (What this computer wrote since is skipped over: it knows that already.)
      pull: (_p, cursor) => this.deps.server.pullProject(row.id, past(cursor)),
      push: async (_p, puts) => {
        const answer = await this.deps.server.pushProject(row.id, row.epoch, puts);
        for (const v of Object.values(answer.written)) wrote.add(v);
        return answer;
      },
    };
    let written = '';
    const engine = new ProjectSync(
      {
        server,
        project,
        keys,
        device: this.deps.device,
        local: this.deps.local,
        me: this.me(),
        vault: () => this.deps.vault(),
        take: (changes, mark) => this.deps.take(changes, mark),
        safetyCopy: async () => {
          if (this.now() - this.copiedAt < WHOLE_EVERY) return;
          await this.deps.safetyCopy();
          this.copiedAt = this.now();
        },
        journal: this.deps.journal,
        keep: async (state) => {
          const now = JSON.stringify(state);
          if (now === written) return;
          await this.deps.shelf.write(name, { id: row.id, state } satisfies KeptSync);
          written = now;
        },
        now: this.deps.now,
      },
      was?.id === row.id ? was.state : freshSync(),
    );
    const files = new ProjectFiles(
      { server: this.deps.server, account: this.deps.account, id: row.id, project, keys, local: this.deps.local, files: this.deps.files, library: this.deps.library, keep: (n) => this.deps.shelf.write(`${name}-files`, { id: row.id, notes: n } satisfies KeptNotes), now: this.deps.now },
      notes?.id === row.id ? notes.notes : {},
    );
    const w: Work = {
      cloud: row.id,
      keys,
      epoch: row.epoch,
      engine,
      files,
      wrote,
      reached: () => {
        let n = typeof engine.state.cursor === 'number' ? engine.state.cursor : 0;
        while (wrote.has(n + 1)) n++;
        return n;
      },
      stamp: null,
      print: null,
      at: -Infinity,
      result: null,
    };
    this.work.set(project, w);
    return w;
  }

  // ── What you turn ─────────────────────────────────────────────────────────

  /** Syncs a project (or, `on` false, stops here: it stays here, in the cloud and on your other computers). */
  set(project: string, on: boolean): Promise<void> {
    return this.next(async () => {
      const kept = await this.load();
      if (!on) {
        const e = kept.projects[project];
        kept.projects[project] = { id: e?.id ?? null, media: e?.media ?? true, at: e?.at ?? null, card: e?.card ?? null, on: false };
        this.work.delete(project);
        this.states.delete(project);
        return void (await this.save());
      }
      await this.list();
      const vault = await this.deps.vault();
      if (!vault) throw new Error('Ballad is still opening. Try again in a moment.');
      await this.turnOn(vault, project);
      if (project !== ACCOUNT && !kept.projects[ACCOUNT]) await this.turnOn(vault, ACCOUNT);
    }).finally(() => {
      this.tell();
      this.soon(0);
    });
  }

  private async turnOn(vault: VaultFile, project: string): Promise<void> {
    const kept = this.kept!;
    const e = kept.projects[project];
    const card = this.cardOf(vault, project);
    if (project !== ACCOUNT && recordIn(vault, 'worlds', project)?.sample) throw new Error('The starter content is on every computer already, so it doesn’t sync. Make a project of your own.');
    let id = this.cards.get(project)?.row.id ?? null;
    if (!id) {
      if (!card) throw new Error('That project isn’t here any more.');
      const name = await this.nameOf(project);
      const key = newSpaceKey();
      const sealed = await sealRecord(key, this.accountKeys(), { space: this.space(name), id: 'key/1', epoch: 1 });
      ({ id } = await this.deps.server.createProject(name, sealed, await this.sealCard(name, new Map([[1, key]]), card)));
    }
    // (Not here, whatever it last synced as: all of it comes, rather than its being missing taken for deleted.)
    if (e?.id !== id || !card) await this.forget(project);
    kept.projects[project] = { id, on: true, media: e?.media ?? true, at: null, card: null };
    this.states.set(project, 'syncing');
    await this.save();
  }

  /** Every project, and new ones as they're made; off: those that sync go on. */
  setAll(all: boolean): Promise<void> {
    return this.next(async () => {
      (await this.load()).all = all;
      await this.save();
    }).finally(() => this.soon(0));
  }

  private async turnOnAll(): Promise<void> {
    const vault = await this.deps.vault();
    if (!vault) return;
    for (const w of Object.values((vault.worlds ?? {}) as Record<string, Rec>)) if (w && !w.deletedAt && !w.sample && !this.kept!.projects[w.id]) await this.turnOn(vault, w.id);
    if (!this.kept!.projects[ACCOUNT]) await this.turnOn(vault, ACCOUNT);
  }

  /** Pictures and audio with a project, on this computer, or not. */
  setMedia(project: string, media: boolean): Promise<void> {
    return this.next(async () => {
      const e = (await this.load()).projects[project];
      if (!e) return;
      e.media = media;
      e.at = null;
      await this.save();
    }).finally(() => {
      this.tell();
      this.soon(0);
    });
  }

  /** Out of the cloud: every computer keeps its copy, and it no longer syncs. */
  remove(project: string): Promise<void> {
    return this.next(async () => {
      await this.list();
      const id = this.cards.get(project)?.row.id ?? this.kept!.projects[project]?.id;
      if (id) await this.deps.server.deleteProject(id);
      await this.forget(project);
      const e = this.kept!.projects[project];
      // (Off, rather than unknown: Sync All My Projects doesn't put it back.)
      this.kept!.projects[project] = { id: null, on: false, media: e?.media ?? true, at: null, card: e?.card ?? null };
      this.cards.delete(project);
      await this.save();
    }).finally(() => this.tell());
  }

  undo(project: string): Promise<{ back: number; since: number } | null> {
    return this.next(async () => {
      if (this.deps.atTable(project)) throw new Error('This campaign is online: the table keeps it. Take it offline first.');
      const w = this.work.get(project);
      if (!w) throw new Error('This project isn’t syncing here now.');
      return w.engine.undoLast();
    }).finally(() => this.soon(0));
  }

  roomAgain(): void {
    for (const w of this.work.values()) w.files.roomAgain();
    for (const [p, s] of this.states) if (s === 'full') this.failedAt.delete(p);
    this.soon(0);
  }

  // ── What the page shows ───────────────────────────────────────────────────

  /** Files of your projects that didn't fit in your storage. */
  get left(): number {
    return [...this.work.values()].reduce((n, w) => n + w.files.left, 0);
  }

  async here(vault: VaultFile | null): Promise<SyncHere> {
    const kept = await this.load();
    const projects: ProjectHere[] = [];
    const add = (id: string, card: Card, here: boolean) => {
      const e = kept.projects[id];
      const w = this.work.get(id);
      const on = Boolean(e?.on && e.id);
      const state: Shown = !on ? 'off' : this.deps.atTable(id) ? 'table' : this.offline ? 'offline' : (this.states.get(id) ?? 'syncing');
      const names = (w?.result?.tooBig ?? []).map((key) => {
        const r = vault && recordIn(vault, ...splitKey(key));
        return text(r?.name) || text(r?.title) || 'Untitled';
      });
      projects.push({ id, name: card.name, section: card.section, here, cloud: Boolean(e?.id), state, media: e?.media ?? true, at: e?.at ?? null, left: on ? (w?.files.left ?? 0) : 0, coming: on ? (w?.files.coming ?? 0) : 0, tooBig: names });
    };
    const worlds = Object.values((vault?.worlds ?? {}) as Record<string, Rec>).filter((w) => w && !w.deletedAt && !w.sample);
    for (const w of worlds) add(w.id, this.cardOf(vault!, w.id)!, true);
    for (const [id, e] of Object.entries(kept.projects)) {
      if (id === ACCOUNT || !e.id || e.ended || worlds.some((w) => w.id === id) || (vault && recordIn(vault, 'worlds', id)?.deletedAt && e.on)) continue;
      const card = (e.card ? JSON.parse(e.card) : { id, name: '', section: '' }) as Card;
      add(id, card, false);
    }
    add(ACCOUNT, { id: ACCOUNT, name: '', section: ACCOUNT }, true);
    return { available: true, why: null, all: kept.all, projects };
  }

  async detail(project: string): Promise<SyncDetail> {
    const id = (await this.load()).projects[project]?.id;
    const rooms = id ? await this.deps.server.projectRooms().catch(() => null) : null;
    const room = id ? rooms?.projects[id] : undefined;
    const undo = await this.deps.journal.lastToUndo(project);
    const merges = await this.deps.journal.merges(project);
    const vault = merges.length ? await this.deps.vault() : null;
    const merged = merges.flatMap(({ collection, id: of, at, clash }) => {
      const r = vault && recordIn(vault, collection, of);
      return r ? [{ name: text(r.title) || text(r.name) || text(r.item) || text(r.description).slice(0, 60) || 'Untitled', at, clash }] : [];
    });
    return {
      merged,
      room: room && rooms ? { records: room.bytes, files: room.fileBytes, most: rooms.most } : null,
      undo: undo && { at: undo.at, replaced: undo.changes.filter((c) => c.before !== null && c.after !== null).length, deleted: undo.changes.filter((c) => c.after === null).length },
    };
  }

  // ── A file asked back from the cloud trash ────────────────────────────────

  /**
   * Whether a project's file can go back where it was (`name`: its place in the cloud): its record is here, or can be,
   * and then is, put back from the file's note. The caller then has the cloud put the file back.
   */
  async putBack(name: string, x: Lost): Promise<boolean> {
    const [, id, , n] = name.split('/');
    const project = x.p ?? '';
    const e = (await this.load()).projects[project];
    const w = this.work.get(project);
    if (!e?.on || e.id !== id || !w || !n || (await fileIdOf(w.keys, x.file)) !== n || this.deps.atTable(project)) return false;
    const vault = await this.deps.vault();
    if (!vault) return false;
    const now = recordIn(vault, x.c, x.id);
    if (now) {
      if (!mediaIn([now]).has(x.file)) return false;
    } else {
      let r: Rec;
      try {
        r = JSON.parse(x.r || w.files.notes[n]?.r || 'null') as Rec;
      } catch {
        return false;
      }
      if (!r || typeof r !== 'object' || r.id !== x.id || parentsOf(x.c, r).some((p) => !recordIn(vault, ...splitKey(p)))) return false;
      const back = inward(x.c, r, null, this.deps.local, this.me());
      const record = { ...back, deletedAt: null, updatedAt: stampAfter(back, new Date(this.now()).toISOString()) };
      const test = { ...vault, [x.c]: { ...(vault[x.c] as object), [x.id]: record } } as VaultFile;
      if (!projectRecords(test, project).has(`${x.c}/${x.id}`)) return false;
      this.deps.putBack([{ collection: x.c, id: x.id, record }]);
    }
    w.files.again();
    [w.stamp, w.print] = [null, null];
    this.soon(0);
    return true;
  }
}

