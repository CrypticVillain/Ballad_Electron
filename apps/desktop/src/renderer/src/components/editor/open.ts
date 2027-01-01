import { create } from 'zustand';
import type { BalladEditor } from './schema';

/**
 * open.ts — the manuscript editors on the screen, by scene (two when writing
 * side by side), for what works on them from outside: Find and Replace, and
 * anything about to read or change scenes, which first has them save what
 * was just typed (flushEditors).
 */
export type OpenEditor = {
  sceneId: string;
  editor: BalladEditor;
  /** Saves now what's waiting for a pause in typing. `typed` false: the words changed weren't written today (a replacement). */
  flush: (typed?: boolean) => void;
  /** Somebody's typing in it, or was a moment ago: what came from elsewhere for this scene waits. */
  typing: () => boolean;
  /** Shows this text in place of what it has (the scene changed elsewhere): not an edit of yours, so nothing's saved and Undo doesn't step through it. */
  reload: (content: unknown[]) => void;
};

type OpenEditors = {
  editors: Record<string, OpenEditor>;
  /** The scene whose text had the focus last. */
  active: string | null;
};

export const useOpenEditors = create<OpenEditors>(() => ({ editors: {}, active: null }));

export const setActiveEditor = (sceneId: string) => {
  if (useOpenEditors.getState().active !== sceneId) useOpenEditors.setState({ active: sceneId });
};

/** An editor on the screen; gives back how to take it off. */
export function registerEditor(open: OpenEditor): () => void {
  useOpenEditors.setState((s) => ({ editors: { ...s.editors, [open.sceneId]: open } }));
  return () =>
    useOpenEditors.setState((s) => {
      if (s.editors[open.sceneId] !== open) return s;
      const { [open.sceneId]: _gone, ...editors } = s.editors;
      return { editors };
    });
}

/** Every open editor saves what it's holding. */
export const flushEditors = () => Object.values(useOpenEditors.getState().editors).forEach((e) => e.flush());
