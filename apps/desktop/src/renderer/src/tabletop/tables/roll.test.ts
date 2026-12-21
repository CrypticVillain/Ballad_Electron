import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RandomTable, TableRow } from './model';
import { diceRange, issuesOf, nextRange, pieces, rollTable, tableIssues, toRanges, toWeights } from './roll';
import { SAMPLE_TABLES } from './samples';

let n = 0;
const table = (name: string, mode: RandomTable['mode'], rows: Omit<TableRow, 'id'>[], die = 'd6'): RandomTable => ({ id: `t${++n}`, createdAt: '', updatedAt: '', deletedAt: null, worldId: 'w', name, mode, die, rows: rows.map((r, i) => ({ id: `${name}-${i}`, ...r })) });
/** A random source that gives these, in turn (each in [0, 1)). */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length]!;
};
/** The value that makes a d`sides` roll `face`. */
const face = (f: number, sides: number) => (f - 1) / sides + 0.0001;

test('a row’s words in pieces: text, tables to roll on, dice', () => {
  assert.deepEqual(pieces('{2d6} wolves and [[ Weather ]].'), [
    { kind: 'dice', expression: '2d6' },
    { kind: 'text', text: ' wolves and ' },
    { kind: 'table', name: 'Weather' },
    { kind: 'text', text: '.' },
  ]);
  assert.deepEqual(diceRange('2d6'), { min: 2, max: 12 });
  assert.deepEqual(diceRange('d20-1'), { min: 0, max: 19 });
  assert.equal(diceRange('a wolf'), null);
});

test('ranges with gaps, overlaps or past the die are said plainly; whole ones are fine', () => {
  const ok = table('Ok', 'range', [{ text: 'a', from: 1, to: 3 }, { text: 'b', from: 4, to: 6 }]);
  assert.deepEqual(tableIssues(ok), []);
  const gappy = table('Gappy', 'range', [{ text: 'a', from: 1, to: 2 }, { text: 'b', from: 5, to: 6 }]);
  assert.deepEqual(tableIssues(gappy), ['Nothing for 3–4.']);
  const overlapping = table('Over', 'range', [{ text: 'a', from: 1, to: 4 }, { text: 'b', from: 3, to: 6 }]);
  assert.deepEqual(tableIssues(overlapping), ['Rows 1 and 2 both cover 3–4.']);
  const past = table('Past', 'range', [{ text: 'a', from: 1, to: 6 }, { text: 'b', from: 7, to: 8 }]);
  assert.deepEqual(tableIssues(past), ['Row 2 (7–8) is outside what d6 rolls (1–6).']);
  const short = table('Short', 'range', [{ text: 'a', from: 2, to: 5 }]);
  assert.deepEqual(tableIssues(short), ['Nothing for 1.', 'Nothing for 6.']);
  assert.match(tableIssues(table('Bad', 'range', [{ text: 'a', from: 1, to: 6 }], 'a wolf'))[0]!, /isn’t dice/);
  assert.match(tableIssues(table('W', 'weight', [{ text: 'a', weight: 0 }, { text: '' , weight: 1 }])).join(' '), /Row 2 is empty.*Row 1 needs a weight/);
  assert.match(tableIssues(table('D', 'weight', [{ text: '{lots} of gold', weight: 1 }]))[0]!, /\{lots\} isn’t dice/);
  assert.deepEqual(tableIssues(table('E', 'weight', [])), ['It has no rows yet.']);
});

test('rolling by range: the die picks the row; its dice are rolled', () => {
  const t = table('Wolves', 'range', [{ text: 'Quiet', from: 1, to: 3 }, { text: '{1d4+1} wolves', from: 4, to: 6 }]);
  const r = rollTable(t, [t], seq(face(5, 6), face(2, 4)));
  assert.ok(!('error' in r));
  assert.deepEqual([r.die, r.total, r.text], ['d6', 5, '3 wolves']);
  assert.deepEqual(r.rolls, [{ label: '1d4+1', expression: '1d4+1', total: 3 }]);
  const quiet = rollTable(t, [t], seq(face(1, 6)));
  assert.ok(!('error' in quiet) && quiet.text === 'Quiet');
});

test('rolling by weight: a row of 3 takes three of the chances', () => {
  const t = table('Weather', 'weight', [{ text: 'clear', weight: 3 }, { text: 'rain', weight: 1 }]);
  const texts = [1, 2, 3, 4].map((f) => rollTable(t, [t], seq(face(f, 4)))).map((r) => ('error' in r ? r.error : r.text));
  assert.deepEqual(texts, ['clear', 'clear', 'clear', 'rain']);
});

test('a table rolls on another by name; a missing one, a loop or a broken one stops it, saying why', () => {
  const weather = table('Weather', 'weight', [{ text: 'fog', weight: 1 }]);
  const road = table('Road', 'weight', [{ text: 'A day of [[weather]].', weight: 1 }]);
  const r = rollTable(road, [road, weather], seq(0));
  assert.ok(!('error' in r));
  assert.equal(r.text, 'A day of fog.');
  assert.deepEqual(r.rolls, [{ label: 'Weather', expression: 'd1', total: 1 }]);

  const lost = table('Lost', 'weight', [{ text: '[[Nowhere]]', weight: 1 }]);
  assert.match((rollTable(lost, [lost], seq(0)) as { error: string }).error, /no table by that name/);

  const a = table('A', 'weight', [{ text: '[[B]]', weight: 1 }]);
  const b = table('B', 'weight', [{ text: 'then [[A]]', weight: 1 }]);
  assert.deepEqual(issuesOf(a, [a, b]), ['It goes round in a loop: “A” → “B” → “A”.']);
  const self = table('Self', 'weight', [{ text: 'again: [[Self]]', weight: 1 }]);
  assert.deepEqual(issuesOf(self, [self]), ['It goes round in a loop: “Self” → “Self”.']);

  const broken = table('Broken', 'range', [{ text: 'x', from: 1, to: 2 }]);
  const uses = table('Uses', 'weight', [{ text: '[[Broken]]', weight: 1 }]);
  assert.deepEqual(issuesOf(uses, [uses, broken]), ['“Broken”: Nothing for 3–6.']);
  const twin = table('Road', 'weight', [{ text: 'x', weight: 1 }]);
  assert.match(issuesOf(road, [road, weather, twin])[0]!, /Another table is called “Road”/);
});

test('switching how rows are picked keeps their odds', () => {
  const rows = [{ id: 'a', text: 'a', weight: 3 }, { id: 'b', text: 'b', weight: 1 }, { id: 'c', text: 'c', weight: 2 }];
  const ranged = toRanges(rows);
  assert.equal(ranged.die, 'd6');
  assert.deepEqual(ranged.rows.map((r) => [r.from, r.to]), [[1, 3], [4, 4], [5, 6]]);
  assert.deepEqual(toWeights(ranged.rows).map((r) => r.weight), [3, 1, 2]);
  assert.deepEqual(nextRange(ranged.rows, 'd8'), { from: 7, to: 7 });
  assert.deepEqual(nextRange(ranged.rows, 'd6'), { from: 6, to: 6 }, 'no further than the die goes');
});

test('the sample tables roll, each on the ones it names', () => {
  const tables = SAMPLE_TABLES.map((s) => table(s.name, s.mode, s.rows, s.die));
  for (const t of tables) {
    assert.deepEqual(issuesOf(t, tables), [], t.name);
    for (let i = 0; i < 20; i++) {
      const r = rollTable(t, tables, Math.random);
      assert.ok(!('error' in r) && r.text && !/[[{]/.test(r.text), `${t.name}: ${JSON.stringify(r)}`);
    }
  }
});
