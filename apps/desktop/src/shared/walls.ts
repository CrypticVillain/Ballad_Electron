/**
 * walls.ts — a battle map's walls, doors and windows: what stops sight, what
 * stops a token, and what a player may do with a door (pure, with tests
 * beside it). Both the renderer (tabletop/battlemap, play/table) and the main
 * process (main/table.ts, which checks what a player's window sends) use it.
 *
 *   a wall     blocks sight, light and movement
 *   a door     as a wall while it's closed; open, it blocks nothing. Locked,
 *              the players can't open it; secret, they see a plain wall
 *   a window   lets sight and light through, and blocks movement
 *
 * A door or a window is drawn in a gap between walls, or right on a wall: the
 * wall itself stays whole, and is cut where the opening lies only when it's
 * looked at (`barriers`). So taking a door away leaves the wall as it was.
 */

export type Point = { x: number; y: number };
export type Segment = [Point, Point];

/** `kind` unset: a plain wall (every wall drawn before there were doors). */
export type Wall = {
  id: string;
  points: Point[];
  kind?: 'door' | 'window';
  /** A door: it stands open. */
  open?: boolean;
  /** A door: only the GM opens it. */
  locked?: boolean;
  /** A door: the players see a plain wall, until the GM reveals it. */
  secret?: boolean;
};

export const isDoor = (w: Wall) => w.kind === 'door';
/** Whether a door stands open (a locked or a secret one never does). */
export const isOpen = (w: Wall) => isDoor(w) && Boolean(w.open) && !w.locked && !w.secret;

/** A door opened (it's no longer locked or secret: anyone can see through it) or closed. */
export const withOpen = (w: Wall, open: boolean): Wall => (open ? { ...w, open: true, locked: undefined, secret: undefined } : { ...w, open: undefined });
/** A door locked (it closes) or unlocked. */
export const withLocked = (w: Wall, locked: boolean): Wall => (locked ? { ...w, open: undefined, locked: true } : { ...w, locked: undefined });
/** A door made secret (it closes) or revealed. */
export const withSecret = (w: Wall, secret: boolean): Wall => (secret ? { ...w, open: undefined, secret: true } : { ...w, secret: undefined });

/** The middle of a door or a window. */
export function middle(w: Wall): Point {
  const a = w.points[0]!;
  const b = w.points[w.points.length - 1]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

const pieces = (w: Wall): Segment[] => w.points.slice(1).map((p, i) => [w.points[i]!, p]);

/** The point of a segment nearest to `p`. */
export function nearestOn(p: Point, [a, b]: Segment): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** How far off a wall's line (in map pixels) a door on it may lie. */
const ON_WALL = 1;

/** What's left of a wall's segment where no opening lies on it. */
function uncovered([a, b]: Segment, openings: Segment[]): Segment[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length) return [];
  const off = (p: Point) => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length;
  const along = (p: Point) => ((p.x - a.x) * dx + (p.y - a.y) * dy) / (length * length);
  const cuts = openings
    .filter((o) => off(o[0]) <= ON_WALL && off(o[1]) <= ON_WALL)
    .map((o) => [along(o[0]), along(o[1])].sort((x, y) => x - y) as [number, number])
    .filter(([from, to]) => to > 0 && from < 1)
    .sort((x, y) => x[0] - y[0]);
  if (!cuts.length) return [[a, b]];
  const at = (t: number): Point => ({ x: a.x + dx * t, y: a.y + dy * t });
  const out: Segment[] = [];
  let done = 0;
  for (const [from, to] of cuts) {
    if ((from - done) * length > 1e-6) out.push([done ? at(done) : a, at(from)]);
    done = Math.max(done, to);
  }
  if ((1 - done) * length > 1e-6) out.push([done ? at(done) : a, b]);
  return out;
}

/** One straight piece of what's in the way, and the wall, door or window it's part of. */
export type Barrier = { line: Segment; wall: Wall };

/** Worked out once per list of walls (a changed list is a new one). */
const known = new WeakMap<Wall[], { sight: Barrier[]; movement: Barrier[] }>();

/** What blocks sight and light (walls and closed doors), or movement (windows too). */
export function barriers(walls: Wall[], to: 'sight' | 'movement'): Barrier[] {
  let found = known.get(walls);
  if (!found) {
    const openings = walls.filter((w) => w.kind).flatMap(pieces);
    const all = walls.filter((w) => !isOpen(w)).flatMap((wall) => pieces(wall).flatMap((s) => (wall.kind ? [s] : uncovered(s, openings)).map((line): Barrier => ({ line, wall }))));
    found = { sight: all.filter((b) => b.wall.kind !== 'window'), movement: all };
    known.set(walls, found);
  }
  return found[to];
}

/**
 * How far along a step (0 to 1) it first touches a segment, once it has set
 * off; null if it doesn't. Touching an end counts: a step can't slip through
 * where two walls meet, or cut a wall's corner. So does running along on top
 * of a wall. Where the step starts doesn't count, so a token the GM put on a
 * wall can step off it.
 */
function touches(from: Point, to: Point, [a, b]: Segment): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const side = Math.hypot(sx, sy);
  if (!length || !side) return null;
  const setOff = 1e-6 / length;
  const den = dx * sy - dy * sx;
  if (Math.abs(den) > 1e-9 * length * side) {
    const t = ((a.x - from.x) * sy - (a.y - from.y) * sx) / den;
    const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / den;
    return t > setOff && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
  }
  // Side by side: only if they're on the same line, and meet.
  if (Math.abs((a.x - from.x) * dy - (a.y - from.y) * dx) / length > 1e-6) return null;
  const along = [a, b].map((p) => ((p.x - from.x) * dx + (p.y - from.y) * dy) / (length * length));
  const first = Math.min(...along);
  return Math.max(...along) > setOff && first <= 1 ? Math.max(first, setOff) : null;
}

/** The first wall, closed door or window a token's step would cross, or null: the way is clear. */
export function inTheWay(from: Point, to: Point, walls: Wall[]): Wall | null {
  let best: { t: number; wall: Wall } | null = null;
  for (const { line, wall } of barriers(walls, 'movement')) {
    const t = touches(from, to, line);
    if (t !== null && (!best || t < best.t)) best = { t, wall };
  }
  return best?.wall ?? null;
}

// ── What a player may do ──

/** Table Settings: players open and close doors, unless the GM turned it off. */
export const PLAYERS_OPEN_DOORS = true;

/** How many squares across a token of each size is. */
export const TOKEN_CELLS = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 } as const;

/** How near a token has to be to a door, from its edge, in feet. */
const REACH_FT = 5;

type Grid = { size: number; distance: number; unit: string };
type Hand = Point & { size: keyof typeof TOKEN_CELLS };

/** Whether a token can reach a door: within 5 ft of its edge (a square, on a grid not in feet), with no wall between. */
export function inReach(token: Hand, door: Wall, walls: Wall[], grid: Grid): boolean {
  const cells = /^(ft|feet|foot|')/i.test(grid.unit.trim()) ? REACH_FT / Math.max(0.1, grid.distance) : 1;
  const reach = grid.size * (TOKEN_CELLS[token.size] / 2 + cells) + 0.5;
  const nearest = pieces(door)
    .map((s) => nearestOn(token, s))
    .sort((p, q) => Math.hypot(p.x - token.x, p.y - token.y) - Math.hypot(q.x - token.x, q.y - token.y))[0];
  if (!nearest || Math.hypot(nearest.x - token.x, nearest.y - token.y) > reach) return false;
  const clear = (p: Point) =>
    !barriers(walls, 'movement').some((b) => {
      const t = touches(token, p, b.line);
      return t !== null && t < 1 - 1e-6;
    });
  return clear(nearest) || clear(middle(door));
}

/** What a player's try at a door comes to: it opens or closes, or why not ('none': there's no door there, as far as they know). */
export type DoorAnswer = 'ok' | 'none' | 'off' | 'far' | 'locked';

/** Whether a player may open or close a door: it's one they know of, Table Settings lets them, a token of theirs reaches it, and it isn't locked. */
export function playerDoor(door: Wall | undefined, at: { walls: Wall[]; grid: Grid; tokens: Hand[]; allowed: boolean }): DoorAnswer {
  if (!door || !isDoor(door) || door.secret) return 'none';
  if (!at.allowed) return 'off';
  if (!at.tokens.some((t) => inReach(t, door, at.walls, at.grid))) return 'far';
  return door.locked ? 'locked' : 'ok';
}

// ── What a player's window may change on a scene (main/table.ts) ──

type Rec = Record<string, unknown>;
type Records = Record<string, Rec | undefined>;
/** The campaign's own records, as last saved: what a player's change is checked against. */
export type TableRecords = { worlds?: Records; playScenes?: Records; tokens?: Records; pcs?: Records };

/** An account's tokens on a scene: the ones assigned to it, else (a party member's) its own character's. */
function tokensOf(records: TableRecords, sceneId: string, accountId: string): Hand[] {
  return Object.values(records.tokens ?? {}).filter((t): t is Rec & Hand => {
    if (!t || t.deletedAt || t.sceneId !== sceneId) return false;
    if (Array.isArray(t.assignees)) return t.assignees.includes(accountId);
    return t.kind === 'pc' && typeof t.refId === 'string' && records.pcs?.[t.refId]?.ownerAccountId === accountId;
  });
}

/**
 * A scene as a player's window sent it, down to what a player may change:
 * the turn order (ending their turn, their initiative), and doors they may
 * open or close, on the scene the table sees. Everything else stays as the
 * campaign has it. Null: there's no such scene (a player makes none).
 */
export function playerScene(records: TableRecords, sceneId: string, sent: Rec | null, accountId: string): Rec | null {
  const scene = records.playScenes?.[sceneId];
  if (!scene) return null;
  if (!sent) return scene;
  const world = records.worlds?.[scene.worldId as string];
  const tabletop = world?.tabletop as { live?: { sceneId: string } | null; frozen?: unknown; table?: { playersOpenDoors?: boolean } } | undefined;
  const out: Rec = { ...scene };
  if ('combat' in sent) out.combat = sent.combat;
  if (Array.isArray(scene.walls) && Array.isArray(sent.walls) && tabletop?.live?.sceneId === sceneId && !tabletop.frozen) {
    const walls = scene.walls as Wall[];
    const at = { walls, grid: scene.grid as Grid, tokens: tokensOf(records, sceneId, accountId), allowed: tabletop.table?.playersOpenDoors ?? PLAYERS_OPEN_DOORS };
    const wanted = new Map((sent.walls as Wall[]).map((w) => [w?.id, Boolean(w?.open)]));
    out.walls = walls.map((w) => (wanted.has(w.id) && wanted.get(w.id) !== isOpen(w) && playerDoor(w, at) === 'ok' ? withOpen(w, !isOpen(w)) : w));
  }
  if (typeof sent.updatedAt === 'string') out.updatedAt = sent.updatedAt;
  return out;
}
