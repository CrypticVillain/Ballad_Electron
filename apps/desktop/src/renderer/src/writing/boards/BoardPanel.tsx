import { ArrowUpRightIcon, CopyIcon, FrameIcon, SplineIcon, Trash2Icon, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Kbd, Label } from '@/components/shared/bits';
import { AREA, FIELD } from '@/components/shared/Field';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { updateBoard } from './actions';
import { swatch } from './BoardThings';
import { changeCard, changeFrame, changeLine } from './edit';
import { ARROW_NAMES, ARROWS, BOARD_COLORS, COLOR_NAMES, type Board, type BoardColor, type BoardContent, type BoardLine, type CardRef } from './model';
import type { Thing } from './things';

type Change = (change: (now: BoardContent) => BoardContent, key?: string) => void;

/**
 * Boards, the panel beside the canvas: the board's name and its keys when
 * nothing's picked; a card's words, color and lines; a frame's label; a
 * line's label and arrows; or what can be done with several at once.
 */
export function BoardPanel({
  board,
  content,
  selected,
  find,
  nameOfCard,
  onChange,
  onRemove,
  onDuplicate,
  onJoin,
  onFrame,
  onOpen,
}: {
  board: Board;
  content: BoardContent;
  selected: ReadonlySet<string>;
  find: (ref: CardRef) => Thing;
  nameOfCard: (id: string) => string;
  onChange: Change;
  onRemove: (ids?: ReadonlySet<string>) => void;
  onDuplicate: () => void;
  onJoin?: () => void;
  onFrame: () => void;
  onOpen: (ref: CardRef) => void;
}) {
  const cards = content.cards.filter((c) => selected.has(c.id));
  const frames = content.frames.filter((f) => selected.has(f.id));
  const card = selected.size === 1 ? cards[0] : undefined;
  const frame = selected.size === 1 ? frames[0] : undefined;
  const line = selected.size === 1 ? content.lines.find((l) => selected.has(l.id)) : undefined;
  const thing = card?.ref ? find(card.ref) : undefined;
  const lines = card ? content.lines.filter((l) => l.from === card.id || l.to === card.id) : [];
  const recolor = (color: BoardColor) => onChange((now) => [...selected].reduce((c, id) => changeFrame(changeCard(c, id, { color }), id, { color }), now));
  const colors = new Set([...cards, ...frames].map((t) => t.color));

  return (
    <aside aria-label="Board details" className="flex w-[280px] shrink-0 flex-col gap-5 overflow-y-auto border-l px-5 py-4">
      {!selected.size && (
        <>
          <Section title="Board">
            <Input aria-label="Board name" value={board.name} placeholder="Untitled Board" onChange={(e) => updateBoard(board.id, { name: e.target.value })} className={FIELD} />
            <p className="font-mono text-[11px] text-muted-foreground">
              {count(content.cards.length, 'Card')} · {count(content.frames.length, 'Frame')} · {count(content.lines.length, 'Line')}
            </p>
          </Section>
          <Section title="Keys">
            <dl className="flex flex-col gap-1.5 text-[12.5px] text-muted-foreground">
              {(
                [
                  [['N'], 'New card'],
                  [['L'], 'New linked card'],
                  [['F'], 'New frame'],
                  [['Tab'], 'Card to card'],
                  [['Enter'], 'Type on it, or open it'],
                  [['↑', '↓'], 'Move (Ctrl: resize)'],
                  [['C'], 'Join two picked cards'],
                  [['D'], 'Duplicate'],
                  [['Ctrl', 'Z'], 'Undo'],
                  [['0'], 'Fit the board'],
                ] as const
              ).map(([keys, does]) => (
                <div key={does} className="flex items-center justify-between gap-2">
                  <dt>{does}</dt>
                  <dd className="flex gap-0.5">
                    {keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        </>
      )}
      {selected.size > 1 && (
        <Section title={`${selected.size} Picked`}>
          <div className="flex flex-wrap gap-1.5">
            {onJoin && (
              <Button variant="outline" size="sm" onClick={onJoin}>
                <SplineIcon /> Join
              </Button>
            )}
            {cards.length > 0 && (
              <Button variant="outline" size="sm" onClick={onFrame}>
                <FrameIcon /> Frame Them
              </Button>
            )}
          </div>
        </Section>
      )}
      {thing && card && (
        <Section title={thing.kind}>
          <span className="text-[15px] leading-tight font-semibold">{thing.name}</span>
          {thing.gone ? (
            <p className="text-[12.5px] text-muted-foreground">It was deleted. The card keeps its name, and the Trash can bring it back.</p>
          ) : (
            <Button variant="outline" size="sm" className="self-start" onClick={() => onOpen(card.ref!)}>
              <ArrowUpRightIcon /> Open
            </Button>
          )}
        </Section>
      )}
      {card && (
        <Section title={thing ? 'Note' : 'Text'}>
          <Textarea aria-label={thing ? 'Note' : 'Text'} rows={4} value={card.text} onChange={(e) => onChange((now) => changeCard(now, card.id, { text: e.target.value }), `text:${card.id}`)} className={cn(AREA, 'resize-y text-[13.5px]')} />
        </Section>
      )}
      {frame && (
        <Section title="Frame">
          <Input aria-label="Label" value={frame.label} placeholder="Act One, The Suspects…" onChange={(e) => onChange((now) => changeFrame(now, frame.id, { label: e.target.value }), `text:${frame.id}`)} className={FIELD} />
          <p className="text-[12px] text-muted-foreground">Drag it by its label: what’s wholly inside comes along.</p>
        </Section>
      )}
      {cards.length + frames.length > 0 && (
        <Section title="Color">
          <div role="group" aria-label="Color" className="flex gap-1.5">
            {BOARD_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={COLOR_NAMES[color]}
                aria-pressed={colors.size === 1 && colors.has(color)}
                onClick={() => recolor(color)}
                className="size-6 rounded-full border outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-background-solid"
                style={swatch(color)}
              />
            ))}
          </div>
        </Section>
      )}
      {card && lines.length > 0 && (
        <Section title={`Lines · ${lines.length}`}>
          {lines.map((l) => (
            <LineFields key={l.id} line={l} title={l.from === card.id ? `To ${nameOfCard(l.to)}` : `From ${nameOfCard(l.from)}`} onChange={onChange} onRemove={() => onRemove(new Set([l.id]))} />
          ))}
        </Section>
      )}
      {line && (
        <Section title="Line">
          <LineFields line={line} title={`${nameOfCard(line.from)} → ${nameOfCard(line.to)}`} onChange={onChange} />
          <Button variant="ghost" size="sm" className="self-start" onClick={() => onChange((now) => changeLine(now, line.id, { from: line.to, to: line.from }))}>
            Turn It Around
          </Button>
        </Section>
      )}
      {selected.size > 0 && (
        <div className="mt-auto flex gap-1.5 border-t pt-3">
          {!line && (
            <Button variant="outline" size="sm" onClick={onDuplicate}>
              <CopyIcon /> Duplicate
            </Button>
          )}
          <Button variant="outline" size="sm" className="text-destructive" onClick={() => onRemove()}>
            <Trash2Icon /> Delete
          </Button>
        </div>
      )}
    </aside>
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <Label>{title}</Label>
      {children}
    </section>
  );
}

function LineFields({ line, title, onChange, onRemove }: { line: BoardLine; title: string; onChange: Change; onRemove?: () => void }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-[12.5px]">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {onRemove && (
          <button type="button" aria-label={`Remove the line ${title.toLowerCase()}`} onClick={onRemove} className="rounded-sm text-muted-foreground hover:text-foreground">
            <XIcon className="size-3.5" />
          </button>
        )}
      </span>
      <div className="flex gap-1.5">
        <Input aria-label="Line label" value={line.label} placeholder="Causes, suspects…" onChange={(e) => onChange((now) => changeLine(now, line.id, { label: e.target.value }), `text:${line.id}`)} className={cn(FIELD, 'min-w-0 flex-1')} />
        <SelectField label="Arrows" className="w-[110px]" value={line.arrow} onChange={(arrow) => onChange((now) => changeLine(now, line.id, { arrow }))} options={ARROWS.map((a) => ({ value: a, label: ARROW_NAMES[a] }))} />
      </div>
    </div>
  );
}
