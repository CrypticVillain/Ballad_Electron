/**
 * Many players on slow connections (docs/shared-table.md, phase 6), on a
 * cloud in memory with a network that's late, uneven, loses messages and
 * delivers some out of order (fakeServer.ts `net`): a GM and eight players
 * play a scripted round (moves, rolls, chat, the GM's effects), the GM's
 * computer drops for 30 seconds in the middle of it and comes back, and
 * every player's computer ends with the table as their own view says it is,
 * within a bound.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAccount } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import { onlineView, renamed } from '../referee';
import type { VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { seeded } from './fakeServer';
import { TableGuest } from './guest';
import { canon } from './own';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const PLAYERS = Array.from({ length: 8 }, (_, i) => ({ user: `2222222${i}-2222-4222-8222-22222222222${i}`, local: `player${i}-local`, name: `Player ${i + 1}` }));
const COMPARED = ['tokens', 'tableLog', 'pcs', 'playScenes'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

/** The GM's campaign: eight players' characters on the road, a wolf, and a goblin hidden in the trees. */
function vault(): VaultFile {
  const pcs: Record<string, unknown> = {};
  const tokens: Record<string, unknown> = {};
  PLAYERS.forEach((p, i) => {
    pcs[`pc${i}`] = { id: `pc${i}`, worldId: 'w1', ownerAccountId: p.user, name: `Hero ${i + 1}`, hp: { current: 20, max: 20, temp: 0 }, ac: 14, updatedAt: '2026-12-20T00:00:00.000Z' };
    tokens[`t${i}`] = { id: `t${i}`, worldId: 'w1', sceneId: 's1', kind: 'pc', refId: `pc${i}`, x: 25 + i * 50, y: 25, size: 'medium' };
  });
  tokens.wolfT = { id: 'wolfT', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'wolf', x: 400, y: 400, size: 'large', hp: { current: 37, max: 37, temp: 0 } };
  tokens.goblin = { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'gob', x: 600, y: 600, size: 'small', hidden: true };
  return {
    version: 12,
    worlds: { w1: { id: 'w1', name: 'The Goblin Road', section: 'tabletop', tabletop: { members: PLAYERS.map((p) => ({ accountId: p.user })), live: { sceneId: 's1' } } as never } },
    pcs,
    monsters: { wolf: { id: 'wolf', worldId: 'w1', name: 'Dire Wolf', ac: 14 }, gob: { id: 'gob', worldId: 'w1', name: 'Goblin Boss', ac: 17 } },
    tokens,
    playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Goblin Road', grid: { size: 50, distance: 5, unit: 'ft' } } },
    tableLog: {},
  };
}

test('a GM and eight players on a slow, lossy network play a round, the GM drops for 30 s and comes back, and every player ends with the table as their view says', async () => {
  let shift = 0;
  const now = () => Date.now() + shift;
  const first = PLAYERS[0]!;
  const t = await cloudTable({ gm: GM, player: { id: first.local, name: first.name, email: '' }, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: first.user, now, playing: true });
  const guests: { p: (typeof PLAYERS)[number]; g: TableGuest }[] = [{ p: first, g: t.guest }];
  try {
    // Seven more join with the GM's link and are let in.
    const link = await t.host.invite('The Goblin Road');
    for (const p of PLAYERS.slice(1)) {
      const { account } = await makeAccount(p.user);
      const g = await TableGuest.join({ server: t.cloud.as(p.user), account, name: p.name, local: p.local, keep: () => {}, show: () => {}, now, watching: () => true }, link);
      guests.push({ p, g });
    }
    await t.host.upkeep();
    for (const { g } of guests) await g.check();
    await t.settle();
    for (const { g } of guests.slice(1)) await g.pull();
    assert.ok(guests.every(({ g }) => g.state.state === 'in'));

    // From here the network is slow and lossy: 30-90 ms each way, 5% of live messages lost, 10% out of order, 2% of calls dropped.
    t.cloud.net = { latency: 30, jitter: 60, drop: 0.05, reorder: 0.1, callDrop: 0.02, random: seeded(Number(process.env.CROWD_SEED ?? 20261222)) };
    const intend = (i: number, changes: TableChange[]) => guests[i]!.g.intend(tableMessage({ type: 'changes', from: PLAYERS[i]!.local, ownerId: GM_USER, changes }));
    const token = (i: number, x: number) => change('tokens', `t${i}`, { ...(t.gm.vault.tokens as Record<string, object>)[`t${i}`], x });
    const play = (i: number) => {
      const p = PLAYERS[i]!;
      intend(i, [token(i, 100 + i * 50)]);
      intend(i, [change('tableLog', `roll${i}`, { id: `roll${i}`, worldId: 'w1', accountId: p.local, kind: 'card', text: '', createdAt: '', card: { kind: 'attack', title: 'Longsword', rolls: [{ label: 'To Hit', total: 10 + i, natural: 8, expression: '1d20+5', detail: '' }], targets: [{ tokenId: 'wolfT', name: 'Wolf', ac: null }] } })]);
      intend(i, [change('tableLog', `chat${i}`, { id: `chat${i}`, worldId: 'w1', accountId: p.local, kind: 'chat', text: `${p.name} charges!` })]);
      intend(i, [token(i, 125 + i * 50)]);
    };
    /** Until every player's computer has its view of the table and nothing waits for the GM's: how many simulated seconds. */
    const converge = async (most: number): Promise<number> => {
      for (let s = 1; s <= most; s++) {
        shift += 1000;
        await Promise.all(guests.map(({ g }) => g.check().catch(() => {})));
        await Promise.all(guests.map(({ g }) => g.flush()));
        await t.cloud.delivered();
        await t.host.settle().catch(() => {});
        await sleep(30);
        if (guests.every(({ p, g }) => !g.owed().length && same(p, g))) return s;
      }
      return Infinity;
    };
    const same = (p: (typeof PLAYERS)[number], g: TableGuest) => {
      const view = renamed(renamed(onlineView(t.gm.vault, 'w1', p.user) ?? {}, GM.id, GM_USER), p.user, p.local) as Record<string, Record<string, unknown>>;
      const has = g.vault() as Record<string, Record<string, unknown>>;
      return COMPARED.every((c) => canon(view[c] ?? {}) === canon(has[c] ?? {}));
    };

    // The round: the first four act, the GM knocks the wolf prone and speaks.
    for (let i = 0; i < 4; i++) play(i);
    const wolf = (t.gm.vault.tokens as Record<string, object>).wolfT;
    t.gm.saved([change('tokens', 'wolfT', { ...wolf, conditions: ['prone'], hp: { current: 25, max: 37, temp: 0 } }), change('tableLog', 'gm1', { id: 'gm1', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'The wolf goes down!' })]);
    const before = await converge(60);
    assert.ok(before <= 30, `the first half of the round settles within 30 s on a slow network (took ${before})`);

    // The GM's computer drops for 30 seconds; the other four act meanwhile, and are told the GM isn't here.
    t.gmAway();
    // (What it said just before is still on its way: it arrives, and is taken in, first.)
    await t.cloud.delivered();
    await Promise.all(guests.map(({ g }) => g.settle()));
    for (let i = 4; i < 8; i++) play(i);
    for (let s = 0; s < 30; s++) {
      shift += 1000;
      await Promise.all(guests.map(({ g }) => g.flush()));
    }
    await t.cloud.delivered();
    assert.ok(guests.every(({ g }) => !g.gmHere()), 'every player sees the GM away');
    assert.ok(guests.slice(4).every(({ g }) => g.owed().length === 4), 'what they did waits for the GM');
    // Back: what waited is taken, once each, and everyone ends with the same table their view says.
    await t.gmBack();
    const after = await converge(60);
    console.log(`settled in ${before} s, then ${after} s after the GM came back`);
    assert.ok(after <= 30, `after the GM's back, everything settles within 30 s (took ${after})`);
    const gmTokens = t.gm.vault.tokens as Record<string, { x: number }>;
    for (let i = 0; i < 8; i++) assert.equal(gmTokens[`t${i}`]!.x, 125 + i * 50, `player ${i + 1}'s last move stands`);
    const log = t.gm.vault.tableLog as Record<string, { card?: { targets: { hits?: string[] }[] } }>;
    assert.equal(Object.keys(log).filter((k) => /^(roll|chat)\d$/.test(k)).length, 16, 'every roll and line, once each');
    assert.ok(log.roll7!.card!.targets[0]!.hits, 'hits worked out on the GM\'s computer');
    // Nothing hidden reached anyone.
    for (const { g } of guests) assert.equal((g.vault().tokens as Record<string, unknown>).goblin, undefined);
  } finally {
    t.cloud.net = null;
    for (const { g } of guests.slice(1)) g.close();
    t.close();
  }
});
