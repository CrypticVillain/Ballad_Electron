import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Feature } from '@/lib/model';
import { longRest } from '@/lib/tabletop';
import { RULESETS } from './index';
import { applyRefill, initiativeRefills, onInitiative, refillChanges, refillText, undoRefill, undoRefillChanges } from './initiative';

const R24 = RULESETS['srd-5.2'];
const R14 = RULESETS['srd-5.1'];
const f = (name: string, uses?: Feature['uses']): Feature => ({ id: name, name, source: 'Class', text: '', uses: uses ?? null });
const used = (traits: Feature[], name: string) => traits.find((t) => t.name === name)?.uses?.used;

test('2024 Persistent Rage: all Rage back, once per long rest; done by itself only when none is left (else it would be wasted)', () => {
  const traits = [f('Rage', { max: 5, used: 5, reset: 'long', recover: 1 }), f('Persistent Rage')];
  const [r] = initiativeRefills(R24, { traits });
  assert.deepEqual({ ...r, spends: undefined }, { feature: 'Persistent Rage', resource: 'Rage', traitId: 'Rage', used: [5, 0], max: 5, spends: undefined, free: true });
  assert.equal(refillText(r!), 'Persistent Rage: Rage 0 → 5 of 5');
  const after = applyRefill(traits, r!);
  assert.equal(used(after, 'Rage'), 0);
  assert.deepEqual(after.find((t) => t.name === 'Persistent Rage')!.uses, { max: 1, used: 1, reset: 'long' }, 'spent: once per long rest');
  assert.deepEqual(initiativeRefills(R24, { traits: after }), [], 'not again before a long rest');
  // Some Rage left: offered, not done.
  const some = initiativeRefills(R24, { traits: [f('Rage', { max: 5, used: 2, reset: 'long' }), f('Persistent Rage')] });
  assert.equal(some[0]!.free, false);
  assert.equal(onInitiative(R24, { traits: [f('Rage', { max: 5, used: 2, reset: 'long' }), f('Persistent Rage')] }, true).traits, undefined);
  // A long rest gives its use back.
  const rested = longRest({ hp: { max: 1, current: 1, temp: 0 }, slots: [], traits: after }).traits!;
  assert.equal(rested.find((t) => t.name === 'Persistent Rage')!.uses!.used, 0);
  // Undone: Rage and the use as they were (the use unset, as an older sheet has it).
  const undone = undoRefill(after, r!);
  assert.equal(used(undone, 'Rage'), 5);
  assert.equal(undone.find((t) => t.name === 'Persistent Rage')!.uses, null);
  // 2014's Persistent Rage only keeps Rage going.
  assert.deepEqual(initiativeRefills(R14, { traits }), []);
});

test('Superior Inspiration: 2024 back up to two; 2014 one if none are left', () => {
  const none = [f('Bardic Inspiration', { max: 4, used: 4, reset: 'short' }), f('Superior Inspiration')];
  const one = [f('Bardic Inspiration', { max: 4, used: 3, reset: 'short' }), f('Superior Inspiration')];
  assert.deepEqual(initiativeRefills(R24, { traits: none })[0]!.used, [4, 2]);
  assert.deepEqual(initiativeRefills(R24, { traits: one })[0]!.used, [3, 2]);
  assert.deepEqual(initiativeRefills(R24, { traits: [f('Bardic Inspiration', { max: 4, used: 2, reset: 'short' }), f('Superior Inspiration')] }), [], 'two left already');
  const old = [f('Bardic Inspiration (d12)', { max: 4, used: 4, reset: 'short' }), f('Superior Inspiration')];
  assert.deepEqual(initiativeRefills(R14, { traits: old })[0]!.used, [4, 3]);
  assert.deepEqual(initiativeRefills(R14, { traits: one }), [], '2014: only when none are left');
  // A bard with one use (Charisma 10): back up to that one.
  assert.deepEqual(initiativeRefills(R24, { traits: [f('Bardic Inspiration', { max: 1, used: 1, reset: 'long' }), f('Superior Inspiration')] })[0]!.used, [1, 0]);
});

test('2024 Perfect Focus: Focus Points back up to 4; 2014 Perfect Self: 4 ki points if none are left', () => {
  const focus = (u: number) => [f("Monk's Focus", { max: 15, used: u, reset: 'short' }), f('Perfect Focus')];
  assert.deepEqual(initiativeRefills(R24, { traits: focus(15) })[0]!.used, [15, 11]);
  assert.deepEqual(initiativeRefills(R24, { traits: focus(13) })[0]!.used, [13, 11], '2 left: up to 4');
  assert.deepEqual(initiativeRefills(R24, { traits: focus(11) }), [], '4 left already');
  const ki = (u: number) => [f('Ki', { max: 20, used: u, reset: 'short' }), f('Perfect Self')];
  assert.deepEqual(initiativeRefills(R14, { traits: ki(20) })[0]!.used, [20, 16]);
  assert.deepEqual(initiativeRefills(R14, { traits: ki(19) }), [], '2014: only when none are left');
});

test('2024 Archdruid (Evergreen Wild Shape): one Wild Shape back if none are left; 2014’s Wild Shape is unlimited', () => {
  const wild = (u: number) => [f('Wild Shape', { max: 4, used: u, reset: 'long', recover: 1 }), f('Archdruid')];
  assert.deepEqual(initiativeRefills(R24, { traits: wild(4) })[0]!.used, [4, 3]);
  assert.deepEqual(initiativeRefills(R24, { traits: wild(3) }), []);
  assert.deepEqual(initiativeRefills(R14, { traits: wild(4) }), []);
});

test('onInitiative: with automation on, the free refills are done on the sheet; off, each is offered and nothing changes', () => {
  const traits = [f('Bardic Inspiration', { max: 4, used: 4, reset: 'short' }), f('Superior Inspiration'), f('Rage', { max: 5, used: 1, reset: 'long' }), f('Persistent Rage')];
  const on = onInitiative(R24, { traits }, true);
  assert.deepEqual(on.refills.map((r) => [r.feature, r.applied]), [['Persistent Rage', false], ['Superior Inspiration', true]]);
  assert.equal(used(on.traits!, 'Bardic Inspiration'), 2);
  assert.equal(used(on.traits!, 'Rage'), 1, 'Persistent Rage only offered');
  const off = onInitiative(R24, { traits }, false);
  assert.ok(off.refills.every((r) => !r.applied));
  assert.equal(off.traits, undefined);
  // Nothing to give back, or an old sheet with no features: nothing.
  assert.deepEqual(onInitiative(R24, { traits: [] }, true), { refills: [] });
  assert.deepEqual(onInitiative(R14, {}, true), { refills: [] });
});

test('2024 Uncanny Metabolism: all Focus Points back and Martial Arts die + monk level healed, once per long rest; by itself only when no Focus is left', () => {
  const hp = { max: 20, current: 8, temp: 0 };
  const traits = [f('Monk’s Focus', { max: 3, used: 3, reset: 'short' }), { ...f('Uncanny Metabolism', { max: 1, used: 0, reset: 'long' }), roll: '1d6+3' }];
  const [r] = initiativeRefills(R24, { traits, hp, level: 3 });
  assert.equal(r!.feature, 'Uncanny Metabolism');
  assert.deepEqual([r!.used, r!.free, r!.heal], [[3, 0], true, { dice: '1d6+3' }]);
  assert.equal(refillText(r!), 'Uncanny Metabolism: Focus Points 0 → 3 of 3 · heals 1d6+3');
  // Rolled automatically (a 4 on the d6): 7 hit points back, the use spent.
  const done = onInitiative(R24, { traits, hp, level: 3 }, true, () => 0.6);
  assert.equal(done.refills[0]!.applied, true);
  assert.deepEqual(done.changes!.hp, { max: 20, current: 15, temp: 0 });
  assert.equal(used(done.changes!.traits!, 'Monk’s Focus'), 0);
  assert.equal(used(done.changes!.traits!, 'Uncanny Metabolism'), 1);
  assert.equal(refillText(done.refills[0]!), 'Uncanny Metabolism: Focus Points 0 → 3 of 3 · healed 7 (1d6+3: 7)');
  assert.deepEqual(initiativeRefills(R24, { traits: done.changes!.traits, hp: done.changes!.hp, level: 3 }), [], 'not again before a long rest');
  // Undone: Focus and the use as they were, the healing taken off.
  const undone = undoRefillChanges({ traits: done.changes!.traits, hp: done.changes!.hp }, done.refills[0]!);
  assert.equal(used(undone.changes.traits!, 'Monk’s Focus'), 3);
  assert.equal(used(undone.changes.traits!, 'Uncanny Metabolism'), 0);
  assert.equal(undone.changes.hp!.current, 8);
  assert.equal(undone.refill.applied, false);
  // Automation off, or some Focus left: offered, nothing done; a click does it (the healing rolled then).
  assert.equal(onInitiative(R24, { traits, hp, level: 3 }, false).changes, undefined);
  const some = [f('Monk’s Focus', { max: 3, used: 1, reset: 'short' }), traits[1]!];
  const offered = onInitiative(R24, { traits: some, hp, level: 3 }, true);
  assert.equal(offered.changes, undefined);
  assert.equal(offered.refills[0]!.free, false);
  const clicked = refillChanges({ traits: some, hp }, offered.refills[0]!, () => 0);
  assert.equal(clicked.changes.hp!.current, 12, 'a 1 on the d6, + 3');
  // Full Focus and hit points: nothing to offer. Healing never goes past the most.
  assert.deepEqual(initiativeRefills(R24, { traits: [f('Monk’s Focus', { max: 3, used: 0, reset: 'short' }), traits[1]!], hp: { ...hp, current: 20 } }), []);
  assert.equal(refillChanges({ traits, hp: { ...hp, current: 19 } }, r!, () => 0.99).changes.hp!.current, 20);
  // Not a 2014 feature.
  assert.deepEqual(initiativeRefills(R14, { traits, hp }), []);
});
