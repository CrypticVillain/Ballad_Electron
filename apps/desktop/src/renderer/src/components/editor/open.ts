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
