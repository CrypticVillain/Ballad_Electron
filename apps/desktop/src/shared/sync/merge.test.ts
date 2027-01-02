/**
 * One record changed on two computers, brought together (docs/writing-sync.md, phase 2): what each kind of record does
 * with changes in different places, and in the same one; and thousands of made-up pairs of changes, of which none that
 * didn't meet may go missing.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canon } from '../canon';
import { mergeBoard, mergeRecord } from './merge';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- made-up records of every kind
type Obj = Record<string, any>;
const at = '2026-12-20T10:00:00.000Z';
const rec = (more: Obj): Obj => ({ id: 'r', createdAt: at, updatedAt: at, deletedAt: null, ...more });
const block = (text: string, id?: string, more: Obj = {}): Obj => ({ ...(id ? { id } : {}), type: 'paragraph', props: {}, content: text ? [{ type: 'text', text, styles: {} }] : [], children: [], ...more });
const textOf = (b: Obj): string => b.content.map((c: Obj) => c.text ?? c.props?.name ?? '').join('');
/** A scene of these paragraphs: each with its id, as the editor saves them, or `ids` ''. */
const scene = (paragraphs: string[], ids: string | ((i: number) => string) = 'p', more: Obj = {}) =>
  rec({ title: 'S', order: 0, partId: 'p1', bookId: 'b1', content: paragraphs.map((p, i) => block(p, typeof ids === 'function' ? ids(i) : ids && `${ids}${i}`)), text: paragraphs.join('\n'), words: 0, links: [], ...more });
const lines = (r: Obj) => r.content.map(textOf);
const both = (c: string, base: Obj, mine: Obj, theirs: Obj) => {
  const a = mergeRecord(c, base, mine, theirs, 'mine');
  const b = mergeRecord(c, base, mine, theirs, 'theirs');
  return [a, b] as const;
};

test('two paragraphs of one scene, changed on two computers: both are there, whichever is newer, ids or none', () => {
  for (const ids of ['p', '']) {
    const base = scene(['One here.', 'Two here.', 'Three here.', ''], ids);
    for (const { record, clashes } of both('scenes', base, scene(['One HERE now.', 'Two here.', 'Three here.', ''], ids), scene(['One here.', 'Two here again.', 'Three here.', ''], ids))) {
      assert.deepEqual(lines(record), ['One HERE now.', 'Two here again.', 'Three here.', '']);
      assert.equal(record.text, 'One HERE now.\nTwo here again.\nThree here.');
      assert.equal(record.words, 8);
      assert.deepEqual(clashes, []);
    }
  }
});

test('both write on at the end: both pieces are there, each whole, the older first', () => {
  const base = scene(['Start.', '']);
  const add = (who: string) => rec({ ...base, content: [base.content[0], block(`${who} 1`, `${who}1`), block(`${who} 2`, `${who}2`), base.content[1]] });
  assert.deepEqual(lines(mergeRecord('scenes', base, add('mine'), add('theirs'), 'theirs').record), ['Start.', 'mine 1', 'mine 2', 'theirs 1', 'theirs 2', '']);
  // The same line added on both is there once; said somewhere else too, it's there as often as it was said.
  const twice = mergeRecord('scenes', base, rec({ ...base, content: [block('Yes.', 'a'), ...base.content, block('Yes.', 'b')] }), rec({ ...base, content: [...base.content, block('Yes.', 'c')] }), 'mine');
  assert.deepEqual(lines(twice.record), ['Yes.', 'Start.', '', 'Yes.']);
});

test('the same paragraph changed on both: the newer’s is there, it’s said, and everything else still comes together', () => {
  const base = scene(['One.', 'Two.', 'Three.']);
  const [mine, theirs] = both('scenes', base, scene(['One.', 'Two, mine.', 'Three, mine.']), scene(['One, theirs.', 'Two, theirs.', 'Three.']));
  assert.deepEqual(lines(mine.record), ['One, theirs.', 'Two, mine.', 'Three, mine.']);
  assert.deepEqual(lines(theirs.record), ['One, theirs.', 'Two, theirs.', 'Three, mine.']);
  assert.deepEqual([mine.clashes, theirs.clashes], [['content'], ['content']]);
  // Changed the same way on both: nothing to choose.
  assert.deepEqual(mergeRecord('scenes', base, scene(['One!', 'Two.', 'Three.']), scene(['One!', 'Two.', 'Three?']), 'mine').clashes, []);
});

test('a paragraph taken out stays out, unless it was changed on the other', () => {
  const base = scene(['One.', 'Two.', 'Three.']);
  const without = rec({ ...base, content: [base.content[0], base.content[2]] });
  for (const { record } of both('scenes', base, without, scene(['One.', 'Two.', 'Three!']))) assert.deepEqual(lines(record), ['One.', 'Three!']);
  for (const { record } of both('scenes', base, without, scene(['One.', 'Two!', 'Three.']))) assert.deepEqual(lines(record), ['One.', 'Two!', 'Three.']);
});

test('a paragraph moved on one and changed on the other is moved and changed, and there once', () => {
  for (const ids of ['p', '']) {
    const base = scene(['Alpha one.', 'Beta two.', 'Gamma three.', 'Delta four.'], ids);
    const moved = rec({ ...base, content: [1, 2, 3, 0].map((i) => base.content[i]) });
    for (const { record } of both('scenes', base, moved, scene(['Alpha one.', 'Beta two!', 'Gamma three.', 'Delta four.'], ids))) assert.deepEqual(lines(record), ['Beta two!', 'Gamma three.', 'Delta four.', 'Alpha one.']);
  }
});

test('a scene whose paragraphs got other ids on each computer isn’t written twice over', () => {
  const base = scene(['One here.', 'Two here.', 'Three here.'], '');
  const { record, clashes } = mergeRecord('scenes', base, scene(['One here.', 'Two here, mine.', 'Three here.'], 'm'), scene(['One here, theirs.', 'Two here.', 'Three here.', 'Four.'], 't'), 'theirs');
  assert.deepEqual(lines(record), ['One here, theirs.', 'Two here, mine.', 'Three here.', 'Four.']);
  assert.deepEqual(clashes, []);
  // (Known by this computer's ids, for the caret; and never one id twice.)
  assert.deepEqual((record.content as Obj[]).map((b: Obj) => b.id), ['m0', 'm1', 'm2', 't3']);
});

test('what’s nested in a list is brought together too, and the entries a scene mentions are read again', () => {
  const list = (top: string, kids: string[]) => block(top, 'top', { type: 'bulletListItem', children: kids.map((k, i) => block(k, `k${i}`)) });
  const mention = (id: string) => ({ type: 'mention', props: { entryId: id, name: id, kind: 'character' } });
  const base = rec({ content: [list('Top', ['a', 'b'])], text: '', words: 0, links: [] });
  const mine = rec({ content: [list('Top, mine', ['a', 'b']), block('', 'm', { content: [mention('Ines')] })], text: '', words: 0, links: ['Ines'] });
  const theirs = rec({ content: [list('Top', ['a', 'b, theirs', 'c'])], text: '', words: 0, links: [] });
  const { record, clashes } = mergeRecord('scenes', base, mine, theirs, 'theirs');
  assert.equal(record.text, 'Top, mine\na\nb, theirs\nc\nInes');
  assert.deepEqual(record.links, ['Ines']);
  assert.deepEqual(clashes, []);
});

test('a board: cards added, moved and written on two computers are all there; a line goes with its card', () => {
  const card = (id: string, more: Obj = {}) => ({ id, text: id, x: 0, y: 0, w: 10, h: 10, color: 0, ...more });
  const base = rec({ name: 'Plot', cards: [card('a'), card('b'), card('c')], frames: [], lines: [] });
  const mine = rec({ name: 'Plot', cards: [card('a', { x: 50 }), card('b'), card('m')], frames: [], lines: [{ id: 'l', from: 'a', to: 'm', label: '', arrow: 'end' }] });
  const theirs = rec({ name: 'Plot Two', cards: [card('a', { text: 'written' }), card('b', { color: 3 }), card('c'), card('t')], frames: [{ id: 'f', label: 'F', x: 0, y: 0, w: 1, h: 1, color: 0 }], lines: [{ id: 'l2', from: 'c', to: 'b', label: '', arrow: 'end' }] });
  for (const { record, clashes } of both('boards', base, mine, theirs)) {
    const cards = Object.fromEntries((record.cards as Obj[]).map((c) => [c.id, c]));
    assert.deepEqual(Object.keys(cards).sort(), ['a', 'b', 'm', 't']);
    assert.deepEqual([cards.a.x, cards.a.text, cards.b.color], [50, 'written', 3]);
    assert.deepEqual((record.lines as Obj[]).map((l) => l.id), ['l']);
    assert.equal((record.frames as Obj[]).length, 1);
    assert.equal(record.name, 'Plot Two');
    assert.deepEqual(clashes, []);
  }
  // Moved on both: it's where one of them put it, never half of each.
  const moved = mergeRecord('boards', base, rec({ ...base, cards: [card('a', { x: 7 })] }), rec({ ...base, cards: [card('a', { y: 9 }), card('b'), card('c')] }), 'theirs');
  assert.deepEqual([(moved.record.cards as Obj[])[0]!.x, (moved.record.cards as Obj[])[0]!.y, moved.clashes], [0, 9, ['cards.x']]);
});

test('a character’s sheet: fields, a spell, an item’s count, a slot spent and a condition all come together; a level goes whole', () => {
  const base = rec({ name: 'Brannic', level: 4, className: 'Fighter', hitDie: 10, hp: { max: 30, current: 30, temp: 0 }, slots: [[4, 0], [2, 0]], conditions: ['Prone'], spells: [{ name: 'Light', level: 0, prepared: true }], inventory: [{ name: 'Rope', qty: 1 }, { name: 'Torch', qty: 5 }], notes: '' });
  const mine = rec({ ...base, hp: { max: 30, current: 12, temp: 0 }, slots: [[4, 1], [2, 0]], conditions: [], inventory: [{ name: 'Rope', qty: 1 }, { name: 'Torch', qty: 4 }], notes: 'Owes Ines.' });
  const theirs = rec({ ...base, level: 5, hp: { max: 38, current: 30, temp: 0 }, slots: [[4, 0], [3, 0]], conditions: ['Prone', 'Poisoned'], spells: [...base.spells, { name: 'Shield', level: 1, prepared: false }], inventory: [{ name: 'Rope', qty: 1 }, { name: 'Torch', qty: 5 }, { name: 'Lamp', qty: 1 }] });
  for (const { record, clashes } of both('pcs', base, mine, theirs)) {
    assert.deepEqual([record.level, record.hp, record.slots, record.conditions, record.notes], [5, { max: 38, current: 12, temp: 0 }, [[4, 1], [3, 0]], ['Poisoned'], 'Owes Ines.']);
    assert.deepEqual([(record.spells as Obj[]).map((s) => s.name), (record.inventory as Obj[]).map((i) => [i.name, i.qty])], [['Light', 'Shield'], [['Rope', 1], ['Torch', 4], ['Lamp', 1]]]);
    assert.deepEqual(clashes, []);
  }
});

test('an entry, a shot, a shoot day, a world’s calendar and eras, a sheet of handwriting', () => {
  const entry = rec({ name: 'Ines', about: 'A lamplighter.', specs: [{ label: 'Age', value: '30' }, { label: 'Eyes', value: 'Gray' }] });
  const e = mergeRecord('entries', entry, { ...entry, about: 'A lamplighter, once.', specs: [{ label: 'Age', value: '31' }, { label: 'Eyes', value: 'Gray' }] }, { ...entry, tagline: 'Of the Causeway', specs: [{ label: 'Age', value: '30' }, { label: 'Eyes', value: 'Green' }, { label: 'Height', value: 'Tall' }] }, 'mine');
  assert.deepEqual([e.record.about, e.record.tagline, (e.record.specs as Obj[]).map((s) => s.value), e.clashes], ['A lamplighter, once.', 'Of the Causeway', ['31', 'Green', 'Tall'], []]);

  const shot = rec({ description: 'Wide.', lens: '35', frame: 'a.png', ink: [] });
  const s = mergeRecord('shots', shot, { ...shot, lens: '50', frame: 'b.png', ink: [{ id: 'i', points: [1, 2] }] }, { ...shot, description: 'Wide, dusk.', frame: 'c.png', ink: [{ id: 'j', points: [3] }] }, 'theirs');
  assert.deepEqual([s.record.lens, s.record.description, s.record.frame, (s.record.ink as Obj[]).map((i) => i.id), s.clashes], ['50', 'Wide, dusk.', 'c.png', ['j'], ['frame']]);

  const day = rec({ sceneIds: ['a', 'b', 'c'], notes: '' });
  const d = mergeRecord('shootDays', day, { ...day, sceneIds: ['c', 'a', 'b'] }, { ...day, sceneIds: ['a', 'c', 'd'] }, 'theirs');
  assert.deepEqual(d.record.sceneIds, ['c', 'd', 'a']);

  const world = rec({ name: 'W', eras: [{ id: 'e1', name: 'Dark', from: 0, to: 9 }], calendar: { months: ['Frost', 'Thaw'], days: 7 } });
  const w = mergeRecord('worlds', world, { ...world, eras: [{ id: 'e1', name: 'The Dark', from: 0, to: 9 }], calendar: { months: ['Frost', 'Melt'], days: 7 } }, { ...world, eras: [...world.eras, { id: 'e2', name: 'Glass', from: 9, to: null }], calendar: { months: ['Frost', 'Thaw', 'Ember'], days: 8 } }, 'mine');
  assert.deepEqual([(w.record.eras as Obj[]).map((x) => x.name), w.record.calendar, w.clashes], [['The Dark', 'Glass'], { months: ['Frost', 'Melt', 'Ember'], days: 8 }, []]);

  const ink = rec({ height: 300, strokes: [{ id: 's', points: [0, 0, 1] }] });
  const i = mergeRecord('inks', ink, { ...ink, height: 500, strokes: [...ink.strokes, { id: 'm', points: [1] }] }, { ...ink, height: 400, strokes: [...ink.strokes, { id: 't', points: [2] }] }, 'theirs');
  assert.deepEqual([(i.record.strokes as Obj[]).length, i.record.height], [3, 500]);
});

test('the Trash: put there while it was written in elsewhere, the later wins; only moved about, it stays; taken out, it’s out', () => {
  const base = scene(['One.']);
  const gone = { ...base, deletedAt: at };
  const written = scene(['One!']);
  assert.equal(mergeRecord('scenes', base, gone, written, 'theirs').record.deletedAt, null);
  const kept = mergeRecord('scenes', base, gone, written, 'mine').record;
  assert.deepEqual([kept.deletedAt, lines(kept)], [at, ['One!']]);
  for (const { record } of both('scenes', base, gone, { ...base, order: 4 })) assert.equal(record.deletedAt, at);
  for (const { record } of both('scenes', gone, base, { ...gone, title: 'T' })) assert.deepEqual([record.deletedAt, record.title], [null, 'T']);
});

test('Undo on a board steps back your own change, not what came from elsewhere since', () => {
  const c = (id: string, x = 0) => ({ id, text: id, x, y: 0, w: 1, h: 1, color: 0 });
  const b = (...cards: Obj[]) => ({ cards, frames: [], lines: [] as Obj[] });
  // Before: a. I added m; then t came. Back a step: m goes, t stays.
  assert.deepEqual(mergeBoard(b(c('a'), c('m')), b(c('a')), b(c('a'), c('m'), c('t'))).cards.map((x) => x.id), ['a', 't']);
});

test('thousands of pairs of changes: nothing that didn’t meet goes missing, and nothing’s there twice', () => {
  let seed = 7;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let n = 0;
  const word = () => `w${++n}x`;
  for (let run = 0; run < 6000; run++) {
    const ids = run % 3 !== 0;
    const start = Array.from({ length: Math.floor(random() * 9) }, (_, i) => block(`${word()} ${word()} ${word()} ${word()}`, ids ? `b${i}` : undefined));
    const base = rec({ content: start, text: '', words: 0, links: [] });
    /** One computer's changes: which of the base's paragraphs it touched, and the words it put in. */
    const change = (who: string) => {
      const touched = new Map<number, string>();
      const added: string[] = [];
      let content = start.map((b, i) => {
        if (random() > 0.25) return b;
        const w = word();
        touched.set(i, w);
        return block(`${textOf(b)} ${w}`, b.id);
      });
      const out = new Set<number>();
      // (Never the first: every paragraph taken out for others is the scene rewritten, and a clash.)
      if (ids) content = content.filter((_, i) => !i || touched.has(i) || random() > 0.1 || !out.add(i));
      for (let k = 0; k < Math.floor(random() * 3); k++) {
        const w = `${word()} ${word()}`;
        added.push(w);
        content.splice(Math.floor(random() * (content.length + 1)), 0, block(w, ids ? `${who}${k}` : undefined));
      }
      return { touched, added, out, record: rec({ ...base, content }) };
    };
    const [m, t] = [change('m'), change('t')];
    const newer = random() < 0.5 ? 'mine' : 'theirs';
    const { record, clashes } = mergeRecord('scenes', base, m.record, t.record, newer);
    const says = lines(record).join('\n');
    const note = `run ${run}`;
    for (const w of [...m.added, ...t.added]) assert.equal(says.split(w).length, 2, `${note}: ${w} once`);
    if (ids) {
      const [win, lose] = newer === 'mine' ? [m, t] : [t, m];
      for (const [i, w] of win.touched) assert.ok(says.includes(w), `${note}: the newer's ${i}`);
      for (const [i, w] of lose.touched) assert.equal(says.includes(w), !win.touched.has(i), `${note}: the older's ${i}`);
      assert.equal(clashes.length > 0, [...win.touched.keys()].some((i) => lose.touched.has(i)), note);
      start.forEach((b, i) => assert.equal(says.split(textOf(b)).length - 1, (m.out.has(i) && !t.touched.has(i)) || (t.out.has(i) && !m.touched.has(i)) ? 0 : 1, `${note}: paragraph ${i}`));
    } else if (!clashes.length) for (const w of [...m.touched.values(), ...t.touched.values()]) assert.ok(says.includes(w), `${note}: ${w}`);
    // Nothing changed on one side: the other's, as it is.
    assert.equal(canon(mergeRecord('scenes', base, base, t.record, newer).record), canon(t.record));
    const known = record.content as Obj[];
    if (ids) assert.equal(new Set(known.map((b) => b.id)).size, known.length);
  }
});

test('a long chapter, rewritten on both without ids, is brought together in well under a second', () => {
  const base = scene(Array.from({ length: 1500 }, (_, i) => `Paragraph ${i} says ${i * 7} things about the lamp.`), '');
  const edit = (k: number) => rec({ ...base, content: base.content.map((b: Obj, i: number) => (i % 50 === k ? block(`${textOf(b)} Changed ${k}.`) : b)) });
  const started = performance.now();
  const { record, clashes } = mergeRecord('scenes', base, edit(3), edit(4), 'mine');
  assert.ok(performance.now() - started < 1000);
  assert.deepEqual([clashes, lines(record).filter((l: string) => l.includes('Changed')).length], [[], 60]);
});
