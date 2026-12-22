import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULESETS } from '@/lib/rulesets';
import { activeToken } from './logic';
import type { TurnOrder } from './model';
import { endSurprise, initiativeDie, passTurn, surpriseAnnouncement } from './surprise';

const R24 = RULESETS['srd-5.2'];
const R14 = RULESETS['srd-5.1'];

test('a surprised combatant’s Initiative: 2024 with Disadvantage (when the table applies the rules); 2014 as ever', () => {
  assert.equal(initiativeDie(R24, true, true), '2d20kl1');
  assert.equal(initiativeDie(R24, true, false), 'd20', 'automation off: the GM rolls again by hand');
  assert.equal(initiativeDie(R24, false, true), 'd20');
  assert.equal(initiativeDie(R14, true, true), 'd20', '2014: they lose their first turn instead');
});

test('the table is told who’s surprised, and what it means under its rules', () => {
  assert.equal(surpriseAnnouncement(R24, ['Brine Ghoul 1'], true), 'Surprised: Brine Ghoul 1 (Initiative with Disadvantage, rolled).');
  assert.equal(surpriseAnnouncement(R24, ['Brine Ghoul 1'], false), 'Surprised: Brine Ghoul 1 (Initiative with Disadvantage: roll again by hand).');
  assert.equal(surpriseAnnouncement(R14, ['Kael', 'Brin'], true), 'Surprised: Kael, Brin (no move, action or reaction on their first turn).');
  assert.equal(surpriseAnnouncement(R14, [], true), '');
});

test('the mark lasts until their first turn ends: by itself with automation on; else it stays for the GM to clear', () => {
  const order: TurnOrder = { round: 1, turn: 0, entries: [{ tokenId: 'a', initiative: 18, surprised: true }, { tokenId: 'b', initiative: 12, surprised: true }, { tokenId: 'c', initiative: 5 }] };
  assert.equal(activeToken(order), 'a');
  const next = passTurn(order, true);
  assert.equal(activeToken(next), 'b');
  assert.deepEqual(next.entries.map((e) => Boolean(e.surprised)), [false, true, false], 'a’s first turn is over; b’s hasn’t started');
  assert.deepEqual(passTurn(next, true).entries.map((e) => Boolean(e.surprised)), [false, false, false]);
  const manual = passTurn(order, false);
  assert.equal(activeToken(manual), 'b');
  assert.deepEqual(manual.entries.map((e) => Boolean(e.surprised)), [true, true, false]);
  assert.equal(endSurprise(order, 'c'), order, 'not surprised: unchanged');
});
