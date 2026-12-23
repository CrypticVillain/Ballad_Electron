/**
 * The table's contract: the referee run through a transport, between two
 * computers (fake.ts): a GM's and a player's, each with its own vaults.
 * Written against TableSide and TableTransport only, so every transport runs
 * the same scenarios: the one-computer table's (fake.ts, as local.ts carries
 * them) and the cloud's (cloud/fakeTable.ts: a campaign online, the GM's
 * computer publishing, the player's watching, through a cloud in memory).
 *
 * Online (phase 3), a player's side sends what it would change to the GM's
 * computer as intents, which the referee there judges and answers: every
 * scenario runs through both transports, `settle()` waiting for what's said
 * to arrive. What a scenario checks of a window is what it shows last for each
 * record (online a window hears its correction, then the published record).
 * The one-computer table's email invites aren't a campaign online's (its
 * invite is a link: cloud/cloud.test.ts); online, those two scenarios check
 * the link's way: listed, counted, joined or not.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TableChange } from '../../shared/ipc';
import { changeKind, isTableMessage, TABLE_PROTOCOL, tableMessage, type TableMessage } from '../../shared/table/protocol';
import { makeAccount } from '../../shared/cloud/seal';
import { cloudTable, type CloudTable } from './cloud/fakeTable';
import { peekInvite, TableGuest } from './cloud/guest';
import { FakeNet, type FakeComputer } from './fake';
import type { VaultFile } from './transport';

const GM = { id: 'gm', name: 'Gwen', email: 'gwen@table.test' };
const SAM = { id: 'sam', name: 'Sam', email: 'sam@table.test' };
const BRIN_AT = '2026-12-20T00:00:00.000Z';
const brin = { id: 'pc1', worldId: 'w1', ownerAccountId: 'sam', name: 'Brin', hp: 30, updatedAt: BRIN_AT };

const gmVault = (): VaultFile => ({
  version: 7,
  worlds: {
    w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: 'sam' }], live: { sceneId: 's1' } } as never },
    w2: { id: 'w2', name: 'Another Table', section: 'tabletop', tabletop: { invites: [{ email: 'Sam@Table.test', sentAt: '2026-12-01T00:00:00.000Z' }] } },
  },
  boards: { b1: { id: 'b1', worldId: 'w1', title: 'The twist' } },
  randomTables: { rt1: { id: 'rt1', worldId: 'w1', name: 'Secret Plot Twists' } },
  macros: { m1: { id: 'm1', worldId: 'w1', accountId: 'gm' }, m2: { id: 'm2', worldId: 'w1', accountId: 'sam' } },
  tableLog: {
    hello: { id: 'hello', worldId: 'w1', accountId: 'gm', text: 'Welcome' },
    toAli: { id: 'toAli', worldId: 'w1', accountId: 'gm', text: 'Psst', to: ['ali'] },
    gmRoll: { id: 'gmRoll', worldId: 'w1', accountId: 'gm', text: 'd20: 3', to: [] },
  },
  tokens: {
    brin: { id: 'brin', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'pc1', x: 25, y: 25, size: 'medium', effects: [{ id: 'bless', by: 'gm' }, { id: 'curse', by: 'gm', hidden: true }] },
    goblin: { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', x: 200, y: 200, size: 'small', hidden: true, effects: [{ id: 'sleep', by: 'gm' }] },
    ogre: { id: 'ogre', worldId: 'w1', sceneId: 's1', kind: 'monster', x: 300, y: 300, size: 'large', effects: [{ id: 'gmHex', by: 'gm' }] },
  },
  playScenes: {
    s1: {
      id: 's1',
      worldId: 'w1',
      music: ['tavern'],
      combat: { round: 1, turn: 0 },
      grid: { size: 50, distance: 5, unit: 'ft' },
      walls: [
        { id: 'near', kind: 'door', points: [{ x: 50, y: 0 }, { x: 50, y: 50 }] },
        { id: 'locked', kind: 'door', locked: true, points: [{ x: 500, y: 0 }, { x: 500, y: 50 }] },
      ],
    },
  },
  pcs: { pc1: { ...brin } },
});

/** Kael: another of Sam's characters, in no campaign (phase 5: brought to one). */
const KAEL = { id: 'kael', worldId: null, ownerAccountId: 'sam', name: 'Kael', hp: 18, updatedAt: BRIN_AT };
const playerVault = (): VaultFile => ({ version: 7, pcs: { pc1: { ...brin, mine: true }, kael: { ...KAEL, mine: true } } });

/** A GM's computer and a player's, Play open on the GM's campaign on both: on one computer's terms (fake.ts). */
function table() {
  const net = new FakeNet();
  const gm = net.add(GM, gmVault());
  const player = net.add(SAM, playerVault());
  gm.playing = { ownerId: 'gm', worldId: 'w1' };
  player.playing = { ownerId: 'gm', worldId: 'w1' };
  return { net, gm, player };
}

/**
 * The two computers as each transport has them; `settle`: what was said has arrived (online, sealed and opened);
 * `gmAway` / `gmBack`: the GM's computer off the table and back (one computer: its vault file can't be written for a
 * while; online: its Ballad closes, and opens again).
 */
type Table = { kind: 'local' | 'cloud'; gm: FakeComputer; player: FakeComputer; settle(): Promise<void>; gmAway(): void; gmBack(): Promise<void>; cloud?: CloudTable };
const TRANSPORTS: Record<Table['kind'], () => Promise<Table>> = {
  local: async () => {
    const t = table();
    return { kind: 'local', ...t, settle: async () => {}, gmAway: () => void (t.gm.online = false), gmBack: async () => t.net.connect(t.gm) };
  },
  cloud: async () => {
    const t = await cloudTable({ gm: GM, player: SAM, gmVault: gmVault(), playerVault: playerVault(), worldId: 'w1' });
    t.gm.playing = { ownerId: 'gm', worldId: 'w1' };
    t.player.playing = { ownerId: 'gm', worldId: 'w1' };
    return { kind: 'cloud', gm: t.gm, player: t.player, settle: t.settle, gmAway: t.gmAway, gmBack: t.gmBack, cloud: t };
  },
};

/** What a window shows last of each record it was sent, by id. */
const lastShown = (computer: FakeComputer) => new Map(computer.window.flat().map((c) => [c.id, c.record]));

/** A scenario of the contract, run through every transport (`cloud: false`: not online; a string: online in a later phase, as a todo). */
function scenario(name: string, run: (t: Table) => Promise<void> | void, o: { cloud: boolean | string; local?: boolean } = { cloud: true }) {
  describe(name, () => {
    for (const kind of ['local', 'cloud'] as const) {
      if ((kind === 'cloud' && o.cloud === false) || (kind === 'local' && o.local === false)) continue;
      if (kind === 'cloud' && typeof o.cloud === 'string') {
        test(`${kind}`, { todo: o.cloud }, () => {});
        continue;
      }
      test(kind, async () => {
        const t = await TRANSPORTS[kind]();
        try {
          await run(t);
        } finally {
          t.cloud?.close();
        }
      });
    }
  });
}
const record = (vault: VaultFile, collection: string, id: string) => (vault[collection] as Record<string, Record<string, unknown>> | undefined)?.[id];
/** What a computer's main window does with its own changes: saves them, then relays them (main/table.ts relay). */
const saved = (computer: FakeComputer, changes: TableChange[]) => computer.saved(changes);
const change = (collection: string, id: string, rec: unknown): TableChange => ({ collection, id, record: rec });

scenario('a player sees a campaign without the GM\'s planning, tables, others\' macros or whispers, or hidden effects', async (t) => {
  const { player, gm } = t;
  const seen = JSON.parse(player.side.load('gm', 'w1')!) as Record<string, Record<string, Record<string, unknown>>>;
  assert.equal(seen.boards, undefined);
  assert.deepEqual(seen.randomTables ?? {}, {});
  assert.deepEqual(Object.keys(seen.macros!), ['m2']);
  assert.deepEqual(Object.keys(seen.tableLog!), ['hello']);
  assert.deepEqual(seen.tokens!.brin!.effects, [{ id: 'bless', by: 'gm' }]);
  // A hidden token's effects never show; online, the token itself never leaves the GM's computer.
  if (t.kind === 'local') assert.deepEqual(seen.tokens!.goblin!.effects, []);
  else assert.equal(seen.tokens!.goblin, undefined);
  assert.deepEqual(Object.keys(seen.worlds!), ['w1']);
  // The GM: everything but their planning.
  const all = JSON.parse(gm.side.load('gm', 'w1')!) as Record<string, Record<string, unknown>>;
  assert.equal(all.boards, undefined);
  assert.deepEqual(Object.keys(all.randomTables!), ['rt1']);
  assert.deepEqual(Object.keys(all.tableLog!).sort(), ['gmRoll', 'hello', 'toAli']);
  assert.equal(player.side.load('gm', 'nowhere'), null);
});

scenario('a player\'s allowed changes reach the GM\'s vault; refused ones never do', async (t) => {
  const { player, gm } = t;
  player.side.send('gm', [
    change('tableLog', 'hi', { id: 'hi', worldId: 'w1', accountId: 'sam', text: 'Hello!' }),
    change('tableLog', 'fake', { id: 'fake', worldId: 'w1', accountId: 'gm', text: 'I am the GM' }),
    change('macros', 'm2', { id: 'm2', worldId: 'w1', accountId: 'sam', label: 'Attack' }),
    change('macros', 'm1', { id: 'm1', worldId: 'w1', accountId: 'gm', label: 'Stolen' }),
    change('randomTables', 'rt1', null),
    change('tokens', 'brin', { ...record(gm.vault, 'tokens', 'brin'), x: 75 }),
  ]);
  await t.settle();
  assert.equal(record(gm.vault, 'tableLog', 'hi')?.text, 'Hello!');
  assert.equal(record(gm.vault, 'tableLog', 'fake'), undefined);
  assert.equal(record(gm.vault, 'macros', 'm2')?.label, 'Attack');
  assert.equal(record(gm.vault, 'macros', 'm1')?.label, undefined);
  assert.ok(record(gm.vault, 'randomTables', 'rt1'));
  assert.equal(record(gm.vault, 'tokens', 'brin')?.x, 75);
  // Nothing went the other way, and nothing reached the player's own vault.
  assert.equal(record(player.vault, 'tableLog', 'hi'), undefined);
  // What wasn't taken shows as it is: the GM's macro (online: never theirs to see), not the made-up line.
  if (t.kind === 'cloud') {
    assert.equal(lastShown(player).get('fake'), null);
    assert.equal(lastShown(player).get('m1'), null);
  }
});

scenario('a scene from a player: the turn order and a door in reach, never its music or a locked door; the truth goes back', async (t) => {
  const { player, gm } = t;
  const scene = record(gm.vault, 'playScenes', 's1')!;
  const walls = (scene.walls as { id: string }[]).map((w) => ({ ...w, open: true }));
  player.side.send('gm', [change('playScenes', 's1', { ...scene, music: [], combat: { round: 1, turn: 1 }, walls })]);
  await t.settle();
  const now = record(gm.vault, 'playScenes', 's1')!;
  assert.deepEqual(now.music, ['tavern']);
  assert.deepEqual(now.combat, { round: 1, turn: 1 });
  const doors = now.walls as { id: string; open?: boolean }[];
  assert.equal(doors.find((w) => w.id === 'near')?.open, true);
  assert.equal(doors.find((w) => w.id === 'locked')?.open, undefined);
  // Corrected: the player's window is sent the scene as the campaign has it.
  if (t.kind === 'local') assert.equal(player.window.length, 1);
  assert.deepEqual(lastShown(player).get('s1'), now);
});

scenario('a scene a player makes up is refused', async (t) => {
  const { player, gm } = t;
  player.side.send('gm', [change('playScenes', 'made-up', { id: 'made-up', worldId: 'w1' })]);
  await t.settle();
  assert.equal(record(gm.vault, 'playScenes', 'made-up'), undefined);
});

scenario('a token\'s effects: a player changes their own, not the GM\'s hidden ones, nor another\'s; the correction shows only what they may see', async (t) => {
  const { player, gm } = t;
  const brinToken = record(gm.vault, 'tokens', 'brin')!;
  const ogre = record(gm.vault, 'tokens', 'ogre')!;
  player.side.send('gm', [
    // Their own token: Bless ended, their own Haste added; the GM's hidden curse can't go.
    change('tokens', 'brin', { ...brinToken, effects: [{ id: 'haste', by: 'sam' }] }),
    // Another's token: the GM's hex can't be ended.
    change('tokens', 'ogre', { ...ogre, effects: [] }),
  ]);
  await t.settle();
  assert.deepEqual(record(gm.vault, 'tokens', 'brin')?.effects, [{ id: 'curse', by: 'gm', hidden: true }, { id: 'haste', by: 'sam' }]);
  assert.deepEqual(record(gm.vault, 'tokens', 'ogre')?.effects, [{ id: 'gmHex', by: 'gm' }]);
  if (t.kind === 'local') assert.equal(player.window.length, 1);
  const shown = lastShown(player);
  const corrected = Object.fromEntries(['brin', 'ogre'].map((id) => [id, (shown.get(id) as { effects: unknown }).effects]));
  assert.deepEqual(corrected, { brin: [{ id: 'haste', by: 'sam' }], ogre: [{ id: 'gmHex', by: 'gm' }] });
  // Nothing of the GM's hidden curse ever reaches the player's window.
  assert.ok(!JSON.stringify(player.window).includes('curse'));
});

scenario('the GM\'s own changes are taken as they are, and the GM\'s window is never corrected', async (t) => {
  const { gm } = t;
  gm.side.send('gm', [change('randomTables', 'rt1', null), change('playScenes', 's1', { ...record(gm.vault, 'playScenes', 's1'), music: [] })]);
  assert.equal(record(gm.vault, 'randomTables', 'rt1'), undefined);
  assert.deepEqual(record(gm.vault, 'playScenes', 's1')?.music, []);
  assert.equal(gm.window.length, 0);
});

scenario('sheets are mirrored both ways while the player is in the campaign; the newer wins', async (t) => {
  const { player, gm } = t;
  // The player's own change: into the GM's party copy.
  const later = '2026-12-21T00:00:00.000Z';
  saved(player, [change('pcs', 'pc1', { ...brin, hp: 25, mine: true, updatedAt: later })]);
  await t.settle();
  assert.deepEqual(record(gm.vault, 'pcs', 'pc1'), { ...brin, hp: 25, mine: false, updatedAt: later });
  // The GM's change: into the player's character.
  const latest = '2026-12-22T00:00:00.000Z';
  saved(gm, [change('pcs', 'pc1', { ...brin, hp: 12, mine: false, updatedAt: latest })]);
  await t.settle();
  assert.deepEqual(record(player.vault, 'pcs', 'pc1'), { ...brin, hp: 12, mine: true, updatedAt: latest });
  // An older copy never overwrites a newer one.
  saved(player, [change('pcs', 'pc1', { ...brin, hp: 99, mine: true, updatedAt: BRIN_AT })]);
  await t.settle();
  assert.equal(record(gm.vault, 'pcs', 'pc1')?.hp, 12);
  // The GM trashing their copy leaves the player's alone.
  saved(gm, [change('pcs', 'pc1', { ...brin, hp: 12, deletedAt: latest, updatedAt: '2026-12-23T00:00:00.000Z' })]);
  await t.settle();
  assert.equal(record(player.vault, 'pcs', 'pc1')?.deletedAt, undefined);
  // What went between them went as versioned messages (online: sealed intents, which the GM's computer takes only as the protocol's).
  if (t.kind === 'local') {
    assert.ok(t.gm.net.carried.length > 0);
    for (const wire of t.gm.net.carried) assert.equal((JSON.parse(wire) as TableMessage).v, TABLE_PROTOCOL);
  } else assert.ok(t.cloud!.cloud.wire.some((w) => w.event === 'intent' && w.from === 'sam'));
});

scenario('a player\'s change to their sheet at the table reaches both vaults', async (t) => {
  const { player, gm } = t;
  const later = '2026-12-21T00:00:00.000Z';
  player.side.send('gm', [change('pcs', 'pc1', { ...brin, hp: 20, updatedAt: later })]);
  await t.settle();
  assert.equal(record(gm.vault, 'pcs', 'pc1')?.hp, 20);
  assert.equal(record(player.vault, 'pcs', 'pc1')?.hp, 20);
  assert.equal(record(player.vault, 'pcs', 'pc1')?.mine, true);
});

scenario('bringing a character of theirs: into the GM\'s party, mirrored both ways; one in a campaign, or a campaign they aren\'t in, can\'t be', async (t) => {
  const { player, gm } = t;
  // A campaign they aren't a player in (yet): it waits (online: until the GM's computer lets them in).
  assert.equal(player.side.bring('kael', 'gm', 'w2'), 'wait');
  assert.equal(player.side.bring('kael', 'gm', 'w1'), 'done');
  await t.settle();
  assert.equal(record(player.vault, 'pcs', 'kael')?.worldId, 'w1');
  assert.equal(record(player.vault, 'pcs', 'kael')?.mine, true);
  const party = record(gm.vault, 'pcs', 'kael');
  assert.deepEqual([party?.name, party?.worldId, party?.ownerAccountId, party?.mine], ['Kael', 'w1', 'sam', false]);
  // The GM's change (damage) comes back to the player's own character.
  const later = '2026-12-23T00:00:00.000Z';
  saved(gm, [change('pcs', 'kael', { ...party, hp: 3, updatedAt: later })]);
  await t.settle();
  assert.equal(record(player.vault, 'pcs', 'kael')?.hp, 3);
  assert.equal(record(player.vault, 'pcs', 'kael')?.mine, true);
  // The player's change by hand goes to the GM's copy.
  saved(player, [change('pcs', 'kael', { ...record(player.vault, 'pcs', 'kael'), hp: 18, updatedAt: '2026-12-24T00:00:00.000Z' })]);
  await t.settle();
  assert.equal(record(gm.vault, 'pcs', 'kael')?.hp, 18);
  // One campaign at a time: in one now, it can't be brought again; nor a character that isn't one of theirs.
  assert.equal(player.side.bring('kael', 'gm', 'w1'), 'no');
  assert.equal(player.side.bring('nobody', 'gm', 'w1'), 'no');
  // Leaving with it: the GM's copy goes; the player's stays theirs.
  player.side.leave('kael', 'w1');
  await t.settle();
  assert.ok(record(gm.vault, 'pcs', 'kael')?.deletedAt);
  assert.ok(!record(player.vault, 'pcs', 'kael')?.deletedAt);
});

scenario('invites: listed for the invited, counted, joined or declined', async (t) => {
  if (t.kind === 'cloud') {
    // Online the invite is a link: whose campaign it is (listed), waiting for the GM's computer (counted), let in (joined).
    const c = t.cloud!;
    const ali = await makeAccount('ali');
    const link = await c.host.invite('The Sunken Lantern');
    const offer = await peekInvite(c.cloud.as('ali'), link);
    assert.deepEqual(offer.offer, { gm: 'Gwen', campaign: 'The Sunken Lantern', mine: null });
    const deps = { server: c.cloud.as('ali'), account: ali.account, name: 'Ali', local: 'ali', keep: () => {}, show: () => {} };
    const aliGuest = await TableGuest.join(deps, link);
    await c.host.upkeep().catch(() => {});
    try {
      await aliGuest.check();
      await c.settle();
      assert.equal(aliGuest.state.state, 'in');
      assert.ok(c.host.status().people.some((p) => p.user === 'ali' && p.state === 'in'));
      assert.ok((record(t.gm.vault, 'worlds', 'w1') as { tabletop: { members: { accountId: string }[] } }).tabletop.members.some((m) => m.accountId === 'ali'));
      // Sam, already at the table: the same link offers nothing new.
      assert.equal((await peekInvite(c.cloud.as('sam'), link)).offer.mine, 'player');
    } finally {
      aliGuest.close();
    }
    return;
  }
  const { player, gm } = t;
  const net = gm.net;
  assert.deepEqual(player.side.invites().map((i) => [i.ownerId, i.worldId, i.ownerName]), [['gm', 'w2', 'Gwen']]);
  assert.deepEqual(gm.side.inviteCounts(), { sam: 1 });
  assert.deepEqual(gm.side.invites(), []);
  assert.deepEqual(player.side.campaigns().map((c) => [c.worldId, c.owner]), [['w1', false]]);
  // Joining: a player now, the invite gone.
  assert.equal(player.side.answer('gm', 'w2', true), true);
  const w2 = record(gm.vault, 'worlds', 'w2') as { tabletop: { members: unknown[]; invites: unknown[] }; updatedAt: string };
  assert.deepEqual(w2.tabletop.members, [{ accountId: 'sam' }]);
  assert.deepEqual(w2.tabletop.invites, []);
  assert.equal(w2.updatedAt, net.now);
  assert.deepEqual(player.side.campaigns().map((c) => c.worldId).sort(), ['w1', 'w2']);
  assert.deepEqual(player.side.invites(), []);
  assert.deepEqual(gm.side.inviteCounts(), {});
  // No invite, nothing to answer.
  assert.equal(player.side.answer('gm', 'w2', true), false);
});

scenario('declining an invite: the GM sees it declined', async (t) => {
  if (t.kind === 'cloud') {
    // Online: somebody who opened the link and went (never let in, or leaving before) isn't at the table, and the GM sees nobody waiting.
    const c = t.cloud!;
    const ali = await makeAccount('ali');
    const link = await c.host.invite('The Sunken Lantern');
    const aliGuest = await TableGuest.join({ server: c.cloud.as('ali'), account: ali.account, name: 'Ali', local: 'ali', keep: () => {}, show: () => {} }, link);
    await aliGuest.leave();
    await c.host.upkeep();
    assert.deepEqual(c.host.status().people.map((p) => p.user), ['sam']);
    assert.ok(!(record(t.gm.vault, 'worlds', 'w1') as { tabletop: { members: { accountId: string }[] } }).tabletop.members.some((m) => m.accountId === 'ali'));
    return;
  }
  const { player, gm } = t;
  assert.equal(player.side.answer('gm', 'w2', false), true);
  const w2 = record(gm.vault, 'worlds', 'w2') as { tabletop: { members?: unknown[]; invites: unknown[]; declined: unknown[] } };
  assert.equal(w2.tabletop.members, undefined);
  assert.deepEqual(w2.tabletop.declined, [{ email: 'sam@table.test', sentAt: gm.net.now }]);
});

scenario('leaving a campaign: out of its players, their characters to the GM\'s Trash (not theirs), Play\'s window closed', async (t) => {
  const { player, gm } = t;
  const net = player.net;
  assert.deepEqual(player.side.leaveCampaign('gm', 'w1'), ['pc1']);
  await t.settle();
  const w1 = record(gm.vault, 'worlds', 'w1') as { tabletop: { members: unknown[] } };
  assert.deepEqual(w1.tabletop.members, []);
  assert.equal(record(gm.vault, 'pcs', 'pc1')?.deletedAt, net.now);
  assert.equal(record(player.vault, 'pcs', 'pc1')?.deletedAt, undefined);
  assert.equal(player.playing, null);
  assert.deepEqual(player.side.campaigns(), []);
  // Not a player there any more: nothing to leave, and their sheet's changes aren't mirrored.
  assert.deepEqual(player.side.leaveCampaign('gm', 'w1'), []);
  saved(player, [change('pcs', 'pc1', { ...brin, hp: 1, updatedAt: '2026-12-30T00:00:00.000Z' })]);
  await t.settle();
  assert.equal(record(gm.vault, 'pcs', 'pc1')?.hp, 30);
});

scenario('a character leaving a campaign: the GM\'s copy goes, the player\'s stays', async (t) => {
  const { player, gm } = t;
  const net = player.net;
  player.side.leave('pc1', 'w1');
  await t.settle();
  assert.equal(record(gm.vault, 'pcs', 'pc1')?.deletedAt, net.now);
  assert.equal(record(player.vault, 'pcs', 'pc1')?.deletedAt, undefined);
  // Their own Play window, open on that campaign (the GM's), is told: the character goes from the table there too.
  assert.ok(player.window.flat().some((c) => c.collection === 'pcs' && c.id === 'pc1' && (c.record as { deletedAt?: string }).deletedAt === net.now));
  // The GM can't take a player's character out this way.
  const before = gm.window.length;
  gm.side.leave('pc1', 'w1');
  await t.settle();
  assert.equal(gm.window.length, before);
});

scenario('a GM\'s computer offline: what a player sends waits, counts for the referee, and arrives in order', async (t) => {
  const { player, gm } = t;
  t.gmAway();
  const scene = record(gm.vault, 'playScenes', 's1')!;
  player.side.send('gm', [change('playScenes', 's1', { ...scene, combat: { round: 2, turn: 0 } })]);
  player.side.send('gm', [change('tableLog', 'hi', { id: 'hi', worldId: 'w1', accountId: 'sam', text: 'Anyone?' })]);
  await t.settle();
  assert.deepEqual(record(gm.vault, 'playScenes', 's1')?.combat, { round: 1, turn: 0 });
  // The referee counts what's owed: the next scene change starts from round 2.
  const owedScene = player.side.transport.owed('gm').find((c) => c.collection === 'playScenes')?.record as Record<string, unknown>;
  assert.deepEqual(owedScene.combat, { round: 2, turn: 0 });
  await t.gmBack();
  await t.settle();
  assert.deepEqual(record(gm.vault, 'playScenes', 's1')?.combat, { round: 2, turn: 0 });
  assert.equal(record(gm.vault, 'tableLog', 'hi')?.text, 'Anyone?');
  assert.deepEqual(player.side.transport.owed('gm'), []);
});

scenario(
  'online: the GM\'s changes reach a player watching, live; what they may not see never does',
  async (t) => {
    const { gm, player } = t;
    const scene = record(gm.vault, 'playScenes', 's1')!;
    gm.side.send('gm', [
      change('tableLog', 'go', { id: 'go', worldId: 'w1', accountId: 'gm', text: 'Roll for initiative!' }),
      change('tableLog', 'psst2', { id: 'psst2', worldId: 'w1', accountId: 'gm', text: 'Only Ali', to: ['ali'] }),
      change('tableLog', 'gmRoll2', { id: 'gmRoll2', worldId: 'w1', accountId: 'gm', text: 'd20: 19', to: [] }),
      change('tokens', 'goblin', { ...record(gm.vault, 'tokens', 'goblin'), x: 250 }),
      change('tokens', 'ogre', { ...record(gm.vault, 'tokens', 'ogre'), x: 350 }),
      change('playScenes', 's1', { ...scene, combat: { round: 2, turn: 0 } }),
    ]);
    await t.settle();
    const seen = player.window.flat();
    assert.deepEqual(seen.find((c) => c.id === 'go')?.record, { id: 'go', worldId: 'w1', accountId: 'gm', text: 'Roll for initiative!' });
    assert.equal((seen.find((c) => c.id === 'ogre')?.record as { x: number }).x, 350);
    assert.deepEqual((seen.find((c) => c.id === 's1')?.record as { combat: unknown }).combat, { round: 2, turn: 0 });
    for (const hidden of ['psst2', 'gmRoll2', 'goblin']) assert.equal(seen.find((c) => c.id === hidden), undefined, `${hidden} never reaches the player`);
    // And the campaign as Play's window loads it has the same.
    const loaded = JSON.parse(player.side.load('gm', 'w1')!) as Record<string, Record<string, unknown>>;
    assert.ok(loaded.tableLog!.go);
    assert.equal(loaded.tableLog!.psst2, undefined);
    // The GM shows another scene: the first one goes from the player's table, with its tokens.
    gm.side.send('gm', [change('playScenes', 's2', { id: 's2', worldId: 'w1', name: 'The Docks' }), change('worlds', 'w1', { ...record(gm.vault, 'worlds', 'w1'), tabletop: { ...(record(gm.vault, 'worlds', 'w1')!.tabletop as object), live: { sceneId: 's2', startedAt: '', shownOnly: true } } })]);
    await t.settle();
    const now = JSON.parse(player.side.load('gm', 'w1')!) as Record<string, Record<string, unknown>>;
    assert.deepEqual(Object.keys(now.playScenes!), ['s2']);
    assert.deepEqual(Object.keys(now.tokens ?? {}), []);
  },
  { cloud: true, local: false },
);

test('seeding records into another account (the demo game\'s players), never the open one', () => {
  const net = new FakeNet();
  const gm = net.add(GM, gmVault());
  const fresh = net.add({ id: 'riley', name: 'Riley', email: '' }, {});
  fresh.vaults.delete('riley');
  gm.side.seed('riley', [change('pcs', 'r1', { id: 'r1', name: 'Garrick' })]);
  assert.deepEqual(fresh.vaults.get('riley'), { version: 7, pcs: { r1: { id: 'r1', name: 'Garrick' } } });
  gm.side.seed('gm', [change('pcs', 'x', { id: 'x' })]);
  assert.equal(record(gm.vault, 'pcs', 'x'), undefined);
});

test('the protocol: versioned, JSON, checked as it arrives', () => {
  const intent = tableMessage({ type: 'changes', from: 'sam', ownerId: 'gm', changes: [change('tokens', 't', { id: 't' })] });
  assert.equal(intent.v, TABLE_PROTOCOL);
  assert.deepEqual(JSON.parse(JSON.stringify(intent)), intent);
  assert.ok(isTableMessage(JSON.parse(JSON.stringify(intent))));
  assert.ok(isTableMessage(tableMessage({ type: 'corrections', to: 'sam', ownerId: 'gm', changes: [] })));
  assert.equal(isTableMessage({ ...intent, v: 2 }), false);
  assert.equal(isTableMessage({ ...intent, type: 'teleport' }), false);
  assert.equal(isTableMessage({ ...intent, changes: [{ collection: 'tokens' }] }), false);
  assert.equal(isTableMessage({ v: TABLE_PROTOCOL, type: 'records', changes: [] }), false);
  assert.deepEqual([change('playScenes', 's', null), change('tableLog', 'e', null), change('gameLog', 'g', null), change('tokens', 't', null), change('worlds', 'w', null)].map(changeKind), ['scene', 'chat', 'chat', 'token', 'record']);
});
