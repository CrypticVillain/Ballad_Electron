/**
 * ids.ts — the rulesets Ballad knows, by id, with nothing else to import (the
 * vault's model and the main process can name them without loading any rules).
 * The rules themselves are in lib/rulesets (index.ts).
 */

/** Every ruleset, newest first: the order the dropdowns list them in. */
export const RULESET_IDS = ['srd-5.2', 'srd-5.1'] as const;
export type RulesetId = (typeof RULESET_IDS)[number];

/** What new campaigns and characters are made with: the latest rules. */
export const DEFAULT_RULESET: RulesetId = 'srd-5.2';

/**
 * What a record says when it says nothing a ruleset knows: unset, or the free
 * text campaigns had before rulesets ("5e", "5e (2024)", homebrew). Everything
 * made before rulesets existed was built under the 2014 rules.
 */
export const LEGACY_RULESET: RulesetId = 'srd-5.1';

export const isRulesetId = (value: unknown): value is RulesetId => typeof value === 'string' && (RULESET_IDS as readonly string[]).includes(value);

/** A saved value as a ruleset: itself if it's one, else LEGACY_RULESET (never throws, for any old vault). */
export const asRulesetId = (value: unknown): RulesetId => (isRulesetId(value) ? value : LEGACY_RULESET);
