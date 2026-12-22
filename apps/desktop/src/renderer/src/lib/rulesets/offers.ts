import type { ActiveEffect } from './effects';
import type { RulesetId } from './ids';

/**
 * offers.ts — what a hit can do to its target, as timed effects and pushes
 * (pure; tests in offers.test.ts): a mastered weapon's Sap, Slow, Vex and
 * Push (2024), a barbarian's Brutal Strike (2024), and Repelling Blast (both
 * rulesets: 2024, only a Large or smaller creature). Play's chat offers each
 * on a hit (play/table/CardActions); those the rules say simply happen (Sap,
 * Slow, Vex) it puts on by itself when the table applies rules automatically,
 * the rest (each a choice: "you can push it") wait for a click.
 */

/** An effect as an offer makes it: its causer, its ending's point and its id are the table's to fill in. */
export type NewEffect = Omit<ActiveEffect, 'id' | 'at' | 'sourceTokenId' | 'sourceName' | 'by' | 'createdAt' | 'spell'>;

export type Offer = {
  /** "Sap", "Forceful Blow". */
  name: string;
  /** What it does, in words. */
  text: string;
  effects: NewEffect[];
  /** Pushed this many feet straight away from the attacker. */
  push?: number;
  /** Only a creature this size or smaller (Push, 2024's Repelling Blast). */
  maxSize?: 'large';
  /** It simply happens on a hit (no choice): put on by itself when the table applies rules automatically. */
  automatic?: boolean;
  /**
   * Extra damage that comes with it, once an attack (Brutal Strike's 1d10, 2d10
   * from level 17, of the weapon's type): rolled on the card the first time one
   * of its group is used. `group` names the roll ("Brutal Strike Damage").
   */
  extra?: { dice: string; group: string };
};

/** Sizes, smallest first, for an offer's size limit. */
const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
export const fitsSize = (offer: Pick<Offer, 'maxSize'>, size: string | undefined) => !offer.maxSize || SIZES.indexOf(size ?? 'medium') <= SIZES.indexOf(offer.maxSize);

export const SAP: Offer = {
  name: 'Sap',
  text: 'Disadvantage on its next attack roll before the start of the attacker’s next turn.',
  automatic: true,
  effects: [{ name: 'Sap', text: 'Disadvantage on its next attack roll.', mods: [{ kind: 'roll', test: 'attack', edge: 'disadvantage' }], end: 'sourceTurnStart', once: true }],
};

export const SLOW: Offer = {
  name: 'Slow',
  text: 'Its Speed is 10 feet less until the start of the attacker’s next turn (never more than 10 feet, however often it’s hit).',
  automatic: true,
  effects: [{ name: 'Slow', text: 'Speed −10 ft.', mods: [{ kind: 'speed', feet: -10 }], end: 'sourceTurnStart', replaces: true }],
};

export const VEX: Offer = {
  name: 'Vex',
  text: 'The attacker has Advantage on their next attack roll against it before the end of their next turn.',
  automatic: true,
  effects: [{ name: 'Vex', text: 'Its attacker has Advantage on their next attack roll against it.', mods: [{ kind: 'roll', test: 'attack', edge: 'advantage', against: 'source' }], end: 'sourceTurnEnd', once: true }],
};

export const PUSH: Offer = { name: 'Push', text: 'Pushed up to 10 feet straight away from the attacker (Large or smaller).', effects: [], push: 10, maxSize: 'large' };

/** A mastered weapon's property, as what it does to a target it hits (Topple and Graze have their own buttons; Cleave and Nick are more attacks). */
export function masteryOffer(property: string | undefined): Offer | null {
  return property === 'Sap' ? SAP : property === 'Slow' ? SLOW : property === 'Vex' ? VEX : property === 'Push' ? PUSH : null;
}

/** Brutal Strike's extra damage at a barbarian level (2024): 1d10, 2d10 from 17 (Improved Brutal Strike). */
export const brutalStrikeDice = (barbarianLevel: number) => (barbarianLevel >= 17 ? '2d10' : '1d10');

/**
 * A barbarian's Brutal Strike (2024): the effects their level gives (Forceful
 * and Hamstring Blow from 9, Staggering and Sundering Blow from 13), each
 * with its extra damage (rolled once an attack, whichever is used first; from
 * 17 two different effects can go with one hit).
 */
export function brutalStrikeOffers(barbarianLevel: number): Offer[] {
  if (barbarianLevel < 9) return [];
  const extra = { dice: brutalStrikeDice(barbarianLevel), group: 'Brutal Strike' };
  return brutalStrikeEffects(barbarianLevel).map((o) => ({ ...o, extra }));
}

function brutalStrikeEffects(barbarianLevel: number): Offer[] {
  const out: Offer[] = [
    { name: 'Forceful Blow', text: 'Pushed 15 feet straight away from the barbarian.', effects: [], push: 15 },
    {
      name: 'Hamstring Blow',
      text: 'Its Speed is 15 feet less until the start of the barbarian’s next turn (only the latest Hamstring Blow counts).',
      effects: [{ name: 'Hamstring Blow', text: 'Speed −15 ft.', mods: [{ kind: 'speed', feet: -15 }], end: 'sourceTurnStart', replaces: true }],
    },
  ];
  if (barbarianLevel >= 13)
    out.push(
      {
        name: 'Staggering Blow',
        text: 'Disadvantage on its next saving throw, and no Opportunity Attacks until the start of the barbarian’s next turn.',
        effects: [
          { name: 'Staggering Blow', text: 'Disadvantage on its next saving throw.', mods: [{ kind: 'roll', test: 'save', edge: 'disadvantage' }], end: 'used', once: true },
          { name: 'Staggered', text: 'It can’t make Opportunity Attacks.', mods: [{ kind: 'note', text: 'No Opportunity Attacks' }], end: 'sourceTurnStart' },
        ],
      },
      {
        name: 'Sundering Blow',
        text: 'The next attack roll another creature makes against it before the start of the barbarian’s next turn gets +5.',
        effects: [{ name: 'Sundering Blow', text: '+5 to the next attack roll another creature makes against it.', mods: [{ kind: 'roll', test: 'attack', bonus: 5, against: 'others' }], end: 'sourceTurnStart', once: true, replaces: true }],
      },
    );
  return out;
}

/** Repelling Blast: pushed 10 feet straight away from the warlock (2024: only a Large or smaller creature). */
export const repellingBlast = (ruleset: RulesetId): Offer => ({
  name: 'Repelling Blast',
  text: ruleset === 'srd-5.2' ? 'Pushed up to 10 feet straight away from the warlock (Large or smaller).' : 'Pushed up to 10 feet straight away from the warlock.',
  effects: [],
  push: 10,
  ...(ruleset === 'srd-5.2' ? { maxSize: 'large' as const } : {}),
});
