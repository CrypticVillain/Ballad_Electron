import type { Background, CharacterClass, Draft, Species, Trait } from '@/lib/compendium/classes';
import type { Built, Candidate, Difficulty, Pick as EncounterPick, Rating } from '@/lib/encounterMath';
import type { ClassFields } from '@/lib/multiclass';
import type { Abilities, Ability, ClassEntry, Feature, ItemInfo, PlayerCharacter, SpellInfo } from '@/lib/model';
import type { RulesetId } from './ids';

/**
 * types.ts — the shape every ruleset fills (lib/rulesets/index.ts explains
 * which is which). Screens and rules helpers read the rules through a
 * `Ruleset`, never through a module's globals, so a campaign under the 2014
 * rules and one under the 2024 rules can sit side by side.
 *
 * The content types (CharacterClass, Species, Background, Trait, Draft) are
 * the compendium's (lib/compendium/classes.ts): a ruleset's data must fit them.
 */

/** The steps of the character creator, in the order a ruleset lists them. 'spells' shows only for a caster. */
export type CreationStep = 'basics' | 'species' | 'class' | 'background' | 'abilities' | 'equipment' | 'spells' | 'review';

/** A feat: its name and words, and what it needs (2024: an Origin, General, Fighting Style or Epic Boon feat). */
export type Feat = Trait & { category?: string; prerequisite?: string; repeatable?: boolean };

/** Every feature and trait of a ruleset's classes, subclasses, species and backgrounds, for picking one onto a sheet. */
export type FeatureEntry = Trait & { source: string; level?: number; group: 'Class' | 'Subclass' | 'Species' | 'Background' | 'Feat' };

/**
 * One of a warlock's Eldritch Invocation options (lib/rulesets/warlock.ts).
 * `level`: the warlock level it needs; `requires`: a feature they must have
 * (another invocation, or a 2014 Pact Boon: "Pact of the Blade"); `cantrip`:
 * a cantrip they must know ('damage': a warlock cantrip that deals damage,
 * 'attack': one that deals it with an attack roll, else a name: "Eldritch
 * Blast"), and which the invocation improves; `spell`: a spell it casts
 * without a slot (`uses` times per long rest, else at will); `learns`: a
 * spell it adds to their list (cast with a slot, once per long rest).
 */
export type Invocation = Trait & { level: number; requires?: string; cantrip?: string; repeatable?: boolean; spell?: string; uses?: number; learns?: string };

/** A 2014 warlock's Pact Boon (level 3): its words, a spell it adds to their list, cantrips from any class's list it gives. */
export type PactBoon = Trait & { learns?: string; cantrips?: number };

/** How a class casts: full, half and third casters share slots; Pact Magic is its own; or not at all. */
export type CasterKind = 'full' | 'half' | 'third' | 'pact' | null;

/** The hooks a ruleset can still borrow from another (Ruleset.fallbacks): one per group below. */
export type RulesetHook =
  | 'classes'
  | 'species'
  | 'backgrounds'
  | 'feats'
  | 'features'
  | 'conditions'
  | 'proficiency'
  | 'spellcasting'
  | 'multiclass'
  | 'creation'
  | 'encounters'
  | 'play';

/** Joining and holding several classes (lib/compendium/multiclass.ts for the SRD 5.1's). */
export interface MulticlassRules {
  /** "Strength 13 or Dexterity 13": what joining the class needs, in words. */
  prerequisiteText(cls: Pick<CharacterClass, 'id'>): string;
  meetsPrerequisites(cls: Pick<CharacterClass, 'id'>, scores: Abilities): boolean;
  /** The classes (theirs and the new one) whose prerequisites stop them joining `to`. */
  blockedBy(classes: ClassEntry[], to: CharacterClass | undefined, scores: Abilities): CharacterClass[];
  /** What a class trains a character in who joins it later, and skills to pick one from. */
  multiclassProficiencies(cls: Pick<CharacterClass, 'id' | 'skillChoice'>): { proficiencies: string[]; skills: string[] };
  /** A sheet's proficiencies text with a joined class's added. */
  addProficiencies(text: string, cls: Pick<CharacterClass, 'id' | 'name' | 'skillChoice'>): string;
  /** A level's features, with the ones another class already gave set apart, and lesser ones replaced. */
  settleFeatures<T extends { trait: Trait; source: string }>(traits: Feature[], gained: T[], others: ClassEntry[]): { gained: T[]; had: (T & { from: string })[]; replaced: string[] };
  casterKind(c: ClassEntry): CasterKind;
  /** Whether they cast from this class yet at its level. */
  castsYet(c: ClassEntry): boolean;
  castingAbility(c: ClassEntry): Ability | null;
  /** The level several casting classes share the slot table at. */
  casterLevel(classes: ClassEntry[]): number;
  /** The slots a set of classes gives (null: none shares any), and Pact Magic beside them. */
  multiclassSlots(classes: ClassEntry[]): { slots: number[] | null; pact: { level: number; max: number } | null };
  /** A sheet's slots once its classes are `next`, keeping what's spent. */
  slotsFor(pc: ClassFields & Pick<PlayerCharacter, 'slots' | 'pact'>, next: ClassEntry[]): Pick<PlayerCharacter, 'slots' | 'pact'>;
  /** Every sheet field that follows from a change of classes. */
  changeClasses(pc: PlayerCharacter, next: ClassEntry[], slots?: boolean): Partial<PlayerCharacter>;
  /** The spell list a class learns from ("Wizard"). */
  spellListOf(c: ClassEntry): string;
  spellClass(pc: ClassFields, spell: { className?: string }, info?: Pick<SpellInfo, 'classes'>): ClassEntry | undefined;
  spellAbility(pc: ClassFields & Pick<PlayerCharacter, 'spellcasting'>, spell: { className?: string }, info?: Pick<SpellInfo, 'classes'>): Ability | null;
  learnedFrom(pc: ClassFields, info?: Pick<SpellInfo, 'classes'>): string | undefined;
  castersOf(pc: ClassFields & Pick<PlayerCharacter, 'abilities' | 'spellcasting'>): { name: string; ability: Ability; dc: number; attack: number }[];
}

/** The character creator: its steps, where ability bonuses come from, and how a draft becomes a sheet. */
export interface CreationRules {
  steps: readonly CreationStep[];
  /** 2014: a species' bonuses (+2/+1 by species). 2024: the background's three abilities (+2/+1 or +1/+1/+1). */
  abilityBonuses: 'species' | 'background';
  emptyDraft(worldId: string | null): Draft;
  draftSpecies(d: Draft): Species | undefined;
  draftClass(d: Draft): CharacterClass | undefined;
  draftBackground(d: Draft): Background | undefined;
  /** The ability bonuses the draft's picks give, by ability. */
  abilityBonusesOf(d: Draft): Abilities;
  finalScores(d: Draft): Abilities;
  draftSkills(d: Draft): string[];
  draftEquipment(d: Draft): { name: string; qty: number }[];
  /** The sheet a draft makes (`item` finds an item by name). The caller stamps `ruleset`. */
  buildCharacter(d: Draft, item: (name: string) => ItemInfo | undefined): Partial<PlayerCharacter>;
  /** A species and class to a level, without the creator (sample parties). */
  srdBuild(speciesId: string, subraceId: string | null, classId: string, level: number, scores: Abilities, srdSubclass: boolean): Pick<PlayerCharacter, 'traits' | 'speciesId' | 'classId' | 'subclassId' | 'hitDie'>;
}

/**
 * How hard a fight is (lib/encounterMath.ts): the 2024 rules' XP budgets
 * (Low, Moderate, High), or the 2014 rules' thresholds (Easy, Medium, Hard,
 * Deadly) against the creatures' XP times a multiplier for their number.
 */
export interface EncounterRules {
  /** The difficulties to build to, easiest first. */
  difficulties: readonly Difficulty[];
  /** The ratings a fight can get, easiest first (trivial, then `difficulties`, then beyond if the rules have one). */
  ratings: readonly Rating[];
  ratingLabel: Readonly<Record<Rating, string>>;
  crXp(cr: string): number;
  /** The creatures' XP, added up (what a party earns for them). */
  xpOf(picks: EncounterPick[], crOf: (id: string) => string | undefined): number;
  partyBudget(levels: number[]): Record<Difficulty, number>;
  /** A fight's XP to rate against the budget (2014: times the multiplier for how many creatures, by party size; 2024: as is). */
  adjustedXp(picks: EncounterPick[], crOf: (id: string) => string | undefined, partySize: number): { xp: number; adjusted: number; multiplier: number };
  rate(xp: number, budget: Record<Difficulty, number>): Rating;
  /** A fight rated for a party: its XP, what's rated, and how hard. */
  rateFight(picks: EncounterPick[], crOf: (id: string) => string | undefined, levels: number[]): { xp: number; adjusted: number; multiplier: number; rating: Rating };
  buildEncounter(pool: Candidate[], levels: number[], difficulty: Difficulty, rng?: () => number): Built | null;
}

/** A d20 test, as the conditions and exhaustion touch it. */
export type D20Test = 'attack' | 'check' | 'save' | 'initiative';
export type RollEdge = 'advantage' | 'disadvantage';

/**
 * What a condition does to the one who has it, where Ballad applies it (Play's
 * rolls, speed, actions). Anything else stays in its words (conditionText).
 */
export type ConditionEffect = {
  /** Their own attack rolls, ability checks (and initiative, a Dexterity check), saves. */
  attacks?: RollEdge;
  checks?: RollEdge;
  saves?: Partial<Record<Ability, RollEdge>>;
  /** Initiative on its own (2024: Invisible has Advantage; Incapacitated, Disadvantage). */
  initiative?: RollEdge;
  /** Saves they fail without rolling. */
  failSaves?: Ability[];
  /** Speed 0. */
  speedZero?: boolean;
  /** No actions or reactions (2024: no Bonus Actions either). */
  incapacitated?: boolean;
  /** Other conditions it brings with it (Paralyzed: Incapacitated). */
  includes?: string[];
  /** A short reminder of what's left to the table ("only against targets other than the grappler"). */
  note?: string;
};

/** Exhaustion, which comes in levels (1-6; 6 is death). */
export interface ExhaustionRules {
  readonly max: number;
  /** What each level (1-6) does, in words. */
  readonly levels: readonly string[];
  /** What's taken off every d20 test at a level (2024: 2 a level; 2014: none). */
  d20Penalty(level: number): number;
  /** Advantage or disadvantage at a level on a kind of test (2014: checks at 1, attacks and saves at 3). */
  edge(level: number, test: D20Test): RollEdge | null;
  /** Their speed at a level (2024: 5 feet less a level; 2014: halved at 2, 0 at 5). */
  speed(level: number, base: number): number;
  /** 2014, level 4: the hit point maximum is halved. */
  halvesHpMax(level: number): boolean;
}

/** The properties a weapon's mastery can be (2024). */
export const MASTERY_PROPERTIES = ['Cleave', 'Graze', 'Nick', 'Push', 'Sap', 'Slow', 'Topple', 'Vex'] as const;
export type MasteryProperty = (typeof MASTERY_PROPERTIES)[number];

/** Weapon Mastery (2024): which weapon has which property, and what each does. */
export interface WeaponMasteryRules {
  /** A weapon's mastery property, by name ("Longsword" → 'Sap'; "Longsword +1" too). */
  masteryOf(weapon: string): MasteryProperty | undefined;
  /** The rules' weapon a name is ("Frost Brand (Greatsword)" → "Greatsword"), if any. */
  weaponOf(name: string): string | undefined;
  /** The ability a weapon attacks with (Dexterity for a ranged one, the better for a Finesse one, else Strength). */
  attackAbility(weapon: string, abilities: Abilities): Ability;
  /** What each property does, in words. */
  readonly text: Readonly<Record<MasteryProperty, string>>;
}

/** The rules of play that differ between editions, apart from the character build. */
export interface PlayRules {
  /** 'Heroic Inspiration' (2024) or 'Inspiration' (2014): the sheet's label, and what it does. */
  readonly inspiration: { label: string; text: string };
  /** What a critical hit does, in words (both editions double the attack's damage dice). */
  readonly critical: string;
  readonly deathSaves: string;
  /** What a short and a long rest do, in words. */
  readonly shortRest: string;
  readonly longRest: string;
  /** The spent hit dice left after a long rest (2014: up to half back; 2024: all back). */
  hitDiceAfterLongRest(pc: Partial<ClassFields> & Pick<PlayerCharacter, 'hitDiceUsed'>): Record<string, number>;
  /** 2024: surprised, a combatant has Disadvantage on Initiative. 2014: a surprised one loses its first turn. */
  readonly surprise: { edge: RollEdge | null; text: string };
  /** What anyone can do on their turn (2024: Grapple and Shove are Unarmed Strike options). */
  readonly combatActions: readonly { name: string; kind: 'action' | 'bonus' | 'reaction' | 'free'; text: string }[];
  /** Weapon Mastery (2024; null in 2014). */
  readonly weaponMastery: WeaponMasteryRules | null;
}

export interface Ruleset {
  readonly id: RulesetId;
  /** "5e 2024 Rules (SRD 5.2)": dropdowns and settings. */
  readonly name: string;
  /** "5e 2024": menus and badges. */
  readonly short: string;
  /** The Library's source tags whose rules these are (lib/library SOURCES: 'srd-2024'). */
  readonly sources: readonly string[];
  /** The CC-BY-4.0 attribution the rules' text needs. */
  readonly credit: string;
  /** Hooks this ruleset doesn't fill yet and borrows from another (empty: complete). */
  readonly fallbacks: readonly RulesetHook[];

  // ── Content ─────────────────────────────────────────────────────────
  /** 'classes': every class, each with its 20 levels (features, slots, cantrips and spells known, extras) and subclass. */
  readonly classes: readonly CharacterClass[];
  readonly species: readonly Species[];
  readonly backgrounds: readonly Background[];
  readonly feats: readonly Feat[];
  /** 'features': every feature and trait, for Add Feature. */
  readonly features: readonly FeatureEntry[];
  /** 'classes': a warlock's Eldritch Invocation options. */
  readonly invocations: readonly Invocation[];
  /** 'classes': the Pact Boons a warlock picks at level 3 (2014); none in 2024, where they're invocations. */
  readonly pactBoons: readonly PactBoon[];
  /** The ability each class leans on most (the creator's hints). */
  readonly primaryAbility: Readonly<Record<string, Ability>>;
  /** 'conditions': their names, in order, and what each does in short. */
  readonly conditions: readonly string[];
  readonly conditionText: Readonly<Record<string, string>>;
  /** What each condition does where Ballad applies it (lib/rulesets/conditions.ts reads them). */
  readonly conditionEffects: Readonly<Record<string, ConditionEffect>>;
  readonly exhaustion: ExhaustionRules;

  // ── Classes and features ────────────────────────────────────────────
  /** A character's class: by the id it was built with, else by the class name on the sheet. */
  classOf(pc: Pick<PlayerCharacter, 'classId' | 'className'>): CharacterClass | undefined;
  /** The class (and, past its level, subclass) features gained at a level. */
  featuresAt(cls: CharacterClass, level: number, withSubclass: boolean): { trait: Trait; source: string }[];
  /** A feature for the sheet, with its uses, roll and action. */
  toFeature(trait: Trait, source: string, cls: CharacterClass | undefined, level: number, scores: Abilities): Feature;
  /** The class a feature grows with, and the level that counts for it. */
  featureOwner(classes: ClassEntry[], f: { name: string; source: string }): { cls: CharacterClass | undefined; level: number };
  /** Counted features brought up to the character's levels. */
  refreshFeatures(traits: Feature[], classes: ClassEntry[], scores: Abilities): Feature[];
  /** 'proficiency': the bonus at a total level. */
  proficiencyBonus(level: number): number;

  // ── Spellcasting ('spellcasting') ───────────────────────────────────
  isPactCaster(cls: Pick<CharacterClass, 'id'> | undefined): boolean;
  /** A class's spell slots at a level, [max, used] for levels 1-9 (a pact caster's are none). */
  slotsAt(cls: CharacterClass | undefined, level: number, used?: [number, number][]): [number, number][];
  /** Pact Magic at a class level; undefined for any other class. */
  pactAt(cls: CharacterClass | undefined, level: number, used?: number): PlayerCharacter['pact'];
  /** Cantrips, spells known or prepared, and the highest spell level, for a class at a level. */
  spellCounts(cls: CharacterClass | undefined, level: number, scores: Abilities): { cantrips: number; spells: number; maxLevel: number; prepared: boolean };

  readonly multiclass: MulticlassRules;
  readonly creation: CreationRules;
  readonly encounters: EncounterRules;
  /** 'play': rests, crits, inspiration, surprise, combat actions, Weapon Mastery. */
  readonly play: PlayRules;
}
