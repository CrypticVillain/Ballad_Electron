import { useNavigate } from '@tanstack/react-router';
import { automates, tableRules } from '@/play/table/rules';
import { useVault } from '@/stores/vault';
import { AlertTriangleIcon, MessageSquareShareIcon, CircleIcon, CircleCheckIcon, CircleDotIcon, EyeIcon, GemIcon, HeartIcon, LockIcon, LockOpenIcon, MoonIcon, PencilIcon, PlusIcon, ShieldCheckIcon, SparklesIcon, SwordIcon, Trash2Icon, XIcon } from 'lucide-react';
import { createContext, Fragment, useContext, useEffect, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { rollAndShow, rollCheckWith, ROLL_HINT } from '@/components/tabletop/rolling';
import { Label } from '@/components/shared/bits';
import { confirmDelete } from '@/components/tabletop/Sharing';
import { SheetOwnerSelect } from '@/tabletop/members/Players';
import { HoverCard } from '@/components/shared/HoverCard';
import { ToolbarButton, ToolbarGroup } from '@/components/shared/Toolbar';
import { AREA, FIELD } from '@/components/shared/Field';
import { Hint } from '@/components/shared/Hint';
import { RowPicture, usePicturesByName } from '@/components/shared/Portrait';
import { SelectField } from '@/components/shared/SelectField';
import { TopBar } from '@/components/shared/TopBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { restore, trash, updateRecord } from '@/lib/actions';
import { natural, ABILITY_NAME, ATTUNEMENT_SLOTS, carriedWeight, COIN_NAME, coinsInGold, damage, featureSkillBonus, heal, initiative, modifier, passivePerception, saveBonus, signed, SKILLS, skillBonus, spellAttack, spellSaveDc } from '@/lib/tabletop';
import { hasThievesTools, THIEVES_TOOLS } from '@/lib/rulesets/building';
import { ABILITIES, COINS, type Ability, type Coin, type Item, type PlayerCharacter, type World } from '@/lib/model';
import { cn } from '@/lib/utils';
import { CharacterPlate } from './CharacterPlate';
import { HpBar } from './PartyScreen';
import { AttackDialog, ItemDialog, SpellDialog } from './SheetDialogs';
import { usePreferences } from '@/stores/preferences';
import { useUi } from '@/stores/ui';
import { FeaturesPanel } from './SheetPanels';
import { useItems, useSpells } from '@/lib/compendium';
import { slotChoices } from '@/lib/compendium/multiclass';
import { carryingCapacityOf } from '@/lib/rulesets/sheet';
import { isMulticlass } from '@/lib/multiclass';
import { HitDiceRow } from './HitDiceRow';
import { forPc, attackCard, bonusCard, checkCard, damageCard, deathSaveCard, hitCard, initiativeCard, itemCard, pcInitiative, saveCard, skillCard, spellCard, spellInfoCard, textCard, weaponCard, type Sent, type SheetOptions } from '@/play/sheet/cards';
import { critDice, splitDamage } from '@/play/sheet/rolls';
import { sheetAttack } from '@/play/sheet/tableRules';
import { rollOptions, PlayModeBar, PlayModeButton, PlayModeContext, usePlayMode, usePlayModeFor, type PlayMode } from '@/play/sheet/playMode';
import { useCharacterRuleset } from '@/lib/rulesets/hooks';
import { characterRulesetNow } from '@/lib/rulesets/now';
import { attackMastery } from '@/lib/rulesets/mastery';
import { mageArmorAc } from '@/lib/rulesets/warlock';
import { longRestBy, NO_LONG_REST } from '@/lib/rulesets/rest';
import { rageFeature, rageNote } from '@/lib/rulesets/fighting';
import { Switch } from '@/components/ui/switch';
import { combineEdges, withExhaustion, exhaustionLevel } from '@/lib/rulesets/conditions';
import { favoredRoll } from '@/lib/rulesets/ranger';
import { FavoredToggles, useFavoredArmed } from './RangerPicks';
import type { Ruleset } from '@/lib/rulesets';
import { WeaponMastery } from './WeaponMastery';
import { findByRuleset } from '@/lib/rulesets/lookup';

/**
 * CharacterSheet — a player character's sheet, laid out the way an online character sheet
 * is read at the table: who they are, the numbers you need every turn (AC,
 * initiative, speed, HP), the six abilities, saves and skills (proficiency
 * marks; click any bonus to roll it), attacks, spell slots and spells,
 * inventory, conditions, features and notes. Everything edits in place, and
 * Long Rest sets HP, slots and death saves back. `readOnly`: another player's
 * character, seen from Player view.
 */
/**
 * Whether the sheet takes typing in place. Locked (the default) its lists
 * change through their dialogs and the rest is played, not typed: hit points,
 * slots, uses, conditions, rolls. The lock in the top bar opens every field.
 */
export const SheetEditable = createContext(true);
export const useEditable = () => useContext(SheetEditable);

/** The top bar's lock: locked, the sheet is played; unlocked, every field is typed into. */
export function LockButton() {
  const unlocked = useUi((s) => s.sheetUnlocked);
  return (
    <ToolbarButton
      icon={unlocked ? LockOpenIcon : LockIcon}
      label={unlocked ? 'Unlocked' : 'Locked'}
      hint={unlocked ? 'Unlocked: every field is typed into. Click to lock.' : 'Locked: lists change through their dialogs. Click to type into every field.'}
      pressed={unlocked}
      onClick={() => useUi.getState().setSheetUnlocked(!unlocked)}
    />
  );
}

export function CharacterSheet({ pc, world, readOnly, crumb = 'Party' }: { pc: PlayerCharacter; world: World; readOnly?: boolean; crumb?: string }) {
  const rules = useCharacterRuleset(pc);
  const navigate = useNavigate();
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  const prof = rules.proficiencyBonus(pc.level);
  const down = pc.hp.current === 0;

  const unlocked = useUi((s) => s.sheetUnlocked);
  const play = usePlayModeFor(pc).value;
  const remove = () =>
    confirmDelete({
      noun: 'Character',
      name: pc.name || 'This Character',
      area: 'tabletop:party',
      extra: 'Their sheet goes from the party.',
      remove: () => {
        trash('pcs', pc.id);
        return () => restore('pcs', pc.id);
      },
      after: () => void navigate({ to: '/party' }),
    });


  return (
    <main data-surface="page" className="flex min-w-0 flex-1 flex-col bg-background">
      <TopBar crumbs={[crumb, pc.name || 'Unnamed Character']}>
        {readOnly ? (
          <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
            <EyeIcon className="size-3.5" /> Read Only · {pc.player || 'Another Player'}’s Sheet
          </span>
        ) : (
          <>
            <span className="hidden font-mono text-[11px] whitespace-nowrap text-muted-foreground @7xl/topbar:inline">{ROLL_HINT}</span>
            {/* The GM's party sheet: which account plays them (tabletop/members). */}
            {!pc.mine && <SheetOwnerSelect pc={pc} world={world} />}
            <ToolbarGroup label="Sheet">
              <LockButton />
              <PlayModeButton pc={pc} />
              <ToolbarButton icon={MoonIcon} label="Long Rest" hint="Long rest: hit points, slots, uses and death saves back" onClick={() => takeLongRest(pc, play, rules)} />
              <ToolbarButton icon={SparklesIcon} label={rules.play.inspiration.label} hint={`${rules.play.inspiration.label}: ${pc.inspiration ? 'on. Click to spend it.' : 'off. Click to give it.'} ${rules.play.inspiration.text}`} pressed={pc.inspiration} onClick={() => set({ inspiration: !pc.inspiration })} />
              <ToolbarButton icon={Trash2Icon} label="Delete" hint="Delete Character" tone="destructive" onClick={remove} />
            </ToolbarGroup>
          </>
        )}
      </TopBar>

      {!readOnly && <PlayModeBar pc={pc} />}
      {/* Another player's sheet: every field and roll disabled at once. */}
      <PlayModeContext.Provider value={readOnly ? null : play}>
      <SheetEditable.Provider value={!readOnly && unlocked}>
      <fieldset disabled={readOnly} className="@container min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 px-7 pt-6 pb-10">
          {/* Who they are. */}
          <CharacterPlate pc={pc} set={set} eyebrow={<span className="shrink-0">{world.name || 'Untitled Campaign'} ·</span>} inspiration={false} />

          {/* Every turn's numbers. */}
          {/* Narrower (the dice pinned beside it): hit points get a row of their own, and the third column goes below. */}
          <section className="grid grid-cols-5 gap-3 @5xl:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,2.4fr)]">
            <Stat label="Armor Class">
              <NumberInput label="Armor class" value={pc.ac} onChange={(ac) => set({ ac })} className="font-display text-[30px] font-black" />
            </Stat>
            <Stat label="Initiative">
              <RollValue bonus={initiative(pc)} label={`${pc.name || 'Character'} · Initiative`} big card={(o) => initiativeCard(pc.name, pcInitiative(pc), forPc(pc, o, rules))} />
            </Stat>
            <Stat label="Speed">
              <span className="flex items-baseline gap-1">
                <NumberInput label="Speed" value={pc.speed} step={5} onChange={(speed) => set({ speed })} className="w-14 font-display text-[30px] font-black" />
                <span className="font-mono text-[11px] text-muted-foreground">ft.</span>
              </span>
            </Stat>
            <Stat label="Proficiency">
              <span className="font-display text-[30px] leading-none font-black">{signed(prof)}</span>
            </Stat>
            <Stat label="Passive Perception">
              <span className="font-display text-[30px] leading-none font-black">{passivePerception(pc)}</span>
            </Stat>
            <div className="col-span-5 @5xl:col-span-1">
              <HitPointsCard pc={pc} />
            </div>
          </section>

          {down && <DeathSaves pc={pc} />}

          <div className="grid grid-cols-2 items-start gap-4 @5xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.25fr)]">
            {/* Abilities and saves. */}
            <div className="flex flex-col gap-4">
              <Card title="Abilities">
                <div className="grid grid-cols-3 gap-2">
                  {ABILITIES.map((ability) => (
                    <div key={ability} className="flex flex-col items-center gap-1 rounded-xl border bg-muted/40 px-2 py-2.5">
                      <span className="label max-w-full truncate text-[9.5px]">{ABILITY_NAME[ability]}</span>
                      <AbilityCheckValue pc={pc} ability={ability} rules={rules} />
                      <NumberInput
                        label={`${ABILITY_NAME[ability]} score`}
                        value={pc.abilities[ability]}
                        min={1}
                        max={30}
                        onChange={(score) => set({ abilities: { ...pc.abilities, [ability]: score } })}
                        className="w-12 rounded-full border bg-background text-center font-mono text-[12px]"
                      />
                    </div>
                  ))}
                </div>
              </Card>
              <SavesCard pc={pc} />
            </div>

            {/* Skills. */}
            <SkillsCard pc={pc} />

            <div className="col-span-2 flex flex-col gap-4 @5xl:col-span-1">
              <Attacks pc={pc} />
              <Spells pc={pc} />
              <ConditionsCard pc={pc} />
            </div>
          </div>

          <InventoryPanel pc={pc} />
          <div className="grid grid-cols-3 gap-4">
            <FeaturesPanel pc={pc} />
            <ProficienciesCard pc={pc} rows={8} />
            <Card title="Notes">
              <Textarea aria-label="Notes" rows={8} value={pc.notes} placeholder="Backstory, bonds, the debt they owe…" onChange={(e) => set({ notes: e.target.value })} className={cn(AREA, 'resize-y text-[13px] leading-relaxed')} />
            </Card>
          </div>
        </div>
      </fieldset>
      </SheetEditable.Provider>
      </PlayModeContext.Provider>
    </main>
  );
}

/** Hit points: current / max, temporary, and a box to apply damage or healing. */
export function HitPointsCard({ pc }: { pc: PlayerCharacter }) {
  const [amount, setAmount] = useState('');
  const value = Math.max(0, Number(amount) || 0);
  const apply = (kind: 'damage' | 'heal') => {
    if (!value) return;
    const hp = kind === 'damage' ? damage(pc.hp, value) : heal(pc.hp, value);
    // Back on their feet: the death saves reset.
    updateRecord('pcs', pc.id, { hp, ...(kind === 'heal' && hp.current > 0 ? { deathSaves: { successes: 0, failures: 0 } } : {}) });
    setAmount('');
  };
  return (
    <section data-slot="card" className="flex flex-col gap-2 rounded-2xl border px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <Label>Hit Points</Label>
        <span className="flex items-baseline gap-1 font-mono text-[11px] text-muted-foreground">
          Temp
          <NumberInput play label="Temporary hit points" value={pc.hp.temp} onChange={(temp) => updateRecord('pcs', pc.id, { hp: { ...pc.hp, temp } })} className="w-10 text-right text-foreground" />
        </span>
      </div>
      <div className="flex items-end gap-3">
        <span className="flex items-baseline gap-1">
          <NumberInput play label="Current hit points" value={pc.hp.current} max={pc.hp.max} onChange={(current) => updateRecord('pcs', pc.id, { hp: { ...pc.hp, current } })} className="w-[64px] text-right font-display text-[34px] font-black" />
          <span className="font-display text-[20px] font-black text-muted-foreground">/</span>
          <NumberInput label="Max hit points" value={pc.hp.max} min={1} onChange={(max) => updateRecord('pcs', pc.id, { hp: { ...pc.hp, max, current: Math.min(pc.hp.current, max) } })} className="w-12 font-display text-[20px] font-black text-muted-foreground" />
        </span>
        <div className="flex flex-1 items-center gap-1.5">
          <Input aria-label="Amount" type="number" min={0} value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply('damage')} className={cn(FIELD, 'h-8 w-16 font-mono text-[13px]')} />
          <Button variant="outline" size="sm" className="h-8 text-destructive" disabled={!value} onClick={() => apply('damage')}>
            <SwordIcon /> Damage
          </Button>
          <Button variant="outline" size="sm" className="h-8" disabled={!value} onClick={() => apply('heal')}>
            <HeartIcon /> Heal
          </Button>
        </div>
      </div>
      <HpBar current={pc.hp.current} max={pc.hp.max} />
      <HitDiceRow pc={pc} />
    </section>
  );
}

export function DeathSaves({ pc }: { pc: PlayerCharacter }) {
  const play = usePlayMode();
  const set = (deathSaves: PlayerCharacter['deathSaves']) => updateRecord('pcs', pc.id, { deathSaves });
  const row = (kind: 'successes' | 'failures') => (
    <span className="flex items-center gap-1.5">
      <span className="w-20 font-mono text-[11px] text-muted-foreground uppercase">{kind}</span>
      {[1, 2, 3].map((n) => (
        <button
          key={n}
          type="button"
          aria-label={`${kind} ${n}`}
          onClick={() => set({ ...pc.deathSaves, [kind]: pc.deathSaves[kind] >= n ? n - 1 : n })}
          className={cn('size-5 rounded-full border-2', pc.deathSaves[kind] >= n && (kind === 'successes' ? 'border-online bg-online' : 'border-destructive bg-destructive'))}
        />
      ))}
    </span>
  );
  return (
    <section className="flex flex-wrap items-center gap-6 rounded-2xl border border-destructive/60 bg-destructive/5 px-5 py-3">
      <Label className="text-destructive">Down · Death Saves</Label>
      {row('successes')}
      {row('failures')}
      <Button variant="outline" size="sm" onClick={() => (play ? play.send(deathSaveCard(pc)) : rollAndShow('d20', `${pc.name || 'Character'} · Death Save`))}>
        Roll Death Save
      </Button>
      <span className="text-[12.5px] text-muted-foreground">
        {pc.deathSaves.successes >= 3 ? 'Stable.' : pc.deathSaves.failures >= 3 ? 'Dead.' : '10 or higher succeeds; a natural 20 brings them back with 1 HP.'}
      </span>
    </section>
  );
}

export function Attacks({ pc }: { pc: PlayerCharacter }) {
  const set = (attacks: PlayerCharacter['attacks']) => updateRecord('pcs', pc.id, { attacks });
  const editable = useEditable();
  const play = usePlayMode();
  const compendium = useItems();
  const rules = useCharacterRuleset(pc);
  const [dialog, setDialog] = useState<{ index?: number } | null>(null);
  const remove = (i: number) => {
    const had = pc.attacks;
    confirmDelete({ noun: 'Attack', verb: 'Remove', name: had[i]?.name || 'This Attack', area: 'tabletop:party', remove: () => (set(had.filter((_, j) => j !== i)), () => set(had)) });
  };
  return (
    <Card
      title="Attacks"
      action={<AddButton label="Add attack" onClick={() => setDialog({})} />}
    >
      {pc.attacks.length ? (
        <ul className="flex flex-col">
          {pc.attacks.map((attack, i) => (
            <li key={i} className="group/row flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/60 py-2 first:border-t-0">
              {editable ? (
                <>
                  <input aria-label="Attack" value={attack.name} placeholder="Longbow" onChange={(e) => set(pc.attacks.map((a, j) => (j === i ? { ...a, name: e.target.value } : a)))} className="min-w-[6rem] flex-1 bg-transparent text-[13.5px] outline-none" />
                  <NumberInput label="To-hit bonus" value={attack.bonus} min={-10} max={30} onChange={(bonus) => set(pc.attacks.map((a, j) => (j === i ? { ...a, bonus } : a)))} className="w-8 text-center font-mono text-[11px] text-muted-foreground" />
                  <input aria-label="Damage" value={attack.damage} placeholder="1d8+3" onChange={(e) => set(pc.attacks.map((a, j) => (j === i ? { ...a, damage: e.target.value } : a)))} className="w-16 bg-transparent font-mono text-[12px] outline-none" />
                </>
              ) : (
                <span className="flex min-w-[6rem] flex-1 flex-col">
                  <span className="truncate text-[13.5px] font-medium">{attack.name || 'Unnamed Attack'}</span>
                  <span className="font-mono text-[11px] break-words text-muted-foreground">
                    {signed(attack.bonus)} to hit{attack.damage ? ` · ${attack.damage}` : ''}
                  </span>
                </span>
              )}
              <AttackButtons pc={pc} attack={attack} info={play ? findByRuleset(compendium, attack.name, rules) : undefined} />
              <RowActions name={attack.name || 'attack'} onEdit={() => setDialog({ index: i })} onRemove={() => remove(i)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">No attacks yet.</p>
      )}
      <WeaponMastery pc={pc} />
      {dialog && <AttackDialog pc={pc} index={dialog.index} onClose={() => setDialog(null)} />}
    </Card>
  );
}

/**
 * An attack's rolls, as buttons: Attack (to hit, then its damage, doubled on
 * a natural 20), Hit (to hit alone) and Dmg (damage alone, once it's hit:
 * after a Hit's natural 20, doubled; at the table it joins the Hit's card).
 * In Play Mode they roll at the table, with the rules at the table on them
 * as Play's own Sheet puts them (play/sheet/tableRules sheetAttack: fighting
 * styles, Rage, the pact weapon, Great Weapon Fighting, Savage Attacker, a
 * mastery), and the weapon can be linked in the chat (what it is and does,
 * nothing rolled).
 */
/** Each attack's last Hit rolled here (not at the table): a natural 20 doubles the Dmg that follows. */
const lastHits = new Map<string, { crit: boolean; at: number }>();

export function AttackButtons({ pc, attack, info }: { pc: PlayerCharacter; attack: PlayerCharacter['attacks'][number]; info?: Parameters<typeof weaponCard>[2] }) {
  const play = usePlayMode();
  const rules = useCharacterRuleset(pc);
  // Settings → Dice: Dmg after a Hit's natural 20 is doubled (and joins its card at the table), or is a roll of its own.
  const linked = usePreferences((s) => s.linkHitDamage);
  // At the table: its rules (Table Settings → Features Add To Rolls adds them, else the card says to), as Play's Sheet has them.
  const items = useItems();
  const table = tableRules(useVault((s) => (pc.worldId ? s.vault.worlds[pc.worldId] : undefined)));
  const itemInfo = (n: string) => findByRuleset(items, n, rules);
  const atTable = () => sheetAttack(attack, { rules, pc, info: itemInfo(attack.name), item: itemInfo, auto: automates(table, 'autoFeatures'), autoGwf: automates(table, 'autoGreatWeapon') });
  const name = attack.name || 'Attack';
  const dice = splitDamage(attack.damage).dice;
  const both = (e: ReactMouseEvent) => {
    const o = rollOptions(e);
    if (play) {
      const { attack: a, decorate } = atTable();
      return play.send(decorate(attackCard(pc.name, a, forPc(pc, o, rules), undefined, undefined, attackMastery(rules, pc, attack))));
    }
    const hit = attack.bonus !== 0 ? rollCheckWith(attack.bonus, `${name} · To Hit`, o.mode) : null;
    const crit = Boolean(hit && natural(hit) === 20);
    if (dice) rollAndShow(crit ? critDice(dice) : attack.damage, `${name} · ${crit ? 'Critical Damage' : 'Damage'}`);
  };
  const key = `${pc.id}:${name}`;
  const hit = (e: ReactMouseEvent) => {
    const o = rollOptions(e);
    if (play) {
      const { attack: a, decorate } = atTable();
      return play.send(decorate(hitCard(pc.name, a, forPc(pc, o, rules)), false));
    }
    const r = rollCheckWith(attack.bonus, `${name} · To Hit`, o.mode);
    if (r) lastHits.set(key, { crit: natural(r) === 20, at: Date.now() });
  };
  const damage = (e: ReactMouseEvent) => {
    // In Play Mode the table pairs it with the Hit (and doubles a crit's dice); here, the sheet does.
    if (play) {
      const { attack: a, decorate } = atTable();
      return play.send(decorate(damageCard(pc.name, a, rollOptions(e, false))));
    }
    const last = lastHits.get(key);
    lastHits.delete(key);
    const crit = Boolean(linked && last?.crit && Date.now() - last.at < 10 * 60_000);
    rollAndShow(crit && dice ? critDice(dice) : attack.damage, `${name} · ${crit ? 'Critical Damage' : 'Damage'}`);
  };
  const where = play ? ' at the table' : '';
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      <Hint label={`Roll to hit, then damage${where} (a natural 20 doubles the damage dice)`}>
        <Button size="xs" aria-label={`Attack with ${name}`} onClick={both}>
          <SwordIcon /> Attack
        </Button>
      </Hint>
      <Hint label={`Roll to hit only${where} (${signed(attack.bonus)})`}>
        <Button variant="outline" size="xs" aria-label={`Roll ${name} to hit`} onClick={hit}>
          Hit
        </Button>
      </Hint>
      <Hint label={dice ? `Roll damage only${where} (${attack.damage}${linked ? '; doubled after a natural 20 on Hit' : ''})` : 'No damage on it'}>
        <Button variant="outline" size="xs" aria-label={`Roll ${name} damage`} disabled={!dice} onClick={damage}>
          Dmg
        </Button>
      </Hint>
      {play && <SendToTableButton label={name} onClick={() => play.send(weaponCard(play.who, attack, info))} />}
    </span>
  );
}

/** A row's Edit (its dialog) and Remove (after a confirmation), shown on hover. */
export function RowActions({ name, onEdit, onRemove }: { name: string; onEdit: () => void; onRemove: () => void }) {
  return (
    <span className="flex shrink-0 gap-0.5 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100">
      <Hint label="Edit">
        <Button variant="ghost" size="icon-xs" aria-label={`Edit ${name}`} onClick={onEdit}>
          <PencilIcon />
        </Button>
      </Hint>
      <Hint label="Remove">
        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} onClick={onRemove}>
          <XIcon />
        </Button>
      </Hint>
    </span>
  );
}

export function Spells({ pc }: { pc: PlayerCharacter }) {
  const rules = useCharacterRuleset(pc);
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  const levels = pc.slots.map((slot, i) => ({ level: i + 1, max: slot[0], used: slot[1] })).filter((s) => s.max > 0 || s.level <= 3);
  const setSlot = (level: number, slot: [number, number]) => set({ slots: pc.slots.map((s, i) => (i === level - 1 ? slot : s)) });
  const editable = useEditable();
  const play = usePlayMode();
  const compendium = useSpells();
  const spellPictures = usePicturesByName('spells');
  const [dialog, setDialog] = useState<{ index?: number } | null>(null);
  const dc = spellSaveDc(pc);
  const attack = spellAttack(pc);
  const multi = isMulticlass(pc);
  const casters = multi ? rules.multiclass.castersOf(pc) : [];
  const infoOf = (name: string) => findByRuleset(compendium, name, rules);
  return (
    <Card title="Spell Slots & Spells" action={<AddButton label="Add spell" onClick={() => setDialog({})} />}>
      {/* A multiclass character casts each class's spells with its own ability. */}
      {multi && (
        <ul aria-label="Spellcasting" className="flex flex-col rounded-xl border bg-muted/30 px-3">
          {casters.map((c) => (
            <li key={c.name} aria-label={`${c.name} spellcasting`} className="flex items-center gap-5 border-t border-border/60 py-2 first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="label text-[9.5px]">{c.name}</span>
                <span className="text-[13px] font-semibold">{ABILITY_NAME[c.ability]}</span>
              </span>
              <span className="flex flex-col items-center gap-1">
                <span aria-label={`${c.name} spell save DC`} className="font-display text-[22px] leading-none font-black">
                  {c.dc}
                </span>
                <span className="label text-[9px]">Save DC</span>
              </span>
              <span className="flex flex-col items-center gap-1">
                <RollValue bonus={c.attack} label={`${pc.name || 'Character'} · ${c.name} Spell Attack`} big />
                <span className="label text-[9px]">Spell Attack</span>
              </span>
            </li>
          ))}
          {!casters.length && <li className="py-2 text-[12.5px] text-muted-foreground">None of their classes casts spells yet.</li>}
        </ul>
      )}
      {(!multi || editable) && (
      <div className="flex items-center gap-5 rounded-xl border bg-muted/30 px-3 py-2">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="label text-[9.5px]">{multi ? 'Casting Ability For Other Spells' : 'Casting Ability'}</span>
          {editable ? (
            <SelectField
              label="Spellcasting ability"
              variant="inline"
              value={pc.spellcasting ?? null}
              onChange={(spellcasting) => set({ spellcasting })}
              options={[{ value: null as Ability | null, label: 'None' }, ...ABILITIES.map((a) => ({ value: a as Ability | null, label: ABILITY_NAME[a] }))]}
              className="text-[13px] font-semibold"
            />
          ) : (
            <span className="text-[13px] font-semibold">{pc.spellcasting ? ABILITY_NAME[pc.spellcasting] : 'None'}</span>
          )}
        </span>
        {!multi && dc !== null && attack !== null && (
          <>
            <span className="flex flex-col items-center gap-1">
              <span className="font-display text-[26px] leading-none font-black">{dc}</span>
              <span className="label text-[9px]">Save DC</span>
            </span>
            <span className="flex flex-col items-center gap-1">
              <RollValue bonus={attack} label={`${pc.name || 'Character'} · Spell Attack`} big />
              <span className="label text-[9px]">Spell Attack</span>
            </span>
          </>
        )}
      </div>
      )}
      <div className="flex flex-col gap-1.5">
        {pc.pact && (
          <div role="group" aria-label="Pact Magic" className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 px-2 py-1.5">
            <span className="font-mono text-[11px] text-muted-foreground">PACT MAGIC · LVL {pc.pact.level}</span>
            <span className="flex flex-1 gap-1">
              {Array.from({ length: pc.pact.max }, (_, n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`Pact Magic slot ${n + 1}${n < pc.pact!.used ? ', used' : ''}`}
                  onClick={() => set({ pact: { ...pc.pact!, used: n < pc.pact!.used ? n : n + 1 } })}
                  className={cn('size-4 rounded-[4px] border-2 border-primary', n < pc.pact!.used ? 'bg-transparent opacity-50' : 'bg-primary')}
                />
              ))}
            </span>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={!pc.pact.used} onClick={() => set({ pact: { ...pc.pact!, used: 0 } })}>
              Short Rest: Restore
            </Button>
          </div>
        )}
        {levels.map(({ level, max, used }) => (
          <div key={level} className="flex items-center gap-2">
            <span className="w-10 font-mono text-[11px] text-muted-foreground">LVL {level}</span>
            <span className="flex flex-1 gap-1">
              {Array.from({ length: max }, (_, n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`Level ${level} slot ${n + 1}${n < used ? ', used' : ''}`}
                  onClick={() => setSlot(level, [max, n < used ? n : n + 1])}
                  className={cn('size-4 rounded-[4px] border-2 border-primary', n < used ? 'bg-transparent opacity-50' : 'bg-primary')}
                />
              ))}
              {!max && <span className="text-[12px] text-muted-foreground">None</span>}
            </span>
            {editable && <NumberInput label={`Level ${level} slots`} value={max} min={0} max={9} onChange={(m) => setSlot(level, [m, Math.min(used, m)])} className="w-8 text-center font-mono text-[11px]" />}
          </div>
        ))}
        <Button variant="ghost" size="xs" className="self-start text-muted-foreground" onClick={() => set({ slots: pc.slots.map(([max]) => [max, 0] as [number, number]), ...(pc.pact ? { pact: { ...pc.pact, used: 0 } } : {}) })}>
          Long Rest: Restore Slots
        </Button>
      </div>
      {pc.spells.length > 0 && (
        <ul className="flex flex-col border-t pt-2">
          {[...pc.spells.entries()]
            .sort(([, a], [, b]) => a.level - b.level)
            .map(([i, spell]) => (
              <li key={i} className="group/row flex items-center gap-2 py-1">
                <Hint label={spell.prepared ? 'Prepared' : 'Not prepared'}>
                  <button type="button" aria-label="Prepared" onClick={() => set({ spells: pc.spells.map((s, j) => (j === i ? { ...s, prepared: !s.prepared } : s)) })} className="text-primary">
                    {spell.prepared ? <CircleCheckIcon className="size-4" /> : <CircleIcon className="size-4 text-muted-foreground" />}
                  </button>
                </Hint>
                {editable ? (
                  <>
                    <input aria-label="Spell" value={spell.name} placeholder="Hunter’s Mark" onChange={(e) => set({ spells: pc.spells.map((s, j) => (j === i ? { ...s, name: e.target.value } : s)) })} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
                    <SelectField
                      label="Spell level"
                      variant="inline"
                      align="end"
                      value={spell.level}
                      onChange={(level) => set({ spells: pc.spells.map((s, j) => (j === i ? { ...s, level } : s)) })}
                      options={Array.from({ length: 10 }, (_, l) => ({ value: l, label: l === 0 ? 'Cantrip' : `Level ${l}` }))}
                      className="font-mono text-[11px] text-muted-foreground"
                    />
                  </>
                ) : (
                  <>
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <RowPicture image={spellPictures.get(spell.name.trim().toLowerCase())} className="ml-0 size-5 rounded" />
                      <span className="truncate text-[13px]">{spell.name || 'Unnamed Spell'}</span>
                    </span>
                    {multi && rules.multiclass.spellClass(pc, spell, infoOf(spell.name)) && <span className="font-mono text-[10.5px] text-muted-foreground uppercase">{rules.multiclass.spellClass(pc, spell, infoOf(spell.name))!.className}</span>}
                    <span className="font-mono text-[11px] text-muted-foreground">{spell.level === 0 ? 'Cantrip' : `Level ${spell.level}`}</span>
                  </>
                )}
                {play && <CastButton pc={pc} spell={spell} info={infoOf(spell.name)} play={play} />}
                {!play && /^mage armor$/i.test(spell.name.trim()) && <MageArmorOffer pc={pc} />}
                {play && <SendToTableButton label={spell.name || 'the spell'} onClick={() => play.send(spellInfoCard(pc, spell.name, infoOf(spell.name), spell.className, rules))} />}
                <RowActions name={spell.name || 'spell'} onEdit={() => setDialog({ index: i })} onRemove={() => {
                    const had = pc.spells;
                    confirmDelete({ noun: 'Spell', verb: 'Remove', name: spell.name || 'This Spell', area: 'tabletop:party', extra: `It comes off ${pc.name || 'the character'}’s spells.`, remove: () => (set({ spells: had.filter((_, j) => j !== i) }), () => set({ spells: had })) });
                  }} />
              </li>
            ))}
        </ul>
      )}
      {dialog && <SpellDialog pc={pc} index={dialog.index} onClose={() => setDialog(null)} />}
    </Card>
  );
}

/**
 * Mage Armor on the sheet outside Play: the Armor Class it gives them cast on
 * themselves (13 + Dex, unarmored), offered (Use As Your Armor Class), as
 * Play's chat offers it. Never set by itself: it may be on someone else.
 */
function MageArmorOffer({ pc }: { pc: PlayerCharacter }) {
  const ac = mageArmorAc(pc);
  if (!ac || ac === pc.ac) return null;
  return (
    <Hint label={`Cast Mage Armor on yourself: Armor Class ${pc.ac} → ${ac} while it lasts (13 + Dex, unarmored). Tick its slot too.`}>
      <Button variant="outline" size="xs" aria-label={`Mage Armor: Use As Your Armor Class (${ac})`} onClick={() => {
        const before = pc.ac;
        updateRecord('pcs', pc.id, { ac });
        toast('Mage Armor', { description: `Armor Class ${before} → ${ac}.`, action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, { ac: before }) } });
      }}>
        <ShieldCheckIcon /> AC {ac}
      </Button>
    </Hint>
  );
}

/** Play Mode: casts a spell at the table, with the lowest slot it can take that's left (a cantrip, none). */
function CastButton({ pc, spell, info, play }: { pc: PlayerCharacter; spell: PlayerCharacter['spells'][number]; info: Parameters<typeof spellCard>[2]; play: PlayMode }) {
  const rules = useCharacterRuleset(pc);
  const level = info?.level ?? spell.level;
  const choice = level === 0 ? undefined : slotChoices(pc, level)[0];
  const slot = level === 0 ? 0 : (choice?.level ?? null);
  const name = spell.name || 'the spell';
  return (
    <Hint label={slot === null ? 'No slots left for it' : slot === 0 ? `Cast ${name} at the table` : `Cast ${name} at the table, with a level ${slot} ${choice?.pact ? 'Pact Magic slot' : 'slot'}`}>
      <Button variant="outline" size="xs" aria-label={`Cast ${name}`} disabled={slot === null} onClick={(e) => slot !== null && play.send(spellCard(pc, spell.name, info, slot, rollOptions(e), undefined, { className: spell.className, pact: choice?.pact, rules }))}>
        {slot === null ? 'No Slots' : slot === 0 ? 'Cast' : `Cast L${slot}`}
      </Button>
    </Hint>
  );
}

/** Conditions: click to set or clear one. */
/**
 * Conditions: click to set or clear one, hover for what it does. The ones the
 * character has are spelled out above the buttons in red, so they aren't missed.
 * A spell they're concentrating on (Play marks it when they cast one) shows
 * here too, to end it.
 */
export function ConditionsCard({ pc }: { pc: PlayerCharacter }) {
  const rules = useCharacterRuleset(pc);
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  const active = rules.conditions.filter((c) => pc.conditions.includes(c));
  const exhaustion = exhaustionLevel(pc, rules.exhaustion.max);
  return (
    <Card title="Conditions" meta={active.length ? `${active.length} Active` : undefined}>
      <div role="status" aria-live="polite" className={cn('flex flex-col gap-1.5 rounded-xl border px-3 py-2', active.length ? 'border-destructive/50 bg-destructive/8' : 'border-dashed')}>
        {active.length ? (
          active.map((condition) => (
            <p key={condition} className="flex gap-2 text-[12.5px] leading-snug text-destructive">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>
                <b>{condition === 'Exhaustion' ? `Exhaustion ${exhaustion}` : condition}.</b>{' '}
                {condition === 'Exhaustion' ? (exhaustion >= rules.exhaustion.max ? 'Dead.' : `${(rules.exhaustion.d20Penalty(1) ? [rules.exhaustion.levels[exhaustion - 1]] : rules.exhaustion.levels.slice(0, exhaustion)).join('; ')}. ${rules.exhaustion.halvesHpMax(exhaustion) ? `Hit point maximum halved (${Math.floor(pc.hp.max / 2)}). ` : ''}A long rest removes one level.`) : rules.conditionText[condition]}
              </span>
            </p>
          ))
        ) : (
          <p className="text-[12.5px] text-muted-foreground">No conditions. Hover one to read what it does.</p>
        )}
      </div>
      {pc.concentrating && (
        <div aria-label="Concentration" className="flex items-center gap-2 rounded-xl bg-sky-500/10 px-3 py-1.5 text-[12.5px] text-sky-700 dark:text-sky-300">
          <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-sky-500 text-[9px] font-bold text-white">C</span>
          <span className="min-w-0 flex-1">
            Concentrating on <b>{pc.concentrating}</b>
          </span>
          <Button variant="ghost" size="xs" onClick={() => set({ concentrating: null })}>
            End
          </Button>
        </div>
      )}
      {rageFeature(pc.traits) && (
        <label aria-label="Rage" className={cn('flex items-start gap-2 rounded-xl px-3 py-1.5 text-[12.5px]', pc.raging ? 'bg-orange-500/12 text-orange-800 dark:text-orange-300' : 'border border-dashed text-muted-foreground')}>
          <Switch checked={Boolean(pc.raging)} onCheckedChange={(on) => set({ raging: on })} aria-label="Raging" className="mt-0.5" />
          <span className="min-w-0 flex-1">
            <b>Raging</b>
            {pc.raging ? ` · ${rageNote(rules, pc)}` : ' · Off. Using Rage in Play turns it on; a rest ends it.'}
          </span>
        </label>
      )}
      <div className="flex flex-wrap gap-1.5">
        {rules.conditions.map((condition) => {
          const on = pc.conditions.includes(condition);
          return (
            <HoverCard
              key={condition}
              title={condition}
              trigger={
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => set(condition === 'Exhaustion' ? withExhaustion(pc, on ? 0 : 1, rules.exhaustion.max) : { conditions: on ? pc.conditions.filter((c) => c !== condition) : [...pc.conditions, condition] })}
                  className={cn('h-7 rounded-full border px-2.5 text-[12px] text-muted-foreground hover:text-foreground', on && 'border-destructive bg-destructive/12 font-medium text-destructive hover:text-destructive')}
                >
                  {condition}
                </button>
              }
            >
              <p className="text-[12.5px] leading-normal">{rules.conditionText[condition]}</p>
              <p className="border-t pt-1.5 text-[11.5px] text-muted-foreground">{on ? 'Click to clear it.' : 'Click to set it.'}</p>
            </HoverCard>
          );
        })}
      </div>
      <div aria-label="Exhaustion" className="flex items-center gap-1.5 text-[12.5px]">
        <span className="text-muted-foreground">Exhaustion Level</span>
        <Button variant="outline" size="icon-xs" aria-label="Less exhaustion" disabled={!exhaustion} onClick={() => set(withExhaustion(pc, exhaustion - 1, rules.exhaustion.max))}>
          −
        </Button>
        <span aria-label="Exhaustion level" className={cn('w-4 text-center font-mono', exhaustion > 0 && 'font-bold text-destructive')}>
          {exhaustion}
        </span>
        <Button variant="outline" size="icon-xs" aria-label="More exhaustion" disabled={exhaustion >= rules.exhaustion.max} onClick={() => set(withExhaustion(pc, exhaustion + 1, rules.exhaustion.max))}>
          +
        </Button>
        <span className="text-[11.5px] text-muted-foreground">of {rules.exhaustion.max}</span>
      </div>
    </Card>
  );
}

export function ProficienciesCard({ pc, rows = 5 }: { pc: PlayerCharacter; rows?: number }) {
  return (
    <Card title="Proficiencies & Training">
      <Textarea
        aria-label="Proficiencies and training"
        readOnly={!useEditable()}
        rows={rows}
        value={pc.proficiencies ?? ''}
        placeholder="Armor, weapons, tools, languages…"
        onChange={(e) => updateRecord('pcs', pc.id, { proficiencies: e.target.value })}
        className={cn(AREA, 'resize-y text-[13px] leading-relaxed')}
      />
    </Card>
  );
}

const COIN_TINT: Record<Coin, string> = { cp: 'bg-[#b87333]', sp: 'bg-[#c4c7cc]', ep: 'bg-[#d6cc95]', gp: 'bg-[#e3b437]', pp: 'bg-[#eceae6] ring-1 ring-border' };

/**
 * Inventory: coins (and their worth in gold), the weight carried against
 * Strength × 15 lb (by size; Powerful Build counts one larger), magic items attuned (three at most), then the equipment:
 * what's worn or in hand first, the backpack after.
 */
export function InventoryPanel({ pc }: { pc: PlayerCharacter }) {
  const setItems = (inventory: Item[]) => updateRecord('pcs', pc.id, { inventory });
  const change = (i: number, changes: Partial<Item>) => setItems(pc.inventory.map((it, j) => (j === i ? { ...it, ...changes } : it)));
  const currency: Record<Coin, number> = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...pc.currency };
  const weight = carriedWeight(pc.inventory);
  const capacity = carryingCapacityOf(pc);
  const attuned = pc.inventory.filter((it) => it.attuned).length;
  const rows = [...pc.inventory.entries()];
  const groups = [
    { title: 'Equipped', rows: rows.filter(([, it]) => it.equipped) },
    { title: 'Backpack', rows: rows.filter(([, it]) => !it.equipped) },
  ];
  const columns = 'grid grid-cols-[24px_minmax(0,1fr)_44px_58px_24px_minmax(0,0.9fr)_44px] items-center gap-2';
  const editable = useEditable();
  const play = usePlayMode();
  const compendium = useItems();
  const rules = useCharacterRuleset(pc);
  const itemPictures = usePicturesByName('items');
  const [dialog, setDialog] = useState<{ index?: number } | null>(null);
  const remove = (i: number) => {
    const had = pc.inventory;
    confirmDelete({ noun: 'Item', verb: 'Remove', name: had[i]?.name || 'This Item', area: 'tabletop:party', extra: `It comes out of ${pc.name || 'the character'}’s inventory.`, remove: () => (setItems(had.filter((_, j) => j !== i)), () => setItems(had)) });
  };

  return (
    <Card title="Inventory" action={<AddButton label="Add item" onClick={() => setDialog({})} />}>
      <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,0.75fr)] gap-3">
        <div className="flex flex-col gap-1.5 rounded-xl border bg-muted/30 px-3 py-2">
          <span className="flex items-baseline justify-between gap-2">
            <span className="label text-[9.5px]">Coins</span>
            <span className="font-mono text-[10.5px] text-muted-foreground">≈ {coinsInGold(currency)} gp</span>
          </span>
          <div className="grid grid-cols-5 gap-1">
            {COINS.map((coin) => (
              <span key={coin} className="flex flex-col items-center gap-0.5">
                <NumberInput play label={`${COIN_NAME[coin]} pieces`} value={currency[coin]} max={999999} onChange={(n) => updateRecord('pcs', pc.id, { currency: { ...currency, [coin]: n } })} className="w-full text-center font-display text-[20px] font-black" />
                <span className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground uppercase">
                  <span className={cn('size-2 rounded-full', COIN_TINT[coin])} />
                  {coin}
                </span>
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col justify-between gap-1.5 rounded-xl border bg-muted/30 px-3 py-2">
          <span className="label text-[9.5px]">Weight Carried</span>
          <span className={cn('font-display text-[24px] leading-none font-black', weight > capacity && 'text-destructive')}>
            {weight}
            <span className="text-[14px] text-muted-foreground"> / {capacity} lb</span>
          </span>
          <span className="block h-1.5 overflow-hidden rounded-full bg-input" aria-hidden>
            <span className={cn('block h-full rounded-full', weight > capacity ? 'bg-destructive' : weight > capacity * 0.66 ? 'bg-primary' : 'bg-online')} style={{ width: `${Math.min(100, (weight / Math.max(1, capacity)) * 100)}%` }} />
          </span>
        </div>
        <div className="flex flex-col justify-between gap-1.5 rounded-xl border bg-muted/30 px-3 py-2">
          <span className="label text-[9.5px]">Attuned</span>
          <span className="font-display text-[24px] leading-none font-black">
            {attuned}
            <span className="text-[14px] text-muted-foreground"> / {ATTUNEMENT_SLOTS}</span>
          </span>
          <span className="flex gap-1" aria-hidden>
            {Array.from({ length: ATTUNEMENT_SLOTS }, (_, n) => (
              <span key={n} className={cn('h-1.5 flex-1 rounded-full', n < attuned ? 'bg-primary' : 'bg-input')} />
            ))}
          </span>
        </div>
      </div>

      {pc.inventory.length ? (
        <div className="flex flex-col">
          <div className={cn(columns, 'border-b pb-1.5 font-mono text-[9.5px] tracking-[0.12em] text-muted-foreground uppercase')}>
            <span title="Equipped">Eq</span>
            <span>Item</span>
            <span className="text-center">Qty</span>
            <span className="text-right">Lb Each</span>
            <span title="Attuned">At</span>
            <span>Notes</span>
            <span />
          </div>
          {groups.map(
            (group) =>
              group.rows.length > 0 && (
                <Fragment key={group.title}>
                  <span className="label pt-3 pb-1 text-[9.5px]">
                    {group.title} · {group.rows.reduce((n, [, it]) => n + it.qty, 0)}
                  </span>
                  {group.rows.map(([i, item]) => (
                    <div key={i} className={cn(columns, 'group/row border-t border-border/60 py-1 first:border-t-0')}>
                      <Hint label={item.equipped ? 'Equipped: move to backpack' : 'In the backpack: equip'}>
                        <button type="button" aria-label="Equipped" aria-pressed={Boolean(item.equipped)} onClick={() => change(i, { equipped: !item.equipped })} className={item.equipped ? 'text-primary' : 'text-muted-foreground/60 hover:text-muted-foreground'}>
                          {item.equipped ? <ShieldCheckIcon className="size-4" /> : <CircleIcon className="size-4" />}
                        </button>
                      </Hint>
                      {editable ? (
                        <>
                          <input aria-label="Item" value={item.name} placeholder="Rope, 50 ft." onChange={(e) => change(i, { name: e.target.value })} className="min-w-0 bg-transparent text-[13px] outline-none" />
                          <NumberInput label="Quantity" value={item.qty} min={0} max={9999} onChange={(qty) => change(i, { qty })} className="w-full text-center font-mono text-[12px]" />
                          <WeightInput value={item.weight ?? 0} onChange={(w) => change(i, { weight: w })} />
                        </>
                      ) : (
                        <>
                          <span className="flex min-w-0 items-center gap-2">
                            <RowPicture image={itemPictures.get(item.name.trim().toLowerCase())} className="ml-0 size-5 rounded" />
                            <span className="truncate text-[13px]">{item.name || 'Unnamed Item'}</span>
                            {play && <UseItem pc={pc} item={item} info={findByRuleset(compendium, item.name, rules)} play={play} />}
                          </span>
                          <span className="text-center font-mono text-[12px]">{item.qty}</span>
                          <span className="text-right font-mono text-[12px]">{item.weight || '—'}</span>
                        </>
                      )}
                      <Hint label={item.attuned ? 'Attuned' : attuned >= ATTUNEMENT_SLOTS ? 'Attuned to three already' : 'Attune'}>
                        <button
                          type="button"
                          aria-label="Attuned"
                          aria-pressed={Boolean(item.attuned)}
                          disabled={!item.attuned && attuned >= ATTUNEMENT_SLOTS}
                          onClick={() => change(i, { attuned: !item.attuned })}
                          className={cn('disabled:opacity-30', item.attuned ? 'text-primary' : 'text-muted-foreground/50 hover:text-muted-foreground')}
                        >
                          <GemIcon className="size-4" />
                        </button>
                      </Hint>
                      {editable ? (
                        <input aria-label="Notes" value={item.notes ?? ''} placeholder="—" onChange={(e) => change(i, { notes: e.target.value })} className="min-w-0 bg-transparent text-[12px] text-muted-foreground outline-none focus:text-foreground" />
                      ) : (
                        <span className="min-w-0 truncate text-[12px] text-muted-foreground">{item.notes || '—'}</span>
                      )}
                      <RowActions name={item.name || 'item'} onEdit={() => setDialog({ index: i })} onRemove={() => remove(i)} />
                    </div>
                  ))}
                </Fragment>
              ),
          )}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">Nothing carried yet.</p>
      )}
      {dialog && <ItemDialog pc={pc} index={dialog.index} onClose={() => setDialog(null)} />}
    </Card>
  );
}

/** Play Mode, on an item: Use (a potion: its healing rolled at the table, one fewer carried), and send it to the chat. */
function UseItem({ pc, item, info, play }: { pc: PlayerCharacter; item: Item; info: Parameters<typeof itemCard>[2]; play: PlayMode }) {
  const usable = info && /regains?\s+\d+d\d+/i.test(info.text);
  return (
    <span className="ml-auto flex shrink-0 items-center gap-0.5">
      {usable && (
        <Button variant="outline" size="xs" aria-label={`Use ${item.name}`} onClick={() => play.send(itemCard(pc, item, info, true))}>
          Use
        </Button>
      )}
      <SendToTableButton label={item.name || 'it'} onClick={() => play.send(itemCard(pc, item, info, false))} />
    </span>
  );
}

/** Pounds, tenths allowed ("0.05" for an arrow): kept as typed until it's a number. */
function WeightInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '');
  useEffect(() => {
    if ((Number(text) || 0) !== value) setText(value ? String(value) : '');
    // Only when the record changes under us (another row removed, Undo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      aria-label="Weight each, in pounds"
      inputMode="decimal"
      value={text}
      placeholder="—"
      onChange={(e) => {
        const next = e.target.value.replace(/[^\d.]/g, '');
        setText(next);
        const n = Number(next);
        if (Number.isFinite(n)) onChange(n);
      }}
      className="w-full bg-transparent text-right font-mono text-[12px] outline-none focus:text-link"
    />
  );
}

/** A long rest by their rules (lib/rulesets/rest.ts: hit dice, exhaustion), with Undo. In Play Mode, the table's told too. Not at 0 hit points. */
export function takeLongRest(pc: PlayerCharacter, play?: PlayMode | null, rules: Ruleset = characterRulesetNow(pc)) {
  // Table Settings → Rests Apply Feature Effects, the campaign's (none: on).
  const rested = longRestBy(rules, pc, automates(tableRules(useVault.getState().vault.worlds[pc.worldId ?? '']), 'autoRests'));
  if (!rested) {
    if (play) return play.send(textCard('Long Rest', pc.name, NO_LONG_REST));
    return void toast('No Long Rest', { description: NO_LONG_REST });
  }
  if (play) return play.send({ ...textCard('Long Rest', pc.name, rules.play.longRest), changes: rested });
  const before = Object.fromEntries(Object.keys(rested).map((k) => [k, pc[k as keyof PlayerCharacter]])) as Partial<PlayerCharacter>;
  updateRecord('pcs', pc.id, rested);
  toast('Long Rest', { description: rules.play.longRest, action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, before) } });
}

/** Saving throws: proficiency marks, click a bonus to roll it. */
export function SavesCard({ pc }: { pc: PlayerCharacter }) {
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  return (
    <Card title="Saving Throws">
      <ul className="flex flex-col">
        {ABILITIES.map((ability) => {
          const proficient = pc.saves.includes(ability);
          return (
            <li key={ability} className="flex items-center gap-2.5 border-t border-border/60 py-1.5 first:border-t-0">
              <ProfToggle level={proficient ? 1 : 0} max={1} label={`${ABILITY_NAME[ability]} save proficiency`} onChange={(l) => set({ saves: l ? [...pc.saves, ability] : pc.saves.filter((s) => s !== ability) })} />
              <span className="flex-1 text-[13.5px]">{ABILITY_NAME[ability]}</span>
              <RollValue bonus={saveBonus(pc, ability)} label={`${ABILITY_NAME[ability]} Save`} card={(o) => saveCard(pc, ability, o)} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/**
 * The eighteen skills: none / proficient / expertise, click a bonus to roll
 * it; what a feature adds (Thaumaturge) is in the bonus, and named on hover.
 * Thieves' tools, when they're proficient, for a 2014 rogue's Expertise.
 */
export function SkillsCard({ pc }: { pc: PlayerCharacter }) {
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  const rules = useCharacterRuleset(pc);
  const tools = hasThievesTools(pc);
  const favored = useFavoredArmed(pc);
  return (
    <Card title="Skills" meta="◉ Proficient · ● Expertise">
      <FavoredToggles pc={pc} />
      <ul className="flex flex-col">
        {SKILLS.map((skill) => {
          const level = pc.expertise.includes(skill.name) ? 2 : pc.skills.includes(skill.name) ? 1 : 0;
          return (
            <li key={skill.name} className="flex items-center gap-2.5 border-t border-border/60 py-1 first:border-t-0">
              <ProfToggle
                level={level}
                max={2}
                label={`${skill.name} proficiency`}
                onChange={(l) =>
                  set({
                    skills: l >= 1 ? [...new Set([...pc.skills, skill.name])] : pc.skills.filter((s) => s !== skill.name),
                    expertise: l === 2 ? [...new Set([...pc.expertise, skill.name])] : pc.expertise.filter((s) => s !== skill.name),
                  })
                }
              />
              <span className="flex-1 text-[13px]">
                {skill.name}
                {featureSkillBonus(pc, skill.name).from.map((f) => (
                  <span key={f.name} title={`${signed(f.bonus)} from ${f.name}`} className="ml-1.5 font-mono text-[10px] text-primary">
                    {signed(f.bonus)} {f.name}
                  </span>
                ))}
              </span>
              <span className="w-7 font-mono text-[10px] text-muted-foreground uppercase">{skill.ability}</span>
              <RollValue bonus={skillBonus(pc, skill.name)} label={skill.name} card={(o) => skillCard(pc, skill.name, o)} offer={{ ...favoredRoll(pc, { skill: skill.name }, favored.armed), used: favored.used }} />
            </li>
          );
        })}
        {(tools || pc.expertise.includes(THIEVES_TOOLS)) && (
          <li className="flex items-center gap-2.5 border-t border-border/60 py-1">
            <ProfToggle level={pc.expertise.includes(THIEVES_TOOLS) ? 2 : 1} max={2} label="Thieves' Tools expertise" onChange={(l) => set({ expertise: l === 2 ? [...new Set([...pc.expertise, THIEVES_TOOLS])] : pc.expertise.filter((s) => s !== THIEVES_TOOLS) })} />
            <span className="flex-1 text-[13px]">{THIEVES_TOOLS}</span>
            <span className="w-7 font-mono text-[10px] text-muted-foreground uppercase">tool</span>
            <span className="font-mono text-[12px] text-muted-foreground">{signed(rules.proficiencyBonus(pc.level) * (pc.expertise.includes(THIEVES_TOOLS) ? 2 : 1))} + ability</span>
          </li>
        )}
      </ul>
    </Card>
  );
}

// ── Pieces ───────────────────────────────────────────────────────────────

/** What options the player turned on do to a roll (a 2014 ranger's Favored Enemy and Natural Explorer), and `used` to turn them off after it. */
export type RollOffer = { advantage: boolean; bonus: number; notes: string[]; used: () => void };

/**
 * A bonus you click to roll a d20 with it (Shift: advantage, Alt: disadvantage).
 * In Play Mode it rolls at the table: as `card` makes it (an attack with its
 * damage, a skill check), else as a plain d20 with the bonus. `offer`: what
 * options the player turned on add (advantage, a bonus, the words on the
 * roll), once; with none on, the roll is the plain one.
 */
export function RollValue({ bonus, label, big, card, offer }: { bonus: number; label: string; big?: boolean; card?: (o: SheetOptions) => Sent; offer?: RollOffer }) {
  const play = usePlayMode();
  const extra = offer?.bonus ?? 0;
  const changed = Boolean(offer && (offer.advantage || extra));
  const roll = (e: ReactMouseEvent) => {
    const picked = rollOptions(e);
    const o: SheetOptions = changed ? { ...picked, mode: offer!.advantage ? combineEdges([picked.mode === 'normal' ? null : picked.mode, 'advantage']) : picked.mode, d20Extra: extra ? `${picked.d20Extra}+${extra}` : picked.d20Extra } : picked;
    const notes = changed ? offer!.notes : [];
    if (play) {
      const sent = (card ?? ((x) => bonusCard(label, play.who, bonus, x)))(o);
      play.send(notes.length ? { ...sent, card: { ...sent.card, facts: [...(sent.card.facts ?? []), { label: 'Options', value: notes.join(' · ') }] } } : sent);
    } else rollCheckWith(bonus + extra, notes.length ? `${label} · ${notes.join(' · ')}` : label, o.mode);
    if (changed) offer!.used();
  };
  return (
    <Hint label={`${label}${changed ? ` (${offer!.notes.join(', ')})` : ''}: ${play ? 'Click to roll at the table · Shift: advantage · Alt: disadvantage' : ROLL_HINT}`}>
      <button
        type="button"
        aria-label={`Roll ${label}`}
        onClick={roll}
        className={cn(
          'rounded-md px-1.5 font-mono tabular-nums transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          big ? 'font-display text-[30px] leading-none font-black' : 'text-[13px] font-semibold',
          changed && 'ring-1 ring-primary',
        )}
      >
        {signed(bonus + extra)}
      </button>
    </Hint>
  );
}

/** An ability's check, to roll: with what options the player turned on add (a 2014 ranger's Favored Enemy on an Intelligence check). */
export function AbilityCheckValue({ pc, ability, rules }: { pc: PlayerCharacter; ability: Ability; rules: Ruleset }) {
  const favored = useFavoredArmed(pc);
  return <RollValue bonus={modifier(pc.abilities[ability])} label={`${ABILITY_NAME[ability]} Check`} big card={(o) => checkCard(pc.name, ability, pc.abilities[ability], forPc(pc, o, rules))} offer={{ ...favoredRoll(pc, { ability }, favored.armed), used: favored.used }} />;
}

/** Play Mode: sends something to the table's chat, just its words. */
export function SendToTableButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Hint label={`Send ${label} to the table`}>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Send ${label} to the table`} onClick={onClick}>
        <MessageSquareShareIcon />
      </Button>
    </Hint>
  );
}

/** A number edited in place (no spinner arrows), kept between min and max. */
export function NumberInput({ label, value, onChange, min = 0, max = 999, step = 1, className, play }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; className?: string; play?: boolean }) {
  // `play`: changed in play (hit points), so typed into even on a locked sheet.
  const editable = useEditable() || play;
  if (!editable) {
    return (
      <span aria-label={label} className={cn('inline-block leading-none', className)}>
        {value}
      </span>
    );
  }
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={value}
      onChange={(e) => {
        const n = Number(e.target.value.replace(/[^\d-]/g, ''));
        if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)));
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          onChange(Math.max(min, Math.min(max, value + (e.key === 'ArrowUp' ? step : -step))));
        }
      }}
      className={cn('bg-transparent leading-none outline-none focus:text-link', className)}
    />
  );
}

/** Proficiency: none, proficient, expertise (click to step through). */
export function ProfToggle({ level, max, label, onChange }: { level: number; max: 1 | 2; label: string; onChange: (level: number) => void }) {
  const Icon = level === 2 ? CircleDotIcon : level === 1 ? CircleCheckIcon : CircleIcon;
  const editable = useEditable();
  return (
    <button type="button" aria-label={label} aria-pressed={level > 0} disabled={!editable} onClick={() => onChange((level + 1) % (max + 1))} className={cn('shrink-0', level ? 'text-primary' : 'text-muted-foreground/60 hover:text-muted-foreground')}>
      <Icon className="size-4" />
    </button>
  );
}

export function PlateField({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[9.5px] tracking-[0.16em] opacity-70">{label}</dt>
      <dd>
        <input aria-label={label} readOnly={!useEditable()} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="w-28 bg-transparent text-[13px] font-semibold uppercase outline-none placeholder:text-background-solid/40" />
      </dd>
    </div>
  );
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start justify-between gap-1.5 rounded-2xl border px-4 py-3">
      <span className="label text-[9.5px]">{label}</span>
      {children}
    </section>
  );
}

export function Card({ title, meta, action, children }: { title: string; meta?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section data-slot="card" className="flex flex-col gap-2.5 rounded-2xl border px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <Label>{title}</Label>
        {meta && <span className="font-mono text-[10px] text-muted-foreground">{meta}</span>}
        {action}
      </div>
      {children}
    </section>
  );
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Hint label={label}>
      <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick}>
        <PlusIcon />
      </Button>
    </Hint>
  );
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Remove ${label}`} onClick={onClick} className="rounded text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100">
      <XIcon className="size-3.5" />
    </button>
  );
}

