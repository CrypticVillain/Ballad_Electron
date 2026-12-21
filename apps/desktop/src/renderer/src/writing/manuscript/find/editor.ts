/**
 * editor.ts — find.ts's matches in an open editor: where they are in its
 * document, replacing them there (one step of its Undo), marking them in
 * the text (CSS highlights, styles/globals.css: nothing is added to the
 * document) and bringing one into view.
 */
import type { BalladEditor } from '@/components/editor/schema';
import { ATOM, findSpans, type FindQuery } from './find';

/** A match, as positions in the editor's document. */
export type Place = { from: number; to: number };

/** Every match in the editor, in reading order (the order findInBlocks gives for the same document). */
export function findInEditor(editor: BalladEditor, query: FindQuery): Place[] {
  const out: Place[] = [];
  if (!query.text) return out;
  editor.prosemirrorState.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let line = '';
    node.forEach((child) => {
      line += child.isText ? child.text! : child.type.name === 'hardBreak' ? '\n' : ATOM.repeat(child.nodeSize);
    });
    for (const { start, end } of findSpans(line, query)) out.push({ from: pos + 1 + start, to: pos + 1 + end });
    return false;
  });
  return out;
}

/** Replaces the text at `places`, each in the style of its first character: one transaction, so one Undo. */
export function replaceInEditor(editor: BalladEditor, places: Place[], replacement: string) {
  editor.transact((tr) => {
    // Last to first, so the ones before stay where they were found.
    for (const { from, to } of [...places].reverse()) {
      if (replacement) tr.replaceWith(from, to, tr.doc.type.schema.text(replacement, tr.doc.nodeAt(from)?.marks));
      else tr.delete(from, to);
    }
  });
}

const ALL = 'ballad-find';
const CURRENT = 'ballad-find-current';

function rangeOf(editor: BalladEditor, { from, to }: Place): Range | null {
  try {
    const start = editor.prosemirrorView.domAtPos(from, 1);
    const end = editor.prosemirrorView.domAtPos(to, -1);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    // Not drawn (yet).
    return null;
  }
}

/** Marks the matches in the text, the current one stronger. */
export function markMatches(editor: BalladEditor, places: Place[], current: number) {
  const ranges = places.map((p) => rangeOf(editor, p));
  CSS.highlights.set(ALL, new Highlight(...ranges.filter((r, i): r is Range => r !== null && i !== current)));
  const now = ranges[current];
  if (now) CSS.highlights.set(CURRENT, new Highlight(now));
  else CSS.highlights.delete(CURRENT);
}

export function clearMarks() {
  CSS.highlights.delete(ALL);
  CSS.highlights.delete(CURRENT);
}

/** Scrolls the text so the match shows, if it doesn't. */
export function reveal(editor: BalladEditor, place: Place) {
  const range = rangeOf(editor, place);
  const pane = editor.prosemirrorView.dom.closest('[data-writing-pane]');
  if (!range || !pane) return;
  const at = range.getBoundingClientRect();
  const box = pane.getBoundingClientRect();
  if (at.top < box.top + 60 || at.bottom > box.bottom - 40) pane.scrollTop += at.top - box.top - box.height / 3;
}

/** The caret right after the match, in the text (where closing Find leaves you). */
export function caretAfter(editor: BalladEditor, place: Place) {
  editor._tiptapEditor.commands.setTextSelection(place.to);
  editor.focus();
}
