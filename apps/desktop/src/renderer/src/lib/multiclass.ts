import type { ClassEntry, PlayerCharacter } from './model';

/**
 * multiclass.ts — a character's classes, whichever way their sheet keeps
 * them, and the hit dice they add up to. Pure; tests beside it. (What the
 * SRD's classes give a multiclass character is in compendium/multiclass.ts.)
 *
 * A character of one class keeps it in the sheet's own fields (className,
 * subclass, level…), as every sheet always has. With two or more, `classes`
 * lists them all, and those fields stay the first class's, with `level` the
 * total. So `classesOf` is the way to read them, and `withClasses` to write.
 */

/** What a sheet says about its classes. */
export type ClassFields = Pick<PlayerCharacter, 'className' | 'level'> & Partial<Pick<PlayerCharacter, 'subclass' | 'classId' | 'subclassId' | 'hitDie' | 'classes'>>;

export const isMulticlass = (pc: Partial<Pick<PlayerCharacter, 'classes'>>) => (pc.classes?.length ?? 0) > 1;

/**
 * A character's classes, the first one first (always at least one). The
 * sheet's own fields win: the first class is what they say it is, and levels
 * that don't add up to `level` (it was changed on its own) are made to, on
 * the first class, then off the last ones.
 */
export function classesOf(pc: ClassFields): ClassEntry[] {
  const first = { className: pc.className, subclass: pc.subclass ?? '', level: pc.level, classId: pc.classId, subclassId: pc.subclassId, hitDie: pc.hitDie };
  if (!isMulticlass(pc)) return [first];
  const list = pc.classes!.map((c) => ({ ...c, level: Math.max(1, c.level) }));
  list[0] = { ...first, level: list[0]!.level };
  let off = pc.level - totalLevel(list);
  if (off > 0) list[0].level += off;
  for (const c of [list[0], ...list.slice(1).reverse()]) {
    if (off >= 0) break;
    const less = Math.min(c.level - 1, -off);
    c.level -= less;
    off += less;
  }
  return list;
}

export const totalLevel = (classes: Pick<ClassEntry, 'level'>[]) => classes.reduce((sum, c) => sum + c.level, 0);

/** The sheet's fields for a list of classes: the first one's, the total level, and the list itself if there's more than one. */
export function withClasses(classes: ClassEntry[]): Pick<PlayerCharacter, 'className' | 'subclass' | 'level' | 'classId' | 'subclassId' | 'hitDie' | 'classes'> {
  const { className, subclass, classId, subclassId, hitDie } = classes[0]!;
  return { className, subclass, classId, subclassId, hitDie, level: totalLevel(classes), classes: classes.length > 1 ? classes : undefined };
}

/** "Fighter 3 / Wizard 2"; one class, "Fighter 3" (no class yet: just the level). */
export const classLine = (pc: ClassFields) =>
  classesOf(pc)
    .map((c) => `${c.className || (isMulticlass(pc) ? 'Unnamed' : '')} ${c.level}`.trim())
    .join(' / ');

/** The class after "Level 5 Human": "Fighter", or "Fighter 3 / Wizard 2". */
export const classNames = (pc: ClassFields) => (isMulticlass(pc) ? classLine(pc) : pc.className);

/** "Champion / Evocation": the subclasses they have. */
export const subclassLine = (pc: ClassFields) =>
  classesOf(pc)
    .map((c) => c.subclass)
    .filter(Boolean)
    .join(' / ');

// ── Hit dice ────────────────────────────────────────────────────────────

export type HitDice = { die: number; max: number; used: number };

/** Their hit dice, a pool for each size (two classes with the same die share one), the biggest first. */
export function hitDice(pc: ClassFields & Pick<PlayerCharacter, 'hitDiceUsed'>): HitDice[] {
  const pools = new Map<number, number>();
  for (const c of classesOf(pc)) pools.set(c.hitDie ?? 8, (pools.get(c.hitDie ?? 8) ?? 0) + c.level);
  return [...pools].sort(([a], [b]) => b - a).map(([die, max]) => ({ die, max, used: Math.max(0, Math.min(max, pc.hitDiceUsed?.[die] ?? 0)) }));
}

const asUsed = (pools: HitDice[]): Record<string, number> => Object.fromEntries(pools.filter((p) => p.used > 0).map((p) => [p.die, p.used]));

/** Sets how many dice of a size are spent (within what they have). */
export const setHitDiceUsed = (pc: ClassFields & Pick<PlayerCharacter, 'hitDiceUsed'>, die: number, used: number) =>
  asUsed(hitDice(pc).map((p) => (p.die === die ? { ...p, used: Math.max(0, Math.min(p.max, used)) } : p)));

/**
 * The spent hit dice left after a long rest: it gives back up to half of all
 * they have (at least one). Which come back is the player's choice; here the
 * biggest do first, and the sheet's boxes can be ticked otherwise.
 */
export function recoverHitDice(pc: Partial<ClassFields> & Pick<PlayerCharacter, 'hitDiceUsed'>): Record<string, number> {
  const pools = hitDice({ ...pc, className: pc.className ?? '', level: pc.level ?? 1 });
  let back = Math.max(1, Math.floor(pools.reduce((sum, p) => sum + p.max, 0) / 2));
  return asUsed(
    pools.map((p) => {
      const got = Math.min(p.used, back);
      back -= got;
      return { ...p, used: p.used - got };
    }),
  );
}
