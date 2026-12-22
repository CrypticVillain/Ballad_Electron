import { buildTo, clampLevel, crXp, DIFFICULTIES_2014, emptyBudget, RATING_LABEL, xpOf, type Built, type Candidate, type Difficulty, type Pick, type Rating } from '@/lib/encounterMath';
import type { EncounterRules } from '../types';

/**
 * srd51/encounters.ts — how hard a fight is under the 2014 rules: each
 * character's level gives four XP thresholds (Easy, Medium, Hard, Deadly),
 * added up for the party. A fight's creatures' XP is multiplied for how many
 * there are (×1 for one, ×1.5 for two, ×2 for three to six, ×2.5 for seven
 * to ten, ×3 for eleven to fourteen, ×4 for fifteen or more), one step up the
 * ladder for a party of fewer than three and one step down for six or more;
 * that adjusted XP is rated against the thresholds. The XP a party earns is
 * the creatures' own, unadjusted. (The 2014 Dungeon Master's numbers: the
 * SRD 5.1 has the XP by challenge rating, the same as 2024's.)
 */

/** XP thresholds per character, by level 1-20: [Easy, Medium, Hard, Deadly]. */
export const THRESHOLDS_2014: readonly (readonly [number, number, number, number])[] = [
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100],
  [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700],
];

/** The multipliers' ladder: a party of fewer than three steps up it, six or more down. */
const LADDER = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5] as const;

/** Where a number of creatures sits on the ladder for a party of three to five. */
const rung = (count: number) => (count <= 1 ? 1 : count === 2 ? 2 : count <= 6 ? 3 : count <= 10 ? 4 : count <= 14 ? 5 : 6);

/** The multiplier for `count` creatures against a party of `partySize`. */
export function multiplier(count: number, partySize: number): number {
  if (count <= 0) return 1;
  const shift = partySize > 0 && partySize < 3 ? 1 : partySize >= 6 ? -1 : 0;
  return LADDER[Math.min(LADDER.length - 1, Math.max(0, rung(count) + shift))]!;
}

/** The party's thresholds, every character's added up. (The 2024 difficulties stay 0: not this edition's.) */
export function partyBudget(levels: number[]): Record<Difficulty, number> {
  const total = emptyBudget();
  for (const level of levels) {
    const [easy, medium, hard, deadly] = THRESHOLDS_2014[clampLevel(level) - 1]!;
    total.easy += easy;
    total.medium += medium;
    total.hard += hard;
    total.deadly += deadly;
  }
  return total;
}

/** The difficulty of a fight whose adjusted XP is `xp`: at or over a threshold, it's that one. Under Easy's: trivial. */
export function rate(xp: number, budget: Record<Difficulty, number>): Rating {
  if (xp >= budget.deadly) return 'deadly';
  if (xp >= budget.hard) return 'hard';
  if (xp >= budget.medium) return 'medium';
  if (xp >= budget.easy) return 'easy';
  return 'trivial';
}

export function adjustedXp(picks: Pick[], crOf: (id: string) => string | undefined, partySize: number) {
  const xp = xpOf(picks, crOf);
  const m = multiplier(picks.reduce((n, p) => n + p.count, 0), partySize);
  return { xp, adjusted: Math.round(xp * m), multiplier: m };
}

/** Builds a fight to a difficulty: its adjusted XP at or over that threshold, under the next one (for Deadly, under half again). */
export function buildEncounter(pool: Candidate[], levels: number[], difficulty: Difficulty, rng: () => number = Math.random): Built | null {
  const at = (DIFFICULTIES_2014 as readonly Difficulty[]).indexOf(difficulty);
  if (!levels.length || at < 0) return null;
  const budget = partyBudget(levels);
  const floor = budget[difficulty] - 1;
  const next = DIFFICULTIES_2014[at + 1];
  const top = next ? budget[next] - 1 : Math.floor(budget.deadly * 1.5);
  return buildTo(pool, levels, { top, floor, multiplier: (count) => multiplier(count, levels.length) }, rng);
}

export const ENCOUNTERS_2014: EncounterRules = {
  difficulties: DIFFICULTIES_2014,
  ratings: ['trivial', ...DIFFICULTIES_2014],
  ratingLabel: RATING_LABEL,
  crXp,
  xpOf,
  partyBudget,
  adjustedXp,
  rate,
  rateFight: (picks, crOf, levels) => {
    const x = adjustedXp(picks, crOf, levels.length);
    return { ...x, rating: rate(x.adjusted, partyBudget(levels)) };
  },
  buildEncounter,
};
