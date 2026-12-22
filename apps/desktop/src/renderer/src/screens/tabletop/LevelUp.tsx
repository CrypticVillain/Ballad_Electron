import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, DicesIcon, SkipForwardIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { rollAndShow } from '@/components/tabletop/rolling';
import { RulesText } from '@/components/tabletop/RulesText';
import { Label } from '@/components/shared/bits';
import { AREA } from '@/components/shared/Field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { updateRecord } from '@/lib/actions';
import type { Trait } from '@/lib/compendium/classes';
import { sameName, useItems, useSpells } from '@/lib/compendium';
import { heldInvocations } from '@/lib/rulesets/warlock';
import { expertiseOptions, languageOptions, masteryOptions, type OrderId } from '@/lib/rulesets/building';
import { useCharacterRuleset } from '@/lib/rulesets/hooks';
import { featsOffered, improvedScores, levelPlan, levelUp, newSpellCounts, stylesOffered, type FeatPick, type LevelChoices, type LevelTarget } from '@/lib/rulesets/levelUp';
import { findByRuleset } from '@/lib/rulesets/lookup';
import { featById, featScores } from '@/lib/rulesets/srd52/origins';
import { classLine, isMulticlass } from '@/lib/multiclass';
import { ABILITY_NAME, averageLevelHp, modifier, signed } from '@/lib/tabletop';
import { ABILITIES, type Ability, type PlayerCharacter } from '@/lib/model';
import { cn } from '@/lib/utils';
import { FavoredLevelPicks, FeatPicks, SpellPicker } from './CharacterCreator';
import { favoredPicks } from '@/lib/rulesets/ranger';
import { ArcanumStep, InvocationStep, PactBoonStep, TomeChoice, useCantripFacts, type InvocationPick } from './LevelUpWarlock';

/**
 * LevelUpDialog — leveling up a step at a time: hit points (roll the hit die
 * or take the average), a subclass when the class gets one, the new features
 * (added to Features & Traits, with their uses), an ability score improvement
 * or a feat when the level brings one, and new spells and slots. A class from
 * the SRD fills it all in; any other class gets the same steps to fill by
 * hand. "Just Change The Number" skips it all.
 *
 * Add Another Class (or, for a multiclass character, the first step) picks
 * the class the level goes in: one they have, or a new one, which the SRD's
 * multiclassing rules apply to (lib/compendium/multiclass.ts): its
 * prerequisites (a table can ignore them), its few proficiencies, its 1st-level
 * features. Subclasses, improvements and spells go by the level in that class.
 *
 * Everything follows the character's ruleset (lib/rulesets): its classes'
 * tables, its subclass level, its Ability Score Improvement levels and (2024)
 * the Epic Boon at 19, with feats picked from its feats (or named by hand). A
 * warlock picks Eldritch Invocations (and may swap one), a 2014 Pact Boon at
 * 3 and a Mystic Arcanum at 11, 13, 15 and 17 (LevelUpWarlock.tsx).
 * A class's Expertise asks for the skills it doubles, its languages (2024
 * Deft Explorer, 2014 Favored Enemy) for the ones learned, a 2014 ranger's
 * favored enemies and terrains, a rise in the Weapon
 * Mastery count for the new weapons, a 2024 Divine or Primal Order for the
 * role (lib/rulesets/building.ts). Any pick can be left: the sheet takes it
 * by hand later.
 */
type Step = 'class' | 'hp' | 'subclass' | 'proficiencies' | 'features' | 'expertise' | 'favored' | 'languages' | 'mastery' | 'pact' | 'invocations' | 'arcanum' | 'asi' | 'spells' | 'review';
const STEP_LABEL: Record<Step, string> = { class: 'Class', hp: 'Hit Points', subclass: 'Subclass', proficiencies: 'Proficiencies', features: 'Features', expertise: 'Expertise', favored: 'Favored Enemy & Terrain', languages: 'Languages', mastery: 'Weapon Mastery', pact: 'Pact Boon', invocations: 'Invocations', arcanum: 'Mystic Arcanum', asi: 'Ability Scores', spells: 'Spells', review: 'Review' };

/** The level goes in a class they have, one of the SRD's they take up, or another class they name. */
type Target = { kind: 'advance'; index: number } | { kind: 'join'; id: string } | { kind: 'other' };

export function LevelUpDialog({ pc, onClose }: { pc: PlayerCharacter; onClose: () => void }) {
  const rules = useCharacterRuleset(pc);
  const items = useItems();
  const itemNamed = (name: string) => findByRuleset(items, name, rules);
  const [choosing, setChoosing] = useState(isMulticlass(pc));
  const [target, setTarget] = useState<Target>({ kind: 'advance', index: 0 });
  const [otherName, setOtherName] = useState('');
  const [ignore, setIgnore] = useState(false);
  const to: LevelTarget = target.kind === 'other' ? { kind: 'other', name: otherName } : target;
  const first = levelPlan(rules, pc, to);
  const [hitDie, setHitDie] = useState(first.entry.hitDie ?? first.cls?.hitDie ?? 8);
  const [hp, setHp] = useState<{ how: 'average' | 'roll'; value: number }>({ how: 'average', value: averageLevelHp(hitDie, pc.abilities.con) });
  const [subclass, setSubclass] = useState<{ srd: boolean; name: string }>({ srd: Boolean(first.cls?.subclass), name: first.cls?.subclass?.name ?? '' });
  const plan = levelPlan(rules, pc, to, subclass.srd);
  const { classes, joining, joined, entry, cls, level, classLevel, getsSubclass, settled, epic, asi, single } = plan;
  const gained = settled.gained;
  const [skip, setSkip] = useState<string[]>([]);
  const [custom, setCustom] = useState<Trait>({ name: '', text: '' });
  const [asiModeState, setAsiMode] = useState<'two' | 'one' | 'feat'>('two');
  const asiMode = epic ? 'feat' : asiModeState;
  const feats = featsOffered(rules, pc, level, epic);
  const [picks, setPicks] = useState<Ability[]>([]);
  const [feat, setFeat] = useState<FeatPick>({ name: '', text: '' });
  const featRules = feats.find((f) => f.id === feat.id);
  // A 2024 Fighting Style feature: a Fighting Style feat to pick.
  const styleOptions = plan.styles ? stylesOffered(rules, pc) : [];
  const [style, setStyle] = useState<string | null>(null);
  const scores = asi ? (asiMode === 'feat' && featRules ? featScores(pc.abilities, featRules, feat.choices ?? {}) : improvedScores(pc, asiMode, picks)) : pc.abilities;
  const counts = newSpellCounts(rules, cls, entry.level, classLevel, pc.abilities, scores);
  const after = counts.total;
  const newCantrips = counts.cantrips;
  const newSpells = counts.spells;
  const [spells, setSpells] = useState<{ name: string; level: number }[]>([]);
  // A warlock's choices: a Pact Boon (2014, level 3), invocations (and one swapped), a Mystic Arcanum.
  const { arcanum, getsBoon } = plan;
  const held = heldInvocations(pc.traits);
  const known = plan.invocationsKnown;
  const [invPicks, setInvPicks] = useState<InvocationPick[]>([]);
  const [replacing, setReplacing] = useState<string | null>(null);
  const needInvocations = Math.max(0, known - (held.length - (replacing ? 1 : 0)));
  const [boon, setBoon] = useState<string | null>(null);
  const [tome, setTome] = useState<{ name: string; level: number }[]>([]);
  const [arcanumSpell, setArcanumSpell] = useState<string | null>(null);
  const boonPick = getsBoon ? rules.pactBoons.find((b) => b.name === boon) : undefined;
  const have = [...(pc.traits ?? []).filter((f) => f.id !== replacing).map((f) => f.name), ...invPicks.map((p) => p.name), ...(boonPick ? [boonPick.name] : [])];
  const cantripFacts = useCantripFacts(pc, [...spells, ...tome], rules.sources);
  const allSpells = useSpells();
  const spellLevel = (name: string) => allSpells.find((s) => sameName(s.name, name))?.level ?? 1;
  const casts = Boolean(cls?.spellcasting && (after.maxLevel > 0 || after.cantrips > 0));
  // A new class's proficiencies: the few it gives to someone joining it, and a skill to pick (a bard's, ranger's or rogue's).
  const gives = joined ? rules.multiclass.multiclassProficiencies(joined) : { proficiencies: [], skills: [] };
  const [skill, setSkill] = useState<string | null>(null);
  const [instrument, setInstrument] = useState('');
  const skillChoices = gives.skills.filter((k) => !pc.skills.includes(k));
  const proficiencies = joined ? rules.multiclass.addProficiencies(pc.proficiencies ?? '', joined).replace('One Musical Instrument', instrument.trim() || 'One Musical Instrument') : (pc.proficiencies ?? '');
  const addedProficiencies = proficiencies.slice((pc.proficiencies ?? '').trimEnd().length).trim();
  // The class's picks (building.ts): Expertise, new weapons to master, a 2024 order.
  const [expertise, setExpertise] = useState<string[]>([]);
  const [masteries, setMasteries] = useState<string[]>([]);
  const [order, setOrder] = useState<OrderId | null>(null);
  const [languages, setLanguages] = useState<string[]>([]);
  // A 2014 ranger's favored enemies and terrains (ranger.ts), as many as the feature holds now less those picked before.
  const [favored, setFavored] = useState<NonNullable<LevelChoices['favored']>>({});
  const favoredHave = { enemy: favoredPicks(pc.traits, 'enemy'), terrain: favoredPicks(pc.traits, 'terrain') };
  const asksFavored = Boolean(plan.favored && (plan.favored.enemy > favoredHave.enemy.length || plan.favored.terrain > favoredHave.terrain.length));
  const languageFrom = plan.languages ? languageOptions(rules, { proficiencies }) : [];
  const expertiseFrom = plan.expertise ? expertiseOptions({ ...pc, skills: skill ? [...pc.skills, skill] : pc.skills }, plan.expertise) : [];
  const masteryFrom = plan.newMasteries ? masteryOptions(rules, { proficiencies }).filter((w) => !(pc.masteries ?? []).includes(w)) : [];
  const choices: LevelChoices = {
    hitDie,
    hp: hp.value,
    subclass,
    skip,
    custom,
    asi: { mode: asiMode, picks, feat },
    styles: style ? [{ id: style, name: featById(style)?.name ?? '', text: '' }] : [],
    spells,
    invocations: invPicks,
    replacing,
    boon,
    tome,
    arcanumSpell,
    skill,
    instrument,
    expertise,
    languages,
    favored,
    masteries,
    order,
  };
  const result = levelUp(rules, pc, to, choices, { item: itemNamed, spellLevel });
  const next = target.kind === 'advance' ? classes.map((c, i) => (i === target.index ? { ...c, level: classLevel, hitDie } : c)) : [...classes, { ...entry, level: 1, hitDie }];
  const multiSlots = single ? null : rules.multiclass.changeClasses(pc, next);
  /** A warlock's Pact Magic after this level, one class or several. */
  const pactAfter = single ? rules.pactAt(cls, level) : multiSlots?.pact;
  const steps: Step[] = [
    ...(choosing ? (['class'] as Step[]) : []),
    'hp',
    ...(getsSubclass ? (['subclass'] as Step[]) : []),
    ...(joined && (gives.proficiencies.length || skillChoices.length) ? (['proficiencies'] as Step[]) : []),
    'features',
    ...(plan.expertise ? (['expertise'] as Step[]) : []),
    ...(asksFavored ? (['favored'] as Step[]) : []),
    ...(plan.languages ? (['languages'] as Step[]) : []),
    ...(plan.newMasteries > 0 ? (['mastery'] as Step[]) : []),
    ...(getsBoon ? (['pact'] as Step[]) : []),
    ...(known > 0 ? (['invocations'] as Step[]) : []),
    ...(arcanum ? (['arcanum'] as Step[]) : []),
    ...(asi ? (['asi'] as Step[]) : []),
    ...(casts ? (['spells'] as Step[]) : []),
    'review',
  ];
  const [step, setStep] = useState<Step>(choosing ? 'class' : 'hp');
  const label = (s: Step) => (s === 'asi' && epic ? 'Epic Boon' : STEP_LABEL[s]);
  const at = steps.indexOf(step);
  const conChange = modifier(scores.con) - modifier(pc.abilities.con);
  const hpGain = result.hpGain;
  const ready = target.kind !== 'other' || Boolean(otherName.trim());

  /** The level goes in another class: the steps start over for it. */
  const pick = (t: Target) => {
    const was = t.kind === 'advance' ? classes[t.index]! : undefined;
    const c = t.kind === 'join' ? rules.classes.find((x) => x.id === t.id) : t.kind === 'advance' ? rules.classOf(was!) : undefined;
    const die = was?.hitDie ?? c?.hitDie ?? 8;
    setTarget(t);
    setHitDie(die);
    setHp({ how: 'average', value: averageLevelHp(die, pc.abilities.con) });
    setSubclass({ srd: Boolean(c?.subclass), name: c?.subclass?.name ?? '' });
    setSkip([]);
    setCustom({ name: '', text: '' });
    setPicks([]);
    setFeat({ name: '', text: '' });
    setStyle(null);
    setSpells([]);
    setSkill(null);
    setInvPicks([]);
    setReplacing(null);
    setBoon(null);
    setTome([]);
    setArcanumSpell(null);
    setExpertise([]);
    setMasteries([]);
    setOrder(null);
    setLanguages([]);
    setFavored({});
  };
  const addAnother = () => {
    setChoosing(true);
    setStep('class');
  };

  const apply = () => {
    const { changes, added } = result;
    const prior = Object.fromEntries(Object.keys(changes).map((k) => [k, pc[k as keyof PlayerCharacter]])) as Partial<PlayerCharacter>;
    updateRecord('pcs', pc.id, changes);
    toast(`Level ${level}!`, { description: `${pc.name || 'Your character'} gained ${hpGain} hit points${added.length ? ` and ${added.length} ${added.length === 1 ? 'feature' : 'features'}` : ''}.`, action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, prior) } });
    onClose();
  };

  const justNumber = () => {
    const changes = single ? { level } : rules.multiclass.changeClasses(pc, next);
    const prior = Object.fromEntries(Object.keys(changes).map((k) => [k, pc[k as keyof PlayerCharacter]])) as Partial<PlayerCharacter>;
    updateRecord('pcs', pc.id, changes);
    toast(`Level ${level}`, { description: 'Only the number changed: update the rest on the sheet.', action: { label: 'Undo', onClick: () => updateRecord('pcs', pc.id, prior) } });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <header className="flex flex-col gap-3 border-b px-6 pt-5 pb-4">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex flex-col gap-1">
              <DialogTitle className="font-display text-[28px] leading-none font-black uppercase">Level {level}</DialogTitle>
              <DialogDescription>
                {single
                  ? `${pc.name || 'Your character'}, ${cls?.name ?? pc.className ?? 'adventurer'} ${pc.level} → ${level}.`
                  : joining
                    ? `${pc.name || 'Your character'} takes up ${entry.className || 'a new class'} (level ${level} in all).`
                    : `${pc.name || 'Your character'}, ${entry.className} ${entry.level} → ${classLevel} (level ${level} in all).`}{' '}
                Proficiency {signed(rules.proficiencyBonus(level))}
                {rules.proficiencyBonus(level) > rules.proficiencyBonus(pc.level) && ' (up one)'}.
              </DialogDescription>
            </div>
            <span className="flex shrink-0 flex-col items-end gap-1.5">
              <Button variant="outline" size="sm" className="rounded-full font-mono text-xs tracking-[0.08em] uppercase" disabled={!ready} onClick={justNumber}>
                <SkipForwardIcon /> Just Change The Number
              </Button>
              {!choosing && (
                <Button variant="ghost" size="sm" className="rounded-full font-mono text-xs tracking-[0.08em] uppercase" onClick={addAnother}>
                  Add Another Class
                </Button>
              )}
            </span>
          </div>
          <nav aria-label="Steps" className="flex flex-wrap gap-1">
            {steps.map((s, i) => (
              <button key={s} type="button" aria-current={s === step ? 'step' : undefined} onClick={() => setStep(s)} className={cn('flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] text-muted-foreground', s === step && 'border-primary text-foreground', i < at && 'text-foreground')}>
                <span className={cn('flex size-4 items-center justify-center rounded-full font-mono text-[9px]', i < at ? 'bg-primary text-primary-foreground' : 'border')}>{i < at ? <CheckIcon className="size-2.5" strokeWidth={3} /> : i + 1}</span>
                {label(s)}
              </button>
            ))}
          </nav>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {step === 'class' && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">Go up a level in a class they have, or take up a new one. A new class needs a 13 in its key abilities, and so does each class they have.</p>
              <div role="group" aria-label="Classes they have" className="grid grid-cols-2 gap-2">
                {classes.map((c, i) => (
                  <Option key={i} on={target.kind === 'advance' && target.index === i} onClick={() => pick({ kind: 'advance', index: i })} title={`${c.className || 'Their Class'} ${c.level} → ${c.level + 1}`}>
                    {c.subclass || 'Level up in it'}
                  </Option>
                ))}
              </div>
              <Label>Take Up A New Class</Label>
              {(() => {
                const leaving = rules.multiclass.blockedBy(classes, undefined, pc.abilities);
                return (
                  leaving.length > 0 &&
                  !ignore && (
                    <p role="note" className="text-[13px] text-destructive">
                      To take up another class they need {leaving.map((c) => `${rules.multiclass.prerequisiteText(c)} (for ${c.name})`).join(', ')}.
                    </p>
                  )
                );
              })()}
              <div role="group" aria-label="New classes" className="grid grid-cols-3 gap-2">
                {rules.classes.filter((c) => !classes.some((have) => rules.classOf(have)?.id === c.id)).map((c) => {
                  const blocked = rules.multiclass.blockedBy(classes, c, pc.abilities).length > 0 && !ignore;
                  return (
                    <Option key={c.id} on={target.kind === 'join' && target.id === c.id} disabled={blocked} onClick={() => pick({ kind: 'join', id: c.id })} title={c.name}>
                      Needs {rules.multiclass.prerequisiteText(c)}
                    </Option>
                  );
                })}
                <Option on={target.kind === 'other'} onClick={() => pick({ kind: 'other' })} title="Something Else">
                  <input aria-label="Class name" value={otherName} placeholder="Name it" onClick={(e) => e.stopPropagation()} onFocus={() => target.kind !== 'other' && pick({ kind: 'other' })} onChange={(e) => setOtherName(e.target.value)} className="w-full bg-transparent text-[13px] text-foreground outline-none" />
                </Option>
              </div>
              <label className="flex items-center gap-2 text-[13px]">
                <Checkbox
                  checked={ignore}
                  onCheckedChange={(v) => {
                    setIgnore(v === true);
                    if (v !== true && target.kind === 'join' && rules.multiclass.blockedBy(classes, joined, pc.abilities).length) pick({ kind: 'advance', index: 0 });
                  }}
                />
                Ignore the ability score prerequisites (our table doesn’t use them)
              </label>
            </div>
          )}

          {step === 'proficiencies' && joined && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">{joined.name} as another class trains them in less than starting in it: {gives.proficiencies.length ? gives.proficiencies.join(', ') : 'nothing new'}{gives.skills.length ? ', and one skill' : ''}. No new saving throws.</p>
              {gives.proficiencies.includes('One Musical Instrument') && (
                <input aria-label="Musical instrument" value={instrument} placeholder="Which instrument? (Lute, flute…)" onChange={(e) => setInstrument(e.target.value)} className="rounded-lg border px-3 py-2 text-[14px] outline-none focus:border-primary" />
              )}
              {skillChoices.length > 0 && (
                <div role="group" aria-label="Pick a skill" className="flex flex-wrap gap-1.5">
                  {skillChoices.map((k) => (
                    <Pick key={k} on={skill === k} onClick={() => setSkill(skill === k ? null : k)}>
                      {k}
                    </Pick>
                  ))}
                </div>
              )}
              <p className="font-mono text-[13px]">{addedProficiencies ? `Added: ${addedProficiencies}` : 'They have all of these already.'}</p>
            </div>
          )}

          {step === 'hp' && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">
                Each level adds one roll of the hit die plus your Constitution modifier ({signed(modifier(pc.abilities.con))}), or the average if you’d rather not risk it.
                {joining && ' A new class’s first level is no different: its hit die, rolled or the average.'}
              </p>
              {!cls && (
                <div className="flex items-center gap-2">
                  <Label>Hit Die</Label>
                  {[6, 8, 10, 12].map((d) => (
                    <Pick
                      key={d}
                      on={hitDie === d}
                      onClick={() => {
                        setHitDie(d);
                        setHp({ how: 'average', value: averageLevelHp(d, pc.abilities.con) });
                      }}
                    >
                      d{d}
                    </Pick>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Option on={hp.how === 'average'} onClick={() => setHp({ how: 'average', value: averageLevelHp(hitDie, pc.abilities.con) })} title={`Take ${averageLevelHp(hitDie, pc.abilities.con)}`}>
                  The average: {hitDie / 2 + 1} {signed(modifier(pc.abilities.con))}
                </Option>
                <Option
                  on={hp.how === 'roll'}
                  onClick={() => {
                    const r = rollAndShow(`1d${hitDie}${modifier(pc.abilities.con) ? signed(modifier(pc.abilities.con)) : ''}`, `${pc.name || 'Character'} · Level ${level} Hit Points`);
                    if (r) setHp({ how: 'roll', value: Math.max(1, r.total) });
                  }}
                  title={hp.how === 'roll' ? `Rolled ${hp.value}` : `Roll 1d${hitDie}`}
                >
                  <span className="flex items-center gap-1">
                    <DicesIcon className="size-3.5" /> {hp.how === 'roll' ? 'Click to roll again' : `1d${hitDie} ${signed(modifier(pc.abilities.con))}, at least 1`}
                  </span>
                </Option>
              </div>
              <p className="font-mono text-[13px]">
                Hit points: {pc.hp.max} → <span className="font-semibold text-primary">{pc.hp.max + hpGain}</span>
                {conChange !== 0 && ` (with ${signed(conChange * level)} from the new Constitution)`}
              </p>
            </div>
          )}

          {step === 'subclass' && cls?.subclass && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">At level {classLevel} a {cls.name.toLowerCase()} picks their path. The SRD has one; name another if your table uses it, and add its features by hand.</p>
              <div className="grid grid-cols-2 gap-2">
                <Option on={subclass.srd} onClick={() => setSubclass({ srd: true, name: cls.subclass!.name })} title={cls.subclass.name}>
                  From the SRD, with its features
                </Option>
                <Option on={!subclass.srd} onClick={() => setSubclass({ srd: false, name: subclass.srd ? '' : subclass.name })} title="Another">
                  <input aria-label="Subclass" value={subclass.srd ? '' : subclass.name} placeholder="Name it" onClick={(e) => e.stopPropagation()} onFocus={() => setSubclass((s) => ({ srd: false, name: s.srd ? '' : s.name }))} onChange={(e) => setSubclass({ srd: false, name: e.target.value })} className="w-full bg-transparent text-[13px] text-foreground outline-none" />
                </Option>
              </div>
              {subclass.srd && cls.subclass.text && <RulesText text={cls.subclass.text} className="text-[13.5px]" />}
            </div>
          )}

          {step === 'features' && (
            <div className="flex flex-col gap-3">
              {cls ? (
                gained.length ? (
                  <>
                    <p className="text-[14px] text-muted-foreground">New at {single ? `level ${level}` : `${cls.name} level ${classLevel}`}. Each goes into Features & Traits, with its uses and roll where it has them; untick any you don’t want added.</p>
                    {gained.map(({ trait, source }) => {
                      const on = !skip.includes(trait.name);
                      return (
                        <article key={trait.name} className={cn('flex flex-col gap-1.5 rounded-xl border px-4 py-3', !on && 'opacity-55')}>
                          <label className="flex items-center gap-2.5">
                            <input type="checkbox" checked={on} onChange={() => setSkip(on ? [...skip, trait.name] : skip.filter((n) => n !== trait.name))} className="size-4 accent-[var(--primary)]" />
                            <span className="flex-1 text-[14px] font-semibold">{trait.name}</span>
                            <span className="font-mono text-[10.5px] text-muted-foreground uppercase">{source}</span>
                          </label>
                          <RulesText text={trait.text} className="gap-1.5 text-[13px] leading-normal text-foreground/85" />
                        </article>
                      );
                    })}
                  </>
                ) : (
                  <p className="text-[14px] text-muted-foreground">No new features at {single ? `level ${level}` : `${cls.name} level ${classLevel}`}{asi ? ', but an ability score improvement is next' : ''}. Counted features (uses, dice) are brought up to the new level for you.</p>
                )
              ) : (
                <>
                  <p className="text-[14px] text-muted-foreground">{entry.className || 'This class'} isn’t one of the SRD’s, so add what it gains at level {classLevel} here (or later, on the sheet).</p>
                  <input aria-label="Feature name" value={custom.name} placeholder="Feature name" onChange={(e) => setCustom({ ...custom, name: e.target.value })} className="rounded-lg border px-3 py-2 text-[14px] outline-none focus:border-primary" />
                  <Textarea aria-label="What it does" rows={4} value={custom.text} placeholder="What it does. “Once you use it, you must finish a long rest…” gives it a use to tick off." onChange={(e) => setCustom({ ...custom, text: e.target.value })} className={cn(AREA, 'text-[13.5px]')} />
                </>
              )}
              {settled.had.map((h) => (
                <p key={h.trait.name} role="note" className="text-[13px] text-muted-foreground">
                  {h.trait.name} isn’t added: they have it from {h.from} already, and the two don’t add up.
                </p>
              ))}
              {plan.orders.length > 0 && !plan.orders.every((o) => skip.includes(o.feature)) && (
                <section aria-label={plan.orders[0]!.feature} className="flex flex-col gap-1.5">
                  <p className="text-[14px] text-muted-foreground">{plan.orders[0]!.feature}: pick a role (or leave it, and pick it on the feature later).</p>
                  <div role="group" aria-label={`${plan.orders[0]!.feature} roles`} className="flex flex-wrap gap-1.5">
                    {plan.orders.map((o) => (
                      <Pick key={o.id} on={order === o.id} onClick={() => setOrder(order === o.id ? null : o.id)}>
                        {o.name}
                      </Pick>
                    ))}
                  </div>
                </section>
              )}
              {styleOptions.length > 0 && (
                <section aria-label="Fighting Style feat" className="flex flex-col gap-1.5">
                  <p className="text-[14px] text-muted-foreground">A Fighting Style is a feat of that kind: pick one (or leave it, and add it on the sheet).</p>
                  <div role="group" aria-label="Fighting Style feats" className="flex flex-wrap gap-1.5">
                    {styleOptions.map((f) => (
                      <Pick key={f.id} on={style === f.id} onClick={() => setStyle(style === f.id ? null : f.id)}>
                        {f.name}
                      </Pick>
                    ))}
                  </div>
                </section>
              )}
              {settled.replaced.length > 0 && (
                <p role="note" className="text-[13px] text-muted-foreground">
                  {gained.map((g) => g.trait.name).filter((n) => /^(Extra Attack|Channel Divinity)/.test(n)).join(', ')} takes the place of {(pc.traits ?? []).filter((f) => settled.replaced.includes(f.id)).map((f) => `the ${f.source}’s ${f.name}`).join(', ')}.
                </p>
              )}
            </div>
          )}

          {step === 'expertise' && plan.expertise && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">
                {plan.expertise.feature}: pick {plan.expertise.count === 1 ? 'one' : plan.expertise.count} of their proficiencies{plan.expertise.skills ? ` (${plan.expertise.skills.join(', ')})` : ''} to double the Proficiency Bonus for. Or leave it, and set it on the sheet’s skills later.
              </p>
              {expertiseFrom.length ? (
                <div role="group" aria-label="Expertise picks" className="flex flex-wrap gap-1.5">
                  {expertiseFrom.map((k) => (
                    <Pick key={k} on={expertise.includes(k)} onClick={() => setExpertise(expertise.includes(k) ? expertise.filter((x) => x !== k) : [...expertise, k].slice(-plan.expertise!.count))}>
                      {k}
                    </Pick>
                  ))}
                </div>
              ) : (
                <p role="note" className="text-[13px] text-muted-foreground">No proficiency to pick from yet: add one on the sheet, then set its Expertise there.</p>
              )}
              <p className="font-mono text-[12.5px] text-muted-foreground">
                {expertise.length} / {plan.expertise.count}
              </p>
            </div>
          )}

          {step === 'favored' && plan.favored && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">Favored Enemy and Natural Explorer grow: pick what’s new, or leave it for the feature’s card on the sheet.</p>
              <FavoredLevelPicks title="Pick" totals={plan.favored} have={favoredHave} pick={{ favored }} onChange={setFavored} />
            </div>
          )}

          {step === 'languages' && plan.languages && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">
                {plan.languages.feature}: {plan.languages.count === 1 ? 'a language' : `${plan.languages.count} languages`} of their choice{plan.languages.feature === 'Favored Enemy' ? ' (one their favored enemies speak, if they speak one)' : ''}. Or leave it, and add them to Proficiencies & Training on the sheet.
              </p>
              <div role="group" aria-label="Languages to learn" className="flex flex-wrap gap-1.5">
                {languageFrom.map((l) => (
                  <Pick key={l} on={languages.includes(l)} onClick={() => setLanguages(languages.includes(l) ? languages.filter((x) => x !== l) : [...languages, l].slice(-plan.languages!.count))}>
                    {l}
                  </Pick>
                ))}
              </div>
              <p className="font-mono text-[12.5px] text-muted-foreground">
                {languages.length} / {plan.languages.count}
              </p>
            </div>
          )}

          {step === 'mastery' && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">
                Weapon Mastery: {plan.masteries.before} → {plan.masteries.after} kinds of weapon. Pick {plan.newMasteries === 1 ? 'one more' : `${plan.newMasteries} more`} they’re proficient with, or leave it for the sheet.
              </p>
              <div role="group" aria-label="Weapons to master" className="flex flex-wrap gap-1.5">
                {masteryFrom.map((w) => (
                  <Pick key={w} on={masteries.includes(w)} onClick={() => setMasteries(masteries.includes(w) ? masteries.filter((x) => x !== w) : [...masteries, w].slice(-plan.newMasteries))}>
                    {w} · {rules.play.weaponMastery?.masteryOf(w)}
                  </Pick>
                ))}
              </div>
            </div>
          )}

          {step === 'pact' && <PactBoonStep boons={rules.pactBoons} pick={boon} onPick={setBoon} cantrips={tome} onCantrips={setTome} sources={rules.sources} />}

          {step === 'invocations' && (
            <>
              <InvocationStep rules={rules} level={classLevel} held={held} have={have} need={needInvocations} cantrips={cantripFacts} picks={invPicks} onPicks={setInvPicks} replacing={replacing} onReplacing={setReplacing} />
              {!rules.pactBoons.length && invPicks.some((p) => p.name === 'Pact of the Tome') && <TomeChoice picked={tome} onChange={setTome} sources={rules.sources} />}
            </>
          )}

          {step === 'arcanum' && arcanum && <ArcanumStep level={arcanum} pick={arcanumSpell} onPick={setArcanumSpell} sources={rules.sources} />}

          {step === 'asi' && (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted-foreground">{epic ? 'An Epic Boon: a feat of that kind, or another feat you qualify for.' : 'An ability score improvement: +2 to one score or +1 to two (none past 20), or a feat in its place.'}</p>
              {!epic && (
                <div className="grid grid-cols-3 gap-2">
                  <Option on={asiMode === 'two'} onClick={() => setAsiMode('two')} title="+1 And +1">
                    Two scores, one each
                  </Option>
                  <Option on={asiMode === 'one'} onClick={() => setAsiMode('one')} title="+2">
                    One score, twice
                  </Option>
                  <Option on={asiMode === 'feat'} onClick={() => setAsiMode('feat')} title="A Feat">
                    Instead of scores
                  </Option>
                </div>
              )}
              {asiMode === 'feat' ? (
                <>
                  {feats.length > 0 && (
                    <div role="group" aria-label="Feats" className="flex flex-wrap gap-1.5">
                      {feats.map((f) => (
                        <Pick key={f.name} on={feat.name === f.name} onClick={() => setFeat(feat.name === f.name ? { name: '', text: '' } : { id: f.id, name: f.name, text: f.text, choices: {} })}>
                          {f.name}
                        </Pick>
                      ))}
                    </div>
                  )}
                  {featRules ? (
                    <FeatPicks feat={featRules} title={epic && featRules.category === 'Epic Boon' ? 'Epic Boon' : 'Feat'} choices={feat.choices ?? {}} scores={pc.abilities} onChange={(c) => setFeat({ ...feat, choices: { ...feat.choices, ...c } })} sources={rules.sources} />
                  ) : (
                    <>
                      <input aria-label="Feat" value={feat.name} placeholder="Or name a feat (Grappler, Alert…)" onChange={(e) => setFeat({ name: e.target.value, text: feat.text })} className="rounded-lg border px-3 py-2 text-[14px] outline-none focus:border-primary" />
                      <Textarea aria-label="What the feat does" rows={4} value={feat.text} placeholder="What it does (and any score it raises: change that on the sheet)." onChange={(e) => setFeat({ ...feat, text: e.target.value })} className={cn(AREA, 'text-[13.5px]')} />
                    </>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {ABILITIES.map((a) => {
                    const on = picks.includes(a);
                    const max = pc.abilities[a] >= 20;
                    return (
                      <button
                        key={a}
                        type="button"
                        aria-pressed={on}
                        disabled={max}
                        onClick={() => setPicks(on ? picks.filter((p) => p !== a) : [...picks, a].slice(asiMode === 'one' ? -1 : -2))}
                        className={cn('flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left hover:border-foreground/30 disabled:opacity-40', on && 'border-primary bg-primary/8 ring-1 ring-primary')}
                      >
                        <span className="flex flex-col">
                          <span className="label text-[9.5px]">{ABILITY_NAME[a]}</span>
                          <span className="font-mono text-[12px] text-muted-foreground">
                            {pc.abilities[a]} ({signed(modifier(pc.abilities[a]))})
                          </span>
                        </span>
                        <span className="font-display text-[24px] leading-none font-black">{scores[a]}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === 'spells' && cls && (
            <div className="flex flex-col gap-4">
              <SlotTable before={single ? rules.slotsAt(cls, pc.level) : pc.slots} after={single ? rules.slotsAt(cls, level) : multiSlots!.slots!} />
              {pactAfter && (
                <p className="font-mono text-[13px]">
                  Pact Magic: {pactAfter.max} level {pactAfter.level} {pactAfter.max === 1 ? 'slot' : 'slots'}, back on a short rest.
                </p>
              )}
              <p className="text-[14px] text-muted-foreground">
                {after.prepared
                  ? `${cls.name}s prepare spells from their list (${after.spells} now${cls.id === 'wizard' ? `; ${newSpells} more for the spellbook` : ''}). Add any you want on the sheet${newCantrips ? `, and ${newCantrips} new cantrip${newCantrips > 1 ? 's' : ''}` : ''}.`
                  : newSpells || newCantrips
                    ? `${newSpells ? `${newSpells} new spell${newSpells > 1 ? 's' : ''}` : ''}${newSpells && newCantrips ? ' and ' : ''}${newCantrips ? `${newCantrips} new cantrip${newCantrips > 1 ? 's' : ''}` : ''} to learn, up to level ${after.maxLevel}.`
                    : 'No new spells to learn this level, only the slots above.'}
              </p>
              {(newSpells > 0 || newCantrips > 0 || after.prepared) && (
                <SpellPicker className={rules.multiclass.spellListOf(next.find((c) => c.className === entry.className) ?? entry)} maxLevel={after.maxLevel} cantrips={newCantrips} spells={after.prepared && cls.id !== 'wizard' ? Math.max(newSpells, 6) : newSpells} picked={spells} onChange={setSpells} sources={rules.sources} />
              )}
            </div>
          )}

          {step === 'review' && (
            <div className="flex flex-col gap-3 text-[14px]">
              <Line label="Level">
                {pc.level} → {level}
              </Line>
              <Line label="Hit Points">
                {pc.hp.max} → {pc.hp.max + hpGain} ({hp.how === 'roll' ? 'rolled' : 'average'})
              </Line>
              {!single && <Line label="Classes">{classLine({ ...pc, ...rules.multiclass.changeClasses(pc, next, false) })}</Line>}
              {getsSubclass && subclass.name && <Line label="Subclass">{subclass.name}</Line>}
              {joined && <Line label="Proficiencies">{[addedProficiencies, skill].filter(Boolean).join(', ') || 'None new'}</Line>}
              {boonPick && <Line label="Pact Boon">{boonPick.name}</Line>}
              {known > 0 && (invPicks.length > 0 || replacing) && <Line label="Invocations">{[...invPicks.map((p) => `${p.name}${p.choice ? ` (${p.choice})` : ''}`), ...(replacing ? [`in place of ${held.find((h) => h.id === replacing)?.name}`] : [])].join(', ')}</Line>}
              {arcanum && <Line label="Mystic Arcanum">{arcanumSpell ?? 'None picked yet'}</Line>}
              {asi && <Line label={asiMode === 'feat' ? (epic ? 'Epic Boon' : 'Feat') : 'Scores'}>{asiMode === 'feat' ? feat.name || 'Not named yet' : ABILITIES.filter((a) => scores[a] !== pc.abilities[a]).map((a) => `${ABILITY_NAME[a]} ${pc.abilities[a]} → ${scores[a]}`).join(', ') || 'None picked yet'}</Line>}
              {asi && asiMode === 'feat' && ABILITIES.some((a) => (result.changes.abilities ?? pc.abilities)[a] !== pc.abilities[a]) && <Line label="Scores">{ABILITIES.filter((a) => result.changes.abilities![a] !== pc.abilities[a]).map((a) => `${ABILITY_NAME[a]} ${pc.abilities[a]} → ${result.changes.abilities![a]}`).join(', ')}</Line>}
              {style && <Line label="Fighting Style">{featById(style)?.name}</Line>}
              {order && <Line label={plan.orders[0]?.feature ?? 'Order'}>{plan.orders.find((o) => o.id === order)?.name}</Line>}
              {plan.expertise && <Line label="Expertise">{expertise.join(', ') || 'None picked (set it on the sheet)'}</Line>}
              {plan.languages && <Line label="Languages">{languages.join(', ') || 'None picked (add them on the sheet)'}</Line>}
              {plan.newMasteries > 0 && <Line label="Weapon Mastery">{masteries.join(', ') || 'None picked (set it on the sheet)'}</Line>}
              {result.changes.ac !== undefined && result.changes.ac !== pc.ac && (
                <Line label="Armor Class">
                  {pc.ac} → {result.changes.ac}
                </Line>
              )}
              <Line label="New Features">{[...gained.filter((g) => !skip.includes(g.trait.name)).map((g) => g.trait.name), ...(custom.name ? [custom.name] : [])].join(', ') || 'None'}</Line>
              {casts && <Line label="New Spells">{spells.map((s) => s.name).join(', ') || 'None'}</Line>}
            </div>
          )}
        </div>

        <footer className="flex items-center gap-2 border-t px-6 py-3">
          <Button variant="ghost" disabled={at === 0} onClick={() => setStep(steps[at - 1]!)}>
            <ArrowLeftIcon /> Back
          </Button>
          <span className="flex-1" />
          {step === 'review' ? (
            <Button disabled={!ready} onClick={apply}>
              <CheckIcon /> Level Up
            </Button>
          ) : (
            <Button disabled={!ready} onClick={() => setStep(steps[at + 1]!)}>
              Next: {label(steps[at + 1]!)} <ArrowRightIcon />
            </Button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function SlotTable({ before, after }: { before: [number, number][]; after: [number, number][] }) {
  const levels = after.map(([max], i) => ({ level: i + 1, was: before[i]![0], now: max })).filter((s) => s.now > 0 || s.was > 0);
  if (!levels.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {levels.map((s) => (
        <div key={s.level} className={cn('flex flex-col items-center rounded-lg border px-3 py-1.5', s.now > s.was && 'border-primary')}>
          <span className="label text-[9px]">Level {s.level}</span>
          <span className="text-[15px] font-semibold">
            {s.now}
            {s.now > s.was && <span className="text-[11px] text-primary"> +{s.now - s.was}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function Option({ on, onClick, title, disabled, children }: { on: boolean; onClick: () => void; title: string; disabled?: boolean; children?: ReactNode }) {
  const choose = () => !disabled && onClick();
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={on}
      aria-disabled={disabled || undefined}
      onClick={choose}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        choose();
      }}
      className={cn('flex cursor-default flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-left outline-none hover:border-foreground/30 focus-visible:border-primary', on && 'border-primary bg-primary/8 ring-1 ring-primary', disabled && 'opacity-45 hover:border-border')}
    >
      <span className="text-[14px] font-semibold">{title}</span>
      {children && <span className="w-full text-[12.5px] text-muted-foreground">{children}</span>}
    </div>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('h-7 rounded-full border px-2.5 font-mono text-[12px]', on && 'border-primary bg-primary/12')}>
      {children}
    </button>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 border-b pb-2">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span>{children}</span>
    </div>
  );
}
