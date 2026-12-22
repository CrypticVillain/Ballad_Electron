import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULESETS } from './index';
import { adjustRoll, effectiveSpeed } from './conditions';
import { activeEffects, adjustByEffects, anchorEffects, begin, effectBadges, endPoint, endWords, hasEnded, passed, speedChange, withEffect, type ActiveEffect, type EffectContext, type EndKind, type Order } from './effects';

/**
 * A fight of four, in initiative order A (20), B (15), C (10), D (5), and
 * stepping through it as play/table/logic's stepTurn does.
 */
const fight = (turn = 0, round = 1): Order => ({ round, turn, entries: [{ tokenId: 'C', initiative: 10 }, { tokenId: 'A', initiative: 20 }, { tokenId: 'D', initiative: 5 }, { tokenId: 'B', initiative: 15 }] });
const next = (o: Order): Order => (o.turn + 1 >= o.entries.length ? { ...o, turn: 0, round: o.round + 1 } : { ...o, turn: o.turn + 1 });
const back = (o: Order): Order => (o.turn - 1 < 0 ? { ...o, turn: o.entries.length - 1, round: o.round - 1 } : { ...o, turn: o.turn - 1 });
const without = (o: Order, id: string): Order => {
  // As play/table/logic's withoutTokens: the turn stays on whoever's it was (the next one, if theirs went).
  const ids = ['A', 'B', 'C', 'D'];
  const current = ids[o.turn]!;
  const entries = o.entries.filter((e) => e.tokenId !== id);
  const left = ids.filter((x) => x !== id);
  const turn = current === id ? Math.min(o.turn, left.length - 1) : left.indexOf(current);
  return { ...o, entries, turn };
};
const ctx = (order: Order | null, concentrating: Record<string, string> = {}): EffectContext => ({ order, concentrating: (id) => concentrating[id] ?? null });
const effect = (end: EndKind, more: Partial<ActiveEffect> = {}): Omit<ActiveEffect, 'at'> => ({ id: `fx-${end}`, name: end, mods: [], end, sourceTokenId: 'A', ...more });

/** Steps a fight (from `order`) until the effect ends, saying who's up then and whether it's their turn's start: "B r2". */
function endsAt(e: ActiveEffect, order: Order, limit = 20): string {
  let o = order;
  for (let i = 0; i < limit; i++) {
    if (hasEnded(e, ctx(o))) return `${['A', 'B', 'C', 'D'][o.turn]} r${o.round}`;
    o = next(o);
  }
  return 'never';
}

test('each turn ending, begun on the causer’s (A’s) turn, comes at its turn', () => {
  const now = fight(0); // A's turn, round 1; the effect is on C
  assert.equal(endsAt(begin(effect('sourceTurnStart'), 'C', ctx(now)), now), 'A r2', 'Sap and Slow: gone as A’s next turn starts');
  // The end of A's next turn: still there through A's turn in round 2, gone once B is up.
  assert.equal(endsAt(begin(effect('sourceTurnEnd'), 'C', ctx(now)), now), 'B r2', 'Vex: through the end of A’s next turn');
  assert.equal(endsAt(begin(effect('targetTurnStart'), 'C', ctx(now)), now), 'C r1', 'the start of C’s next turn: this round');
  assert.equal(endsAt(begin(effect('targetTurnEnd'), 'C', ctx(now)), now), 'D r1', 'the end of C’s next turn: once D is up');
  // Begun on the target's own turn: its next turn is next round's.
  const onC = fight(2);
  assert.equal(endsAt(begin(effect('targetTurnStart'), 'C', ctx(onC)), onC), 'C r2');
  assert.equal(endsAt(begin(effect('targetTurnEnd'), 'C', ctx(onC)), onC), 'D r2');
  // Caused by B on D's turn (B's has gone this round): B's next turn is round 2's; on A's turn, B's is still to come.
  const onD = fight(3);
  assert.equal(endsAt(begin(effect('sourceTurnStart', { sourceTokenId: 'B' }), 'D', ctx(onD)), onD), 'B r2');
  const onA = fight(0, 3);
  assert.equal(endsAt(begin(effect('sourceTurnStart', { sourceTokenId: 'B' }), 'D', ctx(onA)), onA), 'B r3', 'B’s turn still to come this round');
});

test('rounds: at the start of the causer’s turn that many rounds on; without a causer in the fight, the round’s start', () => {
  const now = fight(0);
  assert.equal(endsAt(begin(effect('rounds', { rounds: 1 }), 'C', ctx(now)), now), 'A r2');
  assert.equal(endsAt(begin(effect('rounds', { rounds: 3 }), 'C', ctx(now)), now), 'A r4');
  const onC = fight(2);
  assert.equal(endsAt(begin(effect('rounds', { rounds: 2, sourceTokenId: 'D' }), 'C', ctx(onC)), onC), 'D r2', 'D’s turn still to come: this round counts');
  assert.equal(endsAt(begin(effect('rounds', { rounds: 2, sourceTokenId: 'X' }), 'C', ctx(onC)), onC), 'A r3', 'no causer in the fight: the start of round 3');
});

test('until removed, when used and concentration never end at a turn', () => {
  const now = fight(1);
  for (const end of ['removed', 'used'] as const) assert.equal(endsAt(begin(effect(end), 'C', ctx(now)), now, 40), 'never', end);
  const conc = begin(effect('concentration'), 'C', ctx(now, { A: 'Bless' }));
  assert.equal(conc.spell, 'Bless');
  assert.equal(hasEnded(conc, ctx(next(now), { A: 'Bless' })), false, 'a turn changes nothing');
  assert.equal(hasEnded(conc, ctx(now, {})), true, 'A stopped concentrating');
  assert.equal(hasEnded(conc, ctx(now, { A: 'Haste' })), true, 'A is on another spell now');
});

test('a skipped combatant, stepping back, and one taken out of the fight', () => {
  const now = fight(0);
  const sap = begin(effect('sourceTurnStart'), 'C', ctx(now));
  // The GM jumps straight from C's turn to A's in round 2 (two steps at once): it ended all the same.
  assert.equal(hasEnded(sap, ctx({ ...now, round: 2, turn: 0 })), true);
  assert.equal(hasEnded(sap, ctx({ ...now, round: 2, turn: 3 })), true, 'and stays ended past it');
  // Stepped back into round 1: it counts again (nothing was written at the turn).
  assert.equal(hasEnded(sap, ctx(back(fight(0, 2)))), false);
  // Its causer (A) leaves the fight: their next turn won't come, so it's over.
  assert.equal(hasEnded(sap, ctx(without(fight(1), 'A'))), true);
  // Someone else leaves: no change.
  assert.equal(hasEnded(sap, ctx(without(fight(1), 'D'))), false);
  // The bearer's own ending, and the bearer (C) taken out on its turn: the turn moves to D; it ended.
  const mark = begin(effect('targetTurnEnd'), 'C', ctx(now));
  assert.equal(hasEnded(mark, ctx(without(fight(2), 'C'))), true);
  // The fight ends: an effect that ends at a turn has ended; one until removed hasn't.
  assert.equal(hasEnded(sap, ctx(null)), true);
  assert.equal(hasEnded(begin(effect('removed'), 'C', ctx(now)), ctx(null)), false);
  // A combatant joining with a higher initiative shifts everyone down a place: still the same turn.
  const joined: Order = { ...fight(1), turn: 2, entries: [...fight(1).entries, { tokenId: 'E', initiative: 30 }] };
  assert.equal(hasEnded(sap, ctx(joined)), false);
});

test('begun outside a fight: no point to end at, so it waits to be ended by hand; marked due, it no longer counts', () => {
  const sap = begin(effect('sourceTurnStart'), 'C', ctx(null));
  assert.equal(sap.at, null);
  assert.equal(hasEnded(sap, ctx(fight(0, 5))), false);
  assert.match(endWords(sap, () => 'Garrick'), /outside a fight: end it by hand/);
  assert.equal(hasEnded({ ...sap, due: true }, ctx(null)), true);
  assert.equal(endPoint('sourceTurnStart', fight(0), { source: 'nobody', target: 'C' }), null, 'a causer not in the fight');
  assert.equal(passed({ round: 2, tokenId: 'B', phase: 'start' }, fight(1, 2)), true);
  assert.equal(passed({ round: 2, tokenId: 'B', phase: 'end' }, fight(1, 2)), false);
});

test('rolls: own edges and bonuses, attacks against them by their causer or by others, one-time ones used up', () => {
  const sap: ActiveEffect = { id: 's', name: 'Sap', mods: [{ kind: 'roll', test: 'attack', edge: 'disadvantage' }], end: 'sourceTurnStart', once: true, sourceTokenId: 'A' };
  const vex: ActiveEffect = { id: 'v', name: 'Vex', mods: [{ kind: 'roll', test: 'attack', edge: 'advantage', against: 'source' }], end: 'sourceTurnEnd', once: true, sourceTokenId: 'A' };
  const sunder: ActiveEffect = { id: 'u', name: 'Sundering Blow', mods: [{ kind: 'roll', test: 'attack', bonus: 5, against: 'others' }], end: 'sourceTurnStart', once: true, sourceTokenId: 'A' };
  const bless: ActiveEffect = { id: 'b', name: 'Bless', mods: [{ kind: 'roll', test: 'save', bonus: 2 }], end: 'concentration', sourceTokenId: 'A' };
  assert.deepEqual(adjustByEffects('attack', undefined, [sap]), { edges: ['disadvantage'], bonus: 0, notes: ['Sap: Disadvantage'], used: ['s'] });
  assert.deepEqual(adjustByEffects('save', 'dex', [sap]).used, [], 'Sap is on attack rolls only');
  assert.deepEqual(adjustByEffects('attack', undefined, [], [vex], 'A').edges, ['advantage'], 'Vex: its causer’s attack');
  assert.deepEqual(adjustByEffects('attack', undefined, [], [vex], 'B').edges, [], 'not anyone else’s');
  assert.equal(adjustByEffects('attack', undefined, [], [sunder], 'B').bonus, 5, 'Sundering Blow: another creature’s');
  assert.equal(adjustByEffects('attack', undefined, [], [sunder], 'A').bonus, 0, 'not the barbarian’s own');
  assert.deepEqual(adjustByEffects('save', 'wis', [bless]), { edges: [], bonus: 2, notes: ['Bless: +2'], used: [] });
  assert.equal(adjustByEffects('initiative', undefined, [{ ...bless, mods: [{ kind: 'roll', test: 'check', edge: 'advantage' }] }]).edges[0], 'advantage', 'initiative is a check');
  // Through adjustRoll, beside conditions: Poisoned and Sap are both Disadvantage; the table only reminding, nothing's applied.
  const R24 = RULESETS['srd-5.2'];
  const adj = adjustRoll(R24, { conditions: ['Poisoned'], effects: [sap] }, 'attack');
  assert.deepEqual(adj.edges, ['disadvantage', 'disadvantage']);
  assert.deepEqual(adj.used, ['s']);
  const said = adjustRoll(R24, { conditions: [], effects: [sap], remind: true }, 'attack');
  assert.deepEqual(said.edges, []);
  assert.deepEqual(said.used, []);
  assert.deepEqual(said.notes, ['Sap: Disadvantage (not applied)']);
  assert.equal(adjustRoll(R24, { against: [sunder], attacker: 'B' }, 'attack').bonus, 5);
});

test('speed: Slow twice is still 10 feet; Slow and Hamstring Blow add up; never below 0', () => {
  const slow = (id: string): ActiveEffect => ({ id, name: 'Slow', mods: [{ kind: 'speed', feet: -10 }], end: 'sourceTurnStart', replaces: true });
  const hamstring: ActiveEffect = { id: 'h', name: 'Hamstring Blow', mods: [{ kind: 'speed', feet: -15 }], end: 'sourceTurnStart', replaces: true };
  assert.equal(speedChange([slow('1'), slow('2')]), -10);
  assert.equal(speedChange([slow('1'), hamstring]), -25);
  assert.deepEqual(withEffect([slow('1')], slow('2')).map((e) => e.id), ['2'], 'put on again, it takes the old one’s place');
  assert.equal(withEffect([slow('1')], hamstring).length, 2);
  const R24 = RULESETS['srd-5.2'];
  assert.equal(effectiveSpeed(R24, { effects: [slow('1'), hamstring] }, 30), 5);
  assert.equal(effectiveSpeed(R24, { effects: [slow('1'), hamstring] }, 20), 0);
  assert.equal(effectiveSpeed(R24, { effects: [slow('1')], remind: true }, 30), 30, 'only said, not applied');
  assert.equal(effectiveSpeed(R24, { conditions: ['Grappled'], effects: [slow('1')] }, 30), 0);
  // Only those still counting are passed in: an ended Slow takes nothing off.
  const ended = begin({ ...slow('3'), sourceTokenId: 'A' }, 'C', ctx(fight(0)));
  assert.deepEqual(activeEffects([ended], ctx(fight(0, 2))), []);
});

test('turnEnd (Savage Attacker’s once a turn): ends with the turn it began in, whoever’s it is', () => {
  const onB = fight(1); // B's turn, round 1
  assert.equal(endsAt(begin(effect('turnEnd', { sourceTokenId: 'C' }), 'C', ctx(onB)), onB), 'C r1', 'used on B’s turn (an opportunity attack): back once C is up');
  const onA = fight(0);
  assert.equal(endsAt(begin(effect('turnEnd', { sourceTokenId: 'A' }), 'A', ctx(onA)), onA), 'B r1', 'used on their own turn: back on the next one');
  assert.equal(begin(effect('turnEnd'), 'A', ctx(null)).at, null, 'outside a fight: no turn to end with');
  assert.match(endWords(begin(effect('turnEnd'), 'A', ctx(onA)), () => 'A'), /at the end of this turn/);
});

test('anchorEffects: an effect begun outside a fight gets its turn once the fight starts (or its bearer joins)', () => {
  const before = [begin(effect('sourceTurnStart', { id: 'sap' }), 'C', ctx(null)), begin(effect('removed', { id: 'bless' }), 'C', ctx(null))];
  assert.equal(before[0]!.at, null, 'outside a fight: none worked out');
  const start = fight(0); // A goes first
  const anchored = anchorEffects(before, 'C', start, true);
  assert.deepEqual(anchored[0]!.at, { round: 1, tokenId: 'A', phase: 'start' }, 'A’s first turn starts it ending (the fight hasn’t had a turn yet)');
  assert.equal(anchored[1], before[1], 'one that doesn’t end on a turn: as it was');
  assert.equal(hasEnded(anchored[0]!, ctx(start)), true, 'A is up: its start of turn has come');
  // The bearer's own turn: the end of C's next turn, from B's turn mid-fight.
  const own = [begin(effect('targetTurnEnd', { id: 'mark' }), 'C', ctx(null))];
  assert.deepEqual(anchorEffects(own, 'C', fight(1), false)[0]!.at, { round: 1, tokenId: 'C', phase: 'end' });
  // Whose turn it waits for isn't in the fight: left for someone to end.
  const away = [begin(effect('sourceTurnStart', { id: 'x', sourceTokenId: 'Z' }), 'C', ctx(null))];
  assert.equal(anchorEffects(away, 'C', start, true), away, 'unchanged: the same list');
  // Already anchored (begun in the fight): left alone.
  const inFight = [begin(effect('sourceTurnStart'), 'C', ctx(start))];
  assert.equal(anchorEffects(inFight, 'C', fight(2), false), inFight);
});

test('effectBadges: what a token’s marker lists, with each ending; hidden ones only for the GM', () => {
  const now = fight(0);
  const list: ActiveEffect[] = [begin(effect('sourceTurnStart', { id: 'sap', name: 'Sap' }), 'C', ctx(now)), begin(effect('removed', { id: 'curse', name: 'Curse', hidden: true }), 'C', ctx(now))];
  const name = (id: string | null | undefined) => (id === 'A' ? 'Aldric' : '');
  assert.deepEqual(
    effectBadges(list, ctx(now), true, name).map((b) => [b.name, b.ends]),
    [
      ['Sap', 'Ends at the start of Aldric’s next turn.'],
      ['Curse (hidden)', 'Ends when removed.'],
    ],
  );
  assert.deepEqual(effectBadges(list, ctx(now), false, name).map((b) => b.name), ['Sap'], 'a player: none the GM hid');
  assert.deepEqual(effectBadges(list, ctx(next(next(next(next(now))))), false, name), [], 'ended: no longer shown');
});
