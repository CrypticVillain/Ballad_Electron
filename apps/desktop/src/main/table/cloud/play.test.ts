/**
 * Playing online (docs/shared-table.md, phase 3), on a cloud in memory
 * (fakeServer.ts): the referee on the GM's computer (judgeOnline: what a
 * player may change online, an attack's hit worked out there), what goes
 * live taken in order (and what's missing asked for again, or caught up),
 * a player's computer dropping and reconnecting with its moves waiting,
 * moves too old to send, the server's clock, and who's at the table.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAccount } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { hitOrMiss, withHits } from '../../../shared/table/hits';
import { tableMessage } from '../../../shared/table/protocol';
import { refereeSettings } from '../../../shared/table/settings';
import { judgeOnline, onlineView } from '../referee';
import type { VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { STALE_AFTER, TableGuest } from './guest';
import { measureClock } from './server';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const ALI_USER = '33333333-3333-4333-8333-333333333333';

/** The GM's campaign at a fight: Sam's Brin and Ali's Ash on the board, a wolf (AC 14) and a hidden goblin; a wall between Brin and the east. */
const vault = (table: Record<string, boolean> = {}): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }, { accountId: ALI_USER }], live: { sceneId: 's1' }, table } as never } },
  pcs: {
    brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, ac: 16, updatedAt: '2026-12-20T00:00:00.000Z' },
    ash: { id: 'ash', worldId: 'w1', ownerAccountId: ALI_USER, name: 'Ash', hp: { current: 20, max: 20, temp: 0 }, ac: 13, updatedAt: '2026-12-20T00:00:00.000Z' },
  },
  monsters: { wolf: { id: 'wolf', worldId: 'w1', name: 'Dire Wolf', ac: 14, image: 'wolf.png' }, gob: { id: 'gob', worldId: 'w1', name: 'Goblin Boss', ac: 17 } },
  tokens: {
    brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' },
    ashT: { id: 'ashT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'ash', x: 125, y: 25, size: 'medium' },
    wolfT: { id: 'wolfT', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'wolf', x: 225, y: 225, size: 'large', hp: { current: 37, max: 37, temp: 0 } },
    goblin: { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'gob', x: 300, y: 300, size: 'small', hidden: true },
  },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' }, walls: [{ id: 'east', kind: 'wall', points: [{ x: 50, y: -100 }, { x: 50, y: 100 }] }] } },
  marks: { aliMark: { id: 'aliMark', worldId: 'w1', sceneId: 's1', onId: 's1', accountId: ALI_USER, strokes: [], hidden: false } },
  tableLog: {},
});

const tokens = (v: VaultFile) => v.tokens as Record<string, Record<string, unknown>>;
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });
const intent = (changes: TableChange[], from = SAM_USER) => tableMessage({ type: 'changes', from, ownerId: GM.id, changes });
/** Sam's attack on the wolf: a To Hit of `total` (natural `natural`), as a player's window sends it (no armor class: they haven't it). */
const attack = (id: string, total: number, natural = 10) => change('tableLog', id, { id, worldId: 'w1', accountId: SAM_USER, kind: 'card', text: '', createdAt: '', card: { kind: 'attack', title: 'Longsword', rolls: [{ label: 'To Hit', total, natural, expression: '1d20+5', detail: '' }], targets: [{ tokenId: 'wolfT', name: 'Wolf', ac: null }] } });

// -- The referee on the GM's computer ------------------------------------------

test('a player moves their own token, never another\'s or one they can\'t see; the truth for each goes back', () => {
  const v = vault();
  const { taken, corrections } = judgeOnline(
    intent([change('tokens', 'brinT', { ...tokens(v).brinT, x: 25, y: 75, hidden: true, refId: 'ash' }), change('tokens', 'ashT', { ...tokens(v).ashT, x: 500 }), change('tokens', 'goblin', { ...tokens(v).goblin, x: 0 }), change('tokens', 'new', { id: 'new', worldId: 'w1', sceneId: 's1', x: 1, y: 1 })]),
    v,
    'w1',
  );
  // Their own: moved, but what it is (hidden, whose) stays the GM's.
  assert.deepEqual(taken.map((c) => c.id), ['brinT']);
  assert.deepEqual(taken[0]!.record, { ...tokens(v).brinT, y: 75 });
  // Ali's token: as it is; the hidden goblin and a token they made up: nothing (they're not theirs to know of).
  const truth = Object.fromEntries(corrections.map((c) => [c.id, c.record]));
  assert.equal((truth.ashT as { x: number }).x, 125);
  assert.equal(truth.goblin, null);
  assert.equal(truth.new, null);
  assert.equal((truth.brinT as { hidden?: boolean }).hidden, undefined);
});

test('walls stop a player\'s token when Table Settings says so, and nothing moves while the GM has undone something', () => {
  const across = (v: VaultFile) => [change('tokens', 'brinT', { ...tokens(v).brinT, x: 125, y: 75 })];
  assert.equal((judgeOnline(intent(across(vault())), vault(), 'w1').taken[0]!.record as { x: number }).x, 125, 'walls don\'t stop tokens by default');
  const walled = vault({ wallsStopTokens: true });
  const r = judgeOnline(intent(across(walled)), walled, 'w1');
  assert.deepEqual(r.taken, []);
  assert.equal((r.corrections[0]!.record as { x: number }).x, 25);
  const frozen = vault();
  (frozen.worlds!.w1!.tabletop as { frozen?: unknown }).frozen = { at: 'x' };
  assert.deepEqual(judgeOnline(intent(across(frozen)), frozen, 'w1').taken, []);
});

test('damage to what isn\'t theirs only as Table Settings lets players apply it; another\'s sheet never otherwise', () => {
  const hurt = (v: VaultFile) => [change('tokens', 'wolfT', { ...tokens(v).wolfT, hp: { current: 20, max: 37, temp: 0 }, x: 0 }), change('pcs', 'ash', { ...(v.pcs as Record<string, object>).ash, hp: { current: 5, max: 20, temp: 0 }, name: 'Renamed' })];
  const off = judgeOnline(intent(hurt(vault())), vault(), 'w1');
  assert.deepEqual(off.taken, []);
  const on = vault({ playersApply: true });
  const r = judgeOnline(intent(hurt(on)), on, 'w1');
  const wolf = r.taken.find((c) => c.id === 'wolfT')!.record as { hp: { current: number }; x: number };
  assert.equal(wolf.hp.current, 20);
  assert.equal(wolf.x, 225, 'their damage, not a move');
  const ash = r.taken.find((c) => c.id === 'ash')!.record as { hp: { current: number }; name: string };
  assert.equal(ash.hp.current, 5);
  assert.equal(ash.name, 'Ash', 'their damage, not an edit');
  // Their own sheet: theirs to change (the newer wins), never another campaign's.
  const v = vault();
  const brin = (v.pcs as Record<string, Record<string, unknown>>).brin!;
  assert.equal(judgeOnline(intent([change('pcs', 'brin', { ...brin, name: 'Brin the Bold', updatedAt: '2026-12-21T00:00:00.000Z' })]), v, 'w1').taken.length, 1);
  assert.equal(judgeOnline(intent([change('pcs', 'brin', { ...brin, name: 'Old', updatedAt: '2026-12-01T00:00:00.000Z' })]), v, 'w1').taken.length, 0);
  assert.equal(judgeOnline(intent([change('pcs', 'brin', { ...brin, worldId: 'w9', updatedAt: '2026-12-21T00:00:00.000Z' })]), v, 'w1').taken.length, 0);
});

test('the chat: their own lines, a private message to another player only if Table Settings allows; marks: their own', () => {
  const whisper = change('tableLog', 'w', { id: 'w', worldId: 'w1', accountId: SAM_USER, kind: 'chat', text: 'psst', to: [ALI_USER] });
  const toGm = change('tableLog', 'g', { id: 'g', worldId: 'w1', accountId: SAM_USER, kind: 'chat', text: 'psst', to: [GM.id] });
  assert.deepEqual(judgeOnline(intent([whisper, toGm]), vault(), 'w1').taken.map((c) => c.id), ['w', 'g']);
  assert.deepEqual(judgeOnline(intent([whisper, toGm]), vault({ playerWhispers: false }), 'w1').taken.map((c) => c.id), ['g']);
  const v = vault();
  const marks = judgeOnline(intent([change('marks', 'aliMark', null), change('marks', 'mine', { id: 'mine', worldId: 'w1', sceneId: 's1', onId: 's1', accountId: SAM_USER, strokes: [], hidden: false }), change('marks', 'fake', { id: 'fake', worldId: 'w1', sceneId: 's1', onId: 's1', accountId: ALI_USER, strokes: [] })]), v, 'w1');
  assert.deepEqual(marks.taken.map((c) => c.id), ['mine']);
  // Somebody who isn't one of the campaign's players: nothing at all.
  assert.deepEqual(judgeOnline(intent([toGm], '44444444-4444-4444-8444-444444444444'), v, 'w1').taken, []);
});

test('an attack\'s hit or miss is worked out on the GM\'s computer; players get it without the armor class, and only if they may see it', () => {
  const v = vault();
  const { taken } = judgeOnline(intent([attack('a1', 15), attack('a2', 13), attack('a3', 3, 20)]), v, 'w1');
  const targets = (id: string) => ((taken.find((c) => c.id === id)!.record as { card: { targets: { ac: number | null; hits?: string[] }[] } }).card.targets[0]!);
  assert.deepEqual(targets('a1'), { tokenId: 'wolfT', name: 'Wolf', ac: 14, hits: ['hit'] });
  assert.deepEqual(targets('a2').hits, ['miss']);
  assert.deepEqual(targets('a3').hits, ['crit']);
  // As the players see the chat: hit or miss, never the 14.
  const after: VaultFile = { ...v, tableLog: Object.fromEntries(taken.map((c) => [c.id, c.record])) };
  const seen = onlineView(after, 'w1', SAM_USER)!.tableLog!;
  assert.deepEqual((seen.a1!.card as { targets: unknown[] }).targets, [{ tokenId: 'wolfT', name: 'Wolf', ac: null, hits: ['hit'] }]);
  assert.ok(!JSON.stringify(seen).includes('14'));
  // Table Settings: players don't see hit or miss (only the GM does).
  (after.worlds!.w1!.tabletop as { table: object }).table = { playersSeeHits: false };
  assert.deepEqual((onlineView(after, 'w1', SAM_USER)!.tableLog!.a1!.card as { targets: unknown[] }).targets, [{ tokenId: 'wolfT', name: 'Wolf', ac: null }]);
  // Targeting off: nothing worked out.
  assert.equal(((judgeOnline(intent([attack('a4', 15)]), vault({ targeting: false }), 'w1').taken[0]!.record as { card: { targets: { hits?: unknown }[] } }).card.targets[0]!.hits), undefined);
});

test('hits: a natural 20 or 1 decides, else the total against the AC; one for each attack roll', () => {
  assert.equal(hitOrMiss({ total: 14, natural: 3 }, 14), 'hit');
  assert.equal(hitOrMiss({ total: 30, natural: 1 }, 10), 'miss');
  assert.equal(hitOrMiss({ total: 2, natural: 20 }, 25), 'crit');
  assert.equal(hitOrMiss({ total: 12 }, null), null);
  const card = withHits({ rolls: [{ label: 'Spell Attack', total: 15 }, { label: 'Damage', total: 6 }, { label: 'Spell Attack', total: 9 }], targets: [{ tokenId: 't' }] }, () => 12);
  assert.deepEqual(card.targets![0], { tokenId: 't', ac: 12, hits: ['hit', 'miss'] });
  assert.deepEqual(refereeSettings({ playersApply: true, junk: 1 }).playersApply, true);
  assert.equal(refereeSettings(null).playersSeeHits, true);
});

// -- Through the cloud ------------------------------------------------------------

const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, ...o });

test('a player\'s attack, judged on the GM\'s computer: the card comes back with hit or miss, and no armor class ever reaches the player', async () => {
  const t = await online();
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    t.player.side.send(GM_USER, [{ ...attack('swing', 16), record: { ...(attack('swing', 16).record as object), accountId: SAM.id } }]);
    await t.settle();
    const gmCard = (t.gm.vault.tableLog as Record<string, { accountId: string; card: { targets: { ac: number; hits: string[] }[] } }>).swing!;
    assert.equal(gmCard.accountId, SAM_USER);
    assert.deepEqual([gmCard.card.targets[0]!.ac, gmCard.card.targets[0]!.hits], [14, ['hit']]);
    const shown = t.player.window.flat().filter((c) => c.id === 'swing').at(-1)!.record as { accountId: string; card: { targets: unknown[] } };
    assert.equal(shown.accountId, SAM.id, 'theirs, by their own account here');
    assert.deepEqual(shown.card.targets, [{ tokenId: 'wolfT', name: 'Wolf', ac: null, hits: ['hit'] }]);
    assert.ok(!JSON.stringify(t.player.window).includes('"ac":14') && !JSON.stringify(t.guest.vault()).includes('"ac":14'));
  } finally {
    t.close();
  }
});

test('ordering: what goes live is taken in order; one that went missing is asked for again and sent again', async () => {
  const t = await online();
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    const say = async (id: string) => {
      t.gm.saved([change('tableLog', id, { id, worldId: 'w1', accountId: GM.id, kind: 'chat', text: id })]);
      await t.host.settle();
    };
    // (Heard live once: from here on the player's computer knows what number comes next.)
    await say('zero');
    await t.settle();
    let held: { space: string; from: string; event: string; payload: unknown } | null = null;
    t.cloud.passing = (m) => {
      if (m.event === 'view' && !held && m.from === GM_USER) {
        held = m;
        return false;
      }
      return true;
    };
    t.player.window.length = 0;
    const asked = () => t.cloud.wire.filter((w) => w.event === 'ask').length;
    await say('one');
    await say('two');
    await say('three');
    await t.settle();
    assert.ok(held, 'the first went missing');
    assert.ok(asked() >= 1, 'and was asked for again');
    // In the order the GM said them, the one that went missing first.
    const order = t.player.window.flat().filter((c) => c.collection === 'tableLog').map((c) => c.id);
    assert.deepEqual(order, ['one', 'two', 'three']);
    // Handed again later (the server passing it on at last): taken once.
    t.player.window.length = 0;
    t.cloud.pass(held!);
    await t.settle();
    assert.deepEqual(t.player.window.flat().filter((c) => c.collection === 'tableLog').map((c) => c.id), []);
  } finally {
    t.close();
  }
});

test('ordering: what never comes again is caught up from the published records, and what came after taken in order', async () => {
  const t = await online();
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    const say = async (id: string) => {
      t.gm.saved([change('tableLog', id, { id, worldId: 'w1', accountId: GM.id, kind: 'chat', text: id })]);
      await t.host.settle();
    };
    await say('zero');
    await t.settle();
    let dropped = 0;
    // One goes missing for good (and asking again goes nowhere).
    t.cloud.passing = (m) => !((m.event === 'view' && m.from === GM_USER && dropped++ === 0) || m.event === 'ask');
    await say('lost');
    await say('after');
    await t.guest.settle();
    assert.equal(t.guest.waitingLive(), 1, 'what came after waits for what\'s missing');
    await new Promise((r) => setTimeout(r, 2300));
    await t.guest.settle();
    assert.equal(t.guest.waitingLive(), 0, 'caught up, and on from what came');
    const log = t.guest.vault().tableLog as Record<string, unknown>;
    assert.ok(log.lost && log.after);
    const order = t.player.window.flat().filter((c) => c.collection === 'tableLog').map((c) => c.id);
    assert.ok(order.indexOf('lost') < order.lastIndexOf('after'));
    // And what comes next live is taken as it comes.
    t.player.window.length = 0;
    t.cloud.passing = null;
    await say('next');
    await t.guest.settle();
    assert.ok(t.player.window.flat().some((c) => c.id === 'next'));
    assert.equal(t.guest.waitingLive(), 0);
  } finally {
    t.close();
  }
});

test('reconnecting: a player\'s computer drops, what they do waits (and counts as owed), and on reconnecting it\'s sent and what they missed is caught up', async () => {
  const t = await online();
  try {
    t.player.playing = { ownerId: GM_USER, worldId: 'w1' };
    t.cloud.down = true;
    await t.guest.check();
    assert.equal(t.guest.connected, false);
    assert.equal(t.guest.summary().connected, false);
    t.player.side.send(GM_USER, [change('tableLog', 'meanwhile', { id: 'meanwhile', worldId: 'w1', accountId: SAM.id, kind: 'chat', text: 'Is this thing on?' })]);
    // The GM plays on (their computer can't publish either, for now).
    t.gm.saved([change('tableLog', 'gmMeanwhile', { id: 'gmMeanwhile', worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'The wolf howls.' })]);
    await t.guest.settle();
    assert.deepEqual(t.player.side.transport.owed(GM_USER).map((c) => c.id), ['meanwhile']);
    assert.equal(t.guest.summary().waiting, 1);
    // Back.
    t.cloud.down = false;
    await t.host.settle();
    await t.guest.check();
    await t.settle();
    assert.equal(t.guest.connected, true);
    assert.equal(((t.gm.vault.tableLog as Record<string, { text: string }>).meanwhile)!.text, 'Is this thing on?');
    assert.deepEqual(t.player.side.transport.owed(GM_USER), []);
    assert.ok((t.guest.vault().tableLog as Record<string, unknown>).gmMeanwhile, 'caught up');
  } finally {
    t.close();
  }
});

test('a move made while the table couldn\'t be reached, and too old to mean what it meant, is dropped with a note; the window shows the truth', async () => {
  let clock = Date.now();
  const t = await online();
  try {
    const notes: string[] = [];
    const shown: TableChange[] = [];
    t.guest.close();
    const g = new TableGuest({ server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: SAM.id, keep: () => {}, show: (c) => shown.push(...c), note: (n) => notes.push(n), now: () => clock }, JSON.parse(JSON.stringify(t.kept.guest)));
    t.cloud.down = true;
    await g.check();
    g.intend(intent([change('tokens', 'brinT', { ...tokens(t.gm.vault).brinT, x: 999 })], SAM.id));
    await g.settle();
    assert.equal(g.owed().length, 1);
    clock += STALE_AFTER + 1000;
    t.cloud.down = false;
    await g.flush();
    await g.settle();
    assert.deepEqual(g.owed(), []);
    assert.equal(notes.length, 1);
    assert.equal((shown.find((c) => c.id === 'brinT')?.record as { x: number }).x, 25);
    g.close();
  } finally {
    t.close();
  }
});

test('the music\'s clock: the server\'s time, measured as each computer connects', async () => {
  assert.ok(Math.abs((await measureClock({ time: async () => Date.now() + 90_000 })) - 90_000) < 100);
  const t = await online();
  try {
    t.cloud.skew = -45_000;
    t.guest.close();
    const g = new TableGuest({ server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: SAM.id, keep: () => {}, show: () => {} }, JSON.parse(JSON.stringify(t.kept.guest)));
    await g.check();
    for (let i = 0; i < 20 && g.offset === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(Math.abs(g.offset + 45_000) < 100, `the offset measured: ${g.offset}`);
    g.close();
  } finally {
    t.close();
  }
});

test('presence: who\'s at the table, and watching, from what each computer says, signed; gone when it says so', async () => {
  const t = await online();
  try {
    const ali = (await makeAccount(ALI_USER)).account;
    const link = await t.host.invite('x');
    const aliGuest = await TableGuest.join({ server: t.cloud.as(ALI_USER), account: ali, name: 'Ali', local: 'ali-local', keep: () => {}, show: () => {}, watching: () => true }, link);
    await t.host.upkeep();
    await aliGuest.check();
    await t.guest.check();
    await t.settle();
    t.gm.playing = { ownerId: GM.id, worldId: 'w1' };
    t.host.beat();
    aliGuest.sayHere();
    t.guest.sayHere();
    await aliGuest.settle();
    await t.settle();
    const atGm = Object.fromEntries(t.host.people().map((p) => [p.name, [p.role, p.here, p.watching]]));
    assert.deepEqual(atGm, { Gwen: ['gm', true, true], Sam: ['player', true, false], Ali: ['player', true, true] });
    const atSam = Object.fromEntries(t.guest.people().map((p) => [p.name, [p.here, p.watching, p.you]]));
    assert.deepEqual(atSam, { Gwen: [true, true, false], Sam: [true, false, true], Ali: [true, true, false] });
    // A presence somebody else signed (Sam's computer saying it's Ali) isn't taken.
    const forged = t.cloud.wire.filter((w) => w.event === 'presence' && w.from === SAM_USER).at(-1)!;
    t.cloud.pass({ ...forged, from: ALI_USER, payload: { ...(forged.payload as object), a: ALI_USER } });
    // Ali goes.
    await aliGuest.leave();
    await t.host.upkeep();
    await t.settle();
    assert.equal(t.host.people().some((p) => p.name === 'Ali'), false);
    assert.equal(t.guest.people().find((p) => p.name === 'Ali')?.here ?? false, false);
  } finally {
    t.close();
  }
});
