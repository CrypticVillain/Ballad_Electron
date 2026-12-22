import { classesOf, type ClassFields } from '@/lib/multiclass';
import { ABILITIES, type Abilities, type Ability, type Feature, type Item, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { ABILITY_NAME, modifier, proficiencyBonus, signed } from '@/lib/tabletop';

/**
 * sheet.ts — the numbers on a sheet that come from what a character wears and
 * the features they have, alike in both rulesets (pure; tests in
 * sheet.test.ts): Armor Class (armor and a shield, as the SRD 5.1's items
 * word them, "AC +2", and the SRD 5.2's, "AC 2"; Unarmored Defense, a
 * barbarian's with Constitution and a monk's with Wisdom; Draconic
 * Resilience; the Defense fighting style), attacks from weapons (Dexterity
 * for a ranged one, either for a Finesse one), the hit points features add
 * (Dwarven Toughness, Draconic Resilience), and the score increases a
 * feature gives past 20 (Primal Champion, Body and Mind).
 */

type ItemOf = (name: string) => ItemInfo | undefined;

export const isShield = (info: ItemInfo | undefined) => info?.category === 'Armor' && /shield/i.test(`${info.type} ${info.name}`);
export const isBodyArmor = (info: ItemInfo | undefined) => info?.category === 'Armor' && !isShield(info);
/** A ranged weapon: the SRD 5.1's type says so ("Simple Ranged Weapon"); the SRD 5.2's has Ammunition. */
export const isRangedWeapon = (info: ItemInfo | undefined) => info?.category === 'Weapon' && (/Ranged/i.test(info.type) || /Ammunition/i.test(info.stats));
const isFinesse = (info: ItemInfo) => /Finesse/i.test(info.stats);

/** A shield's bonus ("AC +2", or the SRD 5.2's "AC 2"). */
const shieldBonus = (info: ItemInfo) => Number(/^AC \+?(\d+)/.exec(info.stats)?.[1] ?? 2);

/** Body armor's Armor Class with a Dexterity modifier ("AC 14 + Dex (max 2)"), or null if its stats say none. */
function armorAc(info: ItemInfo, dex: number): number | null {
  const m = /^AC (\d+)( \+ Dex)?(?: \(max (\d+)\))?/.exec(info.stats);
  return m ? Number(m[1]) + (m[2] ? Math.min(dex, m[3] ? Number(m[3]) : 99) : 0) : null;
}

/** What they have equipped (worn or in hand). */
const equippedInfo = (inventory: Item[], item: ItemOf) => inventory.filter((it) => it.equipped).map((it) => item(it.name)).filter((info): info is ItemInfo => Boolean(info));

const has = (traits: Feature[] | undefined, name: string) => (traits ?? []).find((t) => t.name === name);

/**
 * Armor Class from what they wear and what they have: the best body armor
 * worn, else the best of 10 + Dexterity, Unarmored Defense (a barbarian's
 * adds Constitution, shield or not; a monk's Wisdom, without a shield) and
 * Draconic Resilience (2014: 13 + Dexterity; 2024: 10 + Dexterity +
 * Charisma); then a shield's bonus, and Defense's +1 in armor.
 */
export function sheetArmorClass(pc: Pick<PlayerCharacter, 'abilities' | 'inventory'> & { traits?: Feature[] }, item: ItemOf): number {
  const worn = equippedInfo(pc.inventory, item);
  const mod = (a: Ability) => modifier(pc.abilities[a]);
  const shield = worn.filter(isShield).reduce((most, s) => Math.max(most, shieldBonus(s)), 0);
  const body = worn.filter(isBodyArmor).map((info) => armorAc(info, mod('dex'))).filter((n): n is number => n !== null);
  let ac: number;
  if (body.length) {
    ac = Math.max(...body);
    const defense = (pc.traits ?? []).some((t) => /^(Fighting Style: )?Defense$/.test(t.name));
    if (defense) ac += 1;
  } else {
    const options = [10 + mod('dex')];
    const unarmored = has(pc.traits, 'Unarmored Defense');
    if (unarmored && /Constitution/.test(unarmored.text)) options.push(10 + mod('dex') + mod('con'));
    if (unarmored && /Wisdom/.test(unarmored.text) && !shield) options.push(10 + mod('dex') + mod('wis'));
    const draconic = has(pc.traits, 'Draconic Resilience');
    if (draconic) options.push(/Charisma/.test(draconic.text) ? 10 + mod('dex') + mod('cha') : 13 + mod('dex'));
    ac = Math.max(...options);
  }
  return ac + shield;
}

/** The weapons they carry as attacks: proficiency plus Strength (Dexterity for a ranged weapon, the better for a Finesse one). */
export function weaponAttacks(inventory: Item[], scores: Abilities, level: number, item: ItemOf): PlayerCharacter['attacks'] {
  const prof = proficiencyBonus(level);
  return inventory
    .map((it) => ({ it, info: item(it.name) }))
    .filter((x): x is { it: Item; info: ItemInfo } => x.info?.category === 'Weapon')
    .map(({ it, info }) => {
      const dice = /^(\d+d\d+)/.exec(info.stats)?.[1] ?? '1';
      const mod = isFinesse(info) ? Math.max(modifier(scores.str), modifier(scores.dex)) : isRangedWeapon(info) ? modifier(scores.dex) : modifier(scores.str);
      return { name: it.name, bonus: prof + mod, damage: `${dice}${mod ? signed(mod) : ''}` };
    });
}

/** The level in one of their classes (0 if they have none of it). */
const levelIn = (pc: ClassFields, id: string) => classesOf(pc).filter((c) => (c.classId ?? c.className.toLowerCase()) === id).reduce((sum, c) => sum + c.level, 0);

/**
 * Hit points features add over the die: Dwarven Toughness 1 a level (the
 * 2014 hill dwarf's, the 2024 dwarf's), Draconic Resilience 1 a sorcerer
 * level (2014 from level 1; 2024, 3 at level 3 and 1 a level after: the same).
 */
export function featureHp(pc: ClassFields & { traits?: Feature[] }): number {
  return (has(pc.traits, 'Dwarven Toughness') ? pc.level : 0) + (has(pc.traits, 'Draconic Resilience') ? levelIn(pc, 'sorcerer') : 0);
}

/**
 * A feature that raises scores past 20 ("Your Strength and Constitution
 * scores increase by 4, to a maximum of 25"): the abilities, by how much, and
 * the new most. Null for any other.
 */
export function featureIncrease(trait: Pick<Feature, 'text'>): { abilities: Ability[]; amount: number; max: number } | null {
  const m = /Your (\w+) and (\w+) scores increase by (\d+)/.exec(trait.text);
  const max = /maximum (?:for those scores is now|of) (\d+)/.exec(trait.text);
  if (!m || !max) return null;
  const abilities = [m[1], m[2]].map((n) => ABILITIES.find((a) => ABILITY_NAME[a] === n)).filter((a): a is Ability => Boolean(a));
  return abilities.length === 2 ? { abilities, amount: Number(m[3]), max: Number(max[1]) } : null;
}

/** Scores with the increases of features gained (Primal Champion, Body and Mind) applied. */
export function withFeatureIncreases(scores: Abilities, traits: Pick<Feature, 'text'>[]): Abilities {
  const out = { ...scores };
  for (const t of traits) {
    const up = featureIncrease(t);
    if (up) for (const a of up.abilities) out[a] = Math.max(out[a], Math.min(up.max, out[a] + up.amount));
  }
  return out;
}

/**
 * Carrying capacity in pounds: Strength × 15, doubled for each size above
 * Medium and halved for Tiny (both editions); Powerful Build counts as a
 * size larger.
 */
export function carryingCapacityOf(pc: Pick<PlayerCharacter, 'abilities'> & { size?: string; traits?: Feature[] }): number {
  const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
  const size = SIZES.findIndex((s) => s.toLowerCase() === (pc.size ?? '').trim().toLowerCase());
  const at = (size < 0 ? 2 : size) + (has(pc.traits, 'Powerful Build') ? 1 : 0);
  const factor = at === 0 ? 0.5 : at <= 2 ? 1 : 2 ** (at - 2);
  return pc.abilities.str * 15 * factor;
}
