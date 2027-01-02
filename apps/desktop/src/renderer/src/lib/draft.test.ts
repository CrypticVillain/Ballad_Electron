import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedFields, saveInList } from './draft';

type Thing = { id?: string; name: string; qty?: number; notes?: string };

test('only what was changed in a dialog is saved, a field taken out included', () => {
  const opened: Thing = { name: 'Rope', qty: 1, notes: 'Frayed' };
  assert.deepEqual(changedFields(opened, { ...opened }), {});
  const changes = changedFields(opened, { name: 'Rope', qty: 2, notes: undefined });
  assert.deepEqual(Object.keys(changes).sort(), ['notes', 'qty']);
});

test('a thing in a list that changed meanwhile: its other fields stay as they are now, and no other thing is touched', () => {
  const rope: Thing = { name: 'Rope', qty: 1 };
  const draft = { ...rope, notes: 'Wet' };
  // Something came before it, and the rope's count changed.
  assert.deepEqual(saveInList([{ name: 'Lamp' }, { name: 'Oil' }, { name: 'Rope', qty: 3 }], 0, rope, draft), [{ name: 'Lamp' }, { name: 'Oil' }, { name: 'Rope', qty: 3, notes: 'Wet' }]);
  // Two alike: the one nearest to where it was.
  assert.deepEqual(saveInList([{ ...rope }, { name: 'Oil' }, { ...rope }], 2, rope, draft), [rope, { name: 'Oil' }, draft]);
  // One with an id is known by it, whatever it's called now.
  assert.deepEqual(saveInList([{ id: 'b', name: 'Lucky' }, { id: 'a', name: 'Renamed' }], 0, { id: 'a', name: 'Lucky' }, { id: 'a', name: 'Lucky', notes: 'x' }), [{ id: 'b', name: 'Lucky' }, { id: 'a', name: 'Renamed', notes: 'x' }]);
});

test('a thing taken out meanwhile comes back with what was changed in it; untouched, it stays out', () => {
  const rope: Thing = { name: 'Rope', qty: 1 };
  const list = [{ name: 'Oil' }];
  assert.deepEqual(saveInList(list, 0, rope, { ...rope, qty: 2 }), [{ name: 'Oil' }, { name: 'Rope', qty: 2 }]);
  assert.equal(saveInList(list, 0, rope, { ...rope }), list);
});
