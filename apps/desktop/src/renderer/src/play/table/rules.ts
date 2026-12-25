import { COGM_DEFAULTS, ONLINE_DEFAULTS, REFEREE_DEFAULTS } from '../../../../shared/table/settings';
import { tabletopDefaults } from '@/lib/sections';
import type { World } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { setTableSays } from '../sheet/cards';

/**
 * Play → the table's settings: the GM's choices for how a campaign plays,
 * kept on the campaign (world.tabletop.table), so everyone at the table
 * plays by them. Table Settings (play/table/TableSettings) changes them,
 * from Play's Home or Play's window.
 */
export type TableRules = {
  /**
   * Apply Rules Automatically: what the rules say simply happens does.
   * Features act by themselves (play/sheet/tableRules, lib/rulesets/fighting
   * and initiative: Rage's damage, Archery's +2, Great Weapon Fighting done as
   * it's rolled, refills as Initiative is rolled, a surprised combatant's
   * Disadvantage), and timed effects are put on, ended and used up
   * (play/table/effects: Sap, Slow and Vex on a hit, an effect ending at its
   * turn, a one-time effect used up by its roll). Off: each is only said (on
   * its card, in the chat) and offered as a button; the table does it by hand.
   * The master switch: each kind of automation has its own toggle under it
   * (AUTOMATIONS), which counts only while this is on (`automates`).
   */
  applyRules: boolean;
  /** Conditions and exhaustion change d20 tests and speed (Poisoned's Disadvantage, a Stunned creature's failed save, exhaustion's penalty). */
  autoConditions: boolean;
  /** Timed effects change rolls and speed (Sap's Disadvantage, Vex's Advantage, Sundering Blow's +5, Slow). */
  autoEffectRolls: boolean;
  /** A one-time effect is ended by the roll it changed (Sap, Vex, Sundering Blow). */
  autoEffectsUsedUp: boolean;
  /** Timed effects end at the turn their ending names (the rest stay), get their turn when combat starts, and end with the fight. */
  autoEffectsEnd: boolean;
  /** A mastered weapon's Sap, Slow and Vex go on what it hits; Topple's failed save leaves it Prone. */
  autoMastery: boolean;
  /** Features add to rolls by themselves: Rage's damage and Advantage, Archery, Dueling, the pact weapon's Charisma, Devil's Sight. */
  autoFeatures: boolean;
  /** Great Weapon Fighting is done on the damage dice as they're rolled. */
  autoGreatWeapon: boolean;
  /** Features that refill as Initiative is rolled (Persistent Rage, Perfect Focus…) do. */
  autoInitiativeRefills: boolean;
  /** Surprise: a surprised combatant's Initiative with Disadvantage (2024), and the mark cleared when their first turn ends. */
  autoSurprise: boolean;
  /** Once-a-turn features (Savage Attacker) wait for the next turn once used. */
  autoOncePerTurn: boolean;
  /** Rests do what features say: Rage ends, Tireless and Resourceful act. */
  autoRests: boolean;
  /** Apply suggests damage as each target's resistances, vulnerabilities and immunities say. */
  autoDefenses: boolean;
  /** A roll's damage or healing can be put on tokens from the chat (Apply). */
  applyFromChat: boolean;
  /** Players can apply damage to anyone (off: only to the tokens they control). */
  playersApply: boolean;
  /** Tokens can be targeted (right-click): an attack says hit or miss against each one's AC, a save its DC. */
  targeting: boolean;
  /** Players see whether their attacks hit (off: only the GM does, so creatures' AC stays hidden). */
  playersSeeHits: boolean;
  /** A concentration spell marks its caster; damage to them asks for a Constitution save. */
  concentration: boolean;
  /** Players see creatures' health bars over their tokens. */
  creatureHpBars: boolean;
  /** Death saves go to the GM only. */
  secretDeathSaves: boolean;
  /** Players can send each other private messages (off: only to the GM). */
  playerWhispers: boolean;
  /** Players can open and close doors their tokens can reach (not a locked one). */
  playersOpenDoors: boolean;
  /** Players' tokens can't cross walls, closed doors and windows (off, as it was before there were doors: maps drawn for sight alone play the same). */
  wallsStopTokens: boolean;
  /** Online: another computer that may run the table (yours, or a Co-GM's) takes it over by itself when the one running it drops. */
  takeOverQuiet: boolean;
  /** Online: a Co-GM whose computer runs the table may take a player off it (never another Co-GM, never you). */
  cogmRemoves: boolean;
};

export const DEFAULT_TABLE_RULES: TableRules = {
  autoConditions: true,
  autoEffectRolls: true,
  autoEffectsUsedUp: true,
  autoEffectsEnd: true,
  autoMastery: true,
  autoFeatures: true,
  autoGreatWeapon: true,
  autoInitiativeRefills: true,
  autoSurprise: true,
  autoOncePerTurn: true,
  autoRests: true,
  autoDefenses: true,
  concentration: true,
  creatureHpBars: true,
  secretDeathSaves: false,
  // The ones the referee goes by (online, on the GM's computer: shared/table/settings.ts), from the same place.
  ...REFEREE_DEFAULTS,
  ...ONLINE_DEFAULTS,
  ...COGM_DEFAULTS,
};

/** One kind of automation: its own toggle, under Apply Rules Automatically. */
export type Automation = 'autoConditions' | 'autoEffectRolls' | 'autoEffectsUsedUp' | 'autoEffectsEnd' | 'autoMastery' | 'autoFeatures' | 'autoGreatWeapon' | 'autoInitiativeRefills' | 'autoSurprise' | 'autoOncePerTurn' | 'autoRests' | 'autoDefenses';

/**
 * Whether the table does one kind of automation by itself: Apply Rules
 * Automatically on, and that kind's toggle on. Off, it's what the master
 * switch off always meant for it: said (on its card, in the chat) and
 * offered as a button, or done by hand.
 */
export const automates = (rules: Pick<TableRules, 'applyRules' | Automation>, key: Automation): boolean => rules.applyRules && rules[key];

/** Each automation's toggle, for Table Settings: what it does when on, and what you do by hand when it's off. */
export const AUTOMATIONS: { key: Automation; label: string; note: string }[] = [
  { key: 'autoConditions', label: 'Conditions And Exhaustion Change Rolls', note: 'Poisoned’s Disadvantage, a Stunned creature’s failed save, exhaustion’s penalty and speed. Off: the card names them (not applied); roll with Adv or Dis and add by hand.' },
  { key: 'autoEffectRolls', label: 'Effects Change Rolls And Speed', note: 'Timed effects on a roll and speed (Sap, Vex, Sundering Blow, Slow). Off: the card names them (not applied); adjust by hand.' },
  { key: 'autoEffectsUsedUp', label: 'One-Time Effects Used Up By Their Roll', note: 'Sap, Vex and the like end once the roll they changed is made. Off: they stay till you End them.' },
  { key: 'autoEffectsEnd', label: 'Timed Effects End On Their Turn', note: 'Only effects whose ending names that turn end as it comes (the rest stay); effects begun before a fight get their turn; turn-based ones end with the fight. Off: each says when it ends, with End.' },
  { key: 'autoMastery', label: 'Weapon Mastery On A Hit', note: 'Sap, Slow and Vex go on the target hit; Topple’s failed save knocks it Prone. Off: a button on the card for each. Push and Brutal Strike are always buttons.' },
  { key: 'autoFeatures', label: 'Features Add To Rolls', note: 'Rage’s damage and Advantage on Strength, Archery, Dueling, the pact weapon’s Charisma, Devil’s Sight on the map. Off: the card says what to add.' },
  { key: 'autoGreatWeapon', label: 'Great Weapon Fighting Applied As Rolled', note: 'Its 1s and 2s on damage dice done as they fall. Off: Great Weapon Fighting is a button on the card.' },
  { key: 'autoInitiativeRefills', label: 'Refills When Initiative Is Rolled', note: 'Features that give uses back as Initiative is rolled do. Off: a Use button on the card.' },
  { key: 'autoSurprise', label: 'Surprise At Start Of Combat', note: 'A surprised combatant’s Initiative with Disadvantage (2024), and the mark cleared when their first turn ends. Off: roll again and clear the mark by hand.' },
  { key: 'autoOncePerTurn', label: 'Limit Once-Per-Turn Features', note: 'Savage Attacker’s button waits for the next turn once used in a fight. Off: keep track yourselves.' },
  { key: 'autoRests', label: 'Rests Apply Feature Effects', note: 'A rest ends Rage, and Tireless and Resourceful act. Off: change the sheet by hand.' },
  { key: 'autoDefenses', label: 'Suggest Damage Defenses When Applying', note: 'Apply suggests half, double or none as each target’s resistances say. Off: Apply lists their defenses; pick the amount yourself.' },
];

/** Every automation's toggle set to `on` (Table Settings' All On, All Off). */
export const allAutomations = (on: boolean): Pick<TableRules, Automation> => Object.fromEntries(AUTOMATIONS.map((a) => [a.key, on])) as Pick<TableRules, Automation>;

/** A campaign's table settings, each as chosen or its default. */
export const tableRules = (world: Pick<World, 'tabletop'> | undefined | null): TableRules => ({ ...DEFAULT_TABLE_RULES, ...world?.tabletop?.table });

/** The table settings of a campaign in this window's vault (read outside React). */
export const rulesOf = (worldId: string): TableRules => tableRules(useVault.getState().vault.worlds[worldId]);

// A character's own rolls from a sheet (Tabletop's, in Play Mode): their conditions as their campaign's table has them.
setTableSays((pc) => (pc.worldId && !automates(rulesOf(pc.worldId), 'autoConditions') ? { conditionsSaid: true } : {}));

/** A campaign's table settings, kept current. */
export const useTableRules = (worldId: string | null | undefined): TableRules => tableRules(useVault((s) => (worldId ? s.vault.worlds[worldId] : undefined)));

/** Changes some of a campaign's table settings (the GM's). */
export function setTableRules(world: World, changes: Partial<TableRules>) {
  const now = useVault.getState().vault.worlds[world.id] ?? world;
  useVault.getState().patch('worlds', world.id, { tabletop: { ...tabletopDefaults(), ...now.tabletop, table: { ...now.tabletop?.table, ...changes } } });
}

/** Apply Rules Automatically, for Table Settings: the master switch over AUTOMATIONS. */
export const MASTER_RULE = {
  key: 'applyRules',
  label: 'Apply Rules Automatically',
  note: 'What the rules say simply happens does, as each kind below allows; each is shown, with End or Undo. Off: nothing below is done for you: each is said on its card, with a button to do it; roll, move and change the sheet by hand.',
} as const;

/** What each other setting is, for Table Settings: in its group, with a line on what it does. */
export const TABLE_RULE_INFO: { group: string; rules: { key: keyof TableRules; label: string; note: string; under?: keyof TableRules }[] }[] = [
  {
    group: 'Rolls In The Chat',
    rules: [
      { key: 'applyFromChat', label: 'Apply Damage From The Chat', note: 'Each damage or healing roll has Apply: full, half or double to its targets or the picked tokens (half on a save that succeeds).' },
      { key: 'playersApply', label: 'Players Apply Damage To Anyone', note: 'Off: a player applies damage and healing only to the tokens they control; the GM, to anyone.', under: 'applyFromChat' },
      { key: 'secretDeathSaves', label: 'Death Saves To The GM Only', note: 'A death save goes to the GM alone: the table doesn’t see how close it was.' },
    ],
  },
  {
    group: 'Targets',
    rules: [
      { key: 'targeting', label: 'Targets And Hit Or Miss', note: 'Right-click a token to target it. An attack then says hit or miss against each target’s AC; a spell’s save lists its targets, with Roll Save beside each.' },
      { key: 'playersSeeHits', label: 'Players See Hit Or Miss', note: 'Off: the players see who they targeted, the GM whether it hit (creatures’ AC stays hidden).', under: 'targeting' },
    ],
  },
  {
    group: 'Conditions',
    rules: [{ key: 'concentration', label: 'Track Concentration', note: 'Casting a concentration spell marks the caster (on their token and sheet), and ends the last one. Damage to them asks for a Constitution save; failing it ends the spell.' }],
  },
  {
    group: 'Walls And Doors',
    rules: [
      { key: 'playersOpenDoors', label: 'Players Open And Close Doors', note: 'A door their token can reach (within 5 ft), unless you locked it. Off: only the GM does.' },
      { key: 'wallsStopTokens', label: 'Walls Stop Players’ Tokens', note: 'A player’s token can’t cross a wall, a closed door or a window. The GM moves anything anywhere.' },
    ],
  },
  {
    group: 'The Players',
    rules: [
      { key: 'creatureHpBars', label: 'Players See Creatures’ Health', note: 'The health bar over a creature’s token. Off: only the GM sees how hurt creatures are.' },
      { key: 'playerWhispers', label: 'Players Message Each Other', note: 'Private messages between players. Off: a player’s private messages go to the GM only.' },
    ],
  },
  {
    group: 'Playing Online',
    rules: [
      {
        key: 'takeOverQuiet',
        label: 'Take Over When The Table’s Computer Drops',
        note: 'Your other computer (or a Co-GM’s), open on the campaign, runs the table by itself once the one running it has been silent for 20 seconds while somebody has Play open (with nobody playing, after about 13 minutes); yours takes it back from a Co-GM’s when you’re here again. Off: only Take Over, by hand.',
      },
      {
        key: 'cogmRemoves',
        label: 'Co-GMs Can Remove Players',
        note: 'A Co-GM can take a player off the table (never another Co-GM, never you): the computer running it does it, yours or theirs. Off: only you remove players. Either way a Co-GM running the table lets in whoever comes with one of your invite links.',
      },
    ],
  },
];
