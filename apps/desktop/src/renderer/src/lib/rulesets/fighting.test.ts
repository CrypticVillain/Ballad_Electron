import assert from 'node:assert/strict';
import { test } from 'node:test';
import items from '@/lib/library/open5e-items.json';
import srdItems from '@/lib/compendium/srd-items.json';
import type { Feature, ItemInfo, PlayerCharacter } from '@/lib/model';
import { RULESETS } from './index';
import { attackRules, attacksPerAction, devilsSight, greatWeaponAverage, greatWeaponDie, greatWeaponOdds, pactAbility, rageDamage, shiftDamage, weaponAbility, type AttackContext } from './fighting';

const R24 = RULESETS['srd-5.2'];
const R14 = RULESETS['srd-5.1'];
const all = items as unknown as (ItemInfo & { src: string })[];
const item24 = (name: string) => all.find((i) => i.src === 'srd-2024' && i.name === name);
const item14 = (name: string) => (srdItems as unknown as ItemInfo[]).find((i) => i.name === name);
const trait = (name: string, extra: Partial<Feature> = {}): Feature => ({ id: name, name, source: 'Class', text: '', ...extra });

const barbarian = (level: number) => ({ className: 'Barbarian', classId: 'barbarian', level, subclass: '' }) as unknown as PlayerCharacter;

test('Rage Damage by barbarian level, from each ruleset’s class table: +2, +3 at 9, +4 at 16; none without the class', () => {
  for (const rules of [R24, R14]) {
    assert.equal(rageDamage(rules, barbarian(1)), 2, rules.id);
    assert.equal(rageDamage(rules, barbarian(8)), 2, rules.id);
    assert.equal(rageDamage(rules, barbarian(9)), 3, rules.id);
    assert.equal(rageDamage(rules, barbarian(15)), 3, rules.id);
    assert.equal(rageDamage(rules, barbarian(16)), 4, rules.id);
    assert.equal(rageDamage(rules, barbarian(20)), 4, rules.id);
    assert.equal(rageDamage(rules, { className: 'Fighter', classId: 'fighter', level: 9 } as PlayerCharacter), 0, rules.id);
  }
  // A multiclass barbarian counts their barbarian levels.
  const multi = { className: 'Fighter', classId: 'fighter', level: 12, classes: [{ className: 'Fighter', classId: 'fighter', level: 3, subclass: '' }, { className: 'Barbarian', classId: 'barbarian', level: 9, subclass: '' }] } as unknown as PlayerCharacter;
  assert.equal(rageDamage(R24, multi), 3);
});

test('Great Weapon Fighting on a die: 2024 a 1 or 2 is a 3; 2014 a 1 or 2 is rolled again (and kept, even a 1)', () => {
  assert.equal(greatWeaponDie(1, 12, 'srd-5.2'), 3);
  assert.equal(greatWeaponDie(2, 6, 'srd-5.2'), 3);
  assert.equal(greatWeaponDie(5, 6, 'srd-5.2'), 5);
  assert.equal(greatWeaponDie(2, 6, 'srd-5.1', () => 0.99), 6);
  assert.equal(greatWeaponDie(1, 6, 'srd-5.1', () => 0), 1, 'the second roll stands');
  assert.equal(greatWeaponDie(3, 6, 'srd-5.1', () => 0), 3, 'a 3 isn’t rolled again');
});

test('Great Weapon Fighting’s odds: each face’s chance, and the average a die comes to', () => {
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
  // 2024 d6: 1 and 2 become 3: P(3) = 3/6, the rest 1/6.
  const d6 = greatWeaponOdds(6, 'srd-5.2');
  close(d6[1]!, 0);
  close(d6[2]!, 0);
  close(d6[3]!, 3 / 6);
  close(d6[6]!, 1 / 6);
  close(greatWeaponAverage(6, 'srd-5.2'), 4);
  close(greatWeaponAverage(12, 'srd-5.2'), (3 * 3 + (3 + 4 + 5 + 6 + 7 + 8 + 9 + 10 + 11 + 12) - 3) / 12);
  // 2014 d6: a 1 or 2 rolled again: each face 2/36 from the re-roll, 3-6 another 1/6.
  const old = greatWeaponOdds(6, 'srd-5.1');
  close(old[1]!, 2 / 36);
  close(old[4]!, 1 / 6 + 2 / 36);
  close(old.reduce((a, b) => a + b, 0), 1);
  close(greatWeaponAverage(6, 'srd-5.1'), 25 / 6);
  close(greatWeaponAverage(12, 'srd-5.1'), 6.5 + (2 / 12) * (6.5 - 1.5));
  close(greatWeaponAverage(10, 'srd-5.1'), 5.5 + (2 / 10) * (5.5 - 1.5));
});

test('the pact weapon’s ability: Charisma or its own as picked; unpicked, the better', () => {
  const abilities = { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 18 };
  assert.equal(pactAbility(undefined, 'str', abilities), 'cha');
  assert.equal(pactAbility(undefined, 'str', { ...abilities, cha: 14 }), 'str');
  assert.equal(pactAbility(undefined, 'str', { ...abilities, cha: 16 }), 'str', 'a tie keeps its own');
  assert.equal(pactAbility('own', 'str', abilities), 'str');
  assert.equal(pactAbility('cha', 'dex', { ...abilities, cha: 8 }), 'cha');
  assert.equal(weaponAbility(item24('Rapier'), { ...abilities, dex: 18 }), 'dex', 'Finesse: the better');
  assert.equal(weaponAbility(item24('Shortbow'), abilities), 'dex');
  assert.equal(weaponAbility(item14('Greataxe'), abilities), 'str');
});

test('a damage line’s modifier moved', () => {
  assert.equal(shiftDamage('1d12+3 slashing', 2), '1d12+5 slashing');
  assert.equal(shiftDamage('1d8 slashing', 3), '1d8+3 slashing');
  assert.equal(shiftDamage('1d4-1 piercing', 1), '1d4 piercing');
  assert.equal(shiftDamage('2d6+1d4+2', -2), '2d6+1d4');
  assert.equal(shiftDamage('1d8+3', 0), '1d8+3');
});

const ctx = (rules: AttackContext['rules'], pc: Partial<AttackContext['pc']>, weapon: string, auto = true, item = rules.id === 'srd-5.1' ? item14 : item24): AttackContext => ({
  rules,
  pc: { abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 18 }, traits: [], inventory: [], className: 'Barbarian', classId: 'barbarian', level: 9, ...pc } as AttackContext['pc'],
  info: item(weapon),
  item,
  auto,
});

test('Rage on an attack: a Strength attack adds the Rage Damage; with automation off, the card only says so', () => {
  const rage = [trait('Rage', { uses: { max: 4, used: 1, reset: 'long' } })];
  const axe = { name: 'Greataxe', bonus: 7, damage: '1d12+3 slashing' };
  for (const rules of [R24, R14]) {
    const on = attackRules(axe, ctx(rules, { traits: rage, raging: true }, 'Greataxe'));
    assert.equal(on.damage, '1d12+6 slashing', `${rules.id}: +3 at level 9`);
    assert.deepEqual(on.facts, [{ label: 'Rage', value: '+3 damage' }]);
    const off = attackRules(axe, ctx(rules, { traits: rage, raging: true }, 'Greataxe', false));
    assert.equal(off.damage, '1d12+3 slashing', 'not added');
    assert.match(off.facts[0]!.value, /not added: add it by hand/);
    assert.equal(attackRules(axe, ctx(rules, { traits: rage, raging: false }, 'Greataxe')).damage, '1d12+3 slashing', 'not raging');
  }
  // A Finesse weapon with the better Dexterity isn't a Strength attack; a bow never is (2014: melee weapons only).
  const rapier = attackRules({ name: 'Rapier', bonus: 7, damage: '1d8+4 piercing' }, ctx(R24, { traits: rage, raging: true, abilities: { str: 12, dex: 18, con: 14, int: 10, wis: 10, cha: 8 } }, 'Rapier'));
  assert.equal(rapier.damage, '1d8+4 piercing');
  assert.equal(attackRules({ name: 'Shortbow', bonus: 5, damage: '1d6+2 piercing' }, ctx(R14, { traits: rage, raging: true }, 'Shortbow')).damage, '1d6+2 piercing');
  // 2024: an Unarmed Strike with Strength counts too.
  assert.equal(attackRules({ name: 'Unarmed Strike', bonus: 6, damage: '4' }, ctx(R24, { traits: rage, raging: true }, 'Unarmed Strike')).damage, '7');
});

test('fighting styles: Archery +2 to hit with a ranged weapon; Dueling +2 damage with one melee weapon; Great Weapon Fighting offered on two hands', () => {
  const archer = attackRules({ name: 'Shortbow', bonus: 5, damage: '1d6+2 piercing' }, ctx(R24, { traits: [trait('Archery', { source: 'Feat' })] }, 'Shortbow'));
  assert.equal(archer.bonus, 7);
  assert.equal(attackRules({ name: 'Shortbow', bonus: 5, damage: '1d6+2' }, ctx(R14, { traits: [trait('Fighting Style: Archery')] }, 'Shortbow')).bonus, 7, '2014’s option');
  assert.equal(attackRules({ name: 'Shortbow', bonus: 5, damage: '1d6+2' }, ctx(R24, { traits: [trait('Archery')] }, 'Shortbow', false)).bonus, 5, 'automation off');

  const sword = { name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' };
  const dueling = [trait('Dueling')];
  assert.equal(attackRules(sword, ctx(R24, { traits: dueling, inventory: [{ name: 'Longsword', qty: 1, equipped: true }, { name: 'Shield', qty: 1, equipped: true }] }, 'Longsword')).damage, '1d8+5 slashing');
  assert.equal(attackRules(sword, ctx(R24, { traits: dueling, inventory: [{ name: 'Longsword', qty: 1, equipped: true }, { name: 'Dagger', qty: 1, equipped: true }] }, 'Longsword')).damage, '1d8+3 slashing', 'another weapon in hand');
  assert.equal(attackRules({ name: 'Greataxe', bonus: 5, damage: '1d12+3' }, ctx(R24, { traits: dueling }, 'Greataxe')).damage, '1d12+3', 'not a two-handed weapon');

  const gwf = [trait('Great Weapon Fighting')];
  assert.equal(attackRules({ name: 'Greataxe', bonus: 5, damage: '1d12+3' }, ctx(R24, { traits: gwf }, 'Greataxe')).gwf, 'srd-5.2');
  assert.equal(attackRules({ name: 'Greataxe', bonus: 5, damage: '1d12+3' }, ctx(R14, { traits: [trait('Fighting Style: Great Weapon Fighting')] }, 'Greataxe')).gwf, 'srd-5.1');
  assert.equal(attackRules(sword, ctx(R24, { traits: gwf }, 'Longsword')).gwf, 'srd-5.2', 'versatile, in two hands');
  assert.equal(attackRules(sword, ctx(R24, { traits: gwf, inventory: [{ name: 'Shield', qty: 1, equipped: true }] }, 'Longsword')).gwf, undefined, 'a shield: one hand');
  assert.equal(attackRules({ name: 'Shortbow', bonus: 5, damage: '1d6' }, ctx(R24, { traits: gwf }, 'Shortbow')).gwf, undefined, 'ranged');
  assert.equal(attackRules({ name: 'Greataxe', bonus: 5, damage: '1d12+3' }, ctx(R24, { traits: [trait('Savage Attacker', { source: 'Feat' })] }, 'Greataxe')).savage, true);
});

test('Pact of the Blade: the pact weapon attacks with Charisma when it’s better (or picked); automation off, the card says how much', () => {
  const blade = [trait('Pact of the Blade', { source: 'Eldritch Invocation' })];
  const sword = { name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' };
  const on = attackRules(sword, ctx(R24, { traits: blade, pactWeapon: { name: 'Longsword' } }, 'Longsword'));
  assert.equal(on.bonus, 6, 'Charisma 18 (+4) for Strength 16 (+3)');
  assert.equal(on.damage, '1d8+4 slashing');
  assert.deepEqual(on.facts, [{ label: 'Pact Weapon', value: 'Charisma (+4)' }]);
  assert.equal(attackRules(sword, ctx(R24, { traits: blade, pactWeapon: { name: 'Longsword', ability: 'own' } }, 'Longsword')).bonus, 5, 'Strength, picked');
  assert.equal(attackRules(sword, ctx(R24, { traits: blade, pactWeapon: { name: 'Dagger' } }, 'Longsword')).bonus, 5, 'not the pact weapon');
  assert.equal(attackRules(sword, ctx(R24, { traits: [], pactWeapon: { name: 'Longsword' } }, 'Longsword')).bonus, 5, 'no Pact of the Blade');
  const off = attackRules(sword, ctx(R14, { traits: blade, pactWeapon: { name: 'Longsword' } }, 'Longsword', false));
  assert.equal(off.bonus, 5);
  assert.match(off.facts[0]!.value, /may use Charisma \(\+1 to hit and damage, by hand\)/);
});

test('attacks per Attack action: Extra Attack and the fighter’s more; Thirsting Blade (and 2024’s Devouring Blade) with the pact weapon', () => {
  assert.equal(attacksPerAction({ traits: [] }, 'Longsword'), 1);
  assert.equal(attacksPerAction({ traits: [trait('Extra Attack')] }, 'Longsword'), 2);
  assert.equal(attacksPerAction({ traits: [trait('Extra Attack'), trait('Two Extra Attacks')] }, 'Longsword'), 3);
  assert.equal(attacksPerAction({ traits: [trait('Extra Attack'), trait('Extra Attack (2)'), trait('Extra Attack (3)')] }, 'Longsword'), 4, '2014 fighter 20');
  const warlock = { traits: [trait('Pact of the Blade'), trait('Thirsting Blade')], pactWeapon: { name: 'Longsword' } };
  assert.equal(attacksPerAction(warlock, 'Longsword'), 2);
  assert.equal(attacksPerAction(warlock, 'Dagger'), 1, 'only the pact weapon');
  assert.equal(attacksPerAction({ ...warlock, traits: [...warlock.traits, trait('Devouring Blade')] }, 'Longsword'), 3);
});

test('Devil’s Sight: 120 feet in the dark (either spelling of its name)', () => {
  assert.equal(devilsSight([trait("Devil's Sight")]), 120);
  assert.equal(devilsSight([trait('Devil’s Sight')]), 120);
  assert.equal(devilsSight([trait('Darkvision')]), 0);
  assert.equal(devilsSight(undefined), 0);
  assert.ok(R24.invocations.some((i) => i.name === "Devil's Sight") && R14.invocations.some((i) => i.name === "Devil's Sight"), 'both rulesets have it by that name');
});
