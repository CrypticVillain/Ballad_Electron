import { create } from 'zustand';
import { flushEditors } from '@/components/editor/open';
import { scenesInOrder, updateSceneContent } from '@/lib/actions';
import { live, type Scene } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { reloadEditor } from '@/writing/manuscript/actions';
import { findInBlocks, replaceInBlocks, type FindQuery, type Match } from './find';

/** Find and Replace: what the bar is set to, and replacing across a book's scenes. */

export type FindScope = 'scene' | 'book';

type FindState = FindQuery & {
  open: boolean;
  /** The Replace row shows. */
  replacing: boolean;
  scope: FindScope;
  replacement: string;
  /** Counts the times Ctrl+F or Ctrl+H was pressed: the bar takes the focus each time. */
  asked: number;
  /** A match picked in the book's list: shown once its scene is open. */
  goTo: { sceneId: string; index: number } | null;
};

export const useFind = create<FindState>(() => ({ text: '', matchCase: false, wholeWord: false, open: false, replacing: false, scope: 'scene', replacement: '', asked: 0, goTo: null }));

/** Opens the bar (Ctrl+F; with `replacing`, Ctrl+H), looking for what's selected in the text, if anything. */
export function openFind(replacing: boolean) {
  const selection = window.getSelection();
  const inText = selection?.anchorNode?.parentElement?.closest('.bn-editor');
  const selected = inText ? (selection?.toString() ?? '') : '';
  const take = selected.trim() && selected.length <= 200 && !selected.includes('\n');
  useFind.setState((s) => ({ open: true, replacing: replacing || (s.open && s.replacing), asked: s.asked + 1, ...(take ? { text: selected } : {}) }));
}

export const closeFind = () => useFind.setState({ open: false, goTo: null });

/** Every scene of a book in reading order, then its notes (Tabletop's). */
export function bookScenes(bookId: string): Scene[] {
  const notes = live(useVault.getState().vault.scenes).filter((s) => s.bookId === bookId && s.kind === 'note');
  const inParts = scenesInOrder(bookId).filter((s) => s.kind !== 'note');
  return [...inParts, ...notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt))];
}

/** The scenes with matches, and each one's. */
export function findInScenes(scenes: Scene[], query: FindQuery): { scene: Scene; matches: Match[] }[] {
  return scenes.map((scene) => ({ scene, matches: findInBlocks(scene.content, query) })).filter((r) => r.matches.length > 0);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const contentOf = (id: string) => useVault.getState().vault.scenes[id]?.content;

/**
 * Remembers these scenes as they are (what open editors hold saved first),
 * before they're changed. Call what it gives back once they are: that gives
 * the Undo, which puts each changed scene back, except one changed again
 * since (it's left as it is, and counted).
 */
export function undoPoint(ids: string[]): () => () => number {
  flushEditors();
  const before = ids.map((id) => ({ id, content: contentOf(id) }));
  return () => {
    const after = new Map(ids.map((id) => [id, contentOf(id)]));
    return () => {
      flushEditors();
      let left = 0;
      for (const was of before) {
        const changed = after.get(was.id);
        if (!was.content || same(was.content, changed)) continue;
        if (!same(contentOf(was.id), changed)) {
          left++;
          continue;
        }
        updateSceneContent(was.id, was.content, false);
        reloadEditor(was.id);
      }
      return left;
    };
  };
}

export type Replaced = {
  count: number;
  scenes: number;
  /** Puts the scenes back as they were (not one changed since): how many were left as they are. */
  undo: () => number;
};

/**
 * Replaces every match in these scenes: what's typed and not yet saved is
 * saved first, the word counts follow the new text (today's count doesn't:
 * replacing isn't writing), and an open editor shows the result.
 */
export function replaceInScenes(ids: string[], query: FindQuery, replacement: string): Replaced {
  const done = undoPoint(ids);
  let count = 0;
  let scenes = 0;
  for (const id of ids) {
    const scene = useVault.getState().vault.scenes[id];
    if (!scene || scene.deletedAt) continue;
    const next = replaceInBlocks(scene.content, query, replacement);
    if (!next.count) continue;
    count += next.count;
    scenes++;
    updateSceneContent(id, next.blocks, false);
    reloadEditor(id);
  }
  return { count, scenes, undo: done() };
}
