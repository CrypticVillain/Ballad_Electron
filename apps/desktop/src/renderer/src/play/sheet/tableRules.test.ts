import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AttackRules } from '@/lib/rulesets/fighting';
import type { Refill } from '@/lib/rulesets/initiative';
import { attackCard, damageCard, hitCard, initiativeCard, pairDamage } from './cards';
import { greatWeaponFighting, markRefill, refillCard, savageAttacker, withAttackRules, withGreatWeaponFighting, withRefills } from './tableRules';

const plain = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
/** Dice that come up as listed (each a face of the die rolled), then the last over and over. */
const faces = (...list: [number, number][]) => {
  let i = 0;
  return () => {
    const [face, sides] = list[Math.min(i++, list.length - 1)]!;
    return (face - 0.5) / sides;
  };
};

test('Great Weapon Fighting on a damage roll: 2024 each 1 or 2 a 3, the total and detail with it', () => {
  // To hit 15, then 2d6 come up 1 and 5.
  const card = attackCard('Kael', { name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }, plain, faces([15, 20], [1, 6], [5, 6])).card;
  const dmg = card.rolls[1]!;
  assert.equal(dmg.total, 9);
  const gwf = withGreatWeaponFighting(dmg, 'srd-5.2');
  assert.equal(gwf.total, 11);
  assert.equal(gwf.label, 'Damage · Great Weapon Fighting');
  assert.equal(gwf.detail, '2d6 (3, 5) + 3');
  assert.equal(gwf.type, 'slashing');
  // 2014: the 1 rolled again (a 4).
  const old = withGreatWeaponFighting(dmg, 'srd-5.1', faces([4, 6]));
  assert.equal(old.total, 12);
  assert.equal(old.detail, '2d6 (4, 5) + 3');
});

const gwfRules: AttackRules = { bonus: 5, damage: '2d6+3 slashing', facts: [], gwf: 'srd-5.2' };

test('on an attack card: with automation on, Great Weapon Fighting is done as it’s rolled, and can be undone; off, it’s offered', () => {
  const rolled = () => attackCard('Kael', { name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }, plain, faces([15, 20], [1, 6], [2, 6]));
  const on = withAttackRules(rolled(), gwfRules, true).card;
  assert.equal(on.rolls[1]!.total, 9, 'both dice count as 3');
  assert.deepEqual({ gwf: on.fighting!.gwf, done: on.fighting!.gwfDone }, { gwf: 'srd-5.2', done: true });
  const undone = greatWeaponFighting(on);
  assert.equal(undone.rolls[1]!.total, 6, 'the dice as they fell');
  assert.equal(undone.rolls[1]!.label, 'Damage');
  assert.equal(undone.fighting!.gwfDone, false);
  assert.equal(greatWeaponFighting(undone).rolls[1]!.total, 9, 'and done again');

  const off = withAttackRules(rolled(), gwfRules, false).card;
  assert.equal(off.rolls[1]!.total, 6, 'automation off: as rolled');
  assert.equal(off.fighting!.gwfDone, undefined);
  assert.equal(greatWeaponFighting(off).rolls[1]!.total, 9, 'the button does it');
});

test('Savage Attacker: the weapon’s dice rolled again as a second roll, the modifier kept; once', () => {
  const sent = attackCard('Kael', { name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }, plain, faces([15, 20], [2, 8]));
  const card = withAttackRules(sent, { bonus: 5, damage: '1d8+3 slashing', facts: [], savage: true }, true).card;
  assert.equal(card.fighting!.savage, true);
  const again = savageAttacker(card, faces([7, 8]));
  assert.deepEqual(again.rolls.map((r) => [r.label, r.total]), [['To Hit', 20], ['Damage', 5], ['Damage · Savage Attacker', 10]]);
  assert.equal(again.fighting!.savageDone, true);
  assert.equal(savageAttacker(again), again, 'once');
  // Not offered: nothing happens.
  assert.equal(savageAttacker(sent.card), sent.card);
});

test('facts on the card: what was added, or what to add by hand; Hit then Dmg keeps the options and doesn’t repeat a fact', () => {
  const ar: AttackRules = { bonus: 7, damage: '1d12+6 slashing', facts: [{ label: 'Rage', value: '+3 damage' }], gwf: 'srd-5.2' };
  const hit = withAttackRules(hitCard('Brakka', { name: 'Greataxe', bonus: 7 }, plain, faces([12, 20])), { ...ar, gwf: undefined }, true).card;
  const dmg = withAttackRules(damageCard('Brakka', { name: 'Greataxe', damage: ar.damage }, plain, faces([6, 12])), ar, true).card;
  assert.deepEqual(dmg.facts, [{ label: 'Rage', value: '+3 damage' }]);
  const both = pairDamage(hit, dmg)!;
  assert.deepEqual(both.facts, [{ label: 'Rage', value: '+3 damage' }]);
  assert.equal(both.fighting!.gwf, 'srd-5.2');
});

const refill: Refill = { feature: 'Superior Inspiration', resource: 'Bardic Inspiration', traitId: 'b', used: [4, 2], max: 4, free: true, applied: true };

test('refills on cards: the Initiative card says what came back, or what can; a card of their own after Start Combat', () => {
  const sent = withRefills(initiativeCard('Lute', 3, plain, faces([10, 20])), 'pc1', [refill]);
  assert.deepEqual(sent.card.facts, [{ label: 'Superior Inspiration', value: 'Bardic Inspiration 0 → 2 of 4' }]);
  assert.deepEqual(sent.card.refills, { pcId: 'pc1', list: [refill] });
  const own = refillCard('Lute', 'pc1', [{ ...refill, applied: false }]);
  assert.equal(own.title, 'Superior Inspiration');
  assert.match(own.facts![0]!.value, /not done: use the button, or change the sheet by hand/);
  const done = markRefill(own, 0, true);
  assert.equal(done.refills!.list[0]!.applied, true);
  assert.equal(done.facts![0]!.value, 'Bardic Inspiration 0 → 2 of 4');
});
