import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forPlayer, fromPlayer } from './tableAccess';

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
