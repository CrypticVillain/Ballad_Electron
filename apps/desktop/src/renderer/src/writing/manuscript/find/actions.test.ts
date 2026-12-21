import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createScene, createWorld, updateSceneContent } from '@/lib/actions';
import { today } from '@/lib/dates';
import { emptyVault } from '@/lib/model';
import { usePreferences } from '@/stores/preferences';
import { useVault } from '@/stores/vault';
import { useEditorReload } from '@/writing/manuscript/actions';
import { bookScenes, findInScenes, replaceInScenes } from './actions';

const vault = () => useVault.getState().vault;
const run = (text: string, styles: object = {}) => ({ type: 'text', text, styles });
const para = (...content: unknown[]) => ({ id: crypto.randomUUID(), type: 'paragraph', props: {}, content, children: [] });
const q = { text: 'lamp', matchCase: false, wholeWord: true };

beforeEach(() => {
  useVault.setState({ vault: emptyVault() });
  usePreferences.setState({ sections: {}, worldIds: {} });
});

function book() {
  const { scene: first } = createWorld({ name: 'Ossery' });
  const second = createScene(first.bookId, first.partId);
  updateSceneContent(first.id, [para(run('The lamp, the '), run('lamp', { bold: true }), run(' and the oil.'))]);
  updateSceneContent(second.id, [para(run('No light here, only a lamplighter.'))]);
  return { first: first.id, second: second.id, bookId: first.bookId };
}

test('Replace All in a book: every scene’s matches, word counts that follow, today’s words untouched, one Undo', () => {
  const { first, second, bookId } = book();
  const written = vault().days[today()]!.words;
  assert.deepEqual(bookScenes(bookId).map((s) => s.id), [first, second]);
  assert.deepEqual(findInScenes(bookScenes(bookId), q).map((r) => [r.scene.id, r.matches.length]), [[first, 2]]);

  const reloads = useEditorReload.getState().keys[first] ?? 0;
  const done = replaceInScenes([first, second], q, 'oil lamp');
  assert.deepEqual([done.count, done.scenes], [2, 1]);
  const scene = vault().scenes[first]!;
  assert.equal(scene.text, 'The oil lamp, the oil lamp and the oil.');
  assert.equal(scene.words, 9);
  assert.deepEqual((scene.content[0] as { content: unknown[] }).content[1], run('oil lamp', { bold: true }), 'the bold run stays bold');
  assert.equal(vault().days[today()]!.words, written, 'replacing isn’t writing');
  assert.equal(useEditorReload.getState().keys[first], reloads + 1, 'an open editor shows the result');

  assert.equal(done.undo(), 0);
  assert.equal(vault().scenes[first]!.text, 'The lamp, the lamp and the oil.');
  assert.equal(vault().scenes[first]!.words, 7);
  assert.equal(vault().days[today()]!.words, written);
});

test('Undo leaves a scene changed since as it is, and says so', () => {
  const { first, second } = book();
  updateSceneContent(second, [para(run('A lamp.'))]);
  const done = replaceInScenes([first, second], q, 'torch');
  assert.equal(done.scenes, 2);
  updateSceneContent(second, [para(run('A torch, and more words.'))]);
  assert.equal(done.undo(), 1);
  assert.equal(vault().scenes[first]!.text, 'The lamp, the lamp and the oil.');
  assert.equal(vault().scenes[second]!.text, 'A torch, and more words.');
});
