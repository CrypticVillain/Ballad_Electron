import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forPlayer, fromPlayer, playerEffects } from './tableAccess';

const campaign = {
  version: 5,
  randomTables: { t: { id: 't', name: 'Secret Plot Twists' } },
  macros: { a: { id: 'a', accountId: 'sam' }, b: { id: 'b', accountId: 'gm' } },
  tableLog: {
    public: { id: 'public', accountId: 'gm' },
    hidden: { id: 'hidden', accountId: 'gm', to: [] },
    toSam: { id: 'toSam', accountId: 'gm', to: ['sam'] },
    toAli: { id: 'toAli', accountId: 'gm', to: ['ali'] },
    samsSecret: { id: 'samsSecret', accountId: 'sam', to: [] },
  },
  gameLog: {
    gmOnly: { id: 'gmOnly', accountId: 'gm', text: 'Goblin takes 7 damage.', playerText: null, changes: [{}] },
    hurt: { id: 'hurt', accountId: 'gm', text: 'Goblin takes 7 damage (7 → 0 HP).', playerText: 'Goblin is hurt.', changes: [{}] },
    own: { id: 'own', accountId: 'sam', text: 'Brin moves.', changes: [{}] },
  },
};

test('a player sees no random tables, only their own macros, no one else’s secrets in the chat or the log', () => {
  const seen = forPlayer(campaign, 'sam') as typeof campaign;
  assert.deepEqual(seen.randomTables, {});
  assert.deepEqual(Object.keys(seen.macros), ['a']);
  assert.deepEqual(Object.keys(seen.tableLog), ['public', 'toSam', 'samsSecret']);
  assert.deepEqual(Object.keys(seen.gameLog), ['hurt', 'own']);
  assert.deepEqual(seen.gameLog.hurt, { ...campaign.gameLog.hurt, text: 'Goblin is hurt.', changes: [] }, 'the GM’s numbers and what changed stay the GM’s');
  assert.deepEqual(seen.gameLog.own.changes, [{}]);
});

test('a player changes their own macros, never a table, the GM’s macros or a scene’s sound', () => {
  const stored: Record<string, Record<string, Record<string, unknown>>> = {
    macros: { a: { id: 'a', accountId: 'sam' }, b: { id: 'b', accountId: 'gm' } },
    playScenes: { s: { id: 's', combat: null, nowPlaying: { trackId: 'm' }, ambiencePlaying: { rain: 't' } } },
    tableLog: { card: { id: 'card', accountId: 'gm', to: [], card: { kind: 'attack' } } },
  };
  const get = (c: string, id: string) => (stored[c]?.[id] as never) ?? null;
  const out = fromPlayer(
    [
      { collection: 'randomTables', id: 't', record: { id: 't' } },
      { collection: 'macros', id: 'a', record: { id: 'a', accountId: 'sam', name: 'Mine' } },
      { collection: 'macros', id: 'b', record: { id: 'b', accountId: 'sam' } },
      { collection: 'macros', id: 'b', record: null },
      { collection: 'macros', id: 'new', record: { id: 'new', accountId: 'sam' } },
      { collection: 'playScenes', id: 's', record: { id: 's', combat: { round: 2 }, nowPlaying: null, ambiencePlaying: {}, sounds: [{ id: 'x' }] } },
      { collection: 'tableLog', id: 'mine', record: { id: 'mine', accountId: 'sam' } },
      { collection: 'tableLog', id: 'forged', record: { id: 'forged', accountId: 'gm' } },
      { collection: 'tableLog', id: 'tabled', record: { id: 'tabled', accountId: 'sam', card: { kind: 'table' } } },
      { collection: 'tableLog', id: 'card', record: { id: 'card', accountId: 'sam', card: { kind: 'attack', targets: [] } } },
      { collection: 'tokens', id: 'k', record: { id: 'k' } },
    ],
    'sam',
    get,
  );
  assert.deepEqual(
    out.map((c) => `${c.collection}:${c.id}`),
    ['macros:a', 'macros:new', 'playScenes:s', 'tableLog:mine', 'tableLog:card', 'tokens:k'],
  );
  assert.deepEqual(out[2]!.record, { id: 's', combat: { round: 2 }, nowPlaying: { trackId: 'm' }, ambiencePlaying: { rain: 't' } }, 'the turn moves on; the music, ambience and sounds stay the GM’s');
  assert.deepEqual(out[4]!.record, { id: 'card', accountId: 'gm', to: [], card: { kind: 'attack', targets: [] } }, 'still the GM’s, still for the GM');
});

test('timed effects: a player sees none the GM hid, and none of a hidden token’s', () => {
  const tokens = {
    goblin: { id: 'goblin', hidden: false, effects: [{ id: 'sap', name: 'Sap' }, { id: 'curse', name: 'Hex', hidden: true }] },
    lurker: { id: 'lurker', hidden: true, effects: [{ id: 'mark', name: 'Hunter’s Mark' }] },
    plain: { id: 'plain', hidden: false },
  };
  const seen = forPlayer({ tokens }, 'sam') as { tokens: Record<string, { effects?: { id: string }[] }> };
  assert.deepEqual(seen.tokens.goblin!.effects!.map((e) => e.id), ['sap']);
  assert.deepEqual(seen.tokens.lurker!.effects, []);
  assert.equal('effects' in seen.tokens.plain!, false);
});

test('timed effects from a player: theirs on their own tokens; elsewhere only what they caused, and what their roll used up', () => {
  const gms = { id: 'gms', by: 'gm', name: 'Sap' };
  const once = { id: 'once', by: 'gm', name: 'Sundering Blow', once: true };
  const mine = { id: 'mine', by: 'sam', name: 'Vex' };
  const hidden = { id: 'hidden', by: 'gm', name: 'Hex', hidden: true };
  // On the goblin (not theirs): they end their own Vex and use up the Sundering Blow; the GM's Sap they can't end; the hidden Hex they never saw stays.
  assert.deepEqual(playerEffects([gms, once, mine, hidden], [], 'sam', false).map((e) => e.id), ['gms', 'hidden']);
  // They can't change the GM's, or put one on as someone else.
  assert.deepEqual(playerEffects([gms], [{ ...gms, name: 'Nothing' }, { id: 'new', by: 'gm', name: 'Faked' }], 'sam', false), [gms]);
  // Their own effect on the goblin: put on, changed.
  assert.deepEqual(playerEffects([], [mine], 'sam', false), [mine]);
  assert.deepEqual(playerEffects([mine], [{ ...mine, name: 'Vexed' }], 'sam', false)[0]!.name, 'Vexed');
  // On a token they control: anything, but never one the GM hid, and never hiding one.
  const own = playerEffects([gms, hidden], [{ ...gms, name: 'Sapped' }, { id: 'new', by: 'sam', name: 'Bless', hidden: true }], 'sam', true);
  assert.deepEqual(own.map((e) => [e.id, (e as { name?: string }).name, e.hidden]), [['gms', 'Sapped', undefined], ['hidden', 'Hex', true], ['new', 'Bless', undefined]]);
  // A hidden token: nothing they send changes its effects.
  assert.deepEqual(playerEffects([gms], [], 'sam', true, true), [gms]);
});

test('fromPlayer holds a token’s effects to that: by who controls it (its own list, else its sheet’s player)', () => {
  const stored = {
    tokens: {
      goblin: { id: 'goblin', kind: 'monster', effects: [{ id: 'sap', by: 'gm' }] },
      brin: { id: 'brin', kind: 'pc', refId: 'pc1', effects: [{ id: 'sap', by: 'gm' }] },
    },
    pcs: { pc1: { id: 'pc1', ownerAccountId: 'sam' } },
  } as Record<string, Record<string, Record<string, unknown>>>;
  const get = (collection: string, id: string) => (stored[collection]?.[id] ?? null) as never;
  const sent = (id: string) => [{ collection: 'tokens', id, record: { ...stored.tokens![id], effects: [] } }];
  assert.deepEqual((fromPlayer(sent('goblin'), 'sam', get)[0]!.record as { effects: unknown[] }).effects, [{ id: 'sap', by: 'gm' }], 'not theirs: kept');
  assert.deepEqual((fromPlayer(sent('brin'), 'sam', get)[0]!.record as { effects: unknown[] }).effects, [], 'their character’s token: ended');
});
