/**
 * Preload — exposes the bridge (window.balladBridge, type BalladBridge in
 * src/shared/ipc.ts) to the sandboxed renderer; renderer/src/main.tsx makes it
 * `window.api` once the config is in. Nothing here blocks the page as it
 * loads (no ipcRenderer.sendSync: see BalladBridge). Keep it a thin, explicit list of calls: never expose
 * ipcRenderer itself.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type BalladBridge } from '../shared/ipc';

const api: BalladBridge = {
  config: () => ipcRenderer.invoke(IPC.getConfig),
  app: {
    setLook: (look) => ipcRenderer.send(IPC.setLook, look),
    applyToAll: (look) => ipcRenderer.invoke(IPC.applyToAll, look),
    onSuiteLook: (listener) => {
      const handler = (_event: unknown, look: Parameters<typeof listener>[0]) => listener(look);
      ipcRenderer.on(IPC.suiteLook, handler);
      return () => ipcRenderer.removeListener(IPC.suiteLook, handler);
    },
    setAppIcon: (choice) => ipcRenderer.send(IPC.setAppIcon, choice),
    update: () => ipcRenderer.invoke(IPC.appUpdate),
    onUpdate: (listener) => {
      const handler = (_event: unknown, update: Parameters<typeof listener>[0]) => listener(update);
      ipcRenderer.on(IPC.appUpdateChanged, handler);
      return () => ipcRenderer.removeListener(IPC.appUpdateChanged, handler);
    },
    checkForUpdate: () => ipcRenderer.invoke(IPC.appUpdateCheck),
    downloadUpdate: () => ipcRenderer.invoke(IPC.appUpdateDownload),
    restartToUpdate: () => ipcRenderer.send(IPC.appUpdateRestart),
    setAutoUpdate: (on) => ipcRenderer.invoke(IPC.appUpdateAuto, on),
  },
  vault: {
    load: () => ipcRenderer.invoke(IPC.vaultLoad),
    save: (json) => ipcRenderer.invoke(IPC.vaultSave, json),
    saveSync: (json) => {
      ipcRenderer.sendSync(IPC.vaultSaveSync, json);
    },
    reveal: () => ipcRenderer.send(IPC.vaultReveal),
    safetyCopy: (json) => ipcRenderer.invoke(IPC.vaultSafetyCopy, json),
  },
  accounts: {
    worlds: () => ipcRenderer.invoke(IPC.accountsWorlds),
    add: (input, starter) => ipcRenderer.invoke(IPC.accountsAdd, input, starter),
    update: (id, input) => ipcRenderer.invoke(IPC.accountsUpdate, id, input),
    reorder: (ids) => ipcRenderer.invoke(IPC.accountsReorder, ids),
    signIn: (id) => ipcRenderer.invoke(IPC.accountsSignIn, id),
    signOut: (id) => ipcRenderer.invoke(IPC.accountsSignOut, id),
    switch: (id) => ipcRenderer.invoke(IPC.accountsSwitch, id),
  },
  files: {
    saveText: (input) => ipcRenderer.invoke(IPC.saveText, input),
    saveBinary: (input) => ipcRenderer.invoke(IPC.saveBinary, input),
    savePdf: (input) => ipcRenderer.invoke(IPC.savePdf, input),
    importMap: () => ipcRenderer.invoke(IPC.importMap),
    importMusic: () => ipcRenderer.invoke(IPC.importMusic),
    importLibraryMusic: (name) => ipcRenderer.invoke(IPC.importLibraryMusic, name),
    importLibraryMap: (input) => ipcRenderer.invoke(IPC.importLibraryMap, input),
    savePicture: (data, ext) => ipcRenderer.invoke(IPC.savePicture, data, ext),
    openManuscript: () => ipcRenderer.invoke(IPC.openManuscript),
    openBackup: () => ipcRenderer.invoke(IPC.openBackup),
  },
  cloud: {
    status: () => ipcRenderer.invoke(IPC.cloudStatus),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: Parameters<typeof listener>[0]) => listener(status);
      ipcRenderer.on(IPC.cloudChanged, handler);
      return () => ipcRenderer.removeListener(IPC.cloudChanged, handler);
    },
    signInWithGoogle: (localId) => ipcRenderer.invoke(IPC.cloudGoogle, localId),
    sendCode: (email, localId) => ipcRenderer.invoke(IPC.cloudSendCode, email, localId),
    waitForLink: () => ipcRenderer.invoke(IPC.cloudWaitForLink),
    verifyCode: (email, code) => ipcRenderer.invoke(IPC.cloudVerifyCode, email, code),
    cancelSignIn: () => ipcRenderer.invoke(IPC.cloudCancelSignIn),
    signOut: () => ipcRenderer.invoke(IPC.cloudSignOut),
    check: () => ipcRenderer.invoke(IPC.cloudCheck),
    beginKey: () => ipcRenderer.invoke(IPC.cloudBeginKey),
    finishKey: (lastFour) => ipcRenderer.invoke(IPC.cloudFinishKey, lastFour),
    cancelKey: () => ipcRenderer.invoke(IPC.cloudCancelKey),
    unlock: (recoveryKey) => ipcRenderer.invoke(IPC.cloudUnlock, recoveryKey),
    deletionCode: () => ipcRenderer.invoke(IPC.cloudDeletionCode),
    deletionLink: () => ipcRenderer.invoke(IPC.cloudDeletionLink),
    deleteAccount: (code) => ipcRenderer.invoke(IPC.cloudDeleteAccount, code),
    endDeletion: () => ipcRenderer.invoke(IPC.cloudEndDeletion),
    cancelDeletion: () => ipcRenderer.invoke(IPC.cloudCancelDeletion),
  },
  storage: {
    get: () => ipcRenderer.invoke(IPC.tableOnline, 'storage'),
    keepPreview: (days, app) => ipcRenderer.invoke(IPC.tableOnline, 'keepPreview', days, app),
    setKeep: (days, app) => ipcRenderer.invoke(IPC.tableOnline, 'setKeep', days, app),
    emptyTrash: (app, ids) => ipcRenderer.invoke(IPC.tableOnline, 'emptyTrash', app, ids ?? null),
    restore: (ids) => ipcRenderer.invoke(IPC.tableOnline, 'restoreFiles', ids),
    cancelRestore: (ids) => ipcRenderer.invoke(IPC.tableOnline, 'cancelRestore', ids),
    saveCopy: (id) => ipcRenderer.invoke(IPC.tableOnline, 'saveTrashed', id),
  },
  sync: {
    get: () => ipcRenderer.invoke(IPC.tableOnline, 'sync'),
    detail: (project) => ipcRenderer.invoke(IPC.tableOnline, 'syncDetail', project),
    set: (project, on) => ipcRenderer.invoke(IPC.tableOnline, 'syncSet', project, on),
    setAll: (all) => ipcRenderer.invoke(IPC.tableOnline, 'syncAll', all),
    setMedia: (project, media) => ipcRenderer.invoke(IPC.tableOnline, 'syncMedia', project, media),
    remove: (project) => ipcRenderer.invoke(IPC.tableOnline, 'syncRemove', project),
    undo: (project) => ipcRenderer.invoke(IPC.tableOnline, 'syncUndo', project),
    now: () => ipcRenderer.invoke(IPC.tableOnline, 'syncNow'),
    onTake: (take) => {
      ipcRenderer.on(IPC.vaultTakeSync, (_event, id: string, changes, mark) => {
        void take(changes, mark).then(
          (taken) => ipcRenderer.send(IPC.vaultTookSync, id, taken),
          () => ipcRenderer.send(IPC.vaultTookSync, id, null),
        );
      });
    },
  },
  table: {
    campaigns: () => ipcRenderer.invoke(IPC.tableCampaigns),
    open: (ownerId, worldId) => ipcRenderer.invoke(IPC.tableOpen, ownerId, worldId),
    load: (ownerId, worldId) => ipcRenderer.invoke(IPC.tableLoad, ownerId, worldId),
    send: (ownerId, changes) => ipcRenderer.send(IPC.tableSend, ownerId, changes),
    relay: (changes) => ipcRenderer.send(IPC.tableRelay, changes),
    onChanges: (listener) => {
      const handler = (_event: unknown, changes: Parameters<typeof listener>[0]) => listener(changes);
      ipcRenderer.on(IPC.tableChanges, handler);
      return () => ipcRenderer.removeListener(IPC.tableChanges, handler);
    },
    invites: () => ipcRenderer.invoke(IPC.tableInvites),
    answer: (ownerId, worldId, accept) => ipcRenderer.invoke(IPC.tableAnswer, ownerId, worldId, accept),
    syncSheets: (changes) => ipcRenderer.invoke(IPC.tableSyncSheets, changes),
    seed: (accountId, changes) => ipcRenderer.invoke(IPC.tableSeed, accountId, changes),
    playing: () => ipcRenderer.invoke(IPC.tablePlaying),
    onPlaying: (listener) => {
      const handler = (_event: unknown, playing: Parameters<typeof listener>[0]) => listener(playing);
      ipcRenderer.on(IPC.tablePlayingChanged, handler);
      return () => ipcRenderer.removeListener(IPC.tablePlayingChanged, handler);
    },
    act: (act) => ipcRenderer.invoke(IPC.tableAct, act),
    onAct: (listener) => {
      const handler = (_event: unknown, act: Parameters<typeof listener>[0]) => listener(act);
      ipcRenderer.on(IPC.tableActed, handler);
      return () => ipcRenderer.removeListener(IPC.tableActed, handler);
    },
    leave: (pcId, worldId) => ipcRenderer.invoke(IPC.tableLeave, pcId, worldId),
    leaveCampaign: (ownerId, worldId) => ipcRenderer.invoke(IPC.tableLeaveCampaign, ownerId, worldId),
    inviteCounts: () => ipcRenderer.invoke(IPC.tableInviteCounts),
    online: {
      state: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'state', worldId),
      start: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'start', worldId),
      stop: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'stop', worldId),
      takeOver: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'takeOver', worldId),
      coGm: (worldId, user, on) => ipcRenderer.invoke(IPC.tableOnline, 'coGm', worldId, [user, on]),
      remove: (ownerId, worldId, user) => ipcRenderer.invoke(IPC.tableOnline, 'remove', ownerId, [worldId, user]),
      invite: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'invite', worldId),
      replaceInvites: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'replaceInvites', worldId),
      keepInvites: (worldId) => ipcRenderer.invoke(IPC.tableOnline, 'keepInvites', worldId),
      peek: (link) => ipcRenderer.invoke(IPC.tableOnline, 'peek', link),
      join: (link, bring) => ipcRenderer.invoke(IPC.tableOnline, 'join', link, bring ?? null),
      joined: () => ipcRenderer.invoke(IPC.tableOnline, 'joined'),
      here: (ownerId, worldId) => ipcRenderer.invoke(IPC.tableOnline, 'here', ownerId, worldId),
      own: () => ipcRenderer.invoke(IPC.tableOnline, 'own'),
      syncOwn: () => ipcRenderer.invoke(IPC.tableOnline, 'syncOwn'),
      onChanged: (listener) => {
        const handler = () => listener();
        ipcRenderer.on(IPC.tableOnlineChanged, handler);
        return () => ipcRenderer.removeListener(IPC.tableOnlineChanged, handler);
      },
      onNote: (listener) => {
        const handler = (_event: unknown, text: unknown) => typeof text === 'string' && listener(text);
        ipcRenderer.on(IPC.tableOnlineNote, handler);
        return () => ipcRenderer.removeListener(IPC.tableOnlineNote, handler);
      },
    },
    onFlush: (flush) => {
      ipcRenderer.on(IPC.vaultFlushNow, () => {
        void flush().finally(() => ipcRenderer.send(IPC.vaultFlushed));
      });
    },
  },
};

contextBridge.exposeInMainWorld('balladBridge', api);
