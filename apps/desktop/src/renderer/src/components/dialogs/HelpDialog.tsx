import { SearchIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Kbd, Label, PillTabs } from '@/components/shared/bits';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useUi } from '@/stores/ui';

/**
 * Help (Shift+/, Help in the status bar, or Keyboard Shortcuts in the account
 * menu): a cheat sheet of every keyboard shortcut and gesture in Ballad, one
 * tab per part of the app, then All; the box at the top searches All.
 *
 * Keep it in step when adding a shortcut (components/shell/AppShell.tsx and
 * HistoryArrows.tsx), an editor key (components/editor/ManuscriptEditor.tsx)
 * or a gesture.
 */

/** A row: keys (each string one keycap), or typed text / a gesture, and what it does. */
type Row = { keys?: string[]; type?: string; does: string };
/** `tab` is the section's short name on its tab. */
type Section = { title: string; tab: string; rows: Row[] };

const SECTIONS: Section[] = [
  {
    title: 'Everywhere',
    tab: 'Everywhere',
    rows: [
      { keys: ['Ctrl', 'K'], does: 'Search everything in the open world' },
      { keys: ['Ctrl', 'N'], does: 'New scene (a session in Tabletop, a journal entry for a player, a scene in Play)' },
      { keys: ['Ctrl', ','], does: 'Settings' },
      { keys: ['Ctrl', 'Shift', 'F'], does: 'Focus mode: just the page (Esc leaves it)' },
      { keys: ['Shift', '/'], does: 'This Help sheet' },
      { keys: ['Esc'], does: 'Close a dialog or popup' },
      { type: 'The Ballad mark', does: 'Switch section (Writing, Filmmaking, Tabletop, Play), world or character; Manage Spaces and Folders' },
      { type: 'The Ballad mark → Copy World', does: 'Writing: a new world from the open one, with what you pick (everything, or the world for a sequel)' },
      { type: 'The Ballad mark → Create A Sequel', does: 'Filmmaking: a new production that follows the open one, with what you pick' },
      { type: 'The Ballad mark → Trash…', does: 'What you’ve deleted: Restore puts it back where it was; Delete Forever and Empty Trash can’t be undone' },
      { type: 'Drag a world in the Ballad mark’s menu', does: 'Reorder your worlds (drag an account in your avatar’s menu to reorder accounts)' },
      { type: 'Your avatar (bottom of the rail)', does: 'Accounts, Appearance, Keyboard Shortcuts, Settings' },
    ],
  },
  {
    title: 'Go To',
    tab: 'Go To',
    rows: [
      { keys: ['Alt', '1'], does: 'The rail’s first module (Alt+2… the next ones, top to bottom)' },
      { keys: ['Alt', '←'], does: 'Back (or the mouse’s back button)' },
      { keys: ['Alt', '→'], does: 'Forward (or the mouse’s forward button)' },
      { keys: ['Ctrl', 'K'], does: 'Then type a name: jump to a scene, NPC, place, creature…' },
      { type: 'The breadcrumb', does: 'Where you are; the arrows to its left go back and forward' },
    ],
  },
  {
    title: 'Writing',
    tab: 'Writing',
    rows: [
      { keys: ['/'], does: 'Insert a block: headings, lists, quotes, checklists, Handwriting' },
      { type: '/ Handwriting', does: 'A sheet to write or draw on with a pen, a finger or the mouse (not counted as words, never exported)' },
      { type: 'Add Handwriting', does: 'A sheet under a research note, or an entry’s About' },
      { type: 'The pen on a portrait or photo', does: 'Mark it up, large; the picture never changes, and the marks can be hidden' },
      { keys: ['@'], does: 'Mention a character (an NPC in Tabletop) or place, or make a new one' },
      { keys: ['Ctrl', 'F'], does: 'Find in the scene (or the whole book); Enter and Shift+Enter step through' },
      { keys: ['Ctrl', 'H'], does: 'Find and replace' },
      { keys: ['Ctrl', '\\'], does: 'Side by side: another scene, an entry or a research note beside this one' },
      { keys: ['Ctrl', 'Shift', '\\'], does: 'Swap the two scenes side by side' },
      { type: 'Right-click a misspelled word', does: 'Spelling suggestions, Add To Dictionary' },
      { keys: ['#'], does: 'Mention a lore entry, or make a new one' },
      { keys: ['Ctrl', 'B'], does: 'Bold' },
      { keys: ['Ctrl', 'I'], does: 'Italic' },
      { keys: ['Ctrl', 'U'], does: 'Underline' },
      { keys: ['Ctrl', 'Z'], does: 'Undo' },
      { keys: ['Ctrl', 'Shift', 'Z'], does: 'Redo' },
      { keys: ['Tab'], does: 'Nest a list item under the one above' },
      { keys: ['Shift', 'Tab'], does: 'Un-nest it' },
      { type: '#  ##  ###', does: 'Typed at the start of a line: a heading' },
      { type: '-  ·  1.  ·  [ ]', does: 'Typed at the start of a line: a list or checklist' },
      { type: 'Click a mention', does: 'Open that entry' },
      { type: 'Names (on the rail)', does: 'Names by genre: people, places, taverns and shops, groups; star to keep, or make one a character or place' },
      { keys: ['Space'], does: 'In Names: a dozen more' },
      { type: 'The wand beside a name', does: 'Suggest a name in your genre' },
      { type: 'Drag a scene in the binder', does: 'Reorder it, or move it to another act (onto an act: its end); drag an act above another' },
      { type: 'Corkboard (a scene’s top bar)', does: 'The book as index cards, act by act: type a card’s title or note, drag cards to reorder; Outline lays it out as a table' },
      { type: 'Book → Import A Book…', does: 'A manuscript from Markdown, a text file, Word (.docx) or Scrivener (its .scrivx): its headings become acts and scenes' },
      { type: 'Boards (on the rail)', does: 'Plot on a canvas: double-click (or N) for a card, L a card for a scene or entry, F a frame, C joins two picked cards, D duplicates, Enter types or opens, arrows move (Ctrl: resize), 0 fits' },
      { type: 'Timeline → Eras', does: 'Named spans of years, shaded behind the lanes: New Era in the sidebar, click one to change it' },
      { type: 'Timeline → Story Days', does: 'A book’s scenes by the day of the story, one lane per POV: drag a scene onto its day (or set Story Day in the scene panel)' },
    ],
  },
  {
    title: 'Screenplay (Filmmaking)',
    tab: 'Screenplay',
    rows: [
      { keys: ['Tab'], does: 'Next element: Scene Heading, Action, Character, Parenthetical, Dialogue, Transition' },
      { keys: ['Shift', 'Tab'], does: 'The element before' },
      { keys: ['Enter'], does: 'At an element’s end: start the element that usually follows' },
      { type: 'Enter on an empty element', does: 'Back to Action' },
      { keys: ['/'], does: 'Pick an element (or a block) by name' },
      { keys: ['@'], does: 'Mention cast or a location' },
      { type: 'Read Aloud (the script’s top bar)', does: 'Hear the script, a voice per character: play from the cursor or the top, pause, stop; Voices sets who sounds like whom' },
      { type: 'Shots → Storyboard → Draw', does: 'A frame drawn with handwriting’s tools, on a blank frame or over a picture (which never changes)' },
    ],
  },
  {
    title: 'Tabletop',
    tab: 'Tabletop',
    rows: [
      { keys: ['Ctrl', 'D'], does: 'The dice tray' },
      { keys: ['Ctrl', 'Shift', 'D'], does: 'Switch GM / Player view (or the status bar, or the Ballad mark)' },
      { type: 'Click a bonus or a die', does: 'Roll it' },
      { type: 'Shift-click', does: 'Roll with advantage' },
      { type: 'Alt-click', does: 'Roll with disadvantage' },
      { type: 'Names · the wand beside a name', does: 'Names for NPCs, places, taverns and factions by genre (Elvish, Dwarvish, Norse…)' },
      { type: 'Lock icon on a sheet', does: 'Unlock every field to type into; locked, lists change through their popups' },
      { type: 'Hover an action or a condition', does: 'What it does' },
      { type: 'Share (GM) · right-click in a sidebar', does: 'Share with the players you pick; a space or folder at once' },
      { type: 'Update Shared (GM)', does: 'Send your edits since to the players who have it' },
      { type: 'Unlock To Edit (Player)', does: 'Keep a version of your own; Revert To GM’s switches back and forth' },
      { type: 'Orange dot (Player)', does: 'The GM updated it; opening it clears the dot' },
      { type: 'Encounters → Map', does: 'Prepare its battle map: the fight placed, the fog set; a Play scene made from it starts so' },
      { type: 'Encounters → Music · Library → Music', does: 'Your tracks, attached to a fight (its scene in Play gets them)' },
      { type: 'Edit Campaign → Players', does: 'The accounts in the campaign; Make Test Players makes one per party sheet' },
    ],
  },
  {
    title: 'Play',
    tab: 'Play',
    rows: [
      { type: 'The Ballad mark → Play', does: 'The Play module: set the scenes up ahead (Scenes); Play Home lists the campaigns' },
      { type: 'Open Play', does: 'The session, in its own window (one at a time): the table, its music, the dice; the GM’s Music and Library at the foot of the scenes' },
      { type: 'Show Scene (GM)', does: 'The players see the scene before it starts: no music yet (Hide Scene takes it back)' },
      { type: 'Start · Stop The Scene (GM)', does: 'What the table sees: players see the started scene, and its music starts' },
      { type: 'The eyes (GM)', does: 'Beside each scene and what’s in it (tokens, handouts, marks): lit, the players see it; dark, it’s hidden. Click, or right-click, to hide or show' },
      { type: 'Add Handout (GM)', does: 'A picture, a note, or a document from Lore under a scene, hidden until you show it; players open the shown ones' },
      { type: 'Lore → New Document (GM)', does: 'A document kept in Lore (a letter, a riddle), typed and handwritten, to bring into any scene' },
      { type: 'Handwrite (GM, a note)', does: 'Write on a note by hand, with the ink tools: part of the note, as the players see it (unlike marks)' },
      { keys: ['P'], does: 'Mark Up: draw on the scene or a handout; everyone sees the marks. Clear My Marks clears yours (the GM can clear anyone’s)' },
      { type: 'New Scene (GM)', does: 'From an encounter (its map, tokens, fog and music) or a map of its own' },
      { type: 'Music (GM, in Play’s window)', does: 'Tracks from the Library, scene by scene: each plays when the scene starts or by hand (▶)' },
      { type: 'Scratchpad (GM, in Play’s window)', does: 'Handwriting to jot on during the session, kept for next time' },
      { type: 'What’s picked (GM)', does: 'The dropdown atop the side panel: pick a token or the scene; it shows what’s picked' },
      { keys: ['Ctrl', 'D'], does: 'Dice, in Play’s window too: everyone at the table rolls' },
      { type: 'Mute · volume', does: 'For you alone: the table keeps playing' },
      { type: 'Ambience · Soundboard (GM, a scene’s settings)', does: 'Layers that loop under the music, each at its own volume for everyone; sound effects played once' },
      { keys: ['1'], does: 'Run your first macro (2–9 the next ones) when you’re not typing; the hotbar under the board holds them' },
      { type: '@{dex_mod} · ?{Bonus|0} (a macro)', does: 'A value from the sheet (the picked token’s, else the Sheet’s) · a question as it runs' },
      { type: 'Drag a macro · right-click it', does: 'Reorder the hotbar · Edit, Duplicate, Move Left or Right, Delete' },
      { type: '/table Name · /gtable Name (GM, the chat)', does: 'Roll on one of the campaign’s random tables, for everyone · for you alone' },
      { type: 'Controlled By (GM)', does: 'Who moves a token besides you; a party member’s goes to their sheet’s player' },
      { type: 'Players', does: 'Pan, zoom, turn, measure, and move only their own tokens; no hidden tokens, solid fog' },
      { type: 'Start Combat (GM)', does: 'Everyone on the scene rolls initiative; Next steps the turn (their token ringed), the GM can change an initiative, add the picked tokens or take one out' },
      { type: 'End Turn (a player)', does: 'On your turn (your token’s up), passes it to the next in the turn order' },
      { type: 'Players (Play’s Home, a campaign you run)', does: 'Invite players by email; they join from Play’s Home, bringing a character of their own (one campaign at a time)' },
      { type: 'Play Mode (a sheet in Tabletop)', does: 'With Play open on their campaign, the sheet’s rolls, spells and items go to the table’s chat, their dice thrown in Play’s window (Settings → Dice); Normal / Adv / Dis on its plate for the next roll' },
      { type: 'Attack · Hit · Dmg (an attack)', does: 'To hit and damage together, to hit alone, or damage alone (after Hit: one card; a natural 20 doubles it; Settings → Dice → Link Hit And Dmg turns that off)' },
      { type: 'Leave (a campaign you play in)', does: 'On Play’s Home: out of its players; your characters stay yours' },
      { type: 'Invite badges', does: 'A dot on the Ballad mark and the avatar when an invite waits; the account list says whose' },
      { type: 'Send To The Table (the Library)', does: 'In Play Mode with Play open: an entry, in the table’s chat' },
      { type: 'Your Games (Play’s app menu)', does: 'Opens Play’s window on a game straight away' },
      { type: 'Set Up A Demo Game (Play’s Home)', does: 'A campaign ready to play: four test players who made their characters and joined, one invited, goblins, a road and a dark cave' },
      { type: 'Chat (in Play’s header)', does: 'Talk to the table, or privately to one person (To); every roll lands here (a dot on Chat when it’s closed; Settings → Dice can open it on a roll); the GM can roll hidden' },
      { type: '/r · /gr · /w · /em (in the chat)', does: 'Roll for everyone · roll for the GM only · whisper to someone by name · say what you do' },
      { type: 'Table Settings (the GM’s: Play’s Home, or the sidebar’s foot in Scenes and Play’s window)', does: 'How the campaign plays: Apply from the chat, targets and hit or miss, concentration, secret death saves, creatures’ health, private messages between players, doors and walls stopping players’ tokens' },
      { type: 'Log (in Play’s header)', does: 'Everything that happens at the table; players see what their character would know, the GM everything' },
      { type: 'Undo · Redo (the GM’s, Play)', does: 'Take back anything done in Play, one thing at a time; the board freezes till Save (in the Log) or Redo back to now' },
      { type: 'Downed · Dead (a token’s panel, the GM’s)', does: 'Tell the table: the chat says so, the token fades with a dazed face or a skull' },
      { type: 'Right-click a token (Play)', does: 'Target it (again to stop): attacks say hit or miss against its AC, saves list it with Roll Save, Apply puts damage on it' },
      { type: 'Apply (a damage or healing roll in the chat)', does: 'Full, half, double, or half to those that saved, on its targets or the picked tokens' },
      { type: 'Sheet (in Play’s header)', does: 'Your character: checks, saves, skills, initiative, attacks, spells, features and items roll (or send their text) into the chat; Adv · Dis, extras, GM Only' },
      { type: 'Alt-click the board', does: 'Ping: everyone at the table sees it for a moment' },
      { keys: ['A'], does: 'Areas: a spell’s circle, cone, line or square, dragged from where it starts; everyone sees them' },
      { keys: ['W'], does: 'Walls (GM): click their corners, double-click (or Enter) ends one; they block sight' },
      { type: 'Doors · windows (the Walls tool)', does: 'Click their two ends, on a wall or in a gap; click a door’s icon to open or close it, right-click to lock it or make it secret; players open doors in reach (Table Settings)' },
      { type: 'Line of sight (GM, a scene’s settings)', does: 'Players see only what their tokens see; Light: bright, dim or dark (then only what’s lit, or in darkvision)' },
      { type: 'Darkvision · Carries (a token)', does: 'How far it sees in the dark, and the light it carries (a torch, a lantern)' },
      { keys: ['V'], does: 'Select: click a token to pick it, drag to move it (or the map)' },
      { keys: ['T'], does: 'Add Tokens: the party, the Bestiary and NPCs; drag one on, or click it' },
      { type: 'Shift-click · Shift + drag', does: 'Pick more tokens · pick with a box' },
      { type: 'Arrows', does: 'Nudge the picked tokens a square' },
      { keys: ['H'], does: 'Hide the picked tokens from the players (again: show them)' },
      { keys: ['Delete'], does: 'Take the picked tokens off the board (Undo brings them back)' },
      { keys: ['R'], does: 'Ruler: drag to measure, in squares and feet' },
      { keys: ['Space'], does: 'While measuring, drop a waypoint; otherwise hold and drag to pan with any tool' },
      { keys: ['G'], does: 'Line up the grid: drag a box over one square of the map' },
      { keys: ['F'], does: 'Fog of war: reveal or hide, with a box, a shape (click its corners; double-click closes it) or a brush (pick its width)' },
      { keys: ['Q'], does: 'Turn your view left (E: right)' },
      { type: 'Scroll', does: 'Zoom, around the pointer' },
      { keys: ['+'], does: 'Zoom in (− zooms out)' },
      { keys: ['0'], does: 'Fit the whole scene' },
      { keys: ['Esc'], does: 'Clear the ruler, back to Select' },
      { type: 'Middle-drag', does: 'Pan' },
    ],
  },
  {
    title: 'Maps',
    tab: 'Maps',
    rows: [
      { type: 'Drag the map', does: 'Pan' },
      { type: 'Scroll', does: 'Zoom toward the pointer' },
      { keys: ['+'], does: 'Zoom in' },
      { keys: ['-'], does: 'Zoom out' },
      { keys: ['0'], does: 'Fit the whole map' },
      { type: 'Add Pin, then click the map', does: 'Put a pin there' },
      { keys: ['Esc'], does: 'Stop adding a pin' },
      { type: 'Drag a pin', does: 'Move it (on a map you can change)' },
      { type: 'Mark Up', does: 'Draw on the map (your marks, kept apart: the map never changes); Hide Marks puts them away' },
    ],
  },
  {
    title: 'Sidebars, Spaces & Folders',
    tab: 'Sidebars',
    rows: [
      { type: 'Drag an item onto a space or folder', does: 'Move it there' },
      { type: 'Drag an item onto another', does: 'Put it just before that one' },
      { type: 'Drag a folder · a space', does: 'Into another space · above another space' },
      { type: 'Right-click an item', does: 'Move To, Into A New Folder (and Share, for the GM)' },
      { type: 'Right-click a space or folder', does: 'New Folder, Rename, New Space, Delete (and Share, for the GM)' },
      { type: 'Ballad mark · Manage Spaces / Folders', does: 'Every space or folder, list by list: rename, reorder, move, delete' },
    ],
  },
  {
    title: 'Library, Spells & Inventory',
    tab: 'Library',
    rows: [
      { keys: ['↑'], does: 'In a list: the one above' },
      { keys: ['↓'], does: 'In a list: the one below' },
      { keys: ['Enter'], does: 'Spells: learn it · Inventory: add one to your pack' },
      { type: 'Search box', does: 'Every word must appear; name matches come first' },
      { type: 'Click the picture', does: 'Add or change a picture (the × takes it off)' },
      { type: 'Tables (GM) · [[Name]] · {2d6}', does: 'Random tables: a row rolls on another table, or rolls dice; Paste Rows takes a list, Markdown or CSV' },
    ],
  },
];

function matches(row: Row, query: string): boolean {
  return `${row.keys?.join(' ') ?? ''} ${row.type ?? ''} ${row.does}`.toLowerCase().includes(query);
}

const ALL = 'All';
const TABS = [...SECTIONS.map((s) => ({ value: s.tab, label: s.tab })), { value: ALL, label: ALL, accent: true }];

export function HelpDialog() {
  const open = useUi((s) => s.help);
  const [tab, setTab] = useState(SECTIONS[0]!.tab);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const sections = useMemo(
    () =>
      SECTIONS.filter((section) => tab === ALL || section.tab === tab)
        .map((section) => ({
          ...section,
          rows: !q || section.title.toLowerCase().includes(q) ? section.rows : section.rows.filter((row) => matches(row, q)),
        }))
        .filter((section) => section.rows.length),
    [q, tab],
  );
  const single = tab !== ALL ? sections[0] : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        useUi.getState().setHelp(o);
        if (!o) {
          setQuery('');
          setTab(SECTIONS[0]!.tab);
        }
      }}
    >
      <DialogContent className="flex h-[min(760px,calc(100vh-64px))] flex-col gap-0 overflow-hidden rounded-[22px] p-0 sm:max-w-[min(1040px,calc(100vw-48px))]">
        <header className="flex flex-wrap items-end gap-4 border-b px-7 pt-6 pb-4.5">
          <div className="flex min-w-[260px] flex-1 flex-col gap-1.5">
            <Label className="flex items-center gap-1.5">
              Cheat Sheet · <Kbd>Shift</Kbd>
              <Kbd>/</Kbd>
            </Label>
            <DialogTitle className="font-display text-[34px] leading-none font-black uppercase">Help</DialogTitle>
            <DialogDescription>Every keyboard shortcut and gesture in Ballad.</DialogDescription>
          </div>
          <label className="mr-8 flex h-9 w-[260px] items-center gap-2 rounded-full border bg-background px-3 text-muted-foreground focus-within:border-primary">
            <SearchIcon className="size-[15px]" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                // Searching looks through everything: the All tab.
                if (e.target.value.trim()) setTab(ALL);
              }}
              placeholder="Filter, e.g. “dice” or “Ctrl”"
              aria-label="Filter shortcuts"
              className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-foreground shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
          </label>
        </header>
        <div className="shrink-0 overflow-x-auto px-7 pt-3 [scrollbar-width:none]">
          <div className="w-max">
            <PillTabs label="Sections" value={tab} options={TABS} onChange={setTab} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
          {single ? (
            <section className="flex flex-col gap-1">
              <Label className="mb-1.5 text-link">{single.title}</Label>
              <div className="columns-1 gap-x-8 md:columns-2">
                {single.rows.map((row, index) => (
                  <div key={index} className="break-inside-avoid">
                    <HelpRow row={row} />
                  </div>
                ))}
              </div>
            </section>
          ) : sections.length ? (
            <div className="columns-1 gap-6 md:columns-2">
              {sections.map((section) => (
                <section key={section.title} className="mb-6 flex break-inside-avoid flex-col gap-1">
                  <Label className="mb-1.5 text-link">{section.title}</Label>
                  {section.rows.map((row, index) => (
                    <HelpRow key={index} row={row} />
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">Nothing matches “{query}”.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HelpRow({ row }: { row: Row }) {
  let what: ReactNode;
  if (row.keys) {
    what = (
      <span className="flex shrink-0 items-center gap-1">
        {row.keys.map((key, i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span className="font-mono text-[10px] text-muted-foreground">+</span>}
            <Kbd>{key}</Kbd>
          </span>
        ))}
      </span>
    );
  } else {
    what = <code className="max-w-[58%] shrink-0 rounded-[5px] border bg-muted px-1.5 py-px font-mono text-[11.5px] text-foreground">{row.type}</code>;
  }
  return (
    <div className="flex items-baseline gap-2 py-1 text-[13px]">
      {what}
      <span aria-hidden className="min-w-4 flex-1 border-b border-dotted border-muted-foreground/40" />
      <span className="min-w-0 text-right text-muted-foreground">{row.does}</span>
    </div>
  );
}
