/** Your projects on your computers (projects.ts, projectFiles.ts), on a cloud in memory: what's turned on, brought in, taken out, deleted and put back, with pictures. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { makeAccount, type Account } from '../../shared/cloud/seal';
import type { MediaKind } from '../../shared/table/media';
import { FakeTableCloud } from '../table/cloud/fakeServer';
import { OwnSync, freshOwn } from '../table/cloud/own';
import type { VaultFile } from '../table/transport';
import { Computer, copyOf, smallProject, Time } from './bench';
import { FakeProjectServer } from './fakeServer';
import { AUTO_MOST } from './engine';
import { SyncJournal } from './journal';
import { Projects, type Shelf } from './projects';

const folders: string[] = [];
process.on('exit', () => folders.forEach((f) => rmSync(f, { recursive: true, force: true })));

const png = (words: string) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(words)]));
const LIB = png('The Library’s river');
const library = { named: async () => new Map([[createHash('sha256').update(LIB).digest('base64url'), 'maps/river.png']]), read: async (lib: string) => (lib === 'maps/river.png' ? LIB : null) };

/** A computer with a window (bench.ts's) whose projects sync as the app's do. */
class Desk {
  readonly pc: Computer;
  readonly files = new Map<string, Uint8Array>();
  readonly shelf = new Map<string, string>();
  readonly journal: SyncJournal;
  table: string | null = null;
  copies = 0;
  projects: Projects;
  constructor(
    readonly name: string,
    readonly cloud: FakeTableCloud,
    readonly account: Account,
    readonly time: Time,
    vault?: VaultFile,
  ) {
    this.pc = new Computer(name, new FakeProjectServer(), 'none', new Map(), time, vault);
    const dir = mkdtempSync(path.join(tmpdir(), 'ballad-projects-'));
    folders.push(dir);
    this.journal = new SyncJournal(dir, () => time.t);
    this.projects = this.make();
  }
  get media() {
    return {
      read: async (_k: MediaKind, n: string) => this.files.get(n) ?? null,
      has: async (_k: MediaKind, n: string) => this.files.has(n),
      write: async (_k: MediaKind, n: string, b: Uint8Array) => void this.files.set(n, b),
    };
  }
  private make(): Projects {
    const shelf: Shelf = {
      read: async (n) => JSON.parse(this.shelf.get(n) ?? 'null') as unknown,
      write: async (n, v) => void this.shelf.set(n, JSON.stringify(v)),
      remove: async (n) => void this.shelf.delete(n),
    };
    return new Projects({
      server: this.cloud.as(this.account.userId),
      account: this.account,
      local: this.pc.local,
      device: this.name,
      vault: async () => copyOf(this.pc.window),
      stamp: async () => JSON.stringify(this.pc.window),
      // (The bench's window, by the real one's rules.)
      take: async (changes, mark) => ({ taken: (this.pc as unknown as { takeSync(c: unknown, m: unknown): string[] }).takeSync(copyOf(changes), mark) }),
      putBack: (changes) => changes.forEach((c) => this.pc.put(c.collection, c.record as { id: string })),
      safetyCopy: async () => void this.copies++,
      journal: this.journal,
      shelf,
      files: this.media,
      library,
      atTable: (p) => p === this.table,
      told: () => {},
      now: () => this.time.t,
      // (The tests say when.)
      pace: { soon: 3_600_000, between: 3_600_000 },
    });
  }
  restart() {
    this.projects.close();
    this.projects = this.make();
  }
  async run() {
    await this.projects.run();
    this.time.pass(61_000);
  }
  async on(project: string) {
    await this.projects.set(project, true);
    await this.run();
  }
  async states() {
    return Object.fromEntries((await this.projects.here(copyOf(this.pc.window))).projects.map((p) => [p.id, p.state]));
  }
}

async function two(vault: VaultFile = smallProject()) {
  const cloud = new FakeTableCloud();
  const { account } = await makeAccount(randomUUID());
  const time = new Time();
  const laptop = new Desk('Laptop', cloud, account, time, vault);
  const desktop = new Desk('Desktop', cloud, account, time);
  const both = async () => {
    for (let i = 0; i < 2; i++) {
      await laptop.run();
      await desktop.run();
    }
  };
  const stored = () => [...cloud.projects.all.values()];
  return { cloud, account, time, laptop, desktop, both, stored };
}
const same = (a: Desk, b: Desk, collections = ['worlds', 'books', 'parts', 'scenes', 'entries', 'boards']) => {
  for (const c of collections) assert.deepEqual(a.pc.window[c] ?? {}, b.pc.window[c] ?? {}, c);
};

test('nothing goes until a project is turned on; then it’s on the other computer, and both ways after', async () => {
  const t = await two();
  await t.both();
  assert.equal(t.stored().length, 0);
  assert.equal(t.laptop.copies, 0);
  await t.laptop.on('w1');
  assert.equal(t.laptop.copies, 1, 'one copy of the vault before it');
  await t.desktop.run();
  same(t.laptop, t.desktop);
  assert.equal((await t.desktop.states()).w1, 'step');
  t.desktop.pc.write('s1', 'The lamp went out again.');
  await t.both();
  assert.equal(t.laptop.pc.get('scenes', 's1')!.text, 'The lamp went out again.');
  // Started again, they go on from where they were.
  t.laptop.restart();
  t.desktop.restart();
  t.laptop.pc.write('s2', 'Ines climbed down.');
  await t.both();
  same(t.laptop, t.desktop);
});

test('the cloud has no word of it: not a name, not a title', async () => {
  const t = await two();
  await t.laptop.on('w1');
  const all = Buffer.concat(t.stored().flatMap((p) => [Buffer.from(p.name), Buffer.from(p.card!), ...p.keys.map((k) => Buffer.from(k.sealed)), ...[...p.records.values()].flatMap((r) => [Buffer.from(r.id), Buffer.from(r.sealed)])])).toString('latin1');
  // (Words long enough not to turn up in random bytes by chance.)
  for (const word of ['Glass', 'Archipelago', 'Lighthouse', 'scenes']) assert.ok(!all.includes(word), word);
});

test('another project stays off; Sync All My Projects takes it, and the next one made', async () => {
  const v = smallProject() as unknown as Record<string, Record<string, unknown>>;
  v.worlds!.w2 = { ...(v.worlds!.w1 as object), id: 'w2', name: 'Private' };
  v.worlds!.demo = { ...(v.worlds!.w1 as object), id: 'demo', name: 'Sample', sample: true };
  const t = await two(v as unknown as VaultFile);
  await t.laptop.on('w1');
  await t.both();
  assert.equal(t.desktop.pc.get('worlds', 'w2'), null);
  assert.equal((await t.laptop.states()).w2, 'off');
  await assert.rejects(t.laptop.projects.set('demo', true), /starter/);
  await t.laptop.projects.setAll(true);
  await t.both();
  assert.ok(t.desktop.pc.get('worlds', 'w2'));
  assert.equal(t.desktop.pc.get('worlds', 'demo'), null);
  t.laptop.pc.put('worlds', { id: 'w3', name: 'New', section: 'film' });
  await t.both();
  assert.ok(t.desktop.pc.get('worlds', 'w3'));
});

test('turned off on a computer, it stays there as it is; on again, both sides’ changes meet', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  await t.desktop.projects.set('w1', false);
  t.laptop.pc.write('s1', 'Laptop’s.');
  t.desktop.pc.write('s2', 'Desktop’s.');
  await t.both();
  assert.equal(t.desktop.pc.get('scenes', 's1')!.text, 'The lamp went out.');
  assert.equal(t.laptop.pc.get('scenes', 's2')!.text, 'Ines climbed.');
  await t.desktop.on('w1');
  await t.both();
  same(t.laptop, t.desktop);
  assert.equal(t.laptop.pc.get('scenes', 's1')!.text, 'Laptop’s.');
  assert.equal(t.laptop.pc.get('scenes', 's2')!.text, 'Desktop’s.');
});

test('taken out of the cloud, every computer keeps its copy; turned on again, they meet again', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  await t.laptop.projects.remove('w1');
  assert.equal(t.stored().length, 1, 'the account’s own is still there');
  await t.both();
  assert.ok(t.laptop.pc.get('scenes', 's1') && t.desktop.pc.get('scenes', 's1'));
  assert.equal((await t.desktop.states()).w1, 'off');
  t.desktop.pc.write('s1', 'Since then.');
  await t.laptop.on('w1');
  await t.both();
  same(t.laptop, t.desktop);
  assert.equal(t.laptop.pc.get('scenes', 's1')!.text, 'Since then.');
});

test('deleted forever, it goes from the other computer too, and is listed nowhere; a change there brings it back', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  const purge = (d: Desk) => {
    for (const c of ['boards', 'entries', 'scenes', 'parts', 'books', 'worlds']) for (const r of d.pc.all(c)) d.pc.purge(c, r.id);
  };
  purge(t.laptop);
  await t.both();
  assert.deepEqual(t.desktop.pc.all('scenes'), []);
  assert.deepEqual(t.desktop.pc.all('worlds'), []);
  assert.equal(t.stored().filter((p) => p.ended).length, 1);
  assert.ok(!(await t.desktop.projects.here(copyOf(t.desktop.pc.window))).projects.some((p) => p.id === 'w1'));

  const u = await two();
  await u.laptop.on('w1');
  await u.desktop.run();
  purge(u.laptop);
  u.desktop.pc.write('s1', 'Still writing this.');
  await u.both();
  await u.both();
  assert.equal(u.laptop.pc.get('scenes', 's1')?.text, 'Still writing this.');
  assert.ok(u.laptop.pc.get('worlds', 'w1'));
  assert.equal(u.stored().filter((p) => p.ended).length, 0);
});

test('spells, the music library and words counted go with the account: words written on both the same day are added up', async () => {
  const v = smallProject();
  const t = await two(v);
  t.laptop.pc.put('days', { id: '2026-12-20', words: 100 });
  t.laptop.pc.put('spells', { id: 'sp1', name: 'Glassfire' });
  t.desktop.pc.put('days', { id: '2026-12-20', words: 30 });
  await t.laptop.on('w1');
  await t.both();
  assert.equal(t.laptop.pc.get('days', '2026-12-20')!.words, 130);
  assert.equal(t.desktop.pc.get('days', '2026-12-20')!.words, 130);
  assert.ok(t.desktop.pc.get('spells', 'sp1'));
  t.laptop.pc.patch('days', '2026-12-20', { words: 150 });
  t.desktop.pc.patch('days', '2026-12-20', { words: 180 });
  await t.both();
  assert.equal(t.laptop.pc.get('days', '2026-12-20')!.words, 200);
  await t.both();
  same(t.laptop, t.desktop, ['days', 'spells']);
  assert.equal(t.desktop.pc.get('days', '2026-12-20')!.words, 200);
});

test('a campaign online from here is left to the table', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  t.laptop.table = 'w1';
  t.laptop.pc.write('s1', 'At the table.');
  await t.both();
  assert.equal(t.desktop.pc.get('scenes', 's1')!.text, 'The lamp went out.');
  assert.equal((await t.laptop.states()).w1, 'table');
  await assert.rejects(t.laptop.projects.undo('w1'), /online/);
  t.laptop.table = null;
  await t.both();
  same(t.laptop, t.desktop);
  assert.equal((await t.laptop.states()).w1, 'step');
});

test('offline it says so, and what was written goes once it’s back; full, it says that, and nothing here is touched', async () => {
  const t = await two();
  await t.laptop.on('w1');
  t.cloud.down = true;
  t.laptop.pc.write('s1', 'On a train.');
  await t.laptop.run();
  assert.equal((await t.laptop.states()).w1, 'offline');
  t.cloud.down = false;
  await t.both();
  assert.equal(t.desktop.pc.get('scenes', 's1')!.text, 'On a train.');
  t.cloud.projects.most = 10;
  t.laptop.pc.write('s1', 'One word too many for it. '.repeat(40));
  await t.laptop.run();
  assert.equal((await t.laptop.states()).w1, 'full');
  t.cloud.projects.most = 1e9;
  t.laptop.projects.roomAgain();
  await t.both();
  same(t.laptop, t.desktop);
  assert.equal((await t.laptop.states()).w1, 'step');
});

test('a round with nothing new asks the cloud only for the list', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.both();
  t.cloud.calls.length = 0;
  await t.laptop.run();
  assert.deepEqual(t.cloud.calls.map((c) => c.split(' ')[1]), ['projects']);
  // A change to one project runs that one alone.
  t.laptop.pc.write('s1', 'New.');
  await t.laptop.run();
  assert.equal(t.cloud.calls.filter((c) => c.endsWith(' pushProject')).length, 1);
});

test('a scene’s newest automatic revisions go, and every one saved by hand', async () => {
  const t = await two();
  for (let i = 0; i < 25; i++) t.laptop.pc.put('revisions', { id: `r${i}`, worldId: 'w1', sceneId: 's1', label: i === 0 ? 'Draft one' : '', automatic: i > 1, text: `v${i}`, createdAt: new Date(t.time.t + i * 86_400_000).toISOString() });
  await t.laptop.on('w1');
  await t.desktop.run();
  const came = t.desktop.pc.all('revisions').map((r) => r.id).sort();
  assert.equal(came.length, AUTO_MOST + 2);
  assert.ok(came.includes('r0') && came.includes('r1') && came.includes('r24') && !came.includes('r5'));
  assert.equal(t.laptop.pc.all('revisions').length, 25);
});

test('Undo Last Sync puts back what it replaced, and says what it would', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  t.laptop.pc.write('s1', 'Worse.');
  await t.both();
  const d = await t.desktop.projects.detail('w1');
  assert.equal(d.undo?.replaced, 1);
  assert.ok(d.room!.records > 0);
  assert.equal((await t.desktop.projects.undo('w1'))?.back, 1);
  await t.both();
  assert.equal(t.laptop.pc.get('scenes', 's1')!.text, 'The lamp went out.');
});

const withPicture = (t: Awaited<ReturnType<typeof two>>) => {
  const file = `${randomUUID()}.png`;
  t.laptop.files.set(file, png('A map of the isles'));
  t.laptop.pc.put('maps', { id: 'm1', worldId: 'w1', name: 'The Isles', image: file });
  return file;
};
const own = (t: Awaited<ReturnType<typeof two>>, d: Desk) =>
  new OwnSync({ server: t.cloud.as(t.account.userId), account: t.account, local: d.pc.local, vault: async () => copyOf(d.pc.window), take: () => {}, putBack: () => {}, device: d.name, files: d.media, library, project: (x, lost) => d.projects.putBack(x.name, lost), keep: () => {} }, freshOwn());

test('its pictures come with it, sealed; one of the Library’s goes as a note of which', async () => {
  const t = await two();
  const file = withPicture(t);
  const river = `${randomUUID()}.png`;
  t.laptop.files.set(river, LIB);
  t.laptop.pc.put('maps', { id: 'm2', worldId: 'w1', name: 'River', image: river });
  await t.laptop.on('w1');
  await t.desktop.run();
  assert.deepEqual(t.desktop.files.get(file), t.laptop.files.get(file));
  assert.deepEqual(t.desktop.files.get(river), LIB);
  const sealed = t.stored().flatMap((p) => [...p.files].map(([n, b]) => n + Buffer.from(b).toString('latin1'))).join();
  assert.ok(!sealed.includes('isles') && !sealed.includes('river') && !sealed.includes(file.slice(0, 8)));
});

test('a computer may leave pictures out; full storage says how many didn’t go, and they go once there’s room', async () => {
  const t = await two();
  const file = withPicture(t);
  t.cloud.limits.account = 10;
  await t.laptop.on('w1');
  assert.equal(t.laptop.projects.left, 1);
  assert.equal((await t.laptop.projects.here(copyOf(t.laptop.pc.window))).projects.find((p) => p.id === 'w1')!.left, 1);
  t.cloud.limits.account = 1e9;
  t.laptop.projects.roomAgain();
  await t.laptop.run();
  assert.equal(t.laptop.projects.left, 0);
  const third = new Desk('Third', t.cloud, t.account, t.time);
  await third.projects.run().catch(() => {});
  assert.ok(third.files.has(file));
  const fourth = new Desk('Fourth', t.cloud, t.account, t.time);
  // (Off before it ever had it, on without pictures.)
  await fourth.projects.set('w1', false);
  await fourth.projects.setMedia('w1', false);
  await fourth.on('w1');
  assert.ok(fourth.pc.get('maps', 'm1'));
  assert.ok(!fourth.files.has(file));
});

test('a picture replaced goes; one whose map was deleted for good waits in the trash, and comes back with its map', async () => {
  const t = await two();
  const file = withPicture(t);
  await t.laptop.on('w1');
  await t.desktop.run();
  const trash = () => t.cloud.trashed.get(t.account.userId) ?? [];
  const next = `${randomUUID()}.png`;
  t.laptop.files.set(next, png('A better map'));
  t.laptop.pc.patch('maps', 'm1', { image: next });
  await t.both();
  const world = t.stored().find((p) => p.files.size)!;
  assert.equal(world.files.size, 1);
  assert.equal(trash().length, 0);
  assert.ok(t.desktop.files.has(next) && t.desktop.files.has(file));

  t.laptop.pc.purge('maps', 'm1');
  await t.both();
  assert.equal(t.desktop.pc.get('maps', 'm1'), null);
  assert.equal(trash().length, 1);
  const sync = own(t, t.desktop);
  const listed = await t.cloud.as(t.account.userId).trash();
  assert.deepEqual([...(await sync.names(listed)).values()], [{ collection: 'maps', name: 'The Isles' }]);
  assert.deepEqual((await sync.copyOf(listed[0]!))?.bytes, png('A better map'));
  // Asked back: a desktop that lost the file gets both again, and so does the laptop.
  t.desktop.files.delete(next);
  await t.cloud.as(t.account.userId).askRestore([trash()[0]!.id]);
  await sync.run(true);
  assert.equal(trash().length, 0);
  await t.both();
  assert.equal(t.desktop.pc.get('maps', 'm1')?.name, 'The Isles');
  assert.equal(t.laptop.pc.get('maps', 'm1')?.name, 'The Isles');
  assert.deepEqual(t.desktop.files.get(next), png('A better map'));
  assert.equal(world.files.size, 1);
});

test('a file asked back with nowhere to go waits: its project is off here, or out of the cloud', async () => {
  const t = await two();
  withPicture(t);
  await t.laptop.on('w1');
  t.laptop.pc.purge('maps', 'm1');
  await t.laptop.run();
  await t.laptop.projects.set('w1', false);
  const id = t.cloud.trashed.get(t.account.userId)![0]!.id;
  await t.cloud.as(t.account.userId).askRestore([id]);
  const sync = own(t, t.laptop);
  await sync.run(true);
  assert.ok(sync.nowhere.has(id));
  assert.equal(t.laptop.pc.get('maps', 'm1'), null);
  // It can still be saved somewhere.
  assert.ok(await sync.copyOf((await t.cloud.as(t.account.userId).trash())[0]!));
});

test('a scene put back from an old backup, a picture with it: nothing newer is lost', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  const backup = copyOf(t.laptop.pc.window);
  t.laptop.pc.write('s1', 'Much later.');
  await t.both();
  t.laptop.pc.window = backup;
  await t.both();
  same(t.laptop, t.desktop);
  const kept = [...t.laptop.pc.all('scenes'), ...t.laptop.pc.all('revisions')].map((r) => r.text);
  assert.ok(kept.includes('Much later.'));
});

test('a backup brought in that hasn’t got the project: it comes back, and nothing goes from the cloud', async () => {
  const t = await two();
  await t.laptop.on('w1');
  await t.desktop.run();
  // (As Import does: the whole vault replaced by one from before any sync.)
  t.laptop.pc.window = { version: 7, deleted: {}, worlds: {}, books: {}, parts: {}, scenes: {} } as unknown as VaultFile;
  await t.both();
  assert.ok(t.laptop.pc.get('scenes', 's1'));
  same(t.laptop, t.desktop);
  assert.equal(t.stored().filter((p) => p.ended).length, 0);
});

test('another account’s, or one whose key isn’t this account’s, is left alone', async () => {
  const t = await two();
  await t.laptop.on('w1');
  const other = (await makeAccount(randomUUID())).account;
  const theirs = new Desk('Theirs', t.cloud, other, t.time);
  await theirs.run();
  assert.equal(theirs.pc.all('worlds').length, 0);
  const again = new Desk('Reset', t.cloud, { ...other, userId: t.account.userId }, t.time);
  await again.run();
  assert.equal(again.pc.all('worlds').length, 0);
});
