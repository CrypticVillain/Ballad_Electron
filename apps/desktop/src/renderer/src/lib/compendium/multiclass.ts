import { classesOf, isMulticlass, withClasses, type ClassFields } from '@/lib/multiclass';
import { ABILITY_NAME, modifier, proficiencyBonus, SKILLS } from '@/lib/tabletop';
import type { Abilities, Ability, ClassEntry, Feature, PlayerCharacter, SpellInfo } from '@/lib/model';
import { baseName, CLASSES, classOf, slotsAt, type CharacterClass, type Trait } from './classes';

/**
 * multiclass.ts — the SRD 5.1's multiclassing rules, in our own words. Pure;
 * tests in lib/multiclass.test.ts.
 *
 *   Joining   a new class needs a 13 in its key abilities, and so do the
 *             classes they already have.
 *   Gaining   the new class's 1st-level features, and only some of its
 *             proficiencies (never its saves). Its hit points are a later
 *             level's: a roll or the average, not the die's most.
 *   Levels    features, subclasses and ability score improvements go by the
 *             level in the class; the proficiency bonus (and cantrips' dice)
 *             by the total.
 *   Slots     one casting class uses its own table. Several share the one
 *             table, at the full casters' levels plus half the paladin's and
 *             ranger's and a third of an Eldritch Knight's or Arcane
 *             Trickster's, each rounded down.
 *   Spells    known and prepared class by class, as if each were their only
 *             one; each is cast with the ability of the class it's from.
 *   Pact Magic  a warlock's slots are a pool of their own, back on a short
 *             rest. Either kind of slot casts any of their spells.
 *   Overlaps  Extra Attack from two classes doesn't add up (the most attacks
 *             count), a second Unarmored Defense isn't gained, and a second
 *             Channel Divinity brings its effects but no more uses.
 */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ── Joining a class ─────────────────────────────────────────────────────

/** The 13s a class needs: any one of these sets, all of its abilities. */
export const PREREQUISITES: Record<string, Ability[][]> = {
  barbarian: [['str']],
  bard: [['cha']],
  cleric: [['wis']],
  druid: [['wis']],
  fighter: [['str'], ['dex']],
  monk: [['dex', 'wis']],
  paladin: [['str', 'cha']],
  ranger: [['dex', 'wis']],
  rogue: [['dex']],
  sorcerer: [['cha']],
  warlock: [['cha']],
  wizard: [['int']],
};

/** "Strength 13 or Dexterity 13", "Dexterity 13 and Wisdom 13". */
export const prerequisiteText = (cls: Pick<CharacterClass, 'id'>) => (PREREQUISITES[cls.id] ?? []).map((all) => all.map((a) => `${ABILITY_NAME[a]} 13`).join(' and ')).join(' or ');

export const meetsPrerequisites = (cls: Pick<CharacterClass, 'id'>, scores: Abilities) => (PREREQUISITES[cls.id] ?? [[]]).some((all) => all.every((a) => scores[a] >= 13));

/** The classes whose prerequisites stop a character joining `to`: their own (they need them to leave) and the new one. Classes that aren't the SRD's have none. */
export const blockedBy = (classes: ClassEntry[], to: CharacterClass | undefined, scores: Abilities): CharacterClass[] =>
  [...classes.map((c) => classOf(c)), to].filter((c): c is CharacterClass => Boolean(c && !meetsPrerequisites(c, scores)));

const ALL_SKILLS = SKILLS.map((s) => s.name);

/** What a class trains a character in who joins it later (less than starting in it), and the skills to pick one from, if it gives one. */
export function multiclassProficiencies(cls: Pick<CharacterClass, 'id' | 'skillChoice'>): { proficiencies: string[]; skills: string[] } {
  const war = ['Simple Weapons', 'Martial Weapons'];
  const armor = ['Light Armor', 'Medium Armor', 'Shields'];
  const list: Record<string, string[]> = {
    barbarian: ['Shields', ...war],
    bard: ['Light Armor', 'One Musical Instrument'],
    cleric: armor,
    druid: armor,
    fighter: [...armor, ...war],
    monk: ['Simple Weapons', 'Shortswords'],
    paladin: [...armor, ...war],
    ranger: [...armor, ...war],
    rogue: ['Light Armor', "Thieves' Tools"],
    warlock: ['Light Armor', 'Simple Weapons'],
  };
  return { proficiencies: list[cls.id] ?? [], skills: cls.id === 'bard' ? ALL_SKILLS : cls.id === 'ranger' || cls.id === 'rogue' ? cls.skillChoice.from : [] };
}

/** A sheet's proficiencies with a new class's added on a line of their own: only what isn't there already. */
export function addProficiencies(text: string, cls: Pick<CharacterClass, 'id' | 'name' | 'skillChoice'>): string {
  const has = text.toLowerCase().replace(/’/g, "'");
  const fresh = multiclassProficiencies(cls).proficiencies.filter((p) => !has.includes(p.toLowerCase()) && !(/^(Light|Medium) Armor$/.test(p) && has.includes('all armor')));
  return fresh.length ? [text.trimEnd(), `${cls.name}: ${fresh.join(', ')}`].filter(Boolean).join('\n') : text;
}

// ── Features two classes both give ──────────────────────────────────────

/** How much of a shared feature this is: attacks past the first ("Extra Attack (2)"), uses ("Channel Divinity (2/rest)"). Null: not one that overlaps. */
function overlap(name: string): { of: string; amount: number } | null {
  const of = baseName(name);
  if (!['Extra Attack', 'Unarmored Defense', 'Channel Divinity'].includes(of)) return null;
  return { of, amount: of === 'Unarmored Defense' ? 1 : Number(/\((\d+)/.exec(name)?.[1] ?? 1) };
}

/**
 * A level's new features, with the ones another of their classes already gave
 * set apart (`had`: not to add), and the other classes' lesser ones a better
 * one takes the place of (`replaced`: a fighter's three attacks over a
 * paladin's two). With one class, nothing overlaps.
 */
export function settleFeatures<T extends { trait: Trait; source: string }>(traits: Feature[], gained: T[], others: ClassEntry[]): { gained: T[]; had: (T & { from: string })[]; replaced: string[] } {
  const theirs = traits.filter((f) => others.some((c) => same(c.className, f.source) || same(classOf(c)?.name ?? '', f.source)));
  const out: ReturnType<typeof settleFeatures<T>> = { gained: [], had: [], replaced: [] };
  for (const g of gained) {
    const o = overlap(g.trait.name);
    const rivals = o ? theirs.filter((f) => overlap(f.name)?.of === o.of) : [];
    const better = rivals.find((f) => overlap(f.name)!.amount >= o!.amount);
    if (better) out.had.push({ ...g, from: better.source });
    else {
      out.gained.push(g);
      out.replaced.push(...rivals.map((f) => f.id));
    }
  }
  return out;
}

// ── Spell slots ─────────────────────────────────────────────────────────

/** How a class casts: full, half and third casters share slots; a warlock's Pact Magic is its own; or not at all. */
export function casterKind(c: ClassEntry): 'full' | 'half' | 'third' | 'pact' | null {
  const id = classOf(c)?.id;
  if (id === 'warlock') return 'pact';
  if (id === 'paladin' || id === 'ranger') return 'half';
  if ((id === 'fighter' && same(c.subclass, 'Eldritch Knight')) || (id === 'rogue' && same(c.subclass, 'Arcane Trickster'))) return 'third';
  return classOf(c)?.spellcasting ? 'full' : null;
}

/** Whether they cast from this class yet: a paladin or ranger from 2nd level, a third caster from 3rd. */
export const castsYet = (c: ClassEntry) => {
  const kind = casterKind(c);
  return kind !== null && c.level >= (kind === 'half' ? 2 : kind === 'third' ? 3 : 1);
};

/** The ability a class casts with, or null. */
export const castingAbility = (c: ClassEntry): Ability | null => (casterKind(c) === 'third' ? 'int' : (classOf(c)?.spellcasting ?? null));

/** The level several casting classes share the slot table at. */
export const casterLevel = (classes: ClassEntry[]) =>
  classes.filter(castsYet).reduce((sum, c) => {
    const kind = casterKind(c);
    return sum + (kind === 'full' ? c.level : kind === 'half' ? Math.floor(c.level / 2) : kind === 'third' ? Math.floor(c.level / 3) : 0);
  }, 0);

// The shared table is every full caster's own.
const fullSlots = (level: number) => CLASSES.find((c) => c.id === 'wizard')!.levels[Math.min(20, level) - 1]!.slots!;

/** The slots a set of classes gives, levels 1-9 (null: none of them shares any), and the warlock's Pact Magic beside them. */
export function multiclassSlots(classes: ClassEntry[]): { slots: number[] | null; pact: { level: number; max: number } | null } {
  const sharing = classes.filter((c) => castsYet(c) && casterKind(c) !== 'pact');
  const only = sharing[0];
  const slots = !only
    ? null
    : sharing.length > 1
      ? fullSlots(casterLevel(classes))
      : casterKind(only) === 'third'
        ? fullSlots(Math.ceil(only.level / 3)) // An Eldritch Knight's own table: a full caster's, three times slower.
        : classOf(only)!.levels[Math.min(20, only.level) - 1]!.slots;
  const warlock = classes.find((c) => casterKind(c) === 'pact');
  const row = warlock ? (classOf(warlock)!.levels[Math.min(20, warlock.level) - 1]!.slots ?? []) : [];
  const at = row.findIndex((n) => n > 0);
  return { slots, pact: at < 0 ? null : { level: at + 1, max: row[at]! } };
}

type SlotFields = Pick<PlayerCharacter, 'slots' | 'pact'>;

/**
 * A sheet's slots once their classes are `next`, keeping what's spent. Slots
 * set by hand stay where the SRD has nothing to say (no casting class) and
 * are never lowered beside a class that isn't the SRD's. A lone warlock's
 * slots are in `slots`: they move to `pact` with a second class, and back.
 */
export function slotsFor(pc: ClassFields & SlotFields, next: ClassEntry[]): SlotFields {
  const spentAt = (i: number) => pc.slots[i]?.[1] ?? 0;
  const was = classesOf(pc);
  const loneWarlock = !pc.pact && was.length === 1 && casterKind(was[0]!) === 'pact';
  const byHand = next.some((c) => !classOf(c));
  // What a class no longer there gave goes with it.
  const kept = byHand || !(loneWarlock || multiclassSlots(was).slots);
  if (next.length === 1) {
    const used = pc.slots.map(([max, n], i) => [kept ? max : 0, n + (i + 1 === pc.pact?.level ? pc.pact.used : 0)] as [number, number]);
    return { slots: slotsAt(classOf(next[0]!), next[0]!.level, used), pact: undefined };
  }
  const { slots, pact } = multiclassSlots(next);
  return {
    slots: Array.from({ length: 9 }, (_, i) => {
      const had = kept && !loneWarlock ? (pc.slots[i]?.[0] ?? 0) : 0;
      const max = slots ? (byHand ? Math.max(slots[i]!, had) : slots[i]!) : had;
      return [max, loneWarlock ? 0 : Math.min(spentAt(i), max)] as [number, number];
    }),
    pact: pact ? { ...pact, used: Math.min(pact.max, pc.pact?.used ?? (loneWarlock ? pc.slots.reduce((n, [, used]) => n + used, 0) : 0)) } : undefined,
  };
}

/** Every sheet field that follows from a change of classes (hit dice filled in from the SRD's where a sheet has none). `slots`: work out the slots too. */
export function changeClasses(pc: PlayerCharacter, next: ClassEntry[], slots = true): Partial<PlayerCharacter> {
  const filled = next.map((c) => ({ ...c, hitDie: c.hitDie ?? classOf(c)?.hitDie ?? 8 }));
  const caster = filled.find(castsYet);
  return { ...withClasses(filled), ...(slots ? slotsFor(pc, filled) : {}), ...(!pc.spellcasting && filled.length > 1 && caster ? { spellcasting: castingAbility(caster) } : {}) };
}

// ── Whose spell it is ───────────────────────────────────────────────────

type Known = { className?: string };
/** The spell list a class learns from (a third caster's is the wizard's). */
export const spellListOf = (c: ClassEntry) => (casterKind(c) === 'third' ? 'Wizard' : (classOf(c)?.name ?? c.className));

/**
 * Which of a multiclass character's classes a spell is from: the one it was
 * learned with, else (a sheet from before that was kept) the first of their
 * casting classes with it on its list. Undefined with one class, or if none fits.
 */
export function spellClass(pc: ClassFields, spell: Known, info?: Pick<SpellInfo, 'classes'>): ClassEntry | undefined {
  if (!isMulticlass(pc)) return undefined;
  const classes = classesOf(pc);
  const learned = spell.className ? classes.find((c) => same(c.className, spell.className!)) : undefined;
  return learned ?? classes.find((c) => castingAbility(c) && info?.classes.includes(spellListOf(c)));
}

/** The ability that casts a spell: its class's; with one class (or none that fits), the sheet's own. */
export function spellAbility(pc: ClassFields & Pick<PlayerCharacter, 'spellcasting'>, spell: Known, info?: Pick<SpellInfo, 'classes'>): Ability | null {
  const from = spellClass(pc, spell, info);
  return (from && castingAbility(from)) ?? pc.spellcasting ?? null;
}

/** The class to note on a spell being learned: the only one that casts, or the first of theirs with it on its list. */
export function learnedFrom(pc: ClassFields, info?: Pick<SpellInfo, 'classes'>): string | undefined {
  const casting = classesOf(pc).filter((c) => castingAbility(c));
  return (casting.find((c) => info?.classes.includes(spellListOf(c))) ?? (casting.length === 1 ? casting[0] : undefined))?.className;
}

/** A multiclass character's spellcasting, class by class: ability, save DC and attack; the sheet's own casting ability too, if none of them uses it. */
export function castersOf(pc: ClassFields & Pick<PlayerCharacter, 'abilities' | 'spellcasting'>): { name: string; ability: Ability; dc: number; attack: number }[] {
  const line = (name: string, ability: Ability) => {
    const attack = proficiencyBonus(pc.level) + modifier(pc.abilities[ability]);
    return { name, ability, dc: 8 + attack, attack };
  };
  const list = classesOf(pc).filter(castsYet).map((c) => line(c.className, castingAbility(c)!));
  return pc.spellcasting && !list.some((c) => c.ability === pc.spellcasting) ? [...list, line('Other Spells', pc.spellcasting)] : list;
}

/** The slots a spell of this level can be cast with, lowest first (at the same level Pact Magic first: it's back sooner). */
export function slotChoices(pc: SlotFields, level: number): { key: string; level: number; pact: boolean }[] {
  return [
    ...(pc.pact && pc.pact.used < pc.pact.max ? [{ key: 'pact', level: pc.pact.level, pact: true }] : []),
    ...pc.slots.flatMap(([max, used], i) => (used < max ? [{ key: String(i + 1), level: i + 1, pact: false }] : [])),
  ]
    .filter((s) => s.level >= level)
    .sort((a, b) => a.level - b.level);
}
