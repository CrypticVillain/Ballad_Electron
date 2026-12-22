import { updateRecord } from '@/lib/actions';
import type { PlayerCharacter } from '@/lib/model';
import { useCharacterRuleset } from '@/lib/rulesets/hooks';
import { masteredWeapons, masteryCount } from '@/lib/rulesets/mastery';
import { WEAPON_MASTERY } from '@/lib/rulesets/srd52/rules';
import { cn } from '@/lib/utils';
import { useEditable } from './CharacterSheet';

/**
 * Weapon Mastery (2024 rules), under a sheet's attacks: the kinds of weapon
 * the character has mastered, as many as their class's Weapon Mastery count
 * (lib/rulesets/mastery.ts). Their own weapons (attacks and inventory) are
 * offered first, then every other. Unlocked, the count is only a guide.
 * Nothing under the 2014 rules.
 */
export function WeaponMastery({ pc }: { pc: PlayerCharacter }) {
  const rules = useCharacterRuleset(pc);
  const editable = useEditable();
  const wm = rules.play.weaponMastery;
  if (!wm) return null;
  const count = masteryCount(rules, pc);
  const mastered = masteredWeapons(rules, pc);
  if (!count && !mastered.length && !editable) return null;
  const theirs = [...new Set([...pc.attacks.map((a) => a.name), ...pc.inventory.map((i) => i.name)].map((n) => wm.weaponOf(n)).filter((w): w is string => Boolean(w)))];
  const others = Object.keys(WEAPON_MASTERY).filter((w) => !theirs.includes(w));
  const full = mastered.length >= count && !editable;
  const toggle = (w: string) => updateRecord('pcs', pc.id, { masteries: mastered.includes(w) ? mastered.filter((x) => x !== w) : [...mastered, w] });
  const chip = (w: string) => {
    const on = mastered.includes(w);
    return (
      <button
        key={w}
        type="button"
        aria-pressed={on}
        title={`${wm.masteryOf(w)}: ${wm.text[wm.masteryOf(w)!]}`}
        disabled={!on && full}
        onClick={() => toggle(w)}
        className={cn('h-6 rounded-full border px-2 text-[11.5px] text-muted-foreground hover:text-foreground disabled:opacity-40', on && 'border-primary bg-primary/10 font-medium text-foreground')}
      >
        {w} <span className="opacity-70">· {wm.masteryOf(w)}</span>
      </button>
    );
  };
  return (
    <section aria-label="Weapon Mastery" className="flex flex-col gap-1.5 border-t border-border/60 pt-2">
      <span className="font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
        Weapon Mastery · {mastered.length} of {count}
      </span>
      <div className="flex flex-wrap gap-1">{theirs.map(chip)}</div>
      {(editable || mastered.some((w) => others.includes(w))) && <div className="flex flex-wrap gap-1">{others.filter((w) => editable || mastered.includes(w)).map(chip)}</div>}
    </section>
  );
}
