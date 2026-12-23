/**
 * Characters across computers (docs/shared-table.md, phase 5), on a cloud in
 * memory (fakeServer.ts): a player brings a character of theirs to a
 * campaign online; the GM's computer judges what comes (only their own
 * sheet, never what makes it the campaign's or theirs, never somebody
 * else's); the GM's changes come back to the player's own copy and on to
 * their other computer, which sits at the same table and plays from there
 * too; leaving takes the GM's copy away and leaves theirs; and nothing that
 * isn't in the campaign reaches the GM, nothing of the GM's reaches the
 * player's account.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromBase64, openRecord, type Account } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import { FakeNet, type FakeComputer } from '../fake';
import { judgeOnline } from '../referee';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable, type CloudTable } from './fakeTable';
import { type FakeTableCloud } from './fakeServer';
import { TableGuest } from './guest';
import { freshOwn, OwnSync, type JoinedTable } from './own';
import { openLiveFrame, type LiveFrame } from './sealing';
import { CloudTransport } from './transport';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const ALI_USER = '33333333-3333-4333-8333-333333333333';
const T0 = '2026-12-20T00:00:00.000Z';
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const pcs = (v: VaultFile) => (v.pcs ?? {}) as Record<string, Record<string, unknown>>;

/** The GM's campaign: Sam and Ali its players, Ali's rogue in the party, and everything the GM keeps to themselves. */
const gmVault = (): VaultFile => ({
  version: 12,
  worlds: {
    w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }, { accountId: ALI_USER }], live: { sceneId: 's1' } } as never },
    w2: { id: 'w2', name: 'Another Campaign', section: 'tabletop' },
  },
  boards: { b1: { id: 'b1', worldId: 'w1', title: 'The twist: the abbot is the drowned god' } },
  monsters: { gob: { id: 'gob', worldId: 'w1', name: 'Goblin Boss', hp: 21, ac: 17 } },
  tokens: { goblin: { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'gob', x: 200, y: 200, hidden: true, name: 'Ambusher' } },
  tableLog: { gmRoll: { id: 'gmRoll', worldId: 'w1', accountId: GM.id, text: 'Secret roll d20: 3', to: [] } },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel' }, s2: { id: 's2', worldId: 'w1', name: 'The Crypt (secret)' } },
  pcs: { rogue: { id: 'rogue', worldId: 'w1', ownerAccountId: ALI_USER, name: 'Ali’s Rogue', hp: 22, createdAt: T0, updatedAt: T0 } },
});
const GM_SECRETS = ['drowned god', 'Goblin Boss', 'Ambusher', 'Secret roll', 'Crypt (secret)', 'Another Campaign'];

/** Sam's laptop: Kael (theirs, in no campaign: their calendar is theirs alone), and Zed, whom they keep to themselves. */
const samVault = (local: string): VaultFile => ({
  version: 12,
  pcs: {
    kael: { id: 'kael', worldId: null, mine: true, ownerAccountId: local, name: 'Kael', hp: 18, createdAt: T0, updatedAt: T0, folder: 'Heroes', schedule: [{ id: 'x', note: 'Dentist on Friday' }] },
    zed: { id: 'zed', worldId: null, mine: true, ownerAccountId: local, name: 'Zed the Unrevealed', hp: 9, createdAt: T0, updatedAt: T0 },
  },
});

const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

test('the GM\'s computer judges a sheet from a player: their own (bringing it, changing it by hand), never another\'s, never what makes it the campaign\'s or theirs', () => {
  const v = gmVault();
  (v.pcs as Record<string, unknown>).mine1 = { id: 'mine1', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: 30, createdAt: T0, updatedAt: T0 };
  const intent = (...changes: TableChange[]) => tableMessage({ type: 'changes', from: SAM_USER, ownerId: GM.id, changes });
  const judged = (...changes: TableChange[]) => judgeOnline(intent(...changes), v, 'w1');
  const kael = { id: 'kael', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Kael', hp: 18, createdAt: T0, updatedAt: '2026-12-21T00:00:00.000Z', mine: true, folder: 'Heroes', schedule: [{ id: 'x' }] };
  // Bringing Kael: into the party as the GM's copy, without what's Sam's alone (their folder, their calendar).
  const brought = judged(change('pcs', 'kael', kael));
  assert.deepEqual(brought.taken, [change('pcs', 'kael', { id: 'kael', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Kael', hp: 18, createdAt: T0, updatedAt: kael.updatedAt, mine: false })]);
  // Not theirs to bring: one played by Ali, one for another campaign, one in Ali's character's place.
  assert.deepEqual(judged(change('pcs', 'kael', { ...kael, ownerAccountId: ALI_USER })).taken, []);
  assert.deepEqual(judged(change('pcs', 'kael', { ...kael, worldId: 'w2' })).taken, []);
  const inPlace = judged(change('pcs', 'rogue', { ...kael, id: 'rogue', name: 'Not The Rogue' }));
  assert.ok(!inPlace.taken.some((c) => (c.record as { name?: string }).name === 'Not The Rogue'));
  assert.equal((inPlace.corrections[0]!.record as { name: string }).name, 'Ali’s Rogue', 'the truth goes back');
  // Somebody else's sheet: a forged change to its name is refused.
  const forged = judged(change('pcs', 'rogue', { ...pcs(v).rogue, name: 'Renamed By Sam', updatedAt: '2026-12-22T00:00:00.000Z' }));
  assert.ok(!forged.taken.some((c) => (c.record as { name?: string }).name === 'Renamed By Sam'));
  // Their own: by hand, all of it (a player can always edit their sheet)...
  const own = judged(change('pcs', 'mine1', { ...pcs(v).mine1, hp: 12, name: 'Brin the Brave', updatedAt: '2026-12-22T00:00:00.000Z' }));
  assert.deepEqual([(own.taken[0]!.record as { hp: number }).hp, (own.taken[0]!.record as { name: string }).name], [12, 'Brin the Brave']);
  // ...but not the GM's to say: who plays it (given to Ali), which campaign it's in, when it was made.
  assert.deepEqual(judged(change('pcs', 'mine1', { ...pcs(v).mine1, ownerAccountId: ALI_USER, updatedAt: '2026-12-22T00:00:00.000Z' })).taken, []);
  assert.deepEqual(judged(change('pcs', 'mine1', { ...pcs(v).mine1, worldId: 'w2', updatedAt: '2026-12-22T00:00:00.000Z' })).taken, []);
  const made = judged(change('pcs', 'mine1', { ...pcs(v).mine1, createdAt: '1999-01-01T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z' }));
  assert.equal((made.taken[0]?.record as { createdAt?: string } | undefined)?.createdAt ?? T0, T0);
  // A few characters each at most; and nobody who isn't a player in the campaign brings anything.
  for (let i = 0; i < 3; i++) (v.pcs as Record<string, unknown>)[`more${i}`] = { id: `more${i}`, worldId: 'w1', ownerAccountId: SAM_USER, name: `More ${i}`, updatedAt: T0 };
  assert.deepEqual(judged(change('pcs', 'kael', kael)).taken, []);
  assert.deepEqual(judgeOnline(tableMessage({ type: 'changes', from: '44444444-4444-4444-8444-444444444444', ownerId: GM.id, changes: [change('pcs', 'x', { ...kael, id: 'x', ownerAccountId: '44444444-4444-4444-8444-444444444444' })] }), v, 'w1').taken, []);
});

/** Sam's sync on one of their computers, through the account. */
function syncOn(cloud: FakeTableCloud, account: Account, c: FakeComputer, tables: () => JoinedTable[], join: (t: JoinedTable) => void = () => {}, leave: (space: string) => void = () => {}) {
  return new OwnSync(
    {
      server: cloud.as(account.userId),
      account,
      local: c.me.id,
      vault: async () => copy(c.vault),
      // (What comes from the account: into the vault, and a character in a campaign on to its GM, as table.ts fromAccount does.)
      take: (changes) => {
        applyChanges(c.vault, copy(changes));
        c.side.mirror(c.me.id, changes.filter((x) => x.collection === 'pcs'));
      },
      tables,
      joinTable: join,
      leaveTable: leave,
      keep: () => {},
    },
    freshOwn(),
  );
}

/** Sam's desktop: another computer of theirs, the same Monospace account, its own local account; it sits at the table the laptop joined. */
function desktopOf(t: CloudTable) {
  const guests: TableGuest[] = [];
  const desktop = new FakeNet().add({ id: 'sam-desktop', name: 'Sam', email: '' }, { version: 12 }, (tr) => new CloudTransport(tr, () => guests));
  const join = (table: JoinedTable) => {
    const g = new TableGuest(
      { server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: 'sam-desktop', keep: () => {}, show: (changes) => desktop.side.mirror(GM_USER, changes) },
      { space: table.id, invite: table.invite, card: table.card, state: 'waiting', cursor: null, records: {}, own: null, roster: null, seen: null },
    );
    guests.push(g);
  };
  return { desktop, guests, join };
}

test('two computers of one player at a campaign online: brought on the laptop, played on the desktop; the GM\'s damage reaches both', async () => {
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: gmVault(), playerVault: samVault(SAM.id), worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER });
  const { desktop, guests, join } = desktopOf(t);
  const laptopTables = (): JoinedTable[] => [{ id: t.guest.space, invite: t.guest.state.invite, card: t.guest.state.card, updatedAt: '' }];
  const laptopSync = syncOn(t.cloud, t.playerAccount, t.player, laptopTables);
  const desktopSync = syncOn(t.cloud, t.playerAccount, desktop, () => guests.map((g) => ({ id: g.space, invite: g.state.invite, card: g.state.card, updatedAt: '' })), join);
  const settle = async () => {
    await t.settle();
    for (const g of guests) {
      await g.pull().catch(() => {});
      await g.settle();
    }
    await t.settle();
  };
  try {
    // Bring A Character, on the laptop: Kael goes into the GM's party; Sam's calendar and folder never do.
    assert.equal(t.player.side.bring('kael', GM_USER, 'w1'), 'done');
    await settle();
    const party = pcs(t.gm.vault).kael!;
    assert.deepEqual([party.name, party.ownerAccountId, party.mine, party.schedule, party.folder], ['Kael', SAM_USER, false, undefined, undefined]);
    // The laptop syncs; the desktop takes Kael (played by its own local account) and sits at the table too.
    await laptopSync.run();
    await desktopSync.run();
    assert.equal(guests.length, 1, 'the desktop joined the table the laptop did');
    await guests[0]!.check();
    await settle();
    assert.equal(guests[0]!.state.state, 'in', 'let in already: it\'s the same player');
    assert.deepEqual([pcs(desktop.vault).kael!.worldId, pcs(desktop.vault).kael!.ownerAccountId, pcs(desktop.vault).kael!.mine], ['w1', 'sam-desktop', true]);
    assert.deepEqual(pcs(desktop.vault).kael!.schedule, [{ id: 'x', note: 'Dentist on Friday' }], 'what’s theirs alone came with it');
    // On the desktop, Sam edits Kael by hand: it goes to the GM's computer (the desktop's own stream of intents) and comes to the laptop.
    desktop.saved([change('pcs', 'kael', { ...pcs(desktop.vault).kael, hp: 15, updatedAt: '2026-12-22T13:00:00.000Z' })]);
    await settle();
    assert.equal(pcs(t.gm.vault).kael!.hp, 15, 'the GM has the desktop’s change');
    assert.equal(pcs(t.player.vault).kael!.hp, 15, 'and the laptop, from the GM’s computer');
    // The laptop, then: its own stream still counts.
    t.player.saved([change('pcs', 'kael', { ...pcs(t.player.vault).kael, hp: 16, updatedAt: '2026-12-22T13:05:00.000Z' })]);
    await settle();
    assert.equal(pcs(t.gm.vault).kael!.hp, 16);
    // The GM damages Kael and gives him a condition: the player's own copy has it, on both computers, with what's theirs alone kept.
    t.gm.saved([change('pcs', 'kael', { ...pcs(t.gm.vault).kael, hp: 4, conditions: ['Poisoned'], updatedAt: '2026-12-22T14:00:00.000Z' })]);
    await settle();
    for (const [name, c] of [['laptop', t.player], ['desktop', desktop]] as const) {
      assert.deepEqual([pcs(c.vault).kael!.hp, pcs(c.vault).kael!.conditions, pcs(c.vault).kael!.mine], [4, ['Poisoned'], true], name);
      assert.deepEqual(pcs(c.vault).kael!.schedule, [{ id: 'x', note: 'Dentist on Friday' }], name);
    }
    // And through the account, too (the laptop's own copy synced: the same).
    await laptopSync.run();
    await desktopSync.run();
    assert.equal(pcs(desktop.vault).kael!.hp, 4);
  } finally {
    for (const g of guests) g.close();
    t.close();
  }
});

test('leaving online: the GM\'s party copy goes, the character stays the player\'s; the other computer leaves the table too', async () => {
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: gmVault(), playerVault: samVault(SAM.id), worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER });
  const left: string[] = [];
  let tables: JoinedTable[] = [{ id: t.guest.space, invite: t.guest.state.invite, card: t.guest.state.card, updatedAt: '' }];
  const laptopSync = syncOn(t.cloud, t.playerAccount, t.player, () => tables);
  const desktop = new FakeNet().add({ id: 'sam-desktop', name: 'Sam', email: '' }, { version: 12 });
  let desktopTables: JoinedTable[] = [];
  const desktopSync = syncOn(t.cloud, t.playerAccount, desktop, () => desktopTables, (x) => (desktopTables = [x]), (space) => (left.push(space), (desktopTables = [])));
  try {
    t.player.side.bring('kael', GM_USER, 'w1');
    await t.settle();
    await laptopSync.run();
    await desktopSync.run();
    assert.equal(desktopTables.length, 1);
    // The character leaves (taken out on its sheet): the GM's copy to the GM's Trash, Sam's untouched.
    t.player.side.leave('kael', 'w1');
    await t.settle();
    assert.ok(pcs(t.gm.vault).kael!.deletedAt);
    assert.ok(!pcs(t.player.vault).kael!.deletedAt);
    // Brought back, then Sam leaves the campaign: out of its players, their characters out of the party, theirs still.
    t.player.saved([change('pcs', 'kael', { ...pcs(t.player.vault).kael, worldId: null, updatedAt: '2026-12-22T15:00:00.000Z' })]);
    assert.equal(t.player.side.bring('kael', GM_USER, 'w1'), 'done');
    await t.settle();
    assert.ok(!pcs(t.gm.vault).kael!.deletedAt, 'brought back');
    assert.deepEqual(t.player.side.leaveCampaign(GM_USER, 'w1'), ['kael']);
    await t.settle();
    assert.ok(pcs(t.gm.vault).kael!.deletedAt);
    assert.ok(!((t.gm.vault.worlds as Record<string, { tabletop: { members: { accountId: string }[] } }>).w1!.tabletop.members.some((m) => m.accountId === SAM_USER)));
    assert.equal(pcs(t.player.vault).kael!.name, 'Kael');
    assert.ok(!pcs(t.player.vault).kael!.deletedAt);
    // Off the table on this computer: the account says so, and the desktop leaves it too.
    tables = [];
    await laptopSync.run();
    await desktopSync.run();
    assert.deepEqual(left, [t.guest.space]);
  } finally {
    t.close();
  }
});

test('nothing hidden, both ways: the GM\'s changes never put the campaign in the player\'s account; the player\'s other characters never reach the GM', async () => {
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: gmVault(), playerVault: samVault(SAM.id), worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER });
  const sync = syncOn(t.cloud, t.playerAccount, t.player, () => [{ id: t.guest.space, invite: t.guest.state.invite, card: t.guest.state.card, updatedAt: '' }]);
  try {
    await sync.run();
    t.player.side.bring('kael', GM_USER, 'w1');
    await t.settle();
    // The GM plays on: Kael hurt, a secret roll, the hidden goblin moved, a board changed.
    t.gm.saved([
      change('pcs', 'kael', { ...pcs(t.gm.vault).kael, hp: 2, updatedAt: '2026-12-22T16:00:00.000Z' }),
      change('tableLog', 'gmRoll2', { id: 'gmRoll2', worldId: 'w1', accountId: GM.id, text: 'Secret roll d100: 99', to: [] }),
      change('tokens', 'goblin', { ...(t.gm.vault.tokens as Record<string, object>).goblin, x: 400 }),
      change('boards', 'b1', { id: 'b1', worldId: 'w1', title: 'The twist: the abbot is the drowned god, still' }),
    ]);
    await t.settle();
    await sync.run();
    // Everything Sam's account holds, opened with Sam's key: their two characters, nothing else.
    const held: { c: string; id: string; r: unknown }[] = [];
    for (const row of t.cloud.own.get(SAM_USER)!.values()) {
      const plain = await openRecord(row.sealed, new Map([[1, t.playerAccount.accountKey]]), { space: `own:${SAM_USER}`, id: row.id, epoch: 1 });
      held.push(JSON.parse(new TextDecoder().decode(plain!)) as { c: string; id: string; r: unknown });
    }
    assert.deepEqual(held.filter((h) => h.c !== 'tables').map((h) => `${h.c}/${h.id}`).sort(), ['pcs/kael', 'pcs/zed']);
    assert.equal((held.find((h) => h.id === 'kael')!.r as { hp: number }).hp, 2, 'the GM’s damage is in Kael’s own sheet');
    const account = JSON.stringify(held);
    for (const s of [...GM_SECRETS, 'Secret roll d100', 'Ali’s Rogue', 'rogue']) assert.ok(!account.includes(s), `${s} is never in Sam's account`);
    // Nothing of Sam's account is the GM's to read: not a record, not a file.
    assert.deepEqual((await t.cloud.as(GM_USER).pullOwn(null)).records, []);
    assert.equal(await t.cloud.as(GM_USER).getOwnFile([...(t.cloud.ownFiles.get(SAM_USER)?.keys() ?? ['0'.repeat(32)])][0]!), null);
    // Everything the GM's computer has, and every intent Sam's computer sent it (opened with Sam's own key, which the GM has): Zed never, nor Sam's calendar.
    const gmSide: unknown[] = [t.gm.vault, t.kept.host];
    const own = new Map([[1, fromBase64(t.kept.host!.people[SAM_USER]!.own)!]]);
    for (const w of t.cloud.wire.filter((x) => x.from === SAM_USER && x.event === 'intent')) gmSide.push(await openLiveFrame(w.payload as LiveFrame, own, t.host.space, 'intent', t.playerAccount.signPublic));
    assert.ok(gmSide.length > 2 && gmSide.slice(2).every(Boolean), 'the intents open for the GM');
    const gm = JSON.stringify(gmSide);
    assert.ok(gm.includes('Kael'));
    for (const s of ['Zed the Unrevealed', 'zed', 'Dentist on Friday', 'Heroes']) assert.ok(!gm.includes(s), `${s} never reaches the GM`);
  } finally {
    t.close();
  }
});
