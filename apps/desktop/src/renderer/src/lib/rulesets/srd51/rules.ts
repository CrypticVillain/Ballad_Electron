import { recoverHitDice } from '@/lib/multiclass';
import { COMBAT_ACTIONS } from '@/lib/tabletop';
import type { ConditionEffect, ExhaustionRules, PlayRules } from '../types';

/**
 * srd51/rules.ts — the 2014 rules (SRD 5.1) of play, apart from building a
 * character: what each condition does where Ballad applies it, the six
 * levels of exhaustion, rests, critical hits, death saves, surprise and the
 * actions anyone can take. The conditions' names and words are
 * lib/tabletop.ts's (CONDITIONS, CONDITION_TEXT).
 */

const STR_DEX = ['str', 'dex'] as ('str' | 'dex')[];

export const CONDITION_EFFECTS_2014: Readonly<Record<string, ConditionEffect>> = {
  Blinded: { attacks: 'disadvantage', note: 'Attacks against it have advantage.' },
  Charmed: {},
  Deafened: {},
  Exhaustion: {},
  Frightened: { attacks: 'disadvantage', checks: 'disadvantage', note: 'While the source of its fear is in sight.' },
  Grappled: { speedZero: true },
  Incapacitated: { incapacitated: true },
  Invisible: { attacks: 'advantage', note: 'Attacks against it have disadvantage.' },
  Paralyzed: { includes: ['Incapacitated'], speedZero: true, failSaves: STR_DEX },
  Petrified: { includes: ['Incapacitated'], speedZero: true, failSaves: STR_DEX },
  Poisoned: { attacks: 'disadvantage', checks: 'disadvantage' },
  Prone: { attacks: 'disadvantage' },
  Restrained: { attacks: 'disadvantage', saves: { dex: 'disadvantage' }, speedZero: true },
  Stunned: { includes: ['Incapacitated'], speedZero: true, failSaves: STR_DEX },
  Unconscious: { includes: ['Incapacitated', 'Prone'], speedZero: true, failSaves: STR_DEX },
};

/** 2014 Exhaustion: six levels, each adding to the last. */
export const EXHAUSTION_2014: ExhaustionRules = {
  max: 6,
  levels: ['Disadvantage on ability checks', 'Speed halved', 'Disadvantage on attack rolls and saving throws', 'Hit point maximum halved', 'Speed reduced to 0', 'Death'],
  d20Penalty: () => 0,
  edge: (level, test) => ((test === 'check' || test === 'initiative') && level >= 1) || ((test === 'attack' || test === 'save') && level >= 3) ? 'disadvantage' : null,
  speed: (level, base) => (level >= 5 ? 0 : level >= 2 ? Math.floor(base / 2) : base),
  halvesHpMax: (level) => level >= 4,
};

export const PLAY_2014: PlayRules = {
  inspiration: { label: 'Inspiration', text: 'Spend it for advantage on one attack roll, saving throw or ability check. You have it or you don’t.' },
  critical: 'A natural 20 on an attack roll hits. Roll all of the attack’s damage dice twice (Sneak Attack’s and a spell’s too), then add the modifiers once.',
  deathSaves:
    'At the start of each turn at 0 hit points, roll a d20: 10 or higher is a success, lower a failure. Three successes and you’re stable; three failures and you die. A 1 is two failures; a 20 brings you back with 1 hit point. Damage at 0 hit points is a failure (a critical hit, two).',
  shortRest: 'At least an hour of rest: spend hit dice to heal (each one rolled, plus your Constitution modifier). Some features come back.',
  longRest:
    'At least 8 hours: all hit points back, and spent hit dice up to half your total (at least one). Spell slots and features come back, and one level of exhaustion goes (with food and drink). Only one long rest in 24 hours, and you need at least 1 hit point to start one.',
  hitDiceAfterLongRest: recoverHitDice,
  surprise: { edge: null, text: 'A surprised creature can’t move or take an action on its first turn, nor a reaction until that turn ends.' },
  combatActions: COMBAT_ACTIONS,
  weaponMastery: null,
};
