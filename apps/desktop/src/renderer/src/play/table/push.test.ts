import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Wall } from '../../../../shared/walls';
import { pushPath } from './push';

/** Squares 70 px, 5 ft; a token's middle at a square's middle. */
const grid = { kind: 'square', size: 70, distance: 5, diagonals: 'fives' };
const at = (c: number, r: number) => ({ x: (c + 0.5) * 70, y: (r + 0.5) * 70 });
const token = (id: string, c: number, r: number, size = 'medium') => ({ id, ...at(c, r), size });
const square = (p: { x: number; y: number }) => [Math.floor(p.x / 70), Math.floor(p.y / 70)];
const wall = (a: [number, number], b: [number, number], more: Partial<Wall> = {}): Wall => ({ id: `w${a}${b}`, points: [{ x: a[0] * 70, y: a[1] * 70 }, { x: b[0] * 70, y: b[1] * 70 }], ...more }) as Wall;

test('straight away, a square at a time, as far as the push goes', () => {
  const goblin = token('g', 5, 5);
  const east = pushPath(goblin, at(4, 5), 10, grid, [], []);
  assert.deepEqual(square(east), [7, 5]);
  assert.equal(east.moved, 10);
  assert.equal(east.stopped, null);
  assert.deepEqual(square(pushPath(goblin, at(5, 8), 15, grid, [], [])), [5, 2], 'north, 15 ft: three squares');
  // A diagonal: each step a square (5e's rule) …
  assert.deepEqual(square(pushPath(goblin, at(4, 4), 10, grid, [], [])), [7, 7]);
  // … or 5, then 10 (the alternating rule): 10 ft is one diagonal step and no more.
  assert.deepEqual(square(pushPath(goblin, at(4, 4), 10, { ...grid, diagonals: 'alternating' }, [], [])), [6, 6]);
  // Nearly east (a shallow angle): east.
  assert.deepEqual(square(pushPath(goblin, { x: at(2, 5).x, y: at(2, 5).y + 20 }, 10, grid, [], [])), [7, 5]);
  // Nothing to push away from: no move.
  assert.equal(pushPath(goblin, at(5, 5), 10, grid, [], []).moved, 0);
});

test('a wall, a closed door or a window stops it before; an open door doesn’t', () => {
  const goblin = token('g', 5, 5);
  // A wall along x = 7: one square (to 6,5), then stopped.
  const stone = wall([7, 0], [7, 10]);
  const pushed = pushPath(goblin, at(4, 5), 15, grid, [stone], []);
  assert.deepEqual(square(pushed), [6, 5]);
  assert.equal(pushed.moved, 5);
  assert.equal(pushed.stopped, 'wall');
  assert.equal(pushed.wall, stone);
  // Right against the wall: it doesn't move at all.
  assert.equal(pushPath(token('g', 6, 5), at(5, 5), 10, grid, [stone], []).moved, 0);
  // A closed door and a window block; an open door doesn't.
  assert.equal(pushPath(goblin, at(4, 5), 10, grid, [wall([6, 5], [6, 6], { kind: 'door' })], []).stopped, 'wall');
  assert.equal(pushPath(goblin, at(4, 5), 10, grid, [wall([6, 5], [6, 6], { kind: 'window' })], []).stopped, 'wall');
  assert.deepEqual(square(pushPath(goblin, at(4, 5), 10, grid, [wall([6, 5], [6, 6], { kind: 'door', open: true })], [])), [7, 5]);
});

test('never through another token: it stops before one in the way; a large one is two squares wide', () => {
  const goblin = token('g', 5, 5);
  const ogre = token('o', 7, 5);
  const pushed = pushPath(goblin, at(4, 5), 15, grid, [], [goblin, ogre]);
  assert.deepEqual(square(pushed), [6, 5]);
  assert.equal(pushed.stopped, 'token');
  // A Large creature's middle is on a corner; it covers 8,4 to 9,5.
  const big = { id: 'b', x: 9 * 70, y: 5 * 70, size: 'large' };
  assert.deepEqual(square(pushPath(goblin, at(4, 5), 20, grid, [], [big])), [7, 5]);
  // A token beside the way isn't in it.
  assert.deepEqual(square(pushPath(goblin, at(4, 5), 10, grid, [], [token('x', 6, 6)])), [7, 5]);
});

test('on hexes: the true line, a hex’s width a step', () => {
  const hex = { kind: 'hexRows', size: 70, distance: 5, diagonals: 'fives' };
  const r = pushPath({ id: 'g', x: 0, y: 0, size: 'medium' }, { x: -10, y: -10 }, 10, hex, [], []);
  assert.equal(r.moved, 10);
  assert.ok(Math.abs(Math.hypot(r.x, r.y) - 140) < 1e-6);
});
