/**
 * Nobody playing (docs/shared-table.md, phase 11), on a cloud in memory with
 * the clock the test's own: a table with no Play window on it is idle. Its
 * computer says "here" every five minutes, and a player's computer the same;
 * everyone still shows as here. A Play window opening wakes it at once. The
 * table's computer gone while idle: a player who opens Play learns it within
 * moments, and a computer waiting takes over as fast as it ever did, though it
 * never takes an idle table over for being quiet between two beats. Quitting
 * says so; a computer that slept doesn't take the table for having heard
 * nothing meanwhile.
 * (What it comes to, counted: counts.test.ts.)
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { HERE_EVERY, TableHost, type HostState } from './host';
import { AWAY_AFTER, CAPS, IDLE_AWAY_AFTER, IDLE_EVERY, IDLE_GRACE, PLAYER_AWAY_AFTER, WAKE_WAIT } from './live';
import { readLedger } from './ledger';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

const vault = (): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }], live: { sceneId: 's1' } } as never } },
  pcs: { brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, ac: 16, updatedAt: '2026-12-20T00:00:00.000Z' } },
  tokens: { brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' } },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' } } },
  tableLog: {},
});
const xOf = (v: VaultFile, id: string) => (v.tokens as Record<string, { x: number } | undefined>)[id]?.x;

/** A GM and Sam at a table, the clock the test's own; `play`: whether their Play windows are on it. */
async function table() {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const play = { gm: false, sam: false };
  const t = await cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER });
  // (Each computer's own Play window, as main/table/online.ts tells them: said at once when it opens or closes.)
  const open = (who: 'gm' | 'sam', on: boolean) => {
    play[who] = on;
    if (who === 'gm') {
      t.gm.playing = on ? { ownerId: GM.id, worldId: 'w1' } : null;
      t.host.beat();
    } else {
      t.player.playing = on ? { ownerId: GM_USER, worldId: 'w1' } : null;
      t.guest.sayHere();
    }
  };
  const still = async () => {
    for (let last = -1, same = 0; same < 3; ) {
      for (const until = performance.now() + 1; performance.now() < until; ) await new Promise((r) => setImmediate(r));
      const n = t.cloud.counted.length + t.cloud.calls.length;
      same = n === last ? same + 1 : 0;
      last = n;
    }
  };
  const pass = async (ms: number, step = 250) => {
    for (let at = 0; at < ms; at += step) {
      mock.timers.tick(Math.min(step, ms - at));
      await still();
    }
  };
  await t.guest.connect();
  await t.settle();
  await pass(1000);
  /** The GM's laptop, waiting while the desktop runs the table (it takes over by itself when the desktop goes quiet). */
  const laptop = async () => {
    const box = { vault: copy(t.gm.vault), kept: null as HostState | null };
    const state = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!.state as HostState;
    const lap = await TableHost.resume({ ...t.hostDeps(() => box.vault, (s) => (box.kept = s && copy(s)), (c) => void applyChanges(box.vault, copy(c))), takeOverQuiet: () => true }, { space: t.host.space, worldId: 'w1', invites: state.invites, people: state.people });
    await still();
    return { lap, box };
  };
  const beats = (from: number) => t.cloud.counted.slice(from).filter((c) => c.event === 'here' || c.event === 'presence').map((c) => c.event);
  const sam = () => t.host.people().find((p) => p.name === 'Sam')!;
  return { t, open, pass, still, laptop, beats, sam, end: () => (t.close(), mock.timers.reset()) };
}

test('nobody in Play: the table’s computer and a player’s say "here" every five minutes, and still show as here; a Play window wakes the table at once', async () => {
  assert.ok(IDLE_AWAY_AFTER > 2 * IDLE_EVERY, 'one idle beat lost on the way isn’t "away"');
  assert.ok(IDLE_EVERY >= 30 * HERE_EVERY, 'an idle table says a thirtieth of what one in play does, or less');
  const k = await table();
  const { t } = k;
  try {
    // Nobody has Play open. The table's computer goes idle (said twice, in case one is lost), then every five minutes.
    await k.pass(IDLE_GRACE + 2 * HERE_EVERY + 1000);
    assert.equal(t.host.idle, true);
    let from = t.cloud.counted.length;
    await k.pass(4 * 60_000, 1000);
    assert.deepEqual(k.beats(from), [], 'four minutes: nothing said by anybody');
    await k.pass(6 * 60_000, 1000);
    assert.deepEqual(k.beats(from).sort(), ['here', 'here', 'presence', 'presence'], 'ten minutes: twice each');
    assert.equal(t.guest.gmHere(), true, 'the player still sees the GM here');
    assert.deepEqual([k.sam().here, k.sam().watching], [true, false], 'and the GM, the player (not watching)');
    // Sam opens Play: said at once, answered at once, and the table's computer beats every 10 s again.
    from = t.cloud.counted.length;
    k.open('sam', true);
    await k.pass(500, 50);
    assert.deepEqual(k.beats(from), ['presence', 'here'], 'Sam’s computer, then the table’s, at once');
    assert.equal(t.host.idle, false);
    assert.equal(k.sam().watching, true);
    await k.pass(30_000);
    assert.equal(k.beats(from).filter((e) => e === 'here').length, 4, 'every 10 s while somebody plays');
    assert.equal(k.beats(from).filter((e) => e === 'presence').length, 2, 'and Sam’s every 30 s');
    // He closes it: said at once; the table goes idle half a minute later.
    k.open('sam', false);
    await k.pass(IDLE_GRACE + 2 * HERE_EVERY + 1000);
    assert.equal(t.host.idle, true);
    from = t.cloud.counted.length;
    await k.pass(4 * 60_000, 1000);
    assert.deepEqual(k.beats(from), []);
    assert.equal(t.guest.gmHere(), true);
    // The GM opens Play: the same, from their side.
    k.open('gm', true);
    await k.pass(500, 50);
    assert.equal(t.host.idle, false);
    assert.equal(t.guest.people().find((p) => p.role === 'gm')?.watching, true, 'Sam’s computer hears the GM is at the table');
  } finally {
    k.end();
  }
});

test('the table’s computer gone while the table is idle: a player who opens Play learns it within moments, and a computer waiting takes over as fast as ever', async () => {
  const k = await table();
  const { t } = k;
  const { lap, box } = await k.laptop();
  try {
    assert.equal(lap.referee, false);
    await k.pass(IDLE_GRACE + 2 * HERE_EVERY + 1000);
    assert.equal(t.host.idle, true);
    // Minutes of an idle table's silence between two beats: the laptop doesn't take a table over for that.
    await k.pass(4 * 60_000, 1000);
    assert.deepEqual([lap.referee, t.host.referee], [false, true], 'four minutes without a "here": still the desktop’s');
    // The desktop's Ballad crashes (it says nothing). Nobody's playing: nothing shows it yet.
    t.gmAway();
    await k.pass(60_000, 1000);
    assert.equal(lap.referee, false);
    assert.equal(t.guest.gmHere(), true, 'an idle table’s computer is taken to be here between its beats');
    // Sam opens Play. No answer: his window says nobody runs the table within WAKE_WAIT, not in ten minutes.
    k.open('sam', true);
    await k.pass(WAKE_WAIT + 1000);
    assert.equal(t.guest.gmHere(), false, 'nobody answered: nobody runs the table');
    assert.equal(lap.referee, false, 'the laptop gives the desktop its usual 20 s to answer');
    // And the laptop, which heard Sam's Play window open, takes over after its usual wait from then.
    await k.pass(CAPS.quiet - WAKE_WAIT + 3000);
    assert.equal(lap.referee, true, 'taken over 20 s after somebody began playing');
    await k.pass(2000);
    assert.equal(t.guest.gmHere(), true, 'Sam’s computer hears the laptop');
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [change('tokens', 'brinT', { ...(box.vault.tokens as Record<string, object>).brinT, x: 175 })] }));
    await k.pass(3000);
    assert.equal(xOf(box.vault, 'brinT'), 175, 'and his move is taken by it');
    assert.equal(t.guest.owed().length, 0);
  } finally {
    lap.close();
    k.end();
  }
});

test('an idle table whose computer is gone and nobody plays: a computer waiting takes it over once the idle silence has run out too', async () => {
  const k = await table();
  const { t } = k;
  const { lap } = await k.laptop();
  try {
    await k.pass(IDLE_GRACE + 2 * HERE_EVERY + 1000);
    t.gmAway();
    await k.pass(IDLE_AWAY_AFTER - 60_000, 1000);
    assert.equal(lap.referee, false, 'not before the idle silence has run out');
    await k.pass(60_000 + CAPS.quiet + 5000, 1000);
    assert.equal(lap.referee, true, 'then as ever');
    assert.equal(lap.idle, true, 'and it runs the table idle: nobody plays');
  } finally {
    lap.close();
    k.end();
  }
});

test('in play nothing changed: the table’s computer away after 25 s, a computer waiting takes over after 20 s, a player away after 75 s', async () => {
  const k = await table();
  const { t } = k;
  k.open('gm', true);
  k.open('sam', true);
  const { lap } = await k.laptop();
  try {
    await k.pass(35_000);
    assert.deepEqual([lap.referee, t.host.idle, t.guest.gmHere(), k.sam().here], [false, false, true, true]);
    t.gmAway();
    // (The desktop's last "here" was up to 10 s before it went.)
    await k.pass(CAPS.quiet - HERE_EVERY - 1000);
    assert.equal(lap.referee, false);
    assert.equal(t.guest.gmHere(), true);
    await k.pass(HERE_EVERY + 4000, 500);
    // (The laptop has taken over by now, 20 s after the desktop's last word; Sam's computer hears it.)
    assert.equal(lap.referee, true);
    assert.equal(t.guest.gmHere(), true);
    // Sam's Ballad crashes with Play open: away after 75 s, as before.
    t.guest.close();
    await k.pass(PLAYER_AWAY_AFTER - 31_000, 1000);
    assert.equal(lap.people().find((p) => p.name === 'Sam')?.here, true);
    await k.pass(32_000, 1000);
    assert.equal(lap.people().find((p) => p.name === 'Sam')?.here, false);
  } finally {
    lap.close();
    k.end();
  }
});

test('quitting says so: an idle table’s computer isn’t shown here for minutes more, nor a player; a computer waiting then keeps its usual wait', async () => {
  const k = await table();
  const { t } = k;
  const { lap } = await k.laptop();
  try {
    await k.pass(IDLE_GRACE + 2 * HERE_EVERY + 1000);
    assert.equal(t.host.idle, true);
    assert.equal(t.guest.gmHere(), true);
    // The GM quits Ballad on the desktop.
    void t.host.quit();
    await k.pass(500, 50);
    assert.equal(t.guest.gmHere(), false, 'said: the GM’s computer is gone, at once');
    assert.equal(lap.referee, false);
    await k.pass(CAPS.quiet + 3000);
    assert.equal(lap.referee, true, 'the laptop takes over after its usual 20 s, not after the idle silence');
    await k.pass(1000);
    assert.equal(t.guest.gmHere(), true);
    assert.equal(lap.people().find((p) => p.name === 'Sam')?.here, true);
    // Sam quits Ballad.
    void t.guest.quit();
    await k.pass(500, 50);
    assert.equal(lap.people().find((p) => p.name === 'Sam')?.here, false, 'gone at once, not in twelve minutes');
  } finally {
    lap.close();
    k.end();
  }
});

test('a computer that slept doesn’t take the table over for having heard nothing meanwhile', async () => {
  const k = await table();
  const { t } = k;
  k.open('gm', true);
  const { lap } = await k.laptop();
  try {
    await k.pass(15_000);
    assert.equal(lap.referee, false);
    // Both computers asleep for an hour (the clock jumps; no timer ran meanwhile), then awake.
    mock.timers.setTime(Date.now() + 60 * 60_000);
    await k.pass(5000);
    assert.deepEqual([lap.referee, t.host.referee], [false, true], 'the laptop waits to hear the desktop again');
    await k.pass(30_000);
    assert.deepEqual([lap.referee, t.host.referee], [false, true], 'and hears it');
  } finally {
    lap.close();
    k.end();
  }
});

test('an older Ballad, which says nothing of idle: its "here" and presence count as they always did', async () => {
  const k = await table();
  const { t } = k;
  try {
    // (A table in play says exactly what an older Ballad says: no `idle` anywhere.)
    k.open('gm', true);
    k.open('sam', true);
    await k.pass(1000);
    t.gmAway();
    t.guest.close();
    mock.timers.setTime(Date.now() + AWAY_AFTER + 1000);
    assert.equal(t.guest.gmHere(), false, 'a "here" without `idle`: away after 25 s');
    assert.equal(k.sam().here, true);
    mock.timers.setTime(Date.now() + PLAYER_AWAY_AFTER);
    assert.equal(k.sam().here, false, 'a presence without `idle`: away after 75 s');
  } finally {
    k.end();
  }
});
