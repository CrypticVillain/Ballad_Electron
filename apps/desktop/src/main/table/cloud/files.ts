/**
 * files.ts — maps and music at a campaign online (docs/shared-table.md, phase
 * 4): the files a player's view refers to, from the GM's computer to the
 * players'. No Electron in it (main/table/online.ts gives each side its
 * folders), so the tests run it on a cloud in memory.
 *
 *   HostFiles    the GM's computer: for each file a view refers to (host.ts
 *                asks as it publishes), a manifest (shared/table/media.ts),
 *                published with the view as a record of the table's: the
 *                Library's own file named by what it is (every copy of Ballad
 *                has it: nothing sent), any other sealed with a key of its
 *                own and uploaded once (named by a keyed hash of its bytes:
 *                the same bytes are never sent twice); one a player alone may
 *                see, for them alone. Only what a view refers to: a hidden
 *                scene's map is never in one. No room: not sent, and the
 *                manifest says so (the table plays on without it). A file no
 *                view refers to any more goes after UNUSED_FOR; all of them
 *                when the table goes offline for good.
 *   GuestFiles   a player's computer: what the manifests it has name, fetched
 *                (what Play's window asks for first), opened with its key,
 *                checked (its size, its hash, and what its bytes say it is,
 *                never its name) and kept beside this account's vault, under
 *                the table's own folder.
 */
import { createHash } from 'node:crypto';
import { toBase64, fromBase64, type Account } from '../../../shared/cloud/seal';
import { bytesFit, CATALOG_URL, FILE_MOST, KEPT_UNUSED_FOR, manifestHolds, mediaKind, sniff, UNUSED_FOR, type Manifest, type MediaKind, type TableRoom } from '../../../shared/table/media';
import { fileKey, fileName, openFile, sealFile } from './sealing';
import { CloudError, type FileRoom, type TableServer } from './server';

export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('base64url');
const EMPTY = sha(new Uint8Array());

/** What the GM's computer knows of one of its files: a hash of its bytes, how many, and what they say it is. Kept (HostState), so it's read once. */
export type KnownFile = { h: string; n: number; t: string };
/** What the GM's computer keeps of the table's files: what it knows of each, and since when a file at the table has been used by no view. */
export type HostFilesState = { known: Record<string, KnownFile>; unused: Record<string, number> };

export type HostFilesDeps = {
  server: TableServer;
  account: Account;
  space(): string;
  /** One of the GM's files (a picture or a track beside their vault), or null: it isn't there. */
  read(kind: MediaKind, name: string): Promise<Uint8Array | null>;
  /** The Library's bundled files, by a hash of their bytes: 'maps/<file>' or 'music/<file>'. */
  library?(): Promise<Map<string, string>>;
  /** A file's catalog address (phase 6: a Dyson Logos map, downloaded from there): named by it, not uploaded. */
  catalog?(name: string): Promise<string | null>;
  state: HostFilesState;
  keep(): void;
  /** A manifest is ready that wasn't: publish again. */
  ready(): void;
  /** What each file is, in words (the Online card's "biggest"). */
  label?(name: string): string;
  /** How much of the room (a part of it, 0 to 1) a file for this audience leaves free (the referee's files: for what players are shown). */
  spare?(audience: string): number;
  now(): number;
};

const at = (audience: string, name: string) => `${audience} ${name}`;

export class HostFiles {
  /** Files at the table: "<audience>/<object>" → how many bytes (sealed). Null until it's been asked. */
  private there: Map<string, number> | null = null;
  private readonly manifests = new Map<string, Manifest>();
  private readonly queue = new Map<string, { audience: string; name: string }>();
  private working: Promise<void> | null = null;
  private room_: FileRoom | null = null;
  /** Files that didn't fit (by name), and objects to file names (for the Online card). */
  private readonly refused = new Set<string>();
  private readonly objects = new Map<string, string>();
  private lastTidy = 0;
  private roomAt = 0;
  /** Files a player's computer couldn't fetch from their catalog address (phase 6), by "<audience> <name>": uploaded after all. */
  private readonly wanted = new Set<string>();
  private retry: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  closed = false;

  constructor(private readonly deps: HostFilesDeps) {}

  private get space() {
    return this.deps.space();
  }

  /** What's at the table (asked once a session; kept up to date as files go up and are deleted). */
  private async load(): Promise<Map<string, number>> {
    if (!this.there) {
      const rows = await this.deps.server.files(this.space);
      this.there = new Map(rows.map((r) => [`${r.audience}/${r.name}`, r.size]));
    }
    return this.there;
  }

  /**
   * The manifests for what each audience's view refers to (`wanted`: audience → file names), as far as they're ready:
   * what isn't yet is read, uploaded and published a moment later (`ready`).
   */
  async manifestsFor(wanted: Map<string, Set<string>>): Promise<Map<string, Map<string, Manifest>>> {
    const out = new Map<string, Map<string, Manifest>>();
    const there = await this.load().catch(() => null);
    const library = (await this.deps.library?.().catch(() => null)) ?? null;
    for (const [audience, names] of wanted) {
      const mine = new Map<string, Manifest>();
      out.set(audience, mine);
      for (const name of names) {
        let m = this.manifests.get(at(audience, name));
        // Known from before (this session, or kept): ready at once if it's the Library's, from a catalog, or at the table already.
        const known = this.deps.state.known[name];
        if (!m && known && there) {
          const lib = library?.get(known.h);
          const url = await this.catalog(audience, name);
          if (lib) m = this.made(audience, name, { id: name, kind: mediaKind(name)!, n: known.n, h: known.h, t: known.t, lib });
          else {
            const o = await fileName(this.deps.account, this.space, audience, known.h);
            if (there.has(`${audience}/${o}`)) m = this.made(audience, name, { id: name, kind: mediaKind(name)!, n: known.n, h: known.h, t: known.t, o, k: toBase64(await fileKey(this.deps.account, this.space, audience, known.h)), ...(url ? { url } : {}) });
            else if (url && !this.wanted.has(at(audience, name))) m = this.made(audience, name, { id: name, kind: mediaKind(name)!, n: known.n, h: known.h, t: known.t, url });
          }
        }
        if (m) mine.set(name, m);
        else this.queue.set(at(audience, name), { audience, name });
      }
    }
    if (this.queue.size) this.work();
    return out;
  }

  /**
   * A manifest already published for a file, its sealed object still at the table (another computer that ran the
   * table put it there, sealed with a key of its own: a Co-GM's, or the GM's other): kept as it is, so the same file
   * is never put there twice.
   */
  async adopt(audience: string, name: string, m: Manifest): Promise<void> {
    const key = at(audience, name);
    if (this.manifests.has(key) || !m.o || !m.k) return;
    const there = await this.load().catch(() => null);
    const known = this.deps.state.known[name];
    if (!there?.has(`${audience}/${m.o}`) || (known && known.h !== m.h)) return;
    this.made(audience, name, m);
  }

  /** A file's catalog address, if it has one every copy of Ballad can fetch from. */
  private async catalog(_audience: string, name: string): Promise<string | null> {
    const url = await this.deps.catalog?.(name).catch(() => null);
    return url && CATALOG_URL.test(url) && mediaKind(name) === 'maps' ? url : null;
  }

  /**
   * A player's computer couldn't fetch a file from its catalog address (phase 6): it's uploaded after all, for the
   * audiences whose manifest gave only the address. Whether anything's to be done (then: publish a moment later).
   */
  want(name: string, audiences: string[]): boolean {
    let any = false;
    for (const audience of audiences) {
      const key = at(audience, name);
      const m = this.manifests.get(key);
      if (!m?.url || m.o || this.wanted.has(key)) continue;
      this.wanted.add(key);
      this.manifests.delete(key);
      this.queue.set(key, { audience, name });
      any = true;
    }
    if (any) this.work();
    return any;
  }

  /**
   * This computer runs the table from now (it took it over): what's at the table is asked afresh, since the computer
   * that ran it meanwhile may have put files there and deleted others (0047: a Co-GM's tidies as the GM's does).
   */
  fresh() {
    this.there = null;
    this.room_ = null;
    for (const [key, m] of [...this.manifests]) if (m.o) this.manifests.delete(key);
  }

  /** A file at the table that's gone (a player's, taken: phase 6), out of what this computer knows is there. */
  forget(audience: string, o: string) {
    this.there?.delete(`${audience}/${o}`);
  }

  private made(audience: string, name: string, m: Manifest): Manifest {
    this.manifests.set(at(audience, name), m);
    if (m.o) this.objects.set(`${audience}/${m.o}`, name);
    return m;
  }

  /** Reads, seals and uploads what's waiting, one at a time; tells the host as each is ready. */
  private work() {
    if (this.working || this.closed) return;
    this.working = (async () => {
      while (this.queue.size && !this.closed) {
        const [key, next] = this.queue.entries().next().value as [string, { audience: string; name: string }];
        try {
          await this.prepare(next.audience, next.name);
          this.queue.delete(key);
          this.tries = 0;
          this.deps.ready();
        } catch {
          // (The cloud out of reach: tried again in a while.)
          this.later();
          break;
        }
      }
    })().finally(() => (this.working = null));
  }

  private later() {
    if (this.retry || this.closed) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.work();
    }, Math.min(60_000, 5000 * 2 ** this.tries++));
    this.retry.unref?.();
  }

  /** One file, ready for one audience: its manifest made (uploaded first, if it has to be). */
  private async prepare(audience: string, name: string): Promise<void> {
    const kind = mediaKind(name)!;
    const bytes = await this.deps.read(kind, name).catch(() => null);
    const missing = (why: 'room' | 'gone', h = EMPTY, n = 0, t = '') => this.made(audience, name, { id: name, kind, n, h, t, missing: why });
    // (Not there, or not what its name says: nothing to send.)
    if (!bytes || !bytesFit(name, bytes)) return void missing('gone');
    const known: KnownFile = { h: sha(bytes), n: bytes.length, t: sniff(bytes) ?? '' };
    this.deps.state.known[name] = known;
    this.deps.keep();
    if (bytes.length > FILE_MOST) {
      this.refused.add(name);
      return void missing('room', known.h, known.n, known.t);
    }
    const lib = (await this.deps.library?.().catch(() => null))?.get(known.h);
    const base = { id: name, kind, n: known.n, h: known.h, t: known.t };
    if (lib) return void this.made(audience, name, { ...base, lib });
    // From a catalog every copy of Ballad can fetch from: named by its address, not uploaded (unless a player's computer couldn't).
    const url = await this.catalog(audience, name);
    const wanted = this.wanted.has(at(audience, name));
    if (url && !wanted) return void this.made(audience, name, { ...base, url });
    const there = await this.load();
    const o = await fileName(this.deps.account, this.space, audience, known.h);
    const key = await fileKey(this.deps.account, this.space, audience, known.h);
    const path = `${audience}/${o}`;
    if (!there.has(path)) {
      const sealed = await sealFile(key, bytes, this.space, o);
      // Room: said before it's refused (the server holds it either way).
      const room = this.room_ ?? (this.room_ = await this.deps.server.room(this.space));
      const spare = Math.min(Math.max(this.deps.spare?.(audience) ?? 0, 0), 1);
      const answer = room.used + sealed.length > room.most * (1 - spare) || room.gmUsed + sealed.length > room.gmMost * (1 - spare) ? 'full' : await this.deps.server.putFile(this.space, { audience, name: o }, sealed);
      if (answer === 'full') {
        this.refused.add(name);
        this.room_ = null;
        return void missing('room', known.h, known.n, known.t);
      }
      there.set(path, sealed.length);
      if (answer === 'ok' && this.room_) this.room_ = { ...this.room_, used: this.room_.used + sealed.length, gmUsed: this.room_.gmUsed + sealed.length };
    }
    this.refused.delete(name);
    delete this.deps.state.unused[path];
    this.made(audience, name, { ...base, o, k: toBase64(key), ...(url ? { url } : {}) });
  }

  /**
   * After publishing: a file at the table that no view refers to now is marked; one marked longer than UNUSED_FOR is
   * deleted, and so is one for a player no longer at the table, at once. `used`: what the views refer to (each
   * audience's manifests); `players`: who's at the table. At most once a minute, unless `now`.
   */
  async tidy(used: Map<string, Map<string, Manifest>>, players: string[], now = false): Promise<void> {
    const t = this.deps.now();
    if (!now && t - this.lastTidy < 60_000) return;
    this.lastTidy = t;
    const there = await this.load();
    const using = new Set<string>();
    for (const [audience, list] of used) for (const m of list.values()) if (m.o) using.add(`${audience}/${m.o}`);
    const gone: string[] = [];
    let changed = false;
    for (const path of there.keys()) {
      const audience = path.split('/')[0]!;
      const since = this.deps.state.unused[path];
      if (using.has(path)) {
        if (since !== undefined) {
          delete this.deps.state.unused[path];
          changed = true;
        }
      } else if (audience !== 'table' && !players.includes(audience)) gone.push(path);
      else if (since === undefined) {
        this.deps.state.unused[path] = t;
        changed = true;
      } else if (t - since >= UNUSED_FOR) gone.push(path);
    }
    if (gone.length) {
      await this.deps.server.deleteFiles(
        this.space,
        gone.map((p) => ({ audience: p.split('/')[0]!, name: p.split('/')[1]! })),
      );
      for (const p of gone) {
        there.delete(p);
        delete this.deps.state.unused[p];
        const name = this.objects.get(p);
        this.objects.delete(p);
        if (name) this.manifests.delete(at(p.split('/')[0]!, name));
      }
      this.room_ = null;
      changed = true;
    }
    if (changed) this.deps.keep();
  }

  /** There may be room again (the GM emptied their trash): what didn't fit is tried once more. */
  roomAgain() {
    this.room_ = null;
    for (const [key, m] of [...this.manifests]) {
      if (m.missing !== 'room' || m.n > FILE_MOST) continue;
      this.manifests.delete(key);
      this.queue.set(key, { audience: key.slice(0, key.indexOf(' ')), name: m.id });
    }
    if (this.queue.size) this.work();
  }

  /** Every file of the table's, deleted (it goes offline for good). */
  async deleteAll(): Promise<void> {
    this.there = null;
    const there = await this.load();
    if (there.size) await this.deps.server.deleteFiles(this.space, [...there.keys()].map((p) => ({ audience: p.split('/')[0]!, name: p.split('/')[1]! })));
    there.clear();
  }

  /** The table's room as the GM's Online card shows it: used and the limits, the biggest files, what didn't fit. */
  async room(): Promise<TableRoom | null> {
    // (Asked again at most every 10 s: the Online card looks whenever anything at the table changes.)
    if (!this.room_ || this.deps.now() - this.roomAt > 10_000) {
      this.room_ = await this.deps.server.room(this.space).catch(() => this.room_);
      this.roomAt = this.deps.now();
    }
    const room = this.room_;
    if (!room) return null;
    const there = await this.load().catch(() => new Map<string, number>());
    const label = (name: string | undefined) => (name ? (this.deps.label?.(name) ?? name) : 'A file no longer shown');
    const biggest = [...there]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([p, size]) => ({ name: label(this.objects.get(p)), size }));
    return { ...room, biggest, refused: [...this.refused].map((n) => label(n)) };
  }

  /** (For tests: everything waiting has gone up.) */
  async settle(): Promise<void> {
    for (let i = 0; i < 20 && (this.working || this.queue.size); i++) {
      if (!this.working && this.queue.size) this.work();
      await this.working;
    }
  }

  close() {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
  }
}

// ── A player's computer ───────────────────────────────────────────────────

/** Where a player's computer keeps the files of one table (beside its vault, under the table's folder). */
export type FileStore = {
  has(kind: MediaKind, name: string): Promise<boolean>;
  write(kind: MediaKind, name: string, bytes: Uint8Array): Promise<void>;
  /** Everything of the table's (leaving it). */
  clear(): Promise<void>;
  /** Whether this copy of Ballad has one of the Library's files. */
  library?(lib: string): Promise<boolean>;
  /** The table's files kept here, and one deleted (phase 6: not shown for KEPT_UNUSED_FOR). */
  list?(): Promise<{ kind: MediaKind; name: string }[]>;
  remove?(kind: MediaKind, name: string): Promise<void>;
  /** A file from its catalog address (phase 6: a Dyson Logos map, as the Library downloads it), or null: it couldn't be had. */
  catalog?(url: string): Promise<Uint8Array | null>;
};

/** Where a file is for Play's window: in the table's folder, the Library's own, or nowhere (it couldn't be had: `why`). */
export type FileWhere = { where: 'table'; kind: MediaKind; name: string } | { where: 'library'; lib: string } | { where: 'none'; why: 'room' | 'gone' | 'failed' | 'waiting' };

/** Each file's state on a player's computer. */
export type FileState = 'loading' | 'ready' | 'failed' | 'room' | 'gone';

/** How long Play's window waits for a file it asked for that isn't here yet (its manifest still to come, or it's being fetched). */
export const FILE_WAIT = 120_000;

export type GuestFilesDeps = {
  server: TableServer;
  space: () => string;
  store: FileStore;
  told?(): void;
  /** A file this computer couldn't fetch from its catalog address: the GM's computer is asked to upload it (phase 6). */
  want?(name: string): void;
  /** When each kept file was last in a view (phase 6: kept with the rest of what this computer keeps), and that it changed. */
  seen?: Record<string, number>;
  keep?(): void;
  now?(): number;
};

export class GuestFiles {
  private manifests = new Map<string, { audience: string; m: Manifest }>();
  readonly states = new Map<string, FileState>();
  private readonly waiting = new Map<string, (() => void)[]>();
  private readonly queue: string[] = [];
  private running = 0;
  private closed = false;
  /** Files whose catalog address didn't give them (this session): fetched from the table instead. */
  private readonly noCatalog = new Set<string>();
  private tidied = 0;

  constructor(private readonly deps: GuestFilesDeps) {}

  private now = () => this.deps.now?.() ?? Date.now();

  /** The manifests this computer has now (each file's own audience's over the table's): what isn't here is fetched. */
  sync(manifests: Map<string, { audience: string; m: unknown }>) {
    const next = new Map<string, { audience: string; m: Manifest }>();
    for (const [name, x] of manifests) if (manifestHolds(x.m, name)) next.set(name, x as { audience: string; m: Manifest });
    for (const [name, x] of next) {
      const was = this.manifests.get(name);
      if (was && JSON.stringify(was) === JSON.stringify(x) && this.states.get(name) !== 'failed') continue;
      this.manifests.set(name, x);
      void this.look(name);
    }
    for (const name of [...this.manifests.keys()]) if (!next.has(name)) this.manifests.delete(name);
    // (When each was last in a view: one that isn't for a long while goes, tidy.)
    const seen = this.deps.seen;
    if (seen) {
      const now = this.now();
      let changed = false;
      for (const name of next.keys()) {
        if ((seen[name] ?? 0) < now - 3_600_000) {
          seen[name] = now;
          changed = true;
        }
      }
      if (changed) this.deps.keep?.();
    }
  }

  /**
   * The table's files kept here that no view has referred to for KEPT_UNUSED_FOR (phase 6): deleted (one shown again
   * comes again). At most once an hour, unless `now`.
   */
  async tidy(now = false): Promise<number> {
    const store = this.deps.store;
    const seen = this.deps.seen;
    const t = this.now();
    if (!store.list || !store.remove || !seen || (!now && t - this.tidied < 3_600_000)) return 0;
    this.tidied = t;
    let gone = 0;
    for (const f of await store.list().catch(() => [])) {
      if (this.manifests.has(f.name)) continue;
      const since = seen[f.name];
      if (since === undefined) seen[f.name] = t;
      else if (t - since >= KEPT_UNUSED_FOR) {
        await store.remove(f.kind, f.name).catch(() => {});
        delete seen[f.name];
        this.states.delete(f.name);
        gone++;
      }
    }
    for (const name of Object.keys(seen)) if (!this.manifests.has(name) && t - seen[name]! >= KEPT_UNUSED_FOR) delete seen[name];
    this.deps.keep?.();
    return gone;
  }

  private set(name: string, state: FileState) {
    if (this.states.get(name) === state) return;
    this.states.set(name, state);
    if (state !== 'loading') for (const done of this.waiting.get(name)?.splice(0) ?? []) done();
    this.deps.told?.();
  }

  /** What's to be done for one file now: nothing (the Library's, or here already), or fetched. */
  private async look(name: string) {
    this.looking++;
    try {
      await this.lookNow(name);
    } finally {
      this.looking--;
    }
  }
  private looking = 0;
  private async lookNow(name: string) {
    const x = this.manifests.get(name);
    if (!x) return;
    const { m } = x;
    if (m.missing) return this.set(name, m.missing);
    if (m.lib) return this.set(name, (await (this.deps.store.library?.(m.lib) ?? Promise.resolve(true)).catch(() => false)) ? 'ready' : 'gone');
    if (await this.deps.store.has(m.kind, name).catch(() => false)) return this.set(name, 'ready');
    this.set(name, 'loading');
    if (!this.queue.includes(name)) this.queue.push(name);
    this.pump();
  }

  private pump() {
    while (!this.closed && this.running < 2 && this.queue.length) {
      const name = this.queue.shift()!;
      this.running++;
      void this.fetch(name).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  /** One file fetched, opened and checked, and kept. Anything wrong with it: it isn't kept (failed: Play's window says so, with a retry). */
  private async fetch(name: string): Promise<void> {
    const x = this.manifests.get(name);
    if (!x) return;
    const { audience, m } = x;
    // From its catalog address first (phase 6: a Dyson Logos map), checked as anything from the table is.
    if (m.url && this.deps.store.catalog && !this.noCatalog.has(name)) {
      const bytes = await this.deps.store.catalog(m.url).catch(() => null);
      if (bytes && bytes.length === m.n && sha(bytes) === m.h && bytesFit(name, bytes)) {
        if (this.manifests.get(name) !== x) return;
        await this.deps.store.write(m.kind, name, bytes).catch(() => {});
        return this.set(name, 'ready');
      }
      this.noCatalog.add(name);
    }
    if (!m.o || !m.k) {
      // (Offline, or the address failed: the GM's computer is asked to upload it, and its manifest comes again.)
      if (m.url) this.deps.want?.(name);
      return;
    }
    try {
      const sealed = await this.deps.server.getFile(this.deps.space(), { audience, name: m.o! });
      const key = fromBase64(m.k!);
      const bytes = sealed && key && sealed.length <= FILE_MOST + 4096 ? await openFile(key, sealed, this.deps.space(), m.o!) : null;
      // What it is by its bytes: as long as it said, the hash it said, and the kind of file its name says.
      if (!bytes || bytes.length !== m.n || sha(bytes) !== m.h || !bytesFit(name, bytes)) return this.set(name, 'failed');
      if (this.manifests.get(name) !== x) return;
      await this.deps.store.write(m.kind, name, bytes);
      this.set(name, 'ready');
    } catch (e) {
      this.set(name, 'failed');
      if (!(e instanceof CloudError)) console.error('A table’s file couldn’t be kept:', e);
    }
  }

  /**
   * Where one file is, for Play's window, waiting while it's on its way (up to `wait` ms: its manifest may not have
   * come yet). One that failed before is tried again (Play's window asking again is its Retry).
   */
  async where(name: string, wait = FILE_WAIT): Promise<FileWhere> {
    const kind = mediaKind(name);
    if (!kind) return { where: 'none', why: 'gone' };
    if (this.states.get(name) === 'failed') {
      this.states.set(name, 'loading');
      void this.look(name);
    } else {
      // (Asked for: first in line.)
      const i = this.queue.indexOf(name);
      if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
    }
    const state = this.states.get(name);
    if (!state || state === 'loading') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        timer.unref?.();
        this.waiting.set(name, [...(this.waiting.get(name) ?? []), () => (clearTimeout(timer), resolve())]);
      });
    }
    const now = this.states.get(name);
    const m = this.manifests.get(name)?.m;
    if (now === 'ready' && m?.lib) return { where: 'library', lib: m.lib };
    if (now === 'ready') return { where: 'table', kind, name };
    return { where: 'none', why: now === 'room' || now === 'gone' || now === 'failed' ? now : 'waiting' };
  }

  /** Files that failed, tried again (this computer reached the table again). */
  again() {
    for (const [name, state] of this.states) if (state === 'failed') void this.look(name);
  }

  /** (For tests: everything being fetched has come.) */
  async settle(): Promise<void> {
    for (let i = 0; i < 400 && (this.running || this.queue.length || this.looking); i++) await new Promise((r) => setTimeout(r, 5));
  }

  close() {
    this.closed = true;
    for (const list of this.waiting.values()) for (const done of list.splice(0)) done();
  }
}
