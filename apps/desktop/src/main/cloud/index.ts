/**
 * cloud/ — the suite's Monospace account in Ballad (docs/shared-table.md,
 * phase 1: signing in; the table goes online in phases 2 and 3).
 *
 *   config.ts      which cloud, from the build or the environment (none: nothing shows)
 *   project.ts     its client, and what's kept on this computer (the keychain's files)
 *   identity.ts    who's signed in, and which local account it's linked to
 *   account.ts     signing in (Google, or a code by email), the account's key and recovery key
 *   deletion.ts    Delete Monospace Account, through the suite's flow
 *   callback.ts    the page the browser comes back to, on this computer
 *   memoryStore.ts a sign-in under way, in memory
 *   failure.ts     what a failed call means
 *   ask.ts         the system's own dialog before what can't be taken back
 *
 * main/ipc.ts answers the page's calls (window.api.cloud); this starts it
 * and tells every window when anything changes.
 */
import { BrowserWindow } from 'electron';
import { IPC } from '../../shared/ipc';
import { cloudStatus, onAccount, startAccount } from './account';
import { cloudAvailable } from './project';

export function startCloud(): void {
  onAccount(() => {
    const status = cloudStatus();
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(IPC.cloudChanged, status);
  });
  // Nothing at all without a cloud: no file read, no request made.
  if (cloudAvailable()) void startAccount().catch((error: unknown) => console.error('The Monospace account didn’t start:', error));
}
