import type { CharacterClass, Trait } from '@/lib/compendium/classes';
import { actionKind, modifier, proficiencyBonus, usesFromText } from '@/lib/tabletop';
import { newId, type Abilities, type Ability, type ClassEntry, type Feature, type PlayerCharacter } from '@/lib/model';
import type { FeatureEntry, Invocation, Ruleset } from '../types';
import data from './classes.json';

/**
 * srd52/classes.ts — the 2024 rules' classes (SRD 5.2): the twelve, each with
 * all 20 levels (features, the class table's columns, spell slots, cantrips
 * and prepared spells) and its one SRD subclass, from 3rd level; and the
 * warlock's Eldritch Invocation options. classes.json is made by
 * scripts/srd52-classes.mjs from the Library's 'srd-2024' records, the tables
 * written out from the SRD 5.2's and checked by hand. Pure; tests beside it.
 *
 * What differs from the 2014 rules' (lib/compendium/classes.ts):
 *   - every subclass comes at level 3; level 19 is an Epic Boon (extra.epic_boon);
 *   - `spellsKnown` is the Prepared Spells column: every caster prepares a set
 *     number, by level (no ability modifier); Paladins and Rangers cast from level 1;
 *   - the class columns are `extra`: rages, rage_damage, weapon_mastery,
 *     bardic_die, channel_divinity, wild_shape, second_wind, action_surge,
 *     indomitable, martial_arts, focus_points, unarmored_movement,
 *     favored_enemy, sneak_attack, sorcery_points, metamagic, invocations,
 *     pact_slots, slot_level, mystic_arcanum;
 *   - Pact Boons are invocations (Pact of the Blade, Chain, Tome).
 */

export const CLASSES_2024 = data.classes as unknown as CharacterClass[];
export const INVOCATIONS_2024 = data.invocations as unknown as Invocation[];

/** The ability each class leans on most (2024's Primary Ability: a Fighter's is Strength or Dexterity, a Monk's Dexterity and Wisdom…; the first here). */
export const PRIMARY_2024: Record<string, Ability> = { barbarian: 'str', bard: 'cha', cleric: 'wis', druid: 'wis', fighter: 'str', monk: 'dex', paladin: 'str', ranger: 'dex', rogue: 'dex', sorcerer: 'cha', warlock: 'cha', wizard: 'int' };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const classOf = (pc: Pick<PlayerCharacter, 'classId' | 'className'>) => CLASSES_2024.find((c) => c.id === pc.classId) ?? CLASSES_2024.find((c) => same(c.name, pc.className));

/** The class (and, from level 3 with the SRD's subclass, subclass) features gained at a level. */
export function featuresAt(cls: CharacterClass, level: number, withSubclass: boolean): { trait: Trait; source: string }[] {
  const own = (cls.levels[level - 1]?.features ?? []).map((trait) => ({ trait, source: cls.name }));
  const sub = withSubclass && cls.subclass ? (cls.subclassLevels.find((l) => l.level === level)?.features ?? []).map((trait) => ({ trait, source: cls.subclass!.name })) : [];
  return [...own, ...sub];
}

const signedMod = (n: number) => (n ? (n > 0 ? `+${n}` : `${n}`) : '');

/** A row's class columns at a level (1-20). */
export const columns = (cls: CharacterClass | undefined, level: number) => (cls?.levels[Math.min(20, Math.max(1, level)) - 1]?.extra ?? {}) as Record<string, number | undefined>;

type Mechanics = Pick<Feature, 'uses' | 'roll' | 'action' | 'spell'>;

/**
 * A feature's uses, roll, action and the spell it casts without a slot, for
 * the ones the 2024 tables count (Rage, Second Wind, Bardic Inspiration,
 * Channel Divinity, Wild Shape, Focus Points, Favored Enemy's Hunter's Mark…);
 * the rest read from their words. `level` is the level in the class it's
 * from (the total, for a species' trait).
 */
export function mechanics(name: string, text: string, cls: CharacterClass | undefined, level: number, scores: Abilities): Mechanics {
  const x = columns(cls, level);
  const mod = (a: Ability) => modifier(scores[a]);
  const uses = (max: number, reset: 'short' | 'long') => (max > 0 ? { max, used: 0, reset } : null);
  /** One use back on a short rest, all on a long one (2024's Rage, Second Wind, Channel Divinity, Wild Shape). */
  const oneBack = (max: number) => (max > 0 ? { max, used: 0, reset: 'long' as const, recover: 1 } : null);
  const base: Mechanics = { uses: usesFromText(text), action: actionKind(text) };
  const is = (n: string) => name === n || name.startsWith(`${n} (`);
  if (is('Rage')) return { uses: oneBack(x.rages ?? 2), action: 'bonus' };
  if (is('Second Wind')) return { uses: oneBack(x.second_wind ?? 2), roll: `1d10+${level}`, action: 'bonus' };
  if (is('Action Surge')) return { uses: uses(x.action_surge || 1, 'short'), action: 'passive' };
  if (is('Indomitable')) return { uses: uses(x.indomitable || 1, 'long'), action: 'passive' };
  // Bardic Inspiration: back on a long rest; from level 5 (Font of Inspiration) on a short one too.
  if (is('Bardic Inspiration')) return { uses: uses(Math.max(1, mod('cha')), level >= 5 ? 'short' : 'long'), roll: `1d${x.bardic_die || 6}`, action: 'bonus' };
  if (name === 'Cutting Words') return { uses: null, roll: `1d${x.bardic_die || 6}`, action: 'reaction' };
  if (is('Channel Divinity')) return { uses: oneBack(x.channel_divinity || 2), action: 'action' };
  if (is('Wild Shape')) return { uses: oneBack(x.wild_shape || 2), action: 'bonus' };
  if (name === "Monk's Focus") return { uses: uses(x.focus_points || level, 'short'), action: 'passive' };
  if (name === 'Uncanny Metabolism') return { uses: uses(1, 'long'), roll: `1d${x.martial_arts ?? 6}+${level}`, action: 'passive' };
  if (name === 'Quivering Palm') return { uses: null, roll: '10d12', action: 'action' };
  // Brutal Strike: 1d10 more; 2d10 from level 17 (Improved Brutal Strike).
  if (name === 'Brutal Strike') return { uses: null, roll: level >= 17 ? '2d10' : '1d10', action: 'passive' };
  if (is('Martial Arts')) return { uses: null, roll: `1d${x.martial_arts ?? 6}${signedMod(mod('dex'))}`, action: 'bonus' };
  if (is('Deflect Attacks')) return { uses: null, roll: `1d10${signedMod(mod('dex') + level)}`, action: 'reaction' };
  if (is('Sneak Attack')) return { uses: null, roll: `${x.sneak_attack ?? 1}d6`, action: 'passive' };
  if (/^Lay on Hands$/i.test(name)) return { uses: uses(5 * level, 'long'), action: 'bonus' };
  if (name === 'Font of Magic') return { uses: uses(x.sorcery_points || level, 'long'), action: 'bonus' };
  if (name === 'Innate Sorcery') return { uses: uses(2, 'long'), action: 'bonus' };
  if (name === 'Favored Enemy') return { uses: uses(x.favored_enemy ?? 2, 'long'), action: 'bonus', spell: "Hunter's Mark" };
  if (name === 'Contact Patron') return { uses: uses(1, 'long'), action: 'action', spell: 'Contact Other Plane' };
  if (name.startsWith('Mystic Arcanum')) return { uses: uses(1, 'long'), action: 'action' };
  // Spells cast once without a slot, back on a long rest.
  if (name === "Paladin's Smite") return { uses: uses(1, 'long'), action: 'bonus', spell: 'Divine Smite' };
  if (name === 'Faithful Steed') return { uses: uses(1, 'long'), action: 'action', spell: 'Find Steed' };
  if (name === 'Dragon Companion') return { uses: uses(1, 'long'), action: 'action', spell: 'Summon Dragon' };
  // Signature Spells: each of two 3rd-level spells once, back on a short or long rest.
  if (name === 'Signature Spells') return { uses: uses(2, 'short'), action: 'action' };
  if (name === 'Tireless') return { uses: uses(Math.max(1, mod('wis')), 'long'), roll: `1d8${signedMod(mod('wis'))}`, action: 'action' };
  if (name === "Nature's Veil") return { uses: uses(Math.max(1, mod('wis')), 'long'), action: 'bonus' };
  if (['Arcane Recovery', 'Magical Cunning', 'Sorcerous Restoration', 'Natural Recovery', 'Divine Intervention'].includes(name)) return { uses: uses(1, 'long'), action: name === 'Divine Intervention' ? 'action' : 'passive' };
  if (name === 'Wholeness of Body') return { uses: uses(Math.max(1, mod('wis')), 'long'), roll: `1d${x.martial_arts ?? 8}${signedMod(mod('wis'))}`, action: 'bonus' };
  if (name === "Dark One's Own Luck") return { uses: uses(Math.max(1, mod('cha')), 'long'), roll: '1d10', action: 'passive' };
  if (name === 'Hurl Through Hell') return { uses: uses(1, 'long'), roll: '8d10', action: 'passive' };
  if (['Cunning Action', 'Steady Aim'].includes(name)) return { ...base, action: 'bonus' };
  // A species' (the origins' data): Breath Weapon's uses are the proficiency bonus, its dice grow with the character.
  if (is('Breath Weapon')) return { uses: uses(proficiencyBonus(level), 'long'), roll: `${level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1}d10`, action: 'action' };
  if (is('Relentless Endurance')) return { uses: uses(1, 'long'), action: 'passive' };
  return base;
}

/** A feature for the sheet, with its mechanics. */
export function toFeature(trait: Trait, source: string, cls: CharacterClass | undefined, level: number, scores: Abilities): Feature {
  const m = mechanics(trait.name, trait.text, cls, level, scores);
  return { id: newId(), name: trait.name, source, text: trait.text, uses: m.uses, ...(m.roll ? { roll: m.roll } : {}), action: m.action, ...(m.spell ? { spell: m.spell } : {}) };
}

/**
 * The class a feature grows with, and the level that counts for it (as the
 * 2014 rules' featureOwner): one class, at the character's level; several,
 * the class or subclass it's from, at the level in it; else none, at the total.
 */
export function featureOwner(classes: ClassEntry[], f: { name: string; source: string }): { cls: CharacterClass | undefined; level: number } {
  const total = classes.reduce((sum, c) => sum + c.level, 0);
  if (classes.length === 1) return { cls: classOf(classes[0]!), level: total };
  const owner =
    classes.find((c) => same(c.className, f.source) || (c.subclass && same(c.subclass, f.source)) || same(classOf(c)?.subclass?.name ?? '', f.source)) ??
    classes.find((c) => classOf(c)?.levels.some((l) => l.features.some((t) => t.name === f.name)));
  return owner ? { cls: classOf(owner), level: owner.level } : { cls: undefined, level: total };
}

/** Counted features (Rage's uses, Sneak Attack's dice, Favored Enemy's casts…) brought up to the character's levels; others are left as they are. */
export function refreshFeatures(traits: Feature[], classes: ClassEntry[], scores: Abilities): Feature[] {
  return traits.map((f) => {
    const { cls, level } = featureOwner(classes, f);
    const next = mechanics(f.name, f.text, cls, level, scores);
    if (!next.uses && !next.roll) return f;
    return { ...f, roll: next.roll ?? f.roll, uses: next.uses ? { ...next.uses, used: Math.min(f.uses?.used ?? 0, next.uses.max) } : f.uses };
  });
}

// ── Spellcasting ────────────────────────────────────────────────────────

export const isPactCaster = (cls: Pick<CharacterClass, 'id'> | undefined) => cls?.id === 'warlock';

/** A class's spell slots at a level ([max, used] for levels 1-9); a warlock's are Pact Magic (pactAt), not these. */
export function slotsAt(cls: CharacterClass | undefined, level: number, used: [number, number][] = []): [number, number][] {
  const slots = isPactCaster(cls) ? Array<number>(9).fill(0) : cls?.levels[Math.min(20, Math.max(1, level)) - 1]?.slots;
  return Array.from({ length: 9 }, (_, i) => {
    const max = slots?.[i] ?? used[i]?.[0] ?? 0;
    return [max, Math.min(used[i]?.[1] ?? 0, max)] as [number, number];
  });
}

/** A warlock's Pact Magic at a class level (all its slots of one level, keeping what's spent); undefined for any other class. */
export function pactAt(cls: CharacterClass | undefined, level: number, used = 0): PlayerCharacter['pact'] {
  if (!isPactCaster(cls)) return undefined;
  const row = cls!.levels[Math.min(20, Math.max(1, level)) - 1]?.slots ?? [];
  const at = row.findIndex((n) => n > 0);
  return at < 0 ? undefined : { level: at + 1, max: row[at]!, used: Math.min(used, row[at]!) };
}

/**
 * How many spells a 2024 caster has at a level: cantrips, the Prepared Spells
 * column (the spells on their list, picked as it grows: `prepared` is false,
 * as it's a count to pick to, not their modifier plus level), and the highest
 * spell level they can prepare (a warlock's, its Pact Magic's slot level).
 */
export function spellCounts(cls: CharacterClass | undefined, level: number, _scores?: Abilities): { cantrips: number; spells: number; maxLevel: number; prepared: boolean } {
  const row = cls?.levels[Math.min(20, Math.max(1, level)) - 1];
  if (!cls?.spellcasting || !row?.slots || level < 1) return { cantrips: 0, spells: 0, maxLevel: 0, prepared: false };
  const maxLevel = row.slots.reduce((m, n, i) => (n > 0 ? i + 1 : m), 0);
  return { cantrips: row.cantrips, spells: maxLevel ? row.spellsKnown : 0, maxLevel, prepared: false };
}

// ── Every feature, for Add Feature ──────────────────────────────────────

/**
 * Every feature and trait of a ruleset's classes, subclasses, species,
 * backgrounds and feats (read through the ruleset, so what fills those hooks
 * is picked up), for picking one onto a sheet.
 */
export function featureList(r: Pick<Ruleset, 'classes' | 'species' | 'backgrounds' | 'feats'>): FeatureEntry[] {
  const out: FeatureEntry[] = [];
  const seen = new Set<string>();
  const add = (trait: Trait, source: string, group: FeatureEntry['group'], level?: number) => {
    const key = `${source}|${trait.name}`;
    if (seen.has(key) || !trait.name) return;
    seen.add(key);
    out.push({ name: trait.name, text: trait.text, source, group, ...(level ? { level } : {}) });
  };
  for (const c of r.classes) {
    for (const l of c.levels) for (const t of l.features) add(t, c.name, 'Class', l.level);
    for (const l of c.subclassLevels) for (const t of l.features) add(t, c.subclass?.name ?? c.name, 'Subclass', l.level);
  }
  for (const s of r.species) {
    for (const t of s.traits ?? []) add(t, s.name, 'Species');
    for (const sub of s.subraces ?? []) for (const t of sub.traits ?? []) add(t, sub.name, 'Species');
  }
  for (const b of r.backgrounds) if (b.feature) add(b.feature, b.name, 'Background');
  for (const f of r.feats) add(f, f.category ? `${f.category} Feat` : 'Feat', 'Feat');
  return out;
}
