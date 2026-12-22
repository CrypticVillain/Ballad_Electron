import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Feature } from '@/lib/model';
import { longRest } from '@/lib/tabletop';
import { RULESETS } from './index';
import { applyRefill, initiativeRefills, onInitiative, refillText, undoRefill } from './initiative';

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
