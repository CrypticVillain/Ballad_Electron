import { useState } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { updateRecord } from '@/lib/actions';
import type { Feature, PlayerCharacter } from '@/lib/model';
import { CREATURE_TYPES, FAVORED_FEATURE, favoredCount, favoredFeature, favoredKindOf, humanoidPick, setFavored, TERRAINS, type FavoredArmed, type FavoredKind } from '@/lib/rulesets/ranger';
import { cn } from '@/lib/utils';

/**
 * A 2014 ranger's Favored Enemy and Natural Explorer (lib/rulesets/ranger.ts):
 * the picks, in the creator, Level Up and on the feature's card (with Undo),
 * and the options they offer on the sheet's checks, which the player turns on
 * for a roll (never on by themselves; Shift and Alt and plain dice still work).
 */

const chip = (on: boolean) => cn('h-6 rounded-full border px-2 text-[11.5px] text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground', on && 'border-primary bg-primary/10 font-medium text-foreground');

const NOUN: Record<FavoredKind, [string, string]> = { enemy: ['favored enemy', 'favored enemies'], terrain: ['favored terrain', 'favored terrains'] };

/**
 * Picks for one kind: up to `count` of the creature types (or two humanoid
 * races, typed in) or terrains, less those `taken` already (picked at an
 * earlier level). Picking past the count takes the oldest pick's place.
 */
export function FavoredPicks({ kind, title, picked, count, taken = [], onChange }: { kind: FavoredKind; title: string; picked: string[]; count: number; taken?: string[]; onChange: (picked: string[]) => void }) {
  const [races, setRaces] = useState(['', '']);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const base: readonly string[] = kind === 'enemy' ? CREATURE_TYPES : TERRAINS;
  const options = [...base, ...picked.filter((p) => !base.some((b) => same(b, p)))].filter((o) => !taken.some((t) => same(t, o)));
  const toggle = (o: string) => onChange(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o].slice(-count));
  const humanoids = humanoidPick(races[0]!, races[1]!);
  return (
    <div role="group" aria-label={`${title} picks`} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
          {title} · {picked.length} / {count}
        </span>
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={picked.includes(o)} onClick={() => toggle(o)} className={chip(picked.includes(o))}>
            {o}
          </button>
        ))}
      </div>
      {kind === 'enemy' && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
          Or two humanoid races:
          {[0, 1].map((i) => (
            <input key={i} aria-label={`${title}: ${i ? 'second' : 'first'} humanoid race`} value={races[i]} placeholder={i ? 'Orcs' : 'Gnolls'} onChange={(e) => setRaces(races.map((r, j) => (j === i ? e.target.value : r)))} className="w-24 rounded-md border px-1.5 py-0.5 text-[12px] text-foreground outline-none focus:border-primary" />
          ))}
          <button
            type="button"
            disabled={!humanoids}
            onClick={() => {
              if (!humanoids) return;
              onChange([...picked.filter((p) => !same(p, humanoids)), humanoids].slice(-count));
              setRaces(['', '']);
            }}
            className={chip(false)}
          >
            Add Humanoids
          </button>
        </div>
      )}
    </div>
  );
}

/** On a Favored Enemy or Natural Explorer card: its picks, changed in place, with Undo. */
export function FavoredPicker({ pc, feature }: { pc: PlayerCharacter; feature: Feature }) {
  const kind = favoredKindOf(feature);
  if (!kind) return null;
  const picked = feature.picks ?? [];
  const pick = (next: string[]) => {
    const traits = setFavored(pc.traits, kind, next);
    if (!traits) return;
    const before = { traits: pc.traits };
    updateRecord('pcs', pc.id, { traits });
    const now = favoredFeature(traits, kind)?.picks ?? [];
    toast(now.length ? `${FAVORED_FEATURE[kind]}: ${now.join(', ')}` : `${FAVORED_FEATURE[kind]} Cleared`, { action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, before) } });
  };
  return <FavoredPicks kind={kind} title={kind === 'enemy' ? 'Enemies' : 'Terrains'} picked={picked} count={favoredCount(feature)} onChange={pick} />;
}

// ── On a roll ──────────────────────────────────────────────────────────────

/** The options turned on for the next check (whose sheet), then off again after it. */
const useArmed = create<{ pcId: string | null; enemy: boolean; terrain: boolean }>(() => ({ pcId: null, enemy: false, terrain: false }));

/**
 * The options turned on for a sheet's next check (ranger.ts's favoredRoll
 * says what they do to each check), and `used` to turn them off once a check
 * they changed is rolled.
 */
export function useFavoredArmed(pc: PlayerCharacter): { armed: FavoredArmed; used: () => void } {
  const armed = useArmed();
  return { armed: armed.pcId === pc.id ? armed : {}, used: () => useArmed.setState({ pcId: null, enemy: false, terrain: false }) };
}

/**
 * Above the skills, for a ranger with Favored Enemy or Natural Explorer: what
 * they picked, and a toggle each for the next check (tracking or recalling a
 * favored enemy: advantage on Survival and Intelligence checks; in a favored
 * terrain: the proficiency bonus again on proficient Intelligence and Wisdom
 * skills). Off after the roll; left off, every check rolls as it is.
 */
export function FavoredToggles({ pc }: { pc: PlayerCharacter }) {
  const armed = useArmed();
  const enemy = favoredFeature(pc.traits, 'enemy');
  const terrain = favoredFeature(pc.traits, 'terrain');
  if (!enemy && !terrain) return null;
  const mine = armed.pcId === pc.id;
  const flip = (kind: FavoredKind) => useArmed.setState({ pcId: pc.id, enemy: mine ? armed.enemy : false, terrain: mine ? armed.terrain : false, [kind]: !(mine && armed[kind]) });
  const row = (kind: FavoredKind, f: Feature, label: string, hint: string) => (
    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className="text-muted-foreground">
        {NOUN[kind][f.picks && f.picks.length > 1 ? 1 : 0].replace(/^./, (c) => c.toUpperCase())}: <span className="text-foreground">{f.picks?.join(', ') || 'none picked'}</span>
      </span>
      <button type="button" aria-pressed={mine && armed[kind]} title={hint} onClick={() => flip(kind)} className={chip(mine && armed[kind])}>
        {label}
      </button>
    </div>
  );
  return (
    <div role="group" aria-label="Ranger roll options" className="mb-1.5 flex flex-col gap-1 rounded-lg border border-dashed px-2.5 py-1.5">
      {enemy && row('enemy', enemy, 'Favored Enemy · Advantage', 'For the next Survival check to track them, or Intelligence check to recall what you know of them')}
      {terrain && row('terrain', terrain, 'Favored Terrain · Proficiency ×2', 'For the next Intelligence or Wisdom check about it, with a skill you’re proficient in')}
    </div>
  );
}
