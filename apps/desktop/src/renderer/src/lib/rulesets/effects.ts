import type { Ability } from '@/lib/model';
import type { D20Test, RollEdge } from './types';

/**
 * effects.ts — timed effects on a creature (pure; tests in effects.test.ts):
 * what one does (a condition, a change of Speed, an edge or a bonus on a
 * d20 test, its own or the ones made against it, or just words), who caused
 * it, and when it ends. Each effect carries its own ending, and only those
 * whose rule ends them on a turn end on one:
 *
 *   sourceTurnStart / sourceTurnEnd   the start or end of the next turn of whoever caused it (Sap, Slow; Vex)
 *   targetTurnStart / targetTurnEnd   the start or end of the next turn of whoever has it
 *   turnEnd       the end of this turn, whoever's it is (Savage Attacker's once a turn)
 *   rounds        so many rounds: at the start of its causer's turn that many rounds on (else the round's start)
 *   concentration while its causer concentrates on the spell they were concentrating on when it began
 *   used          when it's used (`once`: its next attack, save or check); nothing else ends it
 *   removed       never by itself: someone ends it
 *
 * `once` can go with any ending (Vex: Advantage on the next attack, before
 * the end of the attacker's next turn), and ends it the moment it's used.
 *
 * A turn-based ending is worked out, when the effect begins in a fight, as a
 * point in the turn order (`at`: a round, whose turn, its start or end).
 * Whether it has come is read from the turn order as it is now, so a turn
 * skipped, stepped back over, or a combatant taken out of the fight (their
 * turn won't come: it has, as far as their effects go) all come out right
 * without anything written at the turn. Play still tidies ended effects away
 * at a turn change (play/table/effects.ts), when the table applies rules
 * automatically; otherwise they show as due, for someone to end.
 */

/** When an effect ends (see above). */
export const END_KINDS = ['sourceTurnStart', 'sourceTurnEnd', 'targetTurnStart', 'targetTurnEnd', 'turnEnd', 'rounds', 'concentration', 'used', 'removed'] as const;
export type EndKind = (typeof END_KINDS)[number];

export const END_LABEL: Record<EndKind, string> = {
  sourceTurnStart: 'Start Of Its Causer’s Next Turn',
  sourceTurnEnd: 'End Of Its Causer’s Next Turn',
  targetTurnStart: 'Start Of Its Next Turn',
  targetTurnEnd: 'End Of Its Next Turn',
  turnEnd: 'End Of This Turn',
  rounds: 'After Some Rounds',
  concentration: 'While Its Causer Concentrates',
  used: 'When It’s Used',
  removed: 'Until Removed',
};

/** A d20 test an effect can touch. */
export type EffectTest = 'attack' | 'save' | 'check';

/**
 * What an effect does. `roll`'s `against`: it's on attack rolls made against
 * whoever has it ('source': only its causer's, Vex; 'others': anyone else's,
 * Sundering Blow; 'any'); unset, on their own rolls.
 */
export type EffectMod =
  | { kind: 'condition'; condition: string }
  | { kind: 'speed'; feet: number }
  | { kind: 'roll'; test: EffectTest; edge?: RollEdge; bonus?: number; ability?: Ability; against?: 'source' | 'others' | 'any' }
  | { kind: 'note'; text: string };

/** A point in a fight: the start or end of a combatant's turn in a round (no one's: the round's start). */
export type TurnPoint = { round: number; tokenId: string | null; phase: 'start' | 'end' };

export type ActiveEffect = {
  id: string;
  /** "Sap", "Hamstring Blow", "Bless". */
  name: string;
  /** What it does, in words (the card's, or the table's own). */
  text?: string;
  mods: EffectMod[];
  end: EndKind;
  /** `rounds`: how many. */
  rounds?: number;
  /** Ends when used: on their next attack roll, save or check (an `against` roll mod: the next attack made against them). */
  once?: boolean;
  /** Who caused it: their token, their name, and (who did it at the table) their account. */
  sourceTokenId?: string | null;
  sourceName?: string;
  by?: string;
  /** In a fight: the point its turn-based ending comes at. Unset: none worked out (begun outside a fight), so someone ends it. */
  at?: TurnPoint | null;
  /** `concentration`: the spell its causer was concentrating on. */
  spell?: string | null;
  /** The GM's alone: the players don't see it (or the token, if that's hidden). */
  hidden?: boolean;
  /** Its ending came (or the fight ended) and no one has ended it yet: it no longer counts. */
  due?: boolean;
  /** Put on again, it takes the place of the one there by its name (Slow, Hamstring Blow: they don't stack). */
  replaces?: boolean;
  createdAt?: string;
};

/** The turn order, as effects read it (play/table/model's TurnOrder). */
export type Order = { round: number; turn: number; entries: { tokenId: string; initiative: number | null }[] };

/** The order the fight goes in (play/table/logic's ordered, repeated here to keep this pure and free of Play). */
export function orderedIds(order: Order): string[] {
  return order.entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (b.e.initiative ?? -Infinity) - (a.e.initiative ?? -Infinity) || a.i - b.i)
    .map(({ e }) => e.tokenId);
}

const currentIndex = (order: Order) => Math.min(order.turn, order.entries.length - 1);

/** Whose turn an ending waits for: its causer's or its bearer's (`rounds`: its causer's, if they're in the fight). */
function whoseTurn(end: EndKind, source: string | null | undefined, target: string): string | null | undefined {
  if (end === 'sourceTurnStart' || end === 'sourceTurnEnd' || end === 'rounds') return source;
  if (end === 'targetTurnStart' || end === 'targetTurnEnd') return target;
  return undefined;
}

/** Whether an ending comes at a turn (or round): the kinds worked out as a point. */
export const turnBased = (end: EndKind) => end !== 'concentration' && end !== 'used' && end !== 'removed';

/**
 * Where in a fight an effect begun now ends: the next turn of whoever it
 * waits for (this round if theirs is still to come, else the next), or,
 * `rounds`, that many rounds on. Null: no fight, or they aren't in it.
 */
export function endPoint(end: EndKind, order: Order | null | undefined, ids: { source?: string | null; target: string }, rounds = 1): TurnPoint | null {
  if (!order?.entries.length || !turnBased(end)) return null;
  const ids_ = orderedIds(order);
  const cur = currentIndex(order);
  const who = whoseTurn(end, ids.source, ids.target);
  const at = who ? ids_.indexOf(who) : -1;
  if (end === 'rounds') {
    const n = Math.max(1, Math.round(rounds));
    if (at < 0) return { round: order.round + n, tokenId: null, phase: 'start' };
    return { round: order.round + n - (at > cur ? 1 : 0), tokenId: who!, phase: 'start' };
  }
  if (end === 'turnEnd') {
    const id = ids_[Math.max(0, cur)];
    return id ? { round: order.round, tokenId: id, phase: 'end' } : null;
  }
  if (at < 0) return null;
  return { round: at > cur ? order.round : order.round + 1, tokenId: who!, phase: end.endsWith('End') ? 'end' : 'start' };
}

/** Whether a fight has reached a point: no fight (it ended) has; a combatant taken out of it has had their turn. */
export function passed(point: TurnPoint, order: Order | null | undefined): boolean {
  if (!order?.entries.length) return true;
  const at = point.tokenId === null ? 0 : orderedIds(order).indexOf(point.tokenId);
  if (at < 0) return true;
  if (order.round !== point.round) return order.round > point.round;
  if (point.tokenId === null) return true;
  const cur = currentIndex(order);
  return point.phase === 'start' ? cur >= at : cur > at;
}

/** What the table knows that effects end by: the fight (or none), and what someone's concentrating on. */
export type EffectContext = { order: Order | null | undefined; concentrating: (tokenId: string) => string | null | undefined };

/** Whether an effect's ending has come (by the rules: someone may not have ended it yet). */
export function hasEnded(e: ActiveEffect, ctx: EffectContext): boolean {
  if (e.due) return true;
  if (e.end === 'concentration') return !e.sourceTokenId || !e.spell || ctx.concentrating(e.sourceTokenId) !== e.spell;
  if (turnBased(e.end)) return e.at ? passed(e.at, ctx.order) : false;
  return false;
}

/** The effects that still count. */
export const activeEffects = (effects: readonly ActiveEffect[] | undefined, ctx: EffectContext) => (effects ?? []).filter((e) => !hasEnded(e, ctx));

/**
 * A new effect, its ending worked out against the fight. `target`: the
 * token it goes on. Concentration: the spell its causer is on.
 */
export function begin(e: Omit<ActiveEffect, 'at'>, target: string, ctx: EffectContext): ActiveEffect {
  const at = endPoint(e.end, ctx.order, { source: e.sourceTokenId, target }, e.rounds);
  const spell = e.end === 'concentration' && e.sourceTokenId ? (ctx.concentrating(e.sourceTokenId) ?? null) : undefined;
  return { ...e, ...(turnBased(e.end) ? { at } : {}), ...(spell !== undefined ? { spell } : {}) };
}

/**
 * A fight began (or the token joined one): effects begun outside a fight,
 * whose ending names a turn, get their point in the turn order now (a fight
 * just started: before its first turn, so the first combatant's start of
 * turn is still to come). Those whose turn-taker isn't in it stay as they
 * were (someone ends them). Unchanged: the same array.
 */
export function anchorEffects(effects: readonly ActiveEffect[] | undefined, target: string, order: Order, starting = false): ActiveEffect[] {
  const list = effects ?? [];
  const from: Order = starting ? { ...order, turn: -1 } : order;
  let changed = false;
  const out = list.map((e) => {
    if (!turnBased(e.end) || e.at || e.due || e.end === 'turnEnd') return e;
    const at = endPoint(e.end, from, { source: e.sourceTokenId, target }, e.rounds);
    if (!at) return e;
    changed = true;
    return { ...e, at };
  });
  return changed ? out : (list as ActiveEffect[]);
}

/** A token's effects with one more: one that `replaces` takes the place of any by its name. */
export function withEffect(effects: readonly ActiveEffect[] | undefined, e: ActiveEffect): ActiveEffect[] {
  const rest = (effects ?? []).filter((x) => x.id !== e.id && !(e.replaces && x.name === e.name));
  return [...rest, e];
}

/** What a d20 test gets from effects: edges, a bonus, why, and which one-time effects it uses up. */
export type EffectAdjustment = { edges: RollEdge[]; bonus: number; notes: string[]; used: string[] };

const EDGE_WORD: Record<RollEdge, string> = { advantage: 'Advantage', disadvantage: 'Disadvantage' };
const signed = (n: number) => (n >= 0 ? `+${n}` : `−${-n}`);

/**
 * What effects do to a d20 test: `own` (theirs, on their roll), and, on an
 * attack, `against` (on its targets, for attacks against them; `attacker`:
 * the roller's token, for those only its causer or only others get).
 * Initiative is a check. A one-time effect is used up once (the first that
 * applies of each kind, `against` ones per target).
 */
export function adjustByEffects(test: D20Test, ability: Ability | undefined, own: readonly ActiveEffect[] = [], against: readonly ActiveEffect[] = [], attacker?: string | null): EffectAdjustment {
  const out: EffectAdjustment = { edges: [], bonus: 0, notes: [], used: [] };
  const t: EffectTest = test === 'initiative' ? 'check' : test;
  const take = (e: ActiveEffect, m: Extract<EffectMod, { kind: 'roll' }>) => {
    const parts: string[] = [];
    if (m.edge) {
      out.edges.push(m.edge);
      parts.push(EDGE_WORD[m.edge]);
    }
    if (m.bonus) {
      out.bonus += m.bonus;
      parts.push(signed(m.bonus));
    }
    if (parts.length) out.notes.push(`${e.name}: ${parts.join(', ')}`);
    if (e.once && !out.used.includes(e.id)) out.used.push(e.id);
  };
  for (const e of own)
    for (const m of e.mods) if (m.kind === 'roll' && !m.against && m.test === t && (!m.ability || m.ability === ability)) take(e, m);
  if (t === 'attack')
    for (const e of against)
      for (const m of e.mods) {
        if (m.kind !== 'roll' || !m.against || m.test !== 'attack') continue;
        const mine = Boolean(attacker) && attacker === e.sourceTokenId;
        if (m.against === 'source' && !mine) continue;
        if (m.against === 'others' && mine) continue;
        take(e, m);
      }
  return out;
}

/** What effects take off (or add to) Speed: the most each named effect gives, added up (Slow twice is still 10 feet). */
export function speedChange(effects: readonly ActiveEffect[] = []): number {
  const byName = new Map<string, number>();
  for (const e of effects)
    for (const m of e.mods) {
      if (m.kind !== 'speed') continue;
      const had = byName.get(e.name) ?? 0;
      byName.set(e.name, Math.abs(m.feet) > Math.abs(had) ? m.feet : had);
    }
  return [...byName.values()].reduce((a, b) => a + b, 0);
}

/** The conditions effects bring (while they count). */
export const effectConditions = (effects: readonly ActiveEffect[] = []) => [...new Set(effects.flatMap((e) => e.mods.flatMap((m) => (m.kind === 'condition' ? [m.condition] : []))))];

/** When an effect ends, in words ("Ends at the start of Garrick’s next turn"). */
export function endWords(e: ActiveEffect, name: (tokenId: string | null | undefined) => string, ctx?: EffectContext): string {
  const once = e.once ? 'once used' : '';
  const source = e.sourceName || name(e.sourceTokenId) || 'its causer';
  const turn: Partial<Record<EndKind, string>> = {
    sourceTurnStart: `at the start of ${source}’s next turn`,
    sourceTurnEnd: `at the end of ${source}’s next turn`,
    targetTurnStart: 'at the start of its next turn',
    targetTurnEnd: 'at the end of its next turn',
    turnEnd: 'at the end of this turn',
    rounds: `after ${e.rounds ?? 1} ${(e.rounds ?? 1) === 1 ? 'round' : 'rounds'}`,
  };
  let when: string;
  if (e.end === 'removed') when = once ? 'when used' : 'when removed';
  else if (e.end === 'used') when = 'when used';
  else if (e.end === 'concentration') when = `when ${source} stops concentrating${e.spell ? ` on ${e.spell}` : ''}`;
  else when = [once, turn[e.end]].filter(Boolean).join(' or ');
  const due = ctx && hasEnded(e, ctx) ? ' (due now)' : turnBased(e.end) && !e.at ? ' (outside a fight: end it by hand)' : '';
  return `Ends ${when}${due}.`;
}

/** A timed effect as a token's marker on the board lists it: its name and when it ends. */
export type EffectBadge = { id: string; name: string; ends: string };

/**
 * The effects a token's marker shows a viewer: those that still count, none
 * the GM hid unless the viewer is the GM (a player never gets them anyway:
 * main/tableAccess), each with its ending in words.
 */
export function effectBadges(effects: readonly ActiveEffect[] | undefined, ctx: EffectContext, gm: boolean, name: (tokenId: string | null | undefined) => string): EffectBadge[] {
  return activeEffects(effects, ctx)
    .filter((e) => gm || !e.hidden)
    .map((e) => ({ id: e.id, name: `${e.name}${e.hidden ? ' (hidden)' : ''}`, ends: endWords(e, name, ctx) }));
}
