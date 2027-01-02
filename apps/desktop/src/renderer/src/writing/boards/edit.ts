import { newId, type Vault } from '@/lib/model';
import { mergeBoard } from '../../../../shared/sync/merge';
import { bounds, holds } from './geometry';
import type { BoardCard, BoardContent, BoardFrame, BoardLine, Box, CardRef } from './model';

/**
 * Boards, the edits (pure): each takes what's on a board and gives back what
 * it becomes. And its history (Undo, Redo), and pointing a board at copies
 * when its world is copied.
 */

export const CARD = { w: 200, h: 110 };
export const FRAME = { w: 520, h: 340 };
const MIN = { w: 90, h: 48 };

const round = (b: Box): Box => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });

/** A new card with its middle at a point. */
export function newCard(at: { x: number; y: number }, input: Partial<BoardCard> = {}): BoardCard {
  const { w, h } = { ...CARD, ...input };
  return { id: newId(), text: '', color: 0, ...input, ...round({ x: at.x - w / 2, y: at.y - h / 2, w, h }) };
}

/** A new frame: around these boxes (with room for its label), or with its middle at a point. */
export function newFrame(at: { x: number; y: number }, around: Box[] = []): BoardFrame {
  const all = bounds(around);
  const box = all ? { x: all.x - 24, y: all.y - 48, w: all.w + 48, h: all.h + 72 } : { x: at.x - FRAME.w / 2, y: at.y - FRAME.h / 2, ...FRAME };
  return { id: newId(), label: '', color: 0, ...round(box) };
}

/** The ids that move when these do: a frame takes along what's wholly in it. */
export function movingWith(content: BoardContent, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (const frame of content.frames) {
    if (!out.has(frame.id)) continue;
    for (const thing of [...content.cards, ...content.frames]) if (holds(frame, thing)) out.add(thing.id);
  }
  return out;
}

const each = (content: BoardContent, ids: Set<string>, change: <T extends Box>(b: T) => T): BoardContent => ({
  ...content,
  cards: content.cards.map((c) => (ids.has(c.id) ? change(c) : c)),
  frames: content.frames.map((f) => (ids.has(f.id) ? change(f) : f)),
});

export const move = (content: BoardContent, ids: Set<string>, dx: number, dy: number) => each(content, ids, (b) => ({ ...b, ...round({ ...b, x: b.x + dx, y: b.y + dy }) }));

/** Grows them from their bottom right corner, never too small to use. */
export const resize = (content: BoardContent, ids: Set<string>, dw: number, dh: number) =>
  each(content, ids, (b) => ({ ...b, ...round({ ...b, w: Math.max(MIN.w, b.w + dw), h: Math.max(MIN.h, b.h + dh) }) }));

export const changeCard = (content: BoardContent, id: string, changes: Partial<BoardCard>): BoardContent => ({ ...content, cards: content.cards.map((c) => (c.id === id ? { ...c, ...changes } : c)) });
export const changeFrame = (content: BoardContent, id: string, changes: Partial<BoardFrame>): BoardContent => ({ ...content, frames: content.frames.map((f) => (f.id === id ? { ...f, ...changes } : f)) });
export const changeLine = (content: BoardContent, id: string, changes: Partial<BoardLine>): BoardContent => ({ ...content, lines: content.lines.map((l) => (l.id === id ? { ...l, ...changes } : l)) });

/** Without these cards, frames and lines; a card's lines go with it (a frame's cards stay). */
export function erase(content: BoardContent, ids: Set<string>): BoardContent {
  return {
    cards: content.cards.filter((c) => !ids.has(c.id)),
    frames: content.frames.filter((f) => !ids.has(f.id)),
    lines: content.lines.filter((l) => !ids.has(l.id) && !ids.has(l.from) && !ids.has(l.to)),
  };
}

/** Copies of these cards and frames, a little down and to the right, with the lines between them. `ids`: the copies. */
export function duplicate(content: BoardContent, ids: Set<string>, by = 28): { content: BoardContent; ids: string[] } {
  const made = new Map<string, string>();
  const copy = <T extends Box & { id: string }>(b: T): T => {
    const id = newId();
    made.set(b.id, id);
    return { ...b, id, x: b.x + by, y: b.y + by };
  };
  const cards = content.cards.filter((c) => ids.has(c.id)).map(copy);
  const frames = content.frames.filter((f) => ids.has(f.id)).map(copy);
  const lines = content.lines.filter((l) => made.has(l.from) && made.has(l.to)).map((l) => ({ ...l, id: newId(), from: made.get(l.from)!, to: made.get(l.to)! }));
  return { content: { cards: [...content.cards, ...cards], frames: [...content.frames, ...frames], lines: [...content.lines, ...lines] }, ids: [...made.values()] };
}

/** A line from one card to another. Null if it can't be: not two cards of the board, or they're joined that way already. */
export function join(content: BoardContent, from: string, to: string): { content: BoardContent; line: BoardLine } | null {
  const isCard = (id: string) => content.cards.some((c) => c.id === id);
  if (from === to || !isCard(from) || !isCard(to) || content.lines.some((l) => l.from === from && l.to === to)) return null;
  const line: BoardLine = { id: newId(), from, to, label: '', arrow: 'end' };
  return { content: { ...content, lines: [...content.lines, line] }, line };
}

// ── Undo and Redo ───────────────────────────────────────────────────────

export type History = { past: BoardContent[]; future: BoardContent[]; /** The last change's kind: the next of the same kind (typing on one card) joins it. */ key: string | null };
export const noHistory = (): History => ({ past: [], future: [], key: null });
const KEPT = 200;

/** Remembers how the board was before a change. Changes with the same `key`, one after another, are one step. */
export function remember(history: History, before: BoardContent, key: string | null = null): History {
  if (key && key === history.key && history.past.length) return { ...history, future: [] };
  return { past: [...history.past, before].slice(-KEPT), future: [], key };
}

export function undo(history: History, now: BoardContent): { history: History; content: BoardContent } | null {
  const content = history.past.at(-1);
  return content ? { content, history: { past: history.past.slice(0, -1), future: [now, ...history.future], key: null } } : null;
}

export function redo(history: History, now: BoardContent): { history: History; content: BoardContent } | null {
  const [content, ...future] = history.future;
  return content ? { content, history: { past: [...history.past, now], future, key: null } } : null;
}

/**
 * The board changed from elsewhere (`was` → `now`: what sync brought from your other computer): each step back or
 * forward is made again on top of that, so undoing takes back what you did here and nothing anyone else did.
 */
export function rebase(history: History, was: BoardContent, now: BoardContent): History {
  const on = (then: BoardContent) => mergeBoard(was, then, now);
  return { past: history.past.map(on), future: history.future.map(on), key: null };
}

// ── Copying a world ─────────────────────────────────────────────────────

/** The name of what a card stands for, as it is in the vault (deleted or not). */
export function refName(vault: Vault, ref: CardRef): string {
  return (ref.kind === 'scene' ? vault.scenes[ref.id]?.title : vault.entries[ref.id]?.name)?.trim() || 'Untitled';
}

/**
 * What's on a board, its cards pointed at the copies of what they stood for.
 * One whose scene or entry was left behind becomes a card of words: its name
 * (`nameOf`), then the note it had.
 */
export function remapCards(content: BoardContent, ids: Map<string, string>, nameOf: (ref: CardRef) => string): BoardContent {
  return {
    ...content,
    cards: content.cards.map((card) => {
      if (!card.ref) return card;
      const to = ids.get(card.ref.id);
      if (to) return { ...card, ref: { ...card.ref, id: to } };
      return { ...card, ref: null, text: [nameOf(card.ref), card.text].filter(Boolean).join('\n') };
    }),
  };
}
