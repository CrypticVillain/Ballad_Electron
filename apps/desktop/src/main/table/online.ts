/**
 * online.ts — campaigns online on this computer (docs/shared-table.md, phases
 * 2 and 3): the Electron side of table/cloud/. Whichever local account is open, if
 * it's the one linked to the Monospace account (and this computer holds the
 * account's key), it can put a campaign of its own online (a TableHost) and
 * join others' with an invite link (a TableGuest each). What each keeps is in
 * the keychain's files (cloud/project.ts Secret), by local account.
 *
 * Playing (phase 3): a player's Play window sends its changes through the
 * table's side as intents (table/cloud/transport.ts → a TableGuest); the GM's
 * TableHost judges them and puts what it takes into the GM's main window and
 * Play window (table.ts showMine). Who's at the table, whether this computer
 * reaches it, and the server's clock are what Play's window asks for (`here`).
 *
 * Maps and music (phase 4): the GM's TableHost reads the GM's own files
 * (beside their vault) and the Library's hashes (media.ts); a player's
 * TableGuest keeps the table's files beside the player's vault, under
 * tables/<space>/, and Play's window loads them through ballad-media://
 * (media.ts asks `fileFor`). The one-computer table uses none of it.
 *
 * A player's own things (phase 5, table/cloud/own.ts): the linked account's
 * characters, their journals, maps and creatures, and the tables online it's
 * joined, synced through the Monospace account (OwnSync), a moment after they
 * change here, every few minutes, and as it starts; what comes from another
 * of its computers goes into its vault (table.ts fromAccount), and a table
 * joined there is sat at here too. A character brought to a campaign online
 * as it's joined (Bring A Character) goes into the campaign once the GM's
 * computer lets the player in.
 *
 * Hardening (phase 6): the GM on a second computer. Whichever of their
 * computers opened Play on the campaign last runs the table (the referee);
 * the other finds the table through the server (a table they're GM of, and
 * what the last referee kept, sealed with their account key), waits
 * read-only, and takes over when Play opens there or the GM says Take Over.
 * The campaign itself goes between them through the account (own.ts, as a
 * player's characters do), so the one that takes over has it as it was.
 *
 * The table's state travels with the table (docs/shared-table.md, "Not solved yet" no more): the computer
 * running it keeps the campaign in the table's own records (the referee's, sealed with the referee key, written
 * with what it publishes: cloud/ledger.ts), so the one that takes over starts exactly where the last write left
 * off; the account carries the campaign's pictures and tracks (pushed only by the computer running the table) but
 * no longer its records. A Co-GM (a player the GM named in the Players card) gets the referee key too: their
 * computer keeps a TableHost beside their TableGuest, waiting, and runs the table when no computer of the GM's does
 * (by itself after CAPS.coGmQuiet, if Table Settings say so, or Take Over).
 *
 * A Co-GM runs the table (docs/shared-table.md, "A Co-GM runs the table"): their Play window shows the GM's view
 * (the campaign as their TableHost has it from the table's records) and what they change there goes, as a player's
 * does, to the computer that runs the table (their own beside it, or another), which judges it with a Co-GM's rights.
 * Their TableHost reads their own pictures and tracks, and the table's files kept here, so what a view needs goes to
 * the table from their computer too.
 *
 * The end-to-end tests have no cloud: a copy of Ballad that isn't a release
 * build, started with BALLAD_TABLE_SERVER, talks to the test's own server in
 * memory (table/cloud/wire.ts) instead, as a made-up account of its own (or,
 * BALLAD_TEST_ACCOUNT, the one the test made: two copies as one player's two
 * computers).
 */
import { app, BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import { fromBase64, heldAccount, makeAccount, type Account } from '../../shared/cloud/seal';
import { IPC, type OnlineAnswer } from '../../shared/ipc';
import type { JoinedCampaign, OnlineCampaign, OnlineHere, OwnSyncHere } from '../../shared/table/online';
import { activeAccountId, accountDir, getRegistry } from '../accounts';
import { catalogOf, fetchCatalog, libraryByHash, libraryFile, setOnlineMedia } from '../media';
import { mediaKind, type MediaKind } from '../../shared/table/media';
import { KEEP_DAYS, type StorageHere } from '../../shared/cloud/storage';
import type { FileStore } from './cloud/files';
import { onAccount, readyAccount } from '../cloud/account';
import { CloudError } from '../cloud/failure';
import { Secret, writeWhole } from '../cloud/project';
import { bringOnline, flushed, fromAccount, intoMine, isOnline, mirrorOnline, noteMain, noteOnline, playing, setOnline, showMine, showOnline, takeSync } from '../table';
import { Projects, type Shelf } from '../sync/projects';
import { SyncJournal } from '../sync/journal';
import type { Library } from '../sync/projectFiles';
import { saveSafetyCopy } from '../vault';
import { VAULT_VERSION } from '../../shared/vaultVersion';
import type { SyncHere } from '../../shared/sync/status';
import { freshOwn, OwnSync, type JoinedTable, type OwnFiles, type OwnState } from './cloud/own';
import { TableGuest, peekInvite, type GuestState } from './cloud/guest';
import { TableHost, type HostState } from './cloud/host';
import { readLedger } from './cloud/ledger';
import { renamed } from './referee';
import { applyChanges, type VaultFile } from './transport';
import { coGmsRemove, takesOverQuiet } from '../../shared/table/settings';
import { tableMessage } from '../../shared/table/protocol';
import type { TableChange } from '../../shared/ipc';
import type { TableServer } from './cloud/server';
import { supabaseTableServer } from './cloud/supabase';
import { httpTableServer } from './cloud/wire';
import { LocalTransport } from './local';

type Context = { server: TableServer; account: Account; name: string; local: string };

/** The test's server in memory (never in a release build). */
const TEST_SERVER = !app.isPackaged ? process.env.BALLAD_TABLE_SERVER?.trim() || null : null;
const testAccounts = new Map<string, Promise<Account>>();

let context: Context | null = null;
let host: TableHost | null = null;
let own: OwnSync | null = null;
let projects: Projects | null = null;
let ownEvery: ReturnType<typeof setInterval> | null = null;
const guests = new Map<string, TableGuest>();
/** A Co-GM's computer (issue 2): beside each table this account is Co-GM at, a TableHost of its own, and the campaign as the table has it. */
const coGms = new Map<string, { host: TableHost; vault: VaultFile }>();
const secrets = new Map<string, Secret<unknown>>();
const secret = <T>(name: string) => (secrets.get(name) ?? secrets.set(name, new Secret<unknown>(name)).get(name)!) as Secret<T>;
const hostKept = (local: string) => secret<HostState>(`table-host-${local}`);
const guestsKept = (local: string) => secret<Record<string, GuestState>>(`table-guests-${local}`);
const ownKept = (local: string) => secret<OwnState>(`own-sync-${local}`);
const coGmKept = (local: string) => secret<Record<string, HostState>>(`table-cogm-${local}`);
/** The tests' shorter wait before a computer takes a quiet table over (never in a release build). */
const TEST_QUIET = !app.isPackaged && Number(process.env.BALLAD_TEST_QUIET_MS) > 0 ? Number(process.env.BALLAD_TEST_QUIET_MS) : undefined;
/** Whether a campaign's Table Settings let a computer take the table over by itself. */
const quietSetting = (vault: () => VaultFile | null, worldId: string) => () => takesOverQuiet((vault()?.worlds?.[worldId] as { tabletop?: { table?: unknown } } | undefined)?.tabletop?.table);
/** How often the account is looked at for what another computer changed (besides a moment after anything changes here). */
const OWN_EVERY = 60_000;
/** This run of Ballad, as the server tells it from the person's others. */
const DEVICE = randomUUID();
/** How long quitting waits for "this computer is going" to reach the tables it's at. */
const GOODBYE_MOST = 600;
const local = new LocalTransport();

const nameOf = (id: string) => {
  const a = getRegistry().accounts.find((x) => x.id === id);
  return a?.name || a?.email.split('@')[0] || 'A Player';
};

/** Who's at the table from this computer: the open account, signed in and linked (or the test's made-up one). */
async function contextNow(): Promise<Context | null> {
  const open = activeAccountId();
  if (TEST_SERVER) {
    if (!testAccounts.has(open)) testAccounts.set(open, testAccount());
    const account = await testAccounts.get(open)!;
    return { server: httpTableServer(TEST_SERVER, account.userId), account, name: nameOf(open), local: open };
  }
  const ready = readyAccount();
  if (!ready || ready.linked !== open) return null;
  return { server: supabaseTableServer(ready.client, ready.account.userId), account: ready.account, name: ready.name, local: open };
}

/** The test's account: one it made (BALLAD_TEST_ACCOUNT: the same on two copies of Ballad, one player's two computers), else a made-up one. */
async function testAccount(): Promise<Account> {
  const given = process.env.BALLAD_TEST_ACCOUNT?.trim();
  if (given) {
    const a = JSON.parse(given) as { userId: string; accountKey: string; keyId: string; publicKey: string; sealedPrivate: string; signPublic: string; sealedSign: string };
    const held = await heldAccount(a.userId, fromBase64(a.accountKey)!, { keyId: a.keyId, publicKey: fromBase64(a.publicKey)!, sealedPrivate: fromBase64(a.sealedPrivate)!, signing: { signPublic: fromBase64(a.signPublic)!, sealedSign: fromBase64(a.sealedSign)! } });
    if (held) return held;
  }
  return (await makeAccount(randomUUID())).account;
}

/** Every window: something about campaigns online changed (and a character waiting to be brought, brought). */
const tell = () => {
  bringWaiting();
  coGmUpkeep();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.tableOnlineChanged);
};

/** One of the open account's own files (a picture or a track beside its vault). */
const ownFile = (local: string) => async (kind: MediaKind, name: string) => {
  const dir = accountDir(local);
  if (!dir || mediaKind(name) !== kind) return null;
  return readFile(path.join(dir, kind, name)).then(
    (b) => new Uint8Array(b),
    () => null,
  );
};

/** Where a player's computer keeps one table's files: beside the open account's vault, tables/<space>/maps and music. */
function tableStore(local: string, space: () => string): FileStore {
  const dir = () => path.join(accountDir(local) ?? '', 'tables', space().replace(/[^0-9a-f-]/g, ''));
  const file = (kind: MediaKind, name: string) => (mediaKind(name) === kind ? path.join(dir(), kind, name) : null);
  return {
    has: async (kind, name) => {
      const f = file(kind, name);
      return Boolean(f) && (await access(f!).then(() => true, () => false));
    },
    write: async (kind, name, bytes) => {
      const f = file(kind, name);
      if (!f || !accountDir(local)) return;
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(`${f}.part`, bytes);
      await rm(f, { force: true });
      await writeFile(f, bytes);
      await rm(`${f}.part`, { force: true });
    },
    clear: async () => {
      if (accountDir(local)) await rm(dir(), { recursive: true, force: true });
    },
    library: async (lib) => {
      const f = libraryFile(lib);
      return Boolean(f) && (await access(f!).then(() => true, () => false));
    },
    list: async () => {
      if (!accountDir(local)) return [];
      const out: { kind: MediaKind; name: string }[] = [];
      for (const kind of ['maps', 'music'] as const) for (const name of await readdir(path.join(dir(), kind)).catch(() => [] as string[])) if (mediaKind(name) === kind) out.push({ kind, name });
      return out;
    },
    remove: async (kind, name) => {
      const f = file(kind, name);
      if (f && accountDir(local)) await rm(f, { force: true });
    },
    catalog: fetchCatalog,
  };
}

/** A file of a campaign online's (its GM `owner` on another computer), for Play's window: where it is here, once it is; null, it can't be had. */
async function fileFor(owner: string, name: string): Promise<string | null> {
  const g = [...guests.values()].find((x) => x.gm.user === owner && x.state.state === 'in');
  if (!g || !context) return null;
  // (A Co-GM's own picture or track, put on a scene with the GM's tools: theirs here, whether or not a view shows it yet.)
  const kind = mediaKind(name);
  if (g.cogm && kind && (await hasOwnFile(context.local)(kind, name))) return path.join(accountDir(context.local) ?? '', kind, name);
  const asked = g.file(name);
  // A Co-GM's window shows the GM's view: a file of the GM's that no player's view shows (an unrevealed map, a track not
  // played yet) comes from where the table's referee records say it is, fetched and kept here with the table's files.
  // (It may not be told of yet, the GM's computer still putting it there: looked for again while the window waits.)
  if (g.cogm && kind) {
    const local = context.local;
    let done = false;
    void asked.then(() => (done = true));
    for (let i = 0; i < 60 && !done && g.cogm; i++) {
      const at = await coGms.get(g.space)?.host.refereeFile(name).catch(() => null);
      if (at?.where === 'library') return libraryFile(at.lib);
      if (at?.where === 'table') return path.join(accountDir(local) ?? '', 'tables', g.space.replace(/[^0-9a-f-]/g, ''), at.kind, name);
      await Promise.race([asked, new Promise((r) => setTimeout(r, 2000))]);
    }
  }
  const where = await asked;
  if (where.where === 'library') return libraryFile(where.lib);
  if (where.where === 'table') return path.join(accountDir(context.local) ?? '', 'tables', g.space, where.kind, where.name);
  return null;
}

/** Whether the open account has one of its own files, and one put beside its vault (phase 6: a player's portrait, taken in). */
const hasOwnFile = (local: string) => async (kind: MediaKind, name: string) => {
  const dir = accountDir(local);
  return Boolean(dir) && mediaKind(name) === kind && (await access(path.join(dir!, kind, name)).then(() => true, () => false));
};
const writeOwnFile = (local: string) => async (kind: MediaKind, name: string, bytes: Uint8Array) => {
  const dir = accountDir(local);
  if (!dir || mediaKind(name) !== kind) return;
  const f = path.join(dir, kind, name);
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(`${f}.part`, bytes);
  await rm(f, { force: true });
  await writeFile(f, bytes);
  await rm(`${f}.part`, { force: true });
};

function hostDeps(c: Context, worldId: string) {
  return {
    media: { read: ownFile(c.local), library: libraryByHash, has: hasOwnFile(c.local), write: writeOwnFile(c.local), catalog: (name: string) => catalogOf(accountDir(c.local) ?? '', name) },
    server: c.server,
    account: c.account,
    name: c.name,
    local: c.local,
    vault: () => local.read(c.local),
    mine: intoMine,
    show: (changes: Parameters<typeof showMine>[1]) => showMine(worldId, changes),
    watching: () => playing()?.ownerId === c.local && playing()?.worldId === worldId,
    keep: (s: HostState | null) => void hostKept(c.local).write(s),
    told: tell,
    note: (text: string) => noteOnline(c.local, worldId, text),
    takeOverQuiet: quietSetting(() => local.read(c.local), worldId),
    ...(TEST_QUIET ? { quietAfter: TEST_QUIET } : {}),
  };
}

/**
 * This account is a Co-GM at a table (the GM's roster says so): a TableHost beside its TableGuest, waiting, with the
 * campaign as the table's referee records have it (in memory: it's the GM's, never this account's vault), which Play's
 * window shows here (the GM's view). It runs the table when no computer of the GM's does. No longer a Co-GM: stopped.
 */
function coGmUpkeep() {
  const c = context;
  if (!c) return;
  for (const g of guests.values()) {
    const has = coGms.get(g.space);
    if (g.cogm && g.state.state === 'in' && !has) void startCoGm(c, g);
    else if (has && (!g.cogm || g.state.state !== 'in')) {
      has.host.close();
      coGms.delete(g.space);
      void forgetCoGm(c, g.space);
    }
  }
}
async function forgetCoGm(c: Context, space: string) {
  const kept = (await coGmKept(c.local).read()) ?? {};
  delete kept[space];
  await coGmKept(c.local).write(kept);
}
const startingCoGm = new Set<string>();
async function startCoGm(c: Context, g: TableGuest) {
  if (startingCoGm.has(g.space)) return;
  startingCoGm.add(g.space);
  try {
    const kept = (await coGmKept(c.local).read()) ?? {};
    const vault: VaultFile = { version: 1 };
    const gm = g.gm;
    const worldId = g.worldId;
    const state: HostState = kept[g.space] ?? { space: g.space, worldId, invites: {}, people: {} };
    // (The campaign's own record, as this account's windows have it: with the GM's name, who isn't an account here.)
    const toLocal = (changes: TableChange[]) => renamed(changes.map((x) => (x.collection === 'worlds' && x.record ? { ...x, record: { ...x.record, tabletop: { ...(x.record as { tabletop?: object }).tabletop, gmName: gm.name } } } : x)), c.account.userId, c.local);
    // The files this computer has for the table: this account's own (a map or a track it put on a scene), and the
    // table's kept here (what the GM's computer, or another Co-GM's, put there and a view showed).
    const store = tableStore(c.local, () => g.space);
    const tableFile = (kind: MediaKind, name: string) => (mediaKind(name) === kind ? path.join(accountDir(c.local) ?? '', 'tables', g.space.replace(/[^0-9a-f-]/g, ''), kind, name) : null);
    const media = {
      read: async (kind: MediaKind, name: string) =>
        (await ownFile(c.local)(kind, name)) ??
        (tableFile(kind, name)
          ? await readFile(tableFile(kind, name)!).then(
              (b) => new Uint8Array(b),
              () => null,
            )
          : null),
      library: libraryByHash,
      has: async (kind: MediaKind, name: string) => (await hasOwnFile(c.local)(kind, name)) || (await store.has(kind, name)),
      write: (kind: MediaKind, name: string, bytes: Uint8Array) => store.write(kind, name, bytes),
      fetch: fetchCatalog,
    };
    const host = await TableHost.resume(
      {
        media,
        note: (text) => noteOnline(gm.user, worldId, text),
        server: c.server,
        account: c.account,
        name: gm.name,
        local: gm.user,
        gm,
        vault: () => JSON.parse(JSON.stringify(vault)) as VaultFile,
        mine: (changes) => void applyChanges(vault, JSON.parse(JSON.stringify(changes)) as TableChange[]),
        show: (changes) => showOnline(gm.user, worldId, toLocal(changes)),
        restored: tell,
        keep: (s) => {
          if (!s) return;
          void coGmKept(c.local)
            .read()
            .then((all) => coGmKept(c.local).write({ ...(all ?? {}), [g.space]: s }));
        },
        told: tell,
        watching: () => playing()?.ownerId === gm.user && playing()?.worldId === worldId,
        takeOverQuiet: quietSetting(() => vault, worldId),
        ...(TEST_QUIET ? { quietAfter: TEST_QUIET } : {}),
        loop: { toGuest: (event, audience, session, data) => g.fromHere(event, audience, session, data) },
      },
      state,
    );
    if (context !== c || !g.cogm) return host.close();
    coGms.set(g.space, { host, vault });
    tell();
  } catch (error) {
    if (!(error instanceof CloudError)) console.error('Standing by as Co-GM failed:', error);
  } finally {
    startingCoGm.delete(g.space);
  }
}

let keptGuests: Record<string, GuestState> = {};
function guestDeps(c: Context, space: () => string, worldId: () => string, gm: () => string) {
  return {
    store: tableStore(c.local, space),
    ownMedia: { read: ownFile(c.local) },
    server: c.server,
    account: c.account,
    name: c.name,
    local: c.local,
    keep: (s: GuestState | null) => {
      const { [space()]: _was, ...rest } = keptGuests;
      keptGuests = s ? { ...rest, [s.space]: s } : rest;
      void guestsKept(c.local).write(keptGuests);
    },
    show: (changes: Parameters<typeof showOnline>[2]) => {
      // (A Co-GM's window shows the GM's view, from their own copy of the table's records: that's read again now, and
      // what a player's view says goes no further than their own character.)
      const co = coGms.get(space());
      if (co?.vault.worlds?.[worldId()]) {
        mirrorOnline(gm(), changes);
        co.host.followSoon();
      } else showOnline(gm(), worldId(), changes);
      // (The campaign as published now may have this player in it: a character waiting to be brought goes.)
      bringWaiting();
    },
    correct: (changes: Parameters<typeof showOnline>[2]) => showOnline(gm(), worldId(), changes),
    note: (text: string) => noteOnline(gm(), worldId(), text),
    watching: () => playing()?.ownerId === gm() && playing()?.worldId === worldId(),
    told: tell,
    // (This account a Co-GM whose computer runs the table: its own moves handed to it here.)
    loop: {
      toHost: (body: Record<string, unknown>) => {
        const h = coGms.get(space())?.host;
        if (!h?.referee) return false;
        h.fromHere(c.account.userId, body);
        return true;
      },
      runs: () => Boolean(coGms.get(space())?.host.referee),
    },
  };
}

function guestFor(c: Context, state: GuestState): TableGuest {
  // (The guest's own getters, once it's made: the deps are made before it.)
  let g: TableGuest | null = null;
  g = new TableGuest(
    guestDeps(
      c,
      () => g?.space ?? state.space,
      () => g?.worldId ?? state.card.world,
      () => g?.gm.user ?? state.card.gm.user,
    ),
    state,
  );
  return g;
}

/** The open account's own files (portraits, maps): beside its vault, as its own pictures are. */
function ownFiles(local: string): OwnFiles {
  const file = (kind: MediaKind, name: string) => {
    const dir = accountDir(local);
    return dir && mediaKind(name) === kind ? path.join(dir, kind, name) : null;
  };
  return {
    read: ownFile(local),
    has: async (kind, name) => {
      const f = file(kind, name);
      return Boolean(f) && (await access(f!).then(() => true, () => false));
    },
    write: async (kind, name, bytes) => {
      const f = file(kind, name);
      if (!f) return;
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(`${f}.part`, bytes);
      await rm(f, { force: true });
      await writeFile(f, bytes);
      await rm(`${f}.part`, { force: true });
    },
  };
}

/** The Library's files that come with Ballad: a project says which one it shows, rather than sending it. */
const library: Library = {
  named: libraryByHash,
  read: async (lib) => {
    const f = libraryFile(lib);
    return f ? readFile(f).then((b) => new Uint8Array(b), () => null) : null;
  },
};

/** What projects' sync keeps, as JSON beside the vault (in sync/). Read again only as it starts. */
function syncShelf(dir: string): Shelf {
  const file = (name: string) => path.join(dir, `${name}.json`);
  return {
    read: (name) => readFile(file(name), 'utf8').then((s) => JSON.parse(s) as unknown).catch(() => null),
    write: (name, value) => writeWhole(file(name), JSON.stringify(value)),
    remove: (name) => rm(file(name), { force: true }),
  };
}

/** Your projects' sync (main/sync), for the open account. */
function projectsFor(c: Context): Projects | null {
  const home = accountDir(c.local);
  if (!home) return null;
  const dir = path.join(home, 'sync');
  const mine = () => context === c && activeAccountId() === c.local;
  return new Projects({
    server: c.server,
    account: c.account,
    local: c.local,
    device: hostname().slice(0, 60) || 'Another Computer',
    vault: async () => {
      if (!mine()) return null;
      await flushed();
      const vault = local.read(c.local);
      return vault && Number(vault.version) === VAULT_VERSION ? vault : null;
    },
    stamp: async () => {
      await flushed();
      return stat(path.join(home, 'vault.json')).then((s) => `${s.mtimeMs} ${s.size}`, () => '');
    },
    take: async (changes, mark) => {
      if (!mine()) throw new Error('Another account is open now.');
      return takeSync(changes, mark);
    },
    putBack: (changes) => {
      if (mine()) intoMine(changes);
    },
    safetyCopy: async () => {
      const vault = mine() ? local.read(c.local) : null;
      if (!vault) throw new Error('There’s no vault to copy.');
      await saveSafetyCopy(JSON.stringify(vault), 'sync');
    },
    journal: new SyncJournal(path.join(dir, 'journal')),
    shelf: syncShelf(dir),
    files: ownFiles(c.local),
    library,
    atTable: (project) => host?.worldId === project,
    told: tell,
    ...(TEST_SERVER ? { pace: { soon: 300, between: 1000 } } : {}),
  });
}

/** The tables online the open account has joined here (not ones it's out of), for its other computers. */
const joinedTables = (): JoinedTable[] => [...guests.values()].filter((g) => g.state.state !== 'out').map((g) => ({ id: g.space, invite: g.state.invite, card: g.state.card, updatedAt: '' }));

/** A table another of this account's computers joined: sat at here too (the server knows it's let in, or waiting). */
function joinTable(c: Context, t: JoinedTable) {
  if (guests.has(t.id) || context !== c) return;
  const g = guestFor(c, { space: t.id, invite: t.invite, card: t.card, state: 'waiting', cursor: null, records: {}, own: null, roster: null, seen: null });
  guests.set(g.space, g);
  keptGuests = { ...keptGuests, [g.space]: g.state };
  void guestsKept(c.local).write(keptGuests);
  void g.connect().then(tell, (error: unknown) => console.error('Joining a table online failed:', error));
}

/** A table another of this account's computers left: off it here too. */
function leaveTable(space: string) {
  const g = guests.get(space);
  if (!g) return;
  guests.delete(space);
  void g.leave().finally(tell);
}

/** Characters waiting to be brought to a campaign online (Bring A Character): brought once the player's let in. */
function bringWaiting() {
  for (const g of guests.values()) {
    const pc = g.state.bring;
    if (!pc || g.state.state !== 'in') continue;
    if (bringOnline(pc, g.gm.user, g.worldId) === 'wait') continue;
    g.state.bring = null;
    keptGuests = { ...keptGuests, [g.space]: g.state };
    if (context) void guestsKept(context.local).write(keptGuests);
  }
}

/** Syncs the open account's own things through its Monospace account (phase 5). */
async function startOwn(c: Context) {
  const state = (await ownKept(c.local).read()) ?? freshOwn();
  own = new OwnSync(
    {
      server: c.server,
      account: c.account,
      local: c.local,
      vault: async () => {
        await flushed();
        return local.read(c.local);
      },
      take: (changes) => {
        if (context !== c) return;
        // (The campaign online is the table's: its records come from there, never through the account, so nothing a
        // computer applied and then lost the table before writing can come back this way. Its files still do.)
        const w = host?.worldId;
        fromAccount(w ? changes.filter((x) => !(x.collection === 'worlds' ? x.id === w : (x.record as { worldId?: unknown } | null)?.worldId === w)) : changes);
      },
      putBack: (changes) => {
        if (context !== c) return;
        intoMine(changes);
        const w = host?.referee ? host.worldId : null;
        const online = changes.filter((x) => w && (x.record as { worldId?: unknown } | null)?.worldId === w);
        if (online.length) {
          host!.changed(online);
          showMine(w!, online);
        }
      },
      device: `${c.account.userId} ${DEVICE}`,
      files: ownFiles(c.local),
      library,
      project: async (t, x) => (context === c && (await projects?.putBack(t.name, x))) === true,
      tables: joinedTables,
      // (The campaign online this account runs: its pictures and tracks between the GM's computers, from the one running it.)
      campaigns: () => (host?.referee ? [host.worldId] : []),
      online: () => (host ? [host.worldId] : []),
      joinTable: (t) => joinTable(c, t),
      leaveTable,
      keep: (s) => void ownKept(c.local).write(s),
      // (No room left in the account for this account's own things: said once in the main window; Account Settings shows it.)
      note: noteMain,
      told: () => {
        const now = `${Boolean(own?.recordsFull)} ${own?.left ?? 0}`;
        if (now === ownSaid) return;
        ownSaid = now;
        tell();
      },
    },
    state,
  );
  ownSaid = 'false 0';
  // (Your projects after it: by then it's known here which campaign is at a table online, whose records that one has.)
  const round = async () => {
    await own?.run();
    await findHosted(c);
    if (context !== c) return;
    projects ??= projectsFor(c);
    await projects?.run();
  };
  void round();
  ownEvery = setInterval(() => void round(), OWN_EVERY);
  ownEvery.unref?.();
}

/**
 * A table this account runs from another of its computers (phase 6): found through the server (a table it's the GM
 * of, and what that computer keeps for the next, sealed with the account key), once this computer has its campaign
 * (it comes through the account). It waits here, read-only, while the other runs it; Play opened here takes it over.
 */
let finding = false;
/** Whether the open account's own records were full at the last sync, and how many of its files didn't fit (the windows are told when that changes). */
let ownSaid = 'false 0';
async function findHosted(c: Context) {
  if (host || finding || context !== c) return;
  finding = true;
  try {
    const mine = (await c.server.spaces()).filter((s) => s.role === 'gm' && s.admitted);
    for (const s of mine) {
      const ledger = await readLedger(c.server, c.account, s.id, null);
      const said = ledger?.state as Partial<HostState> | undefined;
      if (!said || typeof said.worldId !== 'string' || typeof said.people !== 'object' || typeof said.invites !== 'object') continue;
      await flushed();
      // (The campaign comes from the table's own records, as its last write left it: TableHost takes it in.)
      if (host || context !== c) continue;
      const state: HostState = { space: s.id, worldId: said.worldId, invites: said.invites ?? {}, people: said.people ?? {}, ...(said.files ? { files: said.files } : {}), ...(said.taken ? { taken: said.taken } : {}) };
      host = await TableHost.resume(hostDeps(c, state.worldId), state);
      // (Play already open on it here: this computer takes over.)
      if (playing()?.ownerId === c.local && playing()?.worldId === state.worldId) void host.takeOver().then(tell);
      tell();
      break;
    }
  } catch (error) {
    if (!(error instanceof CloudError)) console.error('Looking for a table of yours online failed:', error);
  } finally {
    finding = false;
  }
}

/** Stops everything online here (signed out, another account opened, quitting). What's kept stays. */
function stopAll() {
  own?.close();
  own = null;
  projects?.close();
  projects = null;
  if (ownEvery) clearInterval(ownEvery);
  ownEvery = null;
  host?.close();
  host = null;
  for (const g of guests.values()) g.close();
  guests.clear();
  for (const x of coGms.values()) x.host.close();
  coGms.clear();
  context = null;
}

/** Starts again for whichever account is open now: its campaign online (if it has one), and the ones it joined. */
export async function restartOnline(): Promise<void> {
  stopAll();
  const c = await contextNow().catch(() => null);
  if (!c) return tell();
  context = c;
  keptGuests = (await guestsKept(c.local).read()) ?? {};
  for (const state of Object.values(keptGuests)) {
    const g = guestFor(c, state);
    guests.set(state.space, g);
    void g.connect().catch((error: unknown) => console.error('Joining a table online failed:', error));
  }
  await startOwn(c);
  const kept = await hostKept(c.local).read();
  if (kept) {
    await flushed();
    host = await TableHost.resume(hostDeps(c, kept.worldId), kept).catch((error: unknown) => {
      console.error('Putting the campaign online again failed:', error);
      return null;
    });
  }
  tell();
}

/** Starts it, and again whenever the Monospace account changes; tells the table what's online. */
export function startOnline(): void {
  setOnline({
    joined: () =>
      [...guests.values()].map((g) => ({
        gm: g.gm,
        worldId: g.worldId,
        state: g.state,
        // (A Co-GM's: the campaign as the table's referee records have it, the GM's view.)
        vault: () => {
          const x = coGms.get(g.space);
          if (!x?.vault.worlds?.[g.worldId] || !context) return g.vault();
          const world = x.vault.worlds[g.worldId] as { tabletop?: Record<string, unknown> };
          return renamed({ ...x.vault, worlds: { ...x.vault.worlds, [g.worldId]: { ...world, tabletop: { ...world.tabletop, gmName: g.gm.name } } } } as VaultFile, context.account.userId, context.local);
        },
        intend: (intent: Parameters<TableGuest['intend']>[0]) => g.intend(intent),
        asGm: () => g.cogm && Boolean(coGms.get(g.space)?.vault.worlds?.[g.worldId]),
        owed: () => g.owed(),
        // Off the table: what's waiting (leaving the campaign) goes first.
        leave: () => {
          guests.delete(g.space);
          void g.leave().finally(() => {
            tell();
            // (Off this table on the player's other computers too.)
            own?.soon(0);
          });
        },
      })),
    changed: (changes) => host?.changed(changes),
    // Whoever's at the table hears at once that Play's window opened or closed here.
    playingChanged: () => {
      for (const g of guests.values()) g.sayHere();
      // (Play opened here on the GM's campaign online, run by another of their computers: this one takes over, phase 6.)
      const p = playing();
      if (host && !host.referee && context && p?.ownerId === context.local && p.worldId === host.worldId) void host.takeOver().then(tell, () => {});
      host?.beat();
      tell();
    },
    standby: (worldId: string) => Boolean(host && host.worldId === worldId && !host.referee),
    ownChanged: () => {
      own?.soon();
      projects?.soon();
    },
  });
  setOnlineMedia(fileFor);
  onAccount(() => void restartOnline());
  void restartOnline();
  // Quitting: each table hears that this computer is going (an idle table says "here" only every few minutes, so its
  // silence would take that long to tell), given a moment to get out; then everything stops.
  let leaving = false;
  app.on('before-quit', (event) => {
    if (leaving || (!host?.referee && ![...coGms.values()].some((x) => x.host.referee) && ![...guests.values()].some((g) => g.connected))) return stopAll();
    leaving = true;
    event.preventDefault();
    const byes = [host?.quit(), ...[...coGms.values()].map((x) => x.host.quit()), ...[...guests.values()].map((g) => g.quit())];
    void Promise.race([Promise.allSettled(byes), new Promise((r) => setTimeout(r, GOODBYE_MOST))]).then(() => {
      stopAll();
      app.quit();
    });
  });
}

const why = (e: unknown): string => {
  if (e instanceof CloudError) {
    if (e.why === 'offline') return 'The cloud can’t be reached. Check your connection and try again.';
    if (e.why === 'gone') return 'This invite has stopped working: ask your GM for a new one.';
    if (e.why === 'denied') return 'That isn’t yours to do.';
  }
  return e instanceof Error ? e.message : String(e);
};
const answer = async <T>(work: () => Promise<T>): Promise<OnlineAnswer<T>> => {
  try {
    return { ok: true, value: await work() };
  } catch (e) {
    return { ok: false, message: why(e) };
  }
};
const needed = (): Context => {
  if (!context) throw new Error('Sign in to your Monospace account in Account Settings (and link it to this account) to play online.');
  return context;
};

function campaignState(worldId: string): OnlineCampaign {
  if (!context) return { available: false, why: TEST_SERVER ? 'Starting…' : 'Sign in to your Monospace account in Account Settings to put a campaign online.', online: false, people: [], invites: 0 };
  if (!host || host.worldId !== worldId) return { available: true, why: host ? 'Another of your campaigns is online: one at a time.' : null, online: false, people: [], invites: 0 };
  return { available: true, why: null, online: true, ...host.status(), room: hostRoom };
}

/** The table's room, as last asked (the Online card shows it; asked again whenever it looks). */
let hostRoom: OnlineCampaign['room'] = null;
async function campaignStateNow(worldId: string): Promise<OnlineCampaign> {
  if (host && host.worldId === worldId) hostRoom = await host.room().catch(() => hostRoom);
  return campaignState(worldId);
}

/** The page's calls (window.api.table.online), by name. */
export async function onlineCall(call: unknown, a: unknown, b: unknown): Promise<unknown> {
  const worldId = typeof a === 'string' ? a : '';
  switch (call) {
    case 'state':
      return campaignStateNow(worldId);
    case 'start':
      return answer(async () => {
        const c = needed();
        if (host && host.worldId !== worldId) throw new Error('Another of your campaigns is online: take it offline first (one at a time).');
        if (!host) {
          await flushed();
          if (!local.read(c.local)?.worlds?.[worldId]) throw new Error('That campaign isn’t there.');
          host = await TableHost.start(hostDeps(c, worldId), worldId);
        }
        tell();
        // (The campaign, to the account: another of the GM's computers can take the table over from it.)
        own?.soon(0);
        return campaignState(worldId);
      });
    case 'takeOver':
      return answer(async () => {
        // (A Co-GM's computer: it runs the table for the GM now.)
        const co = [...coGms.values()].find((x) => x.host.worldId === worldId);
        if (co && (!host || host.worldId !== worldId)) {
          await co.host.takeOver();
          tell();
          return campaignState(worldId);
        }
        if (!host || host.worldId !== worldId) throw new Error('That campaign isn’t online.');
        await host.takeOver();
        tell();
        return campaignState(worldId);
      });
    case 'stop':
      return answer(async () => {
        if (host?.worldId === worldId) await host.stop();
        host = null;
        tell();
        // (Its records are its project's again.)
        projects?.soon(0);
        return null;
      });
    case 'coGm':
      return answer(async () => {
        if (!host || host.worldId !== worldId) throw new Error('Put the campaign online first.');
        const [user, on] = Array.isArray(b) ? (b as [unknown, unknown]) : [null, null];
        if (typeof user !== 'string' || typeof on !== 'boolean') throw new Error('Who?');
        await host.setCoGm(user, on);
        tell();
        return campaignState(worldId);
      });
    case 'remove':
      return answer(async () => {
        // A Co-GM takes a player out of the campaign (so off the table): a change to the campaign's players, sent like
        // any of theirs to the computer that runs the table, which judges it (the GM's Table Settings, never a Co-GM).
        const c = needed();
        const [world, user] = Array.isArray(b) ? (b as [unknown, unknown]) : [null, null];
        const g = [...guests.values()].find((x) => x.gm.user === a && x.worldId === world && x.state.state === 'in');
        const record = g && (coGms.get(g.space)?.vault.worlds?.[g.worldId] as { tabletop?: { members?: { accountId: string }[] } } | undefined);
        if (!g || !g.cogm || !record || typeof user !== 'string') throw new Error('Only a Co-GM at that table can do this.');
        const who = renamed(user, c.local, c.account.userId);
        const members = (record.tabletop?.members ?? []).filter((m) => m.accountId !== who);
        g.intend(tableMessage({ type: 'changes', from: c.local, ownerId: g.gm.user, changes: [{ collection: 'worlds', id: g.worldId, record: { ...record, tabletop: { ...record.tabletop, members }, updatedAt: new Date().toISOString() } }] }));
        return null;
      });
    case 'invite':
      return answer(async () => {
        if (!host || host.worldId !== worldId) throw new Error('Put the campaign online first.');
        const name = String(local.read(needed().local)?.worlds?.[worldId]?.name ?? '') || 'Untitled Campaign';
        const link = await host.invite(name);
        tell();
        return link;
      });
    case 'replaceInvites':
      return answer(async () => {
        if (!host || host.worldId !== worldId) throw new Error('Put the campaign online first.');
        const name = String(local.read(needed().local)?.worlds?.[worldId]?.name ?? '') || 'Untitled Campaign';
        const link = await host.replaceInvites(name);
        tell();
        return link;
      });
    case 'keepInvites':
      if (host && host.worldId === worldId) host.keepInvites();
      return null;
    case 'peek':
      return answer(async () => (await peekInvite(needed().server, a)).offer);
    case 'join':
      return answer(async (): Promise<JoinedCampaign> => {
        const c = needed();
        const deps = guestDeps(c, () => '', () => '', () => '');
        const joined = await TableGuest.join(deps, a);
        // Bring A Character: brought once the GM's computer lets them in (Join Without One: none).
        joined.state.bring = typeof b === 'string' && b ? b : null;
        const g = guestFor(c, joined.state);
        joined.close();
        guests.set(g.space, g);
        keptGuests = { ...keptGuests, [g.space]: g.state };
        void guestsKept(c.local).write(keptGuests);
        await g.connect();
        tell();
        own?.soon(0);
        return g.summary();
      });
    case 'joined':
      return [...guests.values()].map((g) => g.summary());
    case 'here': {
      const g = [...guests.values()].find((x) => x.gm.user === a && x.worldId === b);
      if (g) {
        const co = coGms.get(g.space)?.host;
        return { online: true, gmHere: g.gmHere(), state: g.state.state, connected: g.connected, people: g.people(), waiting: g.state.outbox?.length ?? 0, clock: g.offset, ...(g.cogm ? { cogm: true, running: Boolean(co?.referee), removes: coGmsRemove((coGms.get(g.space)?.vault.worlds?.[g.worldId] as { tabletop?: { table?: unknown } } | undefined)?.tabletop?.table) } : {}) } satisfies OnlineHere;
      }
      // The GM's own campaign, online: who's at the table, and the server's clock (the music they start goes by it).
      if (host && context && a === context.local && b === host.worldId) return { online: false, hosting: true, standby: !host.referee, gmHere: true, state: null, connected: true, people: host.people(), waiting: 0, clock: host.offset } satisfies OnlineHere;
      const here: OnlineHere = { online: typeof a === 'string' && isOnline(a), gmHere: false, state: null };
      return here;
    }
    case 'own':
      return { full: Boolean(own?.recordsFull) } satisfies OwnSyncHere;
    case 'syncOwn':
      return answer(async (): Promise<OwnSyncHere> => {
        needed();
        await own?.run(true);
        return { full: Boolean(own?.recordsFull) };
      });
    case 'storage':
      return answer(storageHere);
    case 'keepPreview':
      return answer(() => needed().server.keepPreview(daysOf(a), appOf(b)));
    case 'setKeep':
      return answer(async () => {
        await needed().server.setKeep(daysOf(a), appOf(b));
        roomAgain();
        return storageHere();
      });
    case 'emptyTrash':
      return answer(async () => {
        await needed().server.emptyTrash(appOf(a), b === null || b === undefined ? null : idsOf(b));
        roomAgain();
        return storageHere();
      });
    case 'restoreFiles':
      return answer(async () => {
        await needed().server.askRestore(idsOf(a));
        // (Ballad's own, now; another app's wait for it.)
        await own?.run(true);
        return storageHere();
      });
    case 'cancelRestore':
      return answer(async () => {
        await needed().server.cancelRestore(idsOf(a));
        return storageHere();
      });
    case 'saveTrashed':
      return answer(async (): Promise<boolean> => {
        const c = needed();
        const t = (await c.server.trash()).find((x) => x.id === a);
        const file = t && (await own?.copyOf(t));
        if (!file) throw new Error('That file isn’t there any more, or it couldn’t be opened.');
        const at = await dialog.showSaveDialog({ title: 'Save A Copy', defaultPath: path.join(app.getPath('downloads'), file.name) });
        if (at.canceled || !at.filePath) return false;
        await writeFile(at.filePath, file.bytes);
        return true;
      });
    case 'sync':
      return syncHere();
    case 'syncDetail':
      return answer(() => syncing().detail(worldId));
    case 'syncSet':
      return synced((p) => p.set(worldId, b === true));
    case 'syncAll':
      return synced((p) => p.setAll(a === true));
    case 'syncMedia':
      return synced((p) => p.setMedia(worldId, b === true));
    case 'syncRemove':
      return synced((p) => p.remove(worldId));
    case 'syncUndo':
      return answer(() => syncing().undo(worldId));
    case 'syncNow':
      return synced((p) => p.run());
    default:
      return null;
  }
}

// ── Your projects on your computers (Settings → Sync, and a project's own) ──

const SIGN_IN = 'Sign in to your Monospace account in Account Settings to sync your projects between your computers.';
function syncing(): Projects {
  if (!context) throw new Error(TEST_SERVER ? 'Starting…' : SIGN_IN);
  if (!projects) throw new Error('Connecting to your Monospace account. Try again in a moment.');
  return projects;
}
async function syncHere(): Promise<SyncHere> {
  if (!context || !projects) return { available: false, why: context ? 'Connecting to your Monospace account…' : TEST_SERVER ? 'Starting…' : SIGN_IN, all: false, projects: [] };
  return projects.here(local.read(context.local));
}
const synced = (work: (p: Projects) => Promise<unknown>) =>
  answer(async () => {
    await work(syncing());
    return syncHere();
  });

// ── The account's cloud storage (the Storage page) ──────────────────────────

const daysOf = (v: unknown): number | null => {
  if (v !== null && !KEEP_DAYS.includes(v as (typeof KEEP_DAYS)[number])) throw new Error('How many days?');
  return v as number | null;
};
const appOf = (v: unknown): string | null => {
  if (v !== null && (typeof v !== 'string' || !/^[a-z]{1,20}$/.test(v))) throw new Error('Which app?');
  return v;
};
const idsOf = (v: unknown): string[] => {
  if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x))) throw new Error('Which files?');
  return v as string[];
};

async function storageHere(): Promise<StorageHere> {
  if (!context) throw new Error(TEST_SERVER ? 'Starting…' : 'Sign in to your Monospace account in Account Settings to see your cloud storage.');
  const { server } = context;
  const [use, trash] = await Promise.all([server.storage(), server.trash()]);
  const names = (await own?.names(trash)) ?? new Map();
  return {
    use,
    trash: trash.map(({ note: _note, ...t }) => ({ ...t, what: names.get(t.id) ?? null, stuck: Boolean(t.restoring && own?.nowhere.has(t.id)) })),
    left: (own?.left ?? 0) + (projects?.left ?? 0),
  };
}

/** The trash was emptied: what didn't fit before is tried again, the account's own files and the table's. */
function roomAgain() {
  own?.roomAgain();
  projects?.roomAgain();
  host?.roomAgain();
}
