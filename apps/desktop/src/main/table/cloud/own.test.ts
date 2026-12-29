/**
 * A player's own things on two computers of theirs (docs/shared-table.md,
 * phase 5), through a cloud in memory (fakeServer.ts): their characters
 * (portraits too), journals, maps and creatures go from one to the other,
 * sealed with their account key; changes made on both come together record
 * by record (the newer wins; a journal page changed on both keeps the one
 * that lost as a revision); deletes are seen, never inferred from what's
 * missing; it works offline and syncs when the cloud's back; the tables they
 * joined go too; and a campaign's records never go at all.
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { makeAccount, openRecord, type Account } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { applyChanges, type VaultFile } from '../transport';
import { FakeTableCloud } from './fakeServer';
import { OWN_FULL_NOTE } from '../../../shared/table/online';
import { canon, CONFLICT_LABEL, freshOwn, OWN_FULL_RETRY, OwnSync, owned, type JoinedTable, type OwnDeps, type OwnFiles, type OwnState } from './own';
import { CloudError, type TableServer } from './server';

const SAM_USER = '22222222-2222-4222-8222-222222222222';
const png = (n = 2000) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(n)]);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const T0 = '2026-12-20T10:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();

const portrait = `${randomUUID()}.png`;
const mapPicture = `${randomUUID()}.png`;
const base = { createdAt: T0, updatedAt: T0, deletedAt: null };

/** Sam's laptop: Kael (theirs, in no campaign, a portrait), his journal, his map and an owlbear he met; and a campaign Sam runs, which is theirs as its GM, not as a player. */
function laptopVault(local: string): VaultFile {
  return {
    version: 6,
    worlds: { w9: { id: 'w9', name: 'Sam Runs This', section: 'tabletop', tabletop: { members: [{ accountId: 'ali' }] } as never } },
    pcs: {
      kael: { id: 'kael', ...base, worldId: null, mine: true, ownerAccountId: local, name: 'Kael', hp: 30, image: portrait, schedule: [{ id: 's1', at: '2027-01-02' }] },
      party: { id: 'party', ...base, worldId: 'w9', mine: false, ownerAccountId: 'ali', name: 'Ali’s Rogue', hp: 22 },
      mineAtHome: { id: 'mineAtHome', ...base, worldId: 'w9', mine: true, name: 'A GM’s Own Hero', hp: 10 },
      starter: { id: 'starter', ...base, worldId: null, mine: true, name: 'Wren Ashdown', sample: true },
    },
    books: { j1: { id: 'j1', ...base, worldId: '', title: 'Journal', audience: 'player', characterId: 'kael' }, log: { id: 'log', ...base, worldId: 'w9', title: 'Session Log' } },
    parts: { p1: { id: 'p1', ...base, bookId: 'j1', title: 'Arc 1' }, gp: { id: 'gp', ...base, bookId: 'log', title: 'Act 1' } },
    scenes: {
      e1: { id: 'e1', ...base, bookId: 'j1', partId: 'p1', title: 'The Road', text: 'We set out at dawn.', content: [], words: 5 },
      gs: { id: 'gs', ...base, bookId: 'log', partId: 'gp', title: 'Secret', text: 'The duke is the dragon.', content: [], words: 5 },
    },
    maps: { m1: { id: 'm1', ...base, worldId: null, characterId: 'kael', name: 'Kael’s Sketch', image: mapPicture, width: 1, height: 1, pins: [], order: 0 }, gm: { id: 'gm', ...base, worldId: 'w9', characterId: null, name: 'The Dungeon', image: '', pins: [] } },
    monsters: { o1: { id: 'o1', ...base, worldId: null, characterId: 'kael', name: 'Owlbear I Met', ac: 13 }, gob: { id: 'gob', ...base, worldId: 'w9', name: 'Goblin Boss', ac: 17 } },
    boards: { b1: { id: 'b1', worldId: 'w9', title: 'The twist' } },
  };
}

/** One of Sam's computers: its vault (its own local account), its files, and its sync. */
type Computer = { local: string; vault: VaultFile; files: Map<string, Uint8Array>; sync: OwnSync; tables: JoinedTable[]; joined: string[]; left: string[]; kept: OwnState | null };

function computer(cloud: FakeTableCloud, account: Account, local: string, vault: VaultFile, files = new Map<string, Uint8Array>(), server: TableServer = cloud.as(account.userId), more: Partial<OwnDeps> = {}): Computer {
  const c: Computer = { local, vault, files, tables: [], joined: [], left: [], kept: null, sync: null as never };
  const store: OwnFiles = {
    read: async (kind, name) => files.get(`${kind}/${name}`) ?? null,
    has: async (kind, name) => files.has(`${kind}/${name}`),
    write: async (kind, name, bytes) => void files.set(`${kind}/${name}`, new Uint8Array(bytes)),
  };
  c.sync = new OwnSync(
    {
      server,
      account,
      local,
      vault: async () => copy(c.vault),
      take: (changes: TableChange[]) => void applyChanges(c.vault, copy(changes)),
      files: store,
      tables: () => c.tables,
      joinTable: (t) => {
        c.joined.push(t.id);
        c.tables.push(t);
      },
      leaveTable: (space) => {
        c.left.push(space);
        c.tables = c.tables.filter((t) => t.id !== space);
      },
      keep: (s) => (c.kept = copy(s)),
      putBack: (changes) => void applyChanges(c.vault, copy(changes)),
      device: local,
      now: () => Date.parse(at(100)),
      ...more,
    },
    freshOwn(),
  );
  return c;
}

/** Everything the account holds of Sam's, opened with their key: each record's collection and id (and what it says). */
async function inAccount(cloud: FakeTableCloud, account: Account): Promise<{ c: string; id: string; r: Record<string, unknown> | null }[]> {
  const out = [];
  for (const row of cloud.own.get(account.userId)?.values() ?? []) {
    const plain = await openRecord(row.sealed, new Map([[1, account.accountKey]]), { space: `own:${account.userId}`, id: row.id, epoch: 1 });
    assert.ok(plain, 'every record opens with the account key');
    out.push(JSON.parse(new TextDecoder().decode(plain)) as { c: string; id: string; r: Record<string, unknown> | null });
  }
  return out;
}

const rec = (v: VaultFile, collection: string, id: string) => (v[collection] as Record<string, Record<string, unknown>> | undefined)?.[id];

async function pair() {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  const laptop = computer(cloud, account, 'sam-laptop', laptopVault('sam-laptop'), new Map([[`maps/${portrait}`, png()], [`maps/${mapPicture}`, png(5000)]]));
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 });
  return { cloud, account, laptop, desktop };
}

test('what\'s theirs: their characters, each one\'s journal, maps and creatures; never a campaign\'s records, nor the starter character every computer has', () => {
  const keys = [...owned(laptopVault('sam')).keys()].sort();
  assert.deepEqual(keys, ['books/j1', 'maps/m1', 'monsters/o1', 'parts/p1', 'pcs/kael', 'scenes/e1']);
});

test('two computers of one player: characters, journals, portraits, maps and creatures go from one to the other, sealed; the GM\'s things never', async () => {
  const { cloud, account, laptop, desktop } = await pair();
  await laptop.sync.run();
  assert.equal(laptop.sync.ok, true);
  await desktop.sync.run();
  // On the desktop: Kael, played by the desktop's own local account, with everything that's his.
  assert.deepEqual(rec(desktop.vault, 'pcs', 'kael'), { ...rec(laptop.vault, 'pcs', 'kael'), ownerAccountId: 'sam-desktop' });
  for (const [c, id] of [['books', 'j1'], ['parts', 'p1'], ['scenes', 'e1'], ['maps', 'm1'], ['monsters', 'o1']] as const) assert.deepEqual(rec(desktop.vault, c, id), rec(laptop.vault, c, id), `${c}/${id}`);
  // Their portrait and map picture: the same bytes, fetched and checked.
  assert.deepEqual(desktop.files.get(`maps/${portrait}`), laptop.files.get(`maps/${portrait}`));
  assert.deepEqual(desktop.files.get(`maps/${mapPicture}`), laptop.files.get(`maps/${mapPicture}`));
  // Nothing of the campaign Sam runs: not its party, its log, its map or creature, its boards; not on the desktop, not in the account.
  for (const [c, id] of [['pcs', 'party'], ['pcs', 'mineAtHome'], ['books', 'log'], ['scenes', 'gs'], ['maps', 'gm'], ['monsters', 'gob'], ['boards', 'b1'], ['worlds', 'w9']] as const) assert.equal(rec(desktop.vault, c, id), undefined, `${c}/${id}`);
  const held = await inAccount(cloud, account);
  assert.deepEqual(held.map((h) => `${h.c}/${h.id}`).sort(), ['books/j1', 'maps/m1', 'monsters/o1', 'parts/p1', 'pcs/kael', 'scenes/e1']);
  // Online, a character is played by the Monospace account (each computer puts its own local account back).
  assert.equal(held.find((h) => h.c === 'pcs')!.r!.ownerAccountId, SAM_USER);
  // The server holds only sealed bytes: no name, no words, no picture.
  const wire = JSON.stringify([...cloud.own.get(SAM_USER)!.values()].map((r) => Buffer.from(r.sealed).toString('latin1')));
  for (const plain of ['Kael', 'dawn', 'Owlbear', 'kael']) assert.ok(!wire.includes(plain), plain);
  for (const [, sealed] of cloud.ownFiles.get(SAM_USER)!) assert.ok(!Buffer.from(sealed).includes(Buffer.from(laptop.files.get(`maps/${portrait}`)!.subarray(8, 40))));
  // Nothing went twice: a run with nothing changed sends nothing.
  const calls = cloud.calls.length;
  await laptop.sync.run();
  await desktop.sync.run();
  assert.deepEqual(cloud.calls.slice(calls).filter((c) => /pushOwn|putOwnFile/.test(c)), []);
});

test('a change on one computer shows on the other; a character made on the other comes back', async () => {
  const { laptop, desktop } = await pair();
  await laptop.sync.run();
  await desktop.sync.run();
  (desktop.vault.pcs as Record<string, Record<string, unknown>>).kael = { ...rec(desktop.vault, 'pcs', 'kael')!, hp: 12, updatedAt: at(5) };
  (desktop.vault.pcs as Record<string, Record<string, unknown>>).zed = { id: 'zed', ...base, worldId: null, mine: true, ownerAccountId: 'sam-desktop', name: 'Zed' };
  await desktop.sync.run();
  await laptop.sync.run();
  assert.equal(rec(laptop.vault, 'pcs', 'kael')!.hp, 12);
  assert.equal(rec(laptop.vault, 'pcs', 'zed')!.ownerAccountId, 'sam-laptop');
  // What's the laptop's own (Kael's calendar) went and came as it was.
  assert.deepEqual(rec(laptop.vault, 'pcs', 'kael')!.schedule, [{ id: 's1', at: '2027-01-02' }]);
});

test('offline edits on both computers: record by record the newer wins; a journal page changed on both keeps the loser as a revision', async () => {
  const { cloud, laptop, desktop } = await pair();
  await laptop.sync.run();
  await desktop.sync.run();
  cloud.down = true;
  const pcs = (c: Computer) => c.vault.pcs as Record<string, Record<string, unknown>>;
  const scenes = (c: Computer) => c.vault.scenes as Record<string, Record<string, unknown>>;
  const monsters = (c: Computer) => c.vault.monsters as Record<string, Record<string, unknown>>;
  // The laptop, offline: Kael hurt (earlier), the journal page rewritten (later).
  pcs(laptop).kael = { ...pcs(laptop).kael!, hp: 5, updatedAt: at(1) };
  scenes(laptop).e1 = { ...scenes(laptop).e1!, text: 'We set out at dawn, and the rain came.', updatedAt: at(3) };
  // The desktop, offline: Kael renamed (later), the same page rewritten (earlier), the owlbear's AC (only here).
  pcs(desktop).kael = { ...pcs(desktop).kael!, name: 'Kael the Bold', updatedAt: at(2) };
  scenes(desktop).e1 = { ...scenes(desktop).e1!, text: 'We left at noon.', updatedAt: at(2) };
  monsters(desktop).o1 = { ...monsters(desktop).o1!, ac: 15, updatedAt: at(2) };
  await laptop.sync.run();
  assert.equal(laptop.sync.ok, false, 'offline: nothing goes, nothing is lost');
  cloud.down = false;
  await laptop.sync.run();
  await desktop.sync.run();
  await laptop.sync.run();
  for (const c of [laptop, desktop]) {
    // Kael: the desktop's (newer) whole; the page: the laptop's (newer); the owlbear: the desktop's (only there).
    assert.equal(pcs(c).kael!.name, 'Kael the Bold', c.local);
    assert.equal(pcs(c).kael!.hp, 30, c.local);
    assert.equal(scenes(c).e1!.text, 'We set out at dawn, and the rain came.', c.local);
    assert.equal(monsters(c).o1!.ac, 15, c.local);
    // The desktop's words, kept as a revision of the page (on both computers: a revision is the journal's too).
    const kept = Object.values((c.vault.revisions ?? {}) as Record<string, Record<string, unknown>>).filter((r) => r.sceneId === 'e1');
    assert.deepEqual(kept.map((r) => [r.text, r.label, r.automatic]), [['We left at noon.', CONFLICT_LABEL, false]], c.local);
  }
  // And the other way: the desktop's newer page wins, the laptop keeps its own words as a revision.
  scenes(laptop).e1 = { ...scenes(laptop).e1!, text: 'Laptop words.', updatedAt: at(10) };
  scenes(desktop).e1 = { ...scenes(desktop).e1!, text: 'Desktop words.', updatedAt: at(11) };
  await laptop.sync.run();
  await desktop.sync.run();
  await laptop.sync.run();
  for (const c of [laptop, desktop]) {
    assert.equal(scenes(c).e1!.text, 'Desktop words.', c.local);
    assert.ok(Object.values(c.vault.revisions as Record<string, Record<string, unknown>>).some((r) => r.text === 'Laptop words.' && r.label === CONFLICT_LABEL), c.local);
  }
});

test('two computers writing at once: the second is refused, pulls, settles, and goes again', async () => {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  const laptop = computer(cloud, account, 'sam-laptop', laptopVault('sam-laptop'), new Map([[`maps/${portrait}`, png()], [`maps/${mapPicture}`, png(5000)]]));
  // The desktop's server: the laptop writes just before the desktop does (after the desktop looked).
  const real = cloud.as(SAM_USER);
  let between: (() => Promise<void>) | null = null;
  const refused: string[][] = [];
  const server = new Proxy(real, {
    get: (t, k: keyof TableServer) =>
      k === 'pushOwn'
        ? async (list: Parameters<TableServer['pushOwn']>[0]) => {
            const first = between;
            between = null;
            await first?.();
            const answer = await real.pushOwn(list);
            refused.push(answer.refused);
            return answer;
          }
        : t[k],
  });
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 }, new Map(), server);
  await laptop.sync.run();
  await desktop.sync.run();
  const pcs = (c: Computer) => c.vault.pcs as Record<string, Record<string, unknown>>;
  pcs(laptop).kael = { ...pcs(laptop).kael!, hp: 1, updatedAt: at(7) };
  pcs(desktop).kael = { ...pcs(desktop).kael!, hp: 2, updatedAt: at(8) };
  refused.length = 0;
  between = () => laptop.sync.run();
  await desktop.sync.run();
  assert.equal(refused[0]!.length, 1, 'the desktop was refused once (the laptop wrote first)');
  assert.deepEqual(refused.slice(1).flat(), [], 'then went again');
  await laptop.sync.run();
  for (const c of [laptop, desktop]) assert.equal(pcs(c).kael!.hp, 2, c.local);
});

test('deletes are seen, never inferred: a record deleted forever goes as a word saying so; a new computer with nothing deletes nothing', async () => {
  const { cloud, account, laptop, desktop } = await pair();
  await laptop.sync.run();
  await desktop.sync.run();
  // A new computer, empty: it takes everything, and sends no deletions.
  const third = computer(cloud, account, 'sam-third', { version: 6 });
  await third.sync.run();
  assert.equal(rec(third.vault, 'maps', 'm1')!.name, 'Kael’s Sketch');
  assert.ok((await inAccount(cloud, account)).every((h) => h.r !== null));
  // The owlbear to the Trash (a record like any other), the map deleted forever.
  (laptop.vault.monsters as Record<string, Record<string, unknown>>).o1 = { ...rec(laptop.vault, 'monsters', 'o1')!, deletedAt: at(4), updatedAt: at(4) };
  delete (laptop.vault.maps as Record<string, unknown>).m1;
  await laptop.sync.run();
  await desktop.sync.run();
  await third.sync.run();
  for (const c of [desktop, third]) {
    assert.equal(rec(c.vault, 'monsters', 'o1')!.deletedAt, at(4), c.local);
    assert.equal(rec(c.vault, 'maps', 'm1'), undefined, c.local);
  }
  assert.deepEqual((await inAccount(cloud, account)).find((h) => h.c === 'maps')!.r, null);
  // A character that stops being theirs here (put in a campaign of this account's own) stops syncing: never deleted elsewhere.
  (laptop.vault.pcs as Record<string, Record<string, unknown>>).kael = { ...rec(laptop.vault, 'pcs', 'kael')!, worldId: 'w9', updatedAt: at(9) };
  await laptop.sync.run();
  await desktop.sync.run();
  assert.equal(rec(desktop.vault, 'pcs', 'kael')!.name, 'Kael');
});

test('the tables they joined go too: sat at on the other computer, and left there when they leave', async () => {
  const { laptop, desktop } = await pair();
  const table: JoinedTable = { id: randomUUID(), invite: randomUUID(), card: { world: 'w1', campaign: 'The Sunken Lantern', gm: { user: 'gwen', name: 'Gwen', key: 'k', sign: 's' } }, updatedAt: '' };
  laptop.tables.push(table);
  await laptop.sync.run();
  await desktop.sync.run();
  assert.deepEqual(desktop.joined, [table.id]);
  assert.equal(canon(desktop.tables[0]), canon(table));
  laptop.tables = [];
  await laptop.sync.run();
  await desktop.sync.run();
  assert.deepEqual(desktop.left, [table.id]);
});

test('a record that doesn\'t open with the account key, or is put in another\'s place, is never taken', async () => {
  const { cloud, laptop, desktop } = await pair();
  await laptop.sync.run();
  const rows = [...cloud.own.get(SAM_USER)!.values()];
  // The server swaps two records' places, and makes one up.
  const [a, b] = rows;
  cloud.own.get(SAM_USER)!.set(a!.id, { ...a!, sealed: b!.sealed, version: a!.version + 1, tx: 999 });
  cloud.own.get(SAM_USER)!.set('f'.repeat(32), { id: 'f'.repeat(32), sealed: new Uint8Array(64), version: 1, tx: 1000 });
  await desktop.sync.run();
  const taken = ['pcs', 'books', 'parts', 'scenes', 'maps', 'monsters'].reduce((n, c) => n + Object.keys((desktop.vault[c] ?? {}) as object).length, 0);
  assert.equal(taken, rows.length - 1);
});

test('a portrait that wasn\'t on the computer when its character went goes once it is', async () => {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  const laptop = computer(cloud, account, 'sam-laptop', laptopVault('sam-laptop'), new Map());
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 });
  await laptop.sync.run();
  await desktop.sync.run();
  assert.equal(rec(desktop.vault, 'pcs', 'kael')!.image, portrait);
  assert.equal(desktop.files.size, 0);
  assert.ok(desktop.sync.missing === 0, 'nothing to fetch: the record says no file went');
  laptop.files.set(`maps/${portrait}`, png());
  await laptop.sync.run();
  await desktop.sync.run();
  assert.deepEqual(desktop.files.get(`maps/${portrait}`), laptop.files.get(`maps/${portrait}`));
});

test('the account’s own records full: said once, tried again only every few minutes (Try Again at once), and syncing again once something’s deleted', async () => {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  let clock = Date.parse(at(100));
  const notes: string[] = [];
  const vault = laptopVault('sam-laptop');
  const sync = new OwnSync({ server: cloud.as(account.userId), account, local: 'sam-laptop', vault: async () => copy(vault), take: (c) => void applyChanges(vault, copy(c)), keep: () => {}, note: (t) => notes.push(t), now: () => clock }, freshOwn());
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 });
  await sync.run();
  assert.deepEqual([sync.ok, sync.recordsFull, notes.length], [true, false, 0]);
  // The account has room for 2 KB more; Sam writes a long journal page.
  let used = 0;
  for (const row of cloud.own.get(SAM_USER)!.values()) used += row.sealed.length;
  cloud.limits.ownRecords = used + 2000;
  const page = (text: string, minutes: number) => ((vault.scenes as Record<string, Record<string, unknown>>).e1 = { ...rec(vault, 'scenes', 'e1')!, text, updatedAt: at(minutes) });
  // (Words that don't pack down: sealing compresses.)
  page(randomBytes(40_000).toString('base64'), 101);
  const pushes = () => cloud.calls.filter((c) => c.endsWith(' pushOwn')).length;
  let before = pushes();
  await sync.run();
  assert.deepEqual([sync.ok, sync.recordsFull], [false, true], 'refused: no room');
  assert.deepEqual(notes, [OWN_FULL_NOTE], 'said, once');
  assert.equal(pushes(), before + 1);
  // The every-minute look, and other changes here, for the next few minutes: nothing is sent (nothing changed in the account's room).
  before = pushes();
  const asks = cloud.calls.length;
  for (let i = 0; i < 4; i++) {
    clock += 60_000;
    await sync.run();
  }
  assert.equal(cloud.calls.length, asks, 'not tried again every minute');
  // After OWN_FULL_RETRY: tried, still full, and not said a second time.
  clock += OWN_FULL_RETRY;
  await sync.run();
  assert.equal(pushes(), before + 1);
  assert.deepEqual([sync.recordsFull, notes.length], [true, 1]);
  // Try Again (Account Settings) goes at once, whatever the clock says.
  await sync.run(true);
  assert.equal(pushes(), before + 2);
  assert.equal(sync.recordsFull, true);
  // Sam cuts the page down: Try Again, and it syncs; the other computer has the page.
  page('We set out at dawn, and came back.', 110);
  await sync.run(true);
  assert.deepEqual([sync.ok, sync.recordsFull], [true, false]);
  await desktop.sync.run();
  assert.equal(rec(desktop.vault, 'scenes', 'e1')!.text, 'We set out at dawn, and came back.');
  // Full again another day: said again.
  page(randomBytes(40_000).toString('base64'), 120);
  clock += 60_000;
  await sync.run();
  assert.deepEqual([sync.recordsFull, notes.length], [true, 2]);
});

// ── The cloud trash (docs/cloudflare-files.md) ──────────────────────────────

/** Sam's two computers, synced, on a clock the test moves. */
async function synced() {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  const clock = { now: Date.parse(at(100)) };
  const more: Partial<OwnDeps> = { now: () => clock.now };
  const laptop = computer(cloud, account, 'sam-laptop', laptopVault('sam-laptop'), new Map([[`maps/${portrait}`, png()], [`maps/${mapPicture}`, png(5000)]]), undefined, more);
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 }, undefined, undefined, more);
  await laptop.sync.run();
  await desktop.sync.run();
  const files = () => cloud.ownFiles.get(SAM_USER)?.size ?? 0;
  const trash = () => cloud.trashed.get(SAM_USER) ?? [];
  /** An hour on, both look the account's files over. */
  const hour = async () => {
    clock.now += 3_600_001;
    await laptop.sync.run();
    await desktop.sync.run();
  };
  return { cloud, account, laptop, desktop, clock, files, trash, hour };
}
const purge = (c: Computer, collection: string, id: string) => delete (c.vault[collection] as Record<string, unknown>)[id];
/** A record as it was, but for when it was changed. */
const undated = (r: Record<string, unknown> | undefined) => r && { ...r, updatedAt: '' };

test('a map deleted for good: its picture goes to the cloud trash with a sealed note, and Restore puts both back, on both computers', async () => {
  const t = await synced();
  const was = copy(rec(t.laptop.vault, 'maps', 'm1'));
  const bytes = t.laptop.files.get(`maps/${mapPicture}`)!;
  assert.equal(t.files(), 2);
  purge(t.laptop, 'maps', 'm1');
  t.laptop.files.delete(`maps/${mapPicture}`);
  await t.laptop.sync.run();
  assert.deepEqual([t.files(), t.trash().length], [1, 1], 'at once, not in an hour');
  await t.desktop.sync.run();
  assert.equal(rec(t.desktop.vault, 'maps', 'm1'), undefined);
  t.desktop.files.clear();
  await t.hour();
  assert.deepEqual([t.files(), t.trash().length], [1, 1], 'nobody puts it back unasked');
  // The server sees a file and a note, not what they were.
  const [x] = t.trash();
  assert.equal(x!.title, null);
  assert.ok(x!.note!.length <= 4096);
  for (const word of ['Kael', 'Sketch', 'maps', 'kael']) assert.ok(!Buffer.from(x!.note!).toString('latin1').includes(word), word);
  // Ballad does, on any of Sam's computers.
  const list = await t.cloud.as(SAM_USER).trash();
  assert.deepEqual([...(await t.desktop.sync.names(list)).values()], [{ collection: 'maps', name: 'Kael’s Sketch' }]);
  const saved = (await t.desktop.sync.copyOf(list[0]!))!;
  assert.equal(saved.name, 'Kael’s Sketch.png');
  assert.deepEqual(Buffer.from(saved.bytes), Buffer.from(bytes));
  // Asked back (on the website, say): whichever computer hears puts it back; the other has it as anything of Sam's.
  await t.cloud.as(SAM_USER).askRestore([x!.id]);
  await t.desktop.sync.run();
  assert.deepEqual(undated(rec(t.desktop.vault, 'maps', 'm1')), undated(was));
  assert.deepEqual(Buffer.from(t.desktop.files.get(`maps/${mapPicture}`)!), Buffer.from(bytes));
  assert.deepEqual([t.files(), t.trash().length], [2, 0]);
  await t.laptop.sync.run();
  assert.deepEqual(undated(rec(t.laptop.vault, 'maps', 'm1')), undated(was));
  assert.deepEqual(Buffer.from(t.laptop.files.get(`maps/${mapPicture}`)!), Buffer.from(bytes));
  await t.hour();
  assert.deepEqual([t.files(), t.trash().length], [2, 0], 'and it stays');
});

test('a restore waits for somewhere to go: a map whose character is gone, until the character is back', async () => {
  const t = await synced();
  for (const [c, id] of [['pcs', 'kael'], ['maps', 'm1'], ['monsters', 'o1'], ['books', 'j1'], ['parts', 'p1'], ['scenes', 'e1']] as const) purge(t.laptop, c, id);
  await t.laptop.sync.run();
  assert.deepEqual([t.files(), t.trash().length], [0, 2], 'the portrait and the map');
  const list = await t.cloud.as(SAM_USER).trash();
  const names = await t.laptop.sync.names(list);
  const idOf = (c: string) => [...names].find(([, x]) => x.collection === c)![0];
  await t.cloud.as(SAM_USER).askRestore([idOf('maps')]);
  await t.laptop.sync.run();
  assert.equal(rec(t.laptop.vault, 'maps', 'm1'), undefined);
  assert.equal(t.trash().length, 2, 'it waits, in the trash');
  assert.deepEqual([[...t.laptop.sync.nowhere], t.trash().map((x) => x.taken)], [[idOf('maps')], [null, null]], 'handed back: it can be canceled, or another computer may have the character');
  // The character too: both go back, the character first.
  await t.cloud.as(SAM_USER).askRestore([idOf('pcs')]);
  await t.laptop.sync.run();
  assert.equal(rec(t.laptop.vault, 'pcs', 'kael')!.name, 'Kael');
  assert.equal(rec(t.laptop.vault, 'pcs', 'kael')!.ownerAccountId, 'sam-laptop');
  assert.ok(rec(t.laptop.vault, 'maps', 'm1'));
  assert.deepEqual([t.files(), t.trash().length], [2, 0]);
});

test('a record too long for its note: put back whole by the computer that deleted it, and at least named by another', async () => {
  const t = await synced();
  const text = randomBytes(9000).toString('base64');
  Object.assign(rec(t.laptop.vault, 'maps', 'm1')!, { notes: text, updatedAt: at(101) });
  await t.laptop.sync.run();
  await t.desktop.sync.run();
  purge(t.laptop, 'maps', 'm1');
  await t.laptop.sync.run();
  const [x] = t.trash();
  assert.ok(x!.note!.length <= 4096);
  assert.equal((await t.desktop.sync.names(await t.cloud.as(SAM_USER).trash())).get(x!.id)!.name, 'Kael’s Sketch');
  await t.cloud.as(SAM_USER).askRestore([x!.id]);
  await t.laptop.sync.run();
  assert.equal(rec(t.laptop.vault, 'maps', 'm1')!.notes, text);
  assert.equal(t.trash().length, 0);
});

test('tidying: a portrait changed for another goes for good, not to the trash; a file two records show stays while one does; a stray only after a week', async () => {
  const t = await synced();
  const next = `${randomUUID()}.png`;
  t.laptop.files.set(`maps/${next}`, png(3000));
  Object.assign(rec(t.laptop.vault, 'pcs', 'kael')!, { image: next, updatedAt: at(101) });
  await t.laptop.sync.run();
  assert.deepEqual([t.files(), t.trash().length], [2, 0], 'the new one, and the map');
  await t.desktop.sync.run();
  assert.ok(t.desktop.files.has(`maps/${next}`));
  // Kael's picture is his map's too: the map deleted, it stays.
  Object.assign(rec(t.laptop.vault, 'pcs', 'kael')!, { image: mapPicture, updatedAt: at(102) });
  await t.laptop.sync.run();
  purge(t.laptop, 'maps', 'm1');
  await t.laptop.sync.run();
  assert.deepEqual([t.files(), t.trash().length], [1, 0]);
  // Something nobody's record shows: another computer's, its record on the way, for all anyone knows.
  const stray = 'f'.repeat(32);
  await t.cloud.as(SAM_USER).putOwnFile(stray, png(10));
  t.cloud.ages.set(`${SAM_USER}/${stray}`, 6 * 86_400);
  await t.hour();
  assert.equal(t.files(), 2);
  t.cloud.ages.set(`${SAM_USER}/${stray}`, 8 * 86_400);
  await t.hour();
  assert.deepEqual([t.files(), t.trash().length], [1, 0]);
});

test('nothing is tidied while the account holds something this Ballad can\'t read, or while a computer hasn\'t a file it changed the record of', async () => {
  const t = await synced();
  // The desktop never got the portrait (the connection dropped, say), and changes Kael: the portrait isn't "replaced".
  t.desktop.files.delete(`maps/${portrait}`);
  t.desktop.sync.state.files = {};
  Object.assign(rec(t.desktop.vault, 'pcs', 'kael')!, { hp: 12, updatedAt: at(101) });
  await t.desktop.sync.run();
  await t.hour();
  assert.equal(t.files(), 2);
  assert.ok(t.desktop.files.has(`maps/${portrait}`), 'and it comes, with the hourly look');
  // A newer Ballad's record.
  t.cloud.own.get(SAM_USER)!.set('e'.repeat(32), { id: 'e'.repeat(32), sealed: new Uint8Array(40), version: 1, tx: 1e6 });
  purge(t.laptop, 'maps', 'm1');
  await t.laptop.sync.run();
  assert.deepEqual([t.files(), t.trash().length], [2, 0]);
  // Readable again (deleted, updated): what waited goes, with its note.
  t.cloud.own.get(SAM_USER)!.delete('e'.repeat(32));
  t.laptop.sync.state.odd = [];
  await t.hour();
  assert.deepEqual([t.files(), t.trash().length], [1, 1]);
});

test('what a computer kept from before it knew its files: read once more, and nothing goes that\'s in use; a file lost in the cloud goes again', async () => {
  const t = await synced();
  for (const k of Object.values(t.laptop.sync.state.known)) delete k.f;
  await t.hour();
  assert.deepEqual([t.files(), t.trash().length], [2, 0]);
  assert.ok(Object.values(t.laptop.sync.state.known).every((k) => k.f));
  t.cloud.ownFiles.get(SAM_USER)!.clear();
  await t.hour();
  assert.equal(t.files(), 2);
});

test('no room: said how many didn\'t fit, the records sync without them, and they go once there\'s room; another trouble with the files doesn\'t stop the records', async () => {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  cloud.limits.account = 1000;
  const clock = { now: Date.parse(at(100)) };
  const own = cloud.as(account.userId);
  let broken = false;
  const server = new Proxy(own, { get: (o, k: keyof TableServer) => (k === 'putOwnFile' && broken ? () => Promise.reject(new CloudError('other', 'Not set up')) : o[k]) });
  const laptop = computer(cloud, account, 'sam-laptop', laptopVault('sam-laptop'), new Map([[`maps/${portrait}`, png()], [`maps/${mapPicture}`, png(5000)]]), server, { now: () => clock.now });
  await laptop.sync.run();
  assert.deepEqual([laptop.sync.ok, laptop.sync.left], [true, 2]);
  assert.equal(cloud.own.get(SAM_USER)!.size, 6);
  cloud.limits.account = 1e6;
  laptop.sync.roomAgain();
  await laptop.sync.run();
  assert.deepEqual([cloud.ownFiles.get(SAM_USER)!.size, laptop.sync.left], [2, 0]);
  // The file store isn't there.
  broken = true;
  const next = `${randomUUID()}.png`;
  laptop.files.set(`maps/${next}`, png(3000));
  Object.assign(rec(laptop.vault, 'pcs', 'kael')!, { image: next, hp: 5, updatedAt: at(101) });
  await laptop.sync.run();
  assert.equal(laptop.sync.ok, true);
  const puts = () => cloud.calls.filter((c) => c.endsWith(' pushOwn')).length;
  const before = puts();
  clock.now += 60_000;
  await laptop.sync.run();
  assert.equal(puts(), before, 'not sent over and over for it');
  broken = false;
  clock.now += 11 * 60_000;
  await laptop.sync.run();
  assert.equal(puts(), before + 1);
  const desktop = computer(cloud, account, 'sam-desktop', { version: 6 });
  await desktop.sync.run();
  assert.ok(desktop.files.has(`maps/${next}`));
});

test('a campaign\'s map deleted for good goes to the trash from the computer that has it, after a while, and comes back into the campaign', async () => {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(SAM_USER);
  const clock = { now: Date.parse(at(100)) };
  let online = ['w9'];
  const dungeon = `${randomUUID()}.png`;
  const vault = laptopVault('sam-laptop');
  Object.assign(rec(vault, 'maps', 'gm')!, { image: dungeon });
  const laptop = computer(cloud, account, 'sam-laptop', vault, new Map([[`maps/${dungeon}`, png(4000)]]), undefined, { now: () => clock.now, campaigns: () => online, online: () => online });
  await laptop.sync.run();
  const files = () => cloud.ownFiles.get(SAM_USER)?.size ?? 0;
  const trash = () => cloud.trashed.get(SAM_USER) ?? [];
  assert.equal(files(), 1);
  // Taken offline: it stays, for Sam's other computers.
  online = [];
  clock.now += 3_600_001;
  await laptop.sync.run();
  assert.equal(files(), 1);
  purge(laptop, 'maps', 'gm');
  for (let i = 0; i < 2; i++) {
    assert.equal(files(), 1);
    clock.now += 3_600_001;
    await laptop.sync.run();
  }
  assert.deepEqual([files(), trash().length], [0, 1]);
  await cloud.as(SAM_USER).askRestore([trash()[0]!.id]);
  await laptop.sync.run();
  assert.equal(rec(laptop.vault, 'maps', 'gm')!.name, 'The Dungeon');
  assert.deepEqual([files(), trash().length], [1, 0]);
  // The whole campaign deleted: its map can't come back without it, and says so by waiting.
  for (const [c, id] of [['maps', 'gm'], ['worlds', 'w9']] as const) purge(laptop, c, id);
  for (let i = 0; i < 2; i++) {
    clock.now += 3_600_001;
    await laptop.sync.run();
  }
  assert.deepEqual([files(), trash().length], [0, 1]);
  await cloud.as(SAM_USER).askRestore([trash()[0]!.id]);
  await laptop.sync.run();
  assert.equal(trash().length, 1);
});
