import { confirmDelete } from '@/components/shared/Confirm';
import { SelectField } from '@/components/shared/SelectField';
import { getRuleset, RULESET_LIST, type RulesetId } from '@/lib/rulesets';

/**
 * RulesetField — the ruleset dropdown (lib/rulesets), accessible name
 * "Ruleset": New Campaign and Edit Campaign, Campaign Home's plate, and the
 * character creator for a character in no campaign. `short`: each ruleset's
 * short label ("5e 2024"), for tight spots; else its full name.
 */
export function RulesetField({ value, onChange, variant = 'field', short = false, className }: { value: RulesetId; onChange: (id: RulesetId) => void; variant?: 'field' | 'inline' | 'chip'; short?: boolean; className?: string }) {
  return <SelectField label="Ruleset" variant={variant} value={value} onChange={onChange} options={RULESET_LIST.map((r) => ({ value: r.id, label: short ? r.short : r.name }))} className={className} />;
}

/** Asks before a campaign changes ruleset: its characters aren't converted. Resolves true to go ahead (at once if it's the same). */
export function confirmRulesetChange(from: RulesetId, to: RulesetId): Promise<boolean> {
  if (from === to) return Promise.resolve(true);
  return confirmDelete(
    `Play By ${getRuleset(to).name}?`,
    `The campaign’s rules change from ${getRuleset(from).name}. Its characters aren’t converted: their sheets stay as they are, and from now on leveling up, spells and new characters follow the new rules.`,
    'Change Ruleset',
  );
}
