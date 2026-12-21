import { DoorClosedIcon, DoorClosedLockedIcon, DoorOpenIcon, EyeIcon, EyeOffIcon, Grid2x2Icon, LockIcon, LockOpenIcon, Trash2Icon } from 'lucide-react';
import type { MouseEvent, SyntheticEvent } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { isDoor, isOpen, middle, withLocked, withOpen, withSecret, type Wall } from '../../../../../shared/walls';
import { doorLabel } from '../geometry/doors';

/**
 * Tabletop → Battle maps: the doors and windows, over the sight's dark. The
 * line of each, and on a door its icon: the GM clicks it to open or close
 * the door, and right-clicks (or the menu key) to lock it, make it secret or
 * delete it; a player clicks one their token can reach. The board passes a
 * player only the ones they see: a secret door isn't in their page at all.
 * Icons are sized against the zoom, as tokens' names are.
 */

const DOOR = '#b45309';
const WINDOW = '#38bdf8';
/** A menu's own clicks and keys, kept from the board under it (it's a child of the board to React). */
const keep = (e: SyntheticEvent) => e.stopPropagation();

export function DoorLayer({
  openings,
  gm,
  width,
  height,
  zoom,
  rotation,
  active,
  usable,
  windows,
  onToggle,
  onChange,
  onDelete,
}: {
  /** The doors and windows this viewer sees. */
  openings: Wall[];
  gm: boolean;
  width: number;
  height: number;
  zoom: number;
  rotation: number;
  /** The icons take clicks (not while another tool does). */
  active: boolean;
  /** The doors can be opened and closed here (not while the board's frozen; a player, if Table Settings lets them). */
  usable: boolean;
  /** The windows have an icon too, for their menu (the GM's, with the Walls tool). */
  windows: boolean;
  onToggle: (door: Wall) => void;
  onChange: (next: Wall) => void;
  onDelete: (opening: Wall) => void;
}) {
  const k = 1 / zoom;
  const shape = (w: Wall) => w.points.map((p) => `${p.x},${p.y}`).join(' ');
  const icon = (w: Wall) => {
    const door = isDoor(w);
    const open = isOpen(w);
    const Icon = !door ? Grid2x2Icon : open ? DoorOpenIcon : gm && w.locked ? DoorClosedLockedIcon : DoorClosedIcon;
    const at = middle(w);
    // A window has only its menu: a click opens that.
    const onClick = (e: MouseEvent<HTMLButtonElement>) => {
      if (door) return onToggle(w);
      const r = e.currentTarget.getBoundingClientRect();
      e.currentTarget.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.right, clientY: r.bottom }));
    };
    return (
      <button
        type="button"
        data-door={door ? (open ? 'open' : 'closed') : undefined}
        data-window={door ? undefined : ''}
        aria-label={door ? doorLabel(w, gm) : 'Window'}
        disabled={!usable}
        onPointerDown={(e) => e.button === 0 && !e.altKey && e.stopPropagation()}
        onDoubleClick={keep}
        onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && e.stopPropagation()}
        onClick={onClick}
        className={cn(
          'absolute flex items-center justify-center rounded-md border bg-background text-foreground shadow-md outline-none focus-visible:ring-2 focus-visible:ring-primary enabled:cursor-pointer enabled:hover:bg-muted',
          w.secret && 'border-dashed border-foreground opacity-75',
          !active && 'pointer-events-none',
        )}
        style={{ left: at.x - 13, top: at.y - 13, width: 26, height: 26, transform: `scale(${k}) rotate(${-rotation}deg)` }}
      >
        <Icon className="size-4" />
        {w.secret && <EyeOffIcon aria-hidden className="absolute -top-1.5 -right-1.5 size-3.5 rounded-full bg-background p-px" />}
      </button>
    );
  };
  return (
    <>
      <svg aria-hidden data-doors className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {openings.map((w) => {
          const line = { points: shape(w), fill: 'none', vectorEffect: 'non-scaling-stroke' as const };
          return (
            <g key={w.id}>
              <polyline {...line} stroke="black" strokeOpacity={isOpen(w) ? 0.25 : 0.55} strokeWidth={7} />
              <polyline {...line} stroke={isDoor(w) ? DOOR : WINDOW} strokeWidth={isDoor(w) ? 4 : 3} strokeDasharray={isOpen(w) || w.secret ? '5 5' : undefined} />
            </g>
          );
        })}
      </svg>
      {openings
        .filter((w) => isDoor(w) || (gm && windows))
        .map((w) =>
          gm ? (
            <ContextMenu key={w.id}>
              <ContextMenuTrigger asChild>{icon(w)}</ContextMenuTrigger>
              <ContextMenuContent onPointerDown={keep} onPointerUp={keep} onDoubleClick={keep} onKeyDown={keep}>
                {isDoor(w) && (
                  <>
                    <ContextMenuItem onSelect={() => onChange(withOpen(w, !isOpen(w)))}>
                      {isOpen(w) ? <DoorClosedIcon /> : <DoorOpenIcon />} {isOpen(w) ? 'Close' : 'Open'}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => onChange(withLocked(w, !w.locked))}>
                      {w.locked ? <LockOpenIcon /> : <LockIcon />} {w.locked ? 'Unlock' : 'Lock'}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => onChange(withSecret(w, !w.secret))}>
                      {w.secret ? <EyeIcon /> : <EyeOffIcon />} {w.secret ? 'Reveal To The Players' : 'Make Secret'}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                  </>
                )}
                <ContextMenuItem variant="destructive" onSelect={() => onDelete(w)}>
                  <Trash2Icon /> {isDoor(w) ? 'Delete The Door' : 'Delete The Window'}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ) : (
            <span key={w.id} className="contents">
              {icon(w)}
            </span>
          ),
        )}
    </>
  );
}
