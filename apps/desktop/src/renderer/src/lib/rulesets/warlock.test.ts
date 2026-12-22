import '@/lib/test-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SRD_SPELLS } from '@/lib/compendium';
import type { Feature, PlayerCharacter, SpellInfo } from '@/lib/model';
import { longRest, shortRest } from '@/lib/tabletop';
import { featureCard, featureSpellCard, spellCard } from '@/play/sheet/cards';
import { attackCount, parseSpell } from '@/play/sheet/rolls';
import { RULESETS } from './index';
import { arcanumGained, arcanumLevel, canReplace, heldInvocations, invocationFeature, invocationsKnown, invocationStatus, pactBoonFeature, pactRestored, shadowArmorAc, spellBoost, warlockLevel, type CantripFact } from './warlock';

const OLD = RULESETS['srd-5.1'];
const NEW = RULESETS['srd-5.2'];
const o = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
const EB_2014 = SRD_SPELLS.find((s) => s.name === 'Eldritch Blast')!;
// The SRD 5.2's words (the Library's srd-2024 record).
const EB_2024: SpellInfo = { ...EB_2014, text: 'You hurl a beam of crackling energy. Make a ranged spell attack against one creature or object in range. On a hit, the target takes 1d10 Force damage.', higher: 'The spell creates two beams at level 5, three beams at level 11, and four beams at level 17. You can direct the beams at the same target or at different ones. Make a separate attack roll for each beam.' };
const RAY_2024: SpellInfo = { ...EB_2014, name: 'Scorching Ray', level: 2, text: 'You hurl three fiery rays. You can hurl them at one target within range or at several. Make a ranged spell attack for each ray. On a hit, the target takes 2d6 Fire damage.', higher: 'You create one additional ray for each spell slot level above 2.' };

const warlock = (level: number, ruleset: 'srd-5.1' | 'srd-5.2', traits: Feature[] = []): PlayerCharacter =>
  ({ id: 'w', name: 'Vex', worldId: null, ruleset, className: 'Warlock', classId: 'warlock', subclass: '', level, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 18 }, spellcasting: 'cha', slots: Array.from({ length: 9 }, () => [0, 0]), pact: { level: 5, max: 3, used: 3 }, traits, spells: [], hp: { max: 50, current: 50, temp: 0 } }) as unknown as PlayerCharacter;
const inv = (name: string, choice?: string, rules = NEW) => invocationFeature(rules.invocations.find((i) => i.name === name)!, choice);

test('Eldritch Blast: one beam at 1-4, two at 5, three at 11, four at 17 (character level), each its own attack and damage, in both rulesets’ words', () => {
  for (const eb of [EB_2014, EB_2024]) {
    const fx = parseSpell(eb);
    assert.deepEqual(fx.attacks, { count: 1, noun: 'Beam', grows: 'level' });
    assert.deepEqual([1, 4, 5, 10, 11, 16, 17, 20].map((l) => attackCount(fx, 0, l)), [1, 1, 2, 2, 3, 3, 4, 4]);
  }
  const card = spellCard(warlock(11, 'srd-5.2'), 'Eldritch Blast', EB_2024, 0, o, () => 0.5, { rules: NEW }).card;
  assert.deepEqual(card.rolls.map((r) => r.label), ['Beam 1: Ranged Spell Attack', 'Beam 1: Damage', 'Beam 2: Ranged Spell Attack', 'Beam 2: Damage', 'Beam 3: Ranged Spell Attack', 'Beam 3: Damage']);
  assert.ok(card.rolls.filter((r) => r.label.endsWith('Damage')).every((r) => r.expression === '1d10'), 'one d10 a beam, not 3d10 in one roll');
  // A level 4 warlock: one beam, one roll.
  assert.deepEqual(spellCard(warlock(4, 'srd-5.1'), 'Eldritch Blast', EB_2014, 0, o, () => 0.5, { rules: OLD }).card.rolls.map((r) => r.label), ['Ranged Spell Attack', 'Damage']);
  // Another cantrip still grows its dice.
  const fire = SRD_SPELLS.find((s) => s.name === 'Fire Bolt')!;
  assert.equal(parseSpell(fire).attacks, undefined);
  assert.equal(spellCard(warlock(11, 'srd-5.1'), 'Fire Bolt', fire, 0, o, () => 0.5, { rules: OLD }).card.rolls[1]!.expression, '3d10');
});

test('several attacks from a leveled spell: Scorching Ray’s three rays, one more a slot above 2', () => {
  for (const ray of [RAY_2024, SRD_SPELLS.find((s) => s.name === 'Scorching Ray')!]) {
    const fx = parseSpell(ray);
    assert.equal(fx.attacks?.count, 3);
    assert.deepEqual([2, 3, 5].map((slot) => attackCount(fx, slot, 5)), [3, 4, 6]);
  }
});

test('Agonizing Blast adds Charisma to each beam; Eldritch Spear lengthens the range (2014: 300 feet; 2024: 30 feet per warlock level)', () => {
  const old = warlock(5, 'srd-5.1', [inv('Agonizing Blast', undefined, OLD), inv('Eldritch Spear', undefined, OLD)]);
  const card = spellCard(old, 'Eldritch Blast', EB_2014, 0, o, () => 0.5, { rules: OLD }).card;
  assert.deepEqual(card.rolls.filter((r) => r.label.endsWith('Damage')).map((r) => r.expression), ['1d10+4', '1d10+4']);
  assert.equal(card.facts!.find((f) => f.label === 'Range')!.value, '300 feet');
  // 2024: the cantrip picked for it.
  const pc = warlock(5, 'srd-5.2', [inv('Agonizing Blast', 'Eldritch Blast'), inv('Eldritch Spear', 'Eldritch Blast')]);
  assert.deepEqual(spellBoost(pc, EB_2024, NEW), { damage: 4, range: '270 feet' });
  assert.deepEqual(spellBoost(pc, { name: 'Chill Touch', range: 'Touch' }, NEW), { damage: 0, range: 'Touch' }, 'only the cantrip picked');
  assert.equal(warlockLevel({ ...pc, className: 'Fighter', classId: 'fighter', classes: [{ className: 'Fighter', classId: 'fighter', subclass: '', level: 2 }, { className: 'Warlock', classId: 'warlock', subclass: '', level: 5 }], level: 7 }, NEW), 5);
});

test('Mystic Arcanum: a 6th-9th-level spell at 11, 13, 15 and 17, cast once without a slot, back on a long rest (both rulesets)', () => {
  assert.deepEqual([10, 11, 12, 13, 15, 17, 19].map(arcanumGained), [null, 6, null, 7, 8, 9, null]);
  assert.equal(arcanumLevel('Mystic Arcanum (6th level)'), 6);
  assert.equal(arcanumLevel('Mystic Arcanum (Level 9)'), 9);
  assert.equal(arcanumLevel('Arcane Recovery'), null);
  for (const rules of [OLD, NEW]) {
    const cls = rules.classes.find((c) => c.id === 'warlock')!;
    const trait = rules.featuresAt(cls, 11, false).find((f) => arcanumLevel(f.trait.name) === 6)!;
    const arcanum = { ...rules.toFeature(trait.trait, 'Warlock', cls, 11, warlock(11, rules.id as 'srd-5.1').abilities), spell: 'Circle of Death' };
    assert.deepEqual(arcanum.uses, { max: 1, used: 0, reset: 'long' }, rules.id);
    const pc = warlock(11, rules.id as 'srd-5.1', [arcanum]);
    const info = SRD_SPELLS.find((s) => s.name === 'Circle of Death')!;
    const sent = featureSpellCard(pc, arcanum, info, o, () => 0.5, rules);
    assert.match(sent.card.subtitle!, /6th-level Necromancy · Mystic Arcanum/);
    assert.equal(sent.changes?.slots, undefined, 'no slot spent');
    assert.equal(sent.changes?.pact, undefined, 'no Pact Magic spent');
    const spent = sent.changes!.traits!.find((f) => f.id === arcanum.id)!;
    assert.equal(spent.uses!.used, 1);
    // Spent: not again until a long rest; a short rest doesn't bring it back.
    const after = { ...pc, ...sent.changes } as PlayerCharacter;
    assert.equal(featureSpellCard(after, spent, info, o, () => 0.5, rules).changes, undefined);
    assert.equal(shortRest(after).traits.find((f) => f.id === arcanum.id)!.uses!.used, 1);
    assert.equal(longRest(after).traits!.find((f) => f.id === arcanum.id)!.uses!.used, 0);
  }
});

test('invocations: how many by level, prerequisites (level, pact or invocation, cantrip), repeatable ones, swapping', () => {
  assert.deepEqual([1, 2, 5, 7, 9, 12, 15, 18].map((l) => invocationsKnown(OLD, l)), [0, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([1, 2, 5, 7, 9, 12, 15, 18].map((l) => invocationsKnown(NEW, l)), [1, 3, 5, 6, 7, 8, 9, 10]);
  const eb: CantripFact = { name: 'Eldritch Blast', damage: true, attack: true, warlock: true };
  const chill: CantripFact = { name: 'Chill Touch', damage: true, attack: true, warlock: true };
  const status = (rules: typeof NEW, name: string, ctx: Partial<Parameters<typeof invocationStatus>[1]>) => invocationStatus(rules.invocations.find((i) => i.name === name)!, { level: 5, have: [], held: [], cantrips: [], ...ctx });
  // 2024
  assert.deepEqual(status(NEW, 'Agonizing Blast', { level: 1, cantrips: [eb] }), { ok: false, why: 'Needs warlock level 2', cantrips: ['Eldritch Blast'] });
  assert.equal(status(NEW, 'Agonizing Blast', { level: 2 }).why, 'Needs a warlock cantrip that deals damage');
  assert.deepEqual(status(NEW, 'Agonizing Blast', { cantrips: [eb, chill] }).cantrips, ['Eldritch Blast', 'Chill Touch']);
  assert.deepEqual(status(NEW, 'Agonizing Blast', { cantrips: [eb, chill], held: [{ name: 'Agonizing Blast', choice: 'Eldritch Blast' }] }), { ok: true, cantrips: ['Chill Touch'] }, 'repeatable, for another cantrip');
  assert.equal(status(NEW, 'Agonizing Blast', { cantrips: [eb], held: [{ name: 'Agonizing Blast', choice: 'Eldritch Blast' }] }).ok, false);
  assert.equal(status(NEW, 'Thirsting Blade', {}).why, 'Needs Pact of the Blade');
  assert.equal(status(NEW, 'Thirsting Blade', { have: ['Pact of the Blade'] }).ok, true);
  assert.equal(status(NEW, 'Armor of Shadows', { level: 1, held: [{ name: 'Armor of Shadows' }] }).why, 'Known already');
  assert.equal(status(NEW, 'Repelling Blast', { cantrips: [{ ...eb, attack: false }] }).ok, false);
  // 2014: Eldritch Blast by name; a Pact Boon (a feature) for the pact ones.
  assert.equal(status(OLD, 'Agonizing Blast', { level: 2, cantrips: [chill] }).why, 'Needs Eldritch Blast');
  assert.deepEqual(status(OLD, 'Agonizing Blast', { level: 2, cantrips: [eb] }), { ok: true, cantrips: ['Eldritch Blast'] });
  assert.equal(status(OLD, 'Thirsting Blade', { level: 5, have: ['Pact of the Blade'] }).ok, true);
  assert.equal(status(OLD, 'Lifedrinker', { level: 11, have: ['Pact of the Blade'] }).why, 'Needs warlock level 12');
  // Swapping: not one another needs.
  const held = [inv('Pact of the Blade'), inv('Thirsting Blade'), inv('Armor of Shadows')];
  assert.equal(canReplace('Pact of the Blade', held, NEW.invocations), false);
  assert.equal(canReplace('Armor of Shadows', held, NEW.invocations), true);
  assert.deepEqual(heldInvocations([...held, { id: 'x', name: 'Pact Magic', source: 'Warlock', text: '' }]).map((f) => f.name), ['Pact of the Blade', 'Thirsting Blade', 'Armor of Shadows']);
});

test('invocations on the sheet: what they cast without a slot (at will, or once a long rest), the cantrip picked', () => {
  const armor = inv('Armor of Shadows');
  assert.deepEqual([armor.source, armor.spell, armor.uses, armor.action], ['Eldritch Invocation', 'Mage Armor', null, 'action']);
  const pc = warlock(2, 'srd-5.2', [armor]);
  const mage = SRD_SPELLS.find((s) => s.name === 'Mage Armor')!;
  const sent = featureSpellCard(pc, armor, mage, o, () => 0.5, NEW);
  assert.equal(sent.card.title, 'Mage Armor');
  assert.equal(sent.changes?.traits, undefined, 'at will: nothing spent');
  assert.deepEqual(inv('Gift of the Depths').uses, { max: 1, used: 0, reset: 'long' });
  assert.equal(inv('Agonizing Blast', 'Chill Touch').choice, 'Chill Touch');
  assert.equal(OLD.invocations.find((i) => i.name === 'Bewitching Whispers')!.learns, 'Compulsion');
});

test('the 2014 Pact Boon at level 3: Blade, Chain (Find Familiar) or Tome (three cantrips); 2024 has none', () => {
  assert.deepEqual(OLD.pactBoons.map((b) => b.name), ['Pact of the Blade', 'Pact of the Chain', 'Pact of the Tome']);
  assert.equal(OLD.pactBoons[1]!.learns, 'Find Familiar');
  assert.equal(OLD.pactBoons[2]!.cantrips, 3);
  assert.equal(pactBoonFeature(OLD.pactBoons[0]!).source, 'Pact Boon');
  assert.ok(OLD.classes.find((c) => c.id === 'warlock')!.levels[2]!.features.some((f) => f.name === 'Pact Boon'));
  assert.deepEqual(NEW.pactBoons, []);
});

test('Pact Magic back: Magical Cunning half (rounded up), all with Eldritch Master (2024); the 2014 Eldritch Master all', () => {
  const cls = NEW.classes.find((c) => c.id === 'warlock')!;
  const cunning = NEW.toFeature(cls.levels[1]!.features[0]!, 'Warlock', cls, 11, warlock(11, 'srd-5.2').abilities);
  const pc = warlock(11, 'srd-5.2', [cunning]);
  assert.deepEqual(pactRestored(pc, cunning), { level: 5, max: 3, used: 1 }, 'ceil(3 / 2) = 2 back');
  const sent = featureCard(pc, cunning, true, o);
  assert.deepEqual(sent.changes!.pact, { level: 5, max: 3, used: 1 });
  assert.equal(sent.changes!.traits!.find((f) => f.id === cunning.id)!.uses!.used, 1);
  const master = NEW.toFeature(cls.levels[19]!.features[0]!, 'Warlock', cls, 20, pc.abilities);
  assert.equal(master.uses, null, 'the 2024 Eldritch Master changes Magical Cunning');
  assert.deepEqual(pactRestored({ ...pc, traits: [cunning, master] }, cunning)!.used, 0);
  assert.equal(pactRestored(pc, master), undefined);
  // 2014
  const old = OLD.classes.find((c) => c.id === 'warlock')!;
  const eldritch = OLD.toFeature(old.levels[19]!.features[0]!, 'Warlock', old, 20, pc.abilities);
  assert.deepEqual(eldritch.uses, { max: 1, used: 0, reset: 'long' });
  assert.equal(pactRestored(warlock(20, 'srd-5.1', [eldritch]), eldritch)!.used, 0);
  assert.equal(featureCard(warlock(20, 'srd-5.1', [eldritch]), eldritch, true, o).changes!.pact!.used, 0);
});

test('Armor of Shadows: Mage Armor on themselves at will, Armor Class 13 + Dex (and a shield) out of armor (both rulesets)', () => {
  const vex = (inventory: { name: string; qty: number; equipped?: boolean }[], ac = 12) => ({ ...warlock(2, 'srd-5.2'), ac, inventory });
  const armor = inv('Armor of Shadows');
  assert.equal(armor.spell, 'Mage Armor');
  assert.equal(armor.uses, null, 'at will');
  // Dex 14: 13 + 2.
  assert.equal(shadowArmorAc(vex([]), armor), 15);
  assert.equal(shadowArmorAc(vex([{ name: 'Shield', qty: 1 }]), armor), 17);
  assert.equal(shadowArmorAc(vex([{ name: 'Leather Armor', qty: 1 }]), armor), null, 'in armor, Mage Armor fails');
  assert.equal(shadowArmorAc(vex([{ name: 'Chain Mail', qty: 1, equipped: false }]), armor), 15, 'carried, not worn');
  assert.equal(shadowArmorAc(vex([], 16), armor), null, 'no better than now');
  assert.equal(shadowArmorAc(vex([]), inv('Fiendish Vigor')), null);
  assert.equal(shadowArmorAc(vex([]), inv('Armor of Shadows', undefined, OLD)), 15, 'the 2014 invocation too');
  // Cast from the sheet: the card says so, and offers the Armor Class (never set by itself).
  const sent = featureSpellCard(vex([]), armor, SRD_SPELLS.find((s) => s.name === 'Mage Armor'), o, () => 0.5, NEW);
  assert.equal(sent.changes?.ac, undefined);
  assert.equal(sent.card.armor?.ac, 15);
  assert.ok(sent.card.facts?.some((f) => f.label === 'Armor Class' && f.value === '12 → 15'));
});
