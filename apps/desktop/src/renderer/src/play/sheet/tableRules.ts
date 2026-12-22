import { attackRules, greatWeaponDie, type AttackContext, type AttackRules, type Edition } from '@/lib/rulesets/fighting';
import { healText, type Refill } from '@/lib/rulesets/initiative';
import { cardRoll, critDice, type CardRoll, type RollCard } from './rolls';
import type { Sent } from './cards';

/**
 * Play → the rules an attack card carries (pure; tests in tableRules.test.ts),
 * from lib/rulesets/fighting.ts: what was added (Rage's damage, Archery's +2,
 * the pact weapon's Charisma) or, with Table Settings → Apply Rules
 * Automatically off, what to add by hand, as the card's facts; and the
 * options on its damage dice, which the chat's buttons take
 * (play/table/RulesActions.tsx):
 *
 *   Great Weapon Fighting  done on the dice as they fell (2024: a 1 or 2 is a
 *                          3; 2014: rolled again), and undone, from the card;
 *                          with automation on, done as it's rolled
 *   Savage Attacker        the weapon's dice rolled again, either total used
 *                          (always the player's pick: once a turn, which the
 *                          table keeps track of: play/table/effects savageUsed)
 *
 * Play's Sheet and Tabletop's sheet in Play Mode both put an attack's rules
 * on through `sheetAttack`, so they play the same.
 */

type Rng = () => number;

/** A card's weapon damage rolls (not a graze, not healing). */
export const isDamageRoll = (r: CardRoll) => /^(Critical )?Damage$/.test(r.label);

const sidesOf = (notation: string) => Number(/d(\d+)/.exec(notation)?.[1] ?? 0);
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

/** "1d12 (3) + 3", as the dice tray says it, from a roll's dice. */
function detailOf(dice: NonNullable<CardRoll['dice']>): string {
  const parts = dice.groups.map((g, i) => `${i === 0 ? (g.sign < 0 ? '-' : '') : g.sign < 0 ? ' - ' : ' + '}${g.notation} (${g.kept.join(', ')})`);
  if (dice.constant) parts.push(` ${dice.constant < 0 ? '-' : '+'} ${Math.abs(dice.constant)}`);
  return parts.join('');
}

const totalOf = (dice: NonNullable<CardRoll['dice']>) => dice.groups.reduce((t, g) => t + g.sign * sum(g.kept), 0) + dice.constant;

/** A damage roll with Great Weapon Fighting on its dice: each 1 or 2 a 3 (2024), or rolled again once (2014). */
export function withGreatWeaponFighting(r: CardRoll, ed: Edition, rng: Rng = Math.random): CardRoll {
  if (!r.dice) return r;
  const groups = r.dice.groups.map((g) => {
    const sides = sidesOf(g.notation);
    if (g.sign < 0 || sides < 3 || sides === 20) return g;
    const kept = g.kept.map((v) => greatWeaponDie(v, sides, ed, rng));
    return { ...g, kept, rolls: kept };
  });
  const dice = { ...r.dice, groups };
  return { ...r, label: `${r.label} · Great Weapon Fighting`, total: totalOf(dice), detail: detailOf(dice), dice };
}

/**
 * An attack card with the rules on it: their facts, Great Weapon Fighting and
 * Savage Attacker offered (Great Weapon Fighting done, with automation on).
 */
export function withAttackRules(sent: Sent, ar: AttackRules, auto: boolean, rng: Rng = Math.random): Sent {
  const card = sent.card;
  const facts = [...(card.facts ?? []), ...ar.facts];
  const fighting: RollCard['fighting'] = { ...(ar.gwf ? { gwf: ar.gwf } : {}), ...(ar.savage ? { savage: true } : {}) };
  let next: RollCard = { ...card, ...(facts.length ? { facts } : {}), ...(ar.gwf || ar.savage ? { fighting } : {}) };
  if (auto && ar.gwf && card.rolls.some(isDamageRoll)) next = greatWeaponFighting(next, rng);
  return { ...sent, card: next };
}

/**
 * An attack from a sheet with the rules at the table on it
 * (lib/rulesets/fighting.ts): its numbers as rolled (Rage, Dueling, the pact
 * weapon added, with automation on) and `decorate`, which puts the facts and
 * options on a card made of it (`damage` false: a Hit alone, no damage options).
 */
export function sheetAttack(attack: { name: string; bonus: number; damage: string }, ctx: AttackContext, rng: Rng = Math.random) {
  const ar = attackRules(attack, ctx);
  return {
    attack: { name: attack.name, bonus: ar.bonus, damage: ar.damage },
    rules: ar,
    decorate: (s: Sent, damage = true) => withAttackRules(s, damage ? ar : { ...ar, gwf: undefined, savage: undefined }, ctx.autoGwf ?? ctx.auto, rng),
  };
}

/**
 * Extra damage a hit's choice brings (Brutal Strike's 1d10), rolled on its
 * card under the weapon's damage, of its type (doubled on a critical hit).
 * Once a card: a second use of its group adds none. Unchanged if there's no damage to go with.
 */
export function withExtraDamage(card: RollCard, extra: { dice: string; group: string }, rng: Rng = Math.random): RollCard {
  const label = `${extra.group} Damage`;
  if (card.rolls.some((r) => r.label === label || r.label === `Critical ${label}`)) return card;
  const weapon = card.rolls.find((r) => /Damage/.test(r.label) && !r.heal && !/Graze/.test(r.label));
  const crit = card.rolls.some((r) => r.crit) || card.rolls[0]?.natural === 20;
  const r = cardRoll(crit ? `Critical ${label}` : label, crit ? critDice(extra.dice) : extra.dice, { ...(weapon?.type ? { type: weapon.type } : {}), crit }, rng);
  return r ? { ...card, rolls: [...card.rolls, r] } : card;
}

/** Great Weapon Fighting done on a card's damage (the rolls as they fell kept, to undo it), or undone. */
export function greatWeaponFighting(card: RollCard, rng: Rng = Math.random): RollCard {
  const f = card.fighting;
  if (!f?.gwf) return card;
  if (f.gwfDone && f.before) {
    const { before, ...rest } = f;
    let i = 0;
    return { ...card, rolls: card.rolls.map((r) => (isGwf(r) ? (before[i++] ?? r) : r)), fighting: { ...rest, gwfDone: false } };
  }
  const before = card.rolls.filter(isDamageRoll);
  return { ...card, rolls: card.rolls.map((r) => (isDamageRoll(r) ? withGreatWeaponFighting(r, f.gwf!, rng) : r)), fighting: { ...f, gwfDone: true, before } };
}
const isGwf = (r: CardRoll) => /^(Critical )?Damage · Great Weapon Fighting$/.test(r.label);

// ── Initiative ──

/** A refill's fact on a card: done ("Rage 0 → 5 of 5"), or offered. */
const refillFact = (r: Refill) => ({ label: r.feature, value: `${r.resource} ${r.max - r.used[0]} → ${r.max - r.used[1]} of ${r.max}${healText(r)}${r.applied ? '' : ' (not done: use the button, or change the sheet by hand)'}` });

/** The features that acted (or can) as `name` rolled Initiative, as their own card (Start Combat rolled it for them). */
export function refillCard(name: string, pcId: string, refills: Refill[]): RollCard {
  return { kind: 'feature', title: refills.map((r) => r.feature).join(' · '), subtitle: `${name} · Initiative`, rolls: [], facts: refills.map(refillFact), refills: { pcId, list: refills } };
}

/** An Initiative card with what their features did (or can do) as it was rolled. */
export function withRefills(sent: Sent, pcId: string, refills: Refill[]): Sent {
  if (!refills.length) return sent;
  return { ...sent, card: { ...sent.card, facts: [...(sent.card.facts ?? []), ...refills.map(refillFact)], refills: { pcId, list: refills } } };
}

/** A card's refill done or undone (the chat's button): the refill as it is now (done or not, what it healed), and its fact. */
export const markRefill = (card: RollCard, index: number, next: Refill): RollCard =>
  card.refills ? { ...card, refills: { ...card.refills, list: card.refills.list.map((r, i) => (i === index ? next : r)) }, facts: (card.facts ?? []).map((f) => (f.label === card.refills!.list[index]?.feature ? refillFact(next) : f)) } : card;

/**
 * Savage Attacker: the weapon's damage dice (the first damage roll's first
 * dice) rolled again, as a second roll under the first, the rest of it (the
 * modifier, an extra's dice) as it was: either total can be used.
 */
export function savageAttacker(card: RollCard, rng: Rng = Math.random): RollCard {
  const f = card.fighting;
  const first = card.rolls.find((r) => isDamageRoll(r) || isGwf(r));
  if (!f?.savage || f.savageDone || !first?.dice?.groups[0]) return card;
  const g = first.dice.groups[0];
  const sides = sidesOf(g.notation);
  const count = g.rolls.length;
  let rolls = Array.from({ length: count }, () => 1 + Math.floor(rng() * sides));
  if (f.gwfDone && f.gwf) rolls = rolls.map((v) => greatWeaponDie(v, sides, f.gwf!, rng));
  const dice = { ...first.dice, groups: [{ ...g, rolls, kept: rolls }, ...first.dice.groups.slice(1)] };
  const again: CardRoll = { ...first, label: `${first.label} · Savage Attacker`, total: totalOf(dice), detail: detailOf(dice), dice };
  const at = card.rolls.indexOf(first);
  return { ...card, rolls: [...card.rolls.slice(0, at + 1), again, ...card.rolls.slice(at + 1)], fighting: { ...f, savageDone: true } };
}
