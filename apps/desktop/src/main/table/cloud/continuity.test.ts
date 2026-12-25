/**
 * The table goes on when a computer drops (docs/shared-table.md, "The table's state travels with the table", "A
 * Co-GM", "The channel's rate"), on a cloud in memory (fakeServer.ts), some of it on its slow, lossy network:
 *
 *   - the campaign kept in the table's own records (the referee's, sealed), so the computer that takes over starts
 *     exactly where the last write left off; one that loses the table mid-round with a move in flight throws away what
 *     it applied but never wrote, and the move is taken once, by the new one; the old one, back, follows the table
 *   - the GM's other computer taking over by itself when the one running the table goes quiet (and not, with Table
 *     Settings saying no)
 *   - a Co-GM: named in the Players card, sealed the referee key, taking over by itself, publishing what the players
 *     take as the GM's; the GM back takes it again; a Co-GM no longer one has a new key made without them and can't write
 *   - while nobody runs the table, a line said in the open reaches the others at once, and is the table's once it's back
 *   - the channel's pace: Realtime's rate errors (the fake's `rate`) waited out and sent again, never dropped; a token
 *     dragged goes as where it is now
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAccount, type Account } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { seeded } from './fakeServer';
import { TableGuest } from './guest';
import { TableHost, type HostDeps, type HostState } from './host';
import { playState, readLedger } from './ledger';
import { CAPS, paced, RateLimited } from './live';
import { CloudError, type TableChannel, type TableServer } from './server';
import { fromBase64 } from '../../../shared/cloud/seal';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const KIT_USER = '33333333-3333-4333-8333-333333333333';
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });

const vault = (): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }], live: { sceneId: 's1' } } as never } },
  pcs: { brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, updatedAt: '2026-12-20T00:00:00.000Z' } },
  tokens: {
    brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' },
    ghoul: { id: 'ghoul', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'g', x: 500, y: 500, size: 'medium', hidden: true },
  },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' } } },
  tableLog: {},
});
const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, ...o });
const x = (v: VaultFile) => (v.tokens as Record<string, { x: number }>).brinT!.x;
const move = (v: VaultFile, to: number) => change('tokens', 'brinT', { ...(v.tokens as Record<string, object>).brinT, x: to });
const line = (id: string, by: string, text: string) => change('tableLog', id, { id, worldId: 'w1', accountId: by, who: by, kind: 'chat', text });

/** A server one computer reaches, which the test can hold up (its writes wait) or cut off (every call fails). */
function held(server: TableServer) {
  let gate: Promise<void> | null = null;
  let open = () => {};
  const ctl = {
    off: false,
    hold() {
      gate = new Promise<void>((r) => (open = r));
    },
    release() {
      gate = null;
      open();
    },
  };
  const wrapped = new Proxy(server, {
    get(target, name: keyof TableServer) {
      const v = target[name];
      if (typeof v !== 'function' || name === 'channel') return v;
      return async (...args: unknown[]) => {
        if (ctl.off) throw new CloudError('offline', 'cut off');
        if (name === 'putRecords' && gate) await gate;
        return (v as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  });
  return { server: wrapped, ctl };
}

/** Another of the GM's computers (the laptop beside the desktop that started the table), with a vault of its own. */
async function second(t: Awaited<ReturnType<typeof online>>, o: { server?: TableServer; quiet?: boolean; now?: () => number } = {}) {
  const box = { vault: copy(t.gm.vault), kept: null as HostState | null, shown: [] as TableChange[] };
  const deps: HostDeps = {
    ...t.hostDeps(() => box.vault, (s) => (box.kept = s && copy(s)), (c) => void applyChanges(box.vault, copy(c))),
    show: (c) => box.shown.push(...copy(c)),
    takeOverQuiet: () => o.quiet ?? false,
    ...(o.server ? { server: o.server } : {}),
    ...(o.now ? { now: o.now } : {}),
  };
  const ledger = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
  const s = ledger.state as HostState;
  const host = await TableHost.resume(deps, { space: t.host.space, worldId: 'w1', invites: s.invites, people: s.people });
  return { host, box };
}

/** A second player at the table (Kit), let in with the GM's link. */
async function kit(t: Awaited<ReturnType<typeof online>>, now?: () => number) {
  const { account } = await makeAccount(KIT_USER);
  const shown: TableChange[] = [];
  const g = await TableGuest.join({ server: t.cloud.as(KIT_USER), account, name: 'Kit', local: 'kit-local', keep: () => {}, show: (c) => shown.push(...copy(c)), ...(now ? { now } : {}) }, await t.host.invite('The Sunken Lantern'));
  await t.host.upkeep();
  await g.check();
  await t.settle();
  await g.pull();
  return { g, shown, account };
}

/** Sam's computer as a Co-GM's: a TableHost beside the guest, waiting, with the campaign as the table has it. */
async function coGm(t: Awaited<ReturnType<typeof online>>, account: Account, o: { quiet?: boolean; now?: () => number } = {}) {
  const box = { vault: { version: 1 } as VaultFile, shown: [] as TableChange[] };
  const gm = t.guest.gm;
  const host = await TableHost.resume(
    {
      server: t.cloud.as(account.userId),
      account,
      name: gm.name,
      local: gm.user,
      gm,
      vault: () => copy(box.vault),
      mine: (c) => void applyChanges(box.vault, copy(c)),
      show: (c) => box.shown.push(...copy(c)),
      keep: () => {},
      takeOverQuiet: () => o.quiet ?? true,
      ...(o.now ? { now: o.now } : {}),
    },
    { space: t.host.space, worldId: 'w1', invites: {}, people: {} },
  );
  return { host, box };
}

// -- 1. The table's state travels with the table ------------------------------------------

test('the campaign is kept in the table\'s own records, sealed: only what changed is written, with what\'s published', async () => {
  const t = await online();
  try {
    const l = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    const { records, repair } = playState(l);
    assert.equal(repair.size, 0);
    // Every record of the campaign, hidden ones too (the GM's ids as their Monospace account's).
    assert.ok(records.has('tokens/ghoul'));
    assert.equal((records.get('worlds/w1') as { id: string }).id, 'w1');
    // Sealed: the server sees nothing of it, and a player can't read it at all.
    const raw = [...t.cloud.records.get(t.host.space)!.values()].filter((r) => r.audience === 'referee');
    assert.ok(raw.length >= 5);
    assert.ok(raw.every((r) => !new TextDecoder().decode(r.sealed).includes('ghoul')));
    assert.equal((await t.cloud.as(SAM_USER).pullRecords(t.host.space, null)).records.filter((r) => r.audience === 'referee').length, 0);
    assert.equal(await readLedger(t.cloud.as(SAM_USER), t.playerAccount, t.host.space, null), null);
    // A move writes its one row, in the same call as the view and the state.
    const before = new Map(raw.map((r) => [r.id, r.version]));
    t.gm.saved([move(t.gm.vault, 200)]);
    await t.host.settle();
    const after = [...t.cloud.records.get(t.host.space)!.values()].filter((r) => r.audience === 'referee' && before.get(r.id) !== r.version);
    assert.equal(after.length, 1);
    const calls = t.cloud.calls.filter((c) => c.endsWith('putRecords'));
    assert.ok(calls.length >= 1);
    const l2 = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal((playState(l2).records.get('tokens/brinT') as { x: number }).x, 200);
    assert.equal(l2.played, l.played + 1);
  } finally {
    t.close();
  }
});

test('taken over mid-round with a move in flight: the old computer throws away what it never wrote, the move is taken once, nothing is lost', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    t.gm.playing = { ownerId: GM.id, worldId: 'w1' };
    // The laptop takes the table; the GM says something there, written.
    await lap.host.takeOver();
    await t.host.settle();
    assert.equal(lap.host.referee, true);
    assert.equal(t.host.referee, false);
    lap.host.changed([line('gm1', GM.id, 'The bell tolls.')]);
    applyChanges(lap.box.vault, [line('gm1', GM.id, 'The bell tolls.')]);
    await lap.host.settle();
    // Sam moves; the laptop takes it, but what it writes is held up on the way.
    ctl.hold();
    t.player.side.send(GM_USER, [move(t.gm.vault, 75)]);
    await sleep(50);
    await t.guest.settle();
    await sleep(200);
    assert.equal(x(lap.box.vault), 75, 'applied on the laptop');
    // The desktop takes over now: it starts where the table's last write left off (the GM's line, not the move).
    let taken = 0;
    const was = t.gm.window.length;
    await t.host.takeOver();
    assert.equal(t.host.referee, true);
    assert.ok((t.gm.vault.tableLog as Record<string, unknown>).gm1, 'the GM\'s line, through the table');
    assert.equal(x(t.gm.vault), 25, 'not the move: it was never written');
    // The laptop's write goes through at last: refused; it throws the move away and follows the table.
    ctl.release();
    await lap.host.settle();
    await sleep(50);
    assert.equal(lap.host.referee, false);
    assert.equal(x(lap.box.vault), 25, 'what it applied but never wrote, gone');
    // Sam's computer sends it again (never answered): the desktop takes it, once.
    await t.guest.flush(true);
    await t.settle();
    taken = t.gm.window.slice(was).flat().filter((c) => (c as TableChange).id === 'brinT').length;
    assert.equal(taken, 1, 'taken once');
    assert.equal(x(t.gm.vault), 75);
    assert.deepEqual(t.guest.owed(), []);
    // The laptop, waiting, follows what the desktop writes.
    await sleep(1300);
    await lap.host.settle();
    assert.equal(x(lap.box.vault), 75);
  } finally {
    lap.host.close();
    t.close();
  }
});

test('the old computer, back after losing the table while cut off, follows it and writes nothing', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  try {
    await lap.host.takeOver();
    await t.host.settle();
    // The laptop is cut off; Sam's move reaches it (the channel) but nothing it writes goes.
    ctl.off = true;
    t.player.side.send(GM_USER, [move(t.gm.vault, 90)]);
    await t.guest.settle();
    await sleep(100);
    // The desktop takes over, and takes Sam's move.
    await t.host.takeOver();
    await t.guest.flush(true);
    await t.settle();
    assert.equal(x(t.gm.vault), 90);
    t.gm.saved([line('gm2', GM.id, 'Later.')]);
    await t.host.settle();
    // The laptop's back: its next write is refused; it waits, with the campaign as the table has it.
    ctl.off = false;
    await lap.host.publish().catch(() => {});
    await lap.host.settle();
    assert.equal(lap.host.referee, false);
    assert.ok((lap.box.vault.tableLog as Record<string, unknown>).gm2);
    assert.equal(x(lap.box.vault), 90);
    assert.equal(t.host.referee, true);
  } finally {
    lap.host.close();
    t.close();
  }
});

test('on a slow, lossy network: taken over with moves in flight, every move taken once and the table converges', async () => {
  const t = await online();
  const lap = await second(t);
  try {
    t.cloud.net = { latency: 20, jitter: 30, drop: 0.05, reorder: 0.1, random: seeded(20261223) };
    for (let i = 1; i <= 6; i++) t.player.side.send(GM_USER, [line(`s${i}`, SAM.id, `Line ${i}`)]);
    await sleep(60);
    await lap.host.takeOver();
    for (let i = 7; i <= 10; i++) t.player.side.send(GM_USER, [line(`s${i}`, SAM.id, `Line ${i}`)]);
    for (let round = 0; round < 30 && t.guest.owed().length; round++) {
      await t.guest.flush(true);
      await t.cloud.delivered();
      await lap.host.settle();
      await t.host.settle();
      await sleep(100);
    }
    await t.cloud.delivered();
    await lap.host.settle();
    assert.deepEqual(t.guest.owed(), []);
    const lines = Object.keys(lap.box.vault.tableLog as object).filter((k) => k.startsWith('s'));
    assert.equal(lines.length, 10);
    // The table's own records say the same as the computer running it.
    const l = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal([...playState(l).records.keys()].filter((k) => k.startsWith('tableLog/s')).length, 10);
  } finally {
    t.cloud.net = null;
    lap.host.close();
    t.close();
  }
});

// -- 2. The GM's computer drops ----------------------------------------------------------------

test('the GM\'s other computer takes over by itself once the table\'s been quiet (and not when Table Settings say no)', async () => {
  let clock = Date.now();
  const now = () => clock;
  const t = await online({ now });
  const lap = await second(t, { quiet: true, now });
  const no = await second(t, { quiet: false, now });
  try {
    assert.equal(lap.host.referee, false);
    // Heard lately: nothing happens.
    clock += CAPS.quiet - 5000;
    await lap.host.quietNow();
    assert.equal(lap.host.referee, false);
    // The desktop drops; quiet past the wait: the laptop runs the table.
    t.gmAway();
    clock += CAPS.quiet + 1000;
    await no.host.quietNow();
    assert.equal(no.host.referee, false, 'Table Settings off: by hand only');
    await lap.host.quietNow();
    assert.equal(lap.host.referee, true);
    // And Sam's moves go to it.
    t.player.side.send(GM_USER, [move(t.gm.vault, 140)]);
    await t.guest.settle();
    await sleep(30);
    await lap.host.settle();
    await t.guest.settle();
    assert.equal(x(lap.box.vault), 140);
    assert.deepEqual(t.guest.owed(), []);
  } finally {
    lap.host.close();
    no.host.close();
    t.close();
  }
});

// -- 3. A Co-GM -----------------------------------------------------------------------------

test('a Co-GM: named by the GM, sealed the referee key, runs the table when the GM drops, and the players take what they publish', async () => {
  let clock = Date.now();
  const now = () => clock;
  const t = await online({ now });
  const k = await kit(t, now);
  try {
    await t.host.setCoGm(SAM_USER, true);
    await t.settle();
    assert.equal(t.host.status().people.find((p) => p.user === SAM_USER)?.cogm, true);
    assert.equal((await t.cloud.as(SAM_USER).spaces())[0]!.cogm, true);
    assert.equal(t.guest.cogm, true, 'the GM\'s roster says so');
    // Sam's computer stands by with the campaign as the table has it: the GM's view, hidden tokens too.
    const co = await coGm(t, t.playerAccount, { now });
    assert.equal(co.host.referee, false);
    assert.ok((co.box.vault.tokens as Record<string, unknown>).ghoul, 'everything the GM sees');
    // Kit doesn't see the hidden ghoul, and can't read the referee's records.
    assert.equal((k.g.vault().tokens as Record<string, unknown> | undefined)?.ghoul, undefined);
    assert.equal(await readLedger(t.cloud.as(KIT_USER), k.account, t.host.space, null), null);
    // The GM's computer drops; the Co-GM's waits longer than the GM's own would, then runs the table.
    t.gmAway();
    clock += CAPS.quiet + 1000;
    await co.host.quietNow();
    assert.equal(co.host.referee, false, 'the GM\'s own computers go first');
    clock += CAPS.coGmQuiet;
    await co.host.quietNow();
    assert.equal(co.host.referee, true);
    // Kit chats: the Co-GM's computer takes it and publishes it, signed as the Co-GM; Kit's and Sam's computers take it.
    k.g.intend(tableMessage({ type: 'changes', from: 'kit-local', ownerId: GM_USER, changes: [line('k1', 'kit-local', 'Hello?')] }));
    await k.g.settle();
    await sleep(30);
    await co.host.settle();
    await k.g.pull();
    await k.g.settle();
    assert.deepEqual(k.g.owed(), []);
    assert.ok((k.g.vault().tableLog as Record<string, unknown>).k1);
    await t.guest.pull();
    assert.ok((t.guest.vault().tableLog as Record<string, unknown>).k1);
    assert.ok((co.box.vault.tableLog as Record<string, unknown>).k1);
    // The GM's back: their computer takes the table back by itself (Table Settings), with what the Co-GM's wrote.
    const desk = { vault: copy(t.gm.vault) };
    const back = await TableHost.resume({ ...t.hostDeps(() => desk.vault, () => {}, (c) => void applyChanges(desk.vault, copy(c))), takeOverQuiet: () => true, now }, copy(t.kept.host!));
    assert.equal(back.referee, true);
    assert.ok((desk.vault.tableLog as Record<string, unknown>)['k1'], 'Kit\'s line, through the table');
    await sleep(30);
    await co.host.settle();
    assert.equal(co.host.referee, false);
    back.close();
    co.host.close();
  } finally {
    k.g.close();
    t.close();
  }
});

test('the GM back while a Co-GM runs the table, with Table Settings off: offered Take Over, not taken', async () => {
  const clock = Date.now();
  const now = () => clock;
  const t = await online({ now });
  try {
    await t.host.setCoGm(SAM_USER, true);
    await t.settle();
    const co = await coGm(t, t.playerAccount, { now });
    t.gmAway();
    await co.host.takeOver();
    assert.equal(co.host.referee, true);
    const desk = { vault: copy(t.gm.vault) };
    const back = await TableHost.resume({ ...t.hostDeps(() => desk.vault, () => {}, (c) => void applyChanges(desk.vault, copy(c))), takeOverQuiet: () => false, now }, copy(t.kept.host!));
    assert.equal(back.referee, false);
    assert.equal(back.status().standby, true);
    await back.takeOver();
    assert.equal(back.referee, true);
    back.close();
    co.host.close();
  } finally {
    t.close();
  }
});

test('a Co-GM no longer one: the referee key made again without them, and the server takes nothing from them', async () => {
  const t = await online();
  try {
    await t.host.setCoGm(SAM_USER, true);
    await t.settle();
    const co = await coGm(t, t.playerAccount);
    const before = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.ok(await readLedger(t.cloud.as(SAM_USER), t.playerAccount, t.host.space, fromBase64(t.guest.gm.key)));
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    const after = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal(after.re, before.re + 1, 'a new referee key');
    assert.equal(t.guest.cogm, false);
    // Every row sealed again with the new key: none opens with the old one.
    assert.equal(playState(after).records.size, playState(before).records.size);
    // The server: no records of the referee's for them, no taking the table, no writing.
    assert.equal((await t.cloud.as(SAM_USER).pullRecords(t.host.space, null)).records.filter((r) => r.audience === 'referee').length, 0);
    await assert.rejects(t.cloud.as(SAM_USER).takeTable(t.host.space, '44444444-4444-4444-8444-444444444444'));
    await assert.rejects(t.cloud.as(SAM_USER).putRecords(t.host.space, 1, [], 1));
    await assert.rejects(co.host.takeOver());
    co.host.close();
  } finally {
    t.close();
  }
});

// -- 4. Nobody running the table ---------------------------------------------------------------

test('nobody running the table: a line said in the open reaches the others at once, and is the table\'s once it\'s back', async () => {
  let clock = Date.now();
  const now = () => clock;
  const t = await online({ now, playing: true });
  const k = await kit(t, now);
  try {
    t.host.beat();
    await sleep(20);
    t.gmAway();
    clock += 30_000;
    assert.equal(t.guest.gmHere(), false);
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [line('open1', SAM.id, 'Anyone there?')] }));
    // A whisper isn't said in the open.
    t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes: [change('tableLog', 'w1x', { id: 'w1x', worldId: 'w1', accountId: SAM.id, kind: 'chat', text: 'psst', to: [KIT_USER] })] }));
    await t.guest.settle();
    await sleep(30);
    await k.g.settle();
    const log = k.g.vault().tableLog as Record<string, { text: string }>;
    assert.equal(log.open1?.text, 'Anyone there?');
    assert.equal(log.w1x, undefined);
    assert.equal(t.guest.owed().length, 2, 'its intents wait for the table, as ever');
    // Back: taken and published.
    await t.gmBack();
    await t.guest.flush(true);
    await t.settle();
    await k.g.pull();
    assert.deepEqual(t.guest.owed(), []);
    assert.ok((t.gm.vault.tableLog as Record<string, unknown>).open1);
  } finally {
    k.g.close();
    t.close();
  }
});

// -- 5. The channel's rate ----------------------------------------------------------------------

test('the channel\'s pace: Realtime\'s rate errors waited out and sent again in order, nothing dropped; latest wins by key', async () => {
  const sent: string[] = [];
  let refuse = 3;
  const waits: number[] = [];
  const raw: TableChannel = {
    join: () => {},
    leave: () => {},
    send: async (event, payload) => {
      if (refuse > 0) {
        refuse--;
        throw new RateLimited();
      }
      sent.push(`${event}:${String(payload.v)}`);
    },
  };
  let clock = 0;
  const ch = paced(raw, {
    now: () => clock,
    wait: async (ms) => {
      waits.push(ms);
      clock += ms;
    },
  });
  const all = [ch.send('a', { v: 1 }), ch.send('here', { v: 1 }, 'here'), ch.send('b', { v: 2 }), ch.send('here', { v: 2 }, 'here'), ch.send('c', { v: 3 })];
  await Promise.all(all);
  assert.deepEqual(sent, ['a:1', 'here:2', 'b:2', 'c:3']);
  // Backed off, longer each time.
  assert.deepEqual(waits.slice(0, 3), [CAPS.backoff, CAPS.backoff * 2, CAPS.backoff * 4]);
  // At most CAPS.burst at once, then CAPS.perSecond.
  const many: Promise<void>[] = [];
  const before = sent.length;
  waits.length = 0;
  for (let i = 0; i < CAPS.burst + 10; i++) many.push(ch.send('m', { v: i }));
  await Promise.all(many);
  assert.equal(sent.length - before, CAPS.burst + 10);
  assert.ok(waits.length >= 1, 'it waited for the bucket');
});

test('Realtime refusing messages over its rate: a player\'s every line arrives, and a dragged token goes as where it is now', async () => {
  const t = await online();
  try {
    t.cloud.rate = { perSecond: 4 };
    for (let i = 0; i < 12; i++) t.player.side.send(GM_USER, [line(`r${i}`, SAM.id, `Line ${i}`)]);
    // A drag: 30 steps, quickly.
    for (let i = 1; i <= 30; i++) t.player.side.send(GM_USER, [move(t.gm.vault, 25 + i * 10)]);
    for (let round = 0; round < 40 && t.guest.owed().length; round++) {
      await sleep(250);
      await t.settle();
    }
    assert.ok(t.cloud.rateRefused > 0, 'Realtime said no, now and then');
    assert.deepEqual(t.guest.owed(), []);
    assert.equal(Object.keys(t.gm.vault.tableLog as object).filter((k) => k.startsWith('r')).length, 12);
    assert.equal(x(t.gm.vault), 325);
    const intents = t.cloud.wire.filter((w) => w.event === 'intent').length;
    assert.ok(intents < 12 + 30, `the drag went as fewer intents (${intents})`);
  } finally {
    t.cloud.rate = null;
    t.close();
  }
});
