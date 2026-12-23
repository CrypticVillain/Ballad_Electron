/**
 * The live channel's size (docs/shared-table.md, phase 6): a frame bigger
 * than one Realtime message goes in pieces and is put together again
 * (live.ts framed: Libretto's frames), with caps on pieces per frame and
 * unfinished frames per sender; one too big even so goes by the durable
 * path (a player's intent as a sealed file at the table; the GM's records,
 * pulled). And the caps measured against what the table really sends.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAccount } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { tableMessage } from '../../../shared/table/protocol';
import type { VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { CAPS, fitsLive, framed } from './live';
import { openLiveFrame, sealLiveFrame } from './sealing';
import type { ChannelEvent, TableChannel } from './server';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const SPACE = '99999999-9999-4999-8999-999999999999';

/** Two ends of a channel in memory: what one sends, the other hears (in the order given by `order`). */
function pair() {
  const heard: ChannelEvent[] = [];
  const sent: ChannelEvent[] = [];
  let listener: ((m: ChannelEvent) => void) | null = null;
  const raw: TableChannel = { join: (h) => void (listener = h), send: async (event, payload) => void sent.push({ event, payload }), leave: () => {} };
  const end = framed(raw);
  end.join((m) => heard.push(m));
  return { end, heard, sent, deliver: (m: ChannelEvent) => listener!(m) };
}

test('a frame bigger than one message goes in pieces, comes back whole (in any order), and opens; a changed piece makes it not open', async () => {
  const { account } = await makeAccount(GM_USER);
  const keys = new Map([[1, crypto.getRandomValues(new Uint8Array(32))]]);
  const data = { m: 'x'.repeat(200_000), at: 1 };
  const frame = await sealLiveFrame(account, keys, 1, SPACE, 'view', 'table', 'session-0001', 1, data);
  const a = pair();
  await a.end.send('view', frame);
  assert.equal(a.sent.length, Math.ceil(frame.d.length / CAPS.piece));
  assert.ok(a.sent.every((m) => (m.payload.d as string).length <= CAPS.piece));
  // Heard backwards, and one piece twice: put together once, as it was.
  const b = pair();
  for (const m of [...a.sent].reverse()) b.deliver(m);
  b.deliver(a.sent[0]!);
  assert.equal(b.heard.length, 1);
  assert.deepEqual(await openLiveFrame(b.heard[0]!.payload as never, keys, SPACE, 'view', account.signPublic), data);
  // A piece changed on the way: the whole doesn't open.
  const c = pair();
  const bad = a.sent.map((m, i) => (i === 1 ? { ...m, payload: { ...m.payload, d: `${(m.payload.d as string).slice(0, -4)}AAAA` } } : m));
  for (const m of bad) c.deliver(m);
  assert.equal(await openLiveFrame(c.heard[0]!.payload as never, keys, SPACE, 'view', account.signPublic), undefined);
  // What isn't a piece passes as it is.
  const small = await sealLiveFrame(account, keys, 1, SPACE, 'here', 'table', 'session-0001', 2, { at: 1 });
  const d = pair();
  await d.end.send('here', small);
  assert.deepEqual(d.sent, [{ event: 'here', payload: small }]);
});

test('the caps: pieces a frame, unfinished frames a sender, and pieces a sender in a while', async () => {
  const piece = (f: string, id: number, i: number, n: number) => ({ event: 'intent', payload: { d: 'A'.repeat(10), e: 1, a: 'x', f, n: 1, c: [id, i, n] } });
  // More pieces than a frame may have: never taken.
  const a = pair();
  for (let i = 0; i < CAPS.pieces + 1; i++) a.deliver(piece('session-a', 1, i, CAPS.pieces + 1));
  assert.equal(a.heard.length, 0);
  // A sender may have only so many frames unfinished: a third's pieces are dropped, so it never comes whole.
  const b = pair();
  for (let id = 1; id <= CAPS.unfinished + 1; id++) b.deliver(piece('session-b', id, 0, 2));
  for (let id = 1; id <= CAPS.unfinished + 1; id++) b.deliver(piece('session-b', id, 1, 2));
  assert.equal(b.heard.length, CAPS.unfinished);
  // ...while another sender's come together as ever.
  b.deliver(piece('session-c', 9, 0, 2));
  b.deliver(piece('session-c', 9, 1, 2));
  assert.equal(b.heard.length, CAPS.unfinished + 1);
  // Pieces of a frame that say different things of it (another count): not put together.
  const c = pair();
  c.deliver(piece('session-d', 1, 0, 2));
  c.deliver({ ...piece('session-d', 1, 1, 2), payload: { ...piece('session-d', 1, 1, 2).payload, n: 2 } });
  assert.equal(c.heard.length, 0);
  // So many in a while from one sender, and no more.
  const d = pair();
  for (let i = 0; i < CAPS.inWindow + 10; i++) d.deliver(piece('session-e', i, 0, 2));
  for (let i = 0; i < CAPS.inWindow + 10; i++) d.deliver(piece('session-e', i, 1, 2));
  assert.ok(d.heard.length <= CAPS.unfinished);
});

/**
 * A campaign with a fight on: a level 5 cleric's whole sheet (as the demo game's Hilde: her class's and species'
 * features as the SRD builds them come to about 5.7 KB, here 26 of about 220 characters each), a cave with 300 walls,
 * a round's chat.
 */
function measuredVault(): VaultFile {
  const abilities = { str: 14, dex: 10, con: 14, int: 10, wis: 17, cha: 12 };
  const build = { traits: Array.from({ length: 26 }, (_, i) => ({ id: `trait${i}`, name: `Feature ${i}`, text: 'You can use your action to present your holy symbol and invoke the name of your deity, and each creature of your choice within 30 feet must make a saving throw. '.slice(0, 220), uses: i % 3 ? null : { max: 2, used: 0, per: 'long' } })) };
  const sheet = {
    id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Hilde Stonehearth', player: 'Sam', species: 'Dwarf', className: 'Cleric', subclass: 'Life', background: 'Acolyte', level: 5, xp: 6500, abilities, hp: { max: 43, current: 43, temp: 0 }, ac: 18, speed: 25, updatedAt: '2026-12-20T00:00:00.000Z',
    attacks: [{ name: 'Warhammer', bonus: 4, damage: '1d8+2 bludgeoning' }, { name: 'Sacred Flame', bonus: 0, damage: '2d8 radiant' }],
    inventory: Array.from({ length: 30 }, (_, i) => ({ name: `Thing ${i}`, qty: 1, weight: 1, equipped: i < 4 })),
    proficiencies: 'Light, medium and heavy armor, shields. Simple weapons. Brewer’s supplies. Common, Dwarvish.',
    notes: 'Disciple of Life: her healing spells heal 2 + the spell’s level more. '.repeat(40),
    ...build,
  };
  const walls = Array.from({ length: 300 }, (_, i) => ({ id: `wall${i}`, kind: i % 20 === 0 ? 'door' : 'wall', points: [{ x: i * 7, y: i * 3 }, { x: i * 7 + 40, y: i * 3 + 20 }] }));
  return {
    version: 12,
    worlds: { w1: { id: 'w1', name: 'The Goblin Road', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }], live: { sceneId: 's1' } } as never } },
    pcs: { brin: sheet },
    tokens: { brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' } },
    playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Goblin Cave', grid: { size: 70, distance: 5, unit: 'ft' }, walls } },
    tableLog: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`c${i}`, { id: `c${i}`, worldId: 'w1', accountId: GM.id, kind: 'chat', text: 'The goblins scatter into the dark. '.repeat(3), createdAt: '2026-12-20T00:00:00.000Z' }])),
  };
}

test('the caps against what the table sends: a token\'s move goes in one message, a whole sheet or a cave\'s walls well within one frame', () => {
  const v = measuredVault();
  const sized = (m: unknown) => Math.ceil(JSON.stringify(m).length * 4 / 3);
  const tokenMove = sized({ m: tableMessage({ type: 'changes', from: SAM_USER, ownerId: GM_USER, changes: [{ collection: 'tokens', id: 'brinT', record: { ...(v.tokens as Record<string, object>).brinT, x: 75 } }] }), q: 1, st: 'x', low: 1, at: 1 });
  const sheet = sized({ m: tableMessage({ type: 'changes', from: SAM_USER, ownerId: GM_USER, changes: [{ collection: 'pcs', id: 'brin', record: (v.pcs as Record<string, object>).brin }] }), q: 1, st: 'x', low: 1, at: 1 });
  const cave = sized({ m: tableMessage({ type: 'records', to: 'table', changes: [{ collection: 'playScenes', id: 's1', record: (v.playScenes as Record<string, object>).s1 }] }), ver: [['a'.repeat(32), 1]] });
  const round = sized({ m: tableMessage({ type: 'records', to: 'table', changes: Object.values(v.tableLog as Record<string, { id: string }>).map((r) => ({ collection: 'tableLog', id: r.id, record: r })) }), ver: [] });
  // (What they measure, as base64 of the sealed bytes, for docs/shared-table.md.)
  console.log(`live sizes (bytes on the channel): a token's move ${tokenMove}, a whole sheet ${sheet}, a cave with 300 walls ${cave}, a round's chat ${round}`);
  assert.ok(tokenMove < CAPS.piece / 50, 'a move: one small message');
  assert.ok(sheet < CAPS.piece, 'a whole sheet: one message');
  assert.ok(cave < CAPS.message / 8 && round < CAPS.piece);
  // Realtime takes 256 KB a message on the free plan: a piece and its fields well within it.
  assert.ok(CAPS.piece + 512 < 256 * 1024 / 2);
  assert.equal(CAPS.pieces, Math.ceil(CAPS.message / CAPS.piece));
});

const online = (gmVault: VaultFile) => cloudTable({ gm: GM, player: SAM, gmVault, playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER });

test('through the table: a big sheet goes in pieces; one too big even so goes as a sealed file; a record too big to go live is pulled', async () => {
  const t = await online(measuredVault());
  try {
    const brin = (t.gm.vault.pcs as Record<string, Record<string, unknown>>).brin!;
    const sheetWith = (notes: string, at: string): TableChange => ({ collection: 'pcs', id: 'brin', record: { ...brin, ownerAccountId: SAM.id, notes, updatedAt: at } });
    // A sheet of about 300 KB: in pieces, put together on the GM's computer, taken.
    t.player.side.send(GM_USER, [sheetWith('n'.repeat(300_000), '2026-12-21T00:00:00.000Z')]);
    await t.settle();
    assert.equal(((t.gm.vault.pcs as Record<string, { notes: string }>).brin!.notes).length, 300_000);
    assert.ok(t.cloud.wire.some((w) => w.event === 'intent' && Array.isArray((w.payload as { c?: unknown }).c)), 'in pieces');
    assert.ok(t.cloud.wire.every((w) => JSON.stringify(w.payload).length < CAPS.piece + 1024), 'no message bigger than a piece');
    // A sheet of about 1.2 MB: too big to go live; it goes as a sealed file at the table, and is taken from there.
    t.player.side.send(GM_USER, [sheetWith('m'.repeat(1_200_000), '2026-12-22T00:00:00.000Z')]);
    await t.settle();
    assert.equal(((t.gm.vault.pcs as Record<string, { notes: string }>).brin!.notes).length, 1_200_000);
    assert.ok(t.cloud.calls.includes(`${SAM_USER} putFile`), 'sent as a file');
    assert.equal([...t.cloud.files.keys()].filter((k) => k.includes(`/${SAM_USER}/`)).length, 0, 'and deleted once taken');
    assert.deepEqual(t.guest.owed(), []);
    // The GM's view of it was too big to go live: the player's computer has it from the records.
    assert.equal(fitsLive({ notes: 'm'.repeat(1_200_000) }), false);
    assert.equal(((t.guest.vault().pcs as Record<string, { notes: string }>).brin!.notes).length, 1_200_000);
  } finally {
    t.close();
  }
});
