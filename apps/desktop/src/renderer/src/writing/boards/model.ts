import type { BaseRecord } from '@/lib/model';

/**
 * Boards: a world's freeform plotting boards (Writing, Filmmaking, and
 * Tabletop's GM). A canvas with no edges, holding cards (your own words, or
 * a scene or world-bible entry, which shows its live name), labeled frames
 * to group them, and lines between cards. Positions are the board's own
 * units (a pixel at 100%), from a card's or frame's top left corner.
 */

/** A card's or frame's color: a story color (--story-1…6), or 0 for none. */
export const BOARD_COLORS = [0, 1, 2, 3, 4, 5, 6] as const;
export type BoardColor = (typeof BOARD_COLORS)[number];
export const COLOR_NAMES: Record<BoardColor, string> = { 0: 'Plain', 1: 'Blue', 2: 'Orange', 3: 'Green', 4: 'Violet', 5: 'Teal', 6: 'Pink' };

export type Box = { x: number; y: number; w: number; h: number };

/** What a linked card stands for: a scene (a script's, a session, a note) or a world-bible entry. */
export type CardRef = { kind: 'scene' | 'entry'; id: string };

/** A card. `ref`: it shows that thing's name, and opens it; `text` is then a note under the name. */
export type BoardCard = Box & { id: string; text: string; color: BoardColor; ref?: CardRef | null };

/** A labeled frame behind the cards: moving it moves what's in it. */
export type BoardFrame = Box & { id: string; label: string; color: BoardColor };

export const ARROWS = ['none', 'end', 'both'] as const;
export type BoardArrow = (typeof ARROWS)[number];
export const ARROW_NAMES: Record<BoardArrow, string> = { none: 'No Arrow', end: 'Arrow', both: 'Both Ways' };

/** A line from one card to another, by their ids. */
export type BoardLine = { id: string; from: string; to: string; label: string; arrow: BoardArrow };

/** What's on a board: what Undo and Redo step through. Later cards and frames are drawn above earlier ones. */
export type BoardContent = { cards: BoardCard[]; frames: BoardFrame[]; lines: BoardLine[] };

export type Board = BaseRecord & BoardContent & { worldId: string; name: string; order: number };

export const emptyContent = (): BoardContent => ({ cards: [], frames: [], lines: [] });
export const contentOf = (board: BoardContent): BoardContent => ({ cards: board.cards, frames: board.frames, lines: board.lines });
