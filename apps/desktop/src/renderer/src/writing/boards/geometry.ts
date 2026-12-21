import type { Box } from './model';

/**
 * Boards, the geometry (pure): the view (pan and zoom), where a line meets
 * the cards it joins, and which things a box takes in.
 */

export type Point = { x: number; y: number };
/** What the window shows: board point (0, 0) sits at (x, y) in the window, `k` times its size. */
export type View = { x: number; y: number; k: number };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const toBoard = (view: View, p: Point): Point => ({ x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k });

/** Zooms by `factor`, keeping what's under `at` (in the window) where it is. */
export function zoomAt(view: View, factor: number, at: Point): View {
  const k = clamp(view.k * factor, MIN_ZOOM, MAX_ZOOM);
  return { k, x: at.x - ((at.x - view.x) * k) / view.k, y: at.y - ((at.y - view.y) * k) / view.k };
}

/** The smallest box around all of them, or null for none. */
export function bounds(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** The view that shows all of them in a window of this size, no larger than life. An empty board: its origin near the top left. */
export function fitView(boxes: Box[], size: { width: number; height: number }, margin = 48): View {
  const all = bounds(boxes);
  if (!all || size.width <= 0 || size.height <= 0) return { x: margin, y: margin, k: 1 };
  const k = clamp(Math.min((size.width - margin * 2) / Math.max(1, all.w), (size.height - margin * 2) / Math.max(1, all.h)), MIN_ZOOM, 1);
  return { k, x: (size.width - all.w * k) / 2 - all.x * k, y: (size.height - all.h * k) / 2 - all.y * k };
}

export const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The box between two corners, whichever way it was dragged. */
export const boxBetween = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export const touches = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
/** Whether `outer` holds the whole of `inner`. */
export const holds = (outer: Box, inner: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** Where a ray from a point inside the box, in this direction, leaves it. */
function exit(box: Box, from: Point, d: Point): Point {
  const tx = d.x > 0 ? (box.x + box.w - from.x) / d.x : d.x < 0 ? (box.x - from.x) / d.x : Infinity;
  const ty = d.y > 0 ? (box.y + box.h - from.y) / d.y : d.y < 0 ? (box.y - from.y) / d.y : Infinity;
  const t = Math.min(tx, ty);
  return { x: from.x + d.x * t, y: from.y + d.y * t };
}

export type Segment = { from: Point; to: Point; middle: Point };

/**
 * The line between two cards, edge to edge along the line through their
 * middles, `shift` to one side of it (two lines between the same cards run
 * side by side). Null when the cards overlap: there's no room for one.
 */
export function connect(a: Box, b: Box, shift = 0): Segment | null {
  if (touches(a, b)) return null;
  const [ca, cb] = [center(a), center(b)];
  const length = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  const d = { x: (cb.x - ca.x) / length, y: (cb.y - ca.y) / length };
  // Never so far aside that the line would miss a card.
  const side = clamp(shift, -Math.min(a.w, a.h, b.w, b.h) / 2 + 4, Math.min(a.w, a.h, b.w, b.h) / 2 - 4);
  const aside = (p: Point) => ({ x: p.x - d.y * side, y: p.y + d.x * side });
  const from = exit(a, aside(ca), d);
  const to = exit(b, aside(cb), { x: -d.x, y: -d.y });
  return { from, to, middle: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } };
}

/** How far aside each line sits (by its id), so the ones between the same two cards don't cover each other. */
export function lineShifts(lines: { id: string; from: string; to: string }[], gap = 18): Map<string, number> {
  const pairs = new Map<string, typeof lines>();
  for (const line of lines) {
    const key = [line.from, line.to].sort().join('\n');
    pairs.set(key, [...(pairs.get(key) ?? []), line]);
  }
  const out = new Map<string, number>();
  for (const group of pairs.values())
    group.forEach((line, i) => {
      const at = (i - (group.length - 1) / 2) * gap;
      // One going the other way measures "aside" the other way.
      out.set(line.id, (line.from <= line.to ? at : -at) || 0);
    });
  return out;
}

/** The two ends of an arrowhead's V, for a line arriving at `tip` from `from`. */
export function arrowhead(from: Point, tip: Point, size = 10): [Point, Point] {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = (turn: number) => ({ x: tip.x - size * Math.cos(angle + turn), y: tip.y - size * Math.sin(angle + turn) });
  return [wing(0.45), wing(-0.45)];
}
