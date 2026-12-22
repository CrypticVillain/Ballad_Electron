import * as encounters from '@/lib/encounterMath';
import type { Abilities, Ability } from '@/lib/model';
import { modifier } from '@/lib/tabletop';
import type { ConditionEffect, EncounterRules, ExhaustionRules, MasteryProperty, PlayRules, WeaponMasteryRules } from '../types';

/**
 * srd52/rules.ts — the 2024 rules (SRD 5.2) of play, apart from building a
 * character: the conditions (their words in short, and what each does where
 * Ballad applies it), Exhaustion's levels (2 off every d20 test and 5 feet
 * off speed a level; 6 is death), encounter difficulty (lib/encounterMath),
 * Weapon Mastery (each weapon's property and what it does), Heroic
 * Inspiration, rests, critical hits, surprise and the actions anyone can take
 * (Grapple and Shove are Unarmed Strike options). Words from the SRD 5.2,
 * CC-BY-4.0, shortened.
 */

export const CONDITIONS_2024 = [
  'Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible',
  'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious',
] as const;

/** What each condition does, in short (the SRD 5.2's rules). */
export const CONDITION_TEXT_2024: Readonly<Record<string, string>> = {
  Blinded: 'Can’t see: automatically fails any ability check that needs sight. Attack rolls against it have Advantage; its attack rolls have Disadvantage.',
  Charmed: 'Can’t attack the charmer or target them with damaging abilities or magical effects. The charmer has Advantage on ability checks to interact with it socially.',
  Deafened: 'Can’t hear: automatically fails any ability check that needs hearing.',
  Exhaustion: 'Levels 1-6, added each time it’s gained. Every d20 test is reduced by 2 × the level, and Speed by 5 feet × the level. Level 6: death. A Long Rest removes one level.',
  Frightened: 'Disadvantage on ability checks and attack rolls while the source of fear is in sight; can’t willingly move closer to it.',
  Grappled: 'Speed 0 and can’t increase. Disadvantage on attack rolls against any target but the grappler. The grappler can drag or carry it (each foot costs 1 extra unless it’s Tiny or two sizes smaller).',
  Incapacitated: 'Can’t take any action, Bonus Action or Reaction; its Concentration is broken; it can’t speak. Disadvantage on Initiative if it’s Incapacitated when it rolls.',
  Invisible: 'Advantage on Initiative. Unaffected by anything that needs to see it. Attack rolls against it have Disadvantage; its attack rolls have Advantage (not against those who can see it).',
  Paralyzed: 'Incapacitated; Speed 0. Fails Strength and Dexterity saves. Attack rolls against it have Advantage, and a hit from within 5 feet is a Critical Hit.',
  Petrified: 'Turned to stone with what it wears and carries: Incapacitated, Speed 0. Fails Strength and Dexterity saves; attack rolls against it have Advantage. Resistance to all damage; immune to Poisoned.',
  Poisoned: 'Disadvantage on attack rolls and ability checks.',
  Prone: 'Only crawls, or spends half its Speed to stand. Disadvantage on its attack rolls. Attack rolls against it have Advantage within 5 feet, Disadvantage from farther away.',
  Restrained: 'Speed 0. Attack rolls against it have Advantage; its attack rolls have Disadvantage. Disadvantage on Dexterity saves.',
  Stunned: 'Incapacitated. Fails Strength and Dexterity saves. Attack rolls against it have Advantage.',
  Unconscious: 'Incapacitated and Prone, dropping what it holds; Speed 0; unaware. Fails Strength and Dexterity saves. Attack rolls against it have Advantage, and a hit from within 5 feet is a Critical Hit.',
};

const STR_DEX = ['str', 'dex'] as Ability[];

export const CONDITION_EFFECTS_2024: Readonly<Record<string, ConditionEffect>> = {
  Blinded: { attacks: 'disadvantage', note: 'Attack rolls against it have Advantage.' },
  Charmed: {},
  Deafened: {},
  Exhaustion: {},
  Frightened: { attacks: 'disadvantage', checks: 'disadvantage', note: 'While the source of fear is in sight.' },
  Grappled: { speedZero: true, note: 'Disadvantage on attack rolls against anyone but the grappler.' },
  Incapacitated: { incapacitated: true, initiative: 'disadvantage' },
  Invisible: { attacks: 'advantage', initiative: 'advantage', note: 'Attack rolls against it have Disadvantage.' },
  Paralyzed: { includes: ['Incapacitated'], speedZero: true, failSaves: STR_DEX },
  Petrified: { includes: ['Incapacitated'], speedZero: true, failSaves: STR_DEX },
  Poisoned: { attacks: 'disadvantage', checks: 'disadvantage' },
  Prone: { attacks: 'disadvantage' },
  Restrained: { attacks: 'disadvantage', saves: { dex: 'disadvantage' }, speedZero: true },
  Stunned: { includes: ['Incapacitated'], failSaves: STR_DEX },
  Unconscious: { includes: ['Incapacitated', 'Prone'], speedZero: true, failSaves: STR_DEX },
};

/** 2024 Exhaustion: 2 off every d20 test and 5 feet off Speed a level; level 6 is death. */
export const EXHAUSTION_2024: ExhaustionRules = {
  max: 6,
  levels: [1, 2, 3, 4, 5].map((n) => `d20 tests −${n * 2}, Speed −${n * 5} ft`).concat('Death'),
  d20Penalty: (level) => 2 * Math.max(0, Math.min(6, level)),
  edge: () => null,
  speed: (level, base) => Math.max(0, base - 5 * Math.max(0, level)),
  halvesHpMax: () => false,
};

export const ENCOUNTERS_2024: EncounterRules = {
  difficulties: encounters.DIFFICULTIES,
  ratings: encounters.RATINGS,
  ratingLabel: encounters.RATING_LABEL,
  crXp: encounters.crXp,
  xpOf: encounters.xpOf,
  partyBudget: encounters.partyBudget,
  adjustedXp: (picks, crOf) => encounters.adjustedXp(picks, crOf),
  rate: encounters.rate,
  rateFight: encounters.rateFight,
  buildEncounter: encounters.buildEncounter,
};

// ── Weapon Mastery ────────────────────────────────────────────────────────

/** Each SRD 5.2 weapon's mastery property. */
export const WEAPON_MASTERY: Readonly<Record<string, MasteryProperty>> = {
  Battleaxe: 'Topple', Blowgun: 'Vex', Club: 'Slow', Dagger: 'Nick', Dart: 'Vex', Flail: 'Sap', Glaive: 'Graze', Greataxe: 'Cleave',
  Greatclub: 'Push', Greatsword: 'Graze', Halberd: 'Cleave', 'Hand Crossbow': 'Vex', Handaxe: 'Vex', 'Heavy Crossbow': 'Push', Javelin: 'Slow', Lance: 'Topple',
  'Light Crossbow': 'Slow', 'Light Hammer': 'Nick', Longbow: 'Slow', Longsword: 'Sap', Mace: 'Sap', Maul: 'Topple', Morningstar: 'Sap', Musket: 'Slow',
  Pike: 'Push', Pistol: 'Vex', Quarterstaff: 'Topple', Rapier: 'Vex', Scimitar: 'Nick', Shortbow: 'Vex', Shortsword: 'Vex', Sickle: 'Nick',
  Sling: 'Slow', Spear: 'Sap', Trident: 'Topple', 'War Pick': 'Sap', Warhammer: 'Push', Whip: 'Slow',
};

/** The weapons that can use Dexterity (Finesse), and those that must (ranged, with Ammunition). */
export const FINESSE_WEAPONS = ['Dagger', 'Dart', 'Rapier', 'Scimitar', 'Shortsword', 'Whip'];
export const RANGED_WEAPONS = ['Blowgun', 'Hand Crossbow', 'Heavy Crossbow', 'Light Crossbow', 'Longbow', 'Musket', 'Pistol', 'Shortbow', 'Sling'];
/** Light weapons (Nick's extra attack is the Light property's). */
export const LIGHT_WEAPONS = ['Club', 'Dagger', 'Handaxe', 'Hand Crossbow', 'Light Hammer', 'Scimitar', 'Shortsword', 'Sickle'];

const MASTERY_TEXT: Record<MasteryProperty, string> = {
  Cleave: 'Hit a creature with a melee attack roll: make one more melee attack roll with the weapon against a second creature within 5 feet of the first and within your reach. On a hit it takes the weapon’s damage without your ability modifier (unless that’s negative). Once per turn.',
  Graze: 'Miss a creature with an attack roll: it still takes damage equal to the ability modifier you attacked with, of the weapon’s type.',
  Nick: 'The Light property’s extra attack can be part of the Attack action instead of a Bonus Action. Once per turn.',
  Push: 'Hit a creature: push it up to 10 feet straight away from you if it’s Large or smaller.',
  Sap: 'Hit a creature: it has Disadvantage on its next attack roll before the start of your next turn.',
  Slow: 'Hit and damage a creature: its Speed is 10 feet lower until the start of your next turn (not more than 10 feet from several such hits).',
  Topple: 'Hit a creature: it makes a Constitution save (DC 8 + the ability modifier you attacked with + your Proficiency Bonus) or has the Prone condition.',
  Vex: 'Hit and damage a creature: you have Advantage on your next attack roll against it before the end of your next turn.',
};

/** Its words folded for matching: "Crossbow, hand" → "hand crossbow"; "Frost Brand (Greatsword)" → "greatsword"; "+1" gone. */
const fold = (name: string) => {
  const inner = /\(([^)]+)\)/.exec(name)?.[1];
  const base = (inner && Object.keys(WEAPON_MASTERY).some((w) => w.toLowerCase() === inner.trim().toLowerCase()) ? inner : name)
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[+-]\d+/g, ' ');
  const comma = /^\s*([a-z ]+),\s*([a-z ]+)\s*$/.exec(base);
  return (comma ? `${comma[2]} ${comma[1]}` : base).replace(/\s+/g, ' ').trim();
};

/** Weapons by name, longest first (a "Light Crossbow" before a "Crossbow"). */
const BY_LENGTH = Object.keys(WEAPON_MASTERY).sort((a, b) => b.length - a.length);

/** The SRD 5.2 weapon a name is (or is a magic version of), by whole words; undefined for anything else. */
export function weaponOf(name: string): string | undefined {
  const words = ` ${fold(name)} `;
  return BY_LENGTH.find((w) => words.includes(` ${w.toLowerCase()} `));
}

/** The ability a weapon attacks with: Dexterity for a ranged one, the better of the two for a Finesse one, else Strength. */
export function attackAbility(weapon: string, abilities: Abilities): Ability {
  const w = weaponOf(weapon);
  if (w && RANGED_WEAPONS.includes(w)) return 'dex';
  if (w && FINESSE_WEAPONS.includes(w)) return modifier(abilities.dex) > modifier(abilities.str) ? 'dex' : 'str';
  return 'str';
}

export const WEAPON_MASTERY_2024: WeaponMasteryRules = {
  masteryOf: (weapon) => {
    const w = weaponOf(weapon);
    return w ? WEAPON_MASTERY[w] : undefined;
  },
  text: MASTERY_TEXT,
  attackAbility,
  weaponOf,
};

// ── Play ──────────────────────────────────────────────────────────────────

const UNARMED =
  'Make a melee attack roll (Strength modifier + Proficiency Bonus) and choose: Damage (1 + your Strength modifier, Bludgeoning), Grapple or Shove. Grapple or Shove a creature no more than one size larger, within reach: it makes a Strength or Dexterity save (its choice) against DC 8 + your Strength modifier + your Proficiency Bonus.';

export const PLAY_2024: PlayRules = {
  inspiration: { label: 'Heroic Inspiration', text: 'Expend it to reroll any one die right after rolling it, and use the new roll. You can’t have more than one.' },
  critical: 'A natural 20 on an attack roll is a Critical Hit. Roll the attack’s damage dice twice (Sneak Attack’s and other extra dice too) and add them together, then add the modifiers once.',
  deathSaves:
    'Start a turn at 0 Hit Points: roll a d20. 10 or higher succeeds, lower fails; three successes and you’re Stable, three failures and you die. A 1 is two failures; a 20 and you regain 1 Hit Point. Damage at 0 Hit Points is a failure (a Critical Hit, two).',
  shortRest: '1 hour: spend Hit Point Dice to regain Hit Points (each die rolled, plus your Constitution modifier). Some features come back.',
  longRest:
    'At least 8 hours: all lost Hit Points and all spent Hit Point Dice back, a reduced Hit Point maximum restored, spell slots and features back, and one Exhaustion level gone. You need at least 1 Hit Point to start one, and after one you must wait at least 16 hours before starting another.',
  hitDiceAfterLongRest: () => ({}),
  surprise: { edge: 'disadvantage', text: 'A combatant surprised as combat starts has Disadvantage on its Initiative roll.' },
  combatActions: [
    { name: 'Attack', kind: 'action', text: 'Attack with a weapon or an Unarmed Strike (more with Extra Attack). You can equip or unequip one weapon as part of each attack.' },
    { name: 'Unarmed Strike', kind: 'action', text: UNARMED },
    { name: 'Grapple', kind: 'action', text: `An Unarmed Strike option. ${UNARMED.split('. ').slice(1).join('. ')} Failed: it has the Grappled condition (you need a free hand). To escape, it takes an action: a Strength (Athletics) or Dexterity (Acrobatics) check against the same DC.` },
    { name: 'Shove', kind: 'action', text: `An Unarmed Strike option. ${UNARMED.split('. ').slice(1).join('. ')} Failed: you push it 5 feet away, or it has the Prone condition.` },
    { name: 'Dash', kind: 'action', text: 'Extra movement equal to your Speed (after modifiers) for this turn.' },
    { name: 'Disengage', kind: 'action', text: 'Your movement doesn’t provoke Opportunity Attacks for the rest of the turn.' },
    { name: 'Dodge', kind: 'action', text: 'Until your next turn, attack rolls against you have Disadvantage if you can see the attacker, and you make Dexterity saves with Advantage. Lost if you’re Incapacitated or your Speed is 0.' },
    { name: 'Help', kind: 'action', text: 'Give an ally Advantage on their next ability check with a skill or tool you’re proficient in, or on their next attack roll against an enemy within 5 feet of you, before your next turn.' },
    { name: 'Hide', kind: 'action', text: 'While Heavily Obscured or behind Three-Quarters or Total Cover, out of every enemy’s line of sight: a DC 15 Dexterity (Stealth) check. On a success you have the Invisible condition until you’re found or make noise.' },
    { name: 'Influence', kind: 'action', text: 'Urge a monster to do something: a Charisma (Deception, Intimidation, Performance or Persuasion) or Wisdom (Animal Handling) check.' },
    { name: 'Magic', kind: 'action', text: 'Cast a spell with a casting time of an action, use a magic item, or use a magical feature.' },
    { name: 'Ready', kind: 'action', text: 'Pick a trigger and an action (or a move). When it happens before your next turn, take your Reaction to do it. A readied spell needs Concentration.' },
    { name: 'Search', kind: 'action', text: 'A Wisdom check: Insight, Medicine, Perception or Survival.' },
    { name: 'Study', kind: 'action', text: 'An Intelligence check: Arcana, History, Investigation, Nature or Religion.' },
    { name: 'Utilize', kind: 'action', text: 'Use a nonmagical object that takes an action: drink a potion, light a lamp, pull a lever.' },
    { name: 'Two-Weapon Fighting', kind: 'bonus', text: 'Light property: after attacking with a Light weapon, attack with a different Light weapon as a Bonus Action, adding no ability modifier to its damage unless it’s negative. (Nick: as part of the Attack action instead.)' },
    { name: 'Opportunity Attack', kind: 'reaction', text: 'When a creature you can see leaves your reach, make one melee attack against it with a weapon or an Unarmed Strike. Disengaging, Teleporting or being moved without using its own movement doesn’t provoke one.' },
    { name: 'Move', kind: 'free', text: 'Move up to your Speed, before and after your action as you like. Standing up from Prone costs half your Speed; Difficult Terrain costs 1 extra foot a foot.' },
    { name: 'Interact', kind: 'free', text: 'One object interaction each turn, with movement or an action: draw or sheathe a weapon, open a door, pick something up. A second one takes the Utilize action.' },
  ],
  weaponMastery: WEAPON_MASTERY_2024,
};
