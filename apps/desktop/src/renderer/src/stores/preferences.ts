import { create } from 'zustand';
import { DICE_LOOK_IDS, type DiceLook } from '@/lib/diceLooks';
import { SECTIONS, type TabletopRole, type Section } from '@/lib/model';
import type { ThemeSource } from '../../../shared/ipc';
import { DEFAULT_APPEARANCE, suiteWins, toAppearance, type Appearance, type Effects, type SuiteAppearance, type SurfaceKind, type TextFont } from '../../../shared/themes/appearance';
import { isStyleId, type StyleId } from '../../../shared/themes/styles';
import { systemClock, type Clock } from '@/lib/dates';
import type { Gender, NameKind } from '@/names/generator';

/**
 * Preferences store — display & behavior choices (Settings). Saved in this
 * window's localStorage (they're about this computer, not your data, so they
 * stay out of the vault) and loaded when the store is created, so the app
 * opens in the saved theme.
 */

/** The look's preferences: changing any of them is "your own change", which a newer suite-wide look (or installer theme) replaces. */
const LOOK_KEYS = ['theme', 'style', 'text', 'effects', 'plainSurfaces'] as const;

/** The manuscript's typeface: a book serif (Literata) or the style's own sans. */
export const MANUSCRIPT_FONTS = ['serif', 'sans'] as const;

export type ManuscriptFont = (typeof MANUSCRIPT_FONTS)[number];

/**
 * Where deleting asks first (Settings → Deleting), area by area: each
 * section's lists, and organizing (spaces and folders) everywhere. Off, a
 * delete happens at once, with Undo offered right after.
 */
export const DELETE_AREAS = [
  'writing:manuscript',
  'writing:bible',
  'writing:timeline',
  'writing:maps',
  'writing:arcs',
  'writing:research',
  'writing:boards',
  'film:script',
  'film:shots',
  'film:schedule',
  'film:budget',
  'film:bible',
  'film:breakdown',
  'film:gear',
  'film:releases',
  'film:post',
  'film:boards',
  'tabletop:sessions',
  'tabletop:encounters',
  'tabletop:bestiary',
  'tabletop:bible',
  'tabletop:maps',
  'tabletop:timeline',
  'tabletop:party',
  'tabletop:homebrew',
  'tabletop:music',
  'tabletop:tables',
  'tabletop:boards',
  'play:scenes',
  'all:organizing',
] as const;
export type DeleteArea = (typeof DELETE_AREAS)[number];

/** What each area covers, for Settings. */
export const DELETE_AREA_INFO: Record<DeleteArea, { group: string; label: string; note: string }> = {
  'writing:manuscript': { group: 'Writing', label: 'Manuscript', note: 'Scenes, acts with their scenes, revisions and comments' },
  'writing:bible': { group: 'Writing', label: 'Characters, Places & Lore', note: 'Entries, relationships, and a language’s words' },
  'writing:timeline': { group: 'Writing', label: 'Timeline', note: 'Events, and storylines with their events' },
  'writing:maps': { group: 'Writing', label: 'Maps', note: 'Maps and their pins' },
  'writing:arcs': { group: 'Writing', label: 'Arcs', note: 'Arcs and their beats' },
  'writing:research': { group: 'Writing', label: 'Research', note: 'Research notes' },
  'writing:boards': { group: 'Writing', label: 'Boards', note: 'Whole boards; what’s on one goes at once, with Undo' },
  'film:script': { group: 'Filmmaking', label: 'Script', note: 'Scenes, and acts with their scenes' },
  'film:shots': { group: 'Filmmaking', label: 'Shots', note: 'Shots on the shot list' },
  'film:schedule': { group: 'Filmmaking', label: 'Schedule', note: 'Shoot days' },
  'film:budget': { group: 'Filmmaking', label: 'Budget', note: 'Costs and income' },
  'film:bible': { group: 'Filmmaking', label: 'Cast, Crew & Locations', note: 'Entries, and the relationships between them' },
  'film:breakdown': { group: 'Filmmaking', label: 'Breakdown', note: 'Breakdown elements (props, wardrobe…)' },
  'film:gear': { group: 'Filmmaking', label: 'Gear', note: 'Kit on the gear list' },
  'film:releases': { group: 'Filmmaking', label: 'Releases', note: 'Release forms, and location photos' },
  'film:post': { group: 'Filmmaking', label: 'Post', note: 'Visual effects shots, music cues and cuts' },
  'film:boards': { group: 'Filmmaking', label: 'Boards', note: 'Whole boards; what’s on one goes at once, with Undo' },
  'tabletop:sessions': { group: 'Tabletop', label: 'Sessions & Notes', note: 'Sessions, arcs, journal entries and campaign notes' },
  'tabletop:encounters': { group: 'Tabletop', label: 'Encounters', note: 'Encounters' },
  'tabletop:bestiary': { group: 'Tabletop', label: 'Bestiary', note: 'Creatures (shared ones leave the players too)' },
  'tabletop:bible': { group: 'Tabletop', label: 'NPCs, Places & Lore', note: 'Entries (shared ones leave the players too), and relationships' },
  'tabletop:maps': { group: 'Tabletop', label: 'Maps', note: 'Maps (shared ones leave the players too)' },
  'tabletop:timeline': { group: 'Tabletop', label: 'Timeline', note: 'Events, and storylines with their events' },
  'tabletop:party': { group: 'Tabletop', label: 'Characters & Sheets', note: 'Characters, and the attacks, spells, items and features on their sheets' },
  'tabletop:music': { group: 'Tabletop', label: 'Music', note: 'Tracks in the Library (encounters and scenes skip them; their files stay beside the vault)' },
  'tabletop:tables': { group: 'Tabletop', label: 'Random Tables', note: 'Tables in the Library (a table that rolls on one says it’s missing)' },
  'tabletop:boards': { group: 'Tabletop', label: 'Boards', note: 'Whole boards; what’s on one goes at once, with Undo' },
  'play:scenes': { group: 'Play', label: 'Scenes', note: 'Scenes and their tokens (their pictures stay beside the vault)' },
  'tabletop:homebrew': { group: 'Tabletop', label: 'Homebrew Spells & Items', note: 'Your own spells and items (the Library’s are only hidden)' },
  'all:organizing': { group: 'Everywhere', label: 'Spaces & Folders', note: 'Only when they hold something; what’s inside is never deleted' },
};

export type Preferences = {
  /** Light or dark colors ('system' = follow the OS). */
  theme: ThemeSource;
  /**
   * When the look (theme, style, text font, effects, plain surfaces) was last changed (ms): here, or by taking
   * the installer's theme or the suite's appearance. A newer one of those replaces it.
   */
  lookAt: number;
  /** The style: one of the suite's (shared/themes/styles.ts; Display, the dot-matrix one, by default). */
  style: StyleId;
  /** The Text font setting: the style's own fonts, plain text with its headings, or plain everywhere. */
  text: TextFont;
  /** Reduce effects: no scanlines, grain, glow or blinking. */
  effects: Effects;
  /** The kinds of working surface with the style's effects off (Settings → Appearance, Style effects on; none by default). */
  plainSurfaces: SurfaceKind[];
  /** The section that's open in each account (by account id; none: Writing). */
  sections: Record<string, Section>;
  /** The world that's open in each account and section (worldKey(); none: the section's first world). */
  worldIds: Record<string, string>;
  manuscriptFont: ManuscriptFont;
  /**
   * Filmmaking's script is written on plain paper (data-paper): a white page no style reaches, as a
   * script is printed. Off, it's on the style's editor surface like a manuscript. Settings →
   * Appearance; on by default.
   */
  scriptPaper: boolean;
  /** Writing side by side: the manuscript's second pane is open. */
  sidePane: boolean;
  /** How much of the two panes' width the second one takes (0.3 to 0.7). */
  sidePaneShare: number;
  /** What the second pane shows, by the book being written (its id). */
  sidePanes: Record<string, SidePaneShows>;
  /** Words a day, for the week's meter and the status bar. */
  dailyGoal: number;
  /** The status bar shows words: today's against the goal (and a book's total in Writing). */
  statusWords: boolean;
  /** The status bar counts journal entries (Player) or sessions played (GM). */
  statusEntries: boolean;
  /** The status bar shows keyboard shortcuts (Ctrl K Search…) at its right. */
  statusShortcuts: boolean;
  /** Times as "7:00 PM" (12) or "19:00" (24). To start, the computer's own. */
  clock: Clock;
  /** Tabletop: whether you're the GM or a player, in each account (by account id; none: GM). Yours, not a campaign's. */
  tabletopRoles: Record<string, TabletopRole>;
  /** Tabletop Player view: the character you're playing, in each account (none: your first). */
  characterIds: Record<string, string>;
  /** The dice's look (lib/diceLooks.ts). */
  diceLook: DiceLook;
  /** You picked the dice's look yourself (else it follows the default, so a new default reaches you). */
  diceLookChosen: boolean;
  /** Rolls tumble across the screen (off: just the toast). */
  diceAnimation: boolean;
  /** The dice tray is pinned: a panel docked at the window's right edge (and open again next time), not a pop-out. */
  dicePinned: boolean;
  /** The dice tray was open when you left (it opens again with the app). */
  diceOpen: boolean;
  /** Play Mode on Tabletop's character sheet: with Play open on the character's campaign, its rolls go to the table (play/sheet/playMode). */
  sheetPlayMode: boolean;
  /** Play: an attack's Dmg right after its Hit joins the Hit's card, a natural 20 doubling its dice (off: separate rolls). */
  linkHitDamage: boolean;
  /** Play: what a Tabletop sheet rolls at the table in Play Mode is thrown across Play's window too. */
  sheetDiceInPlay: boolean;
  /** Play: a roll or card sent from a sheet opens the chat (off: the chat stays as you left it). */
  chatOpensOnRoll: boolean;
  /** How the character lists group your characters: by campaign, or by your folders. */
  characterGrouping: 'campaign' | 'folder';
  /** Handwriting: a finger draws (off: a finger scrolls, and only a pen or the mouse draws). Once a pen's been used, fingers scroll anyway. */
  inkFinger: boolean;
  /** Areas where deleting doesn't ask first (false); everywhere else it does. */
  confirmDeletes: Partial<Record<DeleteArea, boolean>>;
  /** The name generator's genre in each section (names/generator; none: what the world's genre suggests). */
  nameGenres: Record<string, string>;
  /** What the name generator makes, and (people) whose names. */
  nameKind: NameKind;
  nameGender: Gender;
  /** Names you kept from the generator, newest first. */
  savedNames: SavedName[];
};

/** What the manuscript's second pane shows: another scene, a world bible entry, or a research note. */
export type SidePaneShows = { kind: 'scene' | 'entry' | 'research'; id: string };

/** A name kept from the generator: what it is and where it came from. */
export type SavedName = { name: string; genre: string; kind: NameKind };

export const DEFAULT_PREFERENCES: Preferences = {
  theme: DEFAULT_APPEARANCE.theme,
  lookAt: 0,
  style: DEFAULT_APPEARANCE.style,
  text: DEFAULT_APPEARANCE.text,
  effects: DEFAULT_APPEARANCE.effects,
  plainSurfaces: DEFAULT_APPEARANCE.plainSurfaces,
  sections: {},
  worldIds: {},
  manuscriptFont: 'serif',
  scriptPaper: true,
  sidePane: false,
  sidePaneShare: 0.5,
  sidePanes: {},
  dailyGoal: 1000,
  statusWords: true,
  statusEntries: true,
  statusShortcuts: true,
  clock: systemClock(),
  tabletopRoles: {},
  characterIds: {},
  diceLook: 'display-dark',
  diceLookChosen: false,
  diceAnimation: true,
  dicePinned: false,
  diceOpen: false,
  sheetPlayMode: false,
  linkHitDamage: true,
  sheetDiceInPlay: true,
  chatOpensOnRoll: false,
  characterGrouping: 'campaign',
  inkFinger: true,
  confirmDeletes: {},
  nameGenres: {},
  nameKind: 'person',
  nameGender: 'any',
  savedNames: [],
};

/** Neither writing pane takes more than 70% of the width. */
export const clampShare = (share: number) => (Number.isFinite(share) ? Math.min(0.7, Math.max(0.3, share)) : 0.5);

const KEY = 'ballad.preferences';

function load(): Preferences {
  const prefs = { ...DEFAULT_PREFERENCES };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    const renamed = saved ? renameTabletop(saved) : false;
    applySaved(prefs, saved);
    // Saved under D&D's old names: written back in the new ones.
    if (renamed) save(prefs);
  } catch {
    // unreadable: defaults
  }
  // The installer's Appearance page: its theme (and Monospace Setup's style, when it passed one) wins if it was picked after your last change (a first run, or a reinstall).
  const installed = window.api?.config?.installTheme;
  if (installed && installed.at > prefs.lookAt) {
    prefs.theme = installed.theme;
    if (installed.style) prefs.style = installed.style;
    prefs.lookAt = installed.at;
    save(prefs);
  }
  // The suite's look (Monospace Setup, or another app's "Apply to all Monospace apps"), when it's newer still.
  const suite = window.api?.config?.suiteAppearance ?? null;
  if (suiteWins(suite, prefs.lookAt)) {
    Object.assign(prefs, lookOf(suite), { lookAt: suite.at });
    save(prefs);
  }
  return prefs;
}

/** The Play window keeps its preferences in memory: they're the main window's to save (it shares this storage). */
let inMemory = false;
export const keepPreferencesInMemory = () => {
  inMemory = true;
};

function save(prefs: Preferences) {
  if (inMemory) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // storage full or blocked: the choice still applies for this session
  }
}

/**
 * D&D became Tabletop, and its DM the GM: preferences saved before then, in
 * the new names (in place). The section 'dnd' is 'tabletop' (the open one,
 * each section's open world, the name generator's genre), `dndRoles` is
 * `tabletopRoles` with 'dm' as 'gm', and the 'dnd:…' delete areas are
 * 'tabletop:…'. And Play became its own section: 'tabletop:play' is
 * 'play:scenes'. True if anything changed.
 */
export function renameTabletop(saved: Record<string, unknown>): boolean {
  let changed = false;
  const remap = (key: string, fn: (entries: [string, unknown][]) => [string, unknown][]) => {
    const value = saved[key];
    if (!value || typeof value !== 'object') return;
    const before = Object.entries(value as Record<string, unknown>);
    const after = fn(before);
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      saved[key] = Object.fromEntries(after);
      changed = true;
    }
  };
  remap('sections', (e) => e.map(([k, v]) => [k, v === 'dnd' ? 'tabletop' : v]));
  remap('worldIds', (e) => e.map(([k, v]) => [k.endsWith('/dnd') ? `${k.slice(0, -'/dnd'.length)}/tabletop` : k, v]));
  remap('nameGenres', (e) => e.map(([k, v]) => [k === 'dnd' ? 'tabletop' : k, v]));
  remap('confirmDeletes', (e) => e.map(([k, v]) => [k.startsWith('dnd:') ? `tabletop:${k.slice('dnd:'.length)}` : k, v]));
  // Play became its own section: its scenes' delete setting moved with it.
  remap('confirmDeletes', (e) => e.map(([k, v]) => [k === 'tabletop:play' ? 'play:scenes' : k, v]));
  if (saved.dndRoles && typeof saved.dndRoles === 'object') {
    const roles = Object.entries(saved.dndRoles as Record<string, unknown>).map(([k, v]) => [k, v === 'dm' ? 'gm' : v]);
    saved.tabletopRoles = { ...Object.fromEntries(roles), ...(saved.tabletopRoles as object | undefined) };
    delete saved.dndRoles;
    changed = true;
  }
  return changed;
}

/** Copies the valid values of what was saved into `prefs`. */
export function applySaved(prefs: Preferences, saved: Record<string, unknown> | null) {
  if (!saved) return;
  if (saved.theme === 'system' || saved.theme === 'light' || saved.theme === 'dark') prefs.theme = saved.theme;
  // Before the text font and effects, only the theme's change was timed (themeAt).
  const lookAt = typeof saved.lookAt === 'number' ? saved.lookAt : saved.themeAt;
  if (typeof lookAt === 'number') prefs.lookAt = lookAt;
  // A style a newer Ballad saved (and this one doesn't know) falls back to the default.
  if (typeof saved.style === 'string') prefs.style = isStyleId(saved.style) ? saved.style : DEFAULT_APPEARANCE.style;
  const look = toAppearance(saved, DEFAULT_APPEARANCE);
  prefs.text = look.text;
  prefs.effects = look.effects;
  prefs.plainSurfaces = look.plainSurfaces;
  if (saved.worldIds && typeof saved.worldIds === 'object') {
    prefs.worldIds = Object.fromEntries(Object.entries(saved.worldIds).filter(([, id]) => typeof id === 'string')) as Record<string, string>;
  }
  if (saved.sections && typeof saved.sections === 'object') {
    prefs.sections = Object.fromEntries(Object.entries(saved.sections).filter(([, s]) => SECTIONS.includes(s as Section))) as Record<string, Section>;
  }
  // Before accounts: one open world, the first account's.
  if (typeof saved.worldId === 'string') prefs.worldIds.default ??= saved.worldId;
  if (MANUSCRIPT_FONTS.includes(saved.manuscriptFont as ManuscriptFont)) prefs.manuscriptFont = saved.manuscriptFont as ManuscriptFont;
  if (typeof saved.scriptPaper === 'boolean') prefs.scriptPaper = saved.scriptPaper;
  if (typeof saved.sidePane === 'boolean') prefs.sidePane = saved.sidePane;
  if (typeof saved.sidePaneShare === 'number') prefs.sidePaneShare = clampShare(saved.sidePaneShare);
  if (saved.sidePanes && typeof saved.sidePanes === 'object') {
    prefs.sidePanes = Object.fromEntries(
      Object.entries(saved.sidePanes as Record<string, SidePaneShows | null>).filter(([, s]) => s && ['scene', 'entry', 'research'].includes(s.kind) && typeof s.id === 'string'),
    ) as Record<string, SidePaneShows>;
  }
  if (typeof saved.dailyGoal === 'number' && saved.dailyGoal >= 0) prefs.dailyGoal = saved.dailyGoal;
  if (typeof saved.statusWords === 'boolean') prefs.statusWords = saved.statusWords;
  if (typeof saved.statusEntries === 'boolean') prefs.statusEntries = saved.statusEntries;
  if (typeof saved.statusShortcuts === 'boolean') prefs.statusShortcuts = saved.statusShortcuts;
  if (saved.clock === '12' || saved.clock === '24') prefs.clock = saved.clock;
  if (saved.tabletopRoles && typeof saved.tabletopRoles === 'object') {
    prefs.tabletopRoles = Object.fromEntries(Object.entries(saved.tabletopRoles).filter(([, r]) => r === 'gm' || r === 'player')) as Record<string, TabletopRole>;
  }
  if (saved.characterIds && typeof saved.characterIds === 'object') {
    prefs.characterIds = Object.fromEntries(Object.entries(saved.characterIds).filter(([, id]) => typeof id === 'string')) as Record<string, string>;
  }
  // Only a look you picked is kept: one saved along with other settings was the default then. An old pick
  // from when the looks matched the app's styles ("match", "chassis"…) falls back to the default.
  if (saved.diceLookChosen === true && DICE_LOOK_IDS.includes(saved.diceLook as DiceLook)) {
    prefs.diceLook = saved.diceLook as DiceLook;
    prefs.diceLookChosen = true;
  }
  if (typeof saved.diceAnimation === 'boolean') prefs.diceAnimation = saved.diceAnimation;
  if (typeof saved.dicePinned === 'boolean') prefs.dicePinned = saved.dicePinned;
  if (typeof saved.sheetPlayMode === 'boolean') prefs.sheetPlayMode = saved.sheetPlayMode;
  if (typeof saved.linkHitDamage === 'boolean') prefs.linkHitDamage = saved.linkHitDamage;
  if (typeof saved.sheetDiceInPlay === 'boolean') prefs.sheetDiceInPlay = saved.sheetDiceInPlay;
  if (typeof saved.chatOpensOnRoll === 'boolean') prefs.chatOpensOnRoll = saved.chatOpensOnRoll;
  // Before diceOpen, a pinned tray opened with the app and a loose one didn't.
  prefs.diceOpen = typeof saved.diceOpen === 'boolean' ? saved.diceOpen : prefs.dicePinned;
  if (saved.characterGrouping === 'campaign' || saved.characterGrouping === 'folder') prefs.characterGrouping = saved.characterGrouping;
  if (typeof saved.inkFinger === 'boolean') prefs.inkFinger = saved.inkFinger;
  if (saved.nameGenres && typeof saved.nameGenres === 'object') {
    prefs.nameGenres = Object.fromEntries(Object.entries(saved.nameGenres).filter(([, id]) => typeof id === 'string')) as Record<string, string>;
  }
  if (['person', 'place', 'tavern', 'group'].includes(saved.nameKind as string)) prefs.nameKind = saved.nameKind as NameKind;
  if (['any', 'feminine', 'masculine'].includes(saved.nameGender as string)) prefs.nameGender = saved.nameGender as Gender;
  if (Array.isArray(saved.savedNames)) {
    prefs.savedNames = (saved.savedNames as SavedName[]).filter((n) => n && typeof n.name === 'string' && typeof n.genre === 'string' && ['person', 'place', 'tavern', 'group'].includes(n.kind)).slice(0, 300);
  }
  if (saved.confirmDeletes && typeof saved.confirmDeletes === 'object') {
    prefs.confirmDeletes = Object.fromEntries(Object.entries(saved.confirmDeletes).filter(([area, on]) => DELETE_AREAS.includes(area as DeleteArea) && typeof on === 'boolean')) as Partial<Record<DeleteArea, boolean>>;
  }
}

/** Whether deleting in this area asks first (Settings → Deleting; yes unless turned off). */
export const asksBeforeDeleting = (area: DeleteArea) => usePreferences.getState().confirmDeletes[area] !== false;

/** The open account (main/accounts.ts). Switching accounts reloads the app, so it's fixed for a session. */
export const currentAccountId = (): string => window.api?.config?.registry?.activeId ?? 'default';

/** The open section of the open account (read outside React). */
export const currentSection = (): Section => usePreferences.getState().sections[currentAccountId()] ?? 'writing';

/** GM or Player, in the open account (read outside React). */
export const currentRole = (): TabletopRole => usePreferences.getState().tabletopRoles[currentAccountId()] ?? 'gm';

/** Where the open world of an account's section is kept in worldIds (Writing's under the bare account id, as before sections). */
export const worldKey = (accountId: string, section: Section) => (section === 'writing' ? accountId : `${accountId}/${section}`);

/** The look the preferences hold, as the suite's shared settings see it. */
export function lookOf(prefs: Appearance): Appearance {
  return { style: prefs.style, theme: prefs.theme, text: prefs.text, effects: prefs.effects, plainSurfaces: prefs.plainSurfaces };
}

type PreferencesState = Preferences & {
  setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  /** Changes the look (any of theme, style, text font, effects, plain surfaces) as your own change. */
  setLook: (patch: Partial<Appearance>) => void;
  /** Takes the suite's look if it's newer than your last change (another app applied it to all, or the setup ran). */
  takeSuiteLook: (suite: SuiteAppearance | null) => void;
};

export const usePreferences = create<PreferencesState>((set, get) => ({
  ...load(),
  setPreference: (key, value) => {
    const look = (LOOK_KEYS as readonly string[]).includes(key);
    set({ [key]: value, ...(look ? { lookAt: Date.now() } : {}), ...(key === 'diceLook' ? { diceLookChosen: true } : {}) } as Partial<Preferences>);
    save(snapshot(get()));
  },
  setLook: (patch) => {
    set({ ...lookOf({ ...lookOf(get()), ...patch }), lookAt: Date.now() });
    save(snapshot(get()));
  },
  takeSuiteLook: (suite) => {
    if (!suiteWins(suite, get().lookAt)) return;
    set({ ...lookOf(suite), lookAt: suite.at });
    save(snapshot(get()));
  },
}));

/** The preferences without the store's functions: what's saved. */
function snapshot(state: PreferencesState): Preferences {
  const { setPreference: _set, setLook: _look, takeSuiteLook: _take, ...prefs } = state;
  return prefs;
}
