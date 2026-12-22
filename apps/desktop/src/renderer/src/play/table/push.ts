import { inTheWay, TOKEN_CELLS, type Wall } from '../../../../shared/walls';

/**
 * Play → pushing a token (pure, with tests beside it): straight away from
 * whoever pushes it, a square at a time (on squares, the nearest of the
 * eight ways; on hexes, the true line, a hex's width a step), as far as the
 * push goes by the grid's measure (diagonals as the grid counts them). It
 * stops before a wall, a closed door or a window, and before another token's
 * squares: never through either. Mastery's Push, Forceful Blow and Repelling
 * Blast use it (play/table/effects.ts pushToken), with an Undo.
 */

type Grid = { kind: string; size: number; distance: number; diagonals: string };
type Body = { id: string; x: number; y: number; size: keyof typeof TOKEN_CELLS | string };

export type PushResult = {
  x: number;
  y: number;
  /** How far it went, in the grid's unit. */
  moved: number;
  /** What stopped it short, if anything did. */
  stopped: 'wall' | 'token' | null;
  /** The wall in the way. */
  wall?: Wall;
};

const half = (b: Body, grid: Grid) => ((TOKEN_CELLS[b.size as keyof typeof TOKEN_CELLS] ?? 1) * grid.size) / 2;

/** Whether a token at `at` would overlap another one's squares. */
function blocked(target: Body, at: { x: number; y: number }, others: Body[], grid: Grid): boolean {
  const r = half(target, grid);
  return others.some((o) => o.id !== target.id && Math.abs(o.x - at.x) < r + half(o, grid) - 1 && Math.abs(o.y - at.y) < r + half(o, grid) - 1);
}

/** Where a push of `feet` leaves `target`, pushed by `from` (the pusher's middle). */
export function pushPath(target: Body, from: { x: number; y: number }, feet: number, grid: Grid, walls: Wall[], others: Body[]): PushResult {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const none: PushResult = { x: target.x, y: target.y, moved: 0, stopped: null };
  if ((!dx && !dy) || feet <= 0 || grid.size <= 0) return none;
  let step: { x: number; y: number };
  if (grid.kind === 'square') {
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    // The nearest of the eight ways: an axis counts once it's more than about 22.5° in.
    const sx = Math.abs(dx) / m >= Math.tan(Math.PI / 8) ? Math.sign(dx) : 0;
    const sy = Math.abs(dy) / m >= Math.tan(Math.PI / 8) ? Math.sign(dy) : 0;
    step = { x: sx * grid.size, y: sy * grid.size };
  } else {
    const d = Math.hypot(dx, dy);
    step = { x: (dx / d) * grid.size, y: (dy / d) * grid.size };
  }
  const diagonal = grid.kind === 'square' && step.x !== 0 && step.y !== 0;
  let at = { x: target.x, y: target.y };
  let moved = 0;
  let diagonals = 0;
  for (;;) {
    // What this step costs: a square's distance, or a diagonal as the grid counts it.
    const cost = !diagonal ? grid.distance : grid.diagonals === 'alternating' ? (diagonals % 2 ? 2 : 1) * grid.distance : grid.diagonals === 'euclidean' ? Math.SQRT2 * grid.distance : grid.distance;
    if (moved + cost > feet + 1e-6) break;
    const next = { x: at.x + step.x, y: at.y + step.y };
    const wall = inTheWay(at, next, walls);
    if (wall) return { ...at, moved: Math.round(moved), stopped: 'wall', wall };
    if (blocked(target, next, others, grid)) return { ...at, moved: Math.round(moved), stopped: 'token' };
    at = next;
    moved += cost;
    if (diagonal) diagonals++;
  }
  return { ...at, moved: Math.round(moved), stopped: null };
}
