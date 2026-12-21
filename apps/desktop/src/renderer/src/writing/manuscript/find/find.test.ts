import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocksLinks, blocksToText, wordCount } from '@/lib/text';
import { ATOM, findInBlocks, findSpans, replaceInBlocks, type FindQuery } from './find';

const q = (text: string, more: Partial<FindQuery> = {}): FindQuery => ({ text, matchCase: false, wholeWord: false, ...more });
const run = (text: string, styles: object = {}) => ({ type: 'text', text, styles });
const corin = { type: 'mention', props: { entryId: 'e1', name: 'Corin Hale', kind: 'character' } };
const para = (...content: unknown[]) => ({ id: 'b', type: 'paragraph', props: {}, content, children: [] as unknown[] });
const contentOf = (blocks: unknown[], i = 0) => (blocks[i] as { content: unknown[] }).content;

test('finds words: case, whole words, and characters a pattern would read as its own', () => {
  assert.deepEqual(findSpans('Lamp, lamplight, LAMP', q('lamp')).map((s) => s.start), [0, 6, 17]);
  assert.deepEqual(findSpans('Lamp, lamplight, LAMP', q('lamp', { matchCase: true })).map((s) => s.start), [6]);
  assert.deepEqual(findSpans('Lamp, lamplight, LAMP', q('lamp', { wholeWord: true })).map((s) => s.start), [0, 17]);
  assert.equal(findSpans('Corin’s and Corin.', q('Corin', { wholeWord: true })).length, 2, 'a possessive is the word');
  assert.equal(findSpans('élan', q('lan', { wholeWord: true })).length, 0, 'accented letters are letters');
  assert.equal(findSpans('What? (a.b) [c] $1 /x\\', q('(a.b) [c] $1 /x\\')).length, 1);
  assert.equal(findSpans('axb', q('a.b')).length, 0);
  assert.equal(findSpans('“Wait—” she said', q('—” ', { wholeWord: true })).length, 1);
  assert.deepEqual(findSpans('aaaa', q('aa')), [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  assert.deepEqual(findSpans('anything', q('')), []);
});

test('replaces across styled runs: the replacement takes the first one’s style, the rest keep theirs', () => {
  const doc = [para(run('The la'), run('mp la', { bold: true }), run('mp burned', { italic: true }))];
  const { blocks, count } = replaceInBlocks(doc, q('lamp'), 'lantern');
  assert.equal(count, 2);
  assert.deepEqual(contentOf(blocks), [run('The lantern'), run(' lantern', { bold: true }), run(' burned', { italic: true })]);
  assert.equal(blocksToText(blocks), 'The lantern lantern burned');
  // A run that's all match goes; one matched from end to end over three runs too.
  assert.deepEqual(contentOf(replaceInBlocks([para(run('a'), run('b', { bold: true }), run('c'))], q('abc'), 'x').blocks), [run('x')]);
  // Several in one run, and an empty replacement.
  assert.deepEqual(contentOf(replaceInBlocks([para(run('very very old'))], q('very '), '').blocks), [run('old')]);
  assert.deepEqual(contentOf(replaceInBlocks([para(run('gone'))], q('gone'), '').blocks), []);
  // The original isn't changed.
  assert.equal((doc[0]!.content[0] as { text: string }).text, 'The la');
});

test('the replacement is taken as typed ($& isn’t a pattern), and isn’t searched again', () => {
  const { blocks, count } = replaceInBlocks([para(run('tide and tide'))], q('tide'), 'tide $& $1');
  assert.equal(count, 2);
  assert.equal(blocksToText(blocks), 'tide $& $1 and tide $& $1');
});

test('mentions are never touched, matched or run across', () => {
  const doc = [para(run('Corin met '), corin, run(' by the gate'))];
  const { blocks, count } = replaceInBlocks(doc, q('Corin'), 'Tomas');
  assert.equal(count, 1);
  assert.deepEqual(contentOf(blocks), [run('Tomas met '), corin, run(' by the gate')]);
  assert.deepEqual(blocksLinks(blocks), ['e1']);
  assert.equal(replaceInBlocks(doc, q('met  by'), 'x').count, 0);
  assert.equal(findInBlocks(doc, q(ATOM)).length, 0);
  // Text after a mention is where it should be.
  assert.deepEqual(contentOf(replaceInBlocks(doc, q('gate'), 'door').blocks).at(-1), run(' by the door'));
});

test('links keep their address; a match can run into one', () => {
  const link = (text: string) => ({ type: 'link', href: 'https://example.com', content: [run(text)] });
  const doc = [para(run('See the glass'), link('works map'), run(' first'))];
  assert.deepEqual(contentOf(replaceInBlocks(doc, q('map'), 'plan').blocks)[1], link('works plan'));
  assert.deepEqual(contentOf(replaceInBlocks(doc, q('glassworks'), 'forge').blocks), [run('See the forge'), link(' map'), run(' first')]);
});

test('handwriting, nested blocks and tables; untouched blocks are the same objects', () => {
  const ink = { id: 'i', type: 'handwriting', props: { inkId: 'ink1' }, children: [] };
  const plain = para(run('Nothing here'));
  const list = { ...para(run('one lamp')), type: 'bulletListItem', children: [para(run('another lamp'))] };
  const table = { id: 't', type: 'table', content: { type: 'tableContent', columnWidths: [null], rows: [{ cells: [{ type: 'tableCell', props: {}, content: [run('lamp')] }, [run('a lamp')]] }] }, children: [] };
  const { blocks, count } = replaceInBlocks([ink, plain, list, table], q('lamp'), 'light');
  assert.equal(count, 4);
  assert.equal(blocks[0], ink);
  assert.equal(blocks[1], plain);
  assert.equal(blocksToText([blocks[2]]), 'one light\nanother light');
  const rows = (blocks[3] as { content: { rows: { cells: [{ content: { text: string }[] }, { text: string }[]] }[] } }).content.rows;
  assert.equal(rows[0]!.cells[0].content[0]!.text, 'light');
  assert.equal(rows[0]!.cells[1][0]!.text, 'a light');
  assert.equal(findInBlocks([ink, plain, list, table], q('lamp')).length, 4, 'found as many as are replaced');
});

test('word counts after replacing are those of the new text', () => {
  const doc = [para(run('The lamp by the '), run('lamp', { bold: true }), run(' post'))];
  assert.equal(wordCount(blocksToText(replaceInBlocks(doc, q('lamp'), 'oil lamp').blocks)), wordCount(blocksToText(doc)) + 2);
});

test('the list shows each match with what’s around it, mentions by name', () => {
  const doc = [para(run('At dusk '), corin, run(' lit the lamp, and the harbor went quiet.'))];
  assert.deepEqual(findInBlocks(doc, q('LAMP'), 12), [{ before: '…k Corin Hale lit the ', text: 'lamp', after: ', and the ha…' }]);
  assert.deepEqual(findInBlocks([para(run('lamp'))], q('lamp')), [{ before: '', text: 'lamp', after: '' }]);
});
