import { useState } from 'react';
import { toast } from 'sonner';
import { updateRecord } from '@/lib/actions';
import { swapMastery } from '@/lib/rulesets/building';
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
 * After a Long Rest one choice can change: Swap One (Long Rest), then the
 * weapon to give up and the one to take. Nothing under the 2014 rules.
 */
export function WeaponMastery({ pc }: { pc: PlayerCharacter }) {
  const rules = useCharacterRuleset(pc);
  const editable = useEditable();
  // Swap One (Long Rest): the weapon given up, once picked.
  const [swapping, setSwapping] = useState<{ out: string | null } | null>(null);
  const wm = rules.play.weaponMastery;
  if (!wm) return null;
  const count = masteryCount(rules, pc);
  const mastered = masteredWeapons(rules, pc);
  if (!count && !mastered.length && !editable) return null;
  const theirs = [...new Set([...pc.attacks.map((a) => a.name), ...pc.inventory.map((i) => i.name)].map((n) => wm.weaponOf(n)).filter((w): w is string => Boolean(w)))];
  const others = Object.keys(WEAPON_MASTERY).filter((w) => !theirs.includes(w));
  const full = mastered.length >= count && !editable && !swapping?.out;
  const toggle = (w: string) => {
    if (swapping) {
      if (!swapping.out) return mastered.includes(w) && setSwapping({ out: w });
      if (mastered.includes(w)) return setSwapping({ out: w === swapping.out ? null : w });
      const before = pc.masteries;
      updateRecord('pcs', pc.id, { masteries: swapMastery(mastered, swapping.out, w) });
      toast('Weapon Mastery Swapped', { description: `${swapping.out} → ${w}`, action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, { masteries: before }) } });
      return setSwapping(null);
    }
    updateRecord('pcs', pc.id, { masteries: mastered.includes(w) ? mastered.filter((x) => x !== w) : [...mastered, w] });
  };
  const chip = (w: string) => {
    const on = mastered.includes(w) && w !== swapping?.out;
    return (
      <button
        key={w}
        type="button"
        aria-pressed={on}
        title={`${wm.masteryOf(w)}: ${wm.text[wm.masteryOf(w)!]}`}
        disabled={!on && (full || (Boolean(swapping) && !swapping?.out))}
        onClick={() => toggle(w)}
        className={cn('h-6 rounded-full border px-2 text-[11.5px] text-muted-foreground hover:text-foreground disabled:opacity-40', on && 'border-primary bg-primary/10 font-medium text-foreground')}
      >
        {w} <span className="opacity-70">· {wm.masteryOf(w)}</span>
      </button>
    );
  };
  return (
    <section aria-label="Weapon Mastery" className="flex flex-col gap-1.5 border-t border-border/60 pt-2">
      <span className="flex items-center gap-2">
        <span className="font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
          Weapon Mastery · {mastered.length} of {count}
        </span>
        {mastered.length > 0 && (
          <button type="button" aria-pressed={Boolean(swapping)} onClick={() => setSwapping(swapping ? null : { out: null })} className={cn('h-5 rounded-full border px-2 font-mono text-[10px] tracking-[0.06em] text-muted-foreground uppercase hover:text-foreground', swapping && 'border-primary text-foreground')}>
            {swapping ? 'Cancel Swap' : 'Swap One (Long Rest)'}
          </button>
        )}
      </span>
      {swapping && <span className="text-[11.5px] text-muted-foreground">{swapping.out ? `Now the weapon to master in place of ${swapping.out}.` : 'Pick the weapon to give up.'}</span>}
      <div className="flex flex-wrap gap-1">{theirs.map(chip)}</div>
      {(editable || swapping?.out || mastered.some((w) => others.includes(w))) && <div className="flex flex-wrap gap-1">{others.filter((w) => editable || swapping?.out || mastered.includes(w)).map(chip)}</div>}
    </section>
  );
}
