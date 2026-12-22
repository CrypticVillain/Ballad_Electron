import { classesOf, isMulticlass, withClasses, type ClassFields } from '@/lib/multiclass';
import { ABILITY_NAME, modifier, proficiencyBonus, SKILLS } from '@/lib/tabletop';
import type { Abilities, Ability, ClassEntry, Feature, PlayerCharacter, SpellInfo } from '@/lib/model';
import type { MulticlassRules } from '@/lib/rulesets/types';
import { baseName, CLASSES, classOf, type CharacterClass, type Trait } from './classes';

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
 *
 * The rules are made by `makeMulticlass` from a ruleset's classes and its
 * few differences (MulticlassConfig): the 2014 rules' are this module's own
 * exports; the 2024 rules' (lib/rulesets/srd52/multiclass.ts) round a
 * Paladin's and Ranger's half up and have them cast from level 1.
 */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What differs between rulesets' multiclassing. */
export type MulticlassConfig = {
  /** The ruleset's classes (a wizard's slots are the shared table) and how a sheet's class is found among them. */
  classes: readonly CharacterClass[];
  classOf: (c: Pick<ClassEntry, 'classId' | 'className'>) => CharacterClass | undefined;
  /** The 13s a class needs: any one of these sets, all of its abilities. */
  prerequisites: Record<string, Ability[][]>;
  /** What a class trains a character in who joins it later. */
  proficiencies: Record<string, string[]>;
  /** The classes that give a skill on joining: any skill, or one of the class's list. */
  skills: Record<string, 'any' | 'class'>;
  /** Half casters (Paladin, Ranger) and third casters (Eldritch Knight, Arcane Trickster): how their levels count toward the shared table, and the class level they cast from. */
  half: { round: 'up' | 'down'; from: number };
  third: { round: 'up' | 'down'; from: number };
  /** The features a second class doesn't give again (2014: Extra Attack, Unarmored Defense, Channel Divinity's uses); default, the 2014 rules'. */
  overlaps?: readonly string[];
};

/** The 2014 rules' (SRD 5.1's) 13s, by class. The 2024 rules' are the same (each class's primary ability). */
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

const ALL_SKILLS = SKILLS.map((s) => s.name);

/** How much of a shared feature this is: attacks past the first ("Extra Attack (2)"), uses ("Channel Divinity (2/rest)"). Null: not one that overlaps. */
function overlap(name: string, overlaps: readonly string[] = ['Extra Attack', 'Unarmored Defense', 'Channel Divinity']): { of: string; amount: number } | null {
  const of = baseName(name);
  if (!overlaps.includes(of)) return null;
  return { of, amount: of === 'Unarmored Defense' ? 1 : Number(/\((\d+)/.exec(name)?.[1] ?? 1) };
}

/** A ruleset's multiclassing rules (MulticlassRules), from its classes and differences. */
export function makeMulticlass(cfg: MulticlassConfig): MulticlassRules {
  const { classOf } = cfg;
  const prerequisiteText = (cls: Pick<CharacterClass, 'id'>) => (cfg.prerequisites[cls.id] ?? []).map((all) => all.map((a) => `${ABILITY_NAME[a]} 13`).join(' and ')).join(' or ');
  const meetsPrerequisites = (cls: Pick<CharacterClass, 'id'>, scores: Abilities) => (cfg.prerequisites[cls.id] ?? [[]]).some((all) => all.every((a) => scores[a] >= 13));
  /** The classes whose prerequisites stop a character joining `to`: their own (they need them to leave) and the new one. Classes that aren't the ruleset's have none. */
  const blockedBy = (classes: ClassEntry[], to: CharacterClass | undefined, scores: Abilities): CharacterClass[] =>
    [...classes.map((c) => classOf(c)), to].filter((c): c is CharacterClass => Boolean(c && !meetsPrerequisites(c, scores)));

  /** What a class trains a character in who joins it later (less than starting in it), and the skills to pick one from, if it gives one. */
  const multiclassProficiencies = (cls: Pick<CharacterClass, 'id' | 'skillChoice'>): { proficiencies: string[]; skills: string[] } => {
    const skill = cfg.skills[cls.id];
    return { proficiencies: cfg.proficiencies[cls.id] ?? [], skills: skill === 'any' ? ALL_SKILLS : skill === 'class' ? cls.skillChoice.from : [] };
  };

  /** A sheet's proficiencies with a new class's added on a line of their own: only what isn't there already. */
  const addProficiencies = (text: string, cls: Pick<CharacterClass, 'id' | 'name' | 'skillChoice'>): string => {
    const has = text.toLowerCase().replace(/’/g, "'");
    const fresh = multiclassProficiencies(cls).proficiencies.filter((p) => !has.includes(p.toLowerCase()) && !(/^(Light|Medium) Armor$/.test(p) && has.includes('all armor')));
    return fresh.length ? [text.trimEnd(), `${cls.name}: ${fresh.join(', ')}`].filter(Boolean).join('\n') : text;
  };

  /**
   * A level's new features, with the ones another of their classes already gave
   * set apart (`had`: not to add), and the other classes' lesser ones a better
   * one takes the place of (`replaced`: a fighter's three attacks over a
   * paladin's two). With one class, nothing overlaps.
   */
  function settleFeatures<T extends { trait: Trait; source: string }>(traits: Feature[], gained: T[], others: ClassEntry[]): { gained: T[]; had: (T & { from: string })[]; replaced: string[] } {
    const theirs = traits.filter((f) => others.some((c) => same(c.className, f.source) || same(classOf(c)?.name ?? '', f.source)));
    const out: { gained: T[]; had: (T & { from: string })[]; replaced: string[] } = { gained: [], had: [], replaced: [] };
    for (const g of gained) {
      const o = overlap(g.trait.name, cfg.overlaps);
      const rivals = o ? theirs.filter((f) => overlap(f.name, cfg.overlaps)?.of === o.of) : [];
      const better = rivals.find((f) => overlap(f.name, cfg.overlaps)!.amount >= o!.amount);
      if (better) out.had.push({ ...g, from: better.source });
      else {
        out.gained.push(g);
        out.replaced.push(...rivals.map((f) => f.id));
      }
    }
    return out;
  }

  /** How a class casts: full, half and third casters share slots; a warlock's Pact Magic is its own; or not at all. */
  const casterKind = (c: ClassEntry): 'full' | 'half' | 'third' | 'pact' | null => {
    const id = classOf(c)?.id;
    if (id === 'warlock') return 'pact';
    if (id === 'paladin' || id === 'ranger') return 'half';
    if ((id === 'fighter' && same(c.subclass, 'Eldritch Knight')) || (id === 'rogue' && same(c.subclass, 'Arcane Trickster'))) return 'third';
    return classOf(c)?.spellcasting ? 'full' : null;
  };

  /** Whether they cast from this class yet: a half caster from its `half.from` level (2014: 2nd), a third caster from 3rd. */
  const castsYet = (c: ClassEntry) => {
    const kind = casterKind(c);
    return kind !== null && c.level >= (kind === 'half' ? cfg.half.from : kind === 'third' ? cfg.third.from : 1);
  };

  const castingAbility = (c: ClassEntry): Ability | null => (casterKind(c) === 'third' ? 'int' : (classOf(c)?.spellcasting ?? null));

  const part = (level: number, by: number, round: 'up' | 'down') => (round === 'up' ? Math.ceil(level / by) : Math.floor(level / by));
  /** The level several casting classes share the slot table at. */
  const casterLevel = (classes: ClassEntry[]) =>
    classes.filter(castsYet).reduce((sum, c) => {
      const kind = casterKind(c);
      return sum + (kind === 'full' ? c.level : kind === 'half' ? part(c.level, 2, cfg.half.round) : kind === 'third' ? part(c.level, 3, cfg.third.round) : 0);
    }, 0);

  // The shared table is every full caster's own.
  const fullSlots = (level: number) => cfg.classes.find((c) => c.id === 'wizard')!.levels[Math.max(1, Math.min(20, level)) - 1]!.slots!;

  /** The slots a set of classes gives, levels 1-9 (null: none of them shares any), and the warlock's Pact Magic beside them. */
  const multiclassSlots = (classes: ClassEntry[]): { slots: number[] | null; pact: { level: number; max: number } | null } => {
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
  };

  /**
   * A sheet's slots once their classes are `next`, keeping what's spent: one
   * class or several, the same rules (a warlock's are always Pact Magic, never
   * spell slots). Slots set by hand stay where the rules have nothing to say (no
   * casting class) and are never lowered beside a class that isn't the ruleset's.
   */
  const slotsFor = (pc: ClassFields & SlotFields, next: ClassEntry[]): SlotFields => {
    const byHand = next.some((c) => !classOf(c));
    // What a class no longer there gave goes with it; slots no class of the ruleset gave stay.
    const kept = byHand || !multiclassSlots(classesOf(pc)).slots;
    const { slots, pact } = multiclassSlots(next);
    return {
      slots: Array.from({ length: 9 }, (_, i) => {
        const had = kept ? (pc.slots[i]?.[0] ?? 0) : 0;
        const max = slots ? (byHand ? Math.max(slots[i]!, had) : slots[i]!) : had;
        return [max, Math.min(pc.slots[i]?.[1] ?? 0, max)] as [number, number];
      }),
      pact: pact ? { ...pact, used: Math.min(pact.max, pc.pact?.used ?? 0) } : undefined,
    };
  };

  /** Every sheet field that follows from a change of classes (hit dice filled in from the ruleset's where a sheet has none). `slots`: work out the slots too. */
  const changeClasses = (pc: PlayerCharacter, next: ClassEntry[], slots = true): Partial<PlayerCharacter> => {
    const filled = next.map((c) => ({ ...c, hitDie: c.hitDie ?? classOf(c)?.hitDie ?? 8 }));
    const caster = filled.find(castsYet);
    return { ...withClasses(filled), ...(slots ? slotsFor(pc, filled) : {}), ...(!pc.spellcasting && filled.length > 1 && caster ? { spellcasting: castingAbility(caster) } : {}) };
  };

  /** The spell list a class learns from (a third caster's is the wizard's). */
  const spellListOf = (c: ClassEntry) => (casterKind(c) === 'third' ? 'Wizard' : (classOf(c)?.name ?? c.className));

  /**
   * Which of a multiclass character's classes a spell is from: the one it was
   * learned with, else (a sheet from before that was kept) the first of their
   * casting classes with it on its list. Undefined with one class, or if none fits.
   */
  const spellClass = (pc: ClassFields, spell: Known, info?: Pick<SpellInfo, 'classes'>): ClassEntry | undefined => {
    if (!isMulticlass(pc)) return undefined;
    const classes = classesOf(pc);
    const learned = spell.className ? classes.find((c) => same(c.className, spell.className!)) : undefined;
    return learned ?? classes.find((c) => castingAbility(c) && info?.classes.includes(spellListOf(c)));
  };

  /** The ability that casts a spell: its class's; with one class (or none that fits), the sheet's own. */
  const spellAbility = (pc: ClassFields & Pick<PlayerCharacter, 'spellcasting'>, spell: Known, info?: Pick<SpellInfo, 'classes'>): Ability | null => {
    const from = spellClass(pc, spell, info);
    return (from && castingAbility(from)) ?? pc.spellcasting ?? null;
  };

  /** The class to note on a spell being learned: the only one that casts, or the first of theirs with it on its list. */
  const learnedFrom = (pc: ClassFields, info?: Pick<SpellInfo, 'classes'>): string | undefined => {
    const casting = classesOf(pc).filter((c) => castingAbility(c));
    return (casting.find((c) => info?.classes.includes(spellListOf(c))) ?? (casting.length === 1 ? casting[0] : undefined))?.className;
  };

  /** A multiclass character's spellcasting, class by class: ability, save DC and attack; the sheet's own casting ability too, if none of them uses it. */
  const castersOf = (pc: ClassFields & Pick<PlayerCharacter, 'abilities' | 'spellcasting'>): { name: string; ability: Ability; dc: number; attack: number }[] => {
    const line = (name: string, ability: Ability) => {
      const attack = proficiencyBonus(pc.level) + modifier(pc.abilities[ability]);
      return { name, ability, dc: 8 + attack, attack };
    };
    const list = classesOf(pc).filter(castsYet).map((c) => line(c.className, castingAbility(c)!));
    return pc.spellcasting && !list.some((c) => c.ability === pc.spellcasting) ? [...list, line('Other Spells', pc.spellcasting)] : list;
  };

  return { prerequisiteText, meetsPrerequisites, blockedBy, multiclassProficiencies, addProficiencies, settleFeatures, casterKind, castsYet, castingAbility, casterLevel, multiclassSlots, slotsFor, changeClasses, spellListOf, spellClass, spellAbility, learnedFrom, castersOf };
}

type SlotFields = Pick<PlayerCharacter, 'slots' | 'pact'>;
type Known = { className?: string };

const WAR = ['Simple Weapons', 'Martial Weapons'];
const ARMOR = ['Light Armor', 'Medium Armor', 'Shields'];

/** The 2014 rules' (SRD 5.1's) multiclassing. */
export const SRD51_MULTICLASS = makeMulticlass({
  classes: CLASSES,
  classOf,
  prerequisites: PREREQUISITES,
  proficiencies: {
    barbarian: ['Shields', ...WAR],
    bard: ['Light Armor', 'One Musical Instrument'],
    cleric: ARMOR,
    druid: ARMOR,
    fighter: [...ARMOR, ...WAR],
    monk: ['Simple Weapons', 'Shortswords'],
    paladin: [...ARMOR, ...WAR],
    ranger: [...ARMOR, ...WAR],
    rogue: ['Light Armor', "Thieves' Tools"],
    warlock: ['Light Armor', 'Simple Weapons'],
  },
  skills: { bard: 'any', ranger: 'class', rogue: 'class' },
  half: { round: 'down', from: 2 },
  third: { round: 'down', from: 3 },
});

export const {
  prerequisiteText,
  meetsPrerequisites,
  blockedBy,
  multiclassProficiencies,
  addProficiencies,
  settleFeatures,
  casterKind,
  castsYet,
  castingAbility,
  casterLevel,
  multiclassSlots,
  slotsFor,
  changeClasses,
  spellListOf,
  spellClass,
  spellAbility,
  learnedFrom,
  castersOf,
} = SRD51_MULTICLASS;

/** The slots a spell of this level can be cast with, lowest first (at the same level Pact Magic first: it's back sooner). */
export function slotChoices(pc: SlotFields, level: number): { key: string; level: number; pact: boolean }[] {
  return [
    ...(pc.pact && pc.pact.used < pc.pact.max ? [{ key: 'pact', level: pc.pact.level, pact: true }] : []),
    ...pc.slots.flatMap(([max, used], i) => (used < max ? [{ key: String(i + 1), level: i + 1, pact: false }] : [])),
  ]
    .filter((s) => s.level >= level)
    .sort((a, b) => a.level - b.level);
}
