import { isOpen, middle, nearestOn, type Wall } from '../../../../../shared/walls';
import type { Point } from './grid';

/**
 * Tabletop → Battle maps: placing doors and windows, and what's said of them
 * (pure, with tests beside it; what they block and who opens them:
 * shared/walls).
 */

/** The point on a plain wall nearest `p`, if one is within `reach`; a wall's own corner first, if that's as near. */
export function onWall(p: Point, walls: Wall[], reach: number): Point | null {
  let best: { at: Point; far: number } | null = null;
  const far = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y);
  const plain = walls.filter((w) => !w.kind);
  for (const w of plain) for (const q of w.points) if (far(q) <= reach / 2 && (!best || far(q) < best.far)) best = { at: q, far: far(q) };
  if (best) return best.at;
  for (const w of plain)
    for (let i = 1; i < w.points.length; i++) {
      const q = nearestOn(p, [w.points[i - 1]!, w.points[i]!]);
      if (far(q) <= reach && (!best || far(q) < best.far)) best = { at: q, far: far(q) };
    }
  return best?.at ?? null;
}

/** Where a door or a window can be seen: its middle, and near each end (one of them in sight is enough). */
export function lookAt(w: Wall): Point[] {
  const a = w.points[0]!;
  const b = w.points[w.points.length - 1]!;
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return [middle(w), at(0.15), at(0.85)];
}

/** What a door is called: "Door, closed", and to the GM whether it's locked or secret. (A player is told it's locked when they try it.) */
export function doorLabel(w: Wall, gm: boolean): string {
  if (!gm) return `Door, ${isOpen(w) ? 'open' : 'closed'}`;
  return `${w.secret ? 'Secret door' : 'Door'}, ${isOpen(w) ? 'open' : w.locked ? 'locked' : 'closed'}`;
}

/** What a player's told stopped their token. A secret door is a wall to them. */
export function stoppedBy(w: Wall): string {
  if (w.kind === 'window') return 'A window is in the way';
  return w.kind === 'door' && !w.secret ? 'A closed door is in the way' : 'A wall is in the way';
}
