/**
 * Hardening (docs/shared-table.md, phase 6), on a cloud in memory
 * (fakeServer.ts): an intent taken once across the GM's computer starting
 * again (the numbers it took kept with the table's state, and pruned only
 * when nothing could come again); a GM on a second computer (one referee at
 * a time, the server refusing the other's writes, taking over without
 * taking anything twice); presence by computer; a player's own portrait
 * reaching the GM's computer and the table; a player's computer tidying the
 * table's files; and Dyson Logos's maps named by their catalog address.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TableChange } from '../../../shared/ipc';
import { KEPT_UNUSED_FOR, manifestHolds } from '../../../shared/table/media';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable, type TableMedia } from './fakeTable';
import { TableGuest } from './guest';
import { TableHost, TAKEN_KEPT, type HostState } from './host';
import { openRefereeState } from './sealing';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const PORTRAIT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
const DYSON_MAP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc.png';
const DYSON_URL = 'https://dysonlogos.blog/wp-content/uploads/2026/06/revised-tomb-island.png';
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const png = (n: number, fill = 7) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array<number>(n).fill(fill)]);

/** The GM's campaign: Sam's Brin on the shown scene. */
const vault = (): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }], live: { sceneId: 's1' } } as never } },
  pcs: { brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, updatedAt: '2026-12-20T00:00:00.000Z' } },
  tokens: { brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' } },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' } } },
  tableLog: {},
});

const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, ...o });
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });
const brinAt = (v: VaultFile) => (v.tokens as Record<string, { x: number }>).brinT!.x;
const move = (v: VaultFile, x: number) => change('tokens', 'brinT', { ...(v.tokens as Record<string, object>).brinT, x });

/** What the server keeps for the GM's next computer (the referee's state), opened with the GM's key. */
async function serverState(t: Awaited<ReturnType<typeof online>>): Promise<HostState> {
  const r = await t.cloud.as(GM_USER).referee(t.host.space);
  return (await openRefereeState(t.gmAccount, t.host.space, r!.state!)) as HostState;
}

// -- 1. A move taken twice across the GM's restart ----------------------------------

test('an intent taken before the GM\'s computer started again is answered when it\'s sent again, not taken again', async () => {
  const t = await online();
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    // The GM's computer takes Sam's move, but its answer is lost on the way.
    t.cloud.passing = (m) => m.event !== 'verdict';
    t.player.side.send(GM_USER, [move(t.gm.vault, 75)]);
    await t.settle();
    assert.equal(brinAt(t.gm.vault), 75);
    assert.equal(t.guest.owed().length, 1, 'still waiting for the answer');
    // What it took is kept, here and on the server.
    assert.ok(Object.values(t.kept.host!.taken ?? {}).some((x) => x.q === 1));
    assert.ok(Object.values((await serverState(t)).taken ?? {}).some((x) => x.q === 1));
    // The GM moves Brin on, then their Ballad starts again.
    t.gm.saved([move(t.gm.vault, 300)]);
    await t.host.settle();
    t.gmAway();
    t.cloud.passing = null;
    await t.gmBack();
    // Sam's computer sends what's still waiting: answered, and the GM's move stands.
    await t.guest.flush(true);
    await t.settle();
    assert.equal(brinAt(t.gm.vault), 300, 'not taken again');
    assert.deepEqual(t.guest.owed(), []);
    // And what Sam does next is taken as ever.
    t.player.side.send(GM_USER, [move(t.gm.vault, 125)]);
    await t.settle();
    assert.equal(brinAt(t.gm.vault), 125);
  } finally {
    t.close();
  }
});

test('the numbers taken are forgotten only once nothing taken could come again', async () => {
  let clock = Date.now();
  const t = await online({ now: () => clock });
  try {
    t.player.side.send(GM_USER, [move(t.gm.vault, 75)]);
    await t.settle();
    const stream = Object.keys(t.kept.host!.taken ?? {})[0]!;
    assert.ok(stream.startsWith(`${SAM_USER} `));
    // Within TAKEN_KEPT: kept (a computer may still send it again).
    clock += TAKEN_KEPT - 60_000;
    t.gm.saved([change('tableLog', 'a', { id: 'a', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'a' })]);
    await t.host.settle();
    assert.ok(t.kept.host!.taken?.[stream]);
    // Past it: forgotten, here and on the server.
    clock += 120_000;
    t.gm.saved([change('tableLog', 'b', { id: 'b', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'b' })]);
    await t.host.settle();
    assert.equal(t.kept.host!.taken?.[stream], undefined);
    assert.equal((await serverState(t)).taken?.[stream], undefined);
  } finally {
    t.close();
  }
});

// -- 2. A GM on a second computer ------------------------------------------------------

test('the GM\'s second computer: it waits read-only, takes over without taking anything twice, and the other can\'t publish', async () => {
  const t = await online();
  // The desktop: the same campaign (as it comes through the account), a computer of its own.
  const desk = copy(t.gm.vault);
  let deskKept: HostState | null = null;
  const deskDeps = t.hostDeps(() => desk, (s) => (deskKept = s && copy(s)), (c) => void applyChanges(desk, copy(c)));
  let second: TableHost | null = null;
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    // It finds the table on the server (what the laptop keeps for the next, sealed with the GM's key), and waits.
    const found = await serverState(t);
    assert.equal(found.worldId, 'w1');
    assert.ok(found.people[SAM_USER], 'who\'s at the table, with their keys');
    assert.equal((found as { computer?: string }).computer, undefined, 'never which computer');
    second = await TableHost.resume(deskDeps, { space: t.host.space, worldId: found.worldId, invites: found.invites, people: found.people });
    assert.equal(second.referee, false);
    assert.equal(t.host.referee, true);
    assert.equal(second.status().standby, true);
    // Sam moves; the laptop takes it and publishes; its answer is lost on the way.
    t.cloud.passing = (m) => m.event !== 'verdict';
    t.player.side.send(GM_USER, [move(t.gm.vault, 75)]);
    await t.settle();
    assert.equal(brinAt(t.gm.vault), 75);
    applyChanges(desk, [move(desk, 75)]);
    assert.equal(t.guest.owed().length, 1);
    // Play opens on the desktop: it takes the table over, and the laptop stands by.
    await second.takeOver();
    await t.host.settle();
    await second.settle();
    assert.equal(second.referee, true);
    assert.equal(t.host.referee, false, 'the laptop heard it');
    assert.equal(deskKept!.term, 2);
    // The laptop can't publish: the server refuses a write from a computer that isn't the referee.
    const gmServer = t.cloud.as(GM_USER);
    assert.deepEqual(await gmServer.putRecords(t.host.space, 1, [], 1), { refereeChanged: 2 });
    assert.equal(await gmServer.admit(t.host.space, SAM_USER, 1, new Uint8Array(40), 1), 'referee_changed');
    assert.equal(await gmServer.rotateKey(t.host.space, 1, [], 1), 'referee_changed');
    const before = t.cloud.calls.filter((c) => c.endsWith('putRecords')).length;
    t.gm.saved([change('tableLog', 'stale', { id: 'stale', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'From the laptop' })]);
    await t.host.settle();
    assert.equal(t.cloud.calls.filter((c) => c.endsWith('putRecords')).length, before, 'the laptop publishes nothing now');
    // The GM moves Brin on from the desktop; Sam's computer sends what's still waiting: answered from the same numbers.
    second.changed([move(desk, 300)]);
    applyChanges(desk, [move(desk, 300)]);
    t.cloud.passing = null;
    await t.guest.flush(true);
    for (let i = 0; i < 3; i++) {
      await second.settle();
      await t.guest.pull();
      await t.guest.settle();
    }
    assert.deepEqual(t.guest.owed(), [], 'answered by the desktop');
    assert.equal(brinAt(desk), 300, 'not taken again');
    assert.equal(brinAt(t.guest.vault()), 300);
    // What Sam does now is the desktop's to take.
    t.player.side.send(GM_USER, [move(desk, 125)]);
    for (let i = 0; i < 3; i++) {
      await second.settle();
      await t.guest.settle();
    }
    assert.equal(brinAt(desk), 125);
    assert.equal(brinAt(t.gm.vault), 75, 'the laptop took nothing');
    // The laptop takes it back (Play opened there last): the desktop stands by.
    await t.host.takeOver();
    await second.settle();
    assert.equal(second.referee, false);
    assert.equal(t.host.referee, true);
  } finally {
    second?.close();
    t.close();
  }
});

test('a second computer whose campaign hasn\'t caught up with a player let in puts them back, never takes them out', async () => {
  // The campaign as the desktop has it: from before Sam was let in (the laptop's Ballad put them in its players).
  const before = vault();
  (before.worlds!.w1!.tabletop as { members: unknown[] }).members = [];
  (before.worlds!.w1! as { updatedAt?: string }).updatedAt = '2026-12-01T00:00:00.000Z';
  const t = await online({ gmVault: copy(before) });
  const desk = copy(before);
  let second: TableHost | null = null;
  try {
    assert.ok((t.gm.vault.worlds!.w1!.tabletop as { members: { accountId: string }[] }).members.some((m) => m.accountId === SAM_USER), 'the laptop let Sam in');
    const found = await serverState(t);
    second = await TableHost.resume(t.hostDeps(() => desk, () => {}, (c) => void applyChanges(desk, copy(c))), { space: t.host.space, worldId: 'w1', invites: found.invites, people: found.people });
    await second.takeOver();
    await second.settle();
    assert.ok(t.cloud.spaces.get(t.host.space)!.members.get(SAM_USER)?.admitted, 'still at the table');
    assert.ok((desk.worlds!.w1!.tabletop as { members: { accountId: string }[] }).members.some((m) => m.accountId === SAM_USER), 'and back in the desktop’s campaign');
    // And the GM taking them out there does take them out.
    const world = desk.worlds!.w1!;
    const out = change('worlds', 'w1', { ...world, tabletop: { ...(world.tabletop as object), members: [] }, updatedAt: new Date(Date.now() + 1000).toISOString() });
    applyChanges(desk, [out]);
    second.changed([out]);
    await second.upkeep();
    await second.settle();
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.has(SAM_USER), false);
  } finally {
    second?.close();
    t.close();
  }
});

// -- 3. Presence by computer ---------------------------------------------------------------

test('presence by computer: a player on two computers is one person, counted twice, gone only when both are', async () => {
  const t = await online();
  try {
    // Sam's desktop: the same account, at the same table (as it comes through the account), a computer of its own.
    const desk = new TableGuest({ server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: 'sam-desk', keep: () => {}, show: () => {}, watching: () => true }, { ...copy(t.kept.guest!), stream: undefined, outbox: [] });
    await desk.check();
    t.guest.sayHere();
    desk.sayHere();
    await desk.settle();
    await t.settle();
    const sam = () => t.host.people().find((p) => p.user === SAM_USER)!;
    assert.deepEqual([sam().here, sam().watching, sam().computers], [true, true, 2]);
    assert.equal(t.host.people().filter((p) => p.user === SAM_USER).length, 1, 'one person');
    // The laptop leaves: Sam's still here, on one computer.
    t.guest.sayHere(true);
    await t.settle();
    assert.deepEqual([sam().here, sam().computers], [true, 1]);
    // The desktop too: gone.
    desk.sayHere(true);
    await desk.settle();
    await t.settle();
    assert.deepEqual([sam().here, sam().computers], [false, 0]);
    desk.close();
  } finally {
    t.close();
  }
});

// -- 4. A brought character's portrait --------------------------------------------------

test('a player\'s own portrait reaches the GM\'s computer sealed, and goes on to the table as the GM\'s files do', async () => {
  const picture = png(3000);
  const media: TableMedia = { gm: new Map(), player: new Map(), own: new Map([[PORTRAIT, picture]]) };
  const t = await online({ media });
  try {
    const brin = (t.gm.vault.pcs as Record<string, Record<string, unknown>>).brin!;
    t.player.side.send(GM_USER, [change('pcs', 'brin', { ...brin, ownerAccountId: SAM.id, portrait: PORTRAIT, updatedAt: '2026-12-21T00:00:00.000Z' })]);
    await t.settle();
    // The GM's computer has it beside the vault, as it was.
    assert.deepEqual(media.gm.get(PORTRAIT), picture);
    assert.equal((t.gm.vault.pcs as Record<string, { portrait?: string }>).brin!.portrait, PORTRAIT);
    // The player's copy at the table is gone; the table has the GM's, sealed (no byte of it as it was).
    const files = [...t.cloud.files.keys()];
    assert.ok(files.every((k) => !k.includes(`/${SAM_USER}/`)), 'the player\'s upload, taken and deleted');
    assert.equal(files.filter((k) => k.includes('/table/')).length, 1);
    assert.ok(![...t.cloud.files.values()].some((b) => Buffer.from(b).includes(Buffer.from(picture.subarray(8, 200)))));
    // The table's manifest names it, and the player's computer has it from there.
    assert.ok(Object.values(t.guest.state.records).some((r) => r.change?.collection === 'media' && r.change.id === PORTRAIT));
    assert.deepEqual(media.player.get(`maps/${PORTRAIT}`), picture);
  } finally {
    t.close();
  }
});

test('a player\'s picture the intent doesn\'t show, or that isn\'t a picture, isn\'t taken', async () => {
  const media: TableMedia = { gm: new Map(), player: new Map(), own: new Map([[PORTRAIT, new TextEncoder().encode('MZ not a picture at all, an executable')]]) };
  const t = await online({ media });
  try {
    const brin = (t.gm.vault.pcs as Record<string, Record<string, unknown>>).brin!;
    t.player.side.send(GM_USER, [change('pcs', 'brin', { ...brin, ownerAccountId: SAM.id, portrait: PORTRAIT, updatedAt: '2026-12-21T00:00:00.000Z' })]);
    await t.settle();
    assert.equal(media.gm.has(PORTRAIT), false, 'not a picture: never uploaded, never taken');
    assert.equal([...t.cloud.files.keys()].filter((k) => k.includes(`/${SAM_USER}/`)).length, 0);
  } finally {
    t.close();
  }
});

// -- 7. Tidying a player's computer ------------------------------------------------------

test('a player\'s computer drops a table\'s files when it\'s taken off the table, and ones no view has shown for 30 days', async () => {
  let clock = Date.now();
  const media: TableMedia = { gm: new Map([['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png', png(500, 3)]]), player: new Map() };
  const gmVault = vault();
  (gmVault.playScenes as Record<string, Record<string, unknown>>).s1!.image = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png';
  const t = await online({ media, gmVault, now: () => clock });
  try {
    assert.ok(media.player.has('maps/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png'));
    // An old file of the table's, kept here, that no view shows: kept until a month has gone by.
    media.player.set('maps/dddddddd-dddd-4ddd-8ddd-dddddddddddd.png', png(10));
    assert.equal(await t.guest.files!.tidy(true), 0);
    clock += KEPT_UNUSED_FOR - 1000;
    assert.equal(await t.guest.files!.tidy(true), 0);
    clock += 2000;
    assert.equal(await t.guest.files!.tidy(true), 1);
    assert.deepEqual([...media.player.keys()], ['maps/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png'], 'the one shown stays');
    // The GM takes Sam out of the campaign: off the table, and its files go from Sam's computer.
    const world = t.gm.vault.worlds!.w1!;
    t.gm.saved([change('worlds', 'w1', { ...world, tabletop: { ...(world.tabletop as object), members: [] } })]);
    await t.host.settle();
    await t.host.upkeep();
    await t.guest.check();
    assert.equal(t.guest.state.state, 'out');
    assert.equal(media.player.size, 0);
  } finally {
    t.close();
  }
});

// -- 8. Dyson Logos's maps -----------------------------------------------------------------

test('a Dyson Logos map is named by its catalog address, not uploaded; a player\'s computer that can\'t fetch it gets the GM\'s upload', async () => {
  const map = png(4000, 9);
  for (const reachable of [true, false]) {
    const media: TableMedia = { gm: new Map([[DYSON_MAP, map]]), player: new Map(), catalog: new Map([[DYSON_MAP, DYSON_URL]]), web: new Map(reachable ? [[DYSON_URL, map]] : []) };
    const gmVault = vault();
    (gmVault.playScenes as Record<string, Record<string, unknown>>).s1!.image = DYSON_MAP;
    const t = await online({ media, gmVault });
    try {
      await t.settle();
      await t.settle();
      assert.deepEqual(media.player.get(`maps/${DYSON_MAP}`), map, reachable ? 'fetched from its address' : 'fetched from the table');
      assert.equal(t.cloud.files.size, reachable ? 0 : 1, reachable ? 'nothing uploaded' : 'uploaded once asked');
      if (!reachable) assert.ok(t.cloud.wire.some((w) => w.event === 'want' && w.from === SAM_USER));
    } finally {
      t.close();
    }
  }
});

test('what a player\'s computer is told of a catalog map is checked: an address that isn\'t Dyson Logos\'s isn\'t one', () => {
  const m = { id: DYSON_MAP, kind: 'maps', n: 10, h: 'x'.repeat(43), t: 'png' };
  assert.equal(manifestHolds({ ...m, url: DYSON_URL }, DYSON_MAP), true);
  assert.equal(manifestHolds({ ...m, url: 'https://example.com/wp-content/uploads/2026/06/a.png' }, DYSON_MAP), false);
  assert.equal(manifestHolds({ ...m, url: 'http://dysonlogos.blog/wp-content/uploads/2026/06/a.png' }, DYSON_MAP), false);
});
