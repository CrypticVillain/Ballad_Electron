/**
 * ipc.ts — the contract between the main process and the React app.
 *
 * The renderer runs sandboxed with no Node access. Everything it may ask the
 * OS for goes through `window.api` (preload/index.ts), whose shape is
 * `BalladApi`; main/ipc.ts answers each channel in `IPC`. To add something:
 * add the channel here, a handler in main/ipc.ts and a wrapper in preload.
 */

export const IPC = {
  getConfig: 'app:get-config',
  setLook: 'app:set-look',
  applyToAll: 'app:apply-to-all',
  suiteLook: 'app:suite-look',
  setAppIcon: 'app:set-app-icon',
  appUpdate: 'app:update',
  appUpdateChanged: 'app:update-changed',
  appUpdateCheck: 'app:update-check',
  appUpdateDownload: 'app:update-download',
  appUpdateRestart: 'app:update-restart',
  appUpdateAuto: 'app:update-auto',
  vaultLoad: 'vault:load',
  vaultSave: 'vault:save',
  vaultSaveSync: 'vault:save-sync',
  vaultReveal: 'vault:reveal',
  vaultSafetyCopy: 'vault:safety-copy',
  accountsWorlds: 'accounts:worlds',
  accountsAdd: 'accounts:add',
  accountsUpdate: 'accounts:update',
  accountsReorder: 'accounts:reorder',
  accountsSignIn: 'accounts:sign-in',
  accountsSignOut: 'accounts:sign-out',
  accountsSwitch: 'accounts:switch',
  saveText: 'files:save-text',
  saveBinary: 'files:save-binary',
  savePdf: 'files:save-pdf',
  importMap: 'files:import-map',
  importMusic: 'files:import-music',
  importLibraryMusic: 'files:import-library-music',
  tableCampaigns: 'table:campaigns',
  tableOpen: 'table:open',
  tableLoad: 'table:load',
  tableSend: 'table:send',
  tableRelay: 'table:relay',
  tableChanges: 'table:changes',
  tableInvites: 'table:invites',
  tableAnswer: 'table:answer',
  tableSyncSheets: 'table:sync-sheets',
  tableSeed: 'table:seed',
  tablePlaying: 'table:playing',
  tablePlayingChanged: 'table:playing-changed',
  tableAct: 'table:act',
  tableActed: 'table:acted',
  tableLeave: 'table:leave',
  tableLeaveCampaign: 'table:leave-campaign',
  tableInviteCounts: 'table:invite-counts',
  tableOnline: 'table:online',
  tableOnlineChanged: 'table:online-changed',
  tableOnlineNote: 'table:online-note',
  vaultFlushNow: 'vault:flush-now',
  vaultFlushed: 'vault:flushed',
  vaultTakeSync: 'vault:take-sync',
  vaultTookSync: 'vault:took-sync',
  importLibraryMap: 'files:import-library-map',
  savePicture: 'files:save-picture',
  openManuscript: 'files:open-manuscript',
  openBackup: 'files:open-backup',
  cloudStatus: 'cloud:status',
  cloudChanged: 'cloud:changed',
  cloudGoogle: 'cloud:google',
  cloudSendCode: 'cloud:send-code',
  cloudWaitForLink: 'cloud:wait-for-link',
  cloudVerifyCode: 'cloud:verify-code',
  cloudCancelSignIn: 'cloud:cancel-sign-in',
  cloudSignOut: 'cloud:sign-out',
  cloudCheck: 'cloud:check',
  cloudBeginKey: 'cloud:begin-key',
  cloudFinishKey: 'cloud:finish-key',
  cloudCancelKey: 'cloud:cancel-key',
  cloudUnlock: 'cloud:unlock',
  cloudDeletionCode: 'cloud:deletion-code',
  cloudDeletionLink: 'cloud:deletion-link',
  cloudDeleteAccount: 'cloud:delete-account',
  cloudEndDeletion: 'cloud:end-deletion',
  cloudCancelDeletion: 'cloud:cancel-deletion',
} as const;

import type { Amount, StorageHere } from './cloud/storage';
import type { CloudAnswer, CloudStatus } from './cloud/status';
import type { SyncDetail, SyncHere } from './sync/status';
import type { SyncChange, SyncMark, SyncTaken } from './sync/take';
import type { JoinedCampaign, JoinOffer, OnlineCampaign, OnlineHere, OwnSyncHere } from './table/online';
import type { Appearance, SuiteAppearance } from './themes/appearance';
import type { StyleId } from './themes/styles';
import type { AppUpdateStatus } from './updates';

export type ThemeSource = 'system' | 'light' | 'dark';

/** The app icon: dark (the default), light, or following the system (on Windows, the taskbar's mode). */
export type AppIconChoice = 'dark' | 'light' | 'system';

export type AppConfig = {
  platform: string;
  version: string;
  /** Your account name on this computer: the first account's name until you set one. */
  userName: string;
  /** The open account's folder, where its vault lives. Shown in Settings → Data. */
  vaultDir: string;
  /** The accounts and which one is open (main/accounts.ts). */
  registry: Registry;
  /** A new account's first run gets the sample world (the first account's always did). */
  starter: boolean;
  /** On in development, off in installed builds (or BALLAD_DEV_TOOLS=1). */
  devTools: boolean;
  /** Project sync's test-only switch (BALLAD_TEST_SYNC=1): nothing in the app syncs a project yet (docs/writing-sync.md, phase 0). */
  testSync: boolean;
  /** The app icon picked in the installer or Settings (main/appIcon.ts). */
  appIcon: AppIconChoice;
  /** The theme picked in the installer, and when (installed copies; main/installChoices.ts). The renderer takes it if it's newer than yours. */
  installTheme: { theme: ThemeSource; style?: StyleId; at: number } | null;
  /** The suite's look (%APPDATA%\Monospace\appearance.json), if one was saved: the renderer takes it if it's newer than yours. */
  suiteAppearance: SuiteAppearance | null;
};

/**
 * What the preload exposes (as window.balladBridge): BalladApi, with the
 * config as a call. renderer/src/main.tsx awaits it and sets window.api.
 *
 * Not a synchronous call (ipcRenderer.sendSync): a page blocked in one as it
 * loads stalls for about 30 seconds whenever DevTools (Playwright, in the
 * end-to-end tests) attaches to it then, as it does to every new window and
 * every reload.
 */
export type BalladBridge = Omit<BalladApi, 'config'> & { config(): Promise<AppConfig> };

export type BalladApi = {
  /** Fetched once at startup, before any of the app's modules load (renderer/src/main.tsx), so it's there whenever they read it. */
  config: AppConfig;
  app: {
    /** The look the window shows now: native parts (title bar, menus, scrollbars) follow its mode, and the next window opens in it. */
    setLook(look: Appearance): void;
    /** "Apply to all Monospace apps": saves this look as the suite's, which every app takes. */
    applyToAll(look: Appearance): Promise<SuiteAppearance>;
    /** The suite's look, whenever it's saved (by any app, or the setup). Returns how to stop listening. */
    onSuiteLook(listener: (look: SuiteAppearance) => void): () => void;
    /** Switches the window, taskbar and shortcut icons, and remembers the choice. */
    setAppIcon(choice: AppIconChoice): void;
    /** How updating Ballad stands (shared/updates.ts), now and whenever it changes. Returns how to stop listening. */
    update(): Promise<AppUpdateStatus>;
    onUpdate(listener: (update: AppUpdateStatus) => void): () => void;
    checkForUpdate(): Promise<void>;
    /** Fetches the newer version that's out (Download Updates Automatically is off). */
    downloadUpdate(): Promise<void>;
    /** Puts in the update that's fetched and checked, and starts Ballad again. */
    restartToUpdate(): void;
    setAutoUpdate(on: boolean): Promise<void>;
  };
  vault: {
    /** The saved vault as JSON text, or null on first run. */
    load(): Promise<string | null>;
    /** Writes the vault (atomically, keeping the previous copy as a backup). */
    save(json: string): Promise<void>;
    /** The same, blocking — only for the last save as the window closes. */
    saveSync(json: string): void;
    /** Opens the vault folder in Explorer / Finder. */
    reveal(): void;
    /** Writes this (the vault as it is) beside the vault file, dated, before a backup replaces it: the copy's path. */
    safetyCopy(json: string): Promise<string>;
  };
  accounts: {
    /** Every signed-in account's worlds, as last saved (the world menu). */
    worlds(): Promise<AccountWorlds[]>;
    /** Signs in another account (kept on this computer for now) with a vault of its own, or signs a signed-out one with that email back in. */
    add(input: AccountInput, starter: boolean): Promise<{ registry: Registry; id: string }>;
    update(id: string, input: AccountInput): Promise<Registry>;
    /** Puts the accounts in this order (dragged in the account menu). */
    reorder(ids: string[]): Promise<Registry>;
    /** Signs a signed-out account back in. */
    signIn(id: string): Promise<Registry>;
    /** Signs an account out: its vault stays on this computer, hidden. Never the last one signed in. reload: it was the open account, so another one is open now. */
    signOut(id: string): Promise<{ registry: Registry; reload: boolean }>;
    /** Opens the account. The renderer reloads to load its vault. */
    switch(id: string): Promise<void>;
  };
  files: {
    /** Asks where to save (a Save dialog) and writes `text` there. The saved path, or null if cancelled. */
    saveText(input: SaveTextInput): Promise<string | null>;
    /** Asks where to save and writes the bytes there (a Word document, an EPUB). The saved path, or null if cancelled. */
    saveBinary(input: SaveBinaryInput): Promise<string | null>;
    /** Asks where to save and prints the HTML there as a PDF (no scripts run). The saved path, or null if cancelled. */
    savePdf(input: SavePdfInput): Promise<string | null>;
    /** Asks for a map image (an Open dialog) and copies it beside the vault: its file (load it as ballad-media://maps/<file>) and a name, or null if cancelled. */
    importMap(): Promise<{ file: string; name: string } | null>;
    /** Asks for music (several files at once) and copies it beside the vault (its music folder). */
    importMusic(): Promise<{ file: string; name: string }[]>;
    /** One of the Library's bundled tracks (free music), copied beside the vault: its file name, or null. */
    importLibraryMusic(name: string): Promise<{ file: string } | null>;
    /** Saves a picture (the bytes of a png, jpg or webp) beside the vault: its file (ballad-media://maps/<file>), or null. */
    savePicture(data: Uint8Array, ext: string): Promise<{ file: string } | null>;
    /** Copies a Library map beside the vault: one bundled with the app, or one downloaded from Dyson Logos's catalog. Its file, or null. */
    importLibraryMap(input: { bundled?: string; url?: string }): Promise<{ file: string } | null>;
    /** Writing → Import A Book: asks for a manuscript (Markdown, text, Word, Scrivener) and reads it; null if cancelled. */
    openManuscript(): Promise<OpenedManuscript | null>;
    /** Settings → Data → Import A Backup: asks for a backup (an Open dialog) and reads it as text; null if cancelled. */
    openBackup(): Promise<{ name: string; text: string } | null>;
  };
  /**
   * The Monospace account (main/cloud/): signing in, linked to one local account, and its key. Never a token, a
   * session or a key: only what shared/cloud/status.ts says. Without a cloud in this copy, status() says it isn't
   * available and nothing else does anything.
   */
  cloud: {
    status(): Promise<CloudStatus>;
    /** Whenever who's signed in, the link, the key or a deletion changes. Returns how to stop listening. */
    onStatus(listener: (status: CloudStatus) => void): () => void;
    /** Signs in with Google in the browser, linking local account `localId`; resolves when it comes back. */
    signInWithGoogle(localId: string): Promise<CloudAnswer>;
    /** Emails a sign-in code and link, for linking `localId`; then waitForLink() or verifyCode(). */
    sendCode(email: string, localId: string): Promise<CloudAnswer>;
    waitForLink(): Promise<CloudAnswer>;
    verifyCode(email: string, code: string): Promise<CloudAnswer>;
    cancelSignIn(): Promise<void>;
    /** Signs out of the Monospace account here, which unlinks the local account (nothing on this computer goes). */
    signOut(): Promise<void>;
    /** Asks the account again how its key stands (offline before). */
    check(): Promise<CloudAnswer>;
    /** A recovery key: the first computer's (with the account's key), or a new one. Shown once: its letters, in groups. */
    beginKey(): Promise<CloudAnswer<string>>;
    /** The recovery key's last four characters, typed back: it's kept. */
    finishKey(lastFour: string): Promise<CloudAnswer>;
    cancelKey(): Promise<void>;
    /** Another computer: the account's key, opened with the recovery key. */
    unlock(recoveryKey: string): Promise<CloudAnswer>;
    /** Delete Monospace Account: emails a sign-in code (answers the address). */
    deletionCode(): Promise<CloudAnswer<string>>;
    /** True when the email's link was clicked (no code to type). */
    deletionLink(): Promise<boolean>;
    /** Asks for the deletion with the code (or the link): answers when it'll be deleted (ms). */
    deleteAccount(code: string): Promise<CloudAnswer<number>>;
    endDeletion(): Promise<void>;
    cancelDeletion(): Promise<CloudAnswer>;
  };
  /**
   * The Monospace account's cloud storage (main/table/online.ts, docs/cloudflare-files.md): what every app takes of it,
   * and the trash. For the open account, when it's the linked one. Each change answers with how things stand after it.
   */
  storage: {
    get(): Promise<OnlineAnswer<StorageHere>>;
    /** What a shorter keep time would delete at once. */
    keepPreview(days: number | null, app: string | null): Promise<OnlineAnswer<Amount>>;
    /** How long deleted files are kept, for every app (`app` null), or one (`days` null: as every app). */
    setKeep(days: number | null, app: string | null): Promise<OnlineAnswer<StorageHere>>;
    /** Deletes the trash for good: every app's, one's, or some files of it. */
    emptyTrash(app: string | null, ids?: string[]): Promise<OnlineAnswer<StorageHere>>;
    /** Puts files back: Ballad's now, another app's when it's next open. */
    restore(ids: string[]): Promise<OnlineAnswer<StorageHere>>;
    cancelRestore(ids: string[]): Promise<OnlineAnswer<StorageHere>>;
    /** Saves one of Ballad's files in the trash somewhere on this computer (false: canceled). */
    saveCopy(id: string): Promise<OnlineAnswer<boolean>>;
  };
  /**
   * Your projects, the same on each of your computers (main/sync, docs/writing-sync.md phase 1). For the open account,
   * when it's the linked one. Each change answers with how things stand after it.
   */
  sync: {
    get(): Promise<SyncHere>;
    /** What one takes in the cloud, and what Undo Last Sync would put back. */
    detail(project: string): Promise<OnlineAnswer<SyncDetail>>;
    /** Syncs a project on this computer, or stops (it stays here, in the cloud and on your other computers). */
    set(project: string, on: boolean): Promise<OnlineAnswer<SyncHere>>;
    /** Every project, new ones too. */
    setAll(all: boolean): Promise<OnlineAnswer<SyncHere>>;
    /** Whether its pictures and audio go too, on this computer. */
    setMedia(project: string, media: boolean): Promise<OnlineAnswer<SyncHere>>;
    /** Takes it out of the cloud: every computer keeps its copy. */
    remove(project: string): Promise<OnlineAnswer<SyncHere>>;
    /** Puts back what the last sync replaced or deleted here: how many records, and how many were left (you've changed them since). Null: nothing to undo. */
    undo(project: string): Promise<OnlineAnswer<{ back: number; since: number } | null>>;
    /** Syncs now. */
    now(): Promise<OnlineAnswer<SyncHere>>;
    /** The window that owns the vault is handed what a sync settled, and says what it took. */
    onTake(take: (changes: SyncChange[], mark?: SyncMark) => Promise<SyncTaken>): void;
  };
  /** Play's table (main/table.ts: a server's part, on this computer). */
  table: {
    campaigns(): Promise<TableCampaign[]>;
    /** Opens Play for a campaign in its own window (one at a time). */
    open(ownerId: string, worldId: string): Promise<void>;
    /** A campaign's records (JSON), from its owner's vault; null if it's gone. */
    load(ownerId: string, worldId: string): Promise<string | null>;
    /** A Play window's changes, to the campaign's owner. */
    send(ownerId: string, changes: TableChange[]): void;
    /** The main window's changes, on to a Play window showing one of its campaigns. */
    relay(changes: TableChange[]): void;
    /** Changes from the other window. Returns how to stop listening. */
    onChanges(listener: (changes: TableChange[]) => void): () => void;
    /** The main window: write what's pending now (Play is about to read the file), then say so. */
    onFlush(flush: () => Promise<void>): void;
    /** The campaigns the open account is invited to. */
    invites(): Promise<TableInvite[]>;
    /** Joins (accept) or declines a campaign it's invited to. */
    answer(ownerId: string, worldId: string, accept: boolean): Promise<boolean>;
    /** Sheets played in another account's campaign (or another's in this one's), mirrored to the other vault. */
    syncSheets(changes: TableChange[]): Promise<void>;
    /** Records put into another account's vault on this computer (the demo game's players). */
    seed(accountId: string, changes: TableChange[]): Promise<void>;
    /** The campaign Play's window shows now (null: it isn't open). */
    playing(): Promise<TablePlaying>;
    /** The main window: Play's window opened (on a campaign) or closed. Returns how to stop listening. */
    onPlaying(listener: (playing: TablePlaying) => void): () => void;
    /** A sheet in Tabletop, in Play Mode: what it rolled or sent, on to Play's window (false: Play isn't open on that campaign). */
    act(act: TableAct): Promise<boolean>;
    /** Play's window: what a sheet in Tabletop sent, to put on the table. Returns how to stop listening. */
    onAct(listener: (act: TableAct) => void): () => void;
    /** A character of the open account's leaves another's campaign: the GM's party copy goes. */
    leave(pcId: string, worldId: string): Promise<void>;
    /** The open account leaves a campaign it's a player in; the ids of its characters that left with it. */
    leaveCampaign(ownerId: string, worldId: string): Promise<string[]>;
    /** How many unanswered invites each account on this computer has, by account id (none: left out). */
    inviteCounts(): Promise<Record<string, number>>;
    /** Campaigns online (main/table/online.ts, docs/shared-table.md phases 2, 3 and 5). */
    online: {
      /** A campaign of yours: whether it can go online, whether it is, who's at it. */
      state(worldId: string): Promise<OnlineCampaign>;
      start(worldId: string): Promise<OnlineAnswer<OnlineCampaign>>;
      stop(worldId: string): Promise<OnlineAnswer<null>>;
      /** This computer runs your campaign online from now on (phase 6: another of yours did; it waits, read-only, now). */
      takeOver(worldId: string): Promise<OnlineAnswer<OnlineCampaign>>;
      /** Names a player at your table online Co-GM, or not (they see everything you see, and may run the table when no computer of yours does). */
      coGm(worldId: string, user: string, on: boolean): Promise<OnlineAnswer<OnlineCampaign>>;
      /** A Co-GM takes a player off a table online (the GM's Table Settings let Co-GMs; never a Co-GM, never the GM): judged by the computer that runs the table. */
      remove(ownerId: string, worldId: string, user: string): Promise<OnlineAnswer<null>>;
      /** A new invite link for a campaign of yours online (shown once). */
      invite(worldId: string): Promise<OnlineAnswer<string>>;
      /** Replace Invite Links (offered after a Co-GM is named no longer): every link made so far stops working, and a new one is made (shown once). */
      replaceInvites(worldId: string): Promise<OnlineAnswer<string>>;
      /** Keep Them: the offer is put away. */
      keepInvites(worldId: string): Promise<null>;
      /** What an invite link offers, before joining. */
      peek(link: string): Promise<OnlineAnswer<JoinOffer>>;
      /** Joins with an invite link: Bring A Character (`bring`: one of yours in no campaign, brought once you're let in), or Join Without One (the GM gives you one). */
      join(link: string, bring?: string | null): Promise<OnlineAnswer<JoinedCampaign>>;
      /** The campaigns online you've joined (a player), and how each stands. */
      joined(): Promise<JoinedCampaign[]>;
      /** Play's window on a campaign: whether it's online (or yours, online), whether its GM is there, who's at the table, the server's clock. */
      here(ownerId: string, worldId: string): Promise<OnlineHere>;
      /** How the open account's own things sync through its Monospace account (whether there's room for them). */
      own(): Promise<OwnSyncHere>;
      /** Syncs them now (Account Settings' Try Again, after deleting something to make room). */
      syncOwn(): Promise<OnlineAnswer<OwnSyncHere>>;
      /** Something about campaigns online changed (somebody let in, the GM came back). Returns how to stop listening. */
      onChanged(listener: () => void): () => void;
      /** Something for a window to say about playing online (Play's: a move too old to send; the main window's: no room left in the account). Returns how to stop listening. */
      onNote(listener: (text: string) => void): () => void;
    };
  };
};

/** What asking about a campaign online came to: done, or why not (in words). */
export type OnlineAnswer<T> = { ok: true; value: T } | { ok: false; message: string };

/**
 * An account signed in to Ballad. Accounts are kept on this computer until
 * sign-in arrives; each has its own vault (and so its own worlds), and
 * several can be signed in at once (the account menu switches between them).
 */
export type Account = {
  id: string;
  /** Empty: the email (or, for the first account, your computer's account name) shows instead. */
  name: string;
  email: string;
  signedIn: boolean;
  createdAt: number;
  /** The characters it plays in campaigns on this computer (a test player's: Brin Ashvale), shown under its name in the account menu. */
  plays?: string[];
};

/** `plays` left out: unchanged. */
export type AccountInput = { name: string; email: string; plays?: string[] };

/** Every account (signed in or not) and the open one. */
export type Registry = { activeId: string; accounts: Account[] };

/** An account's worlds, for the world menu. */
export type AccountWorlds = { accountId: string; worlds: { id: string; name: string; section: 'writing' | 'film' | 'tabletop' }[] };

/** A manuscript picked to import (main/manuscript.ts): a text file's text, a Word document's bytes, or a Scrivener project's binder and documents' RTF. */
export type OpenedManuscript = { name: string } & ({ kind: 'text'; text: string; plain: boolean } | { kind: 'docx'; data: Uint8Array } | { kind: 'scrivener'; scrivx: string; docs: Record<string, string> });

export type SaveBinaryInput = { defaultName: string; data: Uint8Array; filter?: { name: string; extensions: string[] } };

/** `margins` 'none': the HTML lays out its own pages (a screenplay). `background`: print backgrounds (revision pages' colors). */
export type SavePdfInput = { defaultName: string; html: string; pageSize?: 'Letter' | 'A4'; margins?: 'none'; background?: boolean; landscape?: boolean };

export type SaveTextInput = {
  defaultName: string;
  text: string;
  /** e.g. { name: 'Markdown', extensions: ['md'] } */
  filter?: { name: string; extensions: string[] };
};

/** A campaign the open account can play (main/table.ts): its own (it's the GM), or one it's a member of. */
/** `ruleset`: the campaign's rules as its vault says (renderer/src/lib/rulesets reads it: anything unknown is the 2014 rules). */
export type TableCampaign = { ownerId: string; ownerName: string; worldId: string; name: string; owner: boolean; ruleset?: string; /** A campaign online (its GM on another computer). */ online?: boolean };

/** A campaign the open account is invited to (by its email), from its GM. */
export type TableInvite = { ownerId: string; ownerName: string; worldId: string; name: string; sentAt: string };

/** The campaign Play's window shows (whose it is, which), or null: no Play window. */
export type TablePlaying = { ownerId: string; worldId: string } | null;

/** What a Tabletop sheet in Play Mode sent to the table: a card (play/sheet/rolls' RollCard) for a character in a campaign. */
export type TableAct = { worldId: string; pcId: string; card: unknown };

/** A record changed (record), or purged (null), as windows send each other through main/table.ts. */
export type TableChange = { collection: string; id: string; record: unknown };
