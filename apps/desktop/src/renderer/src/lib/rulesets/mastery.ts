import { classesOf, type ClassFields } from '@/lib/multiclass';
import type { Ability, PlayerCharacter } from '@/lib/model';
import { modifier } from '@/lib/tabletop';
import type { MasteryProperty, Ruleset } from './types';

/**
 * mastery.ts — a character's Weapon Mastery under the 2024 rules (pure;
 * tests in mastery.test.ts): how many kinds of weapon they can master (their
 * class's Weapon Mastery count, from the class's level table), the ones
 * they've picked (`masteries`, by weapon name), and what a mastered weapon's
 * property does on an attack: its words, and the numbers Play's cards use
 * (Graze's damage, Topple's DC, Cleave's damage without the modifier).
 * Under the 2014 rules there's none.
 */

/** A class level's Weapon Mastery count: its table's column ("weapon_mastery", "Weapon Mastery"…), else 0. */
function countAt(extra: Record<string, unknown> | undefined): number {
  if (!extra) return 0;
  const key = Object.keys(extra).find((k) => /mastery|masteries/i.test(k));
  return key ? Math.max(0, Number(extra[key]) || 0) : 0;
}

/** How many kinds of weapon they can master: the most any of their classes gives at its level (0 under rules without it). */
export function masteryCount(rules: Ruleset, pc: ClassFields): number {
  if (!rules.play.weaponMastery) return 0;
  let most = 0;
  for (const c of classesOf(pc)) {
    const cls = rules.classOf({ classId: c.classId, className: c.className });
    const level = cls?.levels[Math.min(cls.levels.length, Math.max(1, c.level)) - 1];
    most = Math.max(most, countAt(level?.extra));
  }
  return most;
}

/** The weapons (by the rules' names: "Longsword") they've mastered, that the rules know. */
export function masteredWeapons(rules: Ruleset, pc: Pick<PlayerCharacter, 'masteries'>): string[] {
  const wm = rules.play.weaponMastery;
  if (!wm) return [];
  return [...new Set((pc.masteries ?? []).map((m) => wm.weaponOf(m)).filter((w): w is string => Boolean(w)))];
}

/** What a mastered weapon's property does on an attack, with the numbers worked out. */
export type AttackMastery = {
  property: MasteryProperty;
  weapon: string;
  text: string;
  /** The ability it's attacked with, and its modifier. */
  ability: Ability;
  mod: number;
  /** Topple: the Constitution save's DC. */
  dc?: number;
  /** Graze: the damage on a miss (the modifier, if it's more than 0). */
  graze?: number;
  /** Push: how far. Slow: how much Speed is lost. */
  feet?: number;
};

/**
 * An attack's mastery: its weapon's property, if it's one they've mastered
 * (2024). `attack.name` is the sheet's ("Longsword", "Longsword +1").
 */
export function attackMastery(rules: Ruleset, pc: Pick<PlayerCharacter, 'masteries' | 'abilities' | 'level'>, attack: { name: string }): AttackMastery | null {
  const wm = rules.play.weaponMastery;
  if (!wm) return null;
  const weapon = wm.weaponOf(attack.name);
  const property = weapon ? wm.masteryOf(weapon) : undefined;
  if (!weapon || !property || !masteredWeapons(rules, pc).includes(weapon)) return null;
  const ability = wm.attackAbility(weapon, pc.abilities);
  const mod = modifier(pc.abilities[ability]);
  return {
    property,
    weapon,
    text: wm.text[property],
    ability,
    mod,
    ...(property === 'Topple' ? { dc: 8 + mod + rules.proficiencyBonus(pc.level) } : {}),
    ...(property === 'Graze' && mod > 0 ? { graze: mod } : {}),
    ...(property === 'Push' || property === 'Slow' ? { feet: 10 } : {}),
  };
}

/** A damage line without the attack's ability modifier (Cleave's second hit): "1d12+3 slashing" less 3 → "1d12 slashing". A negative one stays. */
export function withoutModifier(damage: string, mod: number): string {
  if (mod <= 0) return damage;
  const m = /^\s*([\dd+\-−\s]+?)\s*([a-z][a-z ]*)?$/i.exec(damage.trim());
  if (!m) return damage;
  const dice = m[1]!.replace(/\s+/g, '');
  const constant = /([+-]\d+)$/.exec(dice);
  const rest = constant ? dice.slice(0, -constant[1]!.length) : dice;
  // Only the modifier comes off (a magic weapon's +1 stays); a line without it is left as it is.
  if (!constant || Number(constant[1]) < mod) return damage;
  const left = Number(constant[1]) - mod;
  return `${rest}${left > 0 ? `+${left}` : ''}${m[2] ? ` ${m[2].trim()}` : ''}`;
}
