import { Input } from '@/components/ui/input';
import { defensesText, statBlockDefenses, type DefenseText } from '@/lib/rulesets/defenses';
import { useVault } from '@/stores/vault';
import type { TokenView } from '@/tabletop/battlemap/tokens/resolve';
import { defensesOf, setDefenses } from './defenses';

/**
 * Play → a token's damage resistances, immunities and vulnerabilities, in
 * the GM's token panel: what Apply will go by (from a stat block, a species,
 * Rage), and the three lines to type them in by hand, in a stat block's
 * words ("fire, cold"). A creature's typed ones take its stat block's place;
 * a party member's are added to their species' (and kept on their sheet).
 */
export function DefensesField({ view }: { view: TokenView }) {
  const t = view.token;
  // Kept current as the sheet or the stat block change.
  const pc = useVault((s) => (t.kind === 'pc' && t.refId ? s.vault.pcs[t.refId] : undefined));
  const monster = useVault((s) => (t.kind === 'monster' && t.refId ? s.vault.monsters[t.refId] : undefined));
  const text: DefenseText = (pc ? pc.defenses : t.defenses) ?? {};
  const block = monster ? statBlockDefenses(monster.traits) : null;
  const words = defensesText(defensesOf(view));
  const line = (key: keyof DefenseText, label: string) => (
    <label className="flex items-center gap-2 text-[12px]">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <Input
        aria-label={`Damage ${label}`}
        value={text[key] ?? ''}
        placeholder={block ? block[key].map((d) => d.type).join(', ') || 'None' : 'None'}
        onChange={(e) => setDefenses(view, { ...text, [key]: e.target.value })}
        className="h-7 text-[12px]"
      />
    </label>
  );
  return (
    <div role="group" aria-label="Damage defenses" className="flex flex-col gap-1.5">
      <span className="label">Damage Defenses</span>
      <p aria-label="Defenses in effect" className="text-[11.5px] text-muted-foreground">
        {words || 'None: Apply suggests full damage.'}
      </p>
      {line('resist', 'Resistances')}
      {line('immune', 'Immunities')}
      {line('vulnerable', 'Vulnerabilities')}
      <p className="text-[11px] text-muted-foreground">{pc ? 'Added to their species’ (on their sheet).' : monster ? 'Typed here, they take the stat block’s place.' : 'In a stat block’s words: fire, cold.'}</p>
    </div>
  );
}
