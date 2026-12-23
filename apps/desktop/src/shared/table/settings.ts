/**
 * settings.ts — the Table Settings the referee goes by (docs/shared-table.md,
 * phase 3). They're the GM's, kept on the campaign (world.tabletop.table;
 * Play's renderer/src/play/table/rules.ts has them all, with what each does).
 * Online, the GM's computer judges what a player's window sends by these, as
 * the campaign has them: a player's window can't play by others.
 */
import { PLAYERS_OPEN_DOORS } from '../walls';

/** What the referee looks at, each as Table Settings has it unless the GM changed it. */
export const REFEREE_DEFAULTS = {
  /** Apply Rules Automatically: what the rules say happens does (a roll's consequences: Topple's Prone, concentration lost). */
  applyRules: true,
  /** A roll's damage or healing can be put on tokens from the chat (Apply). */
  applyFromChat: true,
  /** Players apply damage to anyone (off: only to the tokens they control). */
  playersApply: false,
  /** Tokens can be targeted: an attack says hit or miss against each one's AC. */
  targeting: true,
  /** Players see whether their attacks hit (off: only the GM does). */
  playersSeeHits: true,
  /** Players message each other privately (off: only the GM). */
  playerWhispers: true,
  /** Players open and close doors their tokens reach. */
  playersOpenDoors: PLAYERS_OPEN_DOORS,
  /** Players' tokens can't cross walls, closed doors and windows. */
  wallsStopTokens: false,
} as const;

export type RefereeSettings = { -readonly [K in keyof typeof REFEREE_DEFAULTS]: boolean };

/** A campaign's settings as the referee reads them (`table`: world.tabletop.table): each as chosen, or its default. */
export function refereeSettings(table: unknown): RefereeSettings {
  const chosen = table && typeof table === 'object' ? (table as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(REFEREE_DEFAULTS).map(([k, d]) => [k, typeof chosen[k] === 'boolean' ? chosen[k] : d])) as RefereeSettings;
}

/**
 * Playing online (the shared table's issue 2): another computer that may run the table (the GM's other one, or a
 * Co-GM's) takes it over by itself when the one running it has been quiet a while (live.ts CAPS.quiet), and the GM's
 * computer takes it back from a Co-GM's when it's here again. Off: only by hand (Take Over), as ever.
 */
export const ONLINE_DEFAULTS = { takeOverQuiet: true } as const;

/** Whether the campaign's Table Settings (`table`: world.tabletop.table) let a computer take the table over by itself. */
export const takesOverQuiet = (table: unknown): boolean => {
  const v = table && typeof table === 'object' ? (table as Record<string, unknown>).takeOverQuiet : undefined;
  return typeof v === 'boolean' ? v : ONLINE_DEFAULTS.takeOverQuiet;
};
