import { useLayoutEffect, useState, type RefObject } from 'react';
import { create } from 'zustand';
import { useUi } from '@/stores/ui';
import { usePreferences } from '@/stores/preferences';
import { currentAccount } from '@/tabletop/battlemap/people';
import { usePlayUi } from '../scenes/ui';

/**
 * How Play's window lays out what's open beside the board, at any size: the
 * Scenes sidebar (the GM's) on the left, then the board (or the page in its
 * place: the Library, Music, the Scratchpad, a handout), then the panels
 * open beside it (the GM's side panel, the Sheet, the Chat, the Log, the
 * docked Dice), each in its own column.
 *
 * As the window narrows, the panels first shrink to their minimums (CSS: each
 * column's `min-width`, the board's included), then the Scenes sidebar folds
 * to a rail (its scenes in a flyout), then the panels that still don't fit
 * fold onto a rail at the right edge, the one opened or brought forward
 * longest ago first. The Chat never folds (open, its input is always
 * there), nor does the panel opened or brought forward last: when even those
 * two don't fit, the board gives up some of its least. A click on a panel's
 * icon in that rail (or its header button) brings it back, folding another. Nothing ever overlaps and every control stays in
 * the window.
 *
 * What each person has open (the Sheet, the Chat, the Log, the GM's side
 * panel) is remembered for them, per account, for the next time Play opens
 * (this window's own key in localStorage: the preferences are the main
 * window's to save). The dice's are preferences already (diceOpen, dicePinned).
 */

export type DockPanel = 'side' | 'sheet' | 'chat' | 'log' | 'dice';

/** Each column's width: what it takes when there's room, and the least it narrows to (its classes say the same). */
export const DOCK_WIDTH: Record<DockPanel, { width: number; min: number }> = {
  side: { width: 288, min: 288 },
  sheet: { width: 340, min: 300 },
  chat: { width: 320, min: 240 },
  log: { width: 300, min: 220 },
  dice: { width: 340, min: 340 },
};
/** The Scenes sidebar, open and folded to a rail. */
export const SCENES_WIDTH = 240;
export const SCENES_RAIL = 52;
/** The rail of folded panels at the right edge. */
export const PANEL_RAIL = 48;
/**
 * The least the board keeps (its toolbar wraps to fit, the turn order goes under it), a handout or the
 * Scratchpad in its place, Music (a sidebar of its own beside a page) and the Library (a sidebar, a
 * list and an entry: narrower than that, it scrolls sideways: PlayLibrary).
 */
export const STAGE_MIN = { board: 320, page: 420, music: 600, library: 880 } as const;

/** The order the columns sit in, left to right. */
const ORDER: DockPanel[] = ['side', 'sheet', 'chat', 'log', 'dice'];

type Dock = {
  /** The panels most recently opened or brought forward, newest first: the last to fold. */
  recent: DockPanel[];
  touch: (panel: DockPanel) => void;
  /** The open panels folded onto the rail now (the header's buttons bring them back rather than close them). */
  folded: DockPanel[];
};

export const useDock = create<Dock>((set) => ({
  recent: [],
  folded: [],
  touch: (panel) => set((s) => (s.recent[0] === panel ? s : { recent: [panel, ...s.recent.filter((p) => p !== panel)] })),
}));

export type Arrangement = {
  /** The Scenes sidebar (the GM's): open, or folded to its rail. */
  scenes: 'open' | 'rail' | 'none';
  /** The open panels with a column of their own. */
  shown: Set<DockPanel>;
  /** The open panels folded onto the rail at the right edge, in column order. */
  folded: DockPanel[];
  /** The least the board (or what's in its place) keeps: `stage`, or less when the window's too narrow even for the Chat and the panel brought forward last. */
  stage: number;
};

/**
 * What fits: `width` the row's width (inside its padding), `gap` between its
 * columns (the suite's detached panes), `open` what's open, `stage` the
 * least the board (or the page in its place) keeps.
 */
export function arrange({ width, gap, gm, stage, open, recent }: { width: number; gap: number; gm: boolean; stage: number; open: Partial<Record<DockPanel, boolean>>; recent: DockPanel[] }): Arrangement {
  const opened = ORDER.filter((p) => open[p]);
  // Who folds last: the Chat (its input always there), then the newest opened or brought forward.
  const rank = (p: DockPanel) => (p === 'chat' ? -1 : recent.includes(p) ? recent.indexOf(p) : ORDER.length + ORDER.indexOf(p));
  const keep = [...opened].sort((a, b) => rank(a) - rank(b));
  const need = (shown: DockPanel[], scenes: number) => {
    const rail = shown.length < opened.length ? PANEL_RAIL : 0;
    const columns = shown.length + 1 + (scenes ? 1 : 0) + (rail ? 1 : 0);
    return stage + scenes + rail + shown.reduce((n, p) => n + DOCK_WIDTH[p].min, 0) + gap * (columns - 1);
  };
  let scenes: Arrangement['scenes'] = gm ? 'open' : 'none';
  const scenesWidth = () => (scenes === 'open' ? SCENES_WIDTH : scenes === 'rail' ? SCENES_RAIL : 0);
  if (gm && need(keep, SCENES_WIDTH) > width) scenes = 'rail';
  // The Chat (if it's open) and the panel opened or brought forward last stay, even if the board has to give a little more.
  const least = Math.min(keep.length, open.chat ? 2 : 1);
  while (keep.length > least && need(keep, scenesWidth()) > width) keep.pop();
  const shown = new Set(keep);
  return { scenes, shown, folded: opened.filter((p) => !shown.has(p)), stage: Math.max(0, Math.min(stage, width - (need(keep, scenesWidth()) - stage))) };
}

/** The row's width and the gap between its columns, as they change. */
export function useRowSize(ref: RefObject<HTMLElement | null>): { width: number; gap: number } {
  const [size, setSize] = useState({ width: window.innerWidth, gap: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const css = getComputedStyle(el);
      const width = el.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
      const gap = parseFloat(css.columnGap) || 0;
      setSize((s) => (s.width === width && s.gap === gap ? s : { width, gap }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // A style's gap changes without a resize (Settings → Appearance in the main window).
    const styles = new MutationObserver(measure);
    styles.observe(document.documentElement, { attributes: true, attributeFilter: ['data-style', 'class'] });
    return () => {
      observer.disconnect();
      styles.disconnect();
    };
  }, [ref]);
  return size;
}

const KEY = 'ballad.play.layout';
type Saved = { sheet?: boolean; log?: boolean; events?: boolean; panel?: boolean; recent?: DockPanel[] };

/** A header button's click on an open panel: brings it back if it's folded (true), else it's the button's to close. */
export function bringBack(panel: DockPanel): boolean {
  if (!useDock.getState().folded.includes(panel)) return false;
  useDock.getState().touch(panel);
  return true;
}

/**
 * Play's window: what this account had open comes back, and what they open
 * from now on is remembered (and brought forward: a panel just opened is the
 * last to fold). Returns the unsubscribe.
 */
export function rememberLayout(): () => void {
  const me = currentAccount();
  const all = (): Record<string, Saved> => {
    try {
      return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Saved>) ?? {};
    } catch {
      return {};
    }
  };
  const mine = all()[me];
  if (mine) {
    const { recent, ...open } = mine;
    usePlayUi.setState(Object.fromEntries(Object.entries(open).filter(([, v]) => typeof v === 'boolean')));
    if (Array.isArray(recent)) useDock.setState({ recent: recent.filter((p) => ORDER.includes(p)) });
  }
  const save = () => {
    const ui = usePlayUi.getState();
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...all(), [me]: { sheet: ui.sheet, log: ui.log, events: ui.events, panel: ui.panel, recent: useDock.getState().recent } }));
    } catch {
      // full or unavailable: not remembered
    }
  };
  const stopUi = usePlayUi.subscribe((s, prev) => {
    const opened: [boolean, boolean, DockPanel][] = [
      [s.sheet, prev.sheet, 'sheet'],
      [s.log, prev.log, 'chat'],
      [s.events, prev.events, 'log'],
      [s.panel, prev.panel, 'side'],
    ];
    for (const [now, before, panel] of opened) if (now && !before) useDock.getState().touch(panel);
    if (s.sheet !== prev.sheet || s.log !== prev.log || s.events !== prev.events || s.panel !== prev.panel) save();
  });
  const stopDock = useDock.subscribe((s, prev) => s.recent !== prev.recent && save());
  // The dice, opened or pinned: brought forward too.
  const stopDice = useUi.subscribe((s, prev) => s.dice && !prev.dice && useDock.getState().touch('dice'));
  const stopPin = usePreferences.subscribe((s, prev) => s.dicePinned && !prev.dicePinned && useDock.getState().touch('dice'));
  return () => {
    stopUi();
    stopDock();
    stopDice();
    stopPin();
  };
}
