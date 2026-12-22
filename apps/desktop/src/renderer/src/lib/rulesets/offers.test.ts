import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeEffects, adjustByEffects, begin, speedChange, withEffect, type ActiveEffect, type EffectContext, type Order } from './effects';
import { brutalStrikeOffers, fitsSize, masteryOffer, PUSH, repellingBlast, SAP, SLOW, VEX, type NewEffect, type Offer } from './offers';

/** A fight: the fighter F (20) attacks the goblin G (12); then the ogre O (8). */
const fight = (turn: number, round = 1): Order => ({ round, turn, entries: [{ tokenId: 'F', initiative: 20 }, { tokenId: 'G', initiative: 12 }, { tokenId: 'O', initiative: 8 }] });
const ctx = (order: Order | null): EffectContext => ({ order, concentrating: () => null });
let n = 0;
/** An offer's effects put on G by F, on F's turn. */
const onGoblin = (offer: Offer, at = fight(0)): ActiveEffect[] => offer.effects.map((e: NewEffect) => begin({ ...e, id: `e${++n}`, sourceTokenId: 'F' }, 'G', ctx(at)));
const counts = (effects: ActiveEffect[], order: Order) => activeEffects(effects, ctx(order)).map((e) => e.name);

test('Sap: Disadvantage on the goblin’s next attack, used up by it, or gone at the start of the fighter’s next turn', () => {
  const sap = onGoblin(SAP);
  assert.deepEqual(counts(sap, fight(1)), ['Sap'], 'the goblin’s turn: it counts');
  const roll = adjustByEffects('attack', undefined, activeEffects(sap, ctx(fight(1))));
  assert.deepEqual(roll.edges, ['disadvantage']);
  assert.deepEqual(roll.used, [sap[0]!.id], 'its attack uses it up');
  assert.deepEqual(adjustByEffects('save', 'dex', sap).edges, [], 'not on its saves');
  assert.deepEqual(counts(sap, fight(2)), ['Sap'], 'unused, through the ogre’s turn');
  assert.deepEqual(counts(sap, fight(0, 2)), [], 'gone as the fighter’s next turn starts');
});

test('Slow: 10 feet off its Speed until the start of the fighter’s next turn, never more than 10 however often', () => {
  const first = onGoblin(SLOW);
  const second = onGoblin(SLOW, fight(0));
  const both = withEffect(first, second[0]!);
  assert.equal(both.length, 1, 'the second takes the first’s place');
  assert.equal(speedChange(activeEffects(both, ctx(fight(1)))), -10);
  assert.equal(speedChange(activeEffects([...first, ...second], ctx(fight(1)))), -10, 'even side by side');
  assert.deepEqual(counts(both, fight(0, 2)), []);
});

test('Vex: Advantage on the fighter’s next attack against it, through the end of their next turn, only theirs', () => {
  const vex = onGoblin(VEX);
  assert.deepEqual(adjustByEffects('attack', undefined, [], vex, 'O').edges, [], 'the ogre gets nothing');
  const mine = adjustByEffects('attack', undefined, [], vex, 'F');
  assert.deepEqual(mine.edges, ['advantage']);
  assert.deepEqual(mine.used, [vex[0]!.id]);
  assert.deepEqual(counts(vex, fight(0, 2)), ['Vex'], 'still there on the fighter’s next turn');
  assert.deepEqual(counts(vex, fight(1, 2)), [], 'gone once it ends');
});

test('Topple and Graze have their own buttons; Push is a choice, for a Large or smaller target; only Sap, Slow and Vex simply happen', () => {
  assert.equal(masteryOffer('Topple'), null);
  assert.equal(masteryOffer('Graze'), null);
  assert.equal(masteryOffer('Cleave'), null);
  assert.equal(masteryOffer('Push'), PUSH);
  assert.equal(PUSH.push, 10);
  assert.ok(fitsSize(PUSH, 'large') && !fitsSize(PUSH, 'huge'));
  assert.deepEqual([SAP, SLOW, VEX, PUSH].filter((o) => o.automatic).map((o) => o.name), ['Sap', 'Slow', 'Vex']);
});

test('Brutal Strike (2024): Forceful and Hamstring Blow from level 9, Staggering and Sundering Blow from 13', () => {
  assert.deepEqual(brutalStrikeOffers(8), []);
  assert.deepEqual(brutalStrikeOffers(9).map((o) => o.name), ['Forceful Blow', 'Hamstring Blow']);
  const all = brutalStrikeOffers(13);
  assert.deepEqual(all.map((o) => o.name), ['Forceful Blow', 'Hamstring Blow', 'Staggering Blow', 'Sundering Blow']);
  assert.ok(all.every((o) => !o.automatic), 'each is the barbarian’s choice');
  const by = (name: string) => all.find((o) => o.name === name)!;
  assert.equal(by('Forceful Blow').push, 15);
  assert.equal(by('Forceful Blow').maxSize, undefined, 'any size');
  // Hamstring Blow: −15 ft till the start of the barbarian's next turn; only the latest counts.
  const ham = onGoblin(by('Hamstring Blow'));
  assert.equal(speedChange(activeEffects(withEffect(ham, onGoblin(by('Hamstring Blow'))[0]!), ctx(fight(1)))), -15);
  assert.deepEqual(counts(ham, fight(0, 2)), []);
  // Staggering Blow: Disadvantage on its next save (whenever that is), no Opportunity Attacks till the barbarian's next turn.
  const stagger = onGoblin(by('Staggering Blow'));
  assert.deepEqual(counts(stagger, fight(0, 2)), ['Staggering Blow'], 'the save’s Disadvantage waits for its save');
  assert.deepEqual(counts(stagger, fight(2)), ['Staggering Blow', 'Staggered']);
  const save = adjustByEffects('save', 'con', stagger);
  assert.deepEqual(save.edges, ['disadvantage']);
  assert.deepEqual(save.used, [stagger[0]!.id]);
  // Sundering Blow: +5 to the next attack by anyone else against it, before the barbarian's next turn.
  const sunder = onGoblin(by('Sundering Blow'));
  assert.equal(adjustByEffects('attack', undefined, [], sunder, 'O').bonus, 5);
  assert.equal(adjustByEffects('attack', undefined, [], sunder, 'F').bonus, 0);
  assert.deepEqual(counts(sunder, fight(0, 2)), []);
});

test('Repelling Blast: 10 feet; 2024, only a Large or smaller creature; 2014, any', () => {
  assert.equal(repellingBlast('srd-5.2').push, 10);
  assert.ok(!fitsSize(repellingBlast('srd-5.2'), 'huge'));
  assert.ok(fitsSize(repellingBlast('srd-5.1'), 'gargantuan'));
});

test('Brutal Strike’s extra damage: 1d10, 2d10 from 17, with each of its effects (once an attack)', () => {
  assert.deepEqual(brutalStrikeOffers(9).map((o) => o.extra), [{ dice: '1d10', group: 'Brutal Strike' }, { dice: '1d10', group: 'Brutal Strike' }]);
  assert.ok(brutalStrikeOffers(17).every((o) => o.extra?.dice === '2d10'));
  assert.equal(SAP.extra, undefined, 'a mastery brings none');
});
