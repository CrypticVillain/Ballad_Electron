import { ArrowUpRightIcon, PenLineIcon } from 'lucide-react';
import type { CSSProperties, FocusEvent, KeyboardEvent, PointerEvent } from 'react';
import { Portrait } from '@/components/shared/Portrait';
import { cn } from '@/lib/utils';
import { arrowhead, type Segment } from './geometry';
import type { BoardCard, BoardColor, BoardFrame, BoardLine } from './model';
import type { Thing } from './things';

/** Boards: how a card, a frame and a line are drawn. The canvas (BoardCanvas) says what each press does. */

/** A story color washed into the page's own, so it reads in light and dark. */
const wash = (color: BoardColor, much: number): string | undefined => (color ? `color-mix(in oklab, var(--story-${color}) ${much}%, var(--background-solid))` : undefined);
const edge = (color: BoardColor): string | undefined => (color ? `color-mix(in oklab, var(--story-${color}) 60%, transparent)` : undefined);
export const swatch = (color: BoardColor): CSSProperties => ({ background: color ? `var(--story-${color})` : 'var(--background-solid)' });

type Handlers = {
  selected: boolean;
  editing: boolean;
  onDown: (e: PointerEvent) => void;
  onFocus: (e: FocusEvent) => void;
  onCorner: (e: PointerEvent) => void;
  onEdit: () => void;
  onDone: () => void;
};

/** Esc (or Ctrl+Enter; Enter alone for a one-line label) is done typing. */
const doneKey = (e: KeyboardEvent, done: () => void, enter = false) => {
  if (e.key !== 'Escape' && !(e.key === 'Enter' && (enter || e.ctrlKey || e.metaKey))) return;
  e.preventDefault();
  e.stopPropagation();
  done();
};

const Corner = ({ onCorner }: { onCorner: (e: PointerEvent) => void }) => (
  <span aria-hidden data-handle="corner" title="Drag to resize (Ctrl + arrows)" onPointerDown={onCorner} className="pointer-events-auto absolute -right-1.5 -bottom-1.5 size-3.5 cursor-nwse-resize rounded-[3px] border-2 border-primary bg-background-solid" />
);

export function CardView({
  card,
  thing,
  selected,
  handles,
  editing,
  onDown,
  onFocus,
  onCorner,
  onDot,
  onEdit,
  onOpen,
  onText,
  onDone,
}: Handlers & { card: BoardCard; thing?: Thing; handles: boolean; onDot: (e: PointerEvent) => void; onOpen: () => void; onText: (text: string) => void }) {
  const name = thing ? `${thing.name}, ${thing.kind}` : card.text.trim() || 'Empty Card';
  return (
    <div
      role="group"
      aria-roledescription="card"
      aria-label={name}
      aria-current={selected || undefined}
      tabIndex={0}
      data-thing={card.id}
      onPointerDown={onDown}
      onFocus={onFocus}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (thing) onOpen();
        else onEdit();
      }}
      className={cn('pointer-events-auto absolute flex cursor-pointer flex-col rounded-xl border bg-background-solid text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring', selected && 'border-primary ring-2 ring-primary/50')}
      style={{ left: card.x, top: card.y, width: card.w, height: card.h, background: wash(card.color, 18), borderColor: selected ? undefined : edge(card.color) }}
    >
      {thing && (
        <div className="flex items-start gap-2 px-3 pt-2.5">
          {thing.entry ? (
            <Portrait image={thing.entry.image} name={thing.name} className="size-7 rounded-full" text="text-[9.5px]" />
          ) : (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
              <PenLineIcon className="size-3.5" />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span data-name className={cn('truncate text-[13.5px] leading-tight font-semibold', thing.gone && 'text-muted-foreground line-through')}>
              {thing.name}
            </span>
            <span className="label truncate text-[9px]">{thing.kind}</span>
          </span>
          {!thing.gone && (
            <button type="button" tabIndex={-1} aria-label={`Open ${thing.name}`} onPointerDown={(e) => e.stopPropagation()} onClick={onOpen} className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <ArrowUpRightIcon className="size-4" />
            </button>
          )}
        </div>
      )}
      {editing ? (
        <textarea
          autoFocus
          aria-label="Card text"
          value={card.text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => doneKey(e, onDone)}
          onDoubleClick={(e) => e.stopPropagation()}
          className="min-h-0 w-full flex-1 cursor-text resize-none bg-transparent px-3 py-2.5 text-[13.5px] leading-snug outline-none select-text"
        />
      ) : (
        <p className="min-h-0 flex-1 overflow-hidden px-3 py-2.5 text-[13.5px] leading-snug break-words whitespace-pre-wrap">{card.text || (thing ? <span className="line-clamp-2 text-[12px] text-muted-foreground">{thing.line}</span> : null)}</p>
      )}
      {handles && !editing && (
        <>
          <span aria-hidden data-handle="line" title="Drag onto another card to join them (or pick two and press C)" onPointerDown={onDot} className="absolute top-1/2 -right-2 size-4 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-background-solid bg-primary" />
          <Corner onCorner={onCorner} />
        </>
      )}
    </div>
  );
}

export function FrameView({ frame, selected, corner, editing, onDown, onFocus, onCorner, onEdit, onLabel, onDone }: Handlers & { frame: BoardFrame; corner: boolean; onLabel: (label: string) => void }) {
  return (
    <div
      className={cn('absolute rounded-2xl border-2 border-dashed border-muted-foreground/40', selected && 'border-solid border-primary')}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h, borderColor: selected ? undefined : edge(frame.color), background: frame.color ? `color-mix(in oklab, var(--story-${frame.color}) 7%, transparent)` : undefined }}
    >
      {/* Its label is what you take hold of: a press inside the frame reaches the board. */}
      <div
        role="group"
        aria-roledescription="frame"
        aria-label={frame.label || 'Untitled Frame'}
        aria-current={selected || undefined}
        tabIndex={0}
        data-thing={frame.id}
        onPointerDown={onDown}
        onFocus={onFocus}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onEdit();
        }}
        className="pointer-events-auto absolute top-2 left-2 flex h-7 max-w-[calc(100%-16px)] cursor-grab items-center rounded-lg border bg-background-solid px-2.5 font-mono text-[12px] font-semibold tracking-[0.04em] outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        style={{ background: wash(frame.color, 26), borderColor: edge(frame.color) }}
      >
        {editing ? (
          <input
            autoFocus
            aria-label="Frame label"
            value={frame.label}
            placeholder="Act One, The Suspects…"
            onChange={(e) => onLabel(e.target.value)}
            onKeyDown={(e) => doneKey(e, onDone, true)}
            className="field-sizing-content max-w-full min-w-32 cursor-text bg-transparent outline-none select-text placeholder:text-muted-foreground"
          />
        ) : (
          <span className={cn('truncate', !frame.label && 'text-muted-foreground')}>{frame.label || 'Untitled Frame'}</span>
        )}
      </div>
      {corner && !editing && <Corner onCorner={onCorner} />}
    </div>
  );
}

export function LineView({ line, at, name, selected, onDown, onFocus }: { line: BoardLine; at: Segment; name: string; selected: boolean; onDown: (e: PointerEvent) => void; onFocus: (e: FocusEvent) => void }) {
  const { from, to, middle } = at;
  const head = (a: typeof from, tip: typeof from) => {
    const [l, r] = arrowhead(a, tip);
    return `M ${l.x} ${l.y} L ${tip.x} ${tip.y} L ${r.x} ${r.y}`;
  };
  const d = [`M ${from.x} ${from.y} L ${to.x} ${to.y}`, line.arrow !== 'none' && head(from, to), line.arrow === 'both' && head(to, from)].filter(Boolean).join(' ');
  return (
    <g role="group" aria-roledescription="line" aria-label={line.label ? `${name}: ${line.label}` : name} aria-current={selected || undefined} tabIndex={0} data-thing={line.id} onPointerDown={onDown} onFocus={onFocus} className="group/line pointer-events-auto cursor-pointer outline-none">
      <path d={`M ${from.x} ${from.y} L ${to.x} ${to.y}`} fill="none" stroke="transparent" strokeWidth={16} />
      <path d={d} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={selected ? 3 : 2} className={cn('stroke-muted-foreground group-hover/line:stroke-foreground group-focus-visible/line:stroke-ring', selected && 'stroke-primary group-hover/line:stroke-primary')} />
      {line.label && (
        <text x={middle.x} y={middle.y + 4} textAnchor="middle" className="fill-foreground stroke-background-solid text-[12px] font-medium [paint-order:stroke] [stroke-width:6px]">
          {line.label}
        </text>
      )}
    </g>
  );
}
