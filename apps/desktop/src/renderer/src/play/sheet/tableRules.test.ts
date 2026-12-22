import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AttackContext, AttackRules } from '@/lib/rulesets/fighting';
import { RULESETS } from '@/lib/rulesets';
import type { ItemInfo } from '@/lib/model';
import type { Refill } from '@/lib/rulesets/initiative';
import { attackCard, damageCard, hitCard, initiativeCard, pairDamage } from './cards';
import { greatWeaponFighting, markRefill, refillCard, savageAttacker, sheetAttack, withAttackRules, withExtraDamage, withGreatWeaponFighting, withRefills } from './tableRules';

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
  const done = markRefill(own, 0, { ...refill, applied: true });
  assert.equal(done.refills!.list[0]!.applied, true);
  assert.equal(done.facts![0]!.value, 'Bardic Inspiration 0 → 2 of 4');
});

test('Great Weapon Fighting stays done when Hit then Dmg pair into a critical: the doubled dice, rolled again, get it too', () => {
  const ar: AttackRules = { bonus: 5, damage: '2d6+3 slashing', facts: [], gwf: 'srd-5.2' };
  const hit = withAttackRules(hitCard('Kael', { name: 'Greatsword', bonus: 5 }, plain, faces([20, 20])), { ...ar, gwf: undefined }, true).card;
  const dmg = withAttackRules(damageCard('Kael', { name: 'Greatsword', damage: ar.damage }, plain, faces([5, 6])), ar, true).card;
  assert.equal(dmg.fighting!.gwfDone, true);
  // The crit's 4d6 come up 1, 2, 6, 4: with Great Weapon Fighting, 3 + 3 + 6 + 4 + 3.
  const both = pairDamage(hit, dmg, faces([1, 6], [2, 6], [6, 6], [4, 6]))!;
  const crit = both.rolls[1]!;
  assert.equal(crit.label, 'Critical Damage · Great Weapon Fighting');
  assert.equal(crit.total, 19);
  assert.equal(both.fighting!.gwfDone, true, 'its button still undoes it');
  assert.equal(greatWeaponFighting(both).rolls[1]!.total, 16, 'undone: the dice as they fell');
  // Automation off: the crit's dice as they fell, the button there to do it.
  const offDmg = withAttackRules(damageCard('Kael', { name: 'Greatsword', damage: ar.damage }, plain, faces([5, 6])), ar, false).card;
  const off = pairDamage(hit, offDmg, faces([1, 6], [2, 6], [6, 6], [4, 6]))!;
  assert.equal(off.rolls[1]!.total, 16);
  assert.equal(off.fighting!.gwfDone, false);
});

test('Brutal Strike’s extra damage on the card: the weapon’s type, doubled on a crit, once a card', () => {
  const card = attackCard('Brakka', { name: 'Greataxe', bonus: 7, damage: '1d12+5 slashing' }, plain, faces([15, 20], [6, 12], [7, 10])).card;
  const extra = { dice: '1d10', group: 'Brutal Strike' };
  const next = withExtraDamage(card, extra, faces([7, 10]));
  assert.deepEqual(next.rolls.at(-1), { ...next.rolls.at(-1), label: 'Brutal Strike Damage', total: 7, type: 'slashing', crit: false });
  assert.equal(withExtraDamage(next, extra), next, 'once: a second effect adds no more damage');
  const crit = attackCard('Brakka', { name: 'Greataxe', bonus: 7, damage: '1d12+5 slashing' }, plain, faces([20, 20], [6, 12], [6, 12], [3, 10], [4, 10])).card;
  const critted = withExtraDamage(crit, { dice: '2d10', group: 'Brutal Strike' }, faces([3, 10]));
  assert.equal(critted.rolls.at(-1)!.label, 'Critical Brutal Strike Damage');
  assert.equal(critted.rolls.at(-1)!.expression, '4d10');
});

test('sheetAttack: Play’s Sheet and Tabletop’s Play Mode share one attack with the rules on it', () => {
  const rules = RULESETS['srd-5.2'];
  const pc = { abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 }, traits: [{ id: 'gwf', name: 'Great Weapon Fighting', source: 'Feat', text: '' }, { id: 'r', name: 'Rage', source: 'Class', text: '' }], inventory: [], raging: true, className: 'Barbarian', classId: 'barbarian', level: 9 } as unknown as AttackContext['pc'];
  const info = { name: 'Greatsword', category: 'Weapon', type: 'Martial Melee Weapon', stats: '2d6 slashing; Heavy, Two-Handed; Graze', text: '' } as unknown as ItemInfo;
  const on = sheetAttack({ name: 'Greatsword', bonus: 6, damage: '2d6+3 slashing' }, { rules, pc, info, item: () => undefined, auto: true }, faces([1, 6]));
  assert.equal(on.attack.damage, '2d6+6 slashing', 'Rage added');
  const card = on.decorate(attackCard('Brakka', on.attack, plain, faces([15, 20], [1, 6], [5, 6]))).card;
  assert.deepEqual(card.facts, [{ label: 'Rage', value: '+3 damage' }]);
  assert.equal(card.fighting!.gwfDone, true);
  assert.equal(card.rolls[1]!.total, 14, 'Great Weapon Fighting done as rolled: 3 + 5 + 6');
  assert.equal(on.decorate(hitCard('Brakka', on.attack, plain, faces([15, 20])), false).card.fighting, undefined, 'a Hit alone: no damage options');
  const off = sheetAttack({ name: 'Greatsword', bonus: 6, damage: '2d6+3 slashing' }, { rules, pc, info, item: () => undefined, auto: false });
  assert.equal(off.attack.damage, '2d6+3 slashing', 'automation off: as on the sheet, the card saying what to add');
});
