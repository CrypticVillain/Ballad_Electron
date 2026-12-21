import assert from 'node:assert/strict';
import { test } from 'node:test';
import { popsUp, textMenu, type TextMenuParams } from './contextMenu';

const flags = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const params = (more: Partial<TextMenuParams> = {}): TextMenuParams => ({ isEditable: false, selectionText: '', misspelledWord: '', dictionarySuggestions: [], editFlags: flags, ...more });
const labels = (p: TextMenuParams) => textMenu(p).map((i) => (i.kind === 'separator' ? '—' : i.label));

test('a misspelled word: its suggestions, Add To Dictionary, then editing', () => {
  const menu = textMenu(params({ isEditable: true, misspelledWord: 'lantren', dictionarySuggestions: ['lantern', 'lanterns'] }));
  assert.deepEqual(menu.slice(0, 3), [
    { kind: 'replace', label: 'lantern', word: 'lantern' },
    { kind: 'replace', label: 'lanterns', word: 'lanterns' },
    { kind: 'learn', label: 'Add To Dictionary', word: 'lantren' },
  ]);
  assert.deepEqual(labels(params({ isEditable: true, misspelledWord: 'lantren', dictionarySuggestions: ['lantern'] })), ['lantern', 'Add To Dictionary', '—', 'Cut', 'Copy', 'Paste', '—', 'Select All']);
  // At most six suggestions.
  assert.equal(textMenu(params({ isEditable: true, misspelledWord: 'x', dictionarySuggestions: 'abcdefghij'.split('') })).filter((i) => i.kind === 'replace').length, 6);
});

test('a misspelled word with no suggestions says so, and can still be learned', () => {
  assert.deepEqual(labels(params({ isEditable: true, misspelledWord: 'Ossery' })).slice(0, 2), ['No Suggestions', 'Add To Dictionary']);
});

test('a field without a misspelling: Cut, Copy, Paste, Select All, as the page allows', () => {
  const menu = textMenu(params({ isEditable: true, editFlags: { ...flags, canCut: false, canCopy: false } }));
  assert.deepEqual(
    menu.map((i) => (i.kind === 'separator' ? '—' : `${i.label}${'enabled' in i && !i.enabled ? ' (off)' : ''}`)),
    ['Cut (off)', 'Copy (off)', 'Paste', '—', 'Select All'],
  );
});

test('selected text that isn’t editable: Copy and Select All; nothing selected, no menu', () => {
  assert.deepEqual(labels(params({ selectionText: 'The tide came back' })), ['Copy', '—', 'Select All']);
  assert.deepEqual(textMenu(params({ selectionText: '   ' })), []);
  assert.deepEqual(textMenu(params()), []);
});

test('a test’s run never pops a menu up (it would take the focus); nothing to offer never does', () => {
  const menu = textMenu(params({ isEditable: true }));
  assert.equal(popsUp(menu, false), true);
  assert.equal(popsUp(menu, true), false);
  assert.equal(popsUp([], false), false);
});
