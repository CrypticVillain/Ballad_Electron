import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Wall } from '../../../../../shared/walls';
import { doorLabel, lookAt, onWall, stoppedBy } from './doors';

const wall: Wall = { id: 'w', points: [{ x: 0, y: 0 }, { x: 0, y: 1000 }, { x: 600, y: 1000 }] };
const door: Wall = { id: 'd', kind: 'door', points: [{ x: 0, y: 400 }, { x: 0, y: 500 }] };

test('a door’s end lands on the wall it’s by: its corner if near, else the nearest point', () => {
  assert.deepEqual(onWall({ x: 12, y: 430 }, [wall], 30), { x: 0, y: 430 });
  assert.deepEqual(onWall({ x: 8, y: 990 }, [wall], 30), { x: 0, y: 1000 }, 'the corner');
  assert.equal(onWall({ x: 80, y: 430 }, [wall], 30), null, 'too far from any');
  assert.equal(onWall({ x: 2, y: 430 }, [door], 30), null, 'only plain walls');
});

test('what a door is called, and what stops a token: nothing of a secret door to a player', () => {
  assert.equal(doorLabel(door, false), 'Door, closed');
  assert.equal(doorLabel({ ...door, locked: true }, false), 'Door, closed', 'a player finds out when they try it');
  assert.equal(doorLabel({ ...door, locked: true }, true), 'Door, locked');
  assert.equal(doorLabel({ ...door, secret: true }, true), 'Secret door, closed');
  assert.equal(doorLabel({ ...door, open: true }, false), 'Door, open');
  assert.equal(stoppedBy(door), 'A closed door is in the way');
  assert.equal(stoppedBy({ ...door, secret: true }), 'A wall is in the way');
  assert.equal(stoppedBy({ ...door, kind: 'window' }), 'A window is in the way');
  assert.equal(stoppedBy(wall), 'A wall is in the way');
  assert.deepEqual(lookAt(door).map((p) => p.y), [450, 415, 485]);
});
