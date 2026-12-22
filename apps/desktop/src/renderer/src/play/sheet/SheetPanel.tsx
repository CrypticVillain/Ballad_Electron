import { DicesIcon, HeartIcon, MessageSquareShareIcon, MoonIcon, SkullIcon, SunIcon, SwordIcon, XIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { PillTabs } from '@/components/shared/bits';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { updateRecord } from '@/lib/actions';
import { sameName, useItems, useSpells } from '@/lib/compendium';
import { slotChoices } from '@/lib/compendium/multiclass';
import { useLive } from '@/lib/hooks';
import { classLine, hitDice, isMulticlass } from '@/lib/multiclass';
import { ABILITY_NAME, damage, heal, modifier, saveBonus, signed, skillBonus, SKILLS, spellAttack, spellSaveDc } from '@/lib/tabletop';
import { canAct, diedOfExhaustion, effectiveSpeed, exhaustionLevel, withExhaustion } from '@/lib/rulesets/conditions';
import { attackMastery, withoutModifier } from '@/lib/rulesets/mastery';
import { attacksPerAction, hasPactBlade, keepsOffHandModifier, rageFeature, rageNote, weaponAbility, weaponTraits } from '@/lib/rulesets/fighting';
import { onInitiative } from '@/lib/rulesets/initiative';
import { combineEdges } from '@/lib/rulesets/conditions';
import { Switch } from '@/components/ui/switch';
import { longRestBy, NO_LONG_REST, shortRestBy } from '@/lib/rulesets/rest';
import { findByRuleset } from '@/lib/rulesets/lookup';
import type { Ability, Monster, PlayerCharacter, World } from '@/lib/model';
import { cn } from '@/lib/utils';
import { usePreferences } from '@/stores/preferences';
import type { BoardAccess } from '@/tabletop/battlemap/tokens/resolve';
import { postCard, putInitiative, surprisedNow, type Speaker } from '../table/actions';
import { sheetAttack, withRefills } from './tableRules';
import { checkConcentration, endConcentration, startConcentration } from '../table/apply';
import { automates, useTableRules } from '../table/rules';
import { usePlayUi } from '../scenes/ui';
import { attackCard, damageCard, extraAttackCard, hitCard, spellInfoCard, weaponCard, checkCard, deathSaveCard, featureCard, hitDieCard, initiativeCard, itemCard, monsterActionCard, monsterSaveCard, pcInitiative, saveCard, skillCard, spellCard, textCard, type Sent, type SheetOptions, featureSpellCard } from './cards';
import { splitDamage, type RollMode } from './rolls';
import { useCharacterRuleset } from '@/lib/rulesets/hooks';
import { rulesetOf } from '@/lib/rulesets';
import { useVault } from '@/stores/vault';
import { useBoardUi } from '@/tabletop/battlemap/ui';
import { afterRoll, rollEffects, rollerToken, type RollEffects } from '../table/effects';
import { useTargets } from '../table/targets';
import { EffectsList } from '../table/EffectsList';
import { favoredRoll, type FavoredCheck } from '@/lib/rulesets/ranger';
import { FavoredToggles, useFavoredArmed } from '@/screens/tabletop/RangerPicks';

const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const MODES: { value: RollMode; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'advantage', label: 'Adv' },
  { value: 'disadvantage', label: 'Dis' },
];

/**
 * Play → the Sheet, beside the board in Play's window (as D&D Beyond's sheet
 * rolls into Roll20): your character (the GM: anyone in the party, or a
 * creature on the scene). Every check, save, skill, attack, spell, feature
 * and item rolls (or just sends its text) to the table's chat as a card;
 * what it spends comes off the sheet (a slot, a use, a potion), and
 * initiative goes into the scene's turn order. Roll with advantage or
 * disadvantage, add an extra (Bless's 1d4, Hunter's Mark's 1d6), or send
 * it to the GM only.
 */
export function SheetPanel({ world, access, speaker, onClose }: { world: World; access: BoardAccess; speaker: Speaker; onClose: () => void }) {
  const pcs = useLive('pcs');
  const monsters = useLive('monsters');
  const tokens = useLive('tokens');
  const liveId = world.tabletop?.live?.sceneId ?? null;
  const party = pcs.filter((p) => p.worldId === world.id && !p.archivedAt && (access.gm || p.ownerAccountId === access.accountId));
  // The GM's creatures: those on the scene the table sees.
  const creatures = access.gm
    ? [...new Set(tokens.filter((t) => t.sceneId === liveId && t.kind === 'monster' && t.refId).map((t) => t.refId!))].map((id) => monsters.find((m) => m.id === id)).filter((m): m is Monster => Boolean(m))
    : [];
  const pick = usePlayUi((s) => s.sheetWho);
  const setPick = usePlayUi((s) => s.setSheetWho);
  const who = (pick && (party.some((p) => p.id === pick) || creatures.some((m) => `m:${m.id}` === pick)) ? pick : null) ?? party[0]?.id ?? (creatures[0] ? `m:${creatures[0].id}` : null);
  const pc = party.find((p) => p.id === who);
  const monster = who?.startsWith('m:') ? creatures.find((m) => `m:${m.id}` === who) : undefined;
  const [options, setOptions] = useState<SheetOptions>({ mode: 'normal', d20Extra: '', damageExtra: '' });
  // Timed effects on whoever rolls (their token on the scene the table sees) and on their targets: play/table/effects.
  const picked = useBoardUi((s) => s.selected);
  const targetIds = useTargets((s) => s.ids);
  useVault((s) => (liveId ? s.vault.playScenes[liveId]?.combat : null));
  useTableRules(world.id);
  const rollerId = pc ? rollerToken(world.id, { pcId: pc.id }) : monster ? rollerToken(world.id, { monsterId: monster.id }, picked) : null;
  const fx = rollEffects(world.id, rollerId, targetIds);
  const rollerToken_ = rollerId ? tokens.find((t) => t.id === rollerId) : undefined;
  const monsterOptions: SheetOptions = { ...options, affected: { rules: rulesetOf(world), who: { conditions: rollerToken_?.conditions ?? [], exhaustion: rollerToken_?.exhaustion, ...fx } } };
  const [secret, setSecret] = useState(false);
  const [extras, setExtras] = useState(false);

  /** Sends a card to the chat (the GM only, if asked) and puts what it spent on the sheet. */
  const send = ({ card, changes }: Sent) => {
    if (pc && changes) updateRecord('pcs', pc.id, changes);
    const entry = postCard(speaker, { ...card, by: { tokenId: rollerId, pcId: pc?.id ?? null } }, secret ? [] : undefined);
    // One-time effects its roll used end; a mastered weapon's Sap, Slow or Vex goes on what it hit (Table Settings → Automation).
    afterRoll(entry, speaker, rollerId);
    // A spell that needs concentration: they concentrate on it now (Table Settings).
    if (pc && card.concentration) startConcentration(pc.id, card.concentration, speaker);
    // The chat opens for it only if Settings → Dice says so; else it stays as you left it (its button shows what's new).
    if (usePreferences.getState().chatOpensOnRoll) usePlayUi.getState().setLog(true);
    // Advantage and disadvantage are for one roll.
    if (options.mode !== 'normal') setOptions((o) => ({ ...o, mode: 'normal' }));
  };

  const choices = [...party.map((p) => ({ value: p.id as string | null, label: p.name || 'Unnamed Character' })), ...creatures.map((m) => ({ value: `m:${m.id}` as string | null, label: `${m.name} (creature)` }))];
  return (
    // Its width, or less when the window can't fit the board and every panel open (never off the window's edge).
    <aside aria-label="Sheet" className="flex w-[340px] min-w-[300px] shrink flex-col overflow-hidden border-l bg-sidebar">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <span className="font-display text-lg font-black tracking-wide uppercase">Sheet</span>
        <span className="flex-1" />
        <Button variant="ghost" size="icon-sm" aria-label="Close the sheet" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      {choices.length === 0 ? (
        <p className="p-4 text-[13px] text-muted-foreground">{access.gm ? 'No one in the party yet.' : 'You don’t play a character in this campaign yet.'}</p>
      ) : (
        <>
          <div className="flex flex-col gap-2 border-b px-3 py-2">
            {choices.length > 1 && <SelectField label="Whose sheet" value={who} onChange={setPick} options={choices} className="h-8 text-[13px]" />}
            <div className="flex flex-wrap items-center gap-2">
              <PillTabs label="Roll with" value={options.mode} options={MODES} onChange={(mode) => setOptions((o) => ({ ...o, mode }))} />
              <label className="flex items-center gap-1.5 text-[12px]" title="Only the GM (and you) see what you send">
                <Checkbox checked={secret} onCheckedChange={(v) => setSecret(v === true)} aria-label="To the GM only" /> GM Only
              </label>
              <button type="button" onClick={() => setExtras(!extras)} aria-expanded={extras} className="ml-auto text-[11.5px] text-muted-foreground hover:text-foreground">
                {extras ? 'Hide Extras' : 'Extras'}
                {(options.d20Extra || options.damageExtra) && ' •'}
              </button>
            </div>
            {extras && (
              <div className="grid grid-cols-2 gap-2">
                <Extra label="Add to d20 rolls" placeholder="1d4 (Bless)" value={options.d20Extra} onChange={(d20Extra) => setOptions((o) => ({ ...o, d20Extra }))} />
                <Extra label="Add to damage" placeholder="1d6 (Hunter’s Mark)" value={options.damageExtra} onChange={(damageExtra) => setOptions((o) => ({ ...o, damageExtra }))} />
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            {pc ? <PcSheet pc={pc} world={world} options={options} send={send} speaker={speaker} fx={fx} tokenId={rollerId} access={access} /> : monster ? <MonsterSheet m={monster} options={monsterOptions} send={send} /> : null}
          </div>
        </>
      )}
    </aside>
  );
}

function Extra({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-0.5 text-[11px] text-muted-foreground">
      {label}
      <input aria-label={label} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="h-7 rounded-md border bg-background px-2 font-mono text-[12px] text-foreground outline-none focus:border-ring" />
    </label>
  );
}

type Tab = 'checks' | 'actions' | 'spells' | 'features' | 'items';

function PcSheet({ pc, world, options: picked, send, speaker, fx, tokenId, access }: { pc: PlayerCharacter; world: World; options: SheetOptions; send: (s: Sent) => void; speaker: Speaker; fx: RollEffects; tokenId: string | null; access: BoardAccess }) {
  const rules = useCharacterRuleset(pc);
  // Their conditions, exhaustion and timed effects count on every roll, by their rules.
  const who = { conditions: pc.conditions, exhaustion: pc.exhaustion, ...fx };
  const options: SheetOptions = { ...picked, affected: { rules, who } };
  const exhaustion = exhaustionLevel(pc, rules.exhaustion.max);
  const speed = effectiveSpeed(rules, who, pc.speed);
  const table = useTableRules(world.id);
  const concentration = table.concentration;
  // Table Settings → Automation: each kind acts by itself, or (off) is said on the card and done by hand.
  const auto = automates(table, 'autoFeatures');
  const rage = rageFeature(pc.traits);
  const raging = Boolean(rage && pc.raging);
  // Raging: Advantage on Strength checks and saves (Features Add To Rolls).
  const strength = (o: SheetOptions): SheetOptions => (raging && auto ? { ...o, mode: combineEdges([o.mode === 'normal' ? null : o.mode, 'advantage']) } : o);
  const [tab, setTab] = useState<Tab>('actions');
  // A ranger's options for their next check (2014 Favored Enemy, Natural Explorer): turned on by the player, off after the roll it changed.
  const favored = useFavoredArmed(pc);
  const sendCheck = (check: FavoredCheck, o: SheetOptions, make: (o: SheetOptions) => Sent) => {
    const f = favoredRoll(pc, check, favored.armed);
    const changed = f.advantage || f.bonus > 0;
    const sent = make(changed ? { ...o, mode: f.advantage ? combineEdges([o.mode === 'normal' ? null : o.mode, 'advantage']) : o.mode, d20Extra: f.bonus ? `${o.d20Extra}+${f.bonus}` : o.d20Extra } : o);
    send(changed ? { ...sent, card: { ...sent.card, facts: [...(sent.card.facts ?? []), { label: 'Options', value: f.notes.join(' · ') }] } } : sent);
    if (changed) favored.used();
  };
  const spells = useSpells();
  const items = useItems();
  const [amount, setAmount] = useState('');
  const set = (changes: Partial<PlayerCharacter>) => updateRecord('pcs', pc.id, changes);
  // Their rules' version of a spell or item when there's one of each edition by that name.
  const spellInfo = (name: string) => findByRuleset(spells, name, rules);
  const itemInfo = (name: string) => findByRuleset(items, name, rules);
  const n = Number.parseInt(amount, 10);

  /**
   * Initiative: rolled (with Disadvantage if the GM marked them surprised, under
   * the 2024 rules), and (in a fight on the scene the table sees) put in the
   * turn order. Their features that act as it's rolled do, or are offered, on its card.
   */
  const rollInitiative = () => {
    const surprised = automates(table, 'autoSurprise') && rules.play.surprise.edge === 'disadvantage' && surprisedNow(world, pc.id);
    const o = surprised ? { ...options, mode: combineEdges([options.mode === 'normal' ? null : options.mode, 'disadvantage']) } : options;
    const { refills, changes } = onInitiative(rules, pc, automates(table, 'autoInitiativeRefills'));
    const rolled = initiativeCard(`${pc.name}${surprised ? ' · Surprised' : ''}`, pcInitiative(pc), o);
    const sent = withRefills(changes ? { ...rolled, changes } : rolled, pc.id, refills);
    send(sent);
    putInitiative(world, pc.id, sent.card.rolls[0]!.total);
  };

  /** An attack with the rules at the table on it (lib/rulesets/fighting.ts): what they add, or (automation off) say to add. */
  const rulesFor = (a: PlayerCharacter['attacks'][number]) => sheetAttack(a, { rules, pc, info: itemInfo(a.name), item: itemInfo, auto, autoGwf: automates(table, 'autoGreatWeapon') });

  const dc = spellSaveDc(pc);
  const atk = spellAttack(pc);
  const byLevel = useMemo(() => {
    const groups = new Map<number, PlayerCharacter['spells']>();
    for (const s of [...pc.spells].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))) groups.set(s.level, [...(groups.get(s.level) ?? []), s]);
    return [...groups];
  }, [pc.spells]);
  const actionFeatures = (pc.traits ?? []).filter((f) => f.action && f.action !== 'passive');

  return (
    <div className="flex flex-col">
      <section aria-label="Who" className="flex flex-col gap-2 border-b px-3 py-3">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-display text-xl font-black uppercase">{pc.name || 'Unnamed'}</span>
          <span className="truncate text-[12px] text-muted-foreground">
            {isMulticlass(pc) ? [pc.species, classLine(pc)].filter(Boolean).join(' ') : `${[pc.species, pc.className].filter(Boolean).join(' ')} ${pc.level}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
          <span>
            <span className="text-muted-foreground">AC</span> <b>{pc.ac}</b>
          </span>
          <span aria-label="Hit points">
            <span className="text-muted-foreground">HP</span> <b>{pc.hp.current}</b>/{pc.hp.max}
            {pc.hp.temp > 0 && <span className="text-muted-foreground"> +{pc.hp.temp}</span>}
          </span>
          <span aria-label="Speed" title={speed !== pc.speed ? `${pc.speed} ft, less for their conditions and effects` : undefined}>
            <span className="text-muted-foreground">Speed</span> {speed}
            {speed !== pc.speed && <span className="text-destructive"> (of {pc.speed})</span>}
          </span>
          <span className="flex items-center gap-1" title={rules.conditionText.Exhaustion}>
            <span className="text-muted-foreground">Exhaustion</span>
            <button type="button" aria-label="Less exhaustion" disabled={!exhaustion} onClick={() => set(withExhaustion(pc, exhaustion - 1, rules.exhaustion.max))} className="rounded px-1 font-mono hover:bg-muted disabled:opacity-40">
              −
            </button>
            <b aria-label="Exhaustion level" className={cn('font-mono', exhaustion > 0 && 'text-destructive')}>
              {exhaustion}
            </b>
            <button type="button" aria-label="More exhaustion" disabled={exhaustion >= rules.exhaustion.max} onClick={() => set(withExhaustion(pc, exhaustion + 1, rules.exhaustion.max))} className="rounded px-1 font-mono hover:bg-muted disabled:opacity-40">
              +
            </button>
          </span>
        </div>
        {(exhaustion > 0 || !canAct(rules, pc)) && (
          <p role="status" aria-label="Conditions in effect" className="rounded-md bg-destructive/10 px-2 py-1 text-[11.5px] text-destructive">
            {diedOfExhaustion(rules, pc) ? 'Exhaustion 6: dead.' : [exhaustion > 0 && `Exhaustion ${exhaustion}: ${rules.exhaustion.levels.slice(0, exhaustion).filter((_, i) => rules.exhaustion.d20Penalty(1) === 0 || i === exhaustion - 1).join('; ')}.`, !canAct(rules, pc) && 'Incapacitated: no actions or reactions.'].filter(Boolean).join(' ')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <input aria-label="Hit points to lose or gain" inputMode="numeric" value={amount} placeholder="HP" onChange={(e) => setAmount(e.target.value)} className="h-7 w-14 rounded-md border bg-background px-2 text-[12.5px] outline-none focus:border-ring" />
          <Button
            variant="outline"
            size="xs"
            disabled={!(n > 0)}
            onClick={() => {
              set({ hp: damage(pc.hp, n) });
              setAmount('');
              // Concentrating: hurt, they're asked for their save.
              checkConcentration({ name: pc.name || 'Unnamed', concentrating: pc.concentrating ?? null, tokenId: null, pcId: pc.id }, n, speaker);
            }}
          >
            <SwordIcon /> Damage
          </Button>
          <Button variant="outline" size="xs" disabled={!(n > 0)} onClick={() => (set({ hp: heal(pc.hp, n), ...(pc.hp.current === 0 ? { deathSaves: { successes: 0, failures: 0 } } : {}) }), setAmount(''))}>
            <HeartIcon /> Heal
          </Button>
          <span className="flex-1" />
          <Button size="xs" aria-label="Roll initiative" onClick={rollInitiative}>
            <DicesIcon /> Init {signed(pcInitiative(pc))}
          </Button>
        </div>
        {concentration && pc.concentrating && (
          <div role="status" aria-label="Concentration" className="flex items-center gap-1.5 rounded-md bg-sky-500/10 px-2 py-1 text-[12px] text-sky-700 dark:text-sky-300">
            <span className="flex size-4 items-center justify-center rounded-full bg-sky-500 text-[9px] font-bold text-white">C</span>
            <span className="min-w-0 flex-1 truncate">Concentrating on {pc.concentrating}</span>
            <Button variant="ghost" size="xs" className="h-5 px-1.5 text-[11px]" onClick={() => endConcentration({ pcId: pc.id })}>
              End
            </Button>
          </div>
        )}
        {rage && (
          <label aria-label="Rage" className={cn('flex items-start gap-2 rounded-md px-2 py-1 text-[12px]', raging ? 'bg-orange-500/12 text-orange-800 dark:text-orange-300' : 'text-muted-foreground')}>
            <Switch checked={raging} onCheckedChange={(on) => set({ raging: on })} aria-label="Raging" className="mt-0.5" />
            <span className="min-w-0 flex-1">
              <b>Raging</b>
              {raging && <span role="status"> · {rageNote(rules, pc)}{auto ? '' : ' (add it by hand)'}</span>}
            </span>
          </label>
        )}
        {/* Timed effects on their token, and those they caused: added, changed and ended by hand too. */}
        {tokenId && <EffectsList tokenId={tokenId} speaker={speaker} access={access} compact />}
        {pc.hp.current === 0 && (
          <div className="flex items-center gap-2 text-[12px]">
            <Button variant="outline" size="xs" onClick={() => send(deathSaveCard(pc))}>
              <SkullIcon /> Death Save
            </Button>
            <span className="text-muted-foreground">
              {pc.deathSaves.successes} ✓ · {pc.deathSaves.failures} ✗
            </span>
          </div>
        )}
      </section>

      <div role="tablist" aria-label="Sheet" className="flex border-b px-1">
        {(['actions', 'spells', 'checks', 'features', 'items'] as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('flex-1 border-b-2 border-transparent py-1.5 text-[12px] text-muted-foreground capitalize hover:text-foreground', tab === t && 'border-primary font-semibold text-foreground')}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'checks' && (
        <div className="flex flex-col gap-3 p-3">
          <div className="grid grid-cols-2 gap-1.5">
            {ABILITIES.map((a) => (
              <div key={a} className="flex items-center gap-1 rounded-lg border bg-background px-2 py-1.5">
                <span className="w-10 font-mono text-[11px] uppercase">{a}</span>
                <RollButton label={`${ABILITY_NAME[a]} check`} text={signed(modifier(pc.abilities[a]))} onClick={() => sendCheck({ ability: a }, a === 'str' ? strength(options) : options, (o) => checkCard(pc.name, a, pc.abilities[a], o))} />
                <RollButton label={`${ABILITY_NAME[a]} save`} text={`Save ${signed(saveBonus(pc, a))}`} onClick={() => send(saveCard(pc, a, a === 'str' ? strength(options) : options))} strong={pc.saves.includes(a)} />
              </div>
            ))}
          </div>
          <FavoredToggles pc={pc} />
          <ul aria-label="Skills" className="flex flex-col">
            {SKILLS.map((s) => (
              <li key={s.name}>
                <button type="button" aria-label={`${s.name} check`} onClick={() => sendCheck({ skill: s.name }, s.ability === 'str' ? strength(options) : options, (o) => skillCard(pc, s.name, o))} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[13px] hover:bg-muted">
                  <span className={cn('size-1.5 rounded-full', pc.expertise.includes(s.name) ? 'bg-primary' : pc.skills.includes(s.name) ? 'bg-foreground' : 'border border-muted-foreground')} />
                  <span className="flex-1">{s.name}</span>
                  <span className="font-mono text-[10.5px] text-muted-foreground uppercase">{s.ability}</span>
                  <span className="w-8 text-right font-mono text-[12.5px]">{signed(skillBonus(pc, s.name))}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'actions' && (
        <div className="flex flex-col gap-3 p-3">
          <Group title="Attacks">
            {pc.attacks.length ? (
              pc.attacks.map((sheet, i) => {
                const mastery = attackMastery(rules, pc, sheet);
                // The rules at the table on it (Rage, a fighting style, the pact weapon): its numbers as rolled, and its card's facts and options.
                const { attack: a, decorate } = rulesFor(sheet);
                const info = itemInfo(a.name);
                const w = weaponTraits(info);
                const mod = modifier(pc.abilities[weaponAbility(info, pc.abilities)]);
                // Two-Weapon Fighting's (and Nick's) off-hand attack: no ability modifier in its damage, unless they have the style (and the table applies it).
                const keep = keepsOffHandModifier(pc.traits);
                const offHand = (s: Sent) => (keep && !auto ? { ...s, card: { ...s.card, facts: [...(s.card.facts ?? []), { label: 'Two-Weapon Fighting', value: `${signed(mod)} damage (not added: add it by hand)` }] } } : s);
                const count = attacksPerAction(pc, a.name);
                return (
                <Row key={i} name={a.name || 'Attack'} meta={`${a.bonus ? `${signed(a.bonus)} to hit · ` : ''}${a.damage}${mastery ? ` · ${mastery.property}` : ''}${count > 1 ? ` · ${count} attacks` : ''}${pc.pactWeapon?.name === a.name ? ' · Pact Weapon' : ''}`}>
                  <RollButton label={`Attack with ${a.name || 'it'}`} title={`Roll to hit, then damage (a natural 20 doubles the damage dice)${count > 1 ? `. The Attack action makes ${count} attacks: click once for each.` : ''}`} text="Attack" strong onClick={() => send(decorate(attackCard(pc.name, a, options, undefined, spellInfo(a.name)?.text, mastery)))} />
                  {(mastery?.property === 'Cleave' || mastery?.property === 'Nick') && (
                    <RollButton label={`${mastery.property} with ${a.name}`} title={mastery.text} text={mastery.property} onClick={() => send(offHand(decorate(extraAttackCard(pc.name, a, mastery.property === 'Nick' && keep && auto ? { ...mastery, mod: 0 } : mastery, options))))} />
                  )}
                  {w.melee && w.light && mastery?.property !== 'Nick' && (
                    <RollButton label={`Two-Weapon Fighting with ${a.name}`} title="Two-Weapon Fighting: a Bonus Action attack with a Light weapon in the other hand, no ability modifier in its damage (unless it’s negative)" text="Off" onClick={() => send(offHand(decorate(attackCard(`${pc.name} · Off-Hand`, { ...a, damage: keep && auto ? a.damage : withoutModifier(a.damage, mod) }, options, undefined, undefined, mastery))))} />
                  )}
                  <RollButton label={`Roll ${a.name || 'it'} to hit`} title={`Roll to hit only (${signed(a.bonus)})`} text="Hit" onClick={() => send(decorate(hitCard(pc.name, a, options), false))} />
                  <RollButton label={`Roll ${a.name || 'it'} damage`} title={`Roll damage only (${a.damage})`} text="Dmg" disabled={!splitDamage(a.damage).dice} onClick={() => send(decorate(damageCard(pc.name, a, options)))} />
                  <SendButton label={`Send ${a.name || 'it'} to the chat`} onClick={() => send(weaponCard(pc.name, a, info))} />
                </Row>
                );
              })
            ) : (
              <Empty>No attacks on the sheet.</Empty>
            )}
            {hasPactBlade(pc.traits) && pc.attacks.length > 0 && (
              <div aria-label="Pact weapon" className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed px-2 py-1.5 text-[12px]">
                <span className="text-muted-foreground">Pact Weapon</span>
                <SelectField
                  label="Which attack is the pact weapon"
                  variant="chip"
                  value={pc.pactWeapon?.name ?? null}
                  onChange={(name) => set({ pactWeapon: name ? { name, ...(pc.pactWeapon?.ability ? { ability: pc.pactWeapon.ability } : {}) } : null })}
                  options={[{ value: null as string | null, label: 'None' }, ...[...new Set(pc.attacks.map((a) => a.name))].map((name) => ({ value: name as string | null, label: name }))]}
                />
                {pc.pactWeapon && (
                  <SelectField<'cha' | 'own' | null>
                    label="The pact weapon’s ability"
                    variant="chip"
                    value={pc.pactWeapon.ability ?? null}
                    onChange={(ability) => set({ pactWeapon: { name: pc.pactWeapon!.name, ...(ability ? { ability } : {}) } })}
                    options={[
                      { value: null as 'cha' | 'own' | null, label: 'The Better' },
                      { value: 'cha', label: 'Charisma' },
                      { value: 'own', label: 'Strength Or Dexterity' },
                    ]}
                  />
                )}
              </div>
            )}
          </Group>
          {actionFeatures.length > 0 && (
            <Group title="Features You Use">
              {actionFeatures.map((f) => (
                <FeatureRow key={f.id} pc={pc} f={f} options={options} send={send} auto={auto} />
              ))}
            </Group>
          )}
          <Group title="In Combat">
            <div className="flex flex-wrap gap-1">
              {rules.play.combatActions.map((a) => (
                <button key={a.name} type="button" title={`Send ${a.name}’s rules to the chat`} onClick={() => send(textCard(a.name, `${pc.name} · ${{ action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction', free: 'Free' }[a.kind]}`, a.text, 'action'))} className="rounded-full border bg-background px-2 py-0.5 text-[11.5px] hover:bg-muted">
                  {a.name}
                </button>
              ))}
            </div>
          </Group>
          <Group title="Rest">
            <div className="flex flex-wrap gap-1.5">
              {hitDice(pc).map(({ die, max, used }) => (
                <Button key={die} variant="outline" size="xs" aria-label={`Spend a d${die} hit die`} disabled={used >= max} onClick={() => send(hitDieCard(pc, undefined, die))}>
                  <HeartIcon /> Spend A d{die} ({max - used}/{max})
                </Button>
              ))}
              <Button variant="outline" size="xs" onClick={() => send({ ...textCard('Short Rest', pc.name, rules.play.shortRest), changes: shortRestBy(rules, pc, automates(table, 'autoRests')) })}>
                <SunIcon /> Short Rest
              </Button>
              <Button variant="outline" size="xs" onClick={() => { const rested = longRestBy(rules, pc, automates(table, 'autoRests')); send(rested ? { ...textCard('Long Rest', pc.name, rules.play.longRest), changes: rested } : textCard('Long Rest', pc.name, NO_LONG_REST)); }}>
                <MoonIcon /> Long Rest
              </Button>
            </div>
          </Group>
        </div>
      )}

      {tab === 'spells' && (
        <div className="flex flex-col gap-3 p-3">
          {isMulticlass(pc) ? (
            <ul aria-label="Spellcasting" className="flex flex-col gap-0.5 text-[12.5px]">
              {rules.multiclass.castersOf(pc).map((c) => (
                <li key={c.name}>
                  <b>{c.name}</b> · <span className="text-muted-foreground">Save DC</span> <b>{c.dc}</b> · <span className="text-muted-foreground">Spell attack</span> <b>{signed(c.attack)}</b> · <span className="font-mono text-[11px] uppercase">{c.ability}</span>
                </li>
              ))}
            </ul>
          ) : pc.spellcasting ? (
            <p className="text-[12.5px]">
              <span className="text-muted-foreground">Save DC</span> <b>{dc}</b> · <span className="text-muted-foreground">Spell attack</span> <b>{atk !== null ? signed(atk) : '–'}</b> · <span className="font-mono text-[11px] uppercase">{pc.spellcasting}</span>
            </p>
          ) : null}
          {(pc.pact || pc.slots.some(([max]) => max > 0)) && (
            <div aria-label="Spell slots" className="flex flex-wrap gap-x-3 gap-y-1">
              {pc.slots.map(([max, used], i) =>
                max > 0 ? (
                  <span key={i} className="font-mono text-[11px]">
                    {i + 1}: {max - used}/{max}
                  </span>
                ) : null,
              )}
              {pc.pact && (
                <span className="font-mono text-[11px]">
                  Pact (level {pc.pact.level}): {pc.pact.max - pc.pact.used}/{pc.pact.max}
                </span>
              )}
            </div>
          )}
          {(pc.traits ?? []).some((f) => f.spell) && (
            <Group title="Without A Slot">
              {(pc.traits ?? [])
                .filter((f) => f.spell)
                .map((f) => (
                  <FeatureSpellRow key={f.id} pc={pc} f={f} info={spellInfo(f.spell!)} options={options} send={send} />
                ))}
            </Group>
          )}
          {byLevel.length ? (
            byLevel.map(([level, list]) => (
              <Group key={level} title={level === 0 ? 'Cantrips' : `Level ${level}`}>
                {list.map((s) => (
                  <SpellRow key={`${s.name}|${s.className ?? ''}`} pc={pc} spell={s} info={spellInfo(s.name)} options={options} send={send} />
                ))}
              </Group>
            ))
          ) : (
            <Empty>No spells on the sheet.</Empty>
          )}
        </div>
      )}

      {tab === 'features' && (
        <div className="flex flex-col gap-1.5 p-3">
          {(pc.traits ?? []).length ? (pc.traits ?? []).map((f) => <FeatureRow key={f.id} pc={pc} f={f} options={options} send={send} auto={auto} />) : <Empty>No features on the sheet.</Empty>}
          {pc.features && (
            <Row name="More Notes" meta="">
              <SendButton label="Send More Notes to the chat" onClick={() => send(textCard('Features & Traits', pc.name, pc.features))} />
            </Row>
          )}
        </div>
      )}

      {tab === 'items' && (
        <div className="flex flex-col gap-1.5 p-3">
          {pc.inventory.length ? (
            pc.inventory.map((item, i) => {
              const info = itemInfo(item.name);
              const usable = info && /regains?\s+\d+d\d+/i.test(info.text);
              return (
                <Row key={`${item.name}-${i}`} name={`${item.name}${item.qty > 1 ? ` ×${item.qty}` : ''}`} meta={info?.stats || info?.type || ''}>
                  {usable && <RollButton label={`Use ${item.name}`} text="Use" onClick={() => send(itemCard(pc, item, info, true))} />}
                  <SendButton label={`Send ${item.name} to the chat`} onClick={() => send(itemCard(pc, item, info, false))} />
                </Row>
              );
            })
          ) : (
            <Empty>Nothing carried.</Empty>
          )}
        </div>
      )}
    </div>
  );
}

function SpellRow({ pc, spell, info, options, send }: { pc: PlayerCharacter; spell: PlayerCharacter['spells'][number]; info: ReturnType<ReturnType<typeof useSpells>['find']>; options: SheetOptions; send: (s: Sent) => void }) {
  const rules = useCharacterRuleset(pc);
  const level = info?.level ?? spell.level;
  // The slots it can be cast with: its own level and up, with one left.
  const slots = level === 0 ? [] : slotChoices(pc, level);
  const [slot, setSlot] = useState<string | null>(null);
  const picked = slots.find((s) => s.key === slot) ?? slots[0];
  const at = picked?.level ?? level;
  const from = isMulticlass(pc) ? rules.multiclass.spellClass(pc, spell, info)?.className : undefined;
  return (
    <Row name={spell.name} meta={[from, info?.castingTime, info?.range, spell.prepared ? 'Prepared' : ''].filter(Boolean).join(' · ')}>
      {level > 0 && slots.length > 1 && (
        <select aria-label={`Slot for ${spell.name}`} value={picked?.key} onChange={(e) => setSlot(e.target.value)} className="h-6 rounded border bg-background px-1 font-mono text-[11px]">
          {slots.map((s) => (
            <option key={s.key} value={s.key}>
              L{s.level}
              {s.pact && ' Pact'}
            </option>
          ))}
        </select>
      )}
      <RollButton label={`Cast ${spell.name}`} text={level === 0 ? 'Cast' : slots.length ? `Cast L${at}` : 'No Slots'} disabled={level > 0 && !slots.length} onClick={() => send(spellCard(pc, spell.name, info, level === 0 ? 0 : at, options, undefined, { className: spell.className, pact: picked?.pact, rules }))} />
      <SendButton label={`Send ${spell.name} to the chat`} onClick={() => send(spellInfoCard(pc, spell.name, info, spell.className, rules))} />
    </Row>
  );
}

/** A spell a feature casts without a slot (Mystic Arcanum, an invocation): cast it, spending a use if it has them. */
function FeatureSpellRow({ pc, f, info, options, send }: { pc: PlayerCharacter; f: NonNullable<PlayerCharacter['traits']>[number]; info: ReturnType<ReturnType<typeof useSpells>['find']>; options: SheetOptions; send: (s: Sent) => void }) {
  const rules = useCharacterRuleset(pc);
  const left = f.uses ? f.uses.max - f.uses.used : null;
  return (
    <Row name={f.spell!} meta={[f.name, left !== null ? `${left}/${f.uses!.max} uses` : 'At will'].join(' · ')}>
      <RollButton label={`Cast ${f.spell} (${f.name})`} text="Cast" disabled={left !== null && left <= 0} onClick={() => send(featureSpellCard(pc, f, info, options, undefined, rules))} />
    </Row>
  );
}

function FeatureRow({ pc, f, options, send, auto }: { pc: PlayerCharacter; f: NonNullable<PlayerCharacter['traits']>[number]; options: SheetOptions; send: (s: Sent) => void; auto: boolean }) {
  const left = f.uses ? f.uses.max - f.uses.used : null;
  const rules = useCharacterRuleset(pc);
  const spells = useSpells();
  // One that casts a spell (Mystic Arcanum) casts it; the rest roll or tick a use.
  const use = () => {
    if (f.spell) return send(featureSpellCard(pc, f, spells.find((s) => !s.hidden && sameName(s.name, f.spell!)), options, undefined, rules));
    const sent = featureCard(pc, f, true, options);
    // Rage used (a use spent, or unlimited): they're raging now (with automation on; else the sheet's Raging switch).
    const started = auto && f === rageFeature(pc.traits) && (sent.changes || !f.uses) && !pc.raging;
    send(started ? { ...sent, changes: { ...sent.changes, raging: true } } : sent);
  };
  return (
    <Row name={f.name || 'Feature'} meta={[f.source, f.spell, left !== null ? `${left}/${f.uses!.max} uses` : '', f.roll].filter(Boolean).join(' · ')}>
      {(f.roll || f.uses || f.spell) && <RollButton label={`Use ${f.name}`} text={f.spell ? 'Cast' : f.roll ? 'Roll' : 'Use'} disabled={left !== null && left <= 0} onClick={use} />}
      <SendButton label={`Send ${f.name} to the chat`} onClick={() => send(featureCard(pc, f, false, options))} />
    </Row>
  );
}

function MonsterSheet({ m, options, send }: { m: Monster; options: SheetOptions; send: (s: Sent) => void }) {
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-col">
        <span className="font-display text-xl font-black uppercase">{m.name}</span>
        <span className="text-[12px] text-muted-foreground">
          {m.kind} · AC {m.ac} · HP {m.hp} · CR {m.cr}
        </span>
      </div>
      <Group title="Checks And Saves">
        <div className="grid grid-cols-2 gap-1.5">
          {ABILITIES.map((a) => (
            <div key={a} className="flex items-center gap-1 rounded-lg border bg-background px-2 py-1.5">
              <span className="w-10 font-mono text-[11px] uppercase">{a}</span>
              <RollButton label={`${m.name} ${ABILITY_NAME[a]} check`} text={signed(modifier(m.abilities[a]))} onClick={() => send(checkCard(m.name, a, m.abilities[a], options))} />
              <RollButton label={`${m.name} ${ABILITY_NAME[a]} save`} text="Save" onClick={() => send(monsterSaveCard(m, a, options))} />
            </div>
          ))}
        </div>
      </Group>
      <Group title="Actions">
        {m.actions.length ? (
          m.actions.map((a, i) => (
            <Row key={i} name={a.name} meta="">
              <RollButton label={`${m.name}: ${a.name}`} text="Roll" onClick={() => send(monsterActionCard(m, a, options))} />
              <SendButton label={`Send ${a.name} to the chat`} onClick={() => send(textCard(a.name, m.name, a.text, 'action'))} />
            </Row>
          ))
        ) : (
          <Empty>No actions.</Empty>
        )}
      </Group>
      {m.traits && (
        <Group title="Traits">
          <Row name="Traits" meta="">
            <SendButton label={`Send ${m.name}’s traits to the chat`} onClick={() => send(textCard('Traits', m.name, m.traits))} />
          </Row>
        </Group>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <span className="font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">{title}</span>
      {children}
    </section>
  );
}

function Row({ name, meta, children }: { name: string; meta: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg border bg-background px-2 py-1.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium">{name}</span>
        {meta && <span className="truncate text-[11px] text-muted-foreground">{meta}</span>}
      </span>
      {children}
    </div>
  );
}

function RollButton({ label, title, text, onClick, disabled, strong }: { label: string; title?: string; text: string; onClick: () => void; disabled?: boolean; strong?: boolean }) {
  return (
    <button type="button" aria-label={label} title={title ?? label} disabled={disabled} onClick={onClick} className={cn('h-6 shrink-0 rounded-md border px-1.5 font-mono text-[11px] hover:bg-primary hover:text-primary-foreground disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-current', strong && 'border-foreground font-bold')}>
      {text}
    </button>
  );
}

function SendButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
      <MessageSquareShareIcon className="size-3.5" />
    </button>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[12.5px] text-muted-foreground">{children}</p>;
}
