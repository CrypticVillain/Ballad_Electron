import type { Ability } from '@/lib/model';
import type { ConditionEffect, D20Test, RollEdge, Ruleset } from './types';

/**
 * conditions.ts — what a creature's conditions and exhaustion do to it, by
 * its ruleset (pure; tests in conditions.test.ts): advantage or disadvantage
 * and the exhaustion penalty on its d20 tests, saves it fails without
 * rolling, its speed, and whether it can act. Play's rolls (play/sheet) and
 * the sheets read it. Anything a condition does that depends on who's
 * attacking whom (attacks against it, a Grappled creature's other targets)
 * stays in its words for the table.
 *
 * Exhaustion's level is kept beside the conditions (`exhaustion`, 1-6) while
 * 'Exhaustion' is among them; a sheet or token from before levels with only
 * the condition is at level 1.
 */

/** Whoever has conditions: a character's sheet, a token, a combatant. */
export type Afflicted = { conditions?: readonly string[]; exhaustion?: number | null };

/** Their exhaustion level, 0-6 (0: none). */
export function exhaustionLevel(who: Afflicted | null | undefined, max = 6): number {
  if (!who?.conditions?.includes('Exhaustion')) return 0;
  return Math.max(1, Math.min(max, Math.round(who.exhaustion ?? 1) || 1));
}

/** Their conditions and level with exhaustion set to `level` (0 clears it). */
export function withExhaustion(who: Afflicted, level: number, max = 6): { conditions: string[]; exhaustion: number } {
  const n = Math.max(0, Math.min(max, Math.round(level) || 0));
  const others = (who.conditions ?? []).filter((c) => c !== 'Exhaustion');
  return { conditions: n > 0 ? [...others, 'Exhaustion'] : others, exhaustion: n };
}

/** Every condition in effect, with those another brings along (Paralyzed: Incapacitated too). */
export function conditionsInEffect(rules: Ruleset, conditions: readonly string[] = []): string[] {
  const all = new Set<string>();
  const add = (c: string) => {
    if (all.has(c)) return;
    all.add(c);
    for (const more of rules.conditionEffects[c]?.includes ?? []) add(more);
  };
  conditions.forEach(add);
  return [...all];
}

/** Advantage and disadvantage together cancel out (however many of each). */
export function combineEdges(edges: (RollEdge | null | undefined)[]): 'normal' | RollEdge {
  const adv = edges.includes('advantage');
  const dis = edges.includes('disadvantage');
  return adv === dis ? 'normal' : adv ? 'advantage' : 'disadvantage';
}

/** How a d20 test comes out for them: its edge, the penalty, a save failed outright, and why (for the card). */
export type RollAdjustment = {
  /** From their conditions alone (combine it with the roller's own pick). */
  edges: RollEdge[];
  /** Taken off the roll (2024 exhaustion: 2 a level). */
  penalty: number;
  /** A save they fail without rolling (Paralyzed, Stunned…: Strength and Dexterity). */
  autoFail: boolean;
  /** "Poisoned: Disadvantage", "Exhaustion 2: −4". */
  notes: string[];
};

const EDGE_WORD: Record<RollEdge, string> = { advantage: 'Advantage', disadvantage: 'Disadvantage' };

/** What their conditions and exhaustion do to one d20 test (a save's ability, for the saves that depend on it). */
export function adjustRoll(rules: Ruleset, who: Afflicted | null | undefined, test: D20Test, ability?: Ability): RollAdjustment {
  const out: RollAdjustment = { edges: [], penalty: 0, autoFail: false, notes: [] };
  if (!who) return out;
  const effect = (c: string): ConditionEffect => rules.conditionEffects[c] ?? {};
  for (const c of conditionsInEffect(rules, who.conditions)) {
    if (c === 'Exhaustion') continue;
    const e = effect(c);
    let edge: RollEdge | undefined;
    if (test === 'attack') edge = e.attacks;
    else if (test === 'check') edge = e.checks;
    else if (test === 'initiative') edge = e.initiative ?? e.checks;
    else if (test === 'save' && ability) {
      if (e.failSaves?.includes(ability)) {
        out.autoFail = true;
        out.notes.push(`${c}: Fails Automatically`);
        continue;
      }
      edge = e.saves?.[ability];
    }
    if (edge) {
      out.edges.push(edge);
      out.notes.push(`${c}: ${EDGE_WORD[edge]}`);
    }
  }
  const level = exhaustionLevel(who, rules.exhaustion.max);
  if (level > 0) {
    const edge = rules.exhaustion.edge(level, test === 'initiative' ? 'check' : test);
    const penalty = rules.exhaustion.d20Penalty(level);
    if (edge) out.edges.push(edge);
    out.penalty += penalty;
    const parts = [edge ? EDGE_WORD[edge] : '', penalty ? `−${penalty}` : ''].filter(Boolean);
    if (parts.length) out.notes.push(`Exhaustion ${level}: ${parts.join(', ')}`);
  }
  return out;
}

/** Their speed, as their conditions and exhaustion leave it (in feet). */
export function effectiveSpeed(rules: Ruleset, who: Afflicted | null | undefined, base: number): number {
  if (!who) return base;
  if (conditionsInEffect(rules, who.conditions).some((c) => rules.conditionEffects[c]?.speedZero)) return 0;
  const level = exhaustionLevel(who, rules.exhaustion.max);
  return level ? Math.max(0, rules.exhaustion.speed(level, base)) : base;
}

/** Whether they can take actions (and reactions): not while Incapacitated, or anything that brings it. */
export function canAct(rules: Ruleset, who: Afflicted | null | undefined): boolean {
  return !conditionsInEffect(rules, who?.conditions).some((c) => rules.conditionEffects[c]?.incapacitated);
}

/** Whether exhaustion has killed them (level 6). */
export const diedOfExhaustion = (rules: Ruleset, who: Afflicted | null | undefined) => exhaustionLevel(who, rules.exhaustion.max) >= rules.exhaustion.max;

/** After a long rest: one level of exhaustion fewer (both editions; with food and drink, 2014). */
export const exhaustionAfterLongRest = (rules: Ruleset, who: Afflicted) => withExhaustion(who, exhaustionLevel(who, rules.exhaustion.max) - 1, rules.exhaustion.max);
