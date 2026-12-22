import { useMemo, useState, type ReactNode } from 'react';
import { SearchIcon } from 'lucide-react';
import { RulesText } from '@/components/tabletop/RulesText';
import { Label } from '@/components/shared/bits';
import { sameName, useSpells } from '@/lib/compendium';
import type { Feature, PlayerCharacter } from '@/lib/model';
import type { Invocation, PactBoon, Ruleset } from '@/lib/rulesets';
import { canReplace, invocationStatus, type CantripFact } from '@/lib/rulesets/warlock';
import { parseSpell } from '@/play/sheet/rolls';
import { cn } from '@/lib/utils';

/**
 * Level Up's warlock steps (lib/rulesets/warlock.ts has the rules): Eldritch
 * Invocations (as many new ones as the class table gives, each checked
 * against its prerequisites, and one they have swapped for another), the 2014
 * Pact Boon at level 3, and a Mystic Arcanum at 11, 13, 15 and 17. Also the
 * spell picker they share: spells of one level, from a class's list or any.
 */

export type InvocationPick = { name: string; choice?: string };

/** The cantrips a character knows (and is learning now), as the invocations' prerequisites read them. */
export function useCantripFacts(pc: Pick<PlayerCharacter, 'spells'>, adding: { name: string; level: number }[], sources: readonly string[]): CantripFact[] {
  const all = useSpells();
  return useMemo(() => {
    const names = [...new Set([...pc.spells, ...adding].filter((s) => s.level === 0).map((s) => s.name))];
    return names.map((name) => {
      const info = all.filter((s) => !s.hidden && sameName(s.name, name)).sort((a, b) => Number(sources.includes(b.book ?? '')) - Number(sources.includes(a.book ?? '')))[0];
      const fx = info ? parseSpell(info) : null;
      const own = pc.spells.find((s) => sameName(s.name, name));
      return { name: info?.name ?? name, damage: Boolean(fx?.damage.length), attack: Boolean(fx?.attack), warlock: Boolean(info?.classes.includes('Warlock') || own?.className === 'Warlock') };
    });
  }, [all, pc.spells, adding, sources]);
}

export function InvocationStep({
  rules,
  level,
  held,
  have,
  need,
  cantrips,
  picks,
  onPicks,
  replacing,
  onReplacing,
  swap = true,
}: {
  rules: Ruleset;
  level: number;
  held: Feature[];
  have: string[];
  need: number;
  cantrips: CantripFact[];
  picks: InvocationPick[];
  onPicks: (p: InvocationPick[]) => void;
  replacing: string | null;
  onReplacing: (id: string | null) => void;
  /** Whether one they have can be swapped (Level Up's; the creator just picks another). */
  swap?: boolean;
}) {
  const kept = held.filter((h) => h.id !== replacing);
  const ctx = { level, have, held: [...kept, ...picks], cantrips };
  const full = picks.length >= need;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px] text-muted-foreground">
        {need > 0 ? `Pick ${need} Eldritch Invocation${need > 1 ? 's' : ''} (${picks.length} of ${need}).` : 'No new invocations at this level.'}{swap && ' At each warlock level you can also swap one you have for another you qualify for.'}
      </p>
      {swap && held.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label>Swap One They Have</Label>
          <div role="group" aria-label="Invocations they have" className="flex flex-wrap gap-1.5">
            {held.map((h) => {
              const ok = canReplace(h.name, held, rules.invocations);
              return (
                <Chip key={h.id} on={replacing === h.id} dim={!ok} onClick={() => ok && (onReplacing(replacing === h.id ? null : h.id), onPicks([]))} title={ok ? undefined : 'Another invocation needs it'}>
                  {h.name}
                  {h.choice ? ` (${h.choice})` : ''}
                </Chip>
              );
            })}
          </div>
        </div>
      )}
      <div role="group" aria-label="Invocations to pick" className="flex flex-col gap-1.5">
        {rules.invocations.map((inv) => {
          const mine = picks.find((p) => p.name === inv.name);
          const status = mine ? { ...invocationStatus(inv, { ...ctx, held: [...kept, ...picks.filter((p) => p !== mine)] }), ok: true } : invocationStatus(inv, ctx);
          const blocked = !mine && (!status.ok || full);
          return (
            <Option key={inv.name} inv={inv} on={Boolean(mine)} blocked={blocked} why={status.ok ? undefined : status.why} onClick={() => (mine ? onPicks(picks.filter((p) => p !== mine)) : !blocked && onPicks([...picks, { name: inv.name, ...(inv.cantrip ? { choice: status.cantrips[0] } : {}) }]))}>
              {mine && inv.cantrip && status.cantrips.length > 1 && (
                <select aria-label={`Cantrip for ${inv.name}`} value={mine.choice} onClick={(e) => e.stopPropagation()} onChange={(e) => onPicks(picks.map((p) => (p === mine ? { ...p, choice: e.target.value } : p)))} className="h-7 self-start rounded border bg-background px-1.5 text-[12px]">
                  {status.cantrips.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              )}
            </Option>
          );
        })}
      </div>
    </div>
  );
}

function Option({ inv, on, blocked, why, onClick, children }: { inv: Invocation; on: boolean; blocked: boolean; why?: string; onClick: () => void; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <article className={cn('flex flex-col gap-1 rounded-xl border px-3.5 py-2', on && 'border-primary bg-primary/8 ring-1 ring-primary', blocked && 'opacity-55')}>
      <div className="flex items-center gap-2.5">
        <button type="button" aria-pressed={on} aria-disabled={blocked || undefined} aria-label={inv.name} onClick={onClick} className="flex flex-1 items-center gap-2.5 text-left">
          <span className={cn('size-4 shrink-0 rounded-[4px] border-2 border-primary', on && 'bg-primary')} />
          <span className="text-[14px] font-semibold">{inv.name}</span>
          <span className="text-[11.5px] text-muted-foreground">{why ?? [inv.level > 1 ? `Level ${inv.level}+` : '', inv.requires ?? '', inv.repeatable ? 'Repeatable' : ''].filter(Boolean).join(' · ')}</span>
        </button>
        <button type="button" onClick={() => setOpen(!open)} className="font-mono text-[10.5px] text-muted-foreground uppercase hover:text-foreground">
          {open ? 'Less' : 'More'}
        </button>
      </div>
      {open && <RulesText text={inv.text} className="gap-1.5 text-[13px] leading-normal text-foreground/85" />}
      {children}
    </article>
  );
}

export function PactBoonStep({ boons, pick, onPick, cantrips, onCantrips, sources }: { boons: readonly PactBoon[]; pick: string | null; onPick: (name: string) => void; cantrips: { name: string; level: number }[]; onCantrips: (c: { name: string; level: number }[]) => void; sources: readonly string[] }) {
  const boon = boons.find((b) => b.name === pick);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px] text-muted-foreground">At level 3 their patron grants a Pact Boon. Some invocations need one.</p>
      <div role="group" aria-label="Pact Boons" className="grid grid-cols-3 gap-2">
        {boons.map((b) => (
          <button key={b.name} type="button" aria-pressed={pick === b.name} onClick={() => onPick(b.name)} className={cn('rounded-xl border px-3.5 py-2.5 text-left text-[14px] font-semibold hover:border-foreground/30', pick === b.name && 'border-primary bg-primary/8 ring-1 ring-primary')}>
            {b.name}
          </button>
        ))}
      </div>
      {boon && <RulesText text={boon.text} className="gap-1.5 text-[13px] leading-normal" />}
      {boon?.cantrips ? <SpellChoice label={`Book Of Shadows Cantrips · ${cantrips.length} / ${boon.cantrips}`} level={0} count={boon.cantrips} picked={cantrips} onChange={onCantrips} sources={sources} /> : null}
    </div>
  );
}

/** 2024: Pact of the Tome (an invocation) puts three cantrips and two level 1 rituals, from any class's list, in the Book of Shadows. */
export function TomeChoice({ picked, onChange, sources }: { picked: { name: string; level: number }[]; onChange: (p: { name: string; level: number }[]) => void; sources: readonly string[] }) {
  const cantrips = picked.filter((s) => s.level === 0);
  const rituals = picked.filter((s) => s.level === 1);
  return (
    <section aria-label="Book of Shadows" className="flex flex-col gap-3">
      <SpellChoice label={`Book Of Shadows Cantrips · ${cantrips.length} / 3`} level={0} count={3} picked={cantrips} onChange={(c) => onChange([...c, ...rituals])} sources={sources} />
      <SpellChoice label={`Book Of Shadows Rituals · ${rituals.length} / 2`} level={1} count={2} ritual picked={rituals} onChange={(r) => onChange([...cantrips, ...r])} sources={sources} />
    </section>
  );
}

export function ArcanumStep({ level, pick, onPick, sources }: { level: number; pick: string | null; onPick: (name: string | null) => void; sources: readonly string[] }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px] text-muted-foreground">A Mystic Arcanum: one level {level} warlock spell, cast once without a spell slot, back after a long rest.</p>
      <SpellChoice label={`Level ${level} Warlock Spells`} className="Warlock" level={level} count={1} picked={pick ? [{ name: pick, level }] : []} onChange={(p) => onPick(p[0]?.name ?? null)} sources={sources} />
    </div>
  );
}

/** Spells of one level to pick up to `count` of: from a class's list (`className`), or any class's; `ritual`, only those with the Ritual tag. */
export function SpellChoice({ label, className, level, count, picked, onChange, sources, ritual }: { label: string; className?: string; level: number; count: number; picked: { name: string; level: number }[]; onChange: (p: { name: string; level: number }[]) => void; sources: readonly string[]; ritual?: boolean }) {
  const all = useSpells();
  const [query, setQuery] = useState('');
  const list = useMemo(() => {
    const seen = new Set<string>();
    return all
      .filter((s) => !s.hidden && s.level === level && (!ritual || s.ritual) && (!className || s.classes.includes(className)) && s.name.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => Number(sources.includes(b.book ?? '')) - Number(sources.includes(a.book ?? '')))
      .filter((s) => !seen.has(s.name.toLowerCase()) && Boolean(seen.add(s.name.toLowerCase())))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [all, className, level, query, sources, ritual]);
  const full = picked.length >= count;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-9 items-center gap-2 rounded-lg border px-2.5 focus-within:border-primary">
        <SearchIcon className="size-4 text-muted-foreground" />
        <input aria-label={`Search ${label}`} value={query} placeholder="Search spells" onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
      </div>
      <Label>{label}</Label>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {list.map((s) => {
          const on = picked.some((p) => sameName(p.name, s.name));
          return (
            <Chip key={s.id} on={on} dim={!on && full} onClick={() => (on ? onChange(picked.filter((p) => !sameName(p.name, s.name))) : count === 1 ? onChange([{ name: s.name, level: s.level }]) : !full && onChange([...picked, { name: s.name, level: s.level }]))}>
              {s.name}
            </Chip>
          );
        })}
        {!list.length && <p className="text-[13px] text-muted-foreground">No spells match.</p>}
      </div>
    </div>
  );
}

function Chip({ on, dim, onClick, title, children }: { on: boolean; dim?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick} className={cn('h-7 rounded-full border px-2.5 text-[12.5px] hover:border-foreground/30', on && 'border-primary bg-primary/12 font-medium', dim && 'opacity-45')}>
      {children}
    </button>
  );
}
