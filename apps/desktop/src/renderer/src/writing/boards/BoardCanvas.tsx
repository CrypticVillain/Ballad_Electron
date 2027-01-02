import { useNavigate } from '@tanstack/react-router';
import { FrameIcon, LinkIcon, MinusIcon, PlusIcon, Redo2Icon, ScanIcon, StickyNoteIcon, Undo2Icon } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Hint } from '@/components/shared/Hint';
import { TopBar } from '@/components/shared/TopBar';
import { Button } from '@/components/ui/button';
import type { World } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { updateBoard } from './actions';
import { BoardPanel } from './BoardPanel';
import { CardView, FrameView, LineView } from './BoardThings';
import { CARD, changeCard, changeFrame, duplicate, erase, join, move, movingWith, newCard, newFrame, noHistory, rebase, redo, remember, resize, undo, type History } from './edit';
import { boxBetween, connect, fitView, holds, lineShifts, toBoard, touches, zoomAt, type Point, type View } from './geometry';
import { contentOf, type Board, type BoardContent, type CardRef } from './model';
import { PickThing } from './PickThing';
import { useThings } from './things';

/**
 * A board's canvas: pan (drag the board, or the middle button anywhere), zoom
 * (scroll, + and −), and everything on it. Cards and frames are picked with
 * a click (Shift for more, or Shift + drag for a box), dragged, resized by
 * their corner, and joined by dragging a card's dot onto another (or onto
 * the empty board, for a new card). All of it works from the keyboard too
 * (onKey), and every change is a step to undo.
 */

/** Where each board was left, for this session. */
const lastViews = new Map<string, View>();

type Drag =
  | { kind: 'pan'; start: Point; view: View }
  | { kind: 'box'; from: Point; keep: ReadonlySet<string> }
  | { kind: 'move'; start: Point; ids: Set<string>; clicked: string; moved: boolean }
  | { kind: 'resize'; start: Point; ids: Set<string> }
  | { kind: 'line'; from: string };

const PILL = 'rounded-full font-mono text-xs tracking-[0.08em] uppercase';
const NONE: ReadonlySet<string> = new Set();
const ARROW_KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function BoardCanvas({ board, world }: { board: Board; world: World }) {
  const navigate = useNavigate();
  const things = useThings();
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(() => lastViews.get(board.id) ?? { x: 48, y: 48, k: 1 });
  const [selected, setSelected] = useState<ReadonlySet<string>>(NONE);
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [history, setHistory] = useState<History>(noHistory);
  const drag = useRef<Drag | null>(null);
  /** What a drag would make of the board, shown until it's let go. */
  const [live, setLive] = useState<BoardContent | null>(null);
  const [boxing, setBoxing] = useState<{ a: Point; b: Point } | null>(null);
  const [drawing, setDrawing] = useState<{ from: string; to: Point } | null>(null);

  const content = live ?? contentOf(board);
  /** Everything on it now, read from the vault: two changes in one moment build on each other. */
  const current = () => contentOf(useVault.getState().vault.boards[board.id] ?? board);
  /** The board as this canvas last had it. Anything else there came from elsewhere, and the history goes on from that. */
  const seen = useRef(contentOf(board));
  useEffect(() => {
    const [was, now] = [seen.current, contentOf(board)];
    if (was.cards === now.cards && was.frames === now.frames && was.lines === now.lines) return;
    seen.current = now;
    setHistory((h) => (h.past.length || h.future.length ? rebase(h, was, now) : h));
  }, [board]);
  const commit = (next: BoardContent, key?: string) => {
    const before = current();
    setHistory((h) => remember(h, before, key));
    seen.current = next;
    updateBoard(board.id, next);
  };

  useEffect(() => {
    lastViews.set(board.id, view);
  }, [board.id, view]);
  const fit = () => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) setView(fitView([...current().cards, ...current().frames], rect));
  };
  // The whole board to start, unless you've been on it already this session.
  useLayoutEffect(() => {
    if (!lastViews.has(board.id)) fit();
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A place in the window, from the canvas's corner. */
  const local = (e: { clientX: number; clientY: number }): Point => {
    const rect = box.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const middle = (): Point => {
    const rect = box.current?.getBoundingClientRect();
    return { x: (rect?.width ?? 800) / 2, y: (rect?.height ?? 600) / 2 };
  };
  const zoom = (factor: number, at: Point = middle()) => setView((v) => zoomAt(v, factor, at));
  // Zoom toward the pointer (a native listener: React's wheel events can't prevent scrolling).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), { x: e.clientX - rect.left, y: e.clientY - rect.top }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ── Making things ──

  /** The middle of what shows, or the nearest place beside it (a row at a time) where a new card wouldn't cover another. */
  const freeSpot = (): Point => {
    const from = toBoard(view, middle());
    const covers = (p: Point) => current().cards.some((c) => touches(c, { x: p.x - CARD.w / 2 - 12, y: p.y - CARD.h / 2 - 12, w: CARD.w + 24, h: CARD.h + 24 }));
    for (let i = 0; i < 36; i++) {
      const at = { x: from.x + (i % 6) * (CARD.w + 40), y: from.y + Math.floor(i / 6) * (CARD.h + 40) };
      if (!covers(at)) return at;
    }
    return from;
  };
  const addCard = (at: Point = freeSpot(), ref?: CardRef) => {
    const card = newCard(at, ref ? { ref, h: 84 } : {});
    const now = current();
    commit({ ...now, cards: [...now.cards, card] });
    setSelected(new Set([card.id]));
    if (!ref) setEditing(card.id);
  };
  const addFrame = () => {
    const now = current();
    const frame = newFrame(freeSpot(), now.cards.filter((c) => selected.has(c.id)));
    commit({ ...now, frames: [...now.frames, frame] });
    setSelected(new Set([frame.id]));
    setEditing(frame.id);
  };

  // ── Changing what's picked ──

  const remove = (ids: ReadonlySet<string> = selected) => {
    if (!ids.size) return;
    commit(erase(current(), new Set(ids)));
    setSelected((s) => new Set([...s].filter((id) => !ids.has(id))));
    setEditing(null);
    box.current?.focus();
  };
  const copy = () => {
    const now = current();
    const made = duplicate(now, movingWith(now, selected));
    if (!made.ids.length) return;
    commit(made.content);
    setSelected(new Set(made.ids));
  };
  const joinCards = (from: string, to: string) => {
    const made = join(current(), from, to);
    if (!made) return;
    commit(made.content);
    setSelected(new Set([made.line.id]));
  };
  /** The two picked cards, in the order they were picked. */
  const pair = [...selected].filter((id) => content.cards.some((c) => c.id === id));
  const joinPicked = () => pair.length === 2 && selected.size === 2 && joinCards(pair[0]!, pair[1]!);
  const step = (which: typeof undo) => {
    const made = which(history, current());
    if (!made) return;
    setHistory(made.history);
    seen.current = made.content;
    updateBoard(board.id, made.content);
    setEditing(null);
    const there = new Set([...made.content.cards, ...made.content.frames, ...made.content.lines].map((t) => t.id));
    setSelected((s) => new Set([...s].filter((id) => there.has(id))));
  };
  const open = (ref: CardRef) => {
    const thing = things.find(ref);
    if (thing.scene) void navigate({ to: '/manuscript/$sceneId', params: { sceneId: ref.id } });
    else if (thing.entry) void navigate({ to: '/bible/$kind/$entryId', params: { kind: thing.entry.kind, entryId: ref.id } });
  };

  // ── The pointer ──

  const begin = (e: ReactPointerEvent, d: Drag) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = d;
  };
  const downCanvas = (e: ReactPointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 0) setEditing(null);
    if (e.button === 0 && e.shiftKey) {
      const at = toBoard(view, local(e));
      begin(e, { kind: 'box', from: at, keep: selected });
      setBoxing({ a: at, b: at });
    } else {
      if (e.button === 1) e.preventDefault();
      else setSelected(NONE);
      begin(e, { kind: 'pan', start: local(e), view });
    }
  };
  const downThing = (e: ReactPointerEvent, id: string) => {
    // The middle button pans, over a card too; a press in what you're typing is the text's own.
    if (e.button !== 0) return;
    e.stopPropagation();
    if (editing === id) return;
    setEditing(null);
    if (e.shiftKey) {
      setSelected((s) => new Set(s.has(id) ? [...s].filter((x) => x !== id) : [...s, id]));
      return;
    }
    const ids = selected.has(id) ? selected : new Set([id]);
    setSelected(ids);
    begin(e, { kind: 'move', start: local(e), ids: movingWith(current(), ids), clicked: id, moved: false });
  };
  const downCorner = (e: ReactPointerEvent) => e.button === 0 && begin(e, { kind: 'resize', start: local(e), ids: new Set(selected) });
  const downDot = (e: ReactPointerEvent, from: string) => {
    if (e.button !== 0) return;
    begin(e, { kind: 'line', from });
    setDrawing({ from, to: toBoard(view, local(e)) });
  };
  const at0 = (p: Point) => ({ ...p, w: 0, h: 0 });

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = local(e);
    if (d.kind === 'pan') setView({ ...d.view, x: d.view.x + at.x - d.start.x, y: d.view.y + at.y - d.start.y });
    else if (d.kind === 'box') {
      const to = toBoard(view, at);
      const area = boxBetween(d.from, to);
      setBoxing({ a: d.from, b: to });
      setSelected(new Set([...d.keep, ...board.cards.filter((c) => touches(area, c)).map((c) => c.id), ...board.frames.filter((f) => holds(area, f)).map((f) => f.id)]));
    } else if (d.kind === 'line') setDrawing({ from: d.from, to: toBoard(view, at) });
    else {
      const [dx, dy] = [at.x - d.start.x, at.y - d.start.y];
      if (d.kind === 'move' && !d.moved && Math.hypot(dx, dy) < 3) return;
      if (d.kind === 'move') d.moved = true;
      setLive((d.kind === 'move' ? move : resize)(current(), d.ids, dx / view.k, dy / view.k));
    }
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'line') {
      const at = toBoard(view, local(e));
      const now = current();
      const onto = [...now.cards].reverse().find((c) => c.id !== d.from && holds(c, at0(at)));
      const from = now.cards.find((c) => c.id === d.from);
      if (onto) joinCards(d.from, onto.id);
      else if (from && !holds(from, at0(at))) {
        // Let go on the empty board: a new card there, joined.
        const card = newCard(at);
        commit(join({ ...now, cards: [...now.cards, card] }, d.from, card.id)!.content);
        setSelected(new Set([card.id]));
        setEditing(card.id);
      }
    } else if (live && (d.kind === 'move' || d.kind === 'resize')) {
      // (On the board as it is now: a card may have come from elsewhere since it was last moved.)
      const at = local(e);
      commit((d.kind === 'move' ? move : resize)(current(), d.ids, (at.x - d.start.x) / view.k, (at.y - d.start.y) / view.k));
    }
    else if (d.kind === 'move' && selected.size > 1) setSelected(new Set([d.clicked]));
    cancel();
  };
  const cancel = () => {
    drag.current = null;
    setLive(null);
    setBoxing(null);
    setDrawing(null);
  };

  // ── The keyboard ──

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    // Not from a menu or dialog (React passes their keys up too), nor what you're typing.
    if (!e.currentTarget.contains(target) || target.closest('input, textarea, [contenteditable="true"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const take = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if (mod && key === 'z') return take(() => step(e.shiftKey ? redo : undo));
    if (mod && key === 'y') return take(() => step(redo));
    // A button or a dropdown keeps its own keys; Alt + arrows go back and forward.
    if (e.altKey || target.closest('button, a, [role="combobox"]')) return;
    const arrow = ARROW_KEYS[e.key];
    if (arrow) {
      const by = e.shiftKey ? 50 : 10;
      if (!selected.size) return take(() => setView((v) => ({ ...v, x: v.x - arrow[0] * by * 4, y: v.y - arrow[1] * by * 4 })));
      const now = current();
      const ids = mod ? new Set(selected) : movingWith(now, selected);
      return take(() => commit((mod ? resize : move)(now, ids, arrow[0] * by, arrow[1] * by), `${mod ? 'size' : 'move'}:${[...ids].join()}`));
    }
    if (mod) {
      if (key === 'a') take(() => setSelected(new Set([...content.cards, ...content.frames].map((t) => t.id))));
      return;
    }
    const only = selected.size === 1 ? [...selected][0]! : null;
    const card = content.cards.find((c) => c.id === only);
    if (e.key === 'Delete' || e.key === 'Backspace') take(() => remove());
    else if (e.key === 'Escape') {
      cancel();
      setSelected(NONE);
    } else if (e.key === 'Enter' && only && !content.lines.some((l) => l.id === only)) take(() => (card?.ref ? open(card.ref) : setEditing(only)));
    else if (key === 'n') take(() => addCard());
    else if (key === 'l') take(() => setPicking(true));
    else if (key === 'f') take(addFrame);
    else if (key === 'd') take(copy);
    else if (key === 'c') take(joinPicked);
    else if (key === '0') take(fit);
    else if (key === '+' || key === '=') take(() => zoom(1.25));
    else if (key === '-') take(() => zoom(1 / 1.25));
  };
  /** Reached with Tab: picked. (A click picks as it presses.) */
  const onFocus = (e: { currentTarget: Element; target: EventTarget }, id: string) => {
    if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible') && !drag.current && !selected.has(id)) setSelected(new Set([id]));
  };
  const doneEditing = (id: string) => {
    setEditing(null);
    box.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(id)}"]`)?.focus();
  };

  const byId = useMemo(() => new Map(content.cards.map((c) => [c.id, c])), [content.cards]);
  const shifts = useMemo(() => lineShifts(content.lines), [content.lines]);
  const nameOfCard = (id: string) => {
    const card = byId.get(id);
    return (card?.ref ? things.find(card.ref).name : card?.text.trim().split('\n')[0]) || 'Empty Card';
  };
  const drawn = drawing && byId.get(drawing.from);
  const drawnLine = drawn && !holds(drawn, at0(drawing.to)) ? connect(drawn, at0(drawing.to)) : null;
  const one = selected.size === 1;
  const area = boxing && boxBetween(boxing.a, boxing.b);

  return (
    <main data-surface="diagram" onKeyDown={onKey} className="flex min-w-0 flex-1 flex-col bg-background">
      <TopBar crumbs={['Boards', board.name || 'Untitled Board']}>
        <Hint label="A card of your own words (N, or double-click the board)">
          <Button variant="outline" size="sm" className={PILL} onClick={() => addCard()}>
            <StickyNoteIcon /> Add Card
          </Button>
        </Hint>
        <Hint label="A card for a scene or an entry: it shows its name, and opens it (L)">
          <Button variant="outline" size="sm" className={PILL} onClick={() => setPicking(true)}>
            <LinkIcon /> Add Linked Card
          </Button>
        </Hint>
        <Hint label="A labeled frame, around the picked cards if there are any (F)">
          <Button variant="outline" size="sm" className={PILL} onClick={addFrame}>
            <FrameIcon /> Add Frame
          </Button>
        </Hint>
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1">
          <div
            ref={box}
            role="application"
            tabIndex={0}
            aria-label={`${board.name || 'Untitled Board'}: ${board.cards.length} ${board.cards.length === 1 ? 'card' : 'cards'}. Tab goes from card to card, N adds one`}
            onPointerDown={downCanvas}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={cancel}
            onDoubleClick={(e) => e.target === e.currentTarget && addCard(toBoard(view, local(e)))}
            className="relative min-w-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
          >
            <div className="pointer-events-none absolute top-0 left-0 size-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
              {content.frames.map((frame) => (
                <FrameView
                  key={frame.id}
                  frame={frame}
                  selected={selected.has(frame.id)}
                  corner={one && selected.has(frame.id)}
                  editing={editing === frame.id}
                  onDown={(e) => downThing(e, frame.id)}
                  onFocus={(e) => onFocus(e, frame.id)}
                  onCorner={downCorner}
                  onEdit={() => setEditing(frame.id)}
                  onLabel={(label) => commit(changeFrame(current(), frame.id, { label }), `text:${frame.id}`)}
                  onDone={() => doneEditing(frame.id)}
                />
              ))}
              <svg className="absolute top-0 left-0 size-px overflow-visible">
                {content.lines.map((line) => {
                  const [a, b] = [byId.get(line.from), byId.get(line.to)];
                  const at = a && b && connect(a, b, shifts.get(line.id));
                  return at ? (
                    <LineView
                      key={line.id}
                      line={line}
                      at={at}
                      name={`${nameOfCard(line.from)} to ${nameOfCard(line.to)}`}
                      selected={selected.has(line.id)}
                      onDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        setEditing(null);
                        setSelected(new Set([line.id]));
                      }}
                      onFocus={(e) => onFocus(e, line.id)}
                    />
                  ) : null;
                })}
                {drawing && drawnLine && <line x1={drawnLine.from.x} y1={drawnLine.from.y} x2={drawing.to.x} y2={drawing.to.y} strokeWidth={2} strokeDasharray="6 5" className="stroke-primary" />}
              </svg>
              {content.cards.map((card) => (
                <CardView
                  key={card.id}
                  card={card}
                  thing={card.ref ? things.find(card.ref) : undefined}
                  selected={selected.has(card.id)}
                  handles={one && selected.has(card.id)}
                  editing={editing === card.id}
                  onDown={(e) => downThing(e, card.id)}
                  onFocus={(e) => onFocus(e, card.id)}
                  onCorner={downCorner}
                  onDot={(e) => downDot(e, card.id)}
                  onEdit={() => setEditing(card.id)}
                  onOpen={() => card.ref && open(card.ref)}
                  onText={(text) => commit(changeCard(current(), card.id, { text }), `text:${card.id}`)}
                  onDone={() => doneEditing(card.id)}
                />
              ))}
              {area && <div className="absolute border border-primary bg-primary/10" style={{ left: area.x, top: area.y, width: area.w, height: area.h }} />}
            </div>
            {!content.cards.length && !content.frames.length && (
              <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-muted-foreground">Double-click anywhere for a card, or add a scene or an entry as a linked card.</p>
            )}
          </div>
          <div role="toolbar" aria-label="View and history" className="absolute bottom-4 left-4 flex items-center rounded-full border bg-background-solid shadow-sm">
            <Hint side="top" label="Undo (Ctrl+Z)">
              <Button variant="ghost" size="icon-sm" aria-label="Undo" className="rounded-full" disabled={!history.past.length} onClick={() => step(undo)}>
                <Undo2Icon />
              </Button>
            </Hint>
            <Hint side="top" label="Redo (Ctrl+Shift+Z)">
              <Button variant="ghost" size="icon-sm" aria-label="Redo" className="rounded-full" disabled={!history.future.length} onClick={() => step(redo)}>
                <Redo2Icon />
              </Button>
            </Hint>
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="rounded-full" onClick={() => zoom(1 / 1.25)}>
              <MinusIcon />
            </Button>
            <span className="w-11 text-center font-mono text-[11px] tabular-nums">{Math.round(view.k * 100)}%</span>
            <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="rounded-full" onClick={() => zoom(1.25)}>
              <PlusIcon />
            </Button>
            <Hint side="top" label="Fit the whole board (0)">
              <Button variant="ghost" size="icon-sm" aria-label="Fit the board" className="rounded-full" onClick={fit}>
                <ScanIcon />
              </Button>
            </Hint>
          </div>
        </div>
        <BoardPanel
          board={board}
          content={content}
          selected={selected}
          find={things.find}
          nameOfCard={nameOfCard}
          onChange={(change, key) => commit(change(current()), key)}
          onRemove={remove}
          onDuplicate={copy}
          onJoin={pair.length === 2 && selected.size === 2 ? joinPicked : undefined}
          onFrame={addFrame}
          onOpen={open}
        />
      </div>
      <PickThing open={picking} onClose={() => setPicking(false)} world={world} scenes={things.scenes} entries={things.entries} onPick={(ref) => addCard(undefined, ref)} />
    </main>
  );
}
