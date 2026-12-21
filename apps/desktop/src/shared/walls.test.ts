import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barriers, inReach, inTheWay, isOpen, playerDoor, playerScene, withLocked, withOpen, withSecret, type TableRecords, type Wall } from './walls';

// A room's east wall, x = 500 from y 0 to 1000; a door on it (y 400–500), and a window (y 700–800). Squares of 100 (5 ft).
const wall: Wall = { id: 'w', points: [{ x: 500, y: 0 }, { x: 500, y: 1000 }] };
const door: Wall = { id: 'd', kind: 'door', points: [{ x: 500, y: 400 }, { x: 500, y: 500 }] };
const window: Wall = { id: 'g', kind: 'window', points: [{ x: 500, y: 700 }, { x: 500, y: 800 }] };
const grid = { size: 100, distance: 5, unit: 'ft' };
const through = (y: number) => [{ x: 450, y }, { x: 550, y }] as const;

test('a door on a wall cuts it where it lies; the wall itself stays whole', () => {
  const walls = [wall, withOpen(door, true), window];
  const sight = barriers(walls, 'sight').map((b) => [b.wall.id, b.line[0].y, b.line[1].y]);
  assert.deepEqual(sight, [['w', 0, 400], ['w', 500, 700], ['w', 800, 1000]], 'open: nothing at the door; the window lets sight through');
  assert.deepEqual(barriers(walls, 'movement').map((b) => b.wall.id), ['w', 'w', 'w', 'g'], 'the window blocks movement');
  assert.deepEqual(barriers([wall, door], 'sight').map((b) => b.wall.id), ['w', 'w', 'd'], 'closed: the door blocks in the wall’s place');
  assert.equal(barriers([wall], 'sight').length, 1, 'a wall drawn before doors: as it was');
});

test('movement: walls, closed doors and windows stop a token; an open door doesn’t', () => {
  assert.equal(inTheWay(...through(200), [wall])?.id, 'w');
  assert.equal(inTheWay(...through(450), [wall, door])?.id, 'd');
  assert.equal(inTheWay(...through(450), [wall, withOpen(door, true)]), null, 'through the open door');
  assert.equal(inTheWay(...through(750), [wall, window])?.id, 'g');
  assert.equal(inTheWay({ x: 450, y: 450 }, { x: 450, y: 950 }, [wall, door]), null, 'this side of the wall');
  // A gap between two walls, with a door in it.
  const gap = [{ id: 'a', points: [{ x: 500, y: 0 }, { x: 500, y: 400 }] }, { id: 'b', points: [{ x: 500, y: 500 }, { x: 500, y: 1000 }] }];
  assert.equal(inTheWay(...through(450), gap), null, 'an empty gap');
  assert.equal(inTheWay(...through(450), [...gap, door])?.id, 'd');
});

test('movement: touching a wall’s end stops a token (no slipping through a corner); setting off from on a wall doesn’t', () => {
  const corner: Wall = { id: 'c', points: [{ x: 500, y: 0 }, { x: 500, y: 500 }, { x: 0, y: 500 }] };
  assert.equal(inTheWay({ x: 450, y: 450 }, { x: 550, y: 550 }, [corner])?.id, 'c', 'diagonally through the corner itself');
  const stub: Wall = { id: 's', points: [{ x: 500, y: 0 }, { x: 500, y: 500 }] };
  assert.equal(inTheWay({ x: 400, y: 600 }, { x: 600, y: 400 }, [stub])?.id, 's', 'over the wall’s free end');
  assert.equal(inTheWay({ x: 450, y: 550 }, { x: 550, y: 550 }, [stub]), null, 'past its end');
  assert.equal(inTheWay({ x: 450, y: 450 }, { x: 500, y: 450 }, [stub])?.id, 's', 'ending on the wall');
  assert.equal(inTheWay({ x: 500, y: 450 }, { x: 450, y: 450 }, [stub]), null, 'stepping off it');
});

test('movement: along a wall, beside it, or on top of it', () => {
  assert.equal(inTheWay({ x: 450, y: 50 }, { x: 450, y: 950 }, [wall]), null, 'alongside');
  assert.equal(inTheWay({ x: 500, y: 1100 }, { x: 500, y: 900 }, [wall])?.id, 'w', 'onto it, end on');
  assert.equal(inTheWay({ x: 500, y: 300 }, { x: 500, y: 200 }, [wall])?.id, 'w', 'sliding along on top of it');
  assert.equal(inTheWay({ x: 500, y: 1100 }, { x: 500, y: 1200 }, [wall]), null, 'beyond its end, on its line');
});

test('a door’s state: opening one unlocks and reveals it; locking or hiding one closes it', () => {
  const locked = withLocked(withOpen(door, true), true);
  assert.equal(isOpen(locked), false);
  assert.equal(isOpen(withOpen(locked, true)), true);
  assert.equal(withOpen(withSecret(door, true), true).secret, undefined);
  assert.equal(isOpen({ ...door, open: true, secret: true }), false, 'a secret door never stands open');
  assert.equal(isOpen({ ...window, open: true }), false, 'nor does a window');
});

test('reach: within 5 ft of a token’s edge, with no wall between', () => {
  const at = (x: number, y: number, size: 'medium' | 'large' = 'medium') => ({ x, y, size });
  assert.ok(inReach(at(450, 450), door, [wall, door], grid), 'beside it');
  assert.ok(inReach(at(350, 450), door, [wall, door], grid), 'a square away');
  assert.ok(!inReach(at(250, 450), door, [wall, door], grid), 'two squares away');
  assert.ok(inReach(at(300, 400, 'large'), door, [wall, door], grid), 'a Large token reaches from its edge');
  assert.ok(inReach(at(550, 450), door, [wall, door], grid), 'from the other side');
  const between: Wall = { id: 'x', points: [{ x: 400, y: 300 }, { x: 400, y: 600 }] };
  assert.ok(!inReach(at(350, 450), door, [wall, door, between], grid), 'a wall between');
  assert.ok(inReach(at(450, 560), door, [wall, door], grid), 'diagonally, past its end');
  assert.ok(inReach(at(350, 450), door, [wall, door], { size: 100, distance: 1.5, unit: 'm' }), 'not in feet: a square');
});

test('a player and a door: one they know of, the table lets them, in reach, not locked', () => {
  const walls = [wall, door];
  const near = [{ x: 450, y: 450, size: 'medium' as const }];
  const ask = (d: Wall | undefined, extra: Partial<Parameters<typeof playerDoor>[1]> = {}) => playerDoor(d, { walls, grid, tokens: near, allowed: true, ...extra });
  assert.equal(ask(door), 'ok');
  assert.equal(ask(withLocked(door, true)), 'locked');
  assert.equal(ask(withSecret(door, true)), 'none', 'a secret door: a wall, as far as they know');
  assert.equal(ask(wall), 'none');
  assert.equal(ask(window), 'none');
  assert.equal(ask(undefined), 'none');
  assert.equal(ask(door, { allowed: false }), 'off');
  assert.equal(ask(door, { tokens: [{ x: 50, y: 450, size: 'medium' }] }), 'far');
  assert.equal(ask(door, { tokens: [] }), 'far', 'no token of theirs on the scene');
});

test('a player’s window changes a scene only as a player may: the turn order, and a door they can open', () => {
  const records = (extra: { live?: string; frozen?: boolean; playersOpenDoors?: boolean; walls?: Wall[] } = {}): TableRecords => ({
    worlds: { c: { id: 'c', tabletop: { live: { sceneId: extra.live ?? 's' }, frozen: extra.frozen ? { at: 'now' } : null, table: { playersOpenDoors: extra.playersOpenDoors } } } },
    playScenes: { s: { id: 's', worldId: 'c', name: 'Crypt', grid, fog: { enabled: false, ops: [] }, walls: extra.walls ?? [wall, door, withLocked({ ...door, id: 'l' }, true)], combat: null, updatedAt: 'a' } },
    tokens: {
      mine: { id: 'mine', sceneId: 's', kind: 'pc', refId: 'pc1', x: 450, y: 450, size: 'medium' },
      given: { id: 'given', sceneId: 's', kind: 'monster', assignees: ['p2'], x: 450, y: 450, size: 'medium' },
    },
    pcs: { pc1: { id: 'pc1', ownerAccountId: 'p1' } },
  });
  const scene = (r: TableRecords) => r.playScenes!.s!;
  const sent = (r: TableRecords, changes: Record<string, unknown>) => ({ ...scene(r), ...changes, updatedAt: 'b' });
  const opened = (walls: unknown) => (walls as Wall[]).filter(isOpen).map((w) => w.id);

  const r = records();
  const both = playerScene(r, 's', sent(r, { walls: [wall, withOpen(door, true), withOpen({ ...door, id: 'l' }, true)], name: 'Mine Now', fog: { enabled: true, ops: [] }, combat: { round: 1, turn: 1, entries: [] } }), 'p1')!;
  assert.deepEqual(opened(both.walls), ['d'], 'the door opens, the locked one doesn’t');
  assert.equal(both.name, 'Crypt', 'nothing else on the scene changes');
  assert.deepEqual(both.fog, { enabled: false, ops: [] });
  assert.deepEqual(both.combat, { round: 1, turn: 1, entries: [] }, 'ending their turn');
  assert.equal(both.updatedAt, 'b');
  const changed = (w: Wall[]) => sent(r, { walls: w });
  assert.deepEqual(opened(playerScene(r, 's', changed([wall, withOpen(door, true)]), 'p2')!.walls), ['d'], 'a token assigned to them');
  assert.deepEqual(opened(playerScene(r, 's', changed([wall, withOpen(door, true)]), 'p3')!.walls), [], 'no token near it');
  assert.deepEqual((playerScene(r, 's', changed([]), 'p1')!.walls as Wall[]).length, 3, 'nor take walls away');
  assert.deepEqual(playerScene(r, 's', changed([wall, { ...door, locked: undefined, secret: true }]), 'p1')!.walls, scene(r).walls, 'nor lock, hide or move one');
  for (const other of [records({ playersOpenDoors: false }), records({ live: 'elsewhere' }), records({ frozen: true }), records({ walls: [wall, withSecret(door, true)] })]) {
    assert.deepEqual(opened(playerScene(other, 's', sent(other, { walls: [wall, withOpen(door, true)] }), 'p1')!.walls), [], 'not when the table says no, on a scene it doesn’t see, frozen, or secret');
  }
  assert.equal(playerScene(r, 'new', { id: 'new', worldId: 'c' }, 'p1'), null, 'a player makes no scene');
  assert.deepEqual(playerScene(r, 's', null, 'p1'), scene(r), 'nor deletes one');
  // Closing it again.
  const open = records({ walls: [wall, withOpen(door, true)] });
  assert.deepEqual(opened(playerScene(open, 's', sent(open, { walls: [wall, door] }), 'p1')!.walls), []);
});
