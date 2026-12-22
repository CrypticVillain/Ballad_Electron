import type { Ability } from '@/lib/model';
import { adjustByEffects, speedChange, type ActiveEffect } from './effects';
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

/**
 * Whoever has conditions: a character's sheet, a token, a combatant. With
 * timed effects (lib/rulesets/effects.ts) too, when Play knows them: their
 * own that still count (`effects`), and on an attack, its targets' that
 * count against it (`against`, `attacker`: the roller's token). `remind`:
 * the table doesn't let effects change rolls by themselves (Table Settings →
 * Effects Change Rolls And Speed), so they're only said. `conditionsSaid`:
 * the same for conditions and exhaustion (Conditions And Exhaustion Change
 * Rolls off): named on the card, "(not applied)", for the table to do by hand.
 */
export type Afflicted = { conditions?: readonly string[]; exhaustion?: number | null; effects?: readonly ActiveEffect[]; against?: readonly ActiveEffect[]; attacker?: string | null; remind?: boolean; conditionsSaid?: boolean };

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
  /** Added to the roll (an effect's: Sundering Blow's +5). */
  bonus: number;
  /** One-time effects the roll uses up (Sap, Vex), by id: Play ends them once it's sent. */
  used: string[];
  /** A save they fail without rolling (Paralyzed, Stunned…: Strength and Dexterity). */
  autoFail: boolean;
  /** "Poisoned: Disadvantage", "Exhaustion 2: −4". */
  notes: string[];
};

const EDGE_WORD: Record<RollEdge, string> = { advantage: 'Advantage', disadvantage: 'Disadvantage' };

/** What their conditions and exhaustion do to one d20 test (a save's ability, for the saves that depend on it). */
export function adjustRoll(rules: Ruleset, who: Afflicted | null | undefined, test: D20Test, ability?: Ability): RollAdjustment {
  const out: RollAdjustment = { edges: [], penalty: 0, bonus: 0, autoFail: false, notes: [], used: [] };
  if (!who) return out;
  const effect = (c: string): ConditionEffect => rules.conditionEffects[c] ?? {};
  // Conditions and exhaustion only said (the table does them by hand): named, nothing changed.
  const said = Boolean(who.conditionsSaid);
  for (const c of conditionsInEffect(rules, who.conditions)) {
    if (c === 'Exhaustion') continue;
    const e = effect(c);
    let edge: RollEdge | undefined;
    if (test === 'attack') edge = e.attacks;
    else if (test === 'check') edge = e.checks;
    else if (test === 'initiative') edge = e.initiative ?? e.checks;
    else if (test === 'save' && ability) {
      if (e.failSaves?.includes(ability)) {
        if (said) out.notes.push(`${c}: Fails Automatically (not applied)`);
        else {
          out.autoFail = true;
          out.notes.push(`${c}: Fails Automatically`);
        }
        continue;
      }
      edge = e.saves?.[ability];
    }
    if (edge) {
      if (!said) out.edges.push(edge);
      out.notes.push(`${c}: ${EDGE_WORD[edge]}${said ? ' (not applied)' : ''}`);
    }
  }
  const level = exhaustionLevel(who, rules.exhaustion.max);
  if (level > 0) {
    const edge = rules.exhaustion.edge(level, test === 'initiative' ? 'check' : test);
    const penalty = rules.exhaustion.d20Penalty(level);
    if (!said) {
      if (edge) out.edges.push(edge);
      out.penalty += penalty;
    }
    const parts = [edge ? EDGE_WORD[edge] : '', penalty ? `−${penalty}` : ''].filter(Boolean);
    if (parts.length) out.notes.push(`Exhaustion ${level}: ${parts.join(', ')}${said ? ' (not applied)' : ''}`);
  }
  if (who.effects?.length || who.against?.length) {
    const fx = adjustByEffects(test, ability, who.effects, who.against, who.attacker);
    if (who.remind) out.notes.push(...fx.notes.map((n) => `${n} (not applied)`));
    else {
      out.edges.push(...fx.edges);
      out.bonus += fx.bonus;
      out.notes.push(...fx.notes);
      out.used.push(...fx.used);
    }
  }
  return out;
}

/** Their speed, as their conditions and exhaustion leave it (in feet). */
export function effectiveSpeed(rules: Ruleset, who: Afflicted | null | undefined, base: number): number {
  if (!who) return base;
  // Conditions and exhaustion only said: their speed is the table's to work out; effects still count if they apply.
  if (who.conditionsSaid) return who.remind ? base : Math.max(0, base + speedChange(who.effects));
  if (conditionsInEffect(rules, who.conditions).some((c) => rules.conditionEffects[c]?.speedZero)) return 0;
  const level = exhaustionLevel(who, rules.exhaustion.max);
  const speed = level ? Math.max(0, rules.exhaustion.speed(level, base)) : base;
  // Effects (Slow, Hamstring Blow) on top, unless the table only says them.
  return who.remind ? speed : Math.max(0, speed + speedChange(who.effects));
}

/** Whether they can take actions (and reactions): not while Incapacitated, or anything that brings it. */
export function canAct(rules: Ruleset, who: Afflicted | null | undefined): boolean {
  return !conditionsInEffect(rules, who?.conditions).some((c) => rules.conditionEffects[c]?.incapacitated);
}

/** Whether exhaustion has killed them (level 6). */
export const diedOfExhaustion = (rules: Ruleset, who: Afflicted | null | undefined) => exhaustionLevel(who, rules.exhaustion.max) >= rules.exhaustion.max;

/** After a long rest: one level of exhaustion fewer (both editions; with food and drink, 2014). */
export const exhaustionAfterLongRest = (rules: Ruleset, who: Afflicted) => withExhaustion(who, exhaustionLevel(who, rules.exhaustion.max) - 1, rules.exhaustion.max);
