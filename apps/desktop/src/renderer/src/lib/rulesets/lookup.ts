import type { Ruleset } from './types';

/**
 * lookup.ts — which version of a spell or item a name means for someone
 * playing by a ruleset (pure; tests in conditions.test.ts). The SRD 5.1 and
 * 5.2 both have a "Fireball" and a "Longsword", worded differently: a
 * character under the 2024 rules gets the SRD 5.2's (book 'srd-2024'), one
 * under the 2014 rules the SRD 5.1's ('srd-2014'). Your own homebrew by that
 * name comes first; then the ruleset's; then whatever else has the name.
 */

/** Names match ignoring case, spacing and curly apostrophes (as lib/compendium's sameName). */
const fold = (name: string) => name.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ');

export function findByRuleset<T extends { name: string; book?: string; hidden?: boolean; source?: string }>(list: readonly T[], name: string, rules: Pick<Ruleset, 'sources'>): T | undefined {
  const want = fold(name);
  const named = list.filter((e) => !e.hidden && fold(e.name) === want);
  return named.find((e) => e.source === 'homebrew') ?? named.find((e) => e.book && rules.sources.includes(e.book)) ?? named[0];
}

/** The Library's book filter to start on for a campaign's ruleset: its SRD, if the list has any of it. */
export function defaultBook(rules: Pick<Ruleset, 'sources'> | null, books: readonly string[]): string | null {
  return rules?.sources.find((s) => books.includes(s)) ?? null;
}
