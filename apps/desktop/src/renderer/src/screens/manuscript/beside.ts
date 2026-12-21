import { flushEditors } from '@/components/editor/open';
import { usePreferences, type SidePaneShows } from '@/stores/preferences';

/**
 * beside.ts — the manuscript's second pane (side by side), opened, closed
 * and pointed at something. Remembered on this computer (preferences): open
 * or not, how wide, and what it shows while writing in each book. What an
 * open editor holds is saved first each time: one may be about to go.
 */

export function toggleSidePane() {
  flushEditors();
  usePreferences.getState().setPreference('sidePane', !usePreferences.getState().sidePane);
}

/** What the second pane shows while writing in this book (null: it asks). */
export function showBeside(bookId: string, shows: SidePaneShows | null) {
  flushEditors();
  const { sidePanes, setPreference } = usePreferences.getState();
  const { [bookId]: _was, ...rest } = sidePanes;
  setPreference('sidePanes', shows ? { ...rest, [bookId]: shows } : rest);
}
