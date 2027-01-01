/** Which records are a project's: every collection has a place, and what's in one project is in no other, nor the account's. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { owned } from '../table/cloud/own';
import type { VaultFile } from '../table/transport';
import { homeOf, PLACE, projectRecords, type Rec } from './project';

const rec = (id: string, more: object = {}) => ({ [id]: { id, updatedAt: '2026', ...more } });

test('every collection of the vault has a place, and no other does', () => {
  const model = readFileSync(path.resolve(import.meta.dirname, '../../renderer/src/lib/model.ts'), 'utf8');
  const list = /export const COLLECTIONS: Collection\[\] = \[([^\]]+)\]/.exec(model)![1]!;
  assert.deepEqual([...list.matchAll(/'(\w+)'/g)].map((m) => m[1]!).sort(), Object.keys(PLACE).sort());
});

test('a project is its world and everything that says it’s in it, or sits in something that is', () => {
  const vault = {
    worlds: { ...rec('w1'), ...rec('w2'), ...rec('demo', { sample: true }) },
    books: { ...rec('b1', { worldId: 'w1' }), ...rec('b2', { worldId: 'w2' }), ...rec('bj', { worldId: '', characterId: 'kael' }) },
    parts: { ...rec('p1', { bookId: 'b1' }), ...rec('p2', { bookId: 'b2' }) },
    scenes: { ...rec('s1', { bookId: 'b1', partId: 'p1' }), ...rec('s2', { bookId: 'b2' }), ...rec('lost', { bookId: 'nowhere' }), ...rec('sj', { bookId: 'bj' }) },
    revisions: { ...rec('r1', { sceneId: 's1', worldId: '' }), ...rec('r2', { sceneId: 's2', worldId: 'w2' }) },
    research: rec('n1', { worldId: 'w1' }),
    inks: { ...rec('i1', { pageId: 's1' }), ...rec('i2', { pageId: null, researchId: 'n1' }), ...rec('i3', { pageId: 's2' }), ...rec('i4', { scratchFor: 'w1', worldId: 'w1' }) },
    shares: rec('sh1', { worldId: 'w1' }),
    copies: { ...rec('c1', { shareId: 'sh1' }), ...rec('c2', { shareId: 'elsewhere' }) },
    pcs: { ...rec('kael', { mine: true, worldId: null }), ...rec('bram', { worldId: 'w1' }) },
    monsters: { ...rec('m1', { worldId: null }), ...rec('m2', { worldId: 'w1' }) },
    spells: rec('sp', { worldId: 'w1' }),
    days: rec('2026-12-20'),
    gameLog: rec('g1', { worldId: 'w1' }),
    tableLog: { ...rec('t1', { worldId: 'w1', kind: 'say' }), ...rec('t2', { worldId: 'w1', kind: 'ping' }) },
    entries: rec('ed', { worldId: 'demo' }),
    deleted: { 'scenes/x': '2026' },
  } as unknown as VaultFile;
  const keys = (w: string) => [...projectRecords(vault, w).keys()].sort();
  assert.deepEqual(keys('w1'), ['books/b1', 'copies/c1', 'inks/i1', 'inks/i2', 'inks/i4', 'monsters/m2', 'parts/p1', 'pcs/bram', 'research/n1', 'revisions/r1', 'scenes/s1', 'shares/sh1', 'tableLog/t1', 'worlds/w1']);
  assert.deepEqual(keys('w2'), ['books/b2', 'inks/i3', 'parts/p2', 'revisions/r2', 'scenes/s2', 'worlds/w2']);
  assert.deepEqual(keys('demo'), []);
  // One owner a record.
  const mine = [...owned(vault).keys()];
  assert.ok(mine.includes('scenes/sj'));
  assert.ok(![...keys('w1'), ...keys('w2')].some((k) => mine.includes(k)));
  assert.equal(homeOf(vault, 'scenes', { id: 'lost', bookId: 'nowhere' } as Rec), null);
});
