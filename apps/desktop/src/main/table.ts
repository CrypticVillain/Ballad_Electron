/**
 * table.ts — Play's table, as a server would run it, on this computer, and
 * Play's window.
 *
 * A campaign lives in its owner's vault (the owner is its GM); the accounts
 * it lists as members are its players. Play opens in a window of its own, a
 * client of this "server": it loads the campaign from here and sends its
 * changes back here, record by record. Online, the server's part moves off
 * this computer; the windows stay as they are (docs/shared-table.md).
 *
 * The seam (phase 0): this file is the Electron side (the IPC's entry points,
 * Play's window, asking the main window to save first). What the table does
 * is in table/:
 *
 *   table/side.ts        the open account's side: intents out, views routed back (to the main window, Play's window, another vault)
 *   table/referee.ts     the GM's side: the rules (what a player may change and see, mirroring sheets, invites), pure
 *   table/transport.ts   TableTransport: the only way to another account's records (read, owed, deliver)
 *   table/local.ts       LocalTransport: the other accounts' vault files on this computer (today's)
 *   table/fake.ts        FakeTransport: two computers in memory, for the contract tests (table/table.test.ts)
 *   shared/table/protocol.ts   the messages: a player's intents, the GM's views, versioned JSON
 *
 *   campaigns()          what the open account can play: its own campaigns, and the ones it's a member of
 *   openPlayWindow()     the one Play window (a second one closes the first)
 *   load()               a campaign's records, from its owner's vault (the main window saves first if it's ours)
 *   send()               a Play window's changes: to the main window if the owner is the open account
 *                        (it saves them), else (judged by the referee) into the owner's vault, through the transport
 *   relay()              the main window's changes, on to a Play window showing one of its campaigns
 *   invites() / answer() the campaigns the open account is invited to (by its email), and joining or declining
 *   inviteCounts()       how many invites wait for each account on this computer (the badges)
 *   leaveCampaign()      the open account leaves a campaign it's a player in (its characters with it)
 *   syncSheets()         the open account's sheets that are played in another's campaign, mirrored there
 *   seed()               records put straight into another account's vault (the demo game's players)
 *   playing() / act()    which campaign Play's window shows; a Tabletop sheet's roll (Play Mode), on to it
 *   leave()              a player's character out of another's campaign: the GM's party copy goes
 *
 * A campaign online (phases 2 and 3, table/online.ts): the GM's computer
 * publishes what this side's changes do to it (setOnline's `changed`), and
 * takes players' intents (judged by the referee there, applied here as the
 * GM's own: into the main window, and on to Play's window, showMine); a
 * player's reaches it through the cloud's transport (table/cloud/transport.ts):
 * what their window changes goes to the GM's computer as an intent, shown at
 * once, corrected by the GM's computer's verdict if it isn't taken as sent.
 *
 * A player's character is theirs: it lives in their vault (one of theirs,
 * `mine`), and the campaign's GM keeps a copy in the party, the same record
 * by the same id. A change to either is mirrored to the other (the newer
 * wins), so the GM's sheet is the player's and the other way around: what a
 * server's one record would be. Only while the player is in the campaign;
 * the GM taking a sheet out of the party never deletes the player's character.
 * A character plays in one campaign at a time, and it's the player who says
 * which: the GM's copy never moves the player's character to another
 * campaign, or back into one it left.
 *
 * Who may change what (the GM everything, a player only their tokens) is the
 * Play window's to keep for now; online, it's checked by the referee. Some of
 * it is already: a player's window gets none of the GM's random tables,
 * others' macros or hidden rolls, and can't change them, or a scene's music
 * and sound (tableAccess.ts); and on a scene it changes only the turn order
 * and the doors they may open or close (shared/walls), and is told what it
 * couldn't.
 */
import { BrowserWindow, ipcMain, shell, type IpcMainEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { TableAct, TableCampaign, TableChange, TableInvite, TablePlaying } from '../shared/ipc';
import { IPC } from '../shared/ipc';
import type { SyncChange, SyncMark, SyncTaken } from '../shared/sync/take';
import { STANDBY_NOTE } from '../shared/table/online';
import { activeAccountId } from './accounts';
import { iconImage } from './appIcon';
import { attachTextMenu } from './contextMenu';
import { windowBackground } from './look';
import { CloudTransport, type Joined } from './table/cloud/transport';
import { LocalTransport } from './table/local';
import { TableSide } from './table/side';
import { vaultWritten } from './vault';
import { NO_FOCUS, onDisplay, reveal } from './window';

let playWindow: BrowserWindow | null = null;
let playOwner: string | null = null;
let playWorld: string | null = null;

/** The main window (every window but Play's). */
const mainWindow = () => BrowserWindow.getAllWindows().find((w) => w !== playWindow && !w.isDestroyed()) ?? null;

/** What table/online.ts tells the table of campaigns online (nothing, until it starts). */
type Online = {
  /** The campaigns online this account has joined (a player). */
  joined(): Joined[];
  /** The open account's own campaign changed (its GM's computer publishes it). */
  changed(changes: TableChange[]): void;
  /** Play's window opened or closed (who's watching the table changed). */
  playingChanged(): void;
  /** The open account's own records may have changed (phase 5: its characters sync between its computers). */
  ownChanged(): void;
  /** Whether the open account's campaign online is run by another of its computers now (phase 6): read-only here. */
  standby(worldId: string): boolean;
};
let online: Online = { joined: () => [], changed: () => {}, playingChanged: () => {}, ownChanged: () => {}, standby: () => false };
export const setOnline = (o: Online) => void (online = o);

const transport = new CloudTransport(new LocalTransport(), () => online.joined());
/** Whether a campaign is one online that the open account plays in (its GM isn't on this computer). */
export const isOnline = (ownerId: string) => transport.online(ownerId);

/** The open account's side of the table, reaching the other accounts on this computer, and campaigns online it plays in. */
const side = new TableSide(transport, {
  me: activeAccountId,
  mine: (changes) => {
    mainWindow()?.webContents.send(IPC.tableChanges, changes);
    online.changed(changes);
    online.ownChanged();
  },
  show: (changes) => {
    if (playWindow && !playWindow.isDestroyed()) playWindow.webContents.send(IPC.tableChanges, changes);
  },
  playing: () => (playOwner && playWorld ? { ownerId: playOwner, worldId: playWorld } : null),
  closePlay: () => closePlayWindow(),
});

/** The campaigns the open account can play: its own (it's their GM), then the ones it's a member of. */
export const campaigns = (): TableCampaign[] => side.campaigns().map((c) => (isOnline(c.ownerId) ? { ...c, online: true } : c));

/** Changes into the open account's own vault (its main window saves them): a player let in at a campaign online. */
export const intoMine = (changes: TableChange[]) => mainWindow()?.webContents.send(IPC.tableChanges, changes);

/**
 * The open account's own records, from another of its computers (phase 5, table/cloud/own.ts): into its vault (its
 * main window saves them), and a character of theirs in a campaign mirrored to its GM (online: sent to the GM's
 * computer as an intent, judged there), as a change made here would be.
 */
export function fromAccount(changes: TableChange[]) {
  if (!changes.length) return;
  intoMine(changes);
  side.mirror(activeAccountId(), changes.filter((c) => c.collection === 'pcs'));
}

/** A character of the open account's brought to a campaign online it's joined (as it joins): 'wait', it isn't let in yet. */
export const bringOnline = (pcId: string, ownerId: string, worldId: string) => side.bring(pcId, ownerId, worldId);

/** A campaign online changed (what its GM's computer published): on to Play's window, if it shows it; the player's own character, mirrored into their vault (the newer wins). */
export function showOnline(gm: string, worldId: string, changes: TableChange[]) {
  if (playOwner === gm && playWorld === worldId && playWindow && !playWindow.isDestroyed()) playWindow.webContents.send(IPC.tableChanges, changes);
  side.mirror(gm, changes);
}

/** A campaign online changed, for a Co-GM (their window shows the GM's view, from their own copy of the table's records): only the player's own character, mirrored into their vault. */
export const mirrorOnline = (gm: string, changes: TableChange[]) => side.mirror(gm, changes);

/** A player's changes the GM's computer took (the open account's own campaign online): on to Play's window, if it shows it. */
export function showMine(worldId: string, changes: TableChange[]) {
  if (playOwner === activeAccountId() && playWorld === worldId && playWindow && !playWindow.isDestroyed()) playWindow.webContents.send(IPC.tableChanges, changes);
}

/** Something for Play's window to say about a campaign online it shows (a move too old to send). */
export function noteOnline(gm: string, worldId: string, text: string) {
  if (playOwner === gm && playWorld === worldId && playWindow && !playWindow.isDestroyed()) playWindow.webContents.send(IPC.tableOnlineNote, text);
}

/** Something for the main window to say about the open account online (its Monospace account has no room left). */
export const noteMain = (text: string) => mainWindow()?.webContents.send(IPC.tableOnlineNote, text);

/** What the main window hasn't written, on disk (the GM's computer reads the campaign from there to publish it). */
export async function flushed(): Promise<void> {
  await flushMain();
  await vaultWritten();
}

/** How long the main window has to take what a sync settled, and have it on the disk. */
const TAKE_MOST = 30_000;
/** Hands the main window what a project's sync settled (main/sync): what it took, once that's on the disk. */
export function takeSync(changes: SyncChange[], mark?: SyncMark): Promise<SyncTaken> {
  const win = mainWindow();
  return new Promise((resolve, reject) => {
    if (!win) return reject(new Error('The window isn’t open.'));
    const id = randomUUID();
    const end = (work: () => void) => {
      clearTimeout(timeout);
      ipcMain.removeListener(IPC.vaultTookSync, answered);
      work();
    };
    const answered = (event: IpcMainEvent, which: unknown, taken: unknown) => {
      if (which !== id || event.sender !== win.webContents) return;
      const keys = (taken as Partial<SyncTaken> | null)?.taken;
      end(() => (Array.isArray(keys) ? resolve({ taken: keys.map(String) }) : reject(new Error('The window couldn’t take it.'))));
    };
    const timeout = setTimeout(() => end(() => reject(new Error('The window didn’t answer.'))), TAKE_MOST);
    ipcMain.on(IPC.vaultTookSync, answered);
    win.webContents.send(IPC.vaultTakeSync, id, changes, mark);
  });
}

/** Asks the main window to write what it hasn't yet (so a campaign read from its file is up to date). */
function flushMain(): Promise<void> {
  const win = mainWindow();
  if (!win) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      ipcMain.removeListener(IPC.vaultFlushed, done);
      resolve();
    }, 1500);
    ipcMain.once(IPC.vaultFlushed, done);
    win.webContents.send(IPC.vaultFlushNow);
  });
}

export async function load(ownerId: string, worldId: string): Promise<string | null> {
  if (ownerId === activeAccountId()) {
    // What the main window hasn't saved yet, and what it's saving now (a campaign just made, say), on disk first.
    await flushMain();
    await vaultWritten();
  }
  return side.load(ownerId, worldId);
}

/**
 * A Play window's changes (a player's judged first: tableAccess.ts, and on a scene only the turn order and doors).
 * Online, the GM's computer judges them (the side sends them there as an intent; its verdict corrects the window).
 */
export function send(ownerId: string, changes: TableChange[]) {
  // (The GM's own campaign online, run by another of their computers now: nothing changes here; Play's window is shown it as it is.)
  if (ownerId === activeAccountId() && playWorld && online.standby(playWorld)) {
    const v = transport.read(ownerId) as Record<string, Record<string, unknown> | undefined> | null;
    if (playWindow && !playWindow.isDestroyed()) playWindow.webContents.send(IPC.tableChanges, changes.map((c) => ({ ...c, record: v?.[c.collection]?.[c.id] ?? null })));
    noteOnline(ownerId, playWorld, STANDBY_NOTE);
    return;
  }
  side.send(ownerId, changes);
}

/** The main window's changes, on to Play's window, and sheets mirrored (and, a campaign online, published). */
export const relay = (changes: TableChange[]) => {
  side.relay(changes);
  online.changed(changes);
  online.ownChanged();
};

/** Sheets played in another account's campaign (the open account's own, or others' in its campaigns): mirrored now (on opening the app). */
export async function syncSheets(changes: TableChange[]) {
  await flushMain();
  await vaultWritten();
  side.mirror(activeAccountId(), changes);
}

/** Records put into another account's vault on this computer (made for it: the demo game's players' characters). */
export const seed = (accountId: string, changes: TableChange[]) => side.seed(accountId, changes);

/**
 * A character of the open account's leaves a campaign another account runs
 * (the player took them out, or put them in another: one at a time). The
 * GM's party copy goes to their Trash; the player's character is untouched.
 */
export const leave = (pcId: string, worldId: string) => side.leave(pcId, worldId);

// -- Play Mode: a Tabletop sheet playing at the table ---------------------

/** The campaign Play's window shows, or null. */
export const playing = (): TablePlaying => (playWindow && !playWindow.isDestroyed() && playOwner && playWorld ? { ownerId: playOwner, worldId: playWorld } : null);

const tellPlaying = () => {
  mainWindow()?.webContents.send(IPC.tablePlayingChanged, playing());
  online.playingChanged();
};

/** A Tabletop sheet's roll or card (Play Mode), on to Play's window when it shows that campaign; false if it doesn't. */
export function act(a: TableAct): boolean {
  if (!playWindow || playWindow.isDestroyed() || playWorld !== a.worldId) return false;
  playWindow.webContents.send(IPC.tableActed, a);
  return true;
}

// -- Invitations --------------------------------------------------------

/** The campaigns the open account is invited to (online: by email), not yet answered. */
export const invites = (): TableInvite[] => side.invites();

/** How many campaigns invite each account on this computer (by its email), not yet answered: by account id. */
export async function inviteCounts(): Promise<Record<string, number>> {
  // The open account's invites, sent a moment ago, on disk first.
  await flushMain();
  await vaultWritten();
  return side.inviteCounts();
}

/** Joins a campaign the open account is invited to (a player in it now), or declines (the GM sees it declined): the invite's answered either way. */
export async function answer(ownerId: string, worldId: string, accept: boolean): Promise<boolean> {
  return side.answer(ownerId, worldId, accept);
}

/**
 * The open account leaves a campaign another account runs: out of its
 * players, and its characters there out of the GM's party (to the GM's
 * Trash; the player's own sheets stay theirs, the window puts them in no
 * campaign). Play's window on that campaign closes. The characters that left.
 */
export function leaveCampaign(ownerId: string, worldId: string): string[] {
  // (Online: the GM's computer is told, then this one leaves the table.)
  return side.leaveCampaign(ownerId, worldId);
}

/** Closes the Play window, if there is one (switching accounts does: it's played as the account that opened it). */
export function closePlayWindow() {
  const had = Boolean(playWindow);
  if (playWindow && !playWindow.isDestroyed()) playWindow.destroy();
  playWindow = null;
  playOwner = null;
  playWorld = null;
  if (had) tellPlaying();
}

/** Opens Play for a campaign in its own window; one already open closes first. */
export function openPlayWindow(ownerId: string, worldId: string) {
  closePlayWindow();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    ...onDisplay(1440, 900),
    minWidth: 900,
    minHeight: 560,
    // Shown below, once it's set up: focused, or (a test's run: focus.ts) without taking the focus.
    show: false,
    focusable: !NO_FOCUS,
    title: 'Ballad · Play',
    icon: iconImage(),
    autoHideMenuBar: true,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // The chat, notes and handouts: misspellings underlined, with suggestions on right-click (contextMenu.ts).
      spellcheck: true,
      // The table's music starts when the GM starts a scene, without a click in this window.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  playWindow = win;
  playOwner = ownerId;
  playWorld = worldId;
  win.on('closed', () => {
    if (playWindow === win) {
      playWindow = null;
      playOwner = null;
      playWorld = null;
      tellPlaying();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  attachTextMenu(win, NO_FOCUS);
  // Play stays Play: nothing navigates it to the rest of the app.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  const hash = `/play-window?owner=${encodeURIComponent(ownerId)}&world=${encodeURIComponent(worldId)}${isOnline(ownerId) ? '&online=1' : ''}`;
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash });
  reveal(win);
  tellPlaying();
}
