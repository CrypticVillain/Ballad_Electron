import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayerCharacter } from '@/lib/model';
import { checkCard, initiativeCard, saveCard } from '@/play/sheet/cards';
import { adjustRoll, canAct, combineEdges, conditionsInEffect, diedOfExhaustion, effectiveSpeed, exhaustionLevel, withExhaustion } from './conditions';
import { RULESETS } from './index';
import { defaultBook, findByRuleset } from './lookup';
import { longRestBy } from './rest';

const R24 = RULESETS['srd-5.2'];
const R14 = RULESETS['srd-5.1'];
const plain = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
const mid = () => 0.5; // every d20 comes up 11

test('exhaustion’s level: kept beside the condition; the condition alone is level 1; set and cleared together', () => {
  assert.equal(exhaustionLevel({ conditions: [] }), 0);
  assert.equal(exhaustionLevel({ conditions: ['Exhaustion'] }), 1, 'a sheet from before levels');
  assert.equal(exhaustionLevel({ conditions: ['Exhaustion'], exhaustion: 4 }), 4);
  assert.equal(exhaustionLevel({ conditions: [], exhaustion: 4 }), 0, 'the condition cleared: none, whatever the number says');
  assert.equal(exhaustionLevel({ conditions: ['Exhaustion'], exhaustion: 9 }), 6);
  assert.deepEqual(withExhaustion({ conditions: ['Poisoned'] }, 2), { conditions: ['Poisoned', 'Exhaustion'], exhaustion: 2 });
  assert.deepEqual(withExhaustion({ conditions: ['Exhaustion', 'Poisoned'], exhaustion: 1 }, 0), { conditions: ['Poisoned'], exhaustion: 0 });
  assert.deepEqual(withExhaustion({ conditions: [] }, 8), { conditions: ['Exhaustion'], exhaustion: 6 });
});

test('2024 exhaustion: −2 a level on every d20 test, −5 ft a level, death at 6', () => {
  for (let level = 1; level <= 6; level++) {
    const who = withExhaustion({ conditions: [] }, level);
    for (const t of ['attack', 'check', 'save', 'initiative'] as const) {
      const adj = adjustRoll(R24, who, t, 'dex');
      assert.equal(adj.penalty, 2 * level, `${t} at ${level}`);
      assert.deepEqual(adj.edges, [], 'no disadvantage in 2024');
    }
    assert.equal(effectiveSpeed(R24, who, 30), Math.max(0, 30 - 5 * level));
    assert.equal(diedOfExhaustion(R24, who), level === 6);
  }
  assert.deepEqual(adjustRoll(R24, withExhaustion({ conditions: [] }, 2), 'check').notes, ['Exhaustion 2: −4']);
  assert.equal(R24.exhaustion.halvesHpMax(4), false);
});

test('2014 exhaustion: the six-level table', () => {
  const at = (level: number) => withExhaustion({ conditions: [] }, level);
  assert.deepEqual(adjustRoll(R14, at(1), 'check').edges, ['disadvantage']);
  assert.deepEqual(adjustRoll(R14, at(1), 'initiative').edges, ['disadvantage'], 'initiative is a Dexterity check');
  assert.deepEqual(adjustRoll(R14, at(2), 'attack').edges, []);
  assert.deepEqual(adjustRoll(R14, at(3), 'attack').edges, ['disadvantage']);
  assert.deepEqual(adjustRoll(R14, at(3), 'save', 'wis').edges, ['disadvantage']);
  assert.equal(adjustRoll(R14, at(5), 'attack').penalty, 0, 'no penalty in 2014');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((l) => effectiveSpeed(R14, at(l), 30)), [30, 15, 15, 15, 0, 0]);
  assert.deepEqual([3, 4].map((l) => R14.exhaustion.halvesHpMax(l)), [false, true]);
  assert.equal(diedOfExhaustion(R14, at(6)), true);
});

test('conditions on the roller’s own d20 tests, by ruleset', () => {
  for (const r of [R24, R14]) {
    assert.deepEqual(adjustRoll(r, { conditions: ['Poisoned'] }, 'attack').edges, ['disadvantage']);
    assert.deepEqual(adjustRoll(r, { conditions: ['Poisoned'] }, 'check').edges, ['disadvantage']);
    assert.deepEqual(adjustRoll(r, { conditions: ['Poisoned'] }, 'save', 'con').edges, []);
    assert.deepEqual(adjustRoll(r, { conditions: ['Restrained'] }, 'save', 'dex').edges, ['disadvantage']);
    assert.deepEqual(adjustRoll(r, { conditions: ['Restrained'] }, 'save', 'str').edges, []);
    assert.deepEqual(adjustRoll(r, { conditions: ['Invisible'] }, 'attack').edges, ['advantage']);
    assert.deepEqual(adjustRoll(r, { conditions: ['Blinded', 'Prone'] }, 'attack').edges, ['disadvantage', 'disadvantage']);
    for (const c of ['Paralyzed', 'Stunned', 'Unconscious', 'Petrified']) {
      assert.equal(adjustRoll(r, { conditions: [c] }, 'save', 'dex').autoFail, true, `${c} fails Dexterity saves`);
      assert.equal(adjustRoll(r, { conditions: [c] }, 'save', 'wis').autoFail, false);
      assert.equal(canAct(r, { conditions: [c] }), false, `${c} is incapacitated`);
    }
    assert.deepEqual(conditionsInEffect(r, ['Unconscious']).sort(), ['Incapacitated', 'Prone', 'Unconscious']);
    for (const c of ['Grappled', 'Restrained', 'Paralyzed', 'Unconscious']) assert.equal(effectiveSpeed(r, { conditions: [c] }, 30), 0, c);
    assert.equal(effectiveSpeed(r, { conditions: ['Poisoned'] }, 30), 30);
  }
  // 2024: Invisible has Advantage on Initiative; Incapacitated (a surprise), Disadvantage. 2014: neither (Poisoned's checks do).
  assert.deepEqual(adjustRoll(R24, { conditions: ['Invisible'] }, 'initiative').edges, ['advantage']);
  assert.deepEqual(adjustRoll(R24, { conditions: ['Stunned'] }, 'initiative').edges, ['disadvantage']);
  assert.deepEqual(adjustRoll(R14, { conditions: ['Invisible'] }, 'initiative').edges, []);
  assert.deepEqual(adjustRoll(R14, { conditions: ['Poisoned'] }, 'initiative').edges, ['disadvantage']);
  // 2024 Stunned doesn't stop movement; 2014 Stunned does.
  assert.equal(effectiveSpeed(R24, { conditions: ['Stunned'] }, 30), 30);
  assert.equal(effectiveSpeed(R14, { conditions: ['Stunned'] }, 30), 0);
  assert.equal(combineEdges(['advantage', 'disadvantage', 'disadvantage']), 'normal');
  assert.equal(combineEdges(['advantage', null]), 'advantage');
});

const brin = {
  name: 'Brin',
  level: 4,
  className: 'Fighter',
  hitDie: 10,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
  saves: ['str', 'con'],
  skills: [],
  expertise: [],
  conditions: ['Exhaustion', 'Poisoned'],
  exhaustion: 2,
  hp: { max: 36, current: 20, temp: 0 },
  slots: [],
  deathSaves: { successes: 0, failures: 0 },
  hitDiceUsed: { 10: 4 },
  traits: [],
} as unknown as PlayerCharacter;

test('Play’s cards: exhaustion and conditions applied to the roll, and said on the card', () => {
  const c24 = checkCard('Brin', 'str', 16, { ...plain, affected: { rules: R24, who: brin } }, mid).card;
  assert.equal(c24.rolls[0]!.expression, '2d20kl1+3-4', 'Poisoned: disadvantage; exhaustion 2: −4');
  assert.match(c24.facts!.find((f) => f.label === 'Conditions')!.value, /Poisoned: Disadvantage · Exhaustion 2: −4/);
  // Advantage picked by hand and the condition's disadvantage cancel out.
  const both = checkCard('Brin', 'str', 16, { ...plain, mode: 'advantage', affected: { rules: R24, who: brin } }, mid).card;
  assert.equal(both.rolls[0]!.expression, '1d20+3-4');
  // 2014: exhaustion 2 is disadvantage on checks (and Poisoned too), no penalty.
  assert.equal(checkCard('Brin', 'str', 16, { ...plain, affected: { rules: R14, who: brin } }, mid).card.rolls[0]!.expression, '2d20kl1+3');
  // A save uses the sheet's own conditions without being told.
  const stunned = { ...brin, conditions: ['Stunned'], exhaustion: 0, ruleset: 'srd-5.2' } as PlayerCharacter;
  const save = saveCard(stunned, 'dex', plain, mid).card;
  assert.match(save.subtitle!, /Fails Automatically/);
  assert.equal(initiativeCard('Brin', 1, { ...plain, affected: { rules: R24, who: stunned } }, mid).card.rolls[0]!.expression, '2d20kl1+1', 'Incapacitated: Disadvantage on Initiative');
});

test('a long rest by ruleset: 2024 gives back every hit die, 2014 half; one exhaustion level goes; not at 0 HP', () => {
  const r24 = longRestBy(R24, brin)!;
  assert.deepEqual(r24.hitDiceUsed, {});
  assert.equal(r24.exhaustion, 1);
  assert.deepEqual(r24.conditions, ['Poisoned', 'Exhaustion']);
  assert.equal(r24.hp!.current, 36);
  const r14 = longRestBy(R14, brin)!;
  assert.deepEqual(r14.hitDiceUsed, { 10: 2 }, 'half of four back');
  assert.equal(r14.exhaustion, 1);
  assert.equal(longRestBy(R24, { ...brin, hp: { max: 36, current: 0, temp: 0 } }), null);
  assert.match(R24.play.longRest, /16 hours/);
  assert.match(R14.play.longRest, /24 hours/);
});

test('the rules of play that differ: Heroic Inspiration, surprise, Grapple and Shove as Unarmed Strike, crits alike', () => {
  assert.equal(R24.play.inspiration.label, 'Heroic Inspiration');
  assert.match(R24.play.inspiration.text, /reroll/);
  assert.equal(R14.play.inspiration.label, 'Inspiration');
  assert.equal(R24.play.surprise.edge, 'disadvantage');
  assert.equal(R14.play.surprise.edge, null);
  const grapple24 = R24.play.combatActions.find((a) => a.name === 'Grapple')!;
  assert.match(grapple24.text, /Unarmed Strike/);
  assert.match(grapple24.text, /DC 8 \+ your Strength modifier \+ your Proficiency Bonus/);
  assert.match(R14.play.combatActions.find((a) => a.name === 'Grapple')!.text, /Athletics/);
  assert.ok(['Influence', 'Study', 'Magic', 'Utilize'].every((n) => R24.play.combatActions.some((a) => a.name === n)));
  // Both editions: a crit doubles all of the attack's damage dice (Sneak Attack's too), modifiers once.
  for (const r of [R24, R14]) assert.match(r.play.critical, /twice/);
});

test('a name’s spell or item by ruleset: homebrew first, then the ruleset’s SRD, then anything', () => {
  const list = [
    { name: 'Fireball', book: 'srd-2014', id: 'a' },
    { name: 'Fireball', book: 'srd-2024', id: 'b' },
    { name: 'Fireball', book: 'deepm', id: 'c' },
  ];
  assert.equal(findByRuleset(list, 'fireball', R24)!.id, 'b');
  assert.equal(findByRuleset(list, 'Fireball', R14)!.id, 'a');
  assert.equal(findByRuleset([...list, { name: 'Fireball', source: 'homebrew', id: 'h' }], 'Fireball', R24)!.id, 'h');
  assert.equal(findByRuleset([{ ...list[0]!, hidden: true }, list[2]!], 'Fireball', R14)!.id, 'c');
  assert.equal(defaultBook(R24, ['deepm', 'srd-2024']), 'srd-2024');
  assert.equal(defaultBook(R14, ['srd-2024']), null, 'its SRD isn’t in this list: every book');
  assert.equal(defaultBook(null, ['srd-2024']), null);
});
