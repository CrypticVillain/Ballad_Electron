import '@/lib/test-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ItemInfo, PlayerCharacter } from '@/lib/model';
import { RULESETS } from '@/lib/rulesets';
import { adjustRoll, effectiveSpeed } from '@/lib/rulesets/conditions';
import type { ActiveEffect } from '@/lib/rulesets/effects';
import type { AttackContext } from '@/lib/rulesets/fighting';
import { onInitiative } from '@/lib/rulesets/initiative';
import { longRestBy, shortRestBy } from '@/lib/rulesets/rest';
import { attackCard, checkCard, forPc } from '../sheet/cards';
import { sheetAttack } from '../sheet/tableRules';
import { endsByItself, SAVAGE_USED } from './effects';
import { allAutomations, automates, AUTOMATIONS, DEFAULT_TABLE_RULES, type Automation, type TableRules } from './rules';
import { initiativeDie, passTurn, surpriseAnnouncement } from './surprise';
import type { TurnOrder } from './model';

/**
 * Table Settings → Automation: each toggle switches its own automation only
 * (on: done by itself; off: said and offered, done by hand), and the master
 * switch (Apply Rules Automatically) off turns them all off.
 */

const R24 = RULESETS['srd-5.2'];
const plain = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
/** The table's settings with only `key` off (or, `master` false, everything off). */
const without = (key: Automation | null, master = true): TableRules => ({ ...DEFAULT_TABLE_RULES, applyRules: master, ...(key ? { [key]: false } : {}) });
const faces = (...list: [number, number][]) => {
  let i = 0;
  return () => {
    const [face, sides] = list[Math.min(i++, list.length - 1)]!;
    return (face - 0.5) / sides;
  };
};

test('automates: the master switch and the kind’s own toggle, both on; each toggle only its own', () => {
  for (const { key } of AUTOMATIONS) {
    assert.equal(automates(DEFAULT_TABLE_RULES, key), true, `${key} on by default`);
    assert.equal(automates(without(key), key), false, `${key} off`);
    assert.equal(automates(without(null, false), key), false, `${key}: master off turns it off`);
    for (const { key: other } of AUTOMATIONS) if (other !== key) assert.equal(automates(without(key), other), true, `${key} off leaves ${other} on`);
  }
  assert.deepEqual(Object.values(allAutomations(false)), AUTOMATIONS.map(() => false));
  // A campaign from before the toggles: its stored settings had only the master switch; each kind is on under it.
  const old = { ...DEFAULT_TABLE_RULES, ...({ applyRules: true } as Partial<TableRules>) };
  assert.ok(AUTOMATIONS.every((a) => automates(old, a.key)));
});

test('Conditions And Exhaustion Change Rolls: on, Poisoned’s Disadvantage and exhaustion’s penalty count; off, the card names them, not applied', () => {
  const who = { conditions: ['Poisoned', 'Exhaustion'], exhaustion: 2 };
  const on = adjustRoll(R24, who, 'check');
  assert.deepEqual(on.edges, ['disadvantage']);
  assert.equal(on.penalty, 4);
  const off = adjustRoll(R24, { ...who, conditionsSaid: true }, 'check');
  assert.deepEqual(off.edges, []);
  assert.equal(off.penalty, 0);
  assert.deepEqual(off.notes, ['Poisoned: Disadvantage (not applied)', 'Exhaustion 2: −4 (not applied)']);
  // A Stunned creature's Dexterity save: failed outright, or only said.
  assert.equal(adjustRoll(R24, { conditions: ['Stunned'] }, 'save', 'dex').autoFail, true);
  const said = adjustRoll(R24, { conditions: ['Stunned'], conditionsSaid: true }, 'save', 'dex');
  assert.equal(said.autoFail, false);
  assert.ok(said.notes.some((n) => /Fails Automatically \(not applied\)/.test(n)));
  // Speed: Grappled's 0, or left to the table.
  assert.equal(effectiveSpeed(R24, { conditions: ['Grappled'] }, 30), 0);
  assert.equal(effectiveSpeed(R24, { conditions: ['Grappled'], conditionsSaid: true }, 30), 30);
  // A character's own roll from a sheet (no table's say): applied.
  const pc = { name: 'Kael', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, conditions: ['Poisoned'] } as unknown as PlayerCharacter;
  assert.match(checkCard('Kael', 'str', 10, forPc(pc, plain), faces([10, 20])).card.rolls[0]!.label, /Disadvantage/);
  const offCard = checkCard('Kael', 'str', 10, { ...plain, affected: { rules: R24, who: { ...pc, conditionsSaid: true } } }, faces([10, 20])).card;
  assert.doesNotMatch(offCard.rolls[0]!.label, /Disadvantage/);
  assert.deepEqual(offCard.facts, [{ label: 'Conditions', value: 'Poisoned: Disadvantage (not applied)' }]);
});

test('Effects Change Rolls And Speed: on, Sap’s Disadvantage counts and is used up; off, it’s said and kept', () => {
  const sap: ActiveEffect = { id: 'sap', name: 'Sap', text: '', mods: [{ kind: 'roll', test: 'attack', edge: 'disadvantage' }], end: 'sourceTurnStart', once: true, sourceTokenId: 'a' } as unknown as ActiveEffect;
  const on = adjustRoll(R24, { effects: [sap], conditionsSaid: true }, 'attack');
  assert.deepEqual(on.edges, ['disadvantage'], 'effects apply even with conditions only said');
  assert.deepEqual(on.used, ['sap']);
  const off = adjustRoll(R24, { effects: [sap], remind: true }, 'attack');
  assert.deepEqual(off.edges, []);
  assert.deepEqual(off.used, [], 'nothing used up: it didn’t change the roll');
  assert.ok(off.notes.every((n) => n.endsWith('(not applied)')));
});

test('Timed Effects End On Their Turn, and Limit Once-Per-Turn Features: which ended effects go by themselves', () => {
  const timed = { name: 'Vex' } as ActiveEffect;
  const savage = { name: SAVAGE_USED } as ActiveEffect;
  const all = endsByItself(DEFAULT_TABLE_RULES)!;
  assert.ok(all(timed) && all(savage));
  const onlySavage = endsByItself(without('autoEffectsEnd'))!;
  assert.equal(onlySavage(timed), false, 'off: a timed effect stays, with End');
  assert.equal(onlySavage(savage), true, 'Savage Attacker’s mark still clears for its once-a-turn limit');
  assert.equal(endsByItself({ ...without('autoEffectsEnd'), autoOncePerTurn: false }), null);
  assert.equal(endsByItself(without(null, false)), null, 'master off: nothing ends by itself');
});

test('Features Add To Rolls and Great Weapon Fighting Applied As Rolled: each on its own', () => {
  const pc = { abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 }, traits: [{ id: 'gwf', name: 'Great Weapon Fighting', source: 'Feat', text: '' }, { id: 'r', name: 'Rage', source: 'Class', text: '' }], inventory: [], raging: true, className: 'Barbarian', classId: 'barbarian', level: 9 } as unknown as AttackContext['pc'];
  const info = { name: 'Greatsword', category: 'Weapon', type: 'Martial Melee Weapon', stats: '2d6 slashing; Heavy, Two-Handed; Graze', text: '' } as unknown as ItemInfo;
  const ctx = (t: TableRules) => ({ rules: R24, pc, info, item: () => undefined, auto: automates(t, 'autoFeatures'), autoGwf: automates(t, 'autoGreatWeapon') });
  const send = (t: TableRules) => {
    const s = sheetAttack({ name: 'Greatsword', bonus: 6, damage: '2d6+3 slashing' }, ctx(t), faces([1, 6]));
    return { damage: s.attack.damage, card: s.decorate(attackCard('Brakka', s.attack, plain, faces([15, 20], [1, 6], [5, 6]))).card };
  };
  const noFeatures = send(without('autoFeatures'));
  assert.equal(noFeatures.damage, '2d6+3 slashing', 'Rage not added');
  assert.match(noFeatures.card.facts![0]!.value, /not added/);
  assert.equal(noFeatures.card.fighting!.gwfDone, true, 'Great Weapon Fighting still done');
  const noGwf = send(without('autoGreatWeapon'));
  assert.equal(noGwf.damage, '2d6+6 slashing', 'Rage still added');
  assert.notEqual(noGwf.card.fighting!.gwfDone, true, 'Great Weapon Fighting offered as a button');
});

test('Refills When Initiative Is Rolled, Rests Apply Feature Effects: done, or left to the button and the sheet', () => {
  const f = (name: string, uses?: object) => ({ id: name, name, source: 'Class', text: '', ...(uses ? { uses } : {}) });
  const traits = [f('Bardic Inspiration', { max: 4, used: 4, reset: 'short' }), f('Superior Inspiration')];
  assert.ok(onInitiative(R24, { traits }, automates(DEFAULT_TABLE_RULES, 'autoInitiativeRefills')).traits);
  assert.equal(onInitiative(R24, { traits }, automates(without('autoInitiativeRefills'), 'autoInitiativeRefills')).traits, undefined);
  assert.ok(onInitiative(R24, { traits }, automates(without('autoRests'), 'autoInitiativeRefills')).traits, 'another toggle off: still done');
  const pc = { name: 'Brakka', level: 5, abilities: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 10 }, className: 'Barbarian', hp: { max: 50, current: 40, temp: 0 }, slots: Array.from({ length: 9 }, () => [0, 0]), traits: [{ id: 'r', name: 'Rage', source: 'Class', text: '' }], conditions: [], raging: true, hitDie: 12 } as unknown as PlayerCharacter;
  assert.equal(shortRestBy(R24, pc, automates(DEFAULT_TABLE_RULES, 'autoRests')).raging, false);
  assert.equal('raging' in shortRestBy(R24, pc, automates(without('autoRests'), 'autoRests')), false);
  assert.equal('raging' in longRestBy(R24, pc, automates(without('autoRests'), 'autoRests'))!, false);
});

test('Surprise At Start Of Combat: Disadvantage and the mark cleared, or rolled again and cleared by hand', () => {
  const order: TurnOrder = { round: 1, turn: 0, entries: [{ tokenId: 'a', initiative: 18, surprised: true }, { tokenId: 'b', initiative: 12 }] };
  assert.equal(initiativeDie(R24, true, automates(DEFAULT_TABLE_RULES, 'autoSurprise')), '2d20kl1');
  assert.equal(initiativeDie(R24, true, automates(without('autoSurprise'), 'autoSurprise')), 'd20');
  assert.equal(passTurn(order, automates(DEFAULT_TABLE_RULES, 'autoSurprise')).entries[0]!.surprised, undefined);
  assert.equal(passTurn(order, automates(without('autoSurprise'), 'autoSurprise')).entries[0]!.surprised, true);
  assert.match(surpriseAnnouncement(R24, ['Ghoul'], automates(without('autoSurprise'), 'autoSurprise')), /roll again by hand/);
  assert.equal(initiativeDie(R24, true, automates(without('autoConditions'), 'autoSurprise')), '2d20kl1', 'another toggle off: still rolled');
});
