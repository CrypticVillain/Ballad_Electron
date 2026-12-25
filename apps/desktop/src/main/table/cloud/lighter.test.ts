/**
 * A lighter table (docs/shared-table.md, phase 10), on a cloud in memory
 * (fakeServer.ts, with the topics as the suite's 0045 has them): what's for
 * one person is heard by their computers alone, and what a player says to the
 * table's computer by those that may run it; a write that all went live tells
 * nobody, one that didn't is told of; "I'm here" every 30 s, away after 75 s,
 * and answered at once to a computer that just joined; a computer waiting
 * follows the table by its computer's "here"; positions are published a
 * little later than the rest; a table whose records are full says so.
 * (What it all comes to, counted: counts.test.ts.)
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { makeAccount } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { TABLE_FULL_NOTE } from '../../../shared/table/online';
import { tableMessage } from '../../../shared/table/protocol';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { TableGuest } from './guest';
import { TableHost, type HostState } from './host';
import { AWAY_AFTER, CAPS, PLAYER_AWAY_AFTER, PRESENCE_EVERY } from './live';
import { readLedger } from './ledger';
import { GM_TOPIC } from './server';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const ALI_USER = '33333333-3333-4333-8333-333333333333';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

/** The GM's campaign: Sam's Brin and Ali's Ash on the board, a wolf, and a goblin hidden in the trees. */
const vault = (): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }, { accountId: ALI_USER }], live: { sceneId: 's1' } } as never } },
  pcs: {
    brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, ac: 16, updatedAt: '2026-12-20T00:00:00.000Z' },
    ash: { id: 'ash', worldId: 'w1', ownerAccountId: ALI_USER, name: 'Ash', hp: { current: 20, max: 20, temp: 0 }, ac: 13, updatedAt: '2026-12-20T00:00:00.000Z' },
  },
  monsters: { wolf: { id: 'wolf', worldId: 'w1', name: 'Dire Wolf', ac: 14 }, gob: { id: 'gob', worldId: 'w1', name: 'Goblin Boss', ac: 17 } },
  tokens: {
    brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' },
    ashT: { id: 'ashT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'ash', x: 125, y: 25, size: 'medium' },
    wolfT: { id: 'wolfT', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'wolf', x: 225, y: 225, size: 'large' },
    goblin: { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'gob', x: 300, y: 300, size: 'small', hidden: true },
  },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' } } },
  tableLog: {},
});
const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, playing: true, ...o });
type Table = Awaited<ReturnType<typeof online>>;
const tokenAt = (v: VaultFile, id: string, x: number) => change('tokens', id, { ...(v.tokens as Record<string, object>)[id], x });
const xOf = (v: VaultFile, id: string) => (v.tokens as Record<string, { x: number } | undefined>)[id]?.x;

/** Ali, at the table too (let in by the GM's computer unless `letIn` is false). */
async function ali(t: Table, o: { now?: () => number; letIn?: boolean } = {}) {
  const { account } = await makeAccount(ALI_USER);
  const g = await TableGuest.join({ server: t.cloud.as(ALI_USER), account, name: 'Ali', local: 'ali-local', keep: () => {}, show: () => {}, ...(o.now ? { now: o.now } : {}) }, await t.host.invite('The Sunken Lantern'));
  if (o.letIn !== false) {
    await t.host.upkeep();
    // (Everybody has the new list of who's at the table before she sits down.)
    await t.settle();
    await g.check();
    // (What she says as she sits down, heard and answered, and the answers heard.)
    for (let i = 0; i < 3; i++) {
      await g.settle();
      await t.settle();
    }
    await g.pull();
    await g.settle();
  }
  return g;
}

test('what is for one person is heard by their computers alone, and what a player says to the table\'s computer only by those that may run it', async () => {
  const t = await online();
  const aliGuest = await ali(t);
  try {
    const from = t.cloud.counted.length;
    const wired = t.cloud.wire.length;
    // Sam moves Brin, whispers to the GM, and tries to move Ali's token (refused: the truth comes back to Sam alone).
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [tokenAt(t.gm.vault, 'brinT', 75)] }));
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [change('tableLog', 'psst', { id: 'psst', worldId: 'w1', accountId: SAM.id, kind: 'chat', text: 'The goblin is my cousin', to: [GM_USER] })] }));
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [tokenAt(t.gm.vault, 'ashT', 500)] }));
    await t.settle();
    await aliGuest.settle();
    assert.equal(xOf(t.gm.vault, 'brinT'), 75);
    assert.equal(xOf(aliGuest.vault(), 'brinT'), 75, 'the move reaches everyone');
    assert.equal(xOf(t.gm.vault, 'ashT'), 125, 'another’s token isn’t Sam’s to move');
    const said = t.cloud.wire.slice(wired);
    // Each on its topic: intents to the referees, verdicts to Sam, the table's views to the table, the whisper's to Sam.
    assert.ok(said.filter((w) => w.event === 'intent').length >= 3);
    assert.ok(said.filter((w) => w.event === 'intent').every((w) => w.topic === GM_TOPIC && w.from === SAM_USER));
    assert.ok(said.filter((w) => w.event === 'verdict').length >= 1);
    assert.ok(said.filter((w) => w.event === 'verdict').every((w) => w.topic === SAM_USER));
    const views = said.filter((w) => w.event === 'view');
    assert.ok(views.some((w) => w.topic === 'table') && views.some((w) => w.topic === SAM_USER), 'a view for the table, and one for Sam alone (his whisper)');
    assert.ok(views.every((w) => w.topic === 'table' || w.topic === (w.payload as { a: string }).a), 'a view for one person goes on that person’s topic');
    // Counted as Supabase counts: an intent is the player's computer's and the GM's (2), a verdict the GM's and Sam's (2), a view for the table everyone's (3).
    const counted = t.cloud.counted.slice(from);
    assert.ok(counted.filter((c) => c.event === 'intent' || c.event === 'verdict').every((c) => c.n === 2), 'two computers each: who sent it, and who can open it');
    assert.ok(counted.filter((c) => c.event === 'view' && c.topic === 'table').every((c) => c.n === 3));
    assert.equal(counted.filter((c) => c.event === 'records').length, 0, 'and the server told of nothing: it all went live');
    // Nothing of Sam's alone ever reached Ali's computer, sealed or not: not his intents, not his verdicts, not his whisper.
    const reached = new Set(t.cloud.reachable(ALI_USER).live.map((f) => JSON.stringify(f)));
    assert.ok(reached.size > 0);
    const sams = said.filter((w) => w.event === 'intent' || w.event === 'verdict' || (w.event === 'view' && (w.payload as { a: string }).a === SAM_USER));
    assert.ok(sams.length >= 5 && sams.every((w) => !reached.has(JSON.stringify(w.payload))), 'nothing of Sam’s own is on a topic Ali hears');
    assert.equal((aliGuest.vault().tableLog as Record<string, unknown> | undefined)?.psst, undefined);

    // The topics' rules (0045, as the cloud in memory keeps them): a player hears neither the referees' topic nor
    // another's, and speaks on nobody's but their own and the referees'.
    const heard: string[] = [];
    const nosy = t.cloud.as(ALI_USER).channel(t.host.space, { mine: true, gm: true });
    nosy.join((m) => heard.push(m.event));
    const before = t.cloud.counted.length;
    await nosy.send('verdict', { forged: true }, undefined, SAM_USER);
    assert.equal(t.cloud.counted.length, before, 'Ali says nothing on Sam’s topic: refused, heard by nobody');
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [tokenAt(t.gm.vault, 'brinT', 100)] }));
    await t.settle();
    assert.ok(!heard.includes('intent') && !heard.includes('verdict'), 'and hears neither Sam’s intent (the referees’ topic) nor his verdict (Sam’s own), though his computer asked to');
    assert.ok(heard.includes('view'), 'only what’s for the table');
    nosy.leave();
  } finally {
    aliGuest.close();
    t.close();
  }
});

test('a write that all went live tells nobody; one with something that doesn\'t go live is told of by the server, as before', async () => {
  const t = await online();
  try {
    const told = (from: number) => t.cloud.counted.slice(from).filter((c) => c.event === 'records').length;
    let from = t.cloud.counted.length;
    // The GM's change, a token the players see: one view, no notice. A hidden one: nothing at all.
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 300)]);
    await t.settle();
    assert.equal(xOf(t.guest.vault(), 'wolfT'), 300);
    assert.deepEqual(t.cloud.tally(from), { view: 2 });
    from = t.cloud.counted.length;
    t.gm.saved([tokenAt(t.gm.vault, 'goblin', 350)]);
    await t.settle();
    assert.deepEqual(t.cloud.tally(from), {}, 'written (the table keeps the campaign), said to nobody');
    assert.equal(xOf(t.gm.vault, 'goblin'), 350);
    // Somebody let in: who's at the table and their own key are records nobody is sent live. The server tells.
    from = t.cloud.counted.length;
    const aliGuest = await ali(t);
    assert.ok(told(from) >= 1, 'the list of who’s at the table, and a player’s own key, are told of');
    assert.ok(aliGuest.state.roster?.members.some((m) => m.user === ALI_USER) && aliGuest.state.own, 'and pulled');
    aliGuest.close();
    // A view too big to go live even in pieces (a sheet with 1.2 MB of notes): written, told of, pulled.
    from = t.cloud.counted.length;
    const brin = (t.gm.vault.pcs as Record<string, object>).brin;
    t.gm.saved([change('pcs', 'brin', { ...brin, notes: 'm'.repeat(1_200_000), updatedAt: '2026-12-22T00:00:00.000Z' })]);
    await t.host.settle();
    assert.ok(told(from) >= 1, 'the server says something was written');
    assert.equal(t.cloud.counted.slice(from).filter((c) => c.event === 'view').length, 0, 'which didn’t go live');
    for (let i = 0; i < 50 && (t.guest.vault().pcs as Record<string, { notes?: string }>).brin?.notes?.length !== 1_200_000; i++) await sleep(20);
    assert.equal((t.guest.vault().pcs as Record<string, { notes?: string }>).brin!.notes!.length, 1_200_000, 'and the player’s computer pulled it, told so');
  } finally {
    t.close();
  }
});

test('"I\'m here" every 30 s: a player is away after 75 s without one, the table\'s computer after 25 s; a computer that just joined is answered at once', async () => {
  assert.deepEqual([PRESENCE_EVERY, PLAYER_AWAY_AFTER, AWAY_AFTER], [30_000, 75_000, 25_000]);
  assert.ok(PLAYER_AWAY_AFTER > 2 * PRESENCE_EVERY, 'one beat lost on the way isn’t "away"');
  let clock = Date.now();
  const now = () => clock;
  const t = await online({ now });
  try {
    t.host.beat();
    t.guest.sayHere();
    await t.settle();
    const sam = () => t.host.people().find((p) => p.name === 'Sam')!;
    assert.equal(sam().here, true);
    assert.equal(t.guest.gmHere(), true);
    // Ali joins now: Sam's computer answers her "I'm here" with its own, so she sees him at once, not in half a minute.
    const from = t.cloud.counted.length;
    const aliGuest = await ali(t, { now });
    assert.ok(t.cloud.counted.slice(from).filter((c) => c.event === 'presence' && c.from === SAM_USER).length >= 1, 'answered');
    assert.equal(aliGuest.people().find((p) => p.name === 'Sam')?.here, true, 'Ali sees Sam here as she sits down');
    assert.equal(t.guest.people().find((p) => p.name === 'Ali')?.here, true, 'and Sam, Ali');
    assert.equal(t.host.people().find((p) => p.name === 'Ali')?.here, true, 'and the GM');
    // Half a minute on, with no beat from anybody: the table's computer counts as away, the players as here.
    clock += AWAY_AFTER + 1000;
    assert.equal(t.guest.gmHere(), false, 'the table’s computer, quiet for 25 s: away (its take-over times are as they were)');
    assert.equal(sam().here, true, 'a player, quiet for 26 s: still here');
    clock += PLAYER_AWAY_AFTER - AWAY_AFTER - 2000;
    assert.equal(sam().here, true, 'and for 74 s');
    assert.equal(aliGuest.people().find((p) => p.name === 'Sam')?.here, true);
    clock += 2000;
    assert.equal(sam().here, false, 'after 75 s: away');
    assert.equal(aliGuest.people().find((p) => p.name === 'Sam')?.here, false);
    // A beat, and he's here again; leaving says so at once.
    t.guest.sayHere();
    await t.settle();
    await aliGuest.settle();
    assert.equal(sam().here, true);
    t.guest.sayHere(true);
    await t.settle();
    await aliGuest.settle();
    assert.equal(sam().here, false, 'gone as soon as it says so');
    assert.equal(aliGuest.people().find((p) => p.name === 'Sam')?.here, false);
    aliGuest.close();
  } finally {
    t.close();
  }
});

test('a computer waiting follows the table when it hears its computer say "here" (a write that went live is told of by nobody)', async () => {
  const t = await online();
  // The GM's laptop, waiting while the desktop runs the table.
  const box = { vault: copy(t.gm.vault), kept: null as HostState | null };
  const state = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!.state as HostState;
  const lap = await TableHost.resume({ ...t.hostDeps(() => box.vault, (s) => (box.kept = s && copy(s)), (c) => void applyChanges(box.vault, copy(c))), takeOverQuiet: () => false }, { space: t.host.space, worldId: 'w1', invites: state.invites, people: state.people });
  try {
    assert.equal(lap.referee, false);
    const from = t.cloud.counted.length;
    // The GM moves the hidden goblin on the desktop: written, said to nobody (no player may see it).
    t.gm.saved([tokenAt(t.gm.vault, 'goblin', 400)]);
    await t.host.settle();
    assert.deepEqual(t.cloud.tally(from), {});
    await sleep(1200);
    assert.equal(xOf(box.vault, 'goblin'), 300, 'the laptop hasn’t heard of it');
    // The desktop says it's here (every 10 s): the laptop takes in what it wrote since.
    t.host.beat();
    for (let i = 0; i < 100 && xOf(box.vault, 'goblin') !== 400; i++) await sleep(50);
    assert.equal(xOf(box.vault, 'goblin'), 400, 'the laptop has the table as the desktop left it');
    // A change the players see goes live as a view, which the laptop hears on the table's topic too.
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 350)]);
    await t.host.settle();
    for (let i = 0; i < 100 && xOf(box.vault, 'wolfT') !== 350; i++) await sleep(50);
    assert.equal(xOf(box.vault, 'wolfT'), 350);
    // With a Co-GM at the table (whose window shows the GM's view), what no player sees is said at once, to the
    // computers that may run the table alone: the laptop needn't wait for the next "here".
    await t.host.setCoGm(SAM_USER, true);
    t.guest.sayHere();
    await t.settle();
    const unseen = t.cloud.counted.length;
    t.gm.saved([tokenAt(t.gm.vault, 'goblin', 425)]);
    await t.host.settle();
    assert.deepEqual(t.cloud.counted.slice(unseen).map((c) => [c.event, c.topic, c.n]), [['records', GM_TOPIC, 2]], 'one small message, to the laptop alone');
    for (let i = 0; i < 100 && xOf(box.vault, 'goblin') !== 425; i++) await sleep(50);
    assert.equal(xOf(box.vault, 'goblin'), 425);
    // And taking over reads the table's records whatever it heard.
    t.gm.saved([tokenAt(t.gm.vault, 'goblin', 450)]);
    await t.host.settle();
    await lap.takeOver();
    assert.equal(xOf(box.vault, 'goblin'), 450);
  } finally {
    lap.close();
    t.close();
  }
});

test('positions are published a little later than the rest, as where things are then; anything else is published as soon as ever', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const t = await online();
  /** (The table's own clock goes on `ms`; then a few moments of real time, for what that set going.) */
  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 5) {
      mock.timers.tick(Math.min(5, ms - at));
      for (let last = -1, same = 0; same < 3; ) {
        for (const until = performance.now() + 1; performance.now() < until; ) await new Promise((r) => setImmediate(r));
        const n = t.cloud.counted.length + t.cloud.calls.length;
        same = n === last ? same + 1 : 0;
        last = n;
      }
    }
  };
  try {
    await pass(1000);
    const views = () => t.cloud.counted.filter((c) => c.event === 'view').length;
    let was = views();
    // The GM moves the wolf three times in 150 ms: nothing is published until 250 ms after the first, then once, where it is.
    assert.equal(CAPS.coalesce, 250);
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 250)]);
    await pass(75);
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 275)]);
    await pass(75);
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 300)]);
    await pass(75);
    assert.equal(views(), was, 'not yet, 225 ms after the first move');
    await pass(50);
    assert.equal(views(), was + 1, 'one view, 275 ms after it');
    assert.equal(xOf(t.guest.vault(), 'wolfT'), 300, 'the last position');
    // A chat line is published 120 ms after it's said, as ever.
    was = views();
    t.gm.saved([change('tableLog', 'gm1', { id: 'gm1', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'The wolf growls.' })]);
    await pass(100);
    assert.equal(views(), was);
    await pass(40);
    assert.equal(views(), was + 1, '140 ms after');
    // And one said while a position waits takes the position with it, 120 ms after the line.
    was = views();
    t.gm.saved([tokenAt(t.gm.vault, 'wolfT', 325)]);
    await pass(20);
    t.gm.saved([change('tableLog', 'gm2', { id: 'gm2', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'It lunges!' })]);
    await pass(130);
    assert.equal(views(), was + 1, 'both, 150 ms after the move');
    assert.equal(xOf(t.guest.vault(), 'wolfT'), 325);
    assert.ok((t.guest.vault().tableLog as Record<string, unknown>).gm2);
    await pass(300);
    assert.equal(views(), was + 1, 'and nothing twice');
    // A player's own quick moves go as where the token is, at most every 250 ms; the last always arrives.
    const intents = () => t.cloud.wire.filter((w) => w.event === 'intent').length;
    const sent = intents();
    for (let n = 1; n <= 5; n++) {
      t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [tokenAt(t.gm.vault, 'brinT', 25 + n * 5)] }));
      await pass(40);
    }
    await pass(1000);
    assert.equal(intents() - sent, 1, 'five moves in 200 ms: one intent');
    assert.equal(xOf(t.gm.vault, 'brinT'), 50, 'the last position');
    assert.equal(t.guest.owed().length, 0, 'answered');
  } finally {
    t.close();
    mock.timers.reset();
  }
});

test('a table whose records are full says so once, and goes on when there\'s room again', async () => {
  const t = await online();
  try {
    // No room for another byte of records (0045: 32 MB a table; here, what it holds now).
    const held = () => [...t.cloud.records.get(t.host.space)!.values()].reduce((n, r) => n + r.sealed.length, 0);
    t.cloud.limits = { ...t.cloud.limits, records: held() };
    t.gm.saved([change('tableLog', 'gm1', { id: 'gm1', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'One line too many.' })]);
    await t.host.settle().catch(() => {});
    t.gm.saved([change('tableLog', 'gm2', { id: 'gm2', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'And another.' })]);
    await t.host.settle().catch(() => {});
    assert.deepEqual(t.notes, [TABLE_FULL_NOTE], 'the GM is told, once');
    assert.equal((t.guest.vault().tableLog as Record<string, unknown> | undefined)?.gm1, undefined, 'nothing was written');
    // Room again: what waited is published.
    t.cloud.limits = { ...t.cloud.limits, records: 32 * 1024 * 1024 };
    t.gm.saved([change('tableLog', 'gm3', { id: 'gm3', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'There.' })]);
    await t.settle();
    assert.deepEqual(Object.keys(t.guest.vault().tableLog as object).sort(), ['gm1', 'gm2', 'gm3']);
    assert.equal(t.notes.length, 1);
  } finally {
    t.close();
  }
});
