import type { CharacterClass, Draft } from '@/lib/compendium/classes';
import type { Feature, ItemInfo, PlayerCharacter } from '@/lib/model';
import { modifier, SKILLS } from '@/lib/tabletop';
import { levelUp, type LevelChoices } from './levelUp';
import { masteryCount } from './mastery';
import { addFavored } from './ranger';
import { FINESSE_WEAPONS, LIGHT_WEAPONS, WEAPON_MASTERY } from './srd52/rules';
import type { Ruleset } from './types';
import { invocationFeature, invocationsKnown } from './warlock';

/**
 * building.ts — the picks a character's class asks for as it's built, in
 * both rulesets (pure; tests in building.test.ts), for the creator and Level
 * Up alike; every one can be skipped and set by hand on the sheet later.
 *
 *   Expertise       how many proficiencies a class level doubles, and from
 *                   what: 2024 Bard 2 and 9, Rogue 1 and 6, Ranger 2 (Deft
 *                   Explorer, one) and 9, Wizard 2 (Scholar, one of six
 *                   skills); 2014 Bard 3 and 10, Rogue 1 and 6 (thieves'
 *                   tools may be one). Stored in `expertise` (skill names,
 *                   and "Thieves' Tools").
 *   Weapon Mastery  (2024) the weapons a class can master: those it's
 *                   proficient with ("Martial Weapons (Finesse or Light)"),
 *                   and one swapped after a Long Rest.
 *   Orders          (2024, level 1) a cleric's Divine Order (Protector:
 *                   Martial weapons and Heavy armor; Thaumaturge: a cantrip
 *                   and Wisdom to Arcana and Religion) and a druid's Primal
 *                   Order (Magician: a cantrip and Wisdom to Arcana and
 *                   Nature; Warden: Martial weapons and Medium armor), kept
 *                   on the feature (`choice`, `skillBonus`).
 *   Languages       a class level's languages, on the proficiencies'
 *                   "Languages:" line: 2024 Ranger 2 (Deft Explorer, two from
 *                   the language tables); 2014 Ranger 1, 6 and 14 (Favored
 *                   Enemy, one their favored enemy speaks).
 *   Favored         (2014 ranger) favored enemies at 1, 6 and 14, favored
 *                   terrains at 1, 6 and 10, kept on the features (ranger.ts).
 *   Past level 1    a character made at a higher level is made at level 1
 *                   (with level 1's picks: Expertise, an order, a 2024
 *                   warlock's invocation, a 2014 ranger's language, favored enemy
 *                   and terrain) and taken
 *                   up a level at a time by Level Up's own logic (levelUp.ts),
 *                   with the picks made for each level: hit points, subclass,
 *                   Fighting Style, Expertise, languages, favored enemies and
 *                   terrains, a 2014 Pact Boon,
 *                   invocations, a Mystic Arcanum, ability scores or a feat,
 *                   and the level's new spells (newSpellCounts).
 */

// ── Expertise ──────────────────────────────────────────────────────────────

export const THIEVES_TOOLS = "Thieves' Tools";

/** What a class level's Expertise gives: how many, and from which (unset: any skill they're proficient in). */
export type ExpertiseGrant = { count: number; feature: string; tools?: boolean; skills?: readonly string[] };

const SCHOLAR = ['Arcana', 'History', 'Investigation', 'Medicine', 'Nature', 'Religion'];

/** By ruleset, class and class level. */
const EXPERTISE: Record<string, Record<string, Record<number, ExpertiseGrant>>> = {
  'srd-5.2': {
    bard: { 2: { count: 2, feature: 'Expertise' }, 9: { count: 2, feature: 'Expertise' } },
    rogue: { 1: { count: 2, feature: 'Expertise' }, 6: { count: 2, feature: 'Expertise' } },
    ranger: { 2: { count: 1, feature: 'Deft Explorer' }, 9: { count: 2, feature: 'Expertise' } },
    wizard: { 2: { count: 1, feature: 'Scholar', skills: SCHOLAR } },
  },
  'srd-5.1': {
    bard: { 3: { count: 2, feature: 'Expertise' }, 10: { count: 2, feature: 'Expertise' } },
    rogue: { 1: { count: 2, feature: 'Expertise', tools: true }, 6: { count: 2, feature: 'Expertise', tools: true } },
  },
};

/** The Expertise a class level brings (null: none). */
export function expertiseAt(rules: Pick<Ruleset, 'id'>, cls: Pick<CharacterClass, 'id'> | undefined, classLevel: number): ExpertiseGrant | null {
  return (cls && EXPERTISE[rules.id]?.[cls.id]?.[classLevel]) || null;
}

/** Every class level with Expertise, for a ruleset ({ rogue: [1, 6] }). */
export function expertiseLevels(rules: Pick<Ruleset, 'id'>): Record<string, number[]> {
  return Object.fromEntries(Object.entries(EXPERTISE[rules.id] ?? {}).map(([id, levels]) => [id, Object.keys(levels).map(Number)]));
}

/** Whether their proficiencies text has thieves' tools. */
export const hasThievesTools = (pc: Pick<PlayerCharacter, 'proficiencies'>) => /thieves[’']? tools/i.test(pc.proficiencies ?? '');

/** What they can take Expertise in now: proficient skills (and thieves' tools, where allowed) without it yet. */
export function expertiseOptions(pc: Pick<PlayerCharacter, 'skills' | 'expertise' | 'proficiencies'>, grant: ExpertiseGrant): string[] {
  const have = pc.expertise ?? [];
  const skills = (pc.skills ?? []).filter((s) => !have.includes(s) && (!grant.skills || grant.skills.includes(s)));
  const ordered = SKILLS.map((s) => s.name).filter((s) => skills.includes(s));
  return [...ordered, ...(grant.tools && hasThievesTools(pc) && !have.includes(THIEVES_TOOLS) ? [THIEVES_TOOLS] : [])];
}

/** Expertise picks added (only those allowed, up to the count; none twice). */
export function withExpertise(pc: Pick<PlayerCharacter, 'skills' | 'expertise' | 'proficiencies'>, grant: ExpertiseGrant | null, picks: string[] | undefined): string[] {
  const have = pc.expertise ?? [];
  if (!grant || !picks?.length) return have;
  const allowed = expertiseOptions(pc, grant);
  return [...have, ...[...new Set(picks)].filter((p) => allowed.includes(p)).slice(0, grant.count)];
}

// ── Languages ──────────────────────────────────────────────────────────────

/** What a class level's languages are: how many, and the feature that gives them. */
export type LanguageGrant = { count: number; feature: string };

/**
 * By ruleset, class and class level: 2024 Ranger 2 (Deft Explorer, two of
 * the player's choice); 2014 Ranger 1, 6 and 14 (Favored Enemy: a language
 * the favored enemy speaks, if it speaks one).
 */
const LANGUAGE_GRANTS: Record<string, Record<string, Record<number, LanguageGrant>>> = {
  'srd-5.2': { ranger: { 2: { count: 2, feature: 'Deft Explorer' } } },
  'srd-5.1': { ranger: { 1: { count: 1, feature: 'Favored Enemy' }, 6: { count: 1, feature: 'Favored Enemy' }, 14: { count: 1, feature: 'Favored Enemy' } } },
};

/** The SRD's language tables: standard, then rare (2024) or exotic (2014). */
const LANGUAGE_TABLES: Record<string, readonly string[]> = {
  'srd-5.2': ['Common', 'Common Sign Language', 'Draconic', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc', 'Abyssal', 'Celestial', 'Deep Speech', 'Druidic', 'Infernal', 'Primordial', 'Sylvan', "Thieves' Cant", 'Undercommon'],
  'srd-5.1': ['Common', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc', 'Abyssal', 'Celestial', 'Draconic', 'Deep Speech', 'Infernal', 'Primordial', 'Sylvan', 'Undercommon'],
};

/** The languages a class level brings (null: none). */
export function languagesAt(rules: Pick<Ruleset, 'id'>, cls: Pick<CharacterClass, 'id'> | undefined, classLevel: number): LanguageGrant | null {
  return (cls && LANGUAGE_GRANTS[rules.id]?.[cls.id]?.[classLevel]) || null;
}

const LANGUAGES_LINE = /^\s*Languages?\s*:\s*(.*)$/im;

/** The languages a proficiencies text says they know (its "Languages: …" line). */
export const knownLanguages = (proficiencies: string | undefined): string[] =>
  (LANGUAGES_LINE.exec(proficiencies ?? '')?.[1] ?? '')
    .split(',')
    .map((l) => l.trim())
    .filter(Boolean);

/** The languages they can learn: the ruleset's tables, less those they know. */
export function languageOptions(rules: Pick<Ruleset, 'id'>, pc: Pick<PlayerCharacter, 'proficiencies'>): string[] {
  const have = knownLanguages(pc.proficiencies).map((l) => l.toLowerCase());
  return (LANGUAGE_TABLES[rules.id] ?? LANGUAGE_TABLES['srd-5.2']!).filter((l) => !have.includes(l.toLowerCase()));
}

/** A proficiencies text with languages learned (up to the grant's count, none twice): on its "Languages:" line, or a new one. */
export function withLanguages(proficiencies: string | undefined, grant: LanguageGrant | null, picks: string[] | undefined): string {
  const text = proficiencies ?? '';
  const have = knownLanguages(text);
  const adding = [...new Set((picks ?? []).map((l) => l.trim()).filter(Boolean))].filter((l) => !have.some((h) => h.toLowerCase() === l.toLowerCase())).slice(0, grant?.count ?? 0);
  if (!adding.length) return text;
  const line = `Languages: ${[...have, ...adding].join(', ')}`;
  return LANGUAGES_LINE.test(text) ? text.replace(LANGUAGES_LINE, line) : [text.trimEnd(), line].filter(Boolean).join('\n');
}

// ── Weapon Mastery (2024) ──────────────────────────────────────────────────

/** The SRD 5.2's Simple weapons (the rest of WEAPON_MASTERY is Martial). */
export const SIMPLE_WEAPONS = ['Club', 'Dagger', 'Greatclub', 'Handaxe', 'Javelin', 'Light Hammer', 'Mace', 'Quarterstaff', 'Sickle', 'Spear', 'Dart', 'Light Crossbow', 'Shortbow', 'Sling'];

/**
 * The weapons they're proficient with, from a proficiencies text: "Simple
 * Weapons", "Martial Weapons", "Martial Weapons (Finesse or Light)", "Martial
 * Weapons (Light)", and weapons named one by one ("Longswords").
 */
export function proficientWeapons(proficiencies: string): string[] {
  const text = proficiencies.toLowerCase();
  const all = Object.keys(WEAPON_MASTERY);
  const martial = all.filter((w) => !SIMPLE_WEAPONS.includes(w));
  const out = new Set<string>();
  if (/simple weapons/.test(text)) SIMPLE_WEAPONS.forEach((w) => out.add(w));
  for (const m of text.matchAll(/martial weapons(?:\s*\(([^)]*)\))?/g)) {
    const only = m[1] ?? '';
    const finesse = /finesse/.test(only);
    const light = /light/.test(only);
    for (const w of martial) if (!only || (finesse && FINESSE_WEAPONS.includes(w)) || (light && LIGHT_WEAPONS.includes(w))) out.add(w);
  }
  for (const w of all) if (new RegExp(`\\b${w.toLowerCase()}s?\\b`).test(text)) out.add(w);
  return all.filter((w) => out.has(w));
}

/** The weapons a character can pick to master: the ones they're proficient with (2024; none under rules without Weapon Mastery). */
export function masteryOptions(rules: Ruleset, pc: Pick<PlayerCharacter, 'proficiencies'>): string[] {
  return rules.play.weaponMastery ? proficientWeapons(pc.proficiencies ?? '') : [];
}

/** Masteries with picks added, up to the count (none twice, only weapons the rules know). */
export function withMasteries(rules: Ruleset, have: string[] | undefined, picks: string[] | undefined, count: number): string[] {
  const wm = rules.play.weaponMastery;
  const list = [...(have ?? [])];
  if (!wm) return list;
  for (const p of picks ?? []) {
    const w = wm.weaponOf(p);
    if (w && !list.includes(w) && list.length < count) list.push(w);
  }
  return list;
}

/** One mastery swapped for another (after a Long Rest: one weapon choice changed). */
export function swapMastery(have: string[] | undefined, out: string, into: string): string[] {
  const list = have ?? [];
  if (!list.includes(out) || list.includes(into)) return list;
  return list.map((w) => (w === out ? into : w));
}

// ── Divine Order and Primal Order (2024) ───────────────────────────────────

export type OrderId = 'protector' | 'thaumaturge' | 'magician' | 'warden';
export type Order = { id: OrderId; name: string; feature: 'Divine Order' | 'Primal Order'; proficiencies?: string; cantrip?: boolean; skillBonus?: Feature['skillBonus'] };

export const ORDERS: readonly Order[] = [
  { id: 'protector', name: 'Protector', feature: 'Divine Order', proficiencies: 'Martial Weapons, Heavy Armor' },
  { id: 'thaumaturge', name: 'Thaumaturge', feature: 'Divine Order', cantrip: true, skillBonus: { skills: ['Arcana', 'Religion'], ability: 'wis', min: 1 } },
  { id: 'magician', name: 'Magician', feature: 'Primal Order', cantrip: true, skillBonus: { skills: ['Arcana', 'Nature'], ability: 'wis', min: 1 } },
  { id: 'warden', name: 'Warden', feature: 'Primal Order', proficiencies: 'Martial Weapons, Medium Armor' },
];

/** The orders a feature offers (Divine Order: Protector, Thaumaturge), or none. */
export const ordersOf = (featureName: string) => ORDERS.filter((o) => o.feature === featureName);

/** The orders a class level offers (2024 cleric and druid, level 1). */
export function ordersAt(rules: Ruleset, cls: CharacterClass | undefined, classLevel: number): Order[] {
  if (!cls) return [];
  return (cls.levels[classLevel - 1]?.features ?? []).flatMap((f) => ordersOf(f.name));
}

/** The order a sheet has picked, by its feature's choice. */
export function orderOf(pc: { traits?: Feature[] }): Order | undefined {
  for (const f of pc.traits ?? []) {
    const o = ordersOf(f.name).find((x) => x.name === f.choice);
    if (o) return o;
  }
  return undefined;
}

/** The proficiencies line an order adds ("Martial Weapons, Heavy Armor (Protector)"). */
const orderLine = (o: Order) => `${o.proficiencies} (${o.name})`;

/**
 * An order picked (or `null`: none) on the feature that offers it: the
 * feature's choice and skill bonus, and the proficiencies line (the old
 * order's line taken off). Nothing changes if they don't have the feature.
 */
export function applyOrder(pc: Pick<PlayerCharacter, 'proficiencies'> & { traits?: Feature[] }, feature: string, id: OrderId | null): Pick<PlayerCharacter, 'traits' | 'proficiencies'> | null {
  const f = (pc.traits ?? []).find((t) => t.name === feature);
  const order = id ? ordersOf(feature).find((o) => o.id === id) : null;
  if (!f || (id && !order)) return null;
  const was = ordersOf(feature).find((o) => o.name === f.choice);
  let lines = (pc.proficiencies ?? '').split('\n').filter((l) => !(was?.proficiencies && l.trim() === orderLine(was)));
  if (order?.proficiencies) lines = [...lines.filter((l) => l.trim()), orderLine(order)];
  const traits = (pc.traits ?? []).map((t) => {
    if (t.id !== f.id) return t;
    const { choice: _c, skillBonus: _s, ...rest } = t;
    return { ...rest, ...(order ? { choice: order.name } : {}), ...(order?.skillBonus ? { skillBonus: order.skillBonus } : {}) };
  });
  return { traits, proficiencies: lines.join('\n') };
}

/** One more cantrip from an order picked (Thaumaturge, Magician). */
export const orderCantrips = (id: string | null | undefined) => (ORDERS.find((o) => o.id === id)?.cantrip ? 1 : 0);

// ── A character made past level 1 ──────────────────────────────────────────

/** What's picked for one level in the creator: Level Up's choices, with the hit die's roll typed in (unset: the average). */
export type LevelPicks = Omit<LevelChoices, 'hp'> & { roll?: number };

/** The creator's build picks (Draft.build): each level's, by level (1: the first level's Expertise), the masteries and the order. */
export type BuildPicks = { levels?: Record<number, LevelPicks>; masteries?: string[]; order?: OrderId | null };

/** A partial sheet with every field Level Up reads filled in. */
function asSheet(p: Partial<PlayerCharacter>): PlayerCharacter {
  return {
    id: 'draft',
    worldId: null,
    name: '',
    player: '',
    species: '',
    className: '',
    subclass: '',
    background: '',
    level: 1,
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    saves: [],
    skills: [],
    expertise: [],
    hp: { max: 1, current: 1, temp: 0 },
    ac: 10,
    speed: 30,
    initiativeBonus: 0,
    slots: [],
    deathSaves: { successes: 0, failures: 0 },
    inspiration: false,
    conditions: [],
    attacks: [],
    spells: [],
    inventory: [],
    features: '',
    notes: '',
    traits: [],
    ...p,
  } as PlayerCharacter;
}

/** The hit points a level's picks give: the die typed in plus Constitution (at least 1), else undefined (the average). */
const levelHp = (pick: LevelPicks | undefined, con: number) => (pick?.roll ? Math.max(1, Math.round(pick.roll) + modifier(con)) : undefined);

/**
 * The sheet at each level of a draft (index 0: level 1): made at level 1 by
 * the ruleset's creator, the first level's picks (Expertise, the order)
 * applied, then a level at a time by Level Up (levelUp.ts) with each level's
 * picks. The creator's preview and its per-level steps read these.
 */
export function buildSteps(rules: Ruleset, d: Draft, item: (name: string) => ItemInfo | undefined, spellLevel?: (name: string) => number): PlayerCharacter[] {
  const picks = d.build ?? {};
  const target = Math.max(1, Math.min(20, d.level));
  let pc = asSheet(rules.creation.buildCharacter({ ...d, level: 1 }, item));
  const cls = rules.classOf(pc);
  // Level 1: an order, and a rogue's Expertise.
  if (picks.order) {
    const order = ORDERS.find((o) => o.id === picks.order);
    const applied = order ? applyOrder(pc, order.feature, order.id) : null;
    if (applied) pc = { ...pc, ...applied };
  }
  const first = picks.levels?.[1];
  pc = { ...pc, expertise: withExpertise(pc, expertiseAt(rules, cls, 1), first?.expertise), proficiencies: withLanguages(pc.proficiencies, languagesAt(rules, cls, 1), first?.languages) };
  // A 2014 ranger's first favored enemy and terrain.
  if (first?.favored) pc = { ...pc, traits: addFavored(addFavored(pc.traits ?? [], 'enemy', first.favored.enemy), 'terrain', first.favored.terrain) };
  // A 2024 warlock's first invocation (and Pact of the Tome's book), as Level Up adds them.
  const invocations = cls?.id === 'warlock' ? (first?.invocations ?? []).map((p) => ({ inv: rules.invocations.find((i) => i.name === p.name && i.level <= 1), choice: p.choice })).filter((p) => p.inv).slice(0, invocationsKnown(rules, 1)) : [];
  if (invocations.length) {
    const learned = [...invocations.flatMap(({ inv }) => (inv!.learns ? [{ name: inv!.learns, level: spellLevel?.(inv!.learns) ?? 1 }] : [])), ...(invocations.some(({ inv }) => inv!.name === 'Pact of the Tome') ? (first?.tome ?? []) : [])];
    pc = {
      ...pc,
      traits: [...(pc.traits ?? []), ...invocations.map(({ inv, choice }) => invocationFeature(inv!, choice))],
      spells: [...pc.spells, ...learned.filter((s) => !pc.spells.some((p) => p.name.toLowerCase() === s.name.toLowerCase())).map((s) => ({ ...s, prepared: true, className: pc.className }))],
    };
  }
  const steps = [pc];
  for (let level = 2; level <= target; level++) {
    const pick = picks.levels?.[level];
    const { roll: _roll, ...choices } = pick ?? {};
    const { changes } = levelUp(rules, pc, { kind: 'advance', index: 0 }, { ...choices, hp: levelHp(pick, pc.abilities.con), masteries: undefined }, { item, spellLevel });
    pc = { ...pc, ...changes };
    steps.push(pc);
  }
  return steps;
}

/**
 * The sheet a draft makes (the creator's), at any level: buildSteps' last,
 * with the weapons mastered (as many as the class's count at that level).
 */
export function buildCharacterAt(rules: Ruleset, d: Draft, item: (name: string) => ItemInfo | undefined, spellLevel?: (name: string) => number): Partial<PlayerCharacter> {
  const steps = buildSteps(rules, d, item, spellLevel);
  const pc = steps[steps.length - 1]!;
  const masteries = withMasteries(rules, [], (d.build?.masteries ?? []).filter((w) => masteryOptions(rules, pc).includes(w)), masteryCount(rules, pc));
  const { id: _id, ...sheet } = pc;
  return { ...sheet, ...(masteries.length ? { masteries } : {}) };
}
