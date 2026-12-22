import { EyeOffIcon, PencilIcon, PlusIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SelectField } from '@/components/shared/SelectField';
import { rulesetOf } from '@/lib/rulesets';
import { END_KINDS, END_LABEL, endWords, hasEnded, turnBased, type ActiveEffect, type EffectMod, type EndKind } from '@/lib/rulesets/effects';
import type { NewEffect } from '@/lib/rulesets/offers';
import type { RollEdge } from '@/lib/rulesets/types';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { canMove, type BoardAccess } from '@/tabletop/battlemap/tokens/resolve';
import type { Speaker } from './actions';
import { addEffect, contextOf, editEffect, endEffect, mayChangeEffect } from './effects';
import { viewOf } from './targets';

/**
 * Play → a token's timed effects, by hand (the GM's token panel; a player's
 * sheet, for their character's token and the effects they caused): each
 * with what it does, who caused it and when it ends, due ones marked; Add
 * Effect, Edit (its words, what it does, its ending: extend it by picking a
 * later one), End. Nothing here waits on the rules: an effect can be put on,
 * kept or ended whatever they say.
 */

/** What an effect does, in a few words ("Disadvantage on attacks", "Speed −10 ft"). */
export function modWords(m: EffectMod): string {
  if (m.kind === 'condition') return m.condition;
  if (m.kind === 'speed') return `Speed ${m.feet >= 0 ? '+' : '−'}${Math.abs(m.feet)} ft`;
  if (m.kind === 'note') return m.text;
  const what = [m.edge === 'advantage' ? 'Advantage' : m.edge === 'disadvantage' ? 'Disadvantage' : '', m.bonus ? `${m.bonus > 0 ? '+' : '−'}${Math.abs(m.bonus)}` : ''].filter(Boolean).join(', ');
  const on = m.test === 'attack' ? 'attack rolls' : m.test === 'save' ? 'saves' : 'checks';
  return m.against ? `${what} on ${m.against === 'source' ? 'its causer’s' : m.against === 'others' ? 'others’' : ''} attack rolls against it`.replace('  ', ' ') : `${what} on its ${on}`;
}

type Kind = 'roll' | 'against' | 'speed' | 'condition' | 'note';
type Draft = { name: string; kind: Kind; test: 'attack' | 'save' | 'check'; edge: RollEdge | null; bonus: string; feet: string; condition: string; note: string; end: EndKind; rounds: string; once: boolean; source: string | null; hidden: boolean };

const draftOf = (e?: ActiveEffect, source: string | null = null): Draft => {
  const m = e?.mods[0];
  return {
    name: e?.name ?? '',
    kind: !m ? 'roll' : m.kind === 'roll' ? (m.against ? 'against' : 'roll') : m.kind,
    test: m?.kind === 'roll' ? m.test : 'attack',
    edge: m?.kind === 'roll' ? (m.edge ?? null) : 'disadvantage',
    bonus: m?.kind === 'roll' && m.bonus ? String(m.bonus) : '',
    feet: m?.kind === 'speed' ? String(m.feet) : '-10',
    condition: m?.kind === 'condition' ? m.condition : '',
    note: m?.kind === 'note' ? m.text : '',
    end: e?.end ?? 'removed',
    rounds: String(e?.rounds ?? 10),
    once: e?.once ?? false,
    source: e ? (e.sourceTokenId ?? null) : source,
    hidden: e?.hidden ?? false,
  };
};

function effectOf(d: Draft): NewEffect & { sourceTokenId: string | null } {
  const n = (s: string) => Math.trunc(Number(s)) || 0;
  const mod: EffectMod =
    d.kind === 'speed' ? { kind: 'speed', feet: n(d.feet) }
    : d.kind === 'condition' ? { kind: 'condition', condition: d.condition }
    : d.kind === 'note' ? { kind: 'note', text: d.note }
    : { kind: 'roll', test: d.kind === 'against' ? 'attack' : d.test, ...(d.edge ? { edge: d.edge } : {}), ...(n(d.bonus) ? { bonus: n(d.bonus) } : {}), ...(d.kind === 'against' ? { against: 'any' as const } : {}) };
  return {
    name: d.name.trim() || (d.kind === 'condition' && d.condition) || 'Effect',
    mods: [mod],
    end: d.end,
    ...(d.end === 'rounds' ? { rounds: Math.max(1, n(d.rounds)) } : {}),
    once: d.once,
    hidden: d.hidden,
    sourceTokenId: d.source,
  };
}

/** The form for a new effect, or an effect's changes. */
function EffectForm({ tokenId, effect, gm, mineId, onDone, speaker }: { tokenId: string; effect?: ActiveEffect; gm: boolean; mineId: string | null; onDone: () => void; speaker: Speaker }) {
  const token = useVault((s) => s.vault.tokens[tokenId]);
  const tokens = useVault((s) => s.vault.tokens);
  const world = useVault((s) => (token ? s.vault.worlds[token.worldId] : undefined));
  const [d, setD] = useState<Draft>(() => draftOf(effect, mineId));
  if (!token) return null;
  const rules = rulesetOf(world);
  const set = (changes: Partial<Draft>) => setD((x) => ({ ...x, ...changes }));
  const others = Object.values(tokens).filter((t) => !t.deletedAt && t.sceneId === token.sceneId && (gm || !t.hidden));
  const needsSource = d.end === 'sourceTurnStart' || d.end === 'sourceTurnEnd' || d.end === 'concentration';
  const save = () => {
    const e = effectOf(d);
    if (effect) editEffect(tokenId, effect.id, e);
    else addEffect(tokenId, e, { tokenId: e.sourceTokenId }, speaker);
    onDone();
  };
  const field = 'h-8 text-[12.5px]';
  return (
    <form
      aria-label={effect ? 'Change the effect' : 'Add an effect'}
      className="flex flex-col gap-2 text-[12px]"
      onSubmit={(ev) => {
        ev.preventDefault();
        save();
      }}
    >
      <Input aria-label="Effect name" placeholder="Name (Bless, Sap)" value={d.name} onChange={(e) => set({ name: e.target.value })} className={field} />
      <SelectField<Kind>
        label="What it does"
        value={d.kind}
        className={field}
        onChange={(kind) => set({ kind })}
        options={[
          { value: 'roll', label: 'Changes Their Rolls' },
          { value: 'against', label: 'Changes Attacks Against Them' },
          { value: 'speed', label: 'Changes Their Speed' },
          { value: 'condition', label: 'Gives A Condition' },
          { value: 'note', label: 'Just Words' },
        ]}
      />
      {(d.kind === 'roll' || d.kind === 'against') && (
        <div className="grid grid-cols-3 gap-1.5">
          {d.kind === 'roll' ? (
            <SelectField label="Which rolls" value={d.test} className={field} onChange={(test) => set({ test })} options={[{ value: 'attack' as const, label: 'Attacks' }, { value: 'save' as const, label: 'Saves' }, { value: 'check' as const, label: 'Checks' }]} />
          ) : (
            <span className="self-center text-muted-foreground">Attacks</span>
          )}
          <SelectField<RollEdge | null> label="Edge" value={d.edge} className={field} onChange={(edge) => set({ edge })} options={[{ value: null, label: 'No Edge' }, { value: 'advantage', label: 'Advantage' }, { value: 'disadvantage', label: 'Disadvantage' }]} />
          <Input aria-label="Bonus" placeholder="±0" inputMode="numeric" value={d.bonus} onChange={(e) => set({ bonus: e.target.value })} className={field} />
        </div>
      )}
      {d.kind === 'speed' && <Input aria-label="Speed change (ft)" inputMode="numeric" value={d.feet} onChange={(e) => set({ feet: e.target.value })} className={field} />}
      {d.kind === 'condition' && <SelectField label="Condition" value={d.condition} className={field} onChange={(condition) => set({ condition })} options={[{ value: '', label: 'Pick One' }, ...rules.conditions.map((c) => ({ value: c, label: c }))]} />}
      {d.kind === 'note' && <Input aria-label="What it does" placeholder="Can’t make Opportunity Attacks" value={d.note} onChange={(e) => set({ note: e.target.value })} className={field} />}
      <div className="flex gap-1.5">
        <SelectField<EndKind> label="When it ends" value={d.end} className={cn(field, 'flex-1')} onChange={(end) => set({ end })} options={END_KINDS.map((k) => ({ value: k, label: END_LABEL[k] }))} />
        {d.end === 'rounds' && <Input aria-label="Rounds" inputMode="numeric" value={d.rounds} onChange={(e) => set({ rounds: e.target.value })} className={cn(field, 'w-14')} />}
      </div>
      {(needsSource || d.end === 'rounds') && (
        <SelectField<string | null> label="Caused by" value={d.source} className={field} onChange={(source) => set({ source })} options={[{ value: null, label: 'No One On The Board' }, ...others.map((t) => ({ value: t.id, label: `Caused By ${viewOf(t.id)?.name ?? t.name}` }))]} />
      )}
      <label className="flex items-center gap-2">
        <Checkbox checked={d.once} onCheckedChange={(v) => set({ once: v === true })} aria-label="Ends when used" /> Ends When Used (its next roll)
      </label>
      {gm && (
        <label className="flex items-center gap-2">
          <Checkbox checked={d.hidden} onCheckedChange={(v) => set({ hidden: v === true })} aria-label="Hidden from the players" /> Hidden From The Players
        </label>
      )}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="xs" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={d.kind === 'condition' && !d.condition}>
          {effect ? 'Save' : 'Add Effect'}
        </Button>
      </div>
    </form>
  );
}

/** One effect: what it does, who caused it, when it ends; Edit and End for whoever may. */
function EffectRow({ tokenId, e, may, gm, speaker, on }: { tokenId: string; e: ActiveEffect; may: boolean; gm: boolean; speaker: Speaker; on?: string }) {
  const [editing, setEditing] = useState(false);
  const token = useVault((s) => s.vault.tokens[tokenId]);
  useVault((s) => (token ? s.vault.playScenes[token.sceneId]?.combat : null));
  const ctx = contextOf(token?.sceneId);
  const due = hasEnded(e, ctx);
  const name = (id: string | null | undefined) => (id ? (viewOf(id)?.name ?? '') : '');
  return (
    <li data-effect={e.name} data-due={due ? 'true' : undefined} className={cn('flex flex-col gap-0.5 rounded-md border px-2 py-1', due && 'border-amber-500 bg-amber-400/10')}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
          {on && <span className="text-muted-foreground">{on}: </span>}
          {e.name}
          {e.hidden && <EyeOffIcon aria-label="Hidden from the players" className="ml-1 inline size-3 text-muted-foreground" />}
          {due && <span className="ml-1 rounded bg-amber-500 px-1 font-mono text-[9.5px] text-white uppercase">Due</span>}
        </span>
        {may && (
          <>
            <Popover open={editing} onOpenChange={setEditing}>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label={`Change ${e.name}`} title="Change it (its ending too: extend it)">
                  <PencilIcon />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72">
                <EffectForm tokenId={tokenId} effect={e} gm={gm} mineId={null} speaker={speaker} onDone={() => setEditing(false)} />
              </PopoverContent>
            </Popover>
            <Button variant={due ? 'default' : 'ghost'} size="xs" className="h-5 px-1.5 text-[11px]" aria-label={`End ${e.name}`} onClick={() => endEffect(tokenId, e.id)}>
              <XIcon /> End
            </Button>
          </>
        )}
      </div>
      <span className="text-[11px] text-muted-foreground">
        {[e.mods.map(modWords).join('; ') || e.text, e.sourceTokenId || e.sourceName ? `from ${e.sourceName || name(e.sourceTokenId)}` : ''].filter(Boolean).join(' · ')}
      </span>
      <span className="text-[11px] text-muted-foreground">{endWords(e, name, ctx)}</span>
      {turnBased(e.end) && !e.at && !due && <span className="sr-only">Outside a fight</span>}
    </li>
  );
}

/**
 * A token's effects (`compact`: a sheet's, with the effects its player
 * caused on other tokens below). Hidden ones only for the GM.
 */
export function EffectsList({ tokenId, speaker, access, compact = false }: { tokenId: string; speaker: Speaker; access: BoardAccess; compact?: boolean }) {
  const [adding, setAdding] = useState(false);
  const token = useVault((s) => s.vault.tokens[tokenId]);
  const world = useVault((s) => (token ? s.vault.worlds[token.worldId] : undefined));
  const tokens = useVault((s) => s.vault.tokens);
  const view = token && !token.deletedAt ? viewOf(tokenId) : undefined;
  if (!token || !view || !world) return null;
  const gm = access.gm;
  const shown = (token.effects ?? []).filter((e) => gm || (!e.hidden && !token.hidden));
  const mine = canMove(access, view);
  // On a sheet: what this player caused on others' tokens, to end it by hand.
  const caused = compact
    ? Object.values(tokens).flatMap((t) => (t.id !== tokenId && !t.deletedAt && t.sceneId === token.sceneId && (gm || !t.hidden) ? (t.effects ?? []).filter((e) => !e.hidden && e.by === speaker.accountId).map((e) => ({ t, e })) : []))
    : [];
  return (
    <section aria-label="Effects" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <span className={cn(compact ? 'font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase' : 'label')}>Effects</span>
        <span className="flex-1" />
        {(mine || gm) && (
          <Popover open={adding} onOpenChange={setAdding}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="xs" className="h-6 px-1.5 text-[11px]">
                <PlusIcon /> Add Effect
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              <EffectForm tokenId={tokenId} gm={gm} mineId={null} speaker={speaker} onDone={() => setAdding(false)} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      {shown.length || caused.length ? (
        <ul className="flex flex-col gap-1">
          {shown.map((e) => (
            <EffectRow key={e.id} tokenId={tokenId} e={e} may={mayChangeEffect(access, view, e)} gm={gm} speaker={speaker} />
          ))}
          {caused.map(({ t, e }) => (
            <EffectRow key={e.id} tokenId={t.id} e={e} may gm={gm} speaker={speaker} on={viewOf(t.id)?.name ?? t.name} />
          ))}
        </ul>
      ) : (
        <p className="text-[11.5px] text-muted-foreground">None. Add one by hand, or a hit puts one on (Sap, Slow, Vex).</p>
      )}
    </section>
  );
}
