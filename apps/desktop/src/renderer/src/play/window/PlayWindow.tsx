import { BookOpenIcon, DicesIcon, GlobeIcon, MessageSquareIcon, ScrollTextIcon, NotebookPenIcon, EyeIcon, EyeOffIcon, ImageIcon, MusicIcon, StickyNoteIcon, PanelRightIcon, PlayIcon, ScrollIcon, SlidersHorizontalIcon, SquareIcon, Volume2Icon, VolumeXIcon } from 'lucide-react';
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { Empty } from '@/components/shared/bits';
import { ConfirmHost } from '@/components/shared/Confirm';
import { ThemeSync } from '@/components/shared/ThemeSync';
import { DiceOverlay } from '@/components/tabletop/DiceOverlay';
import { DiceTray, DockedDiceTray } from '@/components/tabletop/DiceTray';
import { useUi } from '@/stores/ui';
import { Hint } from '@/components/shared/Hint';
import { SIDEBAR_ROW, SIDEBAR_ROW_ON } from '@/components/shell/Sidebar';
import { setMediaOnline, setMediaOwner } from '@/components/shared/Portrait';
import { Button } from '@/components/ui/button';
import { useLive, useRecord, useWorld } from '@/lib/hooks';
import type { Vault, World } from '@/lib/model';
import { cn } from '@/lib/utils';
import { keepPreferencesInMemory, usePreferences, worldKey } from '@/stores/preferences';
import { setRemote, useVault, type Change } from '@/stores/vault';
import { currentAccount } from '@/tabletop/battlemap/people';
import { type BoardAccess } from '@/tabletop/battlemap/tokens/resolve';
import { useBoardUi } from '@/tabletop/battlemap/ui';
import { showScene, startScene, stopScene } from '../scenes/actions';
import type { PlayScene } from '../scenes/model';
import { NoScenes, SceneStage, ScenesSidebar, useOpenScene } from '../scenes/Workspace';
import { usePlayUi } from '../scenes/ui';
import { Hotbar } from '../macros/Hotbar';
import { PlayLibrary } from './PlayLibrary';
import { PlayMusic } from './PlayMusic';
import { PlayScratchpad } from './PlayScratchpad';
import { TableLog, useRollsToLog } from '../table/TableLog';
import { SheetPanel } from '../sheet/SheetPanel';
import { useSpeaker, useTablePeople } from '../table/hooks';
import { postCard, putInitiative, type Speaker } from '../table/actions';
import { afterRoll } from '../table/effects';
import { startConcentration } from '../table/apply';
import { thrownOf, type RollCard } from '../sheet/rolls';
import { PING_MS } from '../table/logic';
import { TableSettingsDialog, TableSettingsRow } from '../table/TableSettings';
import { GameLog, UndoRedo } from '../table/GameLog';
import { setHistorySpeaker, startHistory } from '../table/history';
import { setMuted, setVolume, useMuted, useTableMusic, useTableSounds, useVolume, type TableSound } from './music';
import { COGM_RUNNING_NOTE, COGM_STANDBY_NOTE, GM_AWAY_NOTE, OFFLINE_NOTE, STANDBY_NOTE, type OnlineHere } from '../../../../shared/table/online';
import { setTableClock } from './clock';
import { toast } from 'sonner';
import { arrange, bringBack, DOCK_WIDTH, PANEL_RAIL, rememberLayout, STAGE_MIN, useDock, useRowSize, type DockPanel } from './dock';

/**
 * Play's window (#/play-window?owner=…&world=…): one campaign at the table, a
 * module of its own with no way back into the rest of the app. It's a client
 * of the table (main/table.ts, a server's part on this computer): it loads
 * the campaign from its owner and sends its changes back, and takes the
 * other window's changes in as they happen.
 *
 * The campaign's owner (its GM) runs it: the scenes (new, arranged, changed,
 * deleted), Show Scene (the players see it before it starts) and Start for
 * the scene the table sees, what in it the players see (the eyes in the
 * sidebar: tokens, handouts, marks), the board with every tool,
 * the music, and Music (the scenes' tracks), the Library and a Scratchpad
 * (handwriting, the GM's own) at the foot of the Scenes sidebar, each in the
 * board's place until a scene is picked. Anyone else (online: a player) sees the started scene, can pan,
 * zoom, turn and measure, move the tokens assigned to them, open its shown
 * handouts, mark up the scene and its handouts (clearing their own marks,
 * no one else's), and mute or turn down the music for themselves.
 * Under it all, everyone's hotbar: their own macros (play/macros).
 */
export function PlayWindow() {
  const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const owner = params.get('owner') ?? '';
  const worldId = params.get('world') ?? '';
  // A campaign online (its GM on another computer): played through the GM's computer (docs/shared-table.md, phase 3).
  const online = params.get('online') === '1';
  const [state, setState] = useState<'loading' | 'ready' | 'gone'>('loading');

  useEffect(() => {
    const me = currentAccount();
    // This window's preferences stay in memory (the main window saves them), set to this campaign in Play.
    keepPreferencesInMemory();
    const prefs = usePreferences.getState();
    usePreferences.setState({ sections: { ...prefs.sections, [me]: 'play' }, worldIds: { ...prefs.worldIds, [worldKey(me, 'tabletop')]: worldId } });
    setMediaOwner(owner === me ? null : owner);
    // Online, a player's: its maps and music come from the GM's table, and may take a moment (phase 4).
    setMediaOnline(online && owner !== me);
    document.title = 'Ballad · Play';
    // The look and the dice follow the main window's settings (they share this storage): a change there shows here.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'ballad.preferences' || !e.newValue) return;
      try {
        const saved = JSON.parse(e.newValue) as Record<string, unknown>;
        const follow = ['theme', 'style', 'text', 'effects', 'plainSurfaces', 'lookAt', 'diceLook', 'diceAnimation', 'linkHitDamage', 'sheetDiceInPlay', 'chatOpensOnRoll'] as const;
        usePreferences.setState(Object.fromEntries(follow.filter((k) => saved[k] !== undefined && saved[k] !== null).map((k) => [k, saved[k]])));
      } catch {
        // unreadable: keep them
      }
    };
    window.addEventListener('storage', onStorage);
    // What this account had open at the table last time comes back (play/window/dock.ts).
    const forget = rememberLayout();
    let stop = () => {};
    void window.api.table.load(owner, worldId).then((text) => {
      if (!text) return setState('gone');
      setRemote((changes: Change[]) => window.api.table.send(owner, changes));
      useVault.getState().replace(JSON.parse(text) as Vault);
      useVault.setState({ status: 'ready' });
      stop = window.api.table.onChanges((changes) => useVault.getState().applyRemote(changes as Change[]));
      setState('ready');
    });
    return () => {
      stop();
      forget();
      window.removeEventListener('storage', onStorage);
    };
  }, [owner, worldId, online]);

  // The dice (Ctrl+D), as in the main window: the tray pops out, or docks beside the board when pinned (a column of
  // the table's, play/window/dock.ts: folded onto the rail, Ctrl+D brings it back).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggleDice();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    // (Clipped, not a scroller: nothing, scrolling something into view included, can shift the window's columns out of it.)
    <div className="flex h-screen flex-col overflow-clip bg-background text-foreground">
      {state === 'ready' ? (
        <Online.Provider value={online}>
          <Table owner={owner} />
        </Online.Provider>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">{state === 'loading' ? 'Setting the table…' : 'This campaign isn’t there any more.'}</div>
      )}
      <DiceTray />
      <DiceOverlay />
      <ThemeSync />
      <Toaster position="bottom-right" />
      <ConfirmHost />
    </div>
  );
}

/** Whether Play's window is on a campaign online (its GM on another computer). */
const Online = createContext(false);

/**
 * Online (a player's window, or the GM's on their campaign online): whether the GM's Ballad is running, whether this
 * computer reaches the table, who's at it, and the server's clock (the music goes by it); looked at again now and
 * then, and whenever something changes. What main says about playing online (a move too old to send) is a toast.
 */
function useOnlineHere(owner: string, worldId: string): OnlineHere | null {
  const [here, setHere] = useState<OnlineHere | null>(null);
  useEffect(() => {
    const look = () =>
      void window.api.table.online.here(owner, worldId).then((h) => {
        setTableClock(h.clock);
        setHere(h);
      });
    look();
    const stop = window.api.table.online.onChanged(look);
    const unnote = window.api.table.online.onNote((text) => toast(text));
    const every = setInterval(look, 5000);
    return () => {
      stop();
      unnote();
      clearInterval(every);
    };
  }, [owner, worldId]);
  return here;
}

/** Whether you're a Co-GM at this campaign online (the GM named you in their Players card). */
function useCoGm(owner: string, worldId: string): boolean {
  const [coGm, setCoGm] = useState(false);
  useEffect(() => {
    if (!worldId) return;
    const look = () => void window.api.table.online.here(owner, worldId).then((h) => setCoGm(Boolean(h.online && h.cogm)));
    look();
    return window.api.table.online.onChanged(look);
  }, [owner, worldId]);
  return coGm;
}

/**
 * Online, over the table: who's at it (the GM and the players: here or away, and the eye when their Play window is
 * open on it; on how many computers, when it's more than one), when the GM isn't there, when this computer is
 * reconnecting, and how many of your moves wait for the GM's computer. The GM's, when another of their computers
 * runs the table (phase 6): this one changes nothing, and offers Take Over.
 */
function OnlineBar({ owner, worldId }: { owner: string; worldId: string }) {
  const here = useOnlineHere(owner, worldId);
  const [taking, setTaking] = useState(false);
  // (A Co-GM taking a player off the table: asked twice, the second click does it.)
  const [removing, setRemoving] = useState<string | null>(null);
  if (!here || (!here.online && !here.hosting)) return null;
  const people = here.people ?? [];
  const remove = (user: string, name: string) => {
    if (removing !== user) return setRemoving(user);
    setRemoving(null);
    void window.api.table.online.remove(owner, worldId, user).then((a) => {
      if (!a.ok) toast(a.message);
      else toast(`${name} Is Being Taken Off The Table`);
    });
  };
  const takeOver = () => {
    setTaking(true);
    void window.api.table.online.takeOver(worldId).then((a) => {
      setTaking(false);
      if (!a.ok) toast(a.message);
    });
  };
  return (
    <div role="status" aria-label="Playing Online" className="flex shrink-0 items-center gap-3 border-b bg-muted/40 px-4 py-1.5 text-[12.5px] text-muted-foreground">
      <GlobeIcon className="size-3.5 shrink-0" />
      <ul aria-label="At The Table" className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
        {people.map((p) => (
          <li key={p.user} data-person={p.name} data-here={p.here ? 'yes' : 'no'} data-watching={p.watching ? 'yes' : 'no'} className={cn('flex shrink-0 items-center gap-1.5', !p.here && 'opacity-60')} title={`${p.name}${p.role === 'gm' ? ' (GM)' : ''}: ${p.here ? (p.watching ? 'at the table' : 'here, Play closed') : 'away'}`}>
            <span className={cn('size-1.5 rounded-full', p.here ? 'bg-online' : 'bg-muted-foreground/40')} />
            <span className={cn(p.you && 'font-medium text-foreground')}>
              {p.name}
              {p.role === 'gm' ? ' · GM' : ''}
            </span>
            {p.watching && <EyeIcon className="size-3" aria-label="Watching" />}
            {(p.computers ?? 0) > 1 && (
              <span aria-label="Computers" className="font-mono text-[10.5px]" title={`On ${p.computers} computers`}>
                ×{p.computers}
              </span>
            )}
            {here.online && here.cogm && here.removes && p.role === 'player' && !p.you && !p.cogm && (
              <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[11px]" aria-label={removing === p.user ? `Confirm Removing ${p.name}` : `Remove ${p.name} From The Table`} onBlur={() => setRemoving(null)} onClick={() => remove(p.user, p.name)}>
                {removing === p.user ? 'Confirm Remove' : 'Remove'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {here.hosting && here.standby && (
        <>
          <span aria-label="Another Computer Runs This Table" className="shrink-0 font-medium text-foreground">
            {STANDBY_NOTE}
          </span>
          <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-[12px]" disabled={taking} onClick={takeOver}>
            Take Over
          </Button>
        </>
      )}
      {here.online && here.cogm && (
        <>
          <span aria-label={here.running ? 'Your Computer Runs This Table' : 'Co-GM'} className="shrink-0 font-medium text-foreground">
            {here.running ? COGM_RUNNING_NOTE : COGM_STANDBY_NOTE}
          </span>
          {!here.running && (
            <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-[12px]" disabled={taking} onClick={takeOver}>
              Take Over
            </Button>
          )}
        </>
      )}
      {here.online && here.connected === false && (
        <span aria-label="Reconnecting" className="shrink-0 font-medium text-foreground">
          {OFFLINE_NOTE}
        </span>
      )}
      {here.online && here.connected !== false && !here.gmHere && (
        <span aria-label="GM Away" className="shrink-0 font-medium text-foreground">
          {GM_AWAY_NOTE}
        </span>
      )}
      {here.online && Boolean(here.waiting) && (
        <span aria-label="Waiting For The GM's Computer" className="shrink-0 font-mono text-[11px]">
          {here.waiting} Waiting
        </span>
      )}
    </div>
  );
}

/** The dice, opened or closed (the header's Dice, Ctrl+D): docked but folded onto the rail, it comes back instead. */
function toggleDice() {
  const open = useUi.getState().dice;
  if (open && usePreferences.getState().dicePinned && bringBack('dice')) return;
  useUi.getState().setDice(!open);
}

function Table({ owner }: { owner: string }) {
  const world = useWorld();
  const me = currentAccount();
  // (A Co-GM online sees the table as the GM does: their computer has the campaign as the table's referee keeps it.)
  const coGm = useCoGm(owner, world?.id ?? '');
  const access: BoardAccess = useMemo(() => ({ gm: me === owner || coGm, accountId: me }), [me, owner, coGm]);
  if (!world) return <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">This campaign isn’t there any more.</div>;
  return <Seated world={world} access={access} owner={owner} />;
}

/** At the table: the GM's or a player's, and beside it (open from the header) the table's log; every roll here goes into it. */
function Seated({ world, access, owner }: { world: World; access: BoardAccess; owner: string }) {
  const speaker = useSpeaker(world, access);
  const people = useTablePeople(world, owner);
  const online = useContext(Online);
  const log = usePlayUi((s) => s.log);
  const setLog = usePlayUi((s) => s.setLog);
  const sheet = usePlayUi((s) => s.sheet);
  const setSheet = usePlayUi((s) => s.setSheet);
  const events = usePlayUi((s) => s.events);
  const setEvents = usePlayUi((s) => s.setEvents);
  // Every roll here goes into the table's log (online too: the GM's computer takes it as this player's).
  useRollsToLog(speaker);
  // Everything done here goes into the game log (and can be undone by the GM): started once for this seat at the table.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => startHistory(speaker), [speaker.worldId, speaker.accountId]);
  useEffect(() => setHistorySpeaker(speaker), [speaker]);
  useTabletopSheets(world, speaker);
  // Beside the board, under the header: the sheet, then the chat, the game log and the docked dice (each a column: Row).
  const dice = useUi((s) => s.dice);
  const pinned = usePreferences((s) => s.dicePinned);
  const panels: Panels = {
    sheet: sheet && <SheetPanel world={world} access={access} speaker={speaker} onClose={() => setSheet(false)} />,
    chat: log && <TableLog speaker={speaker} gm={access.gm} people={people} onClose={() => setLog(false)} />,
    log: events && <GameLog speaker={speaker} gm={access.gm} onClose={() => setEvents(false)} />,
    dice: dice && pinned && <DockedDiceTray />,
  };
  // The GM's window clears pings left behind (one whose window closed before it went).
  useEffect(() => {
    if (!access.gm) return;
    const v = useVault.getState().vault;
    for (const e of Object.values(v.tableLog)) if (e.kind === 'ping' && Date.now() - Date.parse(e.createdAt) > PING_MS * 2) useVault.getState().purge('tableLog', e.id);
  }, [access.gm]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <OnlineBar owner={owner} worldId={world.id} key={String(online)} />
      {access.gm ? <GmTable world={world} access={access} panels={panels} /> : <PlayerTable world={world} access={access} panels={panels} />}
      <Hotbar speaker={speaker} gm={access.gm} people={people} />
    </div>
  );
}

/**
 * A sheet in Tabletop, in Play Mode (play/sheet/playMode), rolling at this
 * table: its card goes to the chat as this window's own sheet sends one (the
 * chat opens), and initiative goes into the turn order.
 */
function useTabletopSheets(world: World, speaker: Speaker) {
  useEffect(
    () =>
      window.api.table.onAct((act) => {
        if (act.worldId !== world.id) return;
        const card = act.card as RollCard;
        const posted = postCard(speaker, card);
        // As Play's Sheet does: one-time effects its roll used end, a mastery's Sap, Slow or Vex goes on (Table Settings → Automation).
        afterRoll(posted, speaker, card.by?.tokenId ?? null);
        // The chat opens for it only if Settings → Dice says so; else it stays as you left it.
        if (usePreferences.getState().chatOpensOnRoll) usePlayUi.getState().setLog(true);
        // Its dice tumble here too, as if rolled at this table (Settings → Dice). A Dmg joined to its
        // Hit throws the damage alone: the card's last rolls (re-rolled doubled on a natural 20).
        if (usePreferences.getState().sheetDiceInPlay && card.rolls.length) {
          const rolls = posted.card && posted.card !== card ? posted.card.rolls.slice(-card.rolls.length) : card.rolls;
          const thrown = thrownOf(card.title, rolls);
          if (thrown) useUi.getState().showThrow(thrown.roll, thrown.parts);
        }
        if (card.kind === 'initiative' && card.rolls[0]) putInitiative(world, act.pcId, card.rolls[0].total);
        if (card.concentration) startConcentration(act.pcId, card.concentration, speaker);
      }),
    [world, speaker],
  );
}

/**
 * How much the header leaves out to fit the window (Header measures it):
 * 0 everything, 1 no track names, 2 the panel buttons as icons, 3 the scene's
 * buttons as icons too. Every button stays, its name in its tooltip and label.
 */
const Compact = createContext(0);

/** A header button's label: shown, or only its tooltip's and screen readers' once the header is tight. */
function Label({ children, from }: { children: ReactNode; from: number }) {
  return <span className={cn(useContext(Compact) >= from && 'sr-only')}>{children}</span>;
}

const HEADER_BUTTON = 'shrink-0 rounded-full font-mono text-xs tracking-[0.08em] uppercase';

/** The header's Sheet button: your character's sheet beside the board, rolling into the chat. */
function SheetButton() {
  const open = usePlayUi((s) => s.sheet);
  const setSheet = usePlayUi((s) => s.setSheet);
  return (
    <Hint label={open ? 'Close The Sheet' : 'Your Sheet: roll checks, attacks, spells and more into the chat'}>
      <Button variant="outline" size="sm" aria-label="Sheet" aria-pressed={open} className={HEADER_BUTTON} onClick={() => (open && bringBack('sheet')) || setSheet(!open)}>
        <ScrollTextIcon /> <Label from={2}>Sheet</Label>
      </Button>
    </Hint>
  );
}

/** The header's Log button: opens the table's log, with a dot for what's new since you last looked. */
function LogButton({ world, access }: { world: World; access: BoardAccess }) {
  const open = usePlayUi((s) => s.log);
  const setLog = usePlayUi((s) => s.setLog);
  const entries = useVault((s) => s.vault.tableLog);
  const count = Object.values(entries).filter((e) => !e.deletedAt && e.worldId === world.id && e.kind !== 'ping' && (!e.to || access.gm || e.accountId === access.accountId || e.to.includes(access.accountId))).length;
  const [seen, setSeen] = useState(count);
  useEffect(() => {
    if (open) setSeen(count);
  }, [open, count]);
  const unread = !open && count > seen;
  return (
    <Hint label={open ? 'Close The Chat' : 'The Table’s Chat: messages, private messages, rolls'}>
      <Button variant="outline" size="sm" aria-label="Chat" aria-pressed={open} data-unread={unread || undefined} className={cn(HEADER_BUTTON, 'relative')} onClick={() => (open && bringBack('chat')) || setLog(!open)}>
        <MessageSquareIcon /> <Label from={2}>Chat</Label>
        {unread && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary" />}
      </Button>
    </Hint>
  );
}

/** The header's game log button (right of Chat): everything that happened at the table, the GM's Undo and Redo. */
function EventsButton() {
  const open = usePlayUi((s) => s.events);
  const setEvents = usePlayUi((s) => s.setEvents);
  return (
    <Hint label={open ? 'Close The Log' : 'The Game Log: everything that happens at the table'}>
      <Button variant="outline" size="sm" aria-label="Log" aria-pressed={open} className={HEADER_BUTTON} onClick={() => (open && bringBack('log')) || setEvents(!open)}>
        <ScrollIcon /> <Label from={2}>Log</Label>
      </Button>
    </Hint>
  );
}

/** The started scene's music, ambience and sound effects, for this window: what the GM plays, joined where it is. */
function TableMusic({ scene }: { scene: PlayScene | undefined }) {
  const tracks = useVault((s) => s.vault.music);
  const now = scene?.nowPlaying ?? null;
  const track = now ? tracks[now.trackId] : undefined;
  useTableMusic(track && !track.deletedAt ? track : null, now?.startedAt ?? null, scene?.music?.loop ?? true);
  const sounds = useMemo<TableSound[]>(() => {
    const usable = (id: string) => (tracks[id] && !tracks[id]!.deletedAt ? tracks[id]! : null);
    const layers = (scene?.ambience ?? []).flatMap((l) => {
      const t = usable(l.trackId);
      const at = scene?.ambiencePlaying?.[l.trackId];
      return t && at ? [{ key: `layer:${l.trackId}`, track: t, startedAt: at, volume: l.volume, loop: true }] : [];
    });
    const effects = (scene?.sounds ?? []).flatMap((s) => {
      const t = usable(s.trackId);
      return t ? [{ key: `sound:${s.id}`, track: t, startedAt: s.at, volume: s.volume, loop: false }] : [];
    });
    return [...layers, ...effects];
  }, [scene?.ambience, scene?.ambiencePlaying, scene?.sounds, tracks]);
  useTableSounds(sounds);
  return null;
}

/** The header's music: what's playing, and this window's own mute and volume. */
function MusicControls({ scene }: { scene: PlayScene | undefined }) {
  const tracks = useVault((s) => s.vault.music);
  const muted = useMuted();
  const volume = useVolume();
  const compact = useContext(Compact) >= 1;
  const playing = scene?.nowPlaying ? tracks[scene.nowPlaying.trackId] : undefined;
  const layers = (scene?.ambience ?? []).filter((l) => scene?.ambiencePlaying?.[l.trackId] && tracks[l.trackId] && !tracks[l.trackId]!.deletedAt).map((l) => tracks[l.trackId]!.name || 'Untitled Track');
  const now = playing ? playing.name || 'Untitled Track' : 'No music';
  return (
    <div className="flex shrink-0 items-center gap-2" title={compact ? [now, ...layers].join(' + ') : undefined}>
      <MusicIcon className={cn('size-4', (playing || layers.length) && !muted ? 'text-primary' : 'text-muted-foreground')} />
      <span aria-label="Now playing" className={cn('max-w-48 truncate text-[12.5px] text-muted-foreground', compact && 'sr-only')}>
        {now}
      </span>
      {layers.length > 0 && (
        <span aria-label="Ambience playing" title={layers.join(', ')} className={cn('max-w-36 truncate text-[12px] text-muted-foreground', compact && 'sr-only')}>
          + {layers.length === 1 ? layers[0] : `${layers.length} layers`}
        </span>
      )}
      <Hint label={muted ? 'Unmute (just for you)' : 'Mute (just for you)'}>
        <Button variant="ghost" size="icon" aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeXIcon /> : <Volume2Icon />}
        </Button>
      </Hint>
      <input type="range" aria-label="Volume (just for you)" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-20 accent-primary" />
    </div>
  );
}

/**
 * The window's header: the campaign and scene, the scene's buttons (`children`), the music, and the
 * buttons for what's beside the board. Too narrow for it all, it leaves out the track names, then
 * the buttons' words (Compact): it never runs out of the window.
 */
function Header({ world, scene, access, children }: { world: World; scene: PlayScene | undefined; access: BoardAccess; children?: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(0);
  // Wider again: start from everything, and leave out only what still doesn't fit (below).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > width) setCompact(0);
      width = el.clientWidth;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // After every render (what's in it changes: the scene's buttons, the track's name), before it's painted.
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (el && el.scrollWidth > el.clientWidth + 1) setCompact((c) => Math.min(3, c + 1));
    };
    fit();
  });
  const dice = useUi((s) => s.dice);
  return (
    <Compact.Provider value={compact}>
      <header ref={ref} className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <span className="shrink-0 font-display text-lg font-black tracking-wide uppercase">Play</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground" title={`${world.name || 'Untitled Campaign'}${scene ? ` · ${scene.name || 'Untitled Scene'}` : ''}`}>
          {world.name || 'Untitled Campaign'}
          {scene ? ` · ${scene.name || 'Untitled Scene'}` : ''}
        </span>
        {children}
        <MusicControls scene={scene} />
        {access.gm && (
          <span className="flex shrink-0 items-center">
            <UndoRedo worldId={world.id} />
          </span>
        )}
        <SheetButton />
        <LogButton world={world} access={access} />
        <EventsButton />
        <Hint label="Dice (Ctrl+D)">
          <Button variant="outline" size="sm" aria-label="Dice" aria-pressed={dice} className={HEADER_BUTTON} onClick={toggleDice}>
            <DicesIcon /> <Label from={2}>Dice</Label>
          </Button>
        </Hint>
      </header>
    </Compact.Provider>
  );
}

/** What can sit beside the board, each in a column of its own (a falsy one isn't open). */
type Panels = Partial<Record<Exclude<DockPanel, 'side'>, ReactNode>>;

const PANEL_INFO: Record<DockPanel, { label: string; icon: typeof MusicIcon }> = {
  side: { label: 'Scene Settings', icon: PanelRightIcon },
  sheet: { label: 'The Sheet', icon: ScrollTextIcon },
  chat: { label: 'The Chat', icon: MessageSquareIcon },
  log: { label: 'The Log', icon: ScrollIcon },
  dice: { label: 'The Dice', icon: DicesIcon },
};

/**
 * The row under the header (play/window/dock.ts): the Scenes sidebar (the GM's: `scenes`, open or
 * folded to a rail), the board or what's in its place (`stage`, told whether the GM's side panel
 * has room beside the board), the panels, and the rail of those folded for want of room. The
 * row's columns are panes (data-panes: the suite's styles may set them apart).
 */
function Row({ gm, stage, side, scenes, board, panels }: { gm: boolean; stage: number; side: boolean; scenes?: (rail: boolean) => ReactNode; board: (side: boolean, least: number) => ReactNode; panels: Panels }) {
  const ref = useRef<HTMLDivElement>(null);
  const { width, gap } = useRowSize(ref);
  const recent = useDock((s) => s.recent);
  const open = { side, sheet: Boolean(panels.sheet), chat: Boolean(panels.chat), log: Boolean(panels.log), dice: Boolean(panels.dice) };
  const { scenes: left, shown, folded, stage: least } = arrange({ width, gap, gm, stage, open, recent });
  const key = folded.join(' ');
  useLayoutEffect(() => {
    if (useDock.getState().folded.join(' ') !== key) useDock.setState({ folded: key ? (key.split(' ') as DockPanel[]) : [] });
  }, [key]);
  return (
    <div ref={ref} data-panes="" className="flex min-h-0 flex-1">
      {left !== 'none' && scenes?.(left === 'rail')}
      {board(shown.has('side'), least)}
      {(['sheet', 'chat', 'log', 'dice'] as const).map((p) => shown.has(p) && <Fragment key={p}>{panels[p]}</Fragment>)}
      {folded.length > 0 && <FoldedRail folded={folded} />}
    </div>
  );
}

/** The panels open but folded for want of room, at the right edge: a click brings one back (folding another). */
function FoldedRail({ folded }: { folded: DockPanel[] }) {
  const touch = useDock((s) => s.touch);
  return (
    <nav aria-label="Folded panels" className="flex shrink-0 flex-col items-center gap-1.5 border-l bg-sidebar py-2" style={{ width: PANEL_RAIL }}>
      {folded.map((p) => {
        const { label, icon: Icon } = PANEL_INFO[p];
        return (
          <Hint key={p} label={`Show ${label} (no room for it beside the others)`} side="left">
            <Button variant="ghost" size="icon" aria-label={`Show ${label}`} data-folded={p} onClick={() => touch(p)}>
              <Icon />
            </Button>
          </Hint>
        );
      })}
    </nav>
  );
}

function GmTable({ world, access, panels }: { world: World; access: BoardAccess; panels: Panels }) {
  const { scene, liveId, scenes } = useOpenScene(world);
  const panel = usePlayUi((s) => s.panel);
  const setPanel = usePlayUi((s) => s.setPanel);
  const setSceneId = usePlayUi((s) => s.setSceneId);
  const page = usePlayUi((s) => s.page);
  const setPage = usePlayUi((s) => s.setPage);
  const handoutId = usePlayUi((s) => s.handoutId);
  const handout = useVault((s) => (handoutId ? s.vault.handouts[handoutId] : undefined));
  const handoutOpen = Boolean(handout && !handout.deletedAt && handout.sceneId === scene?.id);
  const [settings, setSettings] = useState(false);
  // A token picked: its panel comes forward (if it was folded for want of room).
  const picking = useBoardUi((s) => s.selected.length > 0);
  useEffect(() => {
    if (picking && usePlayUi.getState().panel) useDock.getState().touch('side');
  }, [picking]);
  const pageRow = (value: 'music' | 'library' | 'scratchpad', label: string, Icon: typeof MusicIcon) => (
    <button type="button" onClick={() => setPage(value)} aria-current={page === value ? 'page' : undefined} className={cn(SIDEBAR_ROW, page === value && SIDEBAR_ROW_ON)}>
      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
  const pageIcon = (value: 'music' | 'library' | 'scratchpad', label: string, Icon: typeof MusicIcon) => (
    <Hint key={value} label={label} side="right">
      <Button variant="ghost" size="icon" aria-label={label} aria-current={page === value ? 'page' : undefined} onClick={() => setPage(value)} className={cn(page === value && 'bg-sidebar-accent text-sidebar-accent-foreground')}>
        <Icon strokeWidth={1.75} />
      </Button>
    </Hint>
  );
  const live = scenes.find((s) => s.id === liveId);
  const shownOnly = Boolean(world.tabletop?.live?.shownOnly);
  const sideOpen = panel && !page && Boolean(scene) && !handoutOpen;
  return (
    <>
      <TableMusic scene={live} />
      <Header world={world} scene={scene} access={access}>
        {scene &&
          (scene.id === liveId && !shownOnly ? (
            <Hint label="Stop The Scene">
              <Button size="sm" variant="outline" aria-label="Stop The Scene" className={HEADER_BUTTON} onClick={() => stopScene(world)}>
                <SquareIcon /> <Label from={3}>Stop The Scene</Label>
              </Button>
            </Hint>
          ) : (
            <>
              {scene.id === liveId ? (
                <Hint label="Hide Scene: the players stop seeing it">
                  <Button size="sm" variant="outline" aria-label="Hide Scene" className={HEADER_BUTTON} onClick={() => stopScene(world)}>
                    <EyeOffIcon /> <Label from={3}>Hide Scene</Label>
                  </Button>
                </Hint>
              ) : (
                <Hint label="Show Scene: the players see it, before it starts (no music yet)">
                  <Button size="sm" variant="outline" aria-label="Show Scene" className={HEADER_BUTTON} onClick={() => showScene(world, scene)}>
                    <EyeIcon /> <Label from={3}>Show Scene</Label>
                  </Button>
                </Hint>
              )}
              <Hint label={`Start ${live && scene.id !== liveId ? 'This Scene' : 'The Scene'}`}>
                <Button size="sm" aria-label={`Start ${live && scene.id !== liveId ? 'This Scene' : 'The Scene'}`} className={HEADER_BUTTON} onClick={() => startScene(world, scene)}>
                  <PlayIcon /> <Label from={3}>Start {live && scene.id !== liveId ? 'This Scene' : 'The Scene'}</Label>
                </Button>
              </Hint>
            </>
          ))}
        {!page && (
          <Hint label={panel ? 'Hide Settings' : 'Show Settings'}>
            <Button variant="ghost" size="icon" aria-label="Scene Settings" aria-pressed={panel} onClick={() => (panel && bringBack('side')) || setPanel(!panel)} className={cn('shrink-0', panel && 'text-primary')}>
              <PanelRightIcon />
            </Button>
          </Hint>
        )}
      </Header>
      <Row
        gm
        stage={page === 'library' ? STAGE_MIN.library : page === 'music' ? STAGE_MIN.music : page || handoutOpen ? STAGE_MIN.page : STAGE_MIN.board}
        side={sideOpen}
        panels={panels}
        scenes={(rail) => (
          <ScenesSidebar
            world={world}
            sceneId={scene?.id}
            picked={!page}
            rail={rail}
            railFooter={
              <>
                {pageIcon('music', 'Music', MusicIcon)}
                {pageIcon('library', 'Library', BookOpenIcon)}
                {pageIcon('scratchpad', 'Scratchpad', NotebookPenIcon)}
                <Hint label="Table Settings" side="right">
                  <Button variant="ghost" size="icon" aria-label="Table Settings" onClick={() => setSettings(true)}>
                    <SlidersHorizontalIcon strokeWidth={1.75} />
                  </Button>
                </Hint>
              </>
            }
            footer={
              <>
                {pageRow('music', 'Music', MusicIcon)}
                {pageRow('library', 'Library', BookOpenIcon)}
                {pageRow('scratchpad', 'Scratchpad', NotebookPenIcon)}
                <TableSettingsRow world={world} />
              </>
            }
          />
        )}
        board={(side, least) =>
          page === 'library' ? (
            <PlayLibrary world={world} access={access} />
          ) : page === 'music' ? (
            <PlayMusic world={world} />
          ) : page === 'scratchpad' ? (
            <PlayScratchpad world={world} />
          ) : (
            // The table: a map-and-board surface (the style's effects lie under the board). It keeps some width with
            // every panel open (the panels narrow, then fold onto a rail: Row).
            <div data-surface="map" className="flex min-w-0 flex-1 bg-background" style={{ minWidth: least + (side ? DOCK_WIDTH.side.width : 0) }}>
              {scene ? <SceneStage key={scene.id} world={world} scene={scene} access={access} panel={side} session onDeleted={() => setSceneId(null)} /> : <NoScenes />}
            </div>
          )
        }
      />
      {settings && <TableSettingsDialog world={world} onClose={() => setSettings(false)} />}
    </>
  );
}

function PlayerTable({ world, access, panels }: { world: World; access: BoardAccess; panels: Panels }) {
  const liveId = world.tabletop?.live?.sceneId ?? null;
  const scene = useRecord('playScenes', liveId);
  const pcs = useLive('pcs');
  const mine = pcs.filter((pc) => pc.ownerAccountId === access.accountId).map((pc) => pc.name || 'Unnamed Character');
  const setSelected = useBoardUi((s) => s.setSelected);
  const handoutId = usePlayUi((s) => s.handoutId);
  const setHandoutId = usePlayUi((s) => s.setHandoutId);
  const allHandouts = useVault((s) => s.vault.handouts);
  const handouts = useMemo(
    () =>
      Object.values(allHandouts)
        .filter((h) => !h.deletedAt && !h.hidden && h.sceneId === scene?.id)
        .sort((a, b) => a.order - b.order),
    [allHandouts, scene?.id],
  );
  useEffect(() => setSelected([]), [scene?.id, setSelected]);
  const open = handouts.find((h) => h.id === handoutId);
  const playing = mine.length ? `Playing ${mine.join(', ')}` : 'At the table';
  return (
    <>
      <TableMusic scene={scene} />
      <Header world={world} scene={scene} access={access}>
        <span title={playing} className="max-w-56 min-w-0 shrink truncate font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
          {playing}
        </span>
      </Header>
      {scene && handouts.length > 0 && (
        <nav aria-label="Handouts" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-1.5">
          <button type="button" aria-current={!open ? 'true' : undefined} onClick={() => setHandoutId(null)} className={cn(HANDOUT_TAB, !open && HANDOUT_TAB_ON)}>
            The Scene
          </button>
          {handouts.map((h) => {
            const Icon = h.image ? ImageIcon : StickyNoteIcon;
            return (
              <button key={h.id} type="button" aria-current={open?.id === h.id ? 'true' : undefined} onClick={() => setHandoutId(h.id)} className={cn(HANDOUT_TAB, open?.id === h.id && HANDOUT_TAB_ON)}>
                <Icon className="size-3.5" /> {h.name || 'Handout'}
              </button>
            );
          })}
        </nav>
      )}
      <Row
        gm={false}
        stage={open ? STAGE_MIN.page : STAGE_MIN.board}
        side={false}
        panels={panels}
        board={(_, least) => (
          // The table: a map-and-board surface (the style's effects lie under the board).
          <div data-surface="map" className="flex min-w-0 flex-1 bg-background" style={{ minWidth: least }}>
            {scene ? (
              <SceneStage key={scene.id} world={world} scene={scene} access={access} panel={false} session onDeleted={() => {}} />
            ) : (
              <main className="flex min-w-0 flex-1 items-center justify-center">
                <Empty title="Waiting For The GM">The GM hasn’t shown a scene yet. When they do, it shows here.</Empty>
              </main>
            )}
          </div>
        )}
      />
    </>
  );
}

const HANDOUT_TAB = 'flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12.5px] text-muted-foreground hover:text-foreground';
const HANDOUT_TAB_ON = 'border-foreground bg-foreground text-background-solid hover:text-background-solid';
