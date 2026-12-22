import { emptyDraft as emptyDraft2014, mergeFeatures, type Background, type CharacterClass, type Draft, type Species, type Trait } from '@/lib/compendium/classes';
import { ABILITIES, newId, type Abilities, type Ability, type Feature, type Item, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { ABILITY_NAME, actionKind, averageLevelHp, firstLevelHp, modifier, proficiencyBonus, signed, SKILLS, usesFromText } from '@/lib/tabletop';
import { featureHp, isBodyArmor, isRangedWeapon, sheetArmorClass, weaponAttacks, withFeatureIncreases } from '../sheet';
import type { CreationRules, Feat, FeatureEntry, Ruleset } from '../types';
import data from './origins.json';

/**
 * origins.ts — the 2024 rules' character origins (SRD 5.2) for 'srd-5.2'
 * (lib/rulesets/srd52.ts): its species, backgrounds and feats, and the
 * character creator built on them. The words are origins.json, made by
 * scripts/srd52-origins.mjs from the Library's 'srd-2024' records (and checked
 * there against the SRD's tables); the mechanics are here. Pure; tests in
 * origins.test.ts.
 *
 *   Species      size (Human and Tiefling pick Medium or Small) and speed, traits
 *                with their uses and dice (Breath Weapon, Stonecunning, Adrenaline
 *                Rush, Giant Ancestry's boons…), a lineage where the species has
 *                one (Elven Lineages, Fiendish Legacies, Gnomish Lineage, Draconic
 *                Ancestors, Giant Ancestry) with its spells at levels 1, 3 and 5,
 *                and no ability bonuses.
 *   Backgrounds  three abilities (+2 and +1, or +1 to all three: the player's
 *                pick, no score above 20), an Origin feat, two skills, a tool, and
 *                equipment package A or 50 GP.
 *   Feats        every SRD 5.2 feat by category (Origin, General, Fighting Style,
 *                Epic Boon), with its prerequisites (featAllowed) and what it does
 *                to a sheet (takeFeat: Alert's initiative, Ability Score
 *                Improvement, Magic Initiate's spells, Skilled's proficiencies…).
 *   Creation     originCreation(): the creator in the 2024 order (class,
 *                background, species, ability scores, equipment, spells), with
 *                ability increases from the background.
 *
 * For Level Up (the class builder's): featAllowed and takeFeat offer and take a
 * General or Epic Boon feat; originLevelUp adds what a character's species
 * brings at a new level (Draconic Flight and Large Form at 5, a lineage's
 * spells at 3 and 5, Dwarven Toughness's hit point, Alert's growing bonus) and
 * refreshOriginFeatures brings the counted ones (Breath Weapon's dice and
 * uses) up to it. Class features are the ruleset's (`rules().featuresAt`).
 */

// ── Data ────────────────────────────────────────────────────────────────

export type SpellList = 'Cleric' | 'Druid' | 'Wizard';
export const SPELL_LISTS: readonly SpellList[] = ['Cleric', 'Druid', 'Wizard'];
/** A spell a lineage grants: from a character level, always prepared; `uses: 'proficiency'` casts free that many times (else once) a Long Rest. */
export type SpellGrant = { level: number; name: string; uses?: 'proficiency' };
/** One of a species' lineages, legacies or ancestries. */
export type Lineage = { id: string; name: string; text: string; speed?: number; darkvision?: number; resistance?: string; damageType?: string; boon?: string; cantrips: string[]; spells: SpellGrant[] };
export type OriginTrait = Trait & { level?: number };
export type Species2024 = Species & {
  sizeText: string;
  /** "Medium", or both for a species that picks ("Medium", "Small"). */
  sizes: string[];
  darkvision: number;
  traits: OriginTrait[];
  /** The trait that's a choice of lineage ("Elven Lineage"), its options, and whether they cast with a picked ability. */
  lineage: { trait: string; spellcasting: boolean; options: Lineage[] } | null;
};
export type Background2024 = Background & { abilities: Ability[]; tool: string; toolChoice: boolean; feat: string; featList?: SpellList; otherGold: number };
export type FeatCategory = 'Origin' | 'General' | 'Fighting Style' | 'Epic Boon';
export type Feat2024 = Feat & { id: string; category: FeatCategory; prerequisite: string; repeatable: boolean; benefits: Trait[] };

type Raw = {
  species: (Omit<Species2024, keyof Species> & { id: string; name: string; speed: number; traits: OriginTrait[] })[];
  backgrounds: (Omit<Background2024, 'feature' | 'srd'> & { featList?: string })[];
  feats: Feat2024[];
};
const raw = data as unknown as Raw;

export const SKILL_NAMES = SKILLS.map((s) => s.name);
/** Keen Senses: one of these. */
const KEEN_SENSES = ['Insight', 'Perception', 'Survival'];

export const SPECIES_2024: Species2024[] = raw.species.map((s) => ({
  ...s,
  size: s.sizes.join(' or '),
  bonuses: {},
  bonusChoice: null,
  skills: [],
  // Elf's Keen Senses (one of three) and Human's Skillful (any one).
  skillChoice: s.id === 'elf' ? { choose: 1, from: KEEN_SENSES } : s.id === 'human' ? { choose: 1, from: SKILL_NAMES } : null,
  proficiencies: [],
  languages: ['Common'],
  about: `${s.sizeText}. Speed ${s.speed} feet.`,
  subraces: (s.lineage?.options ?? []).map((o) => ({ id: o.id, name: o.name, text: o.text, bonuses: {}, traits: [] })),
}));

export const BACKGROUNDS_2024: Background2024[] = raw.backgrounds.map((b) => ({ ...b, featList: b.featList as SpellList | undefined, feature: null, srd: true }));

export const FEATS_2024: Feat2024[] = raw.feats;
export const FEAT_CATEGORIES: readonly FeatCategory[] = ['Origin', 'General', 'Fighting Style', 'Epic Boon'];
export const featById = (id: string | null | undefined) => FEATS_2024.find((f) => f.id === id);
export const originFeats = () => FEATS_2024.filter((f) => f.category === 'Origin');

/** The SRD 5.2's standard languages (a character knows Common and two of these). */
export const LANGUAGES = ['Common Sign Language', 'Draconic', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc'];
/** The SRD 5.2's tools, for Skilled and a background's choice of one. */
export const GAMING_SETS = ['Dice Set', 'Dragonchess Set', 'Playing Card Set', 'Three-Dragon Ante Set'];
export const TOOLS = [
  "Alchemist's Supplies", "Brewer's Supplies", "Calligrapher's Supplies", "Carpenter's Tools", "Cartographer's Tools", "Cobbler's Tools", "Cook's Utensils", "Glassblower's Tools", "Jeweler's Tools", "Leatherworker's Tools", "Mason's Tools", "Painter's Supplies", "Potter's Tools", "Smith's Tools", "Tinker's Tools", "Weaver's Tools", "Woodcarver's Tools",
  'Disguise Kit', 'Forgery Kit', ...GAMING_SETS, 'Herbalism Kit', 'Bagpipes', 'Drum', 'Dulcimer', 'Flute', 'Horn', 'Lute', 'Lyre', 'Pan Flute', 'Shawm', 'Viol', "Navigator's Tools", "Poisoner's Kit", "Thieves' Tools",
];
export const ALIGNMENTS = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil'];

export const speciesById = (id: string | null | undefined) => SPECIES_2024.find((s) => s.id === id);
export const lineageOf = (species: Species2024 | undefined, id: string | null | undefined) => species?.lineage?.options.find((o) => o.id === id);
export const backgroundById = (id: string | null | undefined) => BACKGROUNDS_2024.find((b) => b.id === id);

// ── Mechanics ───────────────────────────────────────────────────────────

const LINEAGE_NAMES = new Set(SPECIES_2024.flatMap((s) => (s.lineage?.spellcasting ? s.lineage.options.map((o) => o.name) : [])));
const signedMod = (n: number) => (n ? signed(n) : '');

/**
 * A species trait's or feat's uses, roll and action at a character level: the
 * ones the SRD counts (Breath Weapon's d10s and uses, Stonecunning, Adrenaline
 * Rush, Giant Ancestry's boons, a lineage's free spells…); the rest from their
 * text ("Once you use this trait…", "As a Bonus Action").
 */
export function originMechanics(name: string, text: string, level: number, scores: Abilities): Pick<Feature, 'uses' | 'roll' | 'action'> {
  const pb = proficiencyBonus(Math.max(1, level));
  const uses = (max: number, reset: 'short' | 'long') => ({ max, used: 0, reset });
  switch (name) {
    case 'Breath Weapon':
      return { uses: uses(pb, 'long'), roll: `${level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1}d10`, action: 'action' };
    case 'Stonecunning':
      return { uses: uses(pb, 'long'), action: 'bonus' };
    case 'Adrenaline Rush':
      return { uses: uses(pb, 'short'), action: 'bonus' };
    case 'Relentless Endurance':
      return { uses: uses(1, 'long'), action: 'passive' };
    case 'Draconic Flight':
    case 'Large Form':
      return { uses: uses(1, 'long'), action: 'bonus' };
    case "Cloud's Jaunt":
      return { uses: uses(pb, 'long'), action: 'bonus' };
    case "Fire's Burn":
      return { uses: uses(pb, 'long'), roll: '1d10', action: 'passive' };
    case "Frost's Chill":
      return { uses: uses(pb, 'long'), roll: '1d6', action: 'passive' };
    case "Hill's Tumble":
      return { uses: uses(pb, 'long'), action: 'passive' };
    case "Stone's Endurance":
      return { uses: uses(pb, 'long'), roll: `1d12${signedMod(modifier(scores.con))}`, action: 'reaction' };
    case "Storm's Thunder":
      return { uses: uses(pb, 'long'), roll: '1d8', action: 'reaction' };
    case 'Boon of Fate':
      return { uses: uses(1, 'short'), roll: '2d4', action: 'passive' };
  }
  // A lineage's free spell, "Faerie Fire (Drow)": once a Long Rest (Forest Gnome's Speak with Animals: Proficiency Bonus times).
  const spell = /^(.+) \((.+)\)$/.exec(name);
  if (spell && LINEAGE_NAMES.has(spell[2]!)) return { uses: uses(spell[2] === 'Forest Gnome' ? pb : 1, 'long'), action: 'action' };
  // Magic Initiate (Cleric): its level 1 spell, once a Long Rest without a slot.
  if (/^Magic Initiate \(/.test(name)) return { uses: uses(1, 'long'), action: 'passive' };
  return { uses: usesFromText(text), action: actionKind(text) };
}

/** A species trait or feat for the sheet, with its mechanics. */
export const originFeature = (trait: Trait, source: string, level: number, scores: Abilities): Feature => ({ id: newId(), name: trait.name, source, text: trait.text, ...originMechanics(trait.name, trait.text, level, scores) });

/** The species traits and feats whose uses or dice grow with the character (Breath Weapon, a lineage's free spells…), by name. */
const COUNTED = new Set(['Breath Weapon', 'Stonecunning', 'Adrenaline Rush', "Cloud's Jaunt", "Fire's Burn", "Frost's Chill", "Hill's Tumble", "Stone's Endurance", "Storm's Thunder"]);
export function countedOrigin(name: string): boolean {
  const spell = /^(.+) \((.+)\)$/.exec(name);
  return COUNTED.has(name) || Boolean(spell && LINEAGE_NAMES.has(spell[2]!));
}

/**
 * Counted species traits (Breath Weapon's dice and uses, Stonecunning's and
 * Giant Ancestry's uses, a Forest Gnome's free Speak with Animals…) brought
 * up to a character level; every other feature (a class's Action Surge, read
 * from its words here, would lose its second use) is left as it is.
 */
export function refreshOriginFeatures(traits: Feature[], level: number, scores: Abilities): Feature[] {
  return traits.map((f) => {
    if (!countedOrigin(f.name)) return f;
    const next = originMechanics(f.name, f.text, level, scores);
    if (!next.uses && !next.roll) return f;
    return { ...f, roll: next.roll ?? f.roll, uses: next.uses ? { ...next.uses, used: Math.min(f.uses?.used ?? 0, next.uses.max) } : f.uses };
  });
}

// ── Species ─────────────────────────────────────────────────────────────

/** What a species' picks are: its lineage, the ability its lineage casts with, and its size. */
export type SpeciesPicks = { lineageId?: string | null; lineageAbility?: Ability | null; size?: string };

const lineageSpellText = (l: Lineage) => (l.spells.length ? ` At character level ${l.spells.map((s) => `${s.level}: ${s.name}`).join('; ')}.` : '');

/**
 * A species' traits at a character level, as the sheet keeps them: the ones
 * that start later (Draconic Flight, Large Form at 5) once reached; a lineage
 * trait as the lineage picked (and the ability it casts with); Giant
 * Ancestry as the boon picked; a dragon's damage type in its traits; a free
 * spell (once a Long Rest) for each lineage spell reached.
 */
export function speciesTraits(species: Species2024, picks: SpeciesPicks, level: number): Trait[] {
  const lineage = lineageOf(species, picks.lineageId);
  const ability = picks.lineageAbility ? ABILITY_NAME[picks.lineageAbility] : null;
  const out: Trait[] = [];
  for (const t of species.traits) {
    if ((t.level ?? 1) > level) continue;
    if (lineage && t.name === species.lineage?.trait) {
      if (lineage.boon) {
        out.push({ name: lineage.boon, text: `${lineage.text}\n\nYou can use this benefit a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Long Rest. (Giant Ancestry: ${lineage.name}.)` });
      } else if (lineage.damageType) {
        out.push({ name: t.name, text: `${lineage.name} dragon: ${lineage.damageType} damage.\n\n${t.text}` });
      } else {
        out.push({ name: `${t.name}: ${lineage.name}`, text: `${lineage.text}${lineageSpellText(lineage)}${ability ? `\n\nSpellcasting ability: ${ability}.` : ''}` });
      }
      continue;
    }
    if (lineage?.damageType && (t.name === 'Breath Weapon' || t.name === 'Damage Resistance')) {
      out.push({ name: t.name, text: `${t.text}\n\nDraconic Ancestry: ${lineage.name} (${lineage.damageType}).` });
      continue;
    }
    if (t.name === 'Darkvision' && lineage?.darkvision) {
      out.push({ name: t.name, text: `You have Darkvision with a range of ${lineage.darkvision} feet.` });
      continue;
    }
    out.push({ name: t.name, text: t.text });
  }
  for (const s of lineage?.spells ?? []) {
    if (s.level > level) continue;
    const free = s.uses === 'proficiency' ? 'a number of times equal to your Proficiency Bonus' : 'once';
    out.push({ name: `${s.name} (${lineage!.name})`, text: `You always have ${s.name} prepared. You can cast it ${free} without a spell slot, and you regain the ability to do so when you finish a Long Rest. You can also cast it using any spell slots you have.${ability ? ` ${ability} is your spellcasting ability for it.` : ''}` });
  }
  return out;
}

/** The spells a species gives at a character level: its lineage's cantrips and the spells reached, and Tiefling's Thaumaturgy. */
export function speciesSpells(species: Species2024 | undefined, lineageId: string | null | undefined, level: number): { name: string; level: number }[] {
  const lineage = lineageOf(species, lineageId);
  const presence = species?.traits.some((t) => t.name === 'Otherworldly Presence') ? [{ name: 'Thaumaturgy', level: 0 }] : [];
  return [...(lineage?.cantrips ?? []).map((name) => ({ name, level: 0 })), ...presence, ...(lineage?.spells ?? []).filter((s) => s.level <= level).map((s) => ({ name: s.name, level: spellLevelOf(s.name) }))];
}

/** The level of the spells lineages grant (the SRD 5.2's spells). */
const SPELL_LEVEL: Record<string, number> = { 'Faerie Fire': 1, Darkness: 2, 'Detect Magic': 1, 'Misty Step': 2, Longstrider: 1, 'Pass without Trace': 2, 'Ray of Sickness': 1, 'Hold Person': 2, 'False Life': 1, 'Ray of Enfeeblement': 2, 'Hellish Rebuke': 1, 'Speak with Animals': 1 };
export const spellLevelOf = (name: string) => SPELL_LEVEL[name] ?? 1;

/** Dwarven Toughness: a hit point more for each level. */
export const toughnessHp = (species: Pick<Species, 'traits'> | undefined, level: number) => (species?.traits.some((t) => t.name === 'Dwarven Toughness') ? level : 0);

// ── Feats ───────────────────────────────────────────────────────────────

/** What a feat needs, from its prerequisite: a level, a score of 13 in one of some abilities, a feature. */
export type FeatPrerequisite = { level: number; abilities: Ability[]; feature: 'Fighting Style' | 'Spellcasting' | null };

export function featPrerequisite(feat: Pick<Feat2024, 'prerequisite'>): FeatPrerequisite {
  const p = feat.prerequisite;
  const level = Number(/Level (\d+)\+/.exec(p)?.[1] ?? 1);
  const scores = /((?:\w+ or )*\w+) 13\+/.exec(p)?.[1] ?? '';
  const abilities = scores
    .split(' or ')
    .map((n) => ABILITIES.find((a) => ABILITY_NAME[a] === n))
    .filter((a): a is Ability => Boolean(a));
  const feature = /Fighting Style Feature/.test(p) ? 'Fighting Style' : /Spellcasting Feature/.test(p) ? 'Spellcasting' : null;
  return { level, abilities, feature };
}

type FeatPc = Pick<PlayerCharacter, 'level' | 'abilities'> & Partial<Pick<PlayerCharacter, 'traits' | 'classId' | 'className' | 'classes' | 'spellcasting'>>;

const CASTERS = new Set(['bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard']);
/** The classes whose Fighting Style feature comes at a level (2024: fighter at 1, paladin and ranger at 2). */
const FIGHTING_STYLE: Record<string, number> = { fighter: 1, paladin: 2, ranger: 2 };
const classLevels = (pc: FeatPc) => (pc.classes?.length ? pc.classes : [{ classId: pc.classId, className: pc.className ?? '', level: pc.level }]).map((c) => ({ id: c.classId ?? (c.className ?? '').toLowerCase(), level: c.level }));

/** The feats a character has taken (Feature names; Magic Initiate with its list). */
export const featsTaken = (pc: Pick<PlayerCharacter, 'traits'> | Partial<Pick<PlayerCharacter, 'traits'>>) => (pc.traits ?? []).filter((t) => t.source === 'Feat').map((t) => t.name);

/** Why a character can't take a feat (empty: they can). */
export function featBlockers(pc: FeatPc, feat: Feat2024): string[] {
  const need = featPrerequisite(feat);
  const out: string[] = [];
  if (pc.level < need.level) out.push(`Level ${need.level}+`);
  if (need.abilities.length && !need.abilities.some((a) => pc.abilities[a] >= 13)) out.push(`${need.abilities.map((a) => ABILITY_NAME[a]).join(' or ')} 13+`);
  const traits = pc.traits ?? [];
  if (need.feature === 'Fighting Style' && !traits.some((t) => /^Fighting Style\b/.test(t.name)) && !classLevels(pc).some((c) => c.level >= (FIGHTING_STYLE[c.id] ?? 99))) out.push('Fighting Style Feature');
  if (need.feature === 'Spellcasting' && !traits.some((t) => /^(Spellcasting|Pact Magic)\b/.test(t.name)) && !classLevels(pc).some((c) => CASTERS.has(c.id))) out.push('Spellcasting Feature');
  const taken = featsTaken(pc);
  if (feat.id === 'magic-initiate') {
    if (SPELL_LISTS.every((l) => taken.includes(`Magic Initiate (${l})`))) out.push('Taken with every spell list');
  } else if (!feat.repeatable && taken.includes(feat.name)) out.push('Already taken');
  return out;
}

/** Whether a character can take a feat: its prerequisites met, and not taken already unless it's repeatable. */
export const featAllowed = (pc: FeatPc, feat: Feat2024) => featBlockers(pc, feat).length === 0;

/**
 * A feat's choices: Magic Initiate's list, ability and spells (two cantrips and
 * a level 1 spell); Skilled's three skills or tools; Ability Score
 * Improvement's increases (+2 to one, or +1 to two); the ability Grappler or
 * an Epic Boon increases.
 */
export type FeatChoices = { list?: SpellList; ability?: Ability; spells?: { name: string; level: number }[]; proficiencies?: string[]; increases?: Partial<Abilities> };

/** Whether a feat's choices are complete and within its rules. */
export function featChoicesValid(feat: Feat2024, c: FeatChoices): boolean {
  switch (feat.id) {
    case 'magic-initiate':
      return Boolean(c.list && c.ability && ['int', 'wis', 'cha'].includes(c.ability)) && (c.spells ?? []).filter((s) => s.level === 0).length === 2 && (c.spells ?? []).filter((s) => s.level === 1).length === 1 && (c.spells ?? []).length === 3;
    case 'skilled':
      return new Set(c.proficiencies ?? []).size === 3 && (c.proficiencies ?? []).every((p) => SKILL_NAMES.includes(p) || TOOLS.includes(p));
    case 'ability-score-improvement': {
      const v = Object.values(c.increases ?? {}).filter(Boolean).sort().join();
      return v === '2' || v === '1,1';
    }
    case 'grappler':
      return c.ability === 'str' || c.ability === 'dex';
  }
  if (feat.category === 'Epic Boon') return Boolean(c.ability);
  return true;
}

/** A feat's ability increases (capped at 20; an Epic Boon's at 30). */
export function featScores(scores: Abilities, feat: Feat2024, c: FeatChoices): Abilities {
  const out = { ...scores };
  const add = (a: Ability, n: number, cap: number) => (out[a] = Math.max(out[a], Math.min(cap, out[a] + n)));
  if (feat.id === 'ability-score-improvement') {
    for (const [a, n] of Object.entries(c.increases ?? {}) as [Ability, number][]) if (n) add(a, Math.min(2, n), 20);
  } else if (feat.id === 'grappler' && (c.ability === 'str' || c.ability === 'dex')) add(c.ability, 1, 20);
  else if (feat.category === 'Epic Boon' && c.ability) add(c.ability, 1, 30);
  return out;
}

/** The spells a feat gives (Magic Initiate's). */
export const featSpells = (feat: Feat2024 | undefined, c: FeatChoices) => (feat?.id === 'magic-initiate' ? (c.spells ?? []).slice(0, 3) : []);
/** The skills and tools a feat gives (Skilled's). */
export const featProficiencies = (feat: Feat2024 | undefined, c: FeatChoices) => (feat?.id === 'skilled' ? (c.proficiencies ?? []).slice(0, 3) : []);

/** A feat for the sheet (source 'Feat'), its choices noted in its text. */
export function featFeature(feat: Feat2024, c: FeatChoices, level: number, scores: Abilities): Feature {
  const name = feat.id === 'magic-initiate' && c.list ? `Magic Initiate (${c.list})` : feat.name;
  const spells = featSpells(feat, c);
  const notes = [
    spells.length ? `Spells: ${spells.map((s) => s.name).join(', ')}.${c.ability ? ` Spellcasting ability: ${ABILITY_NAME[c.ability]}.` : ''}` : '',
    featProficiencies(feat, c).length ? `Proficiencies: ${featProficiencies(feat, c).join(', ')}.` : '',
  ].filter(Boolean);
  return originFeature({ name, text: [feat.text, ...notes].join('\n\n') }, 'Feat', level, scores);
}

/** Spell picks by name, without repeats (the first one stays). */
const uniqueSpells = <T extends { name: string }>(list: T[]) => list.filter((s, i) => list.findIndex((x) => x.name.toLowerCase() === s.name.toLowerCase()) === i);
const appendLine = (text: string | undefined, line: string) => (line ? [text?.trimEnd(), line].filter(Boolean).join('\n') : (text ?? ''));

/**
 * Taking a feat (Level Up, or the creator): its feature, its ability
 * increases (and the hit points a higher Constitution brings), and what it
 * does to the sheet: Alert's initiative, Skilled's skills and tools, Magic
 * Initiate's spells (and a spellcasting ability for a sheet with none),
 * Defense's +1 AC in armor and Archery's +2 to ranged attacks (`item` tells
 * armor and ranged weapons apart). The rest is in its text.
 */
export function takeFeat(pc: PlayerCharacter, feat: Feat2024, c: FeatChoices = {}, item?: (name: string) => ItemInfo | undefined): Partial<PlayerCharacter> {
  const abilities = featScores(pc.abilities, feat, c);
  const conGain = (modifier(abilities.con) - modifier(pc.abilities.con)) * pc.level;
  const changes: Partial<PlayerCharacter> = { abilities, traits: [...(pc.traits ?? []), featFeature(feat, c, pc.level, abilities)] };
  if (conGain) changes.hp = { ...pc.hp, max: pc.hp.max + conGain, current: pc.hp.current + conGain };
  if (feat.id === 'alert') changes.initiativeBonus = pc.initiativeBonus + proficiencyBonus(pc.level);
  const profs = featProficiencies(feat, c);
  if (profs.length) {
    changes.skills = [...new Set([...pc.skills, ...profs.filter((p) => SKILL_NAMES.includes(p))])];
    changes.proficiencies = appendLine(pc.proficiencies, profs.filter((p) => !SKILL_NAMES.includes(p)).join(', '));
  }
  const spells = featSpells(feat, c);
  if (spells.length) {
    changes.spells = uniqueSpells([...pc.spells, ...spells.map((s) => ({ ...s, prepared: true }))]);
    if (!pc.spellcasting && c.ability) changes.spellcasting = c.ability;
  }
  if (item && feat.id === 'defense' && pc.inventory.some((it) => it.equipped && isBodyArmor(item(it.name)))) changes.ac = pc.ac + 1;
  if (item && feat.id === 'archery') changes.attacks = pc.attacks.map((a) => (isRangedWeapon(item(a.name)) ? { ...a, bonus: a.bonus + 2 } : a));
  return changes;
}

// ── Leveling up ─────────────────────────────────────────────────────────

/**
 * What a character's origins bring at a new character level (Level Up adds
 * it to the class's): the species traits that start there (Draconic Flight,
 * Large Form), a lineage's spell (and its free casting), Dwarven Toughness's
 * hit point, Alert's bonus growing with the Proficiency Bonus, and the
 * counted traits (Breath Weapon) brought up to the level. Nothing for a
 * character not built from the SRD 5.2's species.
 */
export function originLevelUp(pc: PlayerCharacter, level: number): Partial<PlayerCharacter> {
  const species = speciesById(pc.speciesId);
  const from = pc.level;
  const changes: Partial<PlayerCharacter> = {};
  const traits = pc.traits ?? [];
  const picks: SpeciesPicks = { lineageId: pc.lineageId, lineageAbility: lineageAbilityOf(pc) };
  const had = new Set(traits.map((t) => t.name));
  const fresh = species ? speciesTraits(species, picks, level).filter((t) => !had.has(t.name) && !speciesTraits(species, picks, from).some((x) => x.name === t.name)) : [];
  const next = refreshOriginFeatures([...traits, ...fresh.map((t) => originFeature(t, species!.name, level, pc.abilities))], level, pc.abilities);
  if (fresh.length || JSON.stringify(next) !== JSON.stringify(traits)) changes.traits = next;
  const spells = speciesSpells(species, pc.lineageId, level).filter((s) => !pc.spells.some((p) => p.name.toLowerCase() === s.name.toLowerCase()));
  if (spells.length) changes.spells = [...pc.spells, ...spells.map((s) => ({ ...s, prepared: true }))];
  const tough = toughnessHp(species, level) - toughnessHp(species, from);
  if (tough) changes.hp = { ...pc.hp, max: pc.hp.max + tough, current: pc.hp.current + tough };
  if (featsTaken(pc).includes('Alert')) {
    const grow = proficiencyBonus(level) - proficiencyBonus(from);
    if (grow) changes.initiativeBonus = pc.initiativeBonus + grow;
  }
  return changes;
}

/** The ability a lineage casts with, from its trait's text ("Spellcasting ability: Wisdom."). */
const lineageAbilityOf = (pc: Pick<PlayerCharacter, 'traits'>): Ability | null => {
  const named = /Spellcasting ability: (\w+)\./.exec((pc.traits ?? []).find((t) => /^(Elven Lineage|Fiendish Legacy|Gnomish Lineage): /.test(t.name))?.text ?? '')?.[1];
  return ABILITIES.find((a) => ABILITY_NAME[a] === named) ?? null;
};

// ── The creator ─────────────────────────────────────────────────────────

/**
 * What the 2024 creator picks beyond the 2014 draft (Draft.origin): the
 * background's ability increases and gear package, a tool where the
 * background lets you choose one, the species' size, lineage ability and the
 * two languages, an alignment, and each Origin feat's choices (the
 * background's, and a human's Versatile feat).
 */
export type OriginPicks = {
  /** +2 and +1, or +1 to three: among the background's three abilities. */
  increases: Partial<Abilities>;
  /** The background's equipment: package A, or B (its gold). */
  gear: 'A' | 'B';
  /** The background's tool, where it's a choice (Soldier: a gaming set). */
  tool: string;
  /** Medium or Small, for a species that picks (else its own). */
  size: string;
  /** The ability a lineage's spells are cast with. */
  lineageAbility: Ability | null;
  languages: string[];
  alignment: string;
  /** The background's Origin feat's choices (`id`: the feat, for a background of your own). */
  feat: { id: string | null } & FeatChoices;
  /** A human's Versatile Origin feat and its choices. */
  versatile: { id: string | null } & FeatChoices;
  /** The Fighting Style feat a class's Fighting Style feature gives (a fighter's at 1, a paladin's or ranger's at 2). */
  style?: { id: string | null };
};

export const emptyOrigin = (): OriginPicks => ({ increases: {}, gear: 'A', tool: '', size: '', lineageAbility: null, languages: [], alignment: '', feat: { id: null }, versatile: { id: null }, style: { id: null } });
export const originOf = (d: Pick<Draft, 'origin'>): OriginPicks => ({ ...emptyOrigin(), ...d.origin });

/** The abilities a draft's background lets increase: its three, or any for a background of your own. */
export const increaseChoices = (d: Pick<Draft, 'backgroundId'>): Ability[] => backgroundById(d.backgroundId)?.abilities ?? [...ABILITIES];

/** Whether increases are a background's: +2 and +1 to two different abilities, or +1 to three, all among `allowed`. */
export function increasesValid(increases: Partial<Abilities>, allowed: readonly Ability[]): boolean {
  const given = (Object.entries(increases) as [Ability, number][]).filter(([, n]) => n);
  if (given.some(([a, n]) => !allowed.includes(a) || (n !== 1 && n !== 2))) return false;
  const pattern = given.map(([, n]) => n).sort().join();
  return pattern === '1,2' || pattern === '1,1,1';
}

/** The increases as picked so far, kept within the rules: among the allowed abilities, +1 or +2 each, three at most in all and one +2. */
export function keptIncreases(increases: Partial<Abilities>, allowed: readonly Ability[]): Abilities {
  const out: Abilities = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  let total = 0;
  let twos = 0;
  for (const a of ABILITIES) {
    const n = increases[a] ?? 0;
    if (!allowed.includes(a) || (n !== 1 && n !== 2) || total + n > 3 || (n === 2 && twos)) continue;
    out[a] = n;
    total += n;
    if (n === 2) twos++;
  }
  return out;
}

/** The feat a draft's background gives (a background of your own: the one picked), and its choices. */
export function backgroundFeat(d: Pick<Draft, 'backgroundId' | 'origin'>): { feat: Feat2024 | undefined; choices: FeatChoices } {
  const bg = backgroundById(d.backgroundId);
  const o = originOf(d);
  const feat = featById(bg ? bg.feat : o.feat.id);
  return { feat, choices: { ...o.feat, ...(bg?.featList ? { list: bg.featList } : {}) } };
}

/** A human's Versatile feat and its choices (none for anyone else). */
export function versatileFeat(d: Pick<Draft, 'speciesId' | 'origin'>): { feat: Feat2024 | undefined; choices: FeatChoices } {
  const o = originOf(d);
  return { feat: d.speciesId === 'human' ? featById(o.versatile.id) : undefined, choices: o.versatile };
}

/** Whether a draft's class has its Fighting Style feature by the draft's level (2024: a feat to pick). */
export const draftHasStyle = (d: Pick<Draft, 'level'>, cls: CharacterClass | undefined) => Boolean(cls?.levels.slice(0, Math.max(1, d.level)).some((l) => l.features.some((t) => t.name === 'Fighting Style')));

/** The Fighting Style feat a draft picked, if its class has the feature by its level. */
export function styleFeat(d: Pick<Draft, 'level' | 'origin'>, cls: CharacterClass | undefined): Feat2024 | undefined {
  const feat = featById(originOf(d).style?.id);
  return feat?.category === 'Fighting Style' && draftHasStyle(d, cls) ? feat : undefined;
}

/** The draft's Origin feats, the background's first. */
const draftFeats = (d: Draft) => [backgroundFeat(d), versatileFeat(d)].filter((f): f is { feat: Feat2024; choices: FeatChoices } => Boolean(f.feat));

/** The skills and tools Skilled gives a draft, and the spells Magic Initiate does. */
const draftFeatProficiencies = (d: Draft) => draftFeats(d).flatMap(({ feat, choices }) => featProficiencies(feat, choices));

/** The ability a draft's origin spells cast with, for a sheet whose class doesn't cast: a feat's, else the lineage's. */
const originAbility = (d: Draft): Ability | null => draftFeats(d).find(({ choices }) => choices.ability)?.choices.ability ?? originOf(d).lineageAbility;

/** Every spell a draft's origins give: the lineage's to its level, Tiefling's Thaumaturgy, Magic Initiate's. */
export function originSpells(d: Draft): { name: string; level: number }[] {
  const level = Math.max(1, Math.min(20, d.level));
  return uniqueSpells([...speciesSpells(speciesById(d.speciesId), d.subraceId, level), ...draftFeats(d).flatMap(({ feat, choices }) => featSpells(feat, choices))]);
}

/** The gear on a sheet as attacks and Armor Class (`item` finds an item in the compendium; `traits` for Unarmored Defense and the like). */
export function gearStats(inventory: Item[], scores: Abilities, level: number, item: (name: string) => ItemInfo | undefined, traits: Feature[] = []): { ac: number; attacks: PlayerCharacter['attacks'] } {
  return { ac: sheetArmorClass({ abilities: scores, inventory, traits }, item), attacks: weaponAttacks(inventory, scores, level, item) };
}

/**
 * The gold a class's starting equipment comes with: its option's "and 15 GP",
 * or the option that's only gold ("(B) 75 GP"), from the choice's words.
 */
export function classGold(choice: { desc?: string; options: unknown[] } | undefined, picked: number): number {
  if (!choice?.desc) return 0;
  const letter = String.fromCharCode(65 + picked);
  const part = new RegExp(`\\(${letter}\\)(.*?)(?=\\([A-Z]\\)|$)`).exec(choice.desc)?.[1] ?? '';
  return Number(/(\d+) GP/.exec(part)?.[1] ?? 0);
}

/**
 * The 2024 creator (CreationRules) for a ruleset whose classes it reads
 * through `rules` (the ruleset itself: its classes, their features, slots and
 * spell counts, and its proficiency bonus).
 */
export function originCreation(rules: () => Ruleset): CreationRules {
  const draftSpecies = (d: Draft) => speciesById(d.speciesId);
  const draftClass = (d: Draft): CharacterClass | undefined => rules().classes.find((c) => c.id === d.classId);
  const draftBackground = (d: Draft) => backgroundById(d.backgroundId);
  const abilityBonusesOf = (d: Draft): Abilities => (d.backgroundId || d.customBackground.trim() ? keptIncreases(originOf(d).increases, increaseChoices(d)) : keptIncreases({}, []));
  const finalScores = (d: Draft): Abilities => {
    const bonus = abilityBonusesOf(d);
    return Object.fromEntries(ABILITIES.map((a) => [a, Math.min(20, d.base[a] + bonus[a])])) as Abilities;
  };
  const draftSkills = (d: Draft): string[] => [...new Set([...d.speciesSkills, ...d.classSkills, ...d.backgroundSkills, ...draftFeatProficiencies(d).filter((p) => SKILL_NAMES.includes(p))])];
  const draftEquipment = (d: Draft): { name: string; qty: number }[] => {
    const cls = draftClass(d);
    const bg = draftBackground(d);
    const o = originOf(d);
    const picked = (cls?.equipmentChoices ?? []).flatMap((choice, i) => choice.options[d.equipment[i] ?? 0] ?? []);
    const pack = bg && o.gear === 'A' ? bg.equipment.map((it) => (it.name === 'Gaming Set' && o.tool ? { ...it, name: o.tool } : it)) : [];
    const merged = new Map<string, { name: string; qty: number }>();
    for (const it of [...(cls?.equipment ?? []), ...picked, ...pack]) merged.set(it.name, { name: it.name, qty: (merged.get(it.name)?.qty ?? 0) + it.qty });
    return [...merged.values()];
  };

  /** The species', class's and feats' features to a level. */
  const features = (species: Species2024 | undefined, picks: SpeciesPicks, cls: CharacterClass | undefined, level: number, scores: Abilities, feats: { feat: Feat2024; choices: FeatChoices }[], withSubclass: boolean) => {
    const r = rules();
    return mergeFeatures([], [
      ...(species ? speciesTraits(species, picks, level).map((t) => originFeature(t, species.name, level, scores)) : []),
      ...(cls ? Array.from({ length: level }, (_, i) => r.featuresAt(cls, i + 1, withSubclass)).flat() : []).map(({ trait, source }) => r.toFeature(trait, source, cls, level, scores)),
      ...feats.map(({ feat, choices }) => featFeature(feat, choices, level, scores)),
    ]);
  };

  /**
   * The sheet a draft makes: scores with the background's increases (none
   * above 20), hit points (the die's most at 1st level, the average after, and
   * Dwarven Toughness), the species' traits and the class's features to the
   * level, the Origin feats (Alert's initiative, Skilled's proficiencies, Magic
   * Initiate's spells), Armor Class and attacks from the gear, the
   * background's package A or its gold, spells from the class and the origins.
   */
  const buildCharacter = (d: Draft, item: (name: string) => ItemInfo | undefined): Partial<PlayerCharacter> => {
    const r = rules();
    const species = draftSpecies(d);
    const lineage = lineageOf(species, d.subraceId);
    const cls = draftClass(d);
    const bg = draftBackground(d);
    const o = originOf(d);
    const level = Math.max(1, Math.min(20, d.level));
    const hitDie = cls?.hitDie ?? 8;
    const withSubclass = Boolean(cls?.subclass && level >= cls.subclass.level);
    const feats = draftFeats(d);
    const picks = { lineageId: d.subraceId, lineageAbility: o.lineageAbility, size: o.size };
    // A level 20 barbarian's or monk's scores go past 20 (Primal Champion, Body and Mind).
    const scores = withFeatureIncreases(finalScores(d), features(species, picks, cls, level, finalScores(d), feats, withSubclass));
    const traits = features(species, picks, cls, level, scores, feats, withSubclass);

    const inventory: Item[] = draftEquipment(d).map((it) => {
      const info = item(it.name);
      return { name: it.name, qty: it.qty, weight: info?.weight || undefined, equipped: info?.category === 'Armor' || info?.category === 'Weapon' ? true : undefined };
    });
    const gear = gearStats(inventory, scores, level, item, traits);
    const featProfs = draftFeatProficiencies(d);
    const tools = [bg ? (bg.toolChoice ? o.tool || bg.tool : bg.tool) : '', ...featProfs.filter((p) => !SKILL_NAMES.includes(p))].filter(Boolean);
    const languages = species || o.languages.length ? `Languages: ${['Common', ...o.languages].join(', ')}` : '';
    const proficiencies = [cls?.proficiencies.length ? cls.proficiencies.join(', ') : '', tools.join(', '), languages].filter(Boolean).join('\n');
    const classSpells = d.spells.map((s) => ({ ...s, prepared: true, ...(cls ? { className: cls.name } : {}) }));
    const spells = uniqueSpells([...classSpells, ...originSpells(d).map((s) => ({ ...s, prepared: true }))]);
    const hp = firstLevelHp(hitDie, scores.con) + (level - 1) * averageLevelHp(hitDie, scores.con) + featureHp({ className: cls?.name ?? '', classId: cls?.id, level, traits });
    const alert = feats.some(({ feat }) => feat.id === 'alert');

    const classGp = (cls?.equipmentChoices ?? []).reduce((sum, choice, i) => sum + classGold(choice, d.equipment[i] ?? 0), 0);
    const built: Partial<PlayerCharacter> = {
      worldId: d.worldId,
      name: d.name.trim(),
      player: d.player.trim(),
      species: species?.name ?? d.customSpecies.trim(),
      className: cls?.name ?? d.customClass.trim(),
      subclass: withSubclass ? cls!.subclass!.name : '',
      background: bg?.name ?? d.customBackground.trim(),
      level,
      abilities: scores,
      saves: cls?.saves ?? [],
      skills: draftSkills(d),
      hp: { max: hp, current: hp, temp: 0 },
      ac: gear.ac,
      speed: lineage?.speed ?? species?.speed ?? 30,
      ...(species ? { size: o.size && species.sizes.includes(o.size) ? o.size : species.sizes[0] } : {}),
      ...(o.alignment ? { alignment: o.alignment } : {}),
      initiativeBonus: alert ? r.proficiencyBonus(level) : 0,
      ...(species?.id === 'human' ? { inspiration: true } : {}),
      slots: r.slotsAt(cls, level),
      ...(r.isPactCaster(cls) ? { pact: r.pactAt(cls, level) } : {}),
      spellcasting: cls?.spellcasting ?? (spells.length ? originAbility(d) : null),
      spells,
      attacks: gear.attacks,
      inventory,
      currency: { cp: 0, sp: 0, ep: 0, gp: (bg ? (o.gear === 'A' ? bg.gold : bg.otherGold) : 0) + classGp, pp: 0 },
      proficiencies,
      traits,
      speciesId: species?.id,
      ...(lineage ? { lineageId: lineage.id } : {}),
      classId: cls?.id,
      subclassId: withSubclass ? cls!.subclass!.id : undefined,
      hitDie,
    };
    // The Fighting Style feat, taken on the finished sheet (Defense's +1 in armor, Archery's +2 to ranged attacks).
    const style = styleFeat(d, cls);
    return style ? { ...built, ...takeFeat({ ...built, expertise: [], deathSaves: { successes: 0, failures: 0 }, conditions: [] } as unknown as PlayerCharacter, style, {}, item) } : built;
  };

  return {
    steps: ['basics', 'class', 'background', 'species', 'abilities', 'equipment', 'spells', 'review'],
    abilityBonuses: 'background',
    emptyDraft: (worldId) => ({ ...emptyDraft2014(worldId), origin: emptyOrigin() }),
    draftSpecies,
    draftClass,
    draftBackground,
    abilityBonusesOf,
    finalScores,
    draftSkills,
    draftEquipment,
    buildCharacter,
    /**
     * A species (and lineage) and class to a level, without the creator (the
     * sample party): the species' traits and the class's features. The
     * lineage's spells cast with the class's ability, else Charisma.
     */
    srdBuild(speciesId, lineageId, classId, level, scores, srdSubclass) {
      const species = speciesById(speciesId);
      const cls = rules().classes.find((c) => c.id === classId);
      const withSubclass = Boolean(srdSubclass && cls?.subclass && level >= cls.subclass.level);
      const lineageAbility = species?.lineage?.spellcasting ? (cls?.spellcasting && ['int', 'wis', 'cha'].includes(cls.spellcasting) ? cls.spellcasting : 'cha') : null;
      return {
        traits: features(species, { lineageId, lineageAbility }, cls, level, scores, [], withSubclass),
        speciesId: species?.id,
        ...(lineageOf(species, lineageId) ? { lineageId } : {}),
        classId: cls?.id,
        subclassId: withSubclass ? cls!.subclass!.id : undefined,
        hitDie: cls?.hitDie,
      };
    },
  };
}

/** Every species trait, lineage option and feat of the SRD 5.2, for Add Feature ('features' adds the classes'). */
export const ORIGIN_FEATURES: FeatureEntry[] = [
  ...SPECIES_2024.flatMap((s): FeatureEntry[] => [
    ...s.traits.map((t) => ({ name: t.name, text: t.text, source: s.name, group: 'Species' as const })),
    ...(s.lineage?.options ?? []).flatMap((o) => speciesTraits(s, { lineageId: o.id }, 1).filter((t) => t.name === o.boon || t.name === `${s.lineage!.trait}: ${o.name}`)).map((t) => ({ ...t, source: s.name, group: 'Species' as const })),
  ]),
  ...FEATS_2024.map((f): FeatureEntry => ({ name: f.name, text: f.text, source: f.category, group: 'Feat' })),
];

