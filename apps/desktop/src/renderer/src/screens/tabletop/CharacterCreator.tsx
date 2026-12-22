import { useNavigate } from '@tanstack/react-router';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, DicesIcon, MinusIcon, PlusIcon, SearchIcon, SkipForwardIcon, SparklesIcon, UserRoundPlusIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/shared/bits';
import { Hint } from '@/components/shared/Hint';
import { SelectField } from '@/components/shared/SelectField';
import { TopBar } from '@/components/shared/TopBar';
import { Button } from '@/components/ui/button';
import { createMyCharacter } from '@/lib/actions';
import { levelLabel, sameName, useItems, useSpells } from '@/lib/compendium';
import type { AbilityMethod, CharacterClass, Draft } from '@/lib/compendium/classes';
import { RulesetField } from '@/components/shared/RulesetField';
import { DEFAULT_RULESET, RULESETS, type Ruleset, type RulesetId } from '@/lib/rulesets';
import { findByRuleset } from '@/lib/rulesets/lookup';
import { ancestriesFor } from '@/lib/rulesets/ancestry';
import {
  ALIGNMENTS,
  backgroundById,
  draftHasStyle,
  featById,
  GAMING_SETS,
  increaseChoices,
  LANGUAGES,
  lineageOf,
  originFeats,
  originOf,
  SKILL_NAMES,
  speciesById,
  speciesTraits,
  SPELL_LISTS,
  TOOLS,
  type Feat2024,
  type FeatChoices,
  type OriginPicks,
} from '@/lib/rulesets/srd52/origins';
import { ABILITY_NAME, averageLevelHp, modifier, POINT_BUY, POINT_BUY_BUDGET, pointBuyCost, roll, signed, SKILLS, STANDARD_ARRAY } from '@/lib/tabletop';
import { useWorld } from '@/lib/hooks';
import { useVault } from '@/stores/vault';
import { bringCharacter } from '@/tabletop/members/actions';
import { campaignOptions, useCampaigns } from '@/tabletop/members/campaigns';
import { ABILITIES, type Abilities, type Ability, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { favoredAt, favoredPicks, type FavoredKind } from '@/lib/rulesets/ranger';
import { FavoredPicks } from './RangerPicks';
import { buildCharacterAt, buildSteps, expertiseAt, expertiseOptions, languageOptions, languagesAt, masteryOptions, orderCantrips, ordersAt, THIEVES_TOOLS, type BuildPicks, type LanguageGrant, type LevelPicks } from '@/lib/rulesets/building';
import { featsOffered, improvedScores, levelPlan, newSpellCounts, stylesOffered } from '@/lib/rulesets/levelUp';
import { heldInvocations, INVOCATION_SOURCE, invocationsKnown } from '@/lib/rulesets/warlock';
import { ArcanumStep, InvocationStep, PactBoonStep, TomeChoice, useCantripFacts } from './LevelUpWarlock';
import { masteryCount } from '@/lib/rulesets/mastery';
import { cn } from '@/lib/utils';
import { NameSuggest } from '@/names/NameSuggest';

/**
 * /create — the character creator: a walkthrough from a name to a finished
 * sheet, a step at a time (species, class, background, ability scores,
 * equipment, spells for a caster, then a look at the whole thing), with the
 * sheet taking shape in the preview beside it. Every step can be left as it
 * is, and Skip makes the character from what's picked so far (nothing, if you
 * skip at once) so you can fill in the sheet yourself.
 *
 * It builds by the rules of the campaign picked (lib/rulesets), shown at the
 * top; for a character in no campaign, by the Ruleset picked on the first
 * step (the latest rules to start). The steps and their order are the
 * ruleset's. Under the 2024 rules (abilityBonuses 'background',
 * lib/rulesets/srd52/origins.ts) the class comes first, then the background
 * (its three ability increases, Origin feat, skills and tool), then the
 * species (lineage, size, languages; a human's Versatile feat), and the
 * equipment step adds the background's package A or its gold.
 *
 * Class Choices (after the scores, when the class asks for any): a 2024
 * cleric's or druid's order, Expertise, Weapon Mastery, and for a character
 * made past 1st level each level's hit points (the average, or a roll typed
 * in), subclass, Fighting Style, and ability score improvement or feat (2024:
 * those they qualify for; an Epic Boon at 19). The sheet is made at level 1
 * and taken up a level at a time by Level Up's own logic
 * (lib/rulesets/building.ts). Every pick can be left for the sheet.
 */
type Step = Ruleset['creation']['steps'][number] | 'choices';
const STEP_LABEL: Record<Step, string> = { basics: 'Name', species: 'Species', class: 'Class', background: 'Background', abilities: 'Ability Scores', choices: 'Class Choices', equipment: 'Equipment', spells: 'Spells', review: 'Review' };

export function CharacterCreator() {
  const navigate = useNavigate();
  const world = useWorld();
  const items = useItems();
  const campaigns = useCampaigns();
  // A character out of any campaign plays by the ruleset picked here; in one, by the campaign's.
  const [own, setOwn] = useState<RulesetId>(DEFAULT_RULESET);
  const [draft, setDraft] = useState<Draft>(() => ({ ...RULESETS[own].creation.emptyDraft(world?.id ?? null), base: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }));
  const rulesetId = draft.worldId ? (campaigns.find((c) => c.id === draft.worldId)?.ruleset ?? own) : own;
  const rules = RULESETS[rulesetId];
  const set = (changes: Partial<Draft>) => setDraft((d) => ({ ...d, ...changes }));
  const cls = rules.creation.draftClass(draft);
  // Spells: level 1's (each later level's new ones are in Class Choices).
  const firstSpells = rules.spellCounts(cls, 1, rules.creation.finalScores(draft));
  const casts = firstSpells.maxLevel > 0 || firstSpells.cantrips > 0;
  // Class Choices: after the scores, when there's something to pick.
  const choosing = draft.level > 1 || Boolean(cls && (ordersAt(rules, cls, 1).length || expertiseAt(rules, cls, 1) || languagesAt(rules, cls, 1) || favoredAt(rules, cls, 1) || (cls.id === 'warlock' && invocationsKnown(rules, 1)) || masteryCount(rules, { className: cls.name, classId: cls.id, level: draft.level })));
  const steps: Step[] = rules.creation.steps.filter((s) => s !== 'spells' || casts).flatMap((s): Step[] => (s === 'abilities' && choosing ? ['abilities', 'choices'] : [s]));
  const [step, setStep] = useState<Step>('basics');
  const at = Math.max(0, steps.indexOf(step));
  // Gear by the rules' own version of each item (the SRD 5.2's Shield and Longbow under the 2024 rules).
  const itemNamed = (name: string) => findByRuleset(items, name, rules);
  const allSpells = useSpells();
  const spellLevel = (name: string) => allSpells.find((sp) => sameName(sp.name, name))?.level ?? 1;
  const build = (d: Draft) => buildCharacterAt(rules, d, itemNamed, spellLevel);

  const finish = (skipped: boolean) => {
    const pc = createMyCharacter({ ...build(draft), ruleset: rules.id });
    // Made for a campaign another account runs (one you've joined): into its party.
    if (pc.worldId && !useVault.getState().vault.worlds[pc.worldId]) bringCharacter(pc, pc.worldId);
    toast(skipped ? 'Character Made' : `${pc.name || 'Your Character'} Is Ready`, { description: skipped ? 'Fill in the rest on the sheet.' : `Level ${pc.level} ${pc.species} ${pc.className}`.replace(/\s+/g, ' ') });
    void navigate({ to: '/' });
  };

  return (
    <main data-surface="page" className="flex min-w-0 flex-1 flex-col bg-background">
      <TopBar crumbs={['New Character', STEP_LABEL[step]]}>
        <Hint label={draft.worldId ? 'The campaign’s rules' : 'The rules this character is made by (pick them on the first step)'}>
          <span role="note" aria-label="Ruleset in use" className="rounded-full border px-2.5 py-1 font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
            {rules.short}
          </span>
        </Hint>
        <Hint label="Make the character from what's picked so far, and fill in the sheet yourself">
          <Button variant="outline" size="sm" className="rounded-full font-mono text-xs tracking-[0.08em] uppercase" onClick={() => finish(true)}>
            <SkipForwardIcon /> Skip, Fill In The Sheet
          </Button>
        </Hint>
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Steps" className="flex w-[210px] shrink-0 flex-col gap-0.5 border-r bg-sidebar px-3 py-5">
          {steps.map((s, i) => (
            <button
              key={s}
              type="button"
              aria-current={s === step ? 'step' : undefined}
              onClick={() => setStep(s)}
              className={cn('flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground', s === step && 'bg-sidebar-accent font-medium text-foreground')}
            >
              <span className={cn('flex size-5 items-center justify-center rounded-full border font-mono text-[10px]', i < at && 'border-primary bg-primary text-primary-foreground', s === step && 'border-primary text-primary')}>
                {i < at ? <CheckIcon className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              {STEP_LABEL[s]}
            </button>
          ))}
        </nav>
        <div className="@container flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-8 pt-7 pb-10">
              {step === 'basics' && <Basics draft={draft} set={set} rules={rules} own={own} setOwn={setOwn} />}
              {step === 'species' && (rules.creation.abilityBonuses === 'background' ? <SpeciesStep2024 draft={draft} set={set} rules={rules} /> : <SpeciesStep draft={draft} set={set} rules={rules} />)}
              {step === 'class' && <ClassStep draft={draft} set={set} rules={rules} />}
              {step === 'background' && (rules.creation.abilityBonuses === 'background' ? <BackgroundStep2024 draft={draft} set={set} rules={rules} /> : <BackgroundStep draft={draft} set={set} rules={rules} />)}
              {step === 'abilities' && <AbilitiesStep draft={draft} set={set} rules={rules} />}
              {step === 'choices' && <ChoicesStep draft={draft} set={set} rules={rules} itemNamed={itemNamed} spellLevel={spellLevel} />}
              {step === 'equipment' && <EquipmentStep draft={draft} set={set} rules={rules} itemNamed={itemNamed} />}
              {step === 'spells' && cls && <SpellsStep draft={draft} set={set} rules={rules} cls={cls} />}
              {step === 'review' && <Review draft={draft} rules={rules} build={build} />}
            </div>
          </div>
          <footer className="flex items-center gap-2 border-t px-8 py-3">
            <Button variant="ghost" disabled={at === 0} onClick={() => setStep(steps[at - 1]!)}>
              <ArrowLeftIcon /> Back
            </Button>
            <span className="flex-1 text-center font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
              Step {at + 1} Of {steps.length}
            </span>
            {step === 'review' ? (
              <Button onClick={() => finish(false)}>
                <UserRoundPlusIcon /> Create Character
              </Button>
            ) : (
              <Button onClick={() => setStep(steps[at + 1]!)}>
                Next: {STEP_LABEL[steps[at + 1]!]} <ArrowRightIcon />
              </Button>
            )}
          </footer>
        </div>
        <Preview draft={draft} rules={rules} build={build} />
      </div>
    </main>
  );
}

type StepProps = { draft: Draft; set: (changes: Partial<Draft>) => void; rules: Ruleset };

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex flex-col gap-1.5">
      <h1 className="font-display text-[34px] leading-none font-black uppercase">{title}</h1>
      {children && <p className="max-w-[62ch] text-[14px] text-muted-foreground">{children}</p>}
    </header>
  );
}

// ── Steps ───────────────────────────────────────────────────────────────

function Basics({ draft, set, rules, own, setOwn }: StepProps & { own: RulesetId; setOwn: (id: RulesetId) => void }) {
  const campaigns = useCampaigns();
  return (
    <>
      <Heading title="Who Are They?">{`A name to start (you can change everything later). Then pick ${rules.creation.steps.indexOf('class') < rules.creation.steps.indexOf('species') ? 'a class, background and species' : 'a species and class'}, or Skip at any point to fill in the sheet yourself.`}</Heading>
      <span className="flex items-center gap-1 border-b pb-2 focus-within:border-primary">
        <input autoFocus aria-label="Character name" value={draft.name} placeholder="UNNAMED CHARACTER" onChange={(e) => set({ name: e.target.value })} className="min-w-0 flex-1 bg-transparent font-display text-[40px] leading-none font-black uppercase outline-none placeholder:text-muted-foreground/40" />
        <NameSuggest kind="person" onPick={(name) => set({ name })} />
      </span>
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">
        <Box label="Played By">
          <input aria-label="Player" value={draft.player} placeholder="Your name" onChange={(e) => set({ player: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
        </Box>
        <Box label="Campaign">
          <SelectField
            label="Campaign"
            variant="inline"
            value={draft.worldId}
            onChange={(worldId) => set({ worldId })}
            options={campaignOptions(campaigns)}
            className="text-[14px] data-[size=default]:h-auto"
          />
        </Box>
        <Box label="Starting Level">
          <Stepper value={draft.level} min={1} max={20} onChange={(level) => set({ level })} />
        </Box>
      </div>
      <Box label="Ruleset">
        {draft.worldId ? (
          <p className="text-[14px]">
            {rules.name} <span className="text-muted-foreground">(the campaign’s)</span>
          </p>
        ) : (
          <RulesetField variant="inline" value={own} onChange={setOwn} className="text-[14px] data-[size=default]:h-auto" />
        )}
      </Box>
      {rules.creation.abilityBonuses === 'background' && (
        <Box label="Alignment">
          <SelectField label="Alignment" variant="inline" value={originOf(draft).alignment} onChange={(alignment) => setOrigin(draft, set, { alignment })} options={[{ value: '', label: 'None (Optional)' }, ...ALIGNMENTS.map((a) => ({ value: a, label: a }))]} className="text-[14px] data-[size=default]:h-auto" />
        </Box>
      )}
      {draft.level > 1 && <p className="text-[13px] text-muted-foreground">Starting past 1st level: the character is made at 1st level and leveled up to {draft.level} as Level Up would. Class Choices asks for each level’s hit points, subclass, ability score improvements, invocations and new spells; anything left is yours to fill in on the sheet.</p>}
    </>
  );
}

function SpeciesStep({ draft, set, rules }: StepProps) {
  const species = rules.creation.draftSpecies(draft);
  return (
    <>
      <Heading title="Species">Each brings ability bonuses, a speed and traits of its own.</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {rules.species.map((s) => (
          <Choice key={s.id} on={draft.speciesId === s.id} onClick={() => set({ speciesId: s.id, subraceId: s.subraces[0]?.id ?? null, bonusPicks: [], speciesSkills: [] })} title={s.name} meta={`${s.speed} ft.`}>
            {bonusText(s.bonuses)}
            {s.bonusChoice && `, +1 to ${s.bonusChoice.choose} others`}
            {s.subraces.length > 0 && ` · ${s.subraces.map((x) => x.name).join(', ')}`}
          </Choice>
        ))}
        <Choice on={!draft.speciesId && Boolean(draft.customSpecies)} onClick={() => set({ speciesId: null, subraceId: null, bonusPicks: [], speciesSkills: [] })} title="Something Else" meta="Custom">
          Type it in; add its traits on the sheet.
        </Choice>
      </div>
      {!draft.speciesId && (
        <Box label="Species">
          <input aria-label="Custom species" value={draft.customSpecies} placeholder="Tabaxi, Warforged, your own…" onChange={(e) => set({ customSpecies: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
        </Box>
      )}
      {species && (
        <section data-slot="card" className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
          <p className="text-[13.5px] text-muted-foreground">{species.about}</p>
          {species.subraces.length > 0 && (
            <Row label="Subrace">
              {species.subraces.map((sub) => (
                <Chip key={sub.id} on={draft.subraceId === sub.id} onClick={() => set({ subraceId: draft.subraceId === sub.id ? null : sub.id })}>
                  {sub.name} <span className="text-muted-foreground">{bonusText(sub.bonuses)}</span>
                </Chip>
              ))}
            </Row>
          )}
          {species.bonusChoice && (
            <Row label={`+1 To ${species.bonusChoice.choose}`}>
              {species.bonusChoice.from.map((a) => (
                <Chip key={a} on={draft.bonusPicks.includes(a)} onClick={() => set({ bonusPicks: toggle(draft.bonusPicks, a, species.bonusChoice!.choose) })}>
                  {ABILITY_NAME[a]}
                </Chip>
              ))}
            </Row>
          )}
          {species.id === 'dragonborn' && (
            <Row label="Draconic Ancestry">
              {ancestriesFor(rules.id).map((a) => (
                <Chip key={a.id} on={draft.subraceId === a.id} onClick={() => set({ subraceId: draft.subraceId === a.id ? null : a.id })}>
                  {a.name} <span className="text-muted-foreground">{a.damageType}{a.area ? ` · ${a.area}, ${ABILITY_NAME[a.save!].slice(0, 3)}` : ''}</span>
                </Chip>
              ))}
            </Row>
          )}
          {species.skillChoice && (
            <Row label={`${species.skillChoice.choose} Skills`}>
              {species.skillChoice.from.map((skill) => (
                <Chip key={skill} on={draft.speciesSkills.includes(skill)} onClick={() => set({ speciesSkills: toggle(draft.speciesSkills, skill, species.skillChoice!.choose) })}>
                  {skill}
                </Chip>
              ))}
            </Row>
          )}
          <TraitList traits={[...species.traits, ...(species.subraces.find((s) => s.id === draft.subraceId)?.traits ?? [])]} />
        </section>
      )}
    </>
  );
}

function ClassStep({ draft, set, rules }: StepProps) {
  const cls = rules.creation.draftClass(draft);
  return (
    <>
      <Heading title="Class">What they do best: how much they can take (the hit die), what they’re trained in, and the features they gain as they level.</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {rules.classes.map((c) => (
          <Choice key={c.id} on={draft.classId === c.id} onClick={() => set({ classId: c.id, classSkills: [], equipment: [], spells: [], build: undefined })} title={c.name} meta={`d${c.hitDie}`}>
            {ABILITY_NAME[rules.primaryAbility[c.id] ?? c.saves[0]!]} · saves {c.saves.map((a) => a.toUpperCase()).join(', ')}
            {c.spellcasting && ' · spells'}
          </Choice>
        ))}
        <Choice on={!draft.classId && Boolean(draft.customClass)} onClick={() => set({ classId: null, classSkills: [], equipment: [], spells: [], build: undefined })} title="Something Else" meta="Custom">
          Type it in; set its saves and features on the sheet.
        </Choice>
      </div>
      {!draft.classId && (
        <Box label="Class">
          <input aria-label="Custom class" value={draft.customClass} placeholder="Artificer, Blood Hunter, your own…" onChange={(e) => set({ customClass: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
        </Box>
      )}
      {cls && (
        <section data-slot="card" className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
          <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
            <Fact label="Hit Die">d{cls.hitDie}</Fact>
            <Fact label="Saves">{cls.saves.map((a) => ABILITY_NAME[a]).join(', ')}</Fact>
            <Fact label="Spellcasting">{cls.spellcasting ? ABILITY_NAME[cls.spellcasting] : 'None'}</Fact>
            <Fact label={`Subclass · Level ${cls.subclass?.level ?? '—'}`}>{cls.subclass?.name ?? '—'}</Fact>
          </div>
          <p className="text-[13px] text-muted-foreground">Trained in: {cls.proficiencies.join(', ') || 'nothing more'}.</p>
          <Row label={`Pick ${cls.skillChoice.choose} Skills`}>
            {cls.skillChoice.from.map((skill) => (
              <Chip key={skill} on={draft.classSkills.includes(skill)} onClick={() => set({ classSkills: toggle(draft.classSkills, skill, cls.skillChoice.choose) })}>
                {skill}
              </Chip>
            ))}
          </Row>
          <TraitList traits={Array.from({ length: draft.level }, (_, i) => rules.featuresAt(cls, i + 1, Boolean(cls.subclass && draft.level >= cls.subclass.level)).map((f) => f.trait)).flat()} title={`Features To Level ${draft.level}`} />
          {rules.creation.abilityBonuses === 'background' && draftHasStyle(draft, cls) && (
            <Row label="Fighting Style: A Feat">
              {rules.feats.filter((f) => f.category === 'Fighting Style').map((f) => {
                const id = (f as Feat2024).id;
                return (
                  <Chip key={id} on={originOf(draft).style?.id === id} onClick={() => setOrigin(draft, set, { style: { id: originOf(draft).style?.id === id ? null : id } })}>
                    {f.name}
                  </Chip>
                );
              })}
            </Row>
          )}
        </section>
      )}
    </>
  );
}

function BackgroundStep({ draft, set, rules }: StepProps) {
  const background = rules.creation.draftBackground(draft);
  const others = new Set([...(rules.creation.draftSpecies(draft)?.skills ?? []), ...draft.speciesSkills, ...draft.classSkills]);
  return (
    <>
      <Heading title="Background">Where they come from, and two skills it taught them. Acolyte is the SRD’s; the others bring their skills only, so the story is yours.</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {rules.backgrounds.map((b) => (
          <Choice key={b.id} on={draft.backgroundId === b.id} onClick={() => set({ backgroundId: b.id, backgroundSkills: b.skills })} title={b.name} meta={b.srd ? 'SRD' : undefined}>
            {b.skills.join(', ')}
          </Choice>
        ))}
        <Choice on={!draft.backgroundId && Boolean(draft.customBackground)} onClick={() => set({ backgroundId: null, backgroundSkills: [] })} title="Your Own" meta="Custom">
          Name it and pick any two skills.
        </Choice>
      </div>
      {!draft.backgroundId && (
        <section data-slot="card" className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
          <Box label="Background">
            <input aria-label="Custom background" value={draft.customBackground} placeholder="Lighthouse keeper's child" onChange={(e) => set({ customBackground: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
          </Box>
          <Row label="Pick 2 Skills">
            {SKILLS.map(({ name }) => (
              <Chip key={name} on={draft.backgroundSkills.includes(name)} onClick={() => set({ backgroundSkills: toggle(draft.backgroundSkills, name, 2) })} dim={others.has(name)}>
                {name}
              </Chip>
            ))}
          </Row>
        </section>
      )}
      {background?.feature && <TraitList traits={[background.feature]} title="Background Feature" />}
      {draft.backgroundSkills.some((s) => others.has(s)) && <p className="text-[13px] text-muted-foreground">A skill they already have from their species or class: pick another for it on the sheet (any skill will do).</p>}
    </>
  );
}

// ── The 2024 rules' origin steps (lib/rulesets/srd52/origins.ts) ─────────

/** Changes the draft's 2024 picks (Draft.origin). */
function setOrigin(draft: Draft, set: StepProps['set'], changes: Partial<OriginPicks>) {
  set({ origin: { ...originOf(draft), ...changes } });
}

const plusOne = (abilities: readonly Ability[]) => Object.fromEntries(abilities.map((a) => [a, 1])) as Partial<Abilities>;

function BackgroundStep2024({ draft, set, rules }: StepProps) {
  const background = backgroundById(draft.backgroundId);
  const o = originOf(draft);
  const others = new Set([...draft.speciesSkills, ...draft.classSkills]);
  const own = !draft.backgroundId;
  const feat = featById(background ? background.feat : o.feat.id);
  return (
    <>
      <Heading title="Background">Where they come from: three ability scores it increases, an Origin feat, two skills and a tool, and gear to start with.</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {rules.backgrounds.map((b) => {
          const bg = backgroundById(b.id)!;
          return (
            <Choice key={b.id} on={draft.backgroundId === b.id} onClick={() => set({ backgroundId: b.id, backgroundSkills: b.skills, origin: { ...o, increases: plusOne(bg.abilities), tool: '', feat: { id: null } } })} title={b.name} meta={featById(bg.feat)?.name}>
              {bg.abilities.map((a) => a.toUpperCase()).join(', ')} · {b.skills.join(', ')}
            </Choice>
          );
        })}
        <Choice on={own && Boolean(draft.customBackground)} onClick={() => set({ backgroundId: null, backgroundSkills: [], origin: { ...o, increases: {}, tool: '', feat: { id: null } } })} title="Your Own" meta="Custom">
          Name it; pick three abilities, two skills and an Origin feat.
        </Choice>
      </div>
      {own && (
        <section data-slot="card" className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
          <Box label="Background">
            <input aria-label="Custom background" value={draft.customBackground} placeholder="Lighthouse keeper's child" onChange={(e) => set({ customBackground: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
          </Box>
          <Row label="Pick 2 Skills">
            {SKILLS.map(({ name }) => (
              <Chip key={name} on={draft.backgroundSkills.includes(name)} onClick={() => set({ backgroundSkills: toggle(draft.backgroundSkills, name, 2) })} dim={others.has(name)}>
                {name}
              </Chip>
            ))}
          </Row>
          <Row label="Origin Feat">
            {originFeats().map((f) => (
              <Chip key={f.id} on={o.feat.id === f.id} onClick={() => setOrigin(draft, set, { feat: { id: f.id } })}>
                {f.name}
              </Chip>
            ))}
          </Row>
        </section>
      )}
      {(background || draft.customBackground.trim()) && <Increases draft={draft} set={set} />}
      {background?.toolChoice && (
        <Row label={`Tool: A ${background.tool}`}>
          {GAMING_SETS.map((t) => (
            <Chip key={t} on={o.tool === t} onClick={() => setOrigin(draft, set, { tool: o.tool === t ? '' : t })}>
              {t}
            </Chip>
          ))}
        </Row>
      )}
      {background && !background.toolChoice && <p className="text-[13px] text-muted-foreground">Tool: {background.tool}.</p>}
      {feat && <FeatPicks feat={feat} list={background?.featList} choices={o.feat} onChange={(c) => setOrigin(draft, set, { feat: { ...o.feat, ...c } })} sources={rules.sources} />}
      {draft.backgroundSkills.some((s) => others.has(s)) && <p className="text-[13px] text-muted-foreground">A skill they already have from their class or species: pick another for it on the sheet (any skill will do).</p>}
    </>
  );
}

/** The background's ability increases: +2 and +1, or +1 to all three. */
function Increases({ draft, set }: { draft: Draft; set: StepProps['set'] }) {
  const o = originOf(draft);
  const allowed = increaseChoices(draft);
  const given = (Object.entries(o.increases) as [Ability, number][]).filter(([a, n]) => n && allowed.includes(a));
  const mode = given.some(([, n]) => n === 2) ? 'two' : 'one';
  const two = given.find(([, n]) => n === 2)?.[0];
  const one = given.find(([, n]) => n === 1)?.[0];
  const pick = (increases: Partial<Abilities>) => setOrigin(draft, set, { increases });
  return (
    <section className="flex flex-col gap-2" aria-label="Ability score increases">
      <Label>Ability Score Increases</Label>
      <div className="flex flex-wrap gap-1.5">
        <Chip on={mode === 'two'} onClick={() => pick({ [allowed[0]!]: 2, [allowed[1]!]: 1 })}>
          +2 And +1
        </Chip>
        <Chip on={mode === 'one'} onClick={() => pick(allowed.length === 3 ? plusOne(allowed) : {})}>
          +1 To Three
        </Chip>
      </div>
      {mode === 'two' ? (
        <>
          <Row label="+2 To">
            {allowed.map((a) => (
              <Chip key={a} on={two === a} onClick={() => pick({ [a]: 2, ...(one && one !== a ? { [one]: 1 } : two && two !== a ? { [two]: 1 } : {}) })}>
                {ABILITY_NAME[a]}
              </Chip>
            ))}
          </Row>
          <Row label="+1 To">
            {allowed.map((a) => (
              <Chip key={a} on={one === a} onClick={() => pick({ [a]: 1, ...(two && two !== a ? { [two]: 2 } : one && one !== a ? { [one]: 2 } : {}) })}>
                {ABILITY_NAME[a]}
              </Chip>
            ))}
          </Row>
        </>
      ) : (
        <Row label="+1 To Each">
          {allowed.map((a) => (
            <Chip key={a} on={given.some(([x]) => x === a)} onClick={() => allowed.length > 3 && pick(plusOne(toggle(given.map(([x]) => x), a, 3)))}>
              {ABILITY_NAME[a]}
            </Chip>
          ))}
        </Row>
      )}
      <p className="text-[12.5px] text-muted-foreground">No score can go above 20.</p>
    </section>
  );
}

/**
 * A feat and its choices: Magic Initiate's spells, Skilled's proficiencies,
 * the score Grappler (Strength or Dexterity, to 20) or an Epic Boon (any, to
 * 30) increases; the rest just are. Level Up uses it too.
 */
export function FeatPicks({ feat, list, choices, onChange, sources, title = 'Origin Feat', scores }: { feat: Feat2024; list?: string; choices: FeatChoices; onChange: (c: FeatChoices) => void; sources: readonly string[]; title?: string; scores?: Abilities }) {
  const spellList = list ?? choices.list;
  const raises: { from: Ability[]; max: number } | null = feat.id === 'grappler' ? { from: ['str', 'dex'], max: 20 } : feat.category === 'Epic Boon' ? { from: [...ABILITIES], max: 30 } : null;
  return (
    <section data-slot="card" aria-label={`${title}: ${feat.name}`} className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
      <TraitList traits={[{ name: list ? `${feat.name} (${list})` : feat.name, text: feat.text }]} title={title} />
      {raises && (
        <Row label={`Increase One Score By 1 (To ${raises.max})`}>
          {raises.from.map((a) => (
            <Chip key={a} on={choices.ability === a} dim={(scores?.[a] ?? 0) >= raises.max} onClick={() => (scores?.[a] ?? 0) < raises.max && onChange({ ability: a })}>
              {ABILITY_NAME[a]}
              {scores && <span className="text-muted-foreground"> {scores[a]}</span>}
            </Chip>
          ))}
        </Row>
      )}
      {feat.id === 'magic-initiate' && (
        <>
          {!list && (
            <Row label="Spell List">
              {SPELL_LISTS.map((l) => (
                <Chip key={l} on={choices.list === l} onClick={() => onChange({ list: l, spells: [] })}>
                  {l}
                </Chip>
              ))}
            </Row>
          )}
          <Row label="Spellcasting Ability">
            {(['int', 'wis', 'cha'] as const).map((a) => (
              <Chip key={a} on={choices.ability === a} onClick={() => onChange({ ability: a })}>
                {ABILITY_NAME[a]}
              </Chip>
            ))}
          </Row>
          {spellList && <SpellPicker className={spellList} maxLevel={1} cantrips={2} spells={1} picked={choices.spells ?? []} onChange={(spells) => onChange({ spells })} sources={sources} />}
        </>
      )}
      {feat.id === 'skilled' && (
        <Row label={`Pick 3 Skills Or Tools · ${(choices.proficiencies ?? []).length} / 3`}>
          {[...SKILL_NAMES, ...TOOLS].map((p) => (
            <Chip key={p} on={(choices.proficiencies ?? []).includes(p)} onClick={() => onChange({ proficiencies: toggle(choices.proficiencies ?? [], p, 3) })}>
              {p}
            </Chip>
          ))}
        </Row>
      )}
    </section>
  );
}

function SpeciesStep2024({ draft, set, rules }: StepProps) {
  const species = speciesById(draft.speciesId);
  const o = originOf(draft);
  const lineage = lineageOf(species, draft.subraceId);
  const cls = rules.creation.draftClass(draft);
  const castWith: Ability = cls?.spellcasting && ['int', 'wis', 'cha'].includes(cls.spellcasting) ? cls.spellcasting : 'cha';
  const versatile = draft.speciesId === 'human' ? featById(o.versatile.id) : undefined;
  return (
    <>
      <Heading title="Species">Their size and speed, and traits of their own (in these rules, species give no ability score increases: the background does).</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {rules.species.map((s) => {
          const sp = speciesById(s.id)!;
          return (
            <Choice key={s.id} on={draft.speciesId === s.id} onClick={() => set({ speciesId: s.id, subraceId: sp.lineage?.options.some((l) => l.damageType) ? null : (s.subraces[0]?.id ?? null), speciesSkills: [], origin: { ...o, size: '', lineageAbility: sp.lineage?.spellcasting ? castWith : null, versatile: { id: null } } })} title={s.name} meta={`${s.speed} ft.`}>
              {sp.sizes.join(' or ')}
              {sp.lineage && ` · ${sp.lineage.trait}`}
            </Choice>
          );
        })}
        <Choice on={!draft.speciesId && Boolean(draft.customSpecies)} onClick={() => set({ speciesId: null, subraceId: null, speciesSkills: [] })} title="Something Else" meta="Custom">
          Type it in; add its traits on the sheet.
        </Choice>
      </div>
      {!draft.speciesId && (
        <Box label="Species">
          <input aria-label="Custom species" value={draft.customSpecies} placeholder="Tabaxi, Warforged, your own…" onChange={(e) => set({ customSpecies: e.target.value })} className="w-full bg-transparent text-[14px] outline-none" />
        </Box>
      )}
      {species && (
        <section data-slot="card" className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
          <p className="text-[13.5px] text-muted-foreground">{species.about}</p>
          {species.lineage && (
            <Row label={species.lineage.trait}>
              {species.lineage.options.map((l) => (
                <Chip key={l.id} on={draft.subraceId === l.id} onClick={() => set({ subraceId: draft.subraceId === l.id ? null : l.id })}>
                  {l.boon ? `${l.name}: ${l.boon}` : l.name} {l.damageType && <span className="text-muted-foreground">{l.damageType}</span>}
                </Chip>
              ))}
            </Row>
          )}
          {species.lineage?.spellcasting && (
            <Row label="Casts Its Spells With">
              {(['int', 'wis', 'cha'] as const).map((a) => (
                <Chip key={a} on={o.lineageAbility === a} onClick={() => setOrigin(draft, set, { lineageAbility: a })}>
                  {ABILITY_NAME[a]}
                </Chip>
              ))}
            </Row>
          )}
          {species.sizes.length > 1 && (
            <Row label="Size">
              {species.sizes.map((size) => (
                <Chip key={size} on={(o.size || species.sizes[0]) === size} onClick={() => setOrigin(draft, set, { size })}>
                  {size}
                </Chip>
              ))}
            </Row>
          )}
          {species.skillChoice && (
            <Row label={`${species.skillChoice.choose} Skill`}>
              {species.skillChoice.from.map((skill) => (
                <Chip key={skill} on={draft.speciesSkills.includes(skill)} onClick={() => set({ speciesSkills: toggle(draft.speciesSkills, skill, species.skillChoice!.choose) })} dim={draft.classSkills.includes(skill) || draft.backgroundSkills.includes(skill)}>
                  {skill}
                </Chip>
              ))}
            </Row>
          )}
          {draft.speciesId === 'human' && (
            <Row label="Versatile: An Origin Feat">
              {originFeats().map((f) => (
                <Chip key={f.id} on={o.versatile.id === f.id} onClick={() => setOrigin(draft, set, { versatile: { id: o.versatile.id === f.id ? null : f.id } })}>
                  {f.name}
                </Chip>
              ))}
            </Row>
          )}
          <Row label={`Languages: Common And 2 · ${o.languages.length} / 2`}>
            {LANGUAGES.map((l) => (
              <Chip key={l} on={o.languages.includes(l)} onClick={() => setOrigin(draft, set, { languages: toggle(o.languages, l, 2) })}>
                {l}
              </Chip>
            ))}
          </Row>
          <TraitList traits={speciesTraits(species, { lineageId: lineage?.id, lineageAbility: o.lineageAbility }, draft.level)} />
        </section>
      )}
      {versatile && <FeatPicks feat={versatile} choices={o.versatile} onChange={(c) => setOrigin(draft, set, { versatile: { ...o.versatile, ...c } })} sources={rules.sources} />}
    </>
  );
}

/** The background's equipment: package A, or its gold. */
function BackgroundGear({ draft, set, itemNamed }: { draft: Draft; set: StepProps['set']; itemNamed: (name: string) => { stats: string } | undefined }) {
  const background = backgroundById(draft.backgroundId);
  const o = originOf(draft);
  if (!background) return null;
  const pack = background.equipment.map((it) => (it.name === 'Gaming Set' && o.tool ? { ...it, name: o.tool } : it));
  return (
    <section className="flex flex-col gap-2">
      <Label>{`${background.name}’s Equipment`}</Label>
      <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
        <Choice on={o.gear === 'A'} onClick={() => setOrigin(draft, set, { gear: 'A' })} title={`A: ${pack.map((it) => `${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`).join(', ')}, ${background.gold} GP`}>
          {pack.map((it) => itemNamed(it.name)?.stats).filter(Boolean).join(' · ') || ' '}
        </Choice>
        <Choice on={o.gear === 'B'} onClick={() => setOrigin(draft, set, { gear: 'B' })} title={`B: ${background.otherGold} GP`}>
          Buy your own.
        </Choice>
      </div>
    </section>
  );
}

const METHODS: { value: AbilityMethod; label: string; hint: string }[] = [
  { value: 'standard', label: 'Standard Array', hint: 'Hand out 15, 14, 13, 12, 10 and 8.' },
  { value: 'pointbuy', label: 'Point Buy', hint: `Spend ${POINT_BUY_BUDGET} points on scores from 8 to 15.` },
  { value: 'roll', label: 'Roll', hint: 'Roll 4d6 six times, drop each lowest die, and hand them out.' },
  { value: 'manual', label: 'Manual', hint: 'Type in scores you already have.' },
];

/** The scores in the order a class wants them: its main ability, Constitution, then the rest. */
function suggested(rules: Ruleset, cls: CharacterClass | undefined, values: number[]): Abilities {
  const primary = cls ? (rules.primaryAbility[cls.id] ?? cls.saves[0]!) : 'str';
  const order = [...new Set<Ability>([primary, 'con', ...(cls?.saves ?? []), 'dex', 'wis', 'str', 'int', 'cha'])];
  const sorted = [...values].sort((a, b) => b - a);
  return Object.fromEntries(order.map((a, i) => [a, sorted[i] ?? 10])) as Abilities;
}

function AbilitiesStep({ draft, set, rules }: StepProps) {
  const cls = rules.creation.draftClass(draft);
  const [rolled, setRolled] = useState<number[]>([]);
  const bonus = rules.creation.abilityBonusesOf(draft);
  const pool = draft.method === 'standard' ? STANDARD_ARRAY : draft.method === 'roll' ? rolled : [];
  const isPermutation = (values: number[]) => [...ABILITIES.map((a) => draft.base[a])].sort().join() === [...values].sort().join();
  useEffect(() => {
    if (draft.method === 'standard' && !isPermutation(STANDARD_ARRAY)) set({ base: suggested(rules, cls, STANDARD_ARRAY) });
    if (draft.method === 'pointbuy' && pointBuyCost(draft.base) > POINT_BUY_BUDGET) set({ base: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 } });
    // Only when the method changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.method]);
  const rollAll = () => {
    const values = Array.from({ length: 6 }, () => roll('4d6kh3')!.total);
    setRolled(values);
    set({ base: suggested(rules, cls, values) });
  };
  /** Gives an ability a value from the pool, swapping with whichever had it. */
  const assign = (ability: Ability, value: number) => {
    const holder = ABILITIES.find((a) => a !== ability && draft.base[a] === value);
    set({ base: { ...draft.base, [ability]: value, ...(holder ? { [holder]: draft.base[ability] } : {}) } });
  };
  const spent = pointBuyCost(draft.base);

  return (
    <>
      <Heading title="Ability Scores">{rules.creation.abilityBonuses === 'background' ? 'Six scores, the heart of the sheet. Your background’s increases are added for you (no score above 20).' : 'Six scores, the heart of the sheet. Species bonuses are added for you.'}</Heading>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        {METHODS.map((m) => (
          <Choice key={m.value} on={draft.method === m.value} onClick={() => set({ method: m.value })} title={m.label}>
            {m.hint}
          </Choice>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {draft.method === 'roll' && (
          <Button variant="outline" size="sm" onClick={rollAll}>
            <DicesIcon /> {rolled.length ? 'Roll Again' : 'Roll 4d6 × 6'}
          </Button>
        )}
        {draft.method === 'roll' && rolled.length > 0 && <span className="font-mono text-[13px] text-muted-foreground">Rolled: {rolled.join(', ')}</span>}
        {draft.method === 'pointbuy' && (
          <span className={cn('font-mono text-[13px]', spent > POINT_BUY_BUDGET ? 'text-destructive' : 'text-muted-foreground')}>
            {POINT_BUY_BUDGET - spent} of {POINT_BUY_BUDGET} points left
          </span>
        )}
        {cls && pool.length === 6 && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => set({ base: suggested(rules, cls, pool) })}>
            <SparklesIcon /> Suggest For A {cls.name}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3">
        {ABILITIES.map((a) => {
          const score = Math.min(20, draft.base[a] + bonus[a]);
          return (
            <div key={a} className={cn('flex items-center gap-3 rounded-xl border px-3.5 py-2.5', cls && rules.primaryAbility[cls.id] === a && 'border-primary/60')}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="label text-[9.5px]">{ABILITY_NAME[a]}</span>
                {pool.length === 6 ? (
                  <SelectField label={ABILITY_NAME[a]} variant="inline" value={draft.base[a]} onChange={(v) => assign(a, v)} options={[...new Set(pool)].sort((x, y) => y - x).map((v) => ({ value: v, label: String(v) }))} className="text-[16px] font-semibold data-[size=default]:h-auto" />
                ) : draft.method === 'pointbuy' ? (
                  <Stepper value={draft.base[a]} min={8} max={15} onChange={(v) => set({ base: { ...draft.base, [a]: v } })} disableUp={spent + (POINT_BUY[draft.base[a] + 1] ?? 99) - (POINT_BUY[draft.base[a]] ?? 0) > POINT_BUY_BUDGET} />
                ) : draft.method === 'roll' ? (
                  <span className="text-[13px] text-muted-foreground">Roll first</span>
                ) : (
                  <Stepper value={draft.base[a]} min={3} max={20} onChange={(v) => set({ base: { ...draft.base, [a]: v } })} />
                )}
              </span>
              {bonus[a] > 0 && <span className="font-mono text-[12px] text-primary">+{bonus[a]}</span>}
              <span className="flex flex-col items-center">
                <span className="font-display text-[26px] leading-none font-black">{score}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{signed(modifier(score))}</span>
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

/**
 * Class Choices: the picks the class asks for as it's built, each one
 * optional. A 2024 order; the weapons to master; level 1's Expertise,
 * languages and a 2024 warlock's first invocation; then for each level its
 * hit points, subclass, Fighting Style, Expertise, languages, a 2014 Pact
 * Boon, invocations, a Mystic Arcanum, ability score improvement or feat, and
 * its new spells (lib/rulesets/building.ts makes the sheet from them, a level
 * at a time by Level Up's own logic).
 */
function ChoicesStep({ draft, set, rules, itemNamed, spellLevel }: StepProps & { itemNamed: (name: string) => ItemInfo | undefined; spellLevel: (name: string) => number }) {
  const cls = rules.creation.draftClass(draft);
  const steps = useMemo(() => buildSteps(rules, draft, itemNamed, spellLevel), [rules, draft, itemNamed, spellLevel]);
  const last = steps[steps.length - 1]!;
  const picks: BuildPicks = draft.build ?? {};
  const setBuild = (changes: Partial<BuildPicks>) => set({ build: { ...picks, ...changes } });
  const setLevel = (level: number, changes: Partial<LevelPicks>) => setBuild({ levels: { ...picks.levels, [level]: { ...picks.levels?.[level], ...changes } } });
  const orders = ordersAt(rules, cls, 1);
  const count = masteryCount(rules, last);
  const masteryFrom = masteryOptions(rules, last);
  const masteries = (picks.masteries ?? []).filter((w) => masteryFrom.includes(w));
  const first = expertiseAt(rules, cls, 1);
  const one = picks.levels?.[1] ?? {};
  // Level 1's picks from the sheet before them (without the picks themselves).
  const firstFrom = first ? expertiseOptions({ ...steps[0]!, expertise: [] }, first) : [];
  const firstLanguages = languagesAt(rules, cls, 1);
  const firstFavored = favoredAt(rules, cls, 1);
  const firstInvocations = cls?.id === 'warlock' ? invocationsKnown(rules, 1) : 0;
  return (
    <>
      <Heading title="Class Choices">What the class asks you to pick as it grows. Every one can be left: the sheet takes it by hand later, or just read the feature’s words.</Heading>
      {orders.length > 0 && (
        <section data-slot="card" className="flex flex-col gap-2 rounded-2xl border px-5 py-4">
          <Row label={orders[0]!.feature}>
            {orders.map((o) => (
              <Chip key={o.id} on={picks.order === o.id} onClick={() => setBuild({ order: picks.order === o.id ? null : o.id })}>
                {o.name}
              </Chip>
            ))}
          </Row>
          <p className="text-[12.5px] text-muted-foreground">{orders.map((o) => `${o.name}: ${o.proficiencies ? `${o.proficiencies} training` : `one more cantrip, and Wisdom (at least +1) to ${o.skillBonus?.skills.join(' and ')} checks`}.`).join(' ')}</p>
        </section>
      )}
      {count > 0 && (
        <section data-slot="card" className="flex flex-col gap-2 rounded-2xl border px-5 py-4">
          <Row label={`Weapon Mastery · ${masteries.length} / ${count}`}>
            {masteryFrom.map((w) => (
              <Chip key={w} on={masteries.includes(w)} dim={!masteries.includes(w) && masteries.length >= count} onClick={() => setBuild({ masteries: masteries.includes(w) ? masteries.filter((x) => x !== w) : masteries.length < count ? [...masteries, w] : masteries })}>
                {w} <span className="text-muted-foreground">{rules.play.weaponMastery?.masteryOf(w)}</span>
              </Chip>
            ))}
          </Row>
          <p className="text-[12.5px] text-muted-foreground">Weapons they’re proficient with. One can be swapped after each Long Rest, on the sheet.</p>
        </section>
      )}
      {first && <ExpertisePicks title={`Level 1 · ${first.feature}`} from={firstFrom} count={first.count} picked={one.expertise ?? []} onChange={(expertise) => setLevel(1, { expertise })} />}
      {firstLanguages && <LanguagePicks title={`Level 1 · ${firstLanguages.feature}`} rules={rules} proficiencies={steps[0]!.proficiencies} grant={firstLanguages} picked={one.languages ?? []} onChange={(languages) => setLevel(1, { languages })} />}
      {firstFavored && (
        <section data-slot="card" aria-label="Level 1 favored enemy and terrain" className="flex flex-col gap-2 rounded-2xl border px-5 py-4">
          <FavoredLevelPicks title="Level 1" totals={firstFavored} have={{ enemy: [], terrain: [] }} pick={one} onChange={(favored) => setLevel(1, { favored })} />
        </section>
      )}
      {firstInvocations > 0 && (
        <section data-slot="card" aria-label="Eldritch Invocations at 1st level" className="flex flex-col gap-2 rounded-2xl border px-5 py-4">
          <Label>Level 1 · Eldritch Invocations</Label>
          <InvocationPicks rules={rules} pc={{ ...steps[0]!, traits: (steps[0]!.traits ?? []).filter((f) => f.source !== INVOCATION_SOURCE) }} level={1} need={firstInvocations} pick={one} onChange={(changes) => setLevel(1, changes)} />
        </section>
      )}
      {steps.slice(1).map((after, i) => (
        <LevelCard key={i + 2} rules={rules} level={i + 2} pc={steps[i]!} after={after} pick={picks.levels?.[i + 2] ?? {}} onChange={(changes) => setLevel(i + 2, changes)} />
      ))}
    </>
  );
}

/** One level of a character made past level 1: what Level Up would ask for it, from the sheet before it (`pc`) and after it (`after`). */
function LevelCard({ rules, level, pc, after, pick, onChange }: { rules: Ruleset; level: number; pc: PlayerCharacter; after: PlayerCharacter; pick: LevelPicks; onChange: (changes: Partial<LevelPicks>) => void }) {
  const plan = levelPlan(rules, pc, { kind: 'advance', index: 0 }, pick.subclass?.srd ?? true);
  const hitDie = plan.entry.hitDie ?? plan.cls?.hitDie ?? 8;
  const mode = plan.epic ? 'feat' : (pick.asi?.mode ?? 'two');
  const feats = plan.asi && mode === 'feat' ? featsOffered(rules, pc, level, plan.epic) : [];
  const feat = pick.asi?.feat;
  const featRules = feats.find((f) => f.id === feat?.id);
  const styles = plan.styles ? stylesOffered(rules, pc) : [];
  const expFrom = plan.expertise ? expertiseOptions(pc, plan.expertise) : [];
  const setAsi = (changes: Partial<NonNullable<LevelPicks['asi']>>) => onChange({ asi: { mode, ...pick.asi, ...changes } });
  const needInvocations = plan.warlock ? Math.max(0, plan.invocationsKnown - heldInvocations(pc.traits).length) : 0;
  const spells = plan.cls ? newSpellCounts(rules, plan.cls, plan.entry.level, plan.classLevel, pc.abilities, after.abilities) : null;
  return (
    <section data-slot="card" aria-label={`Level ${level}`} className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
      <header className="flex items-baseline justify-between gap-2">
        <span className="font-display text-[20px] leading-none font-black uppercase">Level {level}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{plan.settled.gained.map((g) => g.trait.name).join(', ') || 'No new features'}</span>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <Label>Hit Points</Label>
        <Chip on={!pick.roll} onClick={() => onChange({ roll: undefined })}>
          Average {averageLevelHp(hitDie, pc.abilities.con)}
        </Chip>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          Or the d{hitDie} rolled
          <input aria-label={`Level ${level} hit die roll`} inputMode="numeric" value={pick.roll ?? ''} placeholder="—" onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '')); onChange({ roll: n ? Math.min(hitDie, n) : undefined }); }} className="w-10 rounded-md border px-1.5 py-0.5 text-center text-[13px] text-foreground outline-none focus:border-primary" />
          {signed(modifier(pc.abilities.con))}
        </label>
      </div>
      {plan.getsSubclass && plan.cls?.subclass && (
        <Row label="Subclass">
          <Chip on={pick.subclass?.srd !== false} onClick={() => onChange({ subclass: { srd: true, name: plan.cls!.subclass!.name } })}>
            {plan.cls.subclass.name}
          </Chip>
          <Chip on={pick.subclass?.srd === false} onClick={() => onChange({ subclass: { srd: false, name: pick.subclass?.srd === false ? pick.subclass.name : '' } })}>
            Another (Add Its Features On The Sheet)
          </Chip>
          {pick.subclass?.srd === false && <input aria-label={`Level ${level} subclass`} value={pick.subclass.name} placeholder="Name it" onChange={(e) => onChange({ subclass: { srd: false, name: e.target.value } })} className="rounded-md border px-2 py-0.5 text-[13px] outline-none focus:border-primary" />}
        </Row>
      )}
      {styles.length > 0 && (
        <Row label="Fighting Style: A Feat">
          {styles.map((f) => {
            const on = pick.styles?.[0]?.id === f.id;
            return (
              <Chip key={f.id} on={on} onClick={() => onChange({ styles: on ? [] : [{ id: f.id, name: f.name, text: '' }] })}>
                {f.name}
              </Chip>
            );
          })}
        </Row>
      )}
      {plan.expertise && <ExpertisePicks title={plan.expertise.feature} from={expFrom} count={plan.expertise.count} picked={pick.expertise ?? []} onChange={(expertise) => onChange({ expertise })} />}
      {plan.languages && <LanguagePicks title={plan.languages.feature} rules={rules} proficiencies={pc.proficiencies} grant={plan.languages} picked={pick.languages ?? []} onChange={(languages) => onChange({ languages })} />}
      {plan.favored && <FavoredLevelPicks title={`Level ${level}`} totals={plan.favored} have={{ enemy: favoredPicks(pc.traits, 'enemy'), terrain: favoredPicks(pc.traits, 'terrain') }} pick={pick} onChange={(favored) => onChange({ favored })} />}
      {plan.getsBoon && <PactBoonStep boons={rules.pactBoons} pick={pick.boon ?? null} onPick={(boon) => onChange({ boon: pick.boon === boon ? null : boon, tome: [] })} cantrips={pick.tome ?? []} onCantrips={(tome) => onChange({ tome })} sources={rules.sources} />}
      {needInvocations > 0 && (
        <section aria-label="Eldritch Invocations" className="flex flex-col gap-1.5">
          <Label>Eldritch Invocations</Label>
          <InvocationPicks rules={rules} pc={pc} level={plan.classLevel} need={needInvocations} pick={pick} onChange={onChange} />
        </section>
      )}
      {plan.arcanum && <ArcanumStep level={plan.arcanum} pick={pick.arcanumSpell ?? null} onPick={(arcanumSpell) => onChange({ arcanumSpell })} sources={rules.sources} />}
      {plan.asi && (
        <div className="flex flex-col gap-2">
          {!plan.epic && (
            <Row label="Ability Score Improvement">
              <Chip on={mode === 'two'} onClick={() => setAsi({ mode: 'two', picks: [] })}>
                +1 And +1
              </Chip>
              <Chip on={mode === 'one'} onClick={() => setAsi({ mode: 'one', picks: [] })}>
                +2 To One
              </Chip>
              <Chip on={mode === 'feat'} onClick={() => setAsi({ mode: 'feat' })}>
                A Feat Instead
              </Chip>
            </Row>
          )}
          {mode === 'feat' ? (
            <>
              {feats.length > 0 && (
                <Row label={plan.epic ? 'Epic Boon Or Feat' : 'Feats They Qualify For'}>
                  {feats.map((f) => (
                    <Chip key={f.id} on={feat?.id === f.id} onClick={() => setAsi({ feat: feat?.id === f.id ? undefined : { id: f.id, name: f.name, text: f.text, choices: {} } })}>
                      {f.name}
                    </Chip>
                  ))}
                </Row>
              )}
              {featRules && <FeatPicks feat={featRules} title={plan.epic && featRules.category === 'Epic Boon' ? 'Epic Boon' : 'Feat'} choices={feat?.choices ?? {}} scores={pc.abilities} onChange={(c) => setAsi({ feat: { ...feat!, choices: { ...feat?.choices, ...c } } })} sources={rules.sources} />}
              {!feats.length && <input aria-label={`Level ${level} feat`} value={feat?.name ?? ''} placeholder="Name a feat (add what it does on the sheet)" onChange={(e) => setAsi({ feat: { name: e.target.value, text: '' } })} className="rounded-lg border px-3 py-1.5 text-[13.5px] outline-none focus:border-primary" />}
            </>
          ) : (
            <Row label={mode === 'one' ? 'Pick One' : 'Pick Two'}>
              {ABILITIES.map((a) => {
                const on = (pick.asi?.picks ?? []).includes(a);
                const raised = improvedScores(pc, mode, pick.asi?.picks ?? [])[a];
                return (
                  <Chip key={a} on={on} dim={pc.abilities[a] >= 20} onClick={() => pc.abilities[a] < 20 && setAsi({ picks: on ? (pick.asi?.picks ?? []).filter((x) => x !== a) : [...(pick.asi?.picks ?? []), a].slice(mode === 'one' ? -1 : -2) })}>
                    {ABILITY_NAME[a]} <span className="text-muted-foreground">{on ? `${pc.abilities[a]} → ${raised}` : pc.abilities[a]}</span>
                  </Chip>
                );
              })}
            </Row>
          )}
        </div>
      )}
      {spells && (spells.cantrips > 0 || spells.spells > 0) && (
        <section aria-label="New Spells" className="flex flex-col gap-1.5">
          <Label>{`New Spells · ${[spells.cantrips ? `${spells.cantrips} ${spells.cantrips === 1 ? 'cantrip' : 'cantrips'}` : '', spells.spells ? `${spells.spells} ${spells.prepared ? (plan.cls?.id === 'wizard' ? 'for the spellbook' : 'prepared') : 'known'}` : ''].filter(Boolean).join(' and ')}, up to level ${spells.maxLevel}`}</Label>
          <SpellPicker className={rules.multiclass.spellListOf(plan.entry)} maxLevel={spells.maxLevel} cantrips={spells.cantrips} spells={spells.spells} picked={pick.spells ?? []} onChange={(picked) => onChange({ spells: picked })} sources={rules.sources} known={pc.spells.map((s) => s.name)} />
        </section>
      )}
    </section>
  );
}

/** A warlock's invocations to pick at a level (none swapped: in the creator, just pick another), and 2024's Pact of the Tome book. */
function InvocationPicks({ rules, pc, level, need, pick, onChange }: { rules: Ruleset; pc: PlayerCharacter; level: number; need: number; pick: LevelPicks; onChange: (changes: Partial<LevelPicks>) => void }) {
  const chosen = pick.invocations ?? [];
  const cantrips = useCantripFacts(pc, [...(pick.spells ?? []), ...(pick.tome ?? [])], rules.sources);
  const boon = pick.boon ? [pick.boon] : [];
  const have = [...(pc.traits ?? []).map((f) => f.name), ...chosen.map((p) => p.name), ...boon];
  return (
    <>
      <InvocationStep rules={rules} level={level} held={heldInvocations(pc.traits)} have={have} need={need} cantrips={cantrips} picks={chosen} onPicks={(invocations) => onChange({ invocations })} replacing={null} onReplacing={() => {}} swap={false} />
      {!rules.pactBoons.length && chosen.some((p) => p.name === 'Pact of the Tome') && <TomeChoice picked={pick.tome ?? []} onChange={(tome) => onChange({ tome })} sources={rules.sources} />}
      {!cantrips.length && <p className="text-[12.5px] text-muted-foreground">Invocations that need a cantrip ask for one they know: pick cantrips on the Spells step first.</p>}
    </>
  );
}

/**
 * A 2014 ranger's favored enemies and terrains a level brings (as many as the
 * feature holds now, less those picked at earlier levels); each can be left
 * and picked on the feature's card later.
 */
export function FavoredLevelPicks({ title, totals, have, pick, onChange }: { title: string; totals: Record<FavoredKind, number>; have: Record<FavoredKind, string[]>; pick: Pick<LevelPicks, 'favored'>; onChange: (favored: NonNullable<LevelPicks['favored']>) => void }) {
  const kinds = (['enemy', 'terrain'] as const).filter((k) => totals[k] - have[k].length > 0);
  if (!kinds.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {kinds.map((k) => (
        <FavoredPicks key={k} kind={k} title={`${title} · ${k === 'enemy' ? 'Favored Enemy' : 'Natural Explorer'}`} picked={pick.favored?.[k] ?? []} count={totals[k] - have[k].length} taken={have[k]} onChange={(picked) => onChange({ ...pick.favored, [k]: picked })} />
      ))}
      <p className="text-[12.5px] text-muted-foreground">Advantage on Survival checks to track a favored enemy and on Intelligence checks to recall what you know of it; the proficiency bonus twice on proficient Intelligence and Wisdom checks about a favored terrain. Or leave them, and pick on the feature’s card later.</p>
    </div>
  );
}

/** Languages a class level teaches: up to `count` from the ruleset's language tables they don't know yet. */
function LanguagePicks({ title, rules, proficiencies, grant, picked, onChange }: { title: string; rules: Ruleset; proficiencies: string | undefined; grant: LanguageGrant; picked: string[]; onChange: (picked: string[]) => void }) {
  const from = [...new Set([...picked, ...languageOptions(rules, { proficiencies })])];
  return (
    <section aria-label={`${title} languages`} className="flex flex-col gap-1">
      <Row label={`${title}: Languages · ${picked.length} / ${grant.count}`}>
        {from.map((l) => (
          <Chip key={l} on={picked.includes(l)} onClick={() => onChange(picked.includes(l) ? picked.filter((x) => x !== l) : [...picked, l].slice(-grant.count))}>
            {l}
          </Chip>
        ))}
      </Row>
    </section>
  );
}

/** Expertise: up to `count` of what they're proficient in. */
function ExpertisePicks({ title, from, count, picked, onChange }: { title: string; from: string[]; count: number; picked: string[]; onChange: (picked: string[]) => void }) {
  const on = picked.filter((p) => from.includes(p));
  return (
    <section aria-label={`${title} picks`} className="flex flex-col gap-1">
      <Row label={`${title}${title.endsWith('Expertise') ? '' : ': Expertise'} · ${on.length} / ${count}`}>
        {from.map((k) => (
          <Chip key={k} on={on.includes(k)} onClick={() => onChange(on.includes(k) ? on.filter((x) => x !== k) : [...on, k].slice(-count))}>
            {k}
          </Chip>
        ))}
      </Row>
      {!from.length && <p className="text-[12.5px] text-muted-foreground">No proficiency to pick from yet (pick the class’s and background’s skills first), or set it on the sheet.</p>}
    </section>
  );
}

function EquipmentStep({ draft, set, rules, itemNamed }: StepProps & { itemNamed: (name: string) => { stats: string } | undefined }) {
  const cls = rules.creation.draftClass(draft);
  const background = rules.creation.draftBackground(draft);
  return (
    <>
      <Heading title="Equipment">Pick between the class’s options; the rest comes with it. Armor sets Armor Class and weapons become attacks on the sheet.</Heading>
      {!cls && <p className="text-[14px] text-muted-foreground">Pick a class from the SRD to get its starting gear, or add items on the sheet’s Inventory.</p>}
      {cls && rules.creation.abilityBonuses === 'background' && cls.equipment.length > 0 && <p className="text-[13px] text-muted-foreground">Also from the class: {cls.equipment.map((it) => `${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`).join(', ')}.</p>}
      {cls?.equipmentChoices.map((choice, i) => (
        <section key={i} className="flex flex-col gap-2">
          <Label>{`Choice ${i + 1}`}</Label>
          <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
            {choice.options.map((option, j) => (
              <Choice key={j} on={(draft.equipment[i] ?? 0) === j} onClick={() => set({ equipment: Object.assign([...draft.equipment], { [i]: j }) })} title={option.map((it) => `${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`).join(' + ')}>
                {option.map((it) => itemNamed(it.name)?.stats).filter(Boolean).join(' · ') || ' '}
              </Choice>
            ))}
          </div>
        </section>
      ))}
      {rules.creation.abilityBonuses === 'background' && <BackgroundGear draft={draft} set={set} itemNamed={itemNamed} />}
      {cls && rules.creation.abilityBonuses !== 'background' && (cls.equipment.length > 0 || background) && (
        <p className="text-[13px] text-muted-foreground">
          Also:{' '}
          {[...cls.equipment, ...(background?.equipment ?? [])].map((it) => `${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`).join(', ') || 'nothing else'}
          {background?.gold ? `, and ${background.gold} gp.` : '.'}
        </p>
      )}
    </>
  );
}

function SpellsStep({ draft, set, rules, cls }: StepProps & { cls: CharacterClass }) {
  // Level 1's: a character made past it picks each later level's new spells in Class Choices.
  const base = rules.spellCounts(cls, 1, rules.creation.finalScores(draft));
  // Thaumaturge, Magician: one more cantrip.
  const counts = { ...base, cantrips: base.cantrips + orderCantrips(draft.build?.order) };
  const picked = (level: 'cantrip' | 'spell') => draft.spells.filter((s) => (level === 'cantrip' ? s.level === 0 : s.level > 0));
  return (
    <>
      <Heading title="Spells">
        {counts.prepared
          ? `Pick ${counts.cantrips ? `${counts.cantrips} cantrips and ` : ''}the ${counts.spells} spells they ${cls.id === 'wizard' ? 'have in their spellbook' : 'prepare'} (up to level ${counts.maxLevel}). Prepared spells can change after each long rest.`
          : `Pick ${counts.cantrips ? `${counts.cantrips} cantrips and ` : ''}${counts.spells} spells they know (up to level ${counts.maxLevel}).`}
        {draft.level > 1 && ' These are level 1’s: each later level’s new spells are picked in Class Choices.'}
      </Heading>
      <SpellPicker className={cls.name} maxLevel={counts.maxLevel} cantrips={counts.cantrips} spells={counts.spells} picked={draft.spells} onChange={(spells) => set({ spells })} sources={rules.sources} />
      <p className="text-[12.5px] text-muted-foreground">
        {picked('cantrip').length} / {counts.cantrips} cantrips · {picked('spell').length} / {counts.spells} spells
      </p>
    </>
  );
}

/** Picks spells of a class from the compendium, cantrips and leveled spells each up to a count. `sources`: the ruleset's books, whose version of a spell is listed first. */
export function SpellPicker({ className, maxLevel, cantrips, spells, picked, onChange, sources, known = [] }: { className: string; maxLevel: number; cantrips: number; spells: number; picked: { name: string; level: number }[]; onChange: (picked: { name: string; level: number }[]) => void; sources: readonly string[]; known?: string[] }) {
  const all = useSpells();
  const [query, setQuery] = useState('');
  // One of each name (the ruleset's own first: the Library repeats some, rewritten).
  const list = useMemo(() => {
    const seen = new Set<string>();
    return all
      .filter((s) => !s.hidden && s.classes.includes(className) && s.level <= maxLevel && !known.some((k) => sameName(k, s.name)) && (s.level > 0 ? spells > 0 : cantrips > 0) && s.name.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => Number(sources.includes(b.book ?? '')) - Number(sources.includes(a.book ?? '')))
      .filter((s) => !seen.has(s.name.toLowerCase()) && Boolean(seen.add(s.name.toLowerCase())))
      .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  }, [all, className, maxLevel, query, cantrips, spells, sources, known]);
  const count = (cantrip: boolean) => picked.filter((p) => (p.level === 0) === cantrip).length;
  const levels = [...new Set(list.map((s) => s.level))];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-9 items-center gap-2 rounded-lg border px-2.5 focus-within:border-primary">
        <SearchIcon className="size-4 text-muted-foreground" />
        <input aria-label="Search spells" value={query} placeholder={`Search ${className.toLowerCase()} spells`} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
      </div>
      {levels.map((level) => {
        const cantrip = level === 0;
        const full = count(cantrip) >= (cantrip ? cantrips : spells);
        return (
          <section key={level} className="flex flex-col gap-1.5">
            <Label>{levelLabel(level) === 'Cantrip' ? `Cantrips · ${count(true)} / ${cantrips}` : `${levelLabel(level)}${level === 1 || levels[0] === level || (levels[0] === 0 && levels[1] === level) ? ` · ${count(false)} / ${spells}` : ''}`}</Label>
            <div className="flex flex-wrap gap-1.5">
              {list
                .filter((s) => s.level === level)
                .map((s) => {
                  const on = picked.some((p) => sameName(p.name, s.name));
                  return (
                    <Hint key={s.id} label={<span className="block max-w-[320px] text-[12px] leading-snug">{s.text.split('\n\n')[0]}</span>}>
                      <span>
                        <Chip on={on} dim={!on && full} onClick={() => (on ? onChange(picked.filter((p) => !sameName(p.name, s.name))) : !full && onChange([...picked, { name: s.name, level: s.level }]))}>
                          {s.name}
                        </Chip>
                      </span>
                    </Hint>
                  );
                })}
            </div>
          </section>
        );
      })}
      {!list.length && <p className="text-[13px] text-muted-foreground">No {className.toLowerCase()} spells match.</p>}
    </div>
  );
}

function Review({ draft, rules, build }: { draft: Draft; rules: Ruleset; build: (d: Draft) => Partial<PlayerCharacter> }) {
  const pc = build(draft);
  return (
    <>
      <Heading title={pc.name || 'Unnamed Character'}>
        {`Level ${pc.level} ${pc.species || 'species to come'} ${pc.className || 'adventurer'}${pc.subclass ? ` (${pc.subclass})` : ''}${pc.background ? `, ${pc.background}` : ''}${pc.size && rules.creation.abilityBonuses === 'background' ? `, ${pc.size}` : ''}${pc.alignment ? `, ${pc.alignment}` : ''}. Everything here can be changed on the sheet.`}
      </Heading>
      <div className="grid grid-cols-3 gap-2 @2xl:grid-cols-6">
        {ABILITIES.map((a) => (
          <div key={a} className="flex flex-col items-center gap-0.5 rounded-xl border py-2">
            <span className="label text-[9px]">{a.toUpperCase()}</span>
            <span className="font-display text-[26px] leading-none font-black">{pc.abilities![a]}</span>
            <span className="font-mono text-[11px] text-muted-foreground">{signed(modifier(pc.abilities![a]))}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        <Fact label="Hit Points">{pc.hp!.max}</Fact>
        <Fact label="Armor Class">{pc.ac}</Fact>
        <Fact label="Speed">{pc.speed} ft.</Fact>
        <Fact label="Proficiency">{signed(rules.proficiencyBonus(pc.level!))}</Fact>
      </div>
      <ReviewList title="Saves" items={pc.saves!.map((a) => ABILITY_NAME[a])} />
      <ReviewList title="Skills" items={pc.skills!.map((k) => ((pc.expertise ?? []).includes(k) ? `${k} (Expertise)` : k))} />
      {(pc.expertise ?? []).includes(THIEVES_TOOLS) && <ReviewList title="Tool Expertise" items={[THIEVES_TOOLS]} />}
      {(pc.masteries ?? []).length > 0 && <ReviewList title="Weapon Mastery" items={pc.masteries!} />}
      <ReviewList title="Features & Traits" items={pc.traits!.map((f) => f.name)} />
      <ReviewList title="Attacks" items={pc.attacks!.map((a) => `${a.name} ${signed(a.bonus)} · ${a.damage}`)} />
      <ReviewList title="Inventory" items={pc.inventory!.map((it) => `${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`)} />
      {pc.spells!.length > 0 && <ReviewList title="Spells" items={pc.spells!.map((s) => s.name)} />}
    </>
  );
}

function ReviewList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="flex flex-col gap-1.5">
      <Label>{`${title} · ${items.length}`}</Label>
      {items.length ? (
        <div className="flex flex-wrap gap-1.5">
          {items.map((it, i) => (
            <span key={i} className="rounded-full border px-2.5 py-0.5 text-[12.5px]">
              {it}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">None yet.</p>
      )}
    </section>
  );
}

/** The sheet as it stands, beside every step. */
function Preview({ draft, rules, build }: { draft: Draft; rules: Ruleset; build: (d: Draft) => Partial<PlayerCharacter> }) {
  const pc = build(draft);
  const skills = rules.creation.draftSkills(draft);
  return (
    <aside aria-label="Preview" className="hidden w-[260px] shrink-0 flex-col gap-4 overflow-y-auto border-l bg-sidebar/50 px-4 py-5 xl:flex">
      <div className="cover-dots flex flex-col gap-1 rounded-xl px-4 py-3 text-background-solid">
        <span className="font-mono text-[9.5px] tracking-[0.16em] uppercase opacity-80">
          Level {pc.level} {pc.species} {pc.className}
        </span>
        <span className="font-display text-[22px] leading-none font-black uppercase">{pc.name || 'Unnamed Character'}</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {ABILITIES.map((a) => (
          <div key={a} className="flex flex-col items-center rounded-lg border bg-background py-1.5">
            <span className="label text-[8.5px]">{a.toUpperCase()}</span>
            <span className="text-[16px] font-semibold">{pc.abilities![a]}</span>
            <span className="font-mono text-[10px] text-muted-foreground">{signed(modifier(pc.abilities![a]))}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-center">
        <Mini label="HP">{pc.hp!.max}</Mini>
        <Mini label="AC">{pc.ac}</Mini>
        <Mini label="Speed">{pc.speed}</Mini>
      </div>
      <PreviewList title="Skills" items={skills} />
      <PreviewList title="Features" items={pc.traits!.map((f) => f.name)} />
      <PreviewList title="Gear" items={rules.creation.draftEquipment(draft).map((it) => it.name)} />
      {(pc.spells ?? []).length > 0 && <PreviewList title="Spells" items={pc.spells!.map((s) => s.name)} />}
    </aside>
  );
}

function PreviewList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="flex flex-col gap-1">
      <Label>{`${title} · ${items.length}`}</Label>
      <p className="text-[12.5px] leading-snug text-muted-foreground">{items.join(', ') || '—'}</p>
    </section>
  );
}

function Mini({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col rounded-lg border bg-background py-1.5">
      <span className="label text-[8.5px]">{label}</span>
      <span className="text-[16px] font-semibold">{children}</span>
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────

function Choice({ on, onClick, title, meta, children }: { on: boolean; onClick: () => void; title: string; meta?: string; children?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('flex flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-left hover:border-foreground/30', on && 'border-primary bg-primary/8 ring-1 ring-primary')}>
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="text-[14px] font-semibold">{title}</span>
        {meta && <span className="font-mono text-[10.5px] text-muted-foreground">{meta}</span>}
      </span>
      {children && <span className="text-[12px] leading-snug text-muted-foreground">{children}</span>}
    </button>
  );
}

function Chip({ on, dim, onClick, children }: { on: boolean; dim?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('h-7 rounded-full border px-2.5 text-[12.5px] hover:border-foreground/30', on && 'border-primary bg-primary/12 font-medium', dim && 'opacity-45')}>
      {children}
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {children}
      </div>
    </div>
  );
}

function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5 rounded-xl border px-3.5 py-2 focus-within:border-primary">
      <span className="label text-[9.5px]">{label}</span>
      {children}
    </label>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-slot="card" className="flex flex-col gap-0.5 rounded-xl border px-3 py-2">
      <span className="label text-[9.5px]">{label}</span>
      <span className="text-[14px] font-medium">{children}</span>
    </div>
  );
}

function TraitList({ traits, title = 'Traits' }: { traits: { name: string; text: string }[]; title?: string }) {
  if (!traits.length) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <Label>{title}</Label>
      <div className="flex flex-wrap gap-1.5">
        {traits.map((t, i) => (
          <Hint key={i} label={<span className="block max-w-[340px] text-[12px] leading-snug">{t.text.split('\n\n')[0] || t.name}</span>}>
            <span tabIndex={0} className="rounded-full border px-2.5 py-0.5 text-[12.5px] outline-none hover:border-foreground/30 focus-visible:border-primary">
              {t.name}
            </span>
          </Hint>
        ))}
      </div>
    </section>
  );
}

export function Stepper({ value, min, max, onChange, disableUp }: { value: number; min: number; max: number; onChange: (value: number) => void; disableUp?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <button type="button" aria-label="Less" disabled={value <= min} onClick={() => onChange(value - 1)} className="rounded-md border p-0.5 hover:border-foreground/40 disabled:opacity-30">
        <MinusIcon className="size-3.5" />
      </button>
      <span className="min-w-6 text-center text-[16px] font-semibold tabular-nums">{value}</span>
      <button type="button" aria-label="More" disabled={value >= max || disableUp} onClick={() => onChange(value + 1)} className="rounded-md border p-0.5 hover:border-foreground/40 disabled:opacity-30">
        <PlusIcon className="size-3.5" />
      </button>
    </span>
  );
}

const bonusText = (bonuses: Partial<Abilities>) =>
  Object.entries(bonuses)
    .filter(([, n]) => n)
    .map(([a, n]) => `${a.toUpperCase()} +${n}`)
    .join(', ');

/** Toggles a pick, keeping at most `max` (the oldest drops off). */
function toggle<T>(list: T[], value: T, max: number): T[] {
  if (list.includes(value)) return list.filter((v) => v !== value);
  return [...list, value].slice(-max);
}
