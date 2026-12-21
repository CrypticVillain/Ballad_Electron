import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRows } from './import';

test('a numbered list makes a range table on the die it adds up to', () => {
  const p = parseRows('1-2 Wolves, hungry\n3. A peddler\n4) Rain\n5–6: Nothing at all\n');
  assert.equal(p.mode, 'range');
  assert.equal(p.die, 'd6');
  assert.deepEqual(p.rows, [
    { text: 'Wolves, hungry', from: 1, to: 2 },
    { text: 'A peddler', from: 3, to: 3 },
    { text: 'Rain', from: 4, to: 4 },
    { text: 'Nothing at all', from: 5, to: 6 },
  ]);
  assert.equal(parseRows('2-6 Quiet\n7 Wolves\n8-12 Rain').die, '2d6');
  const d100 = parseRows('01-50 Common\n51–95 Rare\n96-00 Unheard of');
  assert.deepEqual([d100.die, d100.rows.at(-1)], ['d100', { text: 'Unheard of', from: 96, to: 100 }]);
});

test('CSV and Markdown, with a header naming the die; quoted cells keep their commas and line breaks', () => {
  const csv = parseRows('d4,Rumor\n1,"The mill, they say, is haunted"\n2,"A ""quiet"" stranger"\n3-4,"Two lines,\nin one"');
  assert.equal(csv.mode, 'range');
  assert.equal(csv.die, 'd4');
  assert.deepEqual(csv.rows.map((r) => r.text), ['The mill, they say, is haunted', 'A "quiet" stranger', 'Two lines,\nin one']);
  const md = parseRows('| d8 | Weather |\n|---|---|\n| 1-4 | Clear |\n| 5-8 | Rain |');
  assert.deepEqual([md.die, md.rows.map((r) => r.text)], ['d8', ['Clear', 'Rain']]);
  const tsv = parseRows('1\tFog\n2\tSun');
  assert.deepEqual(tsv.rows.map((r) => r.text), ['Fog', 'Sun']);
});

test('weights: "3x", a Weight column, numbers that don’t fit together; plain words are each as likely', () => {
  assert.deepEqual(parseRows('3x Clear\nx2 Rain\nFog').rows, [
    { text: 'Clear', weight: 3 },
    { text: 'Rain', weight: 2 },
    { text: 'Fog', weight: 1 },
  ]);
  assert.deepEqual(parseRows('Result,Weight\nClear,5\n"Rain, light",2').rows, [
    { text: 'Clear', weight: 5 },
    { text: 'Rain, light', weight: 2 },
  ]);
  assert.deepEqual(parseRows('5, Clear\n2, Rain').rows, [
    { text: 'Clear', weight: 5 },
    { text: 'Rain', weight: 2 },
  ]);
  assert.deepEqual(parseRows('2 bears\n12 bats').rows, [
    { text: '2 bears', weight: 1 },
    { text: '12 bats', weight: 1 },
  ], 'a number that’s the words’ own');
  assert.deepEqual(parseRows('\n\n').rows, []);
});
