/**
 * What a table costs in Realtime messages (docs/shared-table.md, phase 10),
 * counted Supabase's way on the cloud in memory (fakeServer.ts `counted`: one
 * for the computer that sends a message, one for each computer that hears it
 * on its topic; the server's own notices, one for each computer that hears
 * them). A GM and six players, seven computers, on a network that loses
 * nothing, with the clock the test's own (so a minute takes a moment): one
 * player's move, a chat line, the GM's changes, a minute of nobody doing
 * anything, and a scripted round, by event.
 *
 * COUNTS_PRINT=1 prints the numbers (the phase's record has them).
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { makeAccount } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import { onlineView, renamed } from '../referee';
import type { VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { TableGuest } from './guest';
import { canon } from './own';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const PLAYERS = Array.from({ length: 6 }, (_, i) => ({ user: `2222222${i}-2222-4222-8222-22222222222${i}`, local: `player${i}-local`, name: `Player ${i + 1}` }));
const COMPARED = ['tokens', 'tableLog', 'pcs', 'playScenes'];
const BEATS = new Set(['here', 'presence']);
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

/** The GM's campaign: six players' characters on the road, a wolf, and a goblin hidden in the trees. */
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

test('what a table of seven costs in Realtime messages, counted as Supabase counts them', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const first = PLAYERS[0]!;
  // (Whether everybody's Play window is on the table: it's being played. Closed for the idle minutes at the end.)
  let playing = true;
  const t = await cloudTable({ gm: GM, player: { id: first.local, name: first.name, email: '' }, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: first.user, playing: () => playing });
  const guests: { p: (typeof PLAYERS)[number]; g: TableGuest }[] = [{ p: first, g: t.guest }];
  /** Everything set going has happened: nothing more is said or asked for a few moments of real time. */
  const still = async () => {
    for (let last = -1, same = 0; same < 3; ) {
      // (About a millisecond of real time, the event loop turning: the clock that's the test's own doesn't move.)
      for (const until = performance.now() + 1; performance.now() < until; ) await new Promise((r) => setImmediate(r));
      const n = t.cloud.counted.length + t.cloud.calls.length;
      same = n === last ? same + 1 : 0;
      last = n;
    }
  };
  /** The table's clock goes on (in steps, each played out before the next). */
  const pass = async (ms: number, step = 50) => {
    for (let at = 0; at < ms; at += step) {
      mock.timers.tick(step);
      await still();
    }
  };
  /** What was sent since `from`, by event, as Supabase counts it; `all`: every message, `acts`: without "I'm here". */
  const since = (from: number) => {
    const by = t.cloud.tally(from);
    const all = Object.values(by).reduce((a, b) => a + b, 0);
    const acts = Object.entries(by).reduce((a, [e, n]) => a + (BEATS.has(e) ? 0 : n), 0);
    // (And how many messages the computers sent, whoever heard them.)
    const sent = t.cloud.counted.slice(from).filter((c) => c.from !== null && !BEATS.has(c.event)).length;
    return { by, all, acts, sent };
  };
  const out: Record<string, ReturnType<typeof since>> = {};
  const measured = async (name: string, act: () => void | Promise<void>, ms = 3000) => {
    const from = t.cloud.counted.length;
    await act();
    await pass(ms);
    out[name] = since(from);
    return out[name];
  };
  try {
    const link = await t.host.invite('The Goblin Road');
    for (const p of PLAYERS.slice(1)) {
      const { account } = await makeAccount(p.user);
      guests.push({ p, g: await TableGuest.join({ server: t.cloud.as(p.user), account, name: p.name, local: p.local, keep: () => {}, show: () => {}, watching: () => playing }, link) });
    }
    await t.host.upkeep();
    for (const { g } of guests) await g.connect();
    await t.settle();
    // (Long enough that every player's computer has heard the table's computer say it's here.)
    await pass(12_000, 250);
    assert.ok(guests.every(({ g }) => g.state.state === 'in' && g.connected));
    assert.equal(t.cloud.listening.get(t.host.space)?.size ?? 0, 7, 'seven computers at the table');

    const intend = (i: number, changes: TableChange[]) => guests[i]!.g.intend(tableMessage({ type: 'changes', from: PLAYERS[i]!.local, ownerId: GM_USER, changes }));
    const token = (id: string, x: number) => change('tokens', id, { ...(t.gm.vault.tokens as Record<string, object>)[id], x });
    const same = () =>
      guests.every(({ p, g }) => {
        const view = renamed(renamed(onlineView(t.gm.vault, 'w1', p.user) ?? {}, GM.id, GM_USER), p.user, p.local) as Record<string, Record<string, unknown>>;
        const has = g.vault() as Record<string, Record<string, unknown>>;
        return !g.owed().length && COMPARED.every((c) => canon(view[c] ?? {}) === canon(has[c] ?? {}));
      });

    // A move: the intent to the table's computer alone (2: sent, and heard by one), the view to everyone (7), the
    // verdict to the player alone (2). No notice from the server: what was written went live.
    const move = await measured('One player’s token move', () => intend(1, [token('t1', 300)]));
    assert.equal((t.gm.vault.tokens as Record<string, { x: number }>).t1!.x, 300);
    assert.ok(same(), 'everyone has the move');
    assert.deepEqual(move.by, { intent: 2, view: 7, verdict: 2 });
    const line = await measured('One chat line', () => intend(2, [change('tableLog', 'hello', { id: 'hello', worldId: 'w1', accountId: PLAYERS[2]!.local, kind: 'chat', text: 'Hello!' })]));
    assert.ok(same(), 'everyone has the line');
    assert.deepEqual(line.by, { intent: 2, view: 7, verdict: 2 });
    const gmSeen = await measured('One GM change (a token the players see)', () => t.gm.saved([token('wolfT', 450)]));
    assert.ok(same(), 'everyone has the wolf where the GM put it');
    assert.equal(gmSeen.acts, 7, 'one view, to everyone');
    const gmHidden = await measured('One GM change (a hidden token)', () => t.gm.saved([token('goblin', 650)]));
    assert.ok(guests.every(({ g }) => (g.vault().tokens as Record<string, unknown>).goblin === undefined), 'nobody has the goblin');
    assert.equal(gmHidden.acts, 0, 'what no player sees costs nothing');
    const quick = await measured('Ten quick moves of one token by a player (50 ms apart)', async () => {
      for (let n = 1; n <= 10; n++) {
        intend(3, [token('t3', 300 + n * 10)]);
        await pass(50);
      }
    });
    assert.equal((t.gm.vault.tokens as Record<string, { x: number }>).t3!.x, 400, 'the last position arrives');
    assert.ok(same());
    assert.ok(quick.sent <= 9, `ten moves in half a second go as a few messages (${quick.sent})`);
    const quickGm = await measured('Ten quick moves of one token by the GM (50 ms apart)', async () => {
      for (let n = 1; n <= 10; n++) {
        t.gm.saved([token('wolfT', 450 + n * 10)]);
        await pass(50);
      }
    });
    assert.ok(same(), 'the last position arrives');
    assert.ok(quickGm.sent <= 3, `and the GM’s as two or three views (${quickGm.sent})`);

    // A minute of nobody doing anything, every Play window on the table: "the table's computer is here", and each player's "I'm here".
    const quietFrom = t.cloud.counted.length;
    await pass(60_000, 250);
    out['A minute of a table in play, nobody doing anything'] = since(quietFrom);
    // (The table's computer every 10 s, to seven; each of six players every 30 s, to seven.)
    assert.deepEqual(out['A minute of a table in play, nobody doing anything'].by, { here: 42, presence: 84 });

    // The round: each player in turn (2 s apart) moves, attacks the wolf, speaks and moves again; then the GM knocks the wolf prone and speaks.
    const roundFrom = t.cloud.counted.length;
    for (let i = 0; i < PLAYERS.length; i++) {
      const p = PLAYERS[i]!;
      intend(i, [token(`t${i}`, 100 + i * 50)]);
      intend(i, [change('tableLog', `roll${i}`, { id: `roll${i}`, worldId: 'w1', accountId: p.local, kind: 'card', text: '', createdAt: '', card: { kind: 'attack', title: 'Longsword', rolls: [{ label: 'To Hit', total: 10 + i, natural: 8, expression: '1d20+5', detail: '' }], targets: [{ tokenId: 'wolfT', name: 'Wolf', ac: null }] } })]);
      intend(i, [change('tableLog', `chat${i}`, { id: `chat${i}`, worldId: 'w1', accountId: p.local, kind: 'chat', text: `${p.name} charges!` })]);
      intend(i, [token(`t${i}`, 125 + i * 50)]);
      await pass(2000);
    }
    const wolf = (t.gm.vault.tokens as Record<string, object>).wolfT;
    t.gm.saved([change('tokens', 'wolfT', { ...wolf, conditions: ['prone'], hp: { current: 25, max: 37, temp: 0 } }), change('tableLog', 'gm1', { id: 'gm1', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'The wolf goes down!' })]);
    await pass(3000);
    const round = (out['The scripted round (15 s)'] = since(roundFrom));
    assert.equal(round.by.records, undefined, 'the server tells of nothing that went live');
    assert.ok(round.acts <= 120, `a round of six turns and the GM’s: about a third of what it was, 308 (${round.acts})`);
    assert.ok(same(), 'after the round every player has the table as their view says');
    const log = t.gm.vault.tableLog as Record<string, { card?: { targets: { hits?: string[] }[] } }>;
    assert.equal(Object.keys(log).filter((k) => /^(roll|chat)\d$/.test(k)).length, 12, 'every roll and line, once each');
    assert.ok(log.roll5!.card!.targets[0]!.hits, 'hits worked out on the GM’s computer');

    // Everybody closes Play and leaves Ballad open (phase 11): each computer says so at once, the table's goes idle half
    // a minute later (said twice), and from then each of the seven says it's here every five minutes.
    const closeFrom = t.cloud.counted.length;
    playing = false;
    for (const { g } of guests) g.sayHere();
    t.host.beat();
    await pass(60_000, 250);
    out['Everybody closes Play (the minute after)'] = since(closeFrom);
    assert.equal(t.host.idle, true, 'nobody’s Play window is on the table: idle');
    const idleFrom = t.cloud.counted.length;
    await pass(30 * 60_000, 1000);
    const idle = (out['Half an hour of an idle table (Ballad open, nobody in Play)'] = since(idleFrom));
    // (Seven computers, one "I'm here" each every five minutes, each heard by seven: 49 every five minutes.)
    assert.deepEqual(idle.by, { here: 42, presence: 252 });
    assert.ok(idle.all / 30 < 15, `an idle table costs under 15 messages a minute (${idle.all / 30})`);
    assert.ok(guests.every(({ g }) => g.gmHere()), 'and everyone still sees the GM here');
    assert.ok(t.host.people().filter((p) => p.role === 'player').every((p) => p.here && !p.watching), 'and the GM, every player (here, not watching)');
    // A player opens Play: said at once; the table's computer answers at once, and beats every 10 s again.
    const wakeFrom = t.cloud.counted.length;
    playing = true;
    guests[2]!.g.sayHere();
    await pass(1000, 50);
    assert.deepEqual(since(wakeFrom).by, { presence: 7, here: 7 }, 'one "I’m here" from the player, one from the table’s computer');
    assert.equal(t.host.idle, false);
    await pass(30_000, 250);
    assert.equal(since(wakeFrom).by.here, 7 * 4, 'every 10 s again');

    if (process.env.COUNTS_PRINT) {
      for (const [name, c] of Object.entries(out)) console.log(`${name}: ${BEATS.has(Object.keys(c.by)[0] ?? '') && c.acts === 0 ? c.all : c.acts}${c.acts !== c.all && c.acts ? ` (${c.all} with "I'm here")` : ''}  ${JSON.stringify(c.by)}  sent: ${c.sent}`);
    }
  } finally {
    for (const { g } of guests.slice(1)) g.close();
    t.close();
    mock.timers.reset();
  }
});
