import { baseName, type CharacterClass } from '@/lib/compendium/classes';
import type { Ability, Feature, PlayerCharacter } from '@/lib/model';
import { proficiencyBonus, SKILLS } from '@/lib/tabletop';
import type { Ruleset } from './types';

/**
 * ranger.ts — a 2014 ranger's Favored Enemy and Natural Explorer picks
 * (SRD 5.1; pure, tests in ranger.test.ts).
 *
 *   Favored Enemy     a creature type, or two humanoid races, at ranger
 *                     levels 1, 6 and 14. Advantage on Wisdom (Survival)
 *                     checks to track them and on Intelligence checks to
 *                     recall what they know about them (and a language they
 *                     speak: building.ts's languages).
 *   Natural Explorer  a favored terrain at ranger levels 1, 6 and 10. An
 *                     Intelligence or Wisdom check about it, with a skill
 *                     they're proficient in, adds the proficiency bonus twice;
 *                     the travel benefits are the feature's words.
 *
 * The picks live on the feature (`Feature.picks`: "Undead", "Humanoids: Gnolls
 * and Orcs", "Forest") and carry over when it grows ("Favored Enemy (2
 * types)"). Every pick can be left for later, and set on the sheet. The roll
 * options are offers the player turns on for a roll (favoredRoll): never put
 * on by themselves.
 */

export type FavoredKind = 'enemy' | 'terrain';

/** The feature each kind is picked for. */
export const FAVORED_FEATURE: Record<FavoredKind, string> = { enemy: 'Favored Enemy', terrain: 'Natural Explorer' };

/** The creature types a favored enemy can be (humanoids are two races, picked apart). */
export const CREATURE_TYPES = ['Aberrations', 'Beasts', 'Celestials', 'Constructs', 'Dragons', 'Elementals', 'Fey', 'Fiends', 'Giants', 'Monstrosities', 'Oozes', 'Plants', 'Undead'] as const;

/** The favored terrains. */
export const TERRAINS = ['Arctic', 'Coast', 'Desert', 'Forest', 'Grassland', 'Mountain', 'Swamp', 'Underdark'] as const;

/** Two humanoid races as one favored enemy ("Humanoids: Gnolls and Orcs"), or null if either is missing. */
export function humanoidPick(a: string, b: string): string | null {
  const one = a.trim();
  const two = b.trim();
  return one && two ? `Humanoids: ${one} and ${two}` : null;
}

/** The ranger levels each kind's picks come at, by ruleset (none under the 2024 rules: their Favored Enemy is Hunter's Mark). */
const GRANTS: Record<string, Record<string, Record<FavoredKind, number[]>>> = {
  'srd-5.1': { ranger: { enemy: [1, 6, 14], terrain: [1, 6, 10] } },
};

/** How many of a kind a class level has in all (0: none, or not that class or ruleset). */
export function favoredTotal(rules: Pick<Ruleset, 'id'>, cls: Pick<CharacterClass, 'id'> | undefined, kind: FavoredKind, classLevel: number): number {
  const levels = cls ? GRANTS[rules.id]?.[cls.id]?.[kind] : undefined;
  return (levels ?? []).filter((l) => l <= classLevel).length;
}

/** What a class level brings to pick: each kind's total at that level, if a pick comes at it (null: none at this level). */
export function favoredAt(rules: Pick<Ruleset, 'id'>, cls: Pick<CharacterClass, 'id'> | undefined, classLevel: number): Record<FavoredKind, number> | null {
  const levels = cls ? GRANTS[rules.id]?.[cls.id] : undefined;
  if (!levels) return null;
  const at = (kind: FavoredKind) => (levels[kind].includes(classLevel) ? favoredTotal(rules, cls, kind, classLevel) : 0);
  const out = { enemy: at('enemy'), terrain: at('terrain') };
  return out.enemy || out.terrain ? out : null;
}

/**
 * Which kind a feature is kept for, by its name: the 2014 features say how
 * many they hold ("Favored Enemy (1 type)", "Natural Explorer (2 terrain
 * types)"); the 2024 Favored Enemy (Hunter's Mark, no count) isn't one.
 */
export function favoredKindOf(f: Pick<Feature, 'name'>): FavoredKind | null {
  if (!/ \(\d+ [^)]*\)$/.test(f.name)) return null;
  const name = baseName(f.name);
  return name === FAVORED_FEATURE.enemy ? 'enemy' : name === FAVORED_FEATURE.terrain ? 'terrain' : null;
}

/** The feature a kind is kept on ("Favored Enemy (2 types)"), if they have it. */
export const favoredFeature = (traits: Feature[] | undefined, kind: FavoredKind): Feature | undefined => (traits ?? []).find((f) => favoredKindOf(f) === kind);

/** How many a feature holds, by its name ("Favored Enemy (2 types)": 2; "(1 type)" or none: 1). */
export const favoredCount = (f: Pick<Feature, 'name'>) => Math.max(1, Number(/\((\d+)/.exec(f.name)?.[1] ?? 1));

/** What's picked for a kind. */
export const favoredPicks = (traits: Feature[] | undefined, kind: FavoredKind): string[] => favoredFeature(traits, kind)?.picks ?? [];

const tidy = (picks: string[]) => {
  const seen = new Set<string>();
  return picks.map((p) => p.trim()).filter((p) => p && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
};

/** The picks for a kind set to these (none twice, no more than the feature holds; none: cleared). Null if they don't have the feature. */
export function setFavored(traits: Feature[] | undefined, kind: FavoredKind, picks: string[]): Feature[] | null {
  const f = favoredFeature(traits, kind);
  if (!f) return null;
  const list = tidy(picks).slice(0, favoredCount(f));
  return (traits ?? []).map((t) => {
    if (t.id !== f.id) return t;
    const { picks: _p, ...rest } = t;
    return list.length ? { ...rest, picks: list } : rest;
  });
}

/** Picks added to those a kind has (as a level brings them); traits as they are if there's nothing to add or no feature. */
export function addFavored(traits: Feature[], kind: FavoredKind, adding: string[] | undefined): Feature[] {
  if (!adding?.length) return traits;
  return setFavored(traits, kind, [...favoredPicks(traits, kind), ...adding]) ?? traits;
}

// ── On a roll ──────────────────────────────────────────────────────────────

/** A roll the options may apply to: a skill check, or an ability check without a skill. */
export type FavoredCheck = { skill?: string; ability?: Ability };

const abilityOf = (check: FavoredCheck): Ability | undefined => (check.skill ? SKILLS.find((s) => s.name === check.skill)?.ability : check.ability);

/** Whether Favored Enemy's advantage can be offered on a check: Survival (to track them) or an Intelligence check (to recall about them). */
export function favoredEnemyApplies(pc: { traits?: Feature[] }, check: FavoredCheck): boolean {
  return Boolean(favoredFeature(pc.traits, 'enemy')) && (check.skill === 'Survival' || abilityOf(check) === 'int');
}

/**
 * What Natural Explorer adds to a check about their favored terrain: the
 * proficiency bonus again, on an Intelligence or Wisdom check with a skill
 * they're proficient in (not one with Expertise: it's doubled already). 0: none.
 */
export function naturalExplorerBonus(pc: Pick<PlayerCharacter, 'skills' | 'expertise' | 'level'> & { traits?: Feature[] }, check: FavoredCheck): number {
  if (!favoredFeature(pc.traits, 'terrain') || !check.skill) return 0;
  const ability = abilityOf(check);
  if (ability !== 'int' && ability !== 'wis') return 0;
  if (!(pc.skills ?? []).includes(check.skill) || (pc.expertise ?? []).includes(check.skill)) return 0;
  return proficiencyBonus(pc.level);
}

/** Which options the player turned on for a roll. */
export type FavoredArmed = { enemy?: boolean; terrain?: boolean };

/**
 * A check with the options the player turned on (those that apply to it):
 * advantage from Favored Enemy, the bonus Natural Explorer adds, and what
 * the roll's label says. Nothing turned on: the plain check.
 */
export function favoredRoll(pc: Pick<PlayerCharacter, 'skills' | 'expertise' | 'level'> & { traits?: Feature[] }, check: FavoredCheck, armed: FavoredArmed): { advantage: boolean; bonus: number; notes: string[] } {
  const advantage = Boolean(armed.enemy) && favoredEnemyApplies(pc, check);
  const bonus = armed.terrain ? naturalExplorerBonus(pc, check) : 0;
  const notes = [...(advantage ? ['Favored Enemy: Advantage'] : []), ...(bonus ? [`Natural Explorer: +${bonus}`] : [])];
  return { advantage, bonus, notes };
}
