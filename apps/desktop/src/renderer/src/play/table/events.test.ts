import '@/lib/test-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeEvent, type DescribeContext } from './describe';
import { diff, eventText, merge, redoable, seesEvent, undoable, withoutSound } from './events';
import type { GameEvent } from './model';
import { allAutomations, type TableRules } from './rules';

const DEFAULT_TABLE_RULES: TableRules = { applyRules: true, ...allAutomations(true), applyFromChat: true, playersApply: false, targeting: true, playersSeeHits: true, concentration: true, creatureHpBars: true, secretDeathSaves: false, playerWhispers: true, playersOpenDoors: true, wallsStopTokens: false, takeOverQuiet: true, cogmRemoves: false };

const event = (id: string, extra: Partial<GameEvent> = {}): GameEvent => ({ id, createdAt: id, updatedAt: id, deletedAt: null, worldId: 'w', accountId: 'gm', who: 'GM', text: id, changes: [{ collection: 'tokens', id: 't', before: {}, after: {} }], ...extra });

test('a change records only what changed (all of it when a record comes or goes); repeats fold together', () => {
  const before = { id: 't', x: 1, y: 2, name: 'Goblin', updatedAt: 'a' };
  assert.deepEqual(diff({ collection: 'tokens', id: 't', before, after: { ...before, x: 5, updatedAt: 'b' } }), { collection: 'tokens', id: 't', before: { x: 1 }, after: { x: 5 } });
  assert.deepEqual(diff({ collection: 'tokens', id: 't', before, after: { ...before, fate: 'dead' } }).before, { fate: null }, 'a new field was nothing before');
  assert.deepEqual(diff({ collection: 'tokens', id: 't', before: null, after: before }).after, before);
  const folded = merge([
    { collection: 'tokens', id: 't', before: { x: 1 }, after: { x: 2 } },
    { collection: 'tokens', id: 't', before: { x: 2 }, after: { x: 3 } },
  ]);
  assert.deepEqual(folded, [{ collection: 'tokens', id: 't', before: { x: 1 }, after: { x: 3 } }]);
});

test('Undo takes the last thing done; Redo the first undone at the end, till something new happens', () => {
  const log = [event('1'), event('2'), event('3')];
  assert.equal(undoable(log)?.id, '3');
  assert.equal(redoable(log), undefined);
  const undone = [event('1'), event('2', { undone: true }), event('3', { undone: true })];
  assert.equal(undoable(undone)?.id, '1');
  assert.equal(redoable(undone)?.id, '2');
  assert.equal(redoable([...undone, event('4')]), undefined, 'something new: the undone can’t come back');
});

test('who sees an event, and in which words', () => {
  const gmOnly = event('1', { playerText: null });
  assert.equal(seesEvent(gmOnly, 'p1', false), false);
  assert.equal(seesEvent(gmOnly, 'gm', true), true);
  assert.equal(seesEvent({ ...gmOnly, shown: true }, 'p1', false), true);
  assert.equal(seesEvent(event('2', { to: ['p2'] }), 'p1', false), false, 'a whisper’s');
  const hurt = event('3', { text: 'Goblin takes 7 damage (7 → 0 HP).', playerText: 'Goblin is hurt.' });
  assert.equal(eventText(hurt, false), 'Goblin is hurt.');
  assert.equal(eventText(hurt, true), 'Goblin takes 7 damage (7 → 0 HP).');
});

const ctx = (extra: Partial<DescribeContext> = {}): DescribeContext => ({
  worldId: 'w',
  liveSceneId: 's',
  rules: DEFAULT_TABLE_RULES,
  tokenName: (t) => t.name as string,
  tokenNameById: () => 'Goblin',
  sceneName: () => 'The Road',
  trackName: () => 'Battle',
  ...extra,
});
const goblin = { id: 't', worldId: 'w', sceneId: 's', kind: 'monster', name: 'Goblin', x: 0, y: 0, hp: { current: 7, max: 7, temp: 0 }, conditions: [], hidden: false };

test('the log’s words: a creature’s damage (its numbers only if the table shows health), hidden tokens the GM’s alone', () => {
  const hit = { collection: 'tokens' as const, id: 't', before: goblin, after: { ...goblin, hp: { current: 0, max: 7, temp: 0 } } };
  assert.deepEqual(describeEvent([hit], ctx()), { text: 'Goblin takes 7 damage (7 → 0 HP) and drops to 0.', playerText: 'Goblin takes 7 damage (7 → 0 HP) and drops to 0.' });
  assert.equal(describeEvent([hit], ctx({ rules: { ...DEFAULT_TABLE_RULES, creatureHpBars: false } })).playerText, 'Goblin is hurt.');
  const sneaky = { ...goblin, hidden: true };
  assert.equal(describeEvent([{ collection: 'tokens', id: 't', before: sneaky, after: { ...sneaky, x: 70 } }], ctx()).playerText, null);
  assert.equal(describeEvent([{ collection: 'tokens', id: 't', before: sneaky, after: { ...sneaky, hidden: false } }], ctx()).playerText, 'Goblin appears.');
  assert.equal(describeEvent([{ collection: 'tokens', id: 't', before: goblin, after: { ...goblin, fate: 'dead', conditions: ['Prone'] } }], ctx()).text, 'Goblin is Prone, is dead.');
  assert.equal(describeEvent([{ collection: 'tokens', id: 't', before: goblin, after: { ...goblin, x: 70 } }], ctx({ liveSceneId: 'other' })).playerText, null, 'a scene the table can’t see');
});

test('timed effects in the log: put on, changed, due, ended; a hidden one the GM’s alone', () => {
  const goblin = { id: 't', worldId: 'w', sceneId: 's', kind: 'monster', name: 'Goblin', hidden: false, effects: [] as unknown[] };
  const sap = { id: 'e', name: 'Sap', mods: [], end: 'sourceTurnStart' };
  const hex = { id: 'h', name: 'Hex', mods: [], end: 'concentration', hidden: true };
  const say = (before: unknown[], after: unknown[]) => describeEvent([{ collection: 'tokens', id: 't', before: { ...goblin, effects: before }, after: { ...goblin, effects: after } }], ctx());
  assert.deepEqual(say([], [sap]), { text: 'Goblin gets Sap.', playerText: 'Goblin gets Sap.' });
  assert.deepEqual(say([sap], []), { text: 'Goblin loses Sap.', playerText: 'Goblin loses Sap.' });
  assert.equal(say([sap], [{ ...sap, due: true }]).text, 'Goblin has Sap due to end.');
  assert.equal(say([sap], [{ ...sap, rounds: 3 }]).text, 'Goblin has Sap changed.');
  assert.deepEqual(say([], [hex]), { text: 'Goblin gets Hex.', playerText: null });
});

test('doors in the log: the GM reads all of it; the players a door one of them opened or closed, and nothing of a secret one', () => {
  const door = { id: 'd', kind: 'door' as const, points: [{ x: 0, y: 0 }, { x: 0, y: 70 }] };
  const wall = { id: 'w', points: [{ x: 0, y: 0 }, { x: 0, y: 700 }] };
  const scene = (walls: unknown[]) => ({ id: 's', worldId: 'w', name: 'Crypt', walls });
  const change = (before: unknown[], after: unknown[]) => ({ collection: 'playScenes' as const, id: 's', before: scene(before), after: scene(after) });
  const live = (extra: Partial<DescribeContext> = {}) => ctx({ liveSceneId: 's', ...extra });
  assert.deepEqual(describeEvent([change([wall, door], [wall, { ...door, open: true }])], live({ byPlayer: true })), { text: 'Opens a door.', playerText: 'Opens a door.' });
  assert.deepEqual(describeEvent([change([wall, { ...door, open: true }], [wall, door])], live()), { text: 'Closes a door.', playerText: null }, 'the GM’s: the GM’s alone');
  assert.equal(describeEvent([change([wall, door], [wall, { ...door, secret: true }])], live()).text, 'Makes a door secret.');
  assert.equal(describeEvent([change([wall, { ...door, secret: true }], [wall, { ...door, open: true }])], live()).text, 'Opens a secret door.');
  assert.equal(describeEvent([change([wall, door], [wall, { ...door, locked: true }])], live()).text, 'Locks a door.');
  assert.equal(describeEvent([change([wall, door], [wall, door, { ...door, id: 'e' }])], live()).playerText, null, 'a door drawn: the map changing, the GM’s');
  assert.equal(describeEvent([change([wall, door], [wall, { ...door, open: true }])], ctx({ liveSceneId: 'other', byPlayer: true })).playerText, null, 'a scene the table can’t see');
});

test('the game log leaves out how the table sounds: a layer or a sound alone isn’t recorded; with a scene starting, the layers go with it', () => {
  const scene = { id: 's', worldId: 'w', name: 'Road', fog: 1, ambience: [{ trackId: 'rain', volume: 0.5, start: 'auto' }], ambiencePlaying: {} as Record<string, string>, sounds: [] as unknown[] };
  const layer = { collection: 'playScenes' as const, id: 's', before: scene, after: { ...scene, ambiencePlaying: { rain: 't' }, ambience: [{ trackId: 'rain', volume: 0.9, start: 'auto' }] } };
  assert.deepEqual(withoutSound([layer]), [], 'a layer started, its volume: nothing done in the game');
  const fogAndSound = { ...layer, after: { ...layer.after, fog: 2, sounds: [{ id: 'x' }] } };
  assert.deepEqual(diff(withoutSound([fogAndSound])[0]!), { collection: 'playScenes', id: 's', before: { fog: 1 }, after: { fog: 2 } }, 'only the fog');
  const world = { collection: 'worlds' as const, id: 'w', before: { id: 'w', tabletop: {} }, after: { id: 'w', tabletop: { live: { sceneId: 's' } } } };
  const started = withoutSound([world, { ...layer, after: { ...layer.after, sounds: [{ id: 'x' }] } }]);
  assert.equal(started.length, 2);
  assert.deepEqual(diff(started[1]!).after, { ambiencePlaying: { rain: 't' } }, 'the layers that started with the scene, not its sounds or volumes');
  const created = { collection: 'playScenes' as const, id: 'n', before: null, after: scene };
  assert.deepEqual(withoutSound([created]), [created], 'a new scene is recorded whole');
});
