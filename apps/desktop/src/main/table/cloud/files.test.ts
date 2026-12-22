/**
 * Maps and music at a campaign online (docs/shared-table.md, phase 4), on a
 * cloud in memory (fakeServer.ts): what a player's view refers to goes up
 * once, sealed (the Library's never, a hidden one never, a player's own for
 * them alone), a player's computer fetches and checks it, the room a table
 * has, what's no longer used deleted after a while (and everything when the
 * table goes), and a track that plays for a player only once it's here.
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fromBase64, makeAccount, type Bytes } from '../../../shared/cloud/seal';
import { bytesFit, manifestHolds, mediaIn, sniff, UNUSED_FOR, type Manifest } from '../../../shared/table/media';
import type { VaultFile } from '../transport';
import { cloudTable, memoryStore } from './fakeTable';
import { FakeTableCloud } from './fakeServer';
import { GuestFiles, sha } from './files';
import { TableGuest } from './guest';
import { fileKey, fileName, openFile, sealFile } from './sealing';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const ALI_USER = '33333333-3333-4333-8333-333333333333';

const png = (n = 2000) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(n)]);
const jpg = (n = 2000) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(n)]);
const mp3 = (n = 4000) => new Uint8Array([0x49, 0x44, 0x33, 0x04, ...randomBytes(n)]);
const name = (ext: string) => `${randomUUID()}.${ext}`;

/** The GM's files: the shown scene's map, a party member's portrait, a shown handout's picture, the scene's track; a Library map; and what's hidden. */
function files() {
  const f = {
    map: name('png'),
    portrait: name('jpg'),
    handout: name('png'),
    track: name('mp3'),
    library: name('png'),
    whisper: name('png'),
    hiddenScene: name('png'),
    hiddenToken: name('png'),
    hiddenHandout: name('jpg'),
    hiddenTrack: name('mp3'),
  };
  const bytes = new Map<string, Uint8Array>([
    [f.map, png()],
    [f.portrait, jpg()],
    [f.handout, png()],
    [f.track, mp3()],
    [f.library, png()],
    [f.whisper, png()],
    [f.hiddenScene, png()],
    [f.hiddenToken, png()],
    [f.hiddenHandout, jpg()],
    [f.hiddenTrack, mp3()],
  ]);
  return { f, bytes, library: new Map([[sha(bytes.get(f.library)!), 'maps/5-room-river.png']]) };
}

const vault = (f: ReturnType<typeof files>['f']): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }, { accountId: ALI_USER }], live: { sceneId: 's1' } } as never } },
  pcs: { brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', image: f.portrait } },
  tokens: {
    brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 1, y: 1 },
    lurker: { id: 'lurker', worldId: 'w1', sceneId: 's1', kind: 'other', x: 9, y: 9, hidden: true, image: f.hiddenToken },
    below: { id: 'below', worldId: 'w1', sceneId: 's2', kind: 'other', x: 9, y: 9, image: f.library },
  },
  handouts: {
    h1: { id: 'h1', worldId: 'w1', sceneId: 's1', name: 'The Map', hidden: false, image: f.handout, text: '' },
    h2: { id: 'h2', worldId: 'w1', sceneId: 's1', name: 'The Letter', hidden: true, image: f.hiddenHandout, text: '' },
  },
  music: { t1: { id: 't1', name: 'Chapel Bells', file: f.track }, t2: { id: 't2', name: 'The Twist', file: f.hiddenTrack } },
  playScenes: {
    s1: { id: 's1', worldId: 'w1', name: 'The Chapel', image: f.map, music: { tracks: [{ trackId: 't1', start: 'auto' }], loop: true } },
    s2: { id: 's2', worldId: 'w1', name: 'The Crypt', image: f.hiddenScene, music: { tracks: [{ trackId: 't2', start: 'auto' }], loop: true } },
  },
  tableLog: { toSam: { id: 'toSam', worldId: 'w1', accountId: GM.id, text: 'For you alone', to: [SAM_USER], image: f.whisper } },
});

async function table(o: { limits?: Partial<FakeTableCloud['limits']>; now?: () => number } = {}) {
  const fx = files();
  const media = { gm: fx.bytes, library: fx.library, player: new Map<string, Uint8Array>() };
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: vault(fx.f), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, media, now: o.now });
  if (o.limits) Object.assign(t.cloud.limits, o.limits);
  await t.settle();
  return { ...t, fx, media };
}

/** The table's files as the cloud has them: "<audience>/<object>". */
const held = (cloud: FakeTableCloud) => [...cloud.files.keys()].map((k) => k.split('/').slice(1).join('/'));
const manifests = (records: Record<string, { change: { collection: string; id: string; record: unknown } | null }>) => Object.entries(records).filter(([, r]) => r.change?.collection === 'media' && r.change.record).map(([at, r]) => ({ audience: at.split('/')[0]!, m: r.change!.record as Manifest }));

test('what a file is: its name, what a view refers to, what its bytes say', () => {
  assert.equal(sniff(png()), 'png');
  assert.equal(sniff(jpg()), 'jpg');
  assert.equal(sniff(mp3()), 'mpeg');
  assert.equal(sniff(new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')), 'svg');
  assert.equal(sniff(new TextEncoder().encode('<html><script>alert(1)</script>')), null);
  assert.equal(bytesFit(name('png'), png()), true);
  assert.equal(bytesFit(name('png'), mp3()), false, 'a track named as a picture');
  assert.equal(bytesFit(name('mp3'), png()), false);
  assert.equal(bytesFit(name('jpg'), png()), false, 'another kind of picture');
  const n = name('png');
  assert.deepEqual([...mediaIn([{ image: n, nested: [{ file: n }], text: 'not.png', other: '../../vault.json' }])], [n]);
  assert.equal(manifestHolds({ id: n, kind: 'maps', n: 1, h: sha(png()), t: 'png', lib: '../secret.png' }, n), false, 'the Library’s own, by its name there only');
  assert.equal(manifestHolds({ id: n, kind: 'music', n: 1, h: sha(png()), t: 'png', o: 'a'.repeat(32), k: Buffer.alloc(32).toString('base64') }, n), false, 'a picture is no track');
});

test('a player\'s view: each file it refers to goes up once, sealed; the Library\'s never; a hidden scene\'s, token\'s, handout\'s or track\'s never', async () => {
  const t = await table();
  try {
    const { f, bytes } = t.fx;
    // The table's: the map, the portrait, the handout, the track; Sam's alone: the whisper's picture. Nothing else.
    assert.equal(t.cloud.files.size, 5);
    assert.deepEqual(held(t.cloud).map((p) => p.split('/')[0]).sort(), [SAM_USER, 'table', 'table', 'table', 'table']);
    // Named by a keyed hash: the server learns neither the file's name nor what's in it.
    const sealed = Buffer.concat([...t.cloud.files.values()]).toString('latin1');
    for (const [file, b] of bytes) {
      assert.ok(![...t.cloud.files.keys()].some((k) => k.includes(file.slice(0, 8))), `${file} isn't named at the table`);
      assert.ok(!sealed.includes(Buffer.from(b.subarray(8, 40)).toString('latin1')), 'nothing readable');
    }
    // Sam's computer fetched each, checked it and kept it, beside its vault.
    for (const file of [f.map, f.portrait, f.handout, f.track, f.whisper]) {
      const where = await t.guest.file(file, 2000);
      assert.equal(where.where, 'table', file);
      assert.deepEqual(t.media.player.get(`${file.endsWith('mp3') ? 'music' : 'maps'}/${file}`), bytes.get(file));
    }
    // The hidden ones: not uploaded, not even a manifest.
    const told = manifests(t.guest.state.records).map((x) => x.m.id);
    for (const hidden of [f.hiddenScene, f.hiddenToken, f.hiddenHandout, f.hiddenTrack, f.library]) assert.ok(!told.includes(hidden), 'nothing said of what’s hidden');
    // Play's window never sees a manifest.
    assert.equal((t.guest.vault() as Record<string, unknown>).media, undefined);
    // The GM shows the crypt: its Library map (a token's picture there) is named by what it is, never sent.
    const world = t.gm.vault.worlds!.w1!;
    t.gm.saved([{ collection: 'worlds', id: 'w1', record: { ...world, tabletop: { ...world.tabletop, live: { sceneId: 's2' } } } }]);
    await t.settle();
    const before = t.cloud.calls.filter((c) => c.endsWith('putFile')).length;
    assert.deepEqual(await t.guest.file(f.library, 2000), { where: 'library', lib: 'maps/5-room-river.png' });
    assert.equal(await t.guest.file(f.hiddenScene, 2000).then((w) => w.where), 'table', 'shown now: sent now');
    assert.equal(t.cloud.calls.filter((c) => c.endsWith('putFile')).length, before);
  } finally {
    t.close();
  }
});

test('nothing goes up twice: the same bytes under two names are one file, and the GM\'s Ballad opening again sends nothing again', async () => {
  const t = await table();
  try {
    const { f, bytes } = t.fx;
    const copy = name('png');
    bytes.set(copy, bytes.get(f.map)!);
    t.gm.saved([{ collection: 'handouts', id: 'h3', record: { id: 'h3', worldId: 'w1', sceneId: 's1', name: 'The Same Map', hidden: false, image: copy, text: '' } }]);
    await t.settle();
    const puts = () => t.cloud.calls.filter((c) => c.endsWith('putFile')).length;
    assert.equal(t.cloud.files.size, 5, 'the same file');
    assert.equal(await t.guest.file(copy, 2000).then((w) => w.where), 'table');
    const before = puts();
    t.gmAway();
    await t.gmBack();
    await t.settle();
    assert.equal(puts(), before, 'nothing sent again');
    assert.ok(t.kept.host!.files!.known[f.map], 'what it knows of its files is kept');
  } finally {
    t.close();
  }
});

test('a player\'s computer checks what comes: what doesn\'t open, isn\'t as long, hasn\'t the hash, or isn\'t by its bytes what its name says is refused', async () => {
  const cloud = new FakeTableCloud();
  const { account: gm } = await makeAccount(GM_USER);
  const space = randomUUID();
  await cloud.as(GM_USER).createSpace(space, new Uint8Array(40), null);
  const store = new Map<string, Uint8Array>();
  const files = new GuestFiles({ server: cloud.as(GM_USER), space: () => space, store: memoryStore(store) });
  const put = async (file: string, bytes: Uint8Array, said: Partial<Manifest> = {}) => {
    const h = sha(bytes);
    const o = await fileName(gm, space, 'table', h);
    const key = await fileKey(gm, space, 'table', h);
    await cloud.as(GM_USER).putFile(space, { audience: 'table', name: o }, await sealFile(key, bytes, space, o));
    const m: Manifest = { id: file, kind: file.endsWith('mp3') ? 'music' : 'maps', n: bytes.length, h, t: '', o, k: Buffer.from(key).toString('base64'), ...said };
    return m;
  };
  const good = name('png');
  const lying = name('png');
  const short = name('png');
  const swapped = name('png');
  const bytes = png();
  const ms = new Map([
    [good, { audience: 'table', m: await put(good, bytes) }],
    // A track sent as a picture (its hash and length are right: the GM's computer said so, but its bytes don't).
    [lying, { audience: 'table', m: await put(lying, mp3()) }],
    [short, { audience: 'table', m: { ...(await put(short, png())), n: 10 } }],
    [swapped, { audience: 'table', m: { ...(await put(swapped, png())), h: sha(bytes) } }],
  ]);
  files.sync(ms);
  await files.settle();
  assert.equal(files.states.get(good), 'ready');
  for (const x of [lying, short, swapped]) assert.equal(files.states.get(x), 'failed', x);
  assert.deepEqual([...store.keys()], [`maps/${good}`]);
  // The server changed a file's bytes: it doesn't open.
  const o = ms.get(good)!.m.o!;
  const at = `${space}/table/${o}`;
  const changed = new Uint8Array(cloud.files.get(at)!);
  changed[changed.length - 1]! ^= 1;
  cloud.files.set(at, changed);
  store.clear();
  files.sync(new Map([[good, { audience: 'table', m: { ...ms.get(good)!.m, t: 'x' } }]]));
  await files.settle();
  assert.equal(files.states.get(good), 'failed');
  // Asked for again (Play's window's Retry): tried again, and once it's right, it's here.
  cloud.files.set(at, await sealFile(fromBase64(ms.get(good)!.m.k!)!, bytes, space, o));
  assert.equal((await files.where(good, 2000)).where, 'table');
});

test('a file for one player alone is sealed for them: another player can\'t read it at the table, and couldn\'t open it if they could', async () => {
  const t = await table();
  try {
    const ali = (await makeAccount(ALI_USER)).account;
    const aliStore = new Map<string, Uint8Array>();
    const aliGuest = await TableGuest.join({ server: t.cloud.as(ALI_USER), account: ali, name: 'Ali', local: 'ali-local', keep: () => {}, show: () => {}, store: memoryStore(aliStore) }, await t.host.invite('x'));
    await t.host.upkeep();
    await aliGuest.check();
    await t.settle();
    await aliGuest.pull();
    await aliGuest.settle();
    await aliGuest.files!.settle();
    const { f } = t.fx;
    // Sam's whisper's picture: under Sam's folder, out of Ali's reach.
    const reach = t.cloud.reachable(ALI_USER);
    assert.ok(reach.files.length >= 4);
    assert.ok(reach.files.every((x) => x.audience === 'table'), 'Ali reads only the table’s');
    const samsFile = [...t.cloud.files.keys()].find((k) => k.includes(`/${SAM_USER}/`))!;
    await assert.rejects(t.cloud.as(ALI_USER).getFile(t.host.space, { audience: SAM_USER, name: samsFile.split('/')[2]! }), /Not yours/);
    // And with every key Ali has (their manifests), Sam's file doesn't open.
    const keys = manifests(aliGuest.state.records).flatMap((x) => (x.m.k ? [fromBase64(x.m.k)!] : []));
    assert.ok(keys.length >= 4);
    for (const k of keys) assert.equal(await openFile(k, t.cloud.files.get(samsFile)!, t.host.space, samsFile.split('/')[2]!), null);
    assert.equal((await aliGuest.file(f.whisper, 50)).where, 'none', 'nothing said of it to Ali');
    assert.equal(aliStore.has(`maps/${f.whisper}`), false);
    assert.ok(aliStore.has(`maps/${f.map}`), 'the table’s files Ali has');
    // Ali leaves: what their computer kept of the table goes; Sam taken out: their file goes from the table.
    await aliGuest.leave();
    assert.equal(aliStore.size, 0);
    const world = t.gm.vault.worlds!.w1!;
    t.gm.saved([{ collection: 'worlds', id: 'w1', record: { ...world, tabletop: { ...world.tabletop, members: [] } } }]);
    await t.host.upkeep();
    await t.settle();
    await t.host.tidyNow();
    assert.ok(![...t.cloud.files.keys()].some((k) => k.includes(`/${SAM_USER}/`)), 'a player’s own files go with them');
  } finally {
    t.close();
  }
});

test('room: an upload past the table\'s limit, or the GM\'s tables\' together, isn\'t made; the table plays on without it, and the GM sees why', async () => {
  const t = await table({ limits: { table: 0 } });
  try {
    // (The limits came after the first files: a new one doesn't fit.)
    const big = name('png');
    t.fx.bytes.set(big, png(50_000));
    t.gm.saved([
      { collection: 'handouts', id: 'h3', record: { id: 'h3', worldId: 'w1', sceneId: 's1', name: 'The Big Picture', hidden: false, image: big, text: '' } },
      { collection: 'tableLog', id: 'still', record: { id: 'still', worldId: 'w1', accountId: GM.id, text: 'Still playing' } },
    ]);
    await t.settle();
    assert.ok(![...t.cloud.files.values()].some((b) => b.length > 50_000), 'not uploaded');
    assert.deepEqual(await t.guest.file(big, 2000), { where: 'none', why: 'room' });
    assert.ok((t.guest.vault().tableLog as Record<string, unknown>).still, 'the table plays on');
    assert.ok((t.guest.vault().handouts as Record<string, unknown>).h3, 'the handout is there (its picture a placeholder)');
    const room = (await t.host.room())!;
    assert.equal(room.most, 0);
    assert.ok(room.used > 0);
    assert.deepEqual(room.refused, ['Handout: The Big Picture']);
    assert.equal(room.biggest.length, 3);
    assert.match(room.biggest[0]!.name, /^(Map|Handout|Track|Portrait)/);
    // The server holds it too, whatever a computer says: past the GM's tables' limit, a file isn't taken.
    Object.assign(t.cloud.limits, { table: 1e9, gm: t.cloud.ownerBytes(GM_USER) + 100 });
    assert.equal(await t.cloud.as(GM_USER).putFile(t.host.space, { audience: 'table', name: 'f'.repeat(32) }, new Uint8Array(200) as Bytes), 'full');
    await assert.rejects(t.cloud.as(SAM_USER).putFile(t.host.space, { audience: 'table', name: 'e'.repeat(32) }, new Uint8Array(20) as Bytes), /GM/, 'a player uploads nothing');
  } finally {
    t.close();
  }
});

test('what no view refers to any more goes after a while; everything when the table goes offline, or the nightly function does it', async () => {
  let clock = Date.now();
  const t = await table({ now: () => clock });
  try {
    const { f } = t.fx;
    // The handout is hidden: its picture isn't in anybody's view now.
    const h1 = (t.gm.vault.handouts as Record<string, Record<string, unknown>>).h1!;
    t.gm.saved([{ collection: 'handouts', id: 'h1', record: { ...h1, hidden: true } }]);
    await t.settle();
    await t.host.tidyNow();
    assert.equal(t.cloud.files.size, 5, 'kept a while (shown again next week, it isn’t sent again)');
    assert.equal(Object.keys(t.kept.host!.files!.unused).length, 1);
    clock += UNUSED_FOR + 1000;
    await t.host.tidyNow();
    assert.equal(t.cloud.files.size, 4, 'then deleted');
    assert.equal((await t.guest.file(f.map, 50)).where, 'table', 'what’s still shown stays');
    // Offline for good: every file goes, with the table.
    await t.host.stop();
    assert.equal(t.cloud.files.size, 0);
    assert.equal(t.cloud.deletedSpaces.size, 0);
  } finally {
    t.close();
  }
});

test('a table deleted with its files still there (the GM\'s computer couldn\'t): written down, counted, and emptied by the nightly function', async () => {
  const t = await table();
  try {
    const space = t.host.space;
    await t.cloud.as(GM_USER).deleteSpace(space);
    assert.equal(t.cloud.deletedSpaces.get(space), GM_USER);
    assert.ok(t.cloud.ownerBytes(GM_USER) > 0, 'they count toward the GM until they’re gone');
    assert.equal(t.cloud.nightly(), 1);
    assert.equal(t.cloud.files.size, 0);
    assert.equal(t.cloud.ownerBytes(GM_USER), 0);
  } finally {
    t.close();
  }
});

test('music: a track plays for a player once their computer has it, joined where it is by the table\'s clock', async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const fx = files();
  const v = vault(fx.f);
  (v.playScenes as Record<string, Record<string, unknown>>).s1!.music = { tracks: [], loop: true };
  // The GM's computer is slow to read its track (a big file, a slow disk).
  const media = { gm: fx.bytes, library: fx.library, player: new Map<string, Uint8Array>(), read: async (n: string) => (n === fx.f.track ? gate.then(() => fx.bytes.get(n)) : fx.bytes.get(n)) };
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: v, playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, media });
  try {
    // Play's window asks for the track as the GM starts it: it isn't anywhere yet, so nothing plays.
    let came: string | null = null;
    const asked = t.guest.file(fx.f.track, 10_000).then((w) => (came = w.where));
    const s1 = (t.gm.vault.playScenes as Record<string, Record<string, unknown>>).s1!;
    const startedAt = new Date(Date.now() - 42_000).toISOString();
    t.gm.saved([{ collection: 'playScenes', id: 's1', record: { ...s1, music: { tracks: [{ trackId: 't1', start: 'auto' }], loop: true }, nowPlaying: { trackId: 't1', startedAt } } }]);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(came, null, 'not yet: nothing plays');
    assert.ok((t.guest.vault().playScenes as Record<string, { nowPlaying?: unknown }>).s1!.nowPlaying, 'though the window knows it’s playing');
    release();
    await asked;
    assert.equal(came, 'table', 'here now');
    assert.deepEqual(media.player.get(`music/${fx.f.track}`), fx.bytes.get(fx.f.track));
    // (Here late, Play's window starts it where the table is now, by the table's clock, as it does whenever a track's
    // length is known: play/window/music.ts begin(), tabletop/music/layers.test.ts.)
  } finally {
    t.close();
  }
});
