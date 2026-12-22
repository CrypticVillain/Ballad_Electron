import assert from 'node:assert/strict';
import { test } from 'node:test';
import items from '@/lib/library/open5e-items.json';
import type { PlayerCharacter } from '@/lib/model';
import { attackCard, extraAttackCard } from '@/play/sheet/cards';
import { MASTERY_PROPERTIES, RULESETS, type Ruleset } from './index';
import { attackMastery, masteredWeapons, masteryCount, withoutModifier } from './mastery';
import { WEAPON_MASTERY } from './srd52/rules';

const R24 = RULESETS['srd-5.2'];
const R14 = RULESETS['srd-5.1'];
const plain = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
const roll = (n: number) => () => (n - 0.5) / 20; // the first d20 comes up n (the rest the same fraction of their sides)

test('every SRD 5.2 weapon’s mastery is its property in the SRD 5.2’s own table', () => {
  const weapons = (items as { src: string; category: string; type: string; name: string; stats: string }[]).filter((i) => i.src === 'srd-2024' && i.category === 'Weapon' && i.type === 'Weapon' && i.stats);
  assert.equal(weapons.length, Object.keys(WEAPON_MASTERY).length);
  for (const w of weapons) {
    const property = MASTERY_PROPERTIES.find((p) => new RegExp(`\\b${p}\\b`).test(w.stats.split(' · ')[1] ?? ''));
    assert.equal(WEAPON_MASTERY[w.name], property, w.name);
  }
  const wm = R24.play.weaponMastery!;
  assert.equal(wm.masteryOf('Longsword +1'), 'Sap');
  assert.equal(wm.masteryOf('Frost Brand (Greatsword)'), 'Graze');
  assert.equal(wm.masteryOf('Crossbow, hand'), 'Vex', 'the 2014 name');
  assert.equal(wm.masteryOf('Light Crossbow'), 'Slow');
  assert.equal(wm.masteryOf('Sword of Sharpness'), undefined);
  for (const p of MASTERY_PROPERTIES) assert.ok(wm.text[p].length > 20, p);
  assert.equal(R14.play.weaponMastery, null, 'none in 2014');
});

/** A ruleset whose fighter's level table says how many weapons they master (as the 2024 class data does). */
const withCount = (count: number): Ruleset => ({ ...R24, classOf: () => ({ ...R14.classes.find((c) => c.id === 'fighter')!, levels: Array.from({ length: 20 }, (_, i) => ({ level: i + 1, features: [], asi: false, slots: null, cantrips: 0, spellsKnown: 0, extra: { weapon_mastery: i >= 3 ? count + 1 : count } })) }) });

const kira = {
  name: 'Kira',
  level: 5,
  className: 'Fighter',
  classId: 'fighter',
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
  masteries: ['Greataxe', 'Greatsword', 'Rapier', 'Maul', 'Dagger', 'Warhammer', 'Javelin', 'Flail', 'Nonsense Blade'],
  conditions: [],
} as unknown as PlayerCharacter;

test('how many they master: the class’s count at their level, through the ruleset; 0 without one, and in 2014', () => {
  assert.equal(masteryCount(withCount(3), kira), 4, 'level 5: the count past level 4');
  assert.equal(masteryCount(withCount(3), { ...kira, level: 1 }), 3);
  assert.equal(masteryCount(R24, kira), 4, 'the SRD 5.2 Fighter at level 5: four');
  assert.equal(masteryCount(R24, { ...kira, level: 16 }), 6);
  assert.equal(masteryCount(R14, kira), 0);
  assert.deepEqual(masteredWeapons(R24, kira).length, 8, 'only weapons the rules know');
  assert.deepEqual(masteredWeapons(R14, kira), []);
});

test('each property on an attack card', () => {
  const at = (name: string, damage: string, n = 15) => attackCard('Kira', { name, bonus: 6, damage }, plain, roll(n), undefined, attackMastery(R24, kira, { name })).card;
  // Graze: a miss still deals the modifier (Strength 16: 3).
  const graze = at('Greatsword', '2d6+3 slashing');
  assert.deepEqual(graze.rolls.at(-1), { label: 'Graze Damage (On A Miss)', expression: '3', total: 3, detail: '3', type: 'slashing' });
  // Topple: a Constitution save, DC 8 + 3 + 3 (level 5).
  const topple = at('Maul', '2d6+3 bludgeoning');
  assert.deepEqual(topple.save, { ability: 'con', dc: 14 });
  assert.deepEqual(topple.mastery, { property: 'Topple', dc: 14 });
  // Vex (Finesse: Dexterity 14 isn't better than Strength 16, so Strength).
  assert.equal(attackMastery(R24, kira, { name: 'Rapier' })!.ability, 'str');
  assert.match(at('Rapier', '1d8+3 piercing').facts!.find((f) => f.label === 'Mastery')!.value, /Vex · Advantage/);
  assert.match(at('Flail', '1d8+3').facts!.find((f) => f.label === 'Mastery')!.value, /Sap · Disadvantage/);
  assert.match(at('Javelin', '1d6+3').facts!.find((f) => f.label === 'Mastery')!.value, /Slow · Speed −10/);
  assert.equal(attackMastery(R24, kira, { name: 'Warhammer' })!.feet, 10, 'Push: 10 feet');
  assert.match(at('Warhammer', '1d8+3').text!, /^Push \(Weapon Mastery\)/);
  // Cleave: the second attack's damage without the modifier; Nick's extra attack the same.
  const cleave = attackMastery(R24, kira, { name: 'Greataxe' })!;
  const second = extraAttackCard('Kira', { name: 'Greataxe', bonus: 6, damage: '1d12+3 slashing' }, cleave, plain, roll(15)).card;
  assert.equal(second.rolls[1]!.expression, '1d12');
  assert.match(second.subtitle!, /Cleave/);
  assert.equal(attackMastery(R24, kira, { name: 'Dagger' })!.property, 'Nick');
  // Not mastered, or 2014: a plain attack.
  assert.equal(attackMastery(R24, kira, { name: 'Longsword' }), null);
  assert.equal(attackMastery(R14, kira, { name: 'Greatsword' }), null);
  assert.equal(at('Longsword', '1d8+3').mastery, undefined);
});

test('a crit doubles the attack’s damage dice in both editions (Graze has no dice to double)', () => {
  const crit = attackCard('Kira', { name: 'Greatsword', bonus: 6, damage: '2d6+3 slashing' }, { ...plain, damageExtra: '1d6' }, () => 0.999, undefined, attackMastery(R24, kira, { name: 'Greatsword' })).card;
  assert.equal(crit.rolls[1]!.expression, '4d6+3+2d6');
  assert.equal(crit.rolls.at(-1)!.total, 3);
});

test('damage without the ability modifier', () => {
  assert.equal(withoutModifier('1d12+3 slashing', 3), '1d12 slashing');
  assert.equal(withoutModifier('1d8+4', 3), '1d8+1', 'a magic +1 stays');
  assert.equal(withoutModifier('1d8-1', -1), '1d8-1', 'a negative one stays');
  assert.equal(withoutModifier('2d6', 3), '2d6');
});
